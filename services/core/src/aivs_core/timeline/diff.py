from __future__ import annotations

import sqlite3
from typing import Any, Protocol

from ..database import Database
from ..errors import DomainError


class _RevisionReader(Protocol):
    db: Database

    def _revision(self, db: sqlite3.Connection, revision_id: str) -> dict[str, Any]: ...


class TimelineDiffMixin:
    def compare_revisions(
        self: _RevisionReader, project_id: str, base_revision_id: str, target_revision_id: str
    ) -> dict[str, Any]:
        with self.db.connection() as db:
            base = self._revision(db, base_revision_id)
            target = self._revision(db, target_revision_id)
        if base["project_id"] != project_id or target["project_id"] != project_id:
            raise DomainError("TIMELINE_DIFF_INVALID", "Revision 不属于当前项目")
        return timeline_diff(base, target)


def timeline_diff(base: dict[str, Any], target: dict[str, Any]) -> dict[str, Any]:
    base_doc, target_doc = base["document"], target["document"]
    base_clips = {item["clip_id"]: item for item in base_doc["clips"]}
    target_clips = {item["clip_id"]: item for item in target_doc["clips"]}
    clip_changes: list[dict[str, Any]] = []
    removed = sorted(set(base_clips) - set(target_clips))
    added = sorted(set(target_clips) - set(base_clips))
    split_added: set[str] = set()
    split_base: set[str] = set()
    for clip_id in sorted(set(base_clips) & set(target_clips)):
        old, left = base_clips[clip_id], target_clips[clip_id]
        if (
            old["asset_kind"] != "video"
            or old["source_start_us"] != left["source_start_us"]
            or old["source_end_us"] == left["source_end_us"]
        ):
            continue
        matches = [
            added_id
            for added_id in added
            if target_clips[added_id]["asset_id"] == old["asset_id"]
            and target_clips[added_id]["source_start_us"] == left["source_end_us"]
            and target_clips[added_id]["source_end_us"] == old["source_end_us"]
            and target_clips[added_id]["order_index"] == left["order_index"] + 1
        ]
        if len(matches) == 1:
            split_base.add(clip_id)
            split_added.add(matches[0])
            clip_changes.append({"type": "split", "clip_id": clip_id, "created_clip_ids": matches})
    for clip_id in removed:
        clip_changes.append({"type": "removed", "clip_id": clip_id})
    for clip_id in added:
        if clip_id not in split_added:
            clip_changes.append({"type": "added", "clip_id": clip_id})
    for clip_id in sorted(set(base_clips) & set(target_clips)):
        old, new = base_clips[clip_id], target_clips[clip_id]
        changes: list[str] = []
        if old["order_index"] != new["order_index"]:
            changes.append("moved")
        if clip_id not in split_base and (old["source_start_us"], old["source_end_us"]) != (
            new["source_start_us"],
            new["source_end_us"],
        ):
            changes.append("trimmed")
        if (
            old["track_id"] == "A1"
            and old["timeline_start_us"] != new["timeline_start_us"]
        ):
            changes.append("moved")
        if old["layout"] != new["layout"]:
            changes.append("layout_changed")
        if old["audio"] != new["audio"]:
            changes.append("audio_changed")
        if old.get("speed_milli", 1000) != new.get("speed_milli", 1000):
            changes.append("speed_changed")
        if old.get("reverse_playback", False) != new.get("reverse_playback", False):
            changes.append("reverse_toggled")
        if old.get("keyframes") != new.get("keyframes"):
            changes.append("keyframes_changed")
        if old.get("transform") != new.get("transform"):
            changes.append("transform_changed")
        if old.get("mask") != new.get("mask"):
            changes.append("mask_changed")
        if old.get("keying") != new.get("keying"):
            changes.append("keying_changed")
        old_duration = old["timeline_end_us"] - old["timeline_start_us"]
        new_duration = new["timeline_end_us"] - new["timeline_start_us"]
        if old_duration != new_duration and "trimmed" not in changes:
            changes.append("duration_changed")
        for change_type in changes:
            clip_changes.append({"type": change_type, "clip_id": clip_id})

    base_captions = {item["caption_id"]: item for item in base_doc["captions"]}
    target_captions = {item["caption_id"]: item for item in target_doc["captions"]}
    caption_changes: list[dict[str, Any]] = []
    for caption_id in sorted(set(base_captions) - set(target_captions)):
        caption_changes.append({"type": "removed", "caption_id": caption_id})
    for caption_id in sorted(set(target_captions) - set(base_captions)):
        caption_changes.append({"type": "added", "caption_id": caption_id})
    for caption_id in sorted(set(base_captions) & set(target_captions)):
        old, new = base_captions[caption_id], target_captions[caption_id]
        for changed, change_type in (
            (old["text"] != new["text"], "text_changed"),
            (
                (old["start_us"], old["end_us"]) != (new["start_us"], new["end_us"]),
                "timing_changed",
            ),
            (old["preset_id"] != new["preset_id"], "preset_changed"),
            (old.get("style_override") != new.get("style_override"), "style_changed"),
        ):
            if changed:
                caption_changes.append({"type": change_type, "caption_id": caption_id})

    base_locked = set(base_doc.get("locked_elements", []))
    target_locked = set(target_doc.get("locked_elements", []))
    lock_changes = [
        *({"type": "unlocked", "clip_id": value} for value in sorted(base_locked - target_locked)),
        *({"type": "locked", "clip_id": value} for value in sorted(target_locked - base_locked)),
    ]
    indirect = []
    for clip_id in sorted(base_locked & target_locked & set(base_clips) & set(target_clips)):
        old, new = base_clips[clip_id], target_clips[clip_id]
        content_keys = {
            "asset_id",
            "asset_kind",
            "source_start_us",
            "source_end_us",
            "layout",
            "audio",
        }
        if (old["timeline_start_us"], old["timeline_end_us"]) != (
            new["timeline_start_us"],
            new["timeline_end_us"],
        ) and all(old[key] == new[key] for key in content_keys):
            indirect.append(
                {
                    "clip_id": clip_id,
                    "from_start_us": old["timeline_start_us"],
                    "from_end_us": old["timeline_end_us"],
                    "to_start_us": new["timeline_start_us"],
                    "to_end_us": new["timeline_end_us"],
                }
            )
    base_duration = base_doc["clips"][-1]["timeline_end_us"] if base_doc["clips"] else 0
    target_duration = target_doc["clips"][-1]["timeline_end_us"] if target_doc["clips"] else 0
    # 转场 diff：按 transition_id 对比增删改。
    base_transitions = {item["transition_id"]: item for item in base_doc.get("transitions", [])}
    target_transitions = {item["transition_id"]: item for item in target_doc.get("transitions", [])}
    transition_changes: list[dict[str, Any]] = []
    for transition_id in sorted(set(base_transitions) - set(target_transitions)):
        transition_changes.append(
            {
                "type": "removed",
                "transition_id": transition_id,
                "after_clip_id": base_transitions[transition_id]["after_clip_id"],
            }
        )
    for transition_id in sorted(set(target_transitions) - set(base_transitions)):
        transition_changes.append(
            {
                "type": "added",
                "transition_id": transition_id,
                "after_clip_id": target_transitions[transition_id]["after_clip_id"],
            }
        )
    for transition_id in sorted(set(base_transitions) & set(target_transitions)):
        old_item, new_item = base_transitions[transition_id], target_transitions[transition_id]
        if old_item != new_item:
            transition_changes.append(
                {
                    "type": "updated",
                    "transition_id": transition_id,
                    "after_clip_id": new_item["after_clip_id"],
                }
            )
    return {
        "schema_version": 1,
        "project_id": base["project_id"],
        "base_revision_id": base["timeline_revision_id"],
        "target_revision_id": target.get("timeline_revision_id"),
        "base_document_sha256": base["document_sha256"],
        "target_document_sha256": target["document_sha256"],
        "summary": {
            "clip_changes": len(clip_changes),
            "caption_changes": len(caption_changes),
            "lock_changes": len(lock_changes),
            "transition_changes": len(transition_changes),
        },
        "duration_delta_us": target_duration - base_duration,
        "clip_changes": clip_changes,
        "caption_changes": caption_changes,
        "lock_changes": lock_changes,
        "indirect_locked_timing_shifts": indirect,
        "transition_changes": transition_changes,
    }
