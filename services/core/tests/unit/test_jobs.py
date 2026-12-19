import asyncio
from pathlib import Path

import pytest

from aivs_core.database import Database, utc_now
from aivs_core.job_scheduler import JobScheduler
from aivs_core.jobs import JobService


class FakeProbe:
    async def probe(self, path: Path):
        return {"audio_streams": [], "duration_us": 1_000_000}


class FakeEncoders:
    async def choose(self, mode: str):
        return "libopenh264", None


def make_basic_service(tmp_path: Path) -> tuple[Database, JobService, Path]:
    db = Database(tmp_path / "stage0.db")
    db.initialize()
    source = tmp_path / "input.mp4"
    source.write_bytes(b"input")

    async def emit(_event):
        return None

    service = JobService(db, tmp_path, Path("ffmpeg"), FakeProbe(), FakeEncoders(), emit)
    return db, service, source


async def make_service(tmp_path, monkeypatch, error):
    db = Database(tmp_path / "stage0.db")
    db.initialize()
    source = tmp_path / "input.mp4"
    source.write_bytes(b"input")

    async def emit(_event):
        return None

    service = JobService(db, tmp_path, Path("ffmpeg"), FakeProbe(), FakeEncoders(), emit)
    created = service.create(
        "proxy",
        "media-1",
        {
            "path": str(source),
            "size_bytes": source.stat().st_size,
            "modified_at": source.stat().st_mtime_ns,
        },
        "software",
        duration_us=1_000_000,
    )

    async def fake_render(*_args, **_kwargs):
        with db.connection() as connection:
            connection.execute(
                "UPDATE jobs SET status='cancelling' WHERE id=?", (created["job_id"],)
            )
        raise RuntimeError(error)

    monkeypatch.setattr("aivs_core.jobs.render_media", fake_render)
    await service._run(created["job_id"])
    return service.get(created["job_id"])


@pytest.mark.asyncio
async def test_cancelling_job_cancelled_error_transitions_to_cancelled(tmp_path, monkeypatch):
    job = await make_service(tmp_path, monkeypatch, "JOB_CANCELLED")
    assert job and job["status"] == "cancelled"


@pytest.mark.asyncio
async def test_cancelling_job_unexpected_error_transitions_to_interrupted(tmp_path, monkeypatch):
    job = await make_service(tmp_path, monkeypatch, "FFMPEG_FAILED")
    assert job and job["status"] == "interrupted"


def test_job_serialization_hides_input_path(tmp_path):
    db = Database(tmp_path / "stage0.db")
    db.initialize()
    service = JobService(db, tmp_path, Path("ffmpeg"), FakeProbe(), FakeEncoders(), lambda _: None)
    job = service.create(
        "proxy",
        "media-1",
        {"path": "C:/secret/input.mp4", "size_bytes": 1, "modified_at": 1},
        "software",
    )
    detail = service.get(job["job_id"])
    assert detail and "path" not in detail["input"]


@pytest.mark.asyncio
async def test_scheduler_loop_fills_network_and_light_capacity_in_one_pass(tmp_path: Path) -> None:
    db = Database(tmp_path / "scheduler.db")
    db.initialize()
    scheduler = JobScheduler()
    service = JobService(
        db, tmp_path, Path("ffmpeg"), FakeProbe(), FakeEncoders(),
        lambda _: None, scheduler=scheduler,
    )
    now = utc_now()
    queued = (
        ("network-1", "transcription", "network"),
        ("network-2", "candidate_generation", "network"),
        ("light-1", "waveform", "light"),
        ("light-2", "filmstrip", "light"),
    )
    with db.connection() as connection:
        for job_id, kind, resource_class in queued:
            connection.execute(
                "INSERT INTO jobs(id,kind,type,status,stage,progress,input_json,"
                "resource_class,attempt,created_at,updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (job_id, kind, kind, "queued", "queued", 0, "{}", resource_class, 1, now, now),
            )

    started: list[str] = []
    started_four = asyncio.Event()
    release = asyncio.Event()

    async def hold_job(job_id: str) -> None:
        started.append(job_id)
        if len(started) == 4:
            started_four.set()
        await release.wait()

    service._run = hold_job  # type: ignore[method-assign]
    worker = asyncio.create_task(service._loop())
    try:
        await asyncio.wait_for(started_four.wait(), timeout=1.0)
        assert set(started) == {job_id for job_id, _, _ in queued}
        assert len(service.tasks) == 4
        assert scheduler.held_for("network") == 2
        assert scheduler.held_for("light") == 2
    finally:
        worker.cancel()
        release.set()
        await asyncio.gather(worker, *list(service.tasks.values()), return_exceptions=True)


