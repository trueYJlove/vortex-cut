/** WP-P227 Slice 2：WebGPU 合成器后端（`importExternalTexture` 零拷贝采样）。
 *
 *  目标：把 WebGL2 路径的「解码帧 → CPU/GPU staging → 纹理」固定成本消掉——
 *  importExternalTexture 把解码器产出的 VideoFrame 原生句柄直接包装成可采样
 *  资源（Windows 上即 D3D11 纹理），帧不离开显存。真机证据：copyTo p95 ~42ms
 *  是 scrub 延迟大头（compositor-worker.worker.ts:384 注释），direct 模式在
 *  D3D11 上仍走内部拷贝。
 *
 *  **语义边界（与 WebGL2 worker 同一命令面）**：无时间轴语义，按 DrawCommand
 *  列表绘制；ring/shadow/image 的槽位模型在两后端间同构，会话侧不感知差异。
 *
 *  已知近似（known_approximation，与 WebGL2 路径一一对应）：
 *  - external/RGBA 模式无显式 LOD / mipmap：MIN 采样固定 LINEAR。与 WebGL2
 *    路径现状一致——该路径视频槽位的 generateMipmap 已被砍（真机 56ms 大头，
 *    注释见 uploadToTextures 的 mipmap()），textureLod 钳 base 层。
 *  - external texture 产出已转换的 RGB（YUV→RGB 由解码/合成层完成），
 *    BT.709 limited→full 展开与色度相位（u_chroma_phase_*）内建于该转换；
 *    copyExternalImageToTexture 回退路径同理（与探针 m3p1 WebGPU 对照路径
 *    的口径一致）。WebGL2 的 R8/RG8 平面 + shader 展开是 copyTo 路径独有的。
 *  - 模糊垫底 = 两级 downscale（÷4 → ÷16）再放大，同 WebGL2 的
 *    drawBlurredFill 结构与 targetOverride 坐标语义。
 *
 *  回退链（与 frameUploadMode probe→direct→copyTo 自愈同型，会话级）：
 *  external（importExternalTexture 直绑）→ extFail
 *  （copyExternalImageToTexture 进槽纹理，GPU-GPU）→ 由 init 失败/设备丢失
 *  整体回退 WebGL2 会话（会话重建链路既有）。诊断开关 forceCopyTo=1 起点即
 *  extFail（B13-R 判别模式延续）。
 *
 *  external texture 的生命周期（WebGPU 规范）：GPUExternalTexture 按 compose
 *  消息任务导入并在同一任务内提交消费；VideoFrame 保留在有界 ring 中供后续
 *  compose 重用，槽位被覆盖、输入释放或设备丢失时显式 close。
 */
import { keyingColorRgb, type IrEffectKeying, type IrEffectMask } from "./effects.js";
import type { IrContent } from "./ir.js";
import { drawCaptionItems } from "./caption-renderer.js";
import type { ComposePayload, FrameResidency, WorkerInit, WorkerRequest, WorkerResponse } from "./compositor-worker.worker.js";

/** 与 WebGL2 端 VERT 一致的单位 quad（TRIANGLE_STRIP 4 点）。 */
const QUAD = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);

// lib.dom 的 GPUBufferUsage 接口合并只暴露 VERTEX（TS 5.8）；其余成员以
// 规范数值常量兜底（与 types-probe.d.ts 的 GPUTextureUsage declare 同哲学）。
const BUF_USAGE_UNIFORM = 0x40;
const BUF_USAGE_COPY_DST = 0x8;
const BUF_USAGE_VERTEX = 0x20;
const TEX_USAGE_BINDING_COPY_ATTACHMENT = 0x1 | 0x2 | 0x10; // TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT
const TEX_USAGE_BINDING_COPY = 0x1 | 0x2; // TEXTURE_BINDING | COPY_DST

/** 纯顶点（plain 纹理管线用）。 */
const VS_SRC = /* wgsl */ `
struct Rect {
  rect: vec4f,
  fit: vec4f,
  canvas: vec2f,
  alpha: f32,
  rotation: f32,
  texSwap: f32,
  premultiplied: f32,
  _pad: f32,
  boxSize: vec2f,
};
@group(0) @binding(2) var<uniform> r: Rect;
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) box: vec2f,
};
@vertex fn vs(@location(0) p: vec2f) -> VsOut {
  var out: VsOut;
  var px = r.rect.xy + p * r.rect.zw;
  px = px * r.fit.zw + r.fit.xy;
  out.pos = vec4f(px.x / r.canvas.x * 2.0 - 1.0, 1.0 - px.y / r.canvas.y * 2.0, 0.0, 1.0);
  out.box = p;
  return out;
}
`;

