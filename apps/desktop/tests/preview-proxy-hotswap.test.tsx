import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreviewSourceResolver } from "../src/app/preview/source-resolver.js";
import { SyntheticPreview } from "../src/app/preview/SyntheticPreview.js";
import { fixturePreviewIrPresentation } from "./fixtures/preview-ir.js";
import { ScriptedWorker, stubOffscreenCanvas } from "./fixtures/preview-worker-stubs.js";

class HotSwapWorker extends ScriptedWorker {
  constructor() {
    super("ready");
  }
  override postMessage(message: any) {
    super.postMessage(message);
    if (message.type === "registerInput") {
      queueMicrotask(() => this.reply({ type: "inputRegistered", seq: message.seq, textureBytes: 0 }));
    } else if (message.type === "releaseInput") {
      queueMicrotask(() => this.reply({ type: "inputReleased", seq: message.seq, textureBytes: 0 }));
    }
  }
}

describe("Phase 3: 单 InputRig 代理就地热切换", () => {
  beforeEach(() => {
    ScriptedWorker.instances = [];
    vi.stubEnv("VITE_AIVS_PREVIEW_IR_V2", "0");
    vi.stubGlobal("Worker", HotSwapWorker);
    stubOffscreenCanvas();
    window.desktop = {
      getPreviewIr: vi.fn().mockResolvedValue(fixturePreviewIrPresentation()),
      captionFontUrl: vi.fn().mockResolvedValue("https://fonts.test/caption.woff2"),
      captionFontUrls: vi.fn().mockResolvedValue([]),
      decodeCapability: vi.fn().mockResolvedValue({ decoders: { avc: true }, probed_at: "", ffmpeg_fingerprint: "" }),
      assetMediaTicket: vi.fn().mockResolvedValue({ media_url: "aivideo://media/original" }),
    } as never;
    globalThis.fetch = vi.fn(async () => new Response(new ArrayBuffer(8), { status: 200 })) as never;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as { desktop?: unknown }).desktop;
  });

  it("proxyEpoch 递增且存在 sourceResolver 时仅热换单路解码器并更新合成器输入，不重建合成器 Worker", async () => {
    let proxyReady = false;
    const resolver = new PreviewSourceResolver({
      getPreviewSource: vi.fn(async () => (proxyReady
        ? {
            project_id: "project_1",
            asset_id: "asset_video",
            mode: "proxy",
            profile_id: "preview_720p_cfr30",
            status: "ready",
            cache_key: "cache_proxy_1",
            coded_width: 720,
            coded_height: 1280,
          }
        : {
            project_id: "project_1",
            asset_id: "asset_video",
            mode: "original",
            profile_id: "preview_720p_cfr30",
            status: "pending",
            cache_key: null,
          }) as never),
      previewSourceMediaUrl: vi.fn(async () => ({
        media_url: "aivideo://media/proxy_720p",
        cache_key: "cache_proxy_1",
        expires_at: "2099-01-01T00:00:00Z",
      }) as never),
    }, "project_1");

    const props = {
      projectId: "project_1",
      revisionId: "revision_1",
      outputRatio: "916",
      mediaUrls: new Map([["asset_video", "aivideo://media/original"]]),
      playing: false,
      playheadUs: 0,
      onTimeUs: vi.fn(),
      onFallback: vi.fn(),
      sourceResolver: resolver,
      proxyEpoch: 0,
    };

    const { rerender } = render(<SyntheticPreview {...props} />);
    await waitFor(() => expect(ScriptedWorker.instances.length).toBe(2));

    const isCompositor = (w: ScriptedWorker) =>
      w.messages.some(m => m.type === "init" && "ringDepth" in m);
    const initialCompositor = ScriptedWorker.instances.find(isCompositor)!;
    const initialDecoder = ScriptedWorker.instances.find(w => !isCompositor(w))!;
    expect(initialCompositor).toBeTruthy();
    expect(initialDecoder).toBeTruthy();

    // 模拟代理转码完成：清除缓存并递增 proxyEpoch
    proxyReady = true;
    resolver.invalidate("asset_video");
    rerender(<SyntheticPreview {...props} proxyEpoch={1} />);

    // 仅新建 1 个代理 decode worker（总数 2 → 3），合成器 worker 零销毁、零重建
    await waitFor(() => expect(ScriptedWorker.instances.length).toBe(3));
    expect(initialCompositor.terminated).toBe(false);
    expect(ScriptedWorker.instances.filter(isCompositor).length).toBe(1);
    expect(initialDecoder.terminated).toBe(true);

    // 合成器收到针对 in_1 的 registerInput：代次递增 + 代理尺寸 + texSwap=false
    const registerMsg = initialCompositor.messages.find(
      m => m.type === "registerInput" && m.inputId === "in_1",
    );
    expect(registerMsg).toMatchObject({
      type: "registerInput",
      inputId: "in_1",
      generation: 2,
      geometry: { width: 720, height: 1280 },
      texSwap: false,
    });
    expect(props.onFallback).not.toHaveBeenCalled();
  });
});
