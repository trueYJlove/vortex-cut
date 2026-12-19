from __future__ import annotations

import asyncio
import json
import os
import platform
import shutil
from collections import deque
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast
from typing import Literal as Literal

import httpx
from fastapi import Depends as Depends
from fastapi import FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.responses import Response as Response

from . import PROTOCOL_VERSION, __version__
from . import frame_tags as frame_tags_module
from . import performance as perf_diagnostics
from . import schemas as _schemas
from .agent_session import AgentSessionService
from .asr_jobs import AsrCoordinator
from .auth import AuthStore
from .config import Settings
from .database import Database, MigrationError, json_loads, utc_now
from .ids import new_id
from .jobs import JobService
from .media.audio_chunks import PcmChunkError, PcmChunkService
from .media.beat_grid import BEAT_ALGORITHM_VERSION
from .media.cv_signals import CV_ALGORITHM_VERSION, CvAnalysisError
from .media.decode_capability import DecodeCapabilityProbe
from .media.encoders import EncoderDetector
from .media.ffprobe import FFprobe
from .media.frame_decode import (
    FrameDecodeError,
    decode_frames,
    pack_nv12_response,
)
from .media.probe_cache import ProbeCache, probe_cache_key
from .media.process import run_process
from .media.speaker_service import SPEAKER_ALGORITHM_VERSION
from .media_generation import MediaGenerationService
from .model_registry import ModelError, ModelManager, ModelRegistry
from .planning import PlanningService, ProviderRepository, RecipeRegistry
from .projects import DomainError, ProjectAssetService
from .provider_image_generation import (
    ImageProviderConfigService,
    ProviderImageGenerationService,
)
from .provider_images import ApiKeyFunImagesProvider
from .providers import ProviderError, ProviderSecretVault
from .rendering.ass import CaptionResources
from .rendering.plan import RenderPlanCompiler
from .rendering.service import (
    DestinationGrantStore,
    DirectoryGrantStore,
    RenderCoordinator,
    RenderService,
)
from .renditions.batch import ExportBatchService
from .renditions.presets import RenditionPresetRegistry
from .renditions.reframe import RenditionReframeSnapshotService
from .renditions.reframe_batch import ReframeExportBatchService
from .renditions.snapshot import RenditionSnapshotService
from .routers import build_routers
from .shot_requirement_image_fulfillment import ShotRequirementImageFulfillmentService
from .shot_requirement_timeline_assembly import ShotRequirementTimelineAssemblyService
from .shot_requirement_timeline_batch_assembly import ShotRequirementTimelineBatchAssemblyService
from .shot_requirements import ShotRequirementService
from .timeline import TimelineService
from .timeline_planning import TimelinePatchPlanningService
from .transcription import TranscriptionError, TranscriptRepository

