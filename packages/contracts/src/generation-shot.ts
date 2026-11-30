import { AssetId, ContractValidationError, ErrorCode, JobId, MediaGenerationRequestId, MediaGenerationTaskId, Page, ProjectId, ProviderConfigId, ProviderImagePreviewId, ProviderImageProvenanceId, ShotListId, ShotListRevisionId, ShotRequirementId, isFiniteNumber, isId, isInteger, isPage, isRecord, isSha256, isString, isTime, oneOf, onlyKeys } from "./primitives.js";



export type GenerationKind = "image" | "tts";

export type GenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";

export type GenerationExecutionMode = "simulation_only";


export interface ImageGenerationParameters {
  width: number;
  height: number;
  style_preset_id?: string;
  seed?: number;
}

export interface TtsGenerationParameters {
  voice_preset_id: string;
  language: "zh-CN" | "en-US";
  speed_milli: number;
}

export type MediaGenerationParameters = ImageGenerationParameters | TtsGenerationParameters;

export type MediaGenerationPrepareInput =
  | { generation_kind: "image"; prompt: string; input_refs: string[]; parameters: ImageGenerationParameters }
  | { generation_kind: "tts"; prompt: string; input_refs: string[]; parameters: TtsGenerationParameters };

export type MediaGenerationCreateInput = MediaGenerationPrepareInput & { request_sha256: string };

export interface MediaGenerationPreparedRequest {
  schema_version: 1;
  project_id: ProjectId;
  generation_kind: GenerationKind;
  execution_mode: GenerationExecutionMode;
  prompt_sha256: string;
  input_refs: string[];
  parameters: MediaGenerationParameters;
  request_sha256: string;
}

export interface MediaGenerationRequest {
  request_id: MediaGenerationRequestId;
  project_id: ProjectId;
  generation_kind: GenerationKind;
  execution_mode: GenerationExecutionMode;
  prompt_sha256: string;
  input_refs: string[];
  parameters: MediaGenerationParameters;
  request_sha256: string;
  created_at: string;
}

export type MediaGenerationRequestSummary = MediaGenerationRequest;

export interface MediaGenerationResultSummary {
  execution_mode: GenerationExecutionMode;
  outcome: "validated_without_media";
  provider_call_count: 0;
}

export interface MediaGenerationTaskError { code: ErrorCode; message: string }

