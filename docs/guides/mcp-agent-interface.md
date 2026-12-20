# Vortex Cut MCP 接口指南（`vcut-mcp`）

Vortex Cut 通过标准 stdio MCP（Model Context Protocol `2024-11-05`）将核心能力暴露给外部 AI Agent（如 Claude Code、Codex、Cursor 等），让 AI 直接理解视频素材、规划剪辑方案，并经由 Core 的权威校验与不可变 Revision 账本安全落盘。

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

## AI 剪辑标准调用闭环

1. **理解项目与素材**：调用 `list_projects` → `get_project_overview`（同时返回秒级与整数微秒时间线摘要及最新 `revision_id`）→ `get_asset_transcript`（口播）或 `search_semantic_clips`（本地 CLIP 语义检索无口播画面）。
2. **优先使用确定性剪辑语法**：调用 `list_editing_grammar_planners` → `propose_editing_grammar`（如 `remove_pauses`、`beat_sync`、`lj_cut`、`unify_loudness`）→ `apply_editing_grammar_proposal`。
3. **精细原子剪辑与回退**：调用 `patch_timeline`（携带最新 `base_revision_id` 乐观锁防并发冲突）；若效果不满意可调用 `undo_timeline` / `redo_timeline` 无损回退。
