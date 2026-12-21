import type { TimelineDocument } from "@aivideo/contracts";
import { duration } from "../appHelpers.js";
import { stepTimeByFrames } from "../timeline/geometry.js";
import type {
  CommandDefinition,
  CommandResult,
  PlaybackJumpEdgeDirection,
  PlaybackJumpEdgePayload,
  PlaybackSeekPayload,
  PlaybackStepFramesPayload,
} from "./types.js";

const EDGE_EPSILON_US = 1_000;

/** 收集时间线上所有去重且升序排列的剪辑点（首尾 + 片段起止 + 字幕起止）。 */
export function collectTimelineCutPoints(working: TimelineDocument): number[] {
  const points = new Set<number>([0, duration(working)]);
  for (const clip of working.clips) {
    points.add(Math.max(0, clip.timeline_start_us));
    points.add(Math.max(0, clip.timeline_end_us));
  }
  for (const caption of working.captions ?? []) {
    points.add(Math.max(0, caption.start_us));
    points.add(Math.max(0, caption.end_us));
  }
  return [...points].sort((a, b) => a - b);
}

/** 按方向解析下一个跳转目标（±1ms 容差防止舍入误差卡在当前切点）。 */
export function resolveJumpEdgeTarget(
  points: readonly number[],
  currentUs: number,
  direction: PlaybackJumpEdgeDirection,
): number {
  if (points.length === 0) return 0;
  if (direction === "start") return points[0]!;
  if (direction === "end") return points[points.length - 1]!;
  if (direction === "next") {
    for (const point of points) {
      if (point > currentUs + EDGE_EPSILON_US) return point;
    }
    return points[points.length - 1]!;
  }
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i]!;
    if (point < currentUs - EDGE_EPSILON_US) return point;
  }
  return points[0]!;
}

export const playPauseCommand: CommandDefinition<Record<string, never>, { toggled: true }> = {
  id: "play.pause",
  label: "播放/暂停",
  description: "切换当前预览或素材箱试播的播放/暂停状态。",
  scopes: ["timeline"],
  group: "时间线",
  shortcut: "空格",
  mcpExpose: false,
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  disabledReason: ctx => (ctx.previewAssetMediaUrl || ctx.timeline ? undefined : "需要预览素材"),
  execute(ctx) {
    ctx.togglePlayback();
    return { ok: true, command: "play.pause", data: { toggled: true } };
  },
};

export const playbackSeekCommand: CommandDefinition<PlaybackSeekPayload, { timeUs: number; committed: boolean }> = {
  id: "playback.seek",
  label: "定位播放头",
  description: "将播放头定位到指定的整数微秒位置（非负数）。",
  scopes: ["timeline"],
  mcpExpose: true,
  inputSchema: {
    type: "object",
    properties: {
      timeUs: { type: "integer", description: "目标时间线位置（微秒，>= 0）" },
      commit: { type: "boolean", description: "是否精确提交（默认 true）" },
    },
    required: ["timeUs"],
    additionalProperties: false,
  },
  disabledReason: ctx => (ctx.timeline ? undefined : "需要时间线"),
  execute(ctx, payload): CommandResult<{ timeUs: number; committed: boolean }> {
    if (!ctx.timeline) {
      return { ok: false, command: "playback.seek", code: "TIMELINE_REQUIRED", message: "需要时间线" };
    }
    if (typeof payload?.timeUs !== "number" || !Number.isSafeInteger(payload.timeUs) || payload.timeUs < 0) {
      return { ok: false, command: "playback.seek", code: "INVALID_PAYLOAD", message: "timeUs 必须为非负有限数值" };
    }
    const maxUs = duration(ctx.working);
    const clamped = maxUs > 0 ? Math.min(maxUs, Math.round(payload.timeUs)) : Math.round(payload.timeUs);
    const commit = payload.commit !== false;
    ctx.exitLibraryPreview();
    if (commit) ctx.seekFromUser(clamped);
    else ctx.seekWhileScrubbing(clamped);
    return { ok: true, command: "playback.seek", data: { timeUs: clamped, committed: commit } };
  },
};

export const playbackStepFramesCommand: CommandDefinition<PlaybackStepFramesPayload, { timeUs: number; frames: number }> = {
  id: "playback.stepFrames",
  label: "逐帧步进播放头",
  description: "按项目画布帧率向前或向后步进指定帧数。",
  scopes: ["timeline"],
  mcpExpose: true,
  inputSchema: {
    type: "object",
    properties: {
      frames: { type: "integer", description: "步进帧数（正数前进、负数后退）" },
    },
    required: ["frames"],
    additionalProperties: false,
  },
  disabledReason: ctx => (ctx.working ? undefined : "需要时间线"),
  execute(ctx, payload): CommandResult<{ timeUs: number; frames: number }> {
    if (!ctx.working) {
      return { ok: false, command: "playback.stepFrames", code: "TIMELINE_REQUIRED", message: "需要时间线" };
    }
    if (typeof payload?.frames !== "number" || !Number.isSafeInteger(payload.frames)) {
      return { ok: false, command: "playback.stepFrames", code: "INVALID_PAYLOAD", message: "frames 必须为有效整数" };
    }
    const fpsNum = ctx.working.canvas.fps_num || 30;
    const fpsDen = ctx.working.canvas.fps_den || 1;
    const currentUs = ctx.playheadStore.get();
    const nextUs = Math.max(0, Math.min(duration(ctx.working), stepTimeByFrames(currentUs, payload.frames, fpsNum, fpsDen)));
    ctx.exitLibraryPreview();
    ctx.seekFromUser(nextUs);
    return { ok: true, command: "playback.stepFrames", data: { timeUs: nextUs, frames: payload.frames } };
  },
};

export const playbackJumpEdgeCommand: CommandDefinition<
  PlaybackJumpEdgePayload,
  { timeUs: number; direction: PlaybackJumpEdgeDirection }
> = {
  id: "playback.jumpEdge",
  label: "跳转剪辑点",
  description: "将播放头快速跳转到上一/下一剪辑边界，或时间线起点/终点。",
  scopes: ["timeline"],
  group: "时间线",
  mcpExpose: true,
  inputSchema: {
    type: "object",
    properties: {
      direction: {
        type: "string",
        description: "跳转方向：prev / next / start / end",
        enum: ["prev", "next", "start", "end"],
      },
    },
    required: ["direction"],
    additionalProperties: false,
  },
  disabledReason: ctx => (ctx.working ? undefined : "需要时间线"),
  execute(ctx, payload): CommandResult<{ timeUs: number; direction: PlaybackJumpEdgeDirection }> {
    if (!ctx.working) {
      return { ok: false, command: "playback.jumpEdge", code: "TIMELINE_REQUIRED", message: "需要时间线" };
    }
    const dir = payload?.direction;
    if (dir !== "prev" && dir !== "next" && dir !== "start" && dir !== "end") {
      return { ok: false, command: "playback.jumpEdge", code: "INVALID_PAYLOAD", message: "direction 必须为 prev / next / start / end" };
    }
    const points = collectTimelineCutPoints(ctx.working);
    const nextUs = resolveJumpEdgeTarget(points, ctx.playheadStore.get(), dir);
    ctx.exitLibraryPreview();
    ctx.seekFromUser(nextUs);
    return { ok: true, command: "playback.jumpEdge", data: { timeUs: nextUs, direction: dir } };
  },
};

export const playbackCommands = [
  playPauseCommand,
  playbackSeekCommand,
  playbackStepFramesCommand,
  playbackJumpEdgeCommand,
] as const;
