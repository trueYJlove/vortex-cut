from __future__ import annotations

import hashlib
import re
import sqlite3
import unicodedata
from collections.abc import Collection
from typing import Any

from ..database import json_loads
from ..errors import DomainError
from .ops_track import TimelineOpsTrackOperations
from .ops_track import _empty_track as _empty_track
from .schema import (
    _CLOSING_PUNCTUATION,
    AUDIO_TRACK_ID,
    CAPTION_FX_PRESETS,
    CAPTION_PRESETS,
    CAPTION_STYLE_ALIGNMENT,
    CAPTION_STYLE_FONT_RANGE,
    CAPTION_STYLE_MARGIN_RANGE,
    CAPTION_STYLE_OUTLINE_RANGE,
    CAPTION_TRACK_ID,
    CREATED_BY,
    KEYFRAME_MAX_FRAMES,
    KEYFRAME_PROPERTIES,
    KEYFRAME_RANGES,
    LAYOUTS,
    MAIN_TRACK_ID,
    MAX_IMAGE_US,
    MAX_PADDING_US,
    MAX_SPEED_MILLI,
    MAX_TRANSITION_US,
    MIN_CAPTION_US,
    MIN_IMAGE_US,
    MIN_SPEED_MILLI,
    MIN_TRANSITION_US,
    MIN_VIDEO_US,
    TRANSITION_EPS_US,
    TRANSITION_KINDS,
    TRANSITION_MOVE_PRESET_IDS,
    TRANSITIONABLE_KINDS,
)


def _document_asset_ids(document: dict[str, Any]) -> set[str]:
    clips = document.get("clips")
    if not isinstance(clips, list):
        return set()
    return {
        clip["asset_id"]
        for clip in clips
        if isinstance(clip, dict) and isinstance(clip.get("asset_id"), str)
    }

def _document_references_asset(document: dict[str, Any], asset_id: str) -> bool:
    return asset_id in _document_asset_ids(document)

def _ignore_link(operation: dict[str, Any]) -> bool:
    value = operation.get("ignore_link")
    if value is None:
        return False
    if not isinstance(value, bool):
        raise DomainError("TIMELINE_INVALID", "ignore_link 状态不合法")
    return value

def _clip_link_members(document: dict[str, Any], clip: dict[str, Any]) -> list[dict[str, Any]]:
    """W0.3：链接组成员；无 link_group_id 时仅自身（旧语义）。"""
    group_id = clip.get("link_group_id")
    if not group_id:
        return [clip]
    return [c for c in document["clips"] if c.get("link_group_id") == group_id]

def _assign_link_group(
    clips: list[dict[str, Any]], members: list[dict[str, Any]], group_id: str
) -> None:
    for member in members:
        member["link_group_id"] = group_id

def _drop_empty_link_groups(document: dict[str, Any]) -> None:
    """序列化前清理：组内仅剩 0/1 个成员时不落 link_group_id（保持旧形状）。"""
    counts: dict[str, int] = {}
    for clip in document["clips"]:
        gid = clip.get("link_group_id")
        if gid:
            counts[gid] = counts.get(gid, 0) + 1
    for clip in document["clips"]:
        gid = clip.get("link_group_id")
        if gid and counts.get(gid, 0) < 2:
            del clip["link_group_id"]

def _patch_failure(
    reason: str, operation_index: int, op: Any, field: str
) -> ValueError:
    """AI-1-2：op 级失败的结构化 detail（挂 __cause__，供 agent 循环反馈）。"""
    failure = ValueError("patch_operation_failure")
    failure.args = (
        {
            "reason": reason,
            "operation_index": operation_index,
            "op": op if isinstance(op, str) else None,
            "field": field,
        },
    )
    return failure

def _patch_failure_field(exc: DomainError) -> str:
    """从 DomainError 推断失败字段（供结构化反馈；推断不出给 op 级标记）。"""
    return "operation"

def _patch_failure_reason(exc: DomainError) -> str:
    return exc.code

def _picture(clip: dict[str, Any]) -> bool:
    return clip.get("asset_kind") != "audio"

def _picture_fade(clip: dict[str, Any], edge: str) -> int:
    value = clip.get(f"picture_fade_{edge}_us", 0)
    return int(value) if isinstance(value, int) and not isinstance(value, bool) else 0

def _audio_fade(clip: dict[str, Any], edge: str) -> int:
    audio = clip.get("audio")
    value = audio.get(f"fade_{edge}_us", 0) if isinstance(audio, dict) else 0
    return int(value) if isinstance(value, int) and not isinstance(value, bool) else 0

def _source_edge_contiguous(head: dict[str, Any], rest: dict[str, Any]) -> bool:
    if head.get("asset_kind") == "image" or rest.get("asset_kind") == "image":
        return head.get("asset_kind") == rest.get("asset_kind") == "image"
    speed = _clip_speed(head)
    if speed != _clip_speed(rest):
        return False
    head_start, head_end = head.get("source_start_us"), head.get("source_end_us")
    rest_start, rest_end = rest.get("source_start_us"), rest.get("source_end_us")
    if (
        not isinstance(head_start, int)
        or not isinstance(head_end, int)
        or not isinstance(rest_start, int)
        or not isinstance(rest_end, int)
        or any(isinstance(v, bool) for v in (head_start, head_end, rest_start, rest_end))
    ):
        return False
    source_tol = round(TRANSITION_EPS_US * max(1, speed / 1000))
    if head.get("reverse_playback"):
        return abs(rest_end - head_start) <= source_tol
    return abs(rest_start - head_end) <= source_tol

