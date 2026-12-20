"""W1.2 BeatGridService：PCM 解码 → 检测 → 落库/查询。"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import numpy as np

from ..database import Database, json_dumps, json_loads, utc_now
from ..ids import new_id
from ..projects import DomainError
from .beat_grid import BEAT_ALGORITHM_VERSION, DEFAULT_SR, analyze_pcm
from .process import process_group_kwargs, terminate_process_tree


def pcm_s16le_args(input_path: str) -> list[str]:
    return [
        "-hide_banner",
        "-nostdin",
        "-i",
        input_path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(DEFAULT_SR),
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "pipe:1",
    ]


class BeatGridService:
    def __init__(self, db: Database, ffmpeg: Path) -> None:
        self.db = db
        self.ffmpeg = ffmpeg

    def latest_beat_grid(self, asset_id: str) -> dict[str, Any] | None:
        with self.db.connection() as db:
            row = db.execute(
                "SELECT * FROM beat_grids WHERE asset_id=? AND algorithm_version=? "
                "AND status IN ('ready','unavailable') "
                "ORDER BY created_at DESC LIMIT 1",
                (asset_id, BEAT_ALGORITHM_VERSION),
            ).fetchone()
        return dict(row) if row else None

    def analyze_samples(
        self,
        asset_id: str,
        source_fingerprint: str,
        pcm: np.ndarray,
        *,
        sr: int = DEFAULT_SR,
    ) -> dict[str, Any]:
        """纯检测 + 落库（测试与真实解码共用）。"""
        result = analyze_pcm(np.asarray(pcm, dtype=np.float64), sr=sr)
        now = utc_now()
        grid_id = f"beat_grid_{new_id()}"
        with self.db.connection() as db:
            db.execute(
                "INSERT INTO beat_grids(id,asset_id,source_fingerprint,algorithm_version,"
                "status,bpm,lag_s,confidence,beats_json,downbeats_json,candidates_json,"
                "reason,model_revision,sample_rate,created_at,updated_at,finished_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    grid_id,
                    asset_id,
                    source_fingerprint,
                    BEAT_ALGORITHM_VERSION,
                    result["status"],
                    result.get("bpm"),
                    result.get("lag_s"),
                    result.get("confidence"),
                    json_dumps(result.get("beats_us") or []),
                    json_dumps(result.get("downbeats_us") or []),
                    json_dumps(result.get("candidates") or []),
                    result.get("reason"),
                    f"beat-numpy-v{BEAT_ALGORITHM_VERSION}",
                    sr,
                    now,
                    now,
                    now,
                ),
            )
        return {
            "beat_grid_id": grid_id,
            "asset_id": asset_id,
            **result,
        }

    async def analyze_path(
        self,
        asset_id: str,
        source_fingerprint: str,
        input_path: Path,
        cancel_event: asyncio.Event | None = None,
    ) -> dict[str, Any]:
        process = await asyncio.create_subprocess_exec(
            str(self.ffmpeg),
            *pcm_s16le_args(str(input_path)),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            **process_group_kwargs(),
        )
        assert process.stdout is not None
        chunks: list[bytes] = []
        while True:
            if cancel_event is not None and cancel_event.is_set():
                await terminate_process_tree(process)
                raise DomainError("JOB_CANCELLED", "任务已取消")
            chunk = await process.stdout.read(65536)
            if not chunk:
                break
            chunks.append(chunk)
        await process.wait()
        raw = b"".join(chunks)
        if not raw:
            # 无音轨
            return self.analyze_samples(
                asset_id, source_fingerprint, np.zeros(0, dtype=np.float64)
            )
        pcm = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
        return self.analyze_samples(asset_id, source_fingerprint, pcm, sr=DEFAULT_SR)

    def is_stale(self, grid: dict[str, Any], asset_fingerprint: str) -> bool:
        return grid.get("source_fingerprint") != asset_fingerprint

    # ---- Wave1 L2 收尾：作业化触发（jobs 表 kind=beat_analysis；与 waveform 同型） ----

    def beat_summary(self, asset_row: dict[str, Any]) -> dict[str, Any] | None:
        """最新节拍网格摘要（Renderer 可见；无路径字段）。

        stale 语义：行内 ready 但素材指纹已变 → 报 stale（调用方据此重登记）。
        """
        grid = self.latest_beat_grid(asset_row["id"])
        if not grid:
            return None
        parsed = parse_grid_payload(grid)
        status = parsed["status"]
        if status == "ready" and self.is_stale(parsed, str(asset_row["fingerprint"])):
            status = "stale"
        return {
            "beat_grid_id": parsed["id"],
            "status": status,
            "bpm": parsed.get("bpm"),
            "confidence": parsed.get("confidence"),
            "beat_count": len(parsed["beats_us"]),
            "downbeat_count": len(parsed["downbeats_us"]),
            "algorithm_version": str(parsed["algorithm_version"]),
            "reason": parsed.get("reason"),
        }

    def create_beat_job(
        self,
        project_id: str,
        asset_row: dict[str, Any],
        path: str,
    ) -> str:
        """登记节拍分析作业（queued）。stat 在登记时取（执行期校验素材未变）。"""
        job_id = new_id()
        now = utc_now()
        stat = Path(path).stat()
        payload = {
            "asset_id": asset_row["id"],
            "asset_fingerprint": str(asset_row["fingerprint"]),
            "path": str(path),
            "size_bytes": stat.st_size,
            "modified_at": stat.st_mtime_ns,
        }
        with self.db.connection() as db:
            db.execute(
                "INSERT INTO jobs (id,project_id,asset_id,kind,type,status,stage,"
                "progress,input_json,encoder_requested,resource_class,attempt,"
                "created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    job_id, project_id, asset_row["id"], "beat_analysis", "beat_analysis",
                    "queued", "queued", 0, json_dumps(payload),
                    None, "light", 1, now, now,
                ),
            )
        return job_id

    async def run_beat_job(
        self,
        row: Any,
        cancel_event: asyncio.Event,
        progress: Any = None,
        stage: Any = None,
    ) -> dict[str, Any]:
        """节拍分析作业执行体：stat 校验 → PCM 解码 → 检测 → 落库 beat_grids。

        无音轨 → status=unavailable（analyze_samples 对空 PCM 的既有语义），
        不算失败——调用方按摘要提示「该素材无法检出节拍」。
        """
        payload = json_loads(row["input_json"])
        if "asset_id" not in payload or "path" not in payload:
            raise DomainError("BEAT_JOB_INVALID", "非节拍分析作业载荷")
        input_path = Path(payload["path"])
        if not input_path.is_file():
            raise DomainError("MEDIA_CHANGED", "素材文件不存在")
        stat = input_path.stat()
        if ("size_bytes" in payload and "modified_at" in payload) and (
            stat.st_size != payload["size_bytes"] or stat.st_mtime_ns != payload["modified_at"]
        ):
            raise DomainError("MEDIA_CHANGED", "素材文件已变化")
        if stage:
            stage("beat:decode")
        result = await self.analyze_path(
            payload["asset_id"], payload["asset_fingerprint"], input_path, cancel_event,
        )
        if progress:
            progress(1.0)
        return {
            "beat_grid_id": result["beat_grid_id"],
            "status": result["status"],
            "bpm": result.get("bpm"),
            "confidence": result.get("confidence"),
            "beat_count": len(result.get("beats_us") or []),
        }



def parse_grid_payload(row: dict[str, Any]) -> dict[str, Any]:
    return {
        **row,
        "beats_us": json_loads(row.get("beats_json") or "[]"),
        "downbeats_us": json_loads(row.get("downbeats_json") or "[]"),
        "candidates": json_loads(row.get("candidates_json") or "[]"),
    }
