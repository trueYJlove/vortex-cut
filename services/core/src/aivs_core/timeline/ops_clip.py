from __future__ import annotations

import copy
import sqlite3
from typing import Any

from ..database import json_loads
from ..errors import DomainError
from ..ids import new_id
from .ops_caption import TimelineOpsCaptionOperations
from .schema import (
    AUDIO_TRACK_ID,
    CAPTION_PRESETS,
    CAPTION_TRACK_ID,
    KEYFRAME_PROPERTIES,
    LAYOUTS,
    MAIN_TRACK_ID,
    MAX_IMAGE_US,
    MAX_SPEED_MILLI,
    MAX_TRANSITION_US,
    MAX_TRANSITIONS,
    MIN_CAPTION_US,
    MIN_IMAGE_US,
    MIN_SPEED_MILLI,
    MIN_TRANSITION_US,
    MIN_VIDEO_US,
    PATCH_OPERATIONS,
    TRANSITION_KINDS,
    TRANSITION_MOVE_PRESET_IDS,
    TRANSITIONABLE_KINDS,
)
from .validators import (
    TimelineValidationMixin,
    _caption,
    _caption_cut_index,
    _caption_text,
    _clamp_transition_facts_to_duration,
    _clip,
    _clip_link_members,
    _clip_speed,
    _clip_timeline_duration_us,
    _drop_empty_link_groups,
    _empty_track,
    _enum,
    _exact_keys,
    _fade_carried,
    _fade_value,
    _float_value,
    _identifier,
    _ignore_link,
    _insert_index,
    _integer,
    _mapping,
    _padding,
    _remap_clip_keyframes,
    _remap_transition_outgoing_after_split,
    _round_half_up_ratio,
    _source_to_timeline_us,
    _split_clip_keyframes,
    _split_fade_pair,
    _transition,
    _transition_successor,
    _validate_caption_style,
    _validate_duplicate_caption_snapshot,
    _validate_duplicate_clip_snapshot,
    _validate_keyframe_track,
)


