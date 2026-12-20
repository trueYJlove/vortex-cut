import { useEffect, useRef, useState } from "react";
import type React from "react";
import type { TimelineClip } from "@aivideo/contracts";
import type { AssetMediaEntry } from "../types.js";
import { ThumbnailLoader, defaultFilmstripSourceFactory } from "../thumbnail-loader.js";
import type { FilmstripSprite } from "../canvas/render/filmstrip-index.js";

/** 单素材退避档（ms）：生成中的预抽作业以低频重试，已 ready 素材立即取件。 */
export const SPRITE_RETRY_BACKOFF_MS = [250, 500, 1000, 2000, 2000, 2000, 2000, 2000, 2000, 2000] as const;

export interface FilmstripLoadDeps {
  loader: {
    registerSprite(assetId: string, entry: {
      bitmap: ImageBitmap; stepMs: number; cellW: number; cellH: number; count: number;
    }): void;
  };
  projectId: () => string | null;
  isDone: (assetId: string) => boolean;
  markLoaded: (assetId: string) => void;
  markSkipped: (assetId: string) => void;
  unmarkLoaded: (assetId: string) => void;
  onLoaded: () => void;
  stepMs?: number;
  backoffMs?: readonly number[];
  desktopApi?: {
    ensureFilmstrip(input: { project_id: string; asset_id: string; step_ms: number; generate: boolean }): Promise<{ status: string } | null>;
    filmstripMediaUrl(input: { project_id: string; asset_id: string; step_ms: number }): Promise<{
      media_url: string; step_ms: number; cell_w: number; cell_h: number; count: number;
    }>;
  };
  fetchImpl?: (url: string) => Promise<{ ok: boolean; status: number; blob(): Promise<Blob> }>;
  createBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  scheduleTimer?: (callback: () => void, ms: number) => number;
  cancelTimer?: (handle: number) => void;
}

/** Retry a filmstrip until it is ready, then register its bitmap and return cancellation. */
export function loadFilmstripsOnce(
  assetMedia: Array<{ asset_id: string; kind?: string }>,
  deps: FilmstripLoadDeps,
): () => void {
  const backoff = deps.backoffMs ?? SPRITE_RETRY_BACKOFF_MS;
  const stepMs = deps.stepMs ?? 1000;
  const timer = deps.scheduleTimer ?? ((callback, ms) => setTimeout(callback, ms) as unknown as number);
  const cancel = deps.cancelTimer ?? ((handle) => clearTimeout(handle));
  const handles = new Set<number>();
  let cancelled = false;

  const api = deps.desktopApi ?? (window as unknown as { desktop: FilmstripLoadDeps["desktopApi"] }).desktop!;
  const doFetch = deps.fetchImpl ?? ((url: string) => fetch(url));
  const makeBitmap = deps.createBitmap ?? ((blob: Blob) => createImageBitmap(blob));

  const schedule = (fn: () => void, ms: number): void => {
    const handle = timer(() => { handles.delete(handle); if (!cancelled) fn(); }, ms);
    handles.add(handle);
  };

  const run = (assetId: string, attempt: number): void => {
    if (cancelled) return;
    const retryOrGiveUp = (): void => {
      if (cancelled) return;
      const next = attempt + 1;
      if (next >= backoff.length) { deps.markSkipped(assetId); return; }
      schedule(() => run(assetId, next), backoff[next]!);
    };
    void (async () => {
      const projectId = deps.projectId();
      if (!projectId) { deps.unmarkLoaded(assetId); return; }
      try {
        const ensured = await api.ensureFilmstrip({ project_id: projectId, asset_id: assetId, step_ms: stepMs, generate: true });
        const status = ensured?.status;
        if (status !== "ready") {
          if (status === "failed") { deps.markSkipped(assetId); return; }
          retryOrGiveUp();
          return;
        }
        const sprite = await api.filmstripMediaUrl({ project_id: projectId, asset_id: assetId, step_ms: stepMs });
        const response = await doFetch(sprite.media_url);
        if (!response.ok) { retryOrGiveUp(); return; }
        const bitmap = await makeBitmap(await response.blob());
        if (cancelled) { bitmap.close(); return; }
        deps.loader.registerSprite(assetId, { bitmap, stepMs: sprite.step_ms, cellW: sprite.cell_w, cellH: sprite.cell_h, count: sprite.count });
        deps.markLoaded(assetId);
        deps.onLoaded();
      } catch {
        retryOrGiveUp();
      }
    })();
  };

  for (const media of assetMedia) {
    if (!media.asset_id || deps.isDone(media.asset_id)) continue;
    if (media.kind && media.kind !== "video") { deps.markSkipped(media.asset_id); continue; }
    deps.markLoaded(media.asset_id);
    run(media.asset_id, 0);
  }

  return () => {
    cancelled = true;
    for (const handle of handles) cancel(handle);
    handles.clear();
  };
}

export interface UseTimelineFilmstripLoaderParams {
  projectId: string | null;
  assetMedia: AssetMediaEntry[];
  clips: TimelineClip[];
  thumbnailCache: React.MutableRefObject<Map<string, HTMLCanvasElement>>;
}

