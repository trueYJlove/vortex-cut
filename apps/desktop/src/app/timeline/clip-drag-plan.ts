import type { TimelineClip, TimelineDocument, TimelinePatchOperation, TimelineTrack } from "@aivideo/contracts";
import type { TimelineDropHit } from "./geometry.js";
import { planCompactMainTrack, planMagneticDrop } from "./magnetic-plan.js";
import { noPlan, operationLimitExceeded, kindForClip, compatible, isLocked, intervalsOverlap } from "./clip-drag-plan/conflict.js";
import { firstPossibleOverlap, laneHasOverlap, flushNearEdge } from "./clip-drag-plan/snap.js";
import { mainTrackOwner, linkedRiderClipIdsForDrag, addLinkedRiderCarry } from "./clip-drag-plan/lane-carry.js";
import { newTrackId, addTrackOperation, mergeSpans, removedWidthBefore, mapTimeAfterClosedSpans, trackInsertPoint, trackInsertPointExcluding } from "./clip-drag-plan/free-track.js";

export type TimelineMoveMode = "place" | "insert";

export interface ClipDragPlanInput {
  document: TimelineDocument;
  /** Frozen source group captured at pointerdown. The lead is the grabbed clip. */
  clipIds: readonly string[];
  leadClipId: string;
  /** Desired lead start and the project time under the pointer. */
  leadStartUs: number;
  pointerTimeUs: number;
  /** Actual row/clip hit beneath the pointer. */
  dropHit: TimelineDropHit | null;
  targetTrackId: string | null;
  mode: TimelineMoveMode;
  /** Alt was held at pointerdown. This never changes during the gesture. */
  copyOnStart: boolean;
  /** Preallocated copy ids, in the same order as clipIds. */
  copyIds?: readonly string[];
  mainTrackMagnet: boolean;
  linkageEnabled: boolean;
  /** OpenFilm's near-edge correction is only active while snapping is enabled. */
  snappingEnabled?: boolean;
  flushToleranceUs?: number;
}

export interface ClipDragPlan {
  operations: TimelinePatchOperation[];
  /** Final position of the lead clip or copy. */
  lead: { clipId: string; trackId: string; startUs: number } | null;
  /** Every resulting position, including clips pushed by Insert/Replace. */
  placements: Array<{ clipId: string; trackId: string; startUs: number }>;
  reason?: string;
}

export interface ClipDragIndexes {
  clipsById: Map<string, TimelineClip>;
  clipsByTrack: Map<string, TimelineClip[]>;
  prefixMaxEndByTrack: Map<string, number[]>;
  tracksById: Map<string, TimelineTrack>;
  trackIndexById: Map<string, number>;
  nonMainClips: TimelineClip[];
  ridersByMainClipTrack: Map<string, Map<string, TimelineClip[]>>;
  riderOwnerByClipId: Map<string, string>;
  mainCuts: number[];
  clipsByLinkGroup: Map<string, TimelineClip[]>;
  lockedIds: Set<string>;
}




















/**
 * Build one immutable edit plan from the pointer snapshot. The same plan feeds the ghost and the patch; IDs and
 * modifier semantics are captured at pointerdown, so pointerup cannot commit a different edit than the preview.
 */
export function planClipDrag(input: ClipDragPlanInput): ClipDragPlan {
  return planClipDragWithIndexes(input, buildClipDragIndexes(input.document));
}

/** Reuse document indexes across pointer frames; call again only when the timeline document changes. */
export function createClipDragPlanner(document: TimelineDocument): (input: Omit<ClipDragPlanInput, "document">) => ClipDragPlan {
  const indexes = buildClipDragIndexes(document);
  return input => planClipDragWithIndexes({ ...input, document }, indexes);
}

function buildClipDragIndexes(document: TimelineDocument): ClipDragIndexes {
  const clipsById = new Map<string, TimelineClip>(document.clips.map(clip => [clip.clip_id, clip]));
  const tracksById = new Map(document.tracks.map(track => [track.id, track]));
  const clipsByTrack = new Map<string, TimelineClip[]>();
  for (const clip of document.clips) {
    const lane = clipsByTrack.get(clip.track_id) ?? [];
    lane.push(clip);
    clipsByTrack.set(clip.track_id, lane);
  }
  for (const lane of clipsByTrack.values()) lane.sort((a, b) => a.timeline_start_us - b.timeline_start_us);
  const prefixMaxEndByTrack = new Map<string, number[]>();
  for (const [trackId, lane] of clipsByTrack) {
    let maximum = Number.NEGATIVE_INFINITY;
    prefixMaxEndByTrack.set(trackId, lane.map(clip => {
      maximum = Math.max(maximum, clip.timeline_end_us);
      return maximum;
    }));
  }
  const mainCuts = [...new Set((clipsByTrack.get("V1") ?? []).flatMap(clip => [clip.timeline_start_us, clip.timeline_end_us]))]
    .sort((a, b) => a - b);
  const nonMainClips = document.clips.filter(clip => clip.track_id !== "V1");
  const lockedIds = new Set<string>(document.locked_elements ?? []);
  const ridersByMainClipTrack = new Map<string, Map<string, TimelineClip[]>>();
  const mainClips = clipsByTrack.get("V1") ?? [];
  const riderOwnerByClipId = new Map<string, string>();
  for (const clip of tracksById.get("V1")?.locked ? [] : nonMainClips) {
    if (lockedIds.has(clip.clip_id) || tracksById.get(clip.track_id)?.locked) continue;
    const owner = mainTrackOwner(mainClips, mainCuts, clip.timeline_start_us, clip.timeline_end_us);
    if (!owner) continue;
    riderOwnerByClipId.set(clip.clip_id, owner.clip_id);
    let byTrack = ridersByMainClipTrack.get(owner.clip_id);
    if (!byTrack) {
      byTrack = new Map();
      ridersByMainClipTrack.set(owner.clip_id, byTrack);
    }
    const riders = byTrack.get(clip.track_id) ?? [];
    riders.push(clip);
    byTrack.set(clip.track_id, riders);
  }
  for (const byTrack of ridersByMainClipTrack.values()) {
    for (const riders of byTrack.values()) riders.sort((left, right) => left.timeline_start_us - right.timeline_start_us);
  }
  const clipsByLinkGroup = new Map<string, TimelineClip[]>();
  for (const clip of document.clips) if (clip.link_group_id) {
    const group = clipsByLinkGroup.get(clip.link_group_id) ?? [];
    group.push(clip);
    clipsByLinkGroup.set(clip.link_group_id, group);
  }
  return {
    clipsById,
    clipsByTrack,
    prefixMaxEndByTrack,
    tracksById,
    trackIndexById: new Map(document.tracks.map((track, index) => [track.id, index])),
    nonMainClips,
    ridersByMainClipTrack,
    riderOwnerByClipId,
    mainCuts,
    clipsByLinkGroup,
    lockedIds,
  };
}

