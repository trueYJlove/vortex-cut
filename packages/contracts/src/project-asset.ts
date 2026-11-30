import { ArtifactId, AssetId, ContractValidationError, ErrorCode, GrantId, JobId, KeyframeEgressPreviewId, KeyframeGenerationId, MediaId, ModelId, PROTOCOL_VERSION, Page, ProjectId, TranscriptId, TranscriptSegmentId, TranscriptWordId, hasSensitiveKey, isFiniteNumber, isId, isInteger, isLanguage, isNullableString, isRatio, isRecord, isSha256, isString, isTime, oneOf, onlyKeys } from "./primitives.js";



export type ProjectStatus = "active" | "archived" | "missing";

export type AssetKind = "video" | "audio" | "image" | "text";

export type StorageMode = "external" | "managed";

export type AssetAvailability = "available" | "missing" | "changed" | "unsupported";

export type JobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelling"
  | "cancelled"
  | "interrupted";

export type JobKind =
  | "asset_probe"
  | "asset_fingerprint"
  | "proxy"
  | "portrait_sample"
  | "vertical_sample"
  | "model_download"
  | "transcription"
  | "candidate_generation"
  | "timeline_patch_generation"
  | "captions_provider_generation"
  | "authoritative_preview"
  | "final_export"
  | "media_generation"
  | "waveform"
  | "filmstrip"
  | "agent_session"
  | "keyframe_tagging"
  | "cv_analysis"
  | "beat_analysis"
  | "angle_sync";

export type JobStage =
  | "queued"
  | "downloading"
  | "paused"
  | "verifying"
  | "transcribing"
  | "persisting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "preparing"
  | "awaiting_confirmation"
  | "invoking_provider"
  | "validating_candidate"
  | "loading_snapshot"
  | "calling_provider"
  | "validating_response"
  | "applying_patch_in_memory"
  | "computing_diff"
  | "persisting_proposal"
  | (string & {});

export type ModelInstallStatus = "unavailable" | "queued" | "downloading" | "paused" | "verifying" | "ready" | "cancelled" | "failed" | "corrupt";

export type AsrProviderStatus = "unavailable" | "installed" | "corrupt" | "runtime_unavailable";

export type TranscriptStatus = "pending" | "ready" | "stale" | "failed";

export type ProjectPage = Page<Project>;

export type AssetPage = Page<Asset>;

export type JobPage = Page<Job>;


export interface ProjectCanvas {
  width: number;
  height: number;
  fps_num: number;
  fps_den: number;
}


export interface Project {
  project_id: ProjectId;
  name: string;
  status: ProjectStatus;
  canvas: ProjectCanvas;
  root_dir_name: string;
  current_timeline_revision_id: string | null;
  created_at: string;
  updated_at: string;
  last_opened_at: string;
}


export interface FileGrant {
  grant_id: GrantId;
  display_name: string;
  size_bytes: number;
  modified_at: string;
  expires_at: string;
}


export interface MediaStream {
  index: number;
  codec: string;
  width?: number;
  height?: number;
  avg_frame_rate_num?: number;
  avg_frame_rate_den?: number;
  rotation?: number;
  pixel_format?: string;
}


export interface MediaInfo {
  media_id: MediaId;
  display_name: string;
  format_name: string;
  duration_us: number;
  size_bytes: number;
  video_streams: MediaStream[];
  audio_streams: MediaStream[];
}


export type AssetMediaInfo = MediaInfo | Record<string, unknown>;


export interface Asset {
  asset_id: AssetId;
  project_id: ProjectId;
  kind: AssetKind;
  storage_mode: StorageMode;
  display_name: string;
  fingerprint: string;
  size_bytes: number;
  modified_at: string;
  availability: AssetAvailability;
  media_info: AssetMediaInfo | null;
  created_at: string;
  updated_at: string;
}


export interface AssetPresentation {
  asset: Asset;
  media_url: string | null;
}


export interface AssetPresentationPage {
  items: AssetPresentation[];
  next_cursor: string | null;
}


export interface ImportedAsset extends AssetPresentation {
  grant: FileGrant;
}


export interface JobError {
  code: ErrorCode;
  message: string;
  trace_id?: string;
}


export interface JobInput {
  asset_id?: AssetId;
  media_id?: MediaId;
  [key: string]: unknown;
}


export interface Job {
  job_id: JobId;
  project_id: ProjectId | null;
  asset_id: AssetId | null;
  kind: JobKind;
  status: JobStatus;
  stage: JobStage;
  progress: number | null;
  attempt: number;
  model_id: ModelId | null;
  model_revision: string | null;
  input_fingerprint: string | null;
  input: JobInput;
  error: JobError | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  type?: JobKind;
  encoder?: string | null;
  fallback_reason?: string | null;
  artifact_id?: ArtifactId | null;
  artifacts?: Artifact[];
  /** C22 渲染校验细分阶段：preparing/encoding/validating_probe/validating_decode/hashing/publishing；旧 UI 忽略即可。 */
  phase?: string | null;
  /** 细分阶段进度 0..1；null = 该阶段无可靠进度（不定进度，UI 显示活动态）。 */
  phase_progress?: number | null;
}


export interface Artifact {
  artifact_id: ArtifactId;
  id?: ArtifactId;
  kind?: string;
  job_id: JobId;
  display_name: string;
  size_bytes: number;
  sha256: string;
  media_info: MediaInfo;
}


export interface JobUpdatedEvent {
  type: "job.updated";
  event_id?: string;
  occurred_at?: string;
  payload?: {
    job_id: JobId;
    status: JobStatus;
    progress: number | null;
  };
  job?: Job;
}

export type JobEvent = JobUpdatedEvent;


export interface SidecarReady {
  protocol_version: 1;
  port: number;
  pid: number;
  build_version: string;
}


export interface CoreHealth {
  status: "ok";
  protocol_version: 1;
  build_version: string;
  database?: string;
  scheduler?: string;
}


