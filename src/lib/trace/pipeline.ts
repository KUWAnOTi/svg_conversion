/**
 * ラスタ画像 → SVG 変換パイプライン (DOM 非依存。Worker 内で実行)
 *
 *  1. 前処理 (エッジ保持ぼかし)
 *  2. 減色 (k-means / OKLab) または 2値化 (大津の方法)
 *  3. ラベルの整形 (多数決フィルタ・小さな塊の統合・背景除去)
 *  4. 色ごとに輪郭を抽出し、直線・2次ベジェ曲線で近似 (imagetracerjs)
 *  5. SVG 文字列を生成
 */
import ImageTracer, { type TracedPath } from 'imagetracerjs';
import type { TraceOptions } from './options';
import { binarize, quantizeColors, refinePalette, resolveBlendPixels, TRANSPARENT, type RGB } from './quantize';
import { clearBackground, majorityFilter, removeSpeckles, selectiveBlur } from './filters';

export interface TraceInput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface TraceContext {
  /** 出力 SVG の幅・高さ (元画像のサイズ) */
  outWidth: number;
  outHeight: number;
  onProgress?: (progress: number, stage: string) => void;
}

export interface TraceResult {
  svg: string;
  pathCount: number;
  palette: string[];
  threshold?: number;
}

export function rgbToHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): RGB {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const v = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(v)) return [0, 0, 0];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** マスクから imagetracerjs 形式のエッジノード配列 ((h+2)×(w+2)) を作る */
export function edgeLayer(mask: Uint8Array, w: number, h: number): Int8Array[] {
  const rows: Int8Array[] = new Array(h + 2);
  for (let j = 0; j < h + 2; j++) rows[j] = new Int8Array(w + 2);
  for (let j = 1; j <= h + 1; j++) {
    const row = rows[j];
    const top = j - 2;
    const bot = j - 1;
    const topOk = top >= 0;
    const botOk = bot < h;
    const topOff = top * w;
    const botOff = bot * w;
    for (let i = 1; i <= w + 1; i++) {
      const xl = i - 2;
      const xr = i - 1;
      let v = 0;
      if (topOk) {
        if (xl >= 0 && mask[topOff + xl]) v += 1;
        if (xr < w && mask[topOff + xr]) v += 2;
      }
      if (botOk) {
        if (xl >= 0 && mask[botOff + xl]) v += 8;
        if (xr < w && mask[botOff + xr]) v += 4;
      }
      row[i] = v;
    }
  }
  return rows;
}

function makeFormatter(precision: number) {
  const mul = Math.pow(10, Math.max(0, Math.min(4, precision)));
  return (v: number) => String(Math.round(v * mul) / mul);
}

/** トレース結果 1 パス (+ 穴) を SVG の d 属性に変換 */
export function pathData(
  layer: TracedPath[],
  index: number,
  fx: number,
  fy: number,
  fmt: (v: number) => string,
): string {
  const segs = layer[index].segments;
  if (!segs.length) return '';
  const pt = (x: number, y: number) => fmt(x * fx) + ' ' + fmt(y * fy);
  let d = 'M' + pt(segs[0].x1, segs[0].y1);
  for (const s of segs) {
    if (s.type === 'Q') d += 'Q' + pt(s.x2, s.y2) + ' ' + pt(s.x3!, s.y3!);
    else d += 'L' + pt(s.x2, s.y2);
  }
  d += 'Z';
  for (const hi of layer[index].holechildren) {
    const hs = layer[hi]?.segments;
    if (!hs || !hs.length) continue;
    const last = hs[hs.length - 1];
    d += 'M' + (last.type === 'Q' ? pt(last.x3!, last.y3!) : pt(last.x2, last.y2));
    for (let k = hs.length - 1; k >= 0; k--) {
      const s = hs[k];
      if (s.type === 'Q') d += 'Q' + pt(s.x2, s.y2) + ' ' + pt(s.x1, s.y1);
      else d += 'L' + pt(s.x1, s.y1);
    }
    d += 'Z';
  }
  return d;
}

