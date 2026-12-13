/**
 * トレース前後の画像処理フィルタ。DOM 非依存。
 */
import { TRANSPARENT } from './quantize';

/** エッジを保持するぼかし (ボックスブラー ×2 + 差が大きい画素は元の値を保持) */
export function selectiveBlur(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  delta = 64,
): Uint8ClampedArray {
  const r = Math.max(1, Math.round(radius));
  let src = new Float32Array(data);
  let tmp = new Float32Array(data.length);
  for (let pass = 0; pass < 2; pass++) {
    boxBlurH(src, tmp, width, height, r);
    boxBlurV(tmp, src, width, height, r);
  }
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const d =
      Math.abs(src[i] - data[i]) + Math.abs(src[i + 1] - data[i + 1]) + Math.abs(src[i + 2] - data[i + 2]);
    if (d > delta) {
      out[i] = data[i];
      out[i + 1] = data[i + 1];
      out[i + 2] = data[i + 2];
    } else {
      out[i] = src[i];
      out[i + 1] = src[i + 1];
      out[i + 2] = src[i + 2];
    }
    out[i + 3] = data[i + 3];
  }
  return out;
}

function boxBlurH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[row + Math.min(w - 1, Math.max(0, k)) * 4 + c];
      for (let x = 0; x < w; x++) {
        dst[row + x * 4 + c] = acc / span;
        const add = Math.min(w - 1, x + r + 1);
        const sub = Math.max(0, x - r);
        acc += src[row + add * 4 + c] - src[row + sub * 4 + c];
      }
    }
  }
}

function boxBlurV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number) {
  const span = r * 2 + 1;
  const stride = w * 4;
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      const col = x * 4 + c;
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += src[Math.min(h - 1, Math.max(0, k)) * stride + col];
      for (let y = 0; y < h; y++) {
        dst[y * stride + col] = acc / span;
        const add = Math.min(h - 1, y + r + 1);
        const sub = Math.max(0, y - r);
        acc += src[add * stride + col] - src[sub * stride + col];
      }
    }
  }
}

/**
 * 多数決フィルタ: 3×3 近傍で最も多いラベルが現在のラベルより多ければ置き換える。
 * ギザギザや孤立したピクセルを整える。
 */
export function majorityFilter(labels: Uint8Array, width: number, height: number, iterations: number): Uint8Array {
  let src = labels;
  const nb = new Uint8Array(9);
  for (let it = 0; it < iterations; it++) {
    const dst = new Uint8Array(src.length);
    let changed = 0;
    for (let y = 0; y < height; y++) {
      const y0 = y > 0 ? y - 1 : 0;
      const y2 = y < height - 1 ? y + 1 : height - 1;
      for (let x = 0; x < width; x++) {
        const x0 = x > 0 ? x - 1 : 0;
        const x2 = x < width - 1 ? x + 1 : width - 1;
        const cur = src[y * width + x];
        nb[0] = src[y0 * width + x0];
        nb[1] = src[y0 * width + x];
        nb[2] = src[y0 * width + x2];
        nb[3] = src[y * width + x0];
        nb[4] = cur;
        nb[5] = src[y * width + x2];
        nb[6] = src[y2 * width + x0];
        nb[7] = src[y2 * width + x];
        nb[8] = src[y2 * width + x2];
        let curCount = 0;
        for (let i = 0; i < 9; i++) if (nb[i] === cur) curCount++;
        let best = cur, bestCount = curCount;
        if (curCount < 5) {
          for (let i = 0; i < 9; i++) {
            const v = nb[i];
            if (v === cur || v === best) continue;
            let c = 0;
            for (let j = 0; j < 9; j++) if (nb[j] === v) c++;
            if (c > bestCount) {
              bestCount = c;
              best = v;
            }
          }
        }
        dst[y * width + x] = best;
        if (best !== cur) changed++;
      }
    }
    src = dst;
    if (changed === 0) break;
  }
  return src;
}

/**
 * 面積が minArea 未満の同色の塊 (4近傍連結) を、接している最も多い色に統合する。
 */
export function removeSpeckles(labels: Uint8Array, width: number, height: number, minArea: number): void {
  if (minArea <= 1) return;
  const n = width * height;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const neighborCount = new Uint32Array(256);
  const touched: number[] = [];

  for (let start = 0; start < n; start++) {
    if (visited[start]) continue;
    const label = labels[start];
    let head = 0, tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0) visit(p - 1);
      if (x < width - 1) visit(p + 1);
      if (y > 0) visit(p - width);
      if (y < height - 1) visit(p + width);
    }
    if (tail >= minArea) continue;

    // 周囲の色を数える
    for (let i = 0; i < tail; i++) {
      const p = queue[i];
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0) countNb(p - 1);
      if (x < width - 1) countNb(p + 1);
      if (y > 0) countNb(p - width);
      if (y < height - 1) countNb(p + width);
    }
    let best = -1, bestCount = 0;
    for (const t of touched) {
      if (neighborCount[t] > bestCount) {
        bestCount = neighborCount[t];
        best = t;
      }
      neighborCount[t] = 0;
    }
    touched.length = 0;
    if (best >= 0) for (let i = 0; i < tail; i++) labels[queue[i]] = best;

    function visit(q: number) {
      if (!visited[q] && labels[q] === label) {
        visited[q] = 1;
        queue[tail++] = q;
      }
    }
    function countNb(q: number) {
      const v = labels[q];
      if (v === label) return;
      if (neighborCount[v] === 0) touched.push(v);
      neighborCount[v]++;
    }
  }
}

/** 画像の外周で最も多いラベル (外周の 25% 以上を占める場合のみ) */
export function detectBackground(labels: Uint8Array, width: number, height: number): number {
  const counts = new Uint32Array(256);
  let total = 0;
  const add = (p: number) => {
    const v = labels[p];
    if (v === TRANSPARENT) return;
    counts[v]++;
    total++;
  };
  for (let x = 0; x < width; x++) {
    add(x);
    if (height > 1) add((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    add(y * width);
    if (width > 1) add(y * width + width - 1);
  }
  let best = -1, bestCount = 0;
  for (let v = 0; v < 255; v++) {
    if (counts[v] > bestCount) {
      bestCount = counts[v];
      best = v;
    }
  }
  return total > 0 && bestCount / total >= 0.25 ? best : -1;
}

/**
 * 背景色を透明にする。
 * connected: 外周からつながっている部分のみ / all: 同じ色をすべて
 */
export function clearBackground(
  labels: Uint8Array,
  width: number,
  height: number,
  mode: 'connected' | 'all',
): number {
  const bg = detectBackground(labels, width, height);
  if (bg < 0) return -1;
  const n = width * height;
  if (mode === 'all') {
    for (let p = 0; p < n; p++) if (labels[p] === bg) labels[p] = TRANSPARENT;
    return bg;
  }
  const queue = new Int32Array(n);
  let tail = 0;
  const push = (p: number) => {
    if (labels[p] === bg) {
      labels[p] = TRANSPARENT;
      queue[tail++] = p;
    }
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  let head = 0;
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) push(p - 1);
    if (x < width - 1) push(p + 1);
    if (y > 0) push(p - width);
    if (y < height - 1) push(p + width);
  }
  return bg;
}
