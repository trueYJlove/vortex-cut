/** 全片入口与高级面板共用 −16 LUFS 预设，省略 clip_ids，采纳后才写版本。 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EditingGrammarPanel } from "../src/app/editing-grammar/EditingGrammarPanel.js";

const projectId = "project_1" as never;
const baseRevisionId = "revision_1" as never;

function setup(wholeTimelineLoudness = false) {
  const prepareEditingGrammar = vi.fn().mockResolvedValue({
    planner: "unify_loudness",
    summary: "统一响度到 -16 LUFS", operations_count: 1, noop: false,
    operations: [{ op: "set_audio", clip_id: "clip_a", enabled: true, gain_db: 4.2 }],
    rationale: { clips: [{ clip_id: "clip_a", measured_lufs: -20.2, current_gain_db: 0 }] },
    params: { target_lufs: -16 },
    document: {},
  });
  const desktop = {
    listEditingGrammarPlanners: vi.fn().mockResolvedValue({
      items: [{ name: "unify_loudness", title: "响度归一 / 一键统一音量（E8）", description: "…" }],
    }),
    listEditingGrammarProposals: vi.fn().mockResolvedValue({ items: [] }),
    prepareEditingGrammar,
    proposeEditingGrammar: vi.fn().mockResolvedValue({
      editing_grammar_proposal_id: "proposal1", base_revision_id: baseRevisionId,
      proposed_document_sha256: "hash", planner: "unify_loudness",
      patch: { summary: "统一响度", operations: [{ op: "set_audio" }] },
      diff: { summary: {}, duration_delta_us: 0, clip_changes: [], caption_changes: [],
        lock_changes: [], indirect_locked_timing_shifts: [] },
    }),
    applyEditingGrammarProposal: vi.fn().mockResolvedValue({}),
  };
  (window as unknown as { desktop: Record<string, unknown> }).desktop = desktop;
  render(
    <EditingGrammarPanel
      wholeTimelineLoudness={wholeTimelineLoudness}
      projectId={projectId}
      baseRevisionId={baseRevisionId}
      onClose={() => {}}
      onApplied={() => {}}
      onNotify={() => {}}
    />,
  );
  return { prepareEditingGrammar, desktop };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("E8 全片一键统一音量（通用剪辑语法面板入口）", () => {
  it("选中 unify_loudness 后参数框预填 target_lufs（不再是要手写的 {}）", async () => {
    setup();
    const textarea = await screen.findByLabelText("规划器参数");
    await waitFor(() => {
      expect((textarea as HTMLTextAreaElement).value).toContain("target_lufs");
    });
  });

  it("干跑会真的发起 prepare，且参数**不含 clip_ids**（= 全片）", async () => {
    const { prepareEditingGrammar } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "干跑预览" }));
    await waitFor(() => expect(prepareEditingGrammar).toHaveBeenCalledTimes(1));
    const call = prepareEditingGrammar.mock.calls[0][0] as { planner: string; params: Record<string, unknown> };
    expect(call.planner).toBe("unify_loudness");
    expect(call.params).toEqual({ target_lufs: -16 });
    expect(call.params).not.toHaveProperty("clip_ids");
  });
});

it("独立全片入口无需选择片段或编写 JSON，采纳前不写版本", async () => {
  const { desktop } = setup(true);
  expect(screen.getByRole("dialog", { name: "全片统一响度" })).toBeVisible();
  expect(screen.queryByLabelText("规划器参数")).toBeNull();
  const propose = screen.getByRole("button", { name: "生成提案" });
  expect(propose).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "干跑预览" }));
  await waitFor(() => expect(propose).toBeEnabled());
  expect(screen.getByText("clip_a · 增益 +4.2 dB")).toBeVisible();
  fireEvent.click(propose);
  const apply = await screen.findByRole("button", { name: "采纳为正式 Timeline" });
  for (const call of [desktop.prepareEditingGrammar, desktop.proposeEditingGrammar]) {
    expect(call).toHaveBeenCalledWith({
      project_id: projectId, base_revision_id: baseRevisionId,
      planner: "unify_loudness", params: { target_lufs: -16 },
    });
  }
  expect(desktop.applyEditingGrammarProposal).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await waitFor(() => expect(desktop.applyEditingGrammarProposal).toHaveBeenCalledWith({
    project_id: projectId, base_revision_id: baseRevisionId,
    proposal_id: "proposal1", proposed_document_sha256: "hash",
  }));
});

it("全片均达标时不创建空提案", async () => {
  const { desktop } = setup(true);
  desktop.prepareEditingGrammar.mockResolvedValueOnce({ summary: "已达标", operations: [], operations_count: 0, noop: true });
  fireEvent.click(screen.getByRole("button", { name: "干跑预览" }));
  await screen.findByText("已达标");
  expect(screen.getByText("操作 0 条 · 无需调整")).toBeVisible();
  expect(screen.getByRole("button", { name: "生成提案" })).toBeDisabled();
  expect(desktop.proposeEditingGrammar).not.toHaveBeenCalled();
});
