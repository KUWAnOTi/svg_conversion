/**
 * ドキュメント操作 (読み込み・履歴・選択・編集・トレース)
 */
import { getState, setState, toast, type ImportMode, type TraceTarget } from './store';
import {
  SVG_NS, SHAPE_TAGS, NON_RENDERED, docSize, formatNumber, getViewBox, normalizeRoot, parseLength, parseSvg,
  prefixIds, setViewBox, type ViewBox,
} from '../lib/svg/parse';
import { serializeSvg } from '../lib/svg/serialize';
import {
  applyScreenTransform, rootBounds, rootToScreenMatrix, rotateAbout, scaleAbout, screenBounds, snapshot,
} from '../lib/svg/geometry';
import { paintableElements, setPaint } from '../lib/svg/colors';
import { embedSvg, loadRaster, rasterToImageData } from '../lib/raster';
import { traceImage, TraceCancelled } from '../lib/trace/client';
import { workingScale, type TraceOptions } from '../lib/trace/options';
import type { ImportItem } from '../lib/import';

// ---------------------------------------------------------------------------
// 描画先 (Canvas のシャドウ DOM 内の要素)。
// ルートを差し替えたら即座に DOM に配置し、パネルが描画時に寸法やスタイルを読めるようにする。

let mountPoint: HTMLElement | null = null;
export function registerMountPoint(el: HTMLElement | null) {
  mountPoint = el;
  mountRoot(getState().root);
}
function mountRoot(root: SVGSVGElement | null) {
  if (!mountPoint) return;
  if (root) {
    if (mountPoint.firstChild !== root || mountPoint.childNodes.length !== 1) mountPoint.replaceChildren(root);
  } else mountPoint.replaceChildren();
}

// ---------------------------------------------------------------------------
// ビューポート

let viewport = { width: 800, height: 600 };
export function setViewportSize(width: number, height: number) {
  viewport = { width, height };
}

export function fitView() {
  const { root } = getState();
  if (!root) return;
  const vb = docSize(root);
  const pad = 48;
  const zoom = Math.max(
    0.02,
    Math.min(16, Math.min((viewport.width - pad * 2) / vb.width, (viewport.height - pad * 2) / vb.height)),
  );
  setState({
    zoom,
    panX: (viewport.width - vb.width * zoom) / 2,
    panY: (viewport.height - vb.height * zoom) / 2,
  });
}

export function zoomTo(zoom: number, cx = viewport.width / 2, cy = viewport.height / 2) {
  const s = getState();
  const z = Math.max(0.02, Math.min(64, zoom));
  // (cx, cy) の位置を固定してズーム
  const px = cx - ((cx - s.panX) * z) / s.zoom;
  const py = cy - ((cy - s.panY) * z) / s.zoom;
  setState({ zoom: z, panX: px, panY: py });
}

export function zoomBy(factor: number, cx?: number, cy?: number) {
  zoomTo(getState().zoom * factor, cx, cy);
}

// ---------------------------------------------------------------------------
// 履歴

const MAX_HISTORY = 100;
const MAX_HISTORY_CHARS = 120_000_000;

function pushHistory(text: string) {
  const s = getState();
  let history = s.history.slice(0, s.historyIndex + 1);
  history.push(text);
  let total = history.reduce((n, h) => n + h.length, 0);
  while (history.length > 1 && (history.length > MAX_HISTORY || total > MAX_HISTORY_CHARS)) {
    total -= history[0].length;
    history = history.slice(1);
  }
  setState({ history, historyIndex: history.length - 1 });
}

/** 現在の DOM の状態を履歴に記録し、変更を通知する */
export function commit() {
  const { root } = getState();
  if (!root) return;
  pushHistory(serializeSvg(root, false));
  setState((s) => ({ revision: s.revision + 1 }));
  scheduleAutosave();
}

/** DOM の変更を履歴に残さずに通知 (ドラッグ中など) */
export function touch() {
  setState((s) => ({ revision: s.revision + 1 }));
}

export function canUndo() {
  return getState().historyIndex > 0;
}
export function canRedo() {
  const s = getState();
  return s.historyIndex < s.history.length - 1;
}

