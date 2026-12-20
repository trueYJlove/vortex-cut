import type { TimelineClip, TimelineDocument, TimelinePatchOperation, TimelineTrack } from "@aivideo/contracts";
import type { ClipDragIndexes } from "../clip-drag-plan.js";
import { addTrackOperation, newTrackId } from "./free-track.js";

export function mainTrackOwner(
  main: readonly TimelineClip[], cuts: readonly number[], startUs: number, endUs: number,
): TimelineClip | undefined {
  if (main.length === 1) {
    const owner = main[0]!;
    return startUs >= owner.timeline_start_us && startUs < owner.timeline_end_us && endUs > startUs
      ? owner
      : undefined;
  }
  let low = 0;
  let high = main.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (main[middle]!.timeline_start_us <= startUs) low = middle + 1;
    else high = middle;
  }
  const owner = main[low - 1];
  if (!owner || startUs >= owner.timeline_end_us) return undefined;
  let firstGreater = 0;
  let lastLess = cuts.length;
  while (firstGreater < lastLess) {
    const middle = (firstGreater + lastLess) >>> 1;
    if (cuts[middle]! <= startUs) firstGreater = middle + 1;
    else lastLess = middle;
  }
  let firstAtEnd = firstGreater;
  let endHigh = cuts.length;
  while (firstAtEnd < endHigh) {
    const middle = (firstAtEnd + endHigh) >>> 1;
    if (cuts[middle]! < endUs) firstAtEnd = middle + 1;
    else endHigh = middle;
  }
  return firstAtEnd - firstGreater <= 1 ? owner : undefined;
}

/**
 * OpenFilm excludes the writable clips riding on a moved main-track clip from that gesture's snap targets.
 * Keep this based on the pointerdown snapshot; ripple/insert placements are not snap exclusions.
 */
export function linkedRiderClipIdsForDrag(
  document: TimelineDocument,
  movingClipIds: readonly string[],
  copyOnStart: boolean,
): TimelineClip["clip_id"][] {
  if (copyOnStart || !movingClipIds.length) return [];
  const mainTrack = document.tracks.find(track => track.id === "V1");
  if (!mainTrack || mainTrack.locked) return [];
  const moving = new Set(movingClipIds);
  const main = document.clips.filter(clip => clip.track_id === mainTrack.id)
    .sort((a, b) => a.timeline_start_us - b.timeline_start_us);
  const movingMain = new Set(main.filter(clip => moving.has(clip.clip_id)).map(clip => clip.clip_id));
  if (!movingMain.size) return [];
  const cuts = [...new Set(main.flatMap(clip => [clip.timeline_start_us, clip.timeline_end_us]))].sort((a, b) => a - b);
  const lockedIds = new Set(document.locked_elements ?? []);
  const lockedTracks = new Set(document.tracks.filter(track => track.locked).map(track => track.id));
  return document.clips.flatMap(clip => {
    if (clip.track_id === mainTrack.id || moving.has(clip.clip_id) || lockedIds.has(clip.clip_id) || lockedTracks.has(clip.track_id)) return [];
    const owner = mainTrackOwner(main, cuts, clip.timeline_start_us, clip.timeline_end_us);
    return owner && movingMain.has(owner.clip_id) ? [clip.clip_id] : [];
  });
}

