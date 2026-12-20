# 预览与权威渲染引擎规格

> 本文整合预览画布统一盒模型（P231）、权威合成 IR 契约与已知系统差（M3-0）、素材级缩略图预抽（P232）、合成流畅度与 WebGPU 后端（P227）及运行护栏（A07 / C20 v2 / C23 / L8）。
> 当前交付与核销状态统一见 [`../STATUS.md`](../STATUS.md) 与 [`../BACKLOG.md`](../BACKLOG.md)。

---

## 1. 预览画布模型与全轨道自由排版（P231）

### 1.1 统一盒模型（核心裁决）

- **全视觉轨统一入盒**：`visual` 帧装配层包含全部非音频、非隐藏轨片段（`V1`、`V2`、`T1`……）；`V1` 降级为普通盒子（不再作为独占底板）。
- **黑底公共背景**：画布背景恒黑（`canvas.background`），空档渲染黑填充段（`kind: "black"`）。
- **图层顺序**：`tracks` 自上而下排列，`layers` 从底层向顶层绘制，后画的上层覆盖下层。同轨片段按时间排序，片段在 `clips` 中的插入次序不决定遮挡关系。
- **IR 帧条目形状（兼容过渡）**：
  ```text
  IrFrame {
    n, t_us,
    main: { kind: "black" } | { kind: "segment", ... } | { kind: "transition", ... },
    layers: Array<IrLayer>,      // 包含基底在内的全部可见层，携带盒几何、透明度与效果
    overlays: Array<IrLayer>,    // 兼容字段，排除 main 已绘制的片段
    captions: string[],
  }
  ```
  `main` 承载基底段、转场或黑底。转场时 `overlays` 同时排除左右段，剩余条目保留 `layers` 的绘制顺序。主轨区域按半开区间查找，图层与字幕的区间查找包含结束端点。v2 窗口帧须与 v1 同一范围逐帧相等。

### 1.2 转场、关键帧与特效契约随迁

- **转场**：从「`V1` 时间序邻接」改为「**同轨内**时间序邻接」（`_transition_successor` 按 `track_id` 分组）；仍仅限相邻段（不扩展到跨轨道）；`ALLOWED_TRANSITIONS` 与 `ffmpeg xfade` / IR `transition_windows` 对齐同轨口径。
- **关键帧与 `mask`/`keying`**：移除非 `V1` 关键帧拒绝与 `V1` `mask`/`keying` 拒绝；全视觉段开放 `position`/`scale`/`rotate`/`opacity` 关键帧与 `mask`/`keying`。
- **渲染、UI 与契约口径**：
  - `ffmpeg.py` 将 `visual_items` 与 `overlay_segments` 合并走统一链（源 trim → 布局 → 内容盒 × transform → 可选 mask/keying alpha → 按轨道序叠加黑底）。
  - `contracts` `isTimelineClip` 放宽为校验 `track_id` 存在于 `tracks` 且 `kind` 与 `asset_kind` 兼容，移除图片仅 `"V1"` 限定（不改 `PROTOCOL_VERSION`）。
  - 冻结裁决 Q1–Q5：「适应」比例取最上层视觉轨首片段；copy/cut/paste 快照扩展至全视觉轨；`changePreviewRatio` 批量改全视觉轨 `blurred_background` 为 `crop_fill`；保留 `V1` 行高 `MAIN_TRACK_H`；转场不跨轨。
  - 隐藏视觉轨：不入帧 `layers`，保留时间线尾长，隐藏段不触发整条预览回退。
  - **权威端统一盒护栏（A2/A4/A5 对齐）**：基底轨（最下层视觉轨；缺 `track_index` 时回退 `V1`）短于上层视觉轨终点时以黑底画布承接 `[vcat]`（并按需延长 `[acat]`）避免上层截断；带 `mask`/`keying` 或内容盒 `transform` 的基底段在基底槽输出黑帧、仅在 `_pip_overlay_chain` 单绘一次（杜绝双绘重影与蒙版/抠像失效）；`_pip_overlay_chain` 与 IR `_layer_entry` 同式消费静态 `transform.opacity` 与 `keyframes`（`position` / `rotate` / `opacity`）；A2 逐像素对拍由 `services/core/tests/integration/test_p231_a2_pixel_parity_real.py` 锁定（`dx=0, dy=0`、PSNR 与盒边界验证）。

