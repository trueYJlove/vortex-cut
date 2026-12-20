from __future__ import annotations

from typing import Any, Literal

from ._base import BaseModel, ConfigDict, Field


class PreviewCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    timeline_revision_id: str | None = None
    encoder_mode: str = "auto"
    output_ratio: str = "fit"

class ExportCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    timeline_revision_id: str | None = None
    destination_grant_id: str
    encoder_mode: str = "auto"
    output_ratio: str = "fit"
    quality: str = "standard"
    resolution: str = "1080p"
    frame_rate: int = 30

class DestinationGrantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    path: str
    overwrite_authorized: bool

class DestinationGrantRenameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    file_name: str

class DirectoryGrantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    path: str

class RenditionPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    timeline_revision_id: str
    platform_preset_id: str
    rendition_preset_id: str
    layout_policy: str
    encoder_mode: str = "auto"

class ExportBatchCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    timeline_revision_id: str
    directory_grant_id: str
    items: list[dict[str, Any]]

class ExportBatchRetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    directory_grant_id: str
    export_batch_item_ids: list[str]

class ReframeAdjustmentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    clip_id: str
    horizontal_anchor: Literal["left", "center", "right"]
    vertical_anchor: Literal["top", "center", "bottom"]

class ReframePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    base_rendition_snapshot_id: str
    adjustments: list[ReframeAdjustmentRequest] = Field(min_length=1, max_length=500)
    encoder_mode: Literal["auto", "software"] = "auto"

class ReframeExportBatchItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    rendition_reframe_snapshot_id: str
    preview_artifact_id: str
    encoder_mode: Literal["auto", "software"] = "auto"

class ReframeExportBatchCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    directory_grant_id: str
    items: list[ReframeExportBatchItemRequest] = Field(min_length=1, max_length=8)

class ReframeExportBatchRetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    directory_grant_id: str
    reframe_export_batch_item_ids: list[str] = Field(min_length=1, max_length=8)
