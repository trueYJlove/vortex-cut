# 开放承诺、风险对策与技术债追踪（Backlog）

> 本文件承接 [`STATUS.md`](STATUS.md) §4 的开放工作包、风险对策、未闭环缺陷与工程待办明细；当前整体阶段与已交付能力边界统一见 [`STATUS.md`](STATUS.md)。
> 一旦条目完成验收并核销，请同步从本文件与 `STATUS.md` §4 移除（历史由 Git 追溯），长期结论并入 [`specs/`](specs/README.md)。

---

## 处理顺序

优先处理会中断编辑的缺陷，再补齐验收证据和后续版本的前置工作。外部条件满足时可并行取证，冻结项沿用原解冻条件。

| 顺序 | 条目 | 下一步与核销依据 |
|---|---|---|
| 1 · 预览稳定性 | P194 的 P33、P200 | 分别复现连续跳转崩溃与长时间线跨窗冻结，保留进程退出原因、帧计数和延迟分布。 |
| 2 · 编辑与发布验收 | P237 的 1.4 / P235、P227、Wave1-L3 | 逐手势核对双端结果和版本回退，再补齐像素与性能对照。4K 真机回退和人工听感分别签字。 |
| 3 · 架构与维护 | TD-01 → P236、TD-02、TD-04、TD-05、P181 | 优先完成 S0 拆分规划。其余按模块单独立项，先锁定升级、界面或项目归属约束。 |
| 4 · 外部证据 | P194 的 Stage 4D、P165、P147/P148、P81/P84、P161 | 分别依赖兼容网关与凭据、人工盲评、排序真值、多机位样片、模型许可与托管。 |
| 5 · 触发后再评估 | P197、P235-R4、P89/P132、P149、P198、AI-Misc | 按上游修复、产品裁决、语料充足、能力立项或性能与兼容性回归触发。 |

## 1. 在研核心工作包（`plans/`）

### P237 · 0.1.0 发布门与后续路线图 {#p237}
- **类型 / 状态**：工作包｜🟡 **0.1.0 发布门已过；后续路线图仍按阶段推进**
- **出处**：[`plans/P237_RELEASE_0_1_0_AND_ROADMAP_PLAN.md`](plans/P237_RELEASE_0_1_0_AND_ROADMAP_PLAN.md)
- **依赖** · 阶段 1.4 见 P235，并行线 B 见 P200。P236 的 S0 先处理 TD-01。保留路线图 D1–D4 裁决。

### P236 · 时间线数据解耦与 Agent 协作工作区 {#p236}
- **类型 / 状态**：工作包｜⏳ **已立项（2026-11-24），待规划门与实施切片拆解**
- **出处**：[`plans/P236_TIMELINE_DECOUPLING_AND_AGENT_WORKSPACE_PLAN_2026-11-24.md`](plans/P236_TIMELINE_DECOUPLING_AND_AGENT_WORKSPACE_PLAN_2026-11-24.md)
- **要点**：采用 Core 领域权威 + SQLite 不可变 Revision 账本 + 声明式无损工作区投影/双向摄入（整数微秒）+ MCP/CLI 优先暴露层；明确否决删 SQLite 时间线表、浮点秒持久化与 Electron Main 校验器反模式。

### P235 · OpenFilm 时间线视觉 / 交互 / 功能 / 性能完整收口 {#p235}
- **类型 / 状态**：工作包｜🟡 **持续实现与验收中（固定参照 OpenFilm commit `b125a3d9`）**
- **出处**：[`plans/P235_OPENFILM_TIMELINE_PARITY_PLAN.md`](plans/P235_OPENFILM_TIMELINE_PARITY_PLAN.md)
- **验收范围** · 按 P237 1.4 完成双端手势矩阵，逐项核对提交内容、单次 Revision、撤销及取消不写入。继续核对 46 区像素（含片段外缘和文字轮廓）与冷/热性能。R4 单列挂起。

### P235-R4 · OpenFilm HTML `page` 时间线功能与隔离渲染 {#p235-r4}
- **类型 / 状态**：风险对策｜⏸ **2026-11-28 用户裁决挂起（P237 D2）**
- **出处**：[`plans/P235_OPENFILM_TIMELINE_PARITY_PLAN.md`](plans/P235_OPENFILM_TIMELINE_PARITY_PLAN.md) §2
- **要点**：包含 `asset_kind=page` 安全源窗、`page_overrides[]` 校验与 Replace 清理、entrypoint 参与 cache hash；执行用户 HTML 前必须通过独立安全复核（sandbox、资源白名单、网络/导航边界、超时/取消与越权负例）；实时预览、authoritative preview 与 final export 共用同一页面帧源。重启条件：P236 Agent 工作区落地且出现真实 Agent 生成动效需求后单独立项。

---

## 2. 预览引擎、渲染与解码缺陷