export function traceToSvg(input: TraceInput, opts: TraceOptions, ctx: TraceContext): TraceResult {
  const { width: w, height: h } = input;
  const n = w * h;
  const fx = ctx.outWidth / w;
  const fy = ctx.outHeight / h;
  /** 作業解像度 / 出力解像度 */
  const s = Math.max(w / ctx.outWidth, h / ctx.outHeight);
  const progress = ctx.onProgress ?? (() => {});

  // 1. 前処理
  let data = input.data;
  if (opts.blur > 0) {
    progress(0.02, 'ぼかし処理');
    data = selectiveBlur(data, w, h, opts.blur * Math.max(1, s));
  }

  // 2. 減色 / 2値化
  progress(0.08, opts.mode === 'mono' ? '2値化' : '減色');
  let labels: Uint8Array;
  let palette: RGB[];
  let threshold: number | undefined;
  if (opts.mode === 'mono') {
    const b = binarize(data, w, h, opts.threshold, opts.invert);
    labels = b.labels;
    threshold = b.threshold;
    palette = [hexToRgb(opts.monoColor), [255, 255, 255]];
  } else {
    const q = quantizeColors(data, w, h, opts.colors);
    labels = q.labels;
    palette = q.palette;
    if (opts.removeBlends) {
      progress(0.2, '中間色の除去');
      resolveBlendPixels(labels, palette, data, w, h, Math.max(2, Math.ceil(s * 1.5)));
    }
  }

  // 3. 整形
  progress(0.25, '整形');
  const scaleIter = Math.max(1, Math.round(s));
  if (opts.smoothing > 0) labels = majorityFilter(labels, w, h, opts.smoothing * scaleIter);
  if (opts.noise > 0) removeSpeckles(labels, w, h, Math.round(opts.noise * s * s));
  if (opts.mode === 'color' && opts.background !== 'none') clearBackground(labels, w, h, opts.background);
  if (opts.mode === 'color') palette = refinePalette(labels, palette, data, w, h);

  // 各色の面積
  const counts = new Float64Array(256);
  for (let p = 0; p < n; p++) counts[labels[p]]++;

  // トレースする色と重ね順 (下から)
  let order: number[];
  if (opts.mode === 'mono') {
    order = counts[0] > 0 ? [0] : [];
  } else {
    order = palette.map((_, i) => i).filter((i) => counts[i] > 0);
    order.sort((a, b) => counts[b] - counts[a]);
  }
  const rank = new Int16Array(256).fill(-1);
  order.forEach((label, i) => (rank[label] = i));
  rank[TRANSPARENT] = -1;

  // 4. 輪郭抽出とフィッティング
  const tol = (0.15 + 0.15 * opts.curve) * s;
  const tol2 = tol * tol;
  const pathomit = opts.noise > 0 ? Math.round(4 * s) : 0;
  const fmt = makeFormatter(opts.precision);
  const stacked = opts.stacked && opts.mode === 'color';
  const mask = new Uint8Array(n);
  const out: string[] = [];
  let pathCount = 0;
  const usedColors: string[] = [];

  for (let li = 0; li < order.length; li++) {
    progress(0.3 + (0.68 * li) / Math.max(1, order.length), `トレース中 (${li + 1}/${order.length})`);
    let any = false;
    for (let p = 0; p < n; p++) {
      const r = rank[labels[p]];
      const on = stacked ? r >= li : r === li;
      mask[p] = on ? 1 : 0;
      if (on) any = true;
    }
    if (!any) continue;

    const scanned = ImageTracer.pathscan(edgeLayer(mask, w, h), pathomit);
    const inter = ImageTracer.internodes(scanned, { rightangleenhance: opts.rightAngle });
    const traced = ImageTracer.batchtracepaths(inter, tol2, tol2);

    const color = rgbToHex(palette[order[li]]);
    const ds: string[] = [];
    for (let pi = 0; pi < traced.length; pi++) {
      if (traced[pi].isholepath) continue;
      const d = pathData(traced, pi, fx, fy, fmt);
      if (d) ds.push(d);
    }
    if (!ds.length) continue;
    usedColors.push(color);
    if (opts.mergeByColor) {
      out.push(`<path fill="${color}" d="${ds.join('')}"/>`);
      pathCount++;
    } else {
      for (const d of ds) out.push(`<path fill="${color}" d="${d}"/>`);
      pathCount += ds.length;
    }
  }

  progress(1, '完了');
  const W = fmt(ctx.outWidth);
  const H = fmt(ctx.outHeight);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n` +
    out.join('\n') +
    (out.length ? '\n' : '') +
    `</svg>`;
  return { svg, pathCount, palette: usedColors, threshold };
}
