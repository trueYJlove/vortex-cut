import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, TimelineCaption, TimelineClip, TimelineDocument, TimelineState } from "@aivideo/contracts";
import { createPlayheadStore } from "../src/app/timeline/playhead-store.js";
import {
  allCommandDefinitions,
  commandRegistryMap,
  createEditorCommandDispatcher,
  editorCommands,
  isPlainJsonSerializable,
  listMcpToolDescriptors,
  mcpCandidateCommands,
  type ClipboardClipSnapshot,
  type CommandRuntimeContext,
} from "../src/app/editorCommands.js";

const now = "2026-11-26T00:00:00.000Z";

function makeProject(id = "project_1"): Project {
  return {
    project_id: id as Project["project_id"],
    name: "测试项目",
    status: "active",
    canvas: { width: 1080, height: 1920, fps_num: 30, fps_den: 1 },
    root_dir_name: "Demo",
    current_timeline_revision_id: "rev_1",
    created_at: now,
    updated_at: now,
    last_opened_at: now,
  };
}

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: "clip_1" as TimelineClip["clip_id"],
    track_id: "V1",
    order_index: 0,
    asset_id: "asset_video" as TimelineClip["asset_id"],
    asset_kind: "video",
    source_start_us: 0,
    source_end_us: 6_000_000,
    timeline_start_us: 0,
    timeline_end_us: 6_000_000,
    layout: "fit",
    audio: { enabled: true, gain_db: 0 },
    ...overrides,
  };
}

function makeCaption(overrides: Partial<TimelineCaption> = {}): TimelineCaption {
  return {
    caption_id: "caption_1" as TimelineCaption["caption_id"],
    track_id: "C1",
    source_clip_id: null,
    start_us: 0,
    end_us: 2_000_000,
    text: "测试字幕",
    preset_id: "default-bottom",
    origin: "user",
    edited: true,
    source_segment_ids: [],
    ...overrides,
  };
}

function makeTimelineState(docOverrides: Partial<TimelineDocument> = {}, stateOverrides: Partial<TimelineState> = {}): TimelineState {
  const projectId = "project_1" as Project["project_id"];
  const doc: TimelineDocument = {
    schema_version: 1,
    project_id: projectId,
    canvas: { width: 1080, height: 1920, fps_num: 30, fps_den: 1, background_color: "#000000" },
    tracks: [
      { id: "C1", kind: "text", locked: false, hidden: false, muted: false, solo: false },
      { id: "V1", kind: "video", locked: false, hidden: false, muted: false, solo: false },
      { id: "A1", kind: "audio", locked: false, hidden: false, muted: false, solo: false },
    ],
    clips: [makeClip()],
    captions: [makeCaption()],
    provenance: { created_by: "user", source_transcript_ids: [] },
    ...docOverrides,
  };
  return {
    project_id: projectId,
    current_revision: {
      timeline_revision_id: "rev_1" as TimelineState["current_revision"]["timeline_revision_id"],
      project_id: projectId,
      parent_revision_id: null,
      document_sha256: "a".repeat(64),
      summary: "初始状态",
      created_by: "user",
      created_at: now,
      schema_version: 1,
      document: doc,
    },
    draft: null,
    can_undo: true,
    can_redo: true,
    current_preview: null,
    active_transitions: [],
    ...stateOverrides,
  };
}

