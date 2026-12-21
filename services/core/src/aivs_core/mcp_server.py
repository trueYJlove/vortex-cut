"""Vortex Cut stdio MCP server exposing Core editing APIs to AI agents.

Zero-dependency JSON-RPC 2.0 MCP server (protocol 2024-11-05) forwarding tool
calls to a running `aivs_core` sidecar over HTTP with Bearer token auth.
All mutations stay behind Core's authoritative validation, optimistic locking,
and immutable TimelineRevision ledger.
"""
from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass
from typing import Any, Protocol
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request

MCP_PROTOCOL_VERSION = "2024-11-05"
SERVER_NAME = "vortex-cut-mcp"
SERVER_VERSION = "0.1.0"
DEFAULT_CORE_URL = "http://127.0.0.1:8765"
DEFAULT_TIMEOUT_SECONDS = 30.0


class CoreApiError(RuntimeError):
    """Raised when the Vortex Cut Core HTTP API returns an error."""

    def __init__(self, status: int, message: str, body: Any = None) -> None:
        super().__init__(f"Core API HTTP {status}: {message}")
        self.status = status
        self.detail = message
        self.body = body


class McpToolError(ValueError):
    """Raised when an MCP tool call has invalid arguments or unknown tool."""


class CoreTransport(Protocol):
    """Minimal HTTP JSON transport interface for testability."""

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
    ) -> Any: ...


