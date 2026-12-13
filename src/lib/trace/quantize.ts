/**
 * 色の減色処理 (k-means / OKLab 色空間) と白黒2値化。
 * DOM に依存しないので Web Worker でも Node (テスト) でも動作します。
 */

export const TRANSPARENT = 255;

export type RGB = [number, number, number];

export interface Quantized {
  /** 各ピクセルのパレット番号 (TRANSPARENT は透明) */
  labels: Uint8Array;
  palette: RGB[];
}

// ---------------------------------------------------------------------------
// 色空間変換

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

const LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) LINEAR_LUT[i] = srgbToLinear(i);

/** sRGB (0-255) → OKLab */
export function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = LINEAR_LUT[Math.max(0, Math.min(255, Math.round(r)))];
  const lg = LINEAR_LUT[Math.max(0, Math.min(255, Math.round(g)))];
  const lb = LINEAR_LUT[Math.max(0, Math.min(255, Math.round(b)))];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** 決定的な疑似乱数 (再トレースしても同じ結果になるように) */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// カラー減色

const BITS = 5;
const SHIFT = 8 - BITS;
const BINS = 1 << (BITS * 3);

/**
 * k-means による減色。
 * 1. 5bit/ch のヒストグラムにまとめる (各ビンは平均色を保持)
 * 2. 重み付き k-means++ を OKLab 空間で実行
 * 3. 近すぎる色を統合
 */
