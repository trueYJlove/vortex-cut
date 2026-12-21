"""Unit tests for the Vortex Cut stdio MCP server (`aivs_core.mcp_server`)."""
from __future__ import annotations

import json
from typing import Any

from aivs_core.mcp_server import (
    MCP_PROTOCOL_VERSION,
    TOOL_DEFINITIONS,
    CoreApiError,
    VortexCutMcpServer,
    summarize_timeline,
)


class FakeTransport:
    """In-memory CoreTransport recording calls without opening sockets."""

    def __init__(self, responses: dict[tuple[str, str], Any]) -> None:
        self.responses = responses
        self.calls: list[tuple[str, str, dict[str, Any] | None]] = []

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
    ) -> Any:
        self.calls.append((method, path, body))
        key = (method, path)
        if key not in self.responses:
            raise CoreApiError(404, f"Not found: {method} {path}")
        value = self.responses[key]
        if isinstance(value, Exception):
            raise value
        return value


def test_initialize_and_list_tools() -> None:
    server = VortexCutMcpServer(FakeTransport({}))
    init_resp = server.handle_message({"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert init_resp is not None
    assert init_resp["result"]["protocolVersion"] == MCP_PROTOCOL_VERSION
    assert server.handle_message({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None

    list_resp = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert list_resp is not None
    tools = list_resp["result"]["tools"]
    assert len(tools) == len(TOOL_DEFINITIONS)
    names = {t["name"] for t in tools}
    assert {
        "list_projects",
        "get_project_overview",
        "get_asset_transcript",
        "search_semantic_clips",
        "propose_editing_grammar",
        "apply_editing_grammar_proposal",
        "patch_timeline",
        "undo_timeline",
        "redo_timeline",
    }.issubset(names)


def test_get_project_overview_aggregates_and_formats_timeline() -> None:
    transport = FakeTransport(
        {
            ("GET", "/api/v1/projects/proj_1"): {"id": "proj_1", "title": "Vlog"},
            ("GET", "/api/v1/projects/proj_1/assets"): {"items": [{"id": "a1"}]},
            ("GET", "/api/v1/projects/proj_1/timeline"): {
                "revision_id": "rev_9",
                "document": {
                    "tracks": [{"track_id": "V1", "kind": "video", "locked": False}],
                    "clips": [
                        {
                            "clip_id": "c1",
                            "track_id": "V1",
                            "asset_id": "a1",
                            "asset_kind": "video",
                            "timeline_start_us": 0,
                            "source_start_us": 0,
                            "source_end_us": 2_500_000,
                            "speed_milli": 1000,
                        }
                    ],
                    "captions": [],
                },
            },
        }
    )
    server = VortexCutMcpServer(transport)
    resp = server.handle_message(
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "get_project_overview", "arguments": {"project_id": "proj_1"}},
        }
    )
    assert resp is not None
    assert resp["result"]["isError"] is False
    payload = json.loads(resp["result"]["content"][0]["text"])
    assert payload["timeline_summary"]["revision_id"] == "rev_9"
    assert payload["timeline_summary"]["duration_sec"] == 2.5
    assert payload["timeline_summary"]["clips"][0]["end_us"] == 2_500_000


def test_patch_timeline_and_error_surface() -> None:
    transport = FakeTransport(
        {
            ("POST", "/api/v1/projects/p1/timeline/patches"): {"revision_id": "rev_10"},
            ("POST", "/api/v1/projects/p1/timeline/undo"): CoreApiError(409, "TIMELINE_CONFLICT"),
        }
    )
    server = VortexCutMcpServer(transport)
    ok = server.handle_message(
        {
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "patch_timeline",
                "arguments": {
                    "project_id": "p1",
                    "base_revision_id": "rev_9",
                    "operations": [{"op": "remove_clip", "clip_id": "c1"}],
                    "summary": "Trim dead air",
                },
            },
        }
    )
    assert ok is not None and ok["result"]["isError"] is False
    assert transport.calls[0] == (
        "POST",
        "/api/v1/projects/p1/timeline/patches",
        {
            "base_revision_id": "rev_9",
            "operations": [{"op": "remove_clip", "clip_id": "c1"}],
            "summary": "Trim dead air",
        },
    )

    conflict = server.handle_message(
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "undo_timeline",
                "arguments": {"project_id": "p1", "base_revision_id": "rev_8"},
            },
        }
    )
    assert conflict is not None and conflict["result"]["isError"] is True
    assert "409" in conflict["result"]["content"][0]["text"]