@dataclass(frozen=True)
class HttpCoreTransport:
    """Stdlib urllib transport targeting a local `aivs_core` FastAPI server."""

    base_url: str
    token: str | None = None
    timeout: float = DEFAULT_TIMEOUT_SECONDS

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
    ) -> Any:
        url = f"{self.base_url.rstrip('/')}{path}"
        headers = {"Accept": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        payload: bytes | None = None
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib_request.Request(url, data=payload, headers=headers, method=method)
        try:
            with urllib_request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw.strip() else {}
        except urllib_error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            parsed: Any = raw
            try:
                parsed = json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                pass
            raise CoreApiError(exc.code, raw or exc.reason, parsed) from exc
        except urllib_error.URLError as exc:
            raise CoreApiError(0, f"Core unreachable: {exc.reason}") from exc


def _quote(segment: str) -> str:
    return urllib_parse.quote(segment, safe="")


def _require_str(args: dict[str, Any], key: str) -> str:
    value = args.get(key)
    if not isinstance(value, str) or not value.strip():
        raise McpToolError(f"Missing or invalid required string argument: {key}")
    return value.strip()


def summarize_timeline(timeline_state: dict[str, Any]) -> dict[str, Any]:
    """Build a compact, LLM-friendly summary with both seconds and microseconds."""
    doc = timeline_state.get("document")
    if not isinstance(doc, dict):
        doc = timeline_state
    raw_tracks = doc.get("tracks")
    raw_clips = doc.get("clips")
    raw_captions = doc.get("captions")
    tracks: list[Any] = raw_tracks if isinstance(raw_tracks, list) else []
    clips: list[Any] = raw_clips if isinstance(raw_clips, list) else []
    captions: list[Any] = raw_captions if isinstance(raw_captions, list) else []
    max_end_us = 0
    clip_rows: list[dict[str, Any]] = []
    for clip in clips:
        if not isinstance(clip, dict):
            continue
        start_us = int(clip.get("timeline_start_us") or 0)
        src_start = int(clip.get("source_start_us") or 0)
        src_end = int(clip.get("source_end_us") or src_start)
        speed_milli = int(clip.get("speed_milli") or 1000)
        span_us = max(0, round((src_end - src_start) * 1000 / max(1, speed_milli)))
        end_us = int(clip.get("timeline_end_us") or (start_us + span_us))
        max_end_us = max(max_end_us, end_us)
        clip_rows.append(
            {
                "clip_id": clip.get("clip_id"),
                "track_id": clip.get("track_id"),
                "asset_id": clip.get("asset_id"),
                "asset_kind": clip.get("asset_kind"),
                "start_sec": round(start_us / 1_000_000, 3),
                "end_sec": round(end_us / 1_000_000, 3),
                "start_us": start_us,
                "end_us": end_us,
                "speed_milli": speed_milli,
            }
        )
    return {
        "revision_id": timeline_state.get("revision_id") or timeline_state.get("id"),
        "duration_sec": round(max_end_us / 1_000_000, 3),
        "duration_us": max_end_us,
        "track_count": len(tracks),
        "clip_count": len(clip_rows),
        "caption_count": len(captions),
        "tracks": [
            {
                "track_id": t.get("track_id") or t.get("id"),
                "kind": t.get("kind"),
                "locked": bool(t.get("locked", False)),
            }
            for t in tracks
            if isinstance(t, dict)
        ],
        "clips": clip_rows,
    }


def _with_query(path: str, params: dict[str, str]) -> str:
    if not params:
        return path
    return f"{path}?{urllib_parse.urlencode(params)}"


def filter_cv_samples(
    payload: Any, *, scene_cuts_only: bool = False, max_samples: int = 200
) -> dict[str, Any]:
    """Filter and uniformly downsample CV signal samples for compact agent consumption."""
    data = payload if isinstance(payload, dict) else {}
    raw_samples = data.get("samples")
    samples: list[dict[str, Any]] = (
        [item for item in raw_samples if isinstance(item, dict)]
        if isinstance(raw_samples, list)
        else []
    )
    total = len(samples)
    if scene_cuts_only:
        samples = [item for item in samples if item.get("scene_cut") is True]
    capped = max(1, min(1000, max_samples))
    if len(samples) > capped:
        step = len(samples) / capped
        samples = [samples[int(i * step)] for i in range(capped)]
    return {
        "asset_id": data.get("asset_id"),
        "total_samples": total,
        "returned_samples": len(samples),
        "scene_cuts_only": scene_cuts_only,
        "samples": samples,
    }


TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "list_projects",
        "description": "List all Vortex Cut projects with IDs, titles, and status.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "get_project_overview",
        "description": (
            "Get project metadata, asset list, and an AI-readable timeline summary "
            "(seconds + integer microseconds + latest revision_id)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_assets",
        "description": "List all media assets in a project with probe metadata.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_asset_transcript",
        "description": "Read timestamped speech transcription segments for an asset.",
        "inputSchema": {
            "type": "object",
            "properties": {"asset_id": {"type": "string"}},
            "required": ["asset_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "search_semantic_clips",
        "description": "Search project footage locally via CLIP/Chinese-CLIP semantic index.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "query": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50},
            },
            "required": ["project_id", "query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_timeline",
        "description": "Fetch the full authoritative timeline state and latest revision_id.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_editing_grammar_planners",
        "description": (
            "List built-in deterministic editing grammar planners "
            "(remove_pauses, beat_sync, lj_cut, drop_short_clips, unify_loudness)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "propose_editing_grammar",
        "description": "Create a previewable deterministic editing grammar proposal.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "planner_id": {"type": "string"},
                "params": {"type": "object"},
            },
            "required": ["project_id", "planner_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "apply_editing_grammar_proposal",
        "description": "Apply a previously created editing grammar proposal atomically.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "proposal_id": {"type": "string"},
                "base_revision_id": {"type": "string"},
            },
            "required": ["project_id", "proposal_id", "base_revision_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "patch_timeline",
        "description": (
            "Submit an atomic TimelinePatch (integer microseconds) guarded by "
            "base_revision_id optimistic locking."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "base_revision_id": {"type": "string"},
                "operations": {"type": "array", "items": {"type": "object"}},
                "summary": {"type": "string"},
            },
            "required": ["project_id", "base_revision_id", "operations"],
            "additionalProperties": False,
        },
    },
    {
        "name": "undo_timeline",
        "description": "Undo the latest timeline revision.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "base_revision_id": {"type": "string"},
            },
            "required": ["project_id", "base_revision_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "redo_timeline",
        "description": "Redo a previously undone timeline revision.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "base_revision_id": {"type": "string"},
            },
            "required": ["project_id", "base_revision_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_asset_frame_tags",
        "description": (
            "Fetch visual frame tags for an asset (optionally filtered to frames matching "
            "a specific label)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "asset_id": {"type": "string"},
                "label": {"type": "string"},
            },
            "required": ["project_id", "asset_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "search_project_frame_tags",
        "description": (
            "Search visual frame tags across all assets in a project by exact label."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "label": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500},
            },
            "required": ["project_id", "label"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_asset_cv_samples",
        "description": (
            "Fetch CV visual/audio signal samples (scene cuts, motion energy, sharpness, "
            "brightness, audio energy) for a video asset with optional scene-cut filtering "
            "and downsampling."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "asset_id": {"type": "string"},
                "scene_cuts_only": {"type": "boolean"},
                "max_samples": {"type": "integer", "minimum": 1, "maximum": 1000},
            },
            "required": ["project_id", "asset_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_asset_diarization_turns",
        "description": (
            "Fetch speaker diarization turns timeline (who speaks when) for an asset."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "asset_id": {"type": "string"},
            },
            "required": ["project_id", "asset_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_project_jobs",
        "description": (
            "List background jobs (transcription, proxy, preview/export render, analysis) "
            "for a project with optional status filter."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "status": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200},
            },
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_job",
        "description": "Poll status, progress, and output metadata of a specific background job.",
        "inputSchema": {
            "type": "object",
            "properties": {"job_id": {"type": "string"}},
            "required": ["job_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "cancel_job",
        "description": "Cancel an in-flight or queued background job by job_id.",
        "inputSchema": {
            "type": "object",
            "properties": {"job_id": {"type": "string"}},
            "required": ["job_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "create_preview_render",
        "description": (
            "Trigger an authoritative FFmpeg preview render for the project timeline "
            "(uses current revision if timeline_revision_id is omitted)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "timeline_revision_id": {"type": "string"},
                "encoder_mode": {"type": "string"},
                "output_ratio": {"type": "string"},
            },
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_exports",
        "description": "List final export records and render artifact metadata for a project.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200},
            },
            "required": ["project_id"],
            "additionalProperties": False,
        },
    },
]


class VortexCutMcpServer:
    """Stateless JSON-RPC 2.0 MCP handler delegating to `CoreTransport`."""

    def __init__(self, transport: CoreTransport) -> None:
        self._transport = transport

    def call_tool(self, name: str, arguments: dict[str, Any] | None) -> Any:
        args = arguments if isinstance(arguments, dict) else {}
        if name == "list_projects":
            return self._transport.request("GET", "/api/v1/projects")
        if name == "get_project_overview":
            pid = _quote(_require_str(args, "project_id"))
            project = self._transport.request("GET", f"/api/v1/projects/{pid}")
            assets = self._transport.request("GET", f"/api/v1/projects/{pid}/assets")
            timeline = self._transport.request("GET", f"/api/v1/projects/{pid}/timeline")
            return {
                "project": project,
                "assets": assets,
                "timeline_summary": summarize_timeline(
                    timeline if isinstance(timeline, dict) else {}
                ),
            }
        if name == "list_assets":
            pid = _quote(_require_str(args, "project_id"))
            return self._transport.request("GET", f"/api/v1/projects/{pid}/assets")
        if name == "get_asset_transcript":
            aid = _quote(_require_str(args, "asset_id"))
            return self._transport.request("GET", f"/api/v1/assets/{aid}/transcription")
        if name == "search_semantic_clips":
            pid = _quote(_require_str(args, "project_id"))
            query = _require_str(args, "query")
            limit = int(args.get("limit") or 10)
            return self._transport.request(
                "POST",
                f"/api/v1/projects/{pid}/semantic-search",
                {"query": query, "limit": max(1, min(50, limit))},
            )
        if name == "get_timeline":
            pid = _quote(_require_str(args, "project_id"))
            return self._transport.request("GET", f"/api/v1/projects/{pid}/timeline")
        if name == "list_editing_grammar_planners":
            pid = _quote(_require_str(args, "project_id"))
            return self._transport.request(
                "GET", f"/api/v1/projects/{pid}/editing-grammar/planners"
            )
        if name == "propose_editing_grammar":
            pid = _quote(_require_str(args, "project_id"))
            planner_id = _require_str(args, "planner_id")
            params = args.get("params") if isinstance(args.get("params"), dict) else {}
            return self._transport.request(
                "POST",
                f"/api/v1/projects/{pid}/editing-grammar/proposals",
                {"planner_id": planner_id, "params": params},
            )
        if name == "apply_editing_grammar_proposal":
            pid = _quote(_require_str(args, "project_id"))
            proposal_id = _quote(_require_str(args, "proposal_id"))
            base_rev = _require_str(args, "base_revision_id")
            return self._transport.request(
                "POST",
                f"/api/v1/projects/{pid}/editing-grammar/proposals/{proposal_id}/apply",
                {"base_revision_id": base_rev},
            )
        if name == "patch_timeline":
            pid = _quote(_require_str(args, "project_id"))
            base_rev = _require_str(args, "base_revision_id")
            ops = args.get("operations")
            if not isinstance(ops, list) or not ops:
                raise McpToolError("operations must be a non-empty list")
            payload: dict[str, Any] = {
                "base_revision_id": base_rev,
                "operations": ops,
            }
            if isinstance(args.get("summary"), str) and args["summary"].strip():
                payload["summary"] = args["summary"].strip()
            return self._transport.request(
                "POST", f"/api/v1/projects/{pid}/timeline/patches", payload
            )
        if name == "undo_timeline":
            pid = _quote(_require_str(args, "project_id"))
            base_rev = _require_str(args, "base_revision_id")
            return self._transport.request(
                "POST",
                f"/api/v1/projects/{pid}/timeline/undo",
                {"base_revision_id": base_rev},
            )
        if name == "redo_timeline":
            pid = _quote(_require_str(args, "project_id"))
            base_rev = _require_str(args, "base_revision_id")
            return self._transport.request(
                "POST",
                f"/api/v1/projects/{pid}/timeline/redo",
                {"base_revision_id": base_rev},
            )
        if name == "get_asset_frame_tags":
            pid = _quote(_require_str(args, "project_id"))
            aid = _quote(_require_str(args, "asset_id"))
            q: dict[str, str] = {}
            raw_label = args.get("label")
            if isinstance(raw_label, str) and raw_label.strip():
                q["label"] = raw_label.strip()
            path = _with_query(f"/api/v1/projects/{pid}/assets/{aid}/frame-tags", q)
            return self._transport.request("GET", path)
        if name == "search_project_frame_tags":
            pid = _quote(_require_str(args, "project_id"))
            label = _require_str(args, "label")
            limit = max(1, min(500, int(args.get("limit") or 100)))
            path = _with_query(
                f"/api/v1/projects/{pid}/frame-tags",
                {"label": label, "limit": str(limit)},
            )
            return self._transport.request("GET", path)
        if name == "get_asset_cv_samples":
            pid = _quote(_require_str(args, "project_id"))
            aid = _quote(_require_str(args, "asset_id"))
            scene_cuts_only = bool(args.get("scene_cuts_only") is True)
            max_samples = int(args.get("max_samples") or 200)
            raw = self._transport.request(
                "GET", f"/api/v1/projects/{pid}/assets/{aid}/cv-samples"
            )
            return filter_cv_samples(
                raw, scene_cuts_only=scene_cuts_only, max_samples=max_samples
            )
        if name == "get_asset_diarization_turns":
            pid = _quote(_require_str(args, "project_id"))
            aid = _quote(_require_str(args, "asset_id"))
            return self._transport.request(
                "GET", f"/api/v1/projects/{pid}/assets/{aid}/diarization/turns"
            )
        if name == "list_project_jobs":
            pid = _quote(_require_str(args, "project_id"))
            q: dict[str, str] = {}
            raw_status = args.get("status")
            if isinstance(raw_status, str) and raw_status.strip():
                q["status"] = raw_status.strip()
            if args.get("limit") is not None:
                q["limit"] = str(max(1, min(200, int(args["limit"]))))
            return self._transport.request("GET", _with_query(f"/api/v1/projects/{pid}/jobs", q))
        if name == "get_job":
            jid = _quote(_require_str(args, "job_id"))
            return self._transport.request("GET", f"/api/v1/jobs/{jid}")
        if name == "cancel_job":
            jid = _quote(_require_str(args, "job_id"))
            return self._transport.request("POST", f"/api/v1/jobs/{jid}/cancel", {})
        if name == "create_preview_render":
            pid = _quote(_require_str(args, "project_id"))
            body: dict[str, Any] = {}
            rev_id = args.get("timeline_revision_id")
            if isinstance(rev_id, str) and rev_id.strip():
                body["timeline_revision_id"] = rev_id.strip()
            enc_mode = args.get("encoder_mode")
            if isinstance(enc_mode, str) and enc_mode.strip():
                body["encoder_mode"] = enc_mode.strip()
            out_ratio = args.get("output_ratio")
            if isinstance(out_ratio, str) and out_ratio.strip():
                body["output_ratio"] = out_ratio.strip()
            return self._transport.request("POST", f"/api/v1/projects/{pid}/previews", body)
        if name == "list_exports":
            pid = _quote(_require_str(args, "project_id"))
            q = {}
            if args.get("limit") is not None:
                q["limit"] = str(max(1, min(200, int(args["limit"]))))
            return self._transport.request(
                "GET", _with_query(f"/api/v1/projects/{pid}/exports", q)
            )
        raise McpToolError(f"Unknown tool: {name}")

    def handle_message(self, message: dict[str, Any]) -> dict[str, Any] | None:
        method = message.get("method")
        msg_id = message.get("id")
        is_notification = msg_id is None
        if method == "notifications/initialized":
            return None
        if method == "initialize":
            return _rpc_result(
                msg_id,
                {
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
                },
            )
        if method == "ping":
            return _rpc_result(msg_id, {})
        if method == "tools/list":
            return _rpc_result(msg_id, {"tools": TOOL_DEFINITIONS})
        if method == "tools/call":
            params = message.get("params")
            if not isinstance(params, dict) or not isinstance(params.get("name"), str):
                return _rpc_error(msg_id, -32602, "Invalid tools/call params")
            tool_name = params["name"]
            tool_args = params.get("arguments")
            try:
                result = self.call_tool(tool_name, tool_args)
                return _rpc_result(
                    msg_id,
                    {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(result, ensure_ascii=False, indent=2),
                            }
                        ],
                        "isError": False,
                    },
                )
            except (McpToolError, CoreApiError) as exc:
                return _rpc_result(
                    msg_id,
                    {
                        "content": [{"type": "text", "text": str(exc)}],
                        "isError": True,
                    },
                )
        if is_notification:
            return None
        return _rpc_error(msg_id, -32601, f"Method not found: {method}")


def _rpc_result(msg_id: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _rpc_error(msg_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


def serve_stdio(server: VortexCutMcpServer) -> None:
    """Run newline-delimited JSON-RPC 2.0 MCP loop on stdin/stdout."""
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError as exc:
            resp = _rpc_error(None, -32700, f"Parse error: {exc}")
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
            continue
        if not isinstance(message, dict):
            resp = _rpc_error(None, -32600, "Invalid Request")
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
            continue
        response = server.handle_message(message)
        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()


def main() -> None:
    base_url = os.environ.get("AIVS_CORE_URL", DEFAULT_CORE_URL)
    token = os.environ.get("AIVS_SESSION_TOKEN") or None
    transport = HttpCoreTransport(base_url=base_url, token=token)
    serve_stdio(VortexCutMcpServer(transport))


if __name__ == "__main__":
    main()