def _project_active_transitions(
    document: dict[str, Any],
    *,
    system_white_page_asset_ids: set[str] | frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    """Pure projection of OpenFilm's final-layout findTransitions rules.

    The trusted white-page asset set is supplied by the owning Core/page service; a
    user-authored clip field is deliberately not accepted as a white-page marker.
    """
    tracks = document.get("tracks")
    clips = document.get("clips")
    if not isinstance(tracks, list):
        tracks = []
    if not isinstance(clips, list):
        clips = []
    track_order = {
        track.get("id"): index for index, track in enumerate(tracks) if isinstance(track, dict)
    }
    ordered: list[dict[str, Any]] = []
    for track_id, track_index in track_order.items():
        lane = [
            clip for clip in clips if isinstance(clip, dict) and clip.get("track_id") == track_id
        ]
        lane.sort(key=lambda clip: (clip.get("timeline_start_us", 0), clip.get("order_index", 0)))
        ordered.extend(lane)
    # Keep the persisted clip order as a stable fallback for malformed/untracked inputs.
    ordered_ids = {clip.get("clip_id") for clip in ordered}
    ordered.extend(
        clip for clip in clips if isinstance(clip, dict) and clip.get("clip_id") not in ordered_ids
    )

    def is_white(clip: dict[str, Any]) -> bool:
        return clip.get("asset_id") in system_white_page_asset_ids

    incoming = [
        clip for clip in ordered
        if not is_white(clip) and (
            (_picture_fade(clip, "in") if _picture(clip) else _audio_fade(clip, "in")) > 0
            or (isinstance(clip.get("move_in"), dict) and clip["move_in"].get("duration_us", 0) > 0)
        )
    ]
    outgoing = sorted(ordered, key=lambda clip: not _picture(clip))
    used_outgoing: set[str] = set()
    used_incoming: set[str] = set()
    projected: list[dict[str, Any]] = []

    def duration_us(clip: dict[str, Any]) -> int:
        return clip.get("timeline_end_us", 0) - clip.get("timeline_start_us", 0)

    def find_rest(head: dict[str, Any]) -> dict[str, Any] | None:
        group = head.get("link_group_id")
        if not group:
            return None
        for candidate in ordered:
            if candidate is head or candidate.get("track_id") == head.get("track_id"):
                continue
            if candidate.get("link_group_id") != group:
                continue
            if (
                abs(candidate.get("timeline_start_us", 0) - head.get("timeline_end_us", 0))
                > TRANSITION_EPS_US
            ):
                continue
            if candidate.get("asset_kind") != head.get("asset_kind") or candidate.get(
                "asset_id"
            ) != head.get("asset_id"):
                continue
            if _source_edge_contiguous(head, candidate):
                return candidate
        return None

    for out_clip in outgoing:
        out_id = out_clip.get("clip_id")
        if not isinstance(out_id, str) or out_id in used_outgoing or is_white(out_clip):
            continue
        out_picture = _picture(out_clip)
        out_track = track_order.get(out_clip.get("track_id"), 10**9)
        for in_clip in incoming:
            in_id = in_clip.get("clip_id")
            if (
                not isinstance(in_id, str)
                or in_id == out_id
                or in_id in used_incoming
                or is_white(in_clip)
            ):
                continue
            if _picture(in_clip) != out_picture:
                continue
            in_track = track_order.get(in_clip.get("track_id"), 10**9)
            lap = out_clip.get("timeline_end_us", 0) - in_clip.get("timeline_start_us", 0)
            move_in = in_clip.get("move_in") if isinstance(in_clip.get("move_in"), dict) else None
            in_fade = _picture_fade(in_clip, "in") if out_picture else _audio_fade(in_clip, "in")
            out_fade = (
                _picture_fade(out_clip, "out") if out_picture else _audio_fade(out_clip, "out")
            )
            moved = bool(
                out_picture and move_in and lap > TRANSITION_EPS_US and in_track < out_track
                and abs(move_in.get("duration_us", -10**30) - lap) <= TRANSITION_EPS_US
            )
            overlap = moved or (
                lap > TRANSITION_EPS_US
                and in_track != out_track
                and abs(in_fade - lap) <= TRANSITION_EPS_US
                and (
                    abs(out_fade - lap) <= TRANSITION_EPS_US
                    or (out_picture and out_fade <= TRANSITION_EPS_US and in_track < out_track)
                )
            )
            touch = (
                out_fade > 0
                and abs(in_clip.get("timeline_start_us", 0) - out_clip.get("timeline_end_us", 0))
                <= TRANSITION_EPS_US
                and in_track == out_track
            )
            if not overlap and not touch:
                continue
            if moved:
                kind = "move"
            elif overlap:
                kind = "dissolve" if out_picture else "crossfade"
            else:
                kind = "dip-black"
            start_us = (
                in_clip["timeline_start_us"] if overlap else out_clip["timeline_end_us"] - out_fade
            )
            end_us = (
                out_clip["timeline_end_us"] if overlap else in_clip["timeline_start_us"] + in_fade
            )
            white_clip = None
            if touch and out_picture:
                white_clip = next((
                    candidate for candidate in ordered
                    if is_white(candidate)
                    and abs(candidate.get("timeline_start_us", 0) - start_us) <= TRANSITION_EPS_US
                    and abs(candidate.get("timeline_end_us", 0) - end_us) <= TRANSITION_EPS_US
                ), None)
                if white_clip is not None:
                    kind = "dip-white"
            rest = find_rest(in_clip) if overlap else None
            on_clip = out_clip if rest is not None or not overlap else in_clip
            pair_key = f"{out_id}\0{in_id}"
            pair_hash = hashlib.sha256(pair_key.encode("utf-8")).hexdigest()
            item: dict[str, Any] = {
                "transition_id": f"transition_{pair_hash[:24]}",
                "outgoing_clip_id": out_id,
                "incoming_clip_id": in_id,
                "kind": kind,
                "start_us": start_us,
                "end_us": end_us,
                "cut_us": out_clip["timeline_end_us"],
                "on_clip_id": on_clip["clip_id"],
            }
            if rest is not None:
                item["rest_clip_id"] = rest["clip_id"]
            if white_clip is not None:
                item["white_page_asset_id"] = white_clip["asset_id"]
            if isinstance(move_in, dict):
                item["incoming_move_preset_id"] = move_in["preset_id"]
            move_out = out_clip.get("move_out")
            if isinstance(move_out, dict):
                item["outgoing_move_preset_id"] = move_out["preset_id"]
            projected.append(item)
            used_outgoing.add(out_id)
            used_incoming.add(in_id)
            break

    # A linked picture transition owns its matching sound crossfade; don't show a second mark.
    pictures = [
        item
        for item in projected
        if _picture(next(c for c in ordered if c["clip_id"] == item["outgoing_clip_id"]))
    ]
    clip_by_id = {clip.get("clip_id"): clip for clip in ordered}
    return [
        item
        for item in projected
        if _picture(clip_by_id[item["outgoing_clip_id"]])
        or not any(
            clip_by_id[picture["outgoing_clip_id"]].get("link_group_id")
            and clip_by_id[picture["outgoing_clip_id"]].get("link_group_id")
            == clip_by_id[item["outgoing_clip_id"]].get("link_group_id")
            and clip_by_id[picture["incoming_clip_id"]].get("link_group_id")
            and clip_by_id[picture["incoming_clip_id"]].get("link_group_id")
            == clip_by_id[item["incoming_clip_id"]].get("link_group_id")
            for picture in pictures
        )
    ]

def _normalize_transition_facts(clip: dict[str, Any]) -> None:
    """Validate and canonicalize persisted picture transition facts in-place."""
    duration = clip.get("timeline_end_us", 0) - clip.get("timeline_start_us", 0)
    fields = ("picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out")
    if clip.get("asset_kind") == "audio" and any(field in clip for field in fields):
        raise DomainError("TIMELINE_INVALID", "音频片段不能带画面转场来源事实")
    for field in fields[:2]:
        if field not in clip:
            continue
        value = _integer(clip[field], "画面淡变时长不合法")
        if value < 0 or value > duration:
            raise DomainError("TIMELINE_TRANSITION_INVALID", "画面淡变时长超出片段范围")
        if value == 0:
            clip.pop(field, None)
        else:
            clip[field] = value
    for field in fields[2:]:
        if field not in clip:
            continue
        value = clip[field]
        if not isinstance(value, dict):
            raise DomainError("TIMELINE_INVALID", "运动转场事实不合法")
        _exact_keys(value, {"preset_id", "duration_us"})
        preset_id = _enum(value.get("preset_id"), TRANSITION_MOVE_PRESET_IDS, "运动转场预设不合法")
        move_duration = _integer(value.get("duration_us"), "运动转场时长不合法")
        if move_duration < 0 or move_duration > duration:
            raise DomainError("TIMELINE_TRANSITION_INVALID", "运动转场时长超出片段范围")
        if move_duration == 0:
            clip.pop(field, None)
        else:
            clip[field] = {"preset_id": preset_id, "duration_us": move_duration}
    if clip.get("picture_fade_in_us", 0) + clip.get("picture_fade_out_us", 0) > duration:
        raise DomainError("TIMELINE_TRANSITION_INVALID", "画面淡入淡出总时长不得超过片段时长")

def _clamp_transition_facts_to_duration(clip: dict[str, Any]) -> None:
    """Keep clip-local transition facts valid when editing operations change clip duration."""
    if clip.get("asset_kind") == "audio":
        for field in ("picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out"):
            clip.pop(field, None)
        return
    duration = max(int(clip.get("timeline_end_us", 0)) - int(clip.get("timeline_start_us", 0)), 0)
    for field in ("picture_fade_in_us", "picture_fade_out_us"):
        value = clip.get(field)
        if not isinstance(value, int) or isinstance(value, bool):
            clip.pop(field, None)
            continue
        clamped = min(value, duration)
        if clamped <= 0:
            clip.pop(field, None)
        else:
            clip[field] = clamped
    fade_in = clip.get("picture_fade_in_us", 0)
    fade_out = clip.get("picture_fade_out_us", 0)
    if fade_in + fade_out > duration:
        if duration <= 0:
            clip.pop("picture_fade_in_us", None)
            clip.pop("picture_fade_out_us", None)
        else:
            total = fade_in + fade_out
            new_in = (fade_in * duration) // total
            new_out = duration - new_in
            if new_in > 0:
                clip["picture_fade_in_us"] = new_in
            else:
                clip.pop("picture_fade_in_us", None)
            if new_out > 0:
                clip["picture_fade_out_us"] = new_out
            else:
                clip.pop("picture_fade_out_us", None)
    for field in ("move_in", "move_out"):
        move = clip.get(field)
        if not isinstance(move, dict):
            clip.pop(field, None)
            continue
        move_dur = move.get("duration_us")
        if not isinstance(move_dur, int) or isinstance(move_dur, bool):
            clip.pop(field, None)
            continue
        clamped = min(move_dur, duration)
        if clamped <= 0:
            clip.pop(field, None)
        elif clamped != move_dur:
            clip[field] = {**move, "duration_us": clamped}

def _normalize_legacy_transition_identities(document: dict[str, Any]) -> None:
    """Ensure legacy transitions missing `incoming_clip_id` surface explicitly as null/dormant."""
    transitions = document.get("transitions")
    if not isinstance(transitions, list):
        return
    for item in transitions:
        if isinstance(item, dict) and "incoming_clip_id" not in item:
            item["incoming_clip_id"] = None

def _validate_caption_style(style: Any, font_families: set[str] | None = None) -> dict[str, Any]:
    """校验字幕样式覆盖并返回规范化副本（部分字段；见设计 §1.1）。

    气泡/花字扩展（M2-B4 收官）：back_color/border_style/shadow（气泡底衬）
    与 fx_preset（花字模板枚举，服务端展开固定标签序列）。
    font_families（多字体）= 注册字体族白名单；None = 跳过白名单（旧测试）。
    """
    if not isinstance(style, dict) or not style:
        raise DomainError("TIMELINE_INVALID", "字幕样式覆盖不能为空")
    allowed = {
        "font_name", "font_size", "primary_color", "outline_color", "outline",
        "alignment", "margin_v", "letter_spacing", "bold", "italic", "underline",
        "pos_x", "pos_y",
        "back_color", "border_style", "shadow", "fx_preset",
    }
    if set(style) - allowed:
        raise DomainError("TIMELINE_INVALID", "字幕样式字段不合法")
    result: dict[str, Any] = {}
    font_name = style.get("font_name")
    if font_name is not None:
        if not isinstance(font_name, str) or not 0 < len(font_name) <= 60:
            raise DomainError("TIMELINE_INVALID", "字体名称不合法")
        if font_families is not None and font_name not in font_families:
            raise DomainError("TIMELINE_INVALID", "字体未注册（仅内置字体可选）")
        result["font_name"] = font_name
    font_size = style.get("font_size")
    if font_size is not None:
        if isinstance(font_size, bool) or not isinstance(font_size, int):
            raise DomainError("TIMELINE_INVALID", "字号不合法")
        low, high = CAPTION_STYLE_FONT_RANGE
        if not low <= font_size <= high:
            raise DomainError("TIMELINE_INVALID", f"字号需在 {low}-{high} 之间")
        result["font_size"] = font_size
    for color_key in ("primary_color", "outline_color"):
        color = style.get(color_key)
        if color is not None:
            if (
                not isinstance(color, str)
                or not re.fullmatch(r"&H[0-9A-Fa-f]{8}", color)
            ):
                raise DomainError("TIMELINE_INVALID", "字幕颜色需为 &Haabbggrr 格式")
            result[color_key] = color
    outline = style.get("outline")
    if outline is not None:
        if isinstance(outline, bool) or not isinstance(outline, int):
            raise DomainError("TIMELINE_INVALID", "描边宽度不合法")
        low, high = CAPTION_STYLE_OUTLINE_RANGE
        if not low <= outline <= high:
            raise DomainError("TIMELINE_INVALID", f"描边宽度需在 {low}-{high} 之间")
        result["outline"] = outline
    alignment = style.get("alignment")
    if alignment is not None:
        if (
            isinstance(alignment, bool)
            or not isinstance(alignment, int)
            or alignment not in CAPTION_STYLE_ALIGNMENT
        ):
            raise DomainError("TIMELINE_INVALID", "字幕对齐需为 ASS numpad 1-9")
        result["alignment"] = alignment
    letter_spacing = style.get("letter_spacing")
    if letter_spacing is not None:
        if (
            isinstance(letter_spacing, bool)
            or not isinstance(letter_spacing, (int, float))
            or not 0 <= letter_spacing <= 50
        ):
            raise DomainError("TIMELINE_INVALID", "字间距需在 0-50 之间")
        result["letter_spacing"] = float(letter_spacing)
    for flag_key in ("bold", "italic", "underline"):
        flag = style.get(flag_key)
        if flag is None:
            continue
        if not isinstance(flag, bool):
            raise DomainError("TIMELINE_INVALID", "样式开关需为布尔值")
        result[flag_key] = flag
    margin_v = style.get("margin_v")
    if margin_v is not None:
        if isinstance(margin_v, bool) or not isinstance(margin_v, int):
            raise DomainError("TIMELINE_INVALID", "字幕边距不合法")
        low, high = CAPTION_STYLE_MARGIN_RANGE
        if not low <= margin_v <= high:
            raise DomainError("TIMELINE_INVALID", f"字幕边距需在 {low}-{high} 之间")
        result["margin_v"] = margin_v
    for pos_key in ("pos_x", "pos_y"):
        pos = style.get(pos_key)
        if pos is None:
            continue
        if isinstance(pos, bool) or not isinstance(pos, (int, float)):
            raise DomainError("TIMELINE_INVALID", "自定义坐标需为 0-1 比率或 null")
        if not 0 <= pos <= 1:
            raise DomainError("TIMELINE_INVALID", "自定义坐标需为 0-1 比率或 null")
        result[pos_key] = float(pos)
    # 气泡：底衬色（ASS &Haabbggrr，同既有颜色格式）+ BorderStyle 枚举
    # （1=描边+阴影 3=不透明底衬块）+ 底衬深度 shadow。
    back_color = style.get("back_color")
    if back_color is not None:
        if (
            not isinstance(back_color, str)
            or not re.fullmatch(r"&H[0-9A-Fa-f]{8}", back_color)
        ):
            raise DomainError("TIMELINE_INVALID", "字幕颜色需为 &Haabbggrr 格式")
        result["back_color"] = back_color
    border_style = style.get("border_style")
    if border_style is not None:
        if (
            isinstance(border_style, bool)
            or not isinstance(border_style, int)
            or border_style not in (1, 3)
        ):
            raise DomainError("TIMELINE_INVALID", "字幕底衬样式需为 1（描边）或 3（底衬块）")
        result["border_style"] = border_style
    shadow = style.get("shadow")
    if shadow is not None:
        if isinstance(shadow, bool) or not isinstance(shadow, int):
            raise DomainError("TIMELINE_INVALID", "阴影深度不合法")
        if not 0 <= shadow <= 10:
            raise DomainError("TIMELINE_INVALID", "阴影深度需在 0-10 之间")
        result["shadow"] = shadow
    # 花字：模板枚举（服务端展开固定标签序列；与基础色控件互斥由渲染后置
    # 覆盖 + UI 禁用表达）。
    fx_preset = style.get("fx_preset")
    if fx_preset is not None:
        if fx_preset not in CAPTION_FX_PRESETS:
            raise DomainError("TIMELINE_INVALID", "花字模板不合法")
        result["fx_preset"] = fx_preset
    return result

def _clip_speed(clip: dict[str, Any]) -> int:
    speed = clip.get("speed_milli", 1000)
    if isinstance(speed, bool) or not isinstance(speed, int):
        raise DomainError("TIMELINE_INVALID", "片段速度不合法")
    return speed

def _clip_timeline_duration_us(
    source_start: int | None, source_end: int | None, speed_milli: int
) -> int:
    """时间线时长 = 源范围时长 / 速度（round-half-even 向下取整保护最小 1us）。"""
    if source_start is None or source_end is None:
        raise DomainError("TIMELINE_INVALID", "源范围缺失")
    if speed_milli == 1000:
        return source_end - source_start
    return max(1, round((source_end - source_start) * 1000 / speed_milli))

def _round_half_up_ratio(numerator: int, denominator: int) -> int:
    if denominator <= 0 or numerator < 0:
        raise DomainError("TIMELINE_INVALID", "时间映射参数不合法")
    return (2 * numerator + denominator) // (2 * denominator)

def _source_to_timeline_us(clip: dict[str, Any], source_us: int) -> int:
    source_start = clip.get("source_start_us")
    source_end = clip.get("source_end_us")
    if not isinstance(source_start, int) or not isinstance(source_end, int):
        raise DomainError("TIMELINE_INVALID", "字幕来源片段缺少源时间范围")
    speed = _clip_speed(clip)
    source_delta = (
        source_end - source_us if clip.get("reverse_playback") else source_us - source_start
    )
    if source_delta < 0:
        raise DomainError("TIMELINE_INVALID", "字幕来源时间映射越界")
    return int(clip["timeline_start_us"]) + _round_half_up_ratio(source_delta * 1000, speed)

def _caption_cut_index(text: str, ratio: float) -> int:
    """Choose a surrogate-safe OpenFilm-like word/CJK boundary near the time ratio."""
    if len(text) < 2:
        raise DomainError("TIMELINE_INVALID", "字幕文本过短，无法拆分")
    target = max(1, min(len(text) - 1, _round_half_up_ratio(int(ratio * 1_000_000), 1_000_000)))
    boundaries: set[int] = set()
    for index in range(1, len(text)):
        if text[index - 1].isspace():
            boundaries.add(index)
        elif "\u3400" <= text[index - 1] <= "\u9fff" or "\u3400" <= text[index] <= "\u9fff":
            boundaries.add(index)
    legal = []
    for boundary in boundaries:
        candidate = boundary
        while candidate < len(text) - 1 and text[candidate] in _CLOSING_PUNCTUATION:
            candidate += 1
        if 0 < candidate < len(text):
            legal.append(candidate)
    if legal:
        return min(legal, key=lambda candidate: (abs(candidate - target), candidate))
    # Python indexes Unicode code points, so this fallback cannot split a surrogate pair.
    return target

def _mapping(value: Any, message: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise DomainError("TIMELINE_INVALID", message)
    return value

def _identifier(value: Any, message: str) -> str:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 128
        or any(not (char.isascii() and (char.isalnum() or char in "_-")) for char in value)
    ):
        raise DomainError("TIMELINE_INVALID", message)
    return value

def _integer(value: Any, message: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool):
        raise DomainError("TIMELINE_INVALID", message)
    return value

def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)