function makeContext(overrides: Partial<CommandRuntimeContext> = {}): CommandRuntimeContext {
  const timeline = overrides.timeline ?? makeTimelineState();
  const working = overrides.working ?? timeline?.current_revision.document;
  const playheadStore = overrides.playheadStore ?? (() => {
    const store = createPlayheadStore();
    store.set(2_000_000);
    return store;
  })();
  const trackById = overrides.trackById ?? new Map((working?.tracks ?? []).map(t => [t.id, t]));
  const project = "project" in overrides ? overrides.project : makeProject();
  return {
    project,
    isCurrentProject: id => project?.project_id === id,
    timeline,
    working,
    selectedClips: working?.clips.slice(0, 1) ?? [],
    selectedCaption: undefined,
    trackById,
    visualClips: working?.clips ?? [],
    previewAssetMediaUrl: "aivideo://media/test",
    playhead: playheadStore.get(),
    playheadStore,
    clipboardClips: [],
    setClipboardClips: vi.fn(),
    restoreTimelineDraft: vi.fn(() => true),
    areClipboardAssetsInsertable: () => true,
    undoRedoInFlightRef: { current: false },
    acceptState: vi.fn(),
    clearPendingDraft: vi.fn(),
    setSaveState: vi.fn(),
    handleConflict: vi.fn().mockResolvedValue(undefined),
    showNotice: vi.fn(),
    togglePlayback: vi.fn(),
    exitLibraryPreview: vi.fn(),
    seekFromUser: vi.fn(),
    seekWhileScrubbing: vi.fn(),
    renderDisabledReason: undefined,
    generatePreview: vi.fn().mockResolvedValue({
      ok: true,
      command: "preview.generate",
      data: { reused: false, previewId: "prev_1", jobId: "job_prev_1" },
    }),
    createExport: vi.fn().mockResolvedValue({
      ok: true,
      command: "export.create",
      data: { jobId: "job_exp_1", exportRecordId: "exp_1" },
    }),
    createExportBatch: vi.fn().mockResolvedValue({
      ok: true,
      command: "export.createBatch",
      data: { batch: { export_batch_id: "batch_1" }, jobs: [] },
    }),
    openRenderPanel: vi.fn(),
    openAi: vi.fn().mockResolvedValue(undefined),
    openPatch: vi.fn().mockResolvedValue(undefined),
    openProjectManager: vi.fn(),
    refreshProjects: vi.fn().mockResolvedValue(undefined),
    resetLayout: vi.fn(),
    openShortcuts: vi.fn(),
    openTimelineLoudness: vi.fn(),
    openRevisionCompare: vi.fn().mockResolvedValue(undefined),
    openShotRequirements: vi.fn(),
    openGeneration: vi.fn(),
    openImageGeneration: vi.fn(),
    openCommandSearch: vi.fn(),
    ...overrides,
  };
}