function restoreHistory(index: number) {
  const s = getState();
  const text = s.history[index];
  if (text === undefined) return;
  const paths = s.selection.map((el) => indexPath(el, s.root!)).filter(Boolean) as number[][];
  const scopePath = s.scope && s.root ? indexPath(s.scope, s.root) : null;
  const root = parseSvg(text);
  mountRoot(root);
  const selection = paths.map((p) => resolvePath(root, p)).filter(Boolean) as Element[];
  const scope = scopePath ? resolvePath(root, scopePath) : null;
  setState({
    root,
    historyIndex: index,
    selection,
    scope,
    hover: null,
    revision: s.revision + 1,
    rootVersion: s.rootVersion + 1,
  });
  scheduleAutosave();
}

export function undo() {
  if (canUndo()) restoreHistory(getState().historyIndex - 1);
}
export function redo() {
  if (canRedo()) restoreHistory(getState().historyIndex + 1);
}

function indexPath(el: Element, root: Element): number[] | null {
  const path: number[] = [];
  let cur: Element | null = el;
  while (cur && cur !== root) {
    const parent: Element | null = cur.parentElement;
    if (!parent) return null;
    path.unshift(Array.prototype.indexOf.call(parent.children, cur));
    cur = parent;
  }
  return cur === root ? path : null;
}

function resolvePath(root: Element, path: number[]): Element | null {
  let cur: Element | undefined = root;
  for (const i of path) {
    cur = cur?.children[i];
    if (!cur) return null;
  }
  return cur ?? null;
}

// ---------------------------------------------------------------------------
// 自動保存

const AUTOSAVE_KEY = 'svg-conversion:autosave';
let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutosave() {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const s = getState();
    try {
      if (!s.root) {
        localStorage.removeItem(AUTOSAVE_KEY);
        return;
      }
      const svg = s.history[s.historyIndex];
      if (svg && svg.length < 4_000_000) {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ svg, name: s.fileName, time: Date.now() }));
      }
    } catch {
      /* 容量超過などは無視 */
    }
  }, 800);
}

export function restoreAutosave(): boolean {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return false;
    const { svg, name } = JSON.parse(raw) as { svg: string; name: string };
    if (!svg) return false;
    return setDocument(svg, { name, resetView: true, rightTab: 'edit' });
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// ドキュメントの読み込み

interface SetDocumentOptions {
  name?: string;
  /** ラスタ画像のソース情報を保持する (再トレース・コード編集時) */
  keepSource?: boolean;
  resetView?: boolean;
  rightTab?: 'convert' | 'edit' | 'code';
}

/** SVG テキストを新しいドキュメントとして開く */
export function setDocument(text: string, opts: SetDocumentOptions = {}): boolean {
  let root: SVGSVGElement;
  try {
    root = parseSvg(text);
    normalizeRoot(root);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'SVG を読み込めませんでした', 'error');
    return false;
  }
  const s = getState();
  const prev = s.root ? docSize(s.root) : null;
  const next = docSize(root);
  if (!opts.keepSource && s.source) {
    URL.revokeObjectURL(s.source.url);
  }
  mountRoot(root);
  setState({
    root,
    selection: [],
    scope: null,
    hover: null,
    fileName: opts.name ?? s.fileName,
    rootVersion: s.rootVersion + 1,
    ...(opts.keepSource ? {} : { source: null, traceTarget: null, traceStats: null, showOriginal: false }),
    ...(opts.rightTab ? { rightTab: opts.rightTab } : {}),
  });
  commit();
  const sizeChanged = !prev || prev.width !== next.width || prev.height !== next.height;
  if (opts.resetView || sizeChanged) requestAnimationFrame(fitView);
  return true;
}

export function newDocument() {
  const s = getState();
  if (s.source) URL.revokeObjectURL(s.source.url);
  mountRoot(null);
  setState({
    root: null,
    selection: [],
    scope: null,
    hover: null,
    history: [],
    historyIndex: -1,
    source: null,
    traceTarget: null,
    traceStats: null,
    tracing: null,
    showOriginal: false,
    fileName: 'image',
    rootVersion: s.rootVersion + 1,
    revision: s.revision + 1,
    rightTab: 'convert',
  });
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* noop */
  }
}

let idCounter = 0;
function uniqueId(root: Element, base: string): string {
  let id: string;
  do {
    id = `${base}-${++idCounter}`;
  } while (root.querySelector(`#${CSS.escape(id)}`));
  return id;
}

