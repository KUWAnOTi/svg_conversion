import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown, ChevronRight, Circle, Eye, EyeOff, Folder, Image, Link, Minus, Pentagon, Spline, Square, Type, Code2,
} from 'lucide-react';
import { useEditor, setState } from '../store';
import { commit, isSelectable, select } from '../actions';
import { normalizeColor } from '../../lib/svg/colors';
import { tagLabel } from './EditPanel';

const MAX_ROWS_PER_LEVEL = 400;

const ICONS: Record<string, ReactNode> = {
  path: <Spline size={13} />,
  rect: <Square size={13} />,
  circle: <Circle size={13} />,
  ellipse: <Circle size={13} />,
  line: <Minus size={13} />,
  polyline: <Pentagon size={13} />,
  polygon: <Pentagon size={13} />,
  text: <Type size={13} />,
  image: <Image size={13} />,
  use: <Link size={13} />,
  a: <Link size={13} />,
  g: <Folder size={13} />,
  svg: <Code2 size={13} />,
  foreignObject: <Code2 size={13} />,
};

const CONTAINERS = new Set(['g', 'a', 'svg', 'switch']);

interface Row {
  el: Element | null;
  depth: number;
  more?: number;
}

export function LayersPanel() {
  const root = useEditor((s) => s.root);
  const revision = useEditor((s) => s.revision);
  const rootVersion = useEditor((s) => s.rootVersion);
  const selection = useEditor((s) => s.selection);
  const [expanded, setExpanded] = useState<Set<Element>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => setExpanded(new Set()), [rootVersion]);

  // 選択された要素の親を展開
  useEffect(() => {
    if (!root) return;
    const need: Element[] = [];
    for (const el of selection) {
      let p = el.parentElement as Element | null;
      while (p && p !== root) {
        if (!expanded.has(p)) need.push(p);
        p = p.parentElement;
      }
    }
    if (need.length) setExpanded((prev) => new Set([...prev, ...need]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, root]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    if (!root) return out;
    const walk = (parent: Element, depth: number) => {
      const kids = Array.from(parent.children).filter(isSelectable).reverse(); // 前面が上
      kids.slice(0, MAX_ROWS_PER_LEVEL).forEach((el) => {
        out.push({ el, depth });
        if (CONTAINERS.has(el.localName) && expanded.has(el)) walk(el, depth + 1);
      });
      if (kids.length > MAX_ROWS_PER_LEVEL) out.push({ el: null, depth, more: kids.length - MAX_ROWS_PER_LEVEL });
    };
    walk(root, 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, revision, rootVersion, expanded]);

  useEffect(() => {
    const el = listRef.current?.querySelector('.layer-row.selected');
    el?.scrollIntoView({ block: 'nearest' });
  }, [selection]);

  if (!root) return <div className="layers-empty muted small">要素はまだありません</div>;

  const selSet = new Set(selection);
  const toggle = (el: Element) =>
    setExpanded((prev) => {
      const n = new Set(prev);
      if (n.has(el)) n.delete(el);
      else n.add(el);
      return n;
    });

  return (
    <div className="layers" ref={listRef}>
      {rows.length === 0 && <div className="layers-empty muted small">要素はまだありません</div>}
      {rows.map((row, i) => {
        if (!row.el) {
          return (
            <div key={`more-${i}`} className="layer-more muted small" style={{ paddingLeft: 8 + row.depth * 14 }}>
              …ほか {row.more} 件
            </div>
          );
        }
        const el = row.el;
        const tag = el.localName;
        const isContainer = CONTAINERS.has(tag) && Array.from(el.children).some(isSelectable);
        const hidden = el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden';
        const fill = tag === 'g' ? null : normalizeColor(el.isConnected ? getComputedStyle(el).fill : null);
        const stroke = tag === 'g' ? null : normalizeColor(el.isConnected ? getComputedStyle(el).stroke : null);
        const label =
          el.getAttribute('id') ||
          (tag === 'text' ? `“${(el.textContent ?? '').trim().slice(0, 24)}”` : tagLabel(tag));
        return (
          <div
            key={i}
            className={'layer-row' + (selSet.has(el) ? ' selected' : '') + (hidden ? ' hidden' : '')}
            style={{ paddingLeft: 4 + row.depth * 14 }}
            onClick={(e) => {
              const parent = el.parentElement as Element | null;
              setState({ scope: parent && parent !== root ? parent : null });
              select([el], e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace');
            }}
            onMouseEnter={() => setState({ hover: el })}
            onMouseLeave={() => setState({ hover: null })}
          >
            <span
              className="layer-twisty"
              onClick={(e) => {
                e.stopPropagation();
                if (isContainer) toggle(el);
              }}
            >
              {isContainer ? expanded.has(el) ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
            </span>
            <span className="layer-icon">{ICONS[tag] ?? <Square size={13} />}</span>
            {(fill || stroke) && (
              <span
                className="layer-swatch"
                style={{ background: fill ?? 'transparent', borderColor: stroke ?? 'var(--border-strong)' }}
              />
            )}
            <span className="layer-label">{label}</span>
            <button
              type="button"
              className="layer-eye"
              title={hidden ? '表示する' : '隠す'}
              onClick={(e) => {
                e.stopPropagation();
                if (hidden) {
                  el.removeAttribute('display');
                  if (el.getAttribute('visibility') === 'hidden') el.removeAttribute('visibility');
                } else el.setAttribute('display', 'none');
                commit();
              }}
            >
              {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
        );
      })}
    </div>
  );
}