export interface LicenseInfo {
  id: string;
  name: string;
  url: string | null;
  attribution: string | null;
  acceptance_required: boolean;
}


export type ModelSourceKind = "trusted_manifest" | "https";

export interface ModelSource {
  kind: ModelSourceKind;
  display_name: string;
  host: string | null;
  url: string | null;
}


export interface RendererModelFile {
  relative_path: string;
  size_bytes: number;
  sha256: string;
}


export interface InternalModelFile {
  path: string;
  size_bytes: number;
  sha256: string;
  url?: string | null;
}


export interface InternalModelManifest {
  model_id: ModelId;
  provider: string;
  revision: string;
  display_name: string;
  purpose: string;
  download_url: string | null;
  trusted_source_id: string | null;
  size_bytes: number;
  installed_size_bytes: number;
  sha256: string;
  license: LicenseInfo;
  supported_languages: string[];
  supports_word_timestamps: boolean;
  runtime_version: string;
  runtime_requirements: Record<string, unknown>;
  files: InternalModelFile[];
  installed_path: string | null;
  source_file?: string | null;
  manifest_sha256?: string | null;
  created_at: string;
}


export type ModelFile = RendererModelFile;

export type ModelManifest = InternalModelManifest;


export interface ModelSummary {
  model_id: ModelId;
  display_name: string;
  purpose: string;
  provider: string;
  revision: string;
  supported_languages: string[];
  supports_word_timestamps: boolean;
  runtime_version: string;
  model_size_bytes: number;
  installed_size_bytes: number;
  model_sha256: string;
  license: LicenseInfo;
  source: ModelSource;
  requires_network: boolean;
  local_only: true;
  status: ModelInstallStatus;
  provider_status: AsrProviderStatus;
  progress: number | null;
  required_disk_bytes: number;
}


export interface ModelDetail extends ModelSummary {
  runtime_requirements: Record<string, unknown>;
  files: RendererModelFile[];
  available_disk_bytes: number | null;
}


export interface ModelDownloadPage extends Page<ModelSummary> {}

export interface ModelDownloadResponse { model: ModelDetail; job: Job; }

export interface ModelDownloadStatusResponse { model: ModelDetail; job: Job | null; }


export interface TranscriptionCreateInput {
  model_id: ModelId;
  language: string;
  word_timestamps: boolean;
  license_acceptance: string | null;
}

export interface TranscriptionCreateResponse { job: Job; transcript: Transcript | null; }

export interface TranscriptSummary {
  transcript_id: TranscriptId;
  asset_id: AssetId;
  status: TranscriptStatus;
  language: string;
  provider: string;
  model_id: ModelId;
  model_revision: string;
  source_media_fingerprint: string;
  duration_us: number;
  created_at: string;
  updated_at: string;
}

export interface TranscriptPage extends Page<TranscriptSummary> {}


export interface TranscriptWord {
  word_id: TranscriptWordId;
  segment_id: TranscriptSegmentId;
  ordinal: number;
  start_us: number;
  end_us: number;
  text: string;
  confidence: number | null;
}

export interface TranscriptSegment {
  segment_id: TranscriptSegmentId;
  ordinal: number;
  start_us: number;
  end_us: number;
  text: string;
  confidence: number | null;
  words: TranscriptWord[] | null;
}

export interface Transcript {
  transcript_id: TranscriptId;
  asset_id: AssetId;
  status: TranscriptStatus;
  language: string;
  segments: TranscriptSegment[];
  words: TranscriptWord[] | null;
  provider: string;
  model_id: ModelId;
  model_revision: string;
  source_media_fingerprint: string;
  duration_us: number;
  created_at: string;
  updated_at: string;
}


// AI-2（Layer 0）：素材 CV 信号分析——generate=True 登记分析作业；仅 video 素材.
// ADR-0005 阶段 2 密度旋钮（可选；不传 = 默认，决策面与阶段 1 一致）。
export type CvAnalysisStatus = "queued" | "running" | "ready" | "failed" | "stale";

export type CvDensityStatus = "full" | "sparse";

export interface CvAnalysisRequest {
  generate: boolean;
  /** 当前采样是否已够密的判据（默认 4s 盲区阈值；钳制 100ms–60s）。 */
  target_gap_us?: number | null;
  /** 每分钟墙钟预算（默认 10；钳制 1–120）。 */
  budget_per_minute_s?: number | null;
}

export interface CvAnalysisSummary {
  analysis_id: string | null;
  status: CvAnalysisStatus | null;
  job_id: JobId | null;
  algorithm_version: string;
  sample_count: number | null;
  scene_cut_count: number | null;
  signals: string[];
  density_status?: CvDensityStatus | null;
  achieved_max_gap_us?: number | null;
  gap_threshold_us?: number | null;
}

// Wave1 L2：素材节拍网格（beat_grids）——generate=True 登记分析作业
// （FFmpeg PCM 解码 → numpy 检测）；音频/视频素材均可，无音轨 → unavailable。
// beat_sync 规划器的 beats_us 由 Core 从最新 ready 网格注入（_signals_for）。
export type BeatAnalysisStatus = "queued" | "running" | "ready" | "failed" | "stale" | "unavailable";

export interface BeatAnalysisRequest { generate: boolean; }

export interface BeatAnalysisSummary {
  beat_grid_id: string | null;
  status: BeatAnalysisStatus | null;
  job_id: JobId | null;
  bpm: number | null;
  confidence: number | null;
  beat_count: number | null;
  downbeat_count: number | null;
  algorithm_version: string;
  reason: string | null;
}

// W2.1 机位同步（angle_groups / angle_syncs）——只产「机位映射元数据」，
// 不写任何时间线 op（V1 展平属 W2.3，I4/DEC-2）。Renderer 可见面无路径字段。
export type AngleGroupId = string & { readonly __brand: "angle_group_id" };

// 派生状态 missing/stale 由 Core 读时计算，不入库（DB CHECK 只含 5 个落库状态）。
export type AngleSyncStatus =
  | "queued" | "running" | "ready" | "failed" | "unavailable" | "stale" | "missing";