/** 現在のドキュメントの中央に収まるよう配置する変形 */
function fitTransform(src: ViewBox, dst: ViewBox, allowUpscale = false): string {
  const k = Math.min(dst.width / src.width, dst.height / src.height) * 0.9;
  const s = allowUpscale ? k : Math.min(1, k);
  const tx = dst.x + (dst.width - src.width * s) / 2 - src.x * s;
  const ty = dst.y + (dst.height - src.height * s) / 2 - src.y * s;
  return `translate(${formatNumber(tx)} ${formatNumber(ty)}) scale(${formatNumber(s, 6)})`;
}

/** SVG をレイヤー (グループ) として現在のドキュメントに追加する */
export function addSvgAsLayer(text: string, name: string): boolean {
  const { root } = getState();
  if (!root) return setDocument(text, { name, resetView: true, rightTab: 'edit' });
  let src: SVGSVGElement;
  try {
    src = parseSvg(text);
    normalizeRoot(src);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'SVG を読み込めませんでした', 'error');
    return false;
  }
  const id = uniqueId(root, (name || 'layer').replace(/[^\w-]/g, '') || 'layer');
  prefixIds(src, `${id}-`);
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('id', id);
  const vb = getViewBox(src) ?? docSize(src);
  g.setAttribute('transform', fitTransform(vb, docSize(root)));
  moveContent(src, g, root);
  root.appendChild(g);
  setState({ selection: [g], scope: null });
  commit();
  return true;
}

/** src の子要素を dst に移す。defs はルートの defs にまとめる */
function moveContent(src: Element, dst: Element, root: SVGSVGElement) {
  for (const child of Array.from(src.childNodes)) {
    if (child instanceof Element && child.localName === 'defs') {
      let defs = root.querySelector(':scope > defs');
      if (!defs) {
        defs = document.createElementNS(SVG_NS, 'defs');
        root.insertBefore(defs, root.firstChild);
      }
      for (const d of Array.from(child.children)) {
        const id = d.getAttribute('id');
        if (id && root.querySelector(`#${CSS.escape(id)}`)) continue;
        defs.appendChild(d);
      }
    } else if (child instanceof Element || (child.nodeType === Node.TEXT_NODE && child.textContent?.trim())) {
      dst.appendChild(child);
    }
  }
}

/** 内部コピーの貼り付け (同じ座標系で少しずらして配置) */
let lastCopied: string | null = null;

function pasteInternal(text: string): boolean {
  const { root } = getState();
  if (!root) return setDocument(text, { resetView: true, rightTab: 'edit' });
  let src: SVGSVGElement;
  try {
    src = parseSvg(text);
  } catch {
    return false;
  }
  // コピー内容はルート座標系で保存されているのでルート直下に追加する
  const holder = document.createElementNS(SVG_NS, 'g');
  moveContent(src, holder, root);
  const added = Array.from(holder.children).filter((el) => el.localName !== 'style');
  for (const el of added) {
    prefixIds(el, `c${++idCounter}-`);
    root.appendChild(el);
  }
  setState({ scope: null });
  const S = rootToScreenMatrix(root, new DOMMatrix().translate(10, 10));
  applyScreenTransform(snapshot(added), S);
  setState({ selection: added });
  commit();
  return true;
}

/** 読み込み対象をまとめて処理する */
export async function importItems(items: ImportItem[], mode: ImportMode = getState().importMode) {
  if (!items.length) {
    toast('読み込める画像や SVG が見つかりませんでした', 'error');
    return;
  }
  let first = true;
  for (const item of items) {
    const m: ImportMode = first ? mode : 'add';
    first = false;
    if (item.kind === 'svg') {
      if (isInternalCopy(item.text)) {
        pasteInternal(item.text);
      } else if (m === 'add' && getState().root) {
        if (addSvgAsLayer(item.text, item.name)) toast('SVG をレイヤーとして追加しました', 'success');
      } else {
        if (setDocument(item.text, { name: item.name, resetView: true, rightTab: 'edit' })) toast('SVG を読み込みました', 'success');
      }
    } else {
      await importRaster(item.blob, item.name, m);
    }
  }
}

