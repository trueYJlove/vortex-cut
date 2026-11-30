
export const PROTOCOL_VERSION = 1 as const;

export const API_PREFIX = "/api/v1" as const;

export const CONTRACT_VERSION = "stage6r-v1" as const;


export type GrantId = string & { readonly __brand: "grant_id" };

export type ProjectId = string & { readonly __brand: "project_id" };

export type AssetId = string & { readonly __brand: "asset_id" };

export type MediaId = string & { readonly __brand: "media_id" };

export type JobId = string & { readonly __brand: "job_id" };

export type ArtifactId = string & { readonly __brand: "artifact_id" };

export type ModelId = string & { readonly __brand: "model_id" };

export type TranscriptId = string & { readonly __brand: "transcript_id" };

export type TranscriptSegmentId = string & { readonly __brand: "transcript_segment_id" };

export type TranscriptWordId = string & { readonly __brand: "transcript_word_id" };

export type TimelineRevisionId = string & { readonly __brand: "timeline_revision_id" };

export type TimelineClipId = string & { readonly __brand: "timeline_clip_id" };

export type TimelineCaptionId = string & { readonly __brand: "timeline_caption_id" };

export type RenderArtifactId = string & { readonly __brand: "render_artifact_id" };

export type ExportRecordId = string & { readonly __brand: "export_record_id" };

export type DestinationGrantId = string & { readonly __brand: "destination_grant_id" };

export type PlaybackTicketId = string & { readonly __brand: "playback_ticket_id" };

export type BriefId = string & { readonly __brand: "brief_id" };

export type RecipeId = string & { readonly __brand: "recipe_id" };

export type ProviderConfigId = string & { readonly __brand: "provider_config_id" };

export type EgressPreviewId = string & { readonly __brand: "egress_preview_id" };

export type CandidateGenerationId = string & { readonly __brand: "candidate_generation_id" };

export type ProviderInvocationId = string & { readonly __brand: "provider_invocation_id" };

export type CandidatePlanId = string & { readonly __brand: "candidate_plan_id" };

export type TimelinePatchEgressPreviewId = string & { readonly __brand: "timeline_patch_egress_preview_id" };

export type TimelinePatchGenerationId = string & { readonly __brand: "timeline_patch_generation_id" };

export type TimelinePatchProposalId = string & { readonly __brand: "timeline_patch_proposal_id" };

export type CaptionsProviderEgressPreviewId = string & { readonly __brand: "captions_provider_egress_preview_id" };

export type CaptionsProviderGenerationId = string & { readonly __brand: "captions_provider_generation_id" };

export type AgentSessionEgressPreviewId = string & { readonly __brand: "agent_session_egress_preview_id" };

export type AgentSessionId = string & { readonly __brand: "agent_session_id" };

export type PlatformPresetId = string & { readonly __brand: "platform_preset_id" };

export type RenditionPresetId = string & { readonly __brand: "rendition_preset_id" };

export type RenditionSnapshotId = string & { readonly __brand: "rendition_snapshot_id" };

export type DirectoryGrantId = string & { readonly __brand: "directory_grant_id" };

export type ExportBatchId = string & { readonly __brand: "export_batch_id" };

export type ExportBatchItemId = string & { readonly __brand: "export_batch_item_id" };

export type RenditionReframeSnapshotId = string & { readonly __brand: "rendition_reframe_snapshot_id" };

export type ReframeExportBatchId = string & { readonly __brand: "reframe_export_batch_id" };

export type ReframeExportBatchItemId = string & { readonly __brand: "reframe_export_batch_item_id" };

export type MediaGenerationRequestId = string & { readonly __brand: "media_generation_request_id" };

export type MediaGenerationTaskId = string & { readonly __brand: "media_generation_task_id" };

export type ShotListId = string & { readonly __brand: "shot_list_id" };

export type ShotListRevisionId = string & { readonly __brand: "shot_list_revision_id" };

