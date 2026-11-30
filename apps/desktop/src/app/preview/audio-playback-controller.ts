import type { Ir } from "./ir.js";
import { planGainAutomation, resolveAudioFade, type AudioFadeSpan } from "./audio-fade.js";

/** Per-clip audio state owned by a preview session. */
export interface AudioRig {
  buffer: AudioBuffer | null;
  worklet: AudioWorkletNode | null;
  workletBuffer: boolean;
  workletActive: boolean;
  workletFailed: boolean;
  source: AudioBufferSourceNode | null;
  gain: GainNode | null;
  startedAt: number;
  startOffset: number;
  speed: number;
  streaming: boolean;
  streamGeneration: number;
  streamFed: Set<number>;
  streamReleaseSample: number;
  gateKey: string;
}

/** Clip audio settings passed from the timeline editor. */
export interface SegmentAudioConfig { enabled: boolean; gainDb: number; fadeInUs?: number; fadeOutUs?: number }

export function makeAudioRig(speed: number): AudioRig {
  return {
    buffer: null, worklet: null, workletBuffer: false, workletActive: false,
    workletFailed: false, source: null, gain: null, startedAt: 0, startOffset: 0, speed,
    streaming: false, streamGeneration: 0, streamFed: new Set<number>(), streamReleaseSample: 0, gateKey: "",
  };
}

/** Owns the low-level output wiring and gain automation calculations for clip audio. */
export class AudioPlaybackController {
  static readonly GAIN_SETTLE_S = 0.02;

  static connectGain(gain: GainNode, audioCtx: AudioContext | null, masterAnalyser: AnalyserNode | null): void {
    if (masterAnalyser) gain.connect(masterAnalyser);
    else if (audioCtx) gain.connect(audioCtx.destination);
  }

  static audioFadeOf(cfg: SegmentAudioConfig, segment: Ir["segments"][number]): { span: AudioFadeSpan; durationUs: number } {
    const durationUs = Math.max(0, segment.timeline_end_us - segment.timeline_start_us);
    return { span: resolveAudioFade(cfg.fadeInUs ?? 0, cfg.fadeOutUs ?? 0, durationUs), durationUs };
  }

  static segmentPositionUs(
    rig: AudioRig,
    segment: Ir["segments"][number],
    currentTime: number,
    playRate: number,
  ): number {
    const sourceStartS = segment.source_start_us / 1_000_000;
    const segmentSpeed = (rig.speed || 1) / playRate;
    const elapsedTimelineS = (rig.startOffset - sourceStartS) / segmentSpeed
      + (currentTime - rig.startedAt) * playRate;
    return Math.max(0, elapsedTimelineS * 1_000_000);
  }

  static scheduleGain(
    rig: AudioRig,
    cfg: SegmentAudioConfig,
    segment: Ir["segments"][number],
    audioCtx: AudioContext | null,
    playRate: number,
    glide: boolean,
  ): void {
    const param = rig.gain?.gain;
    if (!param || !audioCtx) return;
    const { span, durationUs } = AudioPlaybackController.audioFadeOf(cfg, segment);
    const level = Math.pow(10, cfg.gainDb / 20);
    const key = [level, span.fadeInUs, span.fadeOutUs, durationUs, rig.startedAt, rig.startOffset, rig.speed].join("|");
    if (rig.gateKey === key) return;
    rig.gateKey = key;
    const steps = planGainAutomation({
      span, durationUs, level,
      positionUs: AudioPlaybackController.segmentPositionUs(rig, segment, audioCtx.currentTime, playRate),
      fromValue: param.value,
      settleS: glide ? AudioPlaybackController.GAIN_SETTLE_S : 0,
    });
    const now = audioCtx.currentTime;
    param.cancelScheduledValues(now);
    for (const step of steps) {
      const at = now + Math.max(0, step.atS / playRate);
      if (step.kind === "set") param.setValueAtTime(step.value, at);
      else param.linearRampToValueAtTime(step.value, at);
    }
  }
}
