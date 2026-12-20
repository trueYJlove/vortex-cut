import { ContractValidationError, DestinationGrantId, DirectoryGrantId, ErrorCode, ExportBatchId, ExportBatchItemId, ExportRecordId, JobId, Page, PlatformPresetId, ProjectId, ReframeExportBatchId, ReframeExportBatchItemId, RenderArtifactId, RenditionPresetId, RenditionReframeSnapshotId, RenditionSnapshotId, TimelineClipId, TimelineRevisionId, hasSensitiveKey, isBriefText, isDirectoryGrantId, isExportBatchId, isExportBatchItemId, isId, isInteger, isNullableString, isPlatformPresetId, isRatio, isRecord, isReframeExportBatchId, isReframeExportBatchItemId, isRenditionPresetId, isRenditionReframeSnapshotId, isRenditionSnapshotId, isSha256, isString, isTime, oneOf, onlyKeys } from "./primitives.js";
import { Job, isJob } from "./project-asset.js";
import { TimelineState, isActiveTimelineTransition, isTimelineDraft, isTimelineRevision } from "./timeline.js";




export interface RendererSession {
  token: string;
  expires_with_process: true;
  scopes: string[];
}

export type RenderMode = "authoritative_preview" | "final_export";

export type RenderArtifactStatus = "ready" | "stale";

export type ExportStatus = "succeeded" | "missing";

export type EncoderMode = "auto" | "software";

/** 导出画质分层（M2 第四梯队）：码率倍率 standard=×1 high=×1.5 ultra=×2.2。 */
export type ExportQuality = "standard" | "high" | "ultra";

export const EXPORT_QUALITIES = ["standard", "high", "ultra"] as const;

/** 导出分辨率档（2026-09-23 剪映式导出弹窗）：短边口径；"original" 跟随素材最大分辨率。
 *  与工具栏 OutputRatio 正交：比例管画面形状、分辨率管输出像素数。 */
export type ExportResolution = "480p" | "720p" | "1080p" | "2k" | "4k" | "original";

export const EXPORT_RESOLUTIONS: ExportResolution[] = ["480p", "720p", "1080p", "2k", "4k", "original"];

export function isExportResolution(value: unknown): value is ExportResolution { return oneOf(EXPORT_RESOLUTIONS, value); }

/** 导出帧率（恒定帧率；默认 30 与既有管线一致）。 */
export type ExportFrameRate = 24 | 25 | 30 | 60;

export const EXPORT_FRAME_RATES: ExportFrameRate[] = [24, 25, 30, 60];

export function isExportFrameRate(value: unknown): value is ExportFrameRate { return typeof value === "number" && EXPORT_FRAME_RATES.includes(value as ExportFrameRate); }

/** 工具栏"比例"下拉可选值；"fit" 表示跟随时间线默认画幅。 */
export type OutputRatio = "fit" | "169" | "916" | "11" | "43" | "34";

export const OUTPUT_RATIOS: OutputRatio[] = ["fit", "169", "916", "11", "43", "34"];

export function isOutputRatio(value: unknown): value is OutputRatio { return oneOf(OUTPUT_RATIOS, value); }

export type LegacyRenderProfileId = "preview-portrait-v1" | "export-portrait-v1";

export type TargetRenderProfileId = "preview-portrait-9x16-v1" | "export-portrait-9x16-v1" | "preview-landscape-16x9-v1" | "export-landscape-16x9-v1";

// 前端"比例"下拉 → 权威预览/导出渲染档位（与 aivs_core.rendering.plan 保持一致）。
export type RatioRenderProfileId = "preview-169-v1" | "preview-916-v1" | "preview-11-v1" | "preview-43-v1" | "preview-34-v1" | "export-169-v1" | "export-916-v1" | "export-11-v1" | "export-43-v1" | "export-34-v1";

export type PreviewRenderProfileId = "preview-portrait-v1" | "preview-portrait-9x16-v1" | "preview-landscape-16x9-v1" | "preview-169-v1" | "preview-916-v1" | "preview-11-v1" | "preview-43-v1" | "preview-34-v1";

export type RenderProfileId = LegacyRenderProfileId | TargetRenderProfileId | RatioRenderProfileId;

export type ExportRenderProfileId = "export-portrait-v1" | "export-portrait-9x16-v1" | "export-landscape-16x9-v1" | "export-169-v1" | "export-916-v1" | "export-11-v1" | "export-43-v1" | "export-34-v1";


export interface RenderedMediaInfo {
  duration_us: number;
  format_name: string;
  video: { codec: string; width: number; height: number; pixel_format: string; fps_num: number; fps_den: number };
  audio: { codec: string; sample_rate: number; channels: number } | null;
}

export interface RenderArtifact {
  render_artifact_id: RenderArtifactId;
  project_id: ProjectId;
  timeline_revision_id: TimelineRevisionId;
  kind: RenderMode;
  status: RenderArtifactStatus;
  content_fingerprint: string;
  profile_id: RenderProfileId;
  display_name: string;
  size_bytes: number;
  sha256: string;
  media_info: RenderedMediaInfo;
  encoder: string;
  fallback_reason: string | null;
  created_at: string;
}

export interface AuthoritativePreview extends RenderArtifact {
  kind: "authoritative_preview";
  profile_id: PreviewRenderProfileId;
}

export interface ExportRecord {
  export_record_id: ExportRecordId;
  project_id: ProjectId;
  timeline_revision_id: TimelineRevisionId;
  render_artifact_id: RenderArtifactId;
  status: ExportStatus;
  profile_id: ExportRenderProfileId;
  destination_display_name: string;
  size_bytes: number;
  sha256: string;
  media_info: RenderedMediaInfo;
  encoder: string;
  fallback_reason: string | null;
  created_at: string;
}

