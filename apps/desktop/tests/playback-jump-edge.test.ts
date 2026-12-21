import { describe, expect, it, vi } from "vitest";
import type { TimelineDocument } from "@aivideo/contracts";
import {
  collectTimelineCutPoints,
  playbackJumpEdgeCommand,
  resolveJumpEdgeTarget,
} from "../src/app/commands/playbackCommands.js";
import { createPlayheadStore } from "../src/app/timeline/playhead-store.js";

function sampleWorking(): TimelineDocument {
  return {
    canvas: { width: 1080, height: 1920, fps_num: 30, fps_den: 1 },
    tracks: [{ id: "V1", kind: "video", locked: false, muted: false, hidden: false }],
    clips: [
      {
        clip_id: "c1",
        track_id: "V1",
        asset_id: "a1",
        asset_kind: "video",
        timeline_start_us: 0,
        timeline_end_us: 2_000_000,
        source_start_us: 0,
        source_end_us: 2_000_000,
        speed_milli: 1000,
        reverse_playback: false,
        layout: "fit",
        audio: { muted: false, gain_db: 0, fade_in_us: 0, fade_out_us: 0 },
      },
      {
        clip_id: "c2",
        track_id: "V1",
        asset_id: "a2",
        asset_kind: "video",
        timeline_start_us: 2_000_000,
        timeline_end_us: 5_000_000,
        source_start_us: 0,
        source_end_us: 3_000_000,
        speed_milli: 1000,
        reverse_playback: false,
        layout: "fit",
        audio: { muted: false, gain_db: 0, fade_in_us: 0, fade_out_us: 0 },
      },
    ],
    captions: [
      {
        caption_id: "cap1",
        start_us: 3_500_000,
        end_us: 4_500_000,
        text: "Hello",
        preset_id: "default",
      },
    ],
  } as unknown as TimelineDocument;
}

describe("Phase 5: playback.jumpEdge 剪辑点与首尾跳转", () => {
  it("collectTimelineCutPoints 去重并按升序汇总片段与字幕边界", () => {
    const points = collectTimelineCutPoints(sampleWorking());
    expect(points).toEqual([0, 2_000_000, 3_500_000, 4_500_000, 5_000_000]);
  });

  it("resolveJumpEdgeTarget 支持 prev/next/start/end 且在 ±1ms 容差内不卡在当前边界", () => {
    const points = [0, 2_000_000, 3_500_000, 4_500_000, 5_000_000];
    expect(resolveJumpEdgeTarget(points, 0, "next")).toBe(2_000_000);
    expect(resolveJumpEdgeTarget(points, 2_000_000, "next")).toBe(3_500_000);
    expect(resolveJumpEdgeTarget(points, 2_000_500, "prev")).toBe(0);
    expect(resolveJumpEdgeTarget(points, 3_500_000, "prev")).toBe(2_000_000);
    expect(resolveJumpEdgeTarget(points, 3_500_000, "start")).toBe(0);
    expect(resolveJumpEdgeTarget(points, 1_000_000, "end")).toBe(5_000_000);
  });

  it("playbackJumpEdgeCommand 调用 seekFromUser 并返回目标时间", () => {
    const store = createPlayheadStore();
    store.set(2_000_000);
    const seekFromUser = vi.fn();
    const exitLibraryPreview = vi.fn();
    const res = playbackJumpEdgeCommand.execute(
      {
        working: sampleWorking(),
        playheadStore: store,
        seekFromUser,
        exitLibraryPreview,
      } as never,
      { direction: "next" },
    );
    expect(res).toEqual({
      ok: true,
      command: "playback.jumpEdge",
      data: { timeUs: 3_500_000, direction: "next" },
    });
    expect(exitLibraryPreview).toHaveBeenCalledTimes(1);
    expect(seekFromUser).toHaveBeenCalledWith(3_500_000);
  });
});