describe("Editor Command Layer", () => {
  beforeEach(() => {
    window.localStorage.clear();
    (window as unknown as { desktop: Record<string, unknown> }).desktop = {
      patchTimeline: vi.fn().mockResolvedValue(makeTimelineState({}, {
        current_revision: {
          ...makeTimelineState().current_revision,
          timeline_revision_id: "rev_2" as never,
        },
      })),
      createTimeline: vi.fn().mockResolvedValue(makeTimelineState()),
      undoTimeline: vi.fn().mockResolvedValue(makeTimelineState({}, {
        current_revision: {
          ...makeTimelineState().current_revision,
          timeline_revision_id: "rev_0" as never,
        },
      })),
      redoTimeline: vi.fn().mockResolvedValue(makeTimelineState({}, {
        current_revision: {
          ...makeTimelineState().current_revision,
          timeline_revision_id: "rev_2" as never,
        },
      })),
      saveTimelineDraft: vi.fn().mockResolvedValue(undefined),
      deleteTimelineDraft: vi.fn().mockResolvedValue(undefined),
      applyTimelinePatchProposal: vi.fn().mockResolvedValue(makeTimelineState()),
    };
  });

  it("全片统一响度只打开规划面板，需要当前项目的正式时间线", async () => {
    const ctx = makeContext({ selectedClips: [] });
    const dispatcher = createEditorCommandDispatcher(() => ctx);
    expect(await dispatcher.dispatch("tools.loudness")).toEqual({
      ok: true, command: "tools.loudness", data: { triggered: true },
    });
    expect(ctx.openTimelineLoudness).toHaveBeenCalledOnce();
    expect(window.desktop.patchTimeline).not.toHaveBeenCalled();
    ctx.working = { ...ctx.working! };
    expect(dispatcher.disabledReason("tools.loudness")).toContain("草稿");
    ctx.timeline = undefined;
    expect((await dispatcher.dispatch("tools.loudness")).ok).toBe(false);
    expect(ctx.openTimelineLoudness).toHaveBeenCalledOnce();
    const empty = makeContext({ timeline: makeTimelineState({ clips: [] }) });
    expect(createEditorCommandDispatcher(() => empty).disabledReason("tools.loudness")).toContain("片段");
  });

  it("exposes unique IDs, valid JSON schemas, and MCP tool descriptors", () => {
    const ids = allCommandDefinitions.map(cmd => cmd.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const cmd of allCommandDefinitions) {
      expect(commandRegistryMap.get(cmd.id)).toBe(cmd);
      expect(cmd.inputSchema.type).toBe("object");
      expect(cmd.description.trim().length).toBeGreaterThan(0);
    }

    const mcpTools = listMcpToolDescriptors();
    expect(mcpTools.length).toBe(mcpCandidateCommands.length);
    expect(mcpTools.map(tool => tool.commandId)).toEqual(
      expect.arrayContaining([
        "timeline.patch",
        "timeline.create",
        "timeline.undo",
        "timeline.redo",
        "timeline.split",
        "timeline.copy",
        "timeline.cut",
        "timeline.paste",
        "timeline.delete",
        "timeline.addCaption",
        "timeline.importCaptions",
        "playback.seek",
        "playback.stepFrames",
        "preview.generate",
        "export.create",
      ]),
    );
    for (const tool of mcpTools) {
      expect(tool.name).toMatch(/^vortex_[a-zA-Z0-9_]+$/);
      expect(tool.inputSchema.type).toBe("object");
    }

    // UI registry preserves compatibility with menu/command palette entries
    expect(editorCommands.length).toBeGreaterThanOrEqual(23);
  });

  it("rejects non-JSON-serializable payloads (DOM nodes, functions, Events, NaN)", async () => {
    const ctx = makeContext();
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    expect(isPlainJsonSerializable({ a: 1, b: [true, "x", null] })).toBe(true);
    expect(isPlainJsonSerializable({ fn: () => {} })).toBe(false);
    expect(isPlainJsonSerializable({ badNum: Number.NaN })).toBe(false);
    expect(isPlainJsonSerializable({ node: document.createElement("div") })).toBe(false);
    expect(isPlainJsonSerializable({ evt: new Event("click") })).toBe(false);

    const domRes = await dispatcher.dispatch("timeline.patch", {
      operations: [],
      summary: "bad",
      node: document.createElement("button"),
    } as unknown as Record<string, unknown>);
    expect(domRes).toEqual({
      ok: false,
      command: "timeline.patch",
      code: "INVALID_PAYLOAD",
      message: expect.any(String),
    });

    const fnRes = await dispatcher.dispatch("playback.seek", {
      timeUs: 1000,
      callback: () => {},
    } as unknown as Record<string, unknown>);
    expect(fnRes.ok).toBe(false);
    if (!fnRes.ok) expect(fnRes.code).toBe("INVALID_PAYLOAD");
  });

  it("handles timeline.patch success, conflict (409), and mid-flight project switch cancellation", async () => {
    const ctx = makeContext();
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    const okRes = await dispatcher.dispatch<{ revisionId: string; operationCount: number }>("timeline.patch", {
      operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      summary: "删除字幕",
    });
    expect(okRes).toEqual({
      ok: true,
      command: "timeline.patch",
      data: { revisionId: "rev_2", operationCount: 1 },
    });
    expect(ctx.clearPendingDraft).toHaveBeenCalledTimes(1);
    expect(ctx.acceptState).toHaveBeenCalledTimes(1);
    expect(ctx.setSaveState).toHaveBeenLastCalledWith("已保存");

    // Empty operations -> INVALID_PAYLOAD
    const invalidRes = await dispatcher.dispatch("timeline.patch", {
      operations: [],
      summary: "",
    });
    expect(invalidRes.ok).toBe(false);
    if (!invalidRes.ok) expect(invalidRes.code).toBe("INVALID_PAYLOAD");

    // Conflict handling
    (window.desktop.patchTimeline as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("409 TIMELINE_CONFLICT"));
    const conflictRes = await dispatcher.dispatch("timeline.patch", {
      operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      summary: "冲突操作",
    });
    expect(conflictRes.ok).toBe(false);
    if (!conflictRes.ok) {
      expect(conflictRes.code).toBe("CONFLICT");
      expect(conflictRes.retryable).toBe(true);
    }
    expect(ctx.handleConflict).toHaveBeenCalledTimes(1);

    // Same-turn timeline.create + timeline.patch before React re-renders ctx.timeline
    const staleCtx = makeContext({ timeline: undefined, working: undefined, selectedClips: [], visualClips: [] });
    const staleDispatcher = createEditorCommandDispatcher(() => staleCtx);
    const blockedNoBase = await staleDispatcher.dispatch("timeline.patch", {
      operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      summary: "无基线拒绝",
    });
    expect(blockedNoBase.ok).toBe(false);
    if (!blockedNoBase.ok) expect(blockedNoBase.code).toBe("COMMAND_DISABLED");

    const sameTurnRes = await staleDispatcher.dispatch<{ revisionId: string; operationCount: number }>("timeline.patch", {
      operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      summary: "同回合显式基线补丁",
      baseRevisionId: "rev_1",
    });
    expect(sameTurnRes).toEqual({
      ok: true,
      command: "timeline.patch",
      data: { revisionId: "rev_2", operationCount: 1 },
    });

    // Mid-flight project switch -> CANCELLED, no acceptState
    const switchedCtx = makeContext({ isCurrentProject: () => false });
    const switchedDispatcher = createEditorCommandDispatcher(() => switchedCtx);
    const cancelRes = await switchedDispatcher.dispatch("timeline.patch", {
      operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      summary: "切换取消",
    });
    expect(cancelRes.ok).toBe(false);
    if (!cancelRes.ok) expect(cancelRes.code).toBe("CANCELLED");
    expect(switchedCtx.acceptState).not.toHaveBeenCalled();
  });

  it("supports timeline.create and undo/redo in-flight protection", async () => {
    const createdState = makeTimelineState();
    (window.desktop.createTimeline as ReturnType<typeof vi.fn>).mockResolvedValueOnce(createdState);

    const noTimelineCtx = makeContext({ timeline: undefined, working: undefined, selectedClips: [], visualClips: [] });
    const dispatcher = createEditorCommandDispatcher(() => noTimelineCtx);
    const createRes = await dispatcher.dispatch<{ projectId: string; revisionId: string; timelineState: TimelineState }>(
      "timeline.create",
      { source: { kind: "empty" } },
    );
    expect(createRes).toEqual({
      ok: true,
      command: "timeline.create",
      data: { projectId: "project_1", revisionId: "rev_1", timelineState: createdState },
    });
    expect(noTimelineCtx.acceptState).toHaveBeenCalledWith(createdState);

    const undoCtx = makeContext();
    const undoDispatcher = createEditorCommandDispatcher(() => undoCtx);
    const undoRes = await undoDispatcher.dispatch<{ revisionId: string }>("timeline.undo", {});
    expect(undoRes).toEqual({ ok: true, command: "timeline.undo", data: { revisionId: "rev_0" } });

    const redoRes = await undoDispatcher.dispatch<{ revisionId: string }>("timeline.redo", {});
    expect(redoRes).toEqual({ ok: true, command: "timeline.redo", data: { revisionId: "rev_2" } });

    // Double-press guard when disabledReason passes but ref is true
    let release!: () => void;
    (window.desktop.undoTimeline as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise<TimelineState>(resolve => {
        release = () => resolve(createdState);
      }),
    );
    const firstPending = undoDispatcher.dispatch("timeline.undo", {});
    const secondImmediate = await undoDispatcher.dispatch("timeline.undo", {});
    expect(secondImmediate.ok).toBe(false);
    if (!secondImmediate.ok) expect(secondImmediate.code).toBe("IN_FLIGHT");
    release();
    await firstPending;
  });

  it("routes split, copy, cut, paste, and delete (standard + ripple) with structured checks", async () => {
    const clipboard: ClipboardClipSnapshot[] = [];
    const ctx = makeContext({
      clipboardClips: clipboard,
      setClipboardClips: next => {
        clipboard.splice(0, clipboard.length, ...next);
      },
    });
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    // split at playhead 2_000_000
    const splitRes = await dispatcher.dispatch<{ revisionId: string; operationCount: number }>("timeline.split", {});
    expect(splitRes.ok).toBe(true);
    expect(window.desktop.patchTimeline).toHaveBeenLastCalledWith(expect.objectContaining({
      patch: expect.objectContaining({
        summary: "在播放头处拆分",
        operations: [expect.objectContaining({ op: "split_clip", clip_id: "clip_1", source_time_us: 2_000_000 })],
      }),
    }));

    // copy then paste
    const copyRes = await dispatcher.dispatch<{ count: number }>("timeline.copy", {});
    expect(copyRes).toEqual({
      ok: true,
      command: "timeline.copy",
      data: expect.objectContaining({ count: 1 }),
    });
    expect(clipboard).toHaveLength(1);

    const pasteRes = await dispatcher.dispatch<{ count: number; atIndex: number }>("timeline.paste", { timeUs: 0 });
    expect(pasteRes).toEqual({
      ok: true,
      command: "timeline.paste",
      data: { count: 1, atIndex: 1, revisionId: "rev_2" },
    });
    expect(window.desktop.patchTimeline).toHaveBeenLastCalledWith(expect.objectContaining({
      patch: expect.objectContaining({
        operations: [expect.objectContaining({ op: "insert_asset_clip", layout: "fit" })],
      }),
    }));

    const imageContext = makeContext({
      clipboardClips: [{
        asset_id: "asset_image" as TimelineClip["asset_id"],
        asset_kind: "image",
        duration_us: 2_500_000,
        source_start_us: null,
        source_end_us: null,
        speed_milli: 1000,
        reverse_playback: false,
        layout: "blurred_background",
      }],
    });
    await createEditorCommandDispatcher(() => imageContext).dispatch("timeline.paste", { timeUs: 0 });
    expect(window.desktop.patchTimeline).toHaveBeenLastCalledWith(expect.objectContaining({
      patch: expect.objectContaining({
        operations: [expect.objectContaining({
          op: "insert_asset_clip",
          duration_us: 2_500_000,
          layout: "blurred_background",
        })],
      }),
    }));

    // empty clipboard paste disabled
    clipboard.length = 0;
    const disabledPaste = await dispatcher.dispatch("timeline.paste", {});
    expect(disabledPaste.ok).toBe(false);
    if (!disabledPaste.ok) expect(disabledPaste.code).toBe("COMMAND_DISABLED");

    // cut rejects linked clip
    const linkedDoc = makeTimelineState({
      clips: [makeClip({ link_group_id: "link_1" as TimelineClip["link_group_id"] })],
    });
    const linkedCtx = makeContext({ timeline: linkedDoc, working: linkedDoc.current_revision.document });
    const linkedDispatcher = createEditorCommandDispatcher(() => linkedCtx);
    const linkedCutRes = await linkedDispatcher.dispatch("timeline.cut", {});
    expect(linkedCutRes.ok).toBe(false);
    if (!linkedCutRes.ok) expect(linkedCutRes.code).toBe("LINKED_CLIP_UNSUPPORTED");

    const captionOnlyCtx = makeContext({ selectedClips: [], selectedCaption: makeCaption() });
    const captionOnlyCut = await createEditorCommandDispatcher(() => captionOnlyCtx).dispatch("timeline.cut", {});
    expect(captionOnlyCut.ok).toBe(false);
    if (!captionOnlyCut.ok) expect(captionOnlyCut.code).not.toBe("CLIP_LOCKED");

    // standard delete + ripple delete
    const delRes = await dispatcher.dispatch<{ deletedCount: number; mode: string; revisionId?: string }>("timeline.delete", { mode: "standard" });
    expect(delRes.ok).toBe(true);
    if (delRes.ok) {
      expect(delRes.command).toBe("timeline.delete");
      expect(delRes.data.mode).toBe("standard");
      expect(delRes.data.deletedCount).toBeGreaterThanOrEqual(1);
      expect(delRes.data.revisionId).toBe("rev_2");
    }

    const rippleRes = await dispatcher.dispatch<{ deletedCount: number; mode: string; revisionId?: string }>("timeline.delete", { mode: "ripple" });
    expect(rippleRes.ok).toBe(true);
    if (rippleRes.ok) {
      expect(rippleRes.command).toBe("timeline.delete");
      expect(rippleRes.data.mode).toBe("ripple");
      expect(rippleRes.data.deletedCount).toBeGreaterThanOrEqual(1);
      expect(rippleRes.data.revisionId).toBe("rev_2");
    }
  });

  it("handles addCaption validation, importCaptions, playback seek/stepFrames, and render commands", async () => {
    const ctx = makeContext();
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    const badCaption = await dispatcher.dispatch("timeline.addCaption", { startUs: 2_000_000, endUs: 1_000_000 });
    expect(badCaption.ok).toBe(false);
    if (!badCaption.ok) expect(badCaption.code).toBe("INVALID_PAYLOAD");

    const okCaption = await dispatcher.dispatch<{ startUs: number; endUs: number }>("timeline.addCaption", {
      startUs: 500_000,
      endUs: 1_500_000,
      text: "自定义字幕",
    });
    expect(okCaption).toEqual({
      ok: true,
      command: "timeline.addCaption",
      data: { revisionId: "rev_2", startUs: 500_000, endUs: 1_500_000 },
    });

    const importRes = await dispatcher.dispatch<{ count: number }>("timeline.importCaptions", {
      fileName: "demo.srt",
      entries: [{ start_us: 0, end_us: 1_000_000, text: "第一行" }],
    });
    expect(importRes).toEqual({
      ok: true,
      command: "timeline.importCaptions",
      data: { revisionId: "rev_2", count: 1 },
    });

    // Seek clamping & commit flag
    const seekCommit = await dispatcher.dispatch<{ timeUs: number; committed: boolean }>("playback.seek", {
      timeUs: 99_000_000,
    });
    expect(seekCommit).toEqual({ ok: true, command: "playback.seek", data: { timeUs: 6_000_000, committed: true } });
    expect(ctx.seekFromUser).toHaveBeenCalledWith(6_000_000);

    const seekScrub = await dispatcher.dispatch<{ timeUs: number; committed: boolean }>("playback.seek", {
      timeUs: 1_000_000,
      commit: false,
    });
    expect(seekScrub).toEqual({ ok: true, command: "playback.seek", data: { timeUs: 1_000_000, committed: false } });
    expect(ctx.seekWhileScrubbing).toHaveBeenCalledWith(1_000_000);

    // Step frames (+1 frame @ 30fps = 33_333 us from 2_000_000)
    const stepRes = await dispatcher.dispatch<{ timeUs: number; frames: number }>("playback.stepFrames", { frames: 1 });
    expect(stepRes).toEqual({
      ok: true,
      command: "playback.stepFrames",
      data: { timeUs: 2_033_333, frames: 1 },
    });

    // Render commands pass structured options & enforce renderDisabledReason
    const prevRes = await dispatcher.dispatch("preview.generate", { encoderMode: "software", outputRatio: "916" });
    expect(prevRes.ok).toBe(true);
    expect(ctx.generatePreview).toHaveBeenCalledWith({ encoderMode: "software", outputRatio: "916" });

    const expRes = await dispatcher.dispatch("export.create", { destinationGrantId: "grant_1", quality: "high" });
    expect(expRes.ok).toBe(true);
    expect(ctx.createExport).toHaveBeenCalledWith({ destinationGrantId: "grant_1", quality: "high" });

    const batchRes = await dispatcher.dispatch("export.createBatch", {
      timelineRevisionId: "rev_1",
      directoryGrantId: "directory_1",
      items: [{ renditionSnapshotId: "rendition_1", previewArtifactId: "preview_1", encoderMode: "software" }],
    });
    expect(batchRes.ok).toBe(true);
    expect(ctx.createExportBatch).toHaveBeenCalledWith(expect.objectContaining({
      timelineRevisionId: "rev_1",
      directoryGrantId: "directory_1",
    }));
    for (const frameRate of [23.976, 48]) {
      const invalidExport = await dispatcher.dispatch("export.create", { frameRate });
      expect(invalidExport.ok).toBe(false);
      if (!invalidExport.ok) expect(invalidExport.code).toBe("INVALID_PAYLOAD");
    }

    const invalidBatch = await dispatcher.dispatch("export.createBatch", {
      timelineRevisionId: "rev_1",
      directoryGrantId: "directory_1",
      items: [{ renditionSnapshotId: "rendition_1", previewArtifactId: "preview_1", unexpected: true }],
    });
    expect(invalidBatch.ok).toBe(false);
    if (!invalidBatch.ok) expect(invalidBatch.code).toBe("INVALID_PAYLOAD");

    const blockedCtx = makeContext({ renderDisabledReason: "空时间线不可导出" });
    const blockedDispatcher = createEditorCommandDispatcher(() => blockedCtx);
    const blockedExp = await blockedDispatcher.dispatch("export.create", {});
    expect(blockedExp).toEqual({
      ok: false,
      command: "export.create",
      code: "COMMAND_DISABLED",
      message: "空时间线不可导出",
    });

    ctx.generatePreview = vi.fn().mockRejectedValueOnce(new Error("provider failure"));
    const thrown = await dispatcher.dispatch("preview.generate", {});
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) expect(thrown.code).toBe("EXECUTION_FAILED");
  });

  it("routes draft save, restore, discard, and AI proposal apply through commands", async () => {
    const state = makeTimelineState({}, {
      draft: {
        project_id: "project_1" as never,
        base_revision_id: "rev_1" as never,
        document: makeTimelineState().current_revision.document,
        updated_at: now,
        conflict: false,
      },
    });
    const ctx = makeContext({ timeline: state, working: state.draft!.document });
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    const saved = await dispatcher.dispatch("timeline.saveDraft", {
      baseRevisionId: "rev_1",
      document: state.draft!.document,
    });
    expect(saved).toEqual({ ok: true, command: "timeline.saveDraft", data: { saved: true } });
    expect(window.desktop.saveTimelineDraft).toHaveBeenCalledWith(expect.objectContaining({
      project_id: "project_1",
      draft: expect.objectContaining({ base_revision_id: "rev_1" }),
    }));

    const restored = await dispatcher.dispatch("timeline.restoreDraft", {});
    expect(restored).toEqual({ ok: true, command: "timeline.restoreDraft", data: { restored: true } });
    expect(ctx.restoreTimelineDraft).toHaveBeenCalledOnce();

    const discarded = await dispatcher.dispatch("timeline.discardDraft", {});
    expect(discarded).toEqual({ ok: true, command: "timeline.discardDraft", data: { discarded: true } });
    expect(window.desktop.deleteTimelineDraft).toHaveBeenCalledWith("project_1");
    expect(ctx.clearPendingDraft).toHaveBeenCalled();

    const applied = await dispatcher.dispatch("timeline.applyProposal", {
      proposalId: "proposal_1",
      baseRevisionId: "rev_1",
      proposedDocumentSha256: "a".repeat(64),
    });
    expect(applied.ok).toBe(true);
    expect(window.desktop.applyTimelinePatchProposal).toHaveBeenCalledWith(expect.objectContaining({
      proposal_id: "proposal_1",
      base_revision_id: "rev_1",
    }));
  });

  it("allows explicit clipIds/timeUs/captionId payloads when UI selection is empty while preserving UI disabledReason", async () => {
    const clipboard: ClipboardClipSnapshot[] = [];
    const playheadStore = createPlayheadStore();
    playheadStore.set(0);
    const ctx = makeContext({
      selectedClips: [],
      selectedCaption: undefined,
      playhead: 0,
      playheadStore,
      clipboardClips: clipboard,
      setClipboardClips: next => {
        clipboard.splice(0, clipboard.length, ...next);
      },
    });
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    // Without explicit payload, UI disabledReason messages stay intact
    expect(dispatcher.disabledReason("timeline.split")).toBe("请先选择时间线片段");
    expect(dispatcher.disabledReason("timeline.copy")).toBe("请先选择要复制的片段");
    expect(dispatcher.disabledReason("timeline.cut")).toBe("请先选择要剪切的片段");
    expect(dispatcher.disabledReason("timeline.delete")).toBe("请先选择要删除的对象");

    // With explicit payload, disabledReason clears and dispatch executes
    expect(dispatcher.disabledReason("timeline.split", { clipIds: ["clip_1"], timeUs: 2_000_000 })).toBeUndefined();
    expect(dispatcher.disabledReason("timeline.copy", { clipIds: ["clip_1"] })).toBeUndefined();
    expect(dispatcher.disabledReason("timeline.cut", { clipIds: ["clip_1"] })).toBeUndefined();
    expect(dispatcher.disabledReason("timeline.delete", { clipIds: ["clip_1"] })).toBeUndefined();
    expect(dispatcher.disabledReason("timeline.delete", { captionId: "caption_1" })).toBeUndefined();

    const splitRes = await dispatcher.dispatch<{ revisionId: string; operationCount: number }>("timeline.split", {
      clipIds: ["clip_1"],
      timeUs: 2_000_000,
    });
    expect(splitRes.ok).toBe(true);
    expect(window.desktop.patchTimeline).toHaveBeenLastCalledWith(expect.objectContaining({
      patch: expect.objectContaining({
        operations: [expect.objectContaining({ op: "split_clip", clip_id: "clip_1", source_time_us: 2_000_000 })],
      }),
    }));

    const copyRes = await dispatcher.dispatch<{ count: number }>("timeline.copy", { clipIds: ["clip_1"] });
    expect(copyRes).toEqual({
      ok: true,
      command: "timeline.copy",
      data: expect.objectContaining({ count: 1 }),
    });

    const cutRes = await dispatcher.dispatch<{ count: number; deletedOperations: number }>("timeline.cut", {
      clipIds: ["clip_1"],
    });
    expect(cutRes.ok).toBe(true);
    if (cutRes.ok) {
      expect(cutRes.data.count).toBe(1);
      expect(cutRes.data.deletedOperations).toBeGreaterThanOrEqual(1);
    }

    const delClipRes = await dispatcher.dispatch<{ deletedCount: number }>("timeline.delete", {
      clipIds: ["clip_1"],
    });
    expect(delClipRes.ok).toBe(true);

    const delCaptionRes = await dispatcher.dispatch<{ deletedCount: number }>("timeline.delete", {
      captionId: "caption_1",
    });
    expect(delCaptionRes.ok).toBe(true);
    expect(window.desktop.patchTimeline).toHaveBeenLastCalledWith(expect.objectContaining({
      patch: expect.objectContaining({
        operations: [{ op: "remove_caption", caption_id: "caption_1" }],
      }),
    }));
  });

  it("returns COMMAND_NOT_FOUND for unknown commands and validates playheadStore, paste, importCaptions, and undo/redo errors", async () => {
    const unknownRes = await createEditorCommandDispatcher(() => makeContext()).dispatch("timeline.doesNotExist", {});
    expect(unknownRes).toEqual({
      ok: false,
      command: "timeline.doesNotExist",
      code: "COMMAND_NOT_FOUND",
      message: "未知命令",
    });

    // paste & addCaption read live playheadStore.get() instead of stale ctx.playhead
    const playheadStore = createPlayheadStore();
    playheadStore.set(0);
    const clip = makeClip({ timeline_start_us: 2_000_000, timeline_end_us: 6_000_000 });
    const timeline = makeTimelineState({ clips: [clip] });
    const ctx = makeContext({
      timeline,
      working: timeline.current_revision.document,
      visualClips: [clip],
      playhead: 0,
      playheadStore,
      clipboardClips: [{
        asset_id: clip.asset_id,
        asset_kind: "video",
        duration_us: 6_000_000,
        source_start_us: 0,
        source_end_us: 6_000_000,
        speed_milli: 1000,
        reverse_playback: false,
        layout: "fit",
      }],
    });
    const dispatcher = createEditorCommandDispatcher(() => ctx);

    playheadStore.set(3_500_000);
    const pasteDefaultRes = await dispatcher.dispatch<{ atIndex: number }>("timeline.paste", {});
    expect(pasteDefaultRes).toEqual({
      ok: true,
      command: "timeline.paste",
      data: { count: 1, atIndex: 1, revisionId: "rev_2" },
    });

    const badPasteRes = await dispatcher.dispatch("timeline.paste", { timeUs: -1 });
    expect(badPasteRes.ok).toBe(false);
    if (!badPasteRes.ok) expect(badPasteRes.code).toBe("INVALID_PAYLOAD");

    const badPasteTypeRes = await dispatcher.dispatch("timeline.paste", { timeUs: "100" as unknown as number });
    expect(badPasteTypeRes.ok).toBe(false);
    if (!badPasteTypeRes.ok) expect(badPasteTypeRes.code).toBe("INVALID_PAYLOAD");

    const addCaptionDefaultRes = await dispatcher.dispatch<{ startUs: number; endUs: number }>("timeline.addCaption", {});
    expect(addCaptionDefaultRes).toEqual({
      ok: true,
      command: "timeline.addCaption",
      data: { revisionId: "rev_2", startUs: 3_500_000, endUs: 6_500_000 },
    });

    // importCaptions invalid fileName and invalid entries
    for (const badImport of [
      { fileName: "", entries: [{ start_us: 0, end_us: 1_000_000, text: "ok" }] },
      { fileName: "   ", entries: [{ start_us: 0, end_us: 1_000_000, text: "ok" }] },
      { fileName: "demo.srt", entries: [{ start_us: 2_000_000, end_us: 1_000_000, text: "bad range" }] },
      { fileName: "demo.srt", entries: [{ start_us: 1_000_000, end_us: 1_000_000, text: "zero length" }] },
      { fileName: "demo.srt", entries: [{ start_us: 0, end_us: 1_000_000, text: 123 as unknown as string }] },
      { fileName: "demo.srt", entries: [null as unknown as { start_us: number; end_us: number; text: string }] },
    ]) {
      const res = await dispatcher.dispatch("timeline.importCaptions", badImport);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe("INVALID_PAYLOAD");
    }

    // executeUndoRedo error classification: CONFLICT (retryable: true) vs EXECUTION_FAILED (retryable: falsy)
    (window.desktop.undoTimeline as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("[TIMELINE_CONFLICT] version mismatch"));
    const undoConflict = await dispatcher.dispatch("timeline.undo", {});
    expect(undoConflict.ok).toBe(false);
    if (!undoConflict.ok) {
      expect(undoConflict.code).toBe("CONFLICT");
      expect(undoConflict.retryable).toBe(true);
    }

    (window.desktop.redoTimeline as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("500 INTERNAL_ERROR"));
    const redoFailed = await dispatcher.dispatch("timeline.redo", {});
    expect(redoFailed.ok).toBe(false);
    if (!redoFailed.ok) {
      expect(redoFailed.code).toBe("EXECUTION_FAILED");
      expect(redoFailed.retryable).toBeFalsy();
    }
  });
});