export interface DestinationGrant {
  destination_grant_id: DestinationGrantId;
  display_name: string;
  /** 目录展示串（用户经原生对话框自选的回显路径；导出弹窗保存位置行拼接用）。 */
  directory_display?: string;
  extension: ".mp4";
  overwrite_authorized: boolean;
  expires_at: string;
}

export interface PreviewCreateInput { timeline_revision_id?: TimelineRevisionId; encoder_mode?: EncoderMode; output_ratio?: OutputRatio; }

export interface PreviewCreateResponse { job: Job | null; preview: AuthoritativePreview | null; reused: boolean; }

export interface ExportCreateInput { timeline_revision_id?: TimelineRevisionId; destination_grant_id: DestinationGrantId; encoder_mode?: EncoderMode; output_ratio?: OutputRatio; quality?: ExportQuality; resolution?: ExportResolution; frame_rate?: ExportFrameRate; }

export interface ExportCreateResponse { job: Job; export_record: ExportRecord | null; }

export type AuthoritativePreviewPage = Page<AuthoritativePreview>;

export type ExportRecordPage = Page<ExportRecord>;


/** Stage 3A targeted rendition contracts.  These DTOs intentionally contain no
 * filesystem location, caption content, provider data, or unrestricted URL. */
export type LayoutPolicy = "preserve_timeline" | "fit_all" | "crop_fill_all" | "blurred_background_all";

export type RenditionWarningCode = "CENTER_CROP_MAY_HIDE_CONTENT" | "LETTERBOX_EXPECTED" | "PILLARBOX_EXPECTED";

export type ExportBatchItemStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";

export type ExportBatchStatus = "queued" | "running" | "succeeded" | "partial" | "failed" | "cancelled" | "interrupted";

export interface PlatformPreset {
  schema_version: 1; platform_preset_id: PlatformPresetId; display_name: string; preset_version: 1;
  allowed_rendition_ids: RenditionPresetId[]; default_rendition_id: RenditionPresetId; filename_tag: string; document_sha256: string;
}

export interface RenditionPreset {
  schema_version: 1; rendition_preset_id: RenditionPresetId; display_name: string; preset_version: 1; document_sha256: string;
  preview_profile_id: TargetRenderProfileId; export_profile_id: TargetRenderProfileId;
  preview: { width: number; height: number }; export: { width: number; height: number };
}

export interface RenditionSnapshotSummary {
  rendition_snapshot_id: RenditionSnapshotId; project_id: ProjectId; timeline_revision_id: TimelineRevisionId;
  platform_preset_id: PlatformPresetId; rendition_preset_id: RenditionPresetId; layout_policy: LayoutPolicy;
  snapshot_sha256: string; warnings: RenditionWarningCode[]; created_at: string;
}

export interface RenditionPreview extends RenditionSnapshotSummary {
  render_artifact_id: RenderArtifactId; status: RenderArtifactStatus; profile_id: TargetRenderProfileId;
  display_name: string; size_bytes: number; sha256: string; media_info: RenderedMediaInfo; encoder: string; fallback_reason: string | null;
}

export interface RenditionPreviewCreateInput {
  timeline_revision_id: TimelineRevisionId; platform_preset_id: PlatformPresetId; rendition_preset_id: RenditionPresetId;
  layout_policy: LayoutPolicy; encoder_mode?: EncoderMode;
}

export interface RenditionPreviewCreateResponse { job: Job | null; preview: RenditionPreview | null; reused: boolean; }

export type RenditionPreviewPage = Page<RenditionPreview>;

export interface DirectoryGrant { directory_grant_id: DirectoryGrantId; display_name: string; expires_at: string; }

export interface ExportBatchCreateItem { rendition_snapshot_id: RenditionSnapshotId; preview_artifact_id: RenderArtifactId; encoder_mode?: EncoderMode; }

export interface ExportBatchCreateInput { timeline_revision_id: TimelineRevisionId; directory_grant_id: DirectoryGrantId; items: ExportBatchCreateItem[]; }

export interface ExportBatchItem {
  export_batch_item_id: ExportBatchItemId; ordinal: number; rendition_snapshot: RenditionSnapshotSummary;
  preview_artifact_id: RenderArtifactId; status: ExportBatchItemStatus; progress: number | null; job_id: JobId | null;
  destination_display_name: string | null; error_code: ErrorCode | null; export_record_id: ExportRecordId | null;
  retry_of_item_id: ExportBatchItemId | null;
}

export interface ExportBatch {
  export_batch_id: ExportBatchId; project_id: ProjectId; timeline_revision_id: TimelineRevisionId; status: ExportBatchStatus;
  directory_display_name: string; items: ExportBatchItem[]; retry_of_batch_id: ExportBatchId | null; created_at: string; updated_at: string;
}

export interface ExportBatchCreateResponse { batch: ExportBatch; jobs: Job[]; }

export interface ExportBatchRetryInput { directory_grant_id: DirectoryGrantId; export_batch_item_ids: ExportBatchItemId[]; }

export interface ExportBatchRetryResponse { batch: ExportBatch; jobs: Job[]; }

export type ExportBatchPage = Page<ExportBatch>;


export type HorizontalAnchor = "left" | "center" | "right";

export type VerticalAnchor = "top" | "center" | "bottom";

export type ReframeWarningCode = "STATIC_REFRAME_APPLIED" | "REFRAME_AXIS_NORMALIZED" | "REFRAME_MAY_HIDE_OPPOSITE_EDGE";

export type ReframeExportBatchItemStatus = ExportBatchItemStatus;