def test_summarize_timeline_handles_speed_scaling() -> None:
    summary = summarize_timeline(
        {
            "revision_id": "rev_2",
            "document": {
                "tracks": [],
                "clips": [
                    {
                        "clip_id": "fast",
                        "track_id": "V1",
                        "asset_id": "a1",
                        "asset_kind": "video",
                        "timeline_start_us": 1_000_000,
                        "source_start_us": 0,
                        "source_end_us": 4_000_000,
                        "speed_milli": 2000,
                    }
                ],
                "captions": [{"id": "cap1"}],
            },
        }
    )
    assert summary["duration_sec"] == 3.0
    assert summary["caption_count"] == 1


def test_visual_and_diarization_tools() -> None:
    transport = FakeTransport(
        {
            ("GET", "/api/v1/projects/p1/assets/a1/frame-tags?label=person"): {
                "asset_id": "a1",
                "frames": [{"timestamp_us": 1_000_000, "labels": ["person"]}],
            },
            ("GET", "/api/v1/projects/p1/frame-tags?label=outdoor&limit=20"): {
                "label": "outdoor",
                "hits": [{"asset_id": "a1", "timestamp_us": 2_000_000}],
            },
            ("GET", "/api/v1/projects/p1/assets/a1/cv-samples"): {
                "asset_id": "a1",
                "samples": [
                    {"timestamp_us": 0, "scene_cut": False, "motion_energy": 0.1},
                    {"timestamp_us": 500_000, "scene_cut": True, "motion_energy": 0.9},
                    {"timestamp_us": 1_000_000, "scene_cut": False, "motion_energy": 0.2},
                    {"timestamp_us": 1_500_000, "scene_cut": True, "motion_energy": 0.8},
                ],
            },
            ("GET", "/api/v1/projects/p1/assets/a1/diarization/turns"): {
                "status": "ready",
                "speaker_count": 2,
                "turns": [{"speaker": "S1", "start_us": 0, "end_us": 2_000_000}],
            },
        }
    )
    server = VortexCutMcpServer(transport)

    tags = server.call_tool(
        "get_asset_frame_tags", {"project_id": "p1", "asset_id": "a1", "label": "person"}
    )
    assert tags["asset_id"] == "a1"

    hits = server.call_tool(
        "search_project_frame_tags", {"project_id": "p1", "label": "outdoor", "limit": 20}
    )
    assert hits["label"] == "outdoor"

    cuts = server.call_tool(
        "get_asset_cv_samples",
        {"project_id": "p1", "asset_id": "a1", "scene_cuts_only": True, "max_samples": 10},
    )
    assert cuts["total_samples"] == 4
    assert cuts["returned_samples"] == 2
    assert [s["timestamp_us"] for s in cuts["samples"]] == [500_000, 1_500_000]

    downsampled = server.call_tool(
        "get_asset_cv_samples",
        {"project_id": "p1", "asset_id": "a1", "max_samples": 2},
    )
    assert downsampled["returned_samples"] == 2

    turns = server.call_tool(
        "get_asset_diarization_turns", {"project_id": "p1", "asset_id": "a1"}
    )
    assert turns["speaker_count"] == 2


def test_job_monitoring_and_render_tools() -> None:
    transport = FakeTransport(
        {
            ("GET", "/api/v1/projects/p1/jobs?status=running&limit=10"): {
                "items": [{"id": "job_1", "status": "running"}],
                "next_cursor": None,
            },
            ("GET", "/api/v1/jobs/job_1"): {"id": "job_1", "status": "succeeded"},
            ("POST", "/api/v1/jobs/job_1/cancel"): {"id": "job_1", "status": "cancelled"},
            ("POST", "/api/v1/projects/p1/previews"): {"job_id": "job_prev_1"},
            ("GET", "/api/v1/projects/p1/exports?limit=5"): {
                "items": [{"id": "exp_1"}],
                "next_cursor": None,
            },
        }
    )
    server = VortexCutMcpServer(transport)

    jobs = server.call_tool(
        "list_project_jobs", {"project_id": "p1", "status": "running", "limit": 10}
    )
    assert jobs["items"][0]["id"] == "job_1"
    assert server.call_tool("get_job", {"job_id": "job_1"})["status"] == "succeeded"
    assert server.call_tool("cancel_job", {"job_id": "job_1"})["status"] == "cancelled"

    prev = server.call_tool(
        "create_preview_render",
        {
            "project_id": "p1",
            "timeline_revision_id": "rev_9",
            "encoder_mode": "auto",
            "output_ratio": "9:16",
        },
    )
    assert prev["job_id"] == "job_prev_1"
    assert transport.calls[3] == (
        "POST",
        "/api/v1/projects/p1/previews",
        {
            "timeline_revision_id": "rev_9",
            "encoder_mode": "auto",
            "output_ratio": "9:16",
        },
    )

    exports = server.call_tool("list_exports", {"project_id": "p1", "limit": 5})
    assert exports["items"][0]["id"] == "exp_1"
