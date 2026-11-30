import { AgentSessionEgressPreviewId, AgentSessionId, AssetId, BriefId, CandidateGenerationId, CandidatePlanId, CaptionsProviderEgressPreviewId, CaptionsProviderGenerationId, ContractValidationError, EgressPreviewId, ErrorCode, ProjectId, ProviderConfigId, ProviderInvocationId, RecipeId, TimelineCaptionId, TimelinePatchEgressPreviewId, TimelinePatchGenerationId, TimelinePatchProposalId, TimelineRevisionId, TranscriptId, TranscriptSegmentId, hasSensitiveKey, isBriefText, isFiniteNumber, isId, isInteger, isRecord, isSha256, isString, isTime, oneOf, onlyKeys } from "./primitives.js";
import { Job, isJob } from "./project-asset.js";
import { CaptionPresetId, TimelineDiff, TimelineLayout, TimelinePatchOperation, isCaptionPresetId, isTimelineDiff, isTimelineLayout, isTimelinePatchOperation } from "./timeline.js";




export type ProviderKind = "openai_compatible_text";

export type CredentialStatus = "missing" | "configured" | "unavailable";

export type TimelinePatchCapabilityStatus = "untested" | "supported" | "unsupported";

// captions 响应适配器阶梯（Core CAPTIONS_ADAPTER_IDS 的契约镜像）
export type CaptionsProviderResponseAdapterId =
  | "openai_chat_completions_json_schema_v1"
  | "openai_chat_completions_captionscript_v1";

export type CandidateCapabilityStatus = "untested" | "supported" | "unsupported";

/**
 * 仅供 Core 持久化及进程内路由使用的固定认证适配器白名单。
 * Renderer 不得据此显示或选择 Provider 协议细节。
 */
export type TimelinePatchResponseAdapterId =
  | "openai_responses_json_schema_v1"
  | "openai_responses_patchscript_v1"
  | "openai_chat_completions_json_schema_v1"
  | "openai_chat_completions_patchscript_v1";

export type CandidateResponseAdapterId =
  | "openai_responses_json_schema_v1"
  | "openai_responses_candidatescript_v1"
  | "openai_chat_completions_json_schema_v1"
  | "openai_chat_completions_candidatescript_v1";

export type OriginalAudioPolicy = "preserve" | "mute";

export type CaptionPolicy = "auto_from_transcript" | "none";

export type CandidateVariant = "balanced" | "compact" | "bold";

export type CandidateGenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";

export type ProviderInvocationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";


export interface Brief {
  schema_version: 1; brief_id: BriefId; project_id: ProjectId; topic: string; audience: string;
  target_platform: "generic_vertical"; target_duration_us: number; narrative_goal: string; style_notes: string;
  must_keep: string[]; forbidden: string[]; original_audio_policy: OriginalAudioPolicy; caption_policy: CaptionPolicy;
  caption_preset_id: CaptionPresetId; default_layout: TimelineLayout; document_sha256: string;
}

export interface BriefInput extends Omit<Brief, "brief_id" | "project_id" | "document_sha256"> {}

export interface Recipe {
  schema_version: 1; recipe_id: RecipeId; name: string; summary: string; rules: { selection: string; pace: string; max_gap_us: number }; document_sha256: string;
}

export interface ProviderConfig {
  provider_config_id: ProviderConfigId; kind: ProviderKind; display_name: string; base_url: string; model: string;
  enabled: boolean; credential_status: CredentialStatus; input_price_per_million: number | null;
  output_price_per_million: number | null; timeline_patch_capability_status: TimelinePatchCapabilityStatus;
  timeline_patch_response_adapter_id: TimelinePatchResponseAdapterId | null; timeline_patch_probe_protocol_version: string | null;
  timeline_patch_capability_tested_at: string | null; timeline_patch_capability_failure_code: ErrorCode | null;
  timeline_patch_capability_probe_sha256: string | null;
  candidate_capability_status: CandidateCapabilityStatus;
  candidate_response_adapter_id: CandidateResponseAdapterId | null; candidate_probe_protocol_version: string | null;
  candidate_capability_tested_at: string | null; candidate_capability_failure_code: ErrorCode | null;
  candidate_capability_probe_sha256: string | null;
  // captions Provider 适配器阶梯（ADAPTER_DESIGN_GATE 2026-10-05）：与
  // timeline_patch/candidate 对称的能力元数据；UI 依此判断是否可发起字幕优化。
  captions_provider_capability_status: TimelinePatchCapabilityStatus;
  captions_provider_response_adapter_id: CaptionsProviderResponseAdapterId | null;
  captions_provider_probe_protocol_version: string | null;
  captions_provider_capability_tested_at: string | null;
  captions_provider_capability_failure_code: ErrorCode | null;
  captions_provider_capability_probe_sha256: string | null;
  created_at: string; updated_at: string;
}

export interface TimelinePatchCapabilityTestResponse {
  timeline_patch_capability_status: TimelinePatchCapabilityStatus;
  timeline_patch_response_adapter_id: TimelinePatchResponseAdapterId | null; timeline_patch_probe_protocol_version: string | null;
  timeline_patch_capability_tested_at: string | null; timeline_patch_capability_failure_code: ErrorCode | null;
  timeline_patch_capability_probe_sha256: string | null;
}

export interface ProviderCapabilityTestResult {
  candidate_capability_status: CandidateCapabilityStatus;
  candidate_response_adapter_id: CandidateResponseAdapterId | null; candidate_probe_protocol_version: string | null;
  candidate_capability_tested_at: string | null; candidate_capability_failure_code: ErrorCode | null;
  candidate_capability_probe_sha256: string | null;
}

export interface EgressPreview {
  egress_preview_id: EgressPreviewId; provider: { display_name: string; origin: string; model: string };
  prompt_template_version: string; sent_fields: string[]; payload_sha256: string; expires_at: string;
  payload: Record<string, unknown>; stats: { transcript_count: number; segment_count: number; character_count: number; estimated_tokens: number };
}

export interface CandidateClip {
  clip_id: string; order_index: number; asset_id: AssetId; transcript_id: TranscriptId; segment_ids: TranscriptSegmentId[];
  source_start_us: number; source_end_us: number; reason: string; model_score: number | null; caption_text: string;
}

export interface CandidatePlan {
  candidate_plan_id: CandidatePlanId; project_id: ProjectId; candidate_generation_id: CandidateGenerationId; variant: CandidateVariant;
  schema_version: 1; ordinal: number; title_suggestion: string; summary: string; duration_us: number; clips: CandidateClip[]; warnings: string[]; document_sha256: string;
}