export function addLinkedRiderCarry(
  document: TimelineDocument,
  operations: TimelinePatchOperation[],
  linkageEnabled: boolean,
  indexes: ClipDragIndexes,
  excludedRiderIds?: ReadonlySet<string>,
): { operations: TimelinePatchOperation[]; placements: Array<{ clipId: string; trackId: string; startUs: number }> } {
  const planned = new Map<string, { trackId: string; startUs: number }>();
  for (const operation of operations) {
    if (operation.op === "position_clip") {
      const clip = indexes.clipsById.get(operation.clip_id);
      planned.set(operation.clip_id, {
        trackId: operation.track_id ?? clip?.track_id ?? "V1",
        startUs: operation.timeline_start_us,
      });
    } else if (operation.op === "position_clips") {
      for (const placement of operation.placements) {
        const clip = indexes.clipsById.get(placement.clip_id);
        planned.set(placement.clip_id, {
          trackId: placement.track_id ?? clip?.track_id ?? "V1",
          startUs: placement.timeline_start_us,
        });
      }
    }
  }
  const planPlacements = [...planned].map(([clipId, position]) => ({ clipId, ...position }));
  if (!linkageEnabled || !planned.size) return { operations, placements: planPlacements };

  const mainMoves = new Map<string, number>();
  for (const [clipId, position] of planned) {
    const clip = indexes.clipsById.get(clipId);
    if (clip?.track_id === "V1" && position.startUs !== clip.timeline_start_us) {
      mainMoves.set(clipId, position.startUs - clip.timeline_start_us);
    }
  }
  const main = indexes.clipsByTrack.get("V1") ?? [];
  const cuts = indexes.mainCuts;
  const appendCaptionMoves = (baseOperations: TimelinePatchOperation[]) => {
    if (indexes.tracksById.get("C1")?.locked) return baseOperations;
    const captionOpsAlreadyPlanned = new Set(baseOperations.flatMap(operation => operation.op === "set_caption_timing" ? [operation.caption_id] : []));
    const captionOps = document.captions.flatMap(caption => {
      if (caption.source_clip_id || captionOpsAlreadyPlanned.has(caption.caption_id)) return [];
      const owner = mainTrackOwner(main, cuts, caption.start_us, caption.end_us);
      const delta = owner ? mainMoves.get(owner.clip_id) ?? 0 : 0;
      if (!delta) return [];
      return [{ op: "set_caption_timing" as const, caption_id: caption.caption_id, start_us: Math.max(0, caption.start_us + delta), end_us: Math.max(0, caption.end_us + delta) }];
    });
    return captionOps.length ? [...baseOperations, ...captionOps] : baseOperations;
  };

  // A common large-timeline case is one main clip carrying many same-lane clips as it is
  // placed onto that lane. The owner/lane index was built with the document snapshot, so
  // this path only reads the affected lane and returns before allocating per-rider maps.
  if (main.length === 1 && planned.size === 1) {
    const owner = main[0]!;
    const delta = mainMoves.get(owner.clip_id);
    const mainPosition = planned.get(owner.clip_id);
    if (delta && mainPosition && mainPosition.trackId !== "V1") {
      const ownerLanes = indexes.ridersByMainClipTrack.get(owner.clip_id);
      const sourceTrackId = mainPosition.trackId;
      const ownerLane = ownerLanes?.get(sourceTrackId);
      const hasOtherRiderTracks = [...(ownerLanes?.keys() ?? [])].some(trackId => trackId !== sourceTrackId);
      // With one planned item and this main clip as its only V1 member, the planned map
      // cannot contain a non-main rider. Index entries already exclude locked clips/tracks.
      if (ownerLane?.length && !hasOtherRiderTracks) {
        const sourceTrack = indexes.tracksById.get(sourceTrackId);
        if (sourceTrack && sourceTrack.kind !== "text") {
          const movingGroup = ownerLane;
          let nonOverlapping = true;
          let previousEnd = Number.NEGATIVE_INFINITY;
          const incomingClip = indexes.clipsById.get(owner.clip_id)!;
          const incomingStartUs = mainPosition.startUs;
          const incomingEndUs = incomingStartUs + incomingClip.timeline_end_us - incomingClip.timeline_start_us;
          let everyMovedClipCollides = movingGroup.length > 0;
          for (const clip of movingGroup) {
            const startUs = Math.max(0, clip.timeline_start_us + delta);
            const endUs = startUs + clip.timeline_end_us - clip.timeline_start_us;
            if (startUs < previousEnd) nonOverlapping = false;
            previousEnd = Math.max(previousEnd, endUs);
            // This fast path only claims the case where the incoming main clip itself
            // overlaps every rider. Other partial collisions use the general settle path.
            if (!(startUs < incomingEndUs && endUs > incomingStartUs)) {
              everyMovedClipCollides = false;
              break;
            }
          }
          if (nonOverlapping && everyMovedClipCollides) {
            const kind = sourceTrack.kind === "audio" ? "audio" : "video";
            const sourceIndex = indexes.trackIndexById.get(sourceTrackId) ?? 0;
            const candidates = [...indexes.tracksById.values()]
              .filter(track => track.id !== sourceTrackId && track.id !== "V1" && track.kind === kind && !track.locked)
              .sort((left, right) => {
                const leftIndex = indexes.trackIndexById.get(left.id) ?? 0;
                const rightIndex = indexes.trackIndexById.get(right.id) ?? 0;
                const distance = Math.abs(leftIndex - sourceIndex) - Math.abs(rightIndex - sourceIndex);
                return distance || (kind === "audio" ? rightIndex - leftIndex : leftIndex - rightIndex);
              });
            const fits = (lane: readonly TimelineClip[]) => {
              let movingIndex = 0;
              for (const occupied of lane) {
                while (movingIndex < movingGroup.length) {
                  const moving = movingGroup[movingIndex]!;
                  const startUs = Math.max(0, moving.timeline_start_us + delta);
                  const endUs = startUs + moving.timeline_end_us - moving.timeline_start_us;
                  if (endUs <= occupied.timeline_start_us) movingIndex += 1;
                  else {
                    if (occupied.timeline_end_us <= startUs) break;
                    return false;
                  }
                }
              }
              return true;
            };
            const destination = candidates.find(track => fits(indexes.clipsByTrack.get(track.id) ?? []));
            const destinationTrackId = destination?.id ?? newTrackId(document, kind, new Set());
            const riderPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number; track_id: string }> = [];
            for (const clip of movingGroup) {
              const startUs = Math.max(0, clip.timeline_start_us + delta);
              if (startUs === clip.timeline_start_us && destinationTrackId === clip.track_id) continue;
              riderPlacements.push({ clip_id: clip.clip_id, timeline_start_us: startUs, track_id: destinationTrackId });
              planPlacements.push({ clipId: clip.clip_id, trackId: destinationTrackId, startUs });
            }
            const addTrack = destination ? [] : [addTrackOperation(document, kind, sourceTrackId, destinationTrackId)];
            const carriedOperations = [...addTrack, ...operations,
              ...(riderPlacements.length ? [{ op: "position_clips" as const, placements: riderPlacements, ignore_link: true }] : [])];
            return { operations: appendCaptionMoves(carriedOperations), placements: planPlacements };
          }
        }
      }
    }
  }

  const riderDeltas = new Map<string, number>();
  for (const [ownerId, delta] of mainMoves) {
    if (!delta) continue;
    for (const riders of indexes.ridersByMainClipTrack.get(ownerId)?.values() ?? []) {
      for (const clip of riders) {
        if (!planned.has(clip.clip_id) && !excludedRiderIds?.has(clip.clip_id)) {
          riderDeltas.set(clip.clip_id, delta);
        }
      }
    }
  }
  // Insert/Replace can ripple a rider on its own lane even though its main-track
  // host did not move. OpenFilm snapshots the rider-to-host relationship before
  // the edit, then carries the rider back to the same footage moment afterward.
  // Restore any planned rider to that host-relative position; if the host moved,
  // follow its new position. The carry settlement below moves a restored rider to
  // the nearest free compatible lane when the edit left it overlapping another clip.
  const removedHostIds = new Set<string>(operations.flatMap(operation => operation.op === "remove_clip" ? [operation.clip_id] : []));
  for (const [clipId, position] of planned) {
    if (excludedRiderIds?.has(clipId)) continue;
    const ownerId = indexes.riderOwnerByClipId.get(clipId);
    const rider = indexes.clipsById.get(clipId);
    const owner = ownerId ? indexes.clipsById.get(ownerId) : undefined;
    if (!ownerId || !rider || !owner || removedHostIds.has(ownerId)) continue;
    const ownerPosition = planned.get(ownerId);
    const expectedStartUs = Math.max(0, rider.timeline_start_us + (ownerPosition?.startUs ?? owner.timeline_start_us) - owner.timeline_start_us);
    if (position.startUs !== expectedStartUs) riderDeltas.set(clipId, expectedStartUs - rider.timeline_start_us);
  }
  if (!mainMoves.size && !riderDeltas.size) {
    return { operations: appendCaptionMoves(operations), placements: planPlacements };
  }
  if (!riderDeltas.size) {
    return { operations: appendCaptionMoves(operations), placements: planPlacements };
  }

  // Most linked moves are collision-free translations: every rider on a lane
  // shifts by the same delta, preserving order and spacing. Validate those
  // lanes directly against the indexed clips and skip the much heavier
  // mutable collision planner (which builds a CarryState for every clip).
  // Any changed non-main placement, removal, new lane, mixed lane delta, or
  // resulting overlap falls back to the full relocation planner below.
  const onlyMainTrackPositions = [...planned].every(([clipId, position]) =>
    indexes.clipsById.get(clipId)?.track_id === "V1" && position.trackId === "V1");
  const hasStructuralClipEdit = operations.some(operation => operation.op === "add_track" || operation.op === "remove_clip");
  if (!hasStructuralClipEdit && planned.size === 1 && riderDeltas.size) {
    const [[mainClipId, mainPosition]] = planned;
    const mainClip = indexes.clipsById.get(mainClipId);
    const riderTracks = new Set([...riderDeltas.keys()].map(clipId => indexes.clipsById.get(clipId)!.track_id));
    if (mainClip?.track_id === "V1" && mainPosition.trackId !== "V1" && riderTracks.size === 1) {
      const sourceTrackId = [...riderTracks][0]!;
      const sourceTrack = indexes.tracksById.get(sourceTrackId);
      const sourceLane = indexes.clipsByTrack.get(sourceTrackId) ?? [];
      const movingGroup = sourceLane.filter(clip => riderDeltas.has(clip.clip_id));
      const delta = movingGroup.length ? riderDeltas.get(movingGroup[0]!.clip_id) : undefined;
      const oneUniformGroup = delta !== undefined && movingGroup.length === riderDeltas.size &&
        movingGroup.every(clip => riderDeltas.get(clip.clip_id) === delta);
      if (sourceTrack && sourceTrack.kind !== "text" && oneUniformGroup && mainPosition.trackId === sourceTrackId) {
        let nonOverlapping = true;
        let previousEnd = Number.NEGATIVE_INFINITY;
        for (const clip of movingGroup) {
          const startUs = Math.max(0, clip.timeline_start_us + delta);
          const endUs = startUs + clip.timeline_end_us - clip.timeline_start_us;
          if (startUs < previousEnd) nonOverlapping = false;
          previousEnd = Math.max(previousEnd, endUs);
        }
        const stationary = sourceLane.filter(clip => !riderDeltas.has(clip.clip_id) && !planned.has(clip.clip_id));
        const incoming = [...planned].flatMap(([clipId, position]) => {
          if (position.trackId !== sourceTrackId) return [];
          const clip = indexes.clipsById.get(clipId);
          return clip ? [{ clip, startUs: position.startUs }] : [];
        });
        let stationaryIndex = 0;
        let everyMovedClipCollides = stationary.length + incoming.length > 0;
        for (const clip of movingGroup) {
          const startUs = Math.max(0, clip.timeline_start_us + delta);
          const endUs = startUs + clip.timeline_end_us - clip.timeline_start_us;
          while (stationaryIndex < stationary.length && stationary[stationaryIndex]!.timeline_end_us <= startUs) stationaryIndex += 1;
          const occupied = stationary[stationaryIndex];
          const collidesWithLane = Boolean(occupied && occupied.timeline_start_us < endUs);
          const collidesWithIncoming = incoming.some(item => item.startUs < endUs && item.startUs + item.clip.timeline_end_us - item.clip.timeline_start_us > startUs);
          if (!collidesWithLane && !collidesWithIncoming) {
            everyMovedClipCollides = false;
            break;
          }
        }
        if (nonOverlapping && everyMovedClipCollides) {
          const kind = sourceTrack.kind === "audio" ? "audio" : "video";
          const sourceIndex = document.tracks.findIndex(track => track.id === sourceTrackId);
          const candidates = document.tracks
            .filter(track => track.id !== sourceTrackId && track.id !== "V1" && track.kind === kind && !track.locked)
            .sort((left, right) => {
              const leftIndex = document.tracks.findIndex(track => track.id === left.id);
              const rightIndex = document.tracks.findIndex(track => track.id === right.id);
              const distance = Math.abs(leftIndex - sourceIndex) - Math.abs(rightIndex - sourceIndex);
              return distance || (kind === "audio" ? rightIndex - leftIndex : leftIndex - rightIndex);
            });
          const fits = (lane: readonly TimelineClip[]) => {
            let movingIndex = 0;
            for (const occupied of lane) {
              while (movingIndex < movingGroup.length) {
                const moving = movingGroup[movingIndex]!;
                const startUs = Math.max(0, moving.timeline_start_us + delta);
                const endUs = startUs + moving.timeline_end_us - moving.timeline_start_us;
                if (endUs <= occupied.timeline_start_us) movingIndex += 1;
                else {
                  if (occupied.timeline_end_us <= startUs) break;
                  return false;
                }
              }
            }
            return true;
          };
          const destination = candidates.find(track => fits(indexes.clipsByTrack.get(track.id) ?? []));
          const destinationTrackId = destination?.id ?? newTrackId(document, kind, new Set());
          const riderPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number; track_id: string }> = [];
          for (const clip of movingGroup) {
            const startUs = Math.max(0, clip.timeline_start_us + delta);
            if (startUs === clip.timeline_start_us && destinationTrackId === clip.track_id) continue;
            riderPlacements.push({ clip_id: clip.clip_id, timeline_start_us: startUs, track_id: destinationTrackId });
            planPlacements.push({ clipId: clip.clip_id, trackId: destinationTrackId, startUs });
          }
          const addTrack = destination ? [] : [addTrackOperation(document, kind, sourceTrackId, destinationTrackId)];
          const carriedOperations = [...addTrack, ...operations,
            ...(riderPlacements.length ? [{ op: "position_clips" as const, placements: riderPlacements, ignore_link: true }] : [])];
          return { operations: appendCaptionMoves(carriedOperations), placements: planPlacements };
        }
      }
    }
  }
  if (onlyMainTrackPositions && !hasStructuralClipEdit) {
    let canStayOnCurrentTracks = true;
    const deltasByTrack = new Map<string, number>();
    for (const [clipId, delta] of riderDeltas) {
      const clip = indexes.clipsById.get(clipId)!;
      const previous = deltasByTrack.get(clip.track_id);
      if (previous !== undefined && previous !== delta) {
        canStayOnCurrentTracks = false;
        break;
      }
      deltasByTrack.set(clip.track_id, delta);
    }
    if (canStayOnCurrentTracks) for (const [trackId, delta] of deltasByTrack) {
      let previousEnd = Number.NEGATIVE_INFINITY;
      for (const clip of indexes.clipsByTrack.get(trackId) ?? []) {
        const startUs = riderDeltas.has(clip.clip_id)
          ? Math.max(0, clip.timeline_start_us + delta)
          : clip.timeline_start_us;
        const endUs = startUs + clip.timeline_end_us - clip.timeline_start_us;
        if (startUs < previousEnd) {
          canStayOnCurrentTracks = false;
          break;
        }
        previousEnd = Math.max(previousEnd, endUs);
      }
      if (!canStayOnCurrentTracks) break;
    }
    if (canStayOnCurrentTracks) {
      const riderPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number }> = [];
      for (const [clipId, delta] of riderDeltas) {
        const clip = indexes.clipsById.get(clipId)!;
        const startUs = Math.max(0, clip.timeline_start_us + delta);
        if (startUs === clip.timeline_start_us) continue;
        riderPlacements.push({ clip_id: clip.clip_id, timeline_start_us: startUs });
        planPlacements.push({ clipId, trackId: clip.track_id, startUs });
      }
      const carriedOperations = riderPlacements.length
        ? [...operations, { op: "position_clips" as const, placements: riderPlacements, ignore_link: true }]
        : operations;
      return { operations: appendCaptionMoves(carriedOperations), placements: planPlacements };
    }
  }
  type CarryState = { clip: TimelineClip; trackId: string; startUs: number; endUs: number };
  const removedIds = new Set(operations.flatMap(operation => operation.op === "remove_clip" ? [operation.clip_id] : []));
  const trackOrder = document.tracks.map(track => track.id);
  const trackKinds = new Map(document.tracks.map(track => [track.id, track.kind]));
  const trackLocked = new Map(document.tracks.map(track => [track.id, Boolean(track.locked)]));
  const reservedTrackIds = new Set<string>();
  const candidateTrackCache = new Map<string, string[]>();
  for (const operation of operations) if (operation.op === "add_track" && operation.track_id) {
    const id = operation.track_id;
    reservedTrackIds.add(id);
    trackKinds.set(id, operation.kind);
    trackLocked.set(id, false);
    const before = operation.before_track_id ? trackOrder.indexOf(operation.before_track_id) : -1;
    const after = operation.after_track_id ? trackOrder.indexOf(operation.after_track_id) : -1;
    if (before >= 0) trackOrder.splice(before, 0, id);
    else if (after >= 0) trackOrder.splice(after + 1, 0, id);
    else trackOrder.push(id);
  }
  const addedTrackOperations: TimelinePatchOperation[] = [];
  const statesByTrack = new Map<string, CarryState[]>(trackOrder.map(trackId => [trackId, []]));
  const sortedLane = new Map<string, boolean>(trackOrder.map(trackId => [trackId, true]));
  const movedRiderStates: CarryState[] = [];
  for (const clip of document.clips) {
    if (removedIds.has(clip.clip_id)) continue;
    const position = planned.get(clip.clip_id);
    const riderDelta = riderDeltas.get(clip.clip_id);
    const startUs = riderDelta === undefined
      ? position?.startUs ?? clip.timeline_start_us
      : Math.max(0, clip.timeline_start_us + riderDelta);
    const state: CarryState = {
      clip,
      trackId: position?.trackId ?? clip.track_id,
      startUs,
      endUs: startUs + clip.timeline_end_us - clip.timeline_start_us,
    };
    let lane = statesByTrack.get(state.trackId);
    if (!lane) {
      lane = [];
      statesByTrack.set(state.trackId, lane);
      sortedLane.set(state.trackId, true);
    }
    if (lane.length && lane[lane.length - 1]!.startUs > state.startUs) sortedLane.set(state.trackId, false);
    lane.push(state);
    if (riderDelta !== undefined) movedRiderStates.push(state);
  }
  const lanesWithExistingOverlap = new Set<string>();
  for (const [trackId, lane] of statesByTrack) {
    if (!sortedLane.get(trackId)) lane.sort((a, b) => a.startUs - b.startUs);
    let greatestEnd = Number.NEGATIVE_INFINITY;
    for (const state of lane) {
      if (state.startUs < greatestEnd) lanesWithExistingOverlap.add(trackId);
      greatestEnd = Math.max(greatestEnd, state.endUs);
    }
  }
  const staleByTrack = new Map<string, number>();
  const overlaps = (left: CarryState, right: CarryState) => left.startUs < right.endUs && left.endUs > right.startUs;
  const activeLane = (trackId: string) => (statesByTrack.get(trackId) ?? []).filter(state => state.trackId === trackId);
  const candidateTracksFor = (fromTrackId: string, kind: "video" | "audio"): string[] => {
    const cacheKey = `${fromTrackId}\0${kind}`;
    let candidates = candidateTrackCache.get(cacheKey);
    if (!candidates) {
      const fromIndex = trackOrder.indexOf(fromTrackId);
      candidates = trackOrder.filter(id => id !== fromTrackId && id !== "V1" && trackKinds.get(id) === kind && !trackLocked.get(id));
      candidates.sort((left, right) => {
        const leftIndex = trackOrder.indexOf(left);
        const rightIndex = trackOrder.indexOf(right);
        const distance = Math.abs(leftIndex - fromIndex) - Math.abs(rightIndex - fromIndex);
        return distance || (kind === "audio" ? rightIndex - leftIndex : leftIndex - rightIndex);
      });
      candidateTrackCache.set(cacheKey, candidates);
    }
    return candidates;
  };
  const addLane = (fromTrackId: string, kind: "video" | "audio"): string => {
    const id = newTrackId(document, kind, reservedTrackIds);
    reservedTrackIds.add(id);
    addedTrackOperations.push(addTrackOperation(document, kind, fromTrackId, id));
    trackKinds.set(id, kind);
    trackLocked.set(id, false);
    const anchorIndex = trackOrder.indexOf(fromTrackId);
    trackOrder.splice(anchorIndex + (kind === "audio" ? 1 : 0), 0, id);
    statesByTrack.set(id, []);
    sortedLane.set(id, true);
    candidateTrackCache.clear();
    return id;
  };
  const laneFitsGroup = (trackId: string, group: readonly CarryState[]): boolean => {
    const lane = activeLane(trackId);
    let movingIndex = 0;
    let laneIndex = 0;
    while (movingIndex < group.length && laneIndex < lane.length) {
      const moving = group[movingIndex]!;
      const occupied = lane[laneIndex]!;
      if (overlaps(moving, occupied)) return false;
      if (moving.endUs <= occupied.startUs) movingIndex += 1;
      else laneIndex += 1;
    }
    return true;
  };
  const moveGroupToLane = (fromTrackId: string, toTrackId: string, group: CarryState[]) => {
    for (const state of group) state.trackId = "";
    statesByTrack.set(fromTrackId, activeLane(fromTrackId));
    staleByTrack.set(fromTrackId, 0);
    const destination = activeLane(toTrackId);
    for (const state of group) state.trackId = toTrackId;
    if (!destination.length) {
      statesByTrack.set(toTrackId, group);
      sortedLane.set(toTrackId, true);
      return;
    }
    let oldIndex = 0;
    let groupIndex = 0;
    const merged: CarryState[] = [];
    while (oldIndex < destination.length && groupIndex < group.length) {
      if (destination[oldIndex]!.startUs <= group[groupIndex]!.startUs) merged.push(destination[oldIndex++]!);
      else merged.push(group[groupIndex++]!);
    }
    while (oldIndex < destination.length) merged.push(destination[oldIndex++]!);
    while (groupIndex < group.length) merged.push(group[groupIndex++]!);
    statesByTrack.set(toTrackId, merged);
  };
  const removeFromLane = (trackId: string, state: CarryState) => {
    const lane = statesByTrack.get(trackId);
    if (!lane) return;
    // Marking a state out of its lane is O(1). Repeated splice(1, 1) while
    // carrying thousands of clips would otherwise copy the tail 10,000 times.
    state.trackId = "";
    const stale = (staleByTrack.get(trackId) ?? 0) + 1;
    staleByTrack.set(trackId, stale);
    if (stale >= Math.max(64, lane.length / 4)) {
      statesByTrack.set(trackId, lane.filter(item => item.trackId === trackId));
      staleByTrack.set(trackId, 0);
    }
  };
  const insertIntoLane = (trackId: string, state: CarryState) => {
    const lane = statesByTrack.get(trackId) ?? [];
    state.trackId = trackId;
    let low = 0;
    let high = lane.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (lane[middle]!.startUs <= state.startUs) low = middle + 1;
      else high = middle;
    }
    lane.splice(low, 0, state);
    statesByTrack.set(trackId, lane);
  };
  const laneHasOverlap = (trackId: string, state: CarryState): boolean => {
    const lane = statesByTrack.get(trackId) ?? [];
    if (!lane.length) return false;
    if (lanesWithExistingOverlap.has(trackId)) return lane.some(other => other.trackId === trackId && other !== state && overlaps(other, state));
    let low = 0;
    let high = lane.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (lane[middle]!.startUs < state.startUs) low = middle + 1;
      else high = middle;
    }
    let previousIndex = low - 1;
    while (previousIndex >= 0 && lane[previousIndex]!.trackId !== trackId) previousIndex -= 1;
    let nextIndex = low;
    while (nextIndex < lane.length && lane[nextIndex]!.trackId !== trackId) nextIndex += 1;
    const previous = lane[previousIndex];
    const next = lane[nextIndex];
    return Boolean((previous && previous.endUs > state.startUs) || (next && next.startUs < state.endUs));
  };
  const relocate = (state: CarryState, fromTrackId: string): void => {
    const kind = state.clip.asset_kind === "audio" ? "audio" : "video";
    const candidates = candidateTracksFor(fromTrackId, kind);
    const free = candidates.find(id => !laneHasOverlap(id, state));
    removeFromLane(fromTrackId, state);
    if (free) {
      insertIntoLane(free, state);
      return;
    }
    const id = addLane(fromTrackId, kind);
    insertIntoLane(id, state);
  };
  for (let laneIndex = 0; laneIndex < trackOrder.length; laneIndex += 1) {
    const trackId = trackOrder[laneIndex]!;
    if (trackId === "V1" || trackLocked.get(trackId) || trackKinds.get(trackId) === "text") continue;
    const lane = (statesByTrack.get(trackId) ?? []).filter(state => state.trackId === trackId);
    const movingGroup = lane.filter(state => riderDeltas.has(state.clip.clip_id));
    if (movingGroup.length > 1) {
      const groupDelta = riderDeltas.get(movingGroup[0]!.clip.clip_id);
      let sameDelta = groupDelta !== undefined;
      let nonOverlapping = true;
      for (let index = 0; index < movingGroup.length; index += 1) {
        if (riderDeltas.get(movingGroup[index]!.clip.clip_id) !== groupDelta) sameDelta = false;
        if (index > 0 && movingGroup[index]!.startUs < movingGroup[index - 1]!.endUs) nonOverlapping = false;
      }
      if (sameDelta && nonOverlapping) {
        const stationary = lane.filter(state => !riderDeltas.has(state.clip.clip_id));
        let stationaryIndex = 0;
        let everyMovedClipCollides = stationary.length > 0;
        for (const moving of movingGroup) {
          while (stationaryIndex < stationary.length && stationary[stationaryIndex]!.endUs <= moving.startUs) stationaryIndex += 1;
          const occupied = stationary[stationaryIndex];
          if (!occupied || occupied.startUs >= moving.endUs) {
            everyMovedClipCollides = false;
            break;
          }
        }
        if (everyMovedClipCollides) {
          const kind = lane[0]!.clip.asset_kind === "audio" ? "audio" : "video";
          const free = candidateTracksFor(trackId, kind).find(candidate => laneFitsGroup(candidate, movingGroup));
          const destination = free ?? addLane(trackId, kind);
          moveGroupToLane(trackId, destination, movingGroup);
          continue;
        }
      }
    }
    const byEnd = [...lane].sort((a, b) => a.endUs - b.endUs);
    const active = new Set<CarryState>();
    const activeMoved = new Set<CarryState>();
    let expireIndex = 0;
    for (const state of lane) {
      while (expireIndex < byEnd.length && byEnd[expireIndex]!.endUs <= state.startUs) {
        const expired = byEnd[expireIndex++]!;
        active.delete(expired);
        activeMoved.delete(expired);
      }
      if (riderDeltas.has(state.clip.clip_id)) {
        if (active.size) relocate(state, trackId);
        else {
          active.add(state);
          activeMoved.add(state);
        }
        continue;
      }
      if (activeMoved.size) for (const moved of [...activeMoved]) {
        active.delete(moved);
        activeMoved.delete(moved);
        relocate(moved, trackId);
      }
      active.add(state);
    }
  }

  const riderPlacements: Array<{ clip_id: TimelineClip["clip_id"]; timeline_start_us: number; track_id?: string }> = [];
  for (const state of movedRiderStates) {
    const original = state.clip;
    const before = planned.get(original.clip_id);
    const beforeStartUs = before?.startUs ?? original.timeline_start_us;
    const beforeTrackId = before?.trackId ?? original.track_id;
    if (state.startUs === beforeStartUs && state.trackId === beforeTrackId) continue;
    const existingPlacementIndex = planPlacements.findIndex(item => item.clipId === original.clip_id);
    if (state.startUs === original.timeline_start_us && state.trackId === original.track_id && existingPlacementIndex < 0) continue;
    const placement = { clipId: original.clip_id, trackId: state.trackId, startUs: state.startUs };
    if (existingPlacementIndex >= 0) planPlacements[existingPlacementIndex] = placement;
    else planPlacements.push(placement);
    riderPlacements.push({ clip_id: original.clip_id, timeline_start_us: state.startUs, ...(state.trackId !== original.track_id ? { track_id: state.trackId } : {}) });
  }
  if (riderPlacements.length) operations.push({ op: "position_clips", placements: riderPlacements, ignore_link: true });

  operations = appendCaptionMoves(operations);

  // Track additions must precede the position operations that reference their IDs.
  if (addedTrackOperations.length) {
    operations = [...operations.filter(operation => operation.op === "add_track"), ...addedTrackOperations,
      ...operations.filter(operation => operation.op !== "add_track")];
  }
  return { operations, placements: planPlacements };
}