export interface AngleSyncAngle {
  asset_id: AssetId;
  is_reference: boolean;
  status: AngleSyncStatus;
  reason: string | null;
  offset_us: number | null;
  confidence: number | null;
  source: "auto" | "manual" | null;
  stale: boolean;
  recorded_at: string | null;
  pending?: boolean;
  /** Core 侧标注：人工偏移行已失鲜，摘要已回退到自动值（面板据此提示用户）。 */
  manual_stale?: boolean;
}

export interface AngleGroup {
  group_id: AngleGroupId;
  project_id: ProjectId;
  name: string;
  reference_asset_id: AssetId;
  algorithm_version: string;
  angles: AngleSyncAngle[];
  created_at: string;
  updated_at: string;
}

export interface AngleGroupCreateInput {
  name: string;
  reference_asset_id: AssetId;
  member_asset_ids: AssetId[];
}

export interface AngleSyncResponse { job_id: JobId | null; group: AngleGroup; }


// 可视化（阶段 C 稳定性包）：最新 ready 分析的信号样本 sparkline 数据。
export interface CvSample {
  timestamp_us: number;
  scene_cut: boolean;
  motion_energy: number;
  sharpness: number;
  brightness: number;
  audio_energy: number;
}

export interface CvSamplesPage {
  asset_id: AssetId;
  samples: CvSample[];
}

const JOB_STATUSES: JobStatus[] = ["queued", "running", "succeeded", "failed", "cancelling", "cancelled", "interrupted"];

const JOB_KINDS: JobKind[] = ["asset_probe", "asset_fingerprint", "proxy", "portrait_sample", "vertical_sample", "model_download", "transcription", "candidate_generation", "timeline_patch_generation", "captions_provider_generation", "authoritative_preview", "final_export", "media_generation", "waveform", "filmstrip", "agent_session", "cv_analysis", "beat_analysis", "angle_sync", "keyframe_tagging"];

const PROJECT_STATUSES: ProjectStatus[] = ["active", "archived", "missing"];

const ASSET_KINDS: AssetKind[] = ["video", "audio", "image", "text"];

const ASSET_AVAILABILITIES: AssetAvailability[] = ["available", "missing", "changed", "unsupported"];

const MODEL_INSTALL_STATUSES: ModelInstallStatus[] = ["unavailable", "queued", "downloading", "paused", "verifying", "ready", "cancelled", "failed", "corrupt"];

const PROVIDER_STATUSES: AsrProviderStatus[] = ["unavailable", "installed", "corrupt", "runtime_unavailable"];

const TRANSCRIPT_STATUSES: TranscriptStatus[] = ["pending", "ready", "stale", "failed"];


export function isLicenseInfo(value: unknown): value is LicenseInfo {
  if (!isRecord(value)) return false;
  return isString(value.id) && value.id.length > 0 && isString(value.name) && value.name.length > 0 &&
    isNullableString(value.url) && isNullableString(value.attribution) && typeof value.acceptance_required === "boolean";
}

export function isModelSource(value: unknown): value is ModelSource {
  if (!isRecord(value)) return false;
  return oneOf(["trusted_manifest", "https"] as const, value.kind) && isString(value.display_name) &&
    isNullableString(value.host) && isNullableString(value.url);
}

export function isModelFile(value: unknown): value is ModelFile {
  if (!isRecord(value)) return false;
  return isString(value.relative_path) && value.relative_path.length > 0 && !value.relative_path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(value.relative_path) && isInteger(value.size_bytes, 1) && isSha256(value.sha256);
}

export function isInternalModelFile(value: unknown): value is InternalModelFile {
  if (!isRecord(value)) return false;
  return isString(value.path) && value.path.length > 0 && !value.path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(value.path) && isInteger(value.size_bytes, 1) && isSha256(value.sha256) && (value.url === undefined || isNullableString(value.url));
}

function isModelIdentity(value: Record<string, unknown>): boolean {
  return isId(value.model_id) && isString(value.display_name) && value.display_name.length > 0 && isString(value.purpose) &&
    value.purpose.length > 0 && isString(value.provider) && value.provider.length > 0 && isString(value.revision) &&
    value.revision.length > 0 && Array.isArray(value.supported_languages) && value.supported_languages.every(item => isString(item) && item.length > 0) &&
    typeof value.supports_word_timestamps === "boolean" && isString(value.runtime_version) && value.runtime_version.length > 0 &&
    isInteger(value.model_size_bytes, 1) && isInteger(value.installed_size_bytes, 1) && isSha256(value.model_sha256) &&
    isLicenseInfo(value.license) && isModelSource(value.source) && typeof value.requires_network === "boolean" && value.local_only === true &&
    oneOf(MODEL_INSTALL_STATUSES, value.status) && oneOf(PROVIDER_STATUSES, value.provider_status) &&
    (value.progress === null || isRatio(value.progress)) && isInteger(value.required_disk_bytes, 1);
}

export function isModelSummary(value: unknown): value is ModelSummary {
  return isRecord(value) && isModelIdentity(value);
}

export function isModelDetail(value: unknown): value is ModelDetail {
  if (!isModelSummary(value)) return false;
  const detail = value as ModelDetail;
  return isRecord(detail.runtime_requirements) && Array.isArray(detail.files) && detail.files.every(isModelFile) &&
    (detail.available_disk_bytes === null || isInteger(detail.available_disk_bytes, 0)) && !hasSensitiveKey(detail) && !Object.prototype.hasOwnProperty.call(detail, "installed_path");
}