### P227 · 预览丝滑收口（WebGPU 零拷贝合成器 + 软解推断提示） {#p227}
- **类型 / 状态**：工作包｜⏳ **代码已合入（默认 WebGL2，`VITE_AIVS_GPU=1` 门控），待真机矩阵核销**
- **出处**：[`specs/preview-and-rendering.md`](specs/preview-and-rendering.md) §4.1
- **要点**：已完成 WebGPU `importExternalTexture` 路径、四级回退、`suspected_software_decode` 提示及单测；待补真机 4K 对照、`VITE_AIVS_GPU=1` 回退无黑屏与假硬解提示验证。

### P197 · B13-R 解码驻留 `textureBytesOf` 口径与 Chromium 上游挂起 {#p197}
- **类型 / 状态**：工作包｜🟡 **已裁决处置：遗留一显式挂起、遗留二暂不立项**
- **出处**：`apps/desktop/src/app/preview/compositor-worker.worker.ts`
- **要点**：`textureBytesOf` 仍按 `w*h*1.5*(4/3)` 记账而非随 `frameUploadMode` 变化，待 Chromium 上游修复驻留问题或确需自建补丁时再解冻。

### P200 · 长时线合成预览退化（约 8 分钟以上每 ~10s 冻结 2–11s） {#p200}
- **类型 / 状态**：缺陷修复｜🟡 **现象已实证、经 7 轮归因排查仍待定位根因与修复**
- **出处**：`evidence/performance/P196_CROSSWINDOW_30MIN_MEASUREMENT_2026-10-27.md`、`evidence/performance/p200-window-attribution-20261028/`
- **要点**：14.49 分钟长时线出现 `window_fetch` p50 2512.6ms / p95 8733.1ms 冻结尖峰；已排除 Core/IPC 慢、主线程长任务与 `reanchor → missingStuck` 假设，待进一步隔离触发状态量。P237 并行线 B：限期 3 个工作日定位触发状态量，未果则按 B.2 处理。
- **跨窗验收** · 承接 P196 的 30 分钟连续播放验证。先确认 `MAX_IR_FRAMES=27_000` 的覆盖范围，14.49 分钟记录不能替代 30 分钟实测。

---

## 3. AI 能力线、多机位与评测边界

### P161 · 中文语义模型分发与许可未闭环（W3.1 对最终用户阻塞） {#p161}
- **类型 / 状态**：风险对策｜🟡 **`AIVS_MODEL_CDN` 通道已可配置，但无公网托管点导致装机用户仍不可用**（2026-11-28 用户裁决：路线规划中暂按可用对待，许可核实与托管延后，不阻塞 0.1.0，见 P237 D1）
- **出处**：[`specs/local-intelligence.md`](specs/local-intelligence.md) §2 / `resources/model-manifests/chinese-clip-vit-base-patch16.json`
- **要点**：fp32 中文双塔 719 MB 仅放行 `https://` 与本机 `file://`，`download_url: null` 暂存于私有备援；上游许可为 `upstream-undeclared`，对外分发前需确认许可或更换替代模型并重跑评测。

### P165 · W3.3 关键帧理解打标质量人工盲评 {#p165}
- **类型 / 状态**：验收项｜🟡 **盲评工具与 9 帧小样本记录已归档，仍不得宣称生产质量达标**
- **出处**：[`specs/keyframe-understanding.md`](specs/keyframe-understanding.md) §2 A9 / `evidence/2026-10-21-w33-keyframe-blind-eval/`
- **要点**：9 帧样本无对照（CI ±25pp），`test_keyframe_wording.py` 正则负向守卫已接入 CI。

### P181 · W3.3 探测路由 `project_id` 耦合细节 {#p181}
- **类型 / 状态**：架构待办｜⏳ **`POST /providers/{id}/vision-capability` 当前读取 `project_id` query 参数**
- **要点**：若将来收紧为纯 Provider 级探测，需要能承载探测载荷的非项目级载体。

### P149 · W4.1 工作单未实现步骤（`roughcut` / `style`）延后与拒收守卫 {#p149}
- **类型 / 状态**：工作包（延后）｜🟡 **已补测试守卫并维持延后，暂不立项**
- **出处**：[`specs/ai-platform.md`](specs/ai-platform.md) §3 / `worklist.py` / `test_worklist_service.py`
- **要点**：`prepare`/`create`/`advance` 对 `roughcut`/`style` 返回 `WORKLIST_STEP_UNAVAILABLE` 且零副作用；触发条件：`roughcut` 需出现真实全链一键需求并复用 `planning.adopt()` 七道校验，`style` 需先立独立设计门。

### P147 / P148 · W4.2 多信号融合排序质量真值与权重版本边界 {#p147}
- **类型 / 状态**：风险对策｜🟡 **结构正确性 F1–F6 与版本化等权表已落地，质量提升不作无真值承诺**
- **出处**：[`specs/local-intelligence.md`](specs/local-intelligence.md) §3
- **要点**：因无客观真值（P147），不声称比单源更优，质量待人工盲评协议；权重显式化写入契约 `FUSION_WEIGHTS_VERSION`（P148），当前登记为「未调优」。

