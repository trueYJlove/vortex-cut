import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";
import type { AssetKind, TimelineClip, TimelineClipId, TimelineDocument, TimelineTrack } from "@aivideo/contracts";
import type { TrackRowLayout } from "../geometry.js";
import { hasAssetDrag, readAssetDrop, assetDropKindFromFile, clearSystemFileDrop, peekSystemFileDrop, getActiveDraggedAssetIds, resolveTimelineAssetDropIntent, setActiveDraggedAssetIds, restoreSystemFileDrop, ASSET_BATCH_DRAG, ASSET_DRAG, SYSTEM_FILE_DROP_ID } from "../asset-drop.js";
import { timelineDropHit, xToTime } from "../geometry.js";
import type { ClipRenderRect, TimelineAssetDropIntent, TimelineViewState } from "../types.js";

type ReplaceAssetRequest = {
  assetIds: string[];
  targetClipId: TimelineClipId;
  intent: TimelineAssetDropIntent;
  systemFiles: readonly File[];
};

export interface UseTimelineDragDropOptions {
  mediaById: ReadonlyMap<string, { kind?: AssetKind; duration_us?: number | null }>;
  clips: TimelineClip[];
  tracks: TimelineTrack[];
  document?: TimelineDocument;
  view: TimelineViewState;
  trackRows: TrackRowLayout[];
  clipRects: ClipRenderRect[];
  canvasCoords: (event: { clientX: number; clientY: number }) => { x: number; y: number } | null;
  mainTrackMagnet: boolean;
  replaceAssetRequestRef: React.MutableRefObject<ReplaceAssetRequest | null>;
  setReplaceAssetRequest: React.Dispatch<React.SetStateAction<ReplaceAssetRequest | null>>;
  onDropAsset: (
    assetIds: string[],
    atIndex: number,
    trackId?: string | "new",
    edit?: { mode: "overwrite"; atUs: number },
    intent?: TimelineAssetDropIntent,
  ) => void;
  onReplaceAssetDrop?: (assetIds: string[], targetClipId: TimelineClipId, intent: TimelineAssetDropIntent) => void | Promise<void>;
}