/** external texture 专用片元：texture_external 直接采样（已转换 RGB）。 */
const FS_EXTERNAL_SRC = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) box: vec2f,
};
struct Rect {
  rect: vec4f,
  fit: vec4f,
  canvas: vec2f,
  alpha: f32,
  rotation: f32,
  texSwap: f32,
  premultiplied: f32,
  _pad: f32,
  boxSize: vec2f,
};
struct Mask {
  kind: f32,
  geom: vec4f,
  extra: vec4f,
};
struct Key {
  mode: f32,
  params: vec4f,
  blend: f32,
  _pad: vec3f,
};
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var texExt: texture_external<f32>;
@group(0) @binding(2) var<uniform> r: Rect;
@group(0) @binding(3) var<uniform> m: Mask;
@group(0) @binding(4) var<uniform> k: Key;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  var norm = vec2f(in.box.x, 1.0 - in.box.y);
  if (r.rotation != 0.0) {
    let p = in.box - vec2f(0.5);
    let c = cos(r.rotation);
    let s = sin(r.rotation);
    let rp = vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
    let uvBox = rp + vec2f(0.5);
    if (uvBox.x < 0.0 || uvBox.x > 1.0 || uvBox.y < 0.0 || uvBox.y > 1.0) {
      return vec4f(0.0);
    }
    norm = vec2f(uvBox.x, 1.0 - uvBox.y);
  }
  if (r.texSwap > 0.5) {
    norm = vec2f(norm.y, norm.x);
  }
  let tex = textureSampleBaseClampToEdge(texExt, samp, norm);
  var a = tex.a * r.alpha;
  if (m.kind > 0.5) {
    let px = in.box * r.boxSize;
    let ux = cos(m.extra.x) * (px.x - m.geom.x) + sin(m.extra.x) * (px.y - m.geom.y);
    var ma: f32;
    if (m.kind < 1.5) {
      let v = 0.5 + ux / max(m.extra.y, 1.0);
      let av = clamp(v, 0.0, 1.0);
      ma = select(av, 1.0 - av, m.extra.z > 0.5);
    } else {
      let uy = -sin(m.extra.x) * (px.x - m.geom.x) + cos(m.extra.x) * (px.y - m.geom.y);
      var inner: f32;
      if (m.kind < 2.5) {
        let n = max(abs(ux) / m.geom.z, abs(uy) / m.geom.w);
        inner = clamp(1.0 - min(1.0, n), 0.0, 1.0);
      } else {
        let q = vec2f(ux / m.geom.z, uy / m.geom.w);
        inner = clamp(1.0 - length(q), 0.0, 1.0);
      }
      ma = select(step(0.000001, inner), clamp(inner / m.extra.w, 0.0, 1.0), m.extra.w > 0.001);
      if (m.extra.z > 0.5) { ma = 1.0 - ma; }
    }
    a = a * ma;
  }
  if (k.mode > 0.5) {
    let dist = distance(tex.rgb, k.params.rgb) / 1.7320508;
    let sim = k.params.w;
    var ka: f32;
    if (dist <= sim) { ka = 0.0; }
    else if (dist >= sim + k.blend) { ka = 1.0; }
    else { ka = (dist - sim) / k.blend; }
    a = a * ka;
  }
  return vec4f(tex.rgb, a);
}
`;

/** plain RGBA 纹理片元（回退/静图/模糊垫底中间 pass 共用）。 */
const FS_PLAIN_SRC = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) box: vec2f,
};
struct Rect {
  rect: vec4f,
  fit: vec4f,
  canvas: vec2f,
  alpha: f32,
  rotation: f32,
  texSwap: f32,
  premultiplied: f32,
  _pad: f32,
  boxSize: vec2f,
};
struct Mask {
  kind: f32,
  geom: vec4f,
  extra: vec4f,
};
struct Key {
  mode: f32,
  params: vec4f,
  blend: f32,
  _pad: vec3f,
};
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var texPlain: texture_2d<f32>;
@group(0) @binding(2) var<uniform> r: Rect;
@group(0) @binding(3) var<uniform> m: Mask;
@group(0) @binding(4) var<uniform> k: Key;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  var norm = vec2f(in.box.x, 1.0 - in.box.y);
  if (r.rotation != 0.0) {
    let p = in.box - vec2f(0.5);
    let c = cos(r.rotation);
    let s = sin(r.rotation);
    let rp = vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
    let uvBox = rp + vec2f(0.5);
    if (uvBox.x < 0.0 || uvBox.x > 1.0 || uvBox.y < 0.0 || uvBox.y > 1.0) {
      return vec4f(0.0);
    }
    norm = vec2f(uvBox.x, 1.0 - uvBox.y);
  }
  if (r.texSwap > 0.5) {
    norm = vec2f(norm.y, norm.x);
  }
  let tex = textureSample(texPlain, samp, norm);
  var a = tex.a * r.alpha;
  if (m.kind > 0.5) {
    let px = in.box * r.boxSize;
    let ux = cos(m.extra.x) * (px.x - m.geom.x) + sin(m.extra.x) * (px.y - m.geom.y);
    var ma: f32;
    if (m.kind < 1.5) {
      let v = 0.5 + ux / max(m.extra.y, 1.0);
      let av = clamp(v, 0.0, 1.0);
      ma = select(av, 1.0 - av, m.extra.z > 0.5);
    } else {
      let uy = -sin(m.extra.x) * (px.x - m.geom.x) + cos(m.extra.x) * (px.y - m.geom.y);
      var inner: f32;
      if (m.kind < 2.5) {
        let n = max(abs(ux) / m.geom.z, abs(uy) / m.geom.w);
        inner = clamp(1.0 - min(1.0, n), 0.0, 1.0);
      } else {
        let q = vec2f(ux / m.geom.z, uy / m.geom.w);
        inner = clamp(1.0 - length(q), 0.0, 1.0);
      }
      ma = select(step(0.000001, inner), clamp(inner / m.extra.w, 0.0, 1.0), m.extra.w > 0.001);
      if (m.extra.z > 0.5) { ma = 1.0 - ma; }
    }
    a = a * ma;
  }
  if (k.mode > 0.5) {
    let dist = distance(tex.rgb, k.params.rgb) / 1.7320508;
    let sim = k.params.w;
    var ka: f32;
    if (dist <= sim) { ka = 0.0; }
    else if (dist >= sim + k.blend) { ka = 1.0; }
    else { ka = (dist - sim) / k.blend; }
    a = a * ka;
  }
  return vec4f(tex.rgb, a);
}
`;

interface RingSlot { tex: GPUTexture; view: GPUTextureView }
interface PendingFrame { inputId: string; slot: number | null; shadow: boolean; frame: VideoFrame }
interface UniformChunk { buffer: GPUBuffer; cursor: number; capacity: number }

interface GpuState {
  canvas: OffscreenCanvas;
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  pipelinePlain: GPURenderPipeline;
  pipelineExternal: GPURenderPipeline;
  pipelineCaption: GPURenderPipeline;
  sampler: GPUSampler;
  quad: GPUBuffer;
  ring: Map<string, RingSlot[]>;
  shadow: Map<string, RingSlot>;
  image: Map<string, GPUTexture>;
  geometry: Map<string, { width: number; height: number }>;
  inputGenerations: Map<string, number>;
  texSwap: Map<string, boolean>;
  blurTargets: Map<string, { tex: GPUTexture; view: GPUTextureView; w: number; h: number }>;
  captionCanvas: OffscreenCanvas | null;
  captionCtx: OffscreenCanvasRenderingContext2D | null;
  captionTex: RingSlot | null;
  captionCacheKey: string;
  captionStyles: WorkerInit["captionStyles"];
  captionOverrideStyles: WorkerInit["captionOverrideStyles"];
  captionFontLoaded: string;
  captionFontFamilies: Set<string>;
  canvasWidth: number;
  canvasHeight: number;
  backing: { width: number; height: number };
  fit: { x: number; y: number; scale: number };
  targetOverride: { width: number; height: number; fitX: number; fitY: number; fitScale: number } | null;
  ringDepth: number;
  /** external = importExternalTexture 直绑（零拷贝）；extFail = copyExternalImageToTexture 进槽纹理。 */
  uploadMode: "external" | "extFail";
  /** Retain the ring's latest VideoFrame; importExternalTexture is rebuilt and consumed per compose task. */
  pendingFrames: Map<string, PendingFrame>;
  uniformChunks: UniformChunk[];
  uniformChunkIndex: number;
  textureBytes: number;
  framesIn: number;
  framesClosed: number;
  uploadsOk: number;
  uploadsErr: number;
  closedOnErr: number;
  lost: boolean;
}

let gpu: GpuState | null = null;

const post = (message: WorkerResponse, transfer?: Transferable[]): void => {
  (self as unknown as Worker).postMessage(message, transfer ?? []);
};