export interface MediaGenerationTask {
  task_id: MediaGenerationTaskId;
  request_id: MediaGenerationRequestId;
  job_id: JobId;
  attempt: number;
  status: GenerationStatus;
  stage: "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
  retry_of_task_id: MediaGenerationTaskId | null;
  output_asset_id: AssetId | null;
  output_sha256: string | null;
  result_summary: MediaGenerationResultSummary | null;
  error: MediaGenerationTaskError | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface MediaGenerationCreateResponse { request: MediaGenerationRequest; task: MediaGenerationTask; reused: boolean }

export type MediaGenerationRequestPage = Page<MediaGenerationRequest>;

export type MediaGenerationTaskPage = Page<MediaGenerationTask>;

export type MediaGenerationRetryInput = Record<string, never>;



export type ProviderImageExecutionMode = "provider_image_v1";

export type ProviderImageSize = "1024x1024";

export interface ImageProviderConfigCreateInput { display_name: string; enabled: boolean }

export interface ImageProviderConfigSummary {
  provider_config_id: ProviderConfigId; project_id: ProjectId; provider_kind: "apikey_fun_images";
  adapter_id: "apikey_fun_images_sse_v1"; capability: "image_text_to_image"; protocol_version: "1";
  display_name: string; model: "gpt-image-2"; enabled: boolean; price_per_image: 0.1; price_2k_per_image: 0.15; price_currency: "CNY";
  credential_status: "missing" | "configured"; created_at: string; updated_at: string;
}

export interface ImageProviderConfigPage { items: ImageProviderConfigSummary[] }

export interface ProviderImageGenerationPrepareInput { provider_config_id: ProviderConfigId; prompt: string; size: ProviderImageSize }

export interface ProviderImageGenerationPreparedPreview {
  preview_id: ProviderImagePreviewId; project_id: ProjectId; execution_mode: ProviderImageExecutionMode;
  prompt_sha256: string; payload_sha256: string; size: ProviderImageSize; output_format: "png"; image_count: 1;
  provider: { provider_config_id: ProviderConfigId; provider_kind: "apikey_fun_images"; adapter_id: "apikey_fun_images_sse_v1"; model: "gpt-image-2" };
  estimated_cost: number | null; estimated_cost_currency: "CNY"; price_tier: "1K"; expires_at: string;
}

export interface ProviderImageGenerationCreateInput { preview_id: ProviderImagePreviewId; payload_sha256: string; confirmed: true }

export interface ProviderImageGenerationRequest {
  request_id: MediaGenerationRequestId; project_id: ProjectId; generation_kind: "image"; execution_mode: ProviderImageExecutionMode;
  prompt_sha256: string; parameters: { size: ProviderImageSize }; request_sha256: string; created_at: string;
}

export interface ProviderImageAssetSummary {
  asset_id: AssetId; display_name: string; kind: "image"; storage_mode: "managed"; availability: "available";
}

export interface ProviderImageGenerationResultSummary {
  execution_mode: ProviderImageExecutionMode; provider_call_count: 1;
  asset: ProviderImageAssetSummary; output: { format: "png"; width: number; height: number; size_bytes: number; sha256: string };
  provider: { kind: "apikey_fun_images"; adapter_id: "apikey_fun_images_sse_v1"; model: "gpt-image-2" };
  estimated_cost: number | null; estimated_cost_currency: "CNY"; price_tier: "1K"; provenance_id: ProviderImageProvenanceId;
}

export interface ProviderImageGenerationTask {
  task_id: MediaGenerationTaskId; request_id: MediaGenerationRequestId; job_id: JobId; attempt: number;
  status: GenerationStatus; stage: string; retry_of_task_id: MediaGenerationTaskId | null;
  provider_call_count: 0 | 1; provider_may_have_processed: boolean; estimated_cost: number | null;
  estimated_cost_currency: "CNY"; price_tier: "1K";
  output_asset_id: AssetId | null; output_sha256: string | null; result_summary: ProviderImageGenerationResultSummary | null;
  error: MediaGenerationTaskError | null; created_at: string; updated_at: string; finished_at: string | null;
}

export interface ProviderImageGenerationCreateResponse { request: ProviderImageGenerationRequest; task: ProviderImageGenerationTask; reused: boolean }

export type ProviderImageGenerationRequestPage = Page<ProviderImageGenerationRequest>;

export type ProviderImageGenerationTaskPage = Page<ProviderImageGenerationTask>;

export interface ProviderImageGenerationRetryPrepareInput { prompt: string }

export type ProviderImageGenerationRetryPreparedPreview = ProviderImageGenerationPreparedPreview;

export type ProviderImageGenerationRetryInput = ProviderImageGenerationCreateInput;

export interface ShotVisualRequirementInput {
  requirement_kind: "existing_media" | "image";
  source_asset_id: AssetId | null;
}

export interface ShotNarrationRequirementInput {
  requirement_kind: "tts";
  text: string;
}

export interface ShotRequirementInput {
  title: string;
  visual_direction: string;
  target_duration_us: number | null;
  visual: ShotVisualRequirementInput;
  narration: ShotNarrationRequirementInput | null;
}

export interface ShotListRevisionCreateInput {
  schema_version: 1;
  base_revision_id: ShotListRevisionId | null;
  title: string;
  summary: string;
  requirements: ShotRequirementInput[];
}

export interface ShotListConfirmInput {
  revision_id: ShotListRevisionId;
  expected_current_revision_id: ShotListRevisionId;
}

export interface ShotRequirement extends ShotRequirementInput {
  shot_requirement_id: ShotRequirementId;
  shot_list_revision_id: ShotListRevisionId;
  ordinal: number;
}

export interface ShotListRevisionSummary {
  schema_version: 1;
  shot_list_revision_id: ShotListRevisionId;
  shot_list_id: ShotListId;
  project_id: ProjectId;
  parent_revision_id: ShotListRevisionId | null;
  title: string;
  requirement_count: number;
  document_sha256: string;
  created_at: string;
}

export interface ShotListRevisionDetail extends ShotListRevisionSummary {
  summary: string;
  requirements: ShotRequirement[];
}

export interface ShotListState {
  shot_list_id: ShotListId | null;
  project_id: ProjectId;
  lifecycle: "empty" | "drafted" | "confirmed";
  current_revision: ShotListRevisionDetail | null;
  confirmed_revision: ShotListRevisionSummary | null;
}

export interface ShotListRevisionCreateResponse {
  revision: ShotListRevisionDetail;
  state: ShotListState;
  reused: boolean;
}

export interface ShotListConfirmResponse {
  state: ShotListState;
  reused: boolean;
}

export type ShotListRevisionPage = Page<ShotListRevisionSummary>;

const GENERATION_STATUSES: GenerationStatus[] = ["queued", "running", "succeeded", "failed", "cancelled", "interrupted"];

const GENERATION_STAGES = ["queued", "running", "completed", "failed", "cancelled", "interrupted"] as const;

const GENERATION_RESPONSE_SENSITIVE_KEYS = new Set(["prompt", "absolute_path", "path", "uri", "transcript", "caption", "payload", "raw_response", "stderr", "command", "traceback", "api_key", "secret", "authorization", "token"]);

function hasGenerationResponseSensitiveKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasGenerationResponseSensitiveKey);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, item]) => GENERATION_RESPONSE_SENSITIVE_KEYS.has(key.toLowerCase()) || hasGenerationResponseSensitiveKey(item));
}