export function useTimelineFilmstripLoader({ projectId, assetMedia, clips, thumbnailCache }: UseTimelineFilmstripLoaderParams) {
  const [thumbnailVersion, setThumbnailVersion] = useState(0);
  const markThumbnailChanged = () => setThumbnailVersion(version => version + 1);
  const [thumbnailLoader, setThumbnailLoader] = useState<ThumbnailLoader | null>(null);
  const projectIdRef = useRef<string | null>(projectId);
  projectIdRef.current = projectId;
  const spriteLoadedRef = useRef<Set<string>>(new Set());
  const spriteSkippedRef = useRef<Set<string>>(new Set());
  const spriteInflightRef = useRef<Map<string, () => void>>(new Map());
  const spriteStoreRef = useRef<Map<string, FilmstripSprite>>(new Map());
  const spriteProjectIdRef = useRef<string | null>(projectId);
  const thumbnailLoaderRef = useRef<ThumbnailLoader | null>(null);

  useEffect(() => { thumbnailLoaderRef.current = thumbnailLoader; }, [thumbnailLoader]);
  useEffect(() => {
    if (spriteProjectIdRef.current === projectId) return;
    for (const cancel of spriteInflightRef.current.values()) cancel();
    spriteInflightRef.current.clear();
    for (const [assetId, entry] of spriteStoreRef.current) {
      thumbnailLoaderRef.current?.disposeSprite(assetId);
      entry.bitmap.close();
    }
    spriteStoreRef.current.clear();
    spriteLoadedRef.current.clear();
    spriteSkippedRef.current.clear();
    thumbnailCache.current.clear();
    spriteProjectIdRef.current = projectId;
  }, [projectId, thumbnailCache]);

  useEffect(() => {
    if (!thumbnailLoader) return;
    const visualVideoAssetIds = new Set<string>(clips.filter(clip => clip.asset_kind === "video").map(clip => clip.asset_id));
    for (const [assetId, cancel] of [...spriteInflightRef.current]) {
      if (!visualVideoAssetIds.has(assetId)) { cancel(); spriteInflightRef.current.delete(assetId); }
    }
    const pending = assetMedia.filter(media =>
      media.asset_id
      && media.kind === "video"
      && visualVideoAssetIds.has(media.asset_id)
      && !spriteInflightRef.current.has(media.asset_id)
      && !spriteLoadedRef.current.has(media.asset_id)
      && !spriteSkippedRef.current.has(media.asset_id),
    );
    for (const media of pending) {
      const cancel = loadFilmstripsOnce([media], {
        loader: {
          registerSprite: (assetId, entry) => {
            spriteStoreRef.current.set(assetId, entry);
            thumbnailLoaderRef.current?.registerSprite(assetId, entry);
          },
        },
        projectId: () => projectIdRef.current,
        isDone: () => false,
        markLoaded: () => spriteLoadedRef.current.add(media.asset_id),
        markSkipped: () => spriteSkippedRef.current.add(media.asset_id),
        unmarkLoaded: () => undefined,
        onLoaded: () => setThumbnailVersion(version => version + 1),
      });
      spriteInflightRef.current.set(media.asset_id, cancel);
    }
  }, [assetMedia, clips, thumbnailLoader]);

  useEffect(() => () => {
    for (const cancel of spriteInflightRef.current.values()) cancel();
    spriteInflightRef.current.clear();
    for (const [assetId, entry] of spriteStoreRef.current) {
      thumbnailLoaderRef.current?.disposeSprite(assetId);
      entry.bitmap.close();
    }
    spriteStoreRef.current.clear();
  }, []);

  useEffect(() => {
    if (!thumbnailLoader) return;
    for (const [assetId, entry] of spriteStoreRef.current) thumbnailLoader.registerSprite(assetId, entry);
    if (spriteStoreRef.current.size > 0) setThumbnailVersion(version => version + 1);
  }, [thumbnailLoader]);

  useEffect(() => {
    const loader = new ThumbnailLoader({
      createFilmstripSource: defaultFilmstripSourceFactory(assetId => window.desktop.assetMediaTicket(assetId as AssetMediaEntry["asset_id"]).then(result => result.media_url)),
      onBatchLoaded: keys => {
        const cache = thumbnailCache.current;
        if (!loader) return;
        let changed = false;
        for (const key of keys) {
          const frame = loader.peek(key);
          if (!frame) continue;
          cache.set(key, frame.canvas);
          const prefix = key.split(":").slice(0, -2).join(":");
          cache.set(`${prefix}:preview`, frame.canvas);
          changed = true;
        }
        if (changed) setThumbnailVersion(version => version + 1);
      },
    });
    setThumbnailLoader(loader);
    return () => {
      loader.dispose();
      setThumbnailLoader(current => current === loader ? null : current);
    };
  }, [thumbnailCache]);

  return { thumbnailLoader, spriteStoreRef, thumbnailVersion, markThumbnailChanged };
}
