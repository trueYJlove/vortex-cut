import { feedEndForIndex, initialFeedEnd as initialFeedEndForIndex, type SampleIndex } from "./sample-index.js";

export const BFRAME_LOOKAHEAD = 3;
export const REBUILD_OVERHEAD = 24;

/** Select the bounded feed end needed to release the target's sorted PTS position. */
export function feedEndFor(index: SampleIndex | null, target: number): number {
  if (!index) return target;
  return feedEndForIndex(index, target, BFRAME_LOOKAHEAD);
}

/** Keep the first feed batch bounded, including the optional retry endpoint. */
export function initialFeedEnd(
  index: SampleIndex | null,
  target: number,
  forcedEnd?: number,
): number {
  return initialFeedEndForIndex(index, target, BFRAME_LOOKAHEAD, forcedEnd);
}
