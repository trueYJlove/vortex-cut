from __future__ import annotations

from typing import Any

from ._base import BaseModel, ConfigDict


class TimelineCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: int
    source: dict[str, Any]
    default_layout: str
    caption_preset_id: str

class TimelinePatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: int
    base_revision_id: str
    operations: list[dict[str, Any]]
    summary: str

class TimelineNavigationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    base_revision_id: str

class TimelineDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: int
    base_revision_id: str
    document: dict[str, Any]

class TimelinePatchPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    provider_config_id: str
    instruction: str

class TimelinePatchGenerationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    timeline_patch_egress_preview_id: str
    payload_sha256: str

class TimelinePatchProposalApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    proposed_document_sha256: str

class TimelineRevisionDiffRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    base_revision_id: str
    target_revision_id: str