export interface CandidateGeneration {
  candidate_generation_id: CandidateGenerationId; project_id: ProjectId; status: CandidateGenerationStatus; payload_sha256: string;
  created_at: string; updated_at: string; finished_at: string | null; candidate_plans?: CandidatePlan[];
}

export interface ProviderInvocation {
  provider_config_id: ProviderConfigId; provider_invocation_id: ProviderInvocationId; status: ProviderInvocationStatus;
}

export interface CandidateAdoption { schema_version: 1; candidate_document_sha256: string; base_revision_id: TimelineRevisionId | null; }

export interface TimelinePatch { schema_version: 1; base_revision_id: TimelineRevisionId; operations: TimelinePatchOperation[]; summary: string; }


export type TimelinePatchGenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";

export interface TimelinePatchEgressPreview {
  timeline_patch_egress_preview_id: TimelinePatchEgressPreviewId;
  provider: { display_name: string; origin: string; model: string };
  prompt_template_version: string; output_schema_version: string; sent_fields: string[]; payload_sha256: string;
  character_count: number; estimated_tokens: number; clip_count: number; caption_count: number; locked_count: number; expires_at: string;
}

export interface TimelinePatchGeneration {
  timeline_patch_generation_id: TimelinePatchGenerationId; project_id: ProjectId; base_revision_id: TimelineRevisionId;
  base_document_sha256: string; status: TimelinePatchGenerationStatus; payload_sha256: string;
  created_at: string; updated_at: string; finished_at: string | null;
}

export interface TimelinePatchProposal {
  schema_version: 1; timeline_patch_proposal_id: TimelinePatchProposalId; timeline_patch_generation_id: TimelinePatchGenerationId;
  project_id: ProjectId; base_revision_id: TimelineRevisionId; base_document_sha256: string; provider_config_id: ProviderConfigId;
  provider_display_name: string; model: string; prompt_template_version: string; output_schema_version: string;
  patch: TimelinePatch; patch_sha256: string; proposed_document_sha256: string; diff: TimelineDiff; created_at: string;
  applied_revision_id: TimelineRevisionId | null; generation_status: TimelinePatchGenerationStatus;
}

export interface TimelinePatchPrepareRequest { base_revision_id: TimelineRevisionId; provider_config_id: ProviderConfigId; instruction: string; }

export interface TimelinePatchGenerationCreateRequest { timeline_patch_egress_preview_id: TimelinePatchEgressPreviewId; payload_sha256: string; }

export interface TimelinePatchGenerationCreateResponse { timeline_patch_generation_id: TimelinePatchGenerationId; job: Job; }

export type CaptionsProviderGenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled" | "interrupted";

export interface CaptionsProviderEgressPreview {
  captions_provider_egress_preview_id: CaptionsProviderEgressPreviewId;
  provider: { display_name: string; origin: string; model: string };
  prompt_template_version: string; output_schema_version: string; sent_fields: string[]; payload_sha256: string;
  segment_count: number; character_count: number; expires_at: string;
}

export interface CaptionsProviderPrepareRequest { base_revision_id: TimelineRevisionId; provider_config_id: ProviderConfigId; transcript_id: TranscriptId; segment_ids: TranscriptSegmentId[]; language?: string | null; preset_id: string; max_chars_per_caption: number; }

export interface CaptionsProviderCreateRequest { captions_provider_egress_preview_id: CaptionsProviderEgressPreviewId; payload_sha256: string; }

export interface CaptionsProviderGeneration { captions_provider_generation_id: CaptionsProviderGenerationId; project_id: ProjectId; base_revision_id: TimelineRevisionId; status: CaptionsProviderGenerationStatus; payload_sha256: string; created_at: string; updated_at: string; finished_at: string | null; }

export interface CaptionsProviderCreateResponse { captions_provider_generation_id: CaptionsProviderGenerationId; status: CaptionsProviderGenerationStatus; consent_id: string; }

export interface CaptionsProviderProposalApplyRequest { base_revision_id: TimelineRevisionId; proposed_document_sha256: string; }

export interface CaptionsProviderProposal { captions_provider_proposal_id: string; generation_id: CaptionsProviderGenerationId; project_id: ProjectId; base_revision_id: TimelineRevisionId; base_document_sha256: string; patch: { summary: string; operations: Array<{ op: "update_caption"; caption_id: TimelineCaptionId; text: string }> }; patch_sha256: string; proposed_document_sha256: string; created_at: string; applied_revision_id: TimelineRevisionId | null; }

export interface TimelinePatchProposalApplyRequest { base_revision_id: TimelineRevisionId; proposed_document_sha256: string; }


// W1.1 剪辑语法层（P-A：零 egress）——工具目录 / 干跑 / 提案 / 采纳
export interface EditingGrammarTool {
  name: string;
  title: string;
  description: string;
  parameters_schema: Record<string, unknown>;
  preconditions: string[];
}

export interface EditingGrammarPrepareResult {
  planner: string;
  params: Record<string, unknown>;
  summary: string;
  operations: TimelinePatchOperation[];
  operations_count: number;
  noop: boolean;
  rationale: Record<string, unknown>;
  base_revision_id: TimelineRevisionId;
  base_document_sha256: string;
}

/** 语法提案 patch：summary + operations（无 TimelinePatch 的 schema/base 包装）。 */
export interface EditingGrammarPatch {
  summary: string;
  operations: TimelinePatchOperation[];
}

export interface EditingGrammarProposal {
  editing_grammar_proposal_id: string;
  project_id: ProjectId;
  planner: string;
  params: Record<string, unknown>;
  base_revision_id: TimelineRevisionId;
  base_document_sha256: string;
  patch: EditingGrammarPatch;
  patch_sha256: string;
  proposed_document_sha256: string;
  rationale: Record<string, unknown>;
  diff: TimelineDiff;
  created_at: string;
  applied_revision_id: TimelineRevisionId | null;
}

export interface EditingGrammarProposalListItem {
  id: string;
  planner: string;
  base_revision_id: TimelineRevisionId;
  proposed_document_sha256: string;
  created_at: string;
  patch_sha256: string;
}


