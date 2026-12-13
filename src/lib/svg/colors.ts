/**
 * 色の正規化・パレット抽出・一括置換
 */
import { rgbToOklab } from '../trace/quantize';
import { NON_RENDERED, SHAPE_TAGS } from './parse';

let ctx: CanvasRenderingContext2D | null = null;
function getCtx() {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  return ctx!;
}

/** 任意の CSS 色を #rrggbb に正規化する。none / url() / 不正な値は null */
export function normalizeColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v || v === 'none' || v === 'transparent' || v.startsWith('url(') || v === 'currentColor' || v === 'inherit') return null;
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (a === 0) return null;
    }
    return toHex(+m[1], +m[2], +m[3]);
  }
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return ('#' + v.slice(1).split('').map((c) => c + c).join('')).toLowerCase();
  const c = getCtx();
  c.fillStyle = '#010203';
  c.fillStyle = v;
  const a = c.fillStyle;
  c.fillStyle = '#030201';
  c.fillStyle = v;
  if (a !== c.fillStyle) return null; // 不正な色
  if (a.startsWith('#')) return a.toLowerCase();
  const mm = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(a);
  if (mm) {
    if (mm[4] !== undefined && +mm[4] === 0) return null;
    return toHex(+mm[1], +mm[2], +mm[3]);
  }
  return null;
}

function toHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1, 7), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function colorDistance(a: string, b: string): number {
  const la = rgbToOklab(...hexToRgb(a));
  const lb = rgbToOklab(...hexToRgb(b));
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

/** 色付けの対象になる要素 (描画される図形と stop) */
export function paintableElements(root: Element): Element[] {
  const out: Element[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.localName;
      if (SKIP_PAINT.has(tag)) continue;
      if (tag === 'stop' || SHAPE_TAGS.has(tag) || tag === 'tspan' || tag === 'textPath') out.push(child);
      if (tag === 'foreignObject' || tag === 'image') continue;
      walk(child);
    }
  };
  walk(root);
  return out;
}

/** 色が見た目に現れない要素 */
const SKIP_PAINT = new Set([...NON_RENDERED].filter(
  (t) => !['defs', 'symbol', 'pattern', 'marker', 'linearGradient', 'radialGradient'].includes(t),
));

export interface PaletteEntry {
  color: string;
  fill: number;
  stroke: number;
  /** 塗りの面積の目安 (bbox 面積の合計, ルート座標) */
  area: number;
}

function computed(el: Element) {
  return getComputedStyle(el);
}

/** ドキュメントで使われている色を集計する */
export function extractPalette(root: SVGSVGElement): PaletteEntry[] {
  const map = new Map<string, PaletteEntry>();
  const get = (c: string) => {
    let e = map.get(c);
    if (!e) map.set(c, (e = { color: c, fill: 0, stroke: 0, area: 0 }));
    return e;
  };
  for (const el of paintableElements(root)) {
    const cs = computed(el);
    if (el.localName === 'stop') {
      const c = normalizeColor(cs.stopColor || el.getAttribute('stop-color'));
      if (c) get(c).fill++;
      continue;
    }
    if (el.localName === 'image' || el.localName === 'foreignObject') continue;
    // <line> は塗りが描画されない
    const fill = el.localName === 'line' ? null : normalizeColor(cs.fill);
    if (fill) {
      const e = get(fill);
      e.fill++;
      try {
        const b = (el as SVGGraphicsElement).getBBox();
        e.area += b.width * b.height;
      } catch {
        /* noop */
      }
    }
    const stroke = normalizeColor(cs.stroke);
    if (stroke && parseFloat(cs.strokeWidth) > 0) get(stroke).stroke++;
  }
  return Array.from(map.values()).sort((a, b) => b.area - a.area || b.fill + b.stroke - (a.fill + a.stroke));
}

/** 塗り/線の色を設定する (style 属性や CSS クラスより優先されるように) */
export function setPaint(el: Element, prop: 'fill' | 'stroke' | 'stop-color', value: string) {
  el.setAttribute(prop, value);
  const style = (el as SVGElement).style;
  if (style && style.getPropertyValue(prop)) {
    style.setProperty(prop, value);
  } else if (el.getAttribute('class') && (el as SVGElement).ownerSVGElement?.querySelector('style')) {
    const cs = computed(el).getPropertyValue(prop);
    if (normalizeColor(cs) !== normalizeColor(value) && !(value === 'none' && cs === 'none')) style.setProperty(prop, value);
  }
}

/** 色を一括で置き換える。置き換えた数を返す */
export function replaceColor(root: SVGSVGElement, from: string, to: string): number {
  let n = 0;
  const targets = paintableElements(root);
  const plan: [Element, 'fill' | 'stroke' | 'stop-color'][] = [];
  for (const el of targets) {
    const cs = computed(el);
    if (el.localName === 'stop') {
      if (normalizeColor(cs.stopColor) === from) plan.push([el, 'stop-color']);
      continue;
    }
    if (normalizeColor(cs.fill) === from) plan.push([el, 'fill']);
    if (normalizeColor(cs.stroke) === from) plan.push([el, 'stroke']);
  }
  for (const [el, prop] of plan) {
    setPaint(el, prop, to);
    n++;
  }
  return n;
}

/** 指定色を使っている図形 */
export function elementsWithColor(root: SVGSVGElement, color: string): Element[] {
  return paintableElements(root).filter((el) => {
    if (el.localName === 'stop' || el.localName === 'tspan' || el.localName === 'textPath') return false;
    const cs = computed(el);
    return (el.localName !== 'line' && normalizeColor(cs.fill) === color) || normalizeColor(cs.stroke) === color;
  });
}

/**
 * 近い色を統合する。threshold は OKLab 距離 (0.02〜0.2 程度)
 * 面積の大きい色に寄せる。統合した色数を返す。
 */
export function mergeSimilarColors(root: SVGSVGElement, threshold: number): number {
  const palette = extractPalette(root);
  const keep: PaletteEntry[] = [];
  const replace: [string, string][] = [];
  for (const entry of palette) {
    const target = keep.find((k) => colorDistance(k.color, entry.color) < threshold);
    if (target) replace.push([entry.color, target.color]);
    else keep.push(entry);
  }
  for (const [from, to] of replace) replaceColor(root, from, to);
  return replace.length;
}