export type ReframeExportBatchStatus = ExportBatchStatus;

export interface RenditionReframeAdjustment {
  clip_id: TimelineClipId; horizontal_anchor: HorizontalAnchor; vertical_anchor: VerticalAnchor;
}

export interface RenditionReframePreviewCreateInput {
  base_rendition_snapshot_id: RenditionSnapshotId; adjustments: RenditionReframeAdjustment[]; encoder_mode?: EncoderMode;
}

export interface RenditionReframeSnapshotSummary {
  rendition_reframe_snapshot_id: RenditionReframeSnapshotId; project_id: ProjectId; timeline_revision_id: TimelineRevisionId;
  base_rendition_snapshot_id: RenditionSnapshotId; base_snapshot_sha256: string; platform_preset_id: PlatformPresetId;
  rendition_preset_id: RenditionPresetId; adjustment_count: number; reframe_snapshot_sha256: string;
  warnings: ReframeWarningCode[]; created_at: string;
}

export interface RenditionReframePreview extends RenditionReframeSnapshotSummary {
  render_artifact_id: RenderArtifactId; status: RenderArtifactStatus; profile_id: TargetRenderProfileId;
  display_name: string; size_bytes: number; sha256: string; media_info: RenderedMediaInfo; encoder: string; fallback_reason: string | null;
}

export interface RenditionReframePreviewCreateResponse { job: Job | null; preview: RenditionReframePreview | null; reused: boolean; }

export type RenditionReframePreviewPage = Page<RenditionReframePreview>;

export interface ReframeExportBatchCreateItem {
  rendition_reframe_snapshot_id: RenditionReframeSnapshotId; preview_artifact_id: RenderArtifactId; encoder_mode?: EncoderMode;
}

export interface ReframeExportBatchCreateInput { directory_grant_id: DirectoryGrantId; items: ReframeExportBatchCreateItem[]; }

export interface ReframeExportBatchItem {
  reframe_export_batch_item_id: ReframeExportBatchItemId; ordinal: number; rendition_reframe_snapshot: RenditionReframeSnapshotSummary;
  preview_artifact_id: RenderArtifactId; status: ReframeExportBatchItemStatus; progress: number | null; job_id: JobId | null;
  destination_display_name: string | null; error_code: ErrorCode | null; export_record_id: ExportRecordId | null;
  retry_of_item_id: ReframeExportBatchItemId | null;
}

export interface ReframeExportBatch {
  reframe_export_batch_id: ReframeExportBatchId; project_id: ProjectId; timeline_revision_id: TimelineRevisionId;
  status: ReframeExportBatchStatus; directory_display_name: string; items: ReframeExportBatchItem[];
  retry_of_batch_id: ReframeExportBatchId | null; created_at: string; updated_at: string;
}

export interface ReframeExportBatchCreateResponse { batch: ReframeExportBatch; jobs: Job[]; }

export interface ReframeExportBatchRetryInput { directory_grant_id: DirectoryGrantId; reframe_export_batch_item_ids: ReframeExportBatchItemId[]; }

export interface ReframeExportBatchRetryResponse { batch: ReframeExportBatch; jobs: Job[]; }

export type ReframeExportBatchPage = Page<ReframeExportBatch>;

const RENDER_MODES: RenderMode[] = ["authoritative_preview", "final_export"];

const RENDER_ARTIFACT_STATUSES: RenderArtifactStatus[] = ["ready", "stale"];

const EXPORT_STATUSES: ExportStatus[] = ["succeeded", "missing"];

const ENCODER_MODES: EncoderMode[] = ["auto", "software"];

const RENDER_PROFILE_IDS: RenderProfileId[] = ["preview-portrait-v1", "export-portrait-v1", "preview-portrait-9x16-v1", "export-portrait-9x16-v1", "preview-landscape-16x9-v1", "export-landscape-16x9-v1", "preview-169-v1", "preview-916-v1", "preview-11-v1", "preview-43-v1", "preview-34-v1", "export-169-v1", "export-916-v1", "export-11-v1", "export-43-v1", "export-34-v1"];

const PREVIEW_RENDER_PROFILE_IDS: PreviewRenderProfileId[] = ["preview-portrait-v1", "preview-portrait-9x16-v1", "preview-landscape-16x9-v1", "preview-169-v1", "preview-916-v1", "preview-11-v1", "preview-43-v1", "preview-34-v1"];

const EXPORT_RENDER_PROFILE_IDS: ExportRenderProfileId[] = ["export-portrait-v1", "export-portrait-9x16-v1", "export-landscape-16x9-v1", "export-169-v1", "export-916-v1", "export-11-v1", "export-43-v1", "export-34-v1"];

export function isEncoderMode(value: unknown): value is EncoderMode { return oneOf(ENCODER_MODES, value); }

export function isRenderProfileId(value: unknown): value is RenderProfileId { return oneOf(RENDER_PROFILE_IDS, value); }

export function isRenderedMediaInfo(value: unknown): value is RenderedMediaInfo {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["duration_us", "format_name", "video", "audio"]) || !isInteger(value.duration_us, 1) || !isString(value.format_name) || value.format_name.length === 0 || !isRecord(value.video) || !onlyKeys(value.video, ["codec", "width", "height", "pixel_format", "fps_num", "fps_den"])) return false;
  if (!isString(value.video.codec) || value.video.codec.length === 0 || !isInteger(value.video.width, 1) || !isInteger(value.video.height, 1) || !isString(value.video.pixel_format) || value.video.pixel_format.length === 0 || !isInteger(value.video.fps_num, 1) || !isInteger(value.video.fps_den, 1)) return false;
  return value.audio === null || (isRecord(value.audio) && onlyKeys(value.audio, ["codec", "sample_rate", "channels"]) && isString(value.audio.codec) && value.audio.codec.length > 0 && isInteger(value.audio.sample_rate, 1) && isInteger(value.audio.channels, 1));
}