function isGenerationPrompt(value: unknown): value is string {
  return isString(value) && value.length >= 1 && value.length <= 4000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);
}

function isInputRefs(value: unknown, canonical = false): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32 || !value.every(isId) || new Set(value).size !== value.length) return false;
  return !canonical || value.every((item, index) => index === 0 || value[index - 1] <= item);
}

export function isImageGenerationParameters(value: unknown): value is ImageGenerationParameters {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["width", "height", "style_preset_id", "seed"])
    && isInteger(value.width, 64) && value.width <= 4096 && isInteger(value.height, 64) && value.height <= 4096
    && (value.style_preset_id === undefined || isId(value.style_preset_id))
    && (value.seed === undefined || (isInteger(value.seed) && value.seed <= 2147483647));
}

export function isTtsGenerationParameters(value: unknown): value is TtsGenerationParameters {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["voice_preset_id", "language", "speed_milli"])
    && isId(value.voice_preset_id) && oneOf(["zh-CN", "en-US"] as const, value.language)
    && isInteger(value.speed_milli, 500) && value.speed_milli <= 2000;
}

function isGenerationParameters(kind: unknown, value: unknown): value is MediaGenerationParameters {
  return kind === "image" ? isImageGenerationParameters(value) : kind === "tts" ? isTtsGenerationParameters(value) : false;
}

export function isMediaGenerationPrepareInput(value: unknown): value is MediaGenerationPrepareInput {
  return isRecord(value) && onlyKeys(value, ["generation_kind", "prompt", "input_refs", "parameters"])
    && oneOf(["image", "tts"] as const, value.generation_kind) && isGenerationPrompt(value.prompt)
    && isInputRefs(value.input_refs) && isGenerationParameters(value.generation_kind, value.parameters);
}

export function isMediaGenerationCreateInput(value: unknown): value is MediaGenerationCreateInput {
  if (!isRecord(value) || !onlyKeys(value, ["generation_kind", "prompt", "input_refs", "parameters", "request_sha256"]) || !isSha256(value.request_sha256)) return false;
  const { request_sha256: _requestSha256, ...prepare } = value;
  return isMediaGenerationPrepareInput(prepare);
}

export function isMediaGenerationPreparedRequest(value: unknown): value is MediaGenerationPreparedRequest {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["schema_version", "project_id", "generation_kind", "execution_mode", "prompt_sha256", "input_refs", "parameters", "request_sha256"])
    && value.schema_version === 1 && isId(value.project_id) && oneOf(["image", "tts"] as const, value.generation_kind)
    && value.execution_mode === "simulation_only" && isSha256(value.prompt_sha256) && isInputRefs(value.input_refs, true)
    && isGenerationParameters(value.generation_kind, value.parameters) && isSha256(value.request_sha256);
}

export function isMediaGenerationRequest(value: unknown): value is MediaGenerationRequest {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["request_id", "project_id", "generation_kind", "execution_mode", "prompt_sha256", "input_refs", "parameters", "request_sha256", "created_at"])
    && isId(value.request_id) && isId(value.project_id) && oneOf(["image", "tts"] as const, value.generation_kind)
    && value.execution_mode === "simulation_only" && isSha256(value.prompt_sha256) && isInputRefs(value.input_refs, true)
    && isGenerationParameters(value.generation_kind, value.parameters) && isSha256(value.request_sha256) && isTime(value.created_at);
}

export function isMediaGenerationResultSummary(value: unknown): value is MediaGenerationResultSummary {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["execution_mode", "outcome", "provider_call_count"])
    && value.execution_mode === "simulation_only" && value.outcome === "validated_without_media" && value.provider_call_count === 0;
}

