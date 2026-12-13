import { describe, expect, it } from 'vitest';
import { traceToSvg } from '../pipeline';
import { DEFAULT_OPTIONS } from '../options';
import { quantizeColors, otsuThreshold, TRANSPARENT } from '../quantize';
import { removeSpeckles, clearBackground } from '../filters';

/** 白背景に赤い円と青い四角を描いた合成画像 (アンチエイリアスあり) */
function makeImage(w = 80, h = 60) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c = [255, 255, 255];
      const d = Math.hypot(x + 0.5 - 25, y + 0.5 - 30) - 15;
      if (d < 0.5) {
        const a = Math.min(1, 0.5 - d);
        c = [255 * (1 - a) + 220 * a, 255 * (1 - a) + 30 * a, 255 * (1 - a) + 40 * a];
      }
      if (x >= 50 && x < 70 && y >= 15 && y < 45) c = [30, 60, 200];
      data.set([...c, 255], i);
    }
  }
  return { data, width: w, height: h };
}

describe('quantizeColors', () => {
  it('finds the main colors', () => {
    const img = makeImage();
    const q = quantizeColors(img.data, img.width, img.height, 3);
    expect(q.palette.length).toBe(3);
    const hasBlue = q.palette.some(([r, , b]) => b > 150 && r < 80);
    const hasRed = q.palette.some(([r, g, b]) => r > 180 && g < 100 && b < 100);
    expect(hasBlue && hasRed).toBe(true);
  });

  it('marks transparent pixels', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0]);
    const q = quantizeColors(data, 2, 1, 4);
    expect(q.labels[1]).toBe(TRANSPARENT);
    expect(q.palette.length).toBe(1);
  });
});

describe('filters', () => {
  it('removes speckles', () => {
    const w = 10, h = 10;
    const labels = new Uint8Array(w * h);
    labels[55] = 1;
    removeSpeckles(labels, w, h, 4);
    expect(labels[55]).toBe(0);
  });

  it('clears the connected background only', () => {
    // 外周 0、内側にリング 1、その中に 0
    const w = 7, h = 7;
    const labels = new Uint8Array(w * h);
    for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) labels[y * w + x] = 1;
    labels[3 * w + 3] = 0;
    clearBackground(labels, w, h, 'connected');
    expect(labels[0]).toBe(TRANSPARENT);
    expect(labels[3 * w + 3]).toBe(0);
  });

  it('otsu threshold separates two levels', () => {
    const lum = new Uint8Array([10, 10, 10, 240, 240, 240]);
    const t = otsuThreshold(lum);
    expect(t).toBeGreaterThanOrEqual(10);
    expect(t).toBeLessThan(240);
  });
});

describe('traceToSvg', () => {
  it('produces an svg with paths for each color', () => {
    const img = makeImage();
    const r = traceToSvg(img, { ...DEFAULT_OPTIONS, colors: 3 }, { outWidth: 80, outHeight: 60 });
    expect(r.svg.startsWith('<svg')).toBe(true);
    expect(r.svg).toContain('viewBox="0 0 80 60"');
    expect(r.palette.length).toBe(3);
    expect(r.pathCount).toBeGreaterThanOrEqual(3);
    expect(r.svg).not.toContain('NaN');
  });

  it('scales coordinates back to the output size', () => {
    const img = makeImage(160, 120);
    const r = traceToSvg(img, { ...DEFAULT_OPTIONS, colors: 3 }, { outWidth: 80, outHeight: 60 });
    const nums = [...r.svg.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
    expect(nums.length).toBeGreaterThan(0);
    for (const [x, y] of nums) {
      expect(x).toBeLessThanOrEqual(80);
      expect(y).toBeLessThanOrEqual(60);
    }
  });

  it('traces monochrome line art', () => {
    const img = makeImage();
    const r = traceToSvg(img, { ...DEFAULT_OPTIONS, mode: 'mono', monoColor: '#112233' }, { outWidth: 80, outHeight: 60 });
    expect(r.palette).toEqual(['#112233']);
    expect(r.pathCount).toBeGreaterThanOrEqual(2);
  });

  it('removes the background when requested', () => {
    const img = makeImage();
    const r = traceToSvg(img, { ...DEFAULT_OPTIONS, colors: 3, background: 'connected' }, { outWidth: 80, outHeight: 60 });
    expect(r.palette).not.toContain('#ffffff');
    expect(r.palette.length).toBe(2);
  });
});

describe('resolveBlendPixels', () => {
  it('reassigns anti-aliasing fringe colors to neighbouring colors', async () => {
    const { resolveBlendPixels } = await import('../quantize');
    // 黒 | 灰 (中間色, 1px) | 白
    const w = 9, h = 4;
    const data = new Uint8ClampedArray(w * h * 4);
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const v = x < 4 ? 0 : x === 4 ? 120 : 255;
      data.set([v, v, v, 255], p * 4);
      labels[p] = x < 4 ? 0 : x === 4 ? 1 : 2;
    }
    const n = resolveBlendPixels(labels, [[0, 0, 0], [120, 120, 120], [255, 255, 255]], data, w, h);
    expect(n).toBe(h);
    expect([...labels].includes(1)).toBe(false);
  });

  it('keeps a solid middle color region', async () => {
    const { resolveBlendPixels } = await import('../quantize');
    const w = 30, h = 10;
    const data = new Uint8ClampedArray(w * h * 4);
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = x < 10 ? 0 : x < 20 ? 1 : 2;
      const v = [0, 120, 255][l];
      data.set([v, v, v, 255], p * 4);
      labels[p] = l;
    }
    expect(resolveBlendPixels(labels, [[0, 0, 0], [120, 120, 120], [255, 255, 255]], data, w, h)).toBe(0);
  });
});

describe('thin real lines survive blend removal', () => {
  it('keeps a thin dark line on a white background', async () => {
    const { resolveBlendPixels } = await import('../quantize');
    const w = 12, h = 8;
    const data = new Uint8ClampedArray(w * h * 4);
    const labels = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const line = x === 5;
      data.set(line ? [20, 20, 20, 255] : [255, 255, 255, 255], p * 4);
      labels[p] = line ? 1 : 0;
    }
    // 白 (0) / 黒線 (1) / 使われない色 (2)
    expect(resolveBlendPixels(labels, [[255, 255, 255], [20, 20, 20], [200, 0, 0]], data, w, h)).toBe(0);
  });
});
