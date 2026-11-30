from typing import Any

from fastapi import APIRouter


def build_router(bindings: dict[str, Any]) -> APIRouter:
    router = APIRouter()
    AngleGroupCreateRequest = bindings['AngleGroupCreateRequest']
    AngleOffsetRequest = bindings['AngleOffsetRequest']
    AngleSyncRequest = bindings['AngleSyncRequest']
    Any = bindings['Any']
    AssetImportRequest = bindings['AssetImportRequest']
    AssetRelocateRequest = bindings['AssetRelocateRequest']
    BEAT_ALGORITHM_VERSION = bindings['BEAT_ALGORITHM_VERSION']
    BeatAnalysisRequest = bindings['BeatAnalysisRequest']
    CV_ALGORITHM_VERSION = bindings['CV_ALGORITHM_VERSION']
    CoreState = bindings['CoreState']
    CvAnalysisError = bindings['CvAnalysisError']
    CvAnalysisRequest = bindings['CvAnalysisRequest']
    DecodeFramesRequest = bindings['DecodeFramesRequest']
    Depends = bindings['Depends']
    DomainError = bindings['DomainError']
    FilmstripRequest = bindings['FilmstripRequest']
    FrameDecodeError = bindings['FrameDecodeError']
    KeyframeCreateRequest = bindings['KeyframeCreateRequest']
    KeyframeExcludeRequest = bindings['KeyframeExcludeRequest']
    KeyframePreviewRequest = bindings['KeyframePreviewRequest']
    Path = bindings['Path']
    PcmChunkError = bindings['PcmChunkError']
    PcmChunkRequest = bindings['PcmChunkRequest']
    PreviewSourceRequest = bindings['PreviewSourceRequest']
    ProbeRequest = bindings['ProbeRequest']
    Response = bindings['Response']
    SPEAKER_ALGORITHM_VERSION = bindings['SPEAKER_ALGORITHM_VERSION']
    SemanticIndexRequest = bindings['SemanticIndexRequest']
    SemanticSearchRequest = bindings['SemanticSearchRequest']
    SpeakerDiarizationRequest = bindings['SpeakerDiarizationRequest']
    SpeakerReclusterRequest = bindings['SpeakerReclusterRequest']
    WaveformRequest = bindings['WaveformRequest']
    _domain = bindings['_domain']
    _error = bindings['_error']
    _preview_source_asset_row = bindings['_preview_source_asset_row']
    decode_frames = bindings['decode_frames']
    frame_tags_module = bindings['frame_tags_module']
    grant_for = bindings['grant_for']
    json_loads = bindings['json_loads']
    pack_nv12_response = bindings['pack_nv12_response']
    require_ui = bindings['require_ui']
    state = bindings['state']

    @router.post("/api/v1/media/probe")
    async def probe(request: ProbeRequest, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        grant = grant_for(request.grant_id)
        try:
            result = await state.ffprobe.probe(Path(grant["path"]))
        except RuntimeError as exc:
            raise _error(str(exc), "操作失败", 400) from exc
        media_id = state.projects.create_media_input(
            path=grant["path"],
            display_name=grant["display_name"],
            size_bytes=grant["size_bytes"],
            modified_at=str(grant["modified_at_ns"]),
            probe=result,
        )
        return {"media_id": media_id, **result}

    @router.get("/api/v1/projects/{project_id}/assets")
    async def list_assets(
        project_id: str,
        availability: str | None = None,
        limit: int = 50,
        cursor: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            items, next_cursor = state.projects.list_assets(project_id, availability, limit, cursor)
        except DomainError as exc:
            raise _domain(exc) from exc
        return {"items": items, "next_cursor": next_cursor}

    @router.post("/api/v1/projects/{project_id}/assets", status_code=201)
    async def import_asset(
        project_id: str, request: AssetImportRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.projects.import_asset(
                project_id, grant_for(request.grant_id), request.kind
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/assets/{asset_id}")
    async def get_asset(asset_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        result = state.projects.get_asset(asset_id)
        if not result:
            raise _error("ASSET_NOT_FOUND", "素材不存在", 404)
        return result

    @router.post("/api/v1/assets/{asset_id}/refresh")
    async def refresh_asset(asset_id: str, _: CoreState = Depends(require_ui)) -> dict[str, Any]:
        try:
            return await state.projects.refresh_asset(asset_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/assets/{asset_id}/relocate")
    async def relocate_asset(
        asset_id: str, request: AssetRelocateRequest, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        try:
            return await state.projects.relocate_asset(asset_id, grant_for(request.grant_id))
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.delete("/api/v1/assets/{asset_id}")
    async def delete_asset(
        asset_id: str, remove_timeline_clips: bool = False, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        """删除素材；remove_timeline_clips=true 时级联删除时间线相关片段。"""
        try:
            counts = state.projects.delete_asset(
                asset_id, remove_timeline_clips=remove_timeline_clips
            )
        except DomainError as exc:
            raise _domain(exc) from exc
        return {"removed_clips": counts.get("removed_clips", 0), "removed_captions": counts.get("removed_captions", 0)}

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/preview-source")
    async def get_preview_source(
        project_id: str, asset_id: str, request: PreviewSourceRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B11：预览源描述/选择（Renderer 可见；无路径字段）。

        mode=auto：代理 ready 时返回代理描述；否则返回原源 ready（pending
        期间调用方回退原源，不阻塞 UI）。generate=true 且 mode=proxy 时才
        登记生成作业（禁止导入即整段转码）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            profile = request.profile_id
            if profile is not None:
                state.preview_source.proxy_params(profile)  # 档位白名单
            else:
                # 未指定档位：按源几何自动选择（与 describe 一致）
                profile = state.preview_source.describe(asset_row, "auto")["profile_id"]
            proxy = state.preview_source.proxy_entry(asset_row, profile) if (
                request.mode == "proxy" or request.mode == "auto"
            ) else None
            description = state.preview_source.describe(
                asset_row, request.mode, profile_id=profile, proxy=proxy,
            )
            job_id: str | None = None
            proxy_status = (proxy or {}).get("status")
            generate_allowed = (
                request.generate
                and request.mode == "proxy"
                # failed 允许重登记（显式 retry/重进视口）；ready/building/queued 幂等短路
                and proxy_status not in {"ready", "building", "queued"}
            )
            if generate_allowed:
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id = state.preview_source.create_proxy_job(
                    project_id, asset_row, description["profile_id"],
                    resolved_path["path"], request.encoder_mode,
                )
                # 回显 pending 状态（调用方立即知道作业在途）
                description = state.preview_source.describe(
                    asset_row, request.mode, profile_id=profile,
                    proxy={"cache_key": state.preview_source.proxy_cache_key(
                        asset_row["fingerprint"], description["profile_id"]),
                        "status": "building", "size_bytes": 0},
                )
            if "job_id" not in description:
                description["job_id"] = job_id
            return description
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/waveform")
    async def get_asset_waveform(
        project_id: str, asset_id: str, request: WaveformRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B14：素材波形描述（Renderer 可见；无路径字段）。

        generate=True 且无 ready/building 条目时登记生成作业（流式 PCM
        聚合 → 金字塔，B10 派生缓存）；pending 期间调用方显示占位/无波形。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            if not (json_loads(asset_row["media_info_json"] or "{}").get("audio_streams") or []):
                raise _domain(DomainError(
                    "MEDIA_NO_AUDIO", "素材无音轨，不生成波形"))
            entry = state.waveform.waveform_entry(asset_row)
            job_id: str | None = None
            status = (entry or {}).get("status")
            if (
                request.generate
                # failed 允许重登记（显式 retry/重进视口）；ready/building/queued 幂等短路
                and status not in {"ready", "building", "queued"}
            ):
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id = state.waveform.create_waveform_job(
                    project_id, asset_row, resolved_path["path"])
                status = "queued"
            return {
                "cache_key": state.waveform.waveform_cache_key(asset_row["fingerprint"]),
                "status": status,
                "job_id": job_id,
                "size_bytes": (entry or {}).get("size_bytes"),
                "sample_rate": 8000,
                "channels": 1,
                "bucket": 256,
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/filmstrip")
    async def ensure_asset_filmstrip(
        project_id: str, asset_id: str, request: FilmstripRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """WP-P232：缩略图条目查询/登记（Renderer 可见；无路径字段）。

        step_ms 由调用方按当前缩放档位传入（ladderStepMs 语义——档位内
        幂等）。generate=True 且无 ready/building/queued 条目时登记生成作业
        （ffmpeg tile → sprite JPEG，B10 派生缓存）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            media_info = json_loads(asset_row["media_info_json"] or "{}")
            if not (media_info.get("video_streams") or []):
                raise _domain(DomainError(
                    "MEDIA_NO_VIDEO", "素材无视频流，不生成缩略条"))
            step_ms = state.filmstrips.nearest_step(request.step_ms)
            entry = state.filmstrips.filmstrip_entry(asset_row, step_ms)
            job_id: str | None = None
            status = (entry or {}).get("status")
            if (
                request.generate
                and status not in {"ready", "building", "queued"}
            ):
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id = state.filmstrips.create_filmstrip_job(
                    project_id, asset_row, resolved_path["path"], step_ms)
                status = "queued"
            return {
                "cache_key": state.filmstrips.filmstrip_cache_key(asset_row["fingerprint"], step_ms),
                "step_ms": step_ms,
                "status": status,
                "job_id": job_id,
                "size_bytes": (entry or {}).get("size_bytes"),
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/beat-analysis")
    async def get_asset_beat_analysis(
        project_id: str, asset_id: str, request: BeatAnalysisRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """Wave1 L2：素材节拍网格描述（Renderer 可见；无路径字段）。

        generate=True 且无 ready/queued/running 作业在途时登记分析作业
        （FFmpeg PCM 解码 → numpy 检测 → beat_grids）。beat_sync 的
        _signals_for 从 beat_grids 注入 beats_us——本路由是它在生产
        环境的唯一产出链路。音频/视频素材均可；无音轨 → unavailable。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            summary = state.beats.beat_summary(asset_row)
            job_id: str | None = None
            status = (summary or {}).get("status")
            if request.generate and status not in {"ready", "queued", "running", "unavailable"}:
                # 无分析或 stale/failed：登记新分析（stale = 素材指纹已变）。
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id = state.beats.create_beat_job(
                    project_id, asset_row, resolved_path["path"])
                status = "queued"
            return {
                "beat_grid_id": (summary or {}).get("beat_grid_id"),
                "status": status,
                "job_id": job_id,
                "bpm": (summary or {}).get("bpm"),
                "confidence": (summary or {}).get("confidence"),
                "beat_count": (summary or {}).get("beat_count"),
                "downbeat_count": (summary or {}).get("downbeat_count"),
                "algorithm_version": (summary or {}).get("algorithm_version") or str(BEAT_ALGORITHM_VERSION),
                "reason": (summary or {}).get("reason"),
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/semantic-index")
    async def post_asset_semantic_index(
        project_id: str, asset_id: str, request: SemanticIndexRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """素材语义索引摘要；generate=True 且无 ready/在途时登记索引作业。

        模型未安装 ⇒ status=unavailable(reason=model_not_installed)，
        **不静默降级**（与本仓既有 AI-2/W2.2 同一纪律）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            summary = state.semantic.index_summary(asset_row)
            job_id: str | None = None
            status = (summary or {}).get("status")
            if request.generate and status not in {"ready", "queued", "running", "unavailable"}:
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id = state.semantic.create_index_job(
                    project_id, asset_row, resolved_path["path"])
                status = "queued"
            return {
                "index_id": (summary or {}).get("index_id"),
                "status": status,
                "job_id": job_id,
                "frame_count": (summary or {}).get("frame_count"),
                "algorithm_version": (summary or {}).get("algorithm_version"),
                "model_id": (summary or {}).get("model_id"),
                "reason": (summary or {}).get("reason"),
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/semantic-search")
    async def post_semantic_search(
        project_id: str, request: SemanticSearchRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """项目内自然语言检索（**绝不跨项目**）。

        绑定约束（门 §3 A8）：返回的是**相似度排序**，不是可信命中的承诺。
        """
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        try:
            hits = state.semantic.search_text(project_id, request.query, request.limit)
        except DomainError as exc:
            raise _domain(exc) from exc
        return {"query": request.query, "hits": hits}

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/keyframe-preview")
    async def post_keyframe_preview(
        project_id: str, asset_id: str, request: KeyframePreviewRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """读切点 → 抽样 → 编码 → 落预览。**不发任何网络请求**。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            from ..keyframe_orchestration import ensure_video_asset

            ensure_video_asset(asset_row)
            # 按 id 取即可：provider_configs 没有 project_id 列（Provider 是
            # 进程级配置，见 database.py 建表），所以「本项目是否用过该
            # Provider」在库里无对象可查。全仓其它取用点（1523、
            # keyframe_tagging._require_provider、vision_probe、
            # captions_provider_egress）同样只按 id 取，此处保持一致。
            # prepare 只要 DTO 形状（provider_config_id + model），get() 返回
            # 的正是 _dto(row)。未探测/停用的门禁不在这里：prepare 零网络，
            # 放行判据在 create 的 _require_vision_capable（A4）。
            provider = state.providers.get(request.provider_config_id)
            resolved = state.projects.resolve_asset_path(asset_id)
            # 这一行有三处必须同时对上，缺一个都是装配级错误（单测走服务层
            # 时看不见）：probe 是 async ⇒ 要 await；入参是 Path ⇒ 不能传
            # resolved["path"] 的 str（probe 内部会 path.stat()）；返回的是
            # dict ⇒ 不能按属性读 duration_us。
            detail = await state.ffprobe.probe(Path(resolved["path"]))
            duration_us = int(detail["duration_us"])
            kwargs: dict[str, Any] = {}
            if request.interval_us is not None:
                kwargs["interval_us"] = request.interval_us
            return await state.keyframe.prepare_preview(
                project_id, asset_row, provider,
                Path(resolved["path"]), duration_us, **kwargs,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/keyframe-preview/{preview_id}/exclude")
    async def post_keyframe_exclude(
        project_id: str, preview_id: str, request: KeyframeExcludeRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """逐张移除（只增不改）。重算 payload 哈希。**零网络**。"""
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        if not request.frame_indices:
            raise _error("VALIDATION_ERROR", "至少指定一帧", 400)
        try:
            return state.keyframe_egress.exclude_frames(
                project_id, preview_id, request.frame_indices)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/keyframe-preview/{preview_id}/create")
    async def post_keyframe_create(
        project_id: str, preview_id: str, request: KeyframeCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """建 consent + generation + 作业。**仍不发网络**——外传须经 claim（I-1）。

        传 jobs 是必须的：不传则生成记录落库后没有任何执行者，
        永远停在 queued（这正是 W3.3 收口前生产链路的断点）。
        """
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        try:
            return state.keyframe_egress.create(
                project_id, preview_id, request.payload_sha256, state.jobs)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/keyframe-generations/{generation_id}")
    async def get_keyframe_generation(
        project_id: str, generation_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """生成状态（S5b）。零网络、只读；跨项目一律 404。"""
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        try:
            return state.keyframe_egress.generation_status(project_id, generation_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/assets/{asset_id}/frame-tags")
    async def get_asset_frame_tags(
        project_id: str, asset_id: str, label: str | None = None,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """该素材的逐帧标签。label 非空时只返回含该标签的帧。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            cleaned = frame_tags_module.validate_label(label) if label is not None else None
            return state.frame_tags.summary(asset_row, label=cleaned)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/frame-tags")
    async def get_project_frame_tags(
        project_id: str, label: str = "", limit: int = 100,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """项目内按标签过滤（D1）。**绝不跨项目**；空标签拒绝而非返回全部。"""
        state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
        if limit < 1 or limit > 500:
            raise _error("VALIDATION_ERROR", "limit 超出范围", 400)
        try:
            cleaned = frame_tags_module.validate_label(label)
            hits = state.frame_tags.by_label(project_id, cleaned, limit=limit)
        except DomainError as exc:
            raise _domain(exc) from exc
        return {"label": cleaned, "hits": hits}

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/diarization")
    async def get_asset_diarization(
        project_id: str, asset_id: str, request: SpeakerDiarizationRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """说话人分离摘要（Renderer 可见；**无路径字段、无 embedding**）。

        generate=True 且无 ready/queued/running/stale 行时登记分析作业
        （解码 → 随包 Silero VAD → 窗 embedding → 聚类 → speaker_diarizations）。
        全本地零 egress；模型未就绪 ⇒ unavailable(embedding_model_missing)。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            summary = state.speaker.summary(asset_row)
            job_id: str | None = None
            if request.generate:
                job_id = state.speaker.create_job(project_id, asset_row)
            ready = state.speaker.availability()
            return {
                "speaker_diarization_id": (summary or {}).get("speaker_diarization_id"),
                "status": (summary or {}).get("status") if summary else (
                    "queued" if job_id else None),
                "job_id": job_id,
                "reason": (summary or {}).get("reason"),
                "speaker_count": (summary or {}).get("speaker_count"),
                "turn_count": (summary or {}).get("turn_count"),
                "window_count": (summary or {}).get("window_count"),
                "threshold": (summary or {}).get("threshold"),
                "threshold_strategy": (summary or {}).get("threshold_strategy"),
                "algorithm_version": (summary or {}).get("algorithm_version") or str(
                    SPEAKER_ALGORITHM_VERSION),
                "embedding_model": (summary or {}).get("embedding_model"),
                "vad_model": (summary or {}).get("vad_model"),
                "model_ready": ready["ready"],
                "model_reason": ready["reason"],
                "recorded_at": (summary or {}).get("recorded_at"),
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/assets/{asset_id}/diarization/turns")
    async def get_asset_diarization_turns(
        project_id: str, asset_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """说话人轮次时间轴（按需读取——摘要不带 turns，避免每次列表拉全量）。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            row = state.speaker.latest_row(asset_row["id"])
            if row is None:
                raise DomainError("SPEAKER_NOT_FOUND", "尚无说话人分离结果")
            status = str(row["status"])
            stale = status in {"ready", "unavailable"} and (
                row["source_fingerprint"] != asset_row["fingerprint"])
            return {
                "speaker_diarization_id": row["id"],
                "status": "stale" if stale else status,
                "speaker_count": row["speaker_count"],
                "threshold": row["threshold"],
                "threshold_strategy": row["threshold_strategy"],
                "turns": json_loads(row["turns_json"] or "[]"),
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/diarization/recluster")
    async def recluster_asset_diarization(
        project_id: str, asset_id: str, request: SpeakerReclusterRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """换 τ / 换策略重聚类（复用已存 embedding，**不重跑推理**）。"""
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            from ..media import speaker as speaker_algo

            k_max = request.k_max or speaker_algo.DEFAULT_K_MAX
            return state.speaker.recluster(
                asset_row["id"], strategy=request.strategy, k_max=k_max)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/angle-groups")
    async def create_angle_group(
        project_id: str, request: AngleGroupCreateRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """建机位组：参考机位 + 有序成员（均为本项目视频素材）。"""
        try:
            return state.angle_sync.create_group(
                project_id, request.name, request.reference_asset_id,
                request.member_asset_ids,
            )
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/angle-groups")
    async def list_angle_groups(
        project_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return {"items": state.angle_sync.list_groups(project_id)}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/projects/{project_id}/angle-groups/{group_id}")
    async def get_angle_group(
        project_id: str, group_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        try:
            return state.angle_sync.group_summary(project_id, group_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.delete("/api/v1/projects/{project_id}/angle-groups/{group_id}")
    async def delete_angle_group(
        project_id: str, group_id: str, _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """删除机位组（同步行随组 CASCADE）；删除后其素材即可从项目移除。"""
        try:
            return state.angle_sync.delete_group(project_id, group_id)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/angle-groups/{group_id}/sync")
    async def sync_angle_group(
        project_id: str, group_id: str, request: AngleSyncRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """登记同步作业（generate=True）；组内全可用且指纹相符时幂等短路。"""
        try:
            job_id = state.angle_sync.create_sync_job(project_id, group_id) if request.generate else None
            return {"job_id": job_id, "group": state.angle_sync.group_summary(project_id, group_id)}
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/angle-groups/{group_id}/angles/{asset_id}/offset")
    async def set_angle_offset(
        project_id: str, group_id: str, asset_id: str, request: AngleOffsetRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """人工偏移（source=manual 独立行，与自动结果并列）。"""
        try:
            return state.angle_sync.write_manual_offset(
                project_id, group_id, asset_id, request.offset_us)
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.get("/api/v1/decode-capability")
    async def decode_capability(_: CoreState = Depends(require_ui)) -> dict[str, Any]:
        """P30：`ffmpeg -decoders` 能力数据源（§2.5）。

        响应含 decoders / probed_at / ffmpeg_fingerprint；FFmpeg build 指纹
        变化即重探（换 FFmpeg 不再沿用陈旧结论）。进程内缓存 = Core 重启重探。
        """
        return state.decode_capability_probe.get()

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/decode-frames")
    async def decode_asset_frames(
        project_id: str, asset_id: str, request: DecodeFramesRequest,
        _: CoreState = Depends(require_ui),
    ) -> Response:
        """H3 后端 B：合成帧号窗 → NV12 平面（路径永不进响应）。

        取帧语义与后端 A 对齐：target_us = frameN/fps*1e6，PTS 最近邻
        ±33_334μs。响应为 pack_nv12_response 紧凑二进制（AIV1）。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            if asset_row["kind"] != "video":
                raise _domain(DomainError(
                    "DECODE_UNSUPPORTED_ASSET", "仅视频素材可解码窗口帧"))
            media = json_loads(asset_row["media_info_json"] or "{}")
            streams = media.get("video_streams") or []
            if not streams:
                raise _domain(DomainError("DECODE_NO_VIDEO", "素材无视频流"))
            width = int(streams[0].get("width") or 0)
            height = int(streams[0].get("height") or 0)
            resolved = state.projects.resolve_asset_path(asset_id)
            frames = await decode_frames(
                state.settings.ffmpeg,
                state.settings.ffprobe,
                Path(resolved["path"]),
                width=width,
                height=height,
                frame_numbers=request.frame_numbers,
                fps=request.fps,
            )
            body = pack_nv12_response(frames)
            return Response(
                content=body,
                media_type="application/vnd.aivideo.decode-frames-v1",
                headers={"X-Frame-Count": str(len(frames))},
            )
        except FrameDecodeError as exc:
            raise _domain(DomainError(exc.code, exc.message)) from exc
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/cv-analysis")
    async def get_asset_cv_analysis(
        project_id: str, asset_id: str, request: CvAnalysisRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """AI-2 Layer 0：素材 CV 信号分析描述（Renderer 可见；无路径字段）。

        generate=True 且无 ready/running/queued 条目时登记分析作业
        （关键帧采样 → numpy 信号 → cv_samples）。仅 video 素材可分析。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            if asset_row["kind"] != "video":
                raise _domain(DomainError(
                    "CV_ANALYSIS_UNSUPPORTED", "仅视频素材可分析 CV 信号"))
            summary = state.cv_signals.analysis_summary(asset_row)
            job_id: str | None = None
            status = (summary or {}).get("status")
            if request.generate and status not in {"ready", "running", "queued"}:
                # 无分析或 stale/failed：登记新分析（stale = 素材指纹已变）。
                resolved_path = state.projects.resolve_asset_path(asset_id)
                job_id, _analysis_id = state.cv_signals.create_analysis_job(
                    project_id, asset_row, resolved_path["path"],
                    target_gap_us=request.target_gap_us,
                    budget_per_minute_s=request.budget_per_minute_s,
                )
                status = "queued"
            return {
                "analysis_id": (summary or {}).get("analysis_id"),
                "status": status,
                "job_id": job_id,
                # 契约类型是 string（packages/contracts CvAnalysisSummary.algorithm_version；
                # Desktop 侧 parseCvAnalysisSummary 强制 typeof === "string"）。DB 常量是 int，
                # 此处曾直出 int → 桌面端每次读 CV 摘要都 ContractValidationError（真机手测
                # 2026-10-10 现场）。与 beat 路由同口径：出参统一 str。
                "algorithm_version": str(CV_ALGORITHM_VERSION),
                "sample_count": (summary or {}).get("sample_count"),
                "scene_cut_count": (summary or {}).get("scene_cut_count"),
                # ADR-0005 阶段 1/2：采样密度（增量可选字段；旧客户端不读不受影响）。
                "density_status": (summary or {}).get("density_status"),
                "achieved_max_gap_us": (summary or {}).get("achieved_max_gap_us"),
                "gap_threshold_us": (summary or {}).get("gap_threshold_us"),
                "signals": [
                    "scene_cut", "motion_energy", "sharpness", "brightness",
                    "audio_energy",
                ],
            }
        except DomainError as exc:
            raise _domain(exc) from exc
        except CvAnalysisError as exc:
            raise _domain(DomainError(exc.code, exc.message)) from exc

    @router.get("/api/v1/projects/{project_id}/assets/{asset_id}/cv-samples")
    async def list_asset_cv_samples(
        project_id: str, asset_id: str, _: CoreState = Depends(require_ui)
    ) -> dict[str, Any]:
        """AI-2 可视化：素材最新 ready 分析的信号样本（Renderer sparkline）。

        只读投影：时间戳 + 数值信号，无路径字段；未就绪返回空 samples。
        """
        try:
            asset_row = _preview_source_asset_row(state, project_id, asset_id)
            if asset_row["kind"] != "video":
                raise _domain(DomainError(
                    "CV_ANALYSIS_UNSUPPORTED", "仅视频素材可分析 CV 信号"))
            samples = state.cv_signals.samples_for_range(asset_id, 0, 1 << 62)
            return {
                "asset_id": asset_id,
                "samples": [
                    {
                        "timestamp_us": s["timestamp_us"],
                        "scene_cut": bool(s["scene_cut"]),
                        "motion_energy": s["motion_energy"],
                        "sharpness": s["sharpness"],
                        "brightness": s["brightness"],
                        "audio_energy": s["audio_energy"],
                    }
                    for s in samples
                ],
            }
        except DomainError as exc:
            raise _domain(exc) from exc

    @router.post("/api/v1/projects/{project_id}/assets/{asset_id}/pcm-chunks")
    async def ensure_pcm_chunk(
        project_id: str, asset_id: str, request: PcmChunkRequest,
        _: CoreState = Depends(require_ui),
    ) -> dict[str, Any]:
        """B15：确保一个 PCM 块 ready（Renderer 可见；无路径字段）。

        同步内联生成（2 秒块小任务，不排 jobs 队列——低延迟 PCM 不能等
        长导出；begin_build single-flight 防并发同 key 重复生成）。
        start_sample 必须对齐 96000 样本网格；尾块 valid_samples < 96000。
        """
        asset_row = _preview_source_asset_row(state, project_id, asset_id)
        try:
            if not (json_loads(asset_row["media_info_json"] or "{}").get("audio_streams") or []):
                raise _domain(DomainError(
                    "MEDIA_NO_AUDIO", "素材无音轨，不生成分块 PCM"))
            resolved_path = state.projects.resolve_asset_path(asset_id)
            result = await state.pcm_chunks.ensure_chunk(
                asset_row, request.start_sample, resolved_path["path"])
            return {
                "cache_key": result["cache_key"],
                "status": result["status"],
                "start_sample": result["start_sample"],
                "valid_samples": result["valid_samples"],
                "sample_rate": 48000,
                "channels": 2,
                "chunk_samples": 96000,
                "size_bytes": result["size_bytes"],
            }
        except DomainError as exc:
            raise _domain(exc) from exc
        except PcmChunkError as exc:
            # 服务层网格/媒体约束 → 400（代码语义与波形端点一致）
            raise _domain(DomainError(exc.code, exc.message)) from exc
    return router