function textureBytesOf(width: number, height: number, ringDepth: number, shadow: boolean): number {
  return Math.round(width * height * 4) * (ringDepth + (shadow ? 1 : 0));
}

function residencySnapshot(): FrameResidency {
  return {
    framesIn: gpu?.framesIn ?? 0,
    framesClosed: gpu?.framesClosed ?? 0,
    framesLive: (gpu?.framesIn ?? 0) - (gpu?.framesClosed ?? 0),
    uploadsOk: gpu?.uploadsOk ?? 0,
    uploadsErr: gpu?.uploadsErr ?? 0,
    closedOnErr: gpu?.closedOnErr ?? 0,
    uploadMode: gpu?.uploadMode ?? "external",
    textureBytes: gpu?.textureBytes ?? 0,
  };
}

function pendingFrameKey(inputId: string, slot: number | null, shadow: boolean): string {
  const ringDepth = Math.max(1, gpu!.ringDepth);
  const normalizedSlot = slot === null ? "shadow" : ((slot % ringDepth) + ringDepth) % ringDepth;
  return JSON.stringify([inputId, normalizedSlot, shadow]);
}

function closeFrame(frame: VideoFrame): void {
  try { frame.close(); } catch { /* frame already closed */ }
  if (gpu) gpu.framesClosed += 1;
}

function closePendingFrames(inputId?: string): void {
  if (!gpu) return;
  for (const [key, pending] of gpu.pendingFrames) {
    if (inputId !== undefined && pending.inputId !== inputId) continue;
    gpu.pendingFrames.delete(key);
    closeFrame(pending.frame);
  }
}

function disposeGpu(): void {
  if (!gpu) return;
  closePendingFrames();
  for (const chunk of gpu.uniformChunks) chunk.buffer.destroy();
  gpu.quad.destroy();
  for (const slots of gpu.ring.values()) for (const slot of slots) slot.tex.destroy();
  for (const slot of gpu.shadow.values()) slot.tex.destroy();
  for (const tex of gpu.image.values()) tex.destroy();
  for (const target of gpu.blurTargets.values()) target.tex.destroy();
  gpu.captionTex?.tex.destroy();
  gpu.context.unconfigure();
  gpu.device.destroy();
}

function copyPendingFrame(pending: PendingFrame): void {
  const target = pending.shadow
    ? gpu!.shadow.get(pending.inputId) ?? shadowOf(pending.inputId)
    : ringSlotOf(pending.inputId, pending.slot ?? 0);
  if (!target) throw new Error(`no slot for pending frame ${pending.inputId}`);
  gpu!.device.queue.copyExternalImageToTexture(
    { source: pending.frame, flipY: true, premultipliedAlpha: false },
    { texture: target.tex },
    [pending.frame.displayWidth, pending.frame.displayHeight],
  );
}

/** Switch the entire WebGPU session to persistent texture uploads, preserving frames already in flight. */
function switchToCopyMode(): void {
  if (!gpu || gpu.uploadMode === "extFail") return;
  gpu.uploadMode = "extFail";
  for (const [key, pending] of [...gpu.pendingFrames]) {
    gpu.pendingFrames.delete(key);
    try { copyPendingFrame(pending); }
    catch { gpu.uploadsErr += 1; gpu.closedOnErr += 1; }
    finally { closeFrame(pending.frame); }
  }
}

function makeTex(device: GPUDevice, width: number, height: number): RingSlot {
  const tex = device.createTexture({
    size: [Math.max(2, width), Math.max(2, height)],
    format: "rgba8unorm",
    usage: TEX_USAGE_BINDING_COPY_ATTACHMENT,
  });
  return { tex, view: tex.createView() };
}

function ringSlotOf(inputId: string, slot: number): RingSlot | null {
  const slots = gpu?.ring.get(inputId);
  return slots ? slots[slot % slots.length] ?? null : null;
}

function shadowOf(inputId: string): RingSlot {
  const device = gpu!.device;
  let slot = gpu!.shadow.get(inputId);
  if (!slot) {
    const w = gpu!.geometry.get(inputId)?.width ?? 16;
    const h = gpu!.geometry.get(inputId)?.height ?? 9;
    slot = makeTex(device, w, h);
    gpu!.shadow.set(inputId, slot);
    gpu!.textureBytes += w * h * 4;
  }
  return slot;
}

function imageOf(inputId: string): GPUTexture {
  const device = gpu!.device;
  let tex = gpu!.image.get(inputId);
  if (!tex) {
    tex = device.createTexture({
      size: [2, 2],
      format: "rgba8unorm",
      usage: TEX_USAGE_BINDING_COPY,
    });
    gpu!.image.set(inputId, tex);
  }
  return tex;
}

function blurTarget(key: string, divisor: number): { tex: GPUTexture; view: GPUTextureView; w: number; h: number } {
  const device = gpu!.device;
  const w = Math.max(2, Math.round(gpu!.canvasWidth / divisor));
  const h = Math.max(2, Math.round(gpu!.canvasHeight / divisor));
  const existing = gpu!.blurTargets.get(key);
  if (existing && existing.w === w && existing.h === h) return existing;
  if (existing) {
    existing.tex.destroy();
    gpu!.textureBytes -= existing.w * existing.h * 4;
  }
  const tex = device.createTexture({
    size: [w, h],
    format: "rgba8unorm",
    usage: TEX_USAGE_BINDING_COPY_ATTACHMENT,
  });
  const target = { tex, view: tex.createView(), w, h };
  gpu!.blurTargets.set(key, target);
  gpu!.textureBytes += w * h * 4;
  return target;
}

/** WGSL uniform struct 大小；每个绑定独立切片，避免把 struct padding 当紧密数组。 */
const RECT_UNIFORM_BYTES = 80;
const MASK_UNIFORM_BYTES = 48;
const KEY_UNIFORM_BYTES = 64;
const UNIFORM_CHUNK_DRAWS = 128;

interface CmdUniforms {
  rect: [number, number, number, number];
  fit: [number, number, number, number];
  canvas: [number, number];
  alpha: number;
  rotation: number;
  texSwap: number;
  premultiplied: number;
  boxSize: [number, number];
  maskKind: number;
  maskGeom: [number, number, number, number];
  maskExtra: [number, number, number, number];
  keyMode: number;
  keyParams: [number, number, number, number];
  keyBlend: number;
}

