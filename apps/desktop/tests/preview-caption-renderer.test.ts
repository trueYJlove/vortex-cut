import { describe, expect, it, vi } from "vitest";
import { drawCaptionItems } from "../src/app/preview/caption-renderer.js";
import type { IrCaptionStyle } from "../src/app/preview/ir.js";

function context() {
  return {
    clearRect: vi.fn(),
    measureText: vi.fn(() => ({ width: 80 })),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
    font: "",
    fillStyle: "",
    strokeStyle: "",
    textAlign: "start",
    textBaseline: "top",
    lineWidth: 0,
    lineJoin: "miter",
    miterLimit: 10,
    filter: "none",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetY: 0,
  } as unknown as CanvasRenderingContext2D;
}

const BASE_STYLE: IrCaptionStyle = {
  font_size: 40,
  primary_rgb: [10, 20, 30],
  outline_rgb: [1, 2, 3],
  outline: 2,
  shadow: 0,
  border_style: 3,
  margin_v: 20,
  font_family: "Registered Font",
};

describe("shared preview caption renderer", () => {
  it("applies per-caption overrides, registered-font fallback, and title effects", () => {
    const ctx = context();
    drawCaptionItems(ctx, [
      { caption_id: "c1", text: "Hello", preset_id: "default" },
      { caption_id: "missing", text: "Skipped", preset_id: "missing" },
    ], {
      width: 640,
      height: 360,
      styles: { default: BASE_STYLE },
      overrides: { c1: { font_size: 32, fx_preset: "neon-glow", back_rgb: [4, 5, 6] } },
      registeredFamilies: new Set(["Registered Font"]),
      fallbackFamily: "sans-serif",
      clearShadowBeforeBlur: true,
    });

    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 640, 360);
    expect(ctx.font).toBe('32px "Registered Font"');
    expect(ctx.strokeText).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).toHaveBeenCalledTimes(1);
    expect(ctx.roundRect).toHaveBeenCalledTimes(1);
    expect(ctx.lineWidth).toBe(16);
    expect(ctx.fillStyle).toBe("rgb(0,255,255)");
    expect(ctx.strokeStyle).toBe("rgb(128,64,0)");
    expect(ctx.filter).toBe("none");
  });

  it("uses the supplied fallback family when a style font was not registered", () => {
    const ctx = context();
    drawCaptionItems(ctx, [{ caption_id: "c1", text: "Fallback", preset_id: "default" }], {
      width: 320,
      height: 180,
      styles: { default: BASE_STYLE },
      registeredFamilies: new Set(),
      fallbackFamily: "sans-serif",
    });

    expect(ctx.font).toBe('40px "sans-serif"');
  });
});