export function quantizeColors(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  k: number,
  alphaThreshold = 128,
): Quantized {
  const n = width * height;
  const count = new Uint32Array(BINS);
  const sumR = new Float64Array(BINS);
  const sumG = new Float64Array(BINS);
  const sumB = new Float64Array(BINS);
  const pixelBin = new Int32Array(n);

  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (data[i + 3] < alphaThreshold) {
      pixelBin[p] = -1;
      continue;
    }
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> SHIFT) << (BITS * 2)) | ((g >> SHIFT) << BITS) | (b >> SHIFT);
    pixelBin[p] = key;
    count[key]++;
    sumR[key] += r;
    sumG[key] += g;
    sumB[key] += b;
  }

  // 上下左右が同じビンのピクセル (ベタ塗りの内部) を数える。
  // アンチエイリアスの縁は細いのでほとんど数えられない
  const solid = new Uint32Array(BINS);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, p = y * width + 1; x < width - 1; x++, p++) {
      const key = pixelBin[p];
      if (key >= 0 && pixelBin[p - 1] === key && pixelBin[p + 1] === key && pixelBin[p - width] === key && pixelBin[p + width] === key) {
        solid[key]++;
      }
    }
  }

  // 使われているビンを点として集める
  const keys: number[] = [];
  for (let key = 0; key < BINS; key++) if (count[key] > 0) keys.push(key);
  const m = keys.length;
  const labels = new Uint8Array(n).fill(TRANSPARENT);
  if (m === 0) return { labels, palette: [] };

  const pts = new Float64Array(m * 3);
  const w = new Float64Array(m);
  const binIndex = new Int32Array(BINS).fill(-1);
  for (let j = 0; j < m; j++) {
    const key = keys[j];
    const c = count[key];
    const lab = rgbToOklab(sumR[key] / c, sumG[key] / c, sumB[key] / c);
    pts[j * 3] = lab[0];
    pts[j * 3 + 1] = lab[1];
    pts[j * 3 + 2] = lab[2];
    w[j] = c;
    binIndex[key] = j;
  }

  k = Math.max(1, Math.min(k, m, 254));
  const centers = new Float64Array(k * 3);
  const assign = new Int32Array(m);

  if (k === m) {
    for (let j = 0; j < m; j++) {
      centers.set(pts.subarray(j * 3, j * 3 + 3), j * 3);
      assign[j] = j;
    }
  } else {
    // 初期化 1: ベタ塗りの内部に多く現れる色から、互いに十分離れたものを選ぶ
    //   (図・ロゴ・イラストでは実際に使われている色がそのまま初期値になる)
    const sw = (j: number) => solid[keys[j]];
    const byWeight = Array.from({ length: m }, (_, j) => j).sort((a, b) => w[b] - w[a]);
    const bySolid = Array.from({ length: m }, (_, j) => j).sort((a, b) => sw(b) - sw(a) || w[b] - w[a]);
    const MIN_SEP2 = 0.022 * 0.022;
    const minSolid = Math.max(2, n * 0.0002);
    let nc = 0;
    for (const j of bySolid) {
      if (nc >= k || sw(j) < minSolid) break;
      let ok = true;
      for (let c = 0; c < nc; c++) {
        const dx = pts[j * 3] - centers[c * 3], dy = pts[j * 3 + 1] - centers[c * 3 + 1], dz = pts[j * 3 + 2] - centers[c * 3 + 2];
        if (dx * dx + dy * dy + dz * dz < MIN_SEP2) {
          ok = false;
          break;
        }
      }
      if (ok) centers.set(pts.subarray(j * 3, j * 3 + 3), nc++ * 3);
    }
    // 初期化 2: 足りない分は k-means++ (既存の中心から遠い色を優先)
    if (nc === 0) centers.set(pts.subarray(byWeight[0] * 3, byWeight[0] * 3 + 3), nc++ * 3);
    const rand = mulberry32(0x5eed);
    const d2 = new Float64Array(m).fill(Infinity);
    for (let c = 0; c < nc - 1; c++) updateD2(c);
    for (; nc < k; nc++) {
      updateD2(nc - 1);
      let total = 0;
      // sqrt(重み) にすることで、少数派の色 (アクセントカラー) も選ばれやすくする
      for (let j = 0; j < m; j++) total += d2[j] * Math.sqrt(w[j]);
      let pick = byWeight[0];
      if (total > 0) {
        let r = rand() * total;
        for (let j = 0; j < m; j++) {
          r -= d2[j] * Math.sqrt(w[j]);
          if (r <= 0) {
            pick = j;
            break;
          }
        }
      }
      centers.set(pts.subarray(pick * 3, pick * 3 + 3), nc * 3);
    }
    function updateD2(c: number) {
      const cx = centers[c * 3], cy = centers[c * 3 + 1], cz = centers[c * 3 + 2];
      for (let j = 0; j < m; j++) {
        const dx = pts[j * 3] - cx, dy = pts[j * 3 + 1] - cy, dz = pts[j * 3 + 2] - cz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < d2[j]) d2[j] = d;
      }
    }

    // Lloyd 反復
    const acc = new Float64Array(k * 3);
    const accW = new Float64Array(k);
    for (let iter = 0; iter < 24; iter++) {
      acc.fill(0);
      accW.fill(0);
      let changed = 0;
      for (let j = 0; j < m; j++) {
        const px = pts[j * 3], py = pts[j * 3 + 1], pz = pts[j * 3 + 2];
        let best = 0, bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const dx = px - centers[c * 3], dy = py - centers[c * 3 + 1], dz = pz - centers[c * 3 + 2];
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = c;
          }
        }
        if (assign[j] !== best || iter === 0) changed++;
        assign[j] = best;
        acc[best * 3] += px * w[j];
        acc[best * 3 + 1] += py * w[j];
        acc[best * 3 + 2] += pz * w[j];
        accW[best] += w[j];
      }
      for (let c = 0; c < k; c++) {
        if (accW[c] > 0) {
          centers[c * 3] = acc[c * 3] / accW[c];
          centers[c * 3 + 1] = acc[c * 3 + 1] / accW[c];
          centers[c * 3 + 2] = acc[c * 3 + 2] / accW[c];
        }
      }
      if (changed === 0) break;
    }
  }

  // 各クラスタの代表色 = 所属ピクセルの RGB 平均
  const cR = new Float64Array(k), cG = new Float64Array(k), cB = new Float64Array(k), cW = new Float64Array(k);
  for (let j = 0; j < m; j++) {
    const key = keys[j];
    const c = assign[j];
    cR[c] += sumR[key];
    cG[c] += sumG[key];
    cB[c] += sumB[key];
    cW[c] += count[key];
  }

  // 近すぎる色・空のクラスタを統合
  const MERGE_DIST2 = 0.018 * 0.018;
  const remap = new Int32Array(k).fill(-1);
  const finalPalette: RGB[] = [];
  const finalLab: [number, number, number][] = [];
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => cW[b] - cW[a]);
  for (const c of order) {
    if (cW[c] === 0) continue;
    const rgb: RGB = [cR[c] / cW[c], cG[c] / cW[c], cB[c] / cW[c]];
    const lab = rgbToOklab(rgb[0], rgb[1], rgb[2]);
    let target = -1;
    for (let f = 0; f < finalLab.length; f++) {
      const dx = lab[0] - finalLab[f][0], dy = lab[1] - finalLab[f][1], dz = lab[2] - finalLab[f][2];
      if (dx * dx + dy * dy + dz * dz < MERGE_DIST2) {
        target = f;
        break;
      }
    }
    if (target === -1) {
      remap[c] = finalPalette.length;
      finalPalette.push(rgb.map(Math.round) as RGB);
      finalLab.push(lab);
    } else {
      remap[c] = target;
    }
  }

  const binLabel = new Uint8Array(m);
  for (let j = 0; j < m; j++) binLabel[j] = remap[assign[j]];
  for (let p = 0; p < n; p++) {
    const key = pixelBin[p];
    if (key >= 0) labels[p] = binLabel[binIndex[key]];
  }
  return { labels, palette: finalPalette };
}