class TimelineOpsClipOperations(TimelineOpsCaptionOperations, TimelineValidationMixin):
    font_families: set[str] | None

    def _asset_clip(
        self,
        db: sqlite3.Connection,
        project_id: str,
        asset_id: Any,
        layout: Any,
        source_start_us: Any = None,
        source_end_us: Any = None,
        duration_us: Any = None,
    ) -> dict[str, Any]:
        asset_id = _identifier(asset_id, "素材 ID 不合法")
        layout = _enum(layout, LAYOUTS, "布局不合法")
        asset = self._asset(db, project_id, asset_id)
        if asset["kind"] == "video":
            if duration_us is not None or (source_start_us is None) != (source_end_us is None):
                raise DomainError("TIMELINE_SOURCE_INVALID", "视频源范围参数不合法")
            media_info = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
            asset_duration = media_info.get("duration_us")
            if not isinstance(asset_duration, int) or asset_duration < MIN_VIDEO_US:
                raise DomainError("TIMELINE_SOURCE_INVALID", "视频素材时长无效")
            start = 0 if source_start_us is None else _integer(source_start_us, "源开始时间不合法")
            end = (
                asset_duration
                if source_end_us is None
                else _integer(source_end_us, "源结束时间不合法")
            )
            if start < 0 or end > asset_duration or end - start < MIN_VIDEO_US:
                raise DomainError("TIMELINE_SOURCE_INVALID", "视频源范围无效")
            has_audio = bool(media_info.get("audio_streams"))
            return {
                "clip_id": f"clip_{new_id()}",
                "track_id": "V1",
                "order_index": 0,
                "asset_id": asset_id,
                "asset_kind": "video",
                "source_start_us": start,
                "source_end_us": end,
                "timeline_start_us": 0,
                "timeline_end_us": end - start,
                "layout": layout,
                "audio": {"enabled": has_audio, "gain_db": 0.0},
                "speed_milli": 1000,
                "reverse_playback": False,
            }
        if asset["kind"] == "audio":
            if duration_us is not None or (source_start_us is None) != (source_end_us is None):
                raise DomainError("TIMELINE_SOURCE_INVALID", "音频源范围参数不合法")
            media_info = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
            asset_duration = media_info.get("duration_us")
            if not isinstance(asset_duration, int) or asset_duration < MIN_VIDEO_US:
                raise DomainError("TIMELINE_SOURCE_INVALID", "音频素材时长无效")
            start = 0 if source_start_us is None else _integer(source_start_us, "源开始时间不合法")
            end = (
                asset_duration
                if source_end_us is None
                else _integer(source_end_us, "源结束时间不合法")
            )
            if start < 0 or end > asset_duration or end - start < MIN_VIDEO_US:
                raise DomainError("TIMELINE_SOURCE_INVALID", "音频源范围无效")
            return {
                "clip_id": f"clip_{new_id()}",
                "track_id": "A1",
                "order_index": 0,
                "asset_id": asset_id,
                "asset_kind": "audio",
                "source_start_us": start,
                "source_end_us": end,
                "timeline_start_us": 0,
                "timeline_end_us": end - start,
                "layout": layout,
                "audio": {"enabled": True, "gain_db": 0.0},
                "speed_milli": 1000,
            }
        if source_start_us is not None or source_end_us is not None:
            raise DomainError("TIMELINE_SOURCE_INVALID", "图片不能包含源时间范围")
        duration = 3_000_000 if duration_us is None else _integer(duration_us, "图片时长不合法")
        if not MIN_IMAGE_US <= duration <= MAX_IMAGE_US:
            raise DomainError(
                "TIMELINE_SOURCE_INVALID", "图片时长需至少为 100ms，且不得超出安全整数范围"
            )
        return {
            "clip_id": f"clip_{new_id()}",
            "track_id": "V1",
            "order_index": 0,
            "asset_id": asset_id,
            "asset_kind": "image",
            "source_start_us": None,
            "source_end_us": None,
            "timeline_start_us": 0,
            "timeline_end_us": duration,
            "layout": layout,
            "audio": {"enabled": False, "gain_db": 0.0},
        }

    def _apply_operation(
        self,
        db: sqlite3.Connection,
        project_id: str,
        document: dict[str, Any],
        operation: dict[str, Any],
    ) -> None:
        op = operation.get("op")
        if op not in PATCH_OPERATIONS:
            raise DomainError("TIMELINE_OPERATION_UNSUPPORTED", "不支持的时间线操作")
        clips = document["clips"]
        captions = document["captions"]
        document.setdefault("locked_elements", [])
        if op != "set_clip_locked" and op != "set_track_flags":
            self._require_unlocked(document, operation)
        old_starts = {clip["clip_id"]: clip["timeline_start_us"] for clip in clips}
        if op == "insert_asset_clip":
            _exact_keys(
                operation,
                {
                    "op",
                    "asset_id",
                    "at_index",
                    "source_start_us",
                    "source_end_us",
                    "duration_us",
                    "layout",
                    "speed_milli",
                    "reverse_playback",
                    "track_id",
                    "as_audio",
                    "link_to_clip_id",
                    "timeline_start_us",
                    "edit_mode",
                    "linkage_enabled",
                },
                optional={
                    "source_start_us",
                    "source_end_us",
                    "duration_us",
                    "layout",
                    "speed_milli",
                    "reverse_playback",
                    "track_id",
                    "as_audio",
                    "link_to_clip_id",
                    "timeline_start_us",
                    "edit_mode",
                    "linkage_enabled",
                },
            )
            edit_mode = operation.get("edit_mode")
            if edit_mode not in (None, "place", "insert", "overwrite"):
                raise DomainError("TIMELINE_INVALID", "素材落点编辑模式不合法")
            if edit_mode is not None and "timeline_start_us" not in operation:
                raise DomainError("TIMELINE_INVALID", "明确的素材编辑模式需要时间落点")
            if edit_mode is None and "timeline_start_us" in operation:
                raise DomainError("TIMELINE_INVALID", "指定时间落点需要素材编辑模式")
            linkage_enabled = operation.get("linkage_enabled", True)
            if not isinstance(linkage_enabled, bool):
                raise DomainError("TIMELINE_INVALID", "链接联动状态不合法")
            # as_audio（M3-3）：视频素材取其音轨铺到 A1（音频轨拒收视频素材的
            # 既有缺口）。素材必须是 video 且确有音轨；片段按 A1 纯音频语义
            # 落轨（固定轨尾、asset_kind=audio、audio.enabled=true）。
            as_audio = operation.get("as_audio")
            if as_audio is not None and not isinstance(as_audio, bool):
                raise DomainError("TIMELINE_INVALID", "as_audio 状态不合法")
            speed_milli = operation.get("speed_milli")
            if speed_milli is not None and (
                isinstance(speed_milli, bool)
                or not isinstance(speed_milli, int)
                or not MIN_SPEED_MILLI <= speed_milli <= MAX_SPEED_MILLI
            ):
                raise DomainError("TIMELINE_INVALID", "速度需在 0.1x-100x 之间")
            reverse_playback = operation.get("reverse_playback")
            if reverse_playback is not None and not isinstance(reverse_playback, bool):
                raise DomainError("TIMELINE_INVALID", "倒放状态不合法")
            clip = self._asset_clip(
                db,
                project_id,
                operation.get("asset_id"),
                operation.get("layout", "blurred_background"),
                operation.get("source_start_us"),
                operation.get("source_end_us"),
                operation.get("duration_us"),
            )
            if as_audio:
                if clip["asset_kind"] != "video":
                    raise DomainError("TIMELINE_INVALID", "只有视频素材可以取音轨入音频轨")
                # 音轨存在性在 clip.audio.enabled 中已编码（_asset_clip 依
                # media_info.audio_streams 判定）；无声视频取音轨即拒绝。
                if not clip["audio"]["enabled"]:
                    raise DomainError("TIMELINE_INVALID", "视频素材没有音轨")
                clip["track_id"] = AUDIO_TRACK_ID
                clip["asset_kind"] = "audio"
                clip["layout"] = "fit"
            if clip["asset_kind"] == "image":
                if speed_milli is not None and speed_milli != 1000:
                    raise DomainError("TIMELINE_INVALID", "图片片段不能变速")
                if reverse_playback:
                    raise DomainError("TIMELINE_INVALID", "图片片段不能倒放")
            if speed_milli is not None:
                clip["speed_milli"] = speed_milli
            if reverse_playback:
                if clip["asset_kind"] != "video":
                    raise DomainError("TIMELINE_INVALID", "只有视频片段可以倒放")
                clip["reverse_playback"] = True
            if clip.get("speed_milli", 1000) != 1000 and clip["asset_kind"] in ("video", "audio"):
                clip["timeline_end_us"] = clip["timeline_start_us"] + _clip_timeline_duration_us(
                    clip["source_start_us"], clip["source_end_us"], clip["speed_milli"]
                )
            op_track_id = operation.get("track_id")
            if op_track_id is not None:
                if not isinstance(op_track_id, str) or not op_track_id:
                    raise DomainError("TIMELINE_INVALID", "目标轨道不合法")
            if clip["asset_kind"] == "audio":
                target_track_id = op_track_id or clip["track_id"] or AUDIO_TRACK_ID
                target_track = next(
                    (
                        track
                        for track in document.get("tracks", [])
                        if track.get("id") == target_track_id
                    ),
                    None,
                )
                if target_track is None or target_track.get("kind") != "audio":
                    raise DomainError("TIMELINE_INVALID", "音频素材只能放到音频轨道")
                clip["track_id"] = target_track_id
                if edit_mode == "overwrite":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._overwrite_track_range(document, target_track_id, start, start + duration)
                    self._place_clip_at_time(clips, clip, target_track_id)
                elif edit_mode == "insert":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    self._ripple_track_from_time(
                        document, target_track_id, start, duration, linkage_enabled
                    )
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._place_clip_at_time(clips, clip, target_track_id)
                elif edit_mode == "place":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._place_clip_at_time(clips, clip, target_track_id)
                else:
                    audio_clips = [c for c in clips if c["track_id"] == target_track_id]
                    last_end = max((c["timeline_end_us"] for c in audio_clips), default=0)
                    clip["timeline_start_us"] = last_end
                    clip["timeline_end_us"] = last_end + (
                        clip["source_end_us"] - clip["source_start_us"]
                    )
                    clip["order_index"] = len(audio_clips)
                    clips.append(clip)
            else:
                # 视频/图片片段：默认落主视频轨（V1），可用 track_id 指定任意
                # 视频轨道；落到时间槽 `at_index`，冲突片段在该轨内涟漪右推。
                target_track_id = op_track_id or clip["track_id"]
                target_track = next(
                    (
                        track
                        for track in document.get("tracks", [])
                        if track.get("id") == target_track_id
                    ),
                    None,
                )
                if target_track is None or target_track.get("kind") != "video":
                    raise DomainError("TIMELINE_INVALID", "目标轨道不是视频轨道")
                clip["track_id"] = target_track_id
                if edit_mode == "overwrite":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._overwrite_track_range(document, target_track_id, start, start + duration)
                    self._place_clip_at_time(clips, clip, target_track_id)
                elif edit_mode == "insert":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    self._ripple_track_from_time(
                        document, target_track_id, start, duration, linkage_enabled
                    )
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._place_clip_at_time(clips, clip, target_track_id)
                elif edit_mode == "place":
                    start = _integer(operation.get("timeline_start_us"), "时间线落点不合法")
                    duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                    clip["timeline_start_us"] = start
                    clip["timeline_end_us"] = start + duration
                    self._place_clip_at_time(clips, clip, target_track_id)
                else:
                    self._place_clip_on_track(
                        clips, captions, clip, operation.get("at_index"), target_track_id
                    )
            link_to = operation.get("link_to_clip_id")
            if link_to is not None:
                partner = _clip(document, link_to)
                group_id = partner.get("link_group_id") or f"link_{new_id()}"
                partner["link_group_id"] = group_id
                clip["link_group_id"] = group_id
        elif op == "insert_transcript_segments":
            _exact_keys(
                operation,
                {
                    "op",
                    "transcript_id",
                    "segment_ids",
                    "at_index",
                    "padding_before_us",
                    "padding_after_us",
                    "create_captions",
                    "layout",
                },
                optional={"layout"},
            )
            at_index = _insert_index(operation.get("at_index"), len(clips))
            transcript_source = {key: value for key, value in operation.items() if key != "op"}
            layout = transcript_source.pop("layout", "blurred_background")
            transcript_source.pop("at_index")
            new_clips, new_captions, transcript_id = self._transcript_clips(
                db,
                project_id,
                transcript_source,
                layout,
                "default-bottom",
            )
            insertion_time = (
                clips[at_index]["timeline_start_us"]
                if at_index < len(clips)
                else max(
                    (
                        c["timeline_end_us"]
                        for c in clips
                        if c.get("track_id") == "V1"
                    ),
                    default=0,
                )
            )
            for caption in new_captions:
                caption["start_us"] += insertion_time
                caption["end_us"] += insertion_time
            clips[at_index:at_index] = new_clips
            captions.extend(new_captions)
            # 自由定位模型：显式把新片段落到 insertion_time 起的连续区间，
            # 再把撞上的既有片段涟漪右推（保持其相对顺序与空隙）。
            cursor = insertion_time
            for new_clip in new_clips:
                new_duration = (
                    new_clip["timeline_end_us"] - new_clip["timeline_start_us"]
                )
                new_clip["timeline_start_us"] = cursor
                new_clip["timeline_end_us"] = cursor + new_duration
                cursor += new_duration
            for new_clip in new_clips:
                self._ripple_track_right(clips, captions, new_clip)
            provenance = document["provenance"]["source_transcript_ids"]
            if transcript_id not in provenance:
                provenance.append(transcript_id)
        elif op == "remove_clip":
            _exact_keys(operation, {"op", "clip_id", "ignore_link"}, optional={"ignore_link"})
            clip = _clip(document, operation.get("clip_id"))
            targets = (
                [clip] if _ignore_link(operation) else list(_clip_link_members(document, clip))
            )
            for target in list(targets):
                if target not in clips:
                    continue
                clips.remove(target)
                captions[:] = [
                    c for c in captions if c["source_clip_id"] != target["clip_id"]
                ]
                if document.get("transitions"):
                    document["transitions"] = [
                        item
                        for item in document["transitions"]
                        if item.get("after_clip_id") != target["clip_id"]
                        and item.get("incoming_clip_id") != target["clip_id"]
                    ]
            _drop_empty_link_groups(document)
        elif op == "move_clip":
            _exact_keys(
                operation,
                {"op", "clip_id", "to_index", "ignore_link"},
                optional={"ignore_link"},
            )
            clip = _clip(document, operation.get("clip_id"))
            to_index = operation.get("to_index")
            if (
                not isinstance(to_index, int)
                or isinstance(to_index, bool)
                or not 0 <= to_index < len(clips)
            ):
                raise DomainError("TIMELINE_INVALID", "目标片段位置不合法")
            if _ignore_link(operation) or not clip.get("link_group_id"):
                clips.remove(clip)
                clips.insert(to_index, clip)
            else:
                # W0.3：整组保持相对次序落到目标邻域（规划门 §5.2）。
                members = _clip_link_members(document, clip)
                member_ids = {m["clip_id"] for m in members}
                block = [c for c in clips if c["clip_id"] in member_ids]
                rest = [c for c in clips if c["clip_id"] not in member_ids]
                insert_at = max(0, min(to_index, len(rest)))
                clips[:] = rest[:insert_at] + block + rest[insert_at:]
        elif op == "position_clips":
            # 一次原子重排：先校验全部目标，再统一落位，避免交换/涟漪编辑
            # 在中间状态碰到同轨重叠。每个位置显式给出，调用方负责链接组规划。
            _exact_keys(operation, {"op", "placements", "ignore_link"}, optional={"ignore_link"})
            placements = operation.get("placements")
            if not isinstance(placements, list) or not placements:
                raise DomainError("TIMELINE_INVALID", "批量位置不能为空")
            ignore_link = operation.get("ignore_link", False)
            if not isinstance(ignore_link, bool):
                raise DomainError("TIMELINE_INVALID", "批量位置链接选项不合法")
            prepared: list[tuple[dict[str, Any], int, str]] = []
            seen: set[str] = set()
            track_by_id = {track["id"]: track for track in document.get("tracks", [])}
            locked_ids = set(document.get("locked_elements", []))
            for raw in placements:
                item = _mapping(raw, "批量位置不合法")
                _exact_keys(
                    item, {"clip_id", "timeline_start_us", "track_id"}, optional={"track_id"}
                )
                clip = _clip(document, item.get("clip_id"))
                if clip["clip_id"] in seen:
                    raise DomainError("TIMELINE_INVALID", "批量位置包含重复片段")
                seen.add(clip["clip_id"])
                start = _integer(item.get("timeline_start_us"), "时间线开始时间不合法")
                target_id = item.get("track_id", clip["track_id"])
                target = track_by_id.get(target_id) if isinstance(target_id, str) else None
                expected = "audio" if clip["asset_kind"] == "audio" else "video"
                if start < 0 or target is None or target.get("kind") != expected:
                    raise DomainError("TIMELINE_INVALID", "批量位置或目标轨道不合法")
                if (
                    clip["clip_id"] in locked_ids
                    or track_by_id.get(clip["track_id"], {}).get("locked")
                    or target.get("locked")
                ):
                    raise DomainError("TIMELINE_LOCKED", "片段或目标轨道已锁定")
                prepared.append((clip, start, target_id))
            placement_by_id = {
                clip["clip_id"]: (start, target_id) for clip, start, target_id in prepared
            }
            moving_ids = set(placement_by_id)
            if not ignore_link:
                for clip, start, _target_id in prepared:
                    link_id = clip.get("link_group_id")
                    if not link_id:
                        continue
                    remaining = [
                        member for member in clips
                        if member.get("link_group_id") == link_id
                    ]
                    missing = [
                        member for member in remaining
                        if member["clip_id"] not in moving_ids
                        and member["clip_id"] not in locked_ids
                        and not track_by_id.get(member["track_id"], {}).get("locked")
                    ]
                    if missing:
                        raise DomainError("TIMELINE_LINKED", "批量移动必须包含所有未锁定的链接成员")
                    delta = start - clip["timeline_start_us"]
                    if any(
                        placement_by_id[member["clip_id"]][0] - member["timeline_start_us"] != delta
                        for member in remaining
                        if member["clip_id"] in moving_ids
                    ):
                        raise DomainError("TIMELINE_LINKED", "链接组成员必须保持相同时间位移")
            for clip, start, target_id in prepared:
                delta = start - clip["timeline_start_us"]
                duration = clip["timeline_end_us"] - clip["timeline_start_us"]
                if delta and clip["asset_kind"] != "audio":
                    for caption in captions:
                        if caption.get("source_clip_id") == clip["clip_id"]:
                            caption["start_us"] += delta
                            caption["end_us"] += delta
                clip["track_id"] = target_id
                clip["timeline_start_us"] = start
                clip["timeline_end_us"] = start + duration
        elif op == "split_timeline_clips":
            self._split_timeline_items(db, project_id, document, operation)
        elif op == "duplicate_timeline_items":
            self._duplicate_timeline_items(db, project_id, document, operation)
        elif op == "replace_clip_source":
            self._replace_clip_source(db, project_id, document, operation)
        elif op == "position_clip":
            # 自由定位：视频与音频片段都可以放在任意时间位置（同轨允许空隙）。
            # 可选 track_id：跨轨道移动（仅限同类型轨道；视频片段在视频轨之间
            # 移动，音频片段固定 A1）。同轨禁止重叠——前端负责钳制，这里兜底拒绝。
            _exact_keys(
                operation,
                {"op", "clip_id", "timeline_start_us", "track_id", "ignore_link"},
                optional={"track_id", "ignore_link"},
            )
            clip = _clip(document, operation.get("clip_id"))
            new_start = _integer(operation.get("timeline_start_us"), "时间线开始时间不合法")
            if new_start < 0:
                raise DomainError("TIMELINE_INVALID", "时间线开始时间不合法")
            op_track_id = operation.get("track_id")
            if op_track_id is not None and op_track_id != clip["track_id"]:
                target_track = next(
                    (
                        track
                        for track in document.get("tracks", [])
                        if track.get("id") == op_track_id
                    ),
                    None,
                )
                if target_track is None:
                    raise DomainError("TIMELINE_INVALID", "目标轨道不存在")
                expected_kind = "audio" if clip["asset_kind"] == "audio" else "video"
                if target_track.get("kind") != expected_kind:
                    raise DomainError("TIMELINE_INVALID", "片段与目标轨道类型不匹配")
                clip["track_id"] = op_track_id
            duration = clip["timeline_end_us"] - clip["timeline_start_us"]
            if clip["asset_kind"] != "audio":
                for other in document["clips"]:
                    if (
                        other is not clip
                        and other.get("track_id") == clip["track_id"]
                        and new_start < other["timeline_end_us"]
                        and other["timeline_start_us"] < new_start + duration
                    ):
                        raise DomainError("TIMELINE_INVALID", "视频片段不能与其他片段重叠")
                delta = new_start - clip["timeline_start_us"]
                if delta:
                    for caption in document.get("captions", []):
                        if caption.get("source_clip_id") == clip["clip_id"]:
                            caption["start_us"] += delta
                            caption["end_us"] += delta
            position_delta = new_start - clip["timeline_start_us"]
            clip["timeline_start_us"] = new_start
            clip["timeline_end_us"] = new_start + duration
            if (
                not _ignore_link(operation)
                and clip.get("link_group_id")
                and position_delta
            ):
                for member in _clip_link_members(document, clip):
                    if member is clip:
                        continue
                    member["timeline_start_us"] += position_delta
                    member["timeline_end_us"] += position_delta
        elif op == "trim_clip":
            _exact_keys(
                operation,
                {"op", "clip_id", "source_start_us", "source_end_us", "ignore_link"},
                optional={"ignore_link"},
            )
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] not in ("video", "audio"):
                raise DomainError("TIMELINE_INVALID", "只有视频/音频片段可以修剪")
            new_start = _integer(operation.get("source_start_us"), "源开始时间不合法")
            new_end = _integer(operation.get("source_end_us"), "源结束时间不合法")
            old_source_start = clip["source_start_us"]
            old_source_end = clip["source_end_us"]
            if new_start < 0 or new_end - new_start < MIN_VIDEO_US or new_end > MAX_IMAGE_US:
                raise DomainError("TIMELINE_INVALID", "修剪范围无效或短于 100ms")
            asset = self._asset(db, project_id, clip["asset_id"])
            media = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
            source_duration = media.get("duration_us")
            if (
                isinstance(source_duration, int)
                and not isinstance(source_duration, bool)
                and source_duration > 0
                and new_end > source_duration
            ):
                raise DomainError("TIMELINE_SOURCE_INVALID", "修剪范围超出原始素材时长")
            speed = _clip_speed(clip)
            retained_start = clip["timeline_start_us"] + round(
                (new_start - old_source_start) * 1000 / speed
            )
            clip["source_start_us"] = new_start
            clip["source_end_us"] = new_end
            clip["timeline_start_us"] = retained_start
            clip["timeline_end_us"] = retained_start + _clip_timeline_duration_us(
                new_start, new_end, speed
            )
            _clamp_transition_facts_to_duration(clip)
            if clip["asset_kind"] == "video":
                # 绑定字幕直接钳制进新窗口（不再按"重打包回零"的位移回移）。
                self._trim_bound_captions(
                    document, clip["clip_id"], clip["timeline_start_us"], clip["timeline_end_us"], 0
                )
            if not _ignore_link(operation) and clip.get("link_group_id"):
                locked_ids = set(document.get("locked_elements", []))
                locked_tracks = {
                    track.get("id")
                    for track in document.get("tracks", [])
                    if track.get("locked")
                }
                lead_speed = _clip_speed(clip)
                lead_start_delta_us = round((new_start - old_source_start) * 1000 / lead_speed)
                lead_end_delta_us = round((new_end - old_source_end) * 1000 / lead_speed)
                for member in _clip_link_members(document, clip):
                    if member is clip:
                        continue
                    # OpenFilm trims every writable link partner together and leaves a locked
                    # partner where it is; one locked follower must not block the lead trim.
                    if member["clip_id"] in locked_ids or member["track_id"] in locked_tracks:
                        continue
                    if (
                        member.get("asset_id") != clip.get("asset_id")
                        or member.get("asset_kind") not in ("video", "audio")
                    ):
                        raise DomainError(
                            "TIMELINE_INVALID", "链接组成员素材不一致，无法联动修剪"
                        )
                    member_speed = _clip_speed(member)
                    old_member_start = member["source_start_us"]
                    old_member_end = member["source_end_us"]
                    member_start_delta_us = round(lead_start_delta_us * member_speed / 1000)
                    member_new_start = old_member_start + member_start_delta_us
                    member_end_delta_us = round(lead_end_delta_us * member_speed / 1000)
                    member_new_end = old_member_end + member_end_delta_us
                    if member_new_end - member_new_start < MIN_VIDEO_US:
                        raise DomainError(
                            "TIMELINE_INVALID", "修剪后链接组成员短于 100ms"
                        )
                    retained_start = member["timeline_start_us"] + lead_start_delta_us
                    retained_end = retained_start + _clip_timeline_duration_us(
                        member_new_start, member_new_end, member_speed
                    )
                    member["source_start_us"] = member_new_start
                    member["source_end_us"] = member_new_end
                    member["timeline_start_us"] = retained_start
                    member["timeline_end_us"] = retained_end
                    _clamp_transition_facts_to_duration(member)
                    if member["asset_kind"] == "video":
                        self._trim_bound_captions(
                            document, member["clip_id"], retained_start, retained_end, 0
                        )
        elif op == "set_clip_source_window":
            _exact_keys(
                operation,
                {"op", "clip_id", "source_start_us", "source_end_us", "anchor"},
            )
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] not in ("video", "audio"):
                raise DomainError("TIMELINE_INVALID", "只有视频/音频片段可以调整素材源范围")
            new_start = _integer(operation.get("source_start_us"), "源开始时间不合法")
            new_end = _integer(operation.get("source_end_us"), "源结束时间不合法")
            anchor = _enum(operation.get("anchor"), {"start", "end", "timeline"}, "编辑锚点不合法")
            if new_start < 0 or new_end - new_start < MIN_VIDEO_US or new_end > MAX_IMAGE_US:
                raise DomainError("TIMELINE_INVALID", "素材源范围必须至少为 100ms")

            for member in _clip_link_members(document, clip):
                if (
                    member.get("asset_id") != clip.get("asset_id")
                    or member.get("asset_kind") not in ("video", "audio")
                ):
                    raise DomainError("TIMELINE_INVALID", "链接组素材不一致，无法调整素材源范围")
                asset = self._asset(db, project_id, member["asset_id"])
                media = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
                asset_duration = media.get("duration_us")
                if isinstance(asset_duration, bool) or (
                    asset_duration is not None and not isinstance(asset_duration, int)
                ):
                    raise DomainError("TIMELINE_SOURCE_INVALID", "素材源范围超出原始素材时长")
                if asset_duration is not None and asset_duration > 0 and (
                    asset_duration < MIN_VIDEO_US or new_end > asset_duration
                ):
                    raise DomainError("TIMELINE_SOURCE_INVALID", "素材源范围超出原始素材时长")

                old_start = member["timeline_start_us"]
                old_end = member["timeline_end_us"]
                speed = _clip_speed(member)
                duration = _clip_timeline_duration_us(new_start, new_end, speed)
                if anchor == "start":
                    timeline_start, timeline_end = old_start, old_start + duration
                elif anchor == "end":
                    timeline_start, timeline_end = old_end - duration, old_end
                else:
                    if duration != old_end - old_start:
                        raise DomainError(
                            "TIMELINE_INVALID",
                            "滑移素材源范围不能改变片段在时间线中的时长",
                        )
                    timeline_start, timeline_end = old_start, old_end

                member["source_start_us"] = new_start
                member["source_end_us"] = new_end
                member["timeline_start_us"] = timeline_start
                member["timeline_end_us"] = timeline_end
                _clamp_transition_facts_to_duration(member)
                if anchor != "timeline" and member["asset_kind"] == "video":
                    self._trim_bound_captions(
                        document, member["clip_id"], timeline_start, timeline_end, 0
                    )
        elif op == "split_clip":
            _exact_keys(operation, {"op", "clip_id", "source_time_us"})
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] != "video":
                raise DomainError("TIMELINE_INVALID", "只有视频片段可以拆分")
            split_source = _integer(operation.get("source_time_us"), "拆分时间不合法")
            if not clip["source_start_us"] < split_source < clip["source_end_us"]:
                raise DomainError("TIMELINE_INVALID", "拆分时间必须位于片段内部")
            if (
                split_source - clip["source_start_us"] < MIN_VIDEO_US
                or clip["source_end_us"] - split_source < MIN_VIDEO_US
            ):
                raise DomainError("TIMELINE_INVALID", "拆分后的片段不得短于 100ms")
            split_timeline = clip["timeline_start_us"] + round(
                (split_source - clip["source_start_us"]) * 1000 / _clip_speed(clip)
            )
            right = copy.deepcopy(clip)
            right["clip_id"] = f"clip_{new_id()}"
            right["source_start_us"] = split_source
            clip["source_end_us"] = split_source
            index = clips.index(clip)
            clips.insert(index + 1, right)
            _remap_transition_outgoing_after_split(document, clip["clip_id"], right["clip_id"])
            # 自由定位模型：显式落位（左段止于拆分点、右段从拆分点起），
            # normalize 不再重排 V1 时间。
            old_timeline_end = clip["timeline_end_us"]
            clip["timeline_end_us"] = split_timeline
            right["timeline_start_us"] = split_timeline
            right["timeline_end_us"] = old_timeline_end
            _split_fade_pair(clip, right)
            # B3：关键帧按拆分点切分归两侧。
            split_t_us = split_timeline - clip["timeline_start_us"]
            _split_clip_keyframes(clip, right, split_t_us)
            self._split_bound_captions(document, clip["clip_id"], right["clip_id"], split_timeline)
        elif op == "split_edit":
            # W1.4：原子「画面切点 + 声音偏移 Δ」。音频切点 = source_time + audio_delta_us。
            # J-cut：delta<0（下段声先入）；L-cut：delta>0（上段声延后）。
            _exact_keys(
                operation,
                {"op", "clip_id", "source_time_us", "audio_delta_us"},
            )
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] != "video":
                raise DomainError("TIMELINE_INVALID", "只有视频片段可以做声画分离剪辑")
            split_source = _integer(operation.get("source_time_us"), "拆分时间不合法")
            audio_delta = _integer(operation.get("audio_delta_us"), "声音偏移不合法")
            if not clip["source_start_us"] < split_source < clip["source_end_us"]:
                raise DomainError("TIMELINE_INVALID", "拆分时间必须位于片段内部")
            if (
                split_source - clip["source_start_us"] < MIN_VIDEO_US
                or clip["source_end_us"] - split_source < MIN_VIDEO_US
            ):
                raise DomainError("TIMELINE_INVALID", "拆分后的片段不得短于 100ms")
            audio_cut = split_source + audio_delta
            if not (
                clip["source_start_us"] <= audio_cut <= clip["source_end_us"]
            ):
                raise DomainError("TIMELINE_INVALID", "声音切点越出素材范围")
            if (
                audio_cut - clip["source_start_us"] < MIN_VIDEO_US
                and clip["source_end_us"] - audio_cut < MIN_VIDEO_US
            ):
                raise DomainError("TIMELINE_INVALID", "声音切点两侧均过短")
            # 画面拆分（同 split_clip 自由定位语义）
            speed = _clip_speed(clip)
            split_timeline = clip["timeline_start_us"] + round(
                (split_source - clip["source_start_us"]) * 1000 / speed
            )
            right = copy.deepcopy(clip)
            right["clip_id"] = f"clip_{new_id()}"
            right["source_start_us"] = split_source
            clip["source_end_us"] = split_source
            index = clips.index(clip)
            clips.insert(index + 1, right)
            _remap_transition_outgoing_after_split(document, clip["clip_id"], right["clip_id"])
            old_timeline_end = clip["timeline_end_us"]
            clip["timeline_end_us"] = split_timeline
            right["timeline_start_us"] = split_timeline
            right["timeline_end_us"] = old_timeline_end
            _split_fade_pair(clip, right)
            _split_clip_keyframes(clip, right, split_timeline - clip["timeline_start_us"])
            self._split_bound_captions(
                document, clip["clip_id"], right["clip_id"], split_timeline
            )
            # 声音：内嵌 → 派生 A1 并静音 V1（防双声）；已有链接 A1 → 拆 A1。
            gain = clip["audio"].get("gain_db", 0.0)
            linked_audio = next(
                (
                    c
                    for c in _clip_link_members(document, clip)
                    if c is not clip and c.get("asset_kind") == "audio"
                ),
                None,
            )
            if linked_audio is not None:
                if not (
                    linked_audio["source_start_us"]
                    <= audio_cut
                    <= linked_audio["source_end_us"]
                ):
                    raise DomainError("TIMELINE_INVALID", "声音切点越出音频素材范围")
                audio_right = copy.deepcopy(linked_audio)
                audio_right["clip_id"] = f"clip_{new_id()}"
                audio_right["source_start_us"] = audio_cut
                linked_audio["source_end_us"] = audio_cut
                a_index = clips.index(linked_audio)
                clips.insert(a_index + 1, audio_right)
                a_split_t = linked_audio["timeline_start_us"] + (
                    audio_cut - linked_audio["source_start_us"]
                )
                a_old_end = linked_audio["timeline_end_us"]
                linked_audio["timeline_end_us"] = a_split_t
                audio_right["timeline_start_us"] = a_split_t
                audio_right["timeline_end_us"] = a_old_end
                # 组内若拆成多段，保持 link_group_id
                if right.get("link_group_id"):
                    audio_right["link_group_id"] = right["link_group_id"]
            elif clip["audio"].get("enabled"):
                # 内嵌音轨：派生 A1 两段（音频切点），V1 两段静音
                left_audio = {
                    "clip_id": f"clip_{new_id()}",
                    "track_id": AUDIO_TRACK_ID,
                    "order_index": 0,
                    "asset_id": clip["asset_id"],
                    "asset_kind": "audio",
                    "source_start_us": clip["source_start_us"],
                    "source_end_us": audio_cut,
                    "timeline_start_us": clip["timeline_start_us"],
                    "timeline_end_us": clip["timeline_start_us"]
                    + max(0, audio_cut - clip["source_start_us"]),
                    "layout": "fit",
                    "audio": _fade_carried(
                        {"enabled": True, "gain_db": gain}, clip["audio"], "in"
                    ),
                    "speed_milli": 1000,
                }
                right_audio = {
                    "clip_id": f"clip_{new_id()}",
                    "track_id": AUDIO_TRACK_ID,
                    "order_index": 0,
                    "asset_id": clip["asset_id"],
                    "asset_kind": "audio",
                    "source_start_us": audio_cut,
                    "source_end_us": right["source_end_us"],
                    "timeline_start_us": right["timeline_start_us"],
                    "timeline_end_us": right["timeline_start_us"]
                    + max(0, right["source_end_us"] - audio_cut),
                    "layout": "fit",
                    # 淡出取**右段**的 audio：_split_fade_pair 已把淡出归给右段。
                    "audio": _fade_carried(
                        {"enabled": True, "gain_db": gain}, right["audio"], "out"
                    ),
                    "speed_milli": 1000,
                }
                # 时间线长度对齐源音频段（speed=1000）
                left_audio["timeline_end_us"] = left_audio["timeline_start_us"] + (
                    audio_cut - clip["source_start_us"]
                )
                right_audio["timeline_end_us"] = right_audio["timeline_start_us"] + (
                    right["source_end_us"] - audio_cut
                )
                clip["audio"] = {"enabled": False, "gain_db": gain}
                right["audio"] = {"enabled": False, "gain_db": gain}
                clips.append(left_audio)
                clips.append(right_audio)
                for offset, aclip in enumerate(
                    [c for c in clips if c["track_id"] == AUDIO_TRACK_ID]
                ):
                    aclip["order_index"] = offset
            else:
                clip["audio"] = {"enabled": False, "gain_db": gain}
                right["audio"] = {"enabled": False, "gain_db": gain}
            _drop_empty_link_groups(document)
        elif op == "detach_audio":
            # W0.3：A/V 对构造器——同源派生 A1 音频并与画面默认链接（D1）。
            _exact_keys(operation, {"op", "clip_id"})
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] != "video":
                raise DomainError("TIMELINE_INVALID", "只有视频片段可以分离音频")
            if not clip["audio"].get("enabled"):
                raise DomainError("TIMELINE_INVALID", "视频片段没有可分离的音轨")
            if any(
                c.get("asset_kind") == "audio"
                and c.get("asset_id") == clip.get("asset_id")
                and c.get("source_start_us") == clip.get("source_start_us")
                and c.get("source_end_us") == clip.get("source_end_us")
                and c.get("track_id") == AUDIO_TRACK_ID
                for c in clips
            ):
                raise DomainError("TIMELINE_INVALID", "该片段音频已分离")
            audio_clip = {
                "clip_id": f"clip_{new_id()}",
                "track_id": AUDIO_TRACK_ID,
                "order_index": 0,
                "asset_id": clip["asset_id"],
                "asset_kind": "audio",
                "source_start_us": clip["source_start_us"],
                "source_end_us": clip["source_end_us"],
                "timeline_start_us": clip["timeline_start_us"],
                "timeline_end_us": clip["timeline_end_us"],
                "layout": "fit",
                "audio": {
                    **{
                        field: clip["audio"][field]
                        for field in ("fade_in_us", "fade_out_us")
                        if field in clip["audio"]
                    },
                    "enabled": True,
                    "gain_db": clip["audio"].get("gain_db", 0.0),
                },
                "speed_milli": clip.get("speed_milli", 1000),
            }
            group_id = clip.get("link_group_id") or f"link_{new_id()}"
            clip["link_group_id"] = group_id
            audio_clip["link_group_id"] = group_id
            clip["audio"] = {"enabled": False, "gain_db": clip["audio"].get("gain_db", 0.0)}
            clips.append(audio_clip)
            a1_clips = [c for c in clips if c["track_id"] == AUDIO_TRACK_ID]
            audio_clip["order_index"] = len(a1_clips) - 1
        elif op == "set_clip_link":
            _exact_keys(operation, {"op", "clip_ids"})
            clip_ids = operation.get("clip_ids")
            if (
                not isinstance(clip_ids, list)
                or len(clip_ids) < 2
                or len(set(clip_ids)) != len(clip_ids)
            ):
                raise DomainError("TIMELINE_INVALID", "链接至少需要两个不同片段")
            members = [_clip(document, clip_id) for clip_id in clip_ids]
            group_id = f"link_{new_id()}"
            for member in members:
                member["link_group_id"] = group_id
        elif op == "clear_clip_link":
            _exact_keys(operation, {"op", "clip_id"})
            clip = _clip(document, operation.get("clip_id"))
            for member in _clip_link_members(document, clip):
                member.pop("link_group_id", None)
        elif op == "set_layout":
            _exact_keys(operation, {"op", "clip_id", "layout"})
            _clip(document, operation.get("clip_id"))["layout"] = _enum(
                operation.get("layout"), LAYOUTS, "布局不合法"
            )
        elif op == "set_audio":
            _exact_keys(
                operation,
                {"op", "clip_id", "enabled", "gain_db", "fade_in_us", "fade_out_us"},
                optional={"fade_in_us", "fade_out_us"},
            )
            clip = _clip(document, operation.get("clip_id"))
            enabled = operation.get("enabled")
            gain_db = _float_value(operation.get("gain_db"), "音频增益不合法")
            if not isinstance(enabled, bool) or not -60 <= gain_db <= 12:
                raise DomainError("TIMELINE_INVALID", "音频设置不合法")
            if clip["asset_kind"] == "image" and enabled:
                raise DomainError("TIMELINE_INVALID", "图片片段不能启用音频")
            # 淡入/淡出为可选字段：出现时必须是非负整数微秒。缺省 = 保留原值
            # （响度统一等既有 op 只写 enabled/gain_db，不能悄悄清掉用户设的淡变）。
            audio = {"enabled": enabled, "gain_db": gain_db}
            for field in ("fade_in_us", "fade_out_us"):
                if field in operation:
                    # 显式 0 = 清除该淡变：归一为「键不存在」，与老文档同形。
                    value = _fade_value(operation.get(field), "音频淡入淡出时长不合法")
                    if value > 0:
                        audio[field] = value
                elif field in clip["audio"]:
                    audio[field] = clip["audio"][field]
            clip["audio"] = audio
        elif op == "set_clip_transition_facts":
            if not any(
                field in operation
                for field in ("picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out")
            ):
                raise DomainError("TIMELINE_INVALID", "转场来源事实操作至少需要一个字段")
            _exact_keys(
                operation,
                {
                    "op",
                    "clip_id",
                    "picture_fade_in_us",
                    "picture_fade_out_us",
                    "move_in",
                    "move_out",
                },
                optional={"picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out"},
            )
            clip = _clip(document, operation.get("clip_id"))
            if clip.get("asset_kind") == "audio":
                raise DomainError("TIMELINE_INVALID", "画面转场来源事实只能设置在视觉片段上")
            clip_duration = clip["timeline_end_us"] - clip["timeline_start_us"]
            for field in ("picture_fade_in_us", "picture_fade_out_us"):
                if field not in operation:
                    continue
                value = operation[field]
                if value is None:
                    clip.pop(field, None)
                    continue
                duration = _integer(value, "画面淡变时长不合法")
                if duration < 0 or duration > clip_duration:
                    raise DomainError("TIMELINE_TRANSITION_INVALID", "画面淡变时长不得超过片段时长")
                if duration == 0:
                    clip.pop(field, None)
                else:
                    clip[field] = duration
            for field in ("move_in", "move_out"):
                if field not in operation:
                    continue
                value = operation[field]
                if value is None:
                    clip.pop(field, None)
                    continue
                _exact_keys(value, {"preset_id", "duration_us"})
                preset_id = _enum(
                    value.get("preset_id"), TRANSITION_MOVE_PRESET_IDS, "运动转场预设不合法"
                )
                duration = _integer(value.get("duration_us"), "运动转场时长不合法")
                if duration < 0 or duration > clip_duration:
                    raise DomainError("TIMELINE_TRANSITION_INVALID", "运动转场时长不得超过片段时长")
                if duration == 0:
                    clip.pop(field, None)
                else:
                    clip[field] = {"preset_id": preset_id, "duration_us": duration}
            if (
                clip.get("picture_fade_in_us", 0) + clip.get("picture_fade_out_us", 0)
                > clip_duration
            ):
                raise DomainError(
                    "TIMELINE_TRANSITION_INVALID", "画面淡入淡出总时长不得超过片段时长"
                )
        elif op == "set_speed":
            _exact_keys(operation, {"op", "clip_id", "speed_milli", "ripple"}, optional={"ripple"})
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] not in ("video", "audio"):
                raise DomainError("TIMELINE_INVALID", "只有视频/音频片段可以变速")
            speed = operation.get("speed_milli")
            if (
                isinstance(speed, bool)
                or not isinstance(speed, int)
                or not MIN_SPEED_MILLI <= speed <= MAX_SPEED_MILLI
            ):
                raise DomainError("TIMELINE_INVALID", "速度需在 0.1x-100x 之间")
            old_duration = clip["timeline_end_us"] - clip["timeline_start_us"]
            clip["speed_milli"] = speed
            if clip["asset_kind"] == "video":
                # V1 自由定位：起点不动、终点随速度变化；变长时把撞上的
                # 后续片段涟漪右推（变短则留出空隙）。
                new_duration = _clip_timeline_duration_us(
                    clip["source_start_us"], clip["source_end_us"], speed
                )
                clip["timeline_end_us"] = clip["timeline_start_us"] + new_duration
                if operation.get("ripple", True):
                    self._ripple_track_right(clips, captions, clip)
                # B3：片段时长变化，关键帧时间等比重映射。
                _remap_clip_keyframes(clip, old_duration, new_duration)
            else:
                # A1 自由定位：右缘固定、左缘平移以保持终点。
                new_duration = _clip_timeline_duration_us(
                    clip["source_start_us"], clip["source_end_us"], speed
                )
                clip["timeline_start_us"] = clip["timeline_end_us"] - new_duration
                _remap_clip_keyframes(clip, old_duration, new_duration)
            _clamp_transition_facts_to_duration(clip)
        elif op == "set_reverse_playback":
            _exact_keys(operation, {"op", "clip_id", "reverse_playback"})
            clip = _clip(document, operation.get("clip_id"))
            reversed_flag = operation.get("reverse_playback")
            if not isinstance(reversed_flag, bool):
                raise DomainError("TIMELINE_INVALID", "倒放状态不合法")
            if clip["asset_kind"] != "video":
                raise DomainError("TIMELINE_INVALID", "只有视频片段可以倒放")
            clip["reverse_playback"] = reversed_flag
        elif op == "set_image_duration":
            _exact_keys(operation, {"op", "clip_id", "duration_us"})
            clip = _clip(document, operation.get("clip_id"))
            if clip["asset_kind"] != "image":
                raise DomainError("TIMELINE_INVALID", "只有图片片段可以设置时长")
            duration = _integer(operation.get("duration_us"), "图片时长不合法")
            if not MIN_IMAGE_US <= duration <= MAX_IMAGE_US:
                raise DomainError(
                    "TIMELINE_INVALID", "图片时长需至少为 100ms，且不得超出安全整数范围"
                )
            old_duration = clip["timeline_end_us"] - clip["timeline_start_us"]
            clip["timeline_end_us"] = clip["timeline_start_us"] + duration
            # P231：涟漪按轨——任意视觉轨的图片片段时长变化均涟漪右推
            # 同轨后续片段（V1 轨 = 同轨特例，行为不变）。
            self._ripple_track_right(clips, captions, clip)
            _remap_clip_keyframes(clip, old_duration, duration)
            _clamp_transition_facts_to_duration(clip)
        elif op == "add_caption":
            _exact_keys(
                operation,
                {"op", "start_us", "end_us", "text", "preset_id", "source_clip_id"},
            )
            if operation.get("source_clip_id") is not None:
                raise DomainError("TIMELINE_INVALID", "手工字幕 source_clip_id 必须为 null")
            captions.append(
                {
                    "caption_id": f"caption_{new_id()}",
                    "track_id": "C1",
                    "source_clip_id": None,
                    "start_us": _integer(operation.get("start_us"), "字幕开始时间不合法"),
                    "end_us": _integer(operation.get("end_us"), "字幕结束时间不合法"),
                    "text": _caption_text(operation.get("text")),
                    "preset_id": _enum(
                        operation.get("preset_id"), CAPTION_PRESETS, "字幕预设不合法"
                    ),
                    "origin": "user",
                    "edited": True,
                    "source_segment_ids": [],
                }
            )
        elif op == "import_captions":
            # 批量导入字幕（SRT/ASS/LRC 在 desktop 端解析为结构化条目）。
            # replace_existing=true 时先清空手工字幕（origin=user）再导入；
            # 条目按时间排序、校验不重叠，逐条走 add_caption 相同的落库路径。
            _exact_keys(
                operation,
                {"op", "entries", "preset_id", "replace_existing"},
            )
            entries = operation.get("entries")
            if not isinstance(entries, list) or not entries:
                raise DomainError("TIMELINE_INVALID", "字幕条目不合法")
            if len(entries) > 2000:
                raise DomainError("TIMELINE_INVALID", "单次最多导入 2000 条字幕")
            preset = _enum(operation.get("preset_id"), CAPTION_PRESETS, "字幕预设不合法")
            parsed: list[tuple[int, int, str]] = []
            for entry in entries:
                if not isinstance(entry, dict) or set(entry.keys()) != {
                    "start_us",
                    "end_us",
                    "text",
                }:
                    raise DomainError("TIMELINE_INVALID", "字幕条目不合法")
                start = _integer(entry.get("start_us"), "字幕开始时间不合法")
                end = _integer(entry.get("end_us"), "字幕结束时间不合法")
                if start < 0 or end - start < MIN_CAPTION_US:
                    raise DomainError("TIMELINE_INVALID", "字幕条目时长不足 0.2s")
                parsed.append((start, end, _caption_text(entry.get("text"))))
            parsed.sort(key=lambda item: item[0])
            for index in range(1, len(parsed)):
                if parsed[index][0] < parsed[index - 1][1]:
                    raise DomainError("TIMELINE_INVALID", "字幕条目时间重叠")
            if operation.get("replace_existing") is True:
                captions[:] = [c for c in captions if c.get("origin") != "user"]
            for start, end, text in parsed:
                captions.append(
                    {
                        "caption_id": f"caption_{new_id()}",
                        "track_id": "C1",
                        "source_clip_id": None,
                        "start_us": start,
                        "end_us": end,
                        "text": text,
                        "preset_id": preset,
                        "origin": "user",
                        "edited": True,
                        "source_segment_ids": [],
                    }
                )
        elif op == "remove_caption":
            _exact_keys(operation, {"op", "caption_id"})
            captions.remove(_caption(document, operation.get("caption_id")))
        elif op == "update_caption":
            _exact_keys(operation, {"op", "caption_id", "text"})
            caption = _caption(document, operation.get("caption_id"))
            caption["text"] = _caption_text(operation.get("text"))
            caption["edited"] = True
        elif op == "set_caption_timing":
            _exact_keys(operation, {"op", "caption_id", "start_us", "end_us"})
            caption = _caption(document, operation.get("caption_id"))
            caption["start_us"] = _integer(operation.get("start_us"), "字幕开始时间不合法")
            caption["end_us"] = _integer(operation.get("end_us"), "字幕结束时间不合法")
            caption["edited"] = True
        elif op == "set_caption_preset":
            _exact_keys(operation, {"op", "caption_id", "preset_id"})
            caption = _caption(document, operation.get("caption_id"))
            caption["preset_id"] = _enum(
                operation.get("preset_id"), CAPTION_PRESETS, "字幕预设不合法"
            )
            caption["edited"] = True
        elif op == "set_caption_style":
            # B4：部分覆盖合并（未提及字段保留预设或既有覆盖）。
            _exact_keys(operation, {"op", "caption_id", "style"})
            caption = _caption(document, operation.get("caption_id"))
            style = _validate_caption_style(operation.get("style"), self.font_families)
            override = dict(caption.get("style_override") or {})
            override.update(style)
            caption["style_override"] = override
            caption["edited"] = True
        elif op == "clear_caption_style":
            _exact_keys(operation, {"op", "caption_id"})
            caption = _caption(document, operation.get("caption_id"))
            if "style_override" not in caption:
                raise DomainError("TIMELINE_INVALID", "该字幕没有样式覆盖")
            del caption["style_override"]
            caption["edited"] = True
        elif op == "set_clip_locked":
            _exact_keys(operation, {"op", "clip_id", "locked"})
            clip_id = _clip(document, operation.get("clip_id"))["clip_id"]
            locked = operation.get("locked")
            if not isinstance(locked, bool):
                raise DomainError("TIMELINE_INVALID", "锁定状态不合法")
            locked_ids = document["locked_elements"]
            if locked and clip_id not in locked_ids:
                locked_ids.append(clip_id)
            elif not locked and clip_id in locked_ids:
                locked_ids.remove(clip_id)
        elif op == "add_track":
            _exact_keys(
                operation,
                {"op", "kind", "track_id", "before_track_id", "after_track_id", "audio_index"},
                optional={"track_id", "before_track_id", "after_track_id", "audio_index"},
            )
            kind = _enum(operation.get("kind"), ("video", "audio", "text"), "轨道类型不合法")
            tracks_list = document["tracks"]
            prefix = {"video": "V", "audio": "A", "text": "T"}[kind]
            first_number = {"video": 2, "audio": 2, "text": 1}[kind]
            existing_ids = {track.get("id") for track in tracks_list}
            requested_id = operation.get("track_id")
            if requested_id is None:
                number = first_number
                while f"{prefix}{number}" in existing_ids:
                    number += 1
                requested_id = f"{prefix}{number}"
            if (
                not isinstance(requested_id, str)
                or not requested_id.startswith(prefix)
                or requested_id in existing_ids
                or requested_id in {MAIN_TRACK_ID, AUDIO_TRACK_ID, CAPTION_TRACK_ID}
                or not requested_id[len(prefix):].isdigit()
                or int(requested_id[len(prefix):]) < first_number
            ):
                raise DomainError("TIMELINE_INVALID", "新增轨道 ID 不合法或已存在")
            _identifier(requested_id, "新增轨道 ID 不合法")
            before_id = operation.get("before_track_id")
            after_id = operation.get("after_track_id")
            audio_index = operation.get("audio_index")
            if before_id is not None and after_id is not None:
                raise DomainError("TIMELINE_INVALID", "新增轨道锚点不能同时指定前后位置")
            if audio_index is not None and (
                before_id is not None or after_id is not None or kind != "audio"
            ):
                raise DomainError("TIMELINE_INVALID", "audio_index 仅适用于无锚点的新增音频轨")
            new_track = _empty_track(requested_id, kind)
            if kind == "audio":
                audio_ids = [track["id"] for track in tracks_list if track.get("kind") == "audio"]
                if audio_index is not None:
                    if (
                        isinstance(audio_index, bool)
                        or not isinstance(audio_index, int)
                        or not 0 <= audio_index <= len(audio_ids) - 1
                    ):
                        raise DomainError("TIMELINE_INVALID", "音频轨插入位置不合法")
                    slot = audio_index
                    insertion_id = audio_ids[slot + 1] if slot < len(audio_ids) - 1 else None
                    insert_at = (
                        next(
                            i for i, track in enumerate(tracks_list) if track["id"] == insertion_id
                        )
                        if insertion_id is not None
                        else len(tracks_list)
                    )
                elif before_id is not None or after_id is not None:
                    anchor_id = before_id if before_id is not None else after_id
                    anchor = next(
                        (i for i, track in enumerate(tracks_list) if track["id"] == anchor_id), None
                    )
                    if (
                        anchor is None
                        or tracks_list[anchor].get("kind") != "audio"
                        or anchor_id == AUDIO_TRACK_ID
                        and before_id is not None
                    ):
                        raise DomainError("TIMELINE_INVALID", "音频轨锚点必须是音频轨")
                    insert_at = anchor + (1 if after_id is not None else 0)
                else:
                    insert_at = len(tracks_list)
            else:
                if before_id is not None or after_id is not None:
                    anchor_id = before_id if before_id is not None else after_id
                    anchor = next(
                        (i for i, track in enumerate(tracks_list) if track["id"] == anchor_id), None
                    )
                    if (
                        anchor is None
                        or anchor_id == CAPTION_TRACK_ID
                        or tracks_list[anchor].get("kind") not in ("video", "text")
                    ):
                        raise DomainError("TIMELINE_INVALID", "视觉轨锚点必须是视频或文本轨")
                    insert_at = anchor + (1 if after_id is not None else 0)
                else:
                    insert_at = next(
                        (
                            i
                            for i, track in enumerate(tracks_list)
                            if track.get("id") == CAPTION_TRACK_ID
                        ),
                        next(
                            i
                            for i, track in enumerate(tracks_list)
                            if track.get("id") == MAIN_TRACK_ID
                        ),
                    )
            tracks_list.insert(insert_at, new_track)
        elif op == "remove_track":
            # 删除动态轨道：其上的片段与绑定字幕一并级联删除。
            # 仅主视频轨与音频轨位置、数量固定；文本轨与其他动态轨一致可删除。
            _exact_keys(operation, {"op", "track_id"})
            track_id = operation.get("track_id")
            if track_id in {MAIN_TRACK_ID, AUDIO_TRACK_ID}:
                raise DomainError("TIMELINE_INVALID", "固定轨道不能删除")
            tracks_list = document["tracks"]
            track = next((t for t in tracks_list if t.get("id") == track_id), None)
            if track is None:
                raise DomainError("TIMELINE_INVALID", "轨道不存在")
            removed_clip_ids = {
                clip["clip_id"] for clip in clips if clip.get("track_id") == track_id
            }
            if removed_clip_ids.intersection(document.get("locked_elements", [])):
                raise DomainError("TIMELINE_LOCKED", "轨道中存在锁定的片段")
            for clip in clips:
                if clip["clip_id"] in removed_clip_ids and clip.get("link_group_id"):
                    for member in _clip_link_members(document, clip):
                        member_track = next(
                            (t for t in tracks_list if t.get("id") == member.get("track_id")), None
                        )
                        if member["clip_id"] in document.get("locked_elements", []) or (
                            member_track and member_track.get("locked")
                        ):
                            raise DomainError("TIMELINE_LOCKED", "轨道中存在已锁定的链接片段")
            clips[:] = [clip for clip in clips if clip.get("track_id") != track_id]
            captions[:] = [
                caption
                for caption in captions
                if caption.get("source_clip_id") not in removed_clip_ids
            ]
            document["locked_elements"] = [
                item
                for item in document.get("locked_elements", [])
                if item not in removed_clip_ids
            ]
            tracks_list.remove(track)
        elif op == "move_track":
            # to_index 是同一轨道组内的 0-based 动态位置；A1/V1/C1 保持固定。
            _exact_keys(operation, {"op", "track_id", "to_index"})
            track_id = operation.get("track_id")
            to_index = operation.get("to_index")
            if track_id in {MAIN_TRACK_ID, AUDIO_TRACK_ID}:
                raise DomainError("TIMELINE_INVALID", "固定轨道不能移动")
            tracks_list = document["tracks"]
            track = next((t for t in tracks_list if t.get("id") == track_id), None)
            if track is None:
                raise DomainError("TIMELINE_INVALID", "轨道不存在")
            if track.get("id") in {MAIN_TRACK_ID, AUDIO_TRACK_ID, CAPTION_TRACK_ID}:
                raise DomainError("TIMELINE_INVALID", "固定轨道不能移动")
            fixed_track_ids = {MAIN_TRACK_ID, AUDIO_TRACK_ID, CAPTION_TRACK_ID}
            if track.get("kind") == "audio":
                group = [
                    item for item in tracks_list
                    if item.get("kind") == "audio" and item.get("id") not in fixed_track_ids
                ]
            else:
                group = [
                    item
                    for item in tracks_list
                    if item.get("kind") in ("video", "text")
                    and item.get("id") not in fixed_track_ids
                ]
            dynamic_count = len(group)
            if (
                not isinstance(to_index, int)
                or isinstance(to_index, bool)
                or not 0 <= to_index < dynamic_count
            ):
                raise DomainError("TIMELINE_INVALID", "目标轨道位置不合法")
            group.remove(track)
            group.insert(to_index, track)
            if track.get("kind") == "audio":
                first_dynamic_audio = (
                    next(
                        i for i, item in enumerate(tracks_list) if item.get("id") == AUDIO_TRACK_ID
                    )
                    + 1
                )
                tracks_list[:] = [
                    item
                    for item in tracks_list
                    if item.get("kind") != "audio" or item.get("id") == AUDIO_TRACK_ID
                ]
                tracks_list[first_dynamic_audio:first_dynamic_audio] = group
            else:
                slots = [
                    i
                    for i, item in enumerate(tracks_list)
                    if item.get("kind") in ("video", "text")
                    and item.get("id") not in fixed_track_ids
                ]
                for slot, member in zip(slots, group, strict=True):
                    tracks_list[slot] = member
        elif op == "set_track_flags":
            # 轨道属性（部分覆盖）：锁定全类型；隐藏仅视频/文本；
            # 静音/独奏仅视频/音频。
            _exact_keys(
                operation,
                {"op", "track_id", "locked", "hidden", "muted", "solo"},
                optional={"locked", "hidden", "muted", "solo"},
            )
            track = next(
                (
                    item
                    for item in document.get("tracks", [])
                    if item.get("id") == operation.get("track_id")
                ),
                None,
            )
            if track is None:
                raise DomainError("TIMELINE_INVALID", "轨道不存在")
            kind = track.get("kind")
            for flag in ("locked", "hidden", "muted", "solo"):
                value = operation.get(flag)
                if value is None:
                    continue
                if not isinstance(value, bool):
                    raise DomainError("TIMELINE_INVALID", "轨道标志不合法")
                if flag == "hidden" and kind not in ("video", "text"):
                    raise DomainError("TIMELINE_INVALID", "音频轨道不支持隐藏")
                if flag in ("muted", "solo") and kind not in ("video", "audio"):
                    raise DomainError("TIMELINE_INVALID", "文本轨道不支持静音/独奏")
                track[flag] = value
        elif op == "set_clip_keyframes":
            # B3：整属性覆盖（拖拽幂等提交，单 Revision 可撤销）。
            _exact_keys(operation, {"op", "clip_id", "property", "frames"})
            clip = _clip(document, operation.get("clip_id"))
            property_name = operation.get("property")
            if property_name not in KEYFRAME_PROPERTIES:
                raise DomainError("TIMELINE_INVALID", "关键帧属性不合法")
            frames = _validate_keyframe_track(
                operation.get("frames"), property_name,
                clip["timeline_end_us"] - clip["timeline_start_us"],
            )
            keyframes = clip.setdefault("keyframes", {})
            keyframes[property_name] = {"frames": frames}
        elif op == "clear_clip_keyframes":
            _exact_keys(operation, {"op", "clip_id", "property"})
            clip = _clip(document, operation.get("clip_id"))
            property_name = operation.get("property")
            if property_name not in KEYFRAME_PROPERTIES:
                raise DomainError("TIMELINE_INVALID", "关键帧属性不合法")
            keyframes = clip.get("keyframes")
            if not keyframes or property_name not in keyframes:
                raise DomainError("TIMELINE_INVALID", "该属性没有关键帧")
            del keyframes[property_name]
            if not keyframes:
                del clip["keyframes"]
        elif op == "set_clip_transform":
            # P1：整块替换片段静态变换（ful自可撤销）；字段必须合法。
            _exact_keys(operation, {"op", "clip_id", "transform"})
            clip = _clip(document, operation.get("clip_id"))
            transform = operation.get("transform")
            if not isinstance(transform, dict):
                raise DomainError("TIMELINE_INVALID", "静态变换不合法")
            _exact_keys(
                transform,
                {"x", "y", "scale", "rotate", "opacity"},
                optional={"x", "y", "scale", "rotate", "opacity"},
            )
            cleaned: dict[str, Any] = {}
            for field, value in transform.items():
                if field == "opacity" or field == "scale" or field == "rotate":
                    if isinstance(value, bool) or not isinstance(value, (int, float)):
                        raise DomainError("TIMELINE_INVALID", f"静态 {field} 不合法")
                if field == "x" or field == "y":
                    if (
                        isinstance(value, bool)
                        or not isinstance(value, (int, float))
                        or not 0 <= value <= 1
                    ):
                        raise DomainError("TIMELINE_INVALID", f"静态 {field} 不合法")
                cleaned[field] = value
            if not cleaned:
                clip.pop("transform", None)
            else:
                clip["transform"] = cleaned
        elif op == "set_clip_mask":
            # P2：整块替换片段蒙版（线性/矩形/椭圆）；字段必须合法，空 dict 清除。
            _exact_keys(operation, {"op", "clip_id", "mask"})
            clip = _clip(document, operation.get("clip_id"))
            mask = operation.get("mask")
            if not isinstance(mask, dict):
                raise DomainError("TIMELINE_INVALID", "蒙版不合法")
            if not mask:
                clip.pop("mask", None)
                return
            _exact_keys(
                mask,
                {"kind", "x", "y", "width", "height", "rotation", "feather", "invert"},
                optional={"x", "y", "width", "height", "rotation", "feather", "invert"},
            )
            if mask.get("kind") not in ("linear", "rect", "ellipse"):
                raise DomainError("TIMELINE_INVALID", "蒙版类型不合法")
            cleaned_mask: dict[str, Any] = {}
            for field, value in mask.items():
                if field == "invert":
                    if value is not None and not isinstance(value, bool):
                        raise DomainError("TIMELINE_INVALID", "蒙版反选不合法")
                    cleaned_mask[field] = value
                    continue
                if field == "kind":
                    cleaned_mask[field] = value
                    continue
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise DomainError("TIMELINE_INVALID", f"蒙版 {field} 不合法")
                if field == "width" or field == "height":
                    if value <= 0 or value > 1:
                        raise DomainError("TIMELINE_INVALID", f"蒙版 {field} 不合法")
                elif field in ("x", "y", "feather"):
                    if not 0 <= value <= 1:
                        raise DomainError("TIMELINE_INVALID", f"蒙版 {field} 不合法")
                elif field == "rotation":
                    if not -180 <= value <= 180:
                        raise DomainError("TIMELINE_INVALID", f"蒙版 {field} 不合法")
                cleaned_mask[field] = value
            if not cleaned_mask:
                clip.pop("mask", None)
            else:
                if cleaned_mask.get("kind") is None:
                    raise DomainError("TIMELINE_INVALID", "蒙版类型必填")
                clip["mask"] = cleaned_mask
        elif op == "set_clip_keying":
            # P3：整块替换片段抠像（纯色/绿幕）。空 dict 清除；字段必须合法。
            _exact_keys(operation, {"op", "clip_id", "keying"})
            clip = _clip(document, operation.get("clip_id"))
            keying = operation.get("keying")
            if not isinstance(keying, dict):
                raise DomainError("TIMELINE_INVALID", "抠像不合法")
            if not keying:
                clip.pop("keying", None)
                return
            _exact_keys(
                keying,
                {"color", "similarity", "blend", "invert"},
                optional={"color", "similarity", "blend", "invert"},
            )
            if "color" in keying and not (
                isinstance(keying["color"], str)
                and len(keying["color"]) == 6
                and all(ch in "0123456789abcdefABCDEF" for ch in keying["color"])
            ):
                raise DomainError("TIMELINE_INVALID", "抠像颜色需为 6 位十六进制")
            cleaned_keying: dict[str, Any] = {}
            for field in ("similarity", "blend"):
                value = keying.get(field)
                if value is None:
                    continue
                if (
                    isinstance(value, bool)
                    or not isinstance(value, (int, float))
                    or not 0 <= value <= 1
                ):
                    raise DomainError("TIMELINE_INVALID", f"抠像 {field} 不合法")
                cleaned_keying[field] = value
            if "color" in keying:
                cleaned_keying["color"] = keying["color"]
            if "invert" in keying:
                if not isinstance(keying["invert"], bool):
                    raise DomainError("TIMELINE_INVALID", "抠像反选不合法")
                cleaned_keying["invert"] = keying["invert"]
            clip["keying"] = cleaned_keying
        elif op == "add_transition":
            _exact_keys(operation, {"op", "after_clip_id", "kind", "duration_us"})
            document.setdefault("transitions", [])
            anchor, successor = self._transition_neighbors(clips, operation.get("after_clip_id"))
            self._require_unlocked(
                document,
                {
                    "op": op,
                    "clip_id": anchor["clip_id"],
                    "after_clip_id": anchor["clip_id"],
                    "incoming_clip_id": successor["clip_id"],
                },
            )
            kind = _enum(operation.get("kind"), TRANSITION_KINDS, "转场类型不合法")
            duration = _integer(operation.get("duration_us"), "转场时长不合法")
            if not MIN_TRANSITION_US <= duration <= MAX_TRANSITION_US:
                raise DomainError("TIMELINE_TRANSITION_INVALID", "转场时长需为 0.1-2 秒")
            if any(item["after_clip_id"] == anchor["clip_id"] for item in document["transitions"]):
                raise DomainError("TIMELINE_TRANSITION_EXISTS", "两片段之间已存在转场")
            if len(document["transitions"]) >= MAX_TRANSITIONS:
                raise DomainError("TIMELINE_TRANSITION_INVALID", "转场数量已达上限")
            document["transitions"].append(
                {
                    "transition_id": f"transition_{new_id()}",
                    "after_clip_id": anchor["clip_id"],
                    "incoming_clip_id": successor["clip_id"],
                    "kind": kind,
                    "duration_us": duration,
                }
            )
        elif op == "update_transition":
            _exact_keys(
                operation,
                {"op", "transition_id", "kind", "duration_us"},
                optional={"kind", "duration_us"},
            )
            transition = _transition(document, operation.get("transition_id"))
            kind = operation.get("kind")
            if kind is not None:
                transition["kind"] = _enum(kind, TRANSITION_KINDS, "转场类型不合法")
            duration = operation.get("duration_us")
            if duration is not None:
                duration = _integer(duration, "转场时长不合法")
                if not MIN_TRANSITION_US <= duration <= MAX_TRANSITION_US:
                    raise DomainError("TIMELINE_TRANSITION_INVALID", "转场时长需为 0.1-2 秒")
                transition["duration_us"] = duration
        elif op == "remove_transition":
            _exact_keys(operation, {"op", "transition_id"})
            transition = _transition(document, operation.get("transition_id"))
            document["transitions"].remove(transition)
        self._normalize_timing(document, old_starts)

    def _place_clip_at_time(
        self, clips: list[dict[str, Any]], clip: dict[str, Any], track_id: str
    ) -> None:
        """Insert a freely positioned clip into the document's same-track time order."""
        start = clip["timeline_start_us"]
        insert_at = next(
            (
                index
                for index, candidate in enumerate(clips)
                if candidate.get("track_id") == track_id
                and candidate["timeline_start_us"] >= start
            ),
            len(clips),
        )
        clips.insert(insert_at, clip)

    def _place_clip_on_track(
        self,
        clips: list[dict[str, Any]],
        captions: list[dict[str, Any]],
        clip: dict[str, Any],
        at_index: Any,
        track_id: str,
    ) -> None:
        """把新片段安置到指定轨道的时间槽 `at_index`（或该轨内容末尾）。

        落点 = 目标轨道时间序第 at_index 个片段的起点（追加时为该轨内容最大
        终点）；混合列表按该锚点片段的位置插入，保持列表顺序可读。冲突片段
        在目标轨道内涟漪右推。
        """
        track_clips = sorted(
            (c for c in clips if c["track_id"] == track_id),
            key=lambda c: c["timeline_start_us"],
        )
        track_count = len(track_clips)
        # at_index 来自混合列表序号（可能含 A1 片段），钳制到目标轨范围。
        clamped_index = max(
            0,
            min(
                int(at_index)
                if isinstance(at_index, int) and not isinstance(at_index, bool)
                else track_count,
                track_count,
            ),
        )
        slot = clamped_index
        if slot < track_count:
            target_start = track_clips[slot]["timeline_start_us"]
        else:
            target_start = max((c["timeline_end_us"] for c in track_clips), default=0)
        duration = clip["timeline_end_us"] - clip["timeline_start_us"]
        clip["timeline_start_us"] = target_start
        clip["timeline_end_us"] = target_start + duration
        insert_pos = clips.index(track_clips[slot]) if slot < track_count else len(clips)
        clips.insert(insert_pos, clip)
        self._ripple_track_right(clips, captions, clip)

    def _replace_clip_source(
        self,
        db: sqlite3.Connection,
        project_id: str,
        document: dict[str, Any],
        operation: dict[str, Any],
    ) -> None:
        _exact_keys(operation, {"op", "clip_id", "asset_id"})
        clip = _clip(document, operation.get("clip_id"))
        target_asset_id = _identifier(operation.get("asset_id"), "Asset ID 不合法")
        if target_asset_id == clip.get("asset_id"):
            raise DomainError("TIMELINE_INVALID", "替换素材必须与当前素材不同")
        self._require_unlocked(document, {"op": "replace_clip_source", "clip_id": clip["clip_id"]})
        track = next(
            (item for item in document["tracks"] if item.get("id") == clip.get("track_id")), None
        )
        if track is None or track.get("locked"):
            raise DomainError("TIMELINE_LOCKED", "目标轨道已锁定或不存在")
        asset = self._asset(db, project_id, target_asset_id)
        media = json_loads(asset["media_info_json"]) if asset["media_info_json"] else {}
        old_duration = int(clip["timeline_end_us"]) - int(clip["timeline_start_us"])
        start = int(clip["timeline_start_us"])
        is_audio_target = track.get("kind") == "audio"
        if is_audio_target:
            if asset["kind"] not in ("audio", "video"):
                raise DomainError("TIMELINE_INVALID", "音频轨只能替换为音频或视频素材")
            source_kind = "audio"
        else:
            if asset["kind"] not in ("video", "image"):
                raise DomainError("TIMELINE_INVALID", "视觉轨只能替换为视频或图片素材")
            source_kind = asset["kind"]

        replacement = copy.deepcopy(clip)
        replacement["asset_id"] = target_asset_id
        replacement["asset_kind"] = source_kind
        replacement["layout"] = clip.get("layout", "fit")
        if source_kind != "video":
            replacement.pop("reverse_playback", None)

        if source_kind == "image":
            replacement["source_start_us"] = None
            replacement["source_end_us"] = None
            replacement.pop("speed_milli", None)
            replacement["audio"] = {
                "enabled": False,
                "gain_db": float(clip["audio"].get("gain_db", 0.0)),
            }
            duration = old_duration
        else:
            asset_duration = media.get("duration_us")
            if isinstance(asset_duration, bool) or (
                asset_duration is not None
                and not isinstance(asset_duration, int)
            ):
                raise DomainError("TIMELINE_SOURCE_INVALID", "替换素材缺少可校验的有限时长")
            if asset_duration is not None and 0 < asset_duration < MIN_VIDEO_US:
                raise DomainError("TIMELINE_SOURCE_INVALID", "替换素材缺少可校验的有限时长")
            speed = _clip_speed(clip)
            needed_source = _round_half_up_ratio(old_duration * speed, 1000)
            source_start = 0
            source_end = (
                min(asset_duration, needed_source)
                if asset_duration is not None and asset_duration > 0
                else needed_source
            )
            if source_end > MAX_IMAGE_US - source_start:
                raise DomainError("TIMELINE_INVALID", "替换源范围超出安全整数范围")
            if source_end < MIN_VIDEO_US:
                raise DomainError("TIMELINE_INVALID", "替换素材不足 100ms")
            duration = _clip_timeline_duration_us(source_start, source_end, speed)
            if duration < MIN_VIDEO_US:
                raise DomainError("TIMELINE_INVALID", "替换素材不足 100ms")
            replacement["source_start_us"] = source_start
            replacement["source_end_us"] = source_end
            replacement["speed_milli"] = speed
            old_audio = clip["audio"]
            has_audio = bool(media.get("audio_streams"))
            if is_audio_target:
                replacement["audio"] = {
                    **{
                        key: old_audio[key]
                        for key in ("fade_in_us", "fade_out_us")
                        if key in old_audio
                    },
                    "enabled": True,
                    "gain_db": float(old_audio.get("gain_db", 0.0)),
                }
                if asset["kind"] == "video" and not has_audio:
                    # Retain audio clip semantics; renderer supplies equal-length silence.
                    pass
            else:
                replacement["audio"] = {
                    **(
                        {
                            key: old_audio[key]
                            for key in ("fade_in_us", "fade_out_us")
                            if key in old_audio
                        }
                        if has_audio
                        else {}
                    ),
                    "enabled": bool(old_audio.get("enabled")) and has_audio,
                    "gain_db": float(old_audio.get("gain_db", 0.0)),
                }
            # A shorter source shortens the clip from its original start; a longer source
            # is trimmed to the exact source window needed to keep the target duration.
        end = start + duration
        if end > MAX_IMAGE_US:
            raise DomainError("TIMELINE_INVALID", "替换后的时间线结束点超出安全整数范围")
        replacement["timeline_start_us"] = start
        replacement["timeline_end_us"] = end
        old_duration = end - start
        if source_kind == "image":
            replacement["timeline_end_us"] = start + duration
        if source_kind == "audio":
            for field in ("keyframes", "transform", "mask", "keying"):
                replacement.pop(field, None)
        _clamp_transition_facts_to_duration(replacement)
        clip.clear()
        clip.update(replacement)

    def _ripple_track_right(
        self,
        clips: list[dict[str, Any]],
        captions: list[dict[str, Any]],
        changed: dict[str, Any],
    ) -> None:
        """把与 changed 片段当前占用区间冲突的**同轨**片段向右顺延（涟漪推移）。

        前置不变量：操作前该轨道内片段互不重叠。从变更片段的终点开始向右走，
        依次把撞上屏障的片段推到屏障处，直到某片段起点不再早于屏障。
        被推移片段绑定的字幕随片段平移；保持相对顺序与既有空隙。
        """
        start = changed["timeline_start_us"]
        barrier = changed["timeline_end_us"]
        track_id = changed["track_id"]
        track_others = sorted(
            (c for c in clips if c.get("track_id") == track_id and c is not changed),
            key=lambda c: c["timeline_start_us"],
        )
        for other in track_others:
            if other["timeline_start_us"] >= barrier:
                break  # 已按起点排序：之后不会再撞屏障
            if other["timeline_start_us"] < start:
                continue  # 位于变更片段左侧，不受影响
            delta = barrier - other["timeline_start_us"]
            other["timeline_start_us"] += delta
            other["timeline_end_us"] += delta
            barrier = other["timeline_end_us"]
            for caption in captions:
                if caption.get("source_clip_id") == other["clip_id"]:
                    caption["start_us"] += delta
                    caption["end_us"] += delta

    def _transcript_clips(
        self,
        db: sqlite3.Connection,
        project_id: str,
        source: dict[str, Any],
        layout: Any,
        caption_preset: Any,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
        transcript_id = _identifier(source.get("transcript_id"), "Transcript ID 不合法")
        segment_ids = source.get("segment_ids")
        before = _padding(source.get("padding_before_us"))
        after = _padding(source.get("padding_after_us"))
        create_captions = source.get("create_captions")
        if not isinstance(create_captions, bool):
            raise DomainError("TIMELINE_SOURCE_INVALID", "create_captions 必须为布尔值")
        if (
            not isinstance(segment_ids, list)
            or not segment_ids
            or any(not isinstance(value, str) for value in segment_ids)
            or len(set(segment_ids)) != len(segment_ids)
        ):
            raise DomainError("TIMELINE_SOURCE_INVALID", "转录选段不能为空或重复")
        transcript = db.execute(
            "SELECT t.*,a.project_id,a.kind,a.availability,a.fingerprint,a.media_info_json "
            "FROM transcripts t JOIN assets a ON a.id=t.asset_id WHERE t.id=?",
            (transcript_id,),
        ).fetchone()
        if (
            transcript is None
            or transcript["status"] != "ready"
            or transcript["project_id"] != project_id
            or transcript["kind"] != "video"
            or transcript["availability"] != "available"
            or transcript["source_fingerprint"] != transcript["fingerprint"]
        ):
            raise DomainError("TIMELINE_SOURCE_INVALID", "转录来源无效或已过期")
        placeholders = ",".join("?" for _ in segment_ids)
        rows = db.execute(
            f"SELECT * FROM transcript_segments WHERE transcript_id=? AND id IN ({placeholders})",
            (transcript_id, *segment_ids),
        ).fetchall()
        by_id = {row["id"]: row for row in rows}
        if set(by_id) != set(segment_ids):
            raise DomainError("TIMELINE_SOURCE_INVALID", "转录选段不存在")
        segments = [by_id[segment_id] for segment_id in segment_ids]
        if any(
            segments[index]["start_us"] < segments[index - 1]["end_us"]
            for index in range(1, len(segments))
        ):
            raise DomainError("TIMELINE_SOURCE_INVALID", "转录选段必须按时间有序且不重叠")
        asset_duration = transcript["duration_us"]
        clips: list[dict[str, Any]] = []
        captions: list[dict[str, Any]] = []
        timeline_offset = 0
        for segment in segments:
            start = max(0, segment["start_us"] - before)
            end = min(asset_duration, segment["end_us"] + after)
            clip = self._asset_clip(
                db, project_id, transcript["asset_id"], layout, start, end, None
            )
            clip["timeline_start_us"] = timeline_offset
            clip["timeline_end_us"] = timeline_offset + end - start
            clips.append(clip)
            if create_captions:
                captions.append(
                    {
                        "caption_id": f"caption_{new_id()}",
                        "track_id": "C1",
                        "source_clip_id": clip["clip_id"],
                        "start_us": timeline_offset + segment["start_us"] - start,
                        "end_us": timeline_offset + segment["end_us"] - start,
                        "text": _caption_text(segment["text"]),
                        "preset_id": _enum(caption_preset, CAPTION_PRESETS, "字幕预设不合法"),
                        "origin": "transcript",
                        "edited": False,
                        "source_segment_ids": [segment["id"]],
                    }
                )
            timeline_offset += end - start
        return clips, captions, transcript_id

    def _overwrite_track_range(
        self,
        document: dict[str, Any],
        track_id: str,
        start_us: int,
        end_us: int,
    ) -> None:
        """Replace one track range while preserving the uncovered ends of intersecting clips.

        OpenFilm's Alt-drop overwrite takes time off the destination track. Linked clips
        remain protected; transitions are recomputed from the final clip facts.
        """
        if end_us <= start_us:
            raise DomainError("TIMELINE_INVALID", "覆盖区间必须大于零")
        tracks = document.get("tracks", [])
        track = next((item for item in tracks if item.get("id") == track_id), None)
        if track is None or track.get("kind") not in {"video", "audio"}:
            raise DomainError("TIMELINE_INVALID", "覆盖目标轨道不可编辑")
        if track.get("locked"):
            raise DomainError("TIMELINE_LOCKED", "目标轨道已锁定")

        clips = document["clips"]
        captions = document["captions"]
        locked_ids = set(document.get("locked_elements", []))
        overlaps = [
            clip
            for clip in clips
            if clip.get("track_id") == track_id
            and clip["timeline_start_us"] < end_us
            and clip["timeline_end_us"] > start_us
        ]
        if any(clip["clip_id"] in locked_ids for clip in overlaps):
            raise DomainError("TIMELINE_LOCKED", "覆盖范围内有锁定片段")
        if any(clip.get("link_group_id") for clip in overlaps):
            raise DomainError("TIMELINE_LINKED", "覆盖范围内有链接片段，请先取消链接")
        def source_window(
            clip: dict[str, Any], segment_start: int, segment_end: int
        ) -> tuple[int, int]:
            source_start = clip["source_start_us"]
            source_end = clip["source_end_us"]
            speed = _clip_speed(clip)
            offset_start = round((segment_start - clip["timeline_start_us"]) * speed / 1000)
            offset_end = round((segment_end - clip["timeline_start_us"]) * speed / 1000)
            if clip.get("reverse_playback"):
                return source_end - offset_end, source_end - offset_start
            return source_start + offset_start, source_start + offset_end

        def apply_segment(
            clip: dict[str, Any], segment_start: int, segment_end: int
        ) -> None:
            if segment_end - segment_start < (
                MIN_IMAGE_US if clip["asset_kind"] == "image" else MIN_VIDEO_US
            ):
                raise DomainError("TIMELINE_INVALID", "覆盖会留下短于最小时长的片段")
            if clip["asset_kind"] in ("video", "audio"):
                new_source_start, new_source_end = source_window(clip, segment_start, segment_end)
                clip["source_start_us"] = new_source_start
                clip["source_end_us"] = new_source_end
            clip["timeline_start_us"] = segment_start
            clip["timeline_end_us"] = segment_end
            _clamp_transition_facts_to_duration(clip)
            if clip["asset_kind"] in ("video", "audio") and (
                _clip_timeline_duration_us(
                    clip["source_start_us"], clip["source_end_us"], _clip_speed(clip)
                )
                != segment_end - segment_start
            ):
                raise DomainError(
                    "TIMELINE_INVALID", "覆盖边界与片段帧率/速度不匹配，请将落点吸附到片段边界"
                )

        for clip in list(overlaps):
            old_start, old_end = clip["timeline_start_us"], clip["timeline_end_us"]
            cut_start, cut_end = max(old_start, start_us), min(old_end, end_us)
            keep_left = old_start < cut_start
            keep_right = cut_end < old_end
            if not keep_left and not keep_right:
                clips.remove(clip)
                captions[:] = [
                    item for item in captions if item.get("source_clip_id") != clip["clip_id"]
                ]
                document["locked_elements"] = [
                    item for item in document.get("locked_elements", []) if item != clip["clip_id"]
                ]
                continue

            if keep_left and keep_right:
                right = copy.deepcopy(clip)
                right["clip_id"] = f"clip_{new_id()}"
                middle = copy.deepcopy(clip)
                left_offset = cut_start - old_start
                removed_duration = cut_end - cut_start
                _split_clip_keyframes(clip, middle, left_offset)
                _split_fade_pair(clip, middle)
                _split_clip_keyframes(middle, right, removed_duration)
                _split_fade_pair(middle, right)
                _remap_transition_outgoing_after_split(document, clip["clip_id"], right["clip_id"])
                self._split_bound_captions(document, clip["clip_id"], right["clip_id"], cut_start)
                self._trim_bound_captions(document, clip["clip_id"], old_start, cut_start, 0)
                self._trim_bound_captions(document, right["clip_id"], cut_end, old_end, 0)
                apply_segment(clip, old_start, cut_start)
                apply_segment(right, cut_end, old_end)
                insert_at = clips.index(clip) + 1
                clips.insert(insert_at, right)
            elif keep_left:
                temp_right = copy.deepcopy(clip)
                _split_clip_keyframes(clip, temp_right, cut_start - old_start)
                _split_fade_pair(clip, temp_right)
                self._trim_bound_captions(document, clip["clip_id"], old_start, cut_start, 0)
                apply_segment(clip, old_start, cut_start)
            else:
                temp_right = copy.deepcopy(clip)
                _split_clip_keyframes(clip, temp_right, cut_end - old_start)
                _split_fade_pair(clip, temp_right)
                self._trim_bound_captions(document, clip["clip_id"], cut_end, old_end, 0)
                if "keyframes" in temp_right:
                    clip["keyframes"] = temp_right["keyframes"]
                else:
                    clip.pop("keyframes", None)
                clip["audio"] = temp_right["audio"]
                for field in ("picture_fade_in_us", "picture_fade_out_us", "move_in", "move_out"):
                    if field in temp_right:
                        clip[field] = temp_right[field]
                    else:
                        clip.pop(field, None)
                apply_segment(clip, cut_end, old_end)

    def _duplicate_timeline_items(
        self,
        db: sqlite3.Connection,
        project_id: str,
        document: dict[str, Any],
        operation: dict[str, Any],
    ) -> None:
        _exact_keys(operation, {"op", "copies"})
        copies = operation.get("copies")
        if not isinstance(copies, list) or not copies:
            raise DomainError("TIMELINE_INVALID", "复制列表不能为空")
        existing_clip_ids = {item["clip_id"] for item in document["clips"]}
        existing_caption_ids = {item["caption_id"] for item in document["captions"]}
        copy_ids: set[str] = set()
        prepared: list[dict[str, Any]] = []
        track_by_id = {item["id"]: item for item in document["tracks"]}
        for raw in copies:
            item = _mapping(raw, "复制项不合法")
            item_kind = item.get("item_kind")
            required = {"item_kind", "source_id", "copy_id", "timeline_start_us"}
            optional = {"snapshot"}
            if item_kind == "clip":
                required.add("track_id")
                optional.add("track_id")
            _exact_keys(item, required | optional, optional=optional)
            source_id = _identifier(item.get("source_id"), "复制来源 ID 不合法")
            copy_id = _identifier(item.get("copy_id"), "复制目标 ID 不合法")
            start = _integer(item.get("timeline_start_us"), "复制时间不合法")
            if (
                not 0 <= start <= MAX_IMAGE_US
                or copy_id in copy_ids
                or copy_id in existing_clip_ids
                or copy_id in existing_caption_ids
            ):
                raise DomainError("TIMELINE_INVALID", "复制 ID 或时间不合法")
            copy_ids.add(copy_id)
            if item_kind == "clip":
                source = next(
                    (clip for clip in document["clips"] if clip["clip_id"] == source_id), None
                )
                snapshot = item.get("snapshot")
                if source is None:
                    if snapshot is None:
                        raise DomainError("TIMELINE_CLIP_NOT_FOUND", "复制来源不存在且缺少有效快照")
                    source = _validate_duplicate_clip_snapshot(snapshot, source_id)
                if source_id in document.get("locked_elements", []) or track_by_id.get(
                    source.get("track_id"), {}
                ).get("locked"):
                    raise DomainError("TIMELINE_LOCKED", "复制来源片段或轨道已锁定")
                target_id = _identifier(item.get("track_id"), "复制目标轨道 ID 不合法")
                target = track_by_id.get(target_id)
                expected = "audio" if source.get("asset_kind") == "audio" else "video"
                if target is None or target.get("kind") != expected or target.get("locked"):
                    raise DomainError("TIMELINE_INVALID", "复制目标轨道类型不匹配或已锁定")
                duration = int(source["timeline_end_us"]) - int(source["timeline_start_us"])
                if start + duration > MAX_IMAGE_US:
                    raise DomainError("TIMELINE_INVALID", "复制片段结束点超出安全整数范围")
                prepared.append(
                    {
                        "item": item,
                        "source": source,
                        "kind": "clip",
                        "target": target_id,
                        "duration": duration,
                    }
                )
            elif item_kind == "caption":
                source = next(
                    (
                        caption
                        for caption in document["captions"]
                        if caption["caption_id"] == source_id
                    ),
                    None,
                )
                snapshot = item.get("snapshot")
                if source is None:
                    if snapshot is None:
                        raise DomainError(
                            "TIMELINE_CAPTION_NOT_FOUND", "复制字幕来源不存在且缺少有效快照"
                        )
                    source = _validate_duplicate_caption_snapshot(snapshot, source_id)
                if track_by_id.get(CAPTION_TRACK_ID, {}).get("locked"):
                    raise DomainError("TIMELINE_LOCKED", "字幕轨道已锁定")
                duration = int(source["end_us"]) - int(source["start_us"])
                if start + duration > MAX_IMAGE_US:
                    raise DomainError("TIMELINE_INVALID", "复制字幕结束点超出安全整数范围")
                prepared.append(
                    {
                        "item": item,
                        "source": source,
                        "kind": "caption",
                        "target": CAPTION_TRACK_ID,
                        "duration": duration,
                    }
                )
            else:
                raise DomainError("TIMELINE_INVALID", "复制项类型不合法")

        copy_link_sources: dict[str, set[str]] = {}
        for entry in prepared:
            source = entry["source"]
            link_id = source.get("link_group_id") if entry["kind"] == "clip" else None
            if link_id:
                copy_link_sources.setdefault(link_id, set()).add(source["clip_id"])
        new_link_ids = {
            link_id: f"link_{new_id()}"
            for link_id, source_ids in copy_link_sources.items()
            if len(source_ids) >= 2
        }
        for entry in prepared:
            item, source = entry["item"], entry["source"]
            start = int(item["timeline_start_us"])
            if entry["kind"] == "clip":
                clone = copy.deepcopy(source)
                clone.update({
                    "clip_id": item["copy_id"],
                    "track_id": entry["target"],
                    "timeline_start_us": start,
                    "timeline_end_us": start + entry["duration"],
                })
                old_link = source.get("link_group_id")
                if old_link and old_link in new_link_ids:
                    clone["link_group_id"] = new_link_ids[old_link]
                else:
                    clone.pop("link_group_id", None)
                document["clips"].append(clone)
            else:
                clone = copy.deepcopy(source)
                clone.update({
                    "caption_id": item["copy_id"],
                    "track_id": CAPTION_TRACK_ID,
                    "source_clip_id": None,
                    "start_us": start,
                    "end_us": start + entry["duration"],
                    "origin": "user",
                    "edited": True,
                    "source_segment_ids": [],
                })
                document["captions"].append(clone)

    def _ripple_track_from_time(
        self,
        document: dict[str, Any],
        track_id: str,
        at_us: int,
        delta_us: int,
        linkage_enabled: bool,
    ) -> None:
        """Insert time on one media track and carry linked clips when linkage is enabled."""
        if delta_us <= 0:
            raise DomainError("TIMELINE_INVALID", "插入时长必须大于零")
        clips = document["clips"]
        captions = document["captions"]
        track = next((item for item in document["tracks"] if item.get("id") == track_id), None)
        if track is None or track.get("kind") not in {"video", "audio"}:
            raise DomainError("TIMELINE_INVALID", "插入目标轨道不可编辑")
        if track.get("locked"):
            raise DomainError("TIMELINE_LOCKED", "插入目标轨道已锁定")
        locked_ids = set(document.get("locked_elements", []))
        target_clips = [clip for clip in clips if clip.get("track_id") == track_id]
        if any(
            clip["timeline_start_us"] < at_us < clip["timeline_end_us"] for clip in target_clips
        ):
            raise DomainError("TIMELINE_INVALID", "素材插入点必须落在片段边界或空隙")
        moved = {clip["clip_id"] for clip in target_clips if clip["timeline_start_us"] >= at_us}
        if linkage_enabled:
            groups = {
                clip.get("link_group_id")
                for clip in target_clips
                if clip["clip_id"] in moved and clip.get("link_group_id")
            }
            moved.update(clip["clip_id"] for clip in clips if clip.get("link_group_id") in groups)
        if moved & locked_ids:
            raise DomainError("TIMELINE_LOCKED", "插入会移动锁定的链接片段")
        for clip in clips:
            if clip["clip_id"] not in moved:
                continue
            if clip["clip_id"] not in {item["clip_id"] for item in target_clips}:
                linked_track = next(
                    (item for item in document["tracks"] if item.get("id") == clip.get("track_id")),
                    None,
                )
                if linked_track and linked_track.get("locked"):
                    raise DomainError("TIMELINE_LOCKED", "插入会移动锁定轨道上的链接片段")
            clip["timeline_start_us"] += delta_us
            clip["timeline_end_us"] += delta_us
            for caption in captions:
                if caption.get("source_clip_id") == clip["clip_id"]:
                    caption["start_us"] += delta_us
                    caption["end_us"] += delta_us

    @staticmethod
    def _require_unlocked(document: dict[str, Any], operation: dict[str, Any]) -> None:
        locked = set(document.get("locked_elements", []))
        clip_id = operation.get("clip_id")
        if isinstance(clip_id, str) and clip_id in locked:
            raise DomainError("TIMELINE_LOCKED", "Timeline Clip 已锁定")
        # 轨道锁定：操作目标片段所在轨道被锁定即拒绝（set_track_flags 自身
        # 负责解锁，不在此检查）。
        track_locks = {
            track["id"]: track.get("locked", False)
            for track in document.get("tracks", [])
            if isinstance(track, dict)
        }
        # 链接操作会修改组内其他片段；锁定保护必须覆盖实际受影响的成员，
        # 而不只是用户点击的那个片段。
        affected_ids: set[str] = set()
        if operation.get("op") == "set_clip_link" and isinstance(operation.get("clip_ids"), list):
            affected_ids = {item for item in operation["clip_ids"] if isinstance(item, str)}
        if affected_ids:
            for member in document.get("clips", []):
                if member.get("clip_id") in affected_ids:
                    affected_ids.update(c["clip_id"] for c in _clip_link_members(document, member))
        link_ops = {
            "remove_clip",
            "move_clip",
            "position_clip",
            "trim_clip",
            "set_clip_source_window",
            "split_clip",
            "clear_clip_link",
        }
        affects_group = operation.get("op") in {
            "split_clip",
            "clear_clip_link",
        } or not operation.get("ignore_link", False)
        if isinstance(clip_id, str) and operation.get("op") in link_ops and affects_group:
            target = next(
                (c for c in document.get("clips", []) if c.get("clip_id") == clip_id), None
            )
            if target is not None:
                members = _clip_link_members(document, target)
                if operation.get("op") == "trim_clip":
                    affected_ids.update(
                        member["clip_id"]
                        for member in members
                        if member["clip_id"] not in locked
                        and not track_locks.get(member.get("track_id"), False)
                    )
                else:
                    affected_ids.update(c["clip_id"] for c in members)
        for member in document.get("clips", []):
            if member.get("clip_id") in affected_ids and (
                member["clip_id"] in locked or track_locks.get(member.get("track_id"), False)
            ):
                raise DomainError("TIMELINE_LOCKED", "链接片段或其轨道已锁定")
        if isinstance(clip_id, str) and track_locks:
            clip = next((c for c in document.get("clips", []) if c.get("clip_id") == clip_id), None)
            if clip is not None and track_locks.get(clip.get("track_id"), False):
                raise DomainError("TIMELINE_LOCKED", "片段所在轨道已锁定")
        target_track_id = operation.get("track_id")
        if (
            operation.get("op") not in {"set_track_flags", "move_track"}
            and isinstance(target_track_id, str)
            and track_locks.get(target_track_id, False)
        ):
            # 锁定保护片段内容：换位是结构性操作不受限；删除/投放到锁定轨仍被拒。
            raise DomainError("TIMELINE_LOCKED", "目标轨道已锁定")
        caption_id = operation.get("caption_id")
        if isinstance(caption_id, str):
            caption = _caption(document, caption_id)
            if caption.get("source_clip_id") in locked:
                raise DomainError("TIMELINE_LOCKED", "关联 Caption 所属 Clip 已锁定")
        # 转场事实/兼容操作：固定 pair 中任一端点锁定即拒绝。
        after_clip_id = operation.get("after_clip_id")
        if isinstance(after_clip_id, str) and after_clip_id in locked:
            raise DomainError("TIMELINE_LOCKED", "转场锚点片段已锁定")
        incoming_clip_id = operation.get("incoming_clip_id")
        if isinstance(incoming_clip_id, str) and incoming_clip_id in locked:
            raise DomainError("TIMELINE_LOCKED", "转场后继片段已锁定")
        if operation.get("op") == "set_clip_transition_facts":
            target_id = operation.get("clip_id")
            if isinstance(target_id, str) and target_id in locked:
                raise DomainError("TIMELINE_LOCKED", "转场来源片段已锁定")
        transition_id = operation.get("transition_id")
        if isinstance(transition_id, str):
            for transition in document.get("transitions", []):
                if transition["transition_id"] != transition_id:
                    continue
                endpoint_ids = {transition.get("after_clip_id"), transition.get("incoming_clip_id")}
                endpoint_clips = [
                    clip
                    for clip in document.get("clips", [])
                    if clip.get("clip_id") in endpoint_ids
                ]
                if any(
                    clip.get("clip_id") in locked or track_locks.get(clip.get("track_id"), False)
                    for clip in endpoint_clips
                ):
                    raise DomainError("TIMELINE_LOCKED", "转场关联片段已锁定")

    def _split_timeline_items(
        self,
        db: sqlite3.Connection,
        project_id: str,
        document: dict[str, Any],
        operation: dict[str, Any],
    ) -> None:
        _exact_keys(operation, {"op", "clip_ids", "caption_ids", "timeline_time_us"})
        clip_ids, caption_ids = operation.get("clip_ids"), operation.get("caption_ids")
        if (
            not isinstance(clip_ids, list) or not isinstance(caption_ids, list)
            or not clip_ids and not caption_ids
            or any(not isinstance(value, str) for value in clip_ids + caption_ids)
            or len(set(clip_ids)) != len(clip_ids) or len(set(caption_ids)) != len(caption_ids)
        ):
            raise DomainError("TIMELINE_INVALID", "拆分目标列表为空或含重复项")
        cut = _integer(operation.get("timeline_time_us"), "拆分时间不合法")
        if not 0 < cut <= MAX_IMAGE_US:
            raise DomainError("TIMELINE_INVALID", "拆分时间超出安全整数范围")
        clip_split: dict[str, dict[str, Any]] = {}
        originals: dict[str, dict[str, Any]] = {}
        locked = set(document.get("locked_elements", []))
        tracks = {track["id"]: track for track in document["tracks"]}
        for clip_id in clip_ids:
            clip = _clip(document, clip_id)
            if clip_id in locked or tracks.get(clip["track_id"], {}).get("locked"):
                raise DomainError("TIMELINE_LOCKED", "拆分片段或轨道已锁定")
            if clip["asset_kind"] not in ("video", "audio", "image"):
                raise DomainError("TIMELINE_INVALID", "该素材类型不能拆分")
            start, end = int(clip["timeline_start_us"]), int(clip["timeline_end_us"])
            if not start < cut < end or cut - start < MIN_VIDEO_US or end - cut < MIN_VIDEO_US:
                raise DomainError("TIMELINE_INVALID", "拆分点必须使两半都至少为 100ms")
            original = copy.deepcopy(clip)
            right = copy.deepcopy(clip)
            right_id = f"clip_{new_id()}"
            right["clip_id"] = right_id
            split_timeline = cut
            if clip["asset_kind"] != "image":
                source_start, source_end = int(clip["source_start_us"]), int(clip["source_end_us"])
                speed = _clip_speed(clip)
                timeline_delta = cut - start
                source_delta = _round_half_up_ratio(timeline_delta * speed, 1000)
                source_cut = (
                    source_end - source_delta
                    if clip.get("reverse_playback")
                    else source_start + source_delta
                )
                split_timeline = _source_to_timeline_us(original, source_cut)
                if (
                    source_cut - source_start < MIN_VIDEO_US
                    or source_end - source_cut < MIN_VIDEO_US
                    or split_timeline - start < MIN_VIDEO_US
                    or end - split_timeline < MIN_VIDEO_US
                ):
                    raise DomainError("TIMELINE_INVALID", "拆分源区间任一半短于 100ms")
                if clip.get("reverse_playback"):
                    clip["source_start_us"] = source_cut
                    right["source_end_us"] = source_cut
                else:
                    clip["source_end_us"] = source_cut
                    right["source_start_us"] = source_cut
            clip["timeline_end_us"] = split_timeline
            right["timeline_start_us"] = split_timeline
            _split_fade_pair(clip, right)
            _split_clip_keyframes(clip, right, split_timeline - start)
            insert_at = document["clips"].index(clip) + 1
            document["clips"].insert(insert_at, right)
            originals[clip_id] = original
            clip_split[clip_id] = {
                "right_id": right_id,
                "timeline_time_us": split_timeline,
                "right": right,
            }

        right_groups: dict[str, list[dict[str, Any]]] = {}
        for clip_id in clip_ids:
            clip = _clip(document, clip_id)
            group = clip.get("link_group_id")
            if group:
                right_groups.setdefault(group, []).append(clip_split[clip_id]["right"])
        for group, right_members in right_groups.items():
            if len(right_members) >= 2:
                new_group = f"link_{new_id()}"
                for member in right_members:
                    member["link_group_id"] = new_group
            else:
                right_members[0].pop("link_group_id", None)

        for clip_id, split in clip_split.items():
            _remap_transition_outgoing_after_split(document, clip_id, split["right_id"])

        caption_id_set = set(caption_ids)
        captions_by_id = {caption["caption_id"]: caption for caption in document["captions"]}
        if not caption_id_set.issubset(captions_by_id):
            raise DomainError("TIMELINE_CAPTION_NOT_FOUND", "拆分字幕不存在")
        if tracks.get(CAPTION_TRACK_ID, {}).get("locked") and caption_id_set:
            raise DomainError("TIMELINE_LOCKED", "字幕轨道已锁定")
        original_captions = list(document["captions"])
        new_captions: list[dict[str, Any]] = []
        drop_caption_ids: set[str] = set()
        for caption in original_captions:
            source_clip_id = caption.get("source_clip_id")
            linked_split = clip_split.get(source_clip_id)
            caption_start, caption_end = int(caption["start_us"]), int(caption["end_us"])
            should_split = caption["caption_id"] in caption_id_set or (
                linked_split is not None
                and caption_start < linked_split["timeline_time_us"] < caption_end
            )
            if not should_split:
                if linked_split is not None and caption_start >= linked_split["timeline_time_us"]:
                    caption["source_clip_id"] = linked_split["right_id"]
                continue
            caption_cut = cut if linked_split is None else linked_split["timeline_time_us"]
            if (
                caption["caption_id"] in caption_id_set
                and not caption_start < caption_cut < caption_end
            ):
                raise DomainError("TIMELINE_INVALID", "字幕拆分点必须位于字幕内部")
            left_duration, right_duration = caption_cut - caption_start, caption_end - caption_cut
            if left_duration < MIN_CAPTION_US or right_duration < MIN_CAPTION_US:
                raise DomainError("TIMELINE_INVALID", "字幕拆分后每半至少为 100ms")
            source_clip = originals.get(source_clip_id) if source_clip_id in originals else next(
                (item for item in document["clips"] if item["clip_id"] == source_clip_id), None
            )
            left_source_ids: list[str] = []
            right_source_ids: list[str] = []
            if caption.get("origin") == "transcript":
                segment_ids = caption.get("source_segment_ids")
                if not isinstance(segment_ids, list) or not segment_ids or source_clip is None:
                    raise DomainError("TIMELINE_INVALID", "转录字幕来源无法映射")
                rows = db.execute(
                    "SELECT id,start_us,end_us FROM transcript_segments "
                    f"WHERE id IN ({','.join('?' for _ in segment_ids)})",
                    segment_ids,
                ).fetchall()
                by_segment = {row["id"]: row for row in rows}
                if set(by_segment) != set(segment_ids):
                    raise DomainError("TIMELINE_INVALID", "字幕 transcript segment 不存在")
                for segment_id in segment_ids:
                    row = by_segment[segment_id]
                    source_start = int(source_clip["source_start_us"])
                    source_end = int(source_clip["source_end_us"])
                    seg_start, seg_end = (
                        max(source_start, int(row["start_us"])),
                        min(source_end, int(row["end_us"])),
                    )
                    if seg_end <= seg_start:
                        continue
                    midpoint = seg_start + (seg_end - seg_start) // 2
                    mapped_midpoint = _source_to_timeline_us(source_clip, midpoint)
                    (
                        left_source_ids if mapped_midpoint <= caption_cut else right_source_ids
                    ).append(segment_id)
            ratio = left_duration / (left_duration + right_duration)
            cut_index = _caption_cut_index(caption["text"], ratio)
            if caption.get("origin") == "transcript" and source_clip is not None:
                words = db.execute(
                    "SELECT w.start_us,w.text FROM transcript_words w WHERE w.segment_id IN "
                    f"({','.join('?' for _ in caption['source_segment_ids'])}) "
                    "ORDER BY w.segment_id,w.ordinal",
                    caption["source_segment_ids"],
                ).fetchall()
                search_from = 0
                mapped_word_starts: list[tuple[int, int]] = []
                for word in words:
                    token = str(word["text"]).strip()
                    if not token:
                        continue
                    source_word_start = int(word["start_us"])
                    if (
                        not int(source_clip["source_start_us"])
                        <= source_word_start
                        <= int(source_clip["source_end_us"])
                    ):
                        continue
                    pos = caption["text"].find(token, search_from)
                    if pos < 0:
                        mapped_word_starts = []
                        break
                    mapped_word_starts.append(
                        (_source_to_timeline_us(source_clip, source_word_start), pos)
                    )
                    search_from = pos + len(token)
                word_cut = next(
                    (
                        pos
                        for time_us, pos in mapped_word_starts
                        if time_us >= caption_cut and pos > 0
                    ),
                    None,
                )
                if word_cut is not None:
                    cut_index = word_cut
            left_text, right_text = (
                caption["text"][:cut_index].strip(),
                caption["text"][cut_index:].strip(),
            )
            _caption_text(left_text)
            _caption_text(right_text)
            left = copy.deepcopy(caption)
            right = copy.deepcopy(caption)
            left["end_us"] = caption_cut
            right["caption_id"] = f"caption_{new_id()}"
            right["start_us"] = caption_cut
            left["text"], right["text"] = left_text, right_text
            if caption.get("origin") == "transcript":
                left["source_segment_ids"] = left_source_ids
                right["source_segment_ids"] = right_source_ids
                left_clip_id = source_clip_id
                right_clip_id = (
                    linked_split["right_id"] if linked_split is not None else source_clip_id
                )
                if left_source_ids:
                    left["source_clip_id"] = left_clip_id
                else:
                    left.update(
                        {
                            "origin": "user",
                            "source_clip_id": None,
                            "source_segment_ids": [],
                            "edited": True,
                        }
                    )
                if right_source_ids:
                    right["source_clip_id"] = right_clip_id
                else:
                    right.update(
                        {
                            "origin": "user",
                            "source_clip_id": None,
                            "source_segment_ids": [],
                            "edited": True,
                        }
                    )
            else:
                left.update(
                    {
                        "origin": "user",
                        "source_clip_id": None,
                        "source_segment_ids": [],
                        "edited": True,
                    }
                )
                right.update(
                    {
                        "origin": "user",
                        "source_clip_id": None,
                        "source_segment_ids": [],
                        "edited": True,
                    }
                )
            drop_caption_ids.add(caption["caption_id"])
            new_captions.extend((left, right))
        document["captions"] = [
            caption
            for caption in document["captions"]
            if caption["caption_id"] not in drop_caption_ids
        ] + new_captions

    def _transition_neighbors(
        self, clips: list[dict[str, Any]], after_clip_id: Any
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        anchor = _clip({"clips": clips}, after_clip_id)
        # P231：转场锚定放宽为同轨邻接（任意视觉轨的视频/图片片段均可作锚点，
        # 后继须同轨且首尾相接）。V1 轨 = 同轨特例，行为不变。
        if anchor.get("asset_kind") not in TRANSITIONABLE_KINDS:
            raise DomainError("TIMELINE_TRANSITION_INVALID", "转场只能加在视频/图片片段之后")
        successor = _transition_successor(clips, anchor)
        if successor.get("asset_kind") not in TRANSITIONABLE_KINDS:
            raise DomainError("TIMELINE_TRANSITION_INVALID", "转场后继必须是视频/图片片段")
        if successor["timeline_start_us"] != anchor["timeline_end_us"]:
            raise DomainError(
                "TIMELINE_TRANSITION_INVALID",
                "转场要求两个片段首尾相接（中间不能有空隙）",
            )
        return anchor, successor
