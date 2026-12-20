import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, Project, TimelineClip, TimelineDocument } from "@aivideo/contracts";
import { usePreviewPlayback, type UsePreviewPlaybackParams } from "../src/app/hooks/usePreviewPlayback.js";
import { buildDesktopApi } from "./fixtures/desktop-api-factory.js";

function params(projectId = "project-1", jobs: Job[] = []): UsePreviewPlaybackParams {
  const now = "2026-11-26T00:00:00.000Z";
  const project: Project = {
    project_id: projectId as Project["project_id"], name: "预览测试", status: "active",
    canvas: { width: 1920, height: 1080, fps_num: 30, fps_den: 1 }, root_dir_name: "Test",
    current_timeline_revision_id: "rev", created_at: now, updated_at: now, last_opened_at: now,
  };
  const track = { locked: false, hidden: false, muted: false, solo: false };
  const clip = {
    order_index: 0, source_start_us: 1_000_000, source_end_us: 9_000_000,
    timeline_start_us: 0, timeline_end_us: 4_000_000, speed_milli: 2000,
    layout: "fit", audio: { enabled: true, gain_db: 0, fade_in_us: 1_000_000 },
  };
  const clips = [
    { ...clip, track_id: "V1", asset_kind: "video", clip_id: "v", asset_id: "video" },
    { ...clip, track_id: "A1", asset_kind: "audio", clip_id: "a", asset_id: "audio",
      audio: { enabled: true, gain_db: 0, fade_out_us: 2_000_000 } },
  ] as TimelineClip[];
  const working: TimelineDocument = {
    schema_version: 1, project_id: project.project_id, clips, captions: [],
    canvas: { ...project.canvas, background_color: "#000000" },
    provenance: { created_by: "user", source_transcript_ids: [] },
    tracks: [{ ...track, id: "V1", kind: "video" }, { ...track, id: "A1", kind: "audio" }],
  };
  return {
    project, jobs, timeline: undefined,
    working, assets: [], sortedClips: clips, trackById: new Map(), timelineEndUs: 4_000_000,
    isClipAudible: () => true, selectedCaption: undefined, setExportPlayback: vi.fn(),
    loadProjectData: vi.fn(), showNotice: vi.fn(),
  };
}