export function isMediaGenerationTask(value: unknown): value is MediaGenerationTask {
  if (!isRecord(value) || hasGenerationResponseSensitiveKey(value) || !onlyKeys(value, ["task_id", "request_id", "job_id", "attempt", "status", "stage", "retry_of_task_id", "output_asset_id", "output_sha256", "result_summary", "error", "created_at", "updated_at", "finished_at"])) return false;
  if (!isId(value.task_id) || !isId(value.request_id) || !isId(value.job_id) || !isInteger(value.attempt, 1) || !oneOf(GENERATION_STATUSES, value.status) || !oneOf(GENERATION_STAGES, value.stage)) return false;
  if (!(value.retry_of_task_id === null || isId(value.retry_of_task_id)) || !(value.output_asset_id === null || isId(value.output_asset_id)) || !(value.output_sha256 === null || isSha256(value.output_sha256))) return false;
  if (!(value.result_summary === null || isMediaGenerationResultSummary(value.result_summary)) || !(value.error === null || (isRecord(value.error) && onlyKeys(value.error, ["code", "message"]) && isString(value.error.code) && isString(value.error.message)))) return false;
  if (!isTime(value.created_at) || !isTime(value.updated_at) || !(value.finished_at === null || isTime(value.finished_at))) return false;
  if (value.status === "succeeded" && (value.stage !== "completed" || !isMediaGenerationResultSummary(value.result_summary) || value.error !== null)) return false;
  if (value.status !== "succeeded" && value.result_summary !== null) return false;
  if (["queued", "running"].includes(value.status) && value.finished_at !== null) return false;
  return true;
}

export function isMediaGenerationCreateResponse(value: unknown): value is MediaGenerationCreateResponse {
  return isRecord(value) && !hasGenerationResponseSensitiveKey(value) && onlyKeys(value, ["request", "task", "reused"])
    && isMediaGenerationRequest(value.request) && isMediaGenerationTask(value.task) && typeof value.reused === "boolean"
    && value.task.request_id === value.request.request_id;
}

export function isMediaGenerationRequestPage(value: unknown): value is MediaGenerationRequestPage { return isPage(value, isMediaGenerationRequest); }

export function isMediaGenerationTaskPage(value: unknown): value is MediaGenerationTaskPage { return isPage(value, isMediaGenerationTask); }

export function isMediaGenerationRetryInput(value: unknown): value is MediaGenerationRetryInput { return isRecord(value) && Object.keys(value).length === 0; }


const PROVIDER_IMAGE_SIZES: ProviderImageSize[] = ["1024x1024"];

function isProviderImageSafe(value: unknown): boolean { return !hasGenerationResponseSensitiveKey(value); }

export function isImageProviderConfigCreateInput(value: unknown): value is ImageProviderConfigCreateInput {
  return isRecord(value) && onlyKeys(value, ["display_name", "enabled"]) && isString(value.display_name) && value.display_name.trim().length >= 1 && value.display_name.trim().length <= 120 && typeof value.enabled === "boolean";
}

export function isImageProviderConfigSummary(value: unknown): value is ImageProviderConfigSummary {
  return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["provider_config_id", "project_id", "provider_kind", "adapter_id", "capability", "protocol_version", "display_name", "model", "enabled", "price_per_image", "price_2k_per_image", "price_currency", "credential_status", "created_at", "updated_at"]) && isId(value.provider_config_id) && isId(value.project_id) && value.provider_kind === "apikey_fun_images" && value.adapter_id === "apikey_fun_images_sse_v1" && value.capability === "image_text_to_image" && value.protocol_version === "1" && isString(value.display_name) && value.model === "gpt-image-2" && typeof value.enabled === "boolean" && value.price_per_image === 0.1 && value.price_2k_per_image === 0.15 && value.price_currency === "CNY" && oneOf(["missing", "configured"] as const, value.credential_status) && isTime(value.created_at) && isTime(value.updated_at);
}

export function isImageProviderConfigPage(value: unknown): value is ImageProviderConfigPage { return isRecord(value) && onlyKeys(value, ["items"]) && Array.isArray(value.items) && value.items.every(isImageProviderConfigSummary); }

export function isProviderImageGenerationPrepareInput(value: unknown): value is ProviderImageGenerationPrepareInput { return isRecord(value) && onlyKeys(value, ["provider_config_id", "prompt", "size"]) && isId(value.provider_config_id) && isGenerationPrompt(value.prompt) && oneOf(PROVIDER_IMAGE_SIZES, value.size); }

export function isProviderImageGenerationPreparedPreview(value: unknown): value is ProviderImageGenerationPreparedPreview {
  return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["preview_id", "project_id", "execution_mode", "prompt_sha256", "payload_sha256", "size", "output_format", "image_count", "provider", "estimated_cost", "estimated_cost_currency", "price_tier", "expires_at"]) && isId(value.preview_id) && isId(value.project_id) && value.execution_mode === "provider_image_v1" && isSha256(value.prompt_sha256) && isSha256(value.payload_sha256) && oneOf(PROVIDER_IMAGE_SIZES, value.size) && value.output_format === "png" && value.image_count === 1 && isRecord(value.provider) && onlyKeys(value.provider, ["provider_config_id", "provider_kind", "adapter_id", "model"]) && isId(value.provider.provider_config_id) && value.provider.provider_kind === "apikey_fun_images" && value.provider.adapter_id === "apikey_fun_images_sse_v1" && value.provider.model === "gpt-image-2" && (value.estimated_cost === null || (isFiniteNumber(value.estimated_cost) && value.estimated_cost >= 0)) && value.estimated_cost_currency === "CNY" && value.price_tier === "1K" && isTime(value.expires_at);
}

