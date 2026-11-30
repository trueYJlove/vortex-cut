# P238 全仓审计修复与治理计划

## 1. 目标与边界

依据用户提供的审计修复清单，按 Wave 1A → Wave 1B → Wave 2A → Wave 2B → Wave 3A → Wave 3B 顺序处理缺陷、并发与资源生命周期、安全边界、Command 接入、模块职责和 CI/仓库治理。该清单引用的审计提交需在本地重新核验；每个目标先以当前实现、调用方和测试确认，不以旧行号作为充分依据。

保持现有公开 API、IPC 安全边界、时间线 revision 不可变性及既有产品行为。若发现附件外架构问题，不纳入本工作包。任何 migration、协议、patch whitelist 或 CV 算法版本变化须同波更新 `docs/STATUS.md` §1；进程/包分层变化须同步 `ARCHITECTURE.md`。涉及时间线、播放头、预览/导出的编辑动作必须经 `apps/desktop/src/app/commands/` 的可序列化 Command 接入。

## 2. 子波次与验收

| 波次 | 范围 | 单波次验收 |
|---|---|---|
| 1A | Core job admission/aging、字幕样式语义、FFmpeg 关键帧滤镜标签、CV rawvideo 帧分段、视觉 Provider 异步 HTTP | 增加针对性 Python 回归；运行 `pnpm test:python` 与 `pnpm run ci` |
| 1B | 图片边缘修剪释放、预览音频路由、解码槽和 Worker 错误、安全日志/IPC、Sidecar 与 runtime 就绪 | 增加针对性 Desktop/Electron 回归；运行 `pnpm run ci` |
| 2A | SQLite 写事务、不可变 revision、JobService 生命周期、子进程终止、渲染语义/资源、媒体缓存与取消 | 增加针对性 Python 回归；运行 `pnpm test:python` 与 `pnpm run ci` |
| 2B | IPC 脱敏/分页与路径校验、Contracts runtime parser、Command dispatcher/接入、预览和前端资源释放 | 增加针对性 Desktop/Core 回归；运行 `pnpm run ci` |
| 3A | Core 路由/时间线/迁移、Contracts、TimelineCanvas/drag planning、hooks、preview/decode worker 职责拆分与热路径优化 | 行为/API 兼容测试；同步 `ARCHITECTURE.md`；运行 `pnpm run ci` |
| 3B | WebGPU shader/resource/error 与 WebGL fallback；CI/仓库卫生门禁；大型/过时文件清理 | 增加门禁与回归；先完成每个删除目标的引用审计；运行 `pnpm run ci` 和仓库卫生检查 |

每个子波次形成独立变更提交。`pnpm run ci` 为每波必跑聚合门禁，不可用 `pnpm ci` 替代。任何白名单外大面积失败或设计冲突均触发熔断，保留证据并报告退出码与 `git diff --stat`。

## 3. 风险与控制

- **审计漂移**：引用的审计提交可能不可用，且代码已演进。逐条确认复现；已修复或不适用的项不重复改动。
- **跨模块回归**：通过子波次白名单、定向测试、聚合 CI 和独立提交缩小回归面。
- **持久化语义**：不原地改写既有时间线 revision；事务和清理先明确锁范围、哈希链和失败恢复。素材删除回归同时核对清理计数仅反映当前 revision/草稿，不把保留的历史副本计作已删除片段。
- **安全/兼容性**：为 Electron sandbox、IPC 凭据/路径错误及 Sidecar 恢复添加负例和失败路径覆盖；真机/打包差异需明确标注。
- **删除风险**：`services/web/`、evidence 与 spike 目标逐个全仓检索引用并确认零活跃引用后才清理。

## 4. Wave 1A 首批实施白名单

