import { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, ImagePlus, Layers, Replace, Upload } from 'lucide-react';
import { useEditor, setState, toast, type ImportMode } from './store';
import { blankDocument, exitScope, importItems, importRaster } from './actions';
import { itemsFromSnapshot, snapshotTransfer } from '../lib/import';
import { docSize } from '../lib/svg/parse';
import { formatBytes } from '../lib/svg/serialize';
import { makeSampleImage } from './sample';
import { openFilePicker, pasteFromClipboard } from './Header';
import { tagLabel } from './panels/EditPanel';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

export function EmptyState() {
  return (
    <div className="empty-state">
      <div className="drop-card" onClick={openFilePicker} role="button" tabIndex={0}>
        <Upload size={36} strokeWidth={1.5} />
        <h1>画像や図形を SVG に変換</h1>
        <p>
          ここに画像をドラッグ＆ドロップ、<kbd>{MOD}</kbd>+<kbd>V</kbd> で貼り付け、
          <br />
          またはクリックしてファイルを選択してください。
        </p>
        <p className="muted small">PNG / JPEG / GIF / WebP / BMP / SVG に対応。スクリーンショットや、PowerPoint などでコピーした図形もそのまま貼り付けできます。</p>
        <div className="empty-actions" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn primary" onClick={openFilePicker}>
            <FolderOpen size={16} /> ファイルを選択
          </button>
          <button type="button" className="btn" onClick={() => pasteFromClipboard()}>
            <ClipboardPaste size={16} /> クリップボードから貼り付け
          </button>
        </div>
      </div>
      <div className="samples">
        <span className="muted small">サンプルで試す:</span>
        <button
          type="button"
          className="link-btn"
          onClick={async () => importRaster(await makeSampleImage('illustration'), 'sample-illustration', 'replace')}
        >
          カラーのイラスト
        </button>
        <button
          type="button"
          className="link-btn"
          onClick={async () => {
            setState((s) => ({ traceOptions: { ...s.traceOptions, mode: 'mono', colors: 2 }, activePreset: 'lineart' }));
            await importRaster(await makeSampleImage('lineart'), 'sample-lineart', 'replace');
          }}
        >
          白黒の線画
        </button>
        <button type="button" className="link-btn" onClick={() => blankDocument()}>
          白紙から描く
        </button>
      </div>
    </div>
  );
}

/** ウィンドウ全体のドラッグ＆ドロップ */
export function DropOverlay() {
  const root = useEditor((s) => s.root);
  const [active, setActive] = useState(false);
  const [zone, setZone] = useState<ImportMode | null>(null);
  const depth = useRef(0);

  useEffect(() => {
    const accepts = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/html');
    };
    const enter = (e: DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      depth.current++;
      setActive(true);
    };
    const over = (e: DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!accepts(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) {
        setActive(false);
        setZone(null);
      }
    };
    const drop = async (e: DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      depth.current = 0;
      setActive(false);
      const target = (e.target as HTMLElement | null)?.closest?.('[data-drop-mode]');
      const mode = (target?.getAttribute('data-drop-mode') as ImportMode | null) ?? undefined;
      setZone(null);
      const snap = snapshotTransfer(e.dataTransfer);
      try {
        await importItems(await itemsFromSnapshot(snap, 'dropped'), mode);
      } catch (err) {
        toast(err instanceof Error ? err.message : '読み込めませんでした', 'error', 6000);
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (!active) return null;
  return (
    <div className="drop-overlay">
      {root ? (
        <div className="drop-zones">
          <div
            className={'drop-zone' + (zone === 'replace' ? ' hot' : '')}
            data-drop-mode="replace"
            onDragEnter={() => setZone('replace')}
          >
            <Replace size={32} />
            <strong>新しく開く</strong>
            <span>今のドキュメントと置き換えます</span>
          </div>
          <div
            className={'drop-zone' + (zone === 'add' ? ' hot' : '')}
            data-drop-mode="add"
            onDragEnter={() => setZone('add')}
          >
            <Layers size={32} />
            <strong>レイヤーとして追加</strong>
            <span>今のドキュメントに重ねます</span>
          </div>
        </div>
      ) : (
        <div className="drop-zones">
          <div className="drop-zone hot" data-drop-mode="replace">
            <ImagePlus size={32} />
            <strong>ドロップして SVG に変換</strong>
          </div>
        </div>
      )}
    </div>
  );
}

export function StatusBar() {
  const root = useEditor((s) => s.root);
  const revision = useEditor((s) => s.revision);
  const scope = useEditor((s) => s.scope);
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const history = useEditor((s) => s.history);
  const historyIndex = useEditor((s) => s.historyIndex);

  const info = useMemo(() => {
    if (!root) return null;
    const vb = docSize(root);
    return {
      size: `${Math.round(vb.width * 100) / 100} × ${Math.round(vb.height * 100) / 100}`,
      count: root.querySelectorAll('*').length,
      bytes: history[historyIndex]?.length ?? 0,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, revision, historyIndex]);

  const hint =
    tool === 'select'
      ? `クリックで選択 / Shift+クリックで追加選択 / ${MOD}+クリックでグループ内を直接選択 / ダブルクリックでグループに入る / Space+ドラッグで移動`
      : tool === 'pan'
        ? 'ドラッグで表示位置を移動'
        : tool === 'text'
          ? 'クリックした位置にテキストを追加'
          : 'ドラッグで描画 (Shift で縦横比・角度を固定)';

  const crumbs: Element[] = [];
  for (let p = scope; p && p !== root; p = p.parentElement) crumbs.unshift(p);

  return (
    <footer className="status-bar">
      {root && (
        <div className="crumbs">
          <button type="button" onClick={() => setState({ scope: null, selection: [] })}>
            ドキュメント
          </button>
          {crumbs.map((c, i) => (
            <span key={i}>
              {' › '}
              <button type="button" onClick={() => (i === crumbs.length - 1 ? exitScope() : setState({ scope: c }))}>
                {c.id ? `#${c.id}` : tagLabel(c.localName)}
              </button>
            </span>
          ))}
          {selection.length > 0 && <span className="muted"> — {selection.length} 個選択中</span>}
        </div>
      )}
      {info && (
        <div className="status-info">
          <span>{info.size}</span>
          <span>{info.count.toLocaleString()} 要素</span>
          <span>{formatBytes(info.bytes)}</span>
        </div>
      )}
      <div className="status-hint muted">{root ? hint : `${MOD}+V で貼り付け、またはファイルをドロップ`}</div>
    </footer>
  );
}

export function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

export { toast };