function planClipDragWithIndexes(input: ClipDragPlanInput, indexes: ClipDragIndexes): ClipDragPlan {
  // OpenFilm serializes edit-plan timeline values through sec(ms), which rounds
  // every pointer-derived position to whole milliseconds (timeline-edit.ts:548).
  // Keep Vortex's microsecond model, but quantize the gesture coordinates at
  // the planner boundary so previews, placements, and committed patches agree.
  const toOpenFilmMillisecond = (timeUs: number) => Math.round(timeUs / 1_000) * 1_000;
  input = {
    ...input,
    leadStartUs: toOpenFilmMillisecond(input.leadStartUs),
    pointerTimeUs: toOpenFilmMillisecond(input.pointerTimeUs),
  };
  const { document, leadClipId } = input;
  const { clipsById, clipsByTrack, prefixMaxEndByTrack, tracksById, trackIndexById, nonMainClips, clipsByLinkGroup, lockedIds } = indexes;
  const lead = clipsById.get(leadClipId);
  if (!lead) return noPlan("片段已不存在");
  const sources = [...new Map(input.clipIds.map(id => [id, clipsById.get(id)] as const))]
    .map(([, clip]) => clip).filter((clip): clip is TimelineClip => Boolean(clip));
  if (!sources.some(clip => clip.clip_id === leadClipId)) sources.unshift(lead);
  if (sources.some(clip => isLocked(lockedIds, tracksById, clip))) return noPlan("片段或所在轨道已锁定");
  const oneLinkedGroup = Boolean(lead.link_group_id && sources.every(source => source.link_group_id === lead.link_group_id));
  const grouped = sources.length > 1;
  const copyIds = input.copyIds ?? [];
  if (input.copyOnStart && copyIds.length !== sources.length) return noPlan("复制目标未预分配");

  const hit = input.dropHit;
  let targetTrackId = input.targetTrackId ?? lead.track_id;
  let insertAtUs: number | null = null;
  let replaceTarget: TimelineClip | null = null;
  let openLane = false;
  let laneAnchor = hit?.trackId ?? null;
  let explicitInsert = false;

  if (hit) {
    const outerRow = hit.rowIndex < 0 || hit.rowIndex >= document.tracks.length;
    if (hit.band !== "body" && (!input.copyOnStart || outerRow)) {
      openLane = true;
      if (!laneAnchor) {
        const sameKind = document.tracks.filter(track => track.kind === kindForClip(lead));
        laneAnchor = hit.band === "above" ? sameKind[0]?.id ?? null : sameKind.at(-1)?.id ?? null;
      }
    } else if (!input.copyOnStart && hit.band === "body" && hit.clipId && hit.zone) {
      const target = clipsById.get(hit.clipId);
      if (!target || (!grouped && sources.some(clip => clip.clip_id === target.clip_id))) return noPlan("无效的落点片段");
      targetTrackId = target.track_id;
      if (target.asset_kind === "audio" !== (lead.asset_kind === "audio")) return noPlan("片段类型与目标轨道不匹配");
      // OpenFilm grouped drags ignore single-clip before/after/Replace hit zones and use the common lane delta.
      if (!grouped) {
        if (hit.zone === "before") { insertAtUs = target.timeline_start_us; explicitInsert = true; }
        else if (hit.zone === "after") { insertAtUs = target.timeline_end_us; explicitInsert = true; }
        else if (hit.zone === "replace") replaceTarget = target;
      }
    } else if (hit.trackId) {
      // OpenFilm resolves a row-edge Alt-copy against the lane under the pointer;
      // group members then keep their relative lane offsets from that lead lane.
      targetTrackId = hit.trackId;
    }
  }

  const operations: TimelinePatchOperation[] = [];
  const reservedTrackIds = new Set<string>();
  const destBySourceTrack = new Map<string, string>();
  const distinctSourceTracks = [...new Set(sources.map(clip => clip.track_id))]
    .sort((a, b) => (trackIndexById.get(a) ?? Number.MAX_SAFE_INTEGER) - (trackIndexById.get(b) ?? Number.MAX_SAFE_INTEGER));
  if (!openLane) {
    const targetTrack = tracksById.get(targetTrackId);
    if (!targetTrack || !compatible(targetTrack, lead)) return noPlan("片段与目标轨道类型不匹配");
    if (targetTrack.locked) return noPlan("目标轨道已锁定");
    if (grouped) {
      const leadIndex = trackIndexById.get(lead.track_id);
      const targetIndex = trackIndexById.get(targetTrackId);
      if (leadIndex === undefined || targetIndex === undefined) return noPlan("组合落点轨道不存在");
      const laneDelta = targetIndex - leadIndex;
      for (const sourceTrackId of distinctSourceTracks) {
        const sourceIndex = trackIndexById.get(sourceTrackId);
        const destination = sourceIndex === undefined ? undefined : document.tracks[sourceIndex + laneDelta];
        const representative = sources.find(source => source.track_id === sourceTrackId)!;
        if (!destination || !compatible(destination, representative)) return noPlan("组合落点超出兼容轨道范围");
        if (destination.locked) return noPlan("组合落点包含锁定轨道");
        destBySourceTrack.set(sourceTrackId, destination.id);
      }
      targetTrackId = destBySourceTrack.get(lead.track_id) ?? targetTrackId;
    } else {
      for (const sourceTrackId of distinctSourceTracks) destBySourceTrack.set(sourceTrackId, sourceTrackId === lead.track_id ? targetTrackId : sourceTrackId);
    }
  } else {
    // The row is only an insertion anchor here: OpenFilm lets a track be opened
    // immediately above/below a locked row. The new lane is writable; only body
    // drops target the locked track itself and are rejected in the non-openLane path.
    const hitIndex = hit?.rowIndex ?? -1;
    const atTop = Boolean(hit && hit.rowIndex < 0);
    const atBottom = Boolean(hit && hit.rowIndex >= document.tracks.length);
    const insertionIndex = atTop ? 0 : atBottom ? document.tracks.length : Math.max(0, hitIndex + (hit?.band === "below" ? 1 : 0));
    const wantedSide: "before" | "after" = atTop || hit?.band === "above" ? "before" : "after";
    const lastAfterAnchor = new Map<string, string>();
    const beforeGroups = new Map<string, Array<{ kind: "video" | "audio"; id: string; anchorId: string }>>();
    for (const sourceTrackId of distinctSourceTracks) {
      const representative = sources.find(source => source.track_id === sourceTrackId)!;
      const kind = kindForClip(representative);
      const sameKind = document.tracks.filter(track => track.kind === kind);
      if (!sameKind.length) return noPlan("找不到可创建相邻轨道的位置");
      const before = sameKind.filter(track => (trackIndexById.get(track.id) ?? -1) >= insertionIndex);
      const after = sameKind.filter(track => (trackIndexById.get(track.id) ?? Number.MAX_SAFE_INTEGER) < insertionIndex);
      let anchor: TimelineTrack;
      let side = wantedSide;
      if (side === "before" && before.length) anchor = before[0]!;
      else if (side === "after" && after.length) anchor = after.at(-1)!;
      else if (before.length) { anchor = before[0]!; side = "before"; }
      else { anchor = after.at(-1) ?? sameKind.at(-1)!; side = "after"; }
      // A1 is fixed at the top of the audio stack; Core deliberately cannot insert an audio lane before it.
      if (kind === "audio" && side === "before" && anchor.id === "A1") side = "after";
      let anchorId = anchor.id;
      const afterKey = `${kind}:${anchor.id}`;
      if (side === "after" && lastAfterAnchor.has(afterKey)) anchorId = lastAfterAnchor.get(afterKey)!;
      const id = newTrackId(document, kind, reservedTrackIds);
      reservedTrackIds.add(id);
      if (side === "before") {
        const key = `${kind}:${anchor.id}`;
        const group = beforeGroups.get(key) ?? [];
        group.push({ kind, id, anchorId: anchor.id });
        beforeGroups.set(key, group);
      } else {
        operations.push({ op: "add_track", kind, track_id: id, after_track_id: anchorId });
        lastAfterAnchor.set(afterKey, id);
      }
      destBySourceTrack.set(sourceTrackId, id);
    }
    // Build each above-row run bottom-up, chaining each insertion before the lane already opened below it.
    for (const group of beforeGroups.values()) {
      let anchorId = group[0]!.anchorId;
      for (const request of [...group].reverse()) {
        operations.push({ op: "add_track", kind: request.kind, track_id: request.id, before_track_id: anchorId });
        anchorId = request.id;
      }
    }
    targetTrackId = destBySourceTrack.get(lead.track_id) ?? targetTrackId;
  }
  if (replaceTarget && (replaceTarget.track_id !== targetTrackId || isLocked(lockedIds, tracksById, replaceTarget))) {
    return noPlan("替换目标或所在轨道已锁定");
  }

  const effectiveMode = explicitInsert ? "insert" : (input.copyOnStart || openLane) ? "place" : input.mode;
  const movingIds = new Set(sources.map(clip => clip.clip_id));
  const duration = (clip: TimelineClip) => clip.timeline_end_us - clip.timeline_start_us;
  const offsets = new Map(sources.map(clip => [clip.clip_id, clip.timeline_start_us - lead.timeline_start_us]));
  let targetStart = replaceTarget ? replaceTarget.timeline_start_us : insertAtUs ?? Math.max(0, input.leadStartUs);
  if (!grouped && !openLane) destBySourceTrack.set(lead.track_id, targetTrackId);

  const canFlushNearEdge = input.snappingEnabled === true && effectiveMode === "place" && !openLane && !explicitInsert &&
    !replaceTarget && sources.length === 1 && !(input.mainTrackMagnet && targetTrackId === "V1");
  if (canFlushNearEdge && input.flushToleranceUs && input.flushToleranceUs > 0) {
    const lane = clipsByTrack.get(targetTrackId) ?? [];
    const prefix = prefixMaxEndByTrack.get(targetTrackId) ?? [];
    const skip = input.copyOnStart ? new Set<string>() : movingIds;
    targetStart = flushNearEdge(lane, prefix, skip, targetStart, duration(lead), input.flushToleranceUs) ?? targetStart;
  }

  const copyInsertsOnMain = input.copyOnStart && input.mainTrackMagnet && targetTrackId === "V1" && !replaceTarget;
  const translatingGroup = sources.length > 1 && new Set(sources.map(source => source.track_id)).size > 1 &&
    sources.every(source => (destBySourceTrack.get(source.track_id) ?? targetTrackId) === source.track_id);
  const magneticMainGroup = !input.copyOnStart && !replaceTarget && !explicitInsert && effectiveMode === "place" && !translatingGroup && input.mainTrackMagnet &&
    targetTrackId === "V1" && sources.length > 1 && sources.some(source => (destBySourceTrack.get(source.track_id) ?? targetTrackId) === "V1");
  const magneticLinkedToMain = !input.copyOnStart && !replaceTarget && !explicitInsert && input.mainTrackMagnet &&
    targetTrackId === "V1" && oneLinkedGroup && !grouped;
  const mainCopySources = copyInsertsOnMain
    ? sources.filter(clip => (destBySourceTrack.get(clip.track_id) ?? targetTrackId) === "V1").sort((a, b) => a.timeline_start_us - b.timeline_start_us)
    : [];
  const mainInsertAtUs = copyInsertsOnMain ? trackInsertPoint(clipsByTrack.get("V1") ?? [], input.pointerTimeUs, targetStart) : null;

  const proposed = new Map(sources.map(clip => [clip.clip_id, {
    track_id: destBySourceTrack.get(clip.track_id) ?? targetTrackId,
    timeline_start_us: Math.max(0, targetStart + (offsets.get(clip.clip_id) ?? 0)),
  }]));
  const proposedIntervalsByTrack = new Map<string, Array<{ start: number; end: number }>>();
  for (const source of sources) {
    const position = proposed.get(source.clip_id)!;
    const intervals = proposedIntervalsByTrack.get(position.track_id) ?? [];
    intervals.push({ start: position.timeline_start_us, end: position.timeline_start_us + duration(source) });
    proposedIntervalsByTrack.set(position.track_id, intervals);
  }
  for (const intervals of proposedIntervalsByTrack.values()) {
    intervals.sort((a, b) => a.start - b.start);
    if (intervals.some((item, index) => index > 0 && item.start < intervals[index - 1]!.end)) return noPlan("组合内部片段会重叠");
  }
  if (mainInsertAtUs != null) {
    let cursor = mainInsertAtUs;
    const deltaByLinkGroup = new Map<string, number>();
    for (const source of mainCopySources) {
      const place = proposed.get(source.clip_id)!;
      const delta = cursor - place.timeline_start_us;
      place.timeline_start_us = cursor;
      if (source.link_group_id && !deltaByLinkGroup.has(source.link_group_id)) deltaByLinkGroup.set(source.link_group_id, delta);
      cursor += duration(source);
    }
    for (const source of sources) {
      if (source.track_id === "V1" || !source.link_group_id) continue;
      const delta = deltaByLinkGroup.get(source.link_group_id);
      if (delta !== undefined) proposed.get(source.clip_id)!.timeline_start_us = Math.max(0, proposed.get(source.clip_id)!.timeline_start_us + delta);
    }
  }
  const conflictTracks = new Set<string>();
  const magnetOwnsMainTarget = !replaceTarget && !explicitInsert && input.mainTrackMagnet && targetTrackId === "V1" &&
    sources.length === 1 &&
    (lead.track_id === "V1" || targetTrackId === "V1");
  if (!openLane && !replaceTarget && effectiveMode === "place" && !magneticMainGroup && !magneticLinkedToMain && !magnetOwnsMainTarget) {
    const proposedByTrack = new Map<string, Array<{ start: number; end: number }>>();
    for (const clip of sources) {
      const place = proposed.get(clip.clip_id)!;
      if (input.copyOnStart && copyInsertsOnMain && place.track_id === "V1") continue;
      const bucket = proposedByTrack.get(place.track_id) ?? [];
      bucket.push({ start: place.timeline_start_us, end: place.timeline_start_us + duration(clip) });
      proposedByTrack.set(place.track_id, bucket);
    }
    const baseByTrack = new Map<string, Array<{ start: number; end: number }>>();
    if (proposedByTrack.size) for (const item of document.clips) {
      if ((!input.copyOnStart && movingIds.has(item.clip_id)) || !proposedByTrack.has(item.track_id)) continue;
      const intervals = baseByTrack.get(item.track_id) ?? [];
      intervals.push({ start: item.timeline_start_us, end: item.timeline_end_us });
      baseByTrack.set(item.track_id, intervals);
    }
    for (const [trackId, intervals] of proposedByTrack) {
      const baseIntervals = baseByTrack.get(trackId) ?? [];
      if (intervals.length === 1) {
        const proposedInterval = intervals[0]!;
        if (baseIntervals.some(other => proposedInterval.start < other.end && other.start < proposedInterval.end)) conflictTracks.add(trackId);
      } else {
        baseIntervals.sort((a, b) => a.start - b.start);
        intervals.sort((a, b) => a.start - b.start);
        if (intervals.some((item, index) => index > 0 && item.start < intervals[index - 1]!.end)) conflictTracks.add(trackId);
        if (intervals.some(item => intervalsOverlap(baseIntervals, item.start, item.end))) conflictTracks.add(trackId);
      }
    }
  }
  const hasConflict = conflictTracks.size > 0;

  if (hasConflict) {
    const orderedConflicts = [...conflictTracks].sort((a, b) =>
      (trackIndexById.get(a) ?? Number.MAX_SAFE_INTEGER) - (trackIndexById.get(b) ?? Number.MAX_SAFE_INTEGER));
    for (const sourceTrackId of orderedConflicts) {
      const representative = sources.find(clip => (destBySourceTrack.get(clip.track_id) ?? targetTrackId) === sourceTrackId)!;
      const kind = kindForClip(representative);
      const existingTarget = tracksById.get(sourceTrackId);
      const anchor = tracksById.has(sourceTrackId) ? sourceTrackId : document.tracks.find(track => track.kind === kind)?.id;
      if (!anchor) return noPlan("找不到可创建相邻轨道的位置");
      const id = newTrackId(document, kind, reservedTrackIds);
      reservedTrackIds.add(id);
      operations.push(addTrackOperation(document, kind, anchor, id));
      for (const source of sources) {
        const current = destBySourceTrack.get(source.track_id) ?? targetTrackId;
        if (current === sourceTrackId) destBySourceTrack.set(source.track_id, id);
      }
      if (existingTarget?.locked) return noPlan("目标轨道已锁定");
    }
    for (const source of sources) {
      const place = proposed.get(source.clip_id)!;
      place.track_id = destBySourceTrack.get(source.track_id) ?? targetTrackId;
    }
  }

  if (input.copyOnStart) {
    const copies = sources.map((source, index) => ({
      item_kind: "clip" as const,
      source_id: source.clip_id,
      copy_id: copyIds[index]! as TimelineClip["clip_id"],
      timeline_start_us: proposed.get(source.clip_id)!.timeline_start_us,
      track_id: destBySourceTrack.get(source.track_id) ?? targetTrackId,
    }));
    operations.push({ op: "duplicate_timeline_items", copies });
    const duplicatePlacements = copies.map(copy => ({ clipId: copy.copy_id, trackId: copy.track_id, startUs: copy.timeline_start_us }));
    if (mainInsertAtUs != null && mainCopySources.length > 0) {
      const insertWidth = mainCopySources.reduce((sum, source) => sum + duration(source), 0);
      // When the project is only V1 clips, no external riders, captions, or explicit links
      // can participate. Ripple the already-sorted V1 suffix directly instead of materializing
      // the main delta map and then mapping its placements a second time on every drag frame.
      if (!nonMainClips.length && !document.captions.length && !clipsByLinkGroup.size) {
        if (tracksById.get("V1")?.locked) return noPlan("主轨已锁定");
        const main = clipsByTrack.get("V1") ?? [];
        let low = 0;
        let high = main.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (main[middle]!.timeline_start_us < mainInsertAtUs) low = middle + 1;
          else high = middle;
        }
        const shiftedPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number }> = [];
        const shiftedGhosts: Array<{ clipId: string; trackId: string; startUs: number }> = [];
        for (let index = low; index < main.length; index += 1) {
          const item = main[index]!;
          if (lockedIds.has(item.clip_id)) return noPlan("主轨插入会移动锁定或无法同步的链接片段");
          const startUs = item.timeline_start_us + insertWidth;
          shiftedPlacements.push({ clip_id: item.clip_id, timeline_start_us: startUs });
          shiftedGhosts.push({ clipId: item.clip_id, trackId: "V1", startUs });
        }
        if (shiftedPlacements.length) operations.push({ op: "position_clips", placements: shiftedPlacements });
        const allPlacements = [...duplicatePlacements, ...shiftedGhosts];
        const leadCopy = copies[sources.findIndex(clip => clip.clip_id === leadClipId)] ?? copies[0]!;
        if (operationLimitExceeded(operations)) return noPlan("一次编辑的操作超过上限");
        return { operations, placements: allPlacements, lead: { clipId: leadCopy.copy_id, trackId: leadCopy.track_id, startUs: leadCopy.timeline_start_us } };
      }
      const deltaById = new Map<string, number>();
      const assignLinkedGroup = (clip: TimelineClip, delta: number): boolean => {
        const members = clip.link_group_id ? clipsByLinkGroup.get(clip.link_group_id) ?? [clip] : [clip];
        for (const member of members) {
          const previous = deltaById.get(member.clip_id);
          if (previous !== undefined && previous !== delta) return false;
          if (delta && (isLocked(lockedIds, tracksById, member) || member.timeline_start_us + delta < 0)) return false;
        }
        for (const member of members) deltaById.set(member.clip_id, delta);
        return true;
      };
      const main = clipsByTrack.get("V1") ?? [];
      if (tracksById.get("V1")?.locked) return noPlan("主轨已锁定");
      for (const host of main) {
        const delta = host.timeline_start_us >= mainInsertAtUs ? insertWidth : 0;
        if (delta && !assignLinkedGroup(host, delta)) return noPlan("主轨插入会移动锁定或无法同步的链接片段");
      }
      const cuts: number[] = [];
      for (const clip of main) {
        if (cuts.at(-1) !== clip.timeline_start_us) cuts.push(clip.timeline_start_us);
        if (cuts.at(-1) !== clip.timeline_end_us) cuts.push(clip.timeline_end_us);
      }
      if (input.linkageEnabled) for (const rider of nonMainClips) {
        if (rider.track_id === "V1" || deltaById.has(rider.clip_id)) continue;
        const owner = mainTrackOwner(main, cuts, rider.timeline_start_us, rider.timeline_end_us);
        const delta = owner ? deltaById.get(owner.clip_id) ?? 0 : 0;
        if (delta && !assignLinkedGroup(rider, delta)) return noPlan("联动片段无法安全移动");
      }
      const shiftedPlacements = [...deltaById].flatMap(([id, delta]) => {
        if (!delta) return [];
        const item = clipsById.get(id);
        if (!item) return [];
        const startUs = item.timeline_start_us + delta;
        return [{ clip_id: item.clip_id, timeline_start_us: startUs }];
      });
      if (shiftedPlacements.length) operations.push({ op: "position_clips", placements: shiftedPlacements });
      if (input.linkageEnabled && !tracksById.get("C1")?.locked) for (const caption of document.captions) {
        if (caption.source_clip_id) continue;
        const owner = mainTrackOwner(main, cuts, caption.start_us, caption.end_us);
        const delta = owner ? deltaById.get(owner.clip_id) ?? 0 : 0;
        if (delta) operations.push({ op: "set_caption_timing", caption_id: caption.caption_id, start_us: caption.start_us + delta, end_us: caption.end_us + delta });
      }
      const allPlacements = [...duplicatePlacements, ...shiftedPlacements.map(item => ({
        clipId: item.clip_id,
        trackId: clipsById.get(item.clip_id)!.track_id,
        startUs: item.timeline_start_us,
      }))];
      const leadCopy = copies[sources.findIndex(clip => clip.clip_id === leadClipId)] ?? copies[0]!;
      if (operationLimitExceeded(operations)) return noPlan("一次编辑的操作超过上限");
      return { operations, placements: allPlacements, lead: { clipId: leadCopy.copy_id, trackId: leadCopy.track_id, startUs: leadCopy.timeline_start_us } };
    }
    const leadCopy = copies[sources.findIndex(clip => clip.clip_id === leadClipId)] ?? copies[0]!;
    if (operationLimitExceeded(operations)) return noPlan("一次编辑的操作超过上限");
    return { operations, placements: duplicatePlacements, lead: { clipId: leadCopy.copy_id, trackId: leadCopy.track_id, startUs: leadCopy.timeline_start_us } };
  }

  const magneticLinkedOffMain = !replaceTarget && !explicitInsert && effectiveMode === "place" && input.mainTrackMagnet &&
    lead.track_id === "V1" && targetTrackId !== "V1" && sources.some(source => source.track_id === "V1");
  if (magneticLinkedOffMain) {
    const mainSpans = sources.filter(source => source.track_id === "V1").map(source => ({ start: source.timeline_start_us, end: source.timeline_end_us }));
    const remaining: TimelineDocument = { ...document, clips: document.clips.filter(clip => !movingIds.has(clip.clip_id)) };
    const compact = planCompactMainTrack(remaining, input.linkageEnabled, mainSpans);
    if (compact.reason) return noPlan(compact.reason);
    const positionsById = new Map<string, { clip_id: TimelineClip["clip_id"]; timeline_start_us: number; track_id?: string }>();
    const otherOperations = compact.operations.filter(operation => {
      if (operation.op !== "position_clips") return true;
      for (const placement of operation.placements) positionsById.set(placement.clip_id, placement);
      return false;
    });
    for (const source of sources) positionsById.set(source.clip_id, {
      clip_id: source.clip_id,
      timeline_start_us: Math.max(0, targetStart + (offsets.get(source.clip_id) ?? 0)),
      track_id: destBySourceTrack.get(source.track_id) ?? targetTrackId,
    });
    const placedOps = [...positionsById.values()];
    const allOperations = [...operations, ...(placedOps.length ? [{ op: "position_clips" as const, placements: placedOps }] : []), ...otherOperations];
    const carried = addLinkedRiderCarry(document, allOperations, input.linkageEnabled, indexes, movingIds);
    const leadPosition = carried.placements.find(item => item.clipId === leadClipId) ?? { clipId: leadClipId, trackId: targetTrackId, startUs: targetStart };
    if (operationLimitExceeded(carried.operations)) return noPlan("一次编辑的操作超过上限");
    return { operations: carried.operations, placements: carried.placements, lead: leadPosition };
  }

  // A group dropped onto V1 inserts its V1 members as one packed main-track transaction, even when
  // the group started on other lanes. Linked riders are planned against the final main order.
  if (magneticMainGroup) {
    if (tracksById.get("V1")?.locked) return noPlan("主轨已锁定或不存在");
    const mainSources = sources.filter(source => (destBySourceTrack.get(source.track_id) ?? targetTrackId) === "V1");
    const mainSpans = mergeSpans(sources.filter(source => source.track_id === "V1")
      .map(source => ({ start: source.timeline_start_us, end: source.timeline_end_us })));
    const rest = clipsByTrack.get("V1")!.filter(clip => !movingIds.has(clip.clip_id));
    let minimumOffsetUs = 0;
    for (const offset of offsets.values()) minimumOffsetUs = Math.min(minimumOffsetUs, offset);
    const originalInsertAtUs = trackInsertPointExcluding(
      rest,
      input.pointerTimeUs,
      Math.max(0, targetStart + minimumOffsetUs),
      movingIds,
    );
    const insertAtUs = mapTimeAfterClosedSpans(originalInsertAtUs, mainSpans);
    const closeWidthBefore = removedWidthBefore(mainSpans);
    const orderedMainSources = [...mainSources].sort((a, b) => a.timeline_start_us - b.timeline_start_us);
    const mainSourceIds = new Set(mainSources.map(source => source.clip_id));
    const packedDurationUs = orderedMainSources.reduce((sum, source) => sum + duration(source), 0);
    // Every retained main clip at/after a removed V1 source span changes position;
    // build the patch list directly instead of allocating a 10k-entry Map and then
    // traversing it again to filter unchanged placements.
    const positionPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number; track_id?: string }> = [];

    for (const clip of rest) {
      const afterCloseUs = clip.timeline_start_us - closeWidthBefore(clip.timeline_start_us);
      const startUs = afterCloseUs >= insertAtUs ? afterCloseUs + packedDurationUs : afterCloseUs;
      if (startUs === clip.timeline_start_us) continue;
      if (isLocked(lockedIds, tracksById, clip)) return noPlan("主轨磁吸插入会移动锁定片段");
      positionPlacements.push({ clip_id: clip.clip_id, timeline_start_us: startUs });
    }

    let cursor = insertAtUs;
    let leadStart: number | null = null;
    for (const source of orderedMainSources) {
      if (source.clip_id === leadClipId) leadStart = cursor;
      if (source.track_id !== "V1" || cursor !== source.timeline_start_us) {
        positionPlacements.push({
          clip_id: source.clip_id,
          ...(source.track_id === "V1" ? {} : { track_id: "V1" }),
          timeline_start_us: cursor,
        });
      }
      cursor += duration(source);
    }
    leadStart ??= Math.max(0, insertAtUs - minimumOffsetUs);
    for (const source of sources) {
      if (mainSourceIds.has(source.clip_id)) continue;
      const destination = destBySourceTrack.get(source.track_id) ?? targetTrackId;
      const startUs = Math.max(0, leadStart + (offsets.get(source.clip_id) ?? 0));
      if (destination !== source.track_id || startUs !== source.timeline_start_us) {
        positionPlacements.push({ clip_id: source.clip_id, track_id: destination, timeline_start_us: startUs });
      }
    }

    // Common large main-only groups need only one linear pass; avoid building the rider/caption indexes for them.
    if (!indexes.nonMainClips.length && !document.captions.length && !clipsByLinkGroup.size && mainSources.length === sources.length) {
      const plannedOperations: TimelinePatchOperation[] = [
        ...operations,
        ...(positionPlacements.length ? [{ op: "position_clips" as const, placements: positionPlacements }] : []),
      ];
      if (operationLimitExceeded(plannedOperations)) return noPlan("一次编辑的操作超过上限");
      const placements = positionPlacements.map(item => ({
        clipId: item.clip_id,
        trackId: item.track_id ?? clipsById.get(item.clip_id)?.track_id ?? "V1",
        startUs: item.timeline_start_us,
      }));
      return {
        operations: plannedOperations,
        placements,
        lead: placements.find(item => item.clipId === leadClipId) ?? { clipId: leadClipId, trackId: targetTrackId, startUs: leadStart },
      };
    }

    const plannedOperations: TimelinePatchOperation[] = [
      ...operations,
      ...(positionPlacements.length ? [{ op: "position_clips" as const, placements: positionPlacements }] : []),
    ];
    const carried = addLinkedRiderCarry(document, plannedOperations, input.linkageEnabled, indexes, movingIds);
    if (operationLimitExceeded(carried.operations)) return noPlan("一次编辑的操作超过上限");
    const leadPosition = carried.placements.find(item => item.clipId === leadClipId) ?? {
      clipId: leadClipId,
      trackId: targetTrackId,
      startUs: leadStart,
    };
    return { operations: carried.operations, placements: carried.placements, lead: leadPosition };
  }

  // Main-track magnet has its own canonical reorder/rider planner. Explicit clip edges and Replace are handled below.
  if (!replaceTarget && !explicitInsert && !hasConflict && input.mainTrackMagnet && sources.length === 1 &&
      (lead.track_id === "V1" || targetTrackId === "V1")) {
    const magnetic = planMagneticDrop(document, lead.clip_id, targetTrackId, input.pointerTimeUs, targetStart, input.linkageEnabled);
    if (magnetic.reason) return noPlan(magnetic.reason);
    const positions = magnetic.operations.flatMap(operation => operation.op === "position_clip"
      ? [{ clipId: operation.clip_id, trackId: operation.track_id ?? lead.track_id, startUs: operation.timeline_start_us }]
      : operation.op === "position_clips" ? operation.placements.map(item => ({
        clipId: item.clip_id,
        trackId: item.track_id ?? clipsById.get(item.clip_id)?.track_id ?? lead.track_id,
        startUs: item.timeline_start_us,
      })) : []);
    const moved = positions.find(item => item.clipId === lead.clip_id) ?? { clipId: lead.clip_id, trackId: targetTrackId, startUs: targetStart };
    return { operations: magnetic.operations, placements: positions, lead: moved };
  }

  if (!replaceTarget && effectiveMode === "place") {
    const placements = sources.flatMap(source => {
      const position = proposed.get(source.clip_id)!;
      if (position.track_id === source.track_id && position.timeline_start_us === source.timeline_start_us) return [];
      return [{ clip_id: source.clip_id, track_id: position.track_id, timeline_start_us: position.timeline_start_us }];
    });
    if (placements.length) operations.push({ op: "position_clips", placements });
    const leadPosition = proposed.get(leadClipId as TimelineClip["clip_id"])!;
    const carried = input.linkageEnabled && sources.some(source => source.track_id === "V1")
      ? addLinkedRiderCarry(document, operations, true, indexes, movingIds)
      : { operations, placements: placements.map(item => ({ clipId: item.clip_id, trackId: item.track_id, startUs: item.timeline_start_us })) };
    if (operationLimitExceeded(carried.operations)) return noPlan("一次编辑的操作超过上限");
    return {
      operations: carried.operations,
      placements: carried.placements,
      lead: carried.placements.find(item => item.clipId === leadClipId) ?? { clipId: leadClipId, trackId: leadPosition.track_id, startUs: leadPosition.timeline_start_us },
    };
  }

  // A single implicit Insert on its existing non-main lane only closes the source gap,
  // opens the same width at the insertion point, and places the source there. Avoid building
  // a full base-position Map and scanning it in separate close/insert/change passes; the lane
  // index is sorted, so each unaffected clip can be resolved and emitted in one linear pass.
  if (!replaceTarget && !input.copyOnStart && !openLane && effectiveMode === "insert" && insertAtUs === null &&
      sources.length === 1 && lead.track_id === targetTrackId && targetTrackId !== "V1" && !clipsByLinkGroup.size) {
    const lane = clipsByTrack.get(targetTrackId) ?? [];
    const leadDuration = duration(lead);
    const sourceEndUs = lead.timeline_end_us;
    let insertionStartUs = trackInsertPointExcluding(lane, input.pointerTimeUs, targetStart, movingIds);
    if (insertionStartUs >= sourceEndUs) insertionStartUs -= leadDuration;
    else if (insertionStartUs > lead.timeline_start_us) insertionStartUs = lead.timeline_start_us;

    const changed: Array<{ clip_id: TimelineClip["clip_id"]; track_id: string; timeline_start_us: number }> = [];
    const placements: Array<{ clipId: string; trackId: string; startUs: number }> = [];
    for (const item of lane) {
      if (item.clip_id === lead.clip_id) continue;
      let startUs = item.timeline_start_us;
      if (item.timeline_start_us >= sourceEndUs) {
        if (isLocked(lockedIds, tracksById, item)) return noPlan("Insert 会移动锁定片段");
        startUs = Math.max(0, startUs - leadDuration);
      }
      if (startUs >= insertionStartUs) {
        if (isLocked(lockedIds, tracksById, item)) return noPlan("Insert 会移动锁定片段");
        startUs += leadDuration;
      }
      if (startUs === item.timeline_start_us) continue;
      changed.push({ clip_id: item.clip_id, track_id: item.track_id, timeline_start_us: startUs });
      placements.push({ clipId: item.clip_id, trackId: item.track_id, startUs });
    }
    if (insertionStartUs !== lead.timeline_start_us) {
      changed.push({ clip_id: lead.clip_id, track_id: targetTrackId, timeline_start_us: insertionStartUs });
      placements.push({ clipId: lead.clip_id, trackId: targetTrackId, startUs: insertionStartUs });
    }
    const operations: TimelinePatchOperation[] = changed.length ? [{ op: "position_clips", placements: changed }] : [];
    const carried = input.linkageEnabled
      ? addLinkedRiderCarry(document, operations, true, indexes, movingIds)
      : { operations, placements: placements };
    if (operationLimitExceeded(carried.operations)) return noPlan("一次编辑的操作超过上限");
    return {
      operations: carried.operations,
      placements: carried.placements,
      lead: carried.placements.find(item => item.clipId === lead.clip_id) ?? { clipId: lead.clip_id, trackId: targetTrackId, startUs: insertionStartUs },
    };
  }

  const removedIds = new Set(movingIds);
  if (replaceTarget) removedIds.add(replaceTarget.clip_id);
  const movedStarts = new Map<string, { track_id: string; timeline_start_us: number }>(sources.map(source => [source.clip_id, {
    track_id: destBySourceTrack.get(source.track_id) ?? targetTrackId,
    timeline_start_us: Math.max(0, targetStart + (offsets.get(source.clip_id) ?? 0)),
  }]));
  const closeEverySourceTrack = effectiveMode === "insert" && insertAtUs == null;
  const closeMainTrack = input.mainTrackMagnet && sources.some(source => source.track_id === "V1");
  const closedTrackIds = new Set(sources.filter(source => closeEverySourceTrack || (closeMainTrack && source.track_id === "V1")).map(source => source.track_id));
  const affectedTrackIds = new Set([targetTrackId, ...closedTrackIds, ...[...movedStarts.values()].map(item => item.track_id)]);
  const base = new Map<string, { track_id: string; timeline_start_us: number }>();
  for (const trackId of affectedTrackIds) for (const clip of clipsByTrack.get(trackId) ?? []) {
    if (removedIds.has(clip.clip_id)) continue;
    base.set(clip.clip_id, { track_id: clip.track_id, timeline_start_us: clip.timeline_start_us });
  }
  const spanStart = Math.min(...[...movedStarts.values()].map(item => item.timeline_start_us));
  const spanEnd = Math.max(...sources.map(source => movedStarts.get(source.clip_id)!.timeline_start_us + duration(source)));
  let spanWidth = spanEnd - spanStart;

  if (replaceTarget) {
    const diff = duration(lead) - duration(replaceTarget);
    const ripple = diff > 0 || (replaceTarget.track_id === "V1" && input.mainTrackMagnet && diff !== 0);
    if (ripple) for (const [id, position] of base) {
      const item = clipsById.get(id)!;
      if (position.track_id !== targetTrackId || item.timeline_start_us < replaceTarget.timeline_end_us || diff === 0) continue;
      if (isLocked(lockedIds, tracksById, item)) return noPlan("替换会移动锁定片段");
      position.timeline_start_us = Math.max(0, position.timeline_start_us + diff);
    }
  } else if (effectiveMode === "insert") {
    const minimumOffsetUs = Math.min(0, ...offsets.values());
    const closeByTrack = new Map<string, Array<{ start: number; end: number }>>();
    for (const source of sources) if (closeEverySourceTrack || (closeMainTrack && source.track_id === "V1")) {
      const spans = closeByTrack.get(source.track_id) ?? [];
      spans.push({ start: source.timeline_start_us, end: source.timeline_end_us });
      closeByTrack.set(source.track_id, spans);
    }
    let insertionStart = insertAtUs ?? trackInsertPoint(
      clipsByTrack.get(targetTrackId) ?? [], input.pointerTimeUs, targetStart + minimumOffsetUs, movingIds,
    );
    for (const [trackId, raw] of closeByTrack) {
      const cuts = mergeSpans(raw);
      const shiftByAt = removedWidthBefore(cuts);
      if (trackId === targetTrackId) for (const cut of cuts) {
        if (insertionStart >= cut.end) insertionStart -= cut.end - cut.start;
        else if (insertionStart > cut.start) insertionStart = cut.start;
      }
      for (const [id, position] of base) {
        if (position.track_id !== trackId) continue;
        const item = clipsById.get(id)!;
        const shift = shiftByAt(item.timeline_start_us);
        if (!shift) continue;
        if (isLocked(lockedIds, tracksById, item)) return noPlan("Insert 会移动锁定片段");
        position.timeline_start_us = Math.max(0, position.timeline_start_us - shift);
      }
    }
    let insertionLeadStart = insertionStart - minimumOffsetUs;
    for (const source of sources) movedStarts.set(source.clip_id, {
      ...movedStarts.get(source.clip_id)!,
      timeline_start_us: Math.max(0, insertionLeadStart + (offsets.get(source.clip_id) ?? 0)),
    });
    const packedMain = input.mainTrackMagnet && targetTrackId === "V1"
      ? sources.filter(source => (destBySourceTrack.get(source.track_id) ?? targetTrackId) === "V1").sort((a, b) => a.timeline_start_us - b.timeline_start_us)
      : [];
    if (packedMain.length) {
      let cursor = insertionStart;
      for (const source of packedMain) {
        movedStarts.get(source.clip_id)!.timeline_start_us = cursor;
        if (source.clip_id === leadClipId) insertionLeadStart = cursor;
        cursor += duration(source);
      }
      spanWidth = cursor - insertionStart;
      for (const source of sources) if (!packedMain.includes(source)) {
        movedStarts.get(source.clip_id)!.timeline_start_us = Math.max(0, insertionLeadStart + (offsets.get(source.clip_id) ?? 0));
      }
    }
    const insertRoomStart = insertionStart;
    const destinationTracks = packedMain.length
      ? new Set(["V1"])
      : new Set([...movedStarts.values()].map(item => item.track_id));
    for (const [id, position] of base) {
      if (!destinationTracks.has(position.track_id)) continue;
      if (position.timeline_start_us < insertRoomStart) continue;
      const item = clipsById.get(id)!;
      if (isLocked(lockedIds, tracksById, item)) return noPlan("Insert 会移动锁定片段");
      position.timeline_start_us += spanWidth;
    }
  }

  for (const [id, position] of movedStarts) base.set(id, position);
  const changed: Array<{ clip_id: TimelineClip["clip_id"]; track_id: string; timeline_start_us: number }> = [];
  for (const [id, position] of base) {
    const original = clipsById.get(id);
    if (!original || (original.track_id === position.track_id && original.timeline_start_us === position.timeline_start_us)) continue;
    changed.push({ clip_id: original.clip_id, track_id: position.track_id, timeline_start_us: position.timeline_start_us });
  }

  if (replaceTarget) operations.push({ op: "remove_clip", clip_id: replaceTarget.clip_id, ignore_link: true });
  if (changed.length) operations.push({ op: "position_clips", placements: changed });
  const carried = input.linkageEnabled
    ? addLinkedRiderCarry(document, operations, true, indexes, movingIds)
    : { operations, placements: changed.map(item => ({ clipId: item.clip_id, trackId: item.track_id, startUs: item.timeline_start_us })) };
  const placements = carried.placements;
  const leadPlacement = placements.find(item => item.clipId === leadClipId) ?? {
    clipId: leadClipId,
    trackId: movedStarts.get(leadClipId)?.track_id ?? targetTrackId,
    startUs: movedStarts.get(leadClipId)?.timeline_start_us ?? targetStart,
  };
  if (operationLimitExceeded(carried.operations)) return noPlan("一次编辑的操作超过上限");
  return { operations: carried.operations, placements, lead: leadPlacement };
}

export { linkedRiderClipIdsForDrag };