export function isRenderArtifact(value: unknown): value is RenderArtifact {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["render_artifact_id", "project_id", "timeline_revision_id", "kind", "status", "content_fingerprint", "profile_id", "display_name", "size_bytes", "sha256", "media_info", "encoder", "fallback_reason", "created_at"]) &&
    isId(value.render_artifact_id) && isId(value.project_id) && isId(value.timeline_revision_id) && oneOf(RENDER_MODES, value.kind) && oneOf(RENDER_ARTIFACT_STATUSES, value.status) && isString(value.content_fingerprint) && value.content_fingerprint.length > 0 && isRenderProfileId(value.profile_id) &&
    ((value.kind === "authoritative_preview" && PREVIEW_RENDER_PROFILE_IDS.includes(value.profile_id as PreviewRenderProfileId)) || (value.kind === "final_export" && EXPORT_RENDER_PROFILE_IDS.includes(value.profile_id as ExportRenderProfileId))) && isString(value.display_name) && value.display_name.length > 0 && isInteger(value.size_bytes, 1) && isSha256(value.sha256) && isRenderedMediaInfo(value.media_info) && isString(value.encoder) && value.encoder.length > 0 && isNullableString(value.fallback_reason) && isTime(value.created_at);
}

export function isAuthoritativePreview(value: unknown): value is AuthoritativePreview { return isRenderArtifact(value) && value.kind === "authoritative_preview"; }

export function isExportRecord(value: unknown): value is ExportRecord {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["export_record_id", "project_id", "timeline_revision_id", "render_artifact_id", "status", "profile_id", "destination_display_name", "size_bytes", "sha256", "media_info", "encoder", "fallback_reason", "created_at"]) &&
    isId(value.export_record_id) && isId(value.project_id) && isId(value.timeline_revision_id) && isId(value.render_artifact_id) && oneOf(EXPORT_STATUSES, value.status) && EXPORT_RENDER_PROFILE_IDS.includes(value.profile_id as ExportRenderProfileId) && isString(value.destination_display_name) && value.destination_display_name.length > 0 && isInteger(value.size_bytes, 1) && isSha256(value.sha256) && isRenderedMediaInfo(value.media_info) && isString(value.encoder) && value.encoder.length > 0 && isNullableString(value.fallback_reason) && isTime(value.created_at);
}

export function isDestinationGrant(value: unknown): value is DestinationGrant {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["destination_grant_id", "display_name", "directory_display", "extension", "overwrite_authorized", "expires_at"]) && isId(value.destination_grant_id) && isString(value.display_name) && value.display_name.length > 0 && (value.directory_display === undefined || isString(value.directory_display)) && value.extension === ".mp4" && typeof value.overwrite_authorized === "boolean" && isTime(value.expires_at);
}

export function isPreviewCreateInput(value: unknown): value is PreviewCreateInput {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_revision_id", "encoder_mode", "output_ratio"]) && (value.timeline_revision_id === undefined || isId(value.timeline_revision_id)) && (value.encoder_mode === undefined || isEncoderMode(value.encoder_mode)) && (value.output_ratio === undefined || isOutputRatio(value.output_ratio));
}

export function isPreviewCreateResponse(value: unknown): value is PreviewCreateResponse {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["job", "preview", "reused"]) || !(value.job === null || isJob(value.job)) || !(value.preview === null || isAuthoritativePreview(value.preview)) || typeof value.reused !== "boolean") return false;
  return value.reused ? value.job === null && value.preview !== null && value.preview.status === "ready" : value.job !== null && value.preview === null && value.job.kind === "authoritative_preview";
}

export function isExportCreateInput(value: unknown): value is ExportCreateInput {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_revision_id", "destination_grant_id", "encoder_mode", "output_ratio", "quality", "resolution", "frame_rate"]) && (value.timeline_revision_id === undefined || isId(value.timeline_revision_id)) && isId(value.destination_grant_id) && (value.encoder_mode === undefined || isEncoderMode(value.encoder_mode)) && (value.output_ratio === undefined || isOutputRatio(value.output_ratio)) && (value.quality === undefined || ["standard", "high", "ultra"].includes(String(value.quality))) && (value.resolution === undefined || isExportResolution(value.resolution)) && (value.frame_rate === undefined || isExportFrameRate(value.frame_rate));
}

export function isExportCreateResponse(value: unknown): value is ExportCreateResponse {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["job", "export_record"]) && isJob(value.job) && value.job.kind === "final_export" && (value.export_record === null || isExportRecord(value.export_record));
}

export function isTimelineState(value: unknown): value is TimelineState {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["project_id", "current_revision", "draft", "can_undo", "can_redo", "current_preview", "active_transitions"]) && isId(value.project_id) && isTimelineRevision(value.current_revision) && value.current_revision.project_id === value.project_id && (value.draft === null || isTimelineDraft(value.draft)) && typeof value.can_undo === "boolean" && typeof value.can_redo === "boolean" && (value.current_preview === null || (isAuthoritativePreview(value.current_preview) && value.current_preview.project_id === value.project_id)) && Array.isArray(value.active_transitions) && value.active_transitions.every(isActiveTimelineTransition);
}

export function parseTimelineState(value: unknown): TimelineState { if (!isTimelineState(value)) throw new ContractValidationError("TimelineState"); return value; }

export function parseRenderedMediaInfo(value: unknown): RenderedMediaInfo { if (!isRenderedMediaInfo(value)) throw new ContractValidationError("RenderedMediaInfo"); return value; }

