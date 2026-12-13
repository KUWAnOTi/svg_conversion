import { create } from 'zustand';
import { DEFAULT_OPTIONS, type TraceOptions } from '../lib/trace/options';
import type { RasterSource } from '../lib/raster';

export type Tool = 'select' | 'rect' | 'ellipse' | 'line' | 'text' | 'pan';
export type RightTab = 'convert' | 'edit' | 'code';
export type ImportMode = 'replace' | 'add';

/** トレース結果の置き先: ドキュメント全体 / 特定のグループ (id) */
export type TraceTarget = { type: 'doc' } | { type: 'group'; id: string };

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

export interface TraceStatus {
  progress: number;
  stage: string;
}

export interface TraceStats {
  ms: number;
  pathCount: number;
  colors: number;
  bytes: number;
  threshold?: number;
}

export interface EditorState {
  /** 編集中の SVG ルート (シャドウ DOM 内に描画される実 DOM) */
  root: SVGSVGElement | null;
  /** ドキュメントが変更されるたびに増える */
  revision: number;
  /** root 要素そのものが差し替えられるたびに増える */
  rootVersion: number;
  history: string[];
  historyIndex: number;
  fileName: string;

  selection: Element[];
  /** グループ内編集中のグループ (null = ルート) */
  scope: Element | null;
  hover: Element | null;
  tool: Tool;

  zoom: number;
  panX: number;
  panY: number;

  source: RasterSource | null;
  traceTarget: TraceTarget | null;
  traceOptions: TraceOptions;
  activePreset: string | null;
  tracing: TraceStatus | null;
  traceStats: TraceStats | null;

  showOriginal: boolean;
  originalOpacity: number;

  importMode: ImportMode;
  rightTab: RightTab;
  leftOpen: boolean;
  toasts: Toast[];
}

export const useEditor = create<EditorState>(() => ({
  root: null,
  revision: 0,
  rootVersion: 0,
  history: [],
  historyIndex: -1,
  fileName: 'image',

  selection: [],
  scope: null,
  hover: null,
  tool: 'select',

  zoom: 1,
  panX: 0,
  panY: 0,

  source: null,
  traceTarget: null,
  traceOptions: { ...DEFAULT_OPTIONS },
  activePreset: 'illustration',
  tracing: null,
  traceStats: null,

  showOriginal: false,
  originalOpacity: 0.5,

  importMode: 'replace',
  rightTab: 'convert',
  leftOpen: true,
  toasts: [],
}));

export const getState = useEditor.getState;
export const setState = useEditor.setState;

let toastId = 0;
export function toast(message: string, kind: Toast['kind'] = 'info', ms = 3200) {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts, { id, kind, message }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}