export function isInternalModelManifest(value: unknown): value is InternalModelManifest {
  if (!isRecord(value)) return false;
  return isId(value.model_id) && isString(value.provider) && isString(value.revision) && isString(value.display_name) && isString(value.purpose) && isNullableString(value.download_url) &&
    isNullableString(value.trusted_source_id) && isInteger(value.size_bytes, 1) && isInteger(value.installed_size_bytes, 1) &&
    isSha256(value.sha256) && isLicenseInfo(value.license) && Array.isArray(value.supported_languages) &&
    value.supported_languages.every(isLanguage) && typeof value.supports_word_timestamps === "boolean" && isString(value.runtime_version) &&
    isRecord(value.runtime_requirements) && Array.isArray(value.files) && value.files.every(isInternalModelFile) &&
    isNullableString(value.installed_path) && (value.source_file === undefined || isNullableString(value.source_file)) &&
    (value.manifest_sha256 === undefined || isNullableString(value.manifest_sha256)) && isTime(value.created_at);
}

export const isModelManifest = isInternalModelManifest;


export function isSidecarReady(value: unknown): value is SidecarReady {
  if (!isRecord(value)) return false;
  return value.protocol_version === PROTOCOL_VERSION && isFiniteNumber(value.port) && value.port > 0 && value.port < 65536 &&
    Number.isInteger(value.port) && isFiniteNumber(value.pid) && value.pid > 0 && Number.isInteger(value.pid) && isString(value.build_version) && value.build_version.length > 0;
}


export function isJobStatus(value: unknown): value is JobStatus { return oneOf(JOB_STATUSES, value); }

export function isProjectStatus(value: unknown): value is ProjectStatus { return oneOf(PROJECT_STATUSES, value); }

export function isAssetKind(value: unknown): value is AssetKind { return oneOf(ASSET_KINDS, value); }

export function isAssetAvailability(value: unknown): value is AssetAvailability { return oneOf(ASSET_AVAILABILITIES, value); }

export function isJobKind(value: unknown): value is JobKind { return oneOf(JOB_KINDS, value); }


export function isFileGrant(value: unknown): value is FileGrant {
  if (!isRecord(value)) return false;
  return isId(value.grant_id) && isString(value.display_name) && isFiniteNumber(value.size_bytes) && isTime(value.modified_at) && isTime(value.expires_at);
}


export function isProject(value: unknown): value is Project {
  if (!isRecord(value) || !isId(value.project_id) || !isString(value.name) || !isProjectStatus(value.status)) return false;
  const canvas = value.canvas;
  return isRecord(canvas) && isFiniteNumber(canvas.width) && isFiniteNumber(canvas.height) && isFiniteNumber(canvas.fps_num) && isFiniteNumber(canvas.fps_den) &&
    isString(value.root_dir_name) && (value.current_timeline_revision_id === null || isString(value.current_timeline_revision_id)) && isTime(value.created_at) && isTime(value.updated_at) && isTime(value.last_opened_at);
}


export function isAsset(value: unknown): value is Asset {
  if (!isRecord(value)) return false;
  return isId(value.asset_id) && isId(value.project_id) && isAssetKind(value.kind) && oneOf(["external", "managed"] as const, value.storage_mode) && isString(value.display_name) && isString(value.fingerprint) && isFiniteNumber(value.size_bytes) &&
    (value.modified_at === null || isTime(value.modified_at)) && isAssetAvailability(value.availability) && (value.media_info === null || isRecord(value.media_info)) && isTime(value.created_at) && isTime(value.updated_at);
}


export function isJob(value: unknown): value is Job {
  if (!isRecord(value) || !isId(value.job_id) || !(value.project_id === null || isId(value.project_id)) || !(value.asset_id === null || isId(value.asset_id)) || !isJobKind(value.kind) || !isJobStatus(value.status) || !isString(value.stage) ||
    !(value.progress === null || isFiniteNumber(value.progress)) || !Number.isInteger(value.attempt) || !isRecord(value.input) || !(value.error === null || isRecord(value.error)) || !isTime(value.created_at) || !isTime(value.updated_at) ||
    !(value.started_at === null || isTime(value.started_at)) || !(value.finished_at === null || isTime(value.finished_at)) ||
    !(value.model_id === null || isId(value.model_id)) || !(value.model_revision === null || isString(value.model_revision)) ||
    !(value.input_fingerprint === null || isString(value.input_fingerprint))) return false;
  if (value.progress !== null && !isRatio(value.progress)) return false;
  if (!isInteger(value.attempt, 1)) return false;
  // C22 可选细分阶段：出现时 phase 为非空字符串、phase_progress 为空或 0..1。
  if (value.phase !== undefined && value.phase !== null && !(typeof value.phase === "string" && value.phase.length > 0)) return false;
  if (value.phase_progress !== undefined && value.phase_progress !== null && !isRatio(value.phase_progress)) return false;
  return !hasSensitiveKey(value) && (value.error === null || (isString(value.error.code) && isString(value.error.message)));
}


function isTranscriptWord(value: unknown, segment?: TranscriptSegment): value is TranscriptWord {
  if (!isRecord(value) || !isId(value.word_id) || !isId(value.segment_id) || !isInteger(value.ordinal) || !isInteger(value.start_us) ||
    !isInteger(value.end_us, 1) || value.end_us <= value.start_us || !isString(value.text) || !(value.confidence === null || isRatio(value.confidence))) return false;
  return !segment || (value.segment_id === segment.segment_id && value.start_us >= segment.start_us && value.end_us <= segment.end_us);
}

export function isTranscriptSegment(value: unknown, durationUs?: number): value is TranscriptSegment {
  if (!isRecord(value) || !isId(value.segment_id) || !isInteger(value.ordinal) || !isInteger(value.start_us) || !isInteger(value.end_us, 1) ||
    value.end_us <= value.start_us || !isString(value.text) || !(value.confidence === null || isRatio(value.confidence)) ||
    !(value.words === null || Array.isArray(value.words))) return false;
  if (durationUs !== undefined && value.end_us > durationUs) return false;
  return value.words === null || value.words.every(item => isTranscriptWord(item, value as unknown as TranscriptSegment));
}