export function parseRenderArtifact(value: unknown): RenderArtifact { if (!isRenderArtifact(value)) throw new ContractValidationError("RenderArtifact"); return value; }

export function parseAuthoritativePreview(value: unknown): AuthoritativePreview { if (!isAuthoritativePreview(value)) throw new ContractValidationError("AuthoritativePreview"); return value; }

export function parseExportRecord(value: unknown): ExportRecord { if (!isExportRecord(value)) throw new ContractValidationError("ExportRecord"); return value; }

export function parseDestinationGrant(value: unknown): DestinationGrant { if (!isDestinationGrant(value)) throw new ContractValidationError("DestinationGrant"); return value; }

export function parsePreviewCreateInput(value: unknown): PreviewCreateInput { if (!isPreviewCreateInput(value)) throw new ContractValidationError("PreviewCreateInput"); return value; }

export function parsePreviewCreateResponse(value: unknown): PreviewCreateResponse { if (!isPreviewCreateResponse(value)) throw new ContractValidationError("PreviewCreateResponse"); return value; }

export function parseExportCreateInput(value: unknown): ExportCreateInput { if (!isExportCreateInput(value)) throw new ContractValidationError("ExportCreateInput"); return value; }

export function parseExportCreateResponse(value: unknown): ExportCreateResponse { if (!isExportCreateResponse(value)) throw new ContractValidationError("ExportCreateResponse"); return value; }


const LAYOUT_POLICIES: LayoutPolicy[] = ["preserve_timeline", "fit_all", "crop_fill_all", "blurred_background_all"];

const RENDITION_WARNINGS: RenditionWarningCode[] = ["CENTER_CROP_MAY_HIDE_CONTENT", "LETTERBOX_EXPECTED", "PILLARBOX_EXPECTED"];

const EXPORT_BATCH_ITEM_STATUSES: ExportBatchItemStatus[] = ["queued", "running", "succeeded", "failed", "cancelled", "interrupted"];

const EXPORT_BATCH_STATUSES: ExportBatchStatus[] = ["queued", "running", "succeeded", "partial", "failed", "cancelled", "interrupted"];

const HORIZONTAL_ANCHORS: HorizontalAnchor[] = ["left", "center", "right"];

const VERTICAL_ANCHORS: VerticalAnchor[] = ["top", "center", "bottom"];

const REFRAME_WARNINGS: ReframeWarningCode[] = ["STATIC_REFRAME_APPLIED", "REFRAME_AXIS_NORMALIZED", "REFRAME_MAY_HIDE_OPPOSITE_EDGE"];

const TARGET_RENDER_PROFILE_IDS: TargetRenderProfileId[] = ["preview-portrait-9x16-v1", "export-portrait-9x16-v1", "preview-landscape-16x9-v1", "export-landscape-16x9-v1"];

const isTargetProfileId = (value: unknown): value is TargetRenderProfileId => oneOf(TARGET_RENDER_PROFILE_IDS, value);

const isDimensions = (value: unknown): value is { width: number; height: number } => isRecord(value) && onlyKeys(value, ["width", "height"]) && isInteger(value.width, 1) && isInteger(value.height, 1);

export function isLayoutPolicy(value: unknown): value is LayoutPolicy { return oneOf(LAYOUT_POLICIES, value); }

export function isPlatformPreset(value: unknown): value is PlatformPreset {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "platform_preset_id", "display_name", "preset_version", "allowed_rendition_ids", "default_rendition_id", "filename_tag", "document_sha256"])
    && value.schema_version === 1 && isPlatformPresetId(value.platform_preset_id) && isBriefText(value.display_name, 40) && value.preset_version === 1
    && Array.isArray(value.allowed_rendition_ids) && value.allowed_rendition_ids.length > 0 && value.allowed_rendition_ids.every(isRenditionPresetId) && new Set(value.allowed_rendition_ids).size === value.allowed_rendition_ids.length
    && isRenditionPresetId(value.default_rendition_id) && value.allowed_rendition_ids.includes(value.default_rendition_id) && isString(value.filename_tag) && /^[a-z0-9-]{1,32}$/.test(value.filename_tag) && isSha256(value.document_sha256);
}

export function isRenditionPreset(value: unknown): value is RenditionPreset {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "rendition_preset_id", "display_name", "preset_version", "document_sha256", "preview_profile_id", "export_profile_id", "preview", "export"])
    && value.schema_version === 1 && isRenditionPresetId(value.rendition_preset_id) && isBriefText(value.display_name, 40) && value.preset_version === 1 && isSha256(value.document_sha256)
    && isTargetProfileId(value.preview_profile_id) && isTargetProfileId(value.export_profile_id) && isDimensions(value.preview) && isDimensions(value.export);
}

export function isRenditionSnapshotSummary(value: unknown): value is RenditionSnapshotSummary {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["rendition_snapshot_id", "project_id", "timeline_revision_id", "platform_preset_id", "rendition_preset_id", "layout_policy", "snapshot_sha256", "warnings", "created_at"])
    && isRenditionSnapshotId(value.rendition_snapshot_id) && isId(value.project_id) && isId(value.timeline_revision_id) && isPlatformPresetId(value.platform_preset_id) && isRenditionPresetId(value.rendition_preset_id) && isLayoutPolicy(value.layout_policy) && isSha256(value.snapshot_sha256)
    && Array.isArray(value.warnings) && value.warnings.every(item => oneOf(RENDITION_WARNINGS, item)) && new Set(value.warnings).size === value.warnings.length && isTime(value.created_at);
}

