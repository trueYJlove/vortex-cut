from __future__ import annotations

from ._base import Any, BaseModel, ConfigDict, Field, Literal

class SessionResponse(BaseModel):
    token: str
    expires_with_process: bool = True
    scopes: list[str]

class FileGrantRequest(BaseModel):
    path: str

class EditorLoadLeaseRequest(BaseModel):
    """B16b 编辑器负载心跳（Main → Core admin；Renderer 永不直调）。"""
    model_config = ConfigDict(extra="forbid")

    window_id: str
    mode: str

class ProviderSecretRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    secret: str

class ImageProviderSecretRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    secret: str