export function isTranscript(value: unknown): value is Transcript {
  if (!isRecord(value) || !isId(value.transcript_id) || !isId(value.asset_id) || !oneOf(TRANSCRIPT_STATUSES, value.status) ||
    !isString(value.language) || !Array.isArray(value.segments) || !(value.words === null || Array.isArray(value.words)) ||
    !isString(value.provider) || !isId(value.model_id) || !isString(value.model_revision) || !isString(value.source_media_fingerprint) ||
    !isInteger(value.duration_us, 0) || !isTime(value.created_at) || !isTime(value.updated_at)) return false;
  const durationUs = value.duration_us;
  if (!isInteger(durationUs, 0) || !value.segments.every(item => isTranscriptSegment(item, durationUs))) return false;
  for (let index = 1; index < value.segments.length; index += 1) {
    const previous = value.segments[index - 1];
    const current = value.segments[index];
    if (current.start_us < previous.start_us || (current.start_us === previous.start_us && current.ordinal < previous.ordinal)) return false;
  }
  if (value.words !== null && !value.words.every(item => isTranscriptWord(item))) return false;
  return true;
}

export function isTranscriptSummary(value: unknown): value is TranscriptSummary {
  if (!isRecord(value)) return false;
  return isId(value.transcript_id) && isId(value.asset_id) && oneOf(TRANSCRIPT_STATUSES, value.status) && isString(value.language) &&
    isString(value.provider) && isId(value.model_id) && isString(value.model_revision) && isString(value.source_media_fingerprint) &&
    isInteger(value.duration_us, 0) && isTime(value.created_at) && isTime(value.updated_at);
}


export function isJobEvent(value: unknown): value is JobUpdatedEvent {
  if (!isRecord(value) || value.type !== "job.updated") return false;
  if (value.job !== undefined && !isJob(value.job)) return false;
  if (value.payload === undefined) return true;
  return isRecord(value.payload) && isId(value.payload.job_id) && isJobStatus(value.payload.status) && (value.payload.progress === null || isFiniteNumber(value.payload.progress));
}


const CV_ANALYSIS_STATUSES = ["queued", "running", "ready", "failed", "stale"] as const;

function isCvAnalysisStatus(value: unknown): value is CvAnalysisStatus {
  return typeof value === "string" && (CV_ANALYSIS_STATUSES as readonly string[]).includes(value);
}


export function isCvAnalysisSummary(value: unknown): value is CvAnalysisSummary {
  if (!isRecord(value)) return false;
  if (value.analysis_id !== null && !(typeof value.analysis_id === "string" && value.analysis_id.length > 0)) return false;
  if (value.status !== null && !isCvAnalysisStatus(value.status)) return false;
  if (value.job_id !== null && !isId(value.job_id)) return false;
  if (!(typeof value.algorithm_version === "string" && value.algorithm_version.length > 0)) return false;
  if (value.sample_count !== null && !isFiniteNumber(value.sample_count)) return false;
  if (value.scene_cut_count !== null && !isFiniteNumber(value.scene_cut_count)) return false;
  return Array.isArray(value.signals) && value.signals.every(item => typeof item === "string" && item.length > 0);
}


function isCvSample(value: unknown): value is CvSample {
  if (!isRecord(value)) return false;
  if (!isFiniteNumber(value.timestamp_us) || typeof value.scene_cut !== "boolean") return false;
  return ["motion_energy", "sharpness", "brightness", "audio_energy"].every(key => isFiniteNumber(value[key]) && value[key] >= 0 && value[key] <= 1);
}


export function isCvSamplesPage(value: unknown): value is CvSamplesPage {
  if (!isRecord(value) || !isId(value.asset_id)) return false;
  return Array.isArray(value.samples) && value.samples.every(isCvSample);
}


export function parseCvSamplesPage(value: unknown): CvSamplesPage {
  if (!isCvSamplesPage(value)) throw new ContractValidationError("CvSamplesPage");
  return value;
}


export function parseCvAnalysisSummary(value: unknown): CvAnalysisSummary {
  if (!isCvAnalysisSummary(value)) throw new ContractValidationError("CvAnalysisSummary");
  return value;
}


const BEAT_ANALYSIS_STATUSES = ["queued", "running", "ready", "failed", "stale", "unavailable"] as const;

function isBeatAnalysisStatus(value: unknown): value is BeatAnalysisStatus {
  return typeof value === "string" && (BEAT_ANALYSIS_STATUSES as readonly string[]).includes(value);
}


export function isBeatAnalysisSummary(value: unknown): value is BeatAnalysisSummary {
  if (!isRecord(value)) return false;
  if (value.beat_grid_id !== null && !(typeof value.beat_grid_id === "string" && value.beat_grid_id.length > 0)) return false;
  if (value.status !== null && !isBeatAnalysisStatus(value.status)) return false;
  if (value.job_id !== null && !isId(value.job_id)) return false;
  if (value.bpm !== null && !isFiniteNumber(value.bpm)) return false;
  if (value.confidence !== null && !isFiniteNumber(value.confidence)) return false;
  if (value.beat_count !== null && !isFiniteNumber(value.beat_count)) return false;
  if (value.downbeat_count !== null && !isFiniteNumber(value.downbeat_count)) return false;
  if (!(typeof value.algorithm_version === "string" && value.algorithm_version.length > 0)) return false;
  return value.reason === null || typeof value.reason === "string";
}


const ANGLE_SYNC_STATUSES = ["queued", "running", "ready", "failed", "unavailable", "stale", "missing"] as const;

function isAngleSyncStatus(value: unknown): value is AngleSyncStatus {
  return typeof value === "string" && (ANGLE_SYNC_STATUSES as readonly string[]).includes(value);
}

function isAngleSyncAngle(value: unknown): value is AngleSyncAngle {
  if (!isRecord(value) || !isId(value.asset_id) || typeof value.is_reference !== "boolean") return false;
  if (!isAngleSyncStatus(value.status) || typeof value.stale !== "boolean") return false;
  if (value.reason !== null && typeof value.reason !== "string") return false;
  if (value.offset_us !== null && !isFiniteNumber(value.offset_us)) return false;
  if (value.confidence !== null && !isFiniteNumber(value.confidence)) return false;
  if (value.source !== null && !oneOf(["auto", "manual"], value.source)) return false;
  if (value.recorded_at !== null && typeof value.recorded_at !== "string") return false;
  if (value.manual_stale !== undefined && typeof value.manual_stale !== "boolean") return false;
  return value.pending === undefined || typeof value.pending === "boolean";
}