export async function importRaster(blob: Blob, name: string, mode: ImportMode) {
  let src;
  try {
    src = await loadRaster(blob, name);
  } catch (e) {
    toast(e instanceof Error ? e.message : '画像を読み込めませんでした', 'error');
    return;
  }
  const s = getState();
  if (mode === 'replace' || !s.root) {
    if (s.source) URL.revokeObjectURL(s.source.url);
    setState({ source: src, traceTarget: { type: 'doc' }, fileName: name, rightTab: 'convert', traceStats: null });
    await runTrace(true);
  } else {
    const root = s.root;
    const id = uniqueId(root, 'traced');
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('id', id);
    g.setAttribute('transform', fitTransform({ x: 0, y: 0, width: src.width, height: src.height }, docSize(root)));
    root.appendChild(g);
    setState({ source: src, traceTarget: { type: 'group', id }, rightTab: 'convert', traceStats: null });
    const ok = await runTrace();
    if (!ok && !g.children.length) g.remove();
  }
}

// ---------------------------------------------------------------------------
// トレース

let traceTimer: ReturnType<typeof setTimeout> | null = null;

export function setTraceOptions(patch: Partial<TraceOptions>, preset: string | null = null) {
  setState((s) => ({ traceOptions: { ...s.traceOptions, ...patch }, activePreset: preset }));
  if (traceTimer) clearTimeout(traceTimer);
  traceTimer = setTimeout(() => void runTrace(), 300);
}

/** 現在のソース画像と設定でトレースを実行し、結果をドキュメント (または対象グループ) に反映 */
export async function runTrace(resetView = false): Promise<boolean> {
  const s = getState();
  const src = s.source;
  if (!src) return false;
  const opts = s.traceOptions;
  const t0 = performance.now();
  try {
    let svg: string;
    let pathCount = 0;
    let colors = 0;
    let threshold: number | undefined;
    if (opts.mode === 'embed') {
      svg = await embedSvg(src);
      setState({ tracing: null });
    } else {
      setState({ tracing: { progress: 0, stage: '準備中' } });
      const scale = workingScale(src.width, src.height, opts.quality);
      const img = rasterToImageData(src, scale);
      const result = await traceImage(img, opts, { width: src.width, height: src.height }, (progress, stage) =>
        setState({ tracing: { progress, stage } }),
      );
      svg = result.svg;
      pathCount = result.pathCount;
      colors = result.palette.length;
      threshold = result.threshold;
    }
    if (getState().source !== src) return false; // 別の画像が読み込まれた
    const ok = applyTraceResult(svg, resetView);
    setState({
      tracing: null,
      traceStats: { ms: performance.now() - t0, pathCount, colors, bytes: svg.length, threshold },
    });
    return ok;
  } catch (e) {
    if (e instanceof TraceCancelled) return false;
    setState({ tracing: null });
    toast('変換に失敗しました: ' + (e instanceof Error ? e.message : String(e)), 'error', 6000);
    return false;
  }
}

function applyTraceResult(svg: string, resetView: boolean): boolean {
  const s = getState();
  const target: TraceTarget = s.traceTarget ?? { type: 'doc' };
  if (target.type === 'group' && s.root) {
    const g = s.root.querySelector(`#${CSS.escape(target.id)}`);
    if (g) {
      let src: SVGSVGElement;
      try {
        src = parseSvg(svg);
      } catch {
        return false;
      }
      g.replaceChildren();
      moveContent(src, g, s.root);
      setState({ selection: [g] });
      commit();
      return true;
    }
    toast('変換先のグループが見つからないため、新しいドキュメントとして開きます');
    setState({ traceTarget: { type: 'doc' } });
  }
  return setDocument(svg, { keepSource: true, resetView });
}

// ---------------------------------------------------------------------------
// 選択

