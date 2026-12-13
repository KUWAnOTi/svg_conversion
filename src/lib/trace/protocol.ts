import type { TraceOptions } from './options';
import type { TraceResult } from './pipeline';

export interface TraceRequest {
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  outWidth: number;
  outHeight: number;
  options: TraceOptions;
}

export type TraceResponse =
  | { id: number; type: 'progress'; progress: number; stage: string }
  | { id: number; type: 'result'; result: TraceResult }
  | { id: number; type: 'error'; message: string };
