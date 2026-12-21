import { describe, expect, it, vi } from "vitest";
import { playbackSeekCommand } from "../src/app/commands/playbackCommands.js";
import { clampRulerTime, resolveRulerSeekTime } from "../src/app/timeline/canvas/gestures/ruler-scrub.js";
import { xToTime } from "../src/app/timeline/geometry.js";

describe("Hotfix: 标尺像素坐标擦洗转整数微秒（满足 playback.seek 整数契约）", () => {
  it("非整除缩放率下 clampRulerTime 与 resolveRulerSeekTime 始终产出安全整数微秒", () => {
    const view = {
      pixelsPerSecond: 13.7,
      scrollX: 0,
      headerWidth: 51,
      rulerHeight: 24,
      trackHeight: 80,
    } as never;
    const rawUs = xToTime(273, view);
    expect(Number.isInteger(rawUs)).toBe(false);

    const clamped = clampRulerTime(rawUs, 146_900_000);
    expect(Number.isSafeInteger(clamped)).toBe(true);
    expect(clamped).toBe(Math.round(rawUs));

    const resolved = resolveRulerSeekTime({
      us: rawUs,
      totalUs: 146_900_000,
      snappingEnabled: false,
      clipRects: [],
      markers: [],
      pixelsPerSecond: 13.7,
    });
    expect(Number.isSafeInteger(resolved)).toBe(true);

    const seekWhileScrubbing = vi.fn();
    const seekFromUser = vi.fn();
    const exitLibraryPreview = vi.fn();
    const ctx = {
      timeline: { project_id: "p1" },
      working: {
        clips: [{ timeline_start_us: 0, timeline_end_us: 146_900_000 }],
        captions: [],
      },
      seekWhileScrubbing,
      seekFromUser,
      exitLibraryPreview,
    } as never;

    const scrubRes = playbackSeekCommand.execute(ctx, { timeUs: resolved, commit: false });
    expect(scrubRes).toEqual({
      ok: true,
      command: "playback.seek",
      data: { timeUs: resolved, committed: false },
    });
    expect(seekWhileScrubbing).toHaveBeenCalledWith(resolved);

    const commitRes = playbackSeekCommand.execute(ctx, { timeUs: resolved, commit: true });
    expect(commitRes).toEqual({
      ok: true,
      command: "playback.seek",
      data: { timeUs: resolved, committed: true },
    });
    expect(seekFromUser).toHaveBeenCalledWith(resolved);
  });

  it("clampRulerTime 安全处理负数、非有限数与越界值", () => {
    expect(clampRulerTime(Number.NaN, 10_000_000)).toBe(0);
    expect(clampRulerTime(Number.POSITIVE_INFINITY, 10_000_000)).toBe(0);
    expect(clampRulerTime(-500.4, 10_000_000)).toBe(0);
    expect(clampRulerTime(12_345_678.9, 10_000_000)).toBe(10_000_000);
  });
});