function docOrder(a: Element, b: Element) {
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

/** 子孫の重複やルートを除き、文書順に並べる */
export function normalizeSelection(els: Element[]): Element[] {
  const { root } = getState();
  const set = new Set(els.filter((e) => e && root && e !== root && root.contains(e)));
  const out = [...set].filter((el) => {
    let p = el.parentElement;
    while (p) {
      if (set.has(p)) return false;
      p = p.parentElement;
    }
    return true;
  });
  return out.sort(docOrder);
}

export function select(els: Element[], mode: 'replace' | 'toggle' | 'add' = 'replace') {
  const cur = getState().selection;
  let next: Element[];
  if (mode === 'replace') next = els;
  else if (mode === 'add') next = [...cur, ...els];
  else {
    next = [...cur];
    for (const el of els) {
      const i = next.indexOf(el);
      if (i >= 0) next.splice(i, 1);
      else next.push(el);
    }
  }
  setState({ selection: normalizeSelection(next) });
}

export function clearSelection() {
  setState({ selection: [] });
}

/** 選択可能な要素 (スコープ直下の描画要素) */
export function selectableChildren(container: Element): Element[] {
  return Array.from(container.children).filter((c) => isSelectable(c));
}

export function isSelectable(el: Element): boolean {
  const tag = el.localName;
  if (NON_RENDERED.has(tag)) return false;
  return SHAPE_TAGS.has(tag) || tag === 'g' || tag === 'a' || tag === 'svg' || tag === 'switch';
}

export function selectAll() {
  const { root, scope } = getState();
  if (!root) return;
  select(selectableChildren(scope ?? root));
}

export function enterGroup(g: Element) {
  setState({ scope: g, selection: [] });
}

export function exitScope() {
  const { scope, root } = getState();
  if (!scope) {
    clearSelection();
    return;
  }
  const parent = scope.parentElement as Element | null;
  setState({ scope: parent && parent !== root ? parent : null, selection: [scope] });
}

// ---------------------------------------------------------------------------
// 編集

function selected(): Element[] {
  return normalizeSelection(getState().selection);
}

export function deleteSelection() {
  const els = selected();
  if (!els.length) return;
  els.forEach((el) => el.remove());
  setState({ selection: [], hover: null });
  commit();
}

export function duplicateSelection() {
  const { root } = getState();
  const els = selected();
  if (!root || !els.length) return;
  const clones: Element[] = [];
  const last = els[els.length - 1];
  let anchor: Element = last;
  for (const el of els) {
    const c = el.cloneNode(true) as Element;
    prefixIds(c, `c${++idCounter}-`);
    if (el.parentElement === last.parentElement) {
      anchor.after(c);
      anchor = c;
    } else {
      el.after(c);
    }
    clones.push(c);
  }
  applyScreenTransform(snapshot(clones), rootToScreenMatrix(root, new DOMMatrix().translate(10, 10)));
  setState({ selection: clones });
  commit();
}

export function groupSelection() {
  const els = selected();
  if (!els.length) return;
  const parent = els[0].parentElement;
  if (!parent || els.some((e) => e.parentElement !== parent)) {
    toast('同じ階層にある要素だけをグループ化できます', 'error');
    return;
  }
  const g = document.createElementNS(SVG_NS, 'g');
  els[els.length - 1].after(g);
  els.forEach((el) => g.appendChild(el));
  setState({ selection: [g] });
  commit();
}

const INHERITABLE = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'stroke-miterlimit', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'color',
];

export function ungroupSelection() {
  const els = selected().filter((e) => e.localName === 'g');
  if (!els.length) {
    toast('グループを選択してください');
    return;
  }
  const next: Element[] = [];
  for (const g of els) {
    if (g.hasAttribute('clip-path') || g.hasAttribute('mask') || g.hasAttribute('filter')) {
      toast('クリップ・マスク・フィルタ付きのグループは解除できません', 'error');
      next.push(g);
      continue;
    }
    const gt = g.getAttribute('transform');
    const gOpacity = parseFloat(g.getAttribute('opacity') ?? '1');
    const gStyle = (g as SVGElement).style;
    for (const child of Array.from(g.childNodes)) {
      if (child instanceof Element) {
        if (gt) {
          const ct = child.getAttribute('transform');
          child.setAttribute('transform', ct ? `${gt} ${ct}` : gt);
        }
        for (const attr of INHERITABLE) {
          const v = g.getAttribute(attr) ?? gStyle.getPropertyValue(attr);
          if (v && !child.hasAttribute(attr) && !(child as SVGElement).style?.getPropertyValue(attr)) child.setAttribute(attr, v);
        }
        if (gOpacity !== 1) {
          const co = parseFloat(child.getAttribute('opacity') ?? '1');
          child.setAttribute('opacity', formatNumber(co * gOpacity));
        }
        if (isSelectable(child)) next.push(child);
      }
      g.before(child);
    }
    g.remove();
  }
  setState({ selection: next });
  commit();
}

export type OrderOp = 'front' | 'forward' | 'backward' | 'back';

