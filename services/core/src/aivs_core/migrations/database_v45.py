"""v45 迁移：为旧显式 TimelineTransition 记录补充可信历史 incoming_clip_id（P235-R3）。

规则：
1. 仅从不可变创建修订（`timeline_revisions` + `parent_revision_id`）或不可变操作快照
   （`timeline_patch_proposals` / `timeline_patch_applications`）唯一还原创建当时
   锚点片段的同轨邻接视觉后继；
2. 禁止根据迁移时当前布局推断；无法从不可变创建历史唯一确认时写入 `incoming_clip_id = null`
   并保持休眠（dormant）；
3. 每次仅当文档中存在缺 `incoming_clip_id` 键的旧 transition 记录时才重写该修订/草稿并更新
   `document_sha256`（写时临时移除并确保重建 `timeline_revisions_no_update` 触发器），
   已有明确身份的已迁移行字节保持不变；
4. 所有决策记入只追加不可变审计表 `timeline_transition_backfill_log`。
"""
from __future__ import annotations

import copy
import hashlib
import json
import sqlite3
from typing import Any

V45_VERSION = "v45"

V45_SQL = """
CREATE TABLE IF NOT EXISTS timeline_transition_backfill_log (
  id TEXT PRIMARY KEY,
  source_table TEXT NOT NULL CHECK(source_table IN ('timeline_revisions','timeline_drafts')),
  source_id TEXT NOT NULL,
  transition_id TEXT NOT NULL,
  after_clip_id TEXT NOT NULL,
  resolved_incoming_clip_id TEXT NULL,
  resolution_source TEXT NOT NULL CHECK(resolution_source IN (
    'immutable_creation_revision',
    'immutable_patch_proposal',
    'unrecoverable_null_dormant'
  )),
  migrated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transition_backfill_source
  ON timeline_transition_backfill_log(source_table, source_id);
CREATE TRIGGER IF NOT EXISTS timeline_transition_backfill_log_no_update BEFORE UPDATE ON\
 timeline_transition_backfill_log BEGIN SELECT RAISE(ABORT, 'transition backfill log is\
 immutable'); END;
CREATE TRIGGER IF NOT EXISTS timeline_transition_backfill_log_no_delete BEFORE DELETE ON\
 timeline_transition_backfill_log BEGIN SELECT RAISE(ABORT, 'transition backfill log is\
 immutable'); END;
"""

_VISUAL_KINDS = frozenset({"video", "image"})

_CLIP_LAYOUT_MUTATING_OPS = frozenset({
    "insert_asset_clip",
    "remove_clip",
    "move_clip",
    "position_clip",
    "position_clips",
    "trim_clip",
    "set_clip_source_window",
    "split_clip",
    "split_edit",
    "split_timeline_clips",
    "duplicate_timeline_items",
    "replace_clip_source",
    "set_speed",
    "set_image_duration",
    "delete_track",
    "move_track",
    "detach_audio",
})


def _safe_json_loads(raw: str) -> Any:
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return None


def _compact_json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _unique_adjacent_visual_successor(document: dict[str, Any], after_clip_id: Any) -> str | None:
    """Return the unique strictly contiguous visual successor on the same track, or None."""
    if not isinstance(after_clip_id, str) or not after_clip_id:
        return None
    clips = document.get("clips")
    if not isinstance(clips, list):
        return None
    dict_clips = [clip for clip in clips if isinstance(clip, dict)]
    anchor = next((clip for clip in dict_clips if clip.get("clip_id") == after_clip_id), None)
    if anchor is None or anchor.get("asset_kind") not in _VISUAL_KINDS:
        return None
    anchor_end = anchor.get("timeline_end_us")
    if isinstance(anchor_end, bool) or not isinstance(anchor_end, int):
        return None
    track_id = anchor.get("track_id")
    same_track = [
        clip
        for clip in dict_clips
        if clip.get("track_id") == track_id
        and isinstance(clip.get("timeline_start_us"), int)
        and not isinstance(clip.get("timeline_start_us"), bool)
    ]
    same_track.sort(
        key=lambda clip: (
            int(clip["timeline_start_us"]),
            int(clip["order_index"]) if isinstance(clip.get("order_index"), int) else 0,
            str(clip.get("clip_id", "")),
        )
    )
    try:
        idx = next(i for i, clip in enumerate(same_track) if clip.get("clip_id") == after_clip_id)
    except StopIteration:
        return None
    if idx + 1 >= len(same_track):
        return None
    succ = same_track[idx + 1]
    if succ.get("asset_kind") not in _VISUAL_KINDS:
        return None
    succ_id = succ.get("clip_id")
    if not isinstance(succ_id, str) or not succ_id or succ_id == after_clip_id:
        return None
    if succ.get("timeline_start_us") != anchor_end:
        return None
    contiguous_matches = [
        clip for clip in same_track
        if clip is not anchor and clip.get("timeline_start_us") == anchor_end
    ]
    if len(contiguous_matches) != 1:
        return None
    return succ_id