function packUniforms(u: CmdUniforms): { rect: Float32Array; mask: Float32Array; key: Float32Array } {
  const rect = new Float32Array(RECT_UNIFORM_BYTES / 4);
  rect.set(u.rect, 0);          // Rect.rect       : byte 0
  rect.set(u.fit, 4);           // Rect.fit        : byte 16
  rect.set(u.canvas, 8);        // Rect.canvas     : byte 32
  rect[10] = u.alpha;           // Rect.alpha      : byte 40
  rect[11] = u.rotation;        // Rect.rotation   : byte 44
  rect[12] = u.texSwap;         // Rect.texSwap    : byte 48
  rect[13] = u.premultiplied;   // Rect.premult     : byte 52
  rect.set(u.boxSize, 16);      // Rect.boxSize    : byte 64 (vec2 alignment)

  const mask = new Float32Array(MASK_UNIFORM_BYTES / 4);
  mask[0] = u.maskKind;         // Mask.kind       : byte 0
  mask.set(u.maskGeom, 4);      // Mask.geom       : byte 16 (vec4 alignment)
  mask.set(u.maskExtra, 8);     // Mask.extra      : byte 32

  const key = new Float32Array(KEY_UNIFORM_BYTES / 4);
  key[0] = u.keyMode;           // Key.mode        : byte 0
  key.set(u.keyParams, 4);      // Key.params      : byte 16 (vec4 alignment)
  key[8] = u.keyBlend;          // Key.blend       : byte 32
  return { rect, mask, key };
}

function uniformSlice(): { buffer: GPUBuffer; rectOffset: number; maskOffset: number; keyOffset: number } {
  const alignment = Math.max(256, gpu!.device.limits.minUniformBufferOffsetAlignment);
  const stride = alignment * 3;
  let chunkIndex = gpu!.uniformChunkIndex;
  let chunk = gpu!.uniformChunks[chunkIndex];
  while (chunk && chunk.cursor + stride > chunk.capacity) {
    chunkIndex += 1;
    chunk = gpu!.uniformChunks[chunkIndex];
  }
  if (!chunk) {
    const capacity = stride * UNIFORM_CHUNK_DRAWS;
    chunk = {
      buffer: gpu!.device.createBuffer({ size: capacity, usage: BUF_USAGE_UNIFORM | BUF_USAGE_COPY_DST }),
      cursor: 0,
      capacity,
    };
    gpu!.uniformChunks[chunkIndex] = chunk;
  }
  gpu!.uniformChunkIndex = chunkIndex;
  const rectOffset = chunk.cursor;
  chunk.cursor += stride;
  return { buffer: chunk.buffer, rectOffset, maskOffset: rectOffset + alignment, keyOffset: rectOffset + alignment * 2 };
}

function targetOf(): { width: number; height: number; fitX: number; fitY: number; fitScale: number } {
  return gpu!.targetOverride ?? { width: gpu!.backing.width, height: gpu!.backing.height, fitX: gpu!.fit.x, fitY: gpu!.fit.y, fitScale: gpu!.fit.scale };
}

/** 单条 quad 绘制到指定 view（一个独立 render pass）。premultiplied 混合
 *  语义（字幕层 ONE/ONE_MINUS_SRC_ALPHA）由 pipelineCaption 承载，主内容走
 *  pipelinePlain/pipelineExternal 的 SRC_ALPHA/ONE_MINUS_SRC_ALPHA——与
 *  WebGL2 端 blendFunc 切换逐条对应。 */
function drawQuad(
  encoder: GPUCommandEncoder,
  view: GPUTextureView,
  pipeline: GPURenderPipeline,
  bindEntries: Array<GPUBindGroupEntry>,
  uniforms: CmdUniforms,
  clearFirst: boolean,
): void {
  const device = gpu!.device;
  const packed = packUniforms(uniforms);
  const slice = uniformSlice();
  device.queue.writeBuffer(slice.buffer, slice.rectOffset, packed.rect);
  device.queue.writeBuffer(slice.buffer, slice.maskOffset, packed.mask);
  device.queue.writeBuffer(slice.buffer, slice.keyOffset, packed.key);
  const bg = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      ...bindEntries,
      { binding: 2, resource: { buffer: slice.buffer, offset: slice.rectOffset, size: RECT_UNIFORM_BYTES } },
      { binding: 3, resource: { buffer: slice.buffer, offset: slice.maskOffset, size: MASK_UNIFORM_BYTES } },
      { binding: 4, resource: { buffer: slice.buffer, offset: slice.keyOffset, size: KEY_UNIFORM_BYTES } },
    ],
  });
  const pass = encoder.beginRenderPass({
    colorAttachments: [{
      view,
      loadOp: clearFirst ? "clear" : "load",
      storeOp: "store",
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
    }],
  });
  pass.setPipeline(pipeline);
  pass.setVertexBuffer(0, gpu!.quad);
  pass.setBindGroup(0, bg);
  pass.draw(4);
  pass.end();
}

/** 与 WebGL2 renderCaptionLayer 同式逐行对齐的 2D 字幕层绘制（含 fx 预设、
 *  border_style=3 背景盒、多字体回退）。上传用 copyExternalImageToTexture
 *  （flipY + premultiplied——与 GL 端 UNPACK_FLIP_Y/UNPACK_PREMULTIPLY 同义）。 */
function renderCaptionLayer(items: Array<{ caption_id: string; text: string; preset_id: string }>): void {
  const device = gpu!.device;
  const { width, height } = { width: gpu!.canvasWidth, height: gpu!.canvasHeight };
  if (!gpu!.captionCanvas) {
    gpu!.captionCanvas = new OffscreenCanvas(width, height);
    gpu!.captionCtx = gpu!.captionCanvas.getContext("2d");
  }
  drawCaptionItems(gpu!.captionCtx!, items, {
    width,
    height,
    styles: gpu!.captionStyles,
    overrides: gpu!.captionOverrideStyles,
    registeredFamilies: gpu!.captionFontFamilies,
    fallbackFamily: gpu!.captionFontLoaded || "sans-serif",
  });
  if (gpu!.captionTex && (gpu!.captionTex.tex.width !== width || gpu!.captionTex.tex.height !== height)) {
    gpu!.captionTex.tex.destroy();
    gpu!.textureBytes -= gpu!.captionTex.tex.width * gpu!.captionTex.tex.height * 4;
    gpu!.captionTex = null;
  }
  if (!gpu!.captionTex) {
    gpu!.captionTex = makeTex(device, width, height);
    gpu!.textureBytes += width * height * 4;
  }
  device.queue.copyExternalImageToTexture(
    { source: gpu!.captionCanvas as OffscreenCanvas, flipY: true, premultipliedAlpha: true },
    { texture: gpu!.captionTex.tex },
    [width, height],
  );
}

/** 与 WebGL2 drawRect 逐字段对齐的 uniform 组装（mask/keying 公式镜像
 *  effects.ts；feather 预乘进 extra.y，invert 判定顺序一致）。 */