export function isRenditionPreview(value: unknown): value is RenditionPreview {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["rendition_snapshot_id", "project_id", "timeline_revision_id", "platform_preset_id", "rendition_preset_id", "layout_policy", "snapshot_sha256", "warnings", "created_at", "render_artifact_id", "status", "profile_id", "display_name", "size_bytes", "sha256", "media_info", "encoder", "fallback_reason"])
    && isRenditionSnapshotSummary(Object.fromEntries(["rendition_snapshot_id", "project_id", "timeline_revision_id", "platform_preset_id", "rendition_preset_id", "layout_policy", "snapshot_sha256", "warnings", "created_at"].map(key => [key, value[key]])))
    && isId(value.render_artifact_id) && oneOf(RENDER_ARTIFACT_STATUSES, value.status) && isTargetProfileId(value.profile_id) && isBriefText(value.display_name, 200) && isInteger(value.size_bytes, 0) && isSha256(value.sha256) && isRenderedMediaInfo(value.media_info) && isBriefText(value.encoder, 100) && isNullableString(value.fallback_reason);
}

export function isRenditionPreviewCreateInput(value: unknown): value is RenditionPreviewCreateInput { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_revision_id", "platform_preset_id", "rendition_preset_id", "layout_policy", "encoder_mode"]) && isId(value.timeline_revision_id) && isPlatformPresetId(value.platform_preset_id) && isRenditionPresetId(value.rendition_preset_id) && isLayoutPolicy(value.layout_policy) && (value.encoder_mode === undefined || oneOf(ENCODER_MODES, value.encoder_mode)); }

export function isRenditionPreviewCreateResponse(value: unknown): value is RenditionPreviewCreateResponse { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["job", "preview", "reused"]) && (value.job === null || isJob(value.job)) && (value.preview === null || isRenditionPreview(value.preview)) && typeof value.reused === "boolean"; }

export function isDirectoryGrant(value: unknown): value is DirectoryGrant { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["directory_grant_id", "display_name", "expires_at"]) && isDirectoryGrantId(value.directory_grant_id) && isBriefText(value.display_name, 200) && isTime(value.expires_at); }

export function isExportBatchCreateInput(value: unknown): value is ExportBatchCreateInput {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["timeline_revision_id", "directory_grant_id", "items"]) || !isId(value.timeline_revision_id) || !isDirectoryGrantId(value.directory_grant_id) || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 8) return false;
  return value.items.every(item => isRecord(item) && !hasSensitiveKey(item) && onlyKeys(item, ["rendition_snapshot_id", "preview_artifact_id", "encoder_mode"]) && isRenditionSnapshotId(item.rendition_snapshot_id) && isId(item.preview_artifact_id) && (item.encoder_mode === undefined || oneOf(ENCODER_MODES, item.encoder_mode))) && new Set(value.items.map(item => `${String((item as Record<string, unknown>).rendition_snapshot_id)}:${String((item as Record<string, unknown>).preview_artifact_id)}`)).size === value.items.length;
}

export function isExportBatchItem(value: unknown): value is ExportBatchItem { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["export_batch_item_id", "ordinal", "rendition_snapshot", "preview_artifact_id", "status", "progress", "job_id", "destination_display_name", "error_code", "export_record_id", "retry_of_item_id"]) && isExportBatchItemId(value.export_batch_item_id) && isInteger(value.ordinal, 0) && isRenditionSnapshotSummary(value.rendition_snapshot) && isId(value.preview_artifact_id) && oneOf(EXPORT_BATCH_ITEM_STATUSES, value.status) && (value.progress === null || isRatio(value.progress)) && (value.job_id === null || isId(value.job_id)) && (value.destination_display_name === null || isBriefText(value.destination_display_name, 200)) && (value.error_code === null || isBriefText(value.error_code, 100)) && (value.export_record_id === null || isId(value.export_record_id)) && (value.retry_of_item_id === null || isExportBatchItemId(value.retry_of_item_id)); }

export function isExportBatch(value: unknown): value is ExportBatch { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["export_batch_id", "project_id", "timeline_revision_id", "status", "directory_display_name", "items", "retry_of_batch_id", "created_at", "updated_at"]) && isExportBatchId(value.export_batch_id) && isId(value.project_id) && isId(value.timeline_revision_id) && oneOf(EXPORT_BATCH_STATUSES, value.status) && isBriefText(value.directory_display_name, 200) && Array.isArray(value.items) && value.items.length >= 1 && value.items.length <= 8 && value.items.every(isExportBatchItem) && (value.retry_of_batch_id === null || isExportBatchId(value.retry_of_batch_id)) && isTime(value.created_at) && isTime(value.updated_at); }

export function isExportBatchCreateResponse(value: unknown): value is ExportBatchCreateResponse { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["batch", "jobs"]) && isExportBatch(value.batch) && Array.isArray(value.jobs) && value.jobs.every(isJob); }

export function isExportBatchRetryInput(value: unknown): value is ExportBatchRetryInput { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["directory_grant_id", "export_batch_item_ids"]) && isDirectoryGrantId(value.directory_grant_id) && Array.isArray(value.export_batch_item_ids) && value.export_batch_item_ids.length >= 1 && value.export_batch_item_ids.length <= 8 && value.export_batch_item_ids.every(isExportBatchItemId) && new Set(value.export_batch_item_ids).size === value.export_batch_item_ids.length; }

export const isExportBatchRetryResponse = isExportBatchCreateResponse;

export function isRenditionReframeAdjustment(value: unknown): value is RenditionReframeAdjustment {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["clip_id", "horizontal_anchor", "vertical_anchor"])
    && isId(value.clip_id) && oneOf(HORIZONTAL_ANCHORS, value.horizontal_anchor) && oneOf(VERTICAL_ANCHORS, value.vertical_anchor)
    && !(value.horizontal_anchor === "center" && value.vertical_anchor === "center");
}