export function isProviderImageGenerationCreateInput(value: unknown): value is ProviderImageGenerationCreateInput { return isRecord(value) && onlyKeys(value, ["preview_id", "payload_sha256", "confirmed"]) && isId(value.preview_id) && isSha256(value.payload_sha256) && value.confirmed === true; }

export function isProviderImageGenerationRequest(value: unknown): value is ProviderImageGenerationRequest { return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["request_id", "project_id", "generation_kind", "execution_mode", "prompt_sha256", "parameters", "request_sha256", "created_at"]) && isId(value.request_id) && isId(value.project_id) && value.generation_kind === "image" && value.execution_mode === "provider_image_v1" && isSha256(value.prompt_sha256) && isRecord(value.parameters) && onlyKeys(value.parameters, ["size"]) && oneOf(PROVIDER_IMAGE_SIZES, value.parameters.size) && isSha256(value.request_sha256) && isTime(value.created_at); }

export function isProviderImageAssetSummary(value: unknown): value is ProviderImageAssetSummary { return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["asset_id", "display_name", "kind", "storage_mode", "availability"]) && isId(value.asset_id) && isString(value.display_name) && value.kind === "image" && value.storage_mode === "managed" && value.availability === "available"; }

export function isProviderImageGenerationResultSummary(value: unknown): value is ProviderImageGenerationResultSummary { return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["execution_mode", "provider_call_count", "asset", "output", "provider", "estimated_cost", "estimated_cost_currency", "price_tier", "provenance_id"]) && value.execution_mode === "provider_image_v1" && value.provider_call_count === 1 && isProviderImageAssetSummary(value.asset) && isRecord(value.output) && onlyKeys(value.output, ["format", "width", "height", "size_bytes", "sha256"]) && value.output.format === "png" && isInteger(value.output.width, 1) && isInteger(value.output.height, 1) && isInteger(value.output.size_bytes, 1) && isSha256(value.output.sha256) && isRecord(value.provider) && onlyKeys(value.provider, ["kind", "adapter_id", "model"]) && value.provider.kind === "apikey_fun_images" && value.provider.adapter_id === "apikey_fun_images_sse_v1" && value.provider.model === "gpt-image-2" && (value.estimated_cost === null || (isFiniteNumber(value.estimated_cost) && value.estimated_cost >= 0)) && value.estimated_cost_currency === "CNY" && value.price_tier === "1K" && isId(value.provenance_id); }

export function isProviderImageGenerationTask(value: unknown): value is ProviderImageGenerationTask { if (!isRecord(value) || !isProviderImageSafe(value) || !onlyKeys(value, ["task_id", "request_id", "job_id", "attempt", "status", "stage", "retry_of_task_id", "provider_call_count", "provider_may_have_processed", "estimated_cost", "estimated_cost_currency", "price_tier", "output_asset_id", "output_sha256", "result_summary", "error", "created_at", "updated_at", "finished_at"])) return false; return isId(value.task_id) && isId(value.request_id) && isId(value.job_id) && isInteger(value.attempt, 1) && oneOf(GENERATION_STATUSES, value.status) && isString(value.stage) && value.stage.length > 0 && (value.retry_of_task_id === null || isId(value.retry_of_task_id)) && (value.provider_call_count === 0 || value.provider_call_count === 1) && typeof value.provider_may_have_processed === "boolean" && (!value.provider_may_have_processed || value.provider_call_count === 1) && (value.estimated_cost === null || (isFiniteNumber(value.estimated_cost) && value.estimated_cost >= 0)) && value.estimated_cost_currency === "CNY" && value.price_tier === "1K" && (value.output_asset_id === null || isId(value.output_asset_id)) && (value.output_sha256 === null || isSha256(value.output_sha256)) && (value.result_summary === null || isProviderImageGenerationResultSummary(value.result_summary)) && (value.error === null || (isRecord(value.error) && onlyKeys(value.error, ["code", "message"]) && isString(value.error.code) && isString(value.error.message))) && isTime(value.created_at) && isTime(value.updated_at) && (value.finished_at === null || isTime(value.finished_at)) && (value.status !== "succeeded" || (value.result_summary !== null && value.error === null)); }

export function isProviderImageGenerationCreateResponse(value: unknown): value is ProviderImageGenerationCreateResponse { return isRecord(value) && isProviderImageSafe(value) && onlyKeys(value, ["request", "task", "reused"]) && isProviderImageGenerationRequest(value.request) && isProviderImageGenerationTask(value.task) && typeof value.reused === "boolean" && value.task.request_id === value.request.request_id; }

