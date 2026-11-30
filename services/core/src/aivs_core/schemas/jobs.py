from __future__ import annotations

from ._base import Any, BaseModel, ConfigDict, Field, Literal

class ModelDownloadRequest(BaseModel):
    license_acceptance: str | None = None

class TranscriptionRequest(BaseModel):
    model_id: str
    language: str = "auto"
    word_timestamps: bool = False
    license_acceptance: str | None = None

class JobRequest(BaseModel):
    media_id: str
    project_id: str | None = None
    encoder_mode: str = "auto"
    start_us: int = Field(default=0, ge=0)
    duration_us: int | None = Field(default=None, gt=0, le=30_000_000)

class VerticalRequest(JobRequest):
    duration_us: int = Field(default=10_000_000, gt=0, le=30_000_000)
    layout: str = "blurred_background"
