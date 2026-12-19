"""P235-R3 真 FFmpeg 集成测试：source-facts 投影（dip-black / dissolve）与失活兼容转场。"""
from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path

from aivs_core.database import Database, json_dumps
from aivs_core.media.ffprobe import FFprobe
from aivs_core.rendering.ffmpeg import build_timeline_args, run_timeline_render
from aivs_core.rendering.ir import project_preview_ir
from aivs_core.rendering.plan import RenderPlanCompiler
from aivs_core.rendering.service import _rendered_duration_us
from aivs_core.rendering.validation import MAX_DURATION_ERROR_US, validate_rendered_media
from aivs_core.timeline import TimelineService

FFMPEG = Path("resources/ffmpeg/win-x64/ffmpeg.exe").resolve()
FFPROBE = Path("resources/ffmpeg/win-x64/ffprobe.exe").resolve()


def _run_ffmpeg(*args: str, cwd: Path | None = None) -> str:
    result = subprocess.run(
        [str(FFMPEG), "-hide_banner", "-y", *args],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=180, check=False, cwd=cwd,
    )
    if result.returncode != 0:
        raise AssertionError(result.stderr[-2500:])
    return result.stderr


def _make_solid_mp4(path: Path, color: str, duration_s: float = 2.0) -> Path:
    _run_ffmpeg(
        "-f", "lavfi", "-i", f"color=c={color}:s=320x180:r=30:d={duration_s:.2f}",
        "-c:v", "libopenh264", "-b:v", "1M", "-pix_fmt", "yuv420p", "-an", str(path),
    )
    return path


