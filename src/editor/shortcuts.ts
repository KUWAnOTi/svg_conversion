import { useEffect } from 'react';
import { getState, setState, toast, type Tool } from './store';
import {
  copySelection, cutSelection, deleteSelection, duplicateSelection, exitScope, fitView, groupSelection, importItems,
  isInternalCopy, nudgeSelection, redo, reorder, selectAll, ungroupSelection, undo, zoomBy, zoomTo, currentSvgText,
} from './actions';
import { itemsFromSnapshot, snapshotTransfer } from '../lib/import';
import { downloadSvg } from '../lib/export';
import { openFilePicker } from './Header';

function isEditable(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(type);
  }
  return false;
}

const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'pan', r: 'rect', o: 'ellipse', e: 'ellipse', l: 'line', t: 'text' };

let forceAdd = false;

export function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const s = getState();

      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && k === 'o') {
        e.preventDefault();
        openFilePicker();
        return;
      }
      if (mod && k === 's') {
        e.preventDefault();
        if (s.root) downloadSvg(currentSvgText(true), s.fileName);
        return;
      }
      if (mod && k === 'v') {
        // 貼り付けイベントに任せる。Shift 付きはレイヤーとして追加
        forceAdd = e.shiftKey;
        return;
      }
      if (!s.root) return;

      if (mod && k === 'a') {
        e.preventDefault();
        selectAll();
        return;
      }
      if (mod && k === 'c' && s.selection.length) {
        e.preventDefault();
        void copySelection().then((ok) => ok && toast('選択した図形をコピーしました (SVG コード)'));
        return;
      }
      if (mod && k === 'x' && s.selection.length) {
        e.preventDefault();
        void cutSelection();
        return;
      }
      if (mod && k === 'd') {
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (mod && k === 'g') {
        e.preventDefault();
        if (e.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }
      if (mod && (e.key === ']' || e.code === 'BracketRight')) {
        e.preventDefault();
        reorder(e.shiftKey ? 'front' : 'forward');
        return;
      }
      if (mod && (e.key === '[' || e.code === 'BracketLeft')) {
        e.preventDefault();
        reorder(e.shiftKey ? 'back' : 'backward');
        return;
      }
      if (mod && (k === '=' || k === '+' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        zoomBy(1.25);
        return;
      }
      if (mod && (k === '-' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        zoomBy(1 / 1.25);
        return;
      }
      if (mod && k === '0') {
        e.preventDefault();
        fitView();
        return;
      }
      if (mod && k === '1') {
        e.preventDefault();
        zoomTo(1);
        return;
      }
      if (mod || e.altKey) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.selection.length) {
          e.preventDefault();
          deleteSelection();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (s.tool !== 'select') setState({ tool: 'select' });
        else exitScope();
        return;
      }
      if (e.key.startsWith('Arrow') && s.selection.length) {
        e.preventDefault();
        // 1 画面ピクセル (Shift で 10) をドキュメント座標に換算
        const step = (e.shiftKey ? 10 : 1) / s.zoom;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelection(dx, dy);
        return;
      }
      if (TOOL_KEYS[k] && !e.repeat) {
        setState({ tool: TOOL_KEYS[k] });
      }
    };

    const onPaste = async (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      e.preventDefault();
      const snap = snapshotTransfer(e.clipboardData);
      const mode = forceAdd || isInternalCopy(snap.text) ? 'add' : undefined;
      forceAdd = false;
      try {
        const items = await itemsFromSnapshot(snap);
        await importItems(items, mode);
      } catch (err) {
        toast(err instanceof Error ? err.message : '貼り付けできませんでした', 'error', 6000);
      }
    };

    window.addEventListener('keydown', onKey);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}
