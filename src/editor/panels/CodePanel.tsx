import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ClipboardCopy, Undo2 } from 'lucide-react';
import { useEditor, toast } from '../store';
import { currentSvgText, setDocument } from '../actions';
import { formatBytes } from '../../lib/svg/serialize';
import { copyText } from '../../lib/export';

const LARGE = 1_500_000;

export function CodePanel() {
  const root = useEditor((s) => s.root);
  const revision = useEditor((s) => s.revision);
  const rootVersion = useEditor((s) => s.rootVersion);
  const source = useMemo(() => (root ? currentSvgText(true) : ''), [root, revision, rootVersion]);
  const [text, setText] = useState(source);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!dirty) setText(source);
  }, [source, dirty]);

  const apply = () => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const err = doc.querySelector('parsererror');
    if (err) {
      setError(err.textContent?.split('\n').slice(0, 2).join(' ') ?? '構文エラー');
      return;
    }
    if (setDocument(text, { keepSource: true })) {
      setDirty(false);
      setError(null);
      toast('コードを反映しました', 'success');
    }
  };

  if (!root) {
    return (
      <div className="panel-empty">
        <p>画像や SVG を読み込むと、ここで SVG のコードを直接編集できます。</p>
      </div>
    );
  }

  return (
    <div className="code-panel">
      <div className="code-toolbar">
        <button type="button" className="btn primary" disabled={!dirty} onClick={apply} title="Ctrl+Enter">
          <Check size={14} /> 反映
        </button>
        <button
          type="button"
          className="btn"
          disabled={!dirty}
          onClick={() => {
            setText(source);
            setDirty(false);
            setError(null);
          }}
        >
          <Undo2 size={14} /> 破棄
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              await copyText(dirty ? text : source);
              toast('コードをコピーしました', 'success');
            } catch {
              toast('コピーできませんでした', 'error');
            }
          }}
        >
          <ClipboardCopy size={14} /> コピー
        </button>
        <span className="muted small grow-right">{formatBytes(new Blob([text]).size)}</span>
      </div>
      {error && <div className="code-error">{error}</div>}
      {text.length > LARGE && !dirty && (
        <div className="code-warn">ファイルが大きいため、編集の反応が遅くなることがあります。</div>
      )}
      <textarea
        ref={ref}
        className="code-editor"
        spellCheck={false}
        value={text}
        wrap="off"
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            apply();
          }
          if (e.key === 'Tab') {
            e.preventDefault();
            const t = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = t;
            const next = text.slice(0, a) + '  ' + text.slice(b);
            setText(next);
            setDirty(true);
            requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
          }
        }}
      />
    </div>
  );
}