export function useTimelineDragDrop({
  mediaById,
  clips,
  tracks,
  document,
  view,
  trackRows,
  clipRects,
  canvasCoords,
  mainTrackMagnet,
  replaceAssetRequestRef,
  setReplaceAssetRequest,
  onDropAsset,
  onReplaceAssetDrop,
}: UseTimelineDragDropOptions) {
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [dropIntent, setDropIntent] = useState<TimelineAssetDropIntent | null>(null);
  const dropIntentRef = useRef(dropIntent);
  dropIntentRef.current = dropIntent;
  const dropItemCountRef = useRef(0);

  const clearDropPreview = useCallback((preserveSystemFiles = Boolean(replaceAssetRequestRef.current)) => {
    setDropIndex(null);
    setDropIntent(null);
    dropItemCountRef.current = 0;
    if (!preserveSystemFiles) clearSystemFileDrop();
  }, [replaceAssetRequestRef]);

  const dragKinds = (transfer: DataTransfer, droppedIds?: readonly string[]) => {
    const types = Array.from(transfer.types ?? []);
    if (droppedIds?.length) {
      if (droppedIds.length === 1 && droppedIds[0] === SYSTEM_FILE_DROP_ID) {
        const files = peekSystemFileDrop();
        const supportedKinds = files
          .map(file => assetDropKindFromFile(file.name, file.type))
          .filter((kind): kind is NonNullable<typeof kind> => kind !== null);
        return { itemCount: supportedKinds.length, kinds: supportedKinds.length ? supportedKinds : null, durationsUs: supportedKinds.map(() => null) };
      }
      const media = droppedIds.map(id => mediaById.get(id));
      const kinds: Array<AssetKind | null> = media.map(item => item?.kind ?? null);
      return {
        itemCount: droppedIds.length,
        kinds: kinds.length && kinds.every((kind): kind is NonNullable<typeof kind> => kind !== null) ? kinds : null,
        durationsUs: media.map(item => item?.kind === "image" ? 4_000_000 : item?.duration_us ?? null),
      };
    }
    const activeIds = getActiveDraggedAssetIds();
    if (activeIds.length && !types.includes("Files")) {
      const media = activeIds.map(id => mediaById.get(id));
      const kinds: Array<AssetKind | null> = media.map(item => item?.kind ?? null);
      return {
        itemCount: activeIds.length,
        kinds: kinds.every((kind): kind is NonNullable<typeof kind> => kind !== null) ? kinds : null,
        durationsUs: media.map(item => item?.kind === "image" ? 4_000_000 : item?.duration_us ?? null),
      };
    }
    if (types.includes("Files")) {
      const items = Array.from(transfer.items ?? []).filter(item => item.kind === "file");
      if (!items.length) return { itemCount: 1, kinds: ["video"] as const, durationsUs: [null] };
      const kinds: Array<AssetKind | null> = items.map(item => assetDropKindFromFile("", item.type, true));
      return { itemCount: items.length, kinds: kinds.every((kind): kind is NonNullable<typeof kind> => kind !== null) ? kinds : null, durationsUs: items.map(() => null) };
    }
    if (types.includes(ASSET_BATCH_DRAG) || types.includes(ASSET_DRAG)) return { itemCount: 1, kinds: null, durationsUs: [] };
    return { itemCount: 0, kinds: null, durationsUs: [] };
  };

  const resolveAssetDropIntentForEvent = (event: React.DragEvent<HTMLElement>, index: number, droppedIds?: readonly string[]) => {
    const coords = canvasCoords(event);
    const hit = coords
      ? timelineDropHit(coords.x, coords.y, trackRows, clipRects)
      : { rowIndex: -1, trackId: null, band: "above" as const, clipId: null, zone: null };
    const timeUs = coords ? xToTime(coords.x, view) : 0;
    const drag = dragKinds(event.dataTransfer, droppedIds);
    const intent = resolveTimelineAssetDropIntent({
      hit,
      clips,
      tracks,
      lockedClipIds: document?.locked_elements,
      assetKinds: drag.kinds,
      assetDurationsUs: drag.durationsUs,
      itemCount: drag.itemCount,
      canReplace: Boolean(onReplaceAssetDrop),
      pointerUs: timeUs,
      fpsNum: document?.canvas.fps_num ?? 30,
      fpsDen: document?.canvas.fps_den ?? 1,
      hasCoordinates: Boolean(coords),
      defaultSlot: index,
      altKey: event.altKey,
      mainTrackMagnet,
    });
    return { intent, itemCount: drag.itemCount };
  };

  const updateDropPreview = (event: React.DragEvent<HTMLElement>, index: number, ids?: readonly string[]) => {
    const { intent, itemCount } = resolveAssetDropIntentForEvent(event, index, ids);
    dropItemCountRef.current = itemCount;
    setDropIntent(intent);
    setDropIndex(intent.slot);
    event.dataTransfer.dropEffect = intent.accepts ? "copy" : "none";
    return intent;
  };

  const allowDrop = (event: React.DragEvent<HTMLElement>, index: number) => {
    if (!hasAssetDrag(event.dataTransfer)) return;
    event.preventDefault();
    updateDropPreview(event, index);
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>, index: number) => {
    event.preventDefault();
    const assetIds = readAssetDrop(event.dataTransfer);
    // Leaving the timeline only hides feedback. Consume the snapshot on drop, even if rejected.
    setActiveDraggedAssetIds([]);
    if (!assetIds.length) { clearDropPreview(false); return; }
    const intent = updateDropPreview(event, index, assetIds);
    const singleCenterReplace = intent.accepts && intent.zone === "center" && Boolean(intent.targetClipId) && assetIds.length === 1;
    clearDropPreview(Boolean(singleCenterReplace) || assetIds[0] === SYSTEM_FILE_DROP_ID);
    if (!intent.accepts) { clearSystemFileDrop(); return; }
    if (singleCenterReplace && intent.targetClipId) {
      setReplaceAssetRequest({ assetIds, targetClipId: intent.targetClipId, intent, systemFiles: peekSystemFileDrop() });
      return;
    }
    const targetTrack = intent.trackId && intent.trackId !== "new" ? tracks.find(track => track.id === intent.trackId) : undefined;
    const edit = event.altKey && !intent.boundary && intent.zone !== "center" && targetTrack && targetTrack.kind !== "text"
      ? { mode: "overwrite" as const, atUs: intent.atUs }
      : undefined;
    onDropAsset(assetIds, intent.slot, intent.trackId ?? undefined, edit, intent);
  };

  useEffect(() => {
    const clearAbortedAssetDrop = () => {
      clearSystemFileDrop();
      setActiveDraggedAssetIds([]);
    };
    const onDragEnd = () => { clearAbortedAssetDrop(); clearDropPreview(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      clearAbortedAssetDrop();
      if (replaceAssetRequestRef.current) {
        event.preventDefault();
        event.stopPropagation();
        setReplaceAssetRequest(null);
        clearDropPreview(false);
      } else if (dropIntentRef.current) clearDropPreview(false);
    };
    window.addEventListener("dragend", onDragEnd, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("dragend", onDragEnd, true);
      window.removeEventListener("keydown", onKeyDown, true);
      clearSystemFileDrop();
      setActiveDraggedAssetIds([]);
    };
  }, [clearDropPreview, replaceAssetRequestRef, setReplaceAssetRequest]);

  return { dropIndex, dropIntent, dropItemCountRef, allowDrop, handleDrop, clearDropPreview };
}