export function isProviderImageGenerationRequestPage(value: unknown): value is ProviderImageGenerationRequestPage { return isPage(value, isProviderImageGenerationRequest); }

export function isProviderImageGenerationTaskPage(value: unknown): value is ProviderImageGenerationTaskPage { return isPage(value, isProviderImageGenerationTask); }

export function isProviderImageGenerationRetryPrepareInput(value: unknown): value is ProviderImageGenerationRetryPrepareInput { return isRecord(value) && onlyKeys(value, ["prompt"]) && isGenerationPrompt(value.prompt); }

export const isProviderImageGenerationRetryPreparedPreview = isProviderImageGenerationPreparedPreview;

export const isProviderImageGenerationRetryInput = isProviderImageGenerationCreateInput;

const SHOT_SENSITIVE_KEYS = new Set([
  "path", "uri", "absolute_path", "prompt", "transcript", "caption", "authorization",
  "api_key", "secret", "payload", "raw_exception", "raw_response", "stderr", "command", "traceback"
]);

function hasShotSensitiveKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasShotSensitiveKey);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, item]) => SHOT_SENSITIVE_KEYS.has(key.toLowerCase()) || hasShotSensitiveKey(item));
}

function isShotText(value: unknown, minimum: number, maximum: number): value is string {
  return isString(value) && value.length >= minimum && value.length <= maximum && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
}

export function isShotVisualRequirementInput(value: unknown): value is ShotVisualRequirementInput {
  if (!isRecord(value) || hasShotSensitiveKey(value) || !onlyKeys(value, ["requirement_kind", "source_asset_id"])) return false;
  return (value.requirement_kind === "existing_media" && isId(value.source_asset_id))
    || (value.requirement_kind === "image" && value.source_asset_id === null);
}

export function isShotNarrationRequirementInput(value: unknown): value is ShotNarrationRequirementInput {
  return isRecord(value) && !hasShotSensitiveKey(value) && onlyKeys(value, ["requirement_kind", "text"])
    && value.requirement_kind === "tts" && isShotText(value.text, 1, 2000);
}

export function isShotRequirementInput(value: unknown): value is ShotRequirementInput {
  return isRecord(value) && !hasShotSensitiveKey(value)
    && onlyKeys(value, ["title", "visual_direction", "target_duration_us", "visual", "narration"])
    && isShotText(value.title, 1, 120) && isShotText(value.visual_direction, 1, 2000)
    && (value.target_duration_us === null || (isInteger(value.target_duration_us, 100_000) && value.target_duration_us <= 600_000_000))
    && isShotVisualRequirementInput(value.visual)
    && (value.narration === null || isShotNarrationRequirementInput(value.narration));
}

export function isShotListRevisionCreateInput(value: unknown): value is ShotListRevisionCreateInput {
  return isRecord(value) && !hasShotSensitiveKey(value)
    && onlyKeys(value, ["schema_version", "base_revision_id", "title", "summary", "requirements"])
    && value.schema_version === 1 && (value.base_revision_id === null || isId(value.base_revision_id))
    && isShotText(value.title, 1, 120) && isShotText(value.summary, 0, 4000)
    && Array.isArray(value.requirements) && value.requirements.length >= 1 && value.requirements.length <= 24
    && value.requirements.every(isShotRequirementInput);
}

export function isShotListConfirmInput(value: unknown): value is ShotListConfirmInput {
  return isRecord(value) && !hasShotSensitiveKey(value)
    && onlyKeys(value, ["revision_id", "expected_current_revision_id"])
    && isId(value.revision_id) && isId(value.expected_current_revision_id);
}

export function isShotRequirement(value: unknown): value is ShotRequirement {
  return isRecord(value) && !hasShotSensitiveKey(value)
    && onlyKeys(value, ["shot_requirement_id", "shot_list_revision_id", "ordinal", "title", "visual_direction", "target_duration_us", "visual", "narration"])
    && isId(value.shot_requirement_id) && isId(value.shot_list_revision_id) && isInteger(value.ordinal, 0) && value.ordinal <= 23
    && isShotRequirementInput({ title: value.title, visual_direction: value.visual_direction, target_duration_us: value.target_duration_us, visual: value.visual, narration: value.narration });
}

export function isShotListRevisionSummary(value: unknown): value is ShotListRevisionSummary {
  return isRecord(value) && !hasShotSensitiveKey(value)
    && onlyKeys(value, ["schema_version", "shot_list_revision_id", "shot_list_id", "project_id", "parent_revision_id", "title", "requirement_count", "document_sha256", "created_at"])
    && value.schema_version === 1 && isId(value.shot_list_revision_id) && isId(value.shot_list_id) && isId(value.project_id)
    && (value.parent_revision_id === null || isId(value.parent_revision_id)) && isShotText(value.title, 1, 120)
    && isInteger(value.requirement_count, 1) && value.requirement_count <= 24 && isSha256(value.document_sha256) && isTime(value.created_at);
}

