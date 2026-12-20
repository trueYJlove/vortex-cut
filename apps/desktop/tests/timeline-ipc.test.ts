import { describe, expect, it, vi } from "vitest";
import { isTimelineDocument } from "@aivideo/contracts";
import { registerTimelineIpc, timelineStateForRenderer } from "../electron/main/ipc/timeline-ipc.js";
import { rendererSafe, type IpcHandle } from "../electron/main/ipc/shared.js";
import { timelineStateFixture as state } from "./fixtures/desktop-api-factory.js";

const revision = state.current_revision;
const caption = {
  caption_id: "caption_1", track_id: "C1", start_us: 0, end_us: 500_000, text: "字幕",
  preset_id: "default-bottom", source_clip_id: null, source_segment_ids: [], origin: "user", edited: true,
};
const document = { ...revision.document, captions: [caption] };
const draft = { project_id: state.project_id, base_revision_id: revision.timeline_revision_id,
  updated_at: revision.created_at, conflict: false, document };
const dirty = { ...document, path: "hidden", document: { secret: "hidden" },
  captions: [{ ...caption, api_key: "hidden", token: "hidden" }] };

describe("时间线 IPC 文档范围", () => {
  const handlers = new Map<string, Parameters<IpcHandle>[1]>();
  const fetchWithUi = vi.fn();
  registerTimelineIpc({ handle: (name, fn) => handlers.set(name, fn), fetchWithUi });
  const invoke = (name: string, input: unknown) => handlers.get("timeline:" + name)!({} as Electron.IpcMainInvokeEvent, input);

  it.each(["create", "get", "patch", "undo", "redo"])("%s 只保留当前版本与草稿的文档", async name => {
    fetchWithUi.mockResolvedValueOnce({
      ...state, document: dirty, current_revision: { ...revision, document: dirty },
      draft: { ...draft, document: dirty, secret: "hidden" },
    });
    const input = name === "get" ? state.project_id : { project_id: state.project_id, base_revision_id: revision.timeline_revision_id };
    expect(await invoke(name, input)).toEqual({ ...state, current_revision: { ...revision, document }, draft });
    expect(rendererSafe({ document })).toEqual({});
  });

  it("单版本与存草稿回包保留契约字段", async () => {
    fetchWithUi.mockResolvedValueOnce({ ...revision, document: dirty });
    expect(await invoke("revision", revision.timeline_revision_id)).toEqual({ ...revision, document });
    fetchWithUi.mockResolvedValueOnce({ ...draft, document: dirty });
    expect(await invoke("draft-save", { project_id: state.project_id, draft })).toEqual(draft);
  });

  it("拒绝跨项目文档和无效文档", () => {
    expect(() => timelineStateForRenderer({ ...state, current_revision: { ...revision, document: {} } })).toThrow();
    const other = { ...draft, project_id: "other", document: { ...document, project_id: "other" } };
    expect(() => timelineStateForRenderer({ ...state, draft: other })).toThrow();
  });

  it("手工字幕可超过素材尾，重叠和转录越界均拒绝", () => {
    expect(isTimelineDocument(document)).toBe(true);
    const second = { ...caption, caption_id: "caption_2", start_us: 500_000, end_us: 900_000 };
    expect(isTimelineDocument({ ...document, captions: [caption, second] })).toBe(true);
    expect(isTimelineDocument({ ...document, captions: [caption, { ...second, start_us: 499_999 }] })).toBe(false);
    expect(isTimelineDocument({ ...document, captions: [{
      ...caption, origin: "transcript", source_clip_id: "v", source_segment_ids: ["segment"],
    }] })).toBe(false);
  });
});