def test_candidate_generation_retry_is_rejected_and_restart_interrupts(tmp_path: Path) -> None:
    db, service, _ = make_basic_service(tmp_path)
    now = "2026-08-12T00:00:00.000Z"
    with db.connection() as connection:
        for job_id, status in (
            ("candidate_failed", "failed"),
            ("candidate_running", "running"),
            ("candidate_cancelling", "cancelling"),
        ):
            connection.execute(
                    "INSERT INTO jobs(id,kind,type,status,stage,progress,input_json,resource_class,attempt,created_at,updated_at) "  # noqa: E501
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    job_id,
                    "candidate_generation",
                    "candidate_generation",
                    status,
                    status,
                    0,
                    '{"candidate_generation_id":"g1","egress_payload_sha256":"sha256:x"}',
                        "network",
                    1,
                    now,
                    now,
                ),
            )
    with pytest.raises(ValueError, match="CANDIDATE_GENERATION_RECONFIRM_REQUIRED"):
        service.retry("candidate_failed")
    assert db.recover_interrupted() == 2
    for job_id in ("candidate_running", "candidate_cancelling"):
        detail = service.get(job_id)
        assert detail and detail["status"] == "interrupted"


def test_retry_requires_fresh_consent_for_agent_and_keyframe_jobs(tmp_path: Path) -> None:
    db, service, _ = make_basic_service(tmp_path)
    now = utc_now()
    with db.connection() as connection:
        for kind in ("agent_session", "keyframe_tagging"):
            connection.execute(
                "INSERT INTO jobs(id,kind,type,status,stage,progress,input_json,"
                "resource_class,attempt,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (f"{kind}_failed", kind, kind, "failed", "failed", 0, "{}", "network", 1, now, now),
            )
    for kind in ("agent_session", "keyframe_tagging"):
        with pytest.raises(ValueError, match="JOB_RETRY_RECONFIRM_REQUIRED"):
            service.retry(f"{kind}_failed")


def test_completed_transcription_job_is_inserted_terminal(tmp_path: Path) -> None:
    db, service, _ = make_basic_service(tmp_path)
    now = utc_now()
    with db.connection() as connection:
        connection.execute(
            "INSERT INTO projects(id,name,status,canvas_json,root_dir,root_dir_name,"
            "created_at,updated_at,last_opened_at) VALUES (?,?,?,?,?,?,?,?,?)",
            ("project-1", "p", "active", "{}", "root", "root", now, now, now),
        )
        connection.execute(
            "INSERT INTO assets(id,project_id,kind,storage_mode,display_name,fingerprint,"
            "size_bytes,availability,created_at,updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            ("asset-1", "project-1", "audio", "external", "audio.wav", "fp", 1,
             "available", now, now),
        )
    job = service.create_completed_transcription(
        "asset-1", "model", "revision-1", "fingerprint", "file:///audio.wav",
        "auto", True, "project-1", "transcript-1",
    )
    assert job["status"] == "succeeded"
    assert job["stage"] == "completed"
    assert job["progress"] == 1
    assert job["result"] == {"transcript_id": "transcript-1"}
    with db.connection() as connection:
        row = connection.execute(
            "SELECT status,finished_at FROM jobs WHERE id=?", (job["job_id"],)
        ).fetchone()
    assert row["status"] == "succeeded" and row["finished_at"]


@pytest.mark.asyncio
async def test_job_cancel_paths_and_lifecycle(tmp_path: Path):
    db, service, source = make_basic_service(tmp_path)
    payload = {
        "path": str(source),
        "size_bytes": 5,
        "modified_at": source.stat().st_mtime_ns,
    }
    job = service.create("proxy", "media-1", payload, "software")
    cancelled = await service.cancel(job["job_id"])
    assert cancelled and cancelled["status"] == "cancelled"
    assert await service.cancel("missing") is None

    running = service.create("proxy", "media-2", payload, "software")
    service._transition_job(running["job_id"], "queued", "running")
    cancelling = await service.cancel(running["job_id"])
    assert cancelling and cancelling["status"] == "cancelling"
    assert service.cancel_events[running["job_id"]].is_set()
    again = await service.cancel(running["job_id"])
    assert again and again["status"] == "cancelling"

    await service.start()
    await service.stop()


