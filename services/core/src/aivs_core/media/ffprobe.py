from __future__ import annotations

import json
from fractions import Fraction
from pathlib import Path
from typing import Any

from ..performance import measured
from .process import run_process


def parse_fraction(value: str | None) -> tuple[int, int]:
    if not value or value in {"0/0", "0:0", "N/A"}:
        return 0, 1
    try:
        fraction = Fraction(value.replace(":", "/"))
        return fraction.numerator, fraction.denominator
    except (ValueError, ZeroDivisionError):
        return 0, 1


def duration_us(value: str | int | float | None) -> int:
    if value is None:
        return 0
    fraction = Fraction(str(value))
    return (fraction.numerator * 1_000_000 + fraction.denominator // 2) // fraction.denominator


def _rotation(stream: dict[str, Any]) -> int:
    """显示矩阵旋转（度，0..359）。

    **必须在整个 side_data_list 里找，不能只看 [0]**（2026-11-03 实测）：
    iPhone 素材的 side_data_list[0] 是 **Dolby Vision configuration record**，
    displaymatrix 排在它后面。旧实现只读 [0] ⇒ 取到 None ⇒ 返回 0 ⇒
    竖拍素材被当成横版（代理按 1920x1080 生成、画面被 scale 拉变形）。
    """
    tags = stream.get("tags") or {}
    raw = tags.get("rotate")
    if raw is None:
        for entry in stream.get("side_data_list") or []:
            if not isinstance(entry, dict):
                continue
            if entry.get("rotation") is not None:
                raw = entry["rotation"]
                break
    try:
        return int(raw or 0) % 360
    except (TypeError, ValueError):
        return 0


_H264_PROFILE_MAP: dict[str, tuple[int, int]] = {
    "constrained baseline": (0x42, 0xE0),
    "baseline": (0x42, 0x00),
    "main": (0x4D, 0x40),
    "extended": (0x58, 0x00),
    "high": (0x64, 0x00),
    "high 10": (0x6E, 0x00),
    "high 10 intra": (0x6E, 0x00),
    "high 4:2:2": (0x7A, 0x00),
    "high 4:2:2 intra": (0x7A, 0x00),
    "high 4:4:4": (0xF4, 0x00),
    "high 4:4:4 predictive": (0xF4, 0x00),
    "high 4:4:4 intra": (0xF4, 0x00),
}

_HEVC_PROFILE_MAP: dict[str, tuple[int, str]] = {
    "main": (1, "6"),
    "main 10": (2, "4"),
    "main 10 still picture": (2, "4"),
    "main still picture": (3, "C"),
    "rext": (4, "10"),
    "range extensions": (4, "10"),
}

_AV1_PROFILE_MAP: dict[str, int] = {
    "main": 0,
    "high": 1,
    "professional": 2,
}


def build_codec_string(stream: dict[str, Any]) -> str | None:
    """从 ffprobe 视频流 metadata 保守推导 RFC 6381 codec string（缺项返回 None）。"""
    codec_name = str(stream.get("codec_name") or stream.get("codec") or "").strip().lower()
    profile = str(stream.get("profile") or "").strip().lower()
    raw_level = stream.get("level")
    level = raw_level if isinstance(raw_level, int) and not isinstance(raw_level, bool) else None
    tag = str(stream.get("codec_tag_string") or "").strip().lower()
    pix_fmt = str(stream.get("pix_fmt") or stream.get("pixel_format") or "").strip().lower()

    if codec_name in {"h264", "avc1", "avc"}:
        mapped = _H264_PROFILE_MAP.get(profile)
        if mapped is None or level is None or not 1 <= level <= 255:
            return None
        profile_idc, compat = mapped
        return f"avc1.{profile_idc:02x}{compat:02x}{level:02x}"

    if codec_name in {"hevc", "h265", "hvc1", "hev1"}:
        mapped_hevc = _HEVC_PROFILE_MAP.get(profile)
        if mapped_hevc is None or level is None or not 30 <= level <= 255:
            return None
        box_tag = tag if tag in {"hvc1", "hev1"} else "hvc1"
        profile_idc, compat_hex = mapped_hevc
        return f"{box_tag}.{profile_idc}.{compat_hex}.L{level}.B0"

    if codec_name in {"av1", "av01"}:
        profile_num = _AV1_PROFILE_MAP.get(profile)
        if profile_num is None or level is None or not 0 <= level <= 31:
            return None
        if "12le" in pix_fmt or "12be" in pix_fmt:
            bit_depth = "12"
        elif "10" in pix_fmt or "p010" in pix_fmt:
            bit_depth = "10"
        else:
            bit_depth = "08"
        return f"av01.{profile_num}.{level:02d}M.{bit_depth}"

    return None


def normalize_probe(payload: dict[str, Any], path: Path) -> dict[str, Any]:
    video: list[dict[str, Any]] = []
    audio: list[dict[str, Any]] = []
    for stream in payload.get("streams") or []:
        if stream.get("codec_type") == "video":
            num, den = parse_fraction(stream.get("avg_frame_rate") or stream.get("r_frame_rate"))
            sar_num, sar_den = parse_fraction(stream.get("sample_aspect_ratio") or "1/1")
            raw_level = stream.get("level")
            normalized_level = (
                raw_level
                if isinstance(raw_level, int) and not isinstance(raw_level, bool) and raw_level >= 0
                else None
            )
            profile = stream.get("profile")
            codec_tag = stream.get("codec_tag_string")
            video.append(
                {
                    "index": stream.get("index", 0),
                    "codec": stream.get("codec_name"),
                    "profile": profile if isinstance(profile, str) and profile else None,
                    "level": normalized_level,
                    "codec_tag_string": codec_tag
                    if isinstance(codec_tag, str) and codec_tag
                    else None,
                    "codec_string": build_codec_string(stream),
                    "width": int(stream.get("width") or 0),
                    "height": int(stream.get("height") or 0),
                    "sample_aspect_ratio_num": sar_num,
                    "sample_aspect_ratio_den": sar_den,
                    "avg_frame_rate_num": num,
                    "avg_frame_rate_den": den,
                    "rotation": _rotation(stream),
                    "pixel_format": stream.get("pix_fmt"),
                    # HDR 判定用（P203）：ffprobe 的 color_transfer 是字符串
                    # （"bt709"/"arib-std-b67"/"smpte2084"…）。前端据此在
                    # 「素材是 HDR 且当前环境解不了」时提示用户。
                    "color_transfer": stream.get("color_transfer"),
                    "color_primaries": stream.get("color_primaries"),
                    "color_space": stream.get("color_space"),
                }
            )
        elif stream.get("codec_type") == "audio":
            audio.append(
                {
                    "index": stream.get("index", 0),
                    "codec": stream.get("codec_name"),
                    "sample_rate": int(stream.get("sample_rate") or 0),
                    "channels": int(stream.get("channels") or 0),
                }
            )
    stat = path.stat()
    return {
        "display_name": path.name,
        "format_name": (payload.get("format") or {}).get("format_name"),
        "duration_us": duration_us((payload.get("format") or {}).get("duration")),
        "size_bytes": stat.st_size,
        "video_streams": video,
        "audio_streams": audio,
        "warnings": [],
    }


class FFprobe:
    def __init__(self, executable: Path, timeout: float = 15) -> None:
        self.executable = executable
        self.timeout = timeout

    @measured("probe")
    async def probe(self, path: Path, require_video: bool = True) -> dict[str, Any]:
        try:
            result = await run_process(
                self.executable,
                [
                    "-v",
                    "error",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    str(path),
                ],
                self.timeout,
            )
        except TimeoutError as exc:
            raise RuntimeError("MEDIA_PROBE_TIMEOUT") from exc
        except FileNotFoundError as exc:
            raise RuntimeError("FFMPEG_NOT_FOUND") from exc
        if result.returncode != 0:
            raise RuntimeError("MEDIA_UNSUPPORTED")
        try:
            payload = json.loads(result.stdout)
        except json.JSONDecodeError as exc:
            raise RuntimeError("MEDIA_UNSUPPORTED") from exc
        normalized = normalize_probe(payload, path)
        if require_video and not normalized["video_streams"]:
            raise RuntimeError("MEDIA_HAS_NO_VIDEO")
        return normalized