def _validate_candidate_in_document(
    document: dict[str, Any], after_clip_id: Any, candidate_id: str | None
) -> str | None:
    if candidate_id is None or not isinstance(candidate_id, str) or candidate_id == after_clip_id:
        return None
    clips = document.get("clips")
    if not isinstance(clips, list):
        return None
    match = next(
        (
            clip
            for clip in clips
            if isinstance(clip, dict)
            and clip.get("clip_id") == candidate_id
            and clip.get("asset_kind") in _VISUAL_KINDS
        ),
        None,
    )
    return candidate_id if match is not None else None


def _extract_patch_operations(raw_patch_json: str) -> list[dict[str, Any]]:
    parsed = _safe_json_loads(raw_patch_json)
    if isinstance(parsed, dict):
        ops = parsed.get("operations")
    elif isinstance(parsed, list):
        ops = parsed
    else:
        ops = None
    if not isinstance(ops, list):
        return []
    return [op for op in ops if isinstance(op, dict)]


def backfill_legacy_transition_identities(
    db: sqlite3.Connection, migrated_at: str
) -> dict[str, int]:
    """Backfill missing `incoming_clip_id` on legacy transitions from immutable history only."""
    rev_rows = db.execute(
        "SELECT id, project_id, parent_revision_id, document_json FROM timeline_revisions"
    ).fetchall()
    revisions: dict[str, dict[str, Any]] = {}
    for row in rev_rows:
        parsed_doc = _safe_json_loads(row["document_json"])
        if not isinstance(parsed_doc, dict):
            continue
        revisions[row["id"]] = {
            "id": row["id"],
            "project_id": row["project_id"],
            "parent_revision_id": row["parent_revision_id"],
            "document": parsed_doc,
        }

    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    proposals_by_revision: dict[str, tuple[str, list[dict[str, Any]]]] = {}
    if {"timeline_patch_applications", "timeline_patch_proposals"} <= tables:
        prop_rows = db.execute(
            "SELECT a.timeline_revision_id, p.base_revision_id, p.patch_json "
            "FROM timeline_patch_applications a "
            "JOIN timeline_patch_proposals p ON p.id = a.proposal_id"
        ).fetchall()
        for row in prop_rows:
            ops = _extract_patch_operations(row["patch_json"])
            proposals_by_revision[row["timeline_revision_id"]] = (row["base_revision_id"], ops)

    draft_rows = db.execute(
        "SELECT project_id, base_revision_id, document_json FROM timeline_drafts"
    ).fetchall()

    def resolve_from_immutable_history(
        start_revision_id: str | None, transition_id: str
    ) -> tuple[str | None, str]:
        chain: list[dict[str, Any]] = []
        seen: set[str] = set()
        curr = start_revision_id
        while isinstance(curr, str) and curr in revisions and curr not in seen:
            seen.add(curr)
            rev = revisions[curr]
            chain.append(rev)
            curr = rev["parent_revision_id"]

        r_create: dict[str, Any] | None = None
        t_create: dict[str, Any] | None = None
        # Walk nearest->oldest: the deepest ancestor containing transition_id is the
        # creation revision.
        for rev in chain:
            transitions = rev["document"].get("transitions")
            if not isinstance(transitions, list):
                continue
            found = next(
                (
                    item for item in transitions
                    if isinstance(item, dict) and item.get("transition_id") == transition_id
                ),
                None,
            )
            if found is not None:
                r_create = rev
                t_create = found

        if r_create is None or t_create is None:
            return None, "unrecoverable_null_dormant"

        existing_incoming = t_create.get("incoming_clip_id")
        if isinstance(existing_incoming, str) and existing_incoming:
            return existing_incoming, "immutable_creation_revision"

        parent_id = r_create.get("parent_revision_id")
        if not isinstance(parent_id, str) or parent_id not in revisions:
            return None, "unrecoverable_null_dormant"
        parent_rev = revisions[parent_id]
        after_create = t_create.get("after_clip_id")

        # Path 1: Immutable patch proposal snapshot anchored on parent_rev -> r_create
        proposal = proposals_by_revision.get(r_create["id"])
        if proposal is not None and proposal[0] == parent_id:
            ops = proposal[1]
            matching_indices = [
                idx for idx, op in enumerate(ops)
                if op.get("op") == "add_transition" and op.get("after_clip_id") == after_create
            ]
            if len(matching_indices) == 1:
                idx = matching_indices[0]
                has_layout_after = any(
                    op.get("op") in _CLIP_LAYOUT_MUTATING_OPS for op in ops[idx + 1 :]
                )
                has_layout_before = any(
                    op.get("op") in _CLIP_LAYOUT_MUTATING_OPS for op in ops[:idx]
                )
                if not has_layout_after:
                    candidate = _unique_adjacent_visual_successor(
                        r_create["document"], after_create
                    )
                    if candidate is not None:
                        return candidate, "immutable_patch_proposal"
                elif not has_layout_before:
                    candidate = _unique_adjacent_visual_successor(
                        parent_rev["document"], after_create
                    )
                    if candidate is not None:
                        return candidate, "immutable_patch_proposal"
            return None, "unrecoverable_null_dormant"

        # Path 2: Pure immutable parent -> creation revision pair without layout drift
        succ_parent = _unique_adjacent_visual_successor(parent_rev["document"], after_create)
        succ_create = _unique_adjacent_visual_successor(r_create["document"], after_create)
        if succ_parent is not None and succ_parent == succ_create:
            return succ_create, "immutable_creation_revision"
        return None, "unrecoverable_null_dormant"

    revision_updates: list[tuple[str, str, str]] = []
    draft_updates: list[tuple[str, str]] = []
    audit_rows: list[tuple[str, str, str, str, str, str | None, str, str]] = []
    resolved_count = 0
    dormant_count = 0

    for rev_id, rev in revisions.items():
        transitions = rev["document"].get("transitions")
        if not isinstance(transitions, list):
            continue
        if not any(isinstance(t, dict) and "incoming_clip_id" not in t for t in transitions):
            continue
        updated_doc = copy.deepcopy(rev["document"])
        for idx, item in enumerate(updated_doc["transitions"]):
            if not isinstance(item, dict) or "incoming_clip_id" in item:
                continue
            tid = str(item.get("transition_id") or f"idx_{idx}")
            after_id = str(item.get("after_clip_id") or "")
            raw_candidate, source = resolve_from_immutable_history(rev_id, tid)
            validated = _validate_candidate_in_document(
                updated_doc, item.get("after_clip_id"), raw_candidate
            )
            if validated is None:
                source = "unrecoverable_null_dormant"
                dormant_count += 1
            else:
                resolved_count += 1
            item["incoming_clip_id"] = validated
            audit_id = (
                f"v45_{hashlib.sha256(f'rev:{rev_id}:{tid}:{idx}'.encode()).hexdigest()[:24]}"
            )
            audit_rows.append((
                audit_id,
                "timeline_revisions",
                rev_id,
                tid,
                after_id,
                validated,
                source,
                migrated_at,
            ))
        new_json = _compact_json_dumps(updated_doc)
        new_sha256 = f"sha256:{hashlib.sha256(new_json.encode('utf-8')).hexdigest()}"
        revision_updates.append((new_json, new_sha256, rev_id))

    for row in draft_rows:
        parsed_draft = _safe_json_loads(row["document_json"])
        if not isinstance(parsed_draft, dict):
            continue
        transitions = parsed_draft.get("transitions")
        if not isinstance(transitions, list):
            continue
        if not any(isinstance(t, dict) and "incoming_clip_id" not in t for t in transitions):
            continue
        updated_draft = copy.deepcopy(parsed_draft)
        project_id = str(row["project_id"])
        base_rev_id = row["base_revision_id"]
        for idx, item in enumerate(updated_draft["transitions"]):
            if not isinstance(item, dict) or "incoming_clip_id" in item:
                continue
            tid = str(item.get("transition_id") or f"idx_{idx}")
            after_id = str(item.get("after_clip_id") or "")
            raw_candidate, source = resolve_from_immutable_history(base_rev_id, tid)
            validated = _validate_candidate_in_document(
                updated_draft, item.get("after_clip_id"), raw_candidate
            )
            if validated is None:
                source = "unrecoverable_null_dormant"
                dormant_count += 1
            else:
                resolved_count += 1
            item["incoming_clip_id"] = validated
            audit_id = (
                f"v45_{hashlib.sha256(f'draft:{project_id}:{tid}:{idx}'.encode()).hexdigest()[:24]}"
            )
            audit_rows.append((
                audit_id,
                "timeline_drafts",
                project_id,
                tid,
                after_id,
                validated,
                source,
                migrated_at,
            ))
        draft_updates.append((_compact_json_dumps(updated_draft), project_id))

    if revision_updates:
        db.execute("DROP TRIGGER IF EXISTS timeline_revisions_no_update")
        try:
            for new_json, new_sha256, rev_id in revision_updates:
                db.execute(
                    "UPDATE timeline_revisions SET document_json=?, document_sha256=? WHERE id=?",
                    (new_json, new_sha256, rev_id),
                )
        finally:
            db.execute(
                "CREATE TRIGGER IF NOT EXISTS timeline_revisions_no_update "
                "BEFORE UPDATE ON timeline_revisions "
                "BEGIN SELECT RAISE(ABORT, 'timeline revisions are immutable'); END;"
            )

    for new_json, project_id in draft_updates:
        db.execute(
            "UPDATE timeline_drafts SET document_json=? WHERE project_id=?",
            (new_json, project_id),
        )

    for audit_row in audit_rows:
        db.execute(
            "INSERT INTO timeline_transition_backfill_log("
            "id, source_table, source_id, transition_id, after_clip_id, "
            "resolved_incoming_clip_id, resolution_source, migrated_at"
            ") VALUES (?,?,?,?,?,?,?,?)",
            audit_row,
        )

    return {
        "revisions_updated": len(revision_updates),
        "drafts_updated": len(draft_updates),
        "resolved": resolved_count,
        "dormant": dormant_count,
    }