@pytest.mark.asyncio
async def test_cancel_force_cancels_agent_and_keyframe_tasks(tmp_path: Path) -> None:
    db, service, _ = make_basic_service(tmp_path)
    now = utc_now()
    with db.connection() as connection:
        for kind in ("agent_session", "keyframe_tagging"):
            connection.execute(
                "INSERT INTO jobs(id,kind,type,status,stage,progress,input_json,"
                "resource_class,attempt,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    f"{kind}_running",
                    kind,
                    kind,
                    "running",
                    "running",
                    0,
                    "{}",
                    "network",
                    1,
                    now,
                    now,
                ),
            )
    tasks = {}
    for kind in ("agent_session", "keyframe_tagging"):
        task = asyncio.create_task(asyncio.sleep(60))
        job_id = f"{kind}_running"
        service.tasks[job_id] = task
        service.cancel_events[job_id] = asyncio.Event()
        tasks[job_id] = task
        await service.cancel(job_id)
    await asyncio.gather(*tasks.values(), return_exceptions=True)
    assert all(task.cancelled() for task in tasks.values())


@pytest.mark.asyncio
async def test_stop_gives_running_task_grace_to_observe_cancel(tmp_path: Path) -> None:
    _db, service, _ = make_basic_service(tmp_path)
    cancel_event = asyncio.Event()
    service.cancel_events["graceful"] = cancel_event
    completed = asyncio.Event()

    async def cooperate():
        await cancel_event.wait()
        completed.set()

    task = asyncio.create_task(cooperate())
    service.tasks["graceful"] = task
    await service.stop()

    assert completed.is_set()
    assert not task.cancelled()


@pytest.mark.asyncio
async def test_job_stop_recovers_running_and_cancelling_jobs(tmp_path: Path):
    db, service, source = make_basic_service(tmp_path)
    payload = {
        "path": str(source),
        "size_bytes": source.stat().st_size,
        "modified_at": source.stat().st_mtime_ns,
    }
    running = service.create("proxy", "running", payload, "software")
    cancelling = service.create("proxy", "cancelling", payload, "software")
    service._transition_job(running["job_id"], "queued", "running", stage="rendering")
    service._transition_job(cancelling["job_id"], "queued", "running", stage="rendering")
    service._transition_job(cancelling["job_id"], "running", "cancelling")

    await service.stop()

    running_after = service.get(running["job_id"])
    cancelling_after = service.get(cancelling["job_id"])
    assert running_after and running_after["status"] == "interrupted"
    assert running_after["stage"] == "interrupted"
    assert running_after["error"]["code"] == "JOB_INTERRUPTED"
    assert cancelling_after and cancelling_after["status"] == "interrupted"
    assert cancelling_after["stage"] == "interrupted"
    assert cancelling_after["error"]["code"] == "JOB_INTERRUPTED"
    assert db.recover_interrupted() == 0


@pytest.mark.asyncio
async def test_job_run_success_and_input_change(tmp_path: Path, monkeypatch):
    db, service, source = make_basic_service(tmp_path)
    payload = {
        "path": str(source),
        "size_bytes": 5,
        "modified_at": source.stat().st_mtime_ns,
    }
    success = service.create("proxy", "media-1", payload, "software")

    async def fake_render(_ffmpeg, _ffprobe, _args, output, *_rest):
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"rendered")
        return {
            "media_info": {"video_streams": [{}], "audio_streams": []},
            "sha256": "hash",
            "size_bytes": 8,
        }

    monkeypatch.setattr("aivs_core.jobs.render_media", fake_render)
    await service._run(success["job_id"])
    detail = service.get(success["job_id"])
    assert detail and detail["status"] == "succeeded" and detail["artifacts"]
    assert (tmp_path / "jobs" / success["job_id"] / "artifacts" / "proxy.mp4").is_file()

    changed = service.create(
        "proxy",
        "media-2",
        {**payload, "size_bytes": 999},
        "software",
    )
    await service._run(changed["job_id"])
    changed_detail = service.get(changed["job_id"])
    assert changed_detail and changed_detail["error"]["code"] == "MEDIA_CHANGED"


@pytest.mark.asyncio
async def test_job_run_internal_error_and_missing_job(tmp_path: Path, monkeypatch):
    _db, service, source = make_basic_service(tmp_path)
    assert await service._run("missing") is None
    payload = {
        "path": str(source),
        "size_bytes": 5,
        "modified_at": source.stat().st_mtime_ns,
    }
    job = service.create("proxy", "media-1", payload, "software")

    async def broken_render(*_args, **_kwargs):
        raise ValueError("unexpected")

    monkeypatch.setattr("aivs_core.jobs.render_media", broken_render)
    await service._run(job["job_id"])
    detail = service.get(job["job_id"])
    assert detail and detail["error"]["code"] == "INTERNAL_ERROR"