def _float_value(value: Any, message: str) -> float:
    if not _number(value):
        raise DomainError("TIMELINE_INVALID", message)
    return float(value)

def _split_fade_pair(left: dict[str, Any], right: dict[str, Any]) -> None:
    """Keep incoming edge facts on the left half and outgoing facts on the right.

    A split must not synthesize fades at the internal cut. Motion-in is incoming;
    motion-out is outgoing, matching the fade ownership.
    """
    audio_left = left.get("audio")
    if isinstance(audio_left, dict):
        audio_left.pop("fade_out_us", None)
    audio_right = right.get("audio")
    if isinstance(audio_right, dict):
        audio_right.pop("fade_in_us", None)
    left.pop("picture_fade_out_us", None)
    right.pop("picture_fade_in_us", None)
    left.pop("move_out", None)
    right.pop("move_in", None)
    _clamp_transition_facts_to_duration(left)
    _clamp_transition_facts_to_duration(right)

def _remap_transition_outgoing_after_split(
    document: dict[str, Any], old_clip_id: str, right_clip_id: str
) -> None:
    """The outgoing edge belongs to the right half; incoming identity stays left."""
    for transition in document.get("transitions", []):
        if isinstance(transition, dict) and transition.get("after_clip_id") == old_clip_id:
            transition["after_clip_id"] = right_clip_id

