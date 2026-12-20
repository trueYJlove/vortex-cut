import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewSession } from "../src/app/preview/preview-session.js";
import type { Ir } from "../src/app/preview/ir.js";
import { AudioStreamLoader } from "../src/app/preview/audio-stream.js";
import type { PcmChunkCache } from "../src/app/preview/pcm-chunk-cache.js";
import { installWorkers, ScriptedWorker, stubOffscreenCanvas } from "./fixtures/preview-worker-stubs.js";

function streamUsageIr(input: Partial<Ir["inputs"][number]>, visualConsumer: boolean): Ir {
  const visualLayer = {
    clip_id: "clip_visual",
    input_id: "in_shared",
    src_n: 0,
    src_t_us: 0,
    box: { x: 0, y: 0, w: 1920, h: 1080 },
    rotation_deg: 0,
    alpha: 1,
  };
  const visualSegment = {
    clip_id: "clip_visual",
    track_id: "V1",
    input_id: "in_shared",
    source_start_us: 0,
    source_end_us: 1_000_000,
    timeline_start_us: 0,
    timeline_end_us: 1_000_000,
    layout: "fit",
    speed_milli: 1000,
  };
  const audioSegment = {
    clip_id: "clip_audio",
    track_id: "A1",
    input_id: "in_shared",
    source_start_us: 0,
    source_end_us: 1_000_000,
    timeline_start_us: 0,
    timeline_end_us: 1_000_000,
    layout: "fit",
    speed_milli: 1000,
  };
  return {
    schema: "preview-ir-v1",
    projector_version: "test-stream-usage",
    canvas: { width: 1920, height: 1080, fps: 30, duration_frames: 30, duration_us: 1_000_000, background: "#000000" },
    inputs: [{
      input_id: "in_shared",
      asset_id: "asset_shared",
      asset_kind: "video",
      duration_us: 1_000_000,
      has_audio: true,
      video_required: visualConsumer,
      audio_required: input.audio_required ?? true,
      geometry: { width: 1920, height: 1080, sar: 1 },
      ...input,
    }],
    segments: visualConsumer ? [visualSegment, audioSegment] : [audioSegment],
    captions: [],
    caption_styles: {},
    transition_windows: [],
    known_approximations: [],
    frames: [{
      n: 0,
      t_us: 0,
      main: visualConsumer ? {
        kind: "segment",
        clip_id: "clip_visual",
        input_id: "in_shared",
        src_n: 0,
        src_t_us: 0,
        content: { x: 0, y: 0, w: 1920, h: 1080 },
        shift: { dx: 0, dy: 0 },
        alpha: 1,
      } : { kind: "black" },
      layers: visualConsumer ? [visualLayer] : [],
      overlays: [],
      captions: [],
    }],
  };
}

const TICKET = "aivideo://media/original";
const PROXY = "aivideo://media/proxy";

function respondWithDecoderCounters(worker: ScriptedWorker, submitted: number, outputs: number): void {
  const original = worker.postMessage.bind(worker);
  worker.postMessage = (message: any) => {
    if (message.type !== "stats") return original(message);
    worker.messages.push(message);
    queueMicrotask(() => worker.reply({
      type: "done",
      id: null,
      note: JSON.stringify({ residency: {
        decoded: outputs,
        decode_submissions: submitted,
        output_callbacks: outputs,
        posted: outputs,
        cached: 0,
        closed: 0,
        live: 0,
        cacheBytes: 0,
        cacheSize: 0,
      } }),
    }));
  };
}