export function isShotListRevisionDetail(value: unknown): value is ShotListRevisionDetail {
  if (!isRecord(value) || hasShotSensitiveKey(value)
    || !onlyKeys(value, ["schema_version", "shot_list_revision_id", "shot_list_id", "project_id", "parent_revision_id", "title", "requirement_count", "document_sha256", "created_at", "summary", "requirements"])) return false;
  const summary = { schema_version: value.schema_version, shot_list_revision_id: value.shot_list_revision_id, shot_list_id: value.shot_list_id, project_id: value.project_id, parent_revision_id: value.parent_revision_id, title: value.title, requirement_count: value.requirement_count, document_sha256: value.document_sha256, created_at: value.created_at };
  return isShotListRevisionSummary(summary) && isShotText(value.summary, 0, 4000) && Array.isArray(value.requirements)
    && value.requirements.length === value.requirement_count && value.requirements.every((item, ordinal) => isShotRequirement(item) && item.ordinal === ordinal && item.shot_list_revision_id === value.shot_list_revision_id);
}

export function isShotListState(value: unknown): value is ShotListState {
  if (!isRecord(value) || hasShotSensitiveKey(value) || !onlyKeys(value, ["shot_list_id", "project_id", "lifecycle", "current_revision", "confirmed_revision"]) || !isId(value.project_id)) return false;
  if (value.lifecycle === "empty") return value.shot_list_id === null && value.current_revision === null && value.confirmed_revision === null;
  if (!isId(value.shot_list_id) || !isShotListRevisionDetail(value.current_revision) || value.current_revision.project_id !== value.project_id || value.current_revision.shot_list_id !== value.shot_list_id) return false;
  const confirmed = value.confirmed_revision;
  const confirmedValid = isShotListRevisionSummary(confirmed)
    && confirmed.project_id === value.project_id && confirmed.shot_list_id === value.shot_list_id;
  if (value.lifecycle === "drafted") return confirmed === null
    || (confirmedValid && confirmed.shot_list_revision_id !== value.current_revision.shot_list_revision_id);
  return value.lifecycle === "confirmed" && confirmedValid
    && confirmed.shot_list_revision_id === value.current_revision.shot_list_revision_id;
}

export function isShotListRevisionCreateResponse(value: unknown): value is ShotListRevisionCreateResponse {
  return isRecord(value) && !hasShotSensitiveKey(value) && onlyKeys(value, ["revision", "state", "reused"])
    && isShotListRevisionDetail(value.revision) && isShotListState(value.state) && typeof value.reused === "boolean"
    && value.state.current_revision?.shot_list_revision_id === value.revision.shot_list_revision_id;
}

export function isShotListConfirmResponse(value: unknown): value is ShotListConfirmResponse {
  return isRecord(value) && !hasShotSensitiveKey(value) && onlyKeys(value, ["state", "reused"])
    && isShotListState(value.state) && typeof value.reused === "boolean" && value.state.lifecycle === "confirmed";
}

export function isShotListRevisionPage(value: unknown): value is ShotListRevisionPage { return isPage(value, isShotListRevisionSummary); }

export function parseShotListRevisionCreateInput(value: unknown): ShotListRevisionCreateInput { if (!isShotListRevisionCreateInput(value)) throw new ContractValidationError("ShotListRevisionCreateInput"); return value; }

export function parseShotListConfirmInput(value: unknown): ShotListConfirmInput { if (!isShotListConfirmInput(value)) throw new ContractValidationError("ShotListConfirmInput"); return value; }

export function parseShotListRevisionDetail(value: unknown): ShotListRevisionDetail { if (!isShotListRevisionDetail(value)) throw new ContractValidationError("ShotListRevisionDetail"); return value; }

export function parseShotListState(value: unknown): ShotListState { if (!isShotListState(value)) throw new ContractValidationError("ShotListState"); return value; }

export function parseShotListRevisionCreateResponse(value: unknown): ShotListRevisionCreateResponse { if (!isShotListRevisionCreateResponse(value)) throw new ContractValidationError("ShotListRevisionCreateResponse"); return value; }

export function parseShotListConfirmResponse(value: unknown): ShotListConfirmResponse { if (!isShotListConfirmResponse(value)) throw new ContractValidationError("ShotListConfirmResponse"); return value; }

export function parseShotListRevisionPage(value: unknown): ShotListRevisionPage { if (!isShotListRevisionPage(value)) throw new ContractValidationError("ShotListRevisionPage"); return value; }


