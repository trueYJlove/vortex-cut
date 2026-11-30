from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    Any = bindings['Any']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DomainError = bindings['DomainError']
    ShotRequirementTimelineAssemblyApplyRequest = bindings['ShotRequirementTimelineAssemblyApplyRequest']
    ShotRequirementTimelineAssemblyPrepareRequest = bindings['ShotRequirementTimelineAssemblyPrepareRequest']
    ShotRequirementTimelineBatchAssemblyApplyRequest = bindings['ShotRequirementTimelineBatchAssemblyApplyRequest']
    ShotRequirementTimelineBatchAssemblyPrepareRequest = bindings['ShotRequirementTimelineBatchAssemblyPrepareRequest']
    TimelineCreateRequest = bindings['TimelineCreateRequest']
    TimelineDraftRequest = bindings['TimelineDraftRequest']
    TimelineNavigationRequest = bindings['TimelineNavigationRequest']
    TimelinePatchRequest = bindings['TimelinePatchRequest']
    TimelineRevisionDiffRequest = bindings['TimelineRevisionDiffRequest']
    _domain = bindings['_domain']
    require_ui = bindings['require_ui']
    state = bindings['state']
    with_current_preview = bindings['with_current_preview']

    @router.post("/api/v1/projects/{project_id}/timeline/revision-diffs")
    async def compare_timeline_revisions(
        project_id: str,
        request: TimelineRevisionDiffRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.timelines.compare_revisions(
                project_id, request.base_revision_id, request.target_revision_id
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timelines", status_code=201)
    async def create_timeline(
        project_id: str,
        request: TimelineCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return with_current_preview(state.timelines.create(project_id, request.model_dump()))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/timeline")
    async def get_timeline(project_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return with_current_preview(state.timelines.get_state(project_id))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline/patches")
    async def patch_timeline(
        project_id: str,
        request: TimelinePatchRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return with_current_preview(state.timelines.patch(project_id, request.model_dump()))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline/undo")
    async def undo_timeline(
        project_id: str,
        request: TimelineNavigationRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return with_current_preview(state.timelines.undo(project_id, request.base_revision_id))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/timeline/redo")
    async def redo_timeline(
        project_id: str,
        request: TimelineNavigationRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return with_current_preview(state.timelines.redo(project_id, request.base_revision_id))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.put("/api/v1/projects/{project_id}/timeline/draft")
    async def save_timeline_draft(
        project_id: str,
        request: TimelineDraftRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.timelines.save_draft(project_id, request.model_dump())
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.delete("/api/v1/projects/{project_id}/timeline/draft", status_code=204)
    async def delete_timeline_draft(project_id: str, _: CoreState = Depends(require_ui)) -> None:
        try:
            state.timelines.delete_draft(project_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/timeline/revisions")
    async def list_timeline_revisions(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.timelines.list_revisions(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/timeline-revisions/{revision_id}")
    async def get_timeline_revision(
        revision_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.timelines.get_revision(revision_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/timeline-assemblies/prepare"
    )
    async def prepare_shot_requirement_timeline_assembly(
        project_id: str,
        requirement_id: str,
        request: ShotRequirementTimelineAssemblyPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_assembly.prepare(
                project_id, requirement_id, request.model_dump()
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/timeline-assemblies"
    )
    async def apply_shot_requirement_timeline_assembly(
        project_id: str,
        requirement_id: str,
        request: ShotRequirementTimelineAssemblyApplyRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_assembly.apply(
                project_id, requirement_id, request.model_dump()
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-requirement-timeline-assembly-previews/{preview_id}")
    async def get_shot_requirement_timeline_assembly_preview(
        preview_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_assembly.get_preview(preview_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-requirement-timeline-assemblies/{assembly_id}")
    async def get_shot_requirement_timeline_assembly(
        assembly_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_assembly.get_assembly(assembly_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/shot-requirements/{requirement_id}/timeline-assemblies")
    async def list_shot_requirement_timeline_assemblies(
        project_id: str,
        requirement_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirement_timeline_assembly.list(
                project_id, requirement_id, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirement-timeline-batch-assemblies/prepare"
    )
    async def prepare_shot_requirement_timeline_batch_assembly(
        project_id: str,
        request: ShotRequirementTimelineBatchAssemblyPrepareRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_batch_assembly.prepare(
                project_id, request.model_dump()
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post(
        "/api/v1/projects/{project_id}/shot-requirement-timeline-batch-assemblies"
    )
    async def apply_shot_requirement_timeline_batch_assembly(
        project_id: str,
        request: ShotRequirementTimelineBatchAssemblyApplyRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_batch_assembly.apply(
                project_id, request.model_dump()
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-requirement-timeline-batch-assembly-previews/{preview_id}")
    async def get_shot_requirement_timeline_batch_assembly_preview(
        preview_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_batch_assembly.get_preview(preview_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-requirement-timeline-batch-assemblies/{batch_id}")
    async def get_shot_requirement_timeline_batch_assembly(
        batch_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.shot_requirement_timeline_batch_assembly.get_batch(batch_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/shot-requirement-timeline-batch-assemblies")
    async def list_shot_requirement_timeline_batch_assemblies(
        project_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirement_timeline_batch_assembly.list(
                project_id, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/shot-requirement-timeline-batch-assemblies/{batch_id}/items")
    async def list_shot_requirement_timeline_batch_assembly_items(
        batch_id: str,
        limit: int = 20,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.shot_requirement_timeline_batch_assembly.list_items(
                batch_id, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc
    return router