- `services/core/src/aivs_core/jobs.py`
- `services/core/src/aivs_core/job_scheduler.py`
- `services/core/src/aivs_core/rendering/plan.py`
- `services/core/src/aivs_core/rendering/ffmpeg.py`
- `services/core/src/aivs_core/media/cv_signals.py`
- `services/core/src/aivs_core/keyframe_tagging.py`
- `services/core/src/aivs_core/vision_probe.py`
- `services/core/src/aivs_core/app.py`
- `services/core/src/aivs_core/provider_http.py`（有界异步 JSON 响应读取）
- `services/core/tests/unit/test_jobs.py`、`test_job_scheduler.py`、`test_render_plan_stage1c.py`、`test_render_ass_ffmpeg_stage1c.py`、`test_cv_signals.py`、`test_keyframe_tagging.py`、`test_keyframe_purge_after_tagging.py`、`test_vision_probe.py`，以及新增 `test_provider_http.py`

扩展本波次白名单前，先更新本计划与风险登记；没有证据表明任务需要时，不触碰 migration、contracts、架构目录或用户数据。

## 5. Wave 1B 实施白名单

- `apps/desktop/src/app/timeline/TimelineCanvas.tsx`、`timeline/canvas/gestures/edge-trim-gesture.ts`
- `apps/desktop/src/app/preview/preview-session.ts`、`preview/decode-worker.ts`
- `apps/desktop/electron/main/bootstrap/window.ts`、`bootstrap/runtime.ts`、`core-admin-client.ts`、`logging.ts`、`sidecar-supervisor.ts`、`ipc/performance-ipc.ts`
- `apps/desktop/electron/preload/domains/preview-export.ts`
- `services/core/src/aivs_core/bootstrap.py`、`config.py`（Provider proxy 从 argv 改为环境变量）
- `apps/desktop/tests/timeline-panel-interactions.test.tsx`、`preview-play-rate.test.tsx`、`preview-lifecycle.test.tsx`、`logging.test.ts`、`core-admin-client.test.ts`、`performance-ipc.test.ts`、`sidecar-supervisor.test.ts`、以及新增 `runtime-manager.test.ts`、`window-security.test.ts`
- `services/core/tests/unit/test_bootstrap.py`

本波只处理附件列出的 P0-06、P0-07、P0-09、P0-10；P0-08 WebGPU 项按原提案留到 Wave 3B。若运行时管理或进程树清理需要额外文件，先记录实际依赖并更新本白名单，再编辑。

## 6. Wave 2A 实施白名单

- SQLite 与事务：`services/core/src/aivs_core/database.py`、`agent_session.py`、`captions_provider_egress.py`、`editing_grammar/service.py`、`jobs.py`、`keyframe_egress.py`、`planning.py`、`projects.py`、`timeline.py`、`timeline_planning.py`、`transcription.py`、`media/cv_signals.py`、`rendering/service.py`、`renditions/batch.py`、`renditions/reframe_batch.py`。
- 任务生命周期、进程与启动：`services/core/src/aivs_core/app.py`、`bootstrap.py`、`media/process.py`、`media/render.py`、`media/filmstrip.py`、`media/waveform.py`、`media/beat_service.py`、`media/cv_signals.py`、`media/speaker_service.py`、`rendering/ffmpeg.py`。
- 渲染语义、资源与缓存：`services/core/src/aivs_core/rendering/ass.py`、`rendering/plan.py`、`rendering/service.py`、`rendering/validation.py`、`rendering/ir_disk_cache.py`、`media/derived_cache.py`、`media/semantic_service.py`、`editing_grammar/service.py`、`resources/fonts/bundle.json`（仅在版本对齐确有需要时）。
- 回归测试：`services/core/tests/unit/test_database.py`、`test_agent_session.py`、`test_captions_provider_egress.py`、`test_editing_grammar.py`、`test_jobs.py`、`test_keyframe_egress.py`、`test_stage2a_planning.py`、`test_projects_sync_paths.py`、`test_timeline.py`、`test_transcription.py`、`test_asr_jobs.py`、`test_cv_signals.py`、`test_process.py`、`test_render.py`、`test_render_ass_ffmpeg_stage1c.py`、`test_render_cancel_validation.py`、`test_render_service_stage1c.py`、`test_render_validation_stage1c.py`、`test_preview_ir_disk_cache.py`、`test_derived_cache.py`、`test_semantic_index.py`、`test_semantic_model_selection.py`、`test_semantic_stale_reindex.py`、`test_semantic_zero_egress.py`、`test_stage3b_reframe_batch.py`、`test_missing_asset_deadlock.py`（素材删除计数与历史 revision 保留语义），以及 `services/core/tests/integration/test_stage1a_api.py`（删除素材并保持历史 revision 不可变）。

