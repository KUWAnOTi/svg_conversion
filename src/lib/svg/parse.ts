/**
 * SVG 文字列の読み込み・サニタイズ・正規化
 */
export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** 選択・編集の対象になる図形要素 */
export const SHAPE_TAGS = new Set([
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'image', 'use', 'foreignObject',
]);
/** 描画されないコンテナ (子孫は直接選択しない) */
export const NON_RENDERED = new Set([
  'defs', 'clipPath', 'mask', 'marker', 'pattern', 'symbol', 'linearGradient', 'radialGradient', 'filter',
  'style', 'script', 'title', 'desc', 'metadata',
]);

const DANGEROUS_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'frame', 'frameset', 'meta', 'link', 'base']);

/** スクリプトやイベントハンドラなど危険な要素・属性を取り除く */
export function sanitize(root: Element): void {
  const all = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of all) {
    const tag = el.localName;
    if (DANGEROUS_TAGS.has(tag)) {
      el.remove();
      continue;
    }
    if ((tag === 'set' || tag.startsWith('animate')) && /^(on|href$|xlink:href$)/i.test(el.getAttribute('attributeName') ?? '')) {
      el.remove();
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(attr.name);
      else if ((name === 'href' || name.endsWith(':href') || name === 'src' || name === 'action' || name === 'formaction') &&
        (value.startsWith('javascript:') || value.startsWith('vbscript:') || value.startsWith('data:text/html'))) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

export class SvgParseError extends Error {}

/**
 * SVG 文字列を解析して <svg> 要素を返す (現在の document に取り込み済み)。
 * XML として解析できない場合は HTML としても試す。
 */
export function parseSvg(text: string): SVGSVGElement {
  const src = text.replace(/^﻿/, '').trim();
  let svg: Element | null = null;

  const xml = new DOMParser().parseFromString(src, 'image/svg+xml');
  if (!xml.querySelector('parsererror') && xml.documentElement?.localName === 'svg') {
    svg = xml.documentElement;
  } else {
    // XML として不正 (xmlns 抜け・HTML から切り出した SVG など) の場合は HTML として解析
    const html = new DOMParser().parseFromString(src, 'text/html');
    svg = html.querySelector('svg');
  }
  if (!svg) throw new SvgParseError('SVG として読み込めませんでした');

  const imported = document.importNode(svg, true) as unknown as SVGSVGElement;
  sanitize(imported);
  return imported;
}

/** 長さ指定 (px, pt, mm など) を px に変換。% などは null */
export function parseLength(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|ex)?\s*$/i.exec(value);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] ?? 'px').toLowerCase();
  const factor: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, ex: 8 };
  return n * (factor[unit] ?? 1);
}

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getViewBox(svg: SVGSVGElement): ViewBox | null {
  const vb = svg.getAttribute('viewBox');
  if (!vb) return null;
  const nums = vb.trim().split(/[\s,]+/).map(Number);
  if (nums.length !== 4 || nums.some((v) => !Number.isFinite(v)) || nums[2] <= 0 || nums[3] <= 0) return null;
  return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
}

export function formatNumber(v: number, digits = 3): string {
  const m = Math.pow(10, digits);
  return String(Math.round(v * m) / m);
}

export function setViewBox(svg: SVGSVGElement, vb: ViewBox) {
  svg.setAttribute('viewBox', [vb.x, vb.y, vb.width, vb.height].map((v) => formatNumber(v)).join(' '));
}

/** 一時的に document に配置して bbox を測る */
export function measureBBox(el: SVGGraphicsElement): DOMRect | null {
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden';
  const parent = el.parentNode;
  const next = el.nextSibling;
  holder.appendChild(el);
  document.body.appendChild(holder);
  let box: DOMRect | null = null;
  try {
    const b = el.getBBox();
    box = new DOMRect(b.x, b.y, b.width, b.height);
  } catch {
    box = null;
  }
  holder.remove();
  if (parent) parent.insertBefore(el, next);
  else el.remove();
  return box;
}

/**
 * viewBox / width / height を揃える。
 * - viewBox が無ければ width/height (または内容の bbox) から作る
 * - xmlns を付与
 */
export function normalizeRoot(svg: SVGSVGElement): void {
  svg.setAttribute('xmlns', SVG_NS);
  let vb = getViewBox(svg);
  const w = parseLength(svg.getAttribute('width'));
  const h = parseLength(svg.getAttribute('height'));
  if (!vb) {
    if (w && h) {
      vb = { x: 0, y: 0, width: w, height: h };
    } else {
      const box = measureBBox(svg);
      if (box && box.width > 0 && box.height > 0) {
        vb = { x: box.x, y: box.y, width: box.width, height: box.height };
      } else {
        vb = { x: 0, y: 0, width: w ?? 300, height: h ?? 150 };
      }
    }
    setViewBox(svg, vb);
  }
  const widthAttr = svg.getAttribute('width');
  const heightAttr = svg.getAttribute('height');
  if (!widthAttr || /%$/.test(widthAttr.trim())) svg.setAttribute('width', formatNumber(vb.width));
  if (!heightAttr || /%$/.test(heightAttr.trim())) svg.setAttribute('height', formatNumber(vb.height));
}

/** ドキュメントの表示サイズ (viewBox 基準) */
export function docSize(svg: SVGSVGElement): ViewBox {
  return getViewBox(svg) ?? { x: 0, y: 0, width: parseLength(svg.getAttribute('width')) ?? 300, height: parseLength(svg.getAttribute('height')) ?? 150 };
}

/** id の衝突を避けるために id と参照 (url(#id), href="#id") を書き換える */
export function prefixIds(root: Element, prefix: string): void {
  const map = new Map<string, string>();
  root.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id')!;
    const next = prefix + id;
    map.set(id, next);
    el.setAttribute('id', next);
  });
  if (!map.size) return;
  const replaceRefs = (s: string) =>
    s.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all, q, id) => (map.has(id) ? `url(${q}#${map.get(id)}${q})` : all));
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if ((attr.localName === 'href') && attr.value.startsWith('#')) {
        const id = attr.value.slice(1);
        if (map.has(id)) el.setAttributeNS(attr.namespaceURI, attr.name, '#' + map.get(id));
      } else if (attr.value.includes('url(')) {
        el.setAttributeNS(attr.namespaceURI, attr.name, replaceRefs(attr.value));
      }
    }
    if (el.localName === 'style' && el.textContent) {
      let css = replaceRefs(el.textContent);
      for (const [from, to] of map) css = css.replace(new RegExp(`#${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g'), `#${to}`);
      el.textContent = css;
    }
  }
}