function buildUniforms(
  rect: IrContent, target: { width: number; height: number; fitX: number; fitY: number; fitScale: number },
  cmd: { alpha?: number; rotationDeg?: number; mask?: IrEffectMask; keying?: IrEffectKeying },
  texSwap: boolean,
): CmdUniforms {
  const mask = cmd.mask;
  const keying = cmd.keying;
  const feather = Math.min(1, Math.max(0, mask?.feather ?? 0));
  const featherPw = Math.max(1.0, feather * rect.w);
  const kind = mask ? (mask.kind === "linear" ? 1 : mask.kind === "rect" ? 2 : 3) : 0;
  const halfW = mask ? (mask.kind === "linear" ? 1 : Math.max(1.0, (mask.width ?? 0.5) * rect.w / 2.0)) : 0;
  const halfH = mask ? (mask.kind === "linear" ? 1 : Math.max(1.0, (mask.height ?? 0.5) * rect.h / 2.0)) : 0;
  const [kr, kg, kb] = keying ? keyingColorRgb(keying) : [0, 0, 0];
  const sim = Math.min(1, Math.max(0, keying?.similarity ?? 0.3)) || 0.3;
  const blend = Math.min(1, Math.max(0, keying?.blend ?? 0.1)) || 0.1;
  return {
    rect: [rect.x, rect.y, rect.w, rect.h],
    fit: [target.fitX, target.fitY, target.fitScale, target.fitScale],
    canvas: [target.width, target.height],
    alpha: cmd.alpha ?? 1,
    rotation: -(cmd.rotationDeg ?? 0) * Math.PI / 180,
    texSwap: texSwap ? 1 : 0,
    premultiplied: 0,
    boxSize: [rect.w, rect.h],
    maskKind: kind,
    maskGeom: [mask ? (mask.x ?? 0.5) * rect.w : 0, mask ? (mask.y ?? 0.5) * rect.h : 0, halfW, halfH],
    maskExtra: [mask ? (mask.rotation ?? 0) * Math.PI / 180 : 0, featherPw, mask?.invert === true ? 1 : 0, feather],
    keyMode: keying ? 1 : 0,
    keyParams: [kr, kg, kb, sim],
    keyBlend: blend,
  };
}

/** 一帧 compose：单 encoder、每命令一 pass。fill = 模糊垫底两级 downscale；
 *  draw = 槽纹理或本任务导入的 external texture；captions = 2D 层 + 预乘混合。
 *  命令顺序与 WebGL2 executeCompose 一致（fill 在主 draw 之前、captions 最后）。 */
function executeCompose(payload: ComposePayload): void {
  if (!gpu || gpu.lost) return;
  const device = gpu.device;
  for (const chunk of gpu.uniformChunks) chunk.cursor = 0;
  gpu.uniformChunkIndex = 0;
  const externalTextures = new Map<string, GPUExternalTexture>();
  if (gpu.uploadMode === "external") {
    for (const cmd of payload.cmds) {
      if (cmd.op === "captions" || cmd.image === true || !cmd.inputId) continue;
      const shadow = cmd.shadow === true;
      const slot = shadow ? null : cmd.slot ?? 0;
      const key = pendingFrameKey(cmd.inputId, slot, shadow);
      if (externalTextures.has(key)) continue;
      const pending = gpu.pendingFrames.get(key);
      if (!pending) continue;
      try {
        // External textures are task-scoped: import every used frame and consume it below
        // before this compose message task returns.
        externalTextures.set(key, device.importExternalTexture({ source: pending.frame }));
      } catch {
        gpu.uploadsErr += 1;
        switchToCopyMode();
        externalTextures.clear();
        break;
      }
    }
  }
  const encoder = device.createCommandEncoder();
  const view = gpu.context.getCurrentTexture().createView();
  let first = true;
  for (const cmd of payload.cmds) {
    if (gpu.lost) return;
    const target = targetOf();
    if (cmd.op === "captions") {
      const items = cmd.items ?? [];
      const cacheKey = items.map(item => item.caption_id).join("|");
      if (cacheKey !== gpu.captionCacheKey) {
        if (items.length > 0) renderCaptionLayer(items);
        gpu.captionCacheKey = cacheKey;
      }
      if (!gpu.captionTex) { first = false; continue; }
      drawQuad(encoder, view, gpu.pipelineCaption, [
        { binding: 0, resource: gpu.sampler },
        { binding: 1, resource: gpu.captionTex.view },
      ], {
        rect: [0, 0, gpu.canvasWidth, gpu.canvasHeight],
        fit: [target.fitX, target.fitY, target.fitScale, target.fitScale],
        canvas: [target.width, target.height],
        alpha: 1, rotation: 0, texSwap: 0, premultiplied: 1,
        boxSize: [gpu.canvasWidth, gpu.canvasHeight],
        maskKind: 0, maskGeom: [0, 0, 0, 0], maskExtra: [0, 0, 0, 0],
        keyMode: 0, keyParams: [0, 0, 0, 0], keyBlend: 0,
      }, first);
      first = false;
      continue;
    }
    const inputId = cmd.inputId!;
    const isImage = cmd.image === true;
    const rect = cmd.rect ?? { x: 0, y: 0, w: gpu.canvasWidth, h: gpu.canvasHeight };
    if (cmd.op === "fill") {
      // 模糊垫底：cover 盒（超出画布部分被视口裁掉 = crop 语义，与 WebGL2
      // drawBlurredFill 注释同式）→ ÷4 → ÷16 → 主画布放大。
      const srcW = Math.max(2, gpu.geometry.get(inputId)?.width || 16);
      const srcH = Math.max(2, gpu.geometry.get(inputId)?.height || 9);
      const aspect = srcW / srcH;
      let rectW = gpu.canvasWidth;
      let rectH = Math.round(rectW / aspect);
      if (rectH < gpu.canvasHeight) { rectH = gpu.canvasHeight; rectW = Math.round(gpu.canvasHeight * aspect); }
      const cover: IrContent = { x: Math.round((gpu.canvasWidth - rectW) / 2), y: Math.round((gpu.canvasHeight - rectH) / 2), w: rectW, h: rectH };
      const small = blurTarget("small", 4);
      const tiny = blurTarget("tiny", 16);
      const key = pendingFrameKey(inputId, cmd.shadow ? null : cmd.slot ?? 0, cmd.shadow === true);
      const external = !isImage ? externalTextures.get(key) : undefined;
      const slot = isImage ? null : (cmd.shadow ? shadowOf(inputId) : ringSlotOf(inputId, cmd.slot ?? 0));
      if (!external && !slot && !isImage) { first = false; continue; }
      const sourceView = isImage ? imageOf(inputId).createView() : slot?.view;
      const u1 = buildUniforms(cover, { width: gpu.canvasWidth, height: gpu.canvasHeight, fitX: 0, fitY: 0, fitScale: 1 }, { alpha: 1 }, gpu.texSwap.get(inputId) === true);
      // pass1 的 u_canvas = IR 画布（cover rect 所属空间——WebGL2 注释同款约束）
      u1.canvas = [gpu.canvasWidth, gpu.canvasHeight];
      u1.fit = [0, 0, 1, 1];
      drawQuad(encoder, small.view, external ? gpu.pipelineExternal : gpu.pipelinePlain, [
        { binding: 0, resource: gpu.sampler },
        { binding: 1, resource: external ?? sourceView! },
      ], u1, true);
      const u2 = buildUniforms({ x: 0, y: 0, w: small.w, h: small.h }, { width: small.w, height: small.h, fitX: 0, fitY: 0, fitScale: 1 }, { alpha: 1 }, false);
      drawQuad(encoder, tiny.view, gpu.pipelinePlain, [
        { binding: 0, resource: gpu.sampler },
        { binding: 1, resource: small.view },
      ], u2, true);
      const u3 = buildUniforms({ x: 0, y: 0, w: gpu.canvasWidth, h: gpu.canvasHeight }, target, { alpha: cmd.alpha ?? 1 }, false);
      drawQuad(encoder, view, gpu.pipelinePlain, [
        { binding: 0, resource: gpu.sampler },
        { binding: 1, resource: tiny.view },
      ], u3, first);
      first = false;
      continue;
    }
    // 主 draw：external 直绑（零拷贝）优先，槽纹理回退。
    const externalKey = pendingFrameKey(inputId, cmd.shadow ? null : cmd.slot ?? 0, cmd.shadow === true);
    const external = !isImage ? externalTextures.get(externalKey) : undefined;
    if (external) {
      const uniforms = buildUniforms(rect, target, cmd, gpu.texSwap.get(inputId) === true);
      drawQuad(encoder, view, gpu.pipelineExternal, [
        { binding: 0, resource: gpu.sampler },
        { binding: 1, resource: external },
      ], uniforms, first);
      first = false;
      continue;
    }
    let view1: GPUTextureView;
    if (isImage) view1 = imageOf(inputId).createView();
    else {
      const textureSlot = cmd.shadow ? shadowOf(inputId) : ringSlotOf(inputId, cmd.slot ?? 0);
      if (!textureSlot) { first = false; continue; }
      view1 = textureSlot.view;
    }
    const uniforms = buildUniforms(rect, target, cmd, !isImage && gpu.texSwap.get(inputId) === true);
    drawQuad(encoder, view, gpu.pipelinePlain, [
      { binding: 0, resource: gpu.sampler },
      { binding: 1, resource: view1 },
    ], uniforms, first);
    first = false;
  }
  device.queue.submit([encoder.finish()]);
}