本波先复核当前仓库中的显式事务数与每个写事务的边界，再改为 `BEGIN IMMEDIATE`；不修改迁移历史、patch whitelist 或协议事实。若 CV 算法行为变更影响缓存有效性，按 `AGENTS.md` 同步递增算法版本与 STATUS §1。素材清理必须保留历史 TimelineRevision 的原 JSON 与摘要，只对当前时间线追加清理 revision；撤销/重做不能恢复已删除素材引用，`can_undo` 应反映此限制。
数据库备份轮转按最近 10 份保留；备份读写连接设置 5 秒 busy timeout，轮转失败不得影响已完成备份的可用性。

## 7. Wave 2B 实施白名单

- Electron IPC 与安全：`apps/desktop/electron/main/ipc/shared.ts`、`project-ipc.ts`、`asset-media-ipc.ts`、`performance-ipc.ts`、`image-generation-ipc.ts`、`media-generation-ipc.ts`、`planning-provider-ipc.ts`、`ai-editing-analysis-ipc.ts`、`reframe-export-ipc.ts`、`shot-image-fulfillment-ipc.ts`、`shot-list-ipc.ts`、`shot-timeline-assembly-ipc.ts`、`shot-timeline-batch-assembly-ipc.ts`、`preview-export-ipc.ts`、`probe-ipc.ts`、`main/restricted-media.ts`、`main/provider-secrets.ts`、`main/image-provider-secrets.ts`、`main/bootstrap/protocol.ts`、`main/bootstrap/window.ts`、`main/bootstrap/runtime.ts`、`main/index.ts`、`preload/index.ts`、`preload/domains/preview-export.ts`、`preload/domains/job-model-transcript.ts`、`preload/domains/system.ts`、`preload/domains/project-asset.ts`、`preload/domains/ai-editing.ts`。
- 跨进程契约：`packages/contracts/src/performance.ts`、`packages/contracts/src/index.ts`。
- Command 与 UI 接入：`apps/desktop/src/app/editorCommands.ts`、`commands/registry.ts`、`commands/types.ts`、`commands/timelineCommands.ts`、`commands/playbackCommands.ts`、`commands/renderCommands.ts`、`App.tsx`、`timeline/TimelineCanvas.tsx`、`timeline/playhead-store.ts`、`timeline/geometry.ts`、`hooks/usePreviewPlayback.ts`、`hooks/useAssetAndMediaLibrary.ts`、`hooks/useExportAndRender.ts`、`hooks/useProjectLifecycle.ts`、`hooks/useAiWorkflows.ts`。
- 预览/解码资源：`apps/desktop/src/app/preview/preview-session.ts`、`audio-stream.ts`、`SyntheticPreview.tsx`、`compositor-worker.ts`、`compositor-worker.worker.ts`、`decode-capability.ts`（透传 seek 取消）、`decode-worker.ts`、`decode-worker.worker.ts`。
- 回归测试：`apps/desktop/tests/ipc-shared.test.ts`、`performance-ipc.test.ts`、`probe-ipc.test.ts`、`restricted-media.test.ts`、`restricted-media-ticket.test.ts`、`provider-secrets.test.ts`、`image-provider-secrets.test.ts`、`preload.test.ts`、`fixtures/desktop-api-factory.ts`、`runtime-manager.test.ts`、`window-security.test.ts`、`contracts.test.ts`、`decode-frames-payload.test.ts`、`editor-command-layer.test.ts`、`editor-commands.test.tsx`、`timeline-geometry.test.ts`、`timeline-panel-interactions.test.tsx`、`timeline-speed-edge.test.ts`、`app-scrub-seek.test.tsx`、`preview-play-rate.test.tsx`、`preview-audio-cache.test.ts`、`preview-lifecycle.test.tsx`、`preview-stream-usage.test.ts`、`preview-seek-errors.test.ts`、`preview-create-watchdog.test.ts`、`preview-revision-swap.test.tsx`、`preview-gpu-backend.test.ts`。

