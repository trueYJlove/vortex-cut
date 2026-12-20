import hashlib
import json
import sqlite3
from os import replace
from pathlib import Path
from shutil import copyfile

import pytest
from fastapi.testclient import TestClient

from aivs_core.app import create_app
from aivs_core.config import Settings
from aivs_core.database import MIGRATIONS


@pytest.mark.parametrize(
    "canvas,expected",
    [
        (
            {"width": 1920, "height": 1080},
            {"width": 1920, "height": 1080, "fps_num": 30, "fps_den": 1},
        ),
        (
            {"width": 1080, "height": 1920, "fps_num": 25, "fps_den": 1},
            {"width": 1080, "height": 1920, "fps_num": 25, "fps_den": 1},
        ),
        (None, {"width": 1080, "height": 1920, "fps_num": 30, "fps_den": 1}),
    ],
)
def test_create_project_canvas_presets(tmp_path: Path, monkeypatch, canvas, expected):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-canvas")
    app = create_app(Settings(data_dir=tmp_path, ffmpeg=Path("missing"), ffprobe=Path("missing")))
    with TestClient(app) as client:
        admin = {"Authorization": "Bearer admin-canvas"}
        session = client.post("/api/v1/internal/sessions", headers=admin)
        ui = {"Authorization": f"Bearer {session.json()['token']}"}
        body = {"name": "Canvas Project"}
        if canvas is not None:
            body["canvas"] = canvas
        created = client.post("/api/v1/projects", headers=ui, json=body)
        assert created.status_code == 201
        assert created.json()["canvas"] == expected