export function isAngleGroup(value: unknown): value is AngleGroup {
  if (!isRecord(value) || !isId(value.group_id) || !isId(value.project_id)) return false;
  if (typeof value.name !== "string" || value.name.length === 0) return false;
  if (!isId(value.reference_asset_id)) return false;
  // 与 CvAnalysisSummary / BeatAnalysisSummary 同口径：版本号必须是 string
  // （P74：Core 出 int 而契约要 string，两端各自绿、真实接线必红）。
  if (!(typeof value.algorithm_version === "string" && value.algorithm_version.length > 0)) return false;
  if (typeof value.created_at !== "string" || typeof value.updated_at !== "string") return false;
  return Array.isArray(value.angles) && value.angles.length > 0 && value.angles.every(isAngleSyncAngle);
}

export interface SemanticIndexSummary {
  index_id: string | null;
  status: string | null;
  job_id: string | null;
  frame_count: number | null;
  algorithm_version: number | null;
  model_id: string | null;
  reason: string | null;
}


export interface SemanticSearchHit {
  asset_id: string;
  score: number;
}


export interface SemanticSearchResponse {
  query: string;
  hits: SemanticSearchHit[];
}


export function parseSemanticIndexSummary(value: unknown): SemanticIndexSummary {
  if (!isRecord(value)) throw new ContractValidationError("SemanticIndexSummary");
  const num = (v: unknown) => v === null || typeof v === "number";
  const str = (v: unknown) => v === null || typeof v === "string";
  if (!str(value.index_id) || !str(value.status) || !str(value.job_id)) {
    throw new ContractValidationError("SemanticIndexSummary");
  }
  if (!num(value.frame_count) || !num(value.algorithm_version)) {
    throw new ContractValidationError("SemanticIndexSummary");
  }
  if (!str(value.model_id) || !str(value.reason)) {
    throw new ContractValidationError("SemanticIndexSummary");
  }
  return value as unknown as SemanticIndexSummary;
}


export function parseSemanticSearchResponse(value: unknown): SemanticSearchResponse {
  if (!isRecord(value) || typeof value.query !== "string") {
    throw new ContractValidationError("SemanticSearchResponse");
  }
  if (!Array.isArray(value.hits)) throw new ContractValidationError("SemanticSearchResponse");
  for (const hit of value.hits) {
    if (!isRecord(hit) || !isId(hit.asset_id)) {
      throw new ContractValidationError("SemanticSearchResponse");
    }
    if (typeof hit.score !== "number" || !Number.isFinite(hit.score)) {
      throw new ContractValidationError("SemanticSearchResponse");
    }
  }
  return value as unknown as SemanticSearchResponse;
}


export function parseAngleGroup(value: unknown): AngleGroup {
  if (!isAngleGroup(value)) throw new ContractValidationError("AngleGroup");
  return value;
}

export function parseAngleSyncResponse(value: unknown): AngleSyncResponse {
  if (!isRecord(value) || !isAngleGroup(value.group)) throw new ContractValidationError("AngleSyncResponse");
  if (value.job_id !== null && !isId(value.job_id)) throw new ContractValidationError("AngleSyncResponse");
  return value as unknown as AngleSyncResponse;
}


export function parseBeatAnalysisSummary(value: unknown): BeatAnalysisSummary {
  if (!isBeatAnalysisSummary(value)) throw new ContractValidationError("BeatAnalysisSummary");
  return value;
}


export function parseSidecarReadyLine(line: string): SidecarReady {
  const prefix = "AIVS_READY ";
  if (!line.startsWith(prefix)) throw new ContractValidationError("SidecarReady", "Missing AIVS_READY prefix");
  let value: unknown;
  try { value = JSON.parse(line.slice(prefix.length)); } catch { throw new ContractValidationError("SidecarReady", "Invalid JSON"); }
  if (!isSidecarReady(value)) throw new ContractValidationError("SidecarReady");
  return value;
}


export function parseProject(value: unknown): Project {
  if (!isProject(value)) throw new ContractValidationError("Project");
  return value;
}

export function parseAsset(value: unknown): Asset {
  if (!isAsset(value)) throw new ContractValidationError("Asset");
  return value;
}

export function parseFileGrant(value: unknown): FileGrant {
  if (!isFileGrant(value)) throw new ContractValidationError("FileGrant");
  return value;
}

export function parseJob(value: unknown): Job {
  if (!isJob(value)) throw new ContractValidationError("Job");
  return value;
}

export function parseModelSummary(value: unknown): ModelSummary { if (!isModelSummary(value)) throw new ContractValidationError("ModelSummary"); return value; }

export function parseModelDetail(value: unknown): ModelDetail { if (!isModelDetail(value)) throw new ContractValidationError("ModelDetail"); return value; }

export function parseInternalModelManifest(value: unknown): InternalModelManifest { if (!isInternalModelManifest(value)) throw new ContractValidationError("InternalModelManifest"); return value; }

export function parseTranscript(value: unknown): Transcript { if (!isTranscript(value)) throw new ContractValidationError("Transcript"); return value; }

export function parseTranscriptSummary(value: unknown): TranscriptSummary { if (!isTranscriptSummary(value)) throw new ContractValidationError("TranscriptSummary"); return value; }

/** B4：ASS &Haabbggrr 颜色格式（十六进制，总长 10）。 */
export function isAssColor(value: unknown): value is string {
  return isString(value) && /^&H[0-9A-Fa-f]{8}$/.test(value);
}


export type KeyframeSamplingMode = "scene_cut" | "interval_only";

