import { useCallback, useEffect, useRef } from "react";
import type React from "react";
import type { Job, ModelSummary, Project, TimelineDocument, TimelinePatchOperation, TimelineState } from "@aivideo/contracts";
import type { NoticeTone, SaveState } from "../appHelpers.js";
import { useMediaLibrary } from "./useMediaLibrary.js";
import { useTranscriptionAndModels } from "./useTranscriptionAndModels.js";
import { useCvAnalysis } from "./useCvAnalysis.js";

export interface UseAssetAndMediaLibraryParams {
  project: Project | undefined;
  projectRef: React.MutableRefObject<Project | undefined>;
  projectDataEpochRef: React.MutableRefObject<number>;
  timeline: TimelineState | undefined;
  working: TimelineDocument | undefined;
  models: ModelSummary[];
  setModels: React.Dispatch<React.SetStateAction<ModelSummary[]>>;
  setJobs: React.Dispatch<React.SetStateAction<Job[]>>;
  setSaveState: React.Dispatch<React.SetStateAction<SaveState>>;
  acceptState: (next: TimelineState) => void;
  patchTimeline: (operations: TimelinePatchOperation[], summary: string, base?: TimelineState) => Promise<boolean>;
  createTimeline: (
    source: Parameters<typeof window.desktop.createTimeline>[0]["timeline"]["source"],
  ) => Promise<TimelineState | undefined>;
  loadProjectData: (selected: Project) => Promise<void>;
  ensureFilmstripForAsset: (assetId: string) => void;
  requestProxyJob: (assetId: string) => void;
  exitLibraryPreview: () => void;
  showNotice: (text: string, tone?: NoticeTone) => void;
}

export type ManagedJobSubscription = (jobId: Job["job_id"], onUpdate: (job: Job, unsubscribe: () => void) => void) => () => void;