### 1.3 验收标准（A1–A11）

| # | 验收项 | 判据 |
|---|---|---|
| **A1** | 全轨盒模型 | `V2` 片段在 IR `layers` 输出完整盒与效果；`V1` 等价 |
| **A2** | 权威/预览一致 | `ffmpeg` 与 IR 合成帧的段盒子几何逐像素对齐 |
| **A3** | 转场同轨邻接 | `V2` 轨内相邻段可加转场；跨轨拒绝 |
| **A4** | 关键帧全轨 | `V2` 段关键帧在 IR 与 `ffmpeg` 双侧生效 |
| **A5** | `mask`/`keying` 全轨 | `V1` 段不再被白名单拒绝且渲染生效 |
| **A6** | 黑底公共背景 | 空档渲染黑底；z 序符合自上而下遮挡 |
| **A7** | UI 手势全轨 | `V2` 段可 move/scale/rotate/mask |
| **A8** | contracts 放宽 | `isTimelineClip` 接受任意 `video` 轨视频/图片；音频限音频轨 |
| **A9** | IR 缓存失效 | `IR_PROJECTOR_VERSION` 变更后旧缓存不命中 |
| **A10** | 回归锁 | 全量 Python + Desktop 用例通过 |
| **A11** | 隐藏视觉轨预览 | 隐藏层不入帧 `layers` 且不触发回退 |

---

## 2. 权威合成 IR 契约与已知系统差（M3）

### 2.1 与 `render-plan-v1` 的关系

- **投影 + 逐帧展开关系，非替换**：权威渲染仍由 Core FFmpeg 管线（`render-plan-v1` → `build_timeline_args`）执行；IR 投影层（`services/core/src/aivs_core/rendering/ir.py`）从 `render-plan-v1` + `ffprobe` 输入几何投影出逐帧数值表 IR，Renderer 只做确定性应用。

### 2.2 核心冻结子集

- **画布与取窗**：输出 CFR 30fps（`n ↔ n/30`），黑底；`inputs[].geometry{width,height,sar}` 归一方像素后计算内容盒；源帧号 `floor(源位置 × 30)`。
- **布局与 PiP**：`fit` 等比缩进黑边居中；中心点 `(cx·W, cy·H)` × `transform.scale`，`transform.rotate` 度数语义。
- **转场**：`fade` / `fadeblack` 借用式重叠，逐帧混合系数 `p = (t − offset) / T`（休眠态转场不入活跃集合）。
- **蒙版与抠像（双端 shader / FFmpeg `rgba-geq` 同式）**：
  - `effects.mask`：`ellipse` 硬边 `clamp(1−d)`、`rect` 硬边 `clamp(1−norm)`、`linear` 软边 `clamp(0.5 + ux/(feather·pw))`，`feather` 将过渡带收进边界内侧 `[1−feather, 1]`；支持 `rotation`（角度）与 `invert`。
  - `effects.keying`：`dist01 = RGB欧氏距离 / (255·√3)`，`≤ similarity` 全透明、`≥ similarity+blend` 全不透明、中间线性；`mask × keying` 相乘。
- **显示方向与竖拍旋转（P206）**：`ffprobe` 扫描完整 `side_data_list` 归一化 `rotation`（含 `-90→270`）；`frame_decode` 加 `-noautorotate` 保证 NV12 平面行宽不花屏；IR `inputs[].geometry` 携带 `display_width/display_height/rotation` 供布局铺满画布；Desktop 合成器按 `needsTextureAxisSwap` 仅对未烘焙原片交换采样 UV 轴（代理已 autorotate 烘焙则不换轴）；权威渲染 `_pip_overlay_chain` 同口径按 `rotation ∈ {90, 270}` 换轴算内容盒（`test_rotation_regression.py`、`test_frame_decode_rotation.py` 与 `rotation-portrait-fill.test.ts` 锁定）；画布比例以项目画布为唯一真源（2026-11-18 已取消「适应」跟随素材）。