// ---------------------------------------------------------------------------
// アンチエイリアスの中間色の除去

/**
 * 色の境界に現れる「中間色」(アンチエイリアスの縁や拡大補間のにじみ) のピクセルを、
 * 両側の色のうち近い方に振り分ける。
 *
 *  1. 各色について「他の色と接しているピクセルの割合」を求め、細い帯状の色を候補とする
 *  2. 候補のピクセルごとに、近傍にあるベタ塗りの色の組 (A, B) を探し、
 *     ピクセルの色が A と B を結ぶ線分の近くにあれば、近い方 (50% で判定) に置き換える
 *     (アンチエイリアスや補間は sRGB 空間で混ざるので sRGB で判定)
 *
 * 本物の細い線 (片側にしかベタ塗りの色がない、または 2 色の中間の色でない) は残る。
 * 戻り値: 置き換えたピクセル数
 */
export function resolveBlendPixels(
  labels: Uint8Array,
  palette: RGB[],
  data: Uint8ClampedArray,
  width: number,
  height: number,
  radius = 2,
  edgeRatio = 0.5,
  maxDist = 0.08,
): number {
  const k = palette.length;
  if (k < 3) return 0;
  const count = new Float64Array(k);
  const edge = new Float64Array(k);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const l = labels[p];
      if (l === TRANSPARENT) continue;
      count[l]++;
      if (
        (x > 0 && labels[p - 1] !== l) ||
        (x < width - 1 && labels[p + 1] !== l) ||
        (y > 0 && labels[p - width] !== l) ||
        (y < height - 1 && labels[p + width] !== l)
      ) {
        edge[l]++;
      }
    }
  }
  const thin = new Uint8Array(k);
  let anyThin = false;
  for (let c = 0; c < k; c++) {
    if (count[c] > 0 && edge[c] / count[c] >= edgeRatio) {
      thin[c] = 1;
      anyThin = true;
    }
  }
  if (!anyThin) return 0;

  const cols = palette.map((c) => [c[0] / 255, c[1] / 255, c[2] / 255]);
  const src = labels.slice();
  const near: number[] = [];
  let changed = 0;
  const r = Math.max(1, Math.round(radius));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const l = src[p];
      if (l === TRANSPARENT || !thin[l]) continue;
      // 近傍のベタ塗りの色
      near.length = 0;
      const y0 = Math.max(0, y - r), y1 = Math.min(height - 1, y + r);
      const x0 = Math.max(0, x - r), x1 = Math.min(width - 1, x + r);
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          const q = src[yy * width + xx];
          if (q !== TRANSPARENT && !thin[q] && !near.includes(q)) near.push(q);
        }
      }
      if (near.length < 2) continue;
      const i = p * 4;
      const pr = data[i] / 255, pg = data[i + 1] / 255, pb = data[i + 2] / 255;
      let best = -1, bestD = maxDist;
      for (let a = 0; a < near.length; a++) {
        for (let b = a + 1; b < near.length; b++) {
          const ca = cols[near[a]], cb = cols[near[b]];
          const vx = cb[0] - ca[0], vy = cb[1] - ca[1], vz = cb[2] - ca[2];
          const len2 = vx * vx + vy * vy + vz * vz;
          if (len2 < 1e-6) continue;
          let t = ((pr - ca[0]) * vx + (pg - ca[1]) * vy + (pb - ca[2]) * vz) / len2;
          t = Math.max(0, Math.min(1, t));
          const dx = ca[0] + t * vx - pr, dy = ca[1] + t * vy - pg, dz = ca[2] + t * vz - pb;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < bestD) {
            bestD = d;
            best = t < 0.5 ? near[a] : near[b];
          }
        }
      }
      if (best >= 0) {
        labels[p] = best;
        changed++;
      }
    }
  }
  return changed;
}