// AI-1（ADR-0003 D2）：内置多步 agent 会话——单发提案升级为带校验反馈重试的
// 有界循环；一个会话 = 一次 consent；每步成功即落不可变 Revision。
export type AgentSessionStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface AgentSessionEgressPreview {
  agent_session_egress_preview_id: AgentSessionEgressPreviewId;
  provider: { display_name: string; origin: string; model: string };
  prompt_template_version: string; output_schema_version: string; sent_fields: string[]; payload_sha256: string;
  character_count: number; estimated_tokens: number; clip_count: number; caption_count: number; locked_count: number;
  max_steps: number; token_budget: number; expires_at: string;
}

export interface AgentSessionStep {
  ordinal: number; status: "succeeded" | "failed"; stage: string;
  summary: string | null; error: { code: string; message: string; failure?: { reason: string; operation_index: number; op: string | null; field: string } } | null;
  duration_ms: number | null; created_at: string;
}

export interface AgentSession {
  agent_session_id: AgentSessionId; project_id: ProjectId; base_revision_id: TimelineRevisionId;
  instruction: string; max_steps: number; status: AgentSessionStatus; payload_sha256: string;
  created_at: string; updated_at: string; finished_at: string | null; steps?: AgentSessionStep[];
  token_usage?: AgentSessionTokenUsage;
}

// 阶段 B：会话费用聚合（provider_invocations 经 agent_steps.input_sha256 关联；
// estimated_cost = 配置单价 × 实际用量，最终以服务商账单为准）。list 端点不含。
export interface AgentSessionTokenUsage {
  total_tokens: number;
  estimated_cost: number;
  provider_calls: number;
}

export interface AgentSessionPrepareRequest { base_revision_id: TimelineRevisionId; provider_config_id: ProviderConfigId; instruction: string; }

export interface AgentSessionCreateRequest { agent_session_egress_preview_id: AgentSessionEgressPreviewId; payload_sha256: string; }

export interface AgentSessionCreateResponse { agent_session_id: AgentSessionId; job: Job; }

export interface AgentSessionUpdatedEvent {
  type: "agent_session.updated";
  event_id?: string;
  occurred_at?: string;
  payload: {
    agent_session_id: AgentSessionId;
    status: AgentSessionStatus;
    progress: number;
    step?: number;
  };
}


export type WorklistStatus = "prepared" | "confirmed" | "running" | "waiting_for_apply" | "succeeded" | "failed" | "cancelled" | "expired";

export type WorklistStepKind = "roughcut" | "editing_grammar" | "captions" | "style";

export type WorklistStepStatus = "pending" | "running" | "waiting_for_apply" | "succeeded" | "failed" | "cancelled" | "expired";

export interface WorklistStep { id: string; ordinal: number; kind: WorklistStepKind; planner_id: string; status: WorklistStepStatus; base_revision_id: TimelineRevisionId | null; proposal_id: string | null; applied_revision_id: TimelineRevisionId | null; input_sha256: string | null; error_json: string | null; created_at: string; }

export interface Worklist { id: string; project_id: ProjectId; base_revision_id: TimelineRevisionId; base_document_sha256: string; status: WorklistStatus; current_step_ordinal: number; step_count: number; max_steps: number; token_budget: number; steps: WorklistStep[]; created_at: string; updated_at: string; finished_at: string | null; }

export interface WorklistStepInput { kind: WorklistStepKind; planner: string; params: Record<string, unknown>; }

export interface WorklistPrepareRequest { base_revision_id: TimelineRevisionId; steps: WorklistStepInput[]; max_steps: number; token_budget: number; }

export interface WorklistCreateRequest { worklist_id: string; base_revision_id: TimelineRevisionId; }

export function isWorklist(value: unknown): value is Worklist {
  return isRecord(value) && typeof value.id === "string" && typeof value.project_id === "string" && typeof value.base_revision_id === "string" && typeof value.base_document_sha256 === "string" && typeof value.status === "string" && typeof value.current_step_ordinal === "number" && typeof value.step_count === "number" && typeof value.max_steps === "number" && typeof value.token_budget === "number" && Array.isArray(value.steps);
}

export function parseWorklist(value: unknown): Worklist { if (!isWorklist(value)) throw new ContractValidationError("Worklist"); return value; }


const BRIEF_INPUT_KEYS = ["schema_version", "topic", "audience", "target_platform", "target_duration_us", "narrative_goal", "style_notes", "must_keep", "forbidden", "original_audio_policy", "caption_policy", "caption_preset_id", "default_layout"] as const;

const BRIEF_KEYS = ["brief_id", "project_id", "document_sha256", ...BRIEF_INPUT_KEYS] as const;

const PROVIDER_CAPABILITY_KEYS = ["timeline_patch_capability_status", "timeline_patch_response_adapter_id", "timeline_patch_probe_protocol_version", "timeline_patch_capability_tested_at", "timeline_patch_capability_failure_code", "timeline_patch_capability_probe_sha256"] as const;

const CANDIDATE_CAPABILITY_KEYS = ["candidate_capability_status", "candidate_response_adapter_id", "candidate_probe_protocol_version", "candidate_capability_tested_at", "candidate_capability_failure_code", "candidate_capability_probe_sha256"] as const;

const CAPTIONS_CAPABILITY_KEYS = ["captions_provider_capability_status", "captions_provider_response_adapter_id", "captions_provider_probe_protocol_version", "captions_provider_capability_tested_at", "captions_provider_capability_failure_code", "captions_provider_capability_probe_sha256"] as const;

const PROVIDER_KEYS = ["provider_config_id", "kind", "display_name", "base_url", "model", "enabled", "credential_status", "input_price_per_million", "output_price_per_million", ...PROVIDER_CAPABILITY_KEYS, ...CANDIDATE_CAPABILITY_KEYS, ...CAPTIONS_CAPABILITY_KEYS, "created_at", "updated_at"] as const;

export const TIMELINE_PATCH_RESPONSE_ADAPTER_IDS: TimelinePatchResponseAdapterId[] = [
  "openai_responses_json_schema_v1",
  "openai_responses_patchscript_v1",
  "openai_chat_completions_json_schema_v1",
  "openai_chat_completions_patchscript_v1"
];

export const CANDIDATE_RESPONSE_ADAPTER_IDS: readonly CandidateResponseAdapterId[] = [
  "openai_responses_json_schema_v1",
  "openai_responses_candidatescript_v1",
  "openai_chat_completions_json_schema_v1",
  "openai_chat_completions_candidatescript_v1"
] as const;

