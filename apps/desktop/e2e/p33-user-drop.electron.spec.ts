import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { createProjectInDialog, openPreviewSettings, openProjectManagement, parseSmpteTimecodeUs } from "./project-switcher";

/**
 * P33 用户原素材 App 内丢帧复测（真机合成预览路径）。
 *
 * 为什么需要本 spec：探针（m3p5）与 App 走同一套 PreviewSession 编排，但
 * 「探针 0 丢帧 / App 丢帧 452」的历史空白正是**只有探针、没有 App 内量化**造成的。
 * 本 spec 在真实 App（真实 UI + 音频 + 时间线 + 合成预览）里播放用户原素材，
 * 读与指标条同源的 `window.__aivsPreviewMetrics`（VITE_AIVS_PERF=1 诊断构建），
 * 把「丢帧数 / decode p95 / 合成间隔」落成可对账证据。
 *
 * 素材经 `AIVS_P33_MEDIA` 指定（默认用户 3440x1440 H.264 无 B 帧原素材）；
 * `AIVS_P33_LABEL` 只用于证据命名。
 */
const require = createRequire(import.meta.url);
const playwright = require(require.resolve("playwright", { paths: [dirname(require.resolve("@playwright/test"))] })) as { _electron: { launch: (options: Record<string, unknown>) => Promise<any> } };
const electron = playwright._electron;

const currentDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(currentDir, "..", "..", "..");
const desktop = resolve(currentDir, "..");
const resources = join(root, "resources");

const DEFAULT_MEDIA = "C:/Users/trueY/Videos/5月11日(3)/5月11日(3)-1.mp4";
const fixture = process.env.AIVS_P33_MEDIA && existsSync(process.env.AIVS_P33_MEDIA)
  ? process.env.AIVS_P33_MEDIA
  : DEFAULT_MEDIA;
const label = process.env.AIVS_P33_LABEL ?? "user-h264-3440";
/** 项目名（浏览器上下文内不可见 Node 变量，一律经参数传入 evaluate）。 */
const projectName = `P33 Drop ${label}`;
/** 验收门（规划门 §2）：残余丢帧 ≤0.5% 全片帧数。 */
const DROP_RATE_LIMIT = 0.005;

/** P196：观测窗（分钟）。0 = 原行为：只播放到片尾。 */
const obsWindowMin = Number(process.env.AIVS_P33_DEADLINE_MIN ?? 0);
const obsWindowMs = Number.isFinite(obsWindowMin) && obsWindowMin > 0 ? obsWindowMin * 60_000 : 0;

