from typing import Any

from fastapi import APIRouter, Depends

from ..schemas import (
    JobRequest,
    PreviewSourceRequest,
    TranscriptionRequest,
    VerticalRequest,
)


def build_router(bindings: dict[str, Any]) -> APIRouter:
    from ..app import CoreState

    router = APIRouter()
    DomainError = bindings['DomainError']
    ModelError = bindings['ModelError']
    TranscriptionError = bindings['TranscriptionError']
    _domain = bindings['_domain']
    _error = bindings['_error']
    _model_error = bindings['_model_error']
    _preview_source_asset_row = bindings['_preview_source_asset_row']
    _transcription_error = bindings['_transcription_error']
    create_job = bindings['create_job']
    require_ui = bindings['require_ui']
    state = bindings['state']

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/preview-source/jobs")
    async def create_preview_source_job(
        project_id: str, asset_id: str, request: PreviewSourceRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B11：显式登记代理生成作业（全源转码；作业状态经既有 jobs 查询流）。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            profile = request.profile_id or state.preview_source.describe(
                asset_row, "auto")["profile_id"]
            state.preview_source.proxy_params(profile)
            key = state.preview_source.proxy_cache_key(asset_row["fingerprint"], profile)
            entry = state.derived_cache.generation_entry(project_id, asset_id, "proxy", key)
            busy = {"ready", "building", "queued"}
            if entry.get("status") in busy:
                return {"job_id": None, "cache_key": key, "status": entry["status"]}
            resolved_path = await state.projects.resolve_asset_path_async(asset_id)
            _preview_source_asset_row(state, project_id, asset_id)
            entry = state.derived_cache.generation_entry(project_id, asset_id, "proxy", key)
            if entry.get("status") in busy:
                return {"job_id": None, "cache_key": key, "status": entry["status"]}
            job_id = state.preview_source.create_proxy_job(
                project_id, asset_row, profile, resolved_path["path"],
                request.encoder_mode,
            )
            return {
                "job_id": job_id,
                "cache_key": state.preview_source.proxy_cache_key(
                    asset_row["fingerprint"], profile),
                "status": "queued",
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/assets/{asset_id}/transcription")
    async def create_transcription(
        asset_id: str,
        request: TranscriptionRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            manifest = state.model_registry.get(request.model_id)
            if manifest.license.acceptance_required and not request.license_acceptance:
                raise ModelError("MODEL_LICENSE_REQUIRED", "需要确认模型许可证后才能下载")
            if request.language != "auto" and request.language not in manifest.supported_languages:
                raise TranscriptionError("TRANSCRIPTION_UNSUPPORTED_LANGUAGE", "不支持的转录语言")
            if request.word_timestamps and not manifest.supports_word_timestamps:
                raise TranscriptionError("TRANSCRIPTION_NOT_READY", "转录结果尚未就绪")
            model_detail = state.model_manager.detail(request.model_id)
            if model_detail["status"] != "ready":
                raise ModelError("MODEL_NOT_INSTALLED", "模型尚未安装")
            asset, audio_uri, fingerprint = state.projects.current_source(asset_id)
            if not audio_uri or not fingerprint:
                raise TranscriptionError(
                    "TRANSCRIPTION_INPUT_CHANGED", "素材指纹已变化，转录结果失效"
                )
            if asset["fingerprint"] != fingerprint or asset["availability"] != "available":
                raise TranscriptionError(
                    "TRANSCRIPTION_INPUT_CHANGED", "素材指纹已变化，转录结果失效"
                )
            existing = state.transcripts.find_ready(
                asset_id,
                fingerprint,
                request.model_id,
                manifest.revision,
                request.word_timestamps,
            )
            if existing:
                latest = state.jobs.latest_transcription(
                    asset_id, fingerprint, request.model_id, manifest.revision
                )
                if latest is None:
                    latest = state.jobs.create_completed_transcription(
                        asset_id,
                        request.model_id,
                        manifest.revision,
                        fingerprint,
                        audio_uri,
                        request.language,
                        request.word_timestamps,
                        asset["project_id"],
                        existing["transcript_id"],
                    )
                return {"job": latest, "transcript": existing}
            job = state.jobs.create_transcription(
                asset_id,
                request.model_id,
                manifest.revision,
                fingerprint,
                audio_uri,
                request.language,
                request.word_timestamps,
                asset["project_id"],
            )
            return {"job": job, "transcript": None}
        except ModelError as exc:
            model = (
                state.model_manager.detail(request.model_id)
                if exc.code == "MODEL_NOT_INSTALLED"
                else None
            )
            raise _model_error(exc, model) from exc
        except (DomainError, TranscriptionError) as exc:
            if isinstance(exc, DomainError):
                raise _transcription_error(TranscriptionError(exc.code, exc.message)) from exc
            raise _transcription_error(exc) from exc

    @router.get("/api/v1/assets/{asset_id}/transcription")
    async def list_transcriptions(
        asset_id: str,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        if limit < 1 or limit > 100:
            raise _error("CONFLICT", "操作冲突，请刷新后重试", 400)
        try:
            asset_dto, source_uri, fingerprint = state.projects.current_source(asset_id)
            items, next_cursor = state.transcripts.list_for_asset(
                asset_id, fingerprint, limit, cursor
            )
            return {"items": items, "next_cursor": next_cursor}
        except DomainError as exc:
            raise _transcription_error(TranscriptionError(exc.code, exc.message)) from exc
        except TranscriptionError as exc:
            raise _transcription_error(exc) from exc

    @router.delete("/api/v1/transcriptions/{transcript_id}", status_code=204)
    async def delete_transcription(
        transcript_id: str, _: CoreState = Depends(require_ui)
    ) -> None:
        """删除一条转录（含片段/词级数据）。

        仍被时间线字幕引用时拒绝（TRANSCRIPTION_IN_USE），避免让字幕永久
        失去来源片段。"""
        try:
            state.transcripts.delete(transcript_id)
        except TranscriptionError as exc:
            raise _transcription_error(exc) from exc

    @router.get("/api/v1/transcriptions/{transcript_id}")
    async def get_transcription(
        transcript_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        transcript = state.transcripts.get(transcript_id)
        if not transcript:
            raise _error("TRANSCRIPTION_NOT_READY", "转录结果尚未就绪", 404)
        try:
            state.projects.current_source(transcript["asset_id"])
        except DomainError:
            pass
        return state.transcripts.get(transcript_id) or transcript

    @router.post("/api/v1/jobs/proxy")
    async def proxy(request: JobRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        return await create_job(request, "proxy", request.start_us, request.duration_us)

    @router.post("/api/v1/jobs/vertical-sample")
    async def vertical(
        request: VerticalRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        return await create_job(
            request, "vertical_sample", request.start_us, request.duration_us, request.layout
        )

    @router.get("/api/v1/projects/{project_id}/jobs")
    async def project_jobs(
        project_id: str,
        status: str | None = None,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        if not state.projects.get_project(project_id):
            raise _error("PROJECT_NOT_FOUND", "项目不存在", 404)
        try:
            items = state.jobs.list(project_id, status, limit, cursor)
        except ValueError as exc:
            raise _error(str(exc), "操作失败", 400) from exc
        next_cursor = str(int(cursor or 0) + len(items)) if len(items) == limit else None
        return {"items": items, "next_cursor": next_cursor}

    @router.get("/api/v1/jobs")
    async def jobs(_: CoreState = Depends(require_ui)) -> list[dict[str, Any]]:
        return state.jobs.list()

    @router.get("/api/v1/jobs/{job_id}")
    async def job(job_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        result = state.jobs.get(job_id)
        if not result:
            raise _error("JOB_NOT_FOUND", "任务不存在", 404)
        return result

    @router.post("/api/v1/jobs/{job_id}/cancel")
    async def cancel(job_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            result = await state.jobs.cancel(job_id)
        except ValueError as exc:
            raise _error(str(exc), "操作失败", 409) from exc
        if not result:
            raise _error("JOB_NOT_FOUND", "任务不存在", 404)
        return result

    @router.delete("/api/v1/jobs/{job_id}", status_code=204)
    async def delete_job(job_id: str, _: CoreState = Depends(require_ui)) -> None:
        """移除一条已结束的任务记录（历史清理）。

        运行中/排队中拒绝（JOB_INVALID_STATE）；被渲染产物或生成任务引用时
        拒绝（JOB_REFERENCED）。"""
        try:
            state.jobs.delete_finished(job_id)
        except ValueError as exc:
            code = str(exc)
            status = 404 if code == "JOB_NOT_FOUND" else 409
            message = (
                "任务不存在"
                if code == "JOB_NOT_FOUND"
                else "任务仍在进行中，请先取消后再删除"
                if code == "JOB_INVALID_STATE"
                else "任务被渲染产物或生成记录引用，无法删除"
            )
            raise _error(code, message, status) from exc

    @router.post("/api/v1/jobs/{job_id}/retry")
    async def retry(job_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            result = state.jobs.retry(job_id)
        except ValueError as exc:
            raise _error(str(exc), "操作失败", 409) from exc
        if not result:
            raise _error("JOB_NOT_FOUND", "任务不存在", 404)
        return result
    return router
