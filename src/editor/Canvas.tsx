import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEditor, getState, setState, type Tool } from './store';
import {
  commit, createShape, enterGroup, fitView, isSelectable, normalizeSelection, registerMountPoint, select,
  selectableChildren, setViewportSize, touch, zoomBy,
} from './actions';
import { docSize } from '../lib/svg/parse';
import {
  applyScreenTransform, quadBounds, restoreSnapshot, screenBounds, screenCTM, screenQuad, snapshot,
  type Rect, type TransformSnapshot,
} from '../lib/svg/geometry';
import { formatNumber } from '../lib/svg/parse';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

type Drag =
  | { kind: 'pan'; sx: number; sy: number; panX: number; panY: number }
  | { kind: 'move'; sx: number; sy: number; snaps: TransformSnapshot[]; moved: boolean }
  | { kind: 'resize'; handle: Handle; sx: number; sy: number; bounds: Rect; snaps: TransformSnapshot[]; moved: boolean }
  | { kind: 'marquee'; sx: number; sy: number; x: number; y: number; mode: 'replace' | 'toggle'; base: Element[] }
  | { kind: 'create'; tool: Tool; el: Element; p0: DOMPoint; inv: DOMMatrix; unit: number };

interface OverlayGeom {
  hover: string | null;
  quads: string[];
  bounds: Rect | null;
  scope: Rect | null;
  original: Rect | null;
  origin: { x: number; y: number };
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
};

function isEditableTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