export function parseMediaGenerationPrepareInput(value: unknown): MediaGenerationPrepareInput { if (!isMediaGenerationPrepareInput(value)) throw new ContractValidationError("MediaGenerationPrepareInput"); return value; }

export function parseMediaGenerationCreateInput(value: unknown): MediaGenerationCreateInput { if (!isMediaGenerationCreateInput(value)) throw new ContractValidationError("MediaGenerationCreateInput"); return value; }

export function parseMediaGenerationPreparedRequest(value: unknown): MediaGenerationPreparedRequest { if (!isMediaGenerationPreparedRequest(value)) throw new ContractValidationError("MediaGenerationPreparedRequest"); return value; }

export function parseMediaGenerationRequest(value: unknown): MediaGenerationRequest { if (!isMediaGenerationRequest(value)) throw new ContractValidationError("MediaGenerationRequest"); return value; }

export function parseMediaGenerationTask(value: unknown): MediaGenerationTask { if (!isMediaGenerationTask(value)) throw new ContractValidationError("MediaGenerationTask"); return value; }

export function parseMediaGenerationCreateResponse(value: unknown): MediaGenerationCreateResponse { if (!isMediaGenerationCreateResponse(value)) throw new ContractValidationError("MediaGenerationCreateResponse"); return value; }

export function parseMediaGenerationRequestPage(value: unknown): MediaGenerationRequestPage { if (!isMediaGenerationRequestPage(value)) throw new ContractValidationError("MediaGenerationRequestPage"); return value; }

export function parseMediaGenerationTaskPage(value: unknown): MediaGenerationTaskPage { if (!isMediaGenerationTaskPage(value)) throw new ContractValidationError("MediaGenerationTaskPage"); return value; }

export function parseMediaGenerationRetryInput(value: unknown): MediaGenerationRetryInput { if (!isMediaGenerationRetryInput(value)) throw new ContractValidationError("MediaGenerationRetryInput"); return value; }


export function parseImageProviderConfigCreateInput(value: unknown): ImageProviderConfigCreateInput { if (!isImageProviderConfigCreateInput(value)) throw new ContractValidationError("ImageProviderConfigCreateInput"); return value; }

export function parseImageProviderConfigSummary(value: unknown): ImageProviderConfigSummary { if (!isImageProviderConfigSummary(value)) throw new ContractValidationError("ImageProviderConfigSummary"); return value; }

export function parseImageProviderConfigPage(value: unknown): ImageProviderConfigPage { if (!isImageProviderConfigPage(value)) throw new ContractValidationError("ImageProviderConfigPage"); return value; }

export function parseProviderImageGenerationPrepareInput(value: unknown): ProviderImageGenerationPrepareInput { if (!isProviderImageGenerationPrepareInput(value)) throw new ContractValidationError("ProviderImageGenerationPrepareInput"); return value; }

export function parseProviderImageGenerationPreparedPreview(value: unknown): ProviderImageGenerationPreparedPreview { if (!isProviderImageGenerationPreparedPreview(value)) throw new ContractValidationError("ProviderImageGenerationPreparedPreview"); return value; }

export function parseProviderImageGenerationCreateInput(value: unknown): ProviderImageGenerationCreateInput { if (!isProviderImageGenerationCreateInput(value)) throw new ContractValidationError("ProviderImageGenerationCreateInput"); return value; }

export function parseProviderImageGenerationRequest(value: unknown): ProviderImageGenerationRequest { if (!isProviderImageGenerationRequest(value)) throw new ContractValidationError("ProviderImageGenerationRequest"); return value; }

export function parseProviderImageGenerationTask(value: unknown): ProviderImageGenerationTask { if (!isProviderImageGenerationTask(value)) throw new ContractValidationError("ProviderImageGenerationTask"); return value; }

export function parseProviderImageGenerationCreateResponse(value: unknown): ProviderImageGenerationCreateResponse { if (!isProviderImageGenerationCreateResponse(value)) throw new ContractValidationError("ProviderImageGenerationCreateResponse"); return value; }

export function parseProviderImageGenerationRequestPage(value: unknown): ProviderImageGenerationRequestPage { if (!isProviderImageGenerationRequestPage(value)) throw new ContractValidationError("ProviderImageGenerationRequestPage"); return value; }

export function parseProviderImageGenerationTaskPage(value: unknown): ProviderImageGenerationTaskPage { if (!isProviderImageGenerationTaskPage(value)) throw new ContractValidationError("ProviderImageGenerationTaskPage"); return value; }

export function parseProviderImageGenerationRetryPrepareInput(value: unknown): ProviderImageGenerationRetryPrepareInput { if (!isProviderImageGenerationRetryPrepareInput(value)) throw new ContractValidationError("ProviderImageGenerationRetryPrepareInput"); return value; }