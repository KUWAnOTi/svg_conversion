/// <reference lib="webworker" />
import { traceToSvg } from './pipeline';
import type { TraceRequest, TraceResponse } from './protocol';

const post = (msg: TraceResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg);

self.onmessage = (e: MessageEvent<TraceRequest>) => {
  const { id, buffer, width, height, options, outWidth, outHeight } = e.data;
  let last = -1;
  try {
    const result = traceToSvg({ data: new Uint8ClampedArray(buffer), width, height }, options, {
      outWidth,
      outHeight,
      onProgress: (progress, stage) => {
        if (progress - last >= 0.02 || progress === 1) {
          last = progress;
          post({ id, type: 'progress', progress, stage });
        }
      },
    });
    post({ id, type: 'result', result });
  } catch (err) {
    post({ id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