def test_create_project_rejects_invalid_canvas(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-canvas-bad")
    app = create_app(Settings(data_dir=tmp_path, ffmpeg=Path("missing"), ffprobe=Path("missing")))
    with TestClient(app) as client:
        admin = {"Authorization": "Bearer admin-canvas-bad"}
        session = client.post("/api/v1/internal/sessions", headers=admin)
        ui = {"Authorization": f"Bearer {session.json()['token']}"}
        for canvas in (
            {"width": 1001, "height": 1080},
            {"height": 1080},
            {"width": 2000, "height": 1080, "fps_num": 0},
        ):
            response = client.post(
                "/api/v1/projects", headers=ui, json={"name": "Bad Canvas", "canvas": canvas}
            )
            assert response.status_code == 400
            assert response.json()["error"]["code"] == "PROJECT_CANVAS_INVALID"


def test_stage1a_project_asset_lifecycle_and_redaction(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-stage1a")
    files = {
        "video": tmp_path / "clip.mp4",
        "audio": tmp_path / "sound.wav",
        "image": tmp_path / "cover.png",
        "text": tmp_path / "notes.txt",
    }
    for path in files.values():
        path.write_bytes(path.name.encode("utf-8"))
    app = create_app(Settings(data_dir=tmp_path, ffmpeg=Path("missing"), ffprobe=Path("missing")))

    async def fake_probe(path: Path, require_video: bool = True):
        return {
            "display_name": path.name,
            "format_name": path.suffix[1:],
            "duration_us": 1_000_000,
            "size_bytes": path.stat().st_size,
            "video_streams": [{}] if require_video else [],
            "audio_streams": [],
        }

    app.state.core.ffprobe.probe = fake_probe
    with TestClient(app) as client:
        admin = {"Authorization": "Bearer admin-stage1a"}
        session = client.post("/api/v1/internal/sessions", headers=admin)
        ui = {"Authorization": f"Bearer {session.json()['token']}"}
        created = client.post("/api/v1/projects", headers=ui, json={"name": "First"})
        assert created.status_code == 201
        project_id = created.json()["project_id"]
        assert (
            client.patch(
                f"/api/v1/projects/{project_id}", headers=ui, json={"name": "Renamed"}
            ).json()["name"]
            == "Renamed"
        )
        archived = client.post(f"/api/v1/projects/{project_id}/archive", headers=ui)
        assert archived.json()["status"] == "archived"
        grant = client.post(
            "/api/v1/internal/file-grants", headers=admin, json={"path": str(files["video"])}
        ).json()
        rejected = client.post(
            f"/api/v1/projects/{project_id}/assets",
            headers=ui,
            json={"grant_id": grant["grant_id"]},
        )
        assert rejected.status_code == 409
        assert rejected.json()["error"]["code"] == "PROJECT_ARCHIVED"
        reopened = client.post(f"/api/v1/projects/{project_id}/reopen", headers=ui)
        assert reopened.json()["status"] == "active"

        assets = []
        for kind, path in files.items():
            grant = client.post(
                "/api/v1/internal/file-grants", headers=admin, json={"path": str(path)}
            ).json()
            response = client.post(
                f"/api/v1/projects/{project_id}/assets",
                headers=ui,
                json={"grant_id": grant["grant_id"], "kind": kind},
            )
            assert response.status_code == 201
            assets.append((response.json()["asset_id"], path, response.json()["fingerprint"]))

        video_grant = client.post(
            "/api/v1/internal/file-grants", headers=admin, json={"path": str(files["video"])}
        ).json()
        probed = client.post(
            "/api/v1/media/probe",
            headers=ui,
            json={"grant_id": video_grant["grant_id"]},
        )
        assert probed.status_code == 200
        created_job = client.post(
            "/api/v1/jobs/proxy",
            headers=ui,
            json={"media_id": probed.json()["media_id"], "duration_us": 500_000},
        )
        assert created_job.status_code == 200
        job = created_job.json()
        assert job["project_id"] == project_id
        with client.app.state.core.db.connection() as db:
            stored_project_id = db.execute(
                "SELECT project_id FROM jobs WHERE id=?", (job["job_id"],)
            ).fetchone()[0]
        assert stored_project_id == project_id
        project_jobs = client.get(f"/api/v1/projects/{project_id}/jobs", headers=ui)
        assert project_jobs.status_code == 200
        assert any(item["job_id"] == job["job_id"] for item in project_jobs.json()["items"])
        with client.app.state.core.db.connection() as db:
            db.execute(
                "INSERT INTO jobs (id,project_id,kind,type,status,stage,progress,input_json,"
                "attempt,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    "job_cancel_project",
                    project_id,
                    "asset_probe",
                    "asset_probe",
                    "running",
                    "running",
                    0,
                    "{}",
                    1,
                    "2026-08-09T00:00:00.000Z",
                    "2026-08-09T00:00:00.000Z",
                ),
            )
        cancelled = client.post("/api/v1/jobs/job_cancel_project/cancel", headers=ui)
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "cancelling"

        duplicate_grant = client.post(
            "/api/v1/internal/file-grants", headers=admin, json={"path": str(files["video"])}
        ).json()
        duplicate = client.post(
            f"/api/v1/projects/{project_id}/assets",
            headers=ui,
            json={"grant_id": duplicate_grant["grant_id"]},
        )
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "ASSET_DUPLICATE"

        video_id, video_path, original_fingerprint = assets[0]
        video_path.write_bytes(b"changed")
        refreshed = client.post(f"/api/v1/assets/{video_id}/refresh", headers=ui)
        assert refreshed.json()["availability"] == "changed"
        video_path.unlink()
        refreshed = client.post(f"/api/v1/assets/{video_id}/refresh", headers=ui)
        assert refreshed.json()["availability"] == "missing"
        relocated = tmp_path / "relocated.mp4"
        relocated.write_bytes(b"clip.mp4")
        relocate_grant = client.post(
            "/api/v1/internal/file-grants", headers=admin, json={"path": str(relocated)}
        ).json()
        relocated_asset = client.post(
            f"/api/v1/assets/{video_id}/relocate",
            headers=ui,
            json={"grant_id": relocate_grant["grant_id"]},
        )
        assert relocated_asset.status_code == 200
        assert relocated_asset.json()["fingerprint"] == original_fingerprint

        # 素材删除：被时间线 Clip 引用时默认拒绝（ASSET_IN_USE）；
        # remove_timeline_clips=true 时级联删除片段并返回清理计数；
        # 无引用时直接删除（列表减少）。Timeline Clip 存于 document_json
        # （无外键），直接插入一行带引用的 revision 模拟"素材在时间线中使用"。
        asset_list_before = client.get(f"/api/v1/projects/{project_id}/assets", headers=ui).json()
        deletable = next(
            item["asset_id"]
            for item in asset_list_before["items"]
            if item["asset_id"] != assets[0][0]
        )
        import json as _json
        referenced_doc = {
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
            "clips": [
                {
                    "clip_id": "clip_ref",
                    "track_id": "V1",
                    "order_index": 0,
                    "asset_id": assets[0][0],
                    "asset_kind": "video",
                    "source_start_us": 0,
                    "source_end_us": 1_000_000,
                    "timeline_start_us": 0,
                    "timeline_end_us": 1_000_000,
                    "layout": "fit",
                    "audio": {"enabled": False, "gain_db": 0},
                }
            ],
            "captions": [],
            "locked_elements": [],
        }
        import sqlite3 as _sqlite3
        referenced_json = _json.dumps(referenced_doc, ensure_ascii=False, separators=(",", ":"))
        referenced_sha = "sha256:" + hashlib.sha256(referenced_json.encode("utf-8")).hexdigest()
        with _sqlite3.connect(tmp_path / "app.db") as raw_db:
            raw_db.execute(
                "INSERT INTO timeline_revisions(id,project_id,parent_revision_id,schema_version,"
                "document_json,document_sha256,summary,created_by,created_at) VALUES (?,?,?,?,"
                "?,?,?,?,?)",
                (
                    "revision_inuse",
                    project_id,
                    None,
                    1,
                    referenced_json,
                    referenced_sha,
                    "in-use fixture",
                    "user",
                    "2026-01-01T00:00:00Z",
                ),
            )
            raw_db.execute(
                "UPDATE projects SET current_timeline_revision_id='revision_inuse' WHERE id=?",
                (project_id,),
            )
        in_use = client.delete(f"/api/v1/assets/{assets[0][0]}", headers=ui)
        assert in_use.status_code == 409
        assert in_use.json()["error"]["code"] == "ASSET_IN_USE"
        cascade = client.delete(
            f"/api/v1/assets/{assets[0][0]}?remove_timeline_clips=true", headers=ui
        )
        assert cascade.status_code == 200
        assert cascade.json()["removed_clips"] == 1
        assert cascade.json()["removed_captions"] == 0
        with _sqlite3.connect(tmp_path / "app.db") as raw_db:
            row = raw_db.execute(
                "SELECT document_json, document_sha256 FROM timeline_revisions WHERE "
                "id='revision_inuse'"
            ).fetchone()
            assert row == (referenced_json, referenced_sha)
            current = raw_db.execute(
                "SELECT current_timeline_revision_id FROM projects WHERE id=?", (project_id,)
            ).fetchone()[0]
            cleanup = raw_db.execute(
                "SELECT parent_revision_id,document_json,document_sha256 FROM "
                "timeline_revisions WHERE id=?",
                (current,),
            ).fetchone()
            assert cleanup[0] == "revision_inuse"
            assert assets[0][0] not in cleanup[1]
            assert cleanup[2] == "sha256:" + hashlib.sha256(cleanup[1].encode("utf-8")).hexdigest()
            assert (
                raw_db.execute(
                    "SELECT COUNT(*) FROM timeline_revisions tr, json_each(tr.document_json, "
                    "'$.clips') "
                    "WHERE json_extract(json_each.value, '$.asset_id')=?",
                    (assets[0][0],),
                ).fetchone()[0]
                == 1
            )  # the immutable historical revision remains intact
            assert (
                raw_db.execute(
                    "SELECT COUNT(*) FROM assets WHERE id=?", (assets[0][0],)
                ).fetchone()[0]
                == 0
            )
        timeline = client.get(f"/api/v1/projects/{project_id}/timeline", headers=ui)
        assert timeline.status_code == 200
        assert timeline.json()["can_undo"] is False
        undo = client.post(
            f"/api/v1/projects/{project_id}/timeline/undo",
            headers=ui,
            json={"base_revision_id": current},
        )
        assert undo.status_code == 409
        assert undo.json()["error"]["code"] == "TIMELINE_ASSET_MISSING"
        deleted = client.delete(f"/api/v1/assets/{deletable}", headers=ui)
        assert deleted.status_code == 200
        assert deleted.json() == {"removed_clips": 0, "removed_captions": 0}
        asset_list = client.get(f"/api/v1/projects/{project_id}/assets", headers=ui).json()
        assert len(asset_list["items"]) == len(asset_list_before["items"]) - 2

        project_list = client.get("/api/v1/projects", headers=ui).json()
        asset_list = client.get(f"/api/v1/projects/{project_id}/assets", headers=ui).json()
        assert len(project_list["items"]) == 1
        assert len(asset_list["items"]) == 2  # 4 项 - 级联删除 1 项 - 无引用删除 1 项
        serialized = json.dumps({"project": project_list, "assets": asset_list})
        assert str(tmp_path) not in serialized
        assert "admin-stage1a" not in serialized

    with sqlite3.connect(tmp_path / "app.db") as db:
        # Later stages only append migrations; the 1A lifecycle must still migrate cleanly.
        assert db.execute(
            "SELECT version FROM schema_migrations ORDER BY CAST(SUBSTR(version,2) AS INTEGER)"
        ).fetchall() == [
            (f"v{i}",) for i in range(1, len(MIGRATIONS) + 1)
        ]
    assert list((tmp_path / "backups").glob("app-*.db"))


def test_core_restart_recovers_running_job(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-restart")
    settings = Settings(data_dir=tmp_path, ffmpeg=Path("missing"), ffprobe=Path("missing"))
    with TestClient(create_app(settings)) as first:
        admin = {"Authorization": "Bearer admin-restart"}
        token = first.post("/api/v1/internal/sessions", headers=admin).json()["token"]
        ui = {"Authorization": f"Bearer {token}"}
        project = first.post("/api/v1/projects", headers=ui, json={"name": "Restart"}).json()
        now = "2026-08-09T00:00:00.000Z"
        with first.app.state.core.db.connection() as db:
            db.execute(
                "INSERT INTO jobs (id,project_id,kind,type,status,stage,progress,input_json,"
                "attempt,created_at,updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    "job_restart",
                    project["project_id"],
                    "asset_probe",
                    "asset_probe",
                    "running",
                    "running",
                    0,
                    "{}",
                    1,
                    now,
                    now,
                ),
            )

    with TestClient(create_app(settings)) as second:
        admin = {"Authorization": "Bearer admin-restart"}
        token = second.post("/api/v1/internal/sessions", headers=admin).json()["token"]
        ui = {"Authorization": f"Bearer {token}"}
        recovered = second.get("/api/v1/jobs/job_restart", headers=ui)
        assert recovered.status_code == 200
        assert recovered.json()["status"] == "interrupted"
        assert recovered.json()["error"]["code"] == "JOB_INTERRUPTED"
        project_jobs = second.get(f"/api/v1/projects/{project['project_id']}/jobs", headers=ui)
        assert project_jobs.status_code == 200
        assert any(item["job_id"] == "job_restart" for item in project_jobs.json()["items"])


def test_refresh_detects_real_video_replacement_and_missing_file(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-refresh")
    root = Path.cwd()
    original = root / "test-assets" / "generated" / "cfr-landscape-av.mp4"
    replacement = root / "test-assets" / "generated" / "short-odd-size.mp4"
    assert original.is_file() and replacement.is_file()
    target = tmp_path / "clip.mp4"
    copyfile(original, target)
    settings = Settings(
        data_dir=tmp_path / "data",
        ffmpeg=root / "resources" / "ffmpeg" / "win-x64" / "ffmpeg.exe",
        ffprobe=root / "resources" / "ffmpeg" / "win-x64" / "ffprobe.exe",
    )
    with TestClient(create_app(settings)) as client:
        admin = {"Authorization": "Bearer admin-refresh"}
        ui = {
            "Authorization": (
                f"Bearer {client.post('/api/v1/internal/sessions', headers=admin).json()['token']}"
            )
        }
        project_id = client.post(
            "/api/v1/projects", headers=ui, json={"name": "real refresh"}
        ).json()["project_id"]
        grant_id = client.post(
            "/api/v1/internal/file-grants", headers=admin, json={"path": str(target)}
        ).json()["grant_id"]
        imported = client.post(
            f"/api/v1/projects/{project_id}/assets",
            headers=ui,
            json={"grant_id": grant_id, "kind": "video"},
        )
        assert imported.status_code == 201, imported.text
        original_asset = imported.json()
        original_stat = target.stat()
        replacement_staging = tmp_path / "replacement.mp4"
        copyfile(replacement, replacement_staging)
        replace(replacement_staging, target)
        replacement_stat = target.stat()
        assert replacement_stat.st_size != original_stat.st_size
        refreshed = client.post(f"/api/v1/assets/{original_asset['asset_id']}/refresh", headers=ui)
        assert refreshed.status_code == 200, refreshed.text
        changed = refreshed.json()
        assert changed["availability"] == "changed"
        assert changed["fingerprint"] != original_asset["fingerprint"]
        assert changed["size_bytes"] == replacement_stat.st_size
        target.unlink()
        missing = client.post(f"/api/v1/assets/{original_asset['asset_id']}/refresh", headers=ui)
        assert missing.status_code == 200
        assert missing.json()["availability"] == "missing"


def test_sidecar_restart_auth_isolates_ui_tokens_and_allows_new_project(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setenv("AIVS_ADMIN_TOKEN", "admin-auth-restart")
    settings = Settings(data_dir=tmp_path, ffmpeg=Path("missing"), ffprobe=Path("missing"))
    admin = {"Authorization": "Bearer admin-auth-restart"}
    with TestClient(create_app(settings)) as first:
        first_ui_token = first.post("/api/v1/internal/sessions", headers=admin).json()["token"]
        first_ui = {"Authorization": f"Bearer {first_ui_token}"}
        before = first.post("/api/v1/projects", headers=first_ui, json={"name": "before"})
        wrong_scope = first.post("/api/v1/projects", headers=admin, json={"name": "wrong scope"})
        assert before.status_code == 201
        assert wrong_scope.status_code == 401
    with TestClient(create_app(settings)) as restarted:
        old_ui = {"Authorization": f"Bearer {first_ui_token}"}
        stale = restarted.post("/api/v1/projects", headers=old_ui, json={"name": "stale"})
        assert stale.status_code == 401
        fresh_ui_token = restarted.post("/api/v1/internal/sessions", headers=admin).json()["token"]
        fresh_ui = {"Authorization": f"Bearer {fresh_ui_token}"}
        created = restarted.post("/api/v1/projects", headers=fresh_ui, json={"name": "after"})
        assert created.status_code == 201, created.text
