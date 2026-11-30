from typing import Any

from fastapi import APIRouter

from .internal import build_router as build_internal_router
from .projects import build_router as build_projects_router
from .planning import build_router as build_planning_router
from .providers import build_router as build_providers_router
from .timeline import build_router as build_timeline_router
from .assets import build_router as build_assets_router
from .renders import build_router as build_renders_router
from .jobs import build_router as build_jobs_router


def build_routers(bindings: dict[str, Any]) -> tuple[APIRouter, ...]:
    return (
        build_internal_router(bindings),
        build_projects_router(bindings),
        build_planning_router(bindings),
        build_providers_router(bindings),
        build_timeline_router(bindings),
        build_assets_router(bindings),
        build_renders_router(bindings),
        build_jobs_router(bindings),
    )