export function isBriefInput(value: unknown): value is BriefInput {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, BRIEF_INPUT_KEYS) && value.schema_version === 1 && isBriefText(value.topic, 200) && isBriefText(value.audience, 200) && value.target_platform === "generic_vertical" && isInteger(value.target_duration_us, 15_000_000) && Number(value.target_duration_us) <= 180_000_000 && isBriefText(value.narrative_goal, 500) && isString(value.style_notes) && value.style_notes.length <= 1000 && Array.isArray(value.must_keep) && value.must_keep.length <= 20 && value.must_keep.every(item => isBriefText(item, 100)) && Array.isArray(value.forbidden) && value.forbidden.length <= 20 && value.forbidden.every(item => isBriefText(item, 100)) && oneOf(["preserve", "mute"] as const, value.original_audio_policy) && oneOf(["auto_from_transcript", "none"] as const, value.caption_policy) && isCaptionPresetId(value.caption_preset_id) && isTimelineLayout(value.default_layout);
}

export function isBrief(value: unknown): value is Brief { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, BRIEF_KEYS) && isId(value.brief_id) && isId(value.project_id) && isSha256(value.document_sha256) && isBriefInput(Object.fromEntries(BRIEF_INPUT_KEYS.map(key => [key, value[key]]))); }

export function isRecipe(value: unknown): value is Recipe { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "recipe_id", "name", "summary", "rules", "document_sha256"]) && isId(value.recipe_id) && value.schema_version === 1 && isBriefText(value.name, 200) && isBriefText(value.summary, 1000) && isRecord(value.rules) && onlyKeys(value.rules, ["selection", "pace", "max_gap_us"]) && isBriefText(value.rules.selection, 100) && isBriefText(value.rules.pace, 100) && isInteger(value.rules.max_gap_us, 0) && isSha256(value.document_sha256); }

function isCandidateCapabilityMetadata(value: Record<string, unknown>): boolean {
  if (!oneOf(["untested", "supported", "unsupported"] as const, value.candidate_capability_status) || !(value.candidate_response_adapter_id === null || oneOf(CANDIDATE_RESPONSE_ADAPTER_IDS, value.candidate_response_adapter_id)) || !(value.candidate_probe_protocol_version === null || isBriefText(value.candidate_probe_protocol_version, 100)) || !(value.candidate_capability_tested_at === null || isTime(value.candidate_capability_tested_at)) || !(value.candidate_capability_failure_code === null || isBriefText(value.candidate_capability_failure_code, 200)) || !(value.candidate_capability_probe_sha256 === null || isSha256(value.candidate_capability_probe_sha256))) return false;
  return value.candidate_capability_status === "supported"
    ? oneOf(CANDIDATE_RESPONSE_ADAPTER_IDS, value.candidate_response_adapter_id) && value.candidate_probe_protocol_version === "2" && value.candidate_capability_tested_at !== null && value.candidate_capability_failure_code === null && value.candidate_capability_probe_sha256 !== null
    : value.candidate_response_adapter_id === null && value.candidate_probe_protocol_version === null && (value.candidate_capability_status === "untested" ? value.candidate_capability_tested_at === null && value.candidate_capability_failure_code === null && value.candidate_capability_probe_sha256 === null : value.candidate_capability_tested_at !== null && value.candidate_capability_failure_code !== null && value.candidate_capability_probe_sha256 !== null);
}

export function isCandidateResponseAdapterId(value: unknown): value is CandidateResponseAdapterId { return oneOf(CANDIDATE_RESPONSE_ADAPTER_IDS, value); }

export const CAPTIONS_PROVIDER_RESPONSE_ADAPTER_IDS: readonly CaptionsProviderResponseAdapterId[] = [
  "openai_chat_completions_json_schema_v1",
  "openai_chat_completions_captionscript_v1"
] as const;

export function isCaptionsProviderResponseAdapterId(value: unknown): value is CaptionsProviderResponseAdapterId { return oneOf(CAPTIONS_PROVIDER_RESPONSE_ADAPTER_IDS, value); }

function isCaptionsCapabilityMetadata(value: Record<string, unknown>): boolean {
  if (!oneOf(["untested", "supported", "unsupported"] as const, value.captions_provider_capability_status) || !(value.captions_provider_response_adapter_id === null || oneOf(CAPTIONS_PROVIDER_RESPONSE_ADAPTER_IDS, value.captions_provider_response_adapter_id)) || !(value.captions_provider_probe_protocol_version === null || isBriefText(value.captions_provider_probe_protocol_version, 100)) || !(value.captions_provider_capability_tested_at === null || isTime(value.captions_provider_capability_tested_at)) || !(value.captions_provider_capability_failure_code === null || isBriefText(value.captions_provider_capability_failure_code, 200)) || !(value.captions_provider_capability_probe_sha256 === null || isSha256(value.captions_provider_capability_probe_sha256))) return false;
  // captions 探测协议 v1（Core CAPTIONS_PROBE_PROTOCOL_VERSION = "1"）。
  return value.captions_provider_capability_status === "supported"
    ? oneOf(CAPTIONS_PROVIDER_RESPONSE_ADAPTER_IDS, value.captions_provider_response_adapter_id) && value.captions_provider_probe_protocol_version === "1" && value.captions_provider_capability_tested_at !== null && value.captions_provider_capability_failure_code === null && value.captions_provider_capability_probe_sha256 !== null
    : value.captions_provider_response_adapter_id === null && value.captions_provider_probe_protocol_version === null && (value.captions_provider_capability_status === "untested" ? value.captions_provider_capability_tested_at === null && value.captions_provider_capability_failure_code === null && value.captions_provider_capability_probe_sha256 === null : value.captions_provider_capability_tested_at !== null && value.captions_provider_capability_failure_code !== null && value.captions_provider_capability_probe_sha256 !== null);
}

export function isProviderConfig(value: unknown): value is ProviderConfig { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, PROVIDER_KEYS) && isId(value.provider_config_id) && value.kind === "openai_compatible_text" && isBriefText(value.display_name, 100) && isString(value.base_url) && /^https?:\/\//.test(value.base_url) && isBriefText(value.model, 200) && typeof value.enabled === "boolean" && oneOf(["missing", "configured", "unavailable"] as const, value.credential_status) && (value.input_price_per_million === null || isFiniteNumber(value.input_price_per_million)) && (value.output_price_per_million === null || isFiniteNumber(value.output_price_per_million)) && isTimelinePatchCapabilityMetadata(value) && isCandidateCapabilityMetadata(value) && isCaptionsCapabilityMetadata(value) && isTime(value.created_at) && isTime(value.updated_at); }

export function isTimelinePatchCapabilityTestResponse(value: unknown): value is TimelinePatchCapabilityTestResponse { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, PROVIDER_CAPABILITY_KEYS) && isTimelinePatchCapabilityMetadata(value); }

