import { useCallback, useState } from "react";
import type { Asset, AssetId, AssetPresentation, CvAnalysisSummary, CvSample } from "@aivideo/contracts";
import { safeErrorMessage } from "../safeErrors.js";
import type { UseAssetAndMediaLibraryParams, ManagedJobSubscription } from "./useAssetAndMediaLibrary.js";

export function useCvAnalysis(params: UseAssetAndMediaLibraryParams, subscribeManagedJob: ManagedJobSubscription) {
  const { project, projectDataEpochRef, projectRef, showNotice } = params;


  // AI-2（Layer 0）：素材 CV 信号分析
  const [cvSummaries, setCvSummaries] = useState<Partial<Record<AssetId, CvAnalysisSummary>>>({});

  const [cvBusy, setCvBusy] = useState<AssetId | null>(null);

  // ADR-0005 阶段 2：密度旋钮（可选高级项；空 = 默认 4s / 10s·min⁻¹）。
  const [cvOptionsOpen, setCvOptionsOpen] = useState(false);

  const [cvOptionsAsset, setCvOptionsAsset] = useState<AssetPresentation | null>(null);

  const [cvTargetGapS, setCvTargetGapS] = useState("");

  const [cvBudgetPerMin, setCvBudgetPerMin] = useState("");

  // 阶段 C 稳定性包：CV 信号 sparkline
  const [cvSparkAssetId, setCvSparkAssetId] = useState<AssetId | null>(null);

  const [cvSparkSamples, setCvSparkSamples] = useState<CvSample[] | null>(null);


  const cvSummaryText = (asset: Asset): string | undefined => {
    const summary = cvSummaries[asset.asset_id];
    if (!summary?.status) return undefined;
    if (summary.status === "queued") return "AI 信号分析排队中";
    if (summary.status === "running") return "AI 信号分析进行中";
    if (summary.status === "ready" || summary.status === "stale") {
      const density = summary.density_status === "sparse" ? "密度 sparse" : summary.density_status === "full" ? "密度 full" : null;
      return `AI 信号${summary.status === "stale" ? "（已过期）" : ""} · 采样 ${summary.sample_count ?? 0} · 场景切换 ${summary.scene_cut_count ?? 0}${density ? ` · ${density}` : ""}`;
    }
    return "AI 信号分析失败";
  };


  const toggleCvSpark = (asset: Asset) => {
    if (cvSparkAssetId === asset.asset_id) {
      setCvSparkAssetId(null);
      setCvSparkSamples(null);
      return;
    }
    if (!project) return;
    const projectId = project.project_id;
    const epoch = projectDataEpochRef.current;
    setCvSparkAssetId(asset.asset_id);
    setCvSparkSamples(null);
    void window.desktop
      .listCvSamples({ project_id: projectId, asset_id: asset.asset_id })
      .then(page => {
        if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) setCvSparkSamples(page.samples);
      })
      .catch(() => {
        if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) {
          setCvSparkSamples([]);
          showNotice("CV 信号样本加载失败。", "error");
        }
      });
  };


  const refreshCvSummary = useCallback(
    async (assetId: AssetId) => {
      const currentProject = projectRef.current;
      if (!currentProject) return;
      const epoch = projectDataEpochRef.current;
      try {
        const summary = await window.desktop.getCvAnalysis({ project_id: currentProject.project_id, asset_id: assetId, generate: false });
        if (projectRef.current?.project_id !== currentProject.project_id || projectDataEpochRef.current !== epoch) return;
        setCvSummaries(current => ({ ...current, [assetId]: summary }));
      } catch {
        /* 摘要拉取失败不打断素材列表 */
      }
    },
    [projectRef, projectDataEpochRef],
  );

  const startCvAnalysis = (item: AssetPresentation, knobs?: { target_gap_us?: number; budget_per_minute_s?: number }) => {
    const assetId = item.asset.asset_id;
    if (!project || cvBusy) return;
    const projectId = project.project_id;
    const epoch = projectDataEpochRef.current;
    setCvBusy(assetId);
    void (async () => {
      try {
        const summary = await window.desktop.getCvAnalysis({
          project_id: projectId,
          asset_id: assetId,
          generate: true,
          ...(knobs?.target_gap_us ? { target_gap_us: knobs.target_gap_us } : {}),
          ...(knobs?.budget_per_minute_s ? { budget_per_minute_s: knobs.budget_per_minute_s } : {}),
        });
        if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) return;
        setCvSummaries(current => ({ ...current, [assetId]: summary }));
        if (summary.job_id) {
          subscribeManagedJob(summary.job_id, (job, unsubscribe) => {
            if (projectRef.current?.project_id !== projectId || projectDataEpochRef.current !== epoch) {
              unsubscribe();
              return;
            }
            if (["succeeded", "failed", "cancelled", "interrupted"].includes(job.status)) {
              unsubscribe();
              void refreshCvSummary(assetId);
            }
          });
        } else {
          void refreshCvSummary(assetId);
        }
      } catch (caught) {
        if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) {
          showNotice(safeErrorMessage(caught, "CV 信号分析发起失败。"), "error");
        }
      } finally {
        if (projectRef.current?.project_id === projectId && projectDataEpochRef.current === epoch) setCvBusy(null);
      }
    })();
  };

  const submitCvOptions = () => {
    if (!cvOptionsAsset) return;
    const gapMs = Number(cvTargetGapS);
    const budget = Number(cvBudgetPerMin);
    const knobs = {
      ...(cvTargetGapS.trim() !== "" && Number.isFinite(gapMs) && gapMs > 0 ? { target_gap_us: Math.round(gapMs * 1_000_000) } : {}),
      ...(cvBudgetPerMin.trim() !== "" && Number.isFinite(budget) && budget > 0 ? { budget_per_minute_s: budget } : {}),
    };
    startCvAnalysis(cvOptionsAsset, knobs);
    setCvOptionsOpen(false);
    setCvOptionsAsset(null);
    setCvTargetGapS("");
    setCvBudgetPerMin("");
  };
  return { cvBudgetPerMin, cvBusy, cvOptionsAsset, cvOptionsOpen, cvSparkAssetId, cvSparkSamples, cvSummaries, cvSummaryText, cvTargetGapS, refreshCvSummary, setCvBudgetPerMin, setCvBusy, setCvOptionsAsset, setCvOptionsOpen, setCvSparkAssetId, setCvSparkSamples, setCvSummaries, setCvTargetGapS, startCvAnalysis, submitCvOptions, toggleCvSpark };
}
