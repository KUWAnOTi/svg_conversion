import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignEndHorizontal, ArrowDownToLine, ArrowUpToLine, ChevronDown, ChevronUp, Copy, Crop, FlipHorizontal2,
  FlipVertical2, Group, MousePointerClick, RotateCcw, RotateCw, Sparkles, Trash2, Ungroup,
} from 'lucide-react';
import { useEditor, toast } from '../store';
import {
  commit, deleteSelection, duplicateSelection, flipSelection, getBackground, groupSelection,
  mergeAdjacentPaths, normalizeSelection, optimizeDocument, removeSmallShapes, reorder, rotateSelection, select,
  setBackground, setDocAttr, setDocViewBox, setSelectionAttr, setSelectionBounds, setTextContent, trimToContent,
  ungroupSelection,
} from '../actions';
import { docSize, SHAPE_TAGS } from '../../lib/svg/parse';
import { rootBounds } from '../../lib/svg/geometry';
import {
  elementsWithColor, extractPalette, mergeSimilarColors, normalizeColor, paintableElements, replaceColor,
} from '../../lib/svg/colors';
import { ColorInput, IconButton, NumberInput, Section, Slider, TextInput, Toggle } from '../ui';

const TAG_LABEL: Record<string, string> = {
  path: 'パス', rect: '四角形', circle: '円', ellipse: '楕円', line: '線', polyline: '折れ線', polygon: '多角形',
  text: 'テキスト', image: '画像', use: '参照 (use)', g: 'グループ', a: 'リンク', svg: 'SVG', foreignObject: '埋め込みHTML',
};

export function tagLabel(tag: string) {
  return TAG_LABEL[tag] ?? tag;
}

