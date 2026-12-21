# Vortex Cut MCP 接口指南（`vcut-mcp`）

Vortex Cut 通过标准 stdio MCP（Model Context Protocol `2024-11-05`）将核心能力暴露给外部 AI Agent（如 Claude Code、Codex、Cursor 等），让 AI 直接理解视频素材（口播、说话人、视觉标签、切镜/运动/清晰度信号）、规划剪辑方案、执行原子落盘，并触发和监控权威预览渲染与导出任务。

## 启动与环境变量

运行中的 Vortex Cut 桌面端或本地 Core sidecar 监听在 `AIVS_CORE_URL`，鉴权使用 `AIVS_SESSION_TOKEN`：

```bash
AIVS_CORE_URL=http://127.0.0.1:8765 \
AIVS_SESSION_TOKEN=<your-session-token> \
python -m aivs_core.mcp_server
```

安装可编辑包后也可直接运行 `vcut-mcp`。

## MCP 客户端配置示例

```json
{
  "mcpServers": {
    "vortex-cut": {
      "command": "python",
      "args": ["-m", "aivs_core.mcp_server"],
      "env": {
        "AIVS_CORE_URL": "http://127.0.0.1:8765",
        "AIVS_SESSION_TOKEN": "<your-session-token>"
      }
    }
  }
}
```

## 已暴露工具清单（共 21 个）

- **项目与素材理解**：`list_projects`、`get_project_overview`、`list_assets`、`get_asset_transcript`、`search_semantic_clips`
- **视觉与语音信号分析**：`get_asset_frame_tags`、`search_project_frame_tags`、`get_asset_cv_samples`（支持 `scene_cuts_only` 与 `max_samples` 降采样）、`get_asset_diarization_turns`
- **确定性剪辑语法**：`list_editing_grammar_planners`、`propose_editing_grammar`、`apply_editing_grammar_proposal`
- **时间线读取、原子补丁与回滚**：`get_timeline`、`patch_timeline`、`undo_timeline`、`redo_timeline`
- **任务监控与权威渲染/导出**：`list_project_jobs`、`get_job`、`cancel_job`、`create_preview_render`、`list_exports`

## AI 剪辑标准调用闭环

1. **多模态理解项目与素材**：调用 `list_projects` → `get_project_overview`（同时返回秒级与整数微秒时间线摘要及最新 `revision_id`）；按素材类型读取 `get_asset_transcript`、`get_asset_diarization_turns`、`search_semantic_clips`、`get_asset_frame_tags` / `search_project_frame_tags` 以及 `get_asset_cv_samples`（用 `scene_cuts_only: true` 快速拿镜头切点）。
2. **优先使用确定性剪辑语法**：调用 `list_editing_grammar_planners` → `propose_editing_grammar`（如 `remove_pauses`、`beat_sync`、`lj_cut`、`unify_loudness`）→ `apply_editing_grammar_proposal`。
3. **精细原子剪辑与回退**：调用 `patch_timeline`（携带最新 `base_revision_id` 乐观锁防并发冲突）；若效果不满意可调用 `undo_timeline` / `redo_timeline` 无损回退。
4. **渲染与任务监控**：调用 `create_preview_render` 发起权威预览渲染，通过 `list_project_jobs` / `get_job` 轮询进度（必要时 `cancel_job`），并用 `list_exports` 查看项目最终导出记录。