beforeEach(() => {
  window.desktop = buildDesktopApi();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("交互预览音量", () => {
  it("跳转时 V1 与 A1 独立计算包络，素材箱与权威播放保留主音量", () => {
    const { result } = renderHook(usePreviewPlayback, { initialProps: params() });
    const video = document.createElement("video");
    const audio = document.createElement("audio");
    result.current.videoRef.current = video;
    result.current.audioRef.current = audio;
    act(() => result.current.setPreviewMode("interactive"));
    expect(video.volume).toBe(0);
    expect(audio.volume).toBeCloseTo(0.8);
    act(() => result.current.setPlayhead(500_000));
    expect(video.volume).toBeCloseTo(0.4);
    act(() => result.current.setPlayhead(3_500_000));
    expect(video.volume).toBeCloseTo(0.8);
    expect(audio.volume).toBeCloseTo(0.2);
    act(() => result.current.setVolume(40));
    expect(audio.volume).toBeCloseTo(0.1);
    act(() => result.current.setLibraryPreviewId("video"));
    expect(audio.volume).toBeCloseTo(0.4);
    act(() => { result.current.setPlayhead(0); result.current.setLibraryPreviewId(null); });
    expect(video.volume).toBe(0);
    act(() => result.current.setPreviewMode("authoritative"));
    expect(video.volume).toBeCloseTo(0.4);
  });

  it("A1 同步时不重复 seek，偏离一帧或暂停时按源入点和片段速度校准", () => {
    const { result } = renderHook(usePreviewPlayback, { initialProps: params() });
    const audio = document.createElement("audio");
    Object.defineProperty(audio, "paused", { value: false });
    result.current.audioRef.current = audio;
    act(() => { result.current.setPreviewMode("interactive"); result.current.setPlaying(true); });
    expect(audio.currentTime).toBe(1);
    audio.currentTime = 1.19;
    act(() => result.current.setPlayhead(100_000));
    expect(audio.currentTime).toBe(1.19);
    act(() => result.current.setPlayhead(500_000));
    expect(audio.currentTime).toBe(2);
    audio.currentTime = 1.99;
    act(() => result.current.setPlaying(false));
    expect(audio.currentTime).toBe(2);
  });

  it("逐帧以源入点和片段变速还原段内时间，暂停时回收回调", () => {
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
    const { result } = renderHook(usePreviewPlayback, { initialProps: params() });
    const video = document.createElement("video");
    Object.defineProperty(video, "paused", { value: false });
    result.current.videoRef.current = video;
    act(() => { result.current.setPreviewMode("interactive"); result.current.setPlaying(true); });
    video.currentTime = 1.5;
    const callbacks = [...frames.values()];
    frames.clear();
    for (const fn of callbacks) fn(0);
    expect(video.volume).toBeCloseTo(0.2);
    act(() => result.current.setPlaying(false));
    expect(frames.size).toBe(0);
  });
});

describe("全源代理就绪", () => {
  const job: Job = {
    kind: "proxy", job_id: "j" as Job["job_id"], asset_id: "video" as Job["asset_id"],
    project_id: "project-1" as Job["project_id"], input: { cache_key: "key" },
    status: "succeeded", stage: "completed", progress: 1, attempt: 1,
    input_fingerprint: null, model_id: null, model_revision: null, error: null,
    created_at: "2026-11-26", updated_at: "2026-11-26", started_at: null, finished_at: null,
  };

  it("接管早前会话的代理任务，忽略外项目、旧样片及重复轮询", () => {
    const { result, rerender } = renderHook(usePreviewPlayback, { initialProps: params() });
    const invalidate = vi.spyOn(result.current.previewSourceResolver!, "invalidate");
    rerender(params("project-1", [{ ...job, input: {} }, { ...job, project_id: null }]));
    expect(invalidate).not.toHaveBeenCalled();
    rerender(params("project-1", [{ ...job, status: "running" }]));
    expect(invalidate).not.toHaveBeenCalled();
    rerender(params("project-1", [job]));
    rerender(params("project-1", [job]));
    expect(invalidate).toHaveBeenCalledExactlyOnceWith("video");
    expect(result.current.proxyReadyEpoch).toBe(1);
  });

  it("登记和重新解析共用指定档位，其他档位不会触发重建", async () => {
    const { result, rerender } = renderHook(usePreviewPlayback, { initialProps: params() });
    await act(async () => { await Promise.resolve(); });
    act(() => result.current.setPlaybackSettings({ auto: true, quality: "540" }));
    window.desktop.createPreviewSourceJob = vi.fn().mockResolvedValue({ status: "queued" });
    window.desktop.getPreviewSource = vi.fn().mockResolvedValue({ status: "pending" });
    act(() => result.current.requestProxyJob("video"));
    await result.current.previewSourceResolver!.resolve("video", "original");
    for (const fn of [window.desktop.createPreviewSourceJob, window.desktop.getPreviewSource]) {
      expect(fn).toHaveBeenCalledWith(expect.objectContaining({ profile_id: "preview-540-v1" }));
    }
    rerender(params("project-1", [{
      ...job, input: { cache_key: "other", profile_id: "preview-720-v1" },
    }]));
    expect(result.current.proxyReadyEpoch).toBe(0);
  });

  it("已有缓存直接 ready 时无需轮询，迟到的旧项目结果不得重建新项目", async () => {
    const ready = { status: "ready", job_id: null, cache_key: "key" } as const;
    window.desktop.createPreviewSourceJob = vi.fn().mockResolvedValue(ready);
    const { result, rerender } = renderHook(usePreviewPlayback, { initialProps: params() });
    act(() => result.current.requestProxyJob("video"));
    await waitFor(() => expect(result.current.proxyReadyEpoch).toBe(1));
    act(() => result.current.requestProxyJob("another"));
    rerender(params("project-2"));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.proxyReadyEpoch).toBe(1);
    act(() => result.current.requestProxyJob("video"));
    await waitFor(() => expect(result.current.proxyReadyEpoch).toBe(2));
  });
});