export function Canvas() {
  const root = useEditor((s) => s.root);
  const rootVersion = useEditor((s) => s.rootVersion);
  const revision = useEditor((s) => s.revision);
  const zoom = useEditor((s) => s.zoom);
  const panX = useEditor((s) => s.panX);
  const panY = useEditor((s) => s.panY);
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const hover = useEditor((s) => s.hover);
  const scope = useEditor((s) => s.scope);
  const source = useEditor((s) => s.source);
  const traceTarget = useEditor((s) => s.traceTarget);
  const showOriginal = useEditor((s) => s.showOriginal);
  const originalOpacity = useEditor((s) => s.originalOpacity);

  const viewportRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** ポインタキャプチャ中は click/dblclick の target がビューポートになるため、押下時の要素を覚えておく */
  const downTargetRef = useRef<EventTarget | null>(null);
  const spaceRef = useRef(false);
  const [tick, setTick] = useState(0);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [geom, setGeom] = useState<OverlayGeom | null>(null);
  const [panning, setPanning] = useState(false);

  // シャドウ DOM を用意 (SVG 内の <style> がアプリに影響しないように)
  useLayoutEffect(() => {
    const host = hostRef.current!;
    const sr = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    if (!wrapRef.current) {
      const style = document.createElement('style');
      style.textContent = '.wrap{width:100%;height:100%}.wrap>svg{display:block;width:100%;height:100%;user-select:none}';
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      sr.append(style, wrap);
      wrapRef.current = wrap;
    }
    registerMountPoint(wrapRef.current);
    return () => registerMountPoint(null);
  }, []);

  // ビューポートのサイズ
  useEffect(() => {
    const vp = viewportRef.current!;
    const ro = new ResizeObserver(() => {
      const r = vp.getBoundingClientRect();
      setViewportSize(r.width, r.height);
      setTick((t) => t + 1);
    });
    ro.observe(vp);
    const r = vp.getBoundingClientRect();
    setViewportSize(r.width, r.height);
    return () => ro.disconnect();
  }, []);

  // 初回表示時にフィット
  useEffect(() => {
    if (root) requestAnimationFrame(fitView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!root]);

  const size = root ? docSize(root) : { x: 0, y: 0, width: 0, height: 0 };

  // オーバーレイの計算 (DOM 反映後)
  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp || !root || !root.isConnected) {
      setGeom(null);
      return;
    }
    const o = vp.getBoundingClientRect();
    const toStr = (q: DOMPoint[]) => q.map((p) => `${p.x - o.left},${p.y - o.top}`).join(' ');
    const sel = normalizeSelection(selection);
    const quads: string[] = [];
    for (const el of sel.slice(0, 400)) {
      const q = screenQuad(el);
      if (q) quads.push(toStr(q));
    }
    let bounds = screenBounds(sel);
    if (bounds) bounds = { ...bounds, x: bounds.x - o.left, y: bounds.y - o.top };
    let hoverStr: string | null = null;
    if (hover && hover.isConnected && !sel.includes(hover)) {
      const q = screenQuad(hover);
      if (q) hoverStr = toStr(q);
    }
    let scopeRect: Rect | null = null;
    if (scope && scope.isConnected) {
      const q = screenQuad(scope);
      if (q) {
        const b = quadBounds(q);
        scopeRect = { ...b, x: b.x - o.left, y: b.y - o.top };
      }
    }
    let original: Rect | null = null;
    if (showOriginal && source) {
      const target =
        traceTarget?.type === 'group' ? root.querySelector(`#${CSS.escape(traceTarget.id)}`) : root;
      if (target) {
        const m = screenCTM(target);
        const p0 = m.transformPoint(new DOMPoint(0, 0));
        const p1 = m.transformPoint(new DOMPoint(source.width, source.height));
        original = { x: p0.x - o.left, y: p0.y - o.top, width: p1.x - p0.x, height: p1.y - p0.y };
      }
    }
    setGeom({ hover: hoverStr, quads, bounds, scope: scopeRect, original, origin: { x: o.left, y: o.top } });
  }, [root, rootVersion, revision, selection, hover, scope, zoom, panX, panY, tick, showOriginal, source, traceTarget]);

  // ---------------------------------------------------------------------
  // ホイール (ズーム / スクロール)

  useEffect(() => {
    const vp = viewportRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!getState().root) return;
      e.preventDefault();
      const r = vp.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      // マウスホイール (行単位 or 大きな縦スクロール) とピンチはズーム、トラックパッドのスクロールはパン
      const isMouseWheel = e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 50 && e.deltaX === 0 && Number.isInteger(e.deltaY));
      if (e.ctrlKey || e.metaKey || isMouseWheel) {
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        zoomBy(Math.exp(-dy * (e.ctrlKey && !isMouseWheel ? 0.01 : 0.0015)), cx, cy);
      } else {
        const s = getState();
        setState({ panX: s.panX - e.deltaX, panY: s.panY - e.deltaY });
      }
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  // スペースキーで一時的にパン
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditableTarget(e.target)) {
        if (!spaceRef.current) {
          spaceRef.current = true;
          setPanning(true);
        }
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceRef.current = false;
        setPanning(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // ---------------------------------------------------------------------
  // ヒットテスト

  const pick = useCallback((target: EventTarget | null, deep: boolean, exitScope = false): Element | null => {
    const { root, scope } = getState();
    if (!root || !(target instanceof Element) || target === root || !root.contains(target)) return null;
    let el: Element | null = target;
    if (el.localName === 'tspan' || el.localName === 'textPath') el = el.closest('text');
    if (!el) return null;
    if (deep) {
      while (el && el !== root && !isSelectable(el)) el = el.parentElement;
      return el && el !== root ? el : null;
    }
    const container = scope && scope.contains(el) ? scope : root;
    if (exitScope && container !== scope && scope) setState({ scope: null });
    let cur: Element | null = el;
    while (cur && cur.parentElement !== container) cur = cur.parentElement;
    return cur && isSelectable(cur) ? cur : null;
  }, []);

  const targetOf = (e: React.PointerEvent | React.MouseEvent) =>
    (e.nativeEvent.composedPath()[0] as EventTarget | undefined) ?? e.target;

  // ---------------------------------------------------------------------
  // ポインタ操作

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = getState();
    if (!s.root) return;
    downTargetRef.current = targetOf(e);
    const vp = viewportRef.current!;
    if (e.button === 1 || (e.button === 0 && (spaceRef.current || s.tool === 'pan'))) {
      e.preventDefault();
      vp.setPointerCapture(e.pointerId);
      dragRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, panX: s.panX, panY: s.panY };
      setPanning(true);
      return;
    }
    if (e.button !== 0) return;
    vp.setPointerCapture(e.pointerId);

    // 図形の作成
    if (s.tool === 'rect' || s.tool === 'ellipse' || s.tool === 'line' || s.tool === 'text') {
      const container = s.scope ?? s.root;
      const inv = screenCTM(container).inverse();
      const p0 = inv.transformPoint(new DOMPoint(e.clientX, e.clientY));
      const vb = docSize(s.root);
      const unit = Math.max(vb.width, vb.height) / 800;
      const f = (v: number) => formatNumber(v, 2);
      let el: Element | null = null;
      if (s.tool === 'rect') el = createShape('rect', { x: f(p0.x), y: f(p0.y), width: '0', height: '0', fill: '#4f7cff' });
      else if (s.tool === 'ellipse') el = createShape('ellipse', { cx: f(p0.x), cy: f(p0.y), rx: '0', ry: '0', fill: '#ff8a3d' });
      else if (s.tool === 'line')
        el = createShape('line', {
          x1: f(p0.x), y1: f(p0.y), x2: f(p0.x), y2: f(p0.y), stroke: '#1f2328', 'stroke-width': f(3 * unit), 'stroke-linecap': 'round',
        });
      else {
        el = createShape('text', { x: f(p0.x), y: f(p0.y), 'font-size': f(32 * unit), fill: '#1f2328', 'font-family': 'sans-serif' });
        if (el) {
          el.textContent = 'テキスト';
          setState({ selection: [el], tool: 'select', rightTab: 'edit' });
          commit();
          setTimeout(() => window.dispatchEvent(new CustomEvent('focus-text-input')), 50);
        }
        return;
      }
      if (el) {
        dragRef.current = { kind: 'create', tool: s.tool, el, p0, inv, unit };
        touch();
      }
      return;
    }

    // ハンドル
    const handle = (e.target as Element).getAttribute?.('data-handle') as Handle | null;
    if (handle && s.selection.length) {
      const sel = normalizeSelection(s.selection);
      const b = screenBounds(sel);
      if (b) {
        dragRef.current = { kind: 'resize', handle, sx: e.clientX, sy: e.clientY, bounds: b, snaps: snapshot(sel), moved: false };
        return;
      }
    }

    const deep = e.ctrlKey || e.metaKey;
    const hit = pick(targetOf(e), deep, true);
    if (hit) {
      if (e.shiftKey) {
        select([hit], 'toggle');
      } else if (!s.selection.includes(hit)) {
        select([hit]);
      }
      const sel = normalizeSelection(getState().selection);
      if (sel.includes(hit)) {
        dragRef.current = { kind: 'move', sx: e.clientX, sy: e.clientY, snaps: snapshot(sel), moved: false };
      }
    } else {
      const mode = e.shiftKey ? 'toggle' : 'replace';
      if (mode === 'replace') select([]);
      dragRef.current = { kind: 'marquee', sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, mode, base: getState().selection };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const s = getState();
    if (!d) {
      if (s.tool === 'select' && !spaceRef.current) {
        const h = pick(targetOf(e), e.ctrlKey || e.metaKey);
        if (h !== s.hover) setState({ hover: h });
      }
      return;
    }
    if (d.kind === 'pan') {
      setState({ panX: d.panX + e.clientX - d.sx, panY: d.panY + e.clientY - d.sy });
    } else if (d.kind === 'move') {
      let dx = e.clientX - d.sx;
      let dy = e.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) < 3) return;
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      d.moved = true;
      applyScreenTransform(d.snaps, new DOMMatrix().translate(dx, dy));
      setTick((t) => t + 1);
    } else if (d.kind === 'resize') {
      const b = d.bounds;
      let x0 = b.x, y0 = b.y, x1 = b.x + b.width, y1 = b.y + b.height;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (d.handle.includes('w')) x0 += dx;
      if (d.handle.includes('e')) x1 += dx;
      if (d.handle.includes('n')) y0 += dy;
      if (d.handle.includes('s')) y1 += dy;
      let sx = b.width > 0 ? (x1 - x0) / b.width : 1;
      let sy = b.height > 0 ? (y1 - y0) / b.height : 1;
      if (e.shiftKey) {
        // 縦横比を保持
        if (d.handle.length === 2) {
          const k = Math.max(Math.abs(sx), Math.abs(sy));
          sx = Math.sign(sx || 1) * k;
          sy = Math.sign(sy || 1) * k;
        } else if (d.handle === 'n' || d.handle === 's') sx = Math.abs(sy);
        else sy = Math.abs(sx);
      }
      if (Math.abs(sx) < 0.001) sx = 0.001;
      if (Math.abs(sy) < 0.001) sy = 0.001;
      let ax = d.handle.includes('w') ? b.x + b.width : d.handle.includes('e') ? b.x : b.x + b.width / 2;
      let ay = d.handle.includes('n') ? b.y + b.height : d.handle.includes('s') ? b.y : b.y + b.height / 2;
      if (e.altKey) {
        ax = b.x + b.width / 2;
        ay = b.y + b.height / 2;
      }
      d.moved = true;
      applyScreenTransform(d.snaps, new DOMMatrix().translate(ax, ay).scale(sx, sy).translate(-ax, -ay));
      setTick((t) => t + 1);
    } else if (d.kind === 'marquee') {
      d.x = e.clientX;
      d.y = e.clientY;
      const o = viewportRef.current!.getBoundingClientRect();
      const r = {
        x: Math.min(d.sx, d.x), y: Math.min(d.sy, d.y), width: Math.abs(d.x - d.sx), height: Math.abs(d.y - d.sy),
      };
      setMarquee({ ...r, x: r.x - o.left, y: r.y - o.top });
      if (r.width > 2 || r.height > 2) {
        const container = s.scope ?? s.root!;
        const hits = selectableChildren(container).filter((el) => {
          const q = screenQuad(el);
          if (!q) return false;
          const qb = quadBounds(q);
          return qb.x < r.x + r.width && qb.x + qb.width > r.x && qb.y < r.y + r.height && qb.y + qb.height > r.y;
        });
        if (d.mode === 'replace') setState({ selection: normalizeSelection(hits) });
        else {
          const next = [...d.base];
          for (const h of hits) {
            const i = next.indexOf(h);
            if (i >= 0) next.splice(i, 1);
            else next.push(h);
          }
          setState({ selection: normalizeSelection(next) });
        }
      }
    } else if (d.kind === 'create') {
      const p = d.inv.transformPoint(new DOMPoint(e.clientX, e.clientY));
      let w = p.x - d.p0.x;
      let h = p.y - d.p0.y;
      const f = (v: number) => formatNumber(v, 2);
      if (d.tool === 'line') {
        if (e.shiftKey) {
          // 45° 単位にスナップ
          const ang = Math.round(Math.atan2(h, w) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(w, h);
          w = Math.cos(ang) * len;
          h = Math.sin(ang) * len;
        }
        d.el.setAttribute('x2', f(d.p0.x + w));
        d.el.setAttribute('y2', f(d.p0.y + h));
      } else {
        if (e.shiftKey) {
          const m = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * m;
          h = Math.sign(h || 1) * m;
        }
        const x = Math.min(d.p0.x, d.p0.x + w);
        const y = Math.min(d.p0.y, d.p0.y + h);
        if (d.tool === 'rect') {
          d.el.setAttribute('x', f(x));
          d.el.setAttribute('y', f(y));
          d.el.setAttribute('width', f(Math.abs(w)));
          d.el.setAttribute('height', f(Math.abs(h)));
        } else {
          d.el.setAttribute('cx', f(x + Math.abs(w) / 2));
          d.el.setAttribute('cy', f(y + Math.abs(h) / 2));
          d.el.setAttribute('rx', f(Math.abs(w) / 2));
          d.el.setAttribute('ry', f(Math.abs(h) / 2));
        }
      }
      setTick((t) => t + 1);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = dragRef.current;
    dragRef.current = null;
    try {
      viewportRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    if (!d) return;
    if (d.kind === 'pan') {
      setPanning(spaceRef.current);
    } else if (d.kind === 'move' || d.kind === 'resize') {
      if (cancelled) {
        restoreSnapshot(d.snaps);
        touch();
      } else if (d.moved) commit();
    } else if (d.kind === 'marquee') {
      setMarquee(null);
    } else if (d.kind === 'create') {
      const el = d.el;
      const f = (v: number) => formatNumber(v, 2);
      const u = d.unit;
      // ほとんどドラッグしなかった場合は既定サイズ
      if (d.tool === 'rect' && parseFloat(el.getAttribute('width') ?? '0') < 2 * u && parseFloat(el.getAttribute('height') ?? '0') < 2 * u) {
        el.setAttribute('width', f(120 * u));
        el.setAttribute('height', f(80 * u));
      } else if (d.tool === 'ellipse' && parseFloat(el.getAttribute('rx') ?? '0') < u) {
        el.setAttribute('cx', f(d.p0.x + 50 * u));
        el.setAttribute('cy', f(d.p0.y + 50 * u));
        el.setAttribute('rx', f(50 * u));
        el.setAttribute('ry', f(50 * u));
      } else if (d.tool === 'line') {
        const len = Math.hypot(
          parseFloat(el.getAttribute('x2')!) - parseFloat(el.getAttribute('x1')!),
          parseFloat(el.getAttribute('y2')!) - parseFloat(el.getAttribute('y1')!),
        );
        if (len < 2 * u) el.setAttribute('x2', f(d.p0.x + 120 * u));
      }
      setState({ selection: [el], tool: 'select' });
      commit();
    }
  };

  const onDoubleClick = () => {
    const s = getState();
    if (!s.root || s.tool !== 'select') return;
    const target = downTargetRef.current;
    const hit = pick(target, false);
    if (!hit) return;
    if (hit.localName === 'g' || hit.localName === 'a' || hit.localName === 'svg' || hit.localName === 'switch') {
      enterGroup(hit);
      // 中の要素を選択
      const inner = pick(target, false);
      if (inner) select([inner]);
    } else if (hit.localName === 'text') {
      setState({ rightTab: 'edit' });
      setTimeout(() => window.dispatchEvent(new CustomEvent('focus-text-input')), 50);
    }
  };

  const cursor =
    panning || tool === 'pan'
      ? dragRef.current?.kind === 'pan' ? 'grabbing' : 'grab'
      : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair';

  return (
    <div
      ref={viewportRef}
      className={'viewport' + (root ? '' : ' empty')}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e)}
      onPointerCancel={(e) => endDrag(e, true)}
      onPointerLeave={() => !dragRef.current && getState().hover && setState({ hover: null })}
      onDoubleClick={onDoubleClick}
      onClickCapture={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="stage"
        style={{
          left: panX,
          top: panY,
          width: size.width * zoom,
          height: size.height * zoom,
          display: root ? 'block' : 'none',
        }}
      >
        <div ref={hostRef} className="stage-host" />
      </div>
      {geom && (
        <>
          {geom.original && source && (
            <img
              className="original-overlay"
              src={source.url}
              alt=""
              style={{
                left: geom.original.x,
                top: geom.original.y,
                width: geom.original.width,
                height: geom.original.height,
                opacity: originalOpacity,
              }}
            />
          )}
          <svg className="overlay" width="100%" height="100%">
            {geom.scope && (
              <rect
                className="scope-rect"
                x={geom.scope.x - 4}
                y={geom.scope.y - 4}
                width={geom.scope.width + 8}
                height={geom.scope.height + 8}
              />
            )}
            {geom.hover && <polygon className="hover-quad" points={geom.hover} />}
            {geom.quads.map((q, i) => (
              <polygon key={i} className="sel-quad" points={q} />
            ))}
            {geom.bounds && tool === 'select' && (
              <g>
                <rect
                  className="sel-bounds"
                  x={geom.bounds.x}
                  y={geom.bounds.y}
                  width={geom.bounds.width}
                  height={geom.bounds.height}
                />
                {HANDLES.map((h) => {
                  const b = geom.bounds!;
                  const x = h.includes('w') ? b.x : h.includes('e') ? b.x + b.width : b.x + b.width / 2;
                  const y = h.includes('n') ? b.y : h.includes('s') ? b.y + b.height : b.y + b.height / 2;
                  if ((h === 'n' || h === 's') && b.width < 24) return null;
                  if ((h === 'e' || h === 'w') && b.height < 24) return null;
                  return (
                    <rect
                      key={h}
                      data-handle={h}
                      className="handle"
                      x={x - 4.5}
                      y={y - 4.5}
                      width={9}
                      height={9}
                      style={{ cursor: HANDLE_CURSOR[h] }}
                    />
                  );
                })}
              </g>
            )}
            {marquee && (
              <rect className="marquee" x={marquee.x} y={marquee.y} width={marquee.width} height={marquee.height} />
            )}
          </svg>
        </>
      )}
    </div>
  );
}
