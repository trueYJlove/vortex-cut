from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    Any = bindings['Any']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DerivedMediaRequest = bindings['DerivedMediaRequest']
    DestinationGrantRenameRequest = bindings['DestinationGrantRenameRequest']
    DestinationGrantRequest = bindings['DestinationGrantRequest']
    DirectoryGrantRequest = bindings['DirectoryGrantRequest']
    DomainError = bindings['DomainError']
    EditorLoadLeaseRequest = bindings['EditorLoadLeaseRequest']
    FileGrantRequest = bindings['FileGrantRequest']
    FilmstripMediaRequest = bindings['FilmstripMediaRequest']
    ImageProviderSecretRequest = bindings['ImageProviderSecretRequest']
    PROTOCOL_VERSION = bindings['PROTOCOL_VERSION']
    Path = bindings['Path']
    PcmChunkError = bindings['PcmChunkError']
    PcmChunkMediaRequest = bindings['PcmChunkMediaRequest']
    PreviewSourceMediaRequest = bindings['PreviewSourceMediaRequest']
    ProviderError = bindings['ProviderError']
    ProviderSecretRequest = bindings['ProviderSecretRequest']
    SessionResponse = bindings['SessionResponse']
    UTC = bindings['UTC']
    WebSocket = bindings['WebSocket']
    WebSocketDisconnect = bindings['WebSocketDisconnect']
    __version__ = bindings['__version__']
    _domain = bindings['_domain']
    _error = bindings['_error']
    _preview_source_asset_row = bindings['_preview_source_asset_row']
    asyncio = bindings['asyncio']
    datetime = bindings['datetime']
    json_loads = bindings['json_loads']
    new_id = bindings['new_id']
    os = bindings['os']
    platform = bindings['platform']
    require_admin = bindings['require_admin']
    require_ui = bindings['require_ui']
    shutil = bindings['shutil']
    state = bindings['state']
    timedelta = bindings['timedelta']
    utc_now = bindings['utc_now']

    @router.get("/api/v1/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "protocol_version": PROTOCOL_VERSION,
            "build_version": __version__,
            "database": "ok",
            "scheduler": "ok",
        }

    @router.get("/api/v1/internal/health")
    async def internal_health(_: CoreState = Depends(require_admin)) -> dict[str, Any]:
        return {"status": "ok", "protocol_version": PROTOCOL_VERSION, "build_version": __version__}

    @router.post("/api/v1/internal/sessions", response_model=SessionResponse)
    async def create_session(_: CoreState = Depends(require_admin)) -> SessionResponse:
        return SessionResponse(
            token=state.auth.create_ui_token(),
            scopes=[
                "system:read",
                "media:probe",
                "projects:read",
                "projects:write",
                "assets:read",
                "assets:write",
                "jobs:write",
                "jobs:read",
            ],
        )

    @router.put("/api/v1/internal/provider-secrets/{provider_config_id}")
    async def set_provider_secret(
        provider_config_id: str,
        request: ProviderSecretRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        try:
            state.providers.get(provider_config_id)
            state.provider_secrets.set(provider_config_id, request.secret)
            return {"provider_config_id": provider_config_id, "credential_status": "configured"}
        except (DomainError, ProviderError) as exc:
            raise _error(exc.code, exc.message, 400) from exc

    @router.delete("/api/v1/internal/provider-secrets/{provider_config_id}", status_code=204)
    async def delete_provider_secret(
        provider_config_id: str, _: CoreState = Depends(require_admin)
    ) -> None:
        state.provider_secrets.delete(provider_config_id)

    @router.post("/api/v1/internal/file-grants")
    async def create_grant(
        request: FileGrantRequest, _: CoreState = Depends(require_admin)
    ) -> dict[str, Any]:
        path = Path(request.path).expanduser()
        try:
            path = path.resolve(strict=True)
        except OSError as exc:
            raise _error("MEDIA_NOT_FOUND", "媒体文件不存在", 400) from exc
        if not path.is_file():
            raise _error("MEDIA_UNSUPPORTED", "不支持的媒体格式", 400)
        stat = path.stat()
        expires_at = (
            (datetime.now(UTC) + timedelta(hours=1))
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z")
        )
        grant_id = f"grant_{new_id()}"
        state.grants[grant_id] = {
            "path": str(path),
            "display_name": path.name,
            "size_bytes": stat.st_size,
            "modified_at": datetime.fromtimestamp(stat.st_mtime, UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "modified_at_ns": stat.st_mtime_ns,
            "expires_at": expires_at,
        }
        return {
            "grant_id": grant_id,
            "display_name": path.name,
            "size_bytes": stat.st_size,
            "modified_at": state.grants[grant_id]["modified_at"],
            "expires_at": expires_at,
        }

    @router.get("/api/v1/internal/artifacts/{artifact_id}/resolve")
    async def resolve_artifact(
        artifact_id: str, _: CoreState = Depends(require_admin)
    ) -> dict[str, str]:
        try:
            return state.renders.resolve_artifact(artifact_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/internal/assets/{asset_id}/resolve")
    async def resolve_asset(asset_id: str, _: CoreState = Depends(require_admin)) -> dict[str, str]:
        try:
            # 异步入口：该端点被资产呈现扇出并发调用（每素材一次），同步全文件
            # 哈希会逐个堵死事件循环（100 素材时 accept 队列溢出，见 F04 复测）。
            return await state.projects.resolve_asset_path_async(asset_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/destination-grants")
    async def create_destination_grant(
        request: DestinationGrantRequest, _: CoreState = Depends(require_admin)
    ) -> dict[str, Any]:
        try:
            return state.destinations.create(request.path, request.overwrite_authorized)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/destination-grants/{grant_id}/rename")
    async def rename_destination_grant(
        grant_id: str,
        request: DestinationGrantRenameRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        try:
            return state.destinations.rename(grant_id, request.file_name)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/directory-grants")
    async def create_directory_grant(
        request: DirectoryGrantRequest, _: CoreState = Depends(require_admin)
    ) -> dict[str, Any]:
        try:
            return state.directory_grants.create(request.path)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/shutdown")
    async def shutdown(_: CoreState = Depends(require_admin)) -> dict[str, str]:
        state.shutdown_event.set()
        return {"status": "shutting_down"}

    @router.get("/api/v1/system/capabilities")
    async def capabilities(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        result = await state.encoders.capabilities()
        usage = shutil.disk_usage(state.settings.data_dir)
        return {
            "platform": platform.platform(),
            "cpu_count": os.cpu_count(),
            "free_bytes": usage.free,
            **result,
        }

    @router.post("/api/v1/internal/projects/{project_id}/derived-media/resolve")
    async def resolve_derived_media(
        project_id: str, request: DerivedMediaRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B10：Main 内部解析（admin 通道）；返回绝对路径供 Main 换票据——
        Renderer 永远拿不到 path，只有票据 media_url。"""
        try:
            return state.derived_media.resolve_internal(
                project_id, request.asset_id, request.kind, request.params)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/projects/{project_id}/assets/{asset_id}/preview-source/media")
    async def resolve_preview_source_media(
        project_id: str, asset_id: str, request: PreviewSourceMediaRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B11：Main 内部解析代理文件（admin 通道）——绝对路径供 Main 换
        restricted-media 票据；Renderer 永远拿不到 path。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            state.preview_source.proxy_params(request.profile_id)
            key = state.preview_source.proxy_cache_key(
                asset_row["fingerprint"], request.profile_id)
            entry = state.derived_cache.lookup(key)
            if entry is None:
                raise _error("DERIVED_NOT_FOUND", "代理条目不存在或未就绪", 404)
            state.derived_cache.add_reference(key, project_id, asset_id)
            from ..media.derived_cache import DerivedCacheError

            try:
                path = state.derived_cache.resolved_path(entry)
            except DerivedCacheError as exc:
                raise _domain(DomainError("DERIVED_CACHE_UNSAFE", exc.message)) from exc
            return {
                "cache_key": key,
                "status": "ready",
                "path": str(path),
                "size_bytes": entry.size_bytes,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/projects/{project_id}/assets/{asset_id}/filmstrip/media")
    async def resolve_asset_filmstrip_media(
        project_id: str, asset_id: str, request: FilmstripMediaRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """WP-P232：Main 内部解析 sprite 文件（admin 通道）——绝对路径供
        Main 换 restricted-media 票据；Renderer 永远拿不到 path。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            step_ms = state.filmstrips.nearest_step(request.step_ms)
            key = state.filmstrips.filmstrip_cache_key(asset_row["fingerprint"], step_ms)
            entry = state.derived_cache.lookup(key)
            if entry is None:
                raise _error("DERIVED_NOT_FOUND", "缩略图条目不存在或未就绪", 404)
            state.derived_cache.add_reference(key, project_id, asset_id)
            from ..media.derived_cache import DerivedCacheError

            try:
                path = state.derived_cache.resolved_path(entry)
            except DerivedCacheError as exc:
                raise _error("DERIVED_CACHE_UNSAFE", exc.message, 500)
            meta_path = path.parent / (path.stem + ".json")
            meta = json_loads(meta_path.read_text(encoding="utf-8")) if meta_path.is_file() else {}
            return {
                "cache_key": key,
                "kind": "filmstrip",
                "status": "ready",
                "path": str(path),
                "size_bytes": entry.size_bytes,
                "step_ms": step_ms,
                "cell_w": meta.get("cell_w") or 160,
                "cell_h": meta.get("cell_h") or 90,
                "count": meta.get("count") or 0,
                "duration_us": meta.get("duration_us") or 0,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/projects/{project_id}/assets/{asset_id}/waveform/media")
    async def resolve_asset_waveform_media(
        project_id: str, asset_id: str,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B14：Main 内部解析波形文件（admin 通道）——绝对路径供 Main 换
        restricted-media 票据；Renderer 永远拿不到 path。

        无请求体（params 由服务端算法常量唯一决定——不收 Renderer 参数）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            key = state.waveform.waveform_cache_key(asset_row["fingerprint"])
            entry = state.derived_cache.lookup(key)
            if entry is None:
                raise _error("DERIVED_NOT_FOUND", "波形条目不存在或未就绪", 404)
            state.derived_cache.add_reference(key, project_id, asset_id)
            from ..media.derived_cache import DerivedCacheError

            try:
                path = state.derived_cache.resolved_path(entry)
            except DerivedCacheError as exc:
                raise _domain(DomainError("DERIVED_CACHE_UNSAFE", exc.message)) from exc
            return {
                "cache_key": key,
                "status": "ready",
                "path": str(path),
                "size_bytes": entry.size_bytes,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/internal/projects/{project_id}/assets/{asset_id}/pcm-chunks/media")
    async def resolve_pcm_chunk_media(
        project_id: str, asset_id: str, request: PcmChunkMediaRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B15：Main 内部解析 PCM 块文件（admin 通道）——路径仅供 Main 换票据。

        start_sample 与 ensure 相同网格校验（Renderer 不能任意偏移——
        请求伪造的偏移无法命中任何条目）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            key = state.pcm_chunks.chunk_cache_key(
                asset_row["fingerprint"], request.start_sample)
            entry = state.derived_cache.lookup(key)
            if entry is None:
                raise _error("DERIVED_NOT_FOUND", "PCM 块不存在或未就绪", 404)
            state.derived_cache.add_reference(key, project_id, asset_id)
            from ..media.derived_cache import DerivedCacheError

            try:
                path = state.derived_cache.resolved_path(entry)
            except DerivedCacheError as exc:
                raise _domain(DomainError("DERIVED_CACHE_UNSAFE", exc.message)) from exc
            return {
                "cache_key": key,
                "status": "ready",
                "path": str(path),
                "size_bytes": entry.size_bytes,
            }
        except DomainError as exc:
            raise _domain(exc) from exc
        except PcmChunkError as exc:
            raise _domain(DomainError(exc.code, exc.message)) from exc

    @router.post("/api/v1/internal/editor-load-lease")
    async def editor_load_lease(
        request: EditorLoadLeaseRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B16b：编辑器负载心跳（Main 注入 window owner；TTL 3s）。

        mode ∈ playing/scrubbing/idle；无心跳/过期 = idle（Renderer 崩溃
        不永久饿死任务）。播放/拖动中：新的低优先级（≥4 级）重任务暂缓
        入队执行；已运行任务不受影响（不可抢占语义）。
        """
        import time as _time

        try:
            state.job_scheduler.lease.heartbeat(
                request.window_id, request.mode, _time.monotonic())
        except ValueError as exc:
            raise _error("LEASE_MODE_INVALID", str(exc), 400) from exc
        return {"status": "ok", "mode": request.mode, "ttl_s": 3.0}

    @router.get("/api/v1/internal/job-scheduler/stats")
    async def job_scheduler_stats(
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        """B16 调度器观测（admin 诊断：容量/持有/lease 快照）。"""
        return state.job_scheduler.snapshot()

    @router.put("/api/v1/internal/image-provider-configs/{provider_config_id}/secret")
    async def set_image_provider_secret(
        provider_config_id: str,
        request: ImageProviderSecretRequest,
        _: CoreState = Depends(require_admin),
    ) -> dict[str, Any]:
        try:
            return state.image_provider_configs.set_secret(provider_config_id, request.secret)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.delete("/api/v1/internal/image-provider-configs/{provider_config_id}/secret")
    async def delete_image_provider_secret(
        provider_config_id: str, _: CoreState = Depends(require_admin)
    ) -> dict[str, Any]:
        try:
            state.image_provider_configs.delete_secret(provider_config_id)
            return {
                "provider_config_id": provider_config_id,
                "credential_status": "missing",
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.websocket("/api/v1/events")
    async def events(socket: WebSocket) -> None:
        await socket.accept()
        try:
            message = await asyncio.wait_for(socket.receive_json(), timeout=3)
            if message.get("type") != "authenticate" or not state.auth.is_ui(message.get("token")):
                await socket.close(code=1008)
                return
            state.connections.add(socket)
            await socket.send_json(
                {
                    "event_id": new_id(),
                    "occurred_at": utc_now(),
                    "type": "system.ready",
                    "payload": {"protocol_version": PROTOCOL_VERSION},
                }
            )
            while True:
                await socket.receive_text()
        except (TimeoutError, WebSocketDisconnect):
            state.connections.discard(socket)
        except Exception:
            state.connections.discard(socket)
    return router