async function handleInit(message: WorkerInit): Promise<void> {
  const nav = self.navigator as Navigator & { gpu?: GPU };
  if (!nav.gpu) {
    post({ type: "initError", message: "WebGPU unavailable" });
    return;
  }
  let initializedDevice: GPUDevice | null = null;
  let initializedContext: GPUCanvasContext | null = null;
  try {
    const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) {
      post({ type: "initError", message: "WebGPU adapter unavailable" });
      return;
    }
    const device = await adapter.requestDevice();
    initializedDevice = device;
    let initializationUncapturedError: string | null = null;
    device.addEventListener("uncapturederror", (event: Event) => {
      const message = (event as Event & { error: { message: string } }).error.message;
      if (!gpu || gpu.device !== device) {
        initializationUncapturedError = message;
        return;
      }
      if (gpu.lost) return;
      console.error("Uncaptured WebGPU error:", message);
      gpu.lost = true;
      closePendingFrames();
      post({ type: "contextLost" });
    });
    const context = message.canvas.getContext("webgpu");
    if (!context) {
      throw new Error("webgpu context unavailable");
    }
    initializedContext = context;
    const format = nav.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const vsModule = device.createShaderModule({ code: VS_SRC });
    const fsExternal = device.createShaderModule({ code: FS_EXTERNAL_SRC });
    const fsPlain = device.createShaderModule({ code: FS_PLAIN_SRC });
    const vertex = { module: vsModule, entryPoint: "vs", buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" as GPUVertexFormat }] }] };
    const blendSrcAlpha: GPUBlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    const blendPremult: GPUBlendState = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    // auto layout：三管线共享同一 group(0) 形状（sampler + 纹理 + 3 uniform），
    // external 管线 binding(1) 是 texture_external 类型。
    const pipelinePlain = device.createRenderPipeline({
      layout: "auto",
      vertex,
      fragment: { module: fsPlain, entryPoint: "fs", targets: [{ format, blend: blendSrcAlpha }] },
      primitive: { topology: "triangle-strip" },
    });
    const pipelineExternal = device.createRenderPipeline({
      layout: "auto",
      vertex,
      fragment: { module: fsExternal, entryPoint: "fs", targets: [{ format, blend: blendSrcAlpha }] },
      primitive: { topology: "triangle-strip" },
    });
    const pipelineCaption = device.createRenderPipeline({
      layout: "auto",
      vertex,
      fragment: { module: fsPlain, entryPoint: "fs", targets: [{ format, blend: blendPremult }] },
      primitive: { topology: "triangle-strip" },
    });
    const quad = device.createBuffer({ size: QUAD.byteLength, usage: BUF_USAGE_VERTEX, mappedAtCreation: true });
    new Float32Array(quad.getMappedRange()).set(QUAD);
    quad.unmap();
    gpu = {
      canvas: message.canvas,
      device,
      context,
      format,
      pipelinePlain,
      pipelineExternal,
      pipelineCaption,
      sampler: device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" }),
      quad,
      ring: new Map(),
      shadow: new Map(),
      image: new Map(),
      geometry: new Map(),
      inputGenerations: new Map(),
      texSwap: new Map(),
      blurTargets: new Map(),
      captionCanvas: null,
      captionCtx: null,
      captionTex: null,
      captionCacheKey: "",
      captionStyles: message.captionStyles,
      captionOverrideStyles: (message.captionOverrideStyles ?? {}) as Record<string, Record<string, unknown>>,
      captionFontLoaded: "",
      captionFontFamilies: new Set<string>(),
      canvasWidth: message.canvasWidth,
      canvasHeight: message.canvasHeight,
      backing: { width: message.canvasWidth, height: message.canvasHeight },
      fit: { x: 0, y: 0, scale: 1 },
      targetOverride: null,
      ringDepth: message.ringDepth,
      uploadMode: message.forceCopyTo ? "extFail" : "external",
      pendingFrames: new Map(),
      uniformChunks: [],
      uniformChunkIndex: 0,
      textureBytes: 0,
      framesIn: 0,
      framesClosed: 0,
      uploadsOk: 0,
      uploadsErr: 0,
      closedOnErr: 0,
      lost: false,
    };
    message.canvas.width = Math.max(2, message.canvasWidth);
    message.canvas.height = Math.max(2, message.canvasHeight);
    for (const input of message.inputs) {
      gpu.texSwap.set(input.inputId, input.texSwap === true);
      gpu.geometry.set(input.inputId, { width: input.width, height: input.height });
      gpu.inputGenerations.set(input.inputId, 1);
      gpu.ring.set(input.inputId, Array.from({ length: message.ringDepth }, () => makeTex(device, input.width, input.height)));
      gpu.textureBytes += textureBytesOf(input.width, input.height, message.ringDepth, false);
    }
    if (initializationUncapturedError) throw new Error(initializationUncapturedError);
    device.lost.then(() => {
      if (!gpu || gpu.lost) return;
      gpu.lost = true;
      closePendingFrames();
      post({ type: "contextLost" });
    });
    const info = adapter.info ?? ({} as GPUAdapterInfo);
    const adapterName = [info.vendor, info.architecture, info.device].filter(Boolean).join(" ").trim();
    post({ type: "ready", adapter: adapterName || "webgpu", vendor: info.vendor || "webgpu" });
  } catch (error) {
    if (gpu?.device === initializedDevice) {
      disposeGpu();
      gpu = null;
    } else {
      initializedContext?.unconfigure();
      initializedDevice?.destroy();
    }
    post({ type: "initError", message: error instanceof Error ? error.message : String(error) });
  }
}

