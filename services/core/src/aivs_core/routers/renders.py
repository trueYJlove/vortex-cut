from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    Any = bindings['Any']
    CoreState = bindings['CoreState']
    Depends = bindings['Depends']
    DomainError = bindings['DomainError']
    ExportBatchCreateRequest = bindings['ExportBatchCreateRequest']
    ExportBatchRetryRequest = bindings['ExportBatchRetryRequest']
    ExportCreateRequest = bindings['ExportCreateRequest']
    PreviewCreateRequest = bindings['PreviewCreateRequest']
    ReframeExportBatchCreateRequest = bindings['ReframeExportBatchCreateRequest']
    ReframeExportBatchRetryRequest = bindings['ReframeExportBatchRetryRequest']
    ReframePreviewRequest = bindings['ReframePreviewRequest']
    RenditionPreviewRequest = bindings['RenditionPreviewRequest']
    _domain = bindings['_domain']
    _error = bindings['_error']
    require_ui = bindings['require_ui']
    state = bindings['state']

    @router.post("/api/v1/projects/{project_id}/previews")
    async def create_preview(
        project_id: str,
        request: PreviewCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return await state.renders.create_preview(
                project_id,
                request.timeline_revision_id,
                request.encoder_mode,
                request.output_ratio,
            )
        except DomainError as exc:
            raise _domain(exc) from exc
        except RuntimeError as exc:
            raise _error(str(exc).split(":", 1)[0], "无法创建权威预览", 409) from exc

    @router.get("/api/v1/projects/{project_id}/previews")
    async def list_previews(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.renders.list_previews(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/preview-ir")
    async def get_preview_ir(
        project_id: str,
        timeline_revision_id: str | None = None,
        output_ratio: str = "169",
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        if output_ratio not in {"169", "916", "11", "43", "34"}:
            raise _error("PREVIEW_IR_RATIO_UNSUPPORTED", "合成预览画布比例不合法", 400)
        try:
            return await state.render_coordinator.preview_ir(project_id, timeline_revision_id, output_ratio)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/preview-ir-v2/manifest")
    async def get_preview_ir_v2_manifest(
        project_id: str,
        timeline_revision_id: str | None = None,
        output_ratio: str = "169",
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """C20 manifest：非帧字段显式 DTO（canvas/inputs/segments/captions 等）。

        与 v1 同鉴权（UI token）；manifest_id 绑定 revision/输出规格。"""
        if output_ratio not in {"169", "916", "11", "43", "34"}:
            raise _error("PREVIEW_IR_RATIO_UNSUPPORTED", "合成预览画布比例不合法", 400)
        try:
            return await state.render_coordinator.preview_ir_manifest(
                project_id, timeline_revision_id, output_ratio)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/preview-ir-v2/window")
    async def get_preview_ir_v2_window(
        project_id: str,
        start_frame: int,
        frame_count: int,
        timeline_revision_id: str | None = None,
        output_ratio: str = "169",
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """C20 窗口帧表：[start_frame, start_frame+frame_count) 的 v1 同语义帧。

        frame_count 1..300（计划硬上限）；越界/非法 400（PREVIEW_IR_WINDOW_INVALID）。
        同 revision 的窗口请求走服务端缓存切片（manifest 与窗口同源投影）。"""
        from ..rendering.ir_window import MAX_WINDOW_FRAMES

        if output_ratio not in {"169", "916", "11", "43", "34"}:
            raise _error("PREVIEW_IR_RATIO_UNSUPPORTED", "合成预览画布比例不合法", 400)
        if start_frame < 0 or frame_count < 1 or frame_count > MAX_WINDOW_FRAMES:
            raise _error(
                "PREVIEW_IR_WINDOW_INVALID",
                f"窗口参数不合法（frame_count 1..{MAX_WINDOW_FRAMES}，start_frame >= 0）", 400)
        try:
            return await state.render_coordinator.preview_ir_window(
                project_id, timeline_revision_id, output_ratio, start_frame, frame_count)
        except DomainError as exc:
            raise _domain(exc) from exc
        except ValueError as exc:
            raise _error("PREVIEW_IR_WINDOW_INVALID", str(exc), 400) from exc

    @router.get("/api/v1/platform-presets")
    async def list_platform_presets(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return {"items": state.rendition_presets.platform_dto()}

    @router.get("/api/v1/rendition-presets")
    async def list_rendition_presets(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return {"items": state.rendition_presets.rendition_dto()}

    @router.post("/api/v1/projects/{project_id}/rendition-previews")
    async def create_rendition_preview(
        project_id: str, request: RenditionPreviewRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            snapshot = state.rendition_snapshots.create_or_reuse(
                project_id,
                request.timeline_revision_id,
                request.platform_preset_id,
                request.rendition_preset_id,
                request.layout_policy,
            )
            return await state.renders.create_rendition_preview(
                project_id,
                request.timeline_revision_id,
                snapshot["rendition_snapshot_id"],
                request.encoder_mode,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/rendition-previews")
    async def list_rendition_previews(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.renders.list_rendition_previews(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/rendition-reframe-previews")
    async def create_rendition_reframe_preview(
        project_id: str,
        request: ReframePreviewRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            snapshot = state.rendition_reframe_snapshots.create_or_reuse(
                project_id,
                request.base_rendition_snapshot_id,
                [item.model_dump() for item in request.adjustments],
            )
            return await state.renders.create_reframe_preview(
                project_id,
                snapshot["timeline_revision_id"],
                snapshot["rendition_reframe_snapshot_id"],
                request.encoder_mode,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/rendition-reframe-previews")
    async def list_rendition_reframe_previews(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.renders.list_reframe_previews(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/reframe-export-batches")
    async def create_reframe_export_batch(
        project_id: str,
        request: ReframeExportBatchCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return await state.reframe_export_batches.create(
                project_id,
                request.directory_grant_id,
                [item.model_dump(exclude_none=True) for item in request.items],
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/reframe-export-batches")
    async def list_reframe_export_batches(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.reframe_export_batches.list(project_id)
            if not 1 <= limit <= 100 or (
                cursor is not None and (not cursor.isdigit() or int(cursor) < 0)
            ):
                raise DomainError("REFRAME_BATCH_INVALID", "分页参数不合法")
            offset = int(cursor or 0)
            page = items[offset : offset + limit]
            return {
                "items": page,
                "next_cursor": str(offset + len(page)) if len(page) == limit else None,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/reframe-export-batches/{batch_id}")
    async def get_reframe_export_batch(
        batch_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.reframe_export_batches.get(batch_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/reframe-export-batches/{batch_id}/cancel")
    async def cancel_reframe_export_batch(
        batch_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.reframe_export_batches.cancel(batch_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/reframe-export-batches/{batch_id}/retry")
    async def retry_reframe_export_batch(
        batch_id: str,
        request: ReframeExportBatchRetryRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return await state.reframe_export_batches.retry(
                batch_id,
                request.directory_grant_id,
                request.reframe_export_batch_item_ids,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/export-batches")
    async def create_export_batch(
        project_id: str, request: ExportBatchCreateRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.export_batches.create(
                project_id, request.timeline_revision_id, request.directory_grant_id, request.items
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/export-batches")
    async def list_export_batches(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items = state.export_batches.list(project_id)
            if not 1 <= limit <= 100 or (
                cursor is not None and (not cursor.isdigit() or int(cursor) < 0)
            ):
                raise DomainError("EXPORT_BATCH_INVALID", "分页参数不合法")
            offset = int(cursor or 0)
            page = items[offset : offset + limit]
            return {
                "items": page,
                "next_cursor": str(offset + len(page)) if len(page) == limit else None,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/export-batches/{batch_id}")
    async def get_export_batch(batch_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return state.export_batches.get(batch_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/export-batches/{batch_id}/cancel")
    async def cancel_export_batch(
        batch_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.export_batches.cancel(batch_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/export-batches/{batch_id}/retry")
    async def retry_export_batch(
        batch_id: str, request: ExportBatchRetryRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.export_batches.retry(
                batch_id, request.directory_grant_id, request.export_batch_item_ids
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/exports")
    async def create_export(
        project_id: str,
        request: ExportCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return await state.renders.create_export(
                project_id,
                request.timeline_revision_id,
                request.destination_grant_id,
                request.encoder_mode,
                request.output_ratio,
                quality=request.quality,
                resolution=request.resolution,
                frame_rate=request.frame_rate,
            )
        except DomainError as exc:
            raise _domain(exc) from exc
        except RuntimeError as exc:
            raise _error(str(exc).split(":", 1)[0], "无法创建最终导出", 409) from exc

    @router.get("/api/v1/projects/{project_id}/exports")
    async def list_exports(
        project_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.renders.list_exports(project_id, limit, cursor)
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.delete("/api/v1/projects/{project_id}/exports/{export_record_id}", status_code=204)
    async def delete_export_record(
        project_id: str, export_record_id: str, _: CoreState = Depends(require_ui)
    ) -> None:
        """移除一条文件已缺失的导出记录（文件在系统层被删后的列表清理）。

        记录不存在或归属项目不符均 404（不区分，避免越权探测）。"""
        try:
            dto = state.renders.export_dto(export_record_id)
            if dto["project_id"] != project_id:
                raise DomainError("EXPORT_NOT_FOUND", "导出记录不存在")
            state.renders.remove_export_record(export_record_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/render-artifacts/{artifact_id}")
    async def get_render_artifact(
        artifact_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return state.renders.artifact_dto(artifact_id)
        except DomainError as exc:
            raise _domain(exc) from exc
    return router