### P198 · AI 能力矩阵远期未开展项登记 {#p198}
- **类型 / 状态**：工作包｜🟡 **按总纲定位暂未开展（非遗漏）**
- **出处**：[`specs/ai-platform.md`](specs/ai-platform.md) §2.2
- **要点**：覆盖 `W3.4` 蒙太奇/匹配剪辑、`W4.3` MCP 暴露层（与 P236 协同）、`W5.1` 全能力对标验收、`U8` 后续质量盲评、帧级 egress 审计扩展。

### P81 / P84 · W2.1 多机位时钟漂移分段拟合与真实多机位素材缺口 {#p81}
- **类型 / 状态**：风险对策｜🟡 / ⏳ **P81 已实现远距窗口拒绝（>10ms 报 `clock_drift`），缺真实多机位样片取证（P84）**
- **出处**：[`specs/camera-sync.md`](specs/camera-sync.md) §1
- **要点**：短于 `≈22s` 素材 `drift_us=None` 属已声明限制；分段偏移与验收 9（共同声音事件人眼对拍）待取得真实双机位样片后再定，禁止以合成素材顶替。

### P89 / W2.2-ADR0009 / P132 · W2.2 说话人层与 W2.3 冻结线 {#p132}
- **类型 / 状态**：冻结 / 验收约束｜❄️ / ⏳ **W2.2 停在 D3 降级形态，W2.3 按 ADR-0009 冻结**
- **出处**：[`adr/0009-w22-diarization-closeout.md`](adr/0009-w22-diarization-closeout.md) / [`specs/camera-sync.md`](specs/camera-sync.md) §3
- **要点**：`P89` 仍缺跨语言/重叠/远场单麦/用户自有语料精度证据；`P132`（下游 W2.3 读 speaker turn 前必须校验 `quality_status == 'validated'` 且含负向对照）必须随未来 W2.3 立项门一并落地。

### 其他已知 AI / 信号边界 {#ai-misc}
- **4K60 常态约 1.0s 未归因差异**：同素材三次复跑约 `7.3–7.8s`（原 `5.4s`，已归因 ~19% 机器变慢，余 ~1.0s 未归因，仍远低于 10s 门限），见 [`specs/local-intelligence.md`](specs/local-intelligence.md) §1。
- **`json_schema` 适配器网关兼容性**：部分网关对 `oneOf` 拒绝返回 400，`script` 类适配器为当前主兼容通路；Provider 域独立工作单持续跟踪兼容面。

---

## 4. 桌面 UI、E2E 与手工验收欠账

### P194 · Electron 跳转稳定性与 Provider 验收 {#p194}
- **P33 压测风险** · 观测到的渲染进程退出码为 `-2147483645`。移除 Worker 重复控制台输出后，本机连续五轮六档跳转和短夹具回退均未复现。退出码不足以判定原生崩溃根因。保留 `p33-seek-play.electron.spec.ts` 为正常回归门禁，下一次发布矩阵复核进程退出记录和结构化解码计数。
- **Stage 4D** · `stage4d-provider-image.electron.spec.ts` 的真实图片闭环需要支持 `/images/generations` 的网关和授权凭据。历史成功与失败态恢复分别需要对应任务数据，离线启动不能代替真实调用。

### Wave1-L3 · 剪辑手法桌面真机听感 / 审美人工签字 {#wave1-l3}
- **类型 / 状态**：人工验收｜⏳ **自动化（`wave1-editing-tools.electron.spec.ts`）已覆机器可判项，待人工听感签字**
- **出处**：[`specs/timeline-and-editing.md`](specs/timeline-and-editing.md) §5.4

---

## 5. 代码与测试结构债（Wave D 延后专题） {#td-wave-d}

> 来源：2026-11-28 代码与测试审计中识别的重型结构重构项，均已从日常加速/去重轮次中显式延后，后续按专题独立规划门推进。

- **TD-01 · Core 职责拆分**：继续评估 `database.py` 的初始化与升级逻辑、`rendering/ffmpeg.py` 的滤镜编译与执行、`rendering/ir.py` 的帧投影与索引边界。已有子包分工见 [架构 §17](../ARCHITECTURE.md#17-实际代码仓库结构与分层)。
- **TD-02 · Desktop 会话与根组件拆分**：评估 `apps/desktop/src/app/preview/preview-session.ts` 和 `App.tsx` 剩余状态编排，按生命周期边界提取控制器与子视图钩子。
- **TD-04 · SQLite 历史迁移快照归并**：评估基线 Schema 快照归并与旧版升级验证方案，保留历史迁移校验和与兼容导入。迁移版本见 [STATUS §1](STATUS.md)。
- **TD-05 · CSS 样式守卫测试与真实 DOM/布局快照收敛**：`apps/desktop/tests/` 中约 20 份静态 CSS 级联守卫测试已收敛解析/特异性公共辅助函数；长期可逐步将脆弱规则文本断言替换为集中令牌契约与真实布局测试。
