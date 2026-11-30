from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    Any = bindings['Any']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DomainError = bindings['DomainError']
    ModelDownloadRequest = bindings['ModelDownloadRequest']
    ModelError = bindings['ModelError']
    ProviderCreateRequest = bindings['ProviderCreateRequest']
    ProviderError = bindings['ProviderError']
    ProviderPatchRequest = bindings['ProviderPatchRequest']
    _domain = bindings['_domain']
    _error = bindings['_error']
    _model_error = bindings['_model_error']
    provider_public = bindings['provider_public']
    require_ui = bindings['require_ui']
    state = bindings['state']

    @router.get("/api/v1/providers")
    async def list_providers(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return {"items": [provider_public(item) for item in state.providers.list()]}

    @router.post("/api/v1/providers")
    async def create_provider(
        request: ProviderCreateRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            provider = state.providers.create(request.model_dump())
            return provider_public(provider)
        except (DomainError, ProviderError) as exc:
            raise _error(exc.code, exc.message, 400) from exc

    @router.patch("/api/v1/providers/{provider_config_id}")
    async def patch_provider(
        provider_config_id: str, request: ProviderPatchRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            provider = state.providers.patch(
                provider_config_id, {k: v for k, v in request.model_dump().items() if v is not None}
            )
            return provider_public(provider)
        except (DomainError, ProviderError) as exc:
            raise (
                _domain(exc) if isinstance(exc, DomainError) else _error(exc.code, exc.message, 400)
            )

    @router.delete("/api/v1/providers/{provider_config_id}", status_code=204)
    async def delete_provider(
        provider_config_id: str, _: CoreState = Depends(require_ui)
    ) -> None:
        """删除 Provider 配置（P67：废弃条目此前只能删密钥、条目永留下拉）。

        被外发/生成历史引用时拒绝（PROVIDER_IN_USE）——审计链不可静默断链；
        此时出路是删除密钥并停用。"""
        try:
            state.providers.delete(provider_config_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/providers/{provider_config_id}/test")
    async def test_provider(
        provider_config_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.planning.test_provider(provider_config_id)
        except (DomainError, ProviderError) as exc:
            raise (
                _domain(exc) if isinstance(exc, DomainError) else _error(exc.code, exc.message, 503)
            )

    @router.post("/api/v1/providers/{provider_id}/vision-capability")
    async def post_vision_capability(
        provider_id: str, project_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """vision 能力探测（S3）。**这是唯一会发网络的探测端点**。

        必须带 `project_id`：探测走 prepare→create→claim 三段式（I-1 / 评审 #4），
        而 `keyframe_egress_previews.project_id` 是 NOT NULL 外键——没有项目就
        没有预览行，也就没有可消费的 consent。设计门 §5.1 只冻结了路径与
        「必须先 prepare→create→claim」，未规定 project 如何传入；此处取
        query 参数，并在报告里标注这一处对门的下沉细节。
        """
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        try:
            return await state.vision_probe.probe(project_id, provider_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/models")
    async def list_models(
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        if (
            limit < 1
            or limit > 100
            or (cursor is not None and (not cursor.isdigit() or int(cursor) < 0))
        ):
            raise _error("CONFLICT", "操作冲突，请刷新后重试", 400)
        items = state.model_manager.list_details()
        offset = int(cursor or 0)
        page = items[offset : offset + limit]
        return {
            "items": [
                {
                    key: value
                    for key, value in item.items()
                    if key not in {"runtime_requirements", "files", "available_disk_bytes"}
                }
                for item in page
            ],
            "next_cursor": str(offset + len(page)) if len(page) == limit else None,
        }

    @router.get("/api/v1/models/{model_id}")
    async def get_model(model_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.model_manager.detail(model_id)
        except ModelError as exc:
            raise _model_error(exc) from exc

    @router.post("/api/v1/models/{model_id}/download")
    async def download_model(
        model_id: str,
        request: ModelDownloadRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            manifest = state.model_registry.get(model_id)
            if manifest.license.acceptance_required and not request.license_acceptance:
                raise ModelError("MODEL_LICENSE_REQUIRED", "需要确认模型许可证后才能下载")
            existing = state.jobs.latest_model_download(model_id, manifest.revision)
            if existing and existing["status"] in {"queued", "running", "cancelling"}:
                return {"model": state.model_manager.detail(model_id), "job": existing}
            state.model_manager.queue(manifest)
            job = state.jobs.create_model_download(model_id, manifest.revision)
            return {"model": state.model_manager.detail(model_id), "job": job}
        except ModelError as exc:
            raise _model_error(exc) from exc

    @router.get("/api/v1/models/{model_id}/download")
    async def model_download_status(
        model_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            manifest = state.model_registry.get(model_id)
            return {
                "model": state.model_manager.detail(model_id),
                "job": state.jobs.latest_model_download(model_id, manifest.revision),
            }
        except ModelError as exc:
            raise _model_error(exc) from exc

    @router.post("/api/v1/models/{model_id}/cancel")
    async def cancel_model(model_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            manifest = state.model_registry.get(model_id)
            job = state.jobs.latest_model_download(model_id, manifest.revision)
            if not job:
                raise ModelError("CONFLICT", "操作冲突，请刷新后重试")
            cancelled = await state.jobs.cancel(job["job_id"])
            return {"model": state.model_manager.detail(model_id), "job": cancelled}
        except ModelError as exc:
            raise _model_error(exc) from exc
    return router