export type ShotRequirementId = string & { readonly __brand: "shot_requirement_id" };

export type ProviderImagePreviewId = string & { readonly __brand: "provider_image_preview_id" };

export type ProviderImageProvenanceId = string & { readonly __brand: "provider_image_provenance_id" };


export const ERROR_CODES = [
  "UNAUTHORIZED", "FORBIDDEN", "VALIDATION_ERROR", "NOT_FOUND", "PROJECT_NOT_FOUND",
  "PROJECT_ARCHIVED", "PROJECT_NAME_INVALID", "ASSET_NOT_FOUND", "ASSET_DUPLICATE",
  "ASSET_MISSING", "ASSET_CHANGED", "ASSET_UNSUPPORTED", "GRANT_NOT_FOUND",
  "GRANT_EXPIRED", "MEDIA_NOT_FOUND", "MEDIA_UNSUPPORTED", "JOB_NOT_FOUND",
  "JOB_INVALID_STATE", "JOB_CANCELLED", "JOB_INTERRUPTED", "MIGRATION_FAILED",
  "CONFLICT", "INTERNAL_ERROR", "MODEL_NOT_FOUND", "MODEL_NOT_INSTALLED",
  "MODEL_DOWNLOAD_FAILED", "MODEL_DOWNLOAD_CANCELLED", "MODEL_HASH_MISMATCH",
  "MODEL_LICENSE_REQUIRED", "MODEL_DISK_SPACE_INSUFFICIENT", "MODEL_RUNTIME_UNAVAILABLE",
  "TRANSCRIPTION_NOT_READY", "TRANSCRIPTION_FAILED", "TRANSCRIPTION_CANCELLED",
  "TRANSCRIPTION_INPUT_CHANGED", "TRANSCRIPTION_UNSUPPORTED_LANGUAGE"
  , "TIMELINE_NOT_FOUND", "TIMELINE_ALREADY_EXISTS", "TIMELINE_INVALID",
  "TIMELINE_CONFLICT", "TIMELINE_EMPTY", "TIMELINE_DRAFT_CONFLICT",
  "TIMELINE_CLIP_NOT_FOUND", "TIMELINE_CAPTION_NOT_FOUND", "TIMELINE_SOURCE_INVALID",
  "TIMELINE_LOCKED", "TIMELINE_DIFF_INVALID", "TIMELINE_PATCH_EGRESS_EXPIRED",
  "TIMELINE_TRANSITION_EXISTS", "TIMELINE_TRANSITION_INVALID",
  "TIMELINE_PATCH_EGRESS_MISMATCH", "TIMELINE_PATCH_GENERATION_NOT_FOUND",
  "TIMELINE_PATCH_GENERATION_INVALID", "TIMELINE_PATCH_PROPOSAL_NOT_FOUND",
  "TIMELINE_PATCH_PROPOSAL_INVALID", "TIMELINE_PATCH_PROPOSAL_CONFLICT",
  "TIMELINE_PATCH_PROPOSAL_APPLIED", "TIMELINE_PATCH_PROVIDER_UNTESTED", "TIMELINE_PATCH_PROVIDER_UNSUPPORTED",
  "TIMELINE_OPERATION_UNSUPPORTED", "RENDER_PLAN_INVALID", "RENDER_INPUT_CHANGED",
  "RENDER_FONT_MISSING", "RENDER_FAILED", "RENDER_VALIDATION_FAILED", "RENDER_VALIDATION_TIMEOUT",
  "RENDER_REVERSE_TOO_LONG", "PREVIEW_NOT_FOUND",
  "EXPORT_NOT_FOUND", "EXPORT_DESTINATION_INVALID", "EXPORT_DESTINATION_EXISTS",
  "EXPORT_DESTINATION_EXPIRED", "EXPORT_DISK_SPACE_INSUFFICIENT", "EXPORT_STILL_PRESENT", "ARTIFACT_NOT_FOUND",
  "PLAYBACK_TICKET_INVALID"
  , "PLATFORM_PRESET_INVALID", "RENDITION_PRESET_INVALID", "RENDITION_NOT_ALLOWED_FOR_PLATFORM",
  "RENDITION_SNAPSHOT_INVALID", "RENDITION_PREVIEW_REQUIRED", "RENDITION_PREVIEW_STALE",
  "EXPORT_BATCH_INVALID", "EXPORT_BATCH_ITEM_DUPLICATE", "EXPORT_DIRECTORY_GRANT_INVALID",
  "EXPORT_DIRECTORY_GRANT_EXPIRED", "EXPORT_DIRECTORY_GRANT_CLAIMED", "EXPORT_RETRY_NOT_ALLOWED"
  , "REFRAME_SNAPSHOT_INVALID", "REFRAME_ADJUSTMENT_DUPLICATE", "REFRAME_CLIP_NOT_FOUND",
  "REFRAME_NOT_APPLICABLE", "REFRAME_ANCHOR_INVALID", "REFRAME_PREVIEW_REQUIRED",
  "REFRAME_PREVIEW_STALE", "REFRAME_BATCH_INVALID", "REFRAME_BATCH_ITEM_DUPLICATE",
  "REFRAME_RETRY_NOT_ALLOWED"
  , "CANDIDATE_PROVIDER_UNTESTED", "CANDIDATE_PROVIDER_UNSUPPORTED",
  "CANDIDATE_RESPONSE_ADAPTER_INVALID", "CANDIDATE_CAPABILITY_STALE",
  "CANDIDATE_CANDIDATESCRIPT_INVALID", "CANDIDATE_EGRESS_PAYLOAD_UNAVAILABLE"
  , "GENERATION_REQUEST_INVALID", "GENERATION_KIND_UNSUPPORTED", "GENERATION_INPUT_CHANGED",
  "GENERATION_HASH_MISMATCH", "GENERATION_OUTPUT_INVALID", "GENERATION_INTERRUPTED",
  "GENERATION_RETRY_NOT_ALLOWED", "GENERATION_TASK_NOT_FOUND"
  , "AGENT_SESSION_INVALID", "AGENT_SESSION_NOT_FOUND", "AGENT_SESSION_ALREADY_ACTIVE",
  "AGENT_SESSION_EGRESS_EXPIRED", "AGENT_SESSION_EGRESS_MISMATCH",
  "AGENT_SESSION_PROVIDER_UNTESTED", "AGENT_SESSION_PROVIDER_UNSUPPORTED",
  "AGENT_SESSION_STEP_LIMIT", "AGENT_SESSION_BUDGET_EXCEEDED", "AGENT_SESSION_BASE_DRIFT"
  , "VISION_PROVIDER_UNSUPPORTED", "VISION_FRAMES_UNMAPPED", "KEYFRAME_PREVIEW_EXPIRED", "KEYFRAME_EGRESS_CONSENT_REQUIRED", "VISION_VOCABULARY_VIOLATION"
] as const;

