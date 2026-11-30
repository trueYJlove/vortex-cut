import type { IrCaptionStyle } from "./ir.js";

export interface CaptionRenderItem {
  caption_id: string;
  text: string;
  preset_id: string;
}

export type CaptionCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface CaptionRenderOptions {
  width: number;
  height: number;
  styles: Record<string, IrCaptionStyle>;
  overrides?: Record<string, Partial<IrCaptionStyle>>;
  registeredFamilies: ReadonlySet<string>;
  fallbackFamily: string;
  /** The original main-thread WebGL path clears the shadow before applying blur. */
  clearShadowBeforeBlur?: boolean;
}

/** Shared Canvas2D caption and title-effect rendering for all preview compositors. */
export function drawCaptionItems(
  ctx: CaptionCanvasContext,
  items: readonly CaptionRenderItem[],
  options: CaptionRenderOptions,
): void {
  const { width, height, styles, overrides, registeredFamilies, fallbackFamily } = options;
  ctx.clearRect(0, 0, width, height);

  for (const item of items) {
    const preset = styles[item.preset_id];
    if (!preset) continue;
    const style = { ...preset, ...overrides?.[item.caption_id] };
    const family = style.font_family && registeredFamilies.has(style.font_family)
      ? style.font_family
      : fallbackFamily;
    ctx.font = `${style.font_size}px "${family}"`;

    let fillStyle = `rgb(${style.primary_rgb[0]},${style.primary_rgb[1]},${style.primary_rgb[2]})`;
    let strokeStyle = `rgb(${style.outline_rgb[0]},${style.outline_rgb[1]},${style.outline_rgb[2]})`;
    let outlineWidth = (style.outline ?? 0) * 2;
    let blur = 0;
    let shadowColor = "transparent";
    let shadowBlur = 0;
    let shadowOffsetY = 0;
    if (style.fx_preset === "gold-gradient") {
      fillStyle = "rgb(255,192,32)";
      strokeStyle = "rgb(64,32,0)";
      outlineWidth = 12;
      blur = 1;
    } else if (style.fx_preset === "neon-glow") {
      fillStyle = "rgb(0,255,255)";
      strokeStyle = "rgb(128,64,0)";
      outlineWidth = 16;
      blur = 3;
      shadowColor = "rgba(255,160,0,0.8)";
      shadowBlur = 12;
    } else if (style.fx_preset === "sticker-outline") {
      fillStyle = "rgb(255,255,255)";
      strokeStyle = "rgb(16,16,16)";
      outlineWidth = 20;
    } else if (style.fx_preset === "soft-shadow") {
      fillStyle = "rgb(255,255,255)";
      outlineWidth = 4;
      shadowColor = "rgba(0,0,0,0.38)";
      shadowBlur = 8;
      shadowOffsetY = 4;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const x = width / 2;
    const y = height - style.margin_v - style.font_size * 0.15;
    if (style.border_style === 3 && style.back_rgb) {
      const [r, g, b] = style.back_rgb;
      ctx.fillStyle = `rgba(${r},${g},${b},0.55)`;
      const metrics = ctx.measureText(item.text);
      const padX = (style.outline ?? 0) + 12;
      const padY = (style.outline ?? 0) + 6;
      ctx.beginPath();
      ctx.roundRect(
        x - metrics.width / 2 - padX,
        y - style.font_size * 0.82 - padY,
        metrics.width + padX * 2,
        style.font_size * 1.1 + padY * 2,
        10,
      );
      ctx.fill();
    }
    if (blur > 0) {
      if (options.clearShadowBeforeBlur) ctx.shadowColor = "rgba(0,0,0,0)";
      ctx.filter = `blur(${blur}px)`;
    }
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = shadowOffsetY;
    if (outlineWidth > 0) {
      ctx.lineWidth = outlineWidth;
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeStyle = strokeStyle;
      ctx.strokeText(item.text, x, y);
    }
    ctx.filter = "none";
    ctx.fillStyle = fillStyle;
    ctx.fillText(item.text, x, y);
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }
}