export function reorder(op: OrderOp) {
  const els = selected();
  if (!els.length) return;
  const set = new Set(els);
  if (op === 'front') {
    els.forEach((el) => el.parentElement?.appendChild(el));
  } else if (op === 'back') {
    [...els].reverse().forEach((el) => {
      const p = el.parentElement;
      if (!p) return;
      // defs / style より後ろ (描画順の最背面)
      let first = p.firstElementChild;
      while (first && (NON_RENDERED.has(first.localName) || set.has(first)) && first !== el) first = first.nextElementSibling;
      if (first && first !== el) p.insertBefore(el, first);
    });
  } else if (op === 'forward') {
    [...els].reverse().forEach((el) => {
      let next = el.nextElementSibling;
      while (next && set.has(next)) next = next.nextElementSibling;
      if (next) next.after(el);
    });
  } else {
    els.forEach((el) => {
      let prev = el.previousElementSibling;
      while (prev && set.has(prev)) prev = prev.previousElementSibling;
      if (prev && !NON_RENDERED.has(prev.localName)) prev.before(el);
    });
  }
  commit();
}

function selectionCenter(els: Element[]) {
  const b = screenBounds(els);
  if (!b) return null;
  return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
}

export function flipSelection(axis: 'h' | 'v') {
  const els = selected();
  const c = selectionCenter(els);
  if (!c) return;
  applyScreenTransform(snapshot(els), scaleAbout(c.cx, c.cy, axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1));
  commit();
}

export function rotateSelection(deg: number) {
  const els = selected();
  const c = selectionCenter(els);
  if (!c) return;
  applyScreenTransform(snapshot(els), rotateAbout(c.cx, c.cy, deg));
  commit();
}

/** ルート座標単位で移動 */
export function nudgeSelection(dx: number, dy: number, record = true) {
  const { root } = getState();
  const els = selected();
  if (!root || !els.length) return;
  applyScreenTransform(snapshot(els), rootToScreenMatrix(root, new DOMMatrix().translate(dx, dy)));
  if (record) commit();
  else touch();
}

/** 選択範囲の位置・サイズをルート座標で指定 */
export function setSelectionBounds(next: { x?: number; y?: number; width?: number; height?: number }) {
  const { root } = getState();
  const els = selected();
  if (!root || !els.length) return;
  const b = rootBounds(root, els);
  if (!b) return;
  const x = next.x ?? b.x;
  const y = next.y ?? b.y;
  const sx = next.width !== undefined && b.width > 0 ? next.width / b.width : 1;
  const sy = next.height !== undefined && b.height > 0 ? next.height / b.height : 1;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx === 0 || sy === 0) return;
  const M = new DOMMatrix().translate(x, y).scale(sx, sy).translate(-b.x, -b.y);
  applyScreenTransform(snapshot(els), rootToScreenMatrix(root, M));
  commit();
}

const LEAF_STYLE_PROPS = new Set([
  'fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap',
  'stroke-linejoin', 'font-size', 'font-family', 'font-weight',
]);

/** 選択中の要素 (グループなら中の図形) に属性を設定 */
export function setSelectionAttr(name: string, value: string | null, record = true) {
  const els = selected();
  if (!els.length) return;
  for (const el of els) {
    const targets = LEAF_STYLE_PROPS.has(name) && !SHAPE_TAGS.has(el.localName)
      ? paintableElements(el).filter((e) => e.localName !== 'stop')
      : [el];
    for (const t of targets) {
      if (value === null) {
        t.removeAttribute(name);
        (t as SVGElement).style?.removeProperty(name);
      } else if (name === 'fill' || name === 'stroke') {
        setPaint(t, name, value);
      } else {
        t.setAttribute(name, value);
        if ((t as SVGElement).style?.getPropertyValue(name)) (t as SVGElement).style.setProperty(name, value);
      }
    }
  }
  if (record) commit();
  else touch();
}

export function setTextContent(text: string) {
  const els = selected().filter((e) => e.localName === 'text');
  if (!els.length) return;
  els.forEach((el) => (el.textContent = text));
  commit();
}

// ---------------------------------------------------------------------------
// コピー / 切り取り