def _sample_rgb_at(
    path: Path, t_sec: float, width: int = 320, height: int = 180
) -> tuple[int, int, int]:
    result = subprocess.run(
        [
            str(FFMPEG), "-hide_banner", "-v", "error",
            "-ss", f"{t_sec:.3f}", "-i", str(path),
            "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        capture_output=True, timeout=60, check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")[-800:]
    assert len(result.stdout) >= width * height * 3
    offset = ((height // 2) * width + (width // 2)) * 3
    return result.stdout[offset], result.stdout[offset + 1], result.stdout[offset + 2]


def _setup_project(tmp_path: Path) -> tuple[Database, TimelineService, RenderPlanCompiler]:
    database = Database(tmp_path / "app.db")
    database.initialize()
    with database.connection() as db:
        db.execute(
            "INSERT INTO projects(id,name,status,canvas_json,root_dir,root_dir_name,"
            "created_at,updated_at,last_opened_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (
                "p1",
                "P235-R3",
                "active",
                json_dumps({"width": 320, "height": 180, "fps_num": 30, "fps_den": 1}),
                str(tmp_path),
                "tmp",
                "now",
                "now",
                "now",
            ),
        )
    return database, TimelineService(database), RenderPlanCompiler(database)


def _insert_asset(database: Database, asset_id: str, path: Path, media_info: dict) -> None:
    with database.connection() as db:
        db.execute(
            "INSERT INTO assets(id,project_id,kind,storage_mode,display_name,fingerprint,"
            "size_bytes,availability,media_info_json,created_at,updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                asset_id, "p1", "video", "external", path.name, f"fp-{asset_id}",
                path.stat().st_size, "available", json_dumps(media_info), "now", "now",
            ),
        )


def _patch(service: TimelineService, state: dict, operations: list[dict]) -> dict:
    return service.patch("p1", {
        "schema_version": 1,
        "base_revision_id": state["current_revision"]["timeline_revision_id"],
        "operations": operations,
        "summary": "p235-r3",
    })


async def _render_and_validate(
    plan: dict,
    probes: dict[str, tuple[Path, dict]],
    output: Path,
    work_dir: Path,
    ffprobe: FFprobe,
) -> dict:
    plan["output"]["width"] = 320
    plan["output"]["height"] = 180
    expected_us = _rendered_duration_us(plan["segments"])
    asset_by_input = {inp["input_id"]: inp["asset_id"] for inp in plan["inputs"]}
    segment_paths = [probes[asset_by_input[seg["input_id"]]][0] for seg in plan["segments"]]
    segment_probes = [probes[asset_by_input[seg["input_id"]]][1] for seg in plan["segments"]]
    args = build_timeline_args(
        plan,
        segment_paths,
        segment_probes,
        "libopenh264",
        str(output),
        captions=False,
    )
    await run_timeline_render(
        FFMPEG,
        args,
        work_dir,
        expected_us,
        asyncio.Event(),
        lambda _p: None,
        lambda _pid: None,
    )
    media_probe, _, _ = await validate_rendered_media(
        FFMPEG, ffprobe, output, plan["output"], expected_us,
    )
    return media_probe


def test_p235_r3_active_transitions_and_dormant_compatibility_real_ffmpeg(tmp_path: Path) -> None:
    red_path = _make_solid_mp4(tmp_path / "red.mp4", "#ff0000", 2.0)
    blue_path = _make_solid_mp4(tmp_path / "blue.mp4", "#0000ff", 2.0)
    green_path = _make_solid_mp4(tmp_path / "green.mp4", "#00ff00", 2.0)

    ffprobe = FFprobe(FFPROBE)
    red_probe = asyncio.run(ffprobe.probe(red_path))
    blue_probe = asyncio.run(ffprobe.probe(blue_path))
    green_probe = asyncio.run(ffprobe.probe(green_path))
    probes = {
        "a_red": (red_path, red_probe),
        "a_blue": (blue_path, blue_probe),
        "a_green": (green_path, green_probe),
    }

    # 1. Same-track dip-black: V1 red[0..2s] fade_out=600ms -> V1 blue[2..4s] fade_in=600ms
    db1, svc1, comp1 = _setup_project(tmp_path / "case1")
    for aid, (p, pr) in probes.items():
        _insert_asset(db1, aid, p, pr)
    s1 = svc1.create(
        "p1",
        {
            "schema_version": 1,
            "source": {"kind": "empty"},
            "default_layout": "fit",
            "caption_preset_id": "default-bottom",
        },
    )
    s1 = _patch(svc1, s1, [
        {"op": "insert_asset_clip", "asset_id": "a_red", "at_index": 0, "track_id": "V1"},
        {"op": "insert_asset_clip", "asset_id": "a_blue", "at_index": 1, "track_id": "V1"},
    ])
    c_red = s1["current_revision"]["document"]["clips"][0]["clip_id"]
    c_blue = s1["current_revision"]["document"]["clips"][1]["clip_id"]
    s1 = _patch(svc1, s1, [
        {"op": "set_clip_transition_facts", "clip_id": c_red, "picture_fade_out_us": 600_000},
        {"op": "set_clip_transition_facts", "clip_id": c_blue, "picture_fade_in_us": 600_000},
    ])
    assert len(s1["active_transitions"]) == 1
    assert s1["active_transitions"][0]["kind"] == "dip-black"
    assert s1["active_transitions"][0]["cut_us"] == 2_000_000

    rev1 = s1["current_revision"]["timeline_revision_id"]
    p1_preview = comp1.compile("p1", rev1, mode="authoritative_preview")
    p1_export = comp1.compile("p1", rev1, mode="final_export")
    assert p1_preview["active_transitions"] == s1["active_transitions"]
    assert p1_export["active_transitions"] == s1["active_transitions"]

    ir1 = project_preview_ir(
        p1_export,
        {inp["asset_id"]: probes[inp["asset_id"]][1] for inp in p1_export["inputs"]},
    )
    frame_cut = ir1["frames"][60]
    assert frame_cut["active_transitions"][0]["kind"] == "dip-black"
    assert frame_cut["main"] is not None and frame_cut["main"]["alpha"] <= 0.05
    assert all(layer["alpha"] <= 0.05 for layer in frame_cut["layers"])

    out1 = tmp_path / "out_dip_black.mp4"
    probe1 = asyncio.run(_render_and_validate(p1_export, probes, out1, tmp_path / "case1", ffprobe))
    assert abs(probe1["duration_us"] - 4_000_000) <= MAX_DURATION_ERROR_US
    r_early, _g_early, b_early = _sample_rgb_at(out1, 0.5)
    r_cut, g_cut, b_cut = _sample_rgb_at(out1, 2.0)
    r_late, _g_late, b_late = _sample_rgb_at(out1, 3.5)
    assert r_early > 150 and b_early < 60
    assert max(r_cut, g_cut, b_cut) < 25  # black cut dip
    assert b_late > 150 and r_late < 60

    # 2. Cross-track dissolve: V1 red[0..2s] fade_out=1s, V2 blue[1..3s] fade_in=1s
    db2, svc2, comp2 = _setup_project(tmp_path / "case2")
    for aid, (p, pr) in probes.items():
        _insert_asset(db2, aid, p, pr)
    s2 = svc2.create(
        "p1",
        {
            "schema_version": 1,
            "source": {"kind": "empty"},
            "default_layout": "fit",
            "caption_preset_id": "default-bottom",
        },
    )
    s2 = _patch(
        svc2,
        s2,
        [
            {"op": "add_track", "kind": "video", "track_id": "V2"},
            {"op": "insert_asset_clip", "asset_id": "a_red", "at_index": 0, "track_id": "V1"},
            {
                "op": "insert_asset_clip",
                "asset_id": "a_blue",
                "at_index": 0,
                "track_id": "V2",
                "timeline_start_us": 1_000_000,
                "edit_mode": "overwrite",
            },
        ],
    )
    v1_clip = next(c for c in s2["current_revision"]["document"]["clips"] if c["track_id"] == "V1")
    v2_clip = next(c for c in s2["current_revision"]["document"]["clips"] if c["track_id"] == "V2")
    s2 = _patch(
        svc2,
        s2,
        [
            {
                "op": "set_clip_transition_facts",
                "clip_id": v1_clip["clip_id"],
                "picture_fade_out_us": 1_000_000,
            },
            {
                "op": "set_clip_transition_facts",
                "clip_id": v2_clip["clip_id"],
                "picture_fade_in_us": 1_000_000,
            },
        ],
    )
    assert len(s2["active_transitions"]) == 1
    assert s2["active_transitions"][0]["kind"] == "dissolve"
    assert (s2["active_transitions"][0]["start_us"], s2["active_transitions"][0]["end_us"]) == (
        1_000_000,
        2_000_000,
    )

    p2_export = comp2.compile(
        "p1", s2["current_revision"]["timeline_revision_id"], mode="final_export"
    )
    ir2 = project_preview_ir(
        p2_export,
        {inp["asset_id"]: probes[inp["asset_id"]][1] for inp in p2_export["inputs"]},
    )
    frame_mid = ir2["frames"][45]  # t = 1.5s
    assert len(frame_mid["layers"]) == 2
    assert all(0.4 <= layer["alpha"] <= 0.6 for layer in frame_mid["layers"])

    out2 = tmp_path / "out_dissolve.mp4"
    probe2 = asyncio.run(_render_and_validate(p2_export, probes, out2, tmp_path / "case2", ffprobe))
    assert abs(probe2["duration_us"] - 3_000_000) <= MAX_DURATION_ERROR_US
    r_mid, _g_mid, b_mid = _sample_rgb_at(out2, 1.5)
    assert r_mid > 40 and b_mid > 80  # genuine blended red + blue cross-dissolve

    # 3. Dormant legacy compatibility transition stays inactive and does not steal duration
    db3, svc3, comp3 = _setup_project(tmp_path / "case3")
    for aid, (p, pr) in probes.items():
        _insert_asset(db3, aid, p, pr)
    s3 = svc3.create(
        "p1",
        {
            "schema_version": 1,
            "source": {"kind": "empty"},
            "default_layout": "fit",
            "caption_preset_id": "default-bottom",
        },
    )
    s3 = _patch(svc3, s3, [
        {"op": "insert_asset_clip", "asset_id": "a_red", "at_index": 0, "track_id": "V1"},
        {"op": "insert_asset_clip", "asset_id": "a_blue", "at_index": 1, "track_id": "V1"},
    ])
    ca = s3["current_revision"]["document"]["clips"][0]["clip_id"]
    cb = s3["current_revision"]["document"]["clips"][1]["clip_id"]
    s3 = _patch(
        svc3,
        s3,
        [{"op": "add_transition", "after_clip_id": ca, "kind": "fade", "duration_us": 500_000}],
    )
    s3 = _patch(svc3, s3, [{"op": "add_track", "kind": "video", "track_id": "V2"}])
    s3 = _patch(
        svc3,
        s3,
        [{"op": "position_clip", "clip_id": cb, "track_id": "V2", "timeline_start_us": 4_000_000}],
    )
    s3 = _patch(
        svc3,
        s3,
        [
            {
                "op": "insert_asset_clip",
                "asset_id": "a_green",
                "at_index": 1,
                "track_id": "V1",
                "timeline_start_us": 2_000_000,
                "edit_mode": "overwrite",
            }
        ],
    )
    p3_export = comp3.compile(
        "p1", s3["current_revision"]["timeline_revision_id"], mode="final_export"
    )
    assert p3_export["compatibility_transitions"] == []
    assert p3_export["active_transitions"] == []
    out3 = tmp_path / "out_dormant.mp4"
    probe3 = asyncio.run(_render_and_validate(p3_export, probes, out3, tmp_path / "case3", ffprobe))
    assert abs(probe3["duration_us"] - 6_000_000) <= MAX_DURATION_ERROR_US