export function isRenditionReframePreviewCreateInput(value: unknown): value is RenditionReframePreviewCreateInput {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["base_rendition_snapshot_id", "adjustments", "encoder_mode"])
    || !isRenditionSnapshotId(value.base_rendition_snapshot_id) || !Array.isArray(value.adjustments)
    || value.adjustments.length < 1 || value.adjustments.length > 500
    || (value.encoder_mode !== undefined && !oneOf(ENCODER_MODES, value.encoder_mode))) return false;
  return value.adjustments.every(isRenditionReframeAdjustment)
    && new Set(value.adjustments.map(item => item.clip_id)).size === value.adjustments.length;
}

export function isRenditionReframeSnapshotSummary(value: unknown): value is RenditionReframeSnapshotSummary {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["rendition_reframe_snapshot_id", "project_id", "timeline_revision_id", "base_rendition_snapshot_id", "base_snapshot_sha256", "platform_preset_id", "rendition_preset_id", "adjustment_count", "reframe_snapshot_sha256", "warnings", "created_at"])
    && isRenditionReframeSnapshotId(value.rendition_reframe_snapshot_id) && isId(value.project_id) && isId(value.timeline_revision_id)
    && isRenditionSnapshotId(value.base_rendition_snapshot_id) && isSha256(value.base_snapshot_sha256)
    && isPlatformPresetId(value.platform_preset_id) && isRenditionPresetId(value.rendition_preset_id)
    && isInteger(value.adjustment_count, 1) && value.adjustment_count <= 500 && isSha256(value.reframe_snapshot_sha256)
    && Array.isArray(value.warnings) && value.warnings.every(item => oneOf(REFRAME_WARNINGS, item))
    && new Set(value.warnings).size === value.warnings.length && isTime(value.created_at);
}

export function isRenditionReframePreview(value: unknown): value is RenditionReframePreview {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["rendition_reframe_snapshot_id", "project_id", "timeline_revision_id", "base_rendition_snapshot_id", "base_snapshot_sha256", "platform_preset_id", "rendition_preset_id", "adjustment_count", "reframe_snapshot_sha256", "warnings", "created_at", "render_artifact_id", "status", "profile_id", "display_name", "size_bytes", "sha256", "media_info", "encoder", "fallback_reason"])) return false;
  const summaryKeys = ["rendition_reframe_snapshot_id", "project_id", "timeline_revision_id", "base_rendition_snapshot_id", "base_snapshot_sha256", "platform_preset_id", "rendition_preset_id", "adjustment_count", "reframe_snapshot_sha256", "warnings", "created_at"];
  return isRenditionReframeSnapshotSummary(Object.fromEntries(summaryKeys.map(key => [key, value[key]])))
    && isId(value.render_artifact_id) && oneOf(RENDER_ARTIFACT_STATUSES, value.status) && isTargetProfileId(value.profile_id)
    && isBriefText(value.display_name, 200) && isInteger(value.size_bytes, 0) && isSha256(value.sha256)
    && isRenderedMediaInfo(value.media_info) && isBriefText(value.encoder, 100) && isNullableString(value.fallback_reason);
}

export function isRenditionReframePreviewCreateResponse(value: unknown): value is RenditionReframePreviewCreateResponse {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["job", "preview", "reused"])
    && (value.job === null || (isJob(value.job) && value.job.kind === "authoritative_preview"))
    && (value.preview === null || isRenditionReframePreview(value.preview)) && typeof value.reused === "boolean"
    && ((value.reused && value.job === null && value.preview !== null) || (!value.reused && value.job !== null && value.preview === null));
}

export function isReframeExportBatchCreateInput(value: unknown): value is ReframeExportBatchCreateInput {
  if (!isRecord(value) || hasSensitiveKey(value) || !onlyKeys(value, ["directory_grant_id", "items"])
    || !isDirectoryGrantId(value.directory_grant_id) || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 8) return false;
  if (!value.items.every(item => isRecord(item) && !hasSensitiveKey(item) && onlyKeys(item, ["rendition_reframe_snapshot_id", "preview_artifact_id", "encoder_mode"])
    && isRenditionReframeSnapshotId(item.rendition_reframe_snapshot_id) && isId(item.preview_artifact_id)
    && (item.encoder_mode === undefined || oneOf(ENCODER_MODES, item.encoder_mode)))) return false;
  return new Set(value.items.map(item => (item as ReframeExportBatchCreateItem).rendition_reframe_snapshot_id)).size === value.items.length
    && new Set(value.items.map(item => (item as ReframeExportBatchCreateItem).preview_artifact_id)).size === value.items.length;
}

export function isReframeExportBatchItem(value: unknown): value is ReframeExportBatchItem {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["reframe_export_batch_item_id", "ordinal", "rendition_reframe_snapshot", "preview_artifact_id", "status", "progress", "job_id", "destination_display_name", "error_code", "export_record_id", "retry_of_item_id"])
    && isReframeExportBatchItemId(value.reframe_export_batch_item_id) && isInteger(value.ordinal, 0)
    && isRenditionReframeSnapshotSummary(value.rendition_reframe_snapshot) && isId(value.preview_artifact_id)
    && oneOf(EXPORT_BATCH_ITEM_STATUSES, value.status) && (value.progress === null || isRatio(value.progress))
    && (value.job_id === null || isId(value.job_id)) && (value.destination_display_name === null || isBriefText(value.destination_display_name, 200))
    && (value.error_code === null || isBriefText(value.error_code, 100)) && (value.export_record_id === null || isId(value.export_record_id))
    && (value.retry_of_item_id === null || isReframeExportBatchItemId(value.retry_of_item_id));
}