本波先以当前调用点清点 IPC 过滤器与分页查询 helper，收敛时保留各域确需的敏感键豁免；新增 runtime parser 需保持已发布 payload 兼容。Command 变更按 `AGENTS.md` 使用纯 JSON 入参/出参与结构化错误，UI 写路径不得绕过 dispatcher。预览 worker/音频资源只改计划列明文件；若运行时错误事件需要新增通道，Preload 必须提供类型化订阅及卸载清理。

## 8. Wave 3A 实施白名单

- Core 路由与请求模型：`services/core/src/aivs_core/app.py`；新增 `routers/{__init__,projects,assets,timeline,jobs,providers,planning,renders,internal}.py` 与 `schemas/` 下按域拆分的请求模型；对应 `services/core/tests/unit/test_timeline_patch_body_limit.py`、`test_timeline.py`、`test_stage2b_timeline.py`、`test_database.py`、`test_projects_sync_paths.py`、`test_vision_probe.py` 及 `services/core/tests/integration/test_app_api.py`、`test_stage1c_timeline_api.py`、`test_stage2b_timeline_patch_api.py`。
- Timeline 与迁移：`services/core/src/aivs_core/timeline.py`；新增 `timeline/{__init__,schema,validators,ops_clip,ops_caption,ops_track,diff,service}.py`；将 `database_v13.py`–`database_v45.py` 移入 `migrations/` 并保留兼容导入门面；抽取 `errors.py`，调整 `ids.py`、`projects.py`；回归使用上述 timeline/database/project 单测及 `services/core/tests/unit/test_migrations_v13.py`、`test_migrations_v45.py` 和 `test_stage1a_migrations.py`。
- Contracts：`packages/contracts/src/index.ts`、`stage4e.ts`；新增 `primitives.ts`、`project-asset.ts`、`timeline.ts`、`ai-editing.ts`、`render-export.ts`、`generation-shot.ts`；回归使用 `apps/desktop/tests/contracts.test.ts`、`stage4e-contracts.test.ts`、`stage5-contracts.test.ts`、`stage6r-contracts.test.ts`，以及同步模块事实源路径的 `services/core/tests/unit/test_keyframe_contracts.py` 和 `test_status_doc_consistency.py`。
- Timeline UI：`apps/desktop/src/app/timeline/TimelineCanvas.tsx`、`clip-drag-plan.ts`、`canvas/render/theme.ts`、`canvas/render/render-frame.ts`；新增 `useTimelineFilmstripLoader`、`useTimelineKeyboardShortcuts`、`useTimelineDragDrop`、`TimelineToolbar.tsx` 与 `clip-drag-plan/{snap,free-track,lane-carry,conflict}.ts`；回归使用 `timeline-clip-drag-plan.test.ts`、`timeline-panel-interactions.test.tsx`、`timeline-redraw.test.tsx`、`timeline-filmstrip.test.ts`、`timeline-geometry.test.ts`。
- Desktop hooks 与 preview：`apps/desktop/src/app/hooks/useAssetAndMediaLibrary.ts`、`apps/desktop/src/app/preview/preview-session.ts`、`decode-worker.worker.ts`、`compositor.ts`、`compositor-worker.worker.ts`、`compositor-webgpu.worker.ts`；新增 `useMediaLibrary`、`useTranscriptionAndModels`、`useCvAnalysis`，以及 `playback-clock.ts`、`audio-playback-controller.ts`、`decode-pipeline-manager.ts`、`compose-command-builder.ts`、`buffering-monitor.ts`、`pip-geometry-store.ts`、`frame-hold-pool.ts`、`feed-scheduler.ts`、`decoder-session.ts` 和共享字幕/特效计算模块；回归限于 `preview-*.test.ts(x)`、`timeline-panel-interactions.test.tsx`、`source-edit-guard.test.ts`、`app-project-assets.test.tsx`（验证卸载实例的迟到启动结果不穿透新 bridge，且不与新实例轮询混淆）与上述 contracts 测试直接覆盖的调用点。源码编辑守卫在 Worker 请求状态移交到 `DecoderSession` 后，验证 `pumpQueue()` 仍实际写入其 `activeRequest`。
- 架构同步：`ARCHITECTURE.md`。保持 FastAPI 路径/依赖、Python/TypeScript 导入兼容、IPC 边界和现有用户行为；不改数据库迁移内容、协议/patch whitelist/CV 版本事实。验收为针对性兼容测试、Desktop 类型检查、`pnpm run ci` 与 `git diff --check`。

