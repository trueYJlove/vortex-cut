/** Global preview playback rate, kept with the wall-clock/frame anchor it governs. */
export class PlaybackClock {
  private rate = 1;
  private anchorWall = 0;
  private anchorFrame = 0;

  get playRate(): number { return this.rate; }
  get frameAnchor(): number { return this.anchorFrame; }
  get wallAnchor(): number { return this.anchorWall; }

  /** Compatibility setters for session diagnostics and deterministic tests. */
  setStoredRate(rate: number): void { this.rate = clampPlayRate(rate); }
  setFrameAnchor(frame: number): void { this.anchorFrame = frame; }
  setWallAnchor(wall: number): void { this.anchorWall = wall; }

  setRate(rate: number, playing: boolean, currentFrame: number, now: number): boolean {
    const next = clampPlayRate(rate);
    if (next === this.rate) return false;
    if (playing) this.reanchor(currentFrame, now);
    this.rate = next;
    return true;
  }

  start(frame: number, now: number): void { this.reanchor(frame, now); }

  reanchor(frame: number, now: number): void {
    this.anchorFrame = frame;
    this.anchorWall = now;
  }

  targetFrame(now: number, fps: number): number {
    return playTickTarget(this.anchorFrame, now - this.anchorWall, fps, this.rate);
  }

  targetTimeUs(now: number, fps: number): number {
    return playAudioTargetUs(this.anchorFrame, now - this.anchorWall, fps, this.rate);
  }
}

/** Global playback rate is clamped to [0.25, 4]; non-finite values fall back to 1. */
export function clampPlayRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(4, Math.max(0.25, rate));
}

/** Pure frame target for an anchored playback clock. */
export function playTickTarget(anchorFrame: number, wallDeltaMs: number, fps: number, playRate: number): number {
  const frameDur = 1000 / (fps * playRate);
  return Math.floor(anchorFrame + wallDeltaMs / frameDur);
}

/** Pure audio target in timeline microseconds for an anchored playback clock. */
export function playAudioTargetUs(anchorFrame: number, wallDeltaMs: number, fps: number, playRate: number): number {
  return Math.round(anchorFrame * (1e6 / fps) + wallDeltaMs * playRate * 1000);
}
