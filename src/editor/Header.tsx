import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, Circle, ClipboardPaste, Download, FilePlus2, FolderOpen, Hand, Image as ImageIcon, Maximize,
  Minus, MousePointer2, Plus, Redo2, Slash, Square, Type, Undo2, Copy, Sparkles, FileCode2,
} from 'lucide-react';
import { useEditor, setState, toast, type Tool, type ImportMode } from './store';
import { blankDocument, canRedo, canUndo, currentSvgText, fitView, importItems, newDocument, redo, undo, zoomBy, zoomTo } from './actions';
import { readClipboard, snapshotTransfer, itemsFromSnapshot } from '../lib/import';
import { copyImage, copyText, downloadBlob, downloadSvg, svgToPng } from '../lib/export';
import { docSize, parseLength } from '../lib/svg/parse';
import { IconButton, Segmented } from './ui';

const TOOLS: { id: Tool; label: string; key: string; icon: React.ReactNode }[] = [
  { id: 'select', label: '選択', key: 'V', icon: <MousePointer2 size={16} /> },
  { id: 'pan', label: '手のひら (Space+ドラッグでも可)', key: 'H', icon: <Hand size={16} /> },
  { id: 'rect', label: '四角形', key: 'R', icon: <Square size={16} /> },
  { id: 'ellipse', label: '楕円', key: 'O', icon: <Circle size={16} /> },
  { id: 'line', label: '直線', key: 'L', icon: <Slash size={16} /> },
  { id: 'text', label: 'テキスト', key: 'T', icon: <Type size={16} /> },
];

export function openFilePicker() {
  document.getElementById('file-input')?.click();
}

export async function pasteFromClipboard(mode?: ImportMode) {
  try {
    const items = await readClipboard();
    await importItems(items, mode);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'クリップボードを読み取れませんでした', 'error', 6000);
  }
}

export function Header() {
  const root = useEditor((s) => s.root);
  const tool = useEditor((s) => s.tool);
  const zoom = useEditor((s) => s.zoom);
  const importMode = useEditor((s) => s.importMode);
  useEditor((s) => s.historyIndex);
  useEditor((s) => s.history.length);

  return (
    <header className="app-header">
      <div className="brand">
        <img src="./favicon.svg" alt="" width={22} height={22} />
        <span>SVG Conversion</span>
      </div>

      <div className="toolbar-group">
        <button type="button" className="btn ghost" onClick={openFilePicker} title="画像・SVG ファイルを開く (Ctrl+O)">
          <FolderOpen size={16} /> 開く
        </button>
        <button type="button" className="btn ghost" onClick={() => pasteFromClipboard()} title="クリップボードから貼り付け (Ctrl+V)">
          <ClipboardPaste size={16} /> 貼り付け
        </button>
        <NewMenu />
      </div>

      <div className="toolbar-group">
        <IconButton title="元に戻す (Ctrl+Z)" onClick={undo} disabled={!canUndo()}>
          <Undo2 size={16} />
        </IconButton>
        <IconButton title="やり直し (Ctrl+Shift+Z)" onClick={redo} disabled={!canRedo()}>
          <Redo2 size={16} />
        </IconButton>
      </div>

      <div className="toolbar-group tools">
        {TOOLS.map((t) => (
          <IconButton
            key={t.id}
            title={`${t.label} (${t.key})`}
            active={tool === t.id}
            disabled={!root}
            onClick={() => setState({ tool: t.id })}
          >
            {t.icon}
          </IconButton>
        ))}
      </div>

      <div className="spacer" />

      <div className="toolbar-group" title="ドロップ・貼り付けした画像を新しいドキュメントとして開くか、今のドキュメントに追加するか">
        <span className="muted small hide-narrow">読み込み時</span>
        <Segmented<ImportMode>
          size="sm"
          value={importMode}
          onChange={(v) => setState({ importMode: v })}
          options={[
            { value: 'replace', label: '置き換え' },
            { value: 'add', label: '追加' },
          ]}
        />
      </div>

      <div className="toolbar-group zoom">
        <IconButton title="縮小 (Ctrl+-)" onClick={() => zoomBy(1 / 1.25)} disabled={!root}>
          <Minus size={16} />
        </IconButton>
        <button
          type="button"
          className="zoom-label"
          onClick={() => zoomTo(1)}
          disabled={!root}
          title="100% 表示 (Ctrl+1)"
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton title="拡大 (Ctrl++)" onClick={() => zoomBy(1.25)} disabled={!root}>
          <Plus size={16} />
        </IconButton>
        <IconButton title="画面に合わせる (Ctrl+0)" onClick={fitView} disabled={!root}>
          <Maximize size={16} />
        </IconButton>
      </div>

      <ExportMenu />

      <input
        id="file-input"
        type="file"
        accept="image/*,.svg,.svgz"
        multiple
        hidden
        onChange={async (e) => {
          const snap = snapshotTransfer(null);
          snap.files = Array.from(e.target.files ?? []);
          e.target.value = '';
          await importItems(await itemsFromSnapshot(snap));
        }}
      />
    </header>
  );
}

