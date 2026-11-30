import type { Ir, IrContent, IrFrame } from "./ir.js";
import type { DrawCommand } from "./compositor-worker.worker.js";

function shiftedRect(rect: IrContent, shift: { dx: number; dy: number }): IrContent {
  return { x: rect.x + shift.dx, y: rect.y + shift.dy, w: rect.w, h: rect.h };
}

/** Build the worker command list for a frame, keeping timeline semantics on the renderer side. */
export function buildComposeCommands(
  frame: IrFrame,
  ir: Ir,
  sourceOf: (inputId: string, srcN: number, shadow: boolean) => DrawCommand | null,
): DrawCommand[] {
  const cmds: DrawCommand[] = [];
  if (frame.layers !== undefined) {
    const blurBase = frame.layers.findIndex(layer => layer.layout === "blurred_background");
    for (let index = 0; index < frame.layers.length; index += 1) {
      const layer = frame.layers[index];
      const source = sourceOf(layer.input_id, layer.src_n, false);
      if (!source) continue;
      if (layer.layout === "blurred_background" && index === blurBase) cmds.push({ ...source, op: "fill", alpha: layer.alpha });
      cmds.push({
        ...source,
        rect: { x: layer.box.x + (layer.shift?.dx ?? 0), y: layer.box.y + (layer.shift?.dy ?? 0), w: layer.box.w, h: layer.box.h },
        alpha: layer.alpha,
        rotationDeg: layer.rotation_deg ?? 0,
        mask: layer.effects?.mask,
        keying: layer.effects?.keying,
      });
    }
    appendCaptions(cmds, frame, ir);
    return cmds;
  }

  const main = frame.main;
  if (main.kind === "segment") {
    const source = sourceOf(main.input_id, main.src_n, false);
    if (source) {
      if (main.layout === "blurred_background") cmds.push({ ...source, op: "fill", alpha: main.alpha });
      cmds.push({ ...source, rect: shiftedRect(main.content, main.shift), alpha: main.alpha, rotationDeg: main.rotation_deg ?? 0 });
    }
  } else if (main.kind === "transition") {
    const shared = main.left.input_id === main.right.input_id;
    const left = sourceOf(main.left.input_id, main.left.src_n, shared);
    const right = sourceOf(main.right.input_id, main.right.src_n, false);
    if (left && right) {
      const alphaL = main.transition === "fadeblack" ? main.left.alpha * Math.max(0, 1 - 2 * main.p) : main.left.alpha;
      const alphaR = main.transition === "fadeblack" ? main.right.alpha * Math.max(0, 2 * main.p - 1) : main.right.alpha * main.p;
      if (main.left.layout === "blurred_background") cmds.push({ ...left, op: "fill", alpha: alphaL });
      if (main.right.layout === "blurred_background") cmds.push({ ...right, op: "fill", alpha: alphaR });
      cmds.push({ ...left, rect: shiftedRect(main.left.content, main.left.shift), alpha: alphaL, rotationDeg: main.left.rotation_deg ?? 0 });
      if (!(main.transition === "fadeblack" && main.p < 0.5)) {
        cmds.push({ ...right, rect: shiftedRect(main.right.content, main.right.shift), alpha: alphaR, rotationDeg: main.right.rotation_deg ?? 0 });
      }
    }
  }

  for (const overlay of frame.overlays) {
    const source = sourceOf(overlay.input_id, overlay.src_n, false);
    if (source) cmds.push({ ...source, rect: overlay.box, alpha: overlay.alpha, rotationDeg: overlay.rotation_deg, mask: overlay.effects?.mask, keying: overlay.effects?.keying });
  }
  appendCaptions(cmds, frame, ir);
  return cmds;
}

function appendCaptions(cmds: DrawCommand[], frame: IrFrame, ir: Ir): void {
  if (frame.captions.length === 0) return;
  const items = frame.captions.map(captionId => {
    const entry = ir.captions.find(item => item.caption_id === captionId);
    return entry ? { caption_id: entry.caption_id, text: entry.text, preset_id: entry.preset_id } : null;
  }).filter((item): item is { caption_id: string; text: string; preset_id: string } => item !== null);
  cmds.push({ op: "captions", items });
}