### 2.3 双端一致性度量与已知系统差红线

- **度量口径**：几何错位 = `0px`（FFT 相位相关 `±8px`）；语义/时序零偏差；PSNR 回归基线 ≥ `19dB`（静态/慢速 ≥ `31dB`，PiP/快速/效果帧 ≥ `19–20dB`）；字幕 IoU ≥ `0.35` 且中心偏移 ≤ `8px`。
- **已知系统差 / 权威端已知近似**：
  1. **字幕光栅化**（`libass` vs Canvas2D）：文本/时机/位置一致，掩码 IoU 0.376–0.453 属感知等效系统差。
  2. **重采样/色度栈差异**（`libswscale` vs GPU 采样 + 着色器 BT.709）：算法与精度差异，回归门 ≥ `20dB`。
  3. **变速段帧选择口径**（`fps-hold` floor vs nearest）：±1 帧差异。
  4. **`opacity` / `scale` 关键帧与 `keying.invert`**：部分历史路径的权威端近似已由全视觉轨渲染与 `known_approximations` 清单显式约束（双端一致渲染，不作为静默分叉）。

---

## 3. 素材级缩略图预抽契约（P232 / Filmstrip）

- **方案裁决**：Core 导入/转录完成即登记低优先级后台 `filmstrip` 作业（单次 `ffmpeg select+tile` 产单列 JPEG sprite + 元数据 JSON），复用 B10 `derived_media_cache`（`kind='filmstrip'`）；禁止用渲染端 WebCodecs 作为主预抽路径（仅保留作运行时补抽兜底）。
- **产物契约**：
  - `params`：`{ step_ms }`——对齐 `1 · 2 · 2.5 · 5 × 10^n ms` 阶梯档位（覆盖 ≤ 2.5× 稀疏）。
  - `sprite`：单列 JPEG，格宽固定 `160px`，格高按显示宽高比计算；元数据 JSON `{ step_ms, cell_w, cell_h, count, duration_us }`。
- **跨端协作**：`contracts` `JobKind` 含 `"filmstrip"`（不动 `PROTOCOL_VERSION`）；Desktop `performance-ipc` 提供 `filmstrip:media`，`ThumbnailLoader` 优先查 `SpriteFrameSource`，跨档位后台重抽期间由旧档位 sprite 兜底，永不空格。
- **调度与轮询**：`job_scheduler` 将 `filmstrip` 登记为 light 资源、priority 3（低于用户正在看的波形，与 proxy 同档；未登记会按 unknown 保守独占 heavy 槽挡住导出）；Desktop `loadFilmstripsOnce` 每个素材只发一路请求，未就绪时按 `SPRITE_RETRY_BACKOFF_MS`（250ms 起、最多 10 档）退避重试，作业 failed 或 `MEDIA_NO_VIDEO` 时立即放弃并负缓存；`step_ms` 由 `thumbnailStepMs(THUMB_CELL_PX(80px) / pps × 速度)` 单一来源按 1·2·2.5·5×10ⁿ 阶梯取整（与 Core `ladder_step_ms` 同表）。

---

## 4. 合成流畅度、WebGPU 后端与运行护栏

### 4.1 WebGPU 零拷贝合成器与软解推断提示（P227）

- **WebGPU 路径（`VITE_AIVS_GPU=1` 灰度门控，默认 WebGL2）**：`init` 时一次探测 `navigator.gpu` → `requestAdapter` → `device` → `canvas.getContext("webgpu")`，成功启用 `"webgpu"`（`frameUploadMode = "external"` via `importExternalTexture`），句柄过期降级 `copyExternalImageToTexture`，异常会话级回退重建 `"webgl2"` worker。WGSL 与 GLSL 全量覆盖现有 `DrawCommand` 集。
- **假硬解诊断提示**：仅当 `decode_hardware === "prefer-hardware"` 且同一素材 `decodeBudget().over_budget === true`（p95 > `33.3ms`，样本 ≥ `30`）持续成立时，追加提示「硬解请求已发出但实测解码超预算，疑似实际软解——建议生成代理素材」；不自动改写 `preferFfmpeg` 状态机。

