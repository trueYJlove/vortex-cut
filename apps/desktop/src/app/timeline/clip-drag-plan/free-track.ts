import type { TimelineClip, TimelineDocument, TimelinePatchOperation } from "@aivideo/contracts";

export function newTrackId(document: TimelineDocument, kind: "video" | "audio", reserved: Set<string>): string {
  const prefix = kind === "audio" ? "A" : "V";
  const maxExisting = document.tracks.reduce((max, track) => {
    if (!track.id.startsWith(prefix)) return max;
    const suffix = Number(track.id.slice(prefix.length));
    return Number.isInteger(suffix) ? Math.max(max, suffix) : max;
  }, kind === "audio" ? 1 : 1);
  let number = maxExisting + 1;
  while (reserved.has(`${prefix}${number}`) || document.tracks.some(track => track.id === `${prefix}${number}`)) number += 1;
  return `${prefix}${number}`;
}

export function addTrackOperation(document: TimelineDocument, kind: "video" | "audio", anchorId: string, id: string): TimelinePatchOperation {
  if (kind === "audio") {
    return { op: "add_track", kind, track_id: id, after_track_id: anchorId };
  }
  return { op: "add_track", kind, track_id: id, before_track_id: anchorId };
}

export function mergeSpans(spans: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  const merged: Array<{ start: number; end: number }> = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && span.start <= previous.end + 1_000) previous.end = Math.max(previous.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

export function removedWidthBefore(cuts: readonly { start: number; end: number }[]): (atUs: number) => number {
  // `cuts` is sorted and disjoint. Binary search avoids allocating a filtered array for every clip in large Insert edits.
  const prefixWidths = [0];
  for (const cut of cuts) prefixWidths.push(prefixWidths.at(-1)! + cut.end - cut.start);
  return atUs => {
    let low = 0;
    let high = cuts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (cuts[middle]!.end <= atUs) low = middle + 1;
      else high = middle;
    }
    return prefixWidths[low]!;
  };
}

/** Map a V1 insertion point through the selected V1 spans that close before the insert. */
export function mapTimeAfterClosedSpans(atUs: number, cuts: readonly { start: number; end: number }[]): number {
  let removed = 0;
  for (const cut of cuts) {
    if (atUs < cut.start) break;
    if (atUs < cut.end) return Math.max(0, cut.start - removed);
    removed += cut.end - cut.start;
  }
  return Math.max(0, atUs - removed);
}

export function trackInsertPoint(
  laneClips: readonly TimelineClip[], pointerUs: number, fallbackUs: number, skip = new Set<string>(),
): number {
  const lane = skip.size ? laneClips.filter(clip => !skip.has(clip.clip_id)) : laneClips;
  let low = 0;
  let high = lane.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lane[middle]!.timeline_start_us <= pointerUs) low = middle + 1;
    else high = middle;
  }
  const previous = lane[low - 1];
  const next = lane[low];
  const over = previous && pointerUs < previous.timeline_end_us ? previous : undefined;
  if (over) return pointerUs < (over.timeline_start_us + over.timeline_end_us) / 2 ? over.timeline_start_us : over.timeline_end_us;
  const lastEnd = lane.at(-1)?.timeline_end_us ?? 0;
  if (pointerUs >= lastEnd) return lastEnd;
  const gapStart = Math.max(0, previous?.timeline_end_us ?? 0);
  const gapEnd = next?.timeline_start_us ?? lastEnd;
  return Math.min(Math.max(fallbackUs, gapStart), gapEnd);
}

/** Same insertion point as filtering `skip` first, but without allocating a filtered lane. */
export function trackInsertPointExcluding(
  lane: readonly TimelineClip[], pointerUs: number, fallbackUs: number, skip: ReadonlySet<string>,
): number {
  let low = 0;
  let high = lane.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lane[middle]!.timeline_start_us <= pointerUs) low = middle + 1;
    else high = middle;
  }
  let previousIndex = low - 1;
  while (previousIndex >= 0 && skip.has(lane[previousIndex]!.clip_id)) previousIndex -= 1;
  let nextIndex = low;
  while (nextIndex < lane.length && skip.has(lane[nextIndex]!.clip_id)) nextIndex += 1;
  let lastIndex = lane.length - 1;
  while (lastIndex >= 0 && skip.has(lane[lastIndex]!.clip_id)) lastIndex -= 1;
  const previous = previousIndex >= 0 ? lane[previousIndex] : undefined;
  const next = lane[nextIndex];
  const lastEnd = lastIndex >= 0 ? lane[lastIndex]!.timeline_end_us : 0;
  const over = previous && pointerUs < previous.timeline_end_us ? previous : undefined;
  if (over) return pointerUs < (over.timeline_start_us + over.timeline_end_us) / 2 ? over.timeline_start_us : over.timeline_end_us;
  if (pointerUs >= lastEnd) return lastEnd;
  const gapStart = Math.max(0, previous?.timeline_end_us ?? 0);
  const gapEnd = next?.timeline_start_us ?? lastEnd;
  return Math.min(Math.max(fallbackUs, gapStart), gapEnd);
}
