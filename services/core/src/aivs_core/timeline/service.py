from __future__ import annotations

from ..database import Database
from ..database import json_dumps
from ..database import json_loads
from ..database import utc_now
from ..errors import DomainError
from ..ids import new_id
from .schema import AI_PATCH_OPERATIONS
from .schema import AUDIO_TRACK_ID
from .schema import CAPTION_PRESETS
from .schema import CAPTION_TRACK_ID
from .schema import LAYOUTS
from .schema import MAIN_TRACK_ID
from .validators import _cursor
from .validators import _document_references_asset
from .validators import _drop_empty_link_groups
from .validators import _empty_track
from .validators import _enum
from .validators import _exact_keys
from .validators import _identifier
from .validators import _mapping
from .validators import _normalize_legacy_transition_identities
from .validators import _patch_failure
from .validators import _patch_failure_field
from .validators import _patch_failure_reason
from .validators import _project_active_transitions
from .validators import _summary
from typing import Any
import copy
import hashlib
import sqlite3
from .ops_caption import TimelineOpsCaptionOperations
from .ops_clip import TimelineOpsClipOperations
from .ops_track import TimelineOpsTrackOperations
from .validators import TimelineValidationMixin
from .diff import TimelineDiffMixin


class _TimelineServiceCore:
    def __init__(self, db: Database, *, font_families: list[str] | None = None) -> None:
        self.db = db
        # 字幕字体族白名单（多字体）：None = 跳过 font_name 白名单校验
        # （旧单测直构服务不受影响；生产路径由 app 注入注册表）。
        self.font_families = set(font_families) if font_families is not None else None

    def create(self, project_id: str, request: dict[str, Any]) -> dict[str, Any]:
        _exact_keys(
            request,
            {"schema_version", "source", "default_layout", "caption_preset_id"},
        )
        self._require_schema(request)
        default_layout = _enum(request.get("default_layout"), LAYOUTS, "布局不合法")
        caption_preset = _enum(request.get("caption_preset_id"), CAPTION_PRESETS, "字幕预设不合法")
        source = _mapping(request.get("source"), "创建来源不合法")
        with self.db.connection() as db:
            project = self._project(db, project_id)
            if project["current_timeline_revision_id"] is not None:
                raise DomainError("TIMELINE_ALREADY_EXISTS", "项目已存在时间线")
            document = self._empty_document(project_id, project["canvas_json"])
            kind = source.get("kind")
            if kind == "empty":
                _exact_keys(source, {"kind"})
            elif kind == "full_asset":
                _exact_keys(source, {"kind", "asset_id"})
                document["clips"].append(
                    self._asset_clip(db, project_id, source.get("asset_id"), default_layout)
                )
            elif kind == "transcript_selection":
                _exact_keys(
                    source,
                    {
                        "kind",
                        "transcript_id",
                        "segment_ids",
                        "padding_before_us",
                        "padding_after_us",
                        "create_captions",
                    },
                )
                clips, captions, transcript_id = self._transcript_clips(
                    db,
                    project_id,
                    source,
                    default_layout,
                    caption_preset,
                )
                document["clips"].extend(clips)
                document["captions"].extend(captions)
                document["provenance"]["source_transcript_ids"] = [transcript_id]
            else:
                raise DomainError("TIMELINE_SOURCE_INVALID", "时间线创建来源不合法")
            self._normalize_and_validate(db, document)
            summary = {
                "empty": "创建空时间线",
                "full_asset": "从完整素材创建时间线",
                "transcript_selection": "从转录选段创建时间线",
            }[kind]
            db.execute("BEGIN IMMEDIATE")
            try:
                latest = db.execute(
                    "SELECT current_timeline_revision_id FROM projects WHERE id=?", (project_id,)
                ).fetchone()
                if latest is None or latest[0] is not None:
                    raise DomainError("TIMELINE_ALREADY_EXISTS", "项目已存在时间线")
                self._normalize_and_validate(db, document)
                revision = self._insert_revision(db, project_id, None, document, summary, "user")
                now = utc_now()
                db.execute(
                    "UPDATE projects SET current_timeline_revision_id=?,updated_at=? WHERE id=?",
                    (revision["timeline_revision_id"], now, project_id),
                )
                db.execute(
                    "INSERT INTO timeline_navigation(project_id,redo_stack_json,updated_at) "
                    "VALUES (?,?,?)",
                    (project_id, "[]", now),
                )
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.get_state(project_id)

    def get_state(self, project_id: str) -> dict[str, Any]:
        with self.db.connection() as db:
            project = self._project(db, project_id)
            revision_id = project["current_timeline_revision_id"]
            if revision_id is None:
                raise DomainError("TIMELINE_NOT_FOUND", "项目尚未创建时间线")
            revision = self._revision(db, revision_id)
            draft_row = db.execute(
                "SELECT * FROM timeline_drafts WHERE project_id=?", (project_id,)
            ).fetchone()
            redo_row = db.execute(
                "SELECT redo_stack_json FROM timeline_navigation WHERE project_id=?",
                (project_id,),
            ).fetchone()
            redo_stack = json_loads(redo_row[0]) if redo_row else []
            parent_revision_id = revision["parent_revision_id"]
            can_undo = False
            if parent_revision_id is not None:
                parent = self._revision(db, parent_revision_id)
                can_undo = not self._document_has_missing_assets(db, parent["document"])
            can_redo = False
            if redo_stack:
                redo_target = self._revision(db, redo_stack[-1])
                can_redo = not self._document_has_missing_assets(db, redo_target["document"])
        draft = self._draft_dto(draft_row, revision_id) if draft_row else None
        return {
            "project_id": project_id,
            "current_revision": revision,
            "draft": draft,
            "can_undo": can_undo,
            "can_redo": can_redo,
            "current_preview": None,
            "active_transitions": _project_active_transitions(revision["document"]),
        }

    def create_revision_from_document(
        self,
        db: sqlite3.Connection,
        project_id: str,
        base_revision_id: str | None,
        document: dict[str, Any],
        summary: str,
    ) -> dict[str, Any]:
        """Internal Planning boundary. Callers own the surrounding transaction."""
        project = self._project(db, project_id)
        if project["current_timeline_revision_id"] != base_revision_id:
            raise DomainError("TIMELINE_CONFLICT", "时间线基线已变化")
        self._normalize_and_validate(db, document)
        revision = self._insert_revision(
            db, project_id, base_revision_id, document, summary, "user"
        )
        now = utc_now()
        db.execute(
            "UPDATE projects SET current_timeline_revision_id=?,updated_at=? WHERE id=?",
            (revision["timeline_revision_id"], now, project_id),
        )
        db.execute(
            "INSERT INTO timeline_navigation(project_id,redo_stack_json,updated_at) VALUES (?,?,?) "
            "ON CONFLICT(project_id) DO UPDATE SET redo_stack_json=excluded.redo_stack_json,updated_at=excluded.updated_at",  # noqa: E501
            (project_id, "[]", now),
        )
        return revision

    def build_asset_insert_document(
        self,
        db: sqlite3.Connection,
        *,
        project_id: str,
        base_document: dict[str, Any],
        asset_id: str,
        proposed_clip_id: str,
        at_index: int,
        duration_us: int,
        layout: str,
    ) -> tuple[dict[str, Any], dict[str, int]]:
        """Build one deterministic image insertion without writing to SQLite."""
        document = copy.deepcopy(base_document)
        clips = document.get("clips")
        captions = document.get("captions")
        if not isinstance(clips, list) or not isinstance(captions, list):
            raise DomainError("TIMELINE_INVALID", "Timeline Document 不合法")
        old_starts = {clip["clip_id"]: clip["timeline_start_us"] for clip in clips}
        old_caption_starts = {caption["caption_id"]: caption["start_us"] for caption in captions}
        clip = self._asset_clip(db, project_id, asset_id, layout, None, None, duration_us)
        clip["clip_id"] = _identifier(proposed_clip_id, "Clip ID 不合法")
        self._place_clip_on_track(clips, captions, clip, at_index, MAIN_TRACK_ID)
        self._normalize_and_validate(db, document)
        shifted_clip_count = sum(
            1
            for item in clips
            if item["clip_id"] in old_starts
            and item["timeline_start_us"] != old_starts[item["clip_id"]]
        )
        shifted_caption_count = sum(
            1
            for item in captions
            if item["caption_id"] in old_caption_starts
            and item["start_us"] != old_caption_starts[item["caption_id"]]
        )
        before = max((c["timeline_end_us"] for c in base_document["clips"]), default=0)
        after = max((c["timeline_end_us"] for c in document["clips"]), default=0)
        return document, {
            "clip_count_before": len(base_document["clips"]),
            "shifted_clip_count": shifted_clip_count,
            "shifted_caption_count": shifted_caption_count,
            "duration_before_us": before,
            "duration_after_us": after,
        }

    def get_revision(self, revision_id: str) -> dict[str, Any]:
        with self.db.connection() as db:
            return self._revision(db, revision_id)

    def list_revisions(
        self, project_id: str, limit: int = 50, cursor: str | None = None
    ) -> tuple[list[dict[str, Any]], str | None]:
        if limit < 1 or limit > 100:
            raise DomainError("TIMELINE_INVALID", "limit 参数范围需为 1-100")
        offset = _cursor(cursor)
        with self.db.connection() as db:
            self._project(db, project_id)
            rows = db.execute(
                "SELECT id,parent_revision_id,document_sha256,summary,created_by,created_at "
                "FROM timeline_revisions WHERE project_id=? "
                "ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
                (project_id, limit, offset),
            ).fetchall()
        items = [
            {
                "timeline_revision_id": row["id"],
                "project_id": project_id,
                "parent_revision_id": row["parent_revision_id"],
                "document_sha256": row["document_sha256"],
                "summary": row["summary"],
                "created_by": row["created_by"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]
        return items, str(offset + len(items)) if len(items) == limit else None

    def patch(self, project_id: str, request: dict[str, Any]) -> dict[str, Any]:
        _exact_keys(
            request,
            {"schema_version", "base_revision_id", "operations", "summary"},
        )
        self._require_schema(request)
        base_revision_id = _identifier(request.get("base_revision_id"), "Revision ID 不合法")
        operations = request.get("operations")
        if not isinstance(operations, list) or not 1 <= len(operations) <= 100:
            raise DomainError("TIMELINE_INVALID", "Patch 操作数量需为 1-100")
        summary = _summary(request.get("summary"))
        with self.db.connection() as db:
            project = self._project(db, project_id)
            self._require_base(project, base_revision_id)
            current = self._revision(db, base_revision_id)
            document = copy.deepcopy(current["document"])
            for raw_operation in operations:
                operation = _mapping(raw_operation, "Patch 操作不合法")
                self._apply_operation(db, project_id, document, operation)
            _drop_empty_link_groups(document)
            # 传基线文档：缺失素材上的既有引用必须放行，否则「删片段自救」被挡住。
            self._normalize_and_validate(db, document, previous_document=current["document"])
            db.execute("BEGIN IMMEDIATE")
            try:
                latest = db.execute(
                    "SELECT current_timeline_revision_id FROM projects WHERE id=?", (project_id,)
                ).fetchone()
                if latest is None or latest[0] != base_revision_id:
                    raise DomainError("TIMELINE_CONFLICT", "时间线已被其他操作修改")
                self._normalize_and_validate(db, document, previous_document=current["document"])
                revision = self._insert_revision(
                    db, project_id, base_revision_id, document, summary, "user"
                )
                now = utc_now()
                db.execute(
                    "UPDATE projects SET current_timeline_revision_id=?,updated_at=? WHERE id=?",
                    (revision["timeline_revision_id"], now, project_id),
                )
                db.execute(
                    "INSERT INTO timeline_navigation(project_id,redo_stack_json,updated_at) "
                    "VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET "
                    "redo_stack_json=excluded.redo_stack_json,updated_at=excluded.updated_at",
                    (project_id, "[]", now),
                )
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.get_state(project_id)

    def apply_in_memory(
        self,
        db: sqlite3.Connection,
        project_id: str,
        document: dict[str, Any],
        operations: list[dict[str, Any]],
        *,
        ai: bool = False,
        require_non_empty: bool = True,
    ) -> dict[str, Any]:
        if not 1 <= len(operations) <= 100:
            raise DomainError("TIMELINE_INVALID", "Patch 操作数量需为 1-100")
        result = copy.deepcopy(document)
        result.setdefault("locked_elements", [])
        # AI-1-2：op 级失败带机器可读 detail（步骤/字段级反馈给 agent 循环重试）。
        # 既有调用方只读 code/message——detail 为增量字段，行为不变。
        for operation_index, raw_operation in enumerate(operations, start=1):
            operation = _mapping(raw_operation, "Patch 操作不合法")
            if ai and operation.get("op") not in AI_PATCH_OPERATIONS:
                raise DomainError(
                    "TIMELINE_PATCH_PROPOSAL_INVALID", "AI Patch 包含禁止操作"
                ) from _patch_failure(
                    "op_forbidden", operation_index, operation.get("op"), "op"
                )
            try:
                self._apply_operation(db, project_id, result, operation)
            except DomainError as exc:
                raise DomainError(exc.code, exc.message) from _patch_failure(
                    _patch_failure_reason(exc), operation_index, operation.get("op"),
                    _patch_failure_field(exc),
                )
        _drop_empty_link_groups(result)
        self._normalize_and_validate(db, result, previous_document=document)
        if require_non_empty and not result["clips"]:
            raise DomainError("TIMELINE_PATCH_PROPOSAL_INVALID", "AI Patch 不得产生空时间线")
        return result

    def undo(self, project_id: str, base_revision_id: str) -> dict[str, Any]:
        return self._navigate(project_id, base_revision_id, redo=False)

    def redo(self, project_id: str, base_revision_id: str) -> dict[str, Any]:
        return self._navigate(project_id, base_revision_id, redo=True)

    def save_draft(self, project_id: str, request: dict[str, Any]) -> dict[str, Any]:
        _exact_keys(request, {"schema_version", "base_revision_id", "document"})
        self._require_schema(request)
        base_revision_id = _identifier(request.get("base_revision_id"), "Revision ID 不合法")
        document = copy.deepcopy(_mapping(request.get("document"), "草稿文档不合法"))
        with self.db.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                project = self._project(db, project_id)
                if project["current_timeline_revision_id"] is None:
                    raise DomainError("TIMELINE_NOT_FOUND", "项目尚未创建时间线")
                if project["current_timeline_revision_id"] != base_revision_id:
                    raise DomainError("TIMELINE_DRAFT_CONFLICT", "草稿基线已过期")
                if document.get("project_id") != project_id:
                    raise DomainError("TIMELINE_INVALID", "草稿不属于当前项目")
                self._normalize_and_validate(db, document)
                now = utc_now()
                db.execute(
                    "INSERT INTO timeline_drafts(project_id,base_revision_id,document_json,updated_at) "
                    "VALUES (?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET "
                    "base_revision_id=excluded.base_revision_id,document_json=excluded.document_json,"
                    "updated_at=excluded.updated_at",
                    (project_id, base_revision_id, json_dumps(document), now),
                )
                row = db.execute(
                    "SELECT * FROM timeline_drafts WHERE project_id=?", (project_id,)
                ).fetchone()
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self._draft_dto(row, base_revision_id)

    def delete_draft(self, project_id: str) -> None:
        with self.db.connection() as db:
            project = self._project(db, project_id)
            if project["current_timeline_revision_id"] is None:
                raise DomainError("TIMELINE_NOT_FOUND", "项目尚未创建时间线")
            db.execute("DELETE FROM timeline_drafts WHERE project_id=?", (project_id,))

    def purge_asset_clips(self, db: sqlite3.Connection, asset_id: str) -> dict[str, int]:
        """Create a cleanup revision and clear draft/redo references to a deleted asset.

        Timeline revisions are immutable. Preserve every historical document and SHA,
        append a child revision for each affected current project, and scrub drafts.
        Undo/redo targets that still reference the deleted asset are guarded by
        ``_document_has_missing_assets``.

        每个 document 的处理镜像 remove_clip 语义：
        - 移除引用该素材的片段（保持其余片段的 timeline_start_us，自由定位
          模型下不推移、留空隙）；
        - 移除其 source_clip_id 指向被删片段的字幕；
        - 移除以被删片段为锚点、或以其“被删后同轨时间序直接后继”为锚点的转场（P231 同轨邻接）；
        - 按轨道顺序重排 order_index，并执行失去时间序后继的转场 GC；
        Historical revisions are deliberately left untouched. The current cleanup
        revision keeps its parent link to preserve the complete audit history.

        调用方持有事务并负责 BEGIN/COMMIT；调用前应已确认素材确有引用。
        """
        candidates = db.execute(
            "SELECT tr.id,tr.project_id,tr.document_json,p.current_timeline_revision_id "
            "FROM timeline_revisions tr JOIN projects p ON p.id=tr.project_id "
            "WHERE tr.document_json LIKE ?",
            (f'%"{asset_id}"%',),
        ).fetchall()
        affected_revision_projects: set[str] = set()
        current_rows: list[sqlite3.Row] = []
        for row in candidates:
            document = json_loads(row["document_json"])
            if not _document_references_asset(document, asset_id):
                continue
            affected_revision_projects.add(row["project_id"])
            if row["id"] == row["current_timeline_revision_id"]:
                current_rows.append(row)
        drafts = db.execute(
            "SELECT project_id,base_revision_id,document_json FROM timeline_drafts "
            "WHERE document_json LIKE ?",
            (f'%"{asset_id}"%',),
        ).fetchall()
        matching_drafts = [
            row for row in drafts
            if _document_references_asset(json_loads(row["document_json"]), asset_id)
        ]
        affected_projects = affected_revision_projects | {
            row["project_id"] for row in matching_drafts
        }
        if not affected_projects:
            return {"removed_clips": 0, "removed_captions": 0}
        removed_clips = 0
        removed_captions = 0
        now = utc_now()
        new_current_by_project: dict[str, str] = {}
        old_current_by_project: dict[str, str] = {}
        for row in current_rows:
            document = json_loads(row["document_json"])
            removed = self._remove_asset_clips_from_document(document, asset_id)
            revision = self._insert_revision(
                db,
                row["project_id"],
                row["id"],
                document,
                "Remove deleted asset clips",
                "user",
            )
            revision_id = revision["timeline_revision_id"]
            db.execute(
                "UPDATE projects SET current_timeline_revision_id=?,updated_at=? "
                "WHERE id=? AND current_timeline_revision_id=?",
                (revision_id, now, row["project_id"], row["id"]),
            )
            new_current_by_project[row["project_id"]] = revision_id
            old_current_by_project[row["project_id"]] = row["id"]
            removed_clips += removed["clips"]
            removed_captions += removed["captions"]
        for row in matching_drafts:
            document = json_loads(row["document_json"])
            removed = self._remove_asset_clips_from_document(document, asset_id)
            new_current = new_current_by_project.get(row["project_id"])
            old_current = old_current_by_project.get(row["project_id"])
            db.execute(
                "UPDATE timeline_drafts SET base_revision_id=CASE WHEN ? IS NOT NULL "
                "AND base_revision_id=? THEN ? ELSE base_revision_id END,"
                "document_json=?,updated_at=? WHERE project_id=?",
                (
                    new_current,
                    old_current,
                    new_current,
                    json_dumps(document),
                    now,
                    row["project_id"],
                ),
            )
            removed_clips += removed["clips"]
            removed_captions += removed["captions"]
        # Clear all redo stacks whose graph includes the removed asset; historical
        # revisions remain intact but must never be navigated into.
        for project_id in affected_projects:
            db.execute(
                "INSERT INTO timeline_navigation(project_id,redo_stack_json,updated_at) "
                "VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET "
                "redo_stack_json='[]',updated_at=excluded.updated_at",
                (project_id, "[]", now),
            )
        return {"removed_clips": removed_clips, "removed_captions": removed_captions}

    def _navigate(self, project_id: str, base_revision_id: str, *, redo: bool) -> dict[str, Any]:
        base_revision_id = _identifier(base_revision_id, "Revision ID 不合法")
        with self.db.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                project = self._project(db, project_id)
                self._require_base(project, base_revision_id)
                current = self._revision(db, base_revision_id)
                row = db.execute(
                    "SELECT redo_stack_json FROM timeline_navigation WHERE project_id=?",
                    (project_id,),
                ).fetchone()
                stack = json_loads(row[0]) if row else []
                if redo:
                    if not stack:
                        raise DomainError("TIMELINE_CONFLICT", "没有可重做的时间线版本")
                    target = stack.pop()
                    target_revision = self._revision(db, target)
                else:
                    target = current["parent_revision_id"]
                    if target is None:
                        raise DomainError("TIMELINE_CONFLICT", "没有可撤销的时间线版本")
                    target_revision = self._revision(db, target)
                    stack.append(base_revision_id)
                if self._document_has_missing_assets(db, target_revision["document"]):
                    raise DomainError(
                        "TIMELINE_ASSET_MISSING", "目标时间线版本包含已删除素材，无法导航"
                    )
                now = utc_now()
                db.execute(
                    "UPDATE projects SET current_timeline_revision_id=?,updated_at=? WHERE id=?",
                    (target, now, project_id),
                )
                db.execute(
                    "INSERT INTO timeline_navigation(project_id,redo_stack_json,updated_at) "
                    "VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET "
                    "redo_stack_json=excluded.redo_stack_json,updated_at=excluded.updated_at",
                    (project_id, json_dumps(stack), now),
                )
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.get_state(project_id)

    def _insert_revision(
        self,
        db: sqlite3.Connection,
        project_id: str,
        parent_revision_id: str | None,
        document: dict[str, Any],
        summary: str,
        created_by: str,
    ) -> dict[str, Any]:
        document_json = json_dumps(document)
        revision_id = f"revision_{new_id()}"
        created_at = utc_now()
        digest = f"sha256:{hashlib.sha256(document_json.encode('utf-8')).hexdigest()}"
        db.execute(
            "INSERT INTO timeline_revisions(id,project_id,parent_revision_id,schema_version,"
            "document_json,document_sha256,summary,created_by,created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (
                revision_id,
                project_id,
                parent_revision_id,
                1,
                document_json,
                digest,
                summary,
                created_by,
                created_at,
            ),
        )
        return {
            "timeline_revision_id": revision_id,
            "project_id": project_id,
            "parent_revision_id": parent_revision_id,
            "schema_version": 1,
            "document": document,
            "document_sha256": digest,
            "summary": summary,
            "created_by": created_by,
            "created_at": created_at,
        }

    def _revision(self, db: sqlite3.Connection, revision_id: str) -> dict[str, Any]:
        row = db.execute("SELECT * FROM timeline_revisions WHERE id=?", (revision_id,)).fetchone()
        if row is None:
            raise DomainError("TIMELINE_NOT_FOUND", "Timeline Revision 不存在")
        document = json_loads(row["document_json"])
        document.setdefault("locked_elements", [])
        _normalize_legacy_transition_identities(document)
        return {
            "timeline_revision_id": row["id"],
            "project_id": row["project_id"],
            "parent_revision_id": row["parent_revision_id"],
            "schema_version": row["schema_version"],
            "document": document,
            "document_sha256": row["document_sha256"],
            "summary": row["summary"],
            "created_by": row["created_by"],
            "created_at": row["created_at"],
        }

    @staticmethod
    def _empty_document(project_id: str, canvas_json: str) -> dict[str, Any]:
        canvas = json_loads(canvas_json)
        return {
            "schema_version": 1,
            "project_id": project_id,
            "canvas": {
                "width": 1080,
                "height": 1920,
                "fps_num": 30,
                "fps_den": 1,
                "background_color": canvas.get("background_color", "#000000"),
            },
            "tracks": [
                _empty_track(CAPTION_TRACK_ID, "text"),
                _empty_track(MAIN_TRACK_ID, "video"),
                _empty_track(AUDIO_TRACK_ID, "audio"),
            ],
            "clips": [],
            "captions": [],
            "locked_elements": [],
            "transitions": [],
            "provenance": {"created_by": "user", "source_transcript_ids": []},
        }

    @staticmethod
    def _draft_dto(row: sqlite3.Row, current_revision_id: str) -> dict[str, Any]:
        document = json_loads(row["document_json"])
        _normalize_legacy_transition_identities(document)
        return {
            "project_id": row["project_id"],
            "base_revision_id": row["base_revision_id"],
            "document": document,
            "updated_at": row["updated_at"],
            "conflict": row["base_revision_id"] != current_revision_id,
        }


class TimelineService(_TimelineServiceCore, TimelineOpsClipOperations, TimelineOpsCaptionOperations, TimelineOpsTrackOperations, TimelineValidationMixin, TimelineDiffMixin):
    """Stable public facade composed from domain-focused timeline operations."""

    pass
