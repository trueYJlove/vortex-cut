import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewSession } from "../src/app/preview/preview-session.js";
import type { FrameSource } from "../src/app/preview/frame-source.js";
import { parseIr } from "../src/app/preview/ir.js";
import { fixturePreviewIr } from "./fixtures/preview-ir.js";
import { ScriptedWorker, installWorkers, stubOffscreenCanvas } from "./fixtures/preview-worker-stubs.js";

function makeExternalFrameSource(frameCount: number): {
  source: FrameSource;
  ensureCalls: Array<[number, number]>;
} {
  const ensureCalls: Array<[number, number]> = [];
  const baseIr = parseIr(JSON.stringify(fixturePreviewIr()));
  const sampleFrame = baseIr.frames[0]!;
  const source: FrameSource = {
    frameCount,
    getFrame(index: number) {
      if (index < 0 || index >= frameCount) return undefined;
      return {
        ...sampleFrame,
        n: index,
        t_us: Math.round((index * 1_000_000) / 30),
        main: sampleFrame.main.kind === "segment" ? { ...sampleFrame.main, src_n: index } : sampleFrame.main,
      };
    },
    ensureRange(start: number, end: number) {
      ensureCalls.push([start, end]);
      return Promise.resolve();
    },
  };
  return { source, ensureCalls };
}

describe("Phase 3: Win3 擦洗方向预取与 refineAfterDrag 落定精修", () => {
  beforeEach(() => {
    ScriptedWorker.instances = [];
    installWorkers();
    stubOffscreenCanvas();
    window.desktop = {
      decodeCapability: vi.fn().mockResolvedValue({ decoders: { avc: true }, probed_at: "", ffmpeg_fingerprint: "" }),
      assetMediaTicket: vi.fn().mockResolvedValue({ media_url: "aivideo://media/one" }),
    } as never;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (window as { desktop?: unknown }).desktop;
  });

  it("连续调用 beginScrubStorm() 保持幂等，反向拖动时 Win3 向后预取而非错误向前预取", async () => {
    const ir = parseIr(JSON.stringify(fixturePreviewIr()));
    ir.canvas.duration_frames = 1200;
    const { source, ensureCalls } = makeExternalFrameSource(1200);
    const container = document.createElement("div");
    const session = await PreviewSession.create(
      container,
      ir,
      new Map([["asset_video", "aivideo://media/one"]]),
      undefined,
      undefined,
      null,
      "balanced",
      null,
      source,
    );
    try {
      ensureCalls.length = 0;
      // 模拟 usePreviewPlayback.seekWhileScrubbing 每次 pointermove 都调用 beginScrubStorm()
      session.beginScrubStorm();
      void session.seekToFrame(600).catch(() => undefined);
      // 首帧仅记录方向基准，不应盲目触发前向预取
      expect(ensureCalls).toEqual([[600, 601]]);

      ensureCalls.length = 0;
      session.beginScrubStorm();
      void session.seekToFrame(580).catch(() => undefined);
      // 反向拖动（600 → 580）：除目标帧 580 外，Win3 预取必须落在 580 之前
      expect(ensureCalls.length).toBe(2);
      expect(ensureCalls[0]).toEqual([580, 581]);
      expect(ensureCalls[1]![0]).toBeLessThan(580);

      ensureCalls.length = 0;
      session.beginScrubStorm();
      void session.seekToFrame(620).catch(() => undefined);
      // 切回正向拖动（580 → 620）：Win3 预取必须落在 620 之后
      expect(ensureCalls.length).toBe(2);
      expect(ensureCalls[0]).toEqual([620, 621]);
      expect(ensureCalls[1]![0]).toBeGreaterThan(620);

      session.endScrubStorm();
    } finally {
      session.dispose();
    }
  });

  it("快速拖动后立即调用 refineAfterDrag() 会将 lastSeekWall 归零，避免 <250ms 启发式误判回 dragMode=true", async () => {
    const ir = parseIr(JSON.stringify(fixturePreviewIr()));
    const { source } = makeExternalFrameSource(150);
    const container = document.createElement("div");
    const session = await PreviewSession.create(
      container,
      ir,
      new Map([["asset_video", "aivideo://media/one"]]),
      undefined,
      undefined,
      null,
      "balanced",
      null,
      source,
    );
    try {
      // 两次紧邻 seek 触发 dragMode=true
      void session.seekToFrame(10).catch(() => undefined);
      void session.seekToFrame(20).catch(() => undefined);
      expect(session.seekMetrics.drag_mode).toBe(true);

      // 立即落定精修（距离上次 seek < 5ms）：不得重新进入 dragMode=true
      const refinePromise = session.refineAfterDrag();
      expect(session.seekMetrics.drag_mode).toBe(false);
      void refinePromise.catch(() => undefined);
    } finally {
      session.dispose();
    }
  });
});