export function isReframeExportBatch(value: unknown): value is ReframeExportBatch {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["reframe_export_batch_id", "project_id", "timeline_revision_id", "status", "directory_display_name", "items", "retry_of_batch_id", "created_at", "updated_at"])
    && isReframeExportBatchId(value.reframe_export_batch_id) && isId(value.project_id) && isId(value.timeline_revision_id)
    && oneOf(EXPORT_BATCH_STATUSES, value.status) && isBriefText(value.directory_display_name, 200)
    && Array.isArray(value.items) && value.items.length >= 1 && value.items.length <= 8 && value.items.every(isReframeExportBatchItem)
    && (value.retry_of_batch_id === null || isReframeExportBatchId(value.retry_of_batch_id)) && isTime(value.created_at) && isTime(value.updated_at);
}

export function isReframeExportBatchCreateResponse(value: unknown): value is ReframeExportBatchCreateResponse {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["batch", "jobs"])
    && isReframeExportBatch(value.batch) && Array.isArray(value.jobs) && value.jobs.every(job => isJob(job) && job.kind === "final_export");
}

export function isReframeExportBatchRetryInput(value: unknown): value is ReframeExportBatchRetryInput {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["directory_grant_id", "reframe_export_batch_item_ids"])
    && isDirectoryGrantId(value.directory_grant_id) && Array.isArray(value.reframe_export_batch_item_ids)
    && value.reframe_export_batch_item_ids.length >= 1 && value.reframe_export_batch_item_ids.length <= 8
    && value.reframe_export_batch_item_ids.every(isReframeExportBatchItemId)
    && new Set(value.reframe_export_batch_item_ids).size === value.reframe_export_batch_item_ids.length;
}

export const isReframeExportBatchRetryResponse = isReframeExportBatchCreateResponse;


export function parsePlatformPreset(value: unknown): PlatformPreset { if (!isPlatformPreset(value)) throw new ContractValidationError("PlatformPreset"); return value; }

export function parseRenditionPreset(value: unknown): RenditionPreset { if (!isRenditionPreset(value)) throw new ContractValidationError("RenditionPreset"); return value; }

export function parseRenditionPreviewCreateInput(value: unknown): RenditionPreviewCreateInput { if (!isRenditionPreviewCreateInput(value)) throw new ContractValidationError("RenditionPreviewCreateInput"); return value; }

export function parseRenditionPreviewCreateResponse(value: unknown): RenditionPreviewCreateResponse { if (!isRenditionPreviewCreateResponse(value)) throw new ContractValidationError("RenditionPreviewCreateResponse"); return value; }

export function parseDirectoryGrant(value: unknown): DirectoryGrant { if (!isDirectoryGrant(value)) throw new ContractValidationError("DirectoryGrant"); return value; }

export function parseExportBatchCreateInput(value: unknown): ExportBatchCreateInput { if (!isExportBatchCreateInput(value)) throw new ContractValidationError("ExportBatchCreateInput"); return value; }

export function parseExportBatch(value: unknown): ExportBatch { if (!isExportBatch(value)) throw new ContractValidationError("ExportBatch"); return value; }

export function parseExportBatchCreateResponse(value: unknown): ExportBatchCreateResponse { if (!isExportBatchCreateResponse(value)) throw new ContractValidationError("ExportBatchCreateResponse"); return value; }

export function parseExportBatchRetryInput(value: unknown): ExportBatchRetryInput { if (!isExportBatchRetryInput(value)) throw new ContractValidationError("ExportBatchRetryInput"); return value; }

export function parseExportBatchRetryResponse(value: unknown): ExportBatchRetryResponse { if (!isExportBatchRetryResponse(value)) throw new ContractValidationError("ExportBatchRetryResponse"); return value; }

export function parseRenditionReframePreviewCreateInput(value: unknown): RenditionReframePreviewCreateInput { if (!isRenditionReframePreviewCreateInput(value)) throw new ContractValidationError("RenditionReframePreviewCreateInput"); return value; }

export function parseRenditionReframePreviewCreateResponse(value: unknown): RenditionReframePreviewCreateResponse { if (!isRenditionReframePreviewCreateResponse(value)) throw new ContractValidationError("RenditionReframePreviewCreateResponse"); return value; }

export function parseRenditionReframePreview(value: unknown): RenditionReframePreview { if (!isRenditionReframePreview(value)) throw new ContractValidationError("RenditionReframePreview"); return value; }

export function parseReframeExportBatchCreateInput(value: unknown): ReframeExportBatchCreateInput { if (!isReframeExportBatchCreateInput(value)) throw new ContractValidationError("ReframeExportBatchCreateInput"); return value; }

export function parseReframeExportBatch(value: unknown): ReframeExportBatch { if (!isReframeExportBatch(value)) throw new ContractValidationError("ReframeExportBatch"); return value; }

export function parseReframeExportBatchCreateResponse(value: unknown): ReframeExportBatchCreateResponse { if (!isReframeExportBatchCreateResponse(value)) throw new ContractValidationError("ReframeExportBatchCreateResponse"); return value; }

export function parseReframeExportBatchRetryInput(value: unknown): ReframeExportBatchRetryInput { if (!isReframeExportBatchRetryInput(value)) throw new ContractValidationError("ReframeExportBatchRetryInput"); return value; }

export function parseReframeExportBatchRetryResponse(value: unknown): ReframeExportBatchRetryResponse { if (!isReframeExportBatchRetryResponse(value)) throw new ContractValidationError("ReframeExportBatchRetryResponse"); return value; }