function buildClipboardSvg(): string | null {
  const { root } = getState();
  const els = selected();
  if (!root || !els.length) return null;
  const vb = docSize(root);
  const out = document.createElementNS(SVG_NS, 'svg');
  out.setAttribute('xmlns', SVG_NS);
  out.setAttribute('viewBox', [vb.x, vb.y, vb.width, vb.height].map((v) => formatNumber(v)).join(' '));
  out.setAttribute('width', root.getAttribute('width') ?? formatNumber(vb.width));
  out.setAttribute('height', root.getAttribute('height') ?? formatNumber(vb.height));
  const defs = root.querySelector(':scope > defs');
  if (defs) out.appendChild(defs.cloneNode(true));
  const style = root.querySelectorAll(':scope > style');
  style.forEach((s) => out.appendChild(s.cloneNode(true)));
  const rootInv = (root.getScreenCTM() ? new DOMMatrix(matrixArr(root.getScreenCTM()!)) : new DOMMatrix()).inverse();
  for (const el of els) {
    const c = el.cloneNode(true) as Element;
    // ルート座標系での変形に焼き込む
    const parent = el.parentElement as Element | null;
    if (parent && parent !== root) {
      const pm = parent instanceof SVGGraphicsElement && parent.getScreenCTM()
        ? rootInv.multiply(new DOMMatrix(matrixArr(parent.getScreenCTM()!)))
        : new DOMMatrix();
      const t = c.getAttribute('transform');
      const pt = `matrix(${[pm.a, pm.b, pm.c, pm.d, pm.e, pm.f].map((v) => formatNumber(v, 6)).join(' ')})`;
      c.setAttribute('transform', t ? `${pt} ${t}` : pt);
      // 親から継承している色を明示
      const cs = getComputedStyle(el);
      if (!c.getAttribute('fill') && SHAPE_TAGS.has(el.localName)) c.setAttribute('fill', cs.fill);
      if (!c.getAttribute('stroke') && SHAPE_TAGS.has(el.localName) && cs.stroke !== 'none') c.setAttribute('stroke', cs.stroke);
    }
    out.appendChild(c);
  }
  return serializeSvg(out as SVGSVGElement, true);
}

function matrixArr(m: DOMMatrixReadOnly | SVGMatrix) {
  return [m.a, m.b, m.c, m.d, m.e, m.f];
}

export async function copySelection(): Promise<boolean> {
  const text = buildClipboardSvg();
  if (!text) return false;
  lastCopied = text.trim();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast('クリップボードに書き込めませんでした', 'error');
    return false;
  }
  return true;
}

export async function cutSelection() {
  if (await copySelection()) deleteSelection();
}

/** 貼り付け時: 内部コピーかどうか */
export function isInternalCopy(text: string | undefined) {
  return !!text && !!lastCopied && text.trim() === lastCopied;
}

export function markCopied(text: string) {
  lastCopied = text.trim();
}

// ---------------------------------------------------------------------------
// ドキュメント設定

export function setDocAttr(name: 'width' | 'height', value: string) {
  const { root } = getState();
  if (!root) return;
  root.setAttribute(name, value);
  commit();
}

export function setDocViewBox(vb: ViewBox) {
  const { root } = getState();
  if (!root) return;
  setViewBox(root, vb);
  commit();
  requestAnimationFrame(fitView);
}

/** 内容に合わせて余白をトリミング */
export function trimToContent(padding = 0) {
  const { root } = getState();
  if (!root) return;
  const content = selectableChildren(root).filter((el) => el.getAttribute('id') !== BACKGROUND_ID);
  const b = rootBounds(root, content);
  if (!b || b.width <= 0 || b.height <= 0) {
    toast('トリミングする内容がありません');
    return;
  }
  const old = docSize(root);
  const w = parseLength(root.getAttribute('width'));
  const h = parseLength(root.getAttribute('height'));
  const kx = w ? w / old.width : 1;
  const ky = h ? h / old.height : 1;
  const vb = { x: b.x - padding, y: b.y - padding, width: b.width + padding * 2, height: b.height + padding * 2 };
  setViewBox(root, vb);
  root.setAttribute('width', formatNumber(vb.width * kx));
  root.setAttribute('height', formatNumber(vb.height * ky));
  const bg = root.querySelector(`#${BACKGROUND_ID}`);
  if (bg) setRectToViewBox(bg, vb);
  commit();
  requestAnimationFrame(fitView);
}

export const BACKGROUND_ID = 'background-rect';

