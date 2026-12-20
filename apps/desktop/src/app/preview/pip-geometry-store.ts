import type { Ir, IrLayer, IrOverlay } from "./ir.js";
import type { FrameSource } from "./frame-source.js";

type PipGeometryEntry = IrOverlay | IrLayer;

/** Keeps a clip-to-frame geometry index so gesture updates touch only affected overlays. */
export class PipGeometryStore {
  private overlayIndex = new Map<string, PipGeometryEntry[]>();
  private coveredUpTo = -1;

  constructor(
    private readonly getIr: () => Ir,
    private readonly getFrames: () => FrameSource,
    private readonly recompose: () => void,
  ) {}

  rebuild(): void {
    const frames = this.getFrames();
    const index = new Map<string, PipGeometryEntry[]>();
    for (let n = 0; n < frames.frameCount; n++) {
      const frame = frames.getFrame(n);
      if (!frame) continue;
      const entries: PipGeometryEntry[] = frame.layers !== undefined ? frame.layers : frame.overlays;
      for (const overlay of entries) {
        let list = index.get(overlay.clip_id);
        if (!list) { list = []; index.set(overlay.clip_id, list); }
        list.push(overlay);
      }
    }
    this.overlayIndex = index;
    let covered = -1;
    while (covered + 1 < frames.frameCount && frames.getFrame(covered + 1)) covered += 1;
    this.coveredUpTo = covered;
  }

  extend(fromFrame: number, toFrameExclusive: number): void {
    const frames = this.getFrames();
    for (let n = Math.max(this.coveredUpTo + 1, fromFrame); n < toFrameExclusive; n++) {
      const frame = frames.getFrame(n);
      if (!frame) continue;
      const entries: PipGeometryEntry[] = frame.layers !== undefined ? frame.layers : frame.overlays;
      for (const overlay of entries) {
        let list = this.overlayIndex.get(overlay.clip_id);
        if (!list) { list = []; this.overlayIndex.set(overlay.clip_id, list); }
        list.push(overlay);
      }
      this.coveredUpTo = Math.max(this.coveredUpTo, n);
    }
  }

  boxes(frameNumber: number): Array<{ clipId: string; x: number; y: number; w: number; h: number }> {
    const frames = this.getFrames();
    const frame = frames.getFrame(Math.min(frameNumber, frames.frameCount - 1));
    if (!frame) return [];
    if (frame.layers !== undefined) {
      return frame.layers.map(layer => ({ clipId: layer.clip_id, x: layer.box.x, y: layer.box.y, w: layer.box.w, h: layer.box.h }));
    }
    return frame.overlays.map(overlay => ({ clipId: overlay.clip_id, ...overlay.box }));
  }

  setCenter(clipId: string, x: number, y: number): void {
    const overlay = this.overlayIndex.get(clipId)?.[0];
    if (!overlay) return;
    const { width, height } = this.getIr().canvas;
    this.setBox(clipId, x * width, y * height, overlay.box.w, overlay.box.h);
  }

  setBox(clipId: string, cx: number, cy: number, w: number, h: number): void {
    for (const overlay of this.overlayIndex.get(clipId) ?? []) overlay.box = { x: cx - w / 2, y: cy - h / 2, w, h };
    this.recompose();
  }

  setRotation(clipId: string, deg: number): void {
    for (const overlay of this.overlayIndex.get(clipId) ?? []) overlay.rotation_deg = deg;
    this.recompose();
  }

  setGeometry(clipId: string, geometry: { cx: number; cy: number; w: number; h: number; rotation?: number }): void {
    const overlays = this.overlayIndex.get(clipId);
    if (!overlays?.length) return;
    const { cx, cy, w, h, rotation } = geometry;
    for (const overlay of overlays) {
      overlay.box = { x: cx - w / 2, y: cy - h / 2, w, h };
      if (rotation !== undefined) overlay.rotation_deg = rotation;
    }
    this.recompose();
  }
}