# Preserve the original aivs_core.app imports for clients of the request models.
AgentSessionCreateRequest = _schemas.AgentSessionCreateRequest
AgentSessionPrepareRequest = _schemas.AgentSessionPrepareRequest
AngleGroupCreateRequest = _schemas.AngleGroupCreateRequest
AngleOffsetRequest = _schemas.AngleOffsetRequest
AngleSyncRequest = _schemas.AngleSyncRequest
AssetImportRequest = _schemas.AssetImportRequest
AssetRelocateRequest = _schemas.AssetRelocateRequest
BeatAnalysisRequest = _schemas.BeatAnalysisRequest
BriefPutRequest = _schemas.BriefPutRequest
CandidateAdoptRequest = _schemas.CandidateAdoptRequest
CandidateGenerationCreateRequest = _schemas.CandidateGenerationCreateRequest
CaptionsProviderCreateRequest = _schemas.CaptionsProviderCreateRequest
CaptionsProviderPrepareRequest = _schemas.CaptionsProviderPrepareRequest
CaptionsProviderProposalApplyRequest = _schemas.CaptionsProviderProposalApplyRequest
CvAnalysisRequest = _schemas.CvAnalysisRequest
DecodeFramesRequest = _schemas.DecodeFramesRequest
DerivedMediaRequest = _schemas.DerivedMediaRequest
DestinationGrantRenameRequest = _schemas.DestinationGrantRenameRequest
DestinationGrantRequest = _schemas.DestinationGrantRequest
DirectoryGrantRequest = _schemas.DirectoryGrantRequest
EditingGrammarPrepareRequest = _schemas.EditingGrammarPrepareRequest
EditingGrammarProposalApplyRequest = _schemas.EditingGrammarProposalApplyRequest
EditingGrammarProposalCreateRequest = _schemas.EditingGrammarProposalCreateRequest
EditorLoadLeaseRequest = _schemas.EditorLoadLeaseRequest
EgressPrepareRequest = _schemas.EgressPrepareRequest
ExportBatchCreateRequest = _schemas.ExportBatchCreateRequest
ExportBatchRetryRequest = _schemas.ExportBatchRetryRequest
ExportCreateRequest = _schemas.ExportCreateRequest
FileGrantRequest = _schemas.FileGrantRequest
FilmstripMediaRequest = _schemas.FilmstripMediaRequest
FilmstripRequest = _schemas.FilmstripRequest
ImageProviderConfigCreateRequest = _schemas.ImageProviderConfigCreateRequest
ImageProviderSecretRequest = _schemas.ImageProviderSecretRequest
JobRequest = _schemas.JobRequest
KeyframeCreateRequest = _schemas.KeyframeCreateRequest
KeyframeExcludeRequest = _schemas.KeyframeExcludeRequest
KeyframePreviewRequest = _schemas.KeyframePreviewRequest
MediaGenerationCreateRequest = _schemas.MediaGenerationCreateRequest
MediaGenerationEmptyRequest = _schemas.MediaGenerationEmptyRequest
MediaGenerationPrepareRequest = _schemas.MediaGenerationPrepareRequest
ModelDownloadRequest = _schemas.ModelDownloadRequest
PcmChunkMediaRequest = _schemas.PcmChunkMediaRequest
PcmChunkRequest = _schemas.PcmChunkRequest
PreviewCreateRequest = _schemas.PreviewCreateRequest
PreviewSourceMediaRequest = _schemas.PreviewSourceMediaRequest
PreviewSourceRequest = _schemas.PreviewSourceRequest
ProbeRequest = _schemas.ProbeRequest
ProjectCreateRequest = _schemas.ProjectCreateRequest
ProjectPatchRequest = _schemas.ProjectPatchRequest
ProviderCreateRequest = _schemas.ProviderCreateRequest
ProviderImageGenerationCreateRequest = _schemas.ProviderImageGenerationCreateRequest
ProviderImageGenerationEmptyRequest = _schemas.ProviderImageGenerationEmptyRequest
ProviderImageGenerationPrepareRequest = _schemas.ProviderImageGenerationPrepareRequest
ProviderImageGenerationRetryPrepareRequest = _schemas.ProviderImageGenerationRetryPrepareRequest
ProviderImageGenerationRetryRequest = _schemas.ProviderImageGenerationRetryRequest
ProviderPatchRequest = _schemas.ProviderPatchRequest
ProviderSecretRequest = _schemas.ProviderSecretRequest
ReframeAdjustmentRequest = _schemas.ReframeAdjustmentRequest
ReframeExportBatchCreateRequest = _schemas.ReframeExportBatchCreateRequest
ReframeExportBatchItemRequest = _schemas.ReframeExportBatchItemRequest
ReframeExportBatchRetryRequest = _schemas.ReframeExportBatchRetryRequest
ReframePreviewRequest = _schemas.ReframePreviewRequest
RenditionPreviewRequest = _schemas.RenditionPreviewRequest
SemanticIndexRequest = _schemas.SemanticIndexRequest
SemanticSearchRequest = _schemas.SemanticSearchRequest
SessionResponse = _schemas.SessionResponse
ShotListConfirmRequest = _schemas.ShotListConfirmRequest
ShotListRevisionCreateRequest = _schemas.ShotListRevisionCreateRequest
ShotNarrationRequirementRequest = _schemas.ShotNarrationRequirementRequest
ShotRequirementImageAdoptRequest = _schemas.ShotRequirementImageAdoptRequest
ShotRequirementImageFulfillmentCreateRequest = _schemas.ShotRequirementImageFulfillmentCreateRequest
ShotRequirementImageFulfillmentPrepareRequest = (
    _schemas.ShotRequirementImageFulfillmentPrepareRequest
)
ShotRequirementRequest = _schemas.ShotRequirementRequest
ShotRequirementTimelineAssemblyApplyRequest = _schemas.ShotRequirementTimelineAssemblyApplyRequest
ShotRequirementTimelineAssemblyPrepareRequest = (
    _schemas.ShotRequirementTimelineAssemblyPrepareRequest
)
ShotRequirementTimelineBatchAssemblyApplyRequest = (
    _schemas.ShotRequirementTimelineBatchAssemblyApplyRequest
)
ShotRequirementTimelineBatchAssemblyItemRequest = (
    _schemas.ShotRequirementTimelineBatchAssemblyItemRequest
)
ShotRequirementTimelineBatchAssemblyPrepareRequest = (
    _schemas.ShotRequirementTimelineBatchAssemblyPrepareRequest
)
ShotVisualRequirementRequest = _schemas.ShotVisualRequirementRequest
SpeakerDiarizationRequest = _schemas.SpeakerDiarizationRequest
SpeakerReclusterRequest = _schemas.SpeakerReclusterRequest
TimelineCreateRequest = _schemas.TimelineCreateRequest
TimelineDraftRequest = _schemas.TimelineDraftRequest
TimelineNavigationRequest = _schemas.TimelineNavigationRequest
TimelinePatchGenerationCreateRequest = _schemas.TimelinePatchGenerationCreateRequest
TimelinePatchPrepareRequest = _schemas.TimelinePatchPrepareRequest
TimelinePatchProposalApplyRequest = _schemas.TimelinePatchProposalApplyRequest
TimelinePatchRequest = _schemas.TimelinePatchRequest
TimelineRevisionDiffRequest = _schemas.TimelineRevisionDiffRequest
TranscriptionRequest = _schemas.TranscriptionRequest
VerticalRequest = _schemas.VerticalRequest
WaveformRequest = _schemas.WaveformRequest
WorklistApplyRequest = _schemas.WorklistApplyRequest
WorklistCreateRequest = _schemas.WorklistCreateRequest
WorklistPrepareRequest = _schemas.WorklistPrepareRequest

TIMELINE_PATCH_BODY_LIMIT = 4 * 1024 * 1024