export function isProviderCapabilityTestResult(value: unknown): value is ProviderCapabilityTestResult { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, CANDIDATE_CAPABILITY_KEYS) && isCandidateCapabilityMetadata(value); }

export function isEgressPreview(value: unknown): value is EgressPreview { return isRecord(value) && !hasSensitiveKey({ ...value, payload: undefined }) && onlyKeys(value, ["egress_preview_id", "provider", "prompt_template_version", "sent_fields", "payload_sha256", "expires_at", "payload", "stats"]) && isId(value.egress_preview_id) && isRecord(value.provider) && onlyKeys(value.provider, ["display_name", "origin", "model"]) && isBriefText(value.provider.display_name, 100) && isString(value.provider.origin) && /^https?:\/\//.test(value.provider.origin) && isBriefText(value.provider.model, 200) && isBriefText(value.prompt_template_version, 200) && Array.isArray(value.sent_fields) && value.sent_fields.every(item => isString(item) && item.length > 0) && isSha256(value.payload_sha256) && isTime(value.expires_at) && isRecord(value.payload) && isRecord(value.stats) && onlyKeys(value.stats, ["transcript_count", "segment_count", "character_count", "estimated_tokens"]) && [value.stats.transcript_count, value.stats.segment_count, value.stats.character_count, value.stats.estimated_tokens].every(item => isInteger(item, 0)); }

export function isCandidateClip(value: unknown): value is CandidateClip { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["clip_id", "order_index", "asset_id", "transcript_id", "segment_ids", "source_start_us", "source_end_us", "reason", "model_score", "caption_text"]) && isId(value.clip_id) && isInteger(value.order_index, 0) && isId(value.asset_id) && isId(value.transcript_id) && Array.isArray(value.segment_ids) && value.segment_ids.length > 0 && value.segment_ids.every(isId) && isInteger(value.source_start_us) && isInteger(value.source_end_us, 1) && value.source_end_us > value.source_start_us && isBriefText(value.reason, 300) && (value.model_score === null || (isFiniteNumber(value.model_score) && value.model_score >= 0 && value.model_score <= 1)) && isBriefText(value.caption_text, 10_000); }

export function isCandidatePlan(value: unknown): value is CandidatePlan { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "candidate_plan_id", "candidate_generation_id", "project_id", "ordinal", "variant", "title_suggestion", "summary", "duration_us", "clips", "warnings", "document_sha256"]) && value.schema_version === 1 && isId(value.candidate_plan_id) && isId(value.project_id) && isId(value.candidate_generation_id) && isInteger(value.ordinal, 0) && oneOf(["balanced", "compact", "bold"] as const, value.variant) && isBriefText(value.title_suggestion, 200) && isBriefText(value.summary, 500) && isInteger(value.duration_us, 15_000_000) && value.duration_us <= 180_000_000 && Array.isArray(value.clips) && value.clips.length > 0 && value.clips.every(isCandidateClip) && Array.isArray(value.warnings) && value.warnings.every(item => isString(item)) && isSha256(value.document_sha256); }

export function isCandidateGeneration(value: unknown): value is CandidateGeneration { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["candidate_generation_id", "project_id", "status", "payload_sha256", "created_at", "updated_at", "finished_at", "candidate_plans"]) && isId(value.candidate_generation_id) && isId(value.project_id) && oneOf(["queued", "running", "succeeded", "failed", "cancelled", "interrupted"] as const, value.status) && isSha256(value.payload_sha256) && isTime(value.created_at) && isTime(value.updated_at) && (value.finished_at === null || isTime(value.finished_at)) && (value.candidate_plans === undefined || (Array.isArray(value.candidate_plans) && value.candidate_plans.every(isCandidatePlan))); }

export function isProviderInvocation(value: unknown): value is ProviderInvocation { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["provider_config_id", "provider_invocation_id", "status"]) && isId(value.provider_config_id) && isId(value.provider_invocation_id) && oneOf(["queued", "running", "succeeded", "failed", "cancelled", "interrupted"] as const, value.status); }

export function isCandidateAdoption(value: unknown): value is CandidateAdoption { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "candidate_document_sha256", "base_revision_id"]) && value.schema_version === 1 && isSha256(value.candidate_document_sha256) && (value.base_revision_id === null || isId(value.base_revision_id)); }


const AGENT_SESSION_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;

function isAgentSessionStatus(value: unknown): value is AgentSessionStatus {
  return typeof value === "string" && (AGENT_SESSION_STATUSES as readonly string[]).includes(value);
}


export function isAgentSessionEgressPreview(value: unknown): value is AgentSessionEgressPreview {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["agent_session_egress_preview_id", "provider", "prompt_template_version", "output_schema_version", "sent_fields", "payload_sha256", "character_count", "estimated_tokens", "clip_count", "caption_count", "locked_count", "max_steps", "token_budget", "expires_at"]) && isId(value.agent_session_egress_preview_id) && isRecord(value.provider) && onlyKeys(value.provider, ["display_name", "origin", "model"]) && isBriefText(value.provider.display_name, 100) && isString(value.provider.origin) && /^https?:\/\//.test(value.provider.origin) && isBriefText(value.provider.model, 200) && isBriefText(value.prompt_template_version, 200) && isBriefText(value.output_schema_version, 200) && Array.isArray(value.sent_fields) && value.sent_fields.length > 0 && value.sent_fields.every(item => isBriefText(item, 100)) && isSha256(value.payload_sha256) && [value.character_count, value.estimated_tokens, value.clip_count, value.caption_count, value.locked_count, value.max_steps, value.token_budget].every(item => isInteger(item, 0)) && isTime(value.expires_at);
}

export function isAgentSessionCreateResponse(value: unknown): value is AgentSessionCreateResponse {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["agent_session_id", "job"]) && isId(value.agent_session_id) && isJob(value.job) && value.job.kind === "agent_session";
}

export function parseAgentSessionEgressPreview(value: unknown): AgentSessionEgressPreview { if (!isAgentSessionEgressPreview(value)) throw new ContractValidationError("AgentSessionEgressPreview"); return value; }

export function parseAgentSessionCreateResponse(value: unknown): AgentSessionCreateResponse { if (!isAgentSessionCreateResponse(value)) throw new ContractValidationError("AgentSessionCreateResponse"); return value; }


