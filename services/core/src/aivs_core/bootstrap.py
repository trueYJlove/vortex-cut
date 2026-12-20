from __future__ import annotations

import argparse
import asyncio
import ctypes
import os
import socket
import sys

import uvicorn

try:
    from .app import create_app
    from .config import Settings, admin_token_from_environment
except ImportError:
    from aivs_core.app import create_app
    from aivs_core.config import Settings, admin_token_from_environment


def _loopback_host(value: str) -> str:
    host = value.strip().lower()
    if host not in {"127.0.0.1", "::1", "localhost"}:
        raise argparse.ArgumentTypeError("--host must be a loopback address")
    return host


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(description="AIVideo Stage 0 Core")
    result.add_argument("--host", type=_loopback_host, default="127.0.0.1")
    result.add_argument("--port", type=int, default=0)
    result.add_argument("--parent-pid", type=int)
    result.add_argument("--data-dir", default=".aivideo")
    result.add_argument("--ffmpeg", default="ffmpeg")
    result.add_argument("--ffprobe", default="ffprobe")
    result.add_argument("--runtime-dir")
    result.add_argument("--log-level", default="info")
    result.add_argument("--ready-file")
    result.add_argument("--manifest-dir")
    result.add_argument("--proxy-mode", choices=["system", "custom", "direct"],
                        default="system", help="Provider 代理模式（默认 system）")
    result.add_argument(
        "--enable-image-provider-network",
        action="store_true",
        help="Explicitly enable the fixed Stage 4D image Provider adapter",
    )
    return result


def _process_exists(pid: int) -> bool:
    """Return ``True`` if a process with ``pid`` is still running.

    On Windows, ``os.kill(pid, 0)`` must not be used as a null-signal check:
    CPython's implementation treats signal ``0`` as ``CTRL_C_EVENT`` (both are
    0) and calls ``GenerateConsoleCtrlEvent``, delivering a CTRL+C to every
    process attached to the caller's console. When the sidecar shares a console
    with its Electron/Node parent this terminates the parent, which surfaced as
    the desktop app flashing and closing immediately after startup. Query the
    process handle instead.
    """
    if sys.platform == "win32":
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong()
            if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return exit_code.value == STILL_ACTIVE
            return False
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


async def _watch_parent(server: uvicorn.Server, parent_pid: int | None) -> None:
    if not parent_pid:
        return
    while not server.should_exit:
        if not _process_exists(parent_pid):
            server.should_exit = True
            return
        await asyncio.sleep(2)


async def _watch_shutdown(server: uvicorn.Server, event: asyncio.Event) -> None:
    await event.wait()
    server.should_exit = True


async def run(settings: Settings) -> None:
    host = _loopback_host(settings.host)
    settings.prepare()
    app = create_app(settings)
    family = socket.AF_INET6 if host == "::1" else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    address = (host, settings.port, 0, 0) if family == socket.AF_INET6 else (host, settings.port)
    sock.bind(address)
    sock.listen(128)
    sock.setblocking(False)
    port = int(sock.getsockname()[1])
    previous_ready_file = os.environ.get("AIVS_READY_FILE")
    previous_bound_port = os.environ.get("AIVS_BOUND_PORT")
    if settings.ready_file is not None:
        os.environ["AIVS_READY_FILE"] = str(settings.ready_file)
    else:
        os.environ.pop("AIVS_READY_FILE", None)
    os.environ["AIVS_BOUND_PORT"] = str(port)
    config = uvicorn.Config(
        app,
        host=host,
        port=port,
        log_level=settings.log_level,
        access_log=False,
        server_header=False,
        date_header=False,
    )
    server = uvicorn.Server(config)
    parent_task = asyncio.create_task(_watch_parent(server, settings.parent_pid))
    shutdown_task = asyncio.create_task(_watch_shutdown(server, app.state.core.shutdown_event))
    try:
        await server.serve(sockets=[sock])
    finally:
        parent_task.cancel()
        shutdown_task.cancel()
        await asyncio.gather(parent_task, shutdown_task, return_exceptions=True)
        if previous_ready_file is None:
            os.environ.pop("AIVS_READY_FILE", None)
        else:
            os.environ["AIVS_READY_FILE"] = previous_ready_file
        if previous_bound_port is None:
            os.environ.pop("AIVS_BOUND_PORT", None)
        else:
            os.environ["AIVS_BOUND_PORT"] = previous_bound_port
        sock.close()


def main() -> None:
    args = parser().parse_args()
    try:
        admin_token_from_environment()
        settings = Settings.from_args(args)
        asyncio.run(run(settings))
    except KeyboardInterrupt:
        return
    except Exception as exc:
        print(f"Core startup failed: {exc}", file=sys.stderr, flush=True)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
