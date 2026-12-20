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
