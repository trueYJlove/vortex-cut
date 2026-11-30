from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    Any = bindings['Any']
    BriefPutRequest = bindings['BriefPutRequest']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DerivedMediaRequest = bindings['DerivedMediaRequest']
    DomainError = bindings['DomainError']
    ImageProviderConfigCreateRequest = bindings['ImageProviderConfigCreateRequest']
    MediaGenerationCreateRequest = bindings['MediaGenerationCreateRequest']
    MediaGenerationEmptyRequest = bindings['MediaGenerationEmptyRequest']
    MediaGenerationPrepareRequest = bindings['MediaGenerationPrepareRequest']
    ProjectCreateRequest = bindings['ProjectCreateRequest']
    ProjectPatchRequest = bindings['ProjectPatchRequest']
    ProviderImageGenerationCreateRequest = bindings['ProviderImageGenerationCreateRequest']
    ProviderImageGenerationEmptyRequest = bindings['ProviderImageGenerationEmptyRequest']
    ProviderImageGenerationPrepareRequest = bindings['ProviderImageGenerationPrepareRequest']
    ProviderImageGenerationRetryPrepareRequest = bindings['ProviderImageGenerationRetryPrepareRequest']
    ProviderImageGenerationRetryRequest = bindings['ProviderImageGenerationRetryRequest']
    ShotListConfirmRequest = bindings['ShotListConfirmRequest']
    ShotListRevisionCreateRequest = bindings['ShotListRevisionCreateRequest']
    ShotRequirementImageAdoptRequest = bindings['ShotRequirementImageAdoptRequest']
    ShotRequirementImageFulfillmentCreateRequest = bindings['ShotRequirementImageFulfillmentCreateRequest']
    ShotRequirementImageFulfillmentPrepareRequest = bindings['ShotRequirementImageFulfillmentPrepareRequest']
    _domain = bindings['_domain']
    _error = bindings['_error']
    require_ui = bindings['require_ui']
    state = bindings['state']

    @router.get("/api/v1/projects/{project_id}/brief")
    async def get_brief(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.planning.get_brief(project_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.put("/api/v1/projects/{project_id}/brief")
    async def put_brief(
        project_id: str, request: BriefPutRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.planning.put_brief(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects", status_code=201)
    async def create_project(
        request: ProjectCreateRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.projects.create_project(request.name, request.root_dir_name, request.canvas)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects")
    async def list_projects(
        status: str | None = None,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.projects.list_projects(status, limit, cursor)
        except DomainError as exc:
            raise _domain(exc) from exc
        return {"items": items, "next_cursor": next_cursor}

    @router.get("/api/v1/projects/{project_id}")
    async def get_project(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        result = state.projects.get_project(project_id)
        if not result:
            raise _error("PROJECT_NOT_FOUND", "项目不存在", 404)
        return result

    @router.patch("/api/v1/projects/{project_id}")
    async def rename_project(
        project_id: str, request: ProjectPatchRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        if request.name is None:
            raise _error("VALIDATION_ERROR", "请求参数不合法", 400)
        try:
            return state.projects.rename_project(project_id, request.name)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/archive")
    async def archive_project(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.projects.archive_project(project_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/reopen")
    async def reopen_project(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.projects.reopen_project(project_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/derived-media/lookup")
    async def lookup_derived_media(
        project_id: str, request: DerivedMediaRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B10：派生条目状态查询（Renderer 可见，无路径字段）。"""
        try:
            return state.derived_media.lookup(
                project_id, request.asset_id, request.kind, request.params)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/derived-media/stats")
    async def derived_media_stats(
        project_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B10：派生缓存用量统计（预算可见性；无素材路径）。"""
        project = state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        if project["status"] == "archived":
            raise _error("PROJECT_ARCHIVED", "项目已归档", 409)
        return state.derived_media.stats()

    @router.get("/api/v1/projects/{project_id}/shot-list")
    async def get_shot_list(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.shot_requirements.get_state(project_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/shot-list/revisions")
    async def list_shot_list_revisions(
        project_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirements.list_revisions(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-list-revisions/{revision_id}")
    async def get_shot_list_revision(
        revision_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirements.get_revision(revision_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/shot-list/revisions")
    async def create_shot_list_revision(
        project_id: str,
        request: ShotListRevisionCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirements.create_revision(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/shot-list/confirm")
    async def confirm_shot_list_revision(
        project_id: str,
        request: ShotListConfirmRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirements.confirm(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment")
    async def get_shot_requirement_image_fulfillment(
        project_id: str, requirement_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_image_fulfillment.get(project_id, requirement_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment/links"
    )
    async def list_shot_requirement_image_fulfillment_links(
        project_id: str,
        requirement_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirement_image_fulfillment.list_links(
                project_id, requirement_id, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment/adoptions"
    )
    async def list_shot_requirement_image_fulfillment_adoptions(
        project_id: str,
        requirement_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirement_image_fulfillment.list_adoptions(
                project_id, requirement_id, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment/prepare"
    )
    async def prepare_shot_requirement_image_fulfillment(
        project_id: str,
        requirement_id: str,
        request: ShotRequirementImageFulfillmentPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_image_fulfillment.prepare(
                project_id,
                requirement_id,
                request.expected_confirmed_revision_id,
                request.provider_config_id,
                request.prompt,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment/create"
    )
    async def create_shot_requirement_image_fulfillment(
        project_id: str,
        requirement_id: str,
        request: ShotRequirementImageFulfillmentCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_image_fulfillment.create(
                project_id,
                requirement_id,
                request.preview_id,
                request.fulfillment_payload_sha256,
                request.expected_confirmed_revision_id,
                request.confirmed,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/image-fulfillment/adopt"
    )
    async def adopt_shot_requirement_image_fulfillment(
        project_id: str,
        requirement_id: str,
        request: ShotRequirementImageAdoptRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_image_fulfillment.adopt(
                project_id, requirement_id, request.model_dump()
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/image-provider-configs")
    async def list_image_provider_configs(
        project_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return {"items": state.image_provider_configs.list(project_id)}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/image-provider-configs")
    async def create_image_provider_config(
        project_id: str,
        request: ImageProviderConfigCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.image_provider_configs.create(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/provider-image-generations/prepare")
    async def prepare_provider_image_generation(
        project_id: str,
        request: ProviderImageGenerationPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.prepare(
                project_id, request.provider_config_id, request.prompt, request.size
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/provider-image-generations")
    async def create_provider_image_generation(
        project_id: str,
        request: ProviderImageGenerationCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.create(
                project_id, request.preview_id, request.payload_sha256, request.confirmed
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/provider-image-generations")
    async def list_provider_image_generations(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.provider_image_generation.list(project_id, limit, cursor)
            offset = int(cursor or 0)
        except (DomainError, ValueError) as exc:
            if isinstance(exc, DomainError):
                raise _domain(exc) from exc
            raise _error("GENERATION_REQUEST_INVALID", "分页参数无效", 400) from exc
        next_cursor = str(offset + len(items)) if len(items) == limit else None
        return {"items": items, "next_cursor": next_cursor}

    @router.get("/api/v1/provider-image-generations/{request_id}")
    async def get_provider_image_generation(
        request_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.get(request_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/provider-image-generations/{request_id}/tasks")
    async def list_provider_image_generation_tasks(
        request_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.provider_image_generation.list_tasks(request_id, limit, cursor)
            offset = int(cursor or 0)
        except (DomainError, ValueError) as exc:
            if isinstance(exc, DomainError):
                raise _domain(exc) from exc
            raise _error("GENERATION_REQUEST_INVALID", "分页参数无效", 400) from exc
        next_cursor = str(offset + len(items)) if len(items) == limit else None
        return {"items": items, "next_cursor": next_cursor}

    @router.post("/api/v1/provider-image-generation-tasks/{task_id}/retry/prepare")
    async def prepare_provider_image_generation_retry(
        task_id: str,
        request: ProviderImageGenerationRetryPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.prepare_retry(task_id, request.prompt)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/provider-image-generation-tasks/{task_id}/retry")
    async def retry_provider_image_generation(
        task_id: str,
        request: ProviderImageGenerationRetryRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.retry(
                task_id, request.preview_id, request.payload_sha256, request.confirmed
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/provider-image-generation-tasks/{task_id}/cancel")
    async def cancel_provider_image_generation(
        task_id: str,
        _: ProviderImageGenerationEmptyRequest,
        __: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.provider_image_generation.cancel(task_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/media-generation-requests/prepare")
    async def prepare_media_generation_request(
        project_id: str,
        request: MediaGenerationPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.media_generation.prepare(
                project_id,
                request.generation_kind,
                request.prompt,
                request.input_refs,
                request.parameters,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/media-generation-requests")
    async def create_media_generation_request(
        project_id: str,
        request: MediaGenerationCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.media_generation.create(
                project_id,
                request.generation_kind,
                request.prompt,
                request.input_refs,
                request.parameters,
                request.request_sha256,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/media-generation-requests")
    async def list_media_generation_requests(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.media_generation.list(project_id, limit, cursor)
        except DomainError as exc:
            raise _domain(exc) from exc
        next_cursor = str(int(cursor or 0) + len(items)) if len(items) == limit else None
        return {"items": items, "next_cursor": next_cursor}

    @router.get("/api/v1/media-generation-requests/{request_id}")
    async def get_media_generation_request(
        request_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.media_generation.get(request_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/media-generation-requests/{request_id}/tasks")
    async def list_media_generation_tasks(
        request_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.media_generation.list_tasks(request_id, limit, cursor)
        except DomainError as exc:
            raise _domain(exc) from exc
        next_cursor = str(int(cursor or 0) + len(items)) if len(items) == limit else None
        return {"items": items, "next_cursor": next_cursor}

    @router.post("/api/v1/media-generation-tasks/{task_id}/retry")
    async def retry_media_generation_task(
        task_id: str,
        _: MediaGenerationEmptyRequest,
        __: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.media_generation.retry(task_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/media-generation-tasks/{task_id}/cancel")
    async def cancel_media_generation_task(
        task_id: str,
        _: MediaGenerationEmptyRequest,
        __: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.media_generation.cancel(task_id)
        except DomainError as exc:
            raise _domain(exc) from exc
    return router
