import type { TimelineClip, TimelineDocument, TimelinePatchOperation, TimelineTrack } from "@aivideo/contracts";
import type { ClipDragPlan } from "../clip-drag-plan.js";

export const noPlan = (reason: string): ClipDragPlan => ({ operations: [], placements: [], lead: null, reason });

export const operationLimitExceeded = (operations: readonly TimelinePatchOperation[]) => operations.length > 100;

export function kindForClip(clip: TimelineClip): "video" | "audio" {
  return clip.asset_kind === "audio" ? "audio" : "video";
}

export function compatible(track: TimelineTrack | undefined, clip: TimelineClip): boolean {
  return track?.kind === kindForClip(clip);
}

export function isLocked(lockedIds: ReadonlySet<string>, tracksById: ReadonlyMap<string, TimelineTrack>, clip: TimelineClip): boolean {
  return Boolean(lockedIds.has(clip.clip_id) || tracksById.get(clip.track_id)?.locked);
}

export function intervalsOverlap(sorted: readonly { start: number; end: number }[], start: number, end: number): boolean {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]!.start < start) low = middle + 1;
    else high = middle;
  }
  return (low > 0 && sorted[low - 1]!.end > start) || (low < sorted.length && sorted[low]!.start < end);
}