describe("preview stream usage", () => {
  beforeEach(() => {
    ScriptedWorker.instances = [];
    installWorkers();
    stubOffscreenCanvas();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("audio-only silent video skips source lookup, compositor input, and decoder rig", async () => {
    const ir = streamUsageIr({ has_audio: false, audio_required: false, video_required: false, hdr: true, geometry: { width: 0, height: 0, sar: 1 } }, false);
    const resolver = { resolve: vi.fn() };
    const session = await PreviewSession.create(
      document.createElement("div"), ir, new Map(), undefined, undefined, resolver as never, "balanced",
    );

    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(ScriptedWorker.instances).toHaveLength(1); // compositor only
    const compositorInit = ScriptedWorker.instances[0]!.messages.find(message => message.type === "init");
    expect(compositorInit.inputs).toEqual([]);
    expect(session.metrics().hdr_media).toBe(false);
    expect((session as unknown as { rigs: Map<string, unknown> }).rigs.has("in_shared")).toBe(false);
    await expect(session.decodeUsageCounters()).resolves.toEqual([expect.objectContaining({
      input_id: "in_shared",
      video_required: false,
      audio_required: false,
      has_audio: false,
      video_rig_created: false,
      source_resolve_requests: 0,
      proxy_resolutions: 0,
      decode_requests: 0,
      webcodecs_decode_submissions: 0,
      webcodecs_output_callbacks: 0,
    })]);
    session.dispose();
  });

  it("dual-use video resolves a proxy only for picture and retains the original audio ticket", async () => {
    const ir = streamUsageIr({ video_required: true, audio_required: true, has_audio: true }, true);
    const resolver = {
      resolve: vi.fn().mockResolvedValue({
        url: PROXY,
        isProxy: true,
        description: { coded_width: 640, coded_height: 360 },
      }),
    };
    const session = await PreviewSession.create(
      document.createElement("div"), ir, new Map([["asset_shared", TICKET]]), undefined, undefined, resolver as never, "balanced",
    );

    expect(resolver.resolve).toHaveBeenCalledWith("asset_shared", TICKET);
    expect((session as unknown as { tickets: Map<string, string> }).tickets.get("asset_shared")).toBe(TICKET);
    expect(ScriptedWorker.instances).toHaveLength(2);
    const compositorInit = ScriptedWorker.instances[0]!.messages.find(message => message.type === "init");
    expect(compositorInit.inputs).toEqual([expect.objectContaining({ inputId: "in_shared", sourceWidth: 640, height: 360 })]);
    const decoderWorker = ScriptedWorker.instances[1]!;
    expect(decoderWorker.messages.find(message => message.type === "init")?.url).toBe(PROXY);
    respondWithDecoderCounters(decoderWorker, 17, 13);

    await expect(session.decodeUsageCounters()).resolves.toEqual([expect.objectContaining({
      input_id: "in_shared",
      video_required: true,
      audio_required: true,
      has_audio: true,
      video_rig_created: true,
      source_resolve_requests: 1,
      proxy_resolutions: 1,
      webcodecs_decode_submissions: 17,
      webcodecs_output_callbacks: 13,
    })]);
    session.dispose();
  });

  it("counts requests and returned frames when the Core FFmpeg decoder is active", async () => {
    const session = await PreviewSession.create(
      document.createElement("div"),
      streamUsageIr({ video_required: true, audio_required: true, has_audio: true }, true),
      new Map([["asset_shared", TICKET]]),
    );
    const internals = session as unknown as {
      rigs: Map<string, { worker: { dispose(): void } | null }>;
      decodeInput: (rig: { worker: { dispose(): void } | null }, inputId: string, frameN: number) => Promise<unknown>;
    };
    const rig = internals.rigs.get("in_shared")!;
    rig.worker?.dispose();
    const ffmpegDecoder = {
      backend: "ffmpeg",
      decode: vi.fn().mockResolvedValue({ kind: "plane_payload", release: vi.fn() }),
      residency: vi.fn().mockResolvedValue(null),
      dispose: vi.fn(),
    };
    rig.worker = ffmpegDecoder;

    await internals.decodeInput(rig, "in_shared", 0);
    await expect(session.decodeUsageCounters()).resolves.toEqual([expect.objectContaining({
      input_id: "in_shared",
      ffmpeg_decode_requests: 1,
      ffmpeg_frames_returned: 1,
      webcodecs_decode_submissions: 0,
      webcodecs_output_callbacks: 0,
    })]);
    session.dispose();
  });

  it("long silent video-as-audio (>=30s) skips audio rig creation and PCM chunk streaming requests", async () => {
    const ensurePcmChunk = vi.fn();
    const pcmChunkMediaUrl = vi.fn();
    const fetchMock = vi.fn();
    class FakeAudioContext {
      sampleRate = 48_000;
      destination = {};
      currentTime = 0;
      audioWorklet = undefined;
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createAnalyser = vi.fn(() => ({ fftSize: 2048, connect: vi.fn(), disconnect: vi.fn() }));
      createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }));
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("fetch", fetchMock);
    const previousDesktop = (window as { desktop?: unknown }).desktop;
    Object.defineProperty(window, "desktop", {
      value: { ensurePcmChunk, pcmChunkMediaUrl },
      configurable: true,
    });

    try {
      const ir = streamUsageIr({
        asset_id: "asset_long_silent",
        duration_us: 60_000_000,
        has_audio: false,
        audio_required: false,
        video_required: false,
        geometry: { width: 0, height: 0, sar: 1 },
      }, false);
      const session = await PreviewSession.create(
        document.createElement("div"),
        ir,
        new Map(),
        new Map([["clip_audio", { enabled: true, gainDb: 0 }]]),
        undefined,
        undefined,
        "balanced",
        "project_1",
      );
      const internals = session as unknown as {
        audioRigs: Map<string, unknown>;
        syncAudio: (tUs: number) => void;
      };
      internals.syncAudio(500_000);
      expect(internals.audioRigs.size).toBe(0);
      expect(ensurePcmChunk).not.toHaveBeenCalled();
      expect(pcmChunkMediaUrl).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      session.dispose();
    } finally {
      if (previousDesktop === undefined) {
        delete (window as { desktop?: unknown }).desktop;
      } else {
        Object.defineProperty(window, "desktop", { value: previousDesktop, configurable: true });
      }
    }
  });

  it("4K/8K audio-only video with audio keeps original ticket and incurs zero video resolve/rig/decode", async () => {
    const ir = streamUsageIr({
      asset_id: "asset_8k_audio_only",
      duration_us: 10_000_000,
      has_audio: true,
      audio_required: true,
      video_required: false,
      geometry: { width: 0, height: 0, sar: 1 },
    }, false);
    const resolver = { resolve: vi.fn() };
    const session = await PreviewSession.create(
      document.createElement("div"),
      ir,
      new Map([["asset_8k_audio_only", TICKET]]),
      new Map([["clip_audio", { enabled: true, gainDb: 0 }]]),
      undefined,
      resolver as never,
      "balanced",
    );
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(ScriptedWorker.instances).toHaveLength(1); // compositor only, no decode worker
    expect((session as unknown as { tickets: Map<string, string> }).tickets.get("asset_8k_audio_only")).toBe(TICKET);
    await expect(session.decodeUsageCounters()).resolves.toEqual([expect.objectContaining({
      input_id: "in_shared",
      asset_id: "asset_8k_audio_only",
      video_required: false,
      audio_required: true,
      has_audio: true,
      video_rig_created: false,
      source_resolve_requests: 0,
      proxy_resolutions: 0,
      decode_requests: 0,
      webcodecs_decode_submissions: 0,
      webcodecs_output_callbacks: 0,
    })]);
    session.dispose();
  });

  it("removing visual consumer from dual-use asset drops video counters back to zero on rebuild", async () => {
    const resolver = {
      resolve: vi.fn().mockResolvedValue({
        url: PROXY,
        isProxy: true,
        description: { coded_width: 640, coded_height: 360 },
      }),
    };
    const dualIr = streamUsageIr({ video_required: true, audio_required: true, has_audio: true }, true);
    const session = await PreviewSession.create(
      document.createElement("div"), dualIr, new Map([["asset_shared", TICKET]]), undefined, undefined, resolver as never, "balanced",
    );
    const dualCounters = await session.decodeUsageCounters();
    expect(dualCounters[0]).toMatchObject({ video_required: true, video_rig_created: true, proxy_resolutions: 1 });

    const audioOnlyIr = streamUsageIr({ video_required: false, audio_required: true, has_audio: true, geometry: { width: 0, height: 0, sar: 1 } }, false);
    // Input capabilities shrank: replaceIr must reject so caller rebuilds without a visual rig.
    expect(session.replaceIr(audioOnlyIr)).toBe(false);
    session.dispose();

    resolver.resolve.mockClear();
    const rebuilt = await PreviewSession.create(
      document.createElement("div"), audioOnlyIr, new Map([["asset_shared", TICKET]]), undefined, undefined, resolver as never, "balanced",
    );
    expect(resolver.resolve).not.toHaveBeenCalled();
    await expect(rebuilt.decodeUsageCounters()).resolves.toEqual([expect.objectContaining({
      video_required: false,
      video_rig_created: false,
      source_resolve_requests: 0,
      proxy_resolutions: 0,
      decode_requests: 0,
      webcodecs_decode_submissions: 0,
      webcodecs_output_callbacks: 0,
    })]);
    rebuilt.dispose();
  });

  it("streaming reseek invalidates old PCM generation and releases worklet chunks after the retained window", () => {
    const cache = {
      chunkFor: vi.fn().mockResolvedValue(null),
      invalidateGeneration: vi.fn(),
      unpin: vi.fn(),
      readyChunk: vi.fn().mockReturnValue({ validSamples: 96_000, pcm: new Float32Array(192_000), totalBytes: 768_000 }),
      pin: vi.fn(),
      dispose: vi.fn(),
    } as unknown as PcmChunkCache;
    const loader = new AudioStreamLoader(cache, "project_1", 48_000);
    const pendingChunk = loader.requestChunk("asset_audio", 0);
    void pendingChunk;

    expect(loader.reseek()).toBe(1);
    expect(cache.invalidateGeneration).toHaveBeenCalledWith("asset_audio", 0);

    vi.spyOn(loader, "drive").mockReturnValue([]);
    const port = { postMessage: vi.fn() };
    const rig = {
      worklet: { port }, streaming: true, startedAt: 0, startOffset: 0, speed: 1,
      streamGeneration: 1, streamFed: new Set([0, 96_000]), streamReleaseSample: 0,
    };
    const SessionCtor = PreviewSession as unknown as new (ir: Ir) => PreviewSession;
    const session = new SessionCtor(streamUsageIr({ has_audio: true, audio_required: true }, false));
    const internals = session as unknown as {
      audioCtx: { currentTime: number; sampleRate: number; close(): Promise<void> };
      streamLoader: AudioStreamLoader;
      pcmChunkCache: PcmChunkCache;
      feedStreamingChunks(rig: {
        worklet: { port: { postMessage(message: unknown): void } };
        streaming: boolean; startedAt: number; startOffset: number; speed: number;
        streamGeneration: number; streamFed: Set<number>; streamReleaseSample: number;
      }, assetId: string): void;
    };
    internals.audioCtx = { currentTime: 5, sampleRate: 48_000, close: vi.fn().mockResolvedValue(undefined) };
    internals.streamLoader = loader;
    internals.pcmChunkCache = cache;
    internals.feedStreamingChunks(rig, "asset_audio");

    expect(port.postMessage).toHaveBeenCalledWith({ type: "release-before", sample: 240_000 });
    expect(cache.unpin).toHaveBeenCalledWith("asset_audio", 1, 0);
    expect(rig.streamFed.has(0)).toBe(false);
    expect(rig.streamFed.has(96_000)).toBe(true);
    session.dispose();
  });

  it("replaceIr 删除音频 clip 时释放它持有的缓存引用", () => {
    const ir = streamUsageIr({ has_audio: true, audio_required: true }, false);
    const SessionCtor = PreviewSession as unknown as new (ir: Ir) => PreviewSession;
    const session = new SessionCtor(ir);
    const release = vi.fn();
    const rig = {
      source: null, workletActive: false, worklet: null,
      gateKey: "", startedAt: 0, startOffset: 0, speed: 1,
    };
    const internals = session as unknown as {
      audioCtx: { sampleRate: number; close(): Promise<void> };
      audioCache: { release(key: string, clipId: string): void; dispose(): void };
      audioCacheBindingGeneration: number;
      audioRigs: Map<string, typeof rig>;
    };
    internals.audioCtx = { sampleRate: 48_000, close: vi.fn().mockResolvedValue(undefined) };
    internals.audioCache = { release, dispose: vi.fn() };
    internals.audioCacheBindingGeneration = 3;
    internals.audioRigs.set("clip_audio", rig);

    expect(session.replaceIr({ ...ir, segments: [] })).toBe(true);
    expect(release).toHaveBeenCalledWith("asset_shared|3|48000", "clip_audio");
    session.dispose();
  });
});