export type ErrorCode = typeof ERROR_CODES[number] | (string & {});


export interface ApiError {
  code: ErrorCode;
  message: string;
  trace_id: string;
}


export interface ApiErrorResponse {
  error: ApiError;
}


export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}


export class ContractValidationError extends Error {
  constructor(public readonly contract: string, message = "Invalid contract payload") {
    super(`${contract}: ${message}`);
    this.name = "ContractValidationError";
  }
}


const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;


export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isString(value: unknown): value is string { return typeof value === "string"; }

export function isFiniteNumber(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }

export function isId(value: unknown): value is string { return isString(value) && ID_PATTERN.test(value); }

export function isTime(value: unknown): value is string { return isString(value) && value.length > 0; }

export function oneOf<T extends string>(values: readonly T[], value: unknown): value is T { return typeof value === "string" && values.includes(value as T); }

export function isInteger(value: unknown, minimum = 0): value is number { return isFiniteNumber(value) && Number.isInteger(value) && value >= minimum; }

export function isRatio(value: unknown): value is number { return isFiniteNumber(value) && value >= 0 && value <= 1; }

export function isSha256(value: unknown): value is string { return isString(value) && /^(?:sha256:)?[a-f0-9]{64}$/.test(value); }

export function isNullableString(value: unknown): value is string | null { return value === null || isString(value); }

