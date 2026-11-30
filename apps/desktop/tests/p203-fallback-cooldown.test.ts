import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewSession } from "../src/app/preview/preview-session.js";
import type { Ir } from "../src/app/preview/ir.js";
import type { MediaDecoder, MediaDecoderFactory, MediaDecoderFactoryInput } from "../src/app/preview/media-decoder.js";
import { DecodeWorker } from "../src/app/preview/decode-worker.js";
import { installWorkers, ScriptedWorker, stubOffscreenCanvas } from "./fixtures/preview-worker-stubs.js";

function makeIr(inputOverrides: Partial<Ir["inputs"][number]> = {}): Ir {
  return {
    schema: "preview-ir-v1",
    projector_version: "test-p203-cooldown",
    canvas: { width: 1920, height: 1080, fps: 30, duration_frames: 30, duration_us: 1_000_000, background: "#000000" },
    inputs: [{
      input_id: "in_hevc",
      asset_id: "asset_hevc",
      asset_kind: "video",
      duration_us: 1_000_000,
      has_audio: false,
      video_required: true,
      audio_required: false,
      hdr: true,
      codec_string: "hvc1.2.4.L150.B0",
      geometry: { width: 3840, height: 2160, sar: 1 },
      ...inputOverrides,
    }],
    segments: [{
      clip_id: "clip_1",
      track_id: "V1",
      input_id: "in_hevc",
      source_start_us: 0,
      source_end_us: 1_000_000,
      timeline_start_us: 0,
      timeline_end_us: 1_000_000,
      layout: "fit",
      speed_milli: 1000,
    }],
    captions: [],
    caption_styles: {},
    transition_windows: [],
    known_approximations: [],
    frames: [{
      n: 0,
      t_us: 0,
      main: {
        kind: "segment",
        clip_id: "clip_1",
        input_id: "in_hevc",
        src_n: 0,
        src_t_us: 0,
        content: { x: 0, y: 0, w: 1920, h: 1080 },
        shift: { dx: 0, dy: 0 },
        alpha: 1,
      },
      layers: [{
        clip_id: "clip_1",
        input_id: "in_hevc",
        src_n: 0,
        src_t_us: 0,
        box: { x: 0, y: 0, w: 1920, h: 1080 },
        rotation_deg: 0,
        alpha: 1,
      }],
      overlays: [],
      captions: [],
    }],
  };
}

type SessionInternals = {
  decoderFactory: MediaDecoderFactory | null;
  rigs: Map<string, {
    worker: MediaDecoder | null;
    preferFfmpeg?: boolean;
    ffmpegLocked?: boolean;
    ffmpegSince?: number;
    decoderRetry?: {
      ticket: string;
      codec?: string;
      width: number;
      height: number;
      cacheCapBytes: number;
      refreshTicket: () => Promise<string>;
      decodeFrames?: MediaDecoderFactoryInput["decodeFrames"];
    };
  }>;
  maybeFallBackToFfmpeg: (rig: unknown, error: unknown) => Promise<boolean>;
  recreateDecoder: (rig: unknown) => Promise<void>;
};

function stubDesktopWindow(): void {
  vi.stubGlobal("window", {
    desktop: {
      refreshAsset: vi.fn(async () => ({ media_url: "aivideo://media/original" })),
      decodeCapability: vi.fn(async () => ({
        decoders: { avc: true, hevc: true, av1: true },
        probed_at: "2026-11-29",
        ffmpeg_fingerprint: "ff",
      })),
      decodeFrames: vi.fn(async () => new ArrayBuffer(0)),
      assetMediaTicket: vi.fn(async () => ({ media_url: "aivideo://media/original" })),
    },
    matchMedia: vi.fn(() => ({ matches: false })),
  });
}

