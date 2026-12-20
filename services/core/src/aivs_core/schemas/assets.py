from __future__ import annotations

from typing import Literal

from ._base import BaseModel, ConfigDict, Field


class ProbeRequest(BaseModel):
    grant_id: str

class DerivedMediaRequest(BaseModel):
    """B10 派生媒体查询/解析请求（kind/params 枚举白名单在服务层再强制）。"""
    model_config = ConfigDict(extra="forbid")

    asset_id: str
    kind: str
    params: dict[str, str] = Field(default_factory=dict)

class PreviewSourceRequest(BaseModel):
    """B11 预览源请求（profile/mode 枚举在服务层再强制）。"""
    model_config = ConfigDict(extra="forbid")

    profile_id: str | None = None
    mode: str = "auto"
    encoder_mode: str = "auto"
    # 无 ready 条目时是否登记生成作业（默认 False：纯查询）
    generate: bool = False

class PreviewSourceMediaRequest(BaseModel):
    """B11 代理票据请求（Main → Core admin；Renderer 永不直调）。"""
    model_config = ConfigDict(extra="forbid")

    asset_id: str
    profile_id: str

class WaveformRequest(BaseModel):
    """B14 波形描述请求（generate=True 登记生成作业；参数服务端固定）。"""
    model_config = ConfigDict(extra="forbid")

    generate: bool = False

class FilmstripRequest(BaseModel):
    """WP-P232 缩略图请求（step_ms 由调用方按缩放档位传；generate=True 登记）。"""
    model_config = ConfigDict(extra="forbid")

    step_ms: int = Field(ge=1, le=3_600_000)
    generate: bool = False

class FilmstripMediaRequest(BaseModel):
    """WP-P232 Main 内部解析请求（step_ms 档位定位条目）。"""
    model_config = ConfigDict(extra="forbid")

    step_ms: int = Field(ge=1, le=3_600_000)

class BeatAnalysisRequest(BaseModel):
    """Wave1 L2：BGM 节拍分析请求（generate=True 登记分析作业）。

    音频/视频素材均可（视频取其音轨）；无音轨的分析结果为
    status=unavailable（非失败——调用方按摘要提示该素材无法检出节拍）。
    """
    model_config = ConfigDict(extra="forbid")

    generate: bool = False

class SemanticSearchRequest(BaseModel):
    """W3.1 语义检索请求：自然语言 → CLIP 文本塔 → 项目内余弦检索。

    **命中率不承诺**：门 §3 A8 显式留空（见 P142——现有评测语料为合成
    纯色块，无法验证画面语义）。本端点保证的是**链路可用**。
    """
    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=1, max_length=512)
    limit: int = 20

class KeyframePreviewRequest(BaseModel):
    """W3.3 帧级外传预览请求（prepare，**无网络**）。"""
    model_config = ConfigDict(extra="forbid")

    provider_config_id: str
    interval_us: int | None = None

class KeyframeExcludeRequest(BaseModel):
    """逐张移除：只增不改（D4 审计）。"""
    model_config = ConfigDict(extra="forbid")

    frame_indices: list[int]

class KeyframeCreateRequest(BaseModel):
    """建 consent + generation。哈希必须与预览当前状态一致。"""
    model_config = ConfigDict(extra="forbid")

    payload_sha256: str

class SemanticIndexRequest(BaseModel):
    """W3.1 索引请求（generate=True 登记索引作业）。"""
    model_config = ConfigDict(extra="forbid")

    generate: bool = False

class SpeakerDiarizationRequest(BaseModel):
    """W2.2：说话人分离（generate=True 登记分析作业）。

    音频/视频素材均可（视频取其音轨）；无语音 / 模型未就绪 ⇒ unavailable
    （非失败——调用方按摘要提示，**不静默降级**到能量 VAD 之类未取证路径）。
    """
    model_config = ConfigDict(extra="forbid")

    generate: bool = False

class SpeakerReclusterRequest(BaseModel):
    """W2.2：换 τ / 换策略重聚类（复用已存 embedding，**不重跑推理**）。"""
    model_config = ConfigDict(extra="forbid")

    strategy: str = "silhouette_capk"
    k_max: int | None = None

class AngleGroupCreateRequest(BaseModel):
    """W2.1：建机位组（参考机位 + 有序成员；成员必须都是本项目视频素材）。"""
    model_config = ConfigDict(extra="forbid")

    name: str
    reference_asset_id: str
    member_asset_ids: list[str] = Field(default_factory=list)

class AngleSyncRequest(BaseModel):
    """W2.1：机位同步（generate=True 登记作业；全可用且指纹相符时幂等短路）。"""
    model_config = ConfigDict(extra="forbid")

    generate: bool = False

class AngleOffsetRequest(BaseModel):
    """W2.1：人工偏移（source=manual 的独立行，不覆盖自动测量）。"""
    model_config = ConfigDict(extra="forbid")

    offset_us: int

class DecodeFramesRequest(BaseModel):
    """H3 后端 B 窗口帧解码（合成帧号 → NV12 平面；路径永不进响应）。

    P30（§2.5 契约）：携带 restricted-media 票据 ticket_ref
    （aivideo://media/<ticket>），与媒体字节同一鉴权面——票据由 Electron
    Main 的 RestrictedMediaRegistry 权威校验（同 TTL/同 purpose/同实体），
    Core 侧做格式校验 + 窗口上限；路径解析保持 Core 内部（既有纪律：
    路径永不进响应、永不进渲染进程）。
    """
    model_config = ConfigDict(extra="forbid")

    frame_numbers: list[int] = Field(min_length=1, max_length=32)
    fps: float = Field(gt=0)
    pixel_format: Literal["nv12"] = "nv12"
    ticket_ref: str = Field(
        min_length=1,
        max_length=512,
        pattern=r"^aivideo://media/[A-Za-z0-9_-]{32,128}$",
    )

class CvAnalysisRequest(BaseModel):
    """AI-2 CV 信号分析请求（generate=True 登记分析作业）。

    ADR-0005 阶段 2 密度旋钮（可选；不传 = 默认，行为与阶段 1 决策面一致）：
    - `target_gap_us`：当前采样是否已够密的判据（默认 4s 盲区阈值）；
    - `budget_per_minute_s`：每分钟墙钟预算（默认 10，仍过 floor/cap）。
    """
    model_config = ConfigDict(extra="forbid")

    generate: bool = False
    target_gap_us: int | None = Field(default=None, ge=100_000, le=60_000_000)
    budget_per_minute_s: float | None = Field(default=None, ge=1.0, le=120.0)

class PcmChunkRequest(BaseModel):
    """B15 PCM 块确保请求（网格对齐在服务层强制）。"""
    model_config = ConfigDict(extra="forbid")

    start_sample: int

class PcmChunkMediaRequest(BaseModel):
    """B15 PCM 块票据请求（Main → Core admin；Renderer 永不直调）。"""
    model_config = ConfigDict(extra="forbid")

    start_sample: int

class AssetImportRequest(BaseModel):
    grant_id: str
    kind: str | None = None

class AssetRelocateRequest(BaseModel):
    grant_id: str