### 4.2 关键运行护栏与历史冻结决策

1. **C20 v2 窗口/增量 IR 默认开启（2026-09-13 决策）**：
   - `previewIrV2Enabled()` 默认开启，解除 27,000 帧表传输上限，保留 `VITE_AIVS_PREVIEW_IR_V2=0` 作为显式回退开关（不预设删除时间表）。
   - 已知限制：长时间线随机全谱 seek 取窗等待与首帧 manifest 投影延迟受窗协议约束，长时线约 8 分钟退化追踪见 [`../BACKLOG.md`](../BACKLOG.md#p200)。
2. **A07 重复探测与编码器缓存约束（`media/probe_cache.py`）**：
   - probe 缓存键 = `asset fingerprint + stat(size, mtime_ns) + ffprobe build`；同任务相同输入仅探测一次；初始并发 ≤ 2，缓存 ≤ 256 条；失败短暂缓存（5s），文件变化立即失效。
   - 编码器可用性与 smoke cache 为进程内 session 缓存（`single-flight`，成功 TTL 30 分钟 / 失败 30 秒），渲染编码失败时清除对应成功缓存并保留软件回退；**禁止缓存「最终输出文件验证成功」**。
3. **C23 长源倒放内存预算护栏（`rendering/ffmpeg.py`）**：
   - FFmpeg `reverse` 滤镜将单段全部解码帧驻留内存（实测极易触发 OOM）；不实施高风险分块倒放实验，改为交付**内存预算护栏 + 显式错误码**，超预算倒放明确失败并提示可操作文案；合成预览对倒放维持 `PREVIEW_IR_UNSUPPORTED`（UI 回退交互预览）。
4. **L8 解码表面池全局自适应预算（`decode-worker.worker.ts`）**：
   - `heldFrameCount()` 统一统计持有窗 + GOP 锚 + LRU 缓存；安全水位上限锁定为 `8`（跨 H.264/HEVC 素材避免表面池占满永久停摆），检测到「静默 + `dq > 0`」时 `shrinkForBackpressure()` 立刻减容让出表面并冻结上调。相关 E2E 回归（`p33-seek-play.electron.spec.ts`）跟踪状态见 [`../BACKLOG.md`](../BACKLOG.md#p194)。

### 4.3 流需求隔离与 `audio-only` 零视觉解码护栏（P235-R2）

- **流需求真源（`video_required` / `audio_required`）**：`RenderPlan` 与 `PreviewRenderIr`（`IR_PROJECTOR_VERSION`）对每条输入显式标记 `video_required` / `audio_required`；`asset_kind === "audio"`（包括作为音频轨源使用的视频文件）固定 `video_required = false`。
- **`resolution="original"` 分辨率归属**：Core `_project_plan` / 规划期仅对 `video_required = true` 且可见的输入探测源分辨率，`audio-only` 的 4K 视频不参与 `resolution="original"` 画布尺寸判定。
- **Desktop 运行时零视觉/零误解码隔离**：
  - `PreviewSession.assemble()` 通过 `inputNeedsVideo` / `inputNeedsVisual` / `inputNeedsAudio` 仅对 `video_required` 输入创建视频纹理与解码 Rig，不对音频角色输入发起视觉帧解码或 `frame_decode` IPC；
  - `TimelineCanvas` filmstrip sprite 预加载按可见 `asset_kind === "video"` 过滤，不对纯音频用途的视频素材请求/触发 `filmstrip` 缩略图；
  - `usePreviewPlayback` 为视频素材的 `audio-only` 音频角色保留原始素材音频播放票据（不与带视觉 proxy 混淆路径），避免音频路径误绑定到无音轨或重编码 proxy。
- **权威渲染（`ffmpeg.py` / `service.py`）零视觉解码**：`ffmpeg.py` 对 `asset_kind == "audio"` 且非静默占位输入加 input-side `-vn`，对静默音频角色片段（禁用/倒放/`has_audio=False`/越界 EOF）直接跳过 `-i` 改以 `anullsrc` 合成并重映射后续输入序号与黑场兜底索引；`RenderService._project_plan` 与 `run` 对无需视频与音频探测的非图片输入跳过 `_probe`（已由 `test_p235_r2_decode_cost_parity_real.py` 对 4K 视频做真实 FFmpeg `0` 视觉解码线程与 `0` decoded video frames 验证）。

### 4.4 真实 Codec String 探测与运行时坏帧兜底（P216）

- **FFprobe RFC 6381 推导（`ffprobe.py`）**：`normalize_probe` 提取视频流的 `profile`、`level` 与 `codec_tag_string`，由 `build_codec_string` 保守推导真实 RFC 6381 `codec_string`（覆盖 H.264 `avc1.*`、HEVC `hvc1.*`/`hev1.*` 与 AV1 `av01.*`）；`profile`/`level` 缺失或异常时返回 `None`，严禁伪造固定 profile。
- **IR 透传与缓存版本同步（`ir.py` / `ir.ts`）**：`project_preview_ir`（`IR_PROJECTOR_VERSION`）仅在 `video_required = true` 时在 `inputs[]` 上下发可选 `codec_string`；`video_required = false` 的仅音频用途输入省略该字段。
- **精确探测与运行时兜底并存（`decode-capability.ts` / `preview-session.ts`）**：
  - `PreviewSession` 播放非代理原片时把 `input.codec_string`（缺省回退 `"auto"`）注入 `MediaDecoderFactoryImpl`，播放 `videoSource.kind === "proxy"` 时显式使用 `"auto"` 以免 H.264 代理被原片 HEVC `codec_string` 误拒；
  - `MediaDecoderFactoryImpl` 对具体 `codec_string` 调用 `VideoDecoder.isConfigSupported` 并维护按字符串隔离的降级缓存（如 10-bit HEVC `hvc1.2.4.L150.B0` 失败不污染 8-bit `hvc1.1.6.L120.B0` 基线行），同时保持 `decode-capability` 模块对代理域零耦合；
  - 保留 `DecodeWorker` / `PreviewSession` 的 `DECODE_FRAME_FORMAT_NULL` 首次确定性降级至 FFmpeg 与冷却回退路径作为第二道防线，兜底驱动接受配置却产出空格式帧的真机硬件差异。

### 4.5 iPhone 10-bit HLG HEVC 兜底、代理切换与 BMFF `elst` 偏移处理（P203 / P204）

- **HDR 检测与告知（`bmff-demux.ts` / `preview-session.ts`）**：`bmff-demux` 解析 `stsd` sample entry 内的 `colr` 盒（仅 `transfer = 16` PQ / `18` HLG 判 `hdr = true`，缺失按 SDR 保守处理不误报）；`PreviewSession.metrics().hdr_media` 取自 IR 侧 FFprobe 判定，并在对应输入已切换为 8-bit SDR 代理（`proxyDecodedAssets`）后清零，避免代理生效后仍弹 HDR 提示。
- **确定性 FFmpeg 锁定与冷却回切安全（`preview-session.ts` / `decode-capability.ts`）**：
  - 当输入首建即由能力表/详细探测选中 `ffmpeg`，或运行时触发确定性坏帧 `DECODE_FRAME_FORMAT_NULL` 时，`InputRig.ffmpegLocked` 置 `true` 且通过 `MediaDecoderFactory.markCodecUnsupported(codec)` 将非基线详细 `codec_string` 写入 `detailedSupportCache`（不污染 8-bit 基线），此后禁止经 `FFMPEG_RETRY_COOLDOWN_MS`（45s）冷却回切到 WebCodecs；仅瞬态超时降级保留 45s 冷却回切快路径能力。
  - `recreateDecoder()` 在纹理池驱逐重建时对已处于 `preferFfmpeg` 的 rig 显式透传 `preferBackend: "ffmpeg"`，防止重建后恢复坏帧路径。
  - 平台已知边界：Chromium/D3D11 在 `p010OverlaySupport: "SOFTWARE"` 硬件上对 10-bit HEVC 原片仍受驱动限制（P216 精确探测 + 确定性 FFmpeg 锁定兜底不挂死），由后台自动生成的 8-bit H.264 SDR 代理承担流畅实时预览。
- **代理转码硬件失败自动回退与自然切换（`preview_source.py` / `SyntheticPreview.tsx`）**：
  - `PreviewSourceService.run_proxy_job()` 在 `encoder_requested == "auto"` 下若硬件编码器（`h264_nvenc` / `h264_qsv` / `h264_amf`）在全源转码中途抛出非取消 `FFMPEG_FAILED`（如 QSV 对 4K 10-bit 帧报 `device failed (-17)`），自动调用 `invalidate_smoke(encoder)`、清理残留后回退至软件编码器（`libopenh264` / `libx264`）以 `proxy:{encoder}:fallback` 重试完成代理构建。
  - 代理按项目和质量档位隔离。跨会话作业按完整源缓存键关联素材，重复成功通知只消费一次。播放和画中画手势期间挂起切换，手势临时暂停不触发重建。
  - 代理就绪后通过 `proxyReadyEpoch` 在暂停/自然切换点触发整会话重建，新会话对代理输入传入 `codec = "auto"` 并走 WebCodecs 流畅播放。
- **BMFF `edts/elst` 偏移保守支持（`bmff-demux.ts`）**：对单 entry 且 `media_time > 0` 的 `elst` 按本 trak `timescale` 换算后自各样本 `dts` 减去 `media_time`（`ctsOffset` 保持相对偏移），确保首帧 PTS 归零而不触发全帧 `no sample`；多 entry 与 empty edit（`media_time <= 0` / `-1`）保守保持原行为。

### 4.6 播放头、交互音频与长时间线

- 暂停跳转保留用户指定的整数微秒位置。解码帧向下取整后的时间不得覆盖该位置。播放时由帧时钟逐帧更新播放头，键盘按时间线末端的 1/300 步进，包含片头空白。
- 跳转回归按时间线实际终点取六档。落点容差为一个显示帧加逐步取整误差，10 秒内需推进超过 0.5 秒。诊断构建通过 Worker 结构化消息采集解码输出与停摆计数，禁止对每帧重复写控制台。
- 交互预览的 V1、A1 媒体元素分别按自身源起点、片段速度和片段局部时间应用淡入淡出包络。跳转时立即重算。素材库试听和权威预览只应用播放器总音量，避免对已混合音频重复处理。
- 长素材预热与入段共用分块 PCM 策略。流式可用时只预取源入点所在的 96,000 样本块。仅 PCM 可复用已验证的文件身份，最多 32 项。路径、指纹、大小、修改时间、文件标识或系统变更时间变化，以及无法取得可靠标识时，重新执行全文件校验。
- 波形、缩略条及代理在派生缓存建立前按项目、素材、类型和缓存键查询排队或运行中的任务。异步校验返回后复查归属和任务状态。并发读取共享进行中的完整校验，取消单个等待者不取消其他请求。后台解码与缩放限制线程数，避免和播放争用全部 CPU。
- Range 票据过期时，原片通过 `assetMediaTicket` 续签，代理按同一项目、素材和档位换票并核对缓存键。禁止续票时触发素材重扫或将已建索引应用到不同文件。
- 播放由 rAF 唤醒，连续 64 毫秒没有回调时由计时器驱动同一播放时钟。回调恢复正常间隔后停止备用驱动，暂停和销毁时回收两路调度。
- 长时间线回归使用 `build:e2e` 与 `p33-user-drop.electron.spec.ts`，设置 `AIVS_P200_VERIFY=1` 和 `AIVS_P33_MEDIA` 指向本机长片。至少覆盖 8 分钟，跨两次续票的测试应超过 10 分钟。必须自然到达片尾，合成和提交最大间隔均小于 1 秒，丢帧率不超过 0.5%。原始测量只写入 `.tmp/`。27,000 帧在 30 fps 下对应 15 分钟，不能据此推断 30 分钟连续播放表现。见 [跨窗验收](../BACKLOG.md#p200)。
