from __future__ import annotations

import asyncio
import os
import signal
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import TypedDict

from .windows_job import WindowsKillJob


class _ProcessGroupOptions(TypedDict, total=False):
    creationflags: int
    start_new_session: bool


def process_group_kwargs() -> _ProcessGroupOptions:
    """Isolate a child so cancellation can terminate its whole process tree."""
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP}
    return {"start_new_session": True}


async def terminate_process_tree(
    process: asyncio.subprocess.Process,
    *,
    kill_job: WindowsKillJob | None = None,
    grace_seconds: float = 1.0,
) -> None:
    """Stop a subprocess and its descendants, then reap the direct child."""
    if process.returncode is not None:
        if kill_job is not None:
            kill_job.close()
        return
    pid = getattr(process, "pid", None)
    if not isinstance(pid, int):
        process.kill()
        await process.wait()
        if kill_job is not None:
            kill_job.close()
        return
    try:
        if os.name == "nt":
            if kill_job is not None:
                kill_job.close()
            else:
                killer = await asyncio.create_subprocess_exec(
                    "taskkill",
                    "/PID",
                    str(pid),
                    "/T",
                    "/F",
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
                await killer.wait()
        else:
            os.killpg(pid, signal.SIGTERM)
    except (OSError, ProcessLookupError):
        try:
            process.terminate()
        except ProcessLookupError:
            pass
    try:
        await asyncio.wait_for(process.wait(), timeout=max(0.0, grace_seconds))
    except TimeoutError:
        try:
            if os.name == "nt":
                process.kill()
            else:
                os.killpg(pid, signal.SIGKILL)
        except (OSError, ProcessLookupError):
            try:
                process.kill()
            except ProcessLookupError:
                pass
        await process.wait()
    finally:
        if kill_job is not None:
            kill_job.close()


@dataclass
class ProcessResult:
    returncode: int
    stdout: str
    stderr: str


async def run_process(
    executable: Path, args: list[str], timeout: float, *, max_output: int = 10 * 1024 * 1024
) -> ProcessResult:
    process = await asyncio.create_subprocess_exec(
        str(executable),
        *args,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        **process_group_kwargs(),
    )
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
    except TimeoutError:
        await terminate_process_tree(process)
        raise
    except BaseException:
        # Task cancellation must not orphan the child (or its descendants).
        try:
            await asyncio.shield(terminate_process_tree(process))
        except Exception:
            pass
        raise
    return ProcessResult(
        process.returncode or 0,
        stdout[:max_output].decode("utf-8", errors="replace"),
        stderr[-32768:].decode("utf-8", errors="replace"),
    )
