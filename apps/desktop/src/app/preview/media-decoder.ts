/**
 * MediaDecoder 双后端抽象（MEDIA_DECODER_HEVC_PLANNING_GATE §2.1）。
 *
 * 合成器只认 decode(frameN) → DecodedFrame，不关心后端。VideoFrame 只在
 * webcodecs 分支出现；ffmpeg 分支走 plane_payload（CPU 平面，非 GPU 句柄）。
 * 两分支均以 release() 收口生命周期——禁止用「是否拿到 VideoFrame」隐式
 * 决定是否 close()。
 */
import type { DecodeBackendId, WebCodecsDecodeMode } from "@aivideo/contracts";
import type { DecodeFrameInfo, DecodeResidencyInfo, DecodeTimingSample } from "./decode-worker.js";

export interface VideoFrameDecodedFrame {
  kind: "video_frame";
  frame: VideoFrame;
  timestampUs: number;
  frameN: number;
  /** 上传完成后释放（= frame.close()）。B13-R closed 计数依赖该契约。 */
  release(): void;
}

export interface PlanePayloadDecodedFrame {
  kind: "plane_payload";
  timestampUs: number;
  frameN: number;
  width: number;
  height: number;
  /** NV12（y+uv）或 I420（y+u+v）；transfer 语义与 VideoFrame 零拷贝路径对齐 */
  planes: { y: Uint8Array; uv?: Uint8Array; u?: Uint8Array; v?: Uint8Array };
  /** 行距（缺省 = width，紧致排布）；uv 行距 NV12 下同 width */
  strideY?: number;
  strideUv?: number;
  /** 缺省 BT.709，与冻结方案一致 */
  colorSpace?: "bt709";
  /** 上传完成后释放（detach 平面缓冲；与 video_frame 分支语义对齐）。 */
  release(): void;
}

export type DecodedFrame = VideoFrameDecodedFrame | PlanePayloadDecodedFrame;

export interface MediaDecoder {
  readonly backend: DecodeBackendId;
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  /** 实际解码模式（诊断呈现用，不参与后端决策）；对齐现 worker 值。 */
  readonly hardware: WebCodecsDecodeMode | null;
  /** P203：素材是否为 HDR（demux 由 colr 盒判定；ffmpeg 后端可为 undefined）。
   *  客户端据此在「环境解不了 HDR」时提示用户，而不是静默堵死。 */
  readonly hdr?: boolean;
  /** 诊断：最近一次解码回执（webcodecs 路径有值；ffmpeg 路径可为 null）。 */
  readonly lastFrameInfo?: DecodeFrameInfo | null;
  /** P33 分段计时样本（VITE_AIVS_DECODE_TIMING=1 时填充；ffmpeg 后端无）。
   *  会话侧 metrics().decode_seg 聚合消费。 */
  readonly timingSamples?: DecodeTimingSample[];
  /**
   * 随机访问：frameN 为合成时间轴帧号。
   * 取样定位 PTS 最近邻 ±33_334μs；输出匹配半帧 ±16_667μs（见 decode-worker.worker.ts）。
   */
  decode(frameN: number, fps: number, signal?: AbortSignal): Promise<DecodedFrame>;
  residency(): Promise<DecodeResidencyInfo | null>;
  dispose(): void;
}

export interface MediaDecoderFactoryInput {
  /** aivideo:// 票据 */
  mediaUrl: string;
  /** 规范化 codec（avc/hevc/av1）或 RFC codec string（工厂内部规范化） */
  codec: string;
  width: number;
  height: number;
  forceSwDecode?: boolean;
  cacheCapBytes?: number;
  refreshTicket?: () => Promise<string>;
  /** H3 后端 B：窗口帧解码（Main→Core；响应为 AIV1 紧凑二进制）。 */
  decodeFrames?: (input: { frameNumbers: number[]; fps: number }) => Promise<ArrayBuffer>;
  /** 强制首选后端（超时/失败后降级重试用；缺省按能力表）。 */
  preferBackend?: DecodeBackendId;
}

export interface MediaDecoderFactory {
  /** 能力表决策后调用；失败可 fallback 到次选后端。 */
  create(input: MediaDecoderFactoryInput, signal?: AbortSignal): Promise<MediaDecoder>;
  /** 运行时确定性坏帧（如 DECODE_FRAME_FORMAT_NULL）回写：仅隔离降级非基线详细 codec string。 */
  markCodecUnsupported?(codec: string): void;
}