function setRectToViewBox(rect: Element, vb: ViewBox) {
  rect.setAttribute('x', formatNumber(vb.x));
  rect.setAttribute('y', formatNumber(vb.y));
  rect.setAttribute('width', formatNumber(vb.width));
  rect.setAttribute('height', formatNumber(vb.height));
}

export function getBackground(): string | null {
  const { root } = getState();
  return root?.querySelector(`#${BACKGROUND_ID}`)?.getAttribute('fill') ?? null;
}

export function setBackground(color: string | null) {
  const { root } = getState();
  if (!root) return;
  let rect = root.querySelector(`#${BACKGROUND_ID}`);
  if (color === null) {
    rect?.remove();
  } else {
    if (!rect) {
      rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('id', BACKGROUND_ID);
      let first = root.firstElementChild;
      while (first && NON_RENDERED.has(first.localName)) first = first.nextElementSibling;
      root.insertBefore(rect, first);
    }
    setRectToViewBox(rect, docSize(root));
    rect.setAttribute('fill', color);
  }
  commit();
}

// ---------------------------------------------------------------------------
// 整理

/** ルート座標で面積が minArea 未満の図形を削除 */
export function removeSmallShapes(minArea: number): number {
  const { root } = getState();
  if (!root) return 0;
  const shapes = paintableElements(root).filter(
    (el) => SHAPE_TAGS.has(el.localName) && el.localName !== 'text' && !el.closest('defs,symbol,pattern,marker'),
  );
  const victims: Element[] = [];
  for (const el of shapes) {
    const b = rootBounds(root, [el]);
    if (b && b.width * b.height < minArea) victims.push(el);
  }
  victims.forEach((el) => el.remove());
  if (victims.length) {
    setState({ selection: [] });
    commit();
  }
  return victims.length;
}

/** 隣り合う同じ属性のパスを 1 つにまとめる */
export function mergeAdjacentPaths(): number {
  const { root } = getState();
  if (!root) return 0;
  let merged = 0;
  const key = (el: Element) =>
    Array.from(el.attributes)
      .filter((a) => a.name !== 'd' && a.name !== 'id')
      .map((a) => `${a.name}=${a.value}`)
      .sort()
      .join('|');
  const visit = (parent: Element) => {
    let prev: Element | null = null;
    let prevKey = '';
    for (const child of Array.from(parent.children)) {
      if (child.localName === 'path' && !child.getAttribute('id')) {
        const k = key(child);
        if (prev && k === prevKey) {
          prev.setAttribute('d', (prev.getAttribute('d') ?? '') + ' ' + (child.getAttribute('d') ?? ''));
          child.remove();
          merged++;
          continue;
        }
        prev = child;
        prevKey = k;
      } else {
        prev = null;
        if (child.children.length && !NON_RENDERED.has(child.localName)) visit(child);
      }
    }
  };
  visit(root);
  if (merged) {
    setState({ selection: [] });
    commit();
  }
  return merged;
}

/** SVGO で最適化 */
export async function optimizeDocument(precision: number) {
  const { root } = getState();
  if (!root) return;
  const before = serializeSvg(root, false);
  const { optimizeSvg } = await import('../lib/svg/optimize');
  try {
    const after = optimizeSvg(before, precision);
    if (setDocument(after, { keepSource: true })) {
      const pct = Math.round((1 - after.length / before.length) * 100);
      toast(`最適化しました (${pct > 0 ? `${pct}% 削減` : 'サイズ変化なし'})`, 'success');
    }
  } catch (e) {
    toast('最適化に失敗しました: ' + (e instanceof Error ? e.message : String(e)), 'error');
  }
}

// ---------------------------------------------------------------------------
// 図形の作成

export function createShape(tag: 'rect' | 'ellipse' | 'line' | 'text', attrs: Record<string, string>): Element | null {
  const { root, scope } = getState();
  if (!root) return null;
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  (scope ?? root).appendChild(el);
  return el;
}

/** 現在のドキュメントの文字列 */
export function currentSvgText(pretty = true): string {
  const { root } = getState();
  return root ? serializeSvg(root, pretty) : '';
}

/** 新規ドキュメント (白紙) */
export function blankDocument(width = 800, height = 600) {
  setDocument(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"></svg>`,
    { name: 'drawing', resetView: true, rightTab: 'edit' },
  );
}