/**
 * 各色の代表色を、その色の「内部」(上下左右が同じ色) のピクセルの平均で求め直す。
 * 細い文字や線では縁のアンチエイリアスに引っ張られて色が薄くなるのを防ぐ。
 */
export function refinePalette(
  labels: Uint8Array,
  palette: RGB[],
  data: Uint8ClampedArray,
  width: number,
  height: number,
): RGB[] {
  const k = palette.length;
  const inner = new Float64Array(k * 4);
  const all = new Float64Array(k * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const l = labels[p];
      if (l === TRANSPARENT || l >= k) continue;
      const i = p * 4;
      all[l * 4] += data[i];
      all[l * 4 + 1] += data[i + 1];
      all[l * 4 + 2] += data[i + 2];
      all[l * 4 + 3]++;
      if (
        x > 0 && x < width - 1 && y > 0 && y < height - 1 &&
        labels[p - 1] === l && labels[p + 1] === l && labels[p - width] === l && labels[p + width] === l
      ) {
        inner[l * 4] += data[i];
        inner[l * 4 + 1] += data[i + 1];
        inner[l * 4 + 2] += data[i + 2];
        inner[l * 4 + 3]++;
      }
    }
  }
  return palette.map((c, l) => {
    const src = inner[l * 4 + 3] >= 4 ? inner : all[l * 4 + 3] > 0 ? all : null;
    if (!src) return c;
    const cnt = src[l * 4 + 3];
    return [Math.round(src[l * 4] / cnt), Math.round(src[l * 4 + 1] / cnt), Math.round(src[l * 4 + 2] / cnt)] as RGB;
  });
}

// ---------------------------------------------------------------------------
// 白黒 (2値化)

/** 輝度 (透明部分は白とみなす) */
export function luminance(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const a = data[i + 3] / 255;
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    out[p] = Math.round(y * a + 255 * (1 - a));
  }
  return out;
}

/** 大津の方法でしきい値を求める */
export function otsuThreshold(lum: Uint8Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < lum.length; i++) hist[lum[i]]++;
  const total = lum.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 128, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) {
      bestVar = v;
      best = t;
    }
  }
  return best;
}

/**
 * 2値化。トレース対象 (暗い部分、invert 時は明るい部分) を 0、それ以外を 1 とする。
 */
export function binarize(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  threshold: number | null,
  invert: boolean,
): { labels: Uint8Array; threshold: number } {
  const lum = luminance(data, width, height);
  const t = threshold ?? otsuThreshold(lum);
  const labels = new Uint8Array(lum.length);
  for (let i = 0; i < lum.length; i++) {
    if (data[i * 4 + 3] < 128) {
      labels[i] = TRANSPARENT;
      continue;
    }
    const dark = lum[i] <= t;
    labels[i] = dark !== invert ? 0 : 1;
  }
  return { labels, threshold: t };
}
