"""v45 迁移测试：仅从不可变创建历史与不可变提案快照回填旧转场 `incoming_clip_id`。"""
from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

import pytest

from aivs_core.database import MIGRATIONS, V45_SQL, Database, json_dumps, json_loads
from aivs_core.rendering.plan import RenderPlanCompiler
from aivs_core.timeline import TimelineService


def _sha256_text(text: str) -> str:
    return f"sha256:{hashlib.sha256(text.encode('utf-8')).hexdigest()}"


def _doc(project_id: str, clips: list[dict], transitions: list[dict]) -> dict:
    return {
        "schema_version": 1,
        "project_id": project_id,
        "canvas": {
            "width": 1080,
            "height": 1920,
            "fps_num": 30,
            "fps_den": 1,
            "background_color": "#000000",
        },
        "tracks": [
            {
                "id": "V2",
                "kind": "video",
                "locked": False,
                "hidden": False,
                "muted": False,
                "solo": False,
            },
            {
                "id": "C1",
                "kind": "text",
                "locked": False,
                "hidden": False,
                "muted": False,
                "solo": False,
            },
            {
                "id": "V1",
                "kind": "video",
                "locked": False,
                "hidden": False,
                "muted": False,
                "solo": False,
            },
            {
                "id": "A1",
                "kind": "audio",
                "locked": False,
                "hidden": False,
                "muted": False,
                "solo": False,
            },
        ],
        "clips": clips,
        "captions": [],
        "locked_elements": [],
        "transitions": transitions,
        "provenance": {"created_by": "user", "source_transcript_ids": []},
    }


def _vclip(
    clip_id: str, asset_id: str, track_id: str, start: int, end: int, order_index: int = 0
) -> dict:
    return {
        "clip_id": clip_id,
        "track_id": track_id,
        "order_index": order_index,
        "asset_id": asset_id,
        "asset_kind": "video",
        "source_start_us": 0,
        "source_end_us": end - start,
        "timeline_start_us": start,
        "timeline_end_us": end,
        "layout": "fit",
        "audio": {"enabled": False, "gain_db": 0.0},
    }


def _insert_rev(
    sql: sqlite3.Connection,
    rev_id: str,
    project_id: str,
    parent_id: str | None,
    document: dict,
) -> tuple[str, str]:
    raw = json_dumps(document)
    digest = _sha256_text(raw)
    sql.execute(
        "INSERT INTO timeline_revisions(id,project_id,parent_revision_id,schema_version,"
        "document_json,document_sha256,summary,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (rev_id, project_id, parent_id, 1, raw, digest, rev_id, "user", "now"),
    )
    return raw, digest


