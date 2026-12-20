import { useRef, useState } from "react";
import type { Asset, Job, ModelDetail, ModelSummary, Transcript, TranscriptSummary } from "@aivideo/contracts";
import { BoundedTaskQueue } from "../request-scheduling.js";
import { errorCode, safeErrorMessage } from "../safeErrors.js";
import { isTranscribable } from "../appHelpers.js";
import type { UseAssetAndMediaLibraryParams, ManagedJobSubscription } from "./useAssetAndMediaLibrary.js";
import type { AssetPresentation } from "@aivideo/contracts";

export function useTranscriptionAndModels(params: UseAssetAndMediaLibraryParams, assets: AssetPresentation[], subscribeManagedJob: ManagedJobSubscription) {
  const { createTimeline, loadProjectData, models, patchTimeline, project, projectDataEpochRef, projectRef, setJobs, setModels, showNotice, timeline, working } = params;


  const [transcripts, setTranscripts] = useState<Record<string, Transcript[]>>({});

  const [transcriptSummaries, setTranscriptSummaries] = useState<Record<string, TranscriptSummary[]>>({});

  const transcriptQueueRef = useRef<BoundedTaskQueue<Transcript> | null>(null);

  /** 转录摘要分页（listTranscripts）专用队列：与正文队列分开类型，同样 ≤4 并发。 */
  const transcriptSummaryQueueRef = useRef<BoundedTaskQueue<{ items: TranscriptSummary[] }> | null>(null);


  const [confirmModel, setConfirmModel] = useState<ModelDetail>();

  const [licenseAccepted, setLicenseAccepted] = useState(false);

  const [transcriptionAsset, setTranscriptionAsset] = useState<Asset>();

  const [viewingTranscript, setViewingTranscript] = useState<Transcript>();

  const [language, setLanguage] = useState("auto");

  const [wordTimestamps, setWordTimestamps] = useState(true);

  const [selectedSegments, setSelectedSegments] = useState<Record<string, string[]>>({});

  // AI 字幕优化（Slice 5）：发起入口在转录页，紧挨“追加所选片段”；
  // 记录发起时锁定的转录与片段，避免对话框打开期间勾选变化导致外传内容漂移。
  const [captionsOptimize, setCaptionsOptimize] = useState<{ transcript: Transcript; segmentIds: string[] }>();

  // 转录删除确认（危险操作需显式确认；仍被时间线字幕引用时 Core 拒绝）。
  const [pendingDeleteTranscript, setPendingDeleteTranscript] = useState<Pick<TranscriptSummary, "transcript_id">>();

  const [deleteTranscriptBusy, setDeleteTranscriptBusy] = useState(false);


  const insertSegments = (transcript: Transcript) => {
    const ids = selectedSegments[transcript.transcript_id] ?? [];
    if (!ids.length) return;
    const source = {
      kind: "transcript_selection" as const,
      transcript_id: transcript.transcript_id,
      segment_ids: ids as never[],
      padding_before_us: 150_000,
      padding_after_us: 150_000,
      create_captions: true,
    };
    if (timeline) {
      void patchTimeline(
        [
          {
            op: "insert_transcript_segments",
            transcript_id: transcript.transcript_id,
            segment_ids: ids as never[],
            at_index: working?.clips.length ?? 0,
            padding_before_us: 150_000,
            padding_after_us: 150_000,
            create_captions: true,
            layout: "blurred_background",
          },
        ],
        "追加转录选段",
      );
    } else {
      void createTimeline(source);
    }
  };


  const deleteTranscript = async (transcript: Pick<TranscriptSummary, "transcript_id">) => {
    const projectId = projectRef.current?.project_id;
    const epoch = projectDataEpochRef.current;
    setDeleteTranscriptBusy(true);
    try {
      if (!window.desktop.deleteTranscript) throw new Error("TRANSCRIPTION_DELETE_UNAVAILABLE");
      await window.desktop.deleteTranscript(transcript.transcript_id);
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setPendingDeleteTranscript(undefined);
      setViewingTranscript(current => (current?.transcript_id === transcript.transcript_id ? undefined : current));
      setTranscripts(current => {
        const next = { ...current };
        for (const assetId of Object.keys(next)) {
          const kept = next[assetId].filter(item => item.transcript_id !== transcript.transcript_id);
          if (kept.length) next[assetId] = kept;
          else delete next[assetId];
        }
        return next;
      });
      setSelectedSegments(current => {
        if (!(transcript.transcript_id in current)) return current;
        const next = { ...current };
        delete next[transcript.transcript_id];
        return next;
      });
      setTranscriptSummaries(current => {
        const next = { ...current };
        for (const assetId of Object.keys(next)) {
          const kept = next[assetId].filter(item => item.transcript_id !== transcript.transcript_id);
          if (kept.length) next[assetId] = kept;
          else delete next[assetId];
        }
        return next;
      });
      showNotice("已删除该转录。", "success");
      if (projectRef.current) void loadProjectData(projectRef.current).catch(() => undefined);
    } catch (error) {
      const code = errorCode(error);
      setPendingDeleteTranscript(undefined);
      showNotice(
        code === "TRANSCRIPTION_IN_USE"
          ? "该转录已被时间线字幕引用，请先移除相关字幕或片段后再删除。"
          : safeErrorMessage(error, "转录删除失败，请刷新后重试。"),
      );
    } finally {
      setDeleteTranscriptBusy(false);
    }
  };


  const openDeleteTranscriptDialog = (summary: Pick<TranscriptSummary, "transcript_id">) => {
    setDeleteTranscriptBusy(false);
    setPendingDeleteTranscript(summary);
  };


  const openModel = async (model: ModelSummary) => {
    const detail = await window.desktop.getModel(model.model_id);
    setConfirmModel(detail);
    setLicenseAccepted(!detail.license.acceptance_required);
  };

  const downloadModel = async () => {
    if (!confirmModel) return;
    const result = await window.desktop.downloadModel({
      model_id: confirmModel.model_id,
      license_acceptance: confirmModel.license.acceptance_required ? confirmModel.license.id : null,
    });
    setModels(items => items.map(item => (item.model_id === result.model.model_id ? result.model : item)));
    setJobs(items => [result.job, ...items]);
    setConfirmModel(undefined);
  };

  const cancelModel = async (model: ModelSummary) => {
    const result = await window.desktop.cancelModelDownload(model.model_id);
    setModels(items => items.map(item => (item.model_id === result.model.model_id ? result.model : item)));
    setJobs(items => [result.job, ...items.filter(item => item.job_id !== result.job.job_id)]);
  };

  const startTranscription = (asset: Asset) => {
    const ready = models.find(model => model.status === "ready" && model.provider_status === "installed");
    if (!ready) {
      const candidate = models[0];
      if (candidate) void openModel(candidate);
      else showNotice("当前没有可用的本地 ASR 模型", "warning");
      return;
    }
    setTranscriptionAsset(asset);
  };

  const trackTranscriptionJob = (job: Job) => {
    const projectId = project?.project_id;
    const epoch = projectDataEpochRef.current;
    if (!projectId) return;
    try {
      subscribeManagedJob(job.job_id, (updated, unsubscribe) => {
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) {
        unsubscribe();
        return;
      }
      setJobs(items => [updated, ...items.filter(item => item.job_id !== updated.job_id)]);
      if (["succeeded", "failed", "cancelled", "interrupted"].includes(updated.status)) {
        unsubscribe();
        if (updated.status === "succeeded" && projectRef.current) {
          void loadProjectData(projectRef.current).catch(() => undefined);
        }
      }
      });
    } catch (error) {
      if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) {
        showNotice(safeErrorMessage(error, "任务状态订阅失败，请刷新任务状态。"));
      }
    }
  };

  const submitTranscription = async () => {
    if (!transcriptionAsset) return;
    const model = models.find(item => item.status === "ready" && item.provider_status === "installed");
    if (!model) return;
    const projectId = projectRef.current?.project_id;
    if (!projectId) return;
    const epoch = projectDataEpochRef.current;
    try {
      const result = await window.desktop.createTranscription({
        asset_id: transcriptionAsset.asset_id,
        model_id: model.model_id,
        language,
        word_timestamps: wordTimestamps,
        license_acceptance: null,
      });
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setJobs(items => [result.job, ...items]);
      setTranscriptionAsset(undefined);
      trackTranscriptionJob(result.job);
    } catch (error) {
      if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) {
        showNotice(safeErrorMessage(error, "启动转录失败。"));
      }
    }
  };

  const retryTranscription = async (job: Job) => {
    if (!job.asset_id || !job.model_id) return;
    const projectId = projectRef.current?.project_id;
    const epoch = projectDataEpochRef.current;
    try {
      const result = await window.desktop.createTranscription({
        asset_id: job.asset_id,
        model_id: job.model_id,
        language: "auto",
        word_timestamps: true,
        license_acceptance: null,
      });
      if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
      setJobs(items => [result.job, ...items]);
      trackTranscriptionJob(result.job);
    } catch (error) {
      if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) {
        showNotice(safeErrorMessage(error, "重试转录失败。"));
      }
    }
  };

  const cancelJob = async (job: Job) => {
    const updated = await window.desktop.cancelJob(job.job_id);
    setJobs(items => items.map(item => (item.job_id === updated.job_id ? updated : item)));
  };


  // A08：转录正文按需加载（选中 chip 时才 getTranscript，经并发≤4 队列 + 项目代次作废）
  const viewTranscript = async (summary: TranscriptSummary) => {
    const cached = Object.values(transcripts).flat().find(item => item.transcript_id === summary.transcript_id);
    if (cached) {
      setViewingTranscript(cached);
      return;
    }
    const epoch = projectDataEpochRef.current;
    const queue = (transcriptQueueRef.current ??= new BoundedTaskQueue<Transcript>(4));
    const result = await queue.push(() => window.desktop.getTranscript(summary.transcript_id));
    if (result === queue.skipped || epoch !== projectDataEpochRef.current) return;
    const transcript = result as Transcript;
    setViewingTranscript(transcript);
    setTranscripts(current => ({ ...current, [transcript.asset_id]: [...(current[transcript.asset_id] ?? []), transcript] }));
  };

  const firstTranscribableAsset = assets.find(item => isTranscribable(item.asset));

  const loadedTranscript = (transcriptId: string) =>
    Object.values(transcripts).flat().find(item => item.transcript_id === transcriptId);

  const transcriptRows = assets
    .filter(item => isTranscribable(item.asset))
    .flatMap(assetItem => (transcriptSummaries[assetItem.asset.asset_id] ?? []).map(summary => ({ summary, assetName: assetItem.asset.display_name })));
  return { cancelJob, cancelModel, captionsOptimize, confirmModel, deleteTranscript, deleteTranscriptBusy, downloadModel, firstTranscribableAsset, insertSegments, language, licenseAccepted, loadedTranscript, openDeleteTranscriptDialog, openModel, pendingDeleteTranscript, retryTranscription, selectedSegments, setCaptionsOptimize, setConfirmModel, setDeleteTranscriptBusy, setLanguage, setLicenseAccepted, setPendingDeleteTranscript, setSelectedSegments, setTranscriptSummaries, setTranscriptionAsset, setTranscripts, setViewingTranscript, setWordTimestamps, startTranscription, submitTranscription, trackTranscriptionJob, transcriptQueueRef, transcriptRows, transcriptSummaries, transcriptSummaryQueueRef, transcriptionAsset, transcripts, viewTranscript, viewingTranscript, wordTimestamps };
}
