interface BufferingMonitorOptions {
  isDisposed: () => boolean;
  getHandler: () => ((buffering: boolean) => void) | null;
  getFrameCount: () => number;
  getLatestTarget: () => number;
  targetIsBuffering: (target: number) => boolean;
  hasExternalUploadInFlight: () => boolean;
  noticeDelayMs?: number;
  samplePeriodMs?: number;
}

/** Owns the delayed buffering edge and its upload-backed idle sampling timer. */
export class BufferingMonitor {
  private readonly noticeDelayMs: number;
  private readonly samplePeriodMs: number;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private sampleTimer: ReturnType<typeof setInterval> | null = null;
  private bufferingShown = false;
  private bufferingFrame = -1;
  private uploadDepth = 0;

  constructor(private readonly options: BufferingMonitorOptions) {
    this.noticeDelayMs = options.noticeDelayMs ?? 300;
    this.samplePeriodMs = options.samplePeriodMs ?? 120;
  }

  observe(target: number): void {
    const handler = this.options.getHandler();
    if (!handler) {
      this.clearNoticeTimer();
      this.bufferingShown = false;
      this.bufferingFrame = -1;
      return;
    }
    if (this.noticeTimer || this.bufferingShown) {
      if (this.options.targetIsBuffering(this.bufferingFrame)) return;
      this.clearNoticeTimer();
      this.bufferingFrame = -1;
      if (this.bufferingShown) {
        this.bufferingShown = false;
        handler(false);
      }
      return;
    }
    if (!this.options.targetIsBuffering(target)) return;
    this.bufferingFrame = Math.max(0, Math.min(target, this.options.getFrameCount() - 1));
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      if (this.options.isDisposed() || this.bufferingShown) return;
      this.bufferingShown = true;
      this.options.getHandler()?.(true);
    }, this.noticeDelayMs);
  }

  beginUpload(): void {
    this.uploadDepth += 1;
    this.startSampleTimer();
  }

  endUploadWhenSettled<T>(run: Promise<T>): Promise<T> {
    return run.finally(() => { this.uploadDepth = Math.max(0, this.uploadDepth - 1); });
  }

  dispose(): void {
    this.stopSampleTimer();
    this.clearNoticeTimer();
    this.bufferingShown = false;
    this.bufferingFrame = -1;
    this.uploadDepth = 0;
  }

  private startSampleTimer(): void {
    if (this.sampleTimer || this.options.isDisposed() || !this.options.getHandler()) return;
    this.sampleTimer = setInterval(() => {
      if (this.options.isDisposed()) { this.stopSampleTimer(); return; }
      this.observe(this.options.getLatestTarget());
      if (this.uploadDepth === 0 && !this.options.hasExternalUploadInFlight()) this.stopSampleTimer();
    }, this.samplePeriodMs);
  }

  private stopSampleTimer(): void {
    if (!this.sampleTimer) return;
    clearInterval(this.sampleTimer);
    this.sampleTimer = null;
  }

  private clearNoticeTimer(): void {
    if (!this.noticeTimer) return;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
  }
}
