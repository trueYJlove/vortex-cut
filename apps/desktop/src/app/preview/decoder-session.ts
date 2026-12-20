/** A single decode worker's serialized request state. */
export interface DecodeRequest {
  id: number;
  frameN: number;
  targetUs: number;
  sampleIndex: number;
  /** Selected sample PTS used to match decoder output. */
  samplePtsUs: number;
  startedMs: number;
  arrivedMs: number;
  fedMs: number;
  retried?: boolean;
  rank: number;
}

export class DecoderSession<Request extends { id: number }> {
  readonly queue: Request[] = [];
  activeRequest: Request | null = null;
}
