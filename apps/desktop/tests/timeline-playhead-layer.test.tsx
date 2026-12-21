import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlayheadStore } from "../src/app/timeline/playhead-store.js";
import { TimelinePlayheadLayer } from "../src/app/timeline/TimelinePlayheadLayer.js";

describe("Phase 5: TimelinePlayheadLayer 单订阅与播放期视图变更自动续播", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("仅注册 1 个 store 订阅（消除每次推送双倍 paint）且只在 contentHeight 变更时写 height", async () => {
    const store = createPlayheadStore();
    const subSpy = vi.spyOn(store, "subscribe");
    const view = { pixelsPerSecond: 100, scrollX: 0, headerWidth: 60, rulerHeight: 24, trackHeight: 80 } as never;
    const { container } = render(
      <TimelinePlayheadLayer store={store} view={view} totalUs={5_000_000} contentHeight={320} />,
    );
    expect(subSpy).toHaveBeenCalledTimes(1);
    const line = container.querySelector<HTMLElement>(".timeline-playhead-line")!;
    expect(line.style.height).toBe("320px");

    act(() => { store.set(1_500_000); });
    await act(async () => { await Promise.resolve(); });
    expect(line.style.transform).toBe("translateX(210px)");
  });

  it("播放直线激活期间缩放或滚动导致 view 重建时，自动恢复 rAF 跟随而不冻结播放头", () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(cb => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    const store = createPlayheadStore();
    const now = performance.now();
    store.startLine({ tUs: 1_000_000, atMs: now, rate: 1000 });

    const view1 = { pixelsPerSecond: 100, scrollX: 0, headerWidth: 60, rulerHeight: 24, trackHeight: 80 } as never;
    const view2 = { pixelsPerSecond: 200, scrollX: 0, headerWidth: 60, rulerHeight: 24, trackHeight: 80 } as never;

    const { rerender } = render(
      <TimelinePlayheadLayer store={store} view={view1} totalUs={10_000_000} contentHeight={300} />,
    );
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);

    const countBeforeZoom = rafCallbacks.length;
    // 播放中缩放时间线（view 引用变化，store 不发新通知）
    rerender(
      <TimelinePlayheadLayer store={store} view={view2} totalUs={10_000_000} contentHeight={300} />,
    );
    expect(rafCallbacks.length).toBeGreaterThan(countBeforeZoom);
  });
});