## 9. Wave 3B 实施白名单

- 验收：新增卫生检查的正/负例、迁移导入兼容、WebGPU 消息与资源回归；运行 `tools/ci/check_repo_hygiene.py` 和 `pnpm run ci`，`git diff --check` 通过后独立提交。
- WebGPU 与回退：`apps/desktop/src/app/preview/compositor-webgpu.worker.ts`、`compositor-worker.ts`、`compositor-worker.worker.ts`、`preview-session.ts`、`types-webgpu.d.ts` 及对应 `apps/desktop/tests/preview-gpu-backend.test.ts`。
- CI 与卫生门禁：`services/core/tests/unit/test_status_doc_consistency.py`、`.github/workflows/ci.yml`、`package.json`、`README.md`、`docs/BACKLOG.md`、`docs/STATUS.md`、`tools/ci/run_pytest_gate.py`（仅接入新检查）、新增 `tools/ci/check_repo_hygiene.py`、`resources/fonts/bundle.json`；需先查看 pyproject 的 ruff/pyright 依赖及 CI 缓存后再列入更改。全仓基线实测有 1,450 条 Ruff 错误与 776 条 Pyright 错误；本波两类静态检查都限定为白名单内修改的 Python 文件，清理全仓基线另行登记在 P238-R7。
- 删除前引用审计与清理白名单：孤立 `services/web/`；`evidence/2026-10-12-w22-a-diagnosis/prethreshold-conditions-ami.json`、`evidence/2026-10-12-w22-b-cluster-routes/prethreshold-conditions-aishell4.json`、`evidence/2026-10-12-w22-e-param-selection/param-sweep-aishell4.json`、`evidence/2026-10-12-w22-f-voxconverse-lowk/param-sweep-voxconverse-highk.json`、`evidence/2026-10-13-w22-g-voxconverse-test-lowk/lowk-test-report.json`、`evidence/2026-10-13-w22-i-criterion-spike/spike-aishell4.json`、`evidence/2026-10-13-w22-i-criterion-spike/spike-vc-ami.json`、`evidence/2026-10-14-w22-q-finecut-prereg/judging.json`、`evidence/m3_0/p1_100hz/m3p1_result.json`、`evidence/m3_0/p1_60hz/m3p1_result.json`、`evidence/m3_0/p1_60hz_witness/m3p1_result.json`、`evidence/m3_0/p1_75hz_new/m3p1_result.json`、新增审计发现的 `evidence/performance/preview-smoothness-baseline/app-drop-user-h264-3440.json`；同步 `evidence/m3_0/sha256_manifest.json` 与 `evidence/m3_0/liukeai_acceptance/ACCEPTANCE_REPORT.md` 的历史证据说明、`docs/STATUS.md` §5。`tools/spikes/w22_speaker/` 与 `tools/quality_eval/diarization_b_discrimination_spike.py`、`diarization_criterion_spike.py`、`diarization_k_estimator_spike.py`、`diarization_single_branch_spike.py` 仅在 R5 确认没有仍可执行的历史复算引用后删除；本次已删除零引用的 `services/web/`、`diarization_k_estimator_spike.py` 与新增审计发现的超限 JSON。历史 evidence 的复算脚本仍读取两个 W22 JSON，M3 SHA 清单已同步。说话人 harness 与另外三个 diarization spike 仍有可执行历史复算引用，故保留并将残余登记在 P238-R5。任何删除前必须完成 R5 的全仓引用审计；若卫生门禁再发现白名单外超限证据，先更新本计划和风险登记。
- 验收：新增卫生检查的正/负例、迁移导入兼容、WebGPU 消息与资源回归；运行 `tools/ci/check_repo_hygiene.py` 和 `pnpm run ci`，`git diff --check` 通过后独立提交。