export function isAgentSessionUpdatedEvent(value: unknown): value is AgentSessionUpdatedEvent {
  if (!isRecord(value) || value.type !== "agent_session.updated" || !isRecord(value.payload)) return false;
  const payload = value.payload;
  return isId(payload.agent_session_id) && isAgentSessionStatus(payload.status)
    && isFiniteNumber(payload.progress) && (payload.step === undefined || isFiniteNumber(payload.step));
}


export function parseAgentSession(value: unknown): AgentSession {
  // 两种 Core 形态：get_session 全键（含 payload_sha256/steps/token_usage）；
  // list_sessions 不含这三键。required = 公共键，其余可选。
  const REQUIRED = ["agent_session_id", "project_id", "base_revision_id", "instruction", "max_steps", "status", "created_at", "updated_at", "finished_at"];
  const OPTIONAL = ["payload_sha256", "steps", "token_usage"];
  if (!isRecord(value) || !REQUIRED.every(key => Object.prototype.hasOwnProperty.call(value, key)) || Object.keys(value).some(key => !REQUIRED.includes(key) && !OPTIONAL.includes(key))) throw new ContractValidationError("AgentSession");
  if (!isId(value.agent_session_id) || !isId(value.project_id) || !isId(value.base_revision_id)) throw new ContractValidationError("AgentSession");
  if (!(typeof value.instruction === "string" && value.instruction.length > 0) || !isFiniteNumber(value.max_steps)) throw new ContractValidationError("AgentSession");
  if (!isAgentSessionStatus(value.status)) throw new ContractValidationError("AgentSession");
  if (Object.prototype.hasOwnProperty.call(value, "payload_sha256") && !(typeof value.payload_sha256 === "string" && value.payload_sha256.length > 0)) throw new ContractValidationError("AgentSession");
  if (!(typeof value.created_at === "string") || !(typeof value.updated_at === "string") || !(value.finished_at === null || typeof value.finished_at === "string")) throw new ContractValidationError("AgentSession");
  if (Object.prototype.hasOwnProperty.call(value, "steps") && value.steps !== null && (!Array.isArray(value.steps) || !value.steps.every(step => isRecord(step) && isFiniteNumber(step.ordinal)))) throw new ContractValidationError("AgentSession");
  if (Object.prototype.hasOwnProperty.call(value, "token_usage") && value.token_usage !== null && !(isRecord(value.token_usage) && isFiniteNumber(value.token_usage.total_tokens) && isFiniteNumber(value.token_usage.estimated_cost) && isFiniteNumber(value.token_usage.provider_calls))) throw new ContractValidationError("AgentSession");
  return value as unknown as AgentSession;
}

export function parseBrief(value: unknown): Brief { if (!isBrief(value)) throw new ContractValidationError("Brief"); return value; }

export function parseBriefInput(value: unknown): BriefInput { if (!isBriefInput(value)) throw new ContractValidationError("BriefInput"); return value; }

export function parseRecipe(value: unknown): Recipe { if (!isRecipe(value)) throw new ContractValidationError("Recipe"); return value; }

export function parseProviderConfig(value: unknown): ProviderConfig { if (!isProviderConfig(value)) throw new ContractValidationError("ProviderConfig"); return value; }

export function parseTimelinePatchCapabilityTestResponse(value: unknown): TimelinePatchCapabilityTestResponse { if (!isTimelinePatchCapabilityTestResponse(value)) throw new ContractValidationError("TimelinePatchCapabilityTestResponse"); return value; }

export function parseProviderCapabilityTestResult(value: unknown): ProviderCapabilityTestResult { if (!isProviderCapabilityTestResult(value)) throw new ContractValidationError("ProviderCapabilityTestResult"); return value; }

export function parseEgressPreview(value: unknown): EgressPreview { if (!isEgressPreview(value)) throw new ContractValidationError("EgressPreview"); return value; }

export function parseCandidateGeneration(value: unknown): CandidateGeneration { if (!isCandidateGeneration(value)) throw new ContractValidationError("CandidateGeneration"); return value; }

export function parseCandidatePlan(value: unknown): CandidatePlan { if (!isCandidatePlan(value)) throw new ContractValidationError("CandidatePlan"); return value; }

export function parseCandidateAdoption(value: unknown): CandidateAdoption { if (!isCandidateAdoption(value)) throw new ContractValidationError("CandidateAdoption"); return value; }

export function isTimelinePatch(value: unknown): value is TimelinePatch {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "base_revision_id", "operations", "summary"]) && value.schema_version === 1 && isId(value.base_revision_id) && Array.isArray(value.operations) && value.operations.length > 0 && value.operations.length <= 100 && value.operations.every(isTimelinePatchOperation) && isString(value.summary) && value.summary.trim().length > 0;
}

export function parseTimelinePatch(value: unknown): TimelinePatch { if (!isTimelinePatch(value)) throw new ContractValidationError("TimelinePatch"); return value; }

const TIMELINE_PATCH_GENERATION_STATUSES: TimelinePatchGenerationStatus[] = ["queued", "running", "succeeded", "failed", "cancelled", "interrupted"];

export function isTimelinePatchEgressPreview(value: unknown): value is TimelinePatchEgressPreview {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_patch_egress_preview_id", "provider", "prompt_template_version", "output_schema_version", "sent_fields", "payload_sha256", "character_count", "estimated_tokens", "clip_count", "caption_count", "locked_count", "expires_at"]) && isId(value.timeline_patch_egress_preview_id) && isRecord(value.provider) && onlyKeys(value.provider, ["display_name", "origin", "model"]) && isBriefText(value.provider.display_name, 100) && isString(value.provider.origin) && /^https?:\/\//.test(value.provider.origin) && isBriefText(value.provider.model, 200) && isBriefText(value.prompt_template_version, 200) && isBriefText(value.output_schema_version, 200) && Array.isArray(value.sent_fields) && value.sent_fields.length > 0 && value.sent_fields.every(item => isBriefText(item, 100)) && isSha256(value.payload_sha256) && [value.character_count, value.estimated_tokens, value.clip_count, value.caption_count, value.locked_count].every(item => isInteger(item, 0)) && isTime(value.expires_at);
}

export function isTimelinePatchGeneration(value: unknown): value is TimelinePatchGeneration {
  return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_patch_generation_id", "project_id", "base_revision_id", "base_document_sha256", "status", "payload_sha256", "created_at", "updated_at", "finished_at"]) && isId(value.timeline_patch_generation_id) && isId(value.project_id) && isId(value.base_revision_id) && isSha256(value.base_document_sha256) && oneOf(TIMELINE_PATCH_GENERATION_STATUSES, value.status) && isSha256(value.payload_sha256) && isTime(value.created_at) && isTime(value.updated_at) && (value.finished_at === null || isTime(value.finished_at));
}