/** Store external frames by ring slot; each compose imports and consumes them in one task. */
function handleUploadFrame(message: Extract<WorkerRequest, { type: "upload" | "uploadShadow" }>, target: RingSlot | null): void {
  const frame = message.frame;
  gpu!.framesIn += 1;
  const start = performance.now();
  const isMain = message.type === "upload";
  let retainedKey: string | null = null;
  if (gpu!.lost) {
    closeFrame(frame);
    gpu!.closedOnErr += 1;
    gpu!.uploadsErr += 1;
    post({ type: "uploadError", seq: message.seq, message: "WebGPU device lost", residency: residencySnapshot() });
    return;
  }
  try {
    if (gpu!.uploadMode === "external") {
      const shadow = !isMain;
      const slot = isMain ? (message as Extract<WorkerRequest, { type: "upload" }>).slot : null;
      retainedKey = pendingFrameKey(message.inputId, slot, shadow);
      const previous = gpu!.pendingFrames.get(retainedKey);
      if (previous) closeFrame(previous.frame);
      gpu!.pendingFrames.set(retainedKey, { inputId: message.inputId, slot, shadow, frame });
      gpu!.uploadsOk += 1;
      post({
        type: isMain ? "uploaded" : "uploadedShadow",
        seq: message.seq,
        ms: performance.now() - start,
        copyToMs: 0,
        texMs: 0,
        residency: residencySnapshot(),
      });
      return;
    }
    if (!target) throw new Error("no slot for upload");
    gpu!.device.queue.copyExternalImageToTexture(
      { source: frame, flipY: true, premultipliedAlpha: false },
      { texture: target.tex },
      [frame.displayWidth, frame.displayHeight],
    );
    closeFrame(frame);
    gpu!.uploadsOk += 1;
    post({
      type: isMain ? "uploaded" : "uploadedShadow",
      seq: message.seq,
      ms: performance.now() - start,
      copyToMs: 0,
      texMs: Math.round((performance.now() - start) * 1000) / 1000,
      residency: residencySnapshot(),
    });
  } catch (error) {
    if (retainedKey) gpu!.pendingFrames.delete(retainedKey);
    closeFrame(frame);
    gpu!.closedOnErr += 1;
    gpu!.uploadsErr += 1;
    post({ type: "uploadError", seq: message.seq, message: error instanceof Error ? error.message : String(error), residency: residencySnapshot() });
  }
}

function handleRegisterInput(message: Extract<WorkerRequest, { type: "registerInput" }>): void {
  releaseInputTextures(message.inputId, message.generation - 1);
  gpu!.inputGenerations.set(message.inputId, message.generation);
  gpu!.geometry.set(message.inputId, { width: message.geometry.width, height: message.geometry.height });
  if (message.texSwap !== undefined) gpu!.texSwap.set(message.inputId, message.texSwap === true);
  gpu!.ring.set(message.inputId, Array.from({ length: message.ringDepth }, () => makeTex(gpu!.device, message.geometry.width, message.geometry.height)));
  if (message.shadow) shadowOf(message.inputId);
  gpu!.textureBytes += textureBytesOf(message.geometry.width, message.geometry.height, message.ringDepth, message.shadow);
  post({ type: "inputRegistered", seq: message.seq, textureBytes: gpu!.textureBytes });
}

function handleReleaseInput(message: Extract<WorkerRequest, { type: "releaseInput" }>): void {
  releaseInputTextures(message.inputId, message.generation);
  post({ type: "inputReleased", seq: message.seq, textureBytes: gpu!.textureBytes });
}

function releaseInputTextures(inputId: string, generation: number): boolean {
  const current = gpu!.inputGenerations.get(inputId);
  if (current !== undefined && generation !== current) return false;
  const entry = gpu!.ring.get(inputId);
  const hasPendingFrame = [...gpu!.pendingFrames.values()].some(pending => pending.inputId === inputId);
  if (!entry && !gpu!.shadow.has(inputId) && !gpu!.image.has(inputId) && !hasPendingFrame) return false;
  closePendingFrames(inputId);
  const geometry = gpu!.geometry.get(inputId) ?? { width: 16, height: 9 };
  const shadow = gpu!.shadow.has(inputId);
  for (const slot of entry ?? []) slot.tex.destroy();
  gpu!.ring.delete(inputId);
  const sh = gpu!.shadow.get(inputId);
  if (sh) { sh.tex.destroy(); gpu!.shadow.delete(inputId); }
  const img = gpu!.image.get(inputId);
  if (img) { img.destroy(); gpu!.image.delete(inputId); gpu!.textureBytes -= Math.round(geometry.width * geometry.height * 4); }
  gpu!.geometry.delete(inputId);
  gpu!.inputGenerations.delete(inputId);
  gpu!.textureBytes -= textureBytesOf(geometry.width, geometry.height, entry?.length ?? 0, shadow);
  return true;
}

/** uploadPlanes（F1 平面载荷，ffmpeg 慢路径专用）：WebGPU 无 R8/RG8 平面直采
 *  管线——CPU 侧 YUV→RGB 打包后 writeTexture。该路径本身在慢路径白名单里，
 *  不是热路径优化对象；与 uploadToTextures 的 I420/NV12 分支同式的语义以
 *  BT.709 limited→full 展开保持一致。 */
