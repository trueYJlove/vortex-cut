# P203 / P204 闭环验证证据（iPhone 10-bit HLG HEVC 代理切换、确定性 FFmpeg 锁定与 `elst` 完整播放，2026-11-29）

> 本文件记录 P203 与 P204 在修复冷却回切锁定、纹理池重建后端保活及 Core 代理硬件编码自动软件回退后的单测与实机 Electron 验证实测结果；长期架构与行为规格归并至 [`docs/specs/preview-and-rendering.md`](../../docs/specs/preview-and-rendering.md) §4.5。

## 1. 本次修复与实机复测发现的真因

1. **Desktop 确定性 FFmpeg 锁定与池重建保活（`preview-session.ts` / `decode-capability.ts`）**：
   - 新增 `InputRig.ffmpegLocked` 与 `MediaDecoderFactory.markCodecUnsupported()`：当首建即选中 `ffmpeg` 或运行时触发 `DECODE_FRAME_FORMAT_NULL` 时，`ffmpegLocked` 置 `true` 且非基线详细 `codec_string`（如 `hvc1.2.4.L150.B0`）写入 `detailedSupportCache`，禁止经 `FFMPEG_RETRY_COOLDOWN_MS`（45s）冷却回切到 WebCodecs（瞬态超时仍保留 45s 冷却回切），且不污染 8-bit HEVC 基线（`hvc1.1.6.L120.B0`）。
   - `recreateDecoder()` 在纹理池驱逐重建时对 `preferFfmpeg` 的输入显式透传 `preferBackend: "ffmpeg"`。
2. **Core 代理转码硬件编码器中途失败自动回退软件编码器（`preview_source.py`）**：
   - 实机 Run B 首次运行暴露：本机 Intel Iris Xe 上 `h264_qsv` 可通过 2s `540x960` `testsrc2` smoke test，但在转码真实 4K 10-bit HLG 素材（`yuv420p10le`, `bt2020nc/arib-std-b67` → `720x1280`）至第 71 帧（`progress=0.0442`）时报 `Error during encoding: device failed (-17)`（`FFMPEG_FAILED`）。
   - 修复：`PreviewSourceService.run_proxy_job()` 在 `encoder_requested == "auto"`、硬件编码器（`h264_nvenc` / `h264_qsv` / `h264_amf`）触发非取消 `FFMPEG_FAILED` 时，自动调用 `invalidate_smoke(encoder)`、清理残余产物并回退到软件编码器（`libopenh264` / `libx264`）以 `proxy:{encoder}:fallback` 阶段重试。

## 2. 自动化单测验证

- **Desktop 定向 Vitest**：
  `pnpm --filter @aivideo/desktop exec vitest run tests/decode-capability.test.ts tests/p203-hdr-detection.test.ts tests/p203-fallback-cooldown.test.ts tests/p204-elst-offset.test.ts tests/preview-stream-usage.test.ts` → **5 files, 34 tests passed**（`exit=0`）：
  - `decode-capability.test.ts`（17 项）：含 `markCodecUnsupported` 隔离降级与 P32 零代理耦合守卫。
  - `p203-fallback-cooldown.test.ts`（5 项）：覆盖 `DECODE_FRAME_FORMAT_NULL` 锁定不回切、瞬态 45s 冷却回切、首建即 `ffmpeg` 锁定、`recreateDecoder` 保持 `preferBackend="ffmpeg"`、代理就绪切换解锁走 `"auto"` + `webcodecs`。
  - `p203-hdr-detection.test.ts`（3 项）：真夹具 `raw-remux.mp4` 认定 `hdr=true, colorTransfer=18`；8-bit SDR/H.264 均 `hdr=false`。
  - `p204-elst-offset.test.ts`（3 项）：`hevc-elst-offset-640x360.mp4`（`media_time=7680`）`firstPtsUs` 归零，无偏移对照 `test-faststart.mp4` 为 0。
- **Core 定向 Pytest**：
  `$env:UV_OFFLINE='1'; uv run --locked --extra dev pytest services/core/tests/unit/test_preview_source.py services/core/tests/unit/test_preview_source_proxy_pipeline.py -v` → **23 passed in 4.65s**（`exit=0`）：
  - 新增 `test_hardware_ffmpeg_failure_invalidates_smoke_and_falls_back_to_software` 与 `test_explicit_hardware_or_cancelled_does_not_fallback`，联合真 FFmpeg 管线全部通过。

## 3. 实机 Electron E2E 闭环测量（`diag-p203-hang.electron.spec.ts`，窗口显式 `show/focus`）

| 组别 | 素材与参数 | 代理状态与切换 | 解码后端 / HDR | 播放采样结果 | 结论 |
|---|---|---|---|---|---|
| **Run A** (`p203-raw-noproxy`) | `.tmp/hevc/raw-remux.mp4`（4K 10-bit HLG HEVC，`elst media_time=1632`），`waitProxyMs=0` | `mode="original"`（后台代理运行至 `0.189`） | `webcodecs` 触发 `bad_frame_format (fmt:null, streak:1)` → 首次确定性切至 `ffmpeg`，`hdr_media=true` | `hb` 93→295，`crashed=false`，`tc="00:02:25"`，`composed_frames=89`，`dropped_frames=0`，`last_error=null` | **通过**（44.1s，`exit=0`） |
| **Run B** (`p203-raw-proxy`) | 同上原片，`waitProxyMs=360000` | 代理经 `proxy:libopenh264:fallback` 完整转码至 `status="succeeded"`，`preview_source` 切至 `mode="proxy"`（`720x1280`, `rotation=0`） | 会话重建后 `decode_backend="webcodecs"`（`prefer-hardware`），`hdr_media=false` | `hb` 1044→1265，`crashed=false`，`composed_frames` 18→524，`tc="00:18:10"`，`decode_ms_p50=3.5` / `p95=7.4`，`last_error=null` | **通过**（2.2m，`exit=0`） |
| **Run C** (`p204-elst-playback`) | `test-assets/generated/hevc-elst-offset-640x360.mp4`（8-bit HEVC，`elst media_time=7680`），`waitProxyMs=0` | 起播 `mode="original"`；2s 片段播至片尾停播后平滑切换至 `mode="proxy"` | `decode_backend="webcodecs"`（`prefer-hardware`），`hdr_media=false` | worker `sample_index_built` `firstPtsUs=0`，`composed_frames` 23→143，`tc="00:04:28"`，`decode_ms_p50=2.8`，`dropped_frames=0`，`last_error=null`（零 `no sample`） | **通过**（26.0s，`exit=0`） |
