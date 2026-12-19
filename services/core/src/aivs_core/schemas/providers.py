from __future__ import annotations

from typing import Any, Literal

from ._base import BaseModel, ConfigDict


class ProviderCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    kind: str
    display_name: str
    base_url: str
    model: str
    enabled: bool = True
    input_price_per_million: float | None = None
    output_price_per_million: float | None = None

class ProviderPatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    display_name: str | None = None
    base_url: str | None = None
    model: str | None = None
    enabled: bool | None = None
    input_price_per_million: float | None = None
    output_price_per_million: float | None = None

class MediaGenerationPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    generation_kind: str
    prompt: str
    input_refs: list[str]
    parameters: dict[str, Any]

class MediaGenerationCreateRequest(MediaGenerationPrepareRequest):
    request_sha256: str

class MediaGenerationEmptyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

class ImageProviderConfigCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    display_name: str
    enabled: bool = True

class ProviderImageGenerationPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    provider_config_id: str
    prompt: str
    size: Literal["1024x1024", "1024x1536", "1536x1024"]

class ProviderImageGenerationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    preview_id: str
    payload_sha256: str
    confirmed: bool

class ProviderImageGenerationRetryPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    prompt: str

class ProviderImageGenerationRetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    preview_id: str
    payload_sha256: str
    confirmed: bool

class ProviderImageGenerationEmptyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