function uploadPlanes(
  yBytes: ArrayBuffer, uvBytes: ArrayBuffer,
  width: number, height: number, strideY: number, strideUv: number,
  target: RingSlot,
): void {
  const device = gpu!.device;
  const y = new Uint8Array(yBytes);
  const uv = new Uint8Array(uvBytes);
  const rgba = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const yv = y[row * strideY + col]!;
      const uvRow = row >> 1;
      const uvCol = col >> 1;
      const cb = uv[uvRow * strideUv + uvCol * 2]!;
      const cr = uv[uvRow * strideUv + uvCol * 2 + 1]!;
      const yy = (yv - 16) / 219;
      const uu = (cb - 128) / 224;
      const vv = (cr - 128) / 224;
      const r = yy + 1.5748 * vv;
      const g = yy - 0.1873 * uu - 0.4681 * vv;
      const b = yy + 1.8556 * uu;
      const idx = (row * width + col) * 4;
      rgba[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      rgba[idx + 3] = 255;
    }
  }
  // writeTexture 行对齐要求 256B：宽行 RGBA（width*4）非 256 倍数时分块写。
  // 首版实现：逐行 writeTexture（慢但正确；ffmpeg 路径本身低频）。
  for (let row = 0; row < height; row++) {
    device.queue.writeTexture(
      { texture: target.tex, origin: [0, row, 0] },
      rgba.subarray(row * width * 4, (row + 1) * width * 4),
      { bytesPerRow: width * 4, rowsPerImage: 1 },
      [width, 1],
    );
  }
}

self.addEventListener("message", async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  try {
    if (message.type === "init") { await handleInit(message); return; }
    if (message.type === "dispose") { disposeGpu(); gpu = null; (self as unknown as { close?: () => void }).close?.(); return; }
    if (!gpu) return;
    if (message.type === "registerInput") { handleRegisterInput(message); return; }
    if (message.type === "releaseInput") { handleReleaseInput(message); return; }
    if (message.type === "upload") {
      if (!gpu.inputGenerations.has(message.inputId)) {
        message.frame.close();
        gpu.framesIn += 1; gpu.framesClosed += 1; gpu.closedOnErr += 1; gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: "input generation stale", residency: residencySnapshot() });
        return;
      }
      handleUploadFrame(message, ringSlotOf(message.inputId, message.slot));
      return;
    }
    if (message.type === "uploadShadow") {
      if (!gpu.inputGenerations.has(message.inputId)) {
        message.frame.close();
        gpu.framesIn += 1; gpu.framesClosed += 1; gpu.closedOnErr += 1; gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: "input generation stale", residency: residencySnapshot() });
        return;
      }
      handleUploadFrame(message, shadowOf(message.inputId));
      return;
    }
    if (message.type === "uploadPlanes") {
      if (!gpu.inputGenerations.has(message.inputId)) {
        gpu.framesIn += 1; gpu.framesClosed += 1; gpu.closedOnErr += 1; gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: "input generation stale", residency: residencySnapshot() });
        return;
      }
      const slot = ringSlotOf(message.inputId, message.slot)!;
      const start = performance.now();
      gpu.framesIn += 1;
      try {
        if (gpu.uploadMode === "external") switchToCopyMode();
        uploadPlanes(message.y, message.uv, message.width, message.height, message.strideY, message.strideUv, slot);
        gpu.framesClosed += 1; gpu.uploadsOk += 1;
        post({ type: "uploaded", seq: message.seq, ms: performance.now() - start, copyToMs: 0, texMs: 0, residency: residencySnapshot() });
      } catch (error) {
        gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: error instanceof Error ? error.message : String(error), residency: residencySnapshot() });
      }
      return;
    }
    if (message.type === "uploadShadowPlanes") {
      if (!gpu.inputGenerations.has(message.inputId)) {
        gpu.framesIn += 1; gpu.framesClosed += 1; gpu.closedOnErr += 1; gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: "input generation stale", residency: residencySnapshot() });
        return;
      }
      const target = shadowOf(message.inputId);
      const start = performance.now();
      gpu.framesIn += 1;
      try {
        if (gpu.uploadMode === "external") switchToCopyMode();
        uploadPlanes(message.y, message.uv, message.width, message.height, message.strideY, message.strideUv, target);
        gpu.framesClosed += 1; gpu.uploadsOk += 1;
        post({ type: "uploadedShadow", seq: message.seq, ms: performance.now() - start, residency: residencySnapshot() });
      } catch (error) {
        gpu.uploadsErr += 1;
        post({ type: "uploadError", seq: message.seq, message: error instanceof Error ? error.message : String(error), residency: residencySnapshot() });
      }
      return;
    }
    if (message.type === "uploadImage") {
      const bmp = message.bitmap;
      let tex: GPUTexture | null = gpu.image.get(message.inputId) ?? null;
      if (tex && (tex.width !== bmp.width || tex.height !== bmp.height)) {
        tex.destroy();
        gpu.textureBytes -= tex.width * tex.height * 4;
        tex = null;
      }
      if (!tex) {
        tex = gpu.device.createTexture({
          size: [bmp.width, bmp.height],
          format: "rgba8unorm",
          usage: TEX_USAGE_BINDING_COPY,
        });
        gpu.image.set(message.inputId, tex);
        gpu.textureBytes += bmp.width * bmp.height * 4;
      }
      gpu.device.queue.copyExternalImageToTexture({ source: bmp, flipY: true, premultipliedAlpha: false }, { texture: tex }, [bmp.width, bmp.height]);
      bmp.close();
      return;
    }
    if (message.type === "compose") {
      executeCompose(message.payload);
      if (message.seq !== undefined) post({ type: "submitted", seq: message.seq });
      return;
    }
    if (message.type === "resize") {
      gpu.backing = { width: Math.max(2, message.backingWidth), height: Math.max(2, message.backingHeight) };
      gpu.fit = { x: message.fitX, y: message.fitY, scale: message.fitScale };
      gpu.canvas.width = gpu.backing.width;
      gpu.canvas.height = gpu.backing.height;
      return;
    }
    if (message.type === "font") {
      const face = new FontFace(message.family, message.buffer);
      void face.load().then(() => {
        const fontSet = (self as unknown as { fonts?: FontFaceSet }).fonts;
        fontSet?.add(face);
        gpu!.captionFontFamilies.add(message.family);
        if (!gpu!.captionFontLoaded) gpu!.captionFontLoaded = message.family;
        gpu!.captionCacheKey = "";
      }, () => undefined);
      return;
    }
    if (message.type === "readback") {
      // 探针取证路径默认走 WebGL 会话（VITE_AIVS_GPU 不开零影响）；
      // WebGPU readback 需 COPY_SRC buffer + mapAsync，首版不实现，
      // 显式报错可见化而非静默黑图。
      post({ type: "initError", seq: message.seq, message: "webgpu readback not supported in probe path" });
      return;
    }
    if (message.type === "residencyQuery") { post({ type: "residency", seq: message.seq, residency: residencySnapshot() }); return; }
  } catch (error) {
    post({ type: "initError", message: error instanceof Error ? error.message : String(error) });
  }
});