class TimelinePatchBodyLimitMiddleware:
    """Reject oversized raw TimelinePatch bodies before FastAPI JSON parsing."""

    def __init__(self, app: Any, limit_bytes: int = TIMELINE_PATCH_BODY_LIMIT) -> None:
        self.app = app
        self.limit_bytes = limit_bytes

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if (
            scope.get("type") != "http"
            or scope.get("method") != "POST"
            or len(scope.get("path", "").split("/")) != 7
            or not scope.get("path", "").startswith("/api/v1/projects/")
            or not scope.get("path", "").endswith("/timeline/patches")
        ):
            await self.app(scope, receive, send)
            return

        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        content_length = headers.get(b"content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.limit_bytes:
                    await self._too_large(send)
                    return
            except ValueError:
                pass

        messages: deque[dict[str, Any]] = deque()
        received_bytes = 0
        while True:
            message = await receive()
            if message.get("type") == "http.disconnect":
                messages.append(message)
                break
            if message.get("type") == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > self.limit_bytes:
                    await self._too_large(send)
                    return
                messages.append(message)
                if not message.get("more_body", False):
                    break
            else:
                messages.append(message)
                break

        async def replay_receive() -> dict[str, Any]:
            if messages:
                return messages.popleft()
            return await receive()

        await self.app(scope, replay_receive, send)

    @staticmethod
    async def _too_large(send: Any) -> None:
        body = json.dumps(
            {
                "detail": {
                    "code": "TIMELINE_PATCH_TOO_LARGE",
                    "message": "TimelinePatch body exceeds 4 MiB",
                }
            },
            separators=(",", ":"),
        ).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


class CoreState:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.db = Database(settings.database_path)
        self.auth = AuthStore(os.environ.get("AIVS_ADMIN_TOKEN", ""))
        self.grants: dict[str, dict[str, Any]] = {}
        self.connections: set[WebSocket] = set()
        self.shutdown_event = asyncio.Event()
        self.ffprobe = FFprobe(settings.ffprobe)
        # A07：probe 结果会话缓存（键 = fingerprint + stat + ffprobe build；
        # 成功 LRU≤256、失败 TTL 5s、并发同键 single-flight）。装饰层包住
        # FFprobe——app 内统一经 cached_probe 走缓存，FFprobe 本体语义不变。
        self.probe_cache = ProbeCache()
        # P30：`ffmpeg -decoders` 能力数据源（§2.5）——FFmpeg build 指纹键
        # 失效重探；进程内缓存（Core 重启即重探）。
        self.decode_capability_probe = DecodeCapabilityProbe(settings.ffmpeg)
        self.encoders = EncoderDetector(settings.ffmpeg)
        self.model_registry = ModelRegistry(settings.manifest_dir)
        self.model_manager = ModelManager(self.db, settings.data_dir, self.model_registry)
        self.transcripts = TranscriptRepository(self.db)
        # 字幕字体族白名单（多字体）：注入运行时字体注册表，font_name 校验
        # 用（非法名保持拒绝——防未注册字体静默回退 sans-serif）。
        self.timelines = TimelineService(
            self.db, font_families=CaptionResources(settings.font_dir).families()
        )
        self.provider_secrets = ProviderSecretVault()
        self.providers = ProviderRepository(self.db, self.provider_secrets)
        self.recipes = RecipeRegistry(settings.recipe_dir)
        # PROXY_SUPPORT（2026-09-20 裁决）：三级回退解析代理 → provider factory
        # 注入（trust_env=False 保持，代理只来自显式配置链）。None = 直连。
        from .config import proxy_display_value, resolve_provider_proxy

        self.provider_proxy = resolve_provider_proxy(settings)
        import httpx as _httpx

        from .providers import OpenAICompatibleTextProvider

        # 脱敏回显值只喂错误文案（scheme://host:port）；出网代理本体走下面的 factory。
        _proxy_display = proxy_display_value(self.provider_proxy)

        def provider_http_client_factory(**kwargs: Any) -> Any:
            # Provider 请求显式忽略系统代理、重定向和不可信证书；应用代理
            # 只来自 resolve_provider_proxy 的配置结果。
            kwargs.pop("trust_env", None)
            kwargs.pop("follow_redirects", None)
            kwargs.pop("verify", None)
            options = {
                "trust_env": False,
                "follow_redirects": False,
                "verify": True,
                **kwargs,
            }
            if self.provider_proxy:
                options["proxy"] = self.provider_proxy
            return httpx.AsyncClient(**options)

        self._provider_http_client_factory = provider_http_client_factory

        if self.provider_proxy:
            _proxy = self.provider_proxy

            class _ProxiedTextProvider(OpenAICompatibleTextProvider):
                def __init__(self) -> None:
                    def factory(**kwargs: Any) -> Any:
                        kwargs.pop("trust_env", None)
                        return _httpx.AsyncClient(proxy=_proxy, trust_env=False, **kwargs)

                    super().__init__(client_factory=factory, proxy_display=_proxy_display)

            self._text_provider_factory: Any = _ProxiedTextProvider
        else:
            self._text_provider_factory = OpenAICompatibleTextProvider
        # 图片 Provider 与文本 Provider 共用同一条代理决策（PROXY_SUPPORT 规划门
        # §1 第 3 条「注入点统一」）——此前只接了文本侧，系统代理开着的用户
        # 文本可用、图片必失败。trust_env=False 保持一致：代理只来自显式配置链。
        from .provider_images import image_client_factory_for_proxy

        self._image_client_factory: Any = (
            image_client_factory_for_proxy(self.provider_proxy) if self.provider_proxy else None
        )
        self._image_proxy_display = _proxy_display
        # AI-2 阶段三：CV 信号服务先行构建（planning 注入召回汇合点）。
        from .media.cv_signals import CvSignalService

        self.cv_signals = CvSignalService(
            self.db, settings.ffmpeg, self.ffprobe, model_manager=self.model_manager
        )
        self.planning = PlanningService(
            self.db,
            self.recipes,
            self.providers,
            self.provider_secrets,
            self.timelines,
            provider_factory=self._text_provider_factory,
            cv_signals=self.cv_signals,
        )
        from .captions_provider_egress import CaptionsProviderEgressService
        self.captions_provider_egress = CaptionsProviderEgressService(
            self.db,
            self.providers,
            self.provider_secrets,
            self.timelines,
            self.transcripts,
            provider_factory=self._text_provider_factory,
        )
        self.timeline_patch_planning = TimelinePatchPlanningService(
            self.db, self.providers, self.provider_secrets, self.timelines,
            provider_factory=self._text_provider_factory,
        )
        # W1.1：剪辑语法层（P-A，零 egress，无 provider/consent）。
        from .editing_grammar import EditingGrammarService
        from .media.loudness import LoudnessProbe

        # E8：响度测量探针（随包 ffmpeg 的 EBU R128；每次现测、不落库）。
        # resolve_asset_path 经闭包延后取——_wire_projects() 在本行之后才跑。
        self.loudness_probe = LoudnessProbe(
            settings.ffmpeg, lambda asset_id: self.projects.resolve_asset_path(asset_id)
        )
        self.editing_grammar = EditingGrammarService(
            self.db, self.timelines, loudness=self.loudness_probe
        )
        from .worklist import WorklistService

        self.worklists = WorklistService(
            self.db, self.timelines, self.editing_grammar, self.captions_provider_egress
        )
        # AI-1：多步 agent 会话（emit 传入以发 agent_session.updated 事件）。
        self.agent_sessions = AgentSessionService(
            self.db, self.providers, self.provider_secrets, self.timelines,
            provider_factory=self._text_provider_factory,
            emit=self.emit,
        )
        self.media_generation = MediaGenerationService(self.db)
        self.shot_requirements = ShotRequirementService(self.db)
        self.destinations = DestinationGrantStore()
        self.directory_grants = DirectoryGrantStore()
        self.rendition_presets = RenditionPresetRegistry(settings.font_dir.parent)
        self.rendition_snapshots = RenditionSnapshotService(self.db, self.rendition_presets)
        self.rendition_reframe_snapshots = RenditionReframeSnapshotService(
            self.db, self.rendition_presets
        )
        self.asr = AsrCoordinator(
            self.db, self.model_registry, self.model_manager, self.transcripts
        )
        self._wire_projects()
        self._build_render_stack(settings)
        # B10：派生媒体缓存（video_proxy/waveform/pcm/reverse）——内容寻址
        # 键 + project/asset 引用授权；生成作业由 B11+ 接入，本层先提供
        # 查询/解析/统计。cache 根 = data_dir/cache（计划目录约定的根）。
        from .media.derived_cache import DerivedMediaCache
        from .media.derived_service import DerivedMediaService

        self.derived_cache = DerivedMediaCache(self.db, settings.data_dir / "cache")
        self.derived_media = DerivedMediaService(
            self.db, self.derived_cache, toolchain_fingerprint=f"aivs-core-derived-v{__version__}"
        )
        # B11：preview-source（全源代理 + 预览源选择）。FFmpeg build 同步探测
        # 一次（失败退化为占位——缓存键随 build 换代，不可用时明确进入
        # no-ffmpeg-build 分支，不静默跨工具链复用）。
        from .media.preview_source import PreviewSourceService

        self.preview_source = PreviewSourceService(
            self.db,
            self.derived_cache,
            settings.ffmpeg,
            self.ffprobe,
            self.encoders,
            ffmpeg_build=_sync_tool_build(settings.ffmpeg),
        )
        # jobs 在 preview_source 之前构建（render 栈顺序）；此处回填 B11 runner。
        self.jobs.preview_source_runner = self.preview_source.run_proxy_job
        # B14：素材级持久化波形（流式 PCM → min/max 金字塔，kind=waveform
        # 复用 B10 派生缓存；FFmpeg build 同键策略——换工具链即键换代）。
        from .media.waveform import WaveformService

        self.waveform = WaveformService(
            self.db,
            self.derived_cache,
            settings.ffmpeg,
            self.ffprobe,
            ffmpeg_build=_sync_tool_build(settings.ffmpeg),
        )
        self.jobs.waveform_runner = self.waveform.run_waveform_job
        # WP-P232：素材级缩略图预抽（filmstrip sprite；ffmpeg tile 单 pass →
        # B10 派生缓存 kind="filmstrip"；导入/转录完成即登记，低优先级批量）。
        from .media.filmstrip import FilmstripService

        self.filmstrips = FilmstripService(
            self.db,
            self.derived_cache,
            settings.ffmpeg,
            self.ffprobe,
            ffmpeg_build=_sync_tool_build(settings.ffmpeg),
        )
        self.jobs.filmstrip_runner = self.filmstrips.run_filmstrip_job
        # Wave1 L2：BGM 节拍网格（PCM → numpy 检测 → beat_grids；卡点面板
        # 触发即用户视野，与 waveform 同档轻作业）。此前 BeatGridService 无
        # 任何调用方——beat_grids 在生产环境永远为空，beat_sync 必失败。
        from .media.beat_service import BeatGridService

        self.beats = BeatGridService(self.db, settings.ffmpeg)
        self.jobs.beat_runner = self.beats.run_beat_job
        # W2.1 机位同步：音频互相关 → 机位时间偏移表（本地、零 egress；只产元数据，
        # 不写任何时间线 op）。轻作业档，与 beat_analysis 同型。
        from .media.angle_sync import AngleSyncService

        self.angle_sync = AngleSyncService(
            self.db, settings.ffmpeg, self.projects.resolve_asset_path)
        self.jobs.angle_sync_runner = self.angle_sync.run_sync_job
        # W2.2 说话人分离：解码 → 随包 Silero VAD → 窗 embedding（CAM++，受信下载）
        # → 余弦 UPGMA 聚类 → speaker_diarizations（含 embedding BLOB，换 τ 不重跑推理）。
        # 全本地、零 egress（ADR-0003 D4）；模型未就绪 ⇒ unavailable，不静默降级。
        from .media.speaker_service import SpeakerDiarizationService

        self.speaker = SpeakerDiarizationService(
            self.db, settings.ffmpeg, self.projects.resolve_asset_path,
            model_manager=self.model_manager, ffprobe=self.ffprobe,
        )
        self.jobs.speaker_runner = self.speaker.run_job
        # AI-2 Layer 0：cv_signals 已在 planning 之前构建（召回汇合 +
        # model_manager 注入 → YuNet 人脸通道，模型未就绪 partial）；
        # 此处只回填 job runner。
        self.jobs.cv_signal_runner = self.cv_signals.run_analysis_job
        # W3.1 素材池语义检索：抽帧 → CLIP 双塔 ONNX → asset_semantic_index。
        # 全本地零 egress（ADR-0003 D4）；模型未安装 ⇒ unavailable，不静默降级。
        from .media.semantic_service import SemanticIndexService

        self.semantic = SemanticIndexService(
            self.db, settings.ffmpeg, model_manager=self.model_manager
        )
        self.jobs.semantic_runner = self.semantic.run_index_job
        # W3.3 Layer 2 关键帧理解：帧级外传预览（S2b）。
        # 本层**零网络**——prepare/exclude 只产本地预览与载荷文件；
        # 真正外传须经 create → claim（I-1：claim 是唯一放行点）。
        from .frame_tags import FrameTagService
        from .keyframe_egress import KeyframeEgressService
        from .keyframe_orchestration import KeyframeOrchestrator

        self.keyframe_egress = KeyframeEgressService(self.db)
        # S5a：逐帧标签**只读**端点（写侧属 S4，需真实网关）。
        self.frame_tags = FrameTagService(self.db)
        # S4 写侧：打标执行体。此前该类从未被实例化——create 产出的
        # generation 因没有任何执行者而永远停在 queued（runner 槽位空着，
        # 就算有作业也只会抛 RENDER_FAILED）。
        from .keyframe_tagging import KeyframeTaggingService

        self.keyframe_tagging = KeyframeTaggingService(
            self.db, self.keyframe_egress, self.providers, self.provider_secrets,
            client_factory=self._provider_http_client_factory,
        )
        self.jobs.keyframe_runner = self.keyframe_tagging.run_tagging_job
        # S3：vision 能力探测。探测**本身也是网络调用**，因此走同一条
        # prepare→create→claim 三段式（Design Gate §3.2 I-1 / §5.1）。
        #
        # 两项服务共用应用级工厂，确保同一条显式代理配置与 HTTP 安全策略；
        # 探测服务没有默认工厂，漏接会 fail-closed，打标服务的默认 client
        # 则不包含 Core 的代理设置。
        from .vision_probe import VisionProbeService

        self.vision_probe = VisionProbeService(
            self.db, self.keyframe_egress, self.providers, self.provider_secrets,
            client_factory=self._provider_http_client_factory,
        )
        self.keyframe = KeyframeOrchestrator(
            self.db, self.keyframe_egress, settings.ffmpeg
        )
        # 启动期清一次过期载荷（R10/R16：独立目录只有本清理者，不会被 LRU 代删）。
        try:
            self.keyframe_egress.purge_expired()
        except Exception:  # noqa: BLE001 启动期清理失败不得阻断服务启动
            pass
        # B15：分块 PCM（48000Hz 双声道 f32le、2 秒/块；同步内联生成——
        # 低延迟任务不排 jobs 队列，begin_build single-flight 防并发重复）。
        self.pcm_chunks = PcmChunkService(
            self.db,
            self.derived_cache,
            settings.ffmpeg,
            self.ffprobe,
            ffmpeg_build=_sync_tool_build(settings.ffmpeg),
        )

    async def cached_probe(
        self,
        path: Path,
        fingerprint: str | None = None,
        require_video: bool = True,
    ) -> dict[str, Any]:
        """A07：经会话缓存的 ffprobe 探测。

        - 提供 fingerprint 时与 stat(size, mtime_ns) 共同构成缓存键（文件
          变化即键变化，自动失效）；未提供时退化为 stat+build 键。
        - 缓存键含 ffprobe build（版本变化自动全失效）。
        - 未命中（或失败 TTL 过期）走真实 FFprobe.probe；语义（错误码、
          require_video 检查、normalize）与直调完全一致。
        """

        async def run_probe() -> dict[str, Any]:
            return await self.ffprobe.probe(path, require_video=require_video)

        key = probe_cache_key(path, fingerprint, await self.ffprobe_build())
        if key is None:
            return await run_probe()
        return await self.probe_cache.get_or_probe(key, run_probe)

    async def ffprobe_build(self) -> str:
        """ffprobe build 标识（缓存键成分；读取一次后复用）。

        可执行文件缺失（测试/未安装环境）返回空串退化为 stat-only 键，
        不让 import 路径在 ffprobe 不可用时空抛——探测本身的失败仍由
        FFprobe.probe 按既有错误码报告。
        """
        if self._ffprobe_build is None:
            try:
                result = await run_process(
                    self.ffprobe.executable, ["-hide_banner", "-version"], 10
                )
            except (OSError, FileNotFoundError):
                self._ffprobe_build = ""
                return ""
            self._ffprobe_build = (
                result.stdout.splitlines()[0] if result.stdout and result.returncode == 0 else ""
            )
        return self._ffprobe_build

    _ffprobe_build: str | None = None

    def _wire_projects(self) -> None:
        async def probe_asset(path: Path, **kwargs: Any) -> dict[str, Any]:
            return await self.cached_probe(path, require_video=kwargs.get("require_video", True))

        self.projects = ProjectAssetService(
            self.db,
            self.settings.data_dir,
            probe_asset,
            transcript_stale=self.transcripts.mark_asset_stale,
            purge_asset_clips=self.timelines.purge_asset_clips,
            transcript_revalidate=self.transcripts.revalidate_for_fingerprint,
            # 关键帧外传预览对 assets 是 NO ACTION：不先 detach，删素材会被
            # FK 拒绝并报成「素材被镜头需求或生成记录引用」（P102 原样重演）。
            # 传闭包转发调用方的连接：detach 必须与 DELETE 同事务。
            detach_keyframe_previews=(
                lambda db, asset_id: self.keyframe_egress.detach_asset(asset_id, db)
            ),
        )

    def _build_render_stack(self, settings: Settings) -> None:
        """A07 抽取仅为 __init__ 可读性；语义与原内联构建完全一致。"""
        # B16：资源配额调度器（jobs._loop 消费；编辑器 lease 经内部端点心跳）
        from .job_scheduler import JobScheduler

        self.job_scheduler = JobScheduler()
        self.image_provider_secrets = ProviderSecretVault()
        self.image_provider_configs = ImageProviderConfigService(
            self.db, self.image_provider_secrets
        )
        image_provider = (
            ApiKeyFunImagesProvider(
                client_factory=self._image_client_factory,
                proxy_display=self._image_proxy_display,
            )
            if settings.image_provider_network_enabled
            else None
        )
        self.provider_image_generation = ProviderImageGenerationService(
            self.db,
            self.image_provider_configs,
            self.image_provider_secrets,
            self.projects,
            provider=image_provider,
        )
        self.shot_requirement_image_fulfillment = ShotRequirementImageFulfillmentService(
            self.db, self.provider_image_generation
        )
        self.shot_requirement_timeline_assembly = ShotRequirementTimelineAssemblyService(
            self.db, self.timelines
        )
        self.shot_requirement_timeline_batch_assembly = ShotRequirementTimelineBatchAssemblyService(
            self.db, self.timelines
        )
        self.render_compiler = RenderPlanCompiler(self.db)
        self.render_coordinator = RenderCoordinator(
            self.db,
            settings.data_dir,
            settings.ffmpeg,
            self.ffprobe,
            self.projects,
            self.render_compiler,
            CaptionResources(settings.font_dir),
            self.destinations,
            self.directory_grants,
            self.rendition_presets,
            probe=self.cached_probe,
            encoders=self.encoders,
        )
        self.jobs = JobService(
            self.db,
            settings.data_dir,
            settings.ffmpeg,
            self.ffprobe,
            self.encoders,
            self.emit,
            asr_runner=self.asr.run,
            retry_validator=self.asr.validate_retry,
            preview_source_runner=None,  # derived_cache 段构建后回填（B11）
            render_runner=self.render_coordinator.run,
            planning_runner=self.planning.run_generation,
            timeline_patch_runner=self.timeline_patch_planning.run_generation,
            captions_provider_runner=self.captions_provider_egress.run_generation,
            agent_session_runner=self.agent_sessions.run_session,
            media_generation_runner=self.media_generation.run_simulation,
            media_generation_start=self.media_generation.start_job,
            media_generation_finish=self.media_generation.finish_job,
            media_generation_recover=self.media_generation.recover_interrupted_tasks,
            provider_image_generation_runner=self.provider_image_generation.run,
            provider_image_generation_start=self.provider_image_generation.start_job,
            provider_image_generation_finish=self.provider_image_generation.finish_job,
            provider_image_generation_recover=(
                self.provider_image_generation.recover_interrupted_tasks
            ),
            # B16：资源配额调度（重任务单槽 + network/light 有界并行 +
            # 编辑器 lease 暂缓低优先级重任务）
            scheduler=self.job_scheduler,
        )
        self.renders = RenderService(
            self.db,
            settings.ffmpeg,
            self.encoders,
            self.render_compiler,
            self.jobs,
            self.destinations,
        )
        self.export_batches = ExportBatchService(
            self.db,
            self.rendition_snapshots,
            self.directory_grants,
            self.jobs,
            self.render_compiler,
            self.renders,
        )
        self.reframe_export_batches = ReframeExportBatchService(
            self.db,
            self.rendition_reframe_snapshots,
            self.directory_grants,
            self.jobs,
            self.render_compiler,
            self.renders,
        )

    async def emit(self, event: dict[str, Any]) -> None:
        message = {"event_id": new_id(), "occurred_at": utc_now(), **event}
        dead: list[WebSocket] = []
        for socket in list(self.connections):
            try:
                await socket.send_json(message)
            except Exception:
                dead.append(socket)
        for socket in dead:
            self.connections.discard(socket)

    @staticmethod
    def bearer(authorization: str | None) -> str | None:
        if not authorization or not authorization.startswith("Bearer "):
            return None
        return authorization[7:]


def _error(code: str, message: str, status: int) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _preview_source_asset_row(state: Any, project_id: str, asset_id: str) -> dict[str, Any]:
    """B11 端点共用：素材行 + 归属校验（跨项目/缺素材走既有域错误）。"""
    row = state.derived_media._asset_row(asset_id)  # noqa: SLF001 同表同语义
    if row is None or row["project_id"] != project_id:
        raise _domain(DomainError("ASSET_NOT_FOUND", "素材不存在"))
    project = state.projects._require_project_row(project_id)  # noqa: SLF001 归属校验
    if project["status"] == "archived":
        raise _error("PROJECT_ARCHIVED", "项目已归档", 409)
    return row


def _sync_tool_build(executable: Path) -> str:
    """同步读取工具 build 标识（-version 首行；不可用返回空串占位）。

    构造期一次性（B11 代理缓存键成分）；ffprobe_build 是 async 版本，
    这里避免在 CoreState.__init__ 里跑事件循环。
    """
    import subprocess

    try:
        result = subprocess.run(
            [str(executable), "-hide_banner", "-version"],
            capture_output=True, text=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, ValueError):
        return ""
    if result.returncode != 0 or not result.stdout:
        return ""
    return result.stdout.splitlines()[0]


def _model_error(exc: ModelError, model: dict[str, Any] | None = None) -> HTTPException:
    status = (
        404
        if exc.code == "MODEL_NOT_FOUND"
        else 409
        if exc.code
        in {
            "MODEL_NOT_INSTALLED",
            "MODEL_LICENSE_REQUIRED",
            "MODEL_DISK_SPACE_INSUFFICIENT",
        }
        else 400
    )
    detail: dict[str, Any] = {"code": exc.code, "message": exc.message}
    if model is not None:
        detail["model"] = model
    return HTTPException(status, detail=detail)


def _transcription_error(exc: TranscriptionError) -> HTTPException:
    status = (
        404
        if exc.code in {"ASSET_NOT_FOUND", "TRANSCRIPTION_NOT_FOUND"}
        else 409
        if exc.code
        in {
            "TRANSCRIPTION_INPUT_CHANGED",
            "TRANSCRIPTION_NOT_READY",
            "TRANSCRIPTION_IN_USE",
            "MODEL_NOT_INSTALLED",
        }
        else 400
    )
    return _error(exc.code, exc.message, status)


def _domain(exc: DomainError) -> HTTPException:
    status = (
        409
        if exc.code
        in {
            "ASSET_DUPLICATE",
            "ASSET_CHANGED",
            "ASSET_MISSING",
            "ASSET_IN_USE",
            "PROVIDER_IN_USE",
            "PROJECT_ARCHIVED",
            "CONFLICT",
            "TIMELINE_ALREADY_EXISTS",
            "TIMELINE_CONFLICT",
            "TIMELINE_ASSET_MISSING",
            "PREVIEW_IR_UNSUPPORTED",
            "PREVIEW_IR_TOO_LARGE",
            "TIMELINE_DRAFT_CONFLICT",
            "TIMELINE_LOCKED",
            "TIMELINE_PATCH_EGRESS_EXPIRED",
            "TIMELINE_PATCH_EGRESS_MISMATCH",
            "TIMELINE_PATCH_PROVIDER_UNTESTED",
            "TIMELINE_PATCH_PROVIDER_UNSUPPORTED",
            "TIMELINE_PATCH_GENERATION_INVALID",
            "TIMELINE_PATCH_PROPOSAL_INVALID",
            "TIMELINE_PATCH_PROPOSAL_CONFLICT",
            "TIMELINE_PATCH_PROPOSAL_APPLIED",
            "RENDER_PLAN_INVALID",
            "RENDER_INPUT_CHANGED",
            "EXPORT_DESTINATION_INVALID",
            "EXPORT_DESTINATION_EXISTS",
            "EXPORT_DESTINATION_EXPIRED",
            "EXPORT_DISK_SPACE_INSUFFICIENT",
            "REFRAME_SNAPSHOT_INVALID",
            "REFRAME_NOT_APPLICABLE",
            "REFRAME_PREVIEW_REQUIRED",
            "REFRAME_PREVIEW_STALE",
            "REFRAME_RETRY_NOT_ALLOWED",
            "GENERATION_INPUT_CHANGED",
            "GENERATION_HASH_MISMATCH",
            "GENERATION_RETRY_NOT_ALLOWED",
            "GENERATION_PROMPT_HASH_MISMATCH",
            "IMAGE_GENERATION_CONFIRMATION_INVALID",
            "IMAGE_GENERATION_PREVIEW_EXPIRED",
            "JOB_INVALID_STATE",
            "SHOT_LIST_CONFLICT",
            "SHOT_LIST_CONFIRMATION_CONFLICT",
            "SHOT_REQUIREMENT_ASSET_PROJECT_MISMATCH",
            "STAGE5_REQUIREMENT_NOT_ELIGIBLE",
            "STAGE5_ADOPTION_CONFLICT",
            "STAGE5_ASSET_UNAVAILABLE",
            "STAGE5_TIMELINE_REQUIRED",
            "STAGE5_TIMELINE_CONFLICT",
            "STAGE5_TIMELINE_DRAFT_EXISTS",
            "STAGE5_DURATION_CONFIRMATION_REQUIRED",
            "STAGE5_LOCKED_SHIFT",
            "STAGE5_PREVIEW_EXPIRED",
            "STAGE5_PREVIEW_MISMATCH",
            "STAGE5_ALREADY_ASSEMBLED",
            "STAGE6_BATCH_REQUEST_INVALID",
            "STAGE6_BATCH_SIZE_INVALID",
            "STAGE6_BATCH_REQUIREMENT_DUPLICATED",
            "STAGE6_BATCH_REQUIREMENT_NOT_ELIGIBLE",
            "STAGE6_BATCH_ADOPTION_CONFLICT",
            "STAGE6_BATCH_TIMELINE_REQUIRED",
            "STAGE6_BATCH_TIMELINE_CONFLICT",
            "STAGE6_BATCH_TIMELINE_DRAFT_EXISTS",
            "STAGE6_BATCH_ASSET_UNAVAILABLE",
            "STAGE6_BATCH_ALREADY_ASSEMBLED",
            "STAGE6_BATCH_PREVIEW_EXPIRED",
            "STAGE6_BATCH_PREVIEW_MISMATCH",
        }
        else 400
    )
    if exc.code in {
        "STAGE5_POSITION_INVALID",
        "STAGE5_DURATION_INVALID",
        "STAGE5_CONFIRMATION_REQUIRED",
        "STAGE6_BATCH_POSITION_INVALID",
        "STAGE6_BATCH_DURATION_INVALID",
        "STAGE6_BATCH_CONFIRMATION_REQUIRED",
        "EXPORT_STILL_PRESENT",
    }:
        status = 422
    if exc.code in {
        "PROJECT_NOT_FOUND",
        "ASSET_NOT_FOUND",
        "GRANT_NOT_FOUND",
        "PROVIDER_NOT_FOUND",
        "MEDIA_NOT_FOUND",
        "TIMELINE_NOT_FOUND",
        "TIMELINE_CLIP_NOT_FOUND",
        "TIMELINE_CAPTION_NOT_FOUND",
        "PREVIEW_NOT_FOUND",
        "EXPORT_NOT_FOUND",
        "ARTIFACT_NOT_FOUND",
        "CANDIDATE_PLAN_NOT_FOUND",
        "CANDIDATE_CLIP_NOT_FOUND",
        "CANDIDATE_GENERATION_NOT_FOUND",
        "TIMELINE_PATCH_GENERATION_NOT_FOUND",
        "TIMELINE_PATCH_PROPOSAL_NOT_FOUND",
        "REFRAME_CLIP_NOT_FOUND",
        "GENERATION_TASK_NOT_FOUND",
        "SHOT_LIST_NOT_FOUND",
        "SHOT_LIST_REVISION_NOT_FOUND",
        "SHOT_REQUIREMENT_ASSET_NOT_FOUND",
        "STAGE5_ASSEMBLY_NOT_FOUND",
        "STAGE6_BATCH_NOT_FOUND",
        "DERIVED_NOT_FOUND",
        "SPEAKER_NOT_FOUND",
        "KEYFRAME_GENERATION_NOT_FOUND",
    }:
        status = 404
    return _error(exc.code, exc.message, status)


def _error_payload(code: str, message: str) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "trace_id": new_id()}}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    state = CoreState(settings)

    def with_current_preview(timeline_state: dict[str, Any]) -> dict[str, Any]:
        timeline_state["current_preview"] = state.renders.current_preview(
            timeline_state["project_id"]
        )
        return timeline_state

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        settings.prepare()
        try:
            state.rendition_presets.load()
            state.db.initialize()
        except MigrationError:
            raise
        state.media_generation.recover_interrupted_tasks()
        state.provider_image_generation.recover_interrupted_tasks()
        state.provider_image_generation.cleanup_orphans()
        state.db.recover_interrupted()
        state.render_coordinator.cleanup_orphans()
        # B10：启动恢复 building 残留（无在途认领的半产物不作命中）
        state.derived_cache.recover_orphaned_builds()
        seed_dir = os.environ.get("AIVS_E2E_MODEL_DIR")
        if seed_dir:
            state.model_manager.seed_external(Path(seed_dir))
        await state.jobs.start()
        ready_file = os.environ.get("AIVS_READY_FILE")
        bound_port = os.environ.get("AIVS_BOUND_PORT")
        if ready_file and bound_port:
            Path(ready_file).write_text(
                json.dumps(
                    {
                        "protocol_version": PROTOCOL_VERSION,
                        "port": int(bound_port),
                        "pid": os.getpid(),
                        "build_version": __version__,
                    }
                ),
                encoding="utf-8",
            )
        if bound_port:
            print(
                "AIVS_READY "
                + json.dumps(
                    {
                        "protocol_version": PROTOCOL_VERSION,
                        "port": int(bound_port),
                        "pid": os.getpid(),
                        "build_version": __version__,
                    },
                    separators=(",", ":"),
                ),
                flush=True,
            )
        perf_task = (
            asyncio.create_task(perf_diagnostics.sample_loop_lag())
            if perf_diagnostics.ENABLED
            else None
        )
        try:
            yield
        finally:
            if perf_task is not None:
                perf_task.cancel()
                await asyncio.gather(perf_task, return_exceptions=True)
            perf_diagnostics.flush()
        await state.jobs.stop()
        state.auth.clear()

    app = FastAPI(title="AIVideo Core", version=__version__, lifespan=lifespan)
    app.add_middleware(TimelinePatchBodyLimitMiddleware)
    app.state.core = state

    def provider_public(provider: dict[str, Any]) -> dict[str, Any]:
        return {
            **state.timeline_patch_planning.provider_public(provider),
            **state.planning.candidate_capability(provider["provider_config_id"]),
        }

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
        detail = cast(dict[str, Any], exc.detail if isinstance(exc.detail, dict) else {})
        if "model" in detail:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    **_error_payload(
                        str(detail.get("code", "INTERNAL_ERROR")),
                        str(detail.get("message", "request failed")),
                    ),
                    "model": detail["model"],
                },
            )
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_payload(
                str(detail.get("code", "INTERNAL_ERROR")), str(detail.get("message", "内部错误"))
            ),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, __: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=400, content=_error_payload("VALIDATION_ERROR", "请求参数不合法")
        )

    @app.exception_handler(MigrationError)
    async def migration_error(_: Request, __: MigrationError) -> JSONResponse:
        return JSONResponse(
            status_code=409, content=_error_payload("MIGRATION_FAILED", "数据库迁移失败")
        )

    def require_admin(authorization: str | None = Header(default=None)) -> CoreState:
        if not state.auth.is_admin(state.bearer(authorization)):
            raise _error("UNAUTHORIZED", "未授权访问", 401)
        return state

    def require_ui(authorization: str | None = Header(default=None)) -> CoreState:
        if not state.auth.is_ui(state.bearer(authorization)):
            raise _error("UNAUTHORIZED", "未授权访问", 401)
        return state


    # ---- W1.1 剪辑语法层（P-A：零 egress，无 provider/consent）----


    def grant_for(grant_id: str) -> dict[str, Any]:
        grant = state.grants.get(grant_id)
        if not grant:
            raise _error("GRANT_NOT_FOUND", "文件授权不存在", 404)
        if grant["expires_at"] <= utc_now():
            state.grants.pop(grant_id, None)
            raise _error("GRANT_EXPIRED", "文件授权已过期", 400)
        return grant

    def media_for(media_id: str) -> dict[str, Any]:
        media = state.projects.get_media_input(media_id)
        if media is None:
            raise _error("MEDIA_NOT_FOUND", "媒体文件不存在", 404)
        return media

    def project_id_for_media(path: str, preferred_project_id: str | None = None) -> str | None:
        """Resolve a Stage 0 media probe to its Stage 1A asset owner."""
        try:
            uri = Path(path).resolve().as_uri()
        except (OSError, ValueError):
            return None
        return state.projects.project_id_for_media(uri, preferred_project_id)


    # ---- C20b：窗口化 IR v2（独立 endpoint；v1 响应形状不变） ----


    # ---- B11：preview-source（全源代理与预览源选择） ----


    # ---- B14：素材级持久化波形（waveform） ----


    # ---- WP-P232：素材级缩略图预抽（filmstrip sprite） ----


    # ── W3.1 素材池语义检索（只产元数据，不写任何时间线 op）──


    # ── W3.3 Layer 2 关键帧理解（帧级外传预览；本组端点**零网络**）──


    # ── W3.3 关键帧打标结果读取（S5a；只读，不发网络）──


    # ── W2.2 说话人分离（只产元数据，不写任何时间线 op）──


    # ── W2.1 机位同步（只产元数据，不写任何时间线 op；I4/DEC-2）──


    # ---- B15：分块 PCM（audio_pcm_chunk） ----


    # ---- B16：编辑器负载 lease + 调度观测（admin 内部通道） ----


    async def create_job(
        request: JobRequest,
        kind: str,
        start_us: int = 0,
        duration_us: int | None = None,
        layout: str = "blurred_background",
    ) -> dict[str, Any]:
        media = media_for(request.media_id)
        probe_data = json_loads(media["probe_json"])
        start_us = request.start_us if kind == "proxy" else start_us
        duration_us = (request.duration_us if kind == "proxy" else duration_us) or max(
            1, int(probe_data["duration_us"]) - start_us
        )
        if start_us + duration_us > probe_data["duration_us"]:
            raise _error("VALIDATION_ERROR", "请求参数不合法", 400)
        data = {
            "path": media["path"],
            "size_bytes": media["size_bytes"],
            "modified_at": int(media["modified_at"]),
        }
        if request.project_id is not None and not state.projects.get_project(request.project_id):
            raise _error("PROJECT_NOT_FOUND", "项目不存在", 404)
        project_id = project_id_for_media(media["path"], request.project_id)
        if project_id is None:
            project_id = request.project_id
        try:
            return state.jobs.create(
                kind,
                request.media_id,
                data,
                request.encoder_mode,
                start_us,
                duration_us,
                layout,
                project_id=project_id,
            )
        except ValueError as exc:
            raise _error(str(exc), "操作失败", 400) from exc


    bindings = {
        "BEAT_ALGORITHM_VERSION": BEAT_ALGORITHM_VERSION,
        "CV_ALGORITHM_VERSION": CV_ALGORITHM_VERSION,
        "CvAnalysisError": CvAnalysisError,
        "DomainError": DomainError,
        "FrameDecodeError": FrameDecodeError,
        "ModelError": ModelError,
        "PROTOCOL_VERSION": PROTOCOL_VERSION,
        "Path": Path,
        "PcmChunkError": PcmChunkError,
        "ProviderError": ProviderError,
        "SPEAKER_ALGORITHM_VERSION": SPEAKER_ALGORITHM_VERSION,
        "TranscriptionError": TranscriptionError,
        "UTC": UTC,
        "WebSocketDisconnect": WebSocketDisconnect,
        "__version__": __version__,
        "_domain": _domain,
        "_error": _error,
        "_model_error": _model_error,
        "_preview_source_asset_row": _preview_source_asset_row,
        "_transcription_error": _transcription_error,
        "asyncio": asyncio,
        "create_job": create_job,
        "datetime": datetime,
        "decode_frames": decode_frames,
        "frame_tags_module": frame_tags_module,
        "grant_for": grant_for,
        "json_loads": json_loads,
        "new_id": new_id,
        "os": os,
        "pack_nv12_response": pack_nv12_response,
        "platform": platform,
        "provider_public": provider_public,
        "require_admin": require_admin,
        "require_ui": require_ui,
        "shutil": shutil,
        "state": state,
        "timedelta": timedelta,
        "utc_now": utc_now,
        "with_current_preview": with_current_preview,
    }
    for router in build_routers(bindings):
        app.include_router(router)

    return app
