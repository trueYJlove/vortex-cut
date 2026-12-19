from __future__ import annotations

from ._base import BaseModel


class ProjectCreateRequest(BaseModel):
    name: str
    root_dir_name: str | None = None
    canvas: dict | None = None

class ProjectPatchRequest(BaseModel):
    name: str | None = None
