/** Owns the decoded frames staged by PTS for later sequential requests. */
export class FrameHoldPool {
  readonly readyByPts = new Map<number, VideoFrame>();

  put(frame: VideoFrame): VideoFrame | undefined {
    const previous = this.readyByPts.get(frame.timestamp);
    this.readyByPts.set(frame.timestamp, frame);
    return previous;
  }

  take(ptsUs: number): VideoFrame | null {
    const exact = this.readyByPts.get(ptsUs);
    if (exact) { this.readyByPts.delete(ptsUs); return exact; }
    for (const [pts, frame] of this.readyByPts) {
      if (Math.abs(pts - ptsUs) <= 1_000) {
        this.readyByPts.delete(pts);
        return frame;
      }
    }
    return null;
  }

  remove(ptsUs: number): VideoFrame | undefined {
    const frame = this.readyByPts.get(ptsUs);
    this.readyByPts.delete(ptsUs);
    return frame;
  }

  clear(close: (frame: VideoFrame) => void): void {
    for (const frame of this.readyByPts.values()) close(frame);
    this.readyByPts.clear();
  }
}
