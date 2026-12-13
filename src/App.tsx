import { useEffect } from 'react';
import { Code2, PanelLeftClose, PanelLeftOpen, SlidersHorizontal, Wand2 } from 'lucide-react';
import { useEditor, setState, toast, type RightTab } from './editor/store';
import { restoreAutosave } from './editor/actions';
import { Header } from './editor/Header';
import { Canvas } from './editor/Canvas';
import { DropOverlay, EmptyState, StatusBar, Toasts } from './editor/Shell';
import { LayersPanel } from './editor/panels/LayersPanel';
import { ConvertPanel } from './editor/panels/ConvertPanel';
import { EditPanel } from './editor/panels/EditPanel';
import { CodePanel } from './editor/panels/CodePanel';
import { useGlobalShortcuts } from './editor/shortcuts';

const TABS: { id: RightTab; label: string; icon: React.ReactNode }[] = [
  { id: 'convert', label: '変換', icon: <Wand2 size={15} /> },
  { id: 'edit', label: '編集', icon: <SlidersHorizontal size={15} /> },
  { id: 'code', label: 'コード', icon: <Code2 size={15} /> },
];

export default function App() {
  const root = useEditor((s) => s.root);
  const rightTab = useEditor((s) => s.rightTab);
  const leftOpen = useEditor((s) => s.leftOpen);
  const tracing = useEditor((s) => s.tracing);
  useGlobalShortcuts();

  useEffect(() => {
    if (restoreAutosave()) toast('前回の作業内容を復元しました');
  }, []);

  return (
    <div className={'app' + (rightTab === 'code' ? ' wide-right' : '') + (leftOpen ? '' : ' left-closed')}>
      <Header />
      <aside className="left-panel">
        <div className="panel-title">
          <span>レイヤー</span>
          <button
            type="button"
            className="icon-btn"
            title="レイヤーパネルを閉じる"
            onClick={() => setState({ leftOpen: false })}
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
        <LayersPanel />
      </aside>
      <main className="center">
        {!leftOpen && (
          <button
            type="button"
            className="icon-btn left-reopen"
            title="レイヤーパネルを開く"
            onClick={() => setState({ leftOpen: true })}
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        <Canvas />
        {!root && <EmptyState />}
        {tracing && root && (
          <div className="canvas-busy">
            <span className="spinner" /> {tracing.stage}… {Math.round(tracing.progress * 100)}%
          </div>
        )}
        {tracing && !root && (
          <div className="canvas-busy center-busy">
            <span className="spinner" /> 変換中… {Math.round(tracing.progress * 100)}%
          </div>
        )}
      </main>
      <aside className="right-panel">
        <nav className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={rightTab === t.id}
              className={rightTab === t.id ? 'active' : ''}
              onClick={() => setState({ rightTab: t.id })}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
        <div className="tab-body">
          {rightTab === 'convert' && <ConvertPanel />}
          {rightTab === 'edit' && <EditPanel />}
          {rightTab === 'code' && <CodePanel />}
        </div>
      </aside>
      <StatusBar />
      <DropOverlay />
      <Toasts />
    </div>
  );
}
