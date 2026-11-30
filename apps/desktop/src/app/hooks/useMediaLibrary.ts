import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import type { Asset, AssetId, AssetKind, AssetPresentation, ImportedAsset, Job, MediaInfo, TimelinePatchOperation } from "@aivideo/contracts";
import { pickMedia } from "../../ui/of/media-selection.js";
import { errorCode, safeErrorMessage } from "../safeErrors.js";
import { ASSET_FAVORITES_KEY, readAssetFavorites, storedAssetView, type AssetFilter } from "../appHelpers.js";
import { ASSET_BATCH_DRAG, ASSET_DRAG, SYSTEM_FILE_DROP_ID, clearSystemFileDrop, draggedAssetIds, planAssetDrop, resolveTimelineAssetDropIntent, setActiveDraggedAssetIds, takeSystemFileDrop } from "../timeline/asset-drop.js";
import { readTimelineBehaviorPrefs } from "../timeline/magnetic-plan.js";
import type { TimelineAssetDropIntent } from "../timeline/types.js";
import type { UseAssetAndMediaLibraryParams, ManagedJobSubscription } from "./useAssetAndMediaLibrary.js";

export function useMediaLibrary(params: UseAssetAndMediaLibraryParams) {
  const { acceptState, createTimeline, ensureFilmstripForAsset, exitLibraryPreview, patchTimeline, project, projectDataEpochRef, projectRef, requestProxyJob, setJobs, setSaveState, showNotice, timeline, working } = params;


  const [assets, setAssets] = useState<AssetPresentation[]>([]);

  // P199：资产对账要读"界面此刻到底有哪些素材"。直接用 state 镜像而不是另存一份
  // "上次看到的签名"——装载、UI 导入的乐观追加、刷新素材库都写同一个 state。
  const assetsRef = useRef<AssetPresentation[]>([]);

  assetsRef.current = assets;

  // GAP-LIST-ASSETS-PAGING：上一次提交的镜像是否被 200 页上限**截断**。
  const assetsMirrorTruncatedRef = useRef(false);


  const [assetQuery, setAssetQuery] = useState("");

  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");

  const [libraryScope, setLibraryScope] = useState<"import" | "favorites">("import");

  const [assetFavorites, setAssetFavorites] = useState(readAssetFavorites);

  const favoriteAssetIds = useMemo(() => new Set(assetFavorites), [assetFavorites]);

  useEffect(() => {
    try {
      localStorage.setItem(ASSET_FAVORITES_KEY, JSON.stringify(assetFavorites));
    } catch {
      /* In-memory favorites remain usable. */
    }
  }, [assetFavorites]);


  const [assetViews, setAssetViews] = useState<Record<string, "list" | "grid">>({});

  const projectAssetKey = project?.project_id ?? "";

  const assetView = assetViews[projectAssetKey] ?? storedAssetView(projectAssetKey);

  const changeAssetView = (view: "grid" | "list") => {
    setAssetViews(current => ({ ...current, [projectAssetKey]: view }));
    try {
      localStorage.setItem(`vortex.asset-view.${projectAssetKey}`, view);
    } catch {
      // The current session still keeps its view when storage is unavailable.
    }
  };

  const [assetSortByName, setAssetSortByName] = useState(false);


  // W3.1 语义检索命中只带 asset_id，显示名由素材列表派生（字段是 asset.display_name）。
  const semanticAssetNames = useMemo(
    () => Object.fromEntries(assets.map(item => [item.asset.asset_id, item.asset.display_name])),
    [assets],
  );

  const visibleAssets = useMemo(() => {
    const query = assetQuery.trim().toLocaleLowerCase();
    const filtered = assets.filter(
      ({ asset }) =>
        asset.display_name.toLocaleLowerCase().includes(query) &&
        (libraryScope !== "favorites" || favoriteAssetIds.has(asset.asset_id)) &&
        (assetFilter === "all" || asset.kind === assetFilter),
    );
    if (assetSortByName) {
      filtered.sort((a, b) => a.asset.display_name.localeCompare(b.asset.display_name, undefined, { numeric: true }));
    }
    return filtered;
  }, [assetQuery, assetFilter, assetSortByName, assets, favoriteAssetIds, libraryScope]);

  // 素材删除确认（应用内弹窗，替代原生 confirm）；pendingDeleteAsset 显示警告文案。
  const [pendingDeleteAsset, setPendingDeleteAsset] = useState<Asset>();

  const [pickedAssetIds, setPickedAssetIds] = useState<AssetId[]>([]);

  const assetAnchor = useRef<AssetId | null>(null);

  const visibleAssetOrder = useMemo(() => visibleAssets.map(item => item.asset.asset_id), [visibleAssets]);

  const visibleAssetSet = useMemo(() => new Set(visibleAssetOrder), [visibleAssetOrder]);

  const selectedAssetIds = useMemo(
    () => new Set(pickedAssetIds.filter(id => visibleAssetSet.has(id))),
    [pickedAssetIds, visibleAssetSet],
  );

  const selectedAssetId = selectedAssetIds.size === 1 ? [...selectedAssetIds][0] : null;

  const [assetMenu, setAssetMenu] = useState<{ id: AssetId; x: number; y: number; trigger: HTMLButtonElement } | null>(null);

  const menuAsset = assetMenu && visibleAssets.find(item => item.asset.asset_id === assetMenu.id);

  const resetAssetSelection = () => {
    assetAnchor.current = null;
    setPickedAssetIds([]);
    setAssetMenu(null);
  };

  const selectAsset = (id: AssetId, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => {
    const anchor = assetAnchor.current;
    if (!mods.shiftKey) assetAnchor.current = id;
    setPickedAssetIds(current =>
      pickMedia(
        current.filter(item => visibleAssetSet.has(item)),
        id,
        visibleAssetOrder,
        anchor,
        { toggle: Boolean(mods.ctrlKey || mods.metaKey), range: Boolean(mods.shiftKey) },
      ),
    );
  };

  const changeLibraryScope = (scope: typeof libraryScope, kind: AssetFilter = "all") => {
    resetAssetSelection();
    setLibraryScope(scope);
    setAssetFilter(kind);
    setAssetQuery("");
  };


  const [deleteBusy, setDeleteBusy] = useState(false);

  // 素材库刷新：逐个向 Core 校验素材文件是否仍在本地。
  const [refreshingAssets, setRefreshingAssets] = useState(false);


  const isDraggableAsset = (kind: AssetKind) => kind === "video" || kind === "image" || kind === "audio";


  const adoptImportedAsset = (result: ImportedAsset) => {
    setAssets(items => [...items.filter(item => item.asset.asset_id !== result.asset.asset_id), { asset: result.asset, media_url: result.media_url }]);
    ensureFilmstripForAsset(String(result.asset.asset_id));
    if (result.asset.kind === "video") requestProxyJob(String(result.asset.asset_id));
  };


  const dropAsset = async (
    ids: string[],
    atIndex: number,
    trackId?: string,
    edit?: { mode: "overwrite"; atUs: number },
    intent?: TimelineAssetDropIntent,
    replaceTargetClipId?: string,
  ) => {
    const systemDrop = ids.length === 1 && ids[0] === SYSTEM_FILE_DROP_ID;
    const files = systemDrop ? takeSystemFileDrop() : [];
    if (systemDrop && !files.length) {
      showNotice("没有读取到拖入的文件；请重新拖放。", "warning");
      return;
    }
    const currentDocument = working ?? timeline?.current_revision.document;
    const targetTrack = trackId && trackId !== "new" ? currentDocument?.tracks.find(track => track.id === trackId) : undefined;
    if (trackId && trackId !== "new" && !targetTrack) {
      showNotice("时间线目标轨道已不存在，请重新拖放。", "warning");
      return;
    }
    if (targetTrack?.locked) {
      showNotice("目标轨道已锁定，无法放入素材。", "warning");
      return;
    }
    let partialImportNotice = "";
    const byId = new Map(assets.map(({ asset }) => [asset.asset_id as string, asset]));
    let incoming: Asset[] = [];
    if (systemDrop) {
      if (!project || project.status !== "active") {
        showNotice("请先打开一个可编辑的项目，再将文件放入时间线。", "warning");
        return;
      }
      try {
        const imported = await window.desktop.importDroppedAssets({ project_id: project.project_id, files });
        imported.imported.forEach(adoptImportedAsset);
        incoming = imported.imported.map(item => item.asset).filter(asset => asset.availability === "available" && isDraggableAsset(asset.kind));
        if (imported.failures.length) {
          partialImportNotice = `已导入 ${incoming.length} 项；${imported.failures.length} 个文件因格式不支持、文件无效或导入失败而跳过。`;
        }
      } catch (error) {
        showNotice(safeErrorMessage(error, "系统文件导入失败；时间线未修改。"), "warning");
        return;
      }
    } else {
      for (const id of ids) {
        const asset = byId.get(id);
        if (!asset || asset.availability !== "available" || !isDraggableAsset(asset.kind)) {
          showNotice("所选素材中有不可用或不支持的文件，无法放入时间线。", "warning");
          return;
        }
        incoming.push(asset);
      }
    }
    if (!incoming.length) {
      if (partialImportNotice) showNotice(partialImportNotice, "warning");
      return;
    }
    if (!timeline && incoming.length === 1) {
      await createTimeline({ kind: "full_asset", asset_id: incoming[0].asset_id });
      if (partialImportNotice) showNotice(partialImportNotice, "warning");
      return;
    }
    if (incoming.length > 100 || (incoming.length === 100 && trackId === "new")) {
      showNotice("这组素材超出单次时间线操作上限，请分批拖入。", "warning");
      return;
    }
    const base = timeline ?? (await createTimeline({ kind: "empty" }));
    if (!base || projectRef.current?.project_id !== project?.project_id) return;
    const latestDocument = working ?? base.current_revision.document;
    const dropPrefs = readTimelineBehaviorPrefs();
    const tracks = latestDocument.tracks;
    if (replaceTargetClipId) {
      if (incoming.length !== 1 || !intent || intent.zone !== "center" || intent.targetClipId !== replaceTargetClipId) {
        showNotice("替换目标已变化；时间线未修改。", "warning");
        return;
      }
      const target = latestDocument.clips.find(clip => clip.clip_id === replaceTargetClipId);
      const targetTrack = target ? tracks.find(track => track.id === target.track_id) : undefined;
      if (!target || !targetTrack || targetTrack.locked || latestDocument.locked_elements?.includes(target.clip_id)) {
        showNotice("替换目标已删除或锁定；时间线未修改。", "warning");
        return;
      }
      const committed = await patchTimeline(
        [{ op: "replace_clip_source", clip_id: target.clip_id, asset_id: incoming[0]!.asset_id }],
        `替换素材：${incoming[0]!.display_name}`,
        base,
      );
      if (committed) {
        exitLibraryPreview();
        if (partialImportNotice) showNotice(partialImportNotice, "warning");
      } else if (systemDrop) {
        showNotice(`${partialImportNotice ? `${partialImportNotice} ` : ""}成功导入的素材已保留在素材栏；时间线未修改。`, "warning");
      }
      return;
    }
    let resolvedIntent = intent;
    if (intent) {
      const bootstrappedEmpty = !timeline && !intent.hitTrackId;
      resolvedIntent = resolveTimelineAssetDropIntent({
        hit: bootstrappedEmpty
          ? { trackId: "V1", band: "body", clipId: null, zone: null }
          : {
              trackId: intent.hitTrackId,
              band: intent.band,
              clipId: intent.targetClipId,
              zone: intent.boundary ?? (intent.zone === "center" ? "replace" : null),
            },
        clips: latestDocument.clips,
        tracks,
        lockedClipIds: latestDocument.locked_elements,
        assetKinds: incoming.map(asset => asset.kind),
        itemCount: incoming.length,
        canReplace: true,
        pointerUs: bootstrappedEmpty ? 0 : intent.pointerUs,
        fpsNum: latestDocument.canvas.fps_num,
        fpsDen: latestDocument.canvas.fps_den,
        hasCoordinates: intent.hasCoordinates,
        defaultSlot: atIndex,
        altKey: intent.mode === "overwrite",
        mainTrackMagnet: dropPrefs.mainTrackMagnet,
        assetDurationsUs: incoming.map(asset => {
          const itemDuration = asset.media_info?.duration_us;
          return asset.kind === "image" ? 4_000_000 : typeof itemDuration === "number" ? itemDuration : null;
        }),
      });
      if (!resolvedIntent.accepts) {
        showNotice("素材落点在导入期间发生变化或目标轨道不可用；时间线未修改。", "warning");
        return;
      }
    }
    let operations: TimelinePatchOperation[];
    try {
      operations = planAssetDrop(
        incoming,
        tracks,
        resolvedIntent?.slot ?? atIndex,
        resolvedIntent?.trackId ?? trackId,
        edit?.mode === "overwrite" ? { atUs: edit.atUs } : undefined,
        resolvedIntent
          ? {
              intent: resolvedIntent,
              clips: latestDocument.clips,
              linkageEnabled: dropPrefs.linkageEnabled,
              fpsNum: latestDocument.canvas.fps_num,
              fpsDen: latestDocument.canvas.fps_den,
            }
          : undefined,
      );
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "无法规划素材覆盖。", "warning");
      return;
    }
    if (operations.length > 100) {
      showNotice("这组素材超出单次时间线操作上限，请分批拖入。", "warning");
      return;
    }
    const committed = await patchTimeline(
      operations,
      incoming.length > 1 ? `批量放入 ${incoming.length} 项素材` : `放入 ${incoming[0].display_name}`,
      base,
    );
    if (committed) {
      exitLibraryPreview();
      if (partialImportNotice) showNotice(partialImportNotice, "warning");
    } else if (systemDrop) {
      showNotice(`${partialImportNotice ? `${partialImportNotice} ` : ""}成功导入的素材已保留在素材栏；时间线未修改。`, "warning");
    }
  };


  const importAsset = async (kind: AssetKind) => {
    if (!project) return;
    const result = await window.desktop.importAsset({ project_id: project.project_id, kind });
    if (!result) return;
    adoptImportedAsset(result);
  };


  const refreshAssets = async () => {
    if (!project || refreshingAssets) return;
    const projectId = project.project_id;
    const epoch = projectDataEpochRef.current;
    setRefreshingAssets(true);
    try {
      const current = assets;
      const results = await Promise.all(
        current.map(async item => {
          try {
            return { item: await window.desktop.refreshAsset(item.asset.asset_id), failed: false };
          } catch {
            return { item, failed: true };
          }
        }),
      );
      const refreshed = results.map(result => result.item);
      const missing = refreshed.filter(item => item.asset.availability === "missing");
      const removedIds = new Set<string>();
      for (const item of missing) {
        try {
          await window.desktop.deleteAsset({ asset_id: item.asset.asset_id });
          removedIds.add(item.asset.asset_id);
        } catch {
          /* 仍被时间线/生成记录引用：保留在列表中 */
        }
      }
      const kept = refreshed.filter(item => !removedIds.has(item.asset.asset_id));
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setAssets(kept);
      const failed = results.filter(result => result.failed).length;
      const unavailable = kept.filter(item => item.asset.availability !== "available").length;
      if (failed || unavailable) {
        const detail = [
          removedIds.size && `已清理 ${removedIds.size} 项`,
          unavailable && `${unavailable} 项不可用，已保留`,
          failed && `${failed} 项未能检查，可重试`,
        ]
          .filter(Boolean)
          .join("，");
        showNotice(`已刷新素材库：${detail}。`, "warning");
      } else if (removedIds.size > 0) {
        showNotice(`已刷新素材库：清理了 ${removedIds.size} 个本地文件已删除的素材。`, "success");
      } else {
        showNotice("已刷新素材库：所有素材文件均正常。", "success");
      }
    } catch (error) {
      showNotice(safeErrorMessage(error, "素材库刷新失败，请稍后重试。"));
    } finally {
      setRefreshingAssets(false);
    }
  };


  const deleteAsset = async (asset: Asset) => {
    if (!project) return;
    const projectId = project.project_id;
    const epoch = projectDataEpochRef.current;
    setDeleteBusy(true);
    try {
      const counts = await window.desktop.deleteAsset({ asset_id: asset.asset_id, remove_timeline_clips: true });
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setAssets(items => items.filter(item => item.asset.asset_id !== asset.asset_id));
      setPendingDeleteAsset(undefined);
      setSaveState("已保存");
      if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch && timeline) {
        try {
          const latest = await window.desktop.getTimeline(projectId);
          if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
          acceptState(latest);
        } catch (timelineError) {
          if (!errorCode(timelineError).includes("TIMELINE_NOT_FOUND")) throw timelineError;
        }
      }
      showNotice(
        counts.removed_clips > 0
          ? `已删除素材「${asset.display_name}」，并从时间线移除 ${counts.removed_clips} 个相关片段。`
          : `已删除素材「${asset.display_name}」。`,
        "success",
      );
    } catch (error) {
      setPendingDeleteAsset(undefined);
      showNotice(safeErrorMessage(error, "素材删除失败，请刷新后重试。"));
    } finally {
      setDeleteBusy(false);
    }
  };


  const deleteJob = async (job: Job) => {
    const projectId = projectRef.current?.project_id;
    const epoch = projectDataEpochRef.current;
    try {
      if (!window.desktop.deleteJob) throw new Error("JOB_DELETE_UNAVAILABLE");
      await window.desktop.deleteJob(job.job_id);
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setJobs(items => items.filter(item => item.job_id !== job.job_id));
    } catch (error) {
      const code = errorCode(error);
      showNotice(
        code === "JOB_INVALID_STATE"
          ? "任务仍在进行中，请先取消后再删除。"
          : code === "JOB_REFERENCED"
            ? "该任务被渲染产物或生成记录引用，无法删除。"
            : safeErrorMessage(error, "任务删除失败，请刷新后重试。"),
      );
    }
  };


  const usedAssetIds = useMemo(() => new Set(working?.clips.map(clip => clip.asset_id)), [working?.clips]);


  const revealAsset = async (asset: Asset) => {
    try {
      const result = await window.desktop.revealAsset(asset.asset_id);
      if (result.status === "relocated" || result.status === "deleted") await refreshAssets();
    } catch (error) {
      showNotice(safeErrorMessage(error, "打开素材所在文件夹失败。"), "error");
    }
  };


  // "原始"分辨率档：素材最大短边（与 Core plan.py 同口径：无视频流兜底 1080，8K 钳 4K）。
  const originalShortEdge = useMemo(() => {
    let maxShort = 0;
    for (const item of assets) {
      const info = item.asset.media_info as MediaInfo | null;
      for (const stream of info?.video_streams ?? []) {
        const w = Number(stream.width ?? 0);
        const h = Number(stream.height ?? 0);
        if (w > 0 && h > 0) maxShort = Math.max(maxShort, Math.min(w, h));
      }
    }
    return maxShort > 0 ? Math.min(maxShort, 2160) : null;
  }, [assets]);


  const assetDragProps = (item: AssetPresentation) => ({
    draggable: isDraggableAsset(item.asset.kind) && item.asset.availability === "available",
    onDragStart: (event: React.DragEvent) => {
      if (!isDraggableAsset(item.asset.kind) || item.asset.availability !== "available") {
        event.preventDefault();
        return;
      }
      const ids = draggedAssetIds(item.asset.asset_id, visibleAssetOrder, selectedAssetIds);
      setActiveDraggedAssetIds(ids);
      if (ids.length > 1) event.dataTransfer.setData(ASSET_BATCH_DRAG, JSON.stringify(ids));
      else event.dataTransfer.setData(ASSET_DRAG, ids[0]);
      event.dataTransfer.effectAllowed = "copy";
    },
    onDragEnd: () => setActiveDraggedAssetIds([]),
    title: isDraggableAsset(item.asset.kind) ? "拖到 V1 时间线以插入；双击在预览播放" : undefined,
  });


  useEffect(() => {
    const clearAbortedAssetDrop = () => {
      clearSystemFileDrop();
      setActiveDraggedAssetIds([]);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearAbortedAssetDrop();
    };
    window.addEventListener("dragend", clearAbortedAssetDrop, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("dragend", clearAbortedAssetDrop, true);
      window.removeEventListener("keydown", onKeyDown, true);
      clearSystemFileDrop();
    };
  }, []);


  const firstMediaAsset = assets.find(item => (item.asset.kind === "video" || item.asset.kind === "image") && item.asset.availability === "available");
  return { adoptImportedAsset, assetAnchor, assetDragProps, assetFavorites, assetFilter, assetMenu, assetQuery, assetSortByName, assetView, assetViews, assets, assetsMirrorTruncatedRef, assetsRef, changeAssetView, changeLibraryScope, deleteAsset, deleteBusy, deleteJob, dropAsset, favoriteAssetIds, firstMediaAsset, importAsset, isDraggableAsset, libraryScope, menuAsset, originalShortEdge, pendingDeleteAsset, pickedAssetIds, projectAssetKey, refreshAssets, refreshingAssets, resetAssetSelection, revealAsset, selectAsset, selectedAssetId, selectedAssetIds, semanticAssetNames, setAssetFavorites, setAssetFilter, setAssetMenu, setAssetQuery, setAssetSortByName, setAssetViews, setAssets, setDeleteBusy, setLibraryScope, setPendingDeleteAsset, setPickedAssetIds, setRefreshingAssets, usedAssetIds, visibleAssetOrder, visibleAssetSet, visibleAssets };
}
