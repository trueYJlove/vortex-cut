import type { DrawCommand } from "./compositor-worker.worker.js";
import type { IrFrame } from "./ir.js";
import type { MediaDecoder, MediaDecoderFactoryInput } from "./media-decoder.js";

interface RingSlot { srcN: number }

export interface InputRig {
  kind: "video" | "image";
  worker: MediaDecoder | null;
  decoderRetry?: { ticket: string; codec?: string; width: number; height: number; cacheCapBytes: number; refreshTicket: () => Promise<string>; decodeFrames?: MediaDecoderFactoryInput["decodeFrames"] };
  timeoutStrikes?: number;
  preferFfmpeg?: boolean;
  ffmpegLocked?: boolean;
  ffmpegSince?: number;
  ring: Array<RingSlot | null>;
  ringSeq: number;
  fed: number;
  inFlight: Map<number, number>;
  shadowUploaded: number;
  shadowInFlight: number | null;
  uploadTail: Promise<void>;
  chainGeneration: number;
  decoderRecreate?: Promise<void>;
}

export function mainNeeds(frame: IrFrame): Array<[string, number, boolean]> {
  if (frame.layers !== undefined) return frame.layers.map(layer => [layer.input_id, layer.src_n, false]);
  const main = frame.main;
  if (main.kind === "segment") return [[main.input_id, main.src_n, false]];
  if (main.kind !== "transition") return [];
  const shared = main.left.input_id === main.right.input_id;
  return [[main.left.input_id, main.left.src_n, shared], [main.right.input_id, main.right.src_n, false]];
}

export function overlayNeeds(frame: IrFrame): Array<[string, number]> {
  if (frame.layers !== undefined) return frame.layers.map(layer => [layer.input_id, layer.src_n]);
  return frame.overlays.map(overlay => [overlay.input_id, overlay.src_n]);
}

/** Owns input decoder rigs and the shared readiness rules used by seek, pump, and compose. */
export class DecodePipelineManager {
  readonly rigs = new Map<string, InputRig>();

  ringSlotIndex(rig: InputRig, srcN: number): number {
    return rig.ring.findIndex(slot => slot?.srcN === srcN);
  }

  textureReady(inputId: string, srcN: number, shadow: boolean): boolean {
    const rig = this.rigs.get(inputId);
    if (!rig) return false;
    if (rig.kind === "image") return true;
    return shadow ? rig.shadowUploaded === srcN : this.ringSlotIndex(rig, srcN) >= 0;
  }

  sourceOf(inputId: string, srcN: number, shadow: boolean): DrawCommand | null {
    if (!this.textureReady(inputId, srcN, shadow)) return null;
    const rig = this.rigs.get(inputId);
    if (rig?.kind === "image") return { op: "draw", inputId, image: true };
    if (shadow) return { op: "draw", inputId, shadow: true };
    return { op: "draw", inputId, slot: this.ringSlotIndex(rig!, srcN) };
  }

  mainReady(frame: IrFrame): boolean {
    return mainNeeds(frame).every(([inputId, srcN, shadow]) => this.textureReady(inputId, srcN, shadow));
  }

  frameReady(frame: IrFrame): boolean {
    const needs: Array<[string, number, boolean]> = mainNeeds(frame);
    for (const [inputId, srcN] of overlayNeeds(frame)) needs.push([inputId, srcN, false]);
    return needs.every(([inputId, srcN, shadow]) => this.textureReady(inputId, srcN, shadow));
  }
}
