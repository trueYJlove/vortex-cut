from __future__ import annotations

from typing import Any

from .schema import AUDIO_TRACK_ID, CAPTION_TRACK_ID, MAIN_TRACK_ID


def _empty_track(track_id: str, kind: str) -> dict[str, Any]:
    return {
        "id": track_id,
        "kind": kind,
        "locked": False,
        "hidden": False,
        "muted": False,
        "solo": False,
    }


class TimelineOpsTrackOperations:
    def _gc_unreachable_transitions(self, document: dict[str, Any]) -> None:
        """Normalize legacy identity and remove only effects with deleted endpoints.

        Old records without an incoming identity remain null/dormant. Never infer a
        successor from the current layout: a later edit must not rebind an old effect.
        """
        transitions = document.get("transitions")
        clips = document.get("clips")
        if not transitions or not isinstance(clips, list):
            return
        clip_ids = {clip.get("clip_id") for clip in clips if isinstance(clip, dict)}
        normalized: list[dict[str, Any]] = []
        for item in transitions:
            if not isinstance(item, dict) or item.get("after_clip_id") not in clip_ids:
                continue
            if "incoming_clip_id" not in item:
                item["incoming_clip_id"] = None
            incoming_id = item.get("incoming_clip_id")
            if incoming_id is not None and incoming_id not in clip_ids:
                continue
            normalized.append(item)
        document["transitions"] = normalized

    def _normalize_tracks(self, document: dict[str, Any]) -> None:
        """迁移并规范化轨道数组到剪映式结构（就地修改）。

        - 旧 kind 映射：visual→video、caption→text；
        - 补齐缺失的标志位（locked/hidden/muted/solo）与缺失的 A1 轨道；
        - 顺序规范化为 [动态轨道...] + [C1, V1, A1]，动态轨道保持相对顺序。
        """
        tracks = document.get("tracks")
        normalized: list[dict[str, Any]] = []
        if isinstance(tracks, list):
            for track in tracks:
                if not isinstance(track, dict):
                    continue
                kind = track.get("kind")
                if kind == "visual":
                    kind = "video"
                elif kind == "caption":
                    kind = "text"
                normalized.append(
                    {
                        "id": track.get("id"),
                        "kind": kind,
                        "locked": bool(track.get("locked", False)),
                        "hidden": bool(track.get("hidden", False)),
                        "muted": bool(track.get("muted", False)),
                        "solo": bool(track.get("solo", False)),
                    }
                )
        # 固定轨道：V1(主视频)/A1(默认音频) 始终存在；C1 可删除。
        # 动态音频轨只出现在 A1 之后，视觉/文本动态轨位于 C1/V1 之前。
        defaults = {
            MAIN_TRACK_ID: "video",
            AUDIO_TRACK_ID: "audio",
        }
        fixed: dict[str, dict[str, Any]] = {}
        for track_id, kind in defaults.items():
            existing = next((t for t in normalized if t.get("id") == track_id), None)
            if existing is None:
                existing = _empty_track(track_id, kind)
            existing["kind"] = kind
            fixed[track_id] = existing
        caption = next((t for t in normalized if t.get("id") == CAPTION_TRACK_ID), None)
        visual_dynamic = [
            track
            for track in normalized
            if track.get("id") not in defaults
            and track.get("id") != CAPTION_TRACK_ID
            and track.get("kind") in ("video", "text")
        ]
        audio_dynamic = [
            track
            for track in normalized
            if track.get("id") not in defaults
            and track.get("id") != CAPTION_TRACK_ID
            and track.get("kind") == "audio"
        ]
        caption_part = [caption] if caption is not None else []
        document["tracks"] = [
            *visual_dynamic,
            *caption_part,
            fixed[MAIN_TRACK_ID],
            fixed[AUDIO_TRACK_ID],
            *audio_dynamic,
        ]
