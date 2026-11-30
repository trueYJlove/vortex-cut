import type {
  CommandDefinition,
  ExportBatchCreateCommandPayload,
  ExportCreatePayload,
  PreviewGeneratePayload,
} from "./types.js";

export const previewGenerateCommand: CommandDefinition<PreviewGeneratePayload, { reused: boolean; previewId: string | null; jobId: string | null }> = {
  id: "preview.generate",
  label: "生成预览",
  description: "基于当前已提交 Timeline Revision 生成权威渲染预览。",
  scopes: ["export", "global"],
  group: "时间线",
  shortcut: "Ctrl+Enter",
  mcpExpose: true,
  inputSchema: {
    type: "object",
    properties: {
      encoderMode: { type: "string", description: "可选编码器模式：auto 或 software", enum: ["auto", "software"] },
      outputRatio: { type: "string", description: "可选输出画幅比例：169 / 916 / 11 / 43 / 34 / fit", enum: ["169", "916", "11", "43", "34", "fit"] },
    },
    additionalProperties: false,
  },
  disabledReason: ctx => ctx.renderDisabledReason,
  execute: (ctx, payload) => ctx.generatePreview(payload),
};

export const exportCreateCommand: CommandDefinition<ExportCreatePayload, { jobId: string; exportRecordId: string | null }> = {
  id: "export.create",
  label: "创建导出任务",
  description: "触发正式视频导出任务（可传已授权 destinationGrantId 或默认文件名与画质规格）。",
  scopes: ["export", "global"],
  mcpExpose: true,
  inputSchema: {
    type: "object",
    properties: {
      destinationGrantId: { type: "string", description: "可选已授权导出路径 ID（无头调用时可直接传入）" },
      fileName: { type: "string", description: "建议导出文件名（缺省按项目名称生成）" },
      quality: { type: "string", description: "导出画质档位", enum: ["standard", "high", "ultra"] },
      resolution: { type: "string", description: "短边分辨率档位", enum: ["480p", "720p", "1080p", "2k", "4k", "original"] },
      frameRate: { type: "integer", description: "导出帧率", enum: [24, 25, 30, 60] },
      encoderMode: { type: "string", description: "编码器模式", enum: ["auto", "software"] },
      outputRatio: { type: "string", description: "输出画幅比例", enum: ["169", "916", "11", "43", "34", "fit"] },
    },
    additionalProperties: false,
  },
  disabledReason: ctx => ctx.renderDisabledReason,
  execute: (ctx, payload) => ctx.createExport(payload ?? {}),
};

export const exportCreateBatchCommand: CommandDefinition<ExportBatchCreateCommandPayload, { batch: import("@aivideo/contracts").ExportBatch; jobs: import("@aivideo/contracts").Job[] }> = {
  id: "export.createBatch",
  label: "创建批量导出任务",
  description: "为已生成预览的平台规格创建批量导出任务。",
  scopes: ["export"],
  mcpExpose: false,
  inputSchema: {
    type: "object",
    properties: {
      timelineRevisionId: { type: "string", description: "正式时间线 Revision ID" },
      directoryGrantId: { type: "string", description: "已授权批量导出目录 ID" },
      items: {
        type: "array",
        description: "已生成 rendition preview 的批量导出项",
        minItems: 1,
        items: {
          type: "object",
          description: "一个 rendition preview",
          properties: {
            renditionSnapshotId: { type: "string", description: "RenditionSnapshot ID" },
            previewArtifactId: { type: "string", description: "预览渲染产物 ID" },
            encoderMode: { type: "string", description: "可选编码器模式", enum: ["auto", "software"] },
          },
          required: ["renditionSnapshotId", "previewArtifactId"],
          additionalProperties: false,
        },
      },
    },
    required: ["timelineRevisionId", "directoryGrantId", "items"],
    additionalProperties: false,
  },
  disabledReason: ctx => {
    if (!ctx.project) return "需要项目";
    if (!ctx.timeline || ctx.timeline.project_id !== ctx.project.project_id) return "需要当前项目时间线";
    if (ctx.timeline.draft) return "请先提交或丢弃草稿，再导出正式 Revision";
    return ctx.renderDisabledReason;
  },
  execute(ctx, payload) {
    if (!ctx.project || !ctx.timeline) {
      return { ok: false, command: "export.createBatch", code: "TIMELINE_REQUIRED", message: "需要项目和时间线" };
    }
    if (payload.timelineRevisionId !== ctx.timeline.current_revision.timeline_revision_id) {
      return { ok: false, command: "export.createBatch", code: "CONFLICT", message: "批量预览对应的时间线版本已变化，请重新生成预览。", retryable: true };
    }
    return ctx.createExportBatch(payload);
  },
};

export const renderCommands = [
  previewGenerateCommand,
  exportCreateCommand,
  exportCreateBatchCommand,
] as const;