export type KeyframeSourceReason = "scene_cut" | "interval";


/** 逐帧元数据。
 *
 * 刻意分成 payload_* 与 thumbnail_* 两套（规划门 §3.2 / A12）：
 * payload_* 描述**将外传给 Provider 的字节**，thumbnail_* 只用于界面呈现。
 * 若只给一套字段，就无法表达「用户看到的 ≠ 发出去的」，审计保真形同虚设。
 */
export interface KeyframePreviewFrame {
  frame_index: number;
  timestamp_us: number;
  source_reason: KeyframeSourceReason;
  payload_width: number;
  payload_height: number;
  payload_bytes: number;
  payload_sha256: string;
  thumbnail_width: number;
  thumbnail_height: number;
  thumbnail_bytes: number;
  thumbnail_sha256: string;
}


export interface KeyframeEgressPreview {
  keyframe_egress_preview_id: KeyframeEgressPreviewId;
  frames: KeyframePreviewFrame[];
  excluded_frames: number[];
  sampling_mode: KeyframeSamplingMode;
  covered_scene_cuts: number;
  /** 实测外传字节合计（A6 要求实测，不是推算 token）。 */
  total_frame_bytes: number;
  payload_sha256: string;
  expires_at: string;
}


export interface KeyframeEgressCreateInput {
  payload_sha256: string;
}


export interface KeyframeEgressCreateResponse {
  keyframe_generation_id: KeyframeGenerationId;
  status: string;
  consent_id: string;
}


export interface KeyframeEgressExcludeInput {
  frame_indices: number[];
}


export interface FrameTag {
  frame_index: number;
  timestamp_us: number;
  labels: string[];
  notes: string | null;
}


export interface AssetFrameTagsSummary {
  asset_id: AssetId;
  status: "ready" | "unavailable" | "failed" | "stale" | null;
  reason: string | null;
  vocabulary_version: number | null;
  tags: FrameTag[];
  /** 词表外标签计数（规划门 §3.4：一律改道 notes，不阻断落库）。 */
  vocabulary_violations: number;
}


export function parseKeyframePreviewFrame(value: unknown): KeyframePreviewFrame {
  if (!isRecord(value)) throw new ContractValidationError("KeyframePreviewFrame");
  if (!isInteger(value.frame_index) || !isInteger(value.timestamp_us)) {
    throw new ContractValidationError("KeyframePreviewFrame");
  }
  if (value.source_reason !== "scene_cut" && value.source_reason !== "interval") {
    throw new ContractValidationError("KeyframePreviewFrame");
  }
  for (const key of ["payload_width", "payload_height", "payload_bytes",
                     "thumbnail_width", "thumbnail_height", "thumbnail_bytes"] as const) {
    if (!isInteger(value[key], 1)) throw new ContractValidationError("KeyframePreviewFrame");
  }
  if (!isSha256(value.payload_sha256) || !isSha256(value.thumbnail_sha256)) {
    throw new ContractValidationError("KeyframePreviewFrame");
  }
  return value as unknown as KeyframePreviewFrame;
}