def test_v45_fresh_database_has_table_triggers_and_integrity(tmp_path: Path) -> None:
    database = Database(tmp_path / "app.db")
    database.initialize()
    with database.connection() as sql:
        assert {row[0] for row in sql.execute("SELECT version FROM schema_migrations")} == {
            f"v{i}" for i in range(1, len(MIGRATIONS) + 1)
        }
        objects = {row[0] for row in sql.execute("SELECT name FROM sqlite_master")}
        assert {
            "timeline_transition_backfill_log",
            "timeline_transition_backfill_log_no_update",
            "timeline_transition_backfill_log_no_delete",
        } <= objects
        sql.execute(
            "INSERT INTO timeline_transition_backfill_log("
            "id,source_table,source_id,transition_id,after_clip_id,resolved_incoming_clip_id,resolution_source,migrated_at"
            ") VALUES ('log1','timeline_revisions','r1','t1','c1',NULL,"
            "'unrecoverable_null_dormant','now')"
        )
        with pytest.raises(sqlite3.IntegrityError):
            sql.execute(
                "UPDATE timeline_transition_backfill_log SET "
                "resolution_source='immutable_creation_revision'"
            )
        with pytest.raises(sqlite3.IntegrityError):
            sql.execute("DELETE FROM timeline_transition_backfill_log WHERE id='log1'")
        assert sql.execute("PRAGMA foreign_key_check").fetchall() == []
        assert sql.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_v44_to_v45_is_append_only_and_backfills_only_from_immutable_creation_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import aivs_core.database as database_module

    path = tmp_path / "legacy_v44.db"
    original = database_module.MIGRATIONS
    monkeypatch.setattr(
        database_module,
        "MIGRATIONS",
        {k: v for k, v in original.items() if k != "v45"},
    )
    Database(path).initialize()

    with sqlite3.connect(path) as sql:
        sql.row_factory = sqlite3.Row
        old_checksums = dict(sql.execute("SELECT version,checksum FROM schema_migrations"))
        assert "v45" not in old_checksums

        sql.execute(
            "INSERT INTO projects(id,name,status,canvas_json,root_dir,root_dir_name,created_at,"
            "updated_at,last_opened_at) "
            "VALUES ('p1','Legacy','active','{}',?,?, 'now','now','now')",
            (str(tmp_path), "tmp"),
        )
        media_json = json_dumps({
            "duration_us": 10_000_000,
            "video_streams": [{"width": 1080, "height": 1920, "codec_name": "h264"}],
            "audio_streams": [],
        })
        for idx, asset_id in enumerate(["a1", "a2", "a3"], start=1):
            sql.execute(
                "INSERT INTO assets(id,project_id,kind,storage_mode,display_name,fingerprint,"
                "size_bytes,availability,media_info_json,created_at,updated_at) VALUES (?,?,?,"
                "?,?,?,?,?,?,?,?)",
                (
                    asset_id,
                    "p1",
                    "video",
                    "external",
                    f"{asset_id}.mp4",
                    f"sha256:{str(idx) * 64}",
                    1024,
                    "available",
                    media_json,
                    "now",
                    "now",
                ),
            )

        # Lineage A: rev1 (A, B) -> rev2 (legacy t_moved added) -> rev3 (B moved to V2, C
        # replaces V1 spot)
        clip_a = _vclip("A", "a1", "V1", 0, 5_000_000, 0)
        clip_b = _vclip("B", "a2", "V1", 5_000_000, 7_000_000, 1)
        clip_b_v2 = _vclip("B", "a2", "V2", 8_000_000, 10_000_000, 0)
        clip_c = _vclip("C", "a3", "V1", 5_000_000, 7_000_000, 1)
        legacy_t_moved = {
            "transition_id": "t_moved",
            "after_clip_id": "A",
            "kind": "fade",
            "duration_us": 500_000,
        }

        _insert_rev(sql, "rev1", "p1", None, _doc("p1", [clip_a, clip_b], []))
        _insert_rev(sql, "rev2", "p1", "rev1", _doc("p1", [clip_a, clip_b], [dict(legacy_t_moved)]))
        _insert_rev(
            sql, "rev3", "p1", "rev2",
            _doc("p1", [clip_a, clip_c, clip_b_v2], [dict(legacy_t_moved)]),
        )

        # Lineage B: rev4 splits A -> A_left + A_right and remaps after_clip_id='A_right'
        clip_a_left = _vclip("A", "a1", "V1", 0, 3_000_000, 0)
        clip_a_right = _vclip("A_right", "a1", "V1", 3_000_000, 5_000_000, 1)
        _insert_rev(
            sql,
            "rev4",
            "p1",
            "rev2",
            _doc(
                "p1",
                [clip_a_left, clip_a_right, _vclip("B", "a2", "V1", 5_000_000, 7_000_000, 2)],
                [
                    {
                        "transition_id": "t_moved",
                        "after_clip_id": "A_right",
                        "kind": "fade",
                        "duration_us": 500_000,
                    }
                ],
            ),
        )

        # Lineage C: root revision with NO parent -> MUST remain incoming_clip_id=None (dormant)
        clip_x = _vclip("X", "a1", "V1", 0, 5_000_000, 0)
        clip_y = _vclip("Y", "a2", "V1", 5_000_000, 7_000_000, 1)
        _insert_rev(
            sql,
            "rev_root",
            "p1",
            None,
            _doc(
                "p1",
                [clip_x, clip_y],
                [
                    {
                        "transition_id": "t_root",
                        "after_clip_id": "X",
                        "kind": "fade",
                        "duration_us": 500_000,
                    }
                ],
            ),
        )

        # Lineage D: compound change without proposal (parent has P2, child has P3 + t_amb)
        # -> unrecoverable
        _insert_rev(
            sql,
            "rev_amb_parent",
            "p1",
            None,
            _doc(
                "p1",
                [
                    _vclip("P1", "a1", "V1", 0, 5_000_000, 0),
                    _vclip("P2", "a2", "V1", 5_000_000, 7_000_000, 1),
                ],
                [],
            ),
        )
        _insert_rev(
            sql,
            "rev_amb_child",
            "p1",
            "rev_amb_parent",
            _doc(
                "p1",
                [
                    _vclip("P1", "a1", "V1", 0, 5_000_000, 0),
                    _vclip("P3", "a3", "V1", 5_000_000, 7_000_000, 1),
                ],
                [
                    {
                        "transition_id": "t_amb",
                        "after_clip_id": "P1",
                        "kind": "fade",
                        "duration_us": 500_000,
                    }
                ],
            ),
        )

        # Lineage E: recoverable via immutable patch proposal snapshot (inserts N2 then
        # add_transition after N1)
        _insert_rev(
            sql,
            "rev_ai_base",
            "p1",
            None,
            _doc("p1", [_vclip("N1", "a1", "V1", 0, 5_000_000, 0)], []),
        )
        _insert_rev(
            sql,
            "rev_ai",
            "p1",
            "rev_ai_base",
            _doc(
                "p1",
                [
                    _vclip("N1", "a1", "V1", 0, 5_000_000, 0),
                    _vclip("N2", "a2", "V1", 5_000_000, 7_000_000, 1),
                ],
                [
                    {
                        "transition_id": "t_ai",
                        "after_clip_id": "N1",
                        "kind": "fade",
                        "duration_us": 500_000,
                    }
                ],
            ),
        )
        sql.execute(
            "INSERT INTO provider_configs(id,kind,display_name,base_url,model,enabled,"
            "created_at,updated_at) "
            "VALUES ('prov1','openai_compatible_text','Test','http://localhost','m',1,'now','now')"
        )
        sql.execute(
            "INSERT INTO timeline_patch_egress_previews(id,project_id,provider_config_id,"
            "base_revision_id,"
            "base_document_sha256,provider_snapshot_json,provider_config_sha256,payload_sha256,"
            "stats_json,expires_at,created_at) "
            "VALUES ('ep1','p1','prov1','rev_ai_base','sha256:0','{}','sha256:0','sha256:0',"
            "'{}','2099-01-01T00:00:00Z','now')"
        )
        sql.execute(
            "INSERT INTO timeline_patch_egress_consents(id,egress_preview_id,payload_sha256,"
            "created_at) "
            "VALUES ('ec1','ep1','sha256:0','now')"
        )
        sql.execute(
            "INSERT INTO timeline_patch_generations(id,project_id,egress_preview_id,"
            "egress_consent_id,"
            "provider_config_id,base_revision_id,base_document_sha256,status,payload_sha256,"
            "created_at,updated_at) "
            "VALUES ('gen1','p1','ep1','ec1','prov1','rev_ai_base','sha256:0','succeeded',"
            "'sha256:0','now','now')"
        )
        patch_payload = json_dumps(
            {
                "schema_version": 1,
                "base_revision_id": "rev_ai_base",
                "operations": [
                    {"op": "insert_asset_clip", "asset_id": "a2", "at_index": 1},
                    {
                        "op": "add_transition",
                        "after_clip_id": "N1",
                        "kind": "fade",
                        "duration_us": 500_000,
                    },
                ],
                "summary": "ai transition",
            }
        )
        sql.execute(
            "INSERT INTO timeline_patch_proposals(id,generation_id,project_id,base_revision_id,"
            "base_document_sha256,"
            "provider_config_id,patch_json,patch_sha256,proposed_document_sha256,diff_json,"
            "created_at) "
            "VALUES ('prop1','gen1','p1','rev_ai_base','sha256:0','prov1',?,'sha256:0',"
            "'sha256:0','{}','now')",
            (patch_payload,),
        )
        sql.execute(
            "INSERT INTO timeline_patch_applications(id,proposal_id,project_id,"
            "timeline_revision_id,created_at) "
            "VALUES ('app1','prop1','p1','rev_ai','now')"
        )

        # Already-migrated revision must stay byte-identical
        clean_raw, clean_sha = _insert_rev(
            sql,
            "rev_clean",
            "p1",
            "rev1",
            _doc(
                "p1",
                [clip_a, clip_b],
                [
                    {
                        "transition_id": "t_clean",
                        "after_clip_id": "A",
                        "incoming_clip_id": "B",
                        "kind": "fade",
                        "duration_us": 500_000,
                    }
                ],
            ),
        )

        # Draft anchored on rev3: t_moved recoverable via rev2 -> B; t_draft_only
        # unrecoverable -> None
        draft_doc = _doc(
            "p1",
            [clip_a, clip_c, clip_b_v2],
            [
                dict(legacy_t_moved),
                {
                    "transition_id": "t_draft_only",
                    "after_clip_id": "A",
                    "kind": "fade",
                    "duration_us": 500_000,
                },
            ],
        )
        sql.execute(
            "INSERT INTO timeline_drafts(project_id,base_revision_id,document_json,updated_at) "
            "VALUES (?,?,?,?)",
            ("p1", "rev3", json_dumps(draft_doc), "now"),
        )
        sql.execute("UPDATE projects SET current_timeline_revision_id='rev3' WHERE id='p1'")
        sql.commit()

    # Apply v45 upgrade
    monkeypatch.setattr(database_module, "MIGRATIONS", original)
    database = Database(path)
    database.initialize()
    assert database.last_backup is not None and database.last_backup.exists()

    with database.connection() as sql:
        history = dict(
            sql.execute("SELECT version,checksum FROM schema_migrations WHERE version<>'v45'")
        )
        assert history == old_checksums
        assert (
            sql.execute("SELECT checksum FROM schema_migrations WHERE version='v45'").fetchone()[0]
            == hashlib.sha256(V45_SQL.encode("utf-8")).hexdigest()
        )

        def rev_doc(rev_id: str) -> tuple[dict, str]:
            row = sql.execute(
                "SELECT document_json,document_sha256 FROM timeline_revisions WHERE id=?", (rev_id,)
            ).fetchone()
            return json_loads(row["document_json"]), row["document_sha256"]

        d_rev2, _ = rev_doc("rev2")
        assert d_rev2["transitions"][0]["incoming_clip_id"] == "B"

        d_rev3, sha_rev3 = rev_doc("rev3")
        raw_rev3 = sql.execute(
            "SELECT document_json FROM timeline_revisions WHERE id='rev3'"
        ).fetchone()[0]
        assert sha_rev3 == _sha256_text(raw_rev3)
        # Crucially restored to original B, NEVER inferred as new successor C
        assert d_rev3["transitions"][0]["incoming_clip_id"] == "B"

        d_rev4, _ = rev_doc("rev4")
        assert d_rev4["transitions"][0]["incoming_clip_id"] == "B"

        d_root, _ = rev_doc("rev_root")
        assert d_root["transitions"][0]["incoming_clip_id"] is None

        d_amb, _ = rev_doc("rev_amb_child")
        assert d_amb["transitions"][0]["incoming_clip_id"] is None

        d_ai, _ = rev_doc("rev_ai")
        assert d_ai["transitions"][0]["incoming_clip_id"] == "N2"

        raw_clean, sha_clean = sql.execute(
            "SELECT document_json,document_sha256 FROM timeline_revisions WHERE id='rev_clean'"
        ).fetchone()
        assert raw_clean == clean_raw and sha_clean == clean_sha

        draft_after = json_loads(
            sql.execute(
                "SELECT document_json FROM timeline_drafts WHERE project_id='p1'"
            ).fetchone()[0]
        )
        by_tid = {item["transition_id"]: item for item in draft_after["transitions"]}
        assert by_tid["t_moved"]["incoming_clip_id"] == "B"
        assert by_tid["t_draft_only"]["incoming_clip_id"] is None

        logs = {
            (row["source_table"], row["source_id"], row["transition_id"]): (
                row["resolved_incoming_clip_id"],
                row["resolution_source"],
            )
            for row in sql.execute("SELECT * FROM timeline_transition_backfill_log")
        }
        assert logs[("timeline_revisions", "rev2", "t_moved")] == (
            "B",
            "immutable_creation_revision",
        )
        assert logs[("timeline_revisions", "rev3", "t_moved")] == (
            "B",
            "immutable_creation_revision",
        )
        assert logs[("timeline_revisions", "rev_root", "t_root")] == (
            None,
            "unrecoverable_null_dormant",
        )
        assert logs[("timeline_revisions", "rev_amb_child", "t_amb")] == (
            None,
            "unrecoverable_null_dormant",
        )
        assert logs[("timeline_revisions", "rev_ai", "t_ai")] == ("N2", "immutable_patch_proposal")
        assert logs[("timeline_drafts", "p1", "t_moved")] == ("B", "immutable_creation_revision")
        assert logs[("timeline_drafts", "p1", "t_draft_only")] == (
            None,
            "unrecoverable_null_dormant",
        )

        # Immutability trigger restored
        with pytest.raises(sqlite3.IntegrityError):
            sql.execute("UPDATE timeline_revisions SET summary='tamper' WHERE id='rev3'")
        assert sql.execute("PRAGMA foreign_key_check").fetchall() == []
        assert sql.execute("PRAGMA integrity_check").fetchone()[0] == "ok"

    # Dormant verification in RenderPlanCompiler & TimelineService
    compiler = RenderPlanCompiler(database)
    plan_rev3 = compiler.compile("p1", "rev3", mode="authoritative_preview")
    assert plan_rev3["compatibility_transitions"] == []
    assert plan_rev3["active_transitions"] == []

    plan_root = compiler.compile("p1", "rev_root", mode="authoritative_preview")
    assert plan_root["compatibility_transitions"] == []
    assert plan_root["active_transitions"] == []

    state = TimelineService(database).get_state("p1")
    assert state["current_revision"]["document"]["transitions"][0]["incoming_clip_id"] == "B"
    assert state["active_transitions"] == []

    # Re-initializing is strictly idempotent
    log_count_before = len(logs)
    database.initialize()
    with database.connection() as sql:
        assert (
            sql.execute("SELECT COUNT(*) FROM timeline_transition_backfill_log").fetchone()[0]
            == log_count_before
        )