export function isTimelinePatchProposal(value: unknown): value is TimelinePatchProposal { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["schema_version", "timeline_patch_proposal_id", "timeline_patch_generation_id", "project_id", "base_revision_id", "base_document_sha256", "provider_config_id", "provider_display_name", "model", "prompt_template_version", "output_schema_version", "patch", "patch_sha256", "proposed_document_sha256", "diff", "created_at", "applied_revision_id", "generation_status"]) && value.schema_version === 1 && isId(value.timeline_patch_proposal_id) && isId(value.timeline_patch_generation_id) && isId(value.project_id) && isId(value.base_revision_id) && isSha256(value.base_document_sha256) && isId(value.provider_config_id) && isBriefText(value.provider_display_name, 100) && isBriefText(value.model, 200) && isBriefText(value.prompt_template_version, 200) && isBriefText(value.output_schema_version, 200) && isTimelinePatch(value.patch) && value.patch.base_revision_id === value.base_revision_id && isSha256(value.patch_sha256) && isSha256(value.proposed_document_sha256) && isTimelineDiff(value.diff) && value.diff.project_id === value.project_id && value.diff.base_revision_id === value.base_revision_id && value.diff.target_revision_id === null && isTime(value.created_at) && (value.applied_revision_id === null || isId(value.applied_revision_id)) && oneOf(TIMELINE_PATCH_GENERATION_STATUSES, value.generation_status); }

export function isTimelinePatchPrepareRequest(value: unknown): value is TimelinePatchPrepareRequest { return isRecord(value) && onlyKeys(value, ["base_revision_id", "provider_config_id", "instruction"]) && isId(value.base_revision_id) && isId(value.provider_config_id) && isString(value.instruction) && value.instruction.trim().length >= 1 && [...value.instruction].length <= 4000 && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.instruction); }

export function isTimelinePatchGenerationCreateRequest(value: unknown): value is TimelinePatchGenerationCreateRequest { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_patch_egress_preview_id", "payload_sha256"]) && isId(value.timeline_patch_egress_preview_id) && isSha256(value.payload_sha256); }

export function isTimelinePatchGenerationCreateResponse(value: unknown): value is TimelinePatchGenerationCreateResponse { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["timeline_patch_generation_id", "job"]) && isId(value.timeline_patch_generation_id) && isJob(value.job) && value.job.kind === "timeline_patch_generation"; }

export function isTimelinePatchProposalApplyRequest(value: unknown): value is TimelinePatchProposalApplyRequest { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["base_revision_id", "proposed_document_sha256"]) && isId(value.base_revision_id) && isSha256(value.proposed_document_sha256); }

export function parseTimelinePatchEgressPreview(value: unknown): TimelinePatchEgressPreview { if (!isTimelinePatchEgressPreview(value)) throw new ContractValidationError("TimelinePatchEgressPreview"); return value; }

const CAPTIONS_PROVIDER_GENERATION_STATUSES: CaptionsProviderGenerationStatus[] = ["queued", "running", "succeeded", "failed", "cancelled", "interrupted"];

export function isCaptionsProviderEgressPreview(value: unknown): value is CaptionsProviderEgressPreview { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["captions_provider_egress_preview_id", "provider", "prompt_template_version", "output_schema_version", "sent_fields", "payload_sha256", "segment_count", "character_count", "expires_at"]) && isId(value.captions_provider_egress_preview_id) && isRecord(value.provider) && onlyKeys(value.provider, ["display_name", "origin", "model"]) && isBriefText(value.provider.display_name, 100) && /^https?:\/\//.test(String(value.provider.origin)) && isBriefText(value.provider.model, 200) && isBriefText(value.prompt_template_version, 100) && isBriefText(value.output_schema_version, 100) && Array.isArray(value.sent_fields) && value.sent_fields.length > 0 && value.sent_fields.every(item => isBriefText(item, 100)) && isSha256(value.payload_sha256) && isInteger(value.segment_count, 1) && isInteger(value.character_count, 0) && isTime(value.expires_at); }

export function isCaptionsProviderGeneration(value: unknown): value is CaptionsProviderGeneration { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["captions_provider_generation_id", "project_id", "base_revision_id", "status", "payload_sha256", "created_at", "updated_at", "finished_at"]) && isId(value.captions_provider_generation_id) && isId(value.project_id) && isId(value.base_revision_id) && oneOf(CAPTIONS_PROVIDER_GENERATION_STATUSES, value.status) && isSha256(value.payload_sha256) && isTime(value.created_at) && isTime(value.updated_at) && (value.finished_at === null || isTime(value.finished_at)); }

export function isCaptionsProviderCreateResponse(value: unknown): value is CaptionsProviderCreateResponse { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["captions_provider_generation_id", "status", "consent_id"]) && isId(value.captions_provider_generation_id) && oneOf(CAPTIONS_PROVIDER_GENERATION_STATUSES, value.status) && isId(value.consent_id); }

export function parseCaptionsProviderEgressPreview(value: unknown): CaptionsProviderEgressPreview { if (!isCaptionsProviderEgressPreview(value)) throw new ContractValidationError("CaptionsProviderEgressPreview"); return value; }

export function parseCaptionsProviderGeneration(value: unknown): CaptionsProviderGeneration { if (!isCaptionsProviderGeneration(value)) throw new ContractValidationError("CaptionsProviderGeneration"); return value; }

export function parseCaptionsProviderCreateResponse(value: unknown): CaptionsProviderCreateResponse { if (!isCaptionsProviderCreateResponse(value)) throw new ContractValidationError("CaptionsProviderCreateResponse"); return value; }

export function isCaptionsProviderProposal(value: unknown): value is CaptionsProviderProposal { return isRecord(value) && !hasSensitiveKey(value) && onlyKeys(value, ["captions_provider_proposal_id", "generation_id", "project_id", "base_revision_id", "base_document_sha256", "patch", "patch_sha256", "proposed_document_sha256", "created_at", "applied_revision_id"]) && isId(value.captions_provider_proposal_id) && isId(value.generation_id) && isId(value.project_id) && isId(value.base_revision_id) && isSha256(value.base_document_sha256) && isRecord(value.patch) && onlyKeys(value.patch, ["summary", "operations"]) && isBriefText(value.patch.summary, 200) && Array.isArray(value.patch.operations) && value.patch.operations.length > 0 && value.patch.operations.every(item => isRecord(item) && onlyKeys(item, ["op", "caption_id", "text"]) && item.op === "update_caption" && isId(item.caption_id) && isBriefText(item.text, 200)) && isSha256(value.patch_sha256) && isSha256(value.proposed_document_sha256) && isTime(value.created_at) && (value.applied_revision_id === null || isId(value.applied_revision_id)); }