export function parseKeyframeEgressPreview(value: unknown): KeyframeEgressPreview {
  if (!isRecord(value)) throw new ContractValidationError("KeyframeEgressPreview");
  if (!isId(value.keyframe_egress_preview_id)) {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  if (!Array.isArray(value.frames) || value.frames.length === 0) {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  for (const frame of value.frames) parseKeyframePreviewFrame(frame);
  if (!Array.isArray(value.excluded_frames)) {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  for (const index of value.excluded_frames) {
    if (!isInteger(index)) throw new ContractValidationError("KeyframeEgressPreview");
  }
  if (value.sampling_mode !== "scene_cut" && value.sampling_mode !== "interval_only") {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  if (!isInteger(value.covered_scene_cuts) || !isInteger(value.total_frame_bytes)) {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  if (!isSha256(value.payload_sha256) || !isTime(value.expires_at)) {
    throw new ContractValidationError("KeyframeEgressPreview");
  }
  return value as unknown as KeyframeEgressPreview;
}


export function parseKeyframeEgressCreateResponse(value: unknown): KeyframeEgressCreateResponse {
  if (!isRecord(value)) throw new ContractValidationError("KeyframeEgressCreateResponse");
  if (!isId(value.keyframe_generation_id) || !isString(value.status) || !isId(value.consent_id)) {
    throw new ContractValidationError("KeyframeEgressCreateResponse");
  }
  return value as unknown as KeyframeEgressCreateResponse;
}


const KEYFRAME_GENERATION_STATES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;

export type KeyframeGenerationState = (typeof KEYFRAME_GENERATION_STATES)[number];


/** create 之后的生成状态（Core `GET .../keyframe-generations/{id}` 的响应）。
 *
 * 键集合是**冻结契约**：Core 与桌面端按同一组键对齐，多一个或少一个都算破坏，
 * 因此解析器同时校验 onlyKeys 与每个键的可空性（缺键 ⇒ 必失败）。
 */
export interface KeyframeGenerationStatus {
  keyframe_generation_id: KeyframeGenerationId;
  status: KeyframeGenerationState;
  frame_count: number | null;
  vocabulary_violations: number | null;
  vocabulary_version: number | null;
  error_code: string | null;
}


export function parseKeyframeGenerationStatus(value: unknown): KeyframeGenerationStatus {
  if (!isRecord(value)) throw new ContractValidationError("KeyframeGenerationStatus");
  if (!onlyKeys(value, [
    "keyframe_generation_id", "status", "frame_count",
    "vocabulary_violations", "vocabulary_version", "error_code",
  ])) throw new ContractValidationError("KeyframeGenerationStatus");
  if (!isId(value.keyframe_generation_id) || !oneOf(KEYFRAME_GENERATION_STATES, value.status)) {
    throw new ContractValidationError("KeyframeGenerationStatus");
  }
  // 可空数值：null 合法，缺键（undefined）不合法——键集合因此是精确的。
  for (const key of ["frame_count", "vocabulary_violations", "vocabulary_version"] as const) {
    if (value[key] !== null && !isInteger(value[key])) throw new ContractValidationError("KeyframeGenerationStatus");
  }
  if (!isNullableString(value.error_code)) throw new ContractValidationError("KeyframeGenerationStatus");
  return value as unknown as KeyframeGenerationStatus;
}


export interface FrameTagHit extends FrameTag {
  asset_id: AssetId;
}


export interface FrameTagFilterResponse {
  label: string;
  hits: FrameTagHit[];
}


export function parseFrameTagFilterResponse(value: unknown): FrameTagFilterResponse {
  if (!isRecord(value) || !isString(value.label) || !Array.isArray(value.hits)) {
    throw new ContractValidationError("FrameTagFilterResponse");
  }
  for (const hit of value.hits) {
    if (!isRecord(hit) || !isId(hit.asset_id)) {
      throw new ContractValidationError("FrameTagFilterResponse");
    }
    if (!isInteger(hit.frame_index) || !isInteger(hit.timestamp_us)) {
      throw new ContractValidationError("FrameTagFilterResponse");
    }
    if (!Array.isArray(hit.labels) || !hit.labels.every(isString)) {
      throw new ContractValidationError("FrameTagFilterResponse");
    }
    if (!isNullableString(hit.notes)) {
      throw new ContractValidationError("FrameTagFilterResponse");
    }
  }
  return value as unknown as FrameTagFilterResponse;
}


export function parseAssetFrameTagsSummary(value: unknown): AssetFrameTagsSummary {
  if (!isRecord(value) || !isId(value.asset_id)) {
    throw new ContractValidationError("AssetFrameTagsSummary");
  }
  const statuses = ["ready", "unavailable", "failed", "stale", null];
  if (!statuses.includes(value.status as never)) {
    throw new ContractValidationError("AssetFrameTagsSummary");
  }
  if (!Array.isArray(value.tags)) throw new ContractValidationError("AssetFrameTagsSummary");
  for (const tag of value.tags) {
    if (!isRecord(tag) || !isInteger(tag.frame_index) || !isInteger(tag.timestamp_us)) {
      throw new ContractValidationError("AssetFrameTagsSummary");
    }
    if (!Array.isArray(tag.labels) || !tag.labels.every(isString)) {
      throw new ContractValidationError("AssetFrameTagsSummary");
    }
    if (!isNullableString(tag.notes)) {
      throw new ContractValidationError("AssetFrameTagsSummary");
    }
  }
  if (!isInteger(value.vocabulary_violations)) {
    throw new ContractValidationError("AssetFrameTagsSummary");
  }
  return value as unknown as AssetFrameTagsSummary;
}



// WP-P232：素材级缩略图预抽（filmstrip sprite）
export interface FilmstripEntryResponse {
  cache_key: string;
  step_ms: number;
  status: "queued" | "building" | "ready" | "failed" | null;
  job_id: string | null;
  size_bytes: number | null;
}

export interface FilmstripEntryRequest {
  step_ms: number;
  generate: boolean;
}

export interface FilmstripMediaResponse {
  media_url: string;
  cache_key: string;
  step_ms: number;
  cell_w: number;
  cell_h: number;
  count: number;
  duration_us: number;
  size_bytes: number;
}


const FILMSTRIP_CACHE_KEY = /^sha256:[a-f0-9]{64}$/;

const FILMSTRIP_STEP_MS_MAX = 3_600_000;

export function isFilmstripEntryResponse(value: unknown): value is FilmstripEntryResponse {
  return isRecord(value) && !hasSensitiveKey(value)
    && onlyKeys(value, ["cache_key", "step_ms", "status", "job_id", "size_bytes"])
    && isString(value.cache_key) && FILMSTRIP_CACHE_KEY.test(value.cache_key)
    && isInteger(value.step_ms, 1) && value.step_ms <= FILMSTRIP_STEP_MS_MAX
    && (value.status === null || ["queued", "building", "ready", "failed"].includes(String(value.status)))
    && (value.job_id === null || isId(value.job_id))
    && (value.size_bytes === null || isInteger(value.size_bytes));
}

export function isFilmstripEntryRequest(value: unknown): value is FilmstripEntryRequest {
  return isRecord(value) && !hasSensitiveKey(value)
    && onlyKeys(value, ["step_ms", "generate"])
    && isInteger(value.step_ms, 1) && value.step_ms <= FILMSTRIP_STEP_MS_MAX
    && typeof value.generate === "boolean";
}

export function isFilmstripMediaResponse(value: unknown): value is FilmstripMediaResponse {
  return isRecord(value) && !hasSensitiveKey(value)
    && onlyKeys(value, ["media_url", "cache_key", "step_ms", "cell_w", "cell_h", "count", "duration_us", "size_bytes"])
    && isString(value.media_url) && /^aivideo:\/\/media\/[A-Za-z0-9_-]{32,128}$/.test(value.media_url)
    && isString(value.cache_key) && FILMSTRIP_CACHE_KEY.test(value.cache_key)
    && isInteger(value.step_ms, 1) && value.step_ms <= FILMSTRIP_STEP_MS_MAX
    && isInteger(value.cell_w, 1) && isInteger(value.cell_h, 1)
    && isInteger(value.count) && isInteger(value.duration_us) && isInteger(value.size_bytes);
}

export function parseFilmstripEntryResponse(value: unknown): FilmstripEntryResponse {
  if (!isFilmstripEntryResponse(value)) throw new ContractValidationError("FilmstripEntryResponse");
  return value;
}

export function parseFilmstripEntryRequest(value: unknown): FilmstripEntryRequest {
  if (!isFilmstripEntryRequest(value)) throw new ContractValidationError("FilmstripEntryRequest");
  return value;
}

export function parseFilmstripMediaResponse(value: unknown): FilmstripMediaResponse {
  if (!isFilmstripMediaResponse(value)) throw new ContractValidationError("FilmstripMediaResponse");
  return value;
}