export function EditPanel() {
  const root = useEditor((s) => s.root);
  const selection = useEditor((s) => s.selection);
  const hasSelection = useMemo(() => normalizeSelection(selection).length > 0, [selection]);
  if (!root) {
    return (
      <div className="panel-empty">
        <MousePointerClick size={28} strokeWidth={1.5} />
        <p>画像や SVG を読み込むと、ここで選択した図形の色・線・位置などを編集できます。</p>
      </div>
    );
  }
  return (
    <div className="panel-scroll">
      {hasSelection ? <SelectionSection /> : <DocumentSection />}
      <PaletteSection />
      <CleanupSection />
      {hasSelection && <DocumentSection collapsed />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function firstLeaf(el: Element): Element {
  if (SHAPE_TAGS.has(el.localName)) return el;
  return paintableElements(el).find((e) => e.localName !== 'stop') ?? el;
}

function SelectionSection() {
  const root = useEditor((s) => s.root)!;
  const selection = useEditor((s) => s.selection);
  const revision = useEditor((s) => s.revision);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const sel = useMemo(() => normalizeSelection(selection), [selection]);
  const info = useMemo(() => {
    const leaf = firstLeaf(sel[0]);
    const cs = getComputedStyle(leaf);
    const b = rootBounds(root, sel);
    return {
      fill: normalizeColor(cs.fill),
      fillRaw: cs.fill,
      stroke: normalizeColor(cs.stroke),
      strokeWidth: parseFloat(cs.strokeWidth) || 0,
      opacity: parseFloat(getComputedStyle(sel[0]).opacity || '1'),
      bounds: b,
      isText: sel.length === 1 && sel[0].localName === 'text',
      text: sel[0].textContent ?? '',
      fontSize: parseFloat(cs.fontSize) || 16,
      fontFamily: leaf.getAttribute('font-family') ?? cs.fontFamily,
      hasGroup: sel.some((e) => e.localName === 'g'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, revision, root]);

  useEffect(() => {
    const h = () => {
      textRef.current?.focus();
      textRef.current?.select();
    };
    window.addEventListener('focus-text-input', h);
    return () => window.removeEventListener('focus-text-input', h);
  }, []);

  const title =
    sel.length === 1
      ? `${tagLabel(sel[0].localName)}${sel[0].id ? ` #${sel[0].id}` : ''}`
      : `${sel.length} 個の要素`;

  const b = info.bounds;
  const [lockRatio, setLockRatio] = useState(false);

  return (
    <Section title={`選択中: ${title}`}>
      <div className="xywh">
        <NumberInput label="X" value={b?.x ?? null} onCommit={(x) => setSelectionBounds({ x })} />
        <NumberInput label="Y" value={b?.y ?? null} onCommit={(y) => setSelectionBounds({ y })} />
        <NumberInput
          label="W"
          value={b?.width ?? null}
          min={0.01}
          onCommit={(width) =>
            setSelectionBounds(lockRatio && b && b.width > 0 ? { width, height: (b.height * width) / b.width } : { width })
          }
        />
        <NumberInput
          label="H"
          value={b?.height ?? null}
          min={0.01}
          onCommit={(height) =>
            setSelectionBounds(lockRatio && b && b.height > 0 ? { height, width: (b.width * height) / b.height } : { height })
          }
        />
      </div>
      <Toggle label="縦横比を固定" checked={lockRatio} onChange={setLockRatio} />

      <div className="paint-row">
        <span className="field-label">塗り</span>
        <ColorInput
          value={info.fill ?? '#000000'}
          disabled={!info.fill && info.fillRaw.startsWith('url')}
          onPreview={(v) => setSelectionAttr('fill', v, false)}
          onCommit={(v) => setSelectionAttr('fill', v)}
        />
        <Toggle
          label="なし"
          checked={!info.fill && !info.fillRaw.startsWith('url')}
          onChange={(none) => setSelectionAttr('fill', none ? 'none' : '#000000')}
        />
        {info.fillRaw.startsWith('url') && <span className="muted small">グラデーション等</span>}
      </div>

      <div className="paint-row">
        <span className="field-label">線</span>
        <ColorInput
          value={info.stroke ?? '#000000'}
          onPreview={(v) => setSelectionAttr('stroke', v, false)}
          onCommit={(v) => {
            setSelectionAttr('stroke', v, info.strokeWidth > 0);
            if (!(info.strokeWidth > 0)) setSelectionAttr('stroke-width', '1');
          }}
        />
        <Toggle
          label="なし"
          checked={!info.stroke}
          onChange={(none) => {
            if (none) setSelectionAttr('stroke', 'none');
            else {
              setSelectionAttr('stroke', '#000000', false);
              if (!(info.strokeWidth > 0)) setSelectionAttr('stroke-width', '1');
              else commit();
            }
          }}
        />
      </div>
      {info.stroke && (
        <div className="row">
          <span className="field-label">線の太さ</span>
          <NumberInput value={info.strokeWidth} step={0.5} min={0} onCommit={(v) => setSelectionAttr('stroke-width', String(v))} />
        </div>
      )}
      <Slider
        label="不透明度"
        value={Math.round(info.opacity * 100)}
        min={0}
        max={100}
        format={(v) => `${v}%`}
        onChange={(v) => setSelectionAttr('opacity', v === 100 ? null : String(v / 100), false)}
        onCommit={() => commit()}
      />

      {info.isText && (
        <div className="text-edit">
          <span className="field-label">テキスト</span>
          <textarea
            ref={textRef}
            defaultValue={info.text}
            key={`${revision}-${info.text}`}
            rows={2}
            onBlur={(e) => e.target.value !== info.text && setTextContent(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
          />
          <div className="row">
            <span className="field-label">文字サイズ</span>
            <NumberInput value={info.fontSize} min={1} onCommit={(v) => setSelectionAttr('font-size', String(v))} />
          </div>
          <div className="row">
            <span className="field-label">フォント</span>
            <select
              value={['sans-serif', 'serif', 'monospace'].includes(info.fontFamily) ? info.fontFamily : ''}
              onChange={(e) => e.target.value && setSelectionAttr('font-family', e.target.value)}
            >
              <option value="">{info.fontFamily}</option>
              <option value="sans-serif">ゴシック (sans-serif)</option>
              <option value="serif">明朝 (serif)</option>
              <option value="monospace">等幅 (monospace)</option>
            </select>
          </div>
        </div>
      )}

      <div className="action-grid">
        <IconButton title="複製 (Ctrl+D)" onClick={duplicateSelection}>
          <Copy size={16} />
        </IconButton>
        <IconButton title="削除 (Delete)" onClick={deleteSelection} className="danger">
          <Trash2 size={16} />
        </IconButton>
        <IconButton title="グループ化 (Ctrl+G)" onClick={groupSelection}>
          <Group size={16} />
        </IconButton>
        <IconButton title="グループ解除 (Ctrl+Shift+G)" onClick={ungroupSelection} disabled={!info.hasGroup}>
          <Ungroup size={16} />
        </IconButton>
        <IconButton title="左右反転" onClick={() => flipSelection('h')}>
          <FlipHorizontal2 size={16} />
        </IconButton>
        <IconButton title="上下反転" onClick={() => flipSelection('v')}>
          <FlipVertical2 size={16} />
        </IconButton>
        <IconButton title="左に90°回転" onClick={() => rotateSelection(-90)}>
          <RotateCcw size={16} />
        </IconButton>
        <IconButton title="右に90°回転" onClick={() => rotateSelection(90)}>
          <RotateCw size={16} />
        </IconButton>
        <IconButton title="最前面へ (Ctrl+Shift+])" onClick={() => reorder('front')}>
          <ArrowUpToLine size={16} />
        </IconButton>
        <IconButton title="前面へ (Ctrl+])" onClick={() => reorder('forward')}>
          <ChevronUp size={16} />
        </IconButton>
        <IconButton title="背面へ (Ctrl+[)" onClick={() => reorder('backward')}>
          <ChevronDown size={16} />
        </IconButton>
        <IconButton title="最背面へ (Ctrl+Shift+[)" onClick={() => reorder('back')}>
          <ArrowDownToLine size={16} />
        </IconButton>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------

function DocumentSection({ collapsed = false }: { collapsed?: boolean }) {
  const root = useEditor((s) => s.root)!;
  useEditor((s) => s.revision);
  const vb = docSize(root);
  const bg = getBackground();
  const [padding, setPadding] = useState(0);
  return (
    <Section title="ドキュメント" defaultOpen={!collapsed}>
      <div className="row">
        <span className="field-label">出力サイズ</span>
        <div className="wh">
          <TextInput value={root.getAttribute('width') ?? ''} onCommit={(v) => setDocAttr('width', v)} />
          <span>×</span>
          <TextInput value={root.getAttribute('height') ?? ''} onCommit={(v) => setDocAttr('height', v)} />
        </div>
      </div>
      <div className="field-stack">
        <span className="field-label">viewBox (表示範囲)</span>
        <div className="xywh">
          <NumberInput label="X" value={vb.x} onCommit={(x) => setDocViewBox({ ...vb, x })} />
          <NumberInput label="Y" value={vb.y} onCommit={(y) => setDocViewBox({ ...vb, y })} />
          <NumberInput label="W" value={vb.width} min={0.01} onCommit={(width) => setDocViewBox({ ...vb, width })} />
          <NumberInput label="H" value={vb.height} min={0.01} onCommit={(height) => setDocViewBox({ ...vb, height })} />
        </div>
      </div>
      <div className="paint-row">
        <span className="field-label">背景色</span>
        <Toggle label="塗る" checked={bg !== null} onChange={(on) => setBackground(on ? '#ffffff' : null)} />
        {bg !== null && <ColorInput value={normalizeColor(bg) ?? '#ffffff'} onCommit={(c) => setBackground(c)} />}
      </div>
      <div className="row">
        <span className="field-label">余白</span>
        <NumberInput value={padding} min={0} onCommit={setPadding} />
        <button type="button" className="btn" onClick={() => trimToContent(padding)} title="内容に合わせて表示範囲を切り詰めます">
          <Crop size={14} /> 内容に合わせてトリミング
        </button>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------

function PaletteSection() {
  const root = useEditor((s) => s.root)!;
  const revision = useEditor((s) => s.revision);
  const palette = useMemo(() => extractPalette(root), [root, revision]);
  const [threshold, setThreshold] = useState(6);
  const [active, setActive] = useState<string | null>(null);

  if (!palette.length) return null;
  return (
    <Section title={`カラーパレット (${palette.length} 色)`}>
      <p className="muted small">色をクリックして変更すると、その色を使っている図形がすべて変わります。</p>
      <div className="palette">
        {palette.slice(0, 96).map((p) => (
          <div key={p.color} className={'palette-item' + (active === p.color ? ' active' : '')}>
            <ColorInput
              value={p.color}
              title={`${p.color} — 塗り ${p.fill} / 線 ${p.stroke}`}
              onCommit={(to) => {
                if (to.toLowerCase() === p.color) return;
                replaceColor(root, p.color, to);
                commit();
                setActive(to.toLowerCase());
              }}
            />
            <div className="palette-actions">
              <button
                type="button"
                title="この色の図形を選択"
                onClick={() => {
                  const els = elementsWithColor(root, p.color);
                  select(els);
                  setActive(p.color);
                  toast(`${els.length} 個の図形を選択しました`);
                }}
              >
                <MousePointerClick size={12} />
              </button>
              <button
                type="button"
                title="この色の図形を削除"
                onClick={() => {
                  const els = elementsWithColor(root, p.color);
                  els.forEach((e) => e.remove());
                  select([]);
                  commit();
                  toast(`${els.length} 個の図形を削除しました`);
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
            <code>{p.color}</code>
          </div>
        ))}
      </div>
      {palette.length > 96 && <p className="muted small">ほか {palette.length - 96} 色</p>}
      <Slider label="近い色をまとめる: 許容差" value={threshold} min={1} max={30} onChange={setThreshold} />
      <button
        type="button"
        className="btn"
        onClick={() => {
          const n = mergeSimilarColors(root, threshold / 100);
          if (n) {
            commit();
            toast(`${n} 色をまとめました`, 'success');
          } else toast('まとめられる色はありませんでした');
        }}
      >
        <AlignEndHorizontal size={14} /> 近い色をまとめる
      </button>
    </Section>
  );
}

// ---------------------------------------------------------------------------

function CleanupSection() {
  const root = useEditor((s) => s.root)!;
  const [area, setArea] = useState(4);
  const [precision, setPrecision] = useState(2);
  const vb = docSize(root);
  return (
    <Section title="整理・最適化" defaultOpen={false}>
      <div className="row">
        <span className="field-label">面積</span>
        <NumberInput value={area} min={0} onCommit={setArea} />
        <span className="muted small">px² 未満</span>
        <button
          type="button"
          className="btn"
          onClick={() => {
            const n = removeSmallShapes(area);
            toast(n ? `${n} 個の小さな図形を削除しました` : '該当する図形はありませんでした', n ? 'success' : 'info');
          }}
        >
          <Trash2 size={14} /> 小さな図形を削除
        </button>
      </div>
      <p className="muted small">ドキュメントの大きさ: {Math.round(vb.width)} × {Math.round(vb.height)}</p>
      <button
        type="button"
        className="btn"
        onClick={() => {
          const n = mergeAdjacentPaths();
          toast(n ? `${n} 個のパスを結合しました` : '結合できるパスはありませんでした', n ? 'success' : 'info');
        }}
        title="隣り合う同じ色・同じ属性のパスを 1 つのパスにまとめます"
      >
        <Group size={14} /> 同じ色の隣接パスを結合
      </button>
      <div className="row">
        <span className="field-label">精度</span>
        <select value={precision} onChange={(e) => setPrecision(Number(e.target.value))}>
          {[0, 1, 2, 3, 4].map((p) => (
            <option key={p} value={p}>
              小数点以下 {p} 桁
            </option>
          ))}
        </select>
        <button type="button" className="btn primary" onClick={() => optimizeDocument(precision)}>
          <Sparkles size={14} /> SVGO で最適化
        </button>
      </div>
    </Section>
  );
}