def _fade_carried(
    base: dict[str, Any], source: dict[str, Any], side: str
) -> dict[str, Any]:
    """拆剪辑派生 A1 段时，淡入只留在前半段、淡出只留在后半段。

    两段都带齐会把一次淡变变成中间两次突兀的渐变（切点处各淡一半）。
    """
    keep = "fade_in_us" if side == "in" else "fade_out_us"
    if keep in source:
        base[keep] = source[keep]
    return base

def _fade_value(value: Any, message: str) -> int:
    """音频淡入/淡出时长：非负整数微秒（bool 是 int 子类，必须排除）。"""
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise DomainError("TIMELINE_INVALID", message)
    return value

def _enum(value: Any, allowed: Collection[str], message: str) -> str:
    if not isinstance(value, str) or value not in allowed:
        raise DomainError("TIMELINE_INVALID", message)
    return value

def _padding(value: Any) -> int:
    value = _integer(value, "保护边界不合法")
    if not 0 <= value <= MAX_PADDING_US:
        raise DomainError("TIMELINE_SOURCE_INVALID", "保护边界需为 0-300ms")
    return value

def _summary(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise DomainError("TIMELINE_INVALID", "Revision 摘要不能为空")
    return value

def _caption_text(value: Any) -> str:
    if not isinstance(value, str) or not 1 <= len(value) <= 200 or not value.strip():
        raise DomainError("TIMELINE_INVALID", "字幕文本需为 1-200 个字符")
    if any(unicodedata.category(char) in {"Cc", "Cs"} for char in value):
        raise DomainError("TIMELINE_INVALID", "字幕文本包含非法控制字符")
    return value

def _validate_duplicate_clip_snapshot(snapshot: Any, source_id: str) -> dict[str, Any]:
    if not isinstance(snapshot, dict):
        raise DomainError("TIMELINE_INVALID", "Clip 剪贴板快照必须是对象")
    optional = {
        "speed_milli", "reverse_playback", "keyframes", "transform", "mask", "keying",
        "link_group_id",
    }
    _exact_keys(
        snapshot,
        {
            "clip_id", "track_id", "order_index", "asset_id", "asset_kind",
            "source_start_us", "source_end_us", "timeline_start_us", "timeline_end_us",
            "layout", "audio",
        } | optional,
        optional=optional,
    )
    if _identifier(snapshot.get("clip_id"), "Clip 快照 ID 不合法") != source_id:
        raise DomainError("TIMELINE_INVALID", "Clip 快照 ID 与来源不匹配")
    _identifier(snapshot.get("track_id"), "Clip 快照轨道 ID 不合法")
    _identifier(snapshot.get("asset_id"), "Clip 快照素材 ID 不合法")
    order_index = snapshot.get("order_index")
    if isinstance(order_index, bool) or not isinstance(order_index, int) or order_index < 0:
        raise DomainError("TIMELINE_INVALID", "Clip 快照顺序不合法")
    asset_kind = _enum(
        snapshot.get("asset_kind"), {"video", "audio", "image"}, "Clip 快照素材类型不合法"
    )
    timeline_start = _integer(snapshot.get("timeline_start_us"), "Clip 快照时间不合法")
    timeline_end = _integer(snapshot.get("timeline_end_us"), "Clip 快照时间不合法")
    if timeline_start < 0 or not timeline_start < timeline_end <= MAX_IMAGE_US:
        raise DomainError("TIMELINE_INVALID", "Clip 快照时间范围不合法")
    duration = timeline_end - timeline_start
    source_start, source_end = snapshot.get("source_start_us"), snapshot.get("source_end_us")
    if asset_kind == "image":
        if source_start is not None or source_end is not None or duration < MIN_IMAGE_US:
            raise DomainError("TIMELINE_INVALID", "图片 Clip 快照源区间不合法")
    else:
        if (
            isinstance(source_start, bool) or not isinstance(source_start, int)
            or isinstance(source_end, bool) or not isinstance(source_end, int)
            or not 0 <= source_start < source_end <= MAX_IMAGE_US
            or source_end - source_start < MIN_VIDEO_US
        ):
            raise DomainError("TIMELINE_INVALID", "视频/音频 Clip 快照源区间不合法")
    _enum(snapshot.get("layout"), LAYOUTS, "Clip 快照布局不合法")
    audio = snapshot.get("audio")
    if not isinstance(audio, dict):
        raise DomainError("TIMELINE_INVALID", "Clip 快照音频设置不合法")
    _exact_keys(
        audio,
        {"enabled", "gain_db", "fade_in_us", "fade_out_us"},
        optional={"fade_in_us", "fade_out_us"},
    )
    if not isinstance(audio.get("enabled"), bool):
        raise DomainError("TIMELINE_INVALID", "Clip 快照音频状态不合法")
    gain = _float_value(audio.get("gain_db"), "Clip 快照音量不合法")
    if not -60 <= gain <= 12:
        raise DomainError("TIMELINE_INVALID", "Clip 快照音量不合法")
    for field in ("fade_in_us", "fade_out_us"):
        if field in audio:
            _fade_value(audio[field], "Clip 快照淡变时长不合法")
    speed = _clip_speed(snapshot)
    if not MIN_SPEED_MILLI <= speed <= MAX_SPEED_MILLI:
        raise DomainError("TIMELINE_INVALID", "Clip 快照速度不合法")
    reverse = snapshot.get("reverse_playback", False)
    if not isinstance(reverse, bool) or (reverse and asset_kind != "video"):
        raise DomainError("TIMELINE_INVALID", "Clip 快照倒放状态不合法")
    if asset_kind in ("video", "audio"):
        if duration != _clip_timeline_duration_us(source_start, source_end, speed):
            raise DomainError("TIMELINE_INVALID", "Clip 快照源范围与时间线时长不匹配")
        if asset_kind == "audio" and not audio["enabled"]:
            raise DomainError("TIMELINE_INVALID", "音频 Clip 快照必须启用音频")
    elif audio["enabled"] or "speed_milli" in snapshot and speed != 1000 or reverse:
        raise DomainError("TIMELINE_INVALID", "图片 Clip 快照包含不支持的音频或速度状态")
    if "keyframes" in snapshot:
        keyframes = snapshot["keyframes"]
        if (
            not isinstance(keyframes, dict)
            or not keyframes
            or set(keyframes) - set(KEYFRAME_PROPERTIES)
        ):
            raise DomainError("TIMELINE_INVALID", "Clip 快照关键帧结构不合法")
        for property_name, track in keyframes.items():
            if not isinstance(track, dict):
                raise DomainError("TIMELINE_INVALID", "Clip 快照关键帧结构不合法")
            _validate_keyframe_track(track.get("frames"), property_name, duration)
    for field in ("transform", "mask", "keying"):
        if field in snapshot and not isinstance(snapshot[field], dict):
            raise DomainError("TIMELINE_INVALID", f"Clip 快照 {field} 字段不合法")
    if "link_group_id" in snapshot:
        link_id = snapshot["link_group_id"]
        if not isinstance(link_id, str) or not link_id:
            raise DomainError("TIMELINE_INVALID", "Clip 快照链接组 ID 不合法")
    return snapshot

def _validate_duplicate_caption_snapshot(snapshot: Any, source_id: str) -> dict[str, Any]:
    if not isinstance(snapshot, dict):
        raise DomainError("TIMELINE_INVALID", "字幕剪贴板快照必须是对象")
    _exact_keys(
        snapshot,
        {
            "caption_id", "track_id", "source_clip_id", "start_us", "end_us", "text",
            "preset_id", "origin", "edited", "source_segment_ids", "style_override",
        },
        optional={"style_override"},
    )
    if _identifier(snapshot.get("caption_id"), "字幕快照 ID 不合法") != source_id:
        raise DomainError("TIMELINE_INVALID", "字幕快照 ID 与来源不匹配")
    if snapshot.get("track_id") != CAPTION_TRACK_ID:
        raise DomainError("TIMELINE_INVALID", "字幕快照轨道不合法")
    source_clip_id = snapshot.get("source_clip_id")
    if source_clip_id is not None:
        _identifier(source_clip_id, "字幕快照来源 Clip ID 不合法")
    start = _integer(snapshot.get("start_us"), "字幕快照时间不合法")
    end = _integer(snapshot.get("end_us"), "字幕快照时间不合法")
    if start < 0 or not start < end <= MAX_IMAGE_US or end - start < MIN_CAPTION_US:
        raise DomainError("TIMELINE_INVALID", "字幕快照时间范围不合法")
    _caption_text(snapshot.get("text"))
    _enum(snapshot.get("preset_id"), CAPTION_PRESETS, "字幕快照预设不合法")
    origin = snapshot.get("origin")
    if (
        not isinstance(origin, str)
        or origin not in {"transcript", "user"}
        or not isinstance(snapshot.get("edited"), bool)
    ):
        raise DomainError("TIMELINE_INVALID", "字幕快照来源不合法")
    segment_ids = snapshot.get("source_segment_ids")
    if (
        not isinstance(segment_ids, list)
        or any(not isinstance(value, str) for value in segment_ids)
        or len(set(segment_ids)) != len(segment_ids)
        or origin == "transcript" and (source_clip_id is None or not segment_ids)
        or origin == "user" and (source_clip_id is not None or segment_ids)
    ):
        raise DomainError("TIMELINE_INVALID", "字幕快照来源引用不合法")
    for segment_id in segment_ids:
        _identifier(segment_id, "字幕快照 Segment ID 不合法")
    if "style_override" in snapshot:
        _validate_caption_style(snapshot["style_override"])
    return snapshot

def _clip(document: dict[str, Any], clip_id: Any) -> dict[str, Any]:
    clip_id = _identifier(clip_id, "Clip ID 不合法")
    for clip in document["clips"]:
        if clip["clip_id"] == clip_id:
            return clip
    raise DomainError("TIMELINE_CLIP_NOT_FOUND", "Timeline Clip 不存在")

def _transition(document: dict[str, Any], transition_id: Any) -> dict[str, Any]:
    transition_id = _identifier(transition_id, "转场 ID 不合法")
    for transition in document.get("transitions", []):
        if transition["transition_id"] == transition_id:
            return transition
    raise DomainError("TIMELINE_TRANSITION_INVALID", "转场不存在")

def _transition_successor(
    clips: list[dict[str, Any]], anchor: dict[str, Any]
) -> dict[str, Any]:
    """同轨时间序中 anchor 的直接后继；转场要求其为同轨可转场片段。

    P231：转场锚定从「V1 邻接」放宽为「同轨邻接」——每条视觉轨内部独立
    判定时间序后继（V1 轨 = 同轨特例，行为不变）。自由定位下列表顺序不再
    等于时间顺序，后继按 timeline_start_us 排序取。
    """
    track_id = anchor.get("track_id")
    same_track = sorted(
        (c for c in clips if c.get("track_id") == track_id),
        key=lambda c: c["timeline_start_us"],
    )
    index = same_track.index(anchor)
    if index + 1 >= len(same_track):
        raise DomainError("TIMELINE_TRANSITION_INVALID", "转场需要一个后继片段")
    return same_track[index + 1]

def _validate_keyframe_track(
    frames: Any, property_name: str, clip_duration_us: int
) -> list[dict[str, Any]]:
    """校验单属性关键帧帧列表并返回规范化副本（见设计 §1.1/§1.3）。"""
    if not isinstance(frames, list) or not frames:
        raise DomainError("TIMELINE_INVALID", "关键帧帧列表不能为空")
    if len(frames) > KEYFRAME_MAX_FRAMES:
        raise DomainError("TIMELINE_INVALID", f"关键帧最多 {KEYFRAME_MAX_FRAMES} 帧")
    result: list[dict[str, Any]] = []
    previous_t = -1
    for frame in frames:
        if not isinstance(frame, dict):
            raise DomainError("TIMELINE_INVALID", "关键帧不合法")
        allowed = {"t_us", "x", "y", "v"}
        if set(frame) - allowed or not frame:
            raise DomainError("TIMELINE_INVALID", "关键帧字段不合法")
        t_us = frame.get("t_us")
        if isinstance(t_us, bool) or not isinstance(t_us, int):
            raise DomainError("TIMELINE_INVALID", "关键帧时间不合法")
        if t_us <= previous_t:
            raise DomainError("TIMELINE_INVALID", "关键帧时间必须严格递增")
        if t_us > clip_duration_us:
            raise DomainError("TIMELINE_INVALID", "关键帧时间超出片段时长")
        previous_t = t_us
        entry: dict[str, Any] = {"t_us": t_us}
        if property_name == "position":
            for axis in ("x", "y"):
                value = frame.get(axis)
                if not isinstance(value, (int, float)) or isinstance(value, bool):
                    raise DomainError("TIMELINE_INVALID", "位置关键帧坐标不合法")
                if not -0.5 <= value <= 0.5:
                    raise DomainError("TIMELINE_INVALID", "位置坐标需在画布半径 ±0.5 内")
                entry[axis] = float(value)
        else:
            v_value = frame.get("v")
            if not isinstance(v_value, (int, float)) or isinstance(v_value, bool):
                raise DomainError("TIMELINE_INVALID", "关键帧数值不合法")
            if "x" in frame or "y" in frame:
                raise DomainError("TIMELINE_INVALID", "该属性关键帧不含坐标字段")
            low, high = KEYFRAME_RANGES[property_name]
            if not low <= v_value <= high:
                raise DomainError("TIMELINE_INVALID", f"关键帧数值需在 {low}-{high} 内")
            entry["v"] = float(v_value)
        result.append(entry)
    return result

def _remap_clip_keyframes(
    clip: dict[str, Any], old_duration_us: int, new_duration_us: int
) -> None:
    """片段时长变化时按比例重映射全部关键帧时间（保持相对位置）。"""
    keyframes = clip.get("keyframes")
    if not keyframes or old_duration_us <= 0:
        return
    for track in keyframes.values():
        for frame in track["frames"]:
            frame["t_us"] = round(frame["t_us"] * new_duration_us / old_duration_us)

def _split_clip_keyframes(
    clip: dict[str, Any], right: dict[str, Any], split_t_us: int
) -> None:
    """拆分时把关键帧按拆分点切分归两侧（边界帧克隆到右段归零时间轴）。"""
    keyframes = clip.get("keyframes")
    if not keyframes:
        return
    right_keyframes: dict[str, Any] = {}
    for property_name, track in keyframes.items():
        left_frames = []
        right_frames = []
        for frame in track["frames"]:
            if frame["t_us"] <= split_t_us:
                left_frames.append(frame)
            else:
                shifted = dict(frame)
                shifted["t_us"] = frame["t_us"] - split_t_us
                right_frames.append(shifted)
        if not left_frames:
            # 全部在右侧：整属性移到右段。
            right_keyframes[property_name] = {"frames": right_frames}
            track["frames"] = []
        elif not right_frames:
            left_frames = left_frames
        else:
            track["frames"] = left_frames
            right_keyframes[property_name] = {"frames": right_frames}
    # 清理空轨道。
    for property_name in [name for name, track in keyframes.items() if not track["frames"]]:
        del keyframes[property_name]
    if right_keyframes:
        right["keyframes"] = right_keyframes
    if not keyframes:
        del clip["keyframes"]

def _caption(document: dict[str, Any], caption_id: Any) -> dict[str, Any]:
    caption_id = _identifier(caption_id, "Caption ID 不合法")
    for caption in document["captions"]:
        if caption["caption_id"] == caption_id:
            return caption
    raise DomainError("TIMELINE_CAPTION_NOT_FOUND", "Timeline Caption 不存在")

def _insert_index(value: Any, length: int) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= length:
        raise DomainError("TIMELINE_INVALID", "插入位置不合法")
    return value

def _cursor(value: str | None) -> int:
    if value is None:
        return 0
    if not value.isdigit():
        raise DomainError("TIMELINE_INVALID", "cursor 参数不合法")
    return int(value)

def _exact_keys(
    value: dict[str, Any], allowed: set[str], *, optional: set[str] | None = None
) -> None:
    optional = optional or set()
    required = allowed - optional
    if set(value) - allowed or not required <= set(value):
        raise DomainError("TIMELINE_INVALID", "请求字段不符合 Timeline v1 契约")


class TimelineValidationMixin(TimelineOpsTrackOperations):
    @staticmethod
    def _require_schema(request: dict[str, Any]) -> None:
        if request.get("schema_version") != 1:
            raise DomainError("TIMELINE_INVALID", "schema_version 必须为 1")

    def _normalize_and_validate(
        self,
        db: sqlite3.Connection,
        document: dict[str, Any],
        previous_document: dict[str, Any] | None = None,
    ) -> None:
        """校验文档；previous_document 为基线文档（patch 类路径必须传）。

        区分「保留既有引用」与「引入新引用」：素材文件缺失时，若 clip 在基线里
        已存在且 asset_id 未变，则放行——否则「删除坏引用」这个唯一能自救的
        操作会被校验自己挡住（2026-10 事故：删片段被拒 ⇒ 素材仍被引用 ⇒
        素材删不掉，项目永久不可操作）。新增 clip 或改动 asset_id 仍按新引用
        fail-closed 校验。
        """
        retained_assets: dict[str, str] = {}
        if previous_document is not None:
            retained_assets = {
                clip["clip_id"]: clip["asset_id"]
                for clip in previous_document.get("clips") or []
                if isinstance(clip, dict)
                and isinstance(clip.get("clip_id"), str)
                and isinstance(clip.get("asset_id"), str)
            }
        _exact_keys(
            document,
            {
                "schema_version",
                "project_id",
                "canvas",
                "tracks",
                "clips",
                "captions",
                "provenance",
                "locked_elements",
                "transitions",
            },
            optional={"locked_elements", "transitions"},
        )
        document.setdefault("locked_elements", [])
        document.setdefault("transitions", [])
        self._normalize_tracks(document)
        self._normalize_timing(document, {})
        self._gc_unreachable_transitions(document)
        if document.get("schema_version") != 1:
            raise DomainError("TIMELINE_INVALID", "Timeline schema_version 必须为 1")
        _identifier(document.get("project_id"), "项目 ID 不合法")
        if document.get("canvas") != {
            "width": 1080,
            "height": 1920,
            "fps_num": 30,
            "fps_den": 1,
            "background_color": "#000000",
        }:
            raise DomainError("TIMELINE_INVALID", "Timeline 画布不符合 v1")
        tracks = document.get("tracks")
        # 固定顺序：视觉/文本动态轨、可选 C1、V1、A1、动态音频轨。
        if not isinstance(tracks, list) or len(tracks) < 2:
            raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法")
        track_ids = [track.get("id") for track in tracks]
        try:
            video_index = track_ids.index(MAIN_TRACK_ID)
            audio_index = track_ids.index(AUDIO_TRACK_ID)
        except ValueError as exc:
            raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法") from exc
        caption_index = track_ids.index(CAPTION_TRACK_ID) if CAPTION_TRACK_ID in track_ids else -1
        if (
            audio_index != video_index + 1
            or tracks[video_index].get("kind") != "video"
            or tracks[audio_index].get("kind") != "audio"
            or (caption_index != -1 and caption_index != video_index - 1)
            or any(track.get("kind") not in ("video", "text") for track in tracks[:video_index])
            or any(track.get("kind") != "audio" for track in tracks[audio_index:])
        ):
            raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法")
        if (
            len(set(track_ids)) != len(track_ids)
            or any(not isinstance(track_id, str) or not track_id for track_id in track_ids)
            or any(
                track_id in {MAIN_TRACK_ID, AUDIO_TRACK_ID}
                for track_id in track_ids
                if track_ids.count(track_id) > 1
            )
        ):
            raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法")
        for track in tracks:
            if not isinstance(track, dict):
                raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法")
            for flag in ("locked", "hidden", "muted", "solo"):
                if not isinstance(track.get(flag), bool):
                    raise DomainError("TIMELINE_INVALID", "Timeline 轨道标志不合法")
        for track in tracks:
            track_id = track.get("id")
            if track_id in {MAIN_TRACK_ID, AUDIO_TRACK_ID, CAPTION_TRACK_ID}:
                continue
            expected_kind = (
                "video"
                if isinstance(track_id, str) and track_id.startswith("V")
                else "text"
                if isinstance(track_id, str) and track_id.startswith("T")
                else "audio"
                if isinstance(track_id, str) and track_id.startswith("A")
                else None
            )
            if expected_kind is None or track.get("kind") != expected_kind:
                raise DomainError("TIMELINE_INVALID", "Timeline 轨道结构不合法")
        tracks_by_id = {track["id"]: track for track in tracks}
        clips = document.get("clips")
        captions = document.get("captions")
        if not isinstance(clips, list) or not isinstance(captions, list):
            raise DomainError("TIMELINE_INVALID", "Timeline clips/captions 不合法")
        clip_ids: set[str] = set()
        order_counters: dict[str, int] = {}
        for index, clip in enumerate(clips):
            if not isinstance(clip, dict) or clip.get("track_id") not in tracks_by_id:
                raise DomainError("TIMELINE_INVALID", "视频/音频轨片段不合法")
            _exact_keys(
                clip,
                {
                    "clip_id",
                    "track_id",
                    "order_index",
                    "asset_id",
                    "asset_kind",
                    "source_start_us",
                    "source_end_us",
                    "timeline_start_us",
                    "timeline_end_us",
                    "layout",
                    "audio",
                    "picture_fade_in_us",
                    "picture_fade_out_us",
                    "move_in",
                    "move_out",
                    "speed_milli",
                    "reverse_playback",
                    "keyframes",
                    "transform",
                    "mask",
                    "keying",
                    "link_group_id",
                },
                optional={
                    "speed_milli",
                    "reverse_playback",
                    "keyframes",
                    "transform",
                    "mask",
                    "keying",
                    "link_group_id",
                    "picture_fade_in_us",
                    "picture_fade_out_us",
                    "move_in",
                    "move_out",
                },
            )
            if "link_group_id" in clip and (
                not isinstance(clip.get("link_group_id"), str) or not clip.get("link_group_id")
            ):
                raise DomainError("TIMELINE_INVALID", "链接组 ID 不合法")
            clip_id = _identifier(clip.get("clip_id"), "Clip ID 不合法")
            if clip_id in clip_ids:
                raise DomainError("TIMELINE_INVALID", "Clip ID 重复")
            clip_ids.add(clip_id)
            timeline_start = _integer(clip.get("timeline_start_us"), "时间线开始时间不合法")
            timeline_end = _integer(clip.get("timeline_end_us"), "时间线结束时间不合法")
            if timeline_start < 0 or not timeline_start < timeline_end <= MAX_IMAGE_US:
                raise DomainError("TIMELINE_INVALID", "Clip 时间范围超出安全整数范围")
            _normalize_transition_facts(clip)
            asset = self._asset(
                db,
                document["project_id"],
                clip.get("asset_id"),
                allow_unavailable=(
                    previous_document is not None
                    and retained_assets.get(clip_id) == clip.get("asset_id")
                ),
            )
            if asset["kind"] != clip.get("asset_kind"):
                # as_audio 派生片段白名单（M3-3）：视频素材取音轨铺 A1——
                # clip.asset_kind=audio 但源素材是 video；audio.enabled=true
                # 由插入路径保证（无声视频在插入时已拒），此处防绕过。
                derived_audio = (
                    clip.get("asset_kind") == "audio"
                    and asset["kind"] == "video"
                    and bool((clip.get("audio") or {}).get("enabled"))
                )
                if not derived_audio:
                    raise DomainError("TIMELINE_INVALID", "Clip 素材类型不一致")
            track = tracks_by_id[clip["track_id"]]
            expected_track_kind = "audio" if clip.get("asset_kind") == "audio" else "video"
            if track.get("kind") != expected_track_kind:
                raise DomainError("TIMELINE_INVALID", "Clip 与轨道类型不匹配")
            counter = order_counters.setdefault(clip["track_id"], 0)
            if clip.get("order_index") != counter:
                raise DomainError("TIMELINE_INVALID", "Clip 顺序不合法")
            order_counters[clip["track_id"]] = counter + 1
            _enum(clip.get("layout"), LAYOUTS, "布局不合法")
            audio = clip.get("audio")
            if not isinstance(audio, dict) or not isinstance(audio.get("enabled"), bool):
                raise DomainError("TIMELINE_INVALID", "Clip 音频设置不合法")
            _exact_keys(
                audio,
                {"enabled", "gain_db", "fade_in_us", "fade_out_us"},
                optional={"fade_in_us", "fade_out_us"},
            )
            gain = _float_value(audio.get("gain_db"), "Clip 音频增益不合法")
            if not -60 <= gain <= 12:
                raise DomainError("TIMELINE_INVALID", "Clip 音频增益不合法")
            # 可选淡入/淡出：出现时必须合法；缺省保持（老文档无此键仍通过校验）。
            for field in ("fade_in_us", "fade_out_us"):
                if field in audio:
                    _fade_value(audio[field], "Clip 音频淡入淡出时长不合法")
            speed = clip.get("speed_milli", 1000)
            if (
                isinstance(speed, bool)
                or not isinstance(speed, int)
                or not MIN_SPEED_MILLI <= speed <= MAX_SPEED_MILLI
            ):
                raise DomainError("TIMELINE_INVALID", "Clip 速度不合法")
            reversed_flag = clip.get("reverse_playback", False)
            if not isinstance(reversed_flag, bool):
                raise DomainError("TIMELINE_INVALID", "Clip 倒放状态不合法")
            duration = timeline_end - timeline_start
            keyframes = clip.get("keyframes")
            if keyframes is not None:
                if (
                    not isinstance(keyframes, dict)
                    or not keyframes
                    or set(keyframes) - set(KEYFRAME_PROPERTIES)
                ):
                    raise DomainError("TIMELINE_INVALID", "Clip 关键帧结构不合法")
                for property_name, track in keyframes.items():
                    frames = track.get("frames") if isinstance(track, dict) else None
                    _validate_keyframe_track(frames, property_name, duration)
            transform = clip.get("transform")
            if transform is not None:
                _exact_keys(
                    transform,
                    {"x", "y", "scale", "rotate", "opacity"},
                    optional={"x", "y", "scale", "rotate", "opacity"},
                )
                tx = transform.get("x")
                ty = transform.get("y")
                if tx is not None and not (
                    isinstance(tx, (int, float)) and not isinstance(tx, bool) and 0 <= tx <= 1
                ):
                    raise DomainError("TIMELINE_INVALID", "Clip 静态 X 位置不合法")
                if ty is not None and not (
                    isinstance(ty, (int, float)) and not isinstance(ty, bool) and 0 <= ty <= 1
                ):
                    raise DomainError("TIMELINE_INVALID", "Clip 静态 Y 位置不合法")
                for field_name, low, high in (
                    ("scale", 0.05, 5.0),
                    ("rotate", -180.0, 180.0),
                    ("opacity", 0.0, 1.0),
                ):
                    value = transform.get(field_name)
                    if value is not None and not (
                        isinstance(value, (int, float))
                        and not isinstance(value, bool)
                        and low <= value <= high
                    ):
                        raise DomainError("TIMELINE_INVALID", f"Clip 静态 {field_name} 不合法")
            mask = clip.get("mask")
            if mask is not None:
                _exact_keys(
                    mask,
                    {"kind", "x", "y", "width", "height", "rotation", "feather", "invert"},
                    optional={"x", "y", "width", "height", "rotation", "feather", "invert"},
                )
                if mask.get("kind") not in ("linear", "rect", "ellipse"):
                    raise DomainError("TIMELINE_INVALID", "Clip 蒙版类型不合法")
                if "invert" in mask and not isinstance(mask.get("invert"), bool):
                    raise DomainError("TIMELINE_INVALID", "Clip 蒙版反选不合法")
                for field_name in ("x", "y", "feather"):
                    value = mask.get(field_name)
                    if value is not None and not (
                        isinstance(value, (int, float))
                        and not isinstance(value, bool)
                        and 0 <= value <= 1
                    ):
                        raise DomainError("TIMELINE_INVALID", f"Clip 蒙版 {field_name} 不合法")
                for field_name in ("width", "height"):
                    value = mask.get(field_name)
                    if value is not None and not (
                        isinstance(value, (int, float))
                        and not isinstance(value, bool)
                        and 0 < value <= 1
                    ):
                        raise DomainError("TIMELINE_INVALID", f"Clip 蒙版 {field_name} 不合法")
                value = mask.get("rotation")
                if value is not None and not (
                    isinstance(value, (int, float))
                    and not isinstance(value, bool)
                    and -180 <= value <= 180
                ):
                    raise DomainError("TIMELINE_INVALID", "Clip 蒙版旋转不合法")
            keying = clip.get("keying")
            if keying is not None:
                _exact_keys(
                    keying,
                    {"color", "similarity", "blend", "invert"},
                    optional={"color", "similarity", "blend", "invert"},
                )
                if "color" in keying and not (
                    isinstance(keying.get("color"), str)
                    and len(keying["color"]) == 6
                    and all(ch in "0123456789abcdefABCDEF" for ch in keying["color"])
                ):
                    raise DomainError("TIMELINE_INVALID", "Clip 抠像颜色需为 6 位十六进制")
                for field_name in ("similarity", "blend"):
                    value = keying.get(field_name)
                    if value is not None and not (
                        isinstance(value, (int, float))
                        and not isinstance(value, bool)
                        and 0 <= value <= 1
                    ):
                        raise DomainError("TIMELINE_INVALID", f"Clip 抠像 {field_name} 不合法")
                if "invert" in keying and not isinstance(keying.get("invert"), bool):
                    raise DomainError("TIMELINE_INVALID", "Clip 抠像反选不合法")
            if clip["asset_kind"] == "video":
                media = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
                asset_duration = media.get("duration_us")
                start, end = clip.get("source_start_us"), clip.get("source_end_us")
                if (
                    isinstance(start, bool) or not isinstance(start, int)
                    or isinstance(end, bool) or not isinstance(end, int)
                    or isinstance(asset_duration, bool)
                    or (asset_duration is not None and not isinstance(asset_duration, int))
                    or (asset_duration and asset_duration < MIN_VIDEO_US)
                    or start < 0
                    or end > MAX_IMAGE_US
                    or (asset_duration and end > asset_duration)
                    or end - start < MIN_VIDEO_US
                    or duration != _clip_timeline_duration_us(start, end, speed)
                ):
                    raise DomainError("TIMELINE_INVALID", "视频 Clip 范围不合法")
            elif clip["asset_kind"] == "audio":
                media = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
                asset_duration = media.get("duration_us")
                start, end = clip.get("source_start_us"), clip.get("source_end_us")
                if (
                    isinstance(start, bool) or not isinstance(start, int)
                    or isinstance(end, bool) or not isinstance(end, int)
                    or isinstance(asset_duration, bool)
                    or (asset_duration is not None and not isinstance(asset_duration, int))
                    or (asset_duration and asset_duration < MIN_VIDEO_US)
                    or start < 0
                    or end > MAX_IMAGE_US
                    or (asset_duration and end > asset_duration)
                    or end - start < MIN_VIDEO_US
                    or duration != _clip_timeline_duration_us(start, end, speed)
                    or not audio["enabled"]
                ):
                    raise DomainError("TIMELINE_INVALID", "音频 Clip 范围不合法")
            elif (
                clip["asset_kind"] != "image"
                or clip.get("source_start_us") is not None
                or clip.get("source_end_us") is not None
                or not MIN_IMAGE_US <= duration <= MAX_IMAGE_US
                or audio["enabled"]
            ):
                raise DomainError("TIMELINE_INVALID", "图片 Clip 不合法")
        # 每条视频轨道内，片段时间区间不得重叠（允许同轨空隙；跨轨叠加允许）。
        for track in tracks:
            if track.get("kind") != "video":
                continue
            track_clips_sorted = sorted(
                (c for c in clips if c["track_id"] == track["id"]),
                key=lambda c: c["timeline_start_us"],
            )
            for left, right in zip(track_clips_sorted, track_clips_sorted[1:]):
                if right["timeline_start_us"] < left["timeline_end_us"]:
                    raise DomainError("TIMELINE_INVALID", "视频片段时间区间重叠")
        total_duration = max((c["timeline_end_us"] for c in clips), default=0)
        previous_end = 0
        caption_ids: set[str] = set()
        for caption in captions:
            if not isinstance(caption, dict) or caption.get("track_id") != "C1":
                raise DomainError("TIMELINE_INVALID", "字幕轨数据不合法")
            _exact_keys(
                caption,
                {
                    "caption_id",
                    "track_id",
                    "source_clip_id",
                    "start_us",
                    "end_us",
                    "text",
                    "preset_id",
                    "origin",
                    "edited",
                    "source_segment_ids",
                    "style_override",
                },
                optional={"style_override"},
            )
            caption_id = _identifier(caption.get("caption_id"), "Caption ID 不合法")
            if caption_id in caption_ids:
                raise DomainError("TIMELINE_INVALID", "Caption ID 重复")
            caption_ids.add(caption_id)
            start = _integer(caption.get("start_us"), "字幕开始时间不合法")
            end = _integer(caption.get("end_us"), "字幕结束时间不合法")
            if start < 0 or end > MAX_IMAGE_US:
                raise DomainError("TIMELINE_INVALID", "字幕时间超出安全整数范围")
            # 手工/导入字幕（origin=user）允许超出素材总时长（剪映式：文本可
            # 先于素材存在，靠预览画布显示）；转录字幕仍约束在素材范围内。
            duration_limit = total_duration if caption.get("origin") == "transcript" else None
            if start < previous_end or end - start < MIN_CAPTION_US or (
                duration_limit is not None and end > duration_limit
            ):
                raise DomainError("TIMELINE_INVALID", "字幕时间范围重叠或越界")
            previous_end = end
            _caption_text(caption.get("text"))
            _enum(caption.get("preset_id"), CAPTION_PRESETS, "字幕预设不合法")
            style_override = caption.get("style_override")
            if style_override is not None:
                _validate_caption_style(style_override)
            if caption.get("origin") not in {"transcript", "user"} or not isinstance(
                caption.get("edited"), bool
            ):
                raise DomainError("TIMELINE_INVALID", "字幕来源不合法")
            segment_ids = caption.get("source_segment_ids")
            source_clip_id = caption.get("source_clip_id")
            if caption["origin"] == "transcript":
                if (
                    source_clip_id not in clip_ids
                    or not isinstance(segment_ids, list)
                    or not segment_ids
                ):
                    raise DomainError("TIMELINE_INVALID", "转录字幕来源不完整")
                count = db.execute(
                    f"SELECT COUNT(*) FROM transcript_segments WHERE id IN "
                    f"({','.join('?' for _ in segment_ids)})",
                    segment_ids,
                ).fetchone()[0]
                if count != len(set(segment_ids)):
                    raise DomainError("TIMELINE_INVALID", "转录字幕 Segment 引用无效")
            elif source_clip_id is not None or segment_ids != []:
                raise DomainError("TIMELINE_INVALID", "手工字幕来源字段不合法")
        provenance = document.get("provenance")
        if (
            not isinstance(provenance, dict)
            or provenance.get("created_by") not in CREATED_BY
            or not isinstance(provenance.get("source_transcript_ids"), list)
        ):
            raise DomainError("TIMELINE_INVALID", "Timeline provenance 不合法")
        _exact_keys(provenance, {"created_by", "source_transcript_ids"})
        locked_elements = document.get("locked_elements")
        if (
            not isinstance(locked_elements, list)
            or any(not isinstance(value, str) for value in locked_elements)
            or len(set(locked_elements)) != len(locked_elements)
            or any(value not in clip_ids for value in locked_elements)
        ):
            raise DomainError("TIMELINE_INVALID", "Timeline 锁定集合不合法")
        document["locked_elements"] = [
            clip["clip_id"] for clip in clips if clip["clip_id"] in set(locked_elements)
        ]
        transitions = document.get("transitions")
        if not isinstance(transitions, list):
            raise DomainError("TIMELINE_INVALID", "Timeline 转场列表不合法")
        transition_ids: set[str] = set()
        transition_anchors: set[str] = set()
        for transition in transitions:
            if not isinstance(transition, dict):
                raise DomainError("TIMELINE_INVALID", "Timeline 转场不合法")
            _exact_keys(
                transition,
                {"transition_id", "after_clip_id", "incoming_clip_id", "kind", "duration_us"},
                optional={"incoming_clip_id"},
            )
            transition_id = _identifier(transition.get("transition_id"), "转场 ID 不合法")
            if transition_id in transition_ids:
                raise DomainError("TIMELINE_INVALID", "转场 ID 重复")
            transition_ids.add(transition_id)
            anchor_id = transition.get("after_clip_id")
            if (
                not isinstance(anchor_id, str)
                or anchor_id not in clip_ids
                or anchor_id in transition_anchors
            ):
                raise DomainError("TIMELINE_INVALID", "转场锚点片段不合法或重复")
            transition_anchors.add(anchor_id)
            incoming_id = transition.get("incoming_clip_id")
            if incoming_id is not None and (
                not isinstance(incoming_id, str)
                or incoming_id not in clip_ids
                or incoming_id == anchor_id
            ):
                raise DomainError("TIMELINE_INVALID", "转场后继片段身份不合法")
            _enum(transition.get("kind"), TRANSITION_KINDS, "转场类型不合法")
            duration = _integer(transition.get("duration_us"), "转场时长不合法")
            if not MIN_TRANSITION_US <= duration <= MAX_TRANSITION_US:
                raise DomainError("TIMELINE_INVALID", "转场时长需为 0.1-2 秒")
            clip_by_id = {clip["clip_id"]: clip for clip in clips}
            anchor = clip_by_id.get(anchor_id)
            incoming = clip_by_id.get(incoming_id) if incoming_id is not None else None
            if anchor is None or anchor.get("asset_kind") not in TRANSITIONABLE_KINDS:
                raise DomainError("TIMELINE_INVALID", "转场来源片段必须是视频/图片")
            if incoming is not None and incoming.get("asset_kind") not in TRANSITIONABLE_KINDS:
                raise DomainError("TIMELINE_INVALID", "转场后继片段必须是视频/图片")
        # Compute exactly once from the normalized final layout. Inactive source-derived
        # pairs remain dormant; compatibility effects are validated by fixed identity only.
        _project_active_transitions(document)

    @staticmethod
    def _require_base(project: sqlite3.Row, base_revision_id: str) -> None:
        current = project["current_timeline_revision_id"]
        if current is None:
            raise DomainError("TIMELINE_NOT_FOUND", "项目尚未创建时间线")
        if current != base_revision_id:
            raise DomainError("TIMELINE_CONFLICT", "时间线已被其他操作修改")

    @staticmethod
    def _document_has_missing_assets(db: sqlite3.Connection, document: dict[str, Any]) -> bool:
        return any(
            db.execute("SELECT 1 FROM assets WHERE id=?", (asset_id,)).fetchone() is None
            for asset_id in _document_asset_ids(document)
        )

    @staticmethod
    def _asset(
        db: sqlite3.Connection,
        project_id: str,
        asset_id: Any,
        *,
        allow_unavailable: bool = False,
    ) -> sqlite3.Row:
        """取素材行并校验可用于 Timeline。

        allow_unavailable：仅在调用方已证明该 clip 的引用是**基线里原样保留**的
        既有引用时为 True。此时跳过 availability 门槛（类型/归属仍校验）——
        否则素材文件一缺失，连「删掉这个坏片段」都会被拒，项目永久不可操作。
        新引用（新片段、或改过 asset_id）永远走严格分支。
        """
        asset_id = _identifier(asset_id, "素材 ID 不合法")
        row = db.execute("SELECT * FROM assets WHERE id=?", (asset_id,)).fetchone()
        if row is None:
            raise DomainError("TIMELINE_SOURCE_INVALID", "素材不存在")
        if row["project_id"] != project_id:
            raise DomainError("TIMELINE_SOURCE_INVALID", "素材不属于当前项目")
        if row["kind"] not in {"video", "image", "audio"}:
            raise DomainError(
                "TIMELINE_SOURCE_INVALID",
                f"素材「{row['display_name']}」（{asset_id}）"
                f"的类型 {row['kind']} 不能用于 Timeline",
            )
        if row["availability"] != "available" and not allow_unavailable:
            # 必须点名是哪一条素材：项目里通常有多个素材，笼统一句「素材不可用」
            # 让用户无法定位该恢复哪个文件（2026-10 事故实证的痛点）。
            raise DomainError(
                "TIMELINE_SOURCE_INVALID",
                f"素材「{row['display_name']}」（{asset_id}）不可用于 Timeline："
                f"当前状态为 {row['availability']}",
            )
        return row

    def _remove_asset_clips_from_document(
        self, document: dict[str, Any], asset_id: str
    ) -> dict[str, int]:
        """按 remove_clip 语义从单个文档中移除引用某素材的片段。"""
        clips = document.get("clips")
        captions = document.get("captions")
        if not isinstance(clips, list):
            return {"clips": 0, "captions": 0}
        if not isinstance(captions, list):
            captions = []
        removed_ids = {
            clip["clip_id"]
            for clip in clips
            if isinstance(clip, dict) and clip.get("asset_id") == asset_id and "clip_id" in clip
        }
        if not removed_ids:
            return {"clips": 0, "captions": 0}
        document["clips"] = [
            clip
            for clip in clips
            if not (isinstance(clip, dict) and clip.get("clip_id") in removed_ids)
        ]
        removed_captions = len(
            [
                caption
                for caption in captions
                if isinstance(caption, dict) and caption.get("source_clip_id") in removed_ids
            ]
        )
        document["captions"] = [
            caption
            for caption in captions
            if not (isinstance(caption, dict) and caption.get("source_clip_id") in removed_ids)
        ]
        transitions = document.get("transitions")
        if isinstance(transitions, list) and transitions:
            document["transitions"] = [
                item
                for item in transitions
                if not (
                    isinstance(item, dict)
                    and (
                        item.get("after_clip_id") in removed_ids
                        or item.get("incoming_clip_id") in removed_ids
                    )
                )
            ]
        # 按轨道重排 order_index（与 _normalize_timing 一致：只重排，不动时间）。
        track_clips: dict[str, list[dict[str, Any]]] = {}
        for clip in document["clips"]:
            if isinstance(clip, dict) and isinstance(clip.get("track_id"), str):
                track_clips.setdefault(clip["track_id"], []).append(clip)
        for group in track_clips.values():
            for index, clip in enumerate(group):
                clip["order_index"] = index
        self._gc_unreachable_transitions(document)
        return {"clips": len(removed_ids), "captions": removed_captions}

    def _normalize_timing(self, document: dict[str, Any], old_starts: dict[str, int]) -> None:
        clips = document.get("clips")
        captions = document.get("captions")
        if not isinstance(clips, list) or not isinstance(captions, list):
            raise DomainError("TIMELINE_INVALID", "Timeline clips/captions 不合法")

        valid_clips = [
            c
            for c in clips
            if isinstance(c, dict) and isinstance(c.get("track_id"), str)
        ]
        # 按轨道分组：时间位置是权威数据（自由定位：允许空隙、不允许重叠）。
        # normalize 只按列表顺序重排 order_index；仅当片段缺少合法时间
        # （例如外部构造的文档）时，把它安置到**所在轨道**当前内容最大终点之后。
        track_clips: dict[str, list[dict[str, Any]]] = {}
        for clip in valid_clips:
            track_clips.setdefault(clip["track_id"], []).append(clip)
        fill_starts: dict[str, int] = {}
        for track_id, group in track_clips.items():
            fill_starts[track_id] = max(
                (
                    clip["timeline_end_us"]
                    for clip in group
                    if isinstance(clip.get("timeline_start_us"), int)
                    and isinstance(clip.get("timeline_end_us"), int)
                    and clip["timeline_end_us"] > clip["timeline_start_us"]
                ),
                default=0,
            )
        for track_id, group in track_clips.items():
            for index, clip in enumerate(group):
                clip["order_index"] = index
                start = clip.get("timeline_start_us")
                end = clip.get("timeline_end_us")
                if isinstance(start, int) and isinstance(end, int) and end > start:
                    continue
                if clip.get("asset_kind") == "image":
                    duration = (
                        end - start if isinstance(start, int) and isinstance(end, int) else -1
                    )
                else:
                    src_start = clip.get("source_start_us")
                    src_end = clip.get("source_end_us")
                    duration = (
                        _clip_timeline_duration_us(src_start, src_end, _clip_speed(clip))
                        if isinstance(src_start, int) and isinstance(src_end, int)
                        else -1
                    )
                clip["timeline_start_us"] = fill_starts[track_id]
                clip["timeline_end_us"] = fill_starts[track_id] + duration
                fill_starts[track_id] = clip["timeline_end_us"]

        # A1 clips keep their existing timeline_start_us / timeline_end_us
        # (they can be freely positioned, not forced contiguous)

        captions.sort(
            key=lambda item: (
                item.get("start_us", -1),
                item.get("end_us", -1),
                item.get("caption_id", ""),
            )
        )

    @staticmethod
    def _project(db: sqlite3.Connection, project_id: str) -> sqlite3.Row:
        project_id = _identifier(project_id, "项目 ID 不合法")
        row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
        if row is None:
            raise DomainError("PROJECT_NOT_FOUND", "项目不存在")
        return row
