/**
 * トレース処理を Web Worker で実行するクライアント。
 * 新しい要求が来たら実行中の処理は中断 (Worker を作り直す)。
 * Worker が使えない環境ではメインスレッドで実行する。
 */
import type { TraceOptions } from './options';
import type { TraceResult } from './pipeline';
import type { TraceRequest, TraceResponse } from './protocol';

export class TraceCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

interface Pending {
  id: number;
  resolve: (r: TraceResult) => void;
  reject: (e: unknown) => void;
  onProgress?: (p: number, stage: string) => void;
}

let worker: Worker | null = null;
let workerBroken = false;
let pending: Pending | null = null;
let seq = 0;

function createWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<TraceResponse>) => {
      const msg = e.data;
      if (!pending || msg.id !== pending.id) return;
      if (msg.type === 'progress') pending.onProgress?.(msg.progress, msg.stage);
      else if (msg.type === 'result') {
        const p = pending;
        pending = null;
        p.resolve(msg.result);
      } else {
        const p = pending;
        pending = null;
        p.reject(new Error(msg.message));
      }
    };
    w.onerror = (e) => {
      // Worker 自体が読み込めない (CSP など) → 以降はメインスレッドで実行
      e.preventDefault();
      workerBroken = true;
      worker?.terminate();
      worker = null;
      const p = pending;
      pending = null;
      if (p) runOnMainThread(p, lastRequest!);
    };
    return w;
  } catch {
    workerBroken = true;
    return null;
  }
}

let lastRequest: TraceRequest | null = null;

async function runOnMainThread(p: Pending, req: TraceRequest) {
  pending = p;
  // UI を更新させてから重い処理を開始
  await new Promise((r) => setTimeout(r, 30));
  if (pending !== p) return;
  try {
    const { traceToSvg } = await import('./pipeline');
    const result = traceToSvg(
      { data: new Uint8ClampedArray(req.buffer), width: req.width, height: req.height },
      req.options,
      { outWidth: req.outWidth, outHeight: req.outHeight, onProgress: p.onProgress },
    );
    if (pending === p) {
      pending = null;
      p.resolve(result);
    }
  } catch (e) {
    if (pending === p) {
      pending = null;
      p.reject(e);
    }
  }
}

export function traceImage(
  image: ImageData,
  options: TraceOptions,
  out: { width: number; height: number },
  onProgress?: (p: number, stage: string) => void,
): Promise<TraceResult> {
  // 実行中の処理を中断
  if (pending) {
    pending.reject(new TraceCancelled());
    pending = null;
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }
  const id = ++seq;
  // ImageData のバッファは転送するのでコピーを渡す
  const buffer = image.data.slice().buffer;
  const req: TraceRequest = {
    id,
    buffer,
    width: image.width,
    height: image.height,
    outWidth: out.width,
    outHeight: out.height,
    options,
  };
  lastRequest = { ...req, buffer: buffer.slice(0) };
  return new Promise<TraceResult>((resolve, reject) => {
    const p: Pending = { id, resolve, reject, onProgress };
    if (!worker) worker = createWorker();
    if (!worker) {
      runOnMainThread(p, req);
      return;
    }
    pending = p;
    worker.postMessage(req, [buffer]);
  });
}

export function cancelTrace() {
  if (pending) {
    pending.reject(new TraceCancelled());
    pending = null;
  }
  if (worker) {
    worker.terminate();
    worker = null;
  }
}
