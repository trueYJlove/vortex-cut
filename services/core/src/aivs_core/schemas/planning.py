from __future__ import annotations

from typing import Any

from ._base import BaseModel, ConfigDict, Field


class BriefPutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_version: int
    topic: str
    audience: str
    target_platform: str
    target_duration_us: int
    narrative_goal: str
    style_notes: str
    must_keep: list[str]
    forbidden: list[str]
    original_audio_policy: str
    caption_policy: str
    caption_preset_id: str
    default_layout: str

class EgressPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    provider_config_id: str
    recipe_id: str
    transcript_ids: list[str]
    # AI-2 阶段三：召回来源（可选增量——缺省 auto 保持旧行为）。
    candidate_source: str | None = None

class CandidateGenerationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    egress_preview_id: str
    payload_sha256: str

class CandidateAdoptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_version: int
    candidate_document_sha256: str
    base_revision_id: str | None = None

class EditingGrammarPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    planner: str
    params: dict[str, Any]

class EditingGrammarProposalCreateRequest(EditingGrammarPrepareRequest):
    pass

class EditingGrammarProposalApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    proposed_document_sha256: str

class AgentSessionPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    provider_config_id: str
    instruction: str

class CaptionsProviderPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    provider_config_id: str
    transcript_id: str
    segment_ids: list[str]
    language: str | None = None
    preset_id: str
    max_chars_per_caption: int

class CaptionsProviderCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    captions_provider_egress_preview_id: str
    payload_sha256: str

class CaptionsProviderProposalApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    proposed_document_sha256: str

class WorklistPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    steps: list[dict[str, Any]]
    max_steps: int
    token_budget: int

class WorklistCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    worklist_id: str
    base_revision_id: str

class WorklistApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    proposed_document_sha256: str

class AgentSessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    agent_session_egress_preview_id: str
    payload_sha256: str

class ShotVisualRequirementRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    requirement_kind: str
    source_asset_id: str | None

class ShotNarrationRequirementRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    requirement_kind: str
    text: str

class ShotRequirementRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str
    visual_direction: str
    target_duration_us: int | None
    visual: ShotVisualRequirementRequest
    narration: ShotNarrationRequirementRequest | None

class ShotListRevisionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: int
    base_revision_id: str | None
    title: str
    summary: str
    requirements: list[ShotRequirementRequest] = Field(min_length=1, max_length=24)

class ShotListConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    revision_id: str
    expected_current_revision_id: str

class ShotRequirementImageFulfillmentPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_confirmed_revision_id: str
    provider_config_id: str
    prompt: str

class ShotRequirementImageFulfillmentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    preview_id: str
    fulfillment_payload_sha256: str
    expected_confirmed_revision_id: str
    confirmed: bool

class ShotRequirementTimelineAssemblyPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_adoption_id: str
    base_timeline_revision_id: str
    at_index: int
    duration_us: int | None
    layout: str

class ShotRequirementTimelineAssemblyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    assembly_preview_id: str
    proposed_document_sha256: str
    confirmed: bool

class ShotRequirementTimelineBatchAssemblyItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    requirement_id: str
    expected_adoption_id: str
    duration_us: int
    layout: str

class ShotRequirementTimelineBatchAssemblyPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_timeline_revision_id: str
    at_index: int
    items: list[ShotRequirementTimelineBatchAssemblyItemRequest]

class ShotRequirementTimelineBatchAssemblyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    batch_preview_id: str
    proposed_document_sha256: str
    confirmed: bool

class ShotRequirementImageAdoptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    generation_link_id: str
    task_id: str
    asset_id: str
    expected_current_adoption_id: str | None
    confirmed: bool
