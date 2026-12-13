/**
 * 座標変換・バウンディングボックス・変形の適用
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function toDOMMatrix(m: DOMMatrixReadOnly | SVGMatrix | null | undefined): DOMMatrix {
  if (!m) return new DOMMatrix();
  return new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]);
}

export function screenCTM(el: Element): DOMMatrix {
  return toDOMMatrix((el as SVGGraphicsElement).getScreenCTM?.());
}

/** 要素のローカル transform 属性の行列 */
export function localMatrix(el: Element): DOMMatrix {
  const list = (el as SVGGraphicsElement).transform?.baseVal;
  let m = new DOMMatrix();
  if (!list) return m;
  // consolidate() は属性を書き換えてしまうので使わない
  for (let i = 0; i < list.numberOfItems; i++) m = m.multiply(toDOMMatrix(list.getItem(i).matrix));
  return m;
}

export function safeBBox(el: Element): DOMRect | null {
  try {
    const b = (el as SVGGraphicsElement).getBBox();
    return new DOMRect(b.x, b.y, b.width, b.height);
  } catch {
    return null;
  }
}

/** bbox の4隅をスクリーン座標に変換した四角形 */
export function screenQuad(el: Element): DOMPoint[] | null {
  const b = safeBBox(el);
  if (!b) return null;
  const m = screenCTM(el);
  return [
    m.transformPoint(new DOMPoint(b.x, b.y)),
    m.transformPoint(new DOMPoint(b.x + b.width, b.y)),
    m.transformPoint(new DOMPoint(b.x + b.width, b.y + b.height)),
    m.transformPoint(new DOMPoint(b.x, b.y + b.height)),
  ];
}

export function quadBounds(points: DOMPoint[]): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** 要素群のスクリーン座標での外接矩形 */
export function screenBounds(els: Element[]): Rect | null {
  const rects: Rect[] = [];
  for (const el of els) {
    const q = screenQuad(el);
    if (q) rects.push(quadBounds(q));
  }
  return unionRects(rects);
}

/** スクリーン座標 → ルート (viewBox) 座標 */
export function screenToRoot(root: SVGSVGElement, x: number, y: number): DOMPoint {
  return screenCTM(root).inverse().transformPoint(new DOMPoint(x, y));
}

/** 要素群のルート座標での外接矩形 */
export function rootBounds(root: SVGSVGElement, els: Element[]): Rect | null {
  const inv = screenCTM(root).inverse();
  const rects: Rect[] = [];
  for (const el of els) {
    const q = screenQuad(el);
    if (q) rects.push(quadBounds(q.map((p) => inv.transformPoint(p))));
  }
  return unionRects(rects);
}

export function fmt(v: number, digits = 4): string {
  const m = Math.pow(10, digits);
  const r = Math.round(v * m) / m;
  return Object.is(r, -0) ? '0' : String(r);
}

export function matrixToTransform(m: DOMMatrix): string | null {
  const isIdentity = Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.d - 1) < 1e-9;
  if (isIdentity) {
    if (Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9) return null;
    return `translate(${fmt(m.e)} ${fmt(m.f)})`;
  }
  return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map((v) => fmt(v, 6)).join(' ')})`;
}

export function setTransform(el: Element, m: DOMMatrix) {
  const t = matrixToTransform(m);
  if (t) el.setAttribute('transform', t);
  else el.removeAttribute('transform');
}

/** ドラッグ開始時の状態 */
export interface TransformSnapshot {
  el: Element;
  /** 親のスクリーン CTM */
  parent: DOMMatrix;
  parentInv: DOMMatrix;
  local: DOMMatrix;
  attr: string | null;
}

export function snapshot(els: Element[]): TransformSnapshot[] {
  return els.map((el) => {
    const parent = el.parentElement ? screenCTM(el.parentElement) : new DOMMatrix();
    return { el, parent, parentInv: parent.inverse(), local: localMatrix(el), attr: el.getAttribute('transform') };
  });
}

/**
 * スクリーン座標系での変形 S を要素に適用する:
 *  new_local = P⁻¹ · S · P · local
 */
export function applyScreenTransform(snaps: TransformSnapshot[], S: DOMMatrix) {
  for (const s of snaps) {
    const k = s.parentInv.multiply(S).multiply(s.parent);
    setTransform(s.el, k.multiply(s.local));
  }
}

export function restoreSnapshot(snaps: TransformSnapshot[]) {
  for (const s of snaps) {
    if (s.attr === null) s.el.removeAttribute('transform');
    else s.el.setAttribute('transform', s.attr);
  }
}

/** ルート座標系での変形をスクリーン座標系に変換 */
export function rootToScreenMatrix(root: SVGSVGElement, M: DOMMatrix): DOMMatrix {
  const R = screenCTM(root);
  return R.multiply(M).multiply(R.inverse());
}

/** 点 (cx, cy) を中心に拡大縮小する行列 */
export function scaleAbout(cx: number, cy: number, sx: number, sy: number): DOMMatrix {
  return new DOMMatrix().translate(cx, cy).scale(sx, sy).translate(-cx, -cy);
}

export function rotateAbout(cx: number, cy: number, deg: number): DOMMatrix {
  return new DOMMatrix().translate(cx, cy).rotate(deg).translate(-cx, -cy);
}