export function isLanguage(value: unknown): value is string { return isString(value) && /^(auto|[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.test(value); }

export function hasSensitiveKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasSensitiveKey);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, item]) => ["installed_path", "install_dir", "path", "absolute_path", "uri", "token", "admin_token", "ui_token", "api_key", "secret", "authorization", "prompt", "raw_response", "http_body", "request_body", "response_body", "body", "request", "response", "system_message", "transcript", "caption", "payload", "stderr", "command", "traceback"].includes(key.toLowerCase()) || hasSensitiveKey(item));
}

export function isBriefText(value: unknown, maximum: number): value is string { return isString(value) && value.length <= maximum && value.trim().length > 0 && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value); }


export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (!isRecord(value) || !isRecord(value.error)) return false;
  return isString(value.error.code) && isString(value.error.message) && isString(value.error.trace_id);
}


export function isPage<T>(value: unknown, itemGuard: (item: unknown) => item is T): value is Page<T> {
  if (!isRecord(value) || !Array.isArray(value.items) || !(value.next_cursor === null || isString(value.next_cursor))) return false;
  return value.items.every(itemGuard);
}


export function asEntityId<T extends GrantId | ProjectId | AssetId | MediaId | JobId | ArtifactId | ModelId | TranscriptId | TranscriptSegmentId | TranscriptWordId | TimelineRevisionId | TimelineClipId | TimelineCaptionId | RenderArtifactId | ExportRecordId | DestinationGrantId | PlaybackTicketId>(value: string): T {
  if (!ID_PATTERN.test(value)) throw new ContractValidationError("EntityId", "Invalid entity id");
  return value as T;
}

export function parseApiError(value: unknown): ApiErrorResponse {
  if (!isApiErrorResponse(value)) throw new ContractValidationError("ApiError");
  return value;
}


export function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

export const isPlatformPresetId = (value: unknown): value is PlatformPresetId => isId(value) && /^(generic|douyin|wechat-channels|xiaohongshu)$/.test(value);

export const isRenditionPresetId = (value: unknown): value is RenditionPresetId => isId(value) && /^(portrait-9x16-v1|landscape-16x9-v1)$/.test(value);

export const isDirectoryGrantId = (value: unknown): value is DirectoryGrantId => isId(value) && value.startsWith("directory_");

export const isRenditionSnapshotId = (value: unknown): value is RenditionSnapshotId => isId(value) && value.startsWith("rendition_snapshot_");

export const isExportBatchId = (value: unknown): value is ExportBatchId => isId(value) && value.startsWith("export_batch_");

export const isExportBatchItemId = (value: unknown): value is ExportBatchItemId => isId(value) && value.startsWith("export_batch_item_");

export const isRenditionReframeSnapshotId = (value: unknown): value is RenditionReframeSnapshotId => isId(value) && value.startsWith("rendition_reframe_snapshot_");

export const isReframeExportBatchId = (value: unknown): value is ReframeExportBatchId => isId(value) && value.startsWith("reframe_export_batch_");

export const isReframeExportBatchItemId = (value: unknown): value is ReframeExportBatchItemId => isId(value) && value.startsWith("reframe_export_batch_item_");



// ── W3.3 Layer 2 关键帧理解（S2b）────────────────────────────────────────
// 设计门 §4。全部为**增量**：新增类型与新增 JobKind 成员，
// 既有类型/成员零变更（A8 回归锁）。

export type KeyframeEgressPreviewId = string & { readonly __brand: "keyframe_egress_preview_id" };

export type KeyframeGenerationId = string & { readonly __brand: "keyframe_generation_id" };