export function parseCaptionsProviderProposal(value: unknown): CaptionsProviderProposal { if (!isCaptionsProviderProposal(value)) throw new ContractValidationError("CaptionsProviderProposal"); return value; }

export function parseTimelinePatchGeneration(value: unknown): TimelinePatchGeneration { if (!isTimelinePatchGeneration(value)) throw new ContractValidationError("TimelinePatchGeneration"); return value; }

export function parseTimelinePatchProposal(value: unknown): TimelinePatchProposal { if (!isTimelinePatchProposal(value)) throw new ContractValidationError("TimelinePatchProposal"); return value; }


// W1.1 剪辑语法层校验：required 键 + 类型正确；params/rationale 为自由对象。
function isEditingGrammarTool(value: unknown): value is EditingGrammarTool {
  return isRecord(value)
    && typeof value.name === "string" && value.name.length > 0
    && typeof value.title === "string" && value.title.length > 0
    && typeof value.description === "string"
    && isRecord(value.parameters_schema)
    && Array.isArray(value.preconditions) && value.preconditions.every(item => typeof item === "string");
}

export function parseEditingGrammarTool(value: unknown): EditingGrammarTool {
  if (!isEditingGrammarTool(value)) throw new ContractValidationError("EditingGrammarTool");
  return value;
}


function isEditingGrammarPatch(value: unknown): value is EditingGrammarPatch {
  return isRecord(value)
    && typeof value.summary === "string" && value.summary.length > 0
    && Array.isArray(value.operations)
    && value.operations.every(op => isRecord(op) && typeof op.op === "string");
}

function isEditingGrammarPrepareResult(value: unknown): value is EditingGrammarPrepareResult {
  return isRecord(value)
    && typeof value.planner === "string" && value.planner.length > 0
    && isRecord(value.params)
    && typeof value.summary === "string"
    && Array.isArray(value.operations) && value.operations.every(op => isRecord(op) && typeof op.op === "string")
    && typeof value.operations_count === "number" && isFiniteNumber(value.operations_count)
    && typeof value.noop === "boolean"
    && isRecord(value.rationale)
    && isId(value.base_revision_id)
    && isSha256(value.base_document_sha256);
}

export function parseEditingGrammarPrepareResult(value: unknown): EditingGrammarPrepareResult {
  if (!isEditingGrammarPrepareResult(value)) throw new ContractValidationError("EditingGrammarPrepareResult");
  return value;
}


function isEditingGrammarProposal(value: unknown): value is EditingGrammarProposal {
  return isRecord(value)
    && isId(value.editing_grammar_proposal_id)
    && isId(value.project_id)
    && typeof value.planner === "string" && value.planner.length > 0
    && isRecord(value.params)
    && isId(value.base_revision_id)
    && isSha256(value.base_document_sha256)
    && isEditingGrammarPatch(value.patch)
    && isSha256(value.patch_sha256)
    && isSha256(value.proposed_document_sha256)
    && isRecord(value.rationale)
    && isTimelineDiff(value.diff)
    && isTime(value.created_at)
    && (value.applied_revision_id === null || isId(value.applied_revision_id));
}

export function parseEditingGrammarProposal(value: unknown): EditingGrammarProposal {
  if (!isEditingGrammarProposal(value)) throw new ContractValidationError("EditingGrammarProposal");
  return value;
}


function isEditingGrammarProposalListItem(value: unknown): value is EditingGrammarProposalListItem {
  return isRecord(value)
    && isId(value.id)
    && typeof value.planner === "string" && value.planner.length > 0
    && isId(value.base_revision_id)
    && isSha256(value.proposed_document_sha256)
    && isTime(value.created_at)
    && isSha256(value.patch_sha256);
}

export function parseEditingGrammarProposalListItem(value: unknown): EditingGrammarProposalListItem {
  if (!isEditingGrammarProposalListItem(value)) throw new ContractValidationError("EditingGrammarProposalListItem");
  return value;
}

export function parseTimelinePatchGenerationCreateResponse(value: unknown): TimelinePatchGenerationCreateResponse { if (!isTimelinePatchGenerationCreateResponse(value)) throw new ContractValidationError("TimelinePatchGenerationCreateResponse"); return value; }


export function isTimelinePatchCapabilityMetadata(value: Record<string, unknown>): boolean {
  if (!oneOf(["untested", "supported", "unsupported"] as const, value.timeline_patch_capability_status) || !(value.timeline_patch_response_adapter_id === null || oneOf(TIMELINE_PATCH_RESPONSE_ADAPTER_IDS, value.timeline_patch_response_adapter_id)) || !(value.timeline_patch_probe_protocol_version === null || isBriefText(value.timeline_patch_probe_protocol_version, 100)) || !(value.timeline_patch_capability_tested_at === null || isTime(value.timeline_patch_capability_tested_at)) || !(value.timeline_patch_capability_failure_code === null || isBriefText(value.timeline_patch_capability_failure_code, 200)) || !(value.timeline_patch_capability_probe_sha256 === null || isSha256(value.timeline_patch_capability_probe_sha256))) return false;
  // 探测协议 v2（probe-v2 2026-09-20）：Core TIMELINE_PATCH_PROBE_PROTOCOL_
  // VERSION = "2"——supported 记录的协议钉随之升 v2（v1 记录经 v22 迁移刷新）。
  return value.timeline_patch_capability_status === "supported"
    ? oneOf(TIMELINE_PATCH_RESPONSE_ADAPTER_IDS, value.timeline_patch_response_adapter_id) && value.timeline_patch_probe_protocol_version === "2" && value.timeline_patch_capability_tested_at !== null && value.timeline_patch_capability_failure_code === null && value.timeline_patch_capability_probe_sha256 !== null
    : value.timeline_patch_response_adapter_id === null && value.timeline_patch_probe_protocol_version === null && (value.timeline_patch_capability_status === "untested" ? value.timeline_patch_capability_tested_at === null && value.timeline_patch_capability_failure_code === null && value.timeline_patch_capability_probe_sha256 === null : value.timeline_patch_capability_tested_at !== null && value.timeline_patch_capability_failure_code !== null && value.timeline_patch_capability_probe_sha256 !== null);
}