describe("P203 确定性 FFmpeg 锁定、冷却回切安全与代理切换", () => {
  beforeEach(() => {
    ScriptedWorker.instances = [];
    installWorkers();
    stubOffscreenCanvas();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("确定性 DECODE_FRAME_FORMAT_NULL 首次降级且超过冷却期永不回切 WebCodecs", async () => {
    let nowMs = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    stubDesktopWindow();
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({ supported: true, config })),
    });
    vi.spyOn(DecodeWorker, "create").mockResolvedValue({
      width: 3840,
      height: 2160,
      hardware: "prefer-hardware",
      hdr: true,
      hasBFrames: true,
      decode: vi.fn(),
      queryResidency: vi.fn(async () => null),
      terminate: vi.fn(),
    } as never);

    const session = await PreviewSession.create(
      document.createElement("div"),
      makeIr(),
      new Map([["asset_hevc", "aivideo://media/original"]]),
      undefined,
      undefined,
      null,
      "balanced",
      "proj_1",
    );
    const internals = session as unknown as SessionInternals;
    const markSpy = vi.spyOn(internals.decoderFactory!, "markCodecUnsupported");
    const createSpy = vi.spyOn(internals.decoderFactory!, "create");
    const rig = internals.rigs.get("in_hevc")!;

    const switched = await internals.maybeFallBackToFfmpeg(
      rig,
      new Error("DECODE_FRAME_FORMAT_NULL: 解码器产出 format=null 的帧（10-bit HEVC 硬解已知缺陷，3840x2160）"),
    );
    expect(switched).toBe(true);
    expect(rig.preferFfmpeg).toBe(true);
    expect(rig.ffmpegLocked).toBe(true);
    expect(rig.worker?.backend).toBe("ffmpeg");
    expect(markSpy).toHaveBeenCalledWith("hvc1.2.4.L150.B0");

    // 超过 FFMPEG_RETRY_COOLDOWN_MS (45s) 后即便 FFmpeg 遇到超时，也绝不切回 WebCodecs
    nowMs += 60_000;
    const flipBack = await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"));
    expect(flipBack).toBe(false);
    expect(rig.preferFfmpeg).toBe(true);
    expect(rig.worker?.backend).toBe("ffmpeg");
    expect(createSpy).toHaveBeenCalledTimes(1);

    // 同一工厂的 8-bit HEVC 基线仍可走 WebCodecs
    const eightBit = await internals.decoderFactory!.create({
      mediaUrl: "aivideo://8bit",
      codec: "hvc1.1.6.L120.B0",
      width: 1920,
      height: 1080,
      decodeFrames: async () => new ArrayBuffer(0),
    });
    expect(eightBit.backend).toBe("webcodecs");
    session.dispose();
  });

  it("瞬态 timeout 降级保留 45s 冷却回切 WebCodecs 快路径行为", async () => {
    let nowMs = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    stubDesktopWindow();
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({ supported: true, config })),
    });
    vi.spyOn(DecodeWorker, "create").mockResolvedValue({
      width: 1920,
      height: 1080,
      hardware: "prefer-hardware",
      hdr: false,
      hasBFrames: false,
      decode: vi.fn(),
      queryResidency: vi.fn(async () => null),
      terminate: vi.fn(),
    } as never);

    const session = await PreviewSession.create(
      document.createElement("div"),
      makeIr({ hdr: false, codec_string: "hvc1.1.6.L120.B0", geometry: { width: 1920, height: 1080, sar: 1 } }),
      new Map([["asset_hevc", "aivideo://media/original"]]),
      undefined,
      undefined,
      null,
      "balanced",
      "proj_1",
    );
    const internals = session as unknown as SessionInternals;
    const rig = internals.rigs.get("in_hevc")!;

    expect(await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"))).toBe(false);
    expect(await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"))).toBe(true);
    expect(rig.preferFfmpeg).toBe(true);
    expect(rig.ffmpegLocked).toBeFalsy();

    nowMs += 10_000;
    expect(await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"))).toBe(false);

    nowMs += 50_000;
    expect(await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"))).toBe(true);
    expect(rig.preferFfmpeg).toBe(false);
    expect(rig.worker?.backend).toBe("webcodecs");
    session.dispose();
  });

  it("能力探测首建即选 ffmpeg 时直接锁定，超过冷却期不强制回切 WebCodecs", async () => {
    let nowMs = 2_000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    stubDesktopWindow();
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({
        supported: config.codec !== "hvc1.2.4.L150.B0",
        config,
      })),
    });

    const session = await PreviewSession.create(
      document.createElement("div"),
      makeIr(),
      new Map([["asset_hevc", "aivideo://media/original"]]),
      undefined,
      undefined,
      null,
      "balanced",
      "proj_1",
    );
    const internals = session as unknown as SessionInternals;
    const rig = internals.rigs.get("in_hevc")!;
    expect(rig.worker?.backend).toBe("ffmpeg");
    expect(rig.preferFfmpeg).toBe(true);
    expect(rig.ffmpegLocked).toBe(true);

    nowMs += 60_000;
    const flipBack = await internals.maybeFallBackToFfmpeg(rig, new Error("decode timeout"));
    expect(flipBack).toBe(false);
    expect(rig.worker?.backend).toBe("ffmpeg");
    session.dispose();
  });

  it("纹理池驱逐 recreateDecoder 重建时保持 preferBackend='ffmpeg'", async () => {
    stubDesktopWindow();
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({
        supported: config.codec !== "hvc1.2.4.L150.B0",
        config,
      })),
    });

    const session = await PreviewSession.create(
      document.createElement("div"),
      makeIr(),
      new Map([["asset_hevc", "aivideo://media/original"]]),
      undefined,
      undefined,
      null,
      "balanced",
      "proj_1",
    );
    const internals = session as unknown as SessionInternals;
    const rig = internals.rigs.get("in_hevc")!;
    const createSpy = vi.spyOn(internals.decoderFactory!, "create");

    await internals.recreateDecoder(rig);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ preferBackend: "ffmpeg" }),
      expect.anything(),
    );
    expect(rig.worker?.backend).toBe("ffmpeg");
    session.dispose();
  });

  it("代理就绪后新会话解除原片锁定，传入 codec='auto' 并走 WebCodecs 流畅播放", async () => {
    stubDesktopWindow();
    vi.stubGlobal("VideoDecoder", {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({
        supported: config.codec !== "hvc1.2.4.L150.B0",
        config,
      })),
    });
    const decodeCreateSpy = vi.spyOn(DecodeWorker, "create").mockResolvedValue({
      width: 720,
      height: 1280,
      hardware: "prefer-hardware",
      hdr: false,
      hasBFrames: false,
      decode: vi.fn(),
      queryResidency: vi.fn(async () => null),
      terminate: vi.fn(),
    } as never);
    const resolver = {
      resolve: vi.fn(async () => ({
        url: "aivideo://media/proxy",
        isProxy: true,
        description: {
          coded_width: 720,
          coded_height: 1280,
          display_width: 720,
          display_height: 1280,
          rotation: 0,
        },
      })),
    };

    const session = await PreviewSession.create(
      document.createElement("div"),
      makeIr(),
      new Map([["asset_hevc", "aivideo://media/original"]]),
      undefined,
      undefined,
      resolver as never,
      "balanced",
      "proj_1",
    );
    const internals = session as unknown as SessionInternals;
    const rig = internals.rigs.get("in_hevc")!;
    expect(decodeCreateSpy).toHaveBeenCalledWith(
      "aivideo://media/proxy",
      undefined,
      expect.any(Function),
      expect.any(Number),
    );
    expect(rig.decoderRetry?.codec).toBe("auto");
    expect(rig.preferFfmpeg).toBeFalsy();
    expect(rig.ffmpegLocked).toBeFalsy();
    expect(session.metrics().hdr_media).toBe(false);
    expect(session.metrics().decode_backend).toBe("webcodecs");
    session.dispose();
  });
});