export function useAssetAndMediaLibrary(params: UseAssetAndMediaLibraryParams) {
  const { project } = params;
  const jobUnsubscribersRef = useRef(new Set<() => void>());
  const subscribeManagedJob: ManagedJobSubscription = useCallback((jobId, onUpdate) => {
    let nativeUnsubscribe: () => void = () => undefined;
    let stopped = false;
    const unsubscribe = () => {
      if (stopped) return;
      stopped = true;
      jobUnsubscribersRef.current.delete(unsubscribe);
      nativeUnsubscribe();
    };
    nativeUnsubscribe = window.desktop.subscribeJob(jobId, updated => {
      if (!stopped) onUpdate(updated, unsubscribe);
    });
    if (!stopped) jobUnsubscribersRef.current.add(unsubscribe);
    return unsubscribe;
  }, []);
  useEffect(() => () => {
    for (const unsubscribe of [...jobUnsubscribersRef.current]) unsubscribe();
    jobUnsubscribersRef.current.clear();
  }, [project?.project_id]);

  const media = useMediaLibrary(params);
  const transcription = useTranscriptionAndModels(params, media.assets, subscribeManagedJob);
  const trans = transcription;
  const cv = useCvAnalysis(params, subscribeManagedJob);
  const resetAssetLibraryOnSwitch = (hardReset: boolean) => {
    transcription.transcriptQueueRef.current?.advanceGeneration();
    transcription.transcriptSummaryQueueRef.current?.advanceGeneration();
    media.setAssets([]);
    transcription.setTranscripts({});
    transcription.setTranscriptSummaries({});
    transcription.setViewingTranscript(undefined);
    media.resetAssetSelection();
    if (hardReset) {
      media.setAssetQuery("");
      media.setAssetFilter("all");
      media.setLibraryScope("import");
      cv.setCvSummaries({});
      cv.setCvSparkAssetId(null);
      cv.setCvSparkSamples(null);
      cv.setCvBusy(null);
      cv.setCvOptionsOpen(false);
      cv.setCvOptionsAsset(null);
      transcription.setTranscriptionAsset(undefined);
      media.setPendingDeleteAsset(undefined);
      transcription.setPendingDeleteTranscript(undefined);
      transcription.setDeleteTranscriptBusy(false);
      media.setDeleteBusy(false);
      media.setRefreshingAssets(false);
    }
  };

  return {
    assets: media.assets,
    setAssets: media.setAssets,
    assetsRef: media.assetsRef,
    assetsMirrorTruncatedRef: media.assetsMirrorTruncatedRef,
    assetQuery: media.assetQuery,
    setAssetQuery: media.setAssetQuery,
    assetFilter: media.assetFilter,
    setAssetFilter: media.setAssetFilter,
    libraryScope: media.libraryScope,
    changeLibraryScope: media.changeLibraryScope,
    assetFavorites: media.assetFavorites,
    setAssetFavorites: media.setAssetFavorites,
    favoriteAssetIds: media.favoriteAssetIds,
    assetView: media.assetView,
    changeAssetView: media.changeAssetView,
    assetSortByName: media.assetSortByName,
    setAssetSortByName: media.setAssetSortByName,
    semanticAssetNames: media.semanticAssetNames,
    visibleAssets: media.visibleAssets,
    transcripts: trans.transcripts,
    transcriptSummaries: trans.transcriptSummaries,
    setTranscriptSummaries: trans.setTranscriptSummaries,
    transcriptSummaryQueueRef: trans.transcriptSummaryQueueRef,
    confirmModel: trans.confirmModel,
    setConfirmModel: trans.setConfirmModel,
    licenseAccepted: trans.licenseAccepted,
    setLicenseAccepted: trans.setLicenseAccepted,
    transcriptionAsset: trans.transcriptionAsset,
    pendingDeleteAsset: media.pendingDeleteAsset,
    setPendingDeleteAsset: media.setPendingDeleteAsset,
    visibleAssetOrder: media.visibleAssetOrder,
    selectedAssetIds: media.selectedAssetIds,
    selectedAssetId: media.selectedAssetId,
    assetMenu: media.assetMenu,
    setAssetMenu: media.setAssetMenu,
    menuAsset: media.menuAsset,
    resetAssetSelection: media.resetAssetSelection,
    selectAsset: media.selectAsset,
    setPickedAssetIds: media.setPickedAssetIds,
    deleteBusy: media.deleteBusy,
    refreshingAssets: media.refreshingAssets,
    viewingTranscript: trans.viewingTranscript,
    setViewingTranscript: trans.setViewingTranscript,
    language: trans.language,
    setLanguage: trans.setLanguage,
    wordTimestamps: trans.wordTimestamps,
    setWordTimestamps: trans.setWordTimestamps,
    selectedSegments: trans.selectedSegments,
    setSelectedSegments: trans.setSelectedSegments,
    captionsOptimize: trans.captionsOptimize,
    setCaptionsOptimize: trans.setCaptionsOptimize,
    pendingDeleteTranscript: trans.pendingDeleteTranscript,
    setPendingDeleteTranscript: trans.setPendingDeleteTranscript,
    deleteTranscriptBusy: trans.deleteTranscriptBusy,
    cvSummaries: cv.cvSummaries,
    cvBusy: cv.cvBusy,
    cvOptionsOpen: cv.cvOptionsOpen,
    setCvOptionsOpen: cv.setCvOptionsOpen,
    cvOptionsAsset: cv.cvOptionsAsset,
    setCvOptionsAsset: cv.setCvOptionsAsset,
    cvTargetGapS: cv.cvTargetGapS,
    setCvTargetGapS: cv.setCvTargetGapS,
    cvBudgetPerMin: cv.cvBudgetPerMin,
    setCvBudgetPerMin: cv.setCvBudgetPerMin,
    cvSparkAssetId: cv.cvSparkAssetId,
    cvSparkSamples: cv.cvSparkSamples,
    resetAssetLibraryOnSwitch: resetAssetLibraryOnSwitch,
    isDraggableAsset: media.isDraggableAsset,
    adoptImportedAsset: media.adoptImportedAsset,
    dropAsset: media.dropAsset,
    insertSegments: trans.insertSegments,
    importAsset: media.importAsset,
    refreshAssets: media.refreshAssets,
    deleteAsset: media.deleteAsset,
    deleteTranscript: trans.deleteTranscript,
    openDeleteTranscriptDialog: trans.openDeleteTranscriptDialog,
    deleteJob: media.deleteJob,
    usedAssetIds: media.usedAssetIds,
    cvSummaryText: cv.cvSummaryText,
    toggleCvSpark: cv.toggleCvSpark,
    revealAsset: media.revealAsset,
    originalShortEdge: media.originalShortEdge,
    assetDragProps: media.assetDragProps,
    openModel: trans.openModel,
    downloadModel: trans.downloadModel,
    cancelModel: trans.cancelModel,
    startTranscription: trans.startTranscription,
    submitTranscription: trans.submitTranscription,
    retryTranscription: trans.retryTranscription,
    cancelJob: trans.cancelJob,
    startCvAnalysis: cv.startCvAnalysis,
    submitCvOptions: cv.submitCvOptions,
    viewTranscript: trans.viewTranscript,
    firstMediaAsset: media.firstMediaAsset,
    firstTranscribableAsset: trans.firstTranscribableAsset,
    loadedTranscript: trans.loadedTranscript,
    transcriptRows: trans.transcriptRows,
    setTranscriptionAsset: trans.setTranscriptionAsset,
  };
}
