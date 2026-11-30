import type { TimelineClip } from "@aivideo/contracts";

export function firstPossibleOverlap(lane: readonly TimelineClip[], prefixMaxEnd: readonly number[], startUs: number): number {
  let low = 0;
  let high = prefixMaxEnd.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (prefixMaxEnd[middle]! <= startUs) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function laneHasOverlap(
  lane: readonly TimelineClip[],
  prefixMaxEnd: readonly number[],
  skip: ReadonlySet<string>,
  startUs: number,
  endUs: number,
): boolean {
  for (let index = firstPossibleOverlap(lane, prefixMaxEnd, startUs); index < lane.length; index += 1) {
    const clip = lane[index]!;
    if (clip.timeline_start_us >= endUs) break;
    if (!skip.has(clip.clip_id) && clip.timeline_end_us > startUs) return true;
  }
  return false;
}

/** Align a small accidental overlap to a neighboring edge without scanning an entire large track. */
export function flushNearEdge(
  lane: readonly TimelineClip[],
  prefixMaxEnd: readonly number[],
  skip: ReadonlySet<string>,
  startUs: number,
  durationUs: number,
  toleranceUs: number,
): number | null {
  if (!(toleranceUs > 0) || durationUs <= 0) return null;
  const endUs = startUs + durationUs;
  const busy: Array<{ start: number; end: number }> = [];
  for (let index = firstPossibleOverlap(lane, prefixMaxEnd, startUs); index < lane.length; index += 1) {
    const clip = lane[index]!;
    if (clip.timeline_start_us >= endUs) break;
    if (skip.has(clip.clip_id) || clip.timeline_end_us <= startUs) continue;
    const previous = busy.at(-1);
    if (previous && clip.timeline_start_us <= previous.end) previous.end = Math.max(previous.end, clip.timeline_end_us);
    else busy.push({ start: clip.timeline_start_us, end: clip.timeline_end_us });
  }
  const candidates = busy.flatMap(range => [
    { startUs: range.end - durationUs, edgeUs: range.end, deltaUs: range.end - startUs },
    { startUs: range.start - durationUs, edgeUs: range.start, deltaUs: range.start - durationUs - startUs },
  ]).sort((a, b) => Math.abs(a.deltaUs) - Math.abs(b.deltaUs));
  for (const candidate of candidates) {
    if (!candidate.deltaUs || Math.abs(candidate.deltaUs) > toleranceUs || candidate.startUs < 0) continue;
    if (!laneHasOverlap(lane, prefixMaxEnd, skip, candidate.startUs, candidate.startUs + durationUs)) return candidate.startUs;
  }
  return null;
}