test(`P33 App 内丢帧复测：${label}`, async () => {
  // 观测窗拉长时用例预算必须同步放大，否则 7 分钟硬超时会在长播放中途掀桌。
  test.setTimeout(Math.max(420_000, obsWindowMs + 720_000));
  if (!existsSync(fixture)) throw new Error(`素材不存在：${fixture}`);
  const longRun = process.env.AIVS_P200_VERIFY === "1";
  const dir = join(root, longRun ? ".tmp" : "test-results", `p33-user-drop-${label}-${process.pid}-${Date.now()}`);
  await mkdir(join(dir, "user-data"), { recursive: true });
  const env = {
    ...process.env,
    AIVS_RESOURCES_PATH: resources,
    AIVS_E2E_MEDIA_PATH: fixture,
    AIVS_E2E_ASSET_PATHS: JSON.stringify({ video: fixture }),
    AIVS_SIDECAR_EXECUTABLE: join(root, ".venv", "Scripts", "python.exe"),
    AIVS_SIDECAR_EXECUTABLE_ARGS: JSON.stringify(["-m", "aivs_core.bootstrap"]),
    PYTHONPATH: [join(root, "services", "core", "src"), process.env.PYTHONPATH].filter(Boolean).join(";"),
    ELECTRON_RUN_AS_NODE: undefined,
    NODE_OPTIONS: undefined
  };
  const app = await electron.launch({
    args: [join(desktop, "out", "main", "index.cjs"), `--user-data-dir=${join(dir, "user-data")}`],
    cwd: desktop,
    env
  });
  try {
    const page = await app.firstWindow();
    // 视口可覆写（AIVS_P33_VIEWPORT=1920x1080）：复刻用户真机窗口——预览面板越大，
    // 合成器后备缓冲越大（用户实测 1096x617 vs e2e 默认 778x438），是「残差 63ms」
    // 这类主线程/呈现压力的关键变量之一。
    if (process.env.AIVS_P33_VIEWPORT) {
      const [width, height] = process.env.AIVS_P33_VIEWPORT.split("x").map(Number);
      if (Number.isFinite(width) && Number.isFinite(height)) await page.setViewportSize({ width: width!, height: height! });
    }
    await page.waitForFunction(() => Boolean(window.desktop?.getRuntime));
    await page.evaluate(() => window.desktop.getRuntime());
    await expect(page.getByRole("tab", { name: "素材", exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Core 已连接/)).toBeVisible({ timeout: 30_000 });
    page.on("pageerror", err => console.log(`[p33drop:pageerror] ${String(err).slice(0, 300)}`));
    page.on("console", msg => { if (msg.type() === "error") console.log(`[p33drop:console-error] ${msg.text().slice(0, 300)}`); });

    // 建项目（16:9 画布，与用户真机预览 960x540 一致）
    await openProjectManagement(page);
    await createProjectInDialog(page, projectName, "169");
    await expect(page.locator(".project-management-modal")).toHaveCount(0, { timeout: 10_000 });

    // 导入素材
    await page.getByRole("button", { name: "导入视频" }).click();
    const assetName = fixture.split(/[\\/]/).pop()!;
    await expect(page.locator(".asset-row").filter({ hasText: assetName })).toBeVisible({ timeout: 120_000 });
    await expect.poll(async () => page.evaluate(async ({ name, project }) => {
      const projects = await window.desktop.listProjects({ limit: 100 });
      const hit0 = projects.items.find(item => item.name === project);
      if (!hit0) return null;
      const list = await window.desktop.listAssets({ project_id: hit0.project_id, limit: 100 });
      const hit = list.items.find(item => item.asset.display_name === name);
      return hit?.asset.availability === "available" ? hit.asset.asset_id : null;
    }, { name: assetName, project: projectName }), { timeout: 120_000 }).toBeTruthy();

    // 落 V1 主轨
    await page.evaluate(async ({ name, projectName: project }) => {
      const canvas = document.querySelector('canvas[aria-label="时间线画布"]') as HTMLCanvasElement;
      if (!canvas) throw new Error("timeline canvas missing");
      const rect = canvas.getBoundingClientRect();
      const head = document.querySelector('.timeline-track-head[data-track-id="V1"]')?.getBoundingClientRect();
      const targetY = head && head.height > 0 ? head.top + head.height / 2 - rect.top : Math.min(112, rect.height - 8);
      const projects = await window.desktop.listProjects({ limit: 100 });
      const hit0 = projects.items.find(item => item.name === project);
      const list = await window.desktop.listAssets({ project_id: hit0!.project_id, limit: 100 });
      const hit = list.items.find(item => item.asset.display_name === name);
      const transfer = new DataTransfer();
      transfer.setData("application/x-vortex-cut-asset", hit!.asset.asset_id);
      canvas.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 200, clientY: rect.top + targetY }));
      canvas.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 200, clientY: rect.top + targetY }));
    }, { name: assetName, projectName });
    await expect.poll(async () => page.evaluate(async project => {
      const projects = await window.desktop.listProjects({ limit: 100 });
      const hit = projects.items.find(item => item.name === project)!;
      const state = await window.desktop.getTimeline(hit.project_id);
      const doc = state.draft?.document ?? state.current_revision.document;
      return doc.clips.some(clip => clip.track_id === "V1" && clip.asset_kind === "video");
    }, projectName), { timeout: 60_000, intervals: [500] }).toBeTruthy();

    // 比例钉到 16:9（用户真机指标条画布 = 960x540）
    await openPreviewSettings(page);
    await page.getByLabel("预览比例").selectOption("169");
    await page.keyboard.press("Escape");

    const readMetrics = () => page.evaluate(() => (window as unknown as { __aivsPreviewMetrics?: Record<string, unknown> }).__aivsPreviewMetrics ?? null);
    // B13-R R3 的「长素材解码驻留预警」复用 lastError 字段承载，但它是**不阻断**的
    // 量级提示；且 v2 窗口化帧源下常驻量不随总帧数增长，该预测是 v1 时代经验律，
    // 对长时线是已知误报（实测 26083 帧触发，播放正常）。真正的解码/合成错误不含
    // 该前缀，仍按原样失败。
    const RESIDENCY_ADVISORY = /^长素材解码驻留预警/;
    const syntheticReady = page.locator(".synthetic-metrics");
    await expect(syntheticReady).toBeVisible({ timeout: 180_000 });
    // 等指标条出数（会话 metrics 1Hz 上报）
    // 就绪判据用 __aivsPreviewMetrics 本身（下游取样读的就是它）：指标条在
    // 「驻留预警」态只渲染预警串、不含「画布」，拿文案当就绪判据会误判未就绪。
    await expect.poll(async () => Boolean(await readMetrics()), { timeout: 60_000 }).toBeTruthy();

    const readTotal = () => page.evaluate(async project => {
      const projects = await window.desktop.listProjects({ limit: 100 });
      const hit = projects.items.find(item => item.name === project);
      if (!hit) throw new Error("project missing");
      const state = await window.desktop.getTimeline(hit.project_id);
      const document = state.draft?.document ?? state.current_revision.document;
      return document.clips.reduce((end, clip) => Math.max(end, clip.timeline_end_us), 0);
    }, projectName);
    await expect.poll(async () => (await readTotal()) > 1_000_000, { timeout: 30_000 }).toBeTruthy();
    const totalUs = await readTotal();
    if (longRun) expect(totalUs, "P200 需要至少 8 分钟时间线").toBeGreaterThanOrEqual(480_000_000);
    // 默认观察窗为 0 时，外层超时也必须覆盖实际片长与冷启动。
    if (longRun) test.setTimeout(Math.max(obsWindowMs, Math.ceil(totalUs / 1000)) + 720_000);
    const expectedFrames = Math.round((totalUs / 1e6) * 30);
    console.log(`[p33drop] ${label} totalUs=${totalUs} expectedFrames≈${expectedFrames}`);

    const parseTcUs = (text: string) => parseSmpteTimecodeUs(text, 30);
    const readTc = () => page.locator(".playback-bar .tc b").innerText();
    // 逐秒排空 editorPerf 事件环（容量 4096，60s 播放会绕圈）：排空式累积
    // 保留全量时间线——丢帧跳变点附近能看到主线程 long_task / 解码 / 上传实况。
    const drainPerf = () => page.evaluate(() => {
      const host = window as unknown as { __editorPerf?: { snapshot(): { events: unknown[]; counts: Record<string, number>; residency: unknown }; reset(): void } };
      if (!host.__editorPerf) return null;
      const snapshot = host.__editorPerf.snapshot();
      host.__editorPerf.reset();
      return snapshot;
    });
    await page.evaluate(() => {
      const host = window as unknown as { __editorPerf?: { configure(enabled: boolean): void }; __TRACE?: unknown[] };
      host.__editorPerf?.configure(true);
      // decode worker 决策 trace 的落点（timing 构建才有事件；非 timing 构建为空数组）
      host.__TRACE = [];
    });

    if (longRun) await page.evaluate(() => {
      const stats = { count: 0, maxGap: 0, slow: 0, hidden: 0 };
      Object.assign(window, { __p200Frames: stats });
      let previous = performance.now();
      const sample = () => {
        const now = performance.now();
        const gap = now - previous;
        previous = now;
        stats.count++;
        stats.maxGap = Math.max(stats.maxGap, gap);
        if (gap > 100) stats.slow++;
        if (document.hidden) stats.hidden++;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    const readFrames = () => page.evaluate(() => (window as unknown as { __p200Frames: unknown }).__p200Frames);
    const playBtn = page.getByRole("button", { name: "播放", exact: true });
    const btnBox = await playBtn.boundingBox();
    if (!btnBox) throw new Error("play button not visible");
    await page.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
    await page.mouse.down();
    await page.mouse.up();

    // 播到片尾（自然结束）或超时；期间每秒采样一次会话指标，记录丢帧轨迹。
    const trace: Array<Record<string, unknown>> = [];
    const perfEvents: Array<Record<string, unknown>> = [];
    let perfResidency: unknown = null;
    // P196 增量（默认 0 = 原行为不变）：AIVS_P33_DEADLINE_MIN=<分钟> 把观测窗拉长到
    // 指定墙钟时长，用于「跨窗播放至少 30 分钟无周期性卡顿」这类**时长型**验收。
    // 片长短于观测窗时，播到片尾后仍在片尾静止态继续采样——这类样本计入
    // frozen_tail_samples，判定丢帧率时只能算播放期样本，不能拿静止态稀释分母。
    const windowMin = obsWindowMin;
    const windowMs = obsWindowMs;
    const loopStart = Date.now();
    const deadline = loopStart + Math.max(120_000, (totalUs / 1000) + 60_000, windowMs);
    const previous = new Map<string, number>();
    const maxGap = { compose: 0, submitted: 0 };
    let reachedEnd = false;
    let frozenTailSamples = 0;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1_000);
      const metrics = await readMetrics();
      const tcText = await readTc();
      const tcUs = parseTcUs(tcText);
      if (metrics) trace.push({ wall_ms: Date.now() - loopStart, tc: tcText, tc_us: tcUs, dropped: metrics.dropped_frames, decode_p95: metrics.decode_ms_p95, upload_p95: metrics.upload_ms_p95, task_p95: metrics.task_ms_p95, decode_in_flight: metrics.decode_in_flight, last_error: metrics.last_error ?? null, decode_seg: metrics.decode_seg ?? null });
      const perf = await drainPerf();
      if (perf) {
        for (const event of perf.events as Array<Record<string, unknown>>) perfEvents.push(event);
        perfResidency = perf.residency ?? perfResidency;
        if (longRun) {
          for (const event of perf.events as { kind: string; at: number }[]) {
            const { kind, at } = event;
            if (kind !== "compose" && kind !== "submitted") continue;
            maxGap[kind] = Math.max(maxGap[kind], at - (previous.get(kind) ?? at));
            previous.set(kind, at);
          }
          if (trace.length % 30 === 1) {
            console.log("[P200]", Date.now() - loopStart, tcText, JSON.stringify(maxGap), JSON.stringify(await readFrames()), metrics?.last_error ?? "");
          }
        }
      }
      if (tcUs !== null && tcUs >= totalUs - (longRun ? 33_334 : 1_000_000)
          && (!longRun || await playBtn.isVisible())) {
        reachedEnd = true;
        if (windowMs === 0 || Date.now() - loopStart >= windowMs) break;
        frozenTailSamples += 1;
      }
    }
    // 静止 1s 让最后一次 1Hz 指标落定
    await page.waitForTimeout(1_500);
    const finalMetrics = await readMetrics();
    const metricsText = await syntheticReady.innerText();
    // 解码 worker 决策 trace（仅 VITE_AIVS_DECODE_TIMING=1 诊断构建存在）：
    // cold_start/feed_extend/hold_cap/evict_newest 计数是「持有窗与延伸策略」
    // 是否健康的直接判据（正常顺播应为 0/0/-/0）。
    const decisions = await page.evaluate(() => {
      const events = (window as unknown as { __TRACE?: Array<Record<string, unknown>> }).__TRACE ?? [];
      const counts: Record<string, number> = {};
      const coldStarts: Array<Record<string, unknown>> = [];
      for (const event of events) {
        const name = String(event.event ?? "?");
        counts[name] = (counts[name] ?? 0) + 1;
        if (name === "cold_start" && coldStarts.length < 20) coldStarts.push(event);
      }
      return { counts, coldStarts };
    });
    const report = {
      label, fixture, total_us: totalUs, expected_frames: expectedFrames,
      // P196：观测窗与「播到片尾后的静止采样数」一并落盘——判定丢帧率时分母只算播放期
      // 样本，静止态样本既不产生帧也不产生丢帧，拿来稀释分母就是造假。
      observation_window_min: windowMin > 0 ? windowMin : null,
      frozen_tail_samples: frozenTailSamples,
      ...(longRun ? { max_gap_ms: maxGap, raf: await readFrames() } : {}),
      reached_end: reachedEnd, metrics_text: metricsText, final: finalMetrics,
      residency: perfResidency, samples: trace, perf_events: perfEvents, decisions,
      // P33 W12 取证：worker 决策 trace 的**原始事件序列**（仅在 AIVS_P33_TRACE=1 时落盘，
      // 截尾 20000 条）——聚合计数能看出「有 986 次冷启」，但只有序列能回答「为什么这次
      // 请求会 miss」（前一次请求喂到哪、吐了哪些、驱逐落在谁身上）。
      raw_trace: process.env.AIVS_P33_TRACE === "1"
        ? await page.evaluate(() => (window as unknown as { __TRACE?: unknown[] }).__TRACE?.slice(-20_000) ?? [])
        : undefined,
    };
    const outPath = longRun ? join(dir, "measurement.json") : join(root, "evidence", "performance", "preview-smoothness-baseline",
      `app-drop-${label}${process.env.AIVS_P33_ROUND ? `-r${process.env.AIVS_P33_ROUND}` : ""}.json`);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, JSON.stringify(report, null, 1), "utf8");
    console.log(`[p33drop] metrics: ${metricsText}`);
    console.log(`[p33drop] evidence → ${outPath}`);

    if (longRun) {
      expect(reachedEnd, "长片必须到达片尾").toBe(true);
      for (const gap of Object.values(maxGap)) {
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThan(1000);
      }
    }
    expect(finalMetrics, "VITE_AIVS_PERF=1 诊断构建才有的 __aivsPreviewMetrics 缺失").toBeTruthy();
    const dropped = Number((finalMetrics as Record<string, unknown>).dropped_frames ?? -1);
    const rate = dropped / expectedFrames;
    console.log(`[p33drop] dropped=${dropped}/${expectedFrames} (rate=${(rate * 100).toFixed(2)}%)`);
    const reportedError = String((finalMetrics as Record<string, unknown> | null)?.last_error ?? "");
    const residencyAdvisory = RESIDENCY_ADVISORY.test(reportedError);
    console.log(`[p33drop] last_error=${reportedError || "(none)"} residency_advisory=${residencyAdvisory}`);
    if (residencyAdvisory) {
      // 预警不是错误：不进 evidence 的 final.last_error 判据，但仍原样留痕。
      expect(String(metricsText)).toContain("最近错误");
    } else {
      expect(String(metricsText)).not.toContain("最近错误");
    }
    expect(rate, `丢帧率 ${(rate * 100).toFixed(2)}% 超门限 ${DROP_RATE_LIMIT * 100}%`).toBeLessThanOrEqual(DROP_RATE_LIMIT);
  } finally {
    await app.close();
  }
});
