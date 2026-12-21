import { describe, expect, it, vi } from "vitest";
import { PreviewSession } from "../src/app/preview/preview-session.js";

describe("Phase 6: PreviewSession.scrubToFrame 单飞最新优先擦洗合并", () => {
  it("在途解码未完成时合并中间帧、避免取消饥饿，完成后立即接力最新帧", async () => {
    const resolvers: Array<(frame: number) => void> = [];
    const sought: number[] = [];

    const stub = Object.create(PreviewSession.prototype) as PreviewSession;
    const fields = stub as unknown as {
      disposed: boolean;
      frames: { frameCount: number };
      currentFrame: number;
      scrubStorm: boolean;
      scrubSeekInFlight: boolean;
      scrubQueuedFrame: number;
    };
    fields.disposed = false;
    fields.frames = { frameCount: 300 };
    fields.currentFrame = 0;
    fields.scrubStorm = false;
    fields.scrubSeekInFlight = false;
    fields.scrubQueuedFrame = -1;

    vi.spyOn(stub, "seekToFrame").mockImplementation((target: number) => {
      sought.push(target);
      return new Promise<number>(resolve => {
        resolvers.push(frame => {
          fields.currentFrame = frame;
          resolve(frame);
        });
      });
    });

    stub.beginScrubStorm();
    expect(stub.isScrubbing).toBe(true);

    // 连续 4 次快速拖动：第 1 次立即进入在途，第 2/3/4 次合并为单槽最新值 40
    const p1 = stub.scrubToFrame(10);
    await stub.scrubToFrame(20);
    await stub.scrubToFrame(30);
    await stub.scrubToFrame(40);
    expect(sought).toEqual([10]);

    // 第 1 帧解码完成上屏后，自动接力最新目标帧 40（跳过陈旧的 20/30）
    resolvers.shift()!(10);
    await p1;
    await Promise.resolve();
    expect(sought).toEqual([10, 40]);

    // 结束擦洗风暴时清空待接力槽位
    await stub.scrubToFrame(50);
    stub.endScrubStorm();
    expect(stub.isScrubbing).toBe(false);
    resolvers.shift()!(40);
    await Promise.resolve();
    expect(sought).toEqual([10, 40]);
  });
});