function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function NewMenu() {
  const { open, setOpen, ref } = useDropdown();
  const root = useEditor((s) => s.root);
  return (
    <div className="dropdown" ref={ref}>
      <button type="button" className="btn ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
        <FilePlus2 size={16} /> 新規 <ChevronDown size={14} />
      </button>
      {open && (
        <div className="menu">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              blankDocument();
            }}
          >
            白紙のキャンバス (800 × 600)
          </button>
          <button
            type="button"
            disabled={!root}
            onClick={() => {
              setOpen(false);
              newDocument();
            }}
          >
            閉じて最初の画面に戻る
          </button>
        </div>
      )}
    </div>
  );
}

function outputSize(root: SVGSVGElement) {
  const vb = docSize(root);
  const w = parseLength(root.getAttribute('width')) ?? vb.width;
  const h = parseLength(root.getAttribute('height')) ?? vb.height;
  return { w, h };
}

function ExportMenu() {
  const root = useEditor((s) => s.root);
  const fileName = useEditor((s) => s.fileName);
  const { open, setOpen, ref } = useDropdown();
  const [scale, setScale] = useState(2);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error', 6000);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  const png = async () => {
    const { w, h } = outputSize(root!);
    return svgToPng(currentSvgText(false), w * scale, h * scale);
  };

  return (
    <div className="dropdown export" ref={ref}>
      <div className="split-btn">
        <button
          type="button"
          className="btn primary"
          disabled={!root}
          onClick={() => downloadSvg(currentSvgText(true), fileName)}
          title="SVG ファイルとして保存 (Ctrl+S)"
        >
          <Download size={16} /> SVG を保存
        </button>
        <button
          type="button"
          className="btn primary caret"
          disabled={!root}
          onClick={() => setOpen(!open)}
          aria-label="その他の書き出し"
          aria-expanded={open}
        >
          <ChevronDown size={16} />
        </button>
      </div>
      {open && root && (
        <div className="menu menu-right">
          <label className="menu-field">
            <span>ファイル名</span>
            <input value={fileName} onChange={(e) => setState({ fileName: e.target.value })} />
          </label>
          <button type="button" disabled={busy} onClick={() => run(() => downloadSvg(currentSvgText(true), fileName))}>
            <FileCode2 size={15} /> SVG をダウンロード
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { optimizeSvg } = await import('../lib/svg/optimize');
                downloadSvg(optimizeSvg(currentSvgText(false), 2), fileName);
              })
            }
          >
            <Sparkles size={15} /> 最適化して SVG をダウンロード
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await copyText(currentSvgText(true));
                toast('SVG コードをコピーしました', 'success');
              })
            }
          >
            <Copy size={15} /> SVG コードをコピー
          </button>
          <div className="menu-sep" />
          <div className="menu-field">
            <span>PNG の倍率</span>
            <Segmented<string>
              size="sm"
              value={String(scale)}
              onChange={(v) => setScale(Number(v))}
              options={['1', '2', '4'].map((v) => ({ value: v, label: `${v}x` }))}
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(async () => downloadBlob(await png(), `${fileName || 'image'}.png`))}
          >
            <ImageIcon size={15} /> PNG をダウンロード
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await copyImage(await png());
                toast('PNG 画像をコピーしました', 'success');
              })
            }
          >
            <Copy size={15} /> PNG 画像をコピー
          </button>
        </div>
      )}
    </div>
  );
}
