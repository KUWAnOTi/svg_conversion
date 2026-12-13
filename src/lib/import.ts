/**
 * ドラッグ＆ドロップ・貼り付け・ファイル選択からの入力を、
 * 「ラスタ画像」か「SVG テキスト」に振り分ける。
 */
import { RASTER_EXT, dataUrlToBlob } from './raster';

export type ImportItem =
  | { kind: 'raster'; blob: Blob; name: string }
  | { kind: 'svg'; text: string; name: string };

/** DataTransfer から同期的に取り出した内容 (イベント終了後は読めないため) */
export interface TransferSnapshot {
  files: File[];
  svg?: string;
  html?: string;
  text?: string;
  uri?: string;
}

export function snapshotTransfer(dt: DataTransfer | null): TransferSnapshot {
  if (!dt) return { files: [] };
  const files: File[] = [];
  if (dt.items && dt.items.length) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  } else if (dt.files) {
    files.push(...Array.from(dt.files));
  }
  const get = (type: string) => {
    try {
      return dt.getData(type) || undefined;
    } catch {
      return undefined;
    }
  };
  return {
    files,
    svg: get('image/svg+xml'),
    html: get('text/html'),
    text: get('text/plain'),
    uri: get('text/uri-list'),
  };
}

export function isSvgText(text: string | undefined | null): text is string {
  if (!text) return false;
  const t = text.trim().replace(/^﻿/, '');
  return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(t);
}

function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '') || 'image';
}

async function fileToItem(file: File): Promise<ImportItem | null> {
  const name = baseName(file.name || 'image');
  if (file.type === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) {
    return { kind: 'svg', text: await file.text(), name };
  }
  if (file.type.startsWith('image/') || RASTER_EXT.test(file.name)) {
    return { kind: 'raster', blob: file, name };
  }
  if (file.type.startsWith('text/') || /\.(txt|html?|xml)$/i.test(file.name)) {
    const text = await file.text();
    if (isSvgText(text)) return { kind: 'svg', text, name };
    const fromHtml = await fromHtmlString(text, name);
    if (fromHtml) return fromHtml;
  }
  return null;
}

async function fetchImage(url: string, name: string): Promise<ImportItem | null> {
  if (url.startsWith('data:')) {
    const blob = await dataUrlToBlob(url);
    if (blob.type === 'image/svg+xml') return { kind: 'svg', text: await blob.text(), name };
    return blob.type.startsWith('image/') ? { kind: 'raster', blob, name } : null;
  }
  if (!/^https?:/i.test(url)) return null;
  const res = await fetch(url, { mode: 'cors' }).catch(() => null);
  if (!res || !res.ok) {
    throw new Error('画像を取得できませんでした。画像を保存してからアップロードするか、画像そのものをコピーして貼り付けてください。');
  }
  const blob = await res.blob();
  const fname = baseName(decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || name));
  if (blob.type === 'image/svg+xml' || /\.svg$/i.test(url)) return { kind: 'svg', text: await blob.text(), name: fname };
  if (blob.type.startsWith('image/')) return { kind: 'raster', blob, name: fname };
  return null;
}

async function fromHtmlString(html: string, name: string): Promise<ImportItem | null> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const svg = doc.querySelector('svg');
  if (svg && svg.children.length) {
    if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return { kind: 'svg', text: svg.outerHTML, name };
  }
  const img = doc.querySelector('img');
  const src = img?.getAttribute('src');
  if (src) return fetchImage(src, name);
  return null;
}

/** 貼り付け・ドロップされた内容から読み込み対象を取り出す */
export async function itemsFromSnapshot(snap: TransferSnapshot, fallbackName = 'pasted'): Promise<ImportItem[]> {
  const items: ImportItem[] = [];
  for (const f of snap.files) {
    const item = await fileToItem(f);
    if (item) items.push(item);
  }
  if (items.length) return items;

  if (isSvgText(snap.svg)) return [{ kind: 'svg', text: snap.svg, name: fallbackName }];
  if (isSvgText(snap.text)) return [{ kind: 'svg', text: snap.text, name: fallbackName }];
  if (snap.html) {
    const item = await fromHtmlString(snap.html, fallbackName);
    if (item) return [item];
  }
  const url = (snap.uri || snap.text || '').split('\n').map((s) => s.trim()).find((s) => /^(https?:|data:image\/)/i.test(s));
  if (url) {
    const item = await fetchImage(url, fallbackName);
    if (item) return [item];
  }
  return [];
}

/** 「貼り付け」ボタン用: Async Clipboard API でクリップボードを読む */
export async function readClipboard(): Promise<ImportItem[]> {
  if (!navigator.clipboard?.read) {
    throw new Error('このブラウザではボタンからの貼り付けに対応していません。Ctrl+V (⌘+V) で貼り付けてください。');
  }
  const clipItems = await navigator.clipboard.read();
  for (const ci of clipItems) {
    const types = ci.types;
    if (types.includes('image/svg+xml')) {
      const text = await (await ci.getType('image/svg+xml')).text();
      if (isSvgText(text)) return [{ kind: 'svg', text, name: 'pasted' }];
    }
    const imgType = types.find((t) => t.startsWith('image/') && t !== 'image/svg+xml');
    if (imgType) return [{ kind: 'raster', blob: await ci.getType(imgType), name: 'pasted' }];
    if (types.includes('text/plain')) {
      const text = await (await ci.getType('text/plain')).text();
      if (isSvgText(text)) return [{ kind: 'svg', text, name: 'pasted' }];
    }
    if (types.includes('text/html')) {
      const html = await (await ci.getType('text/html')).text();
      const item = await fromHtmlString(html, 'pasted');
      if (item) return [item];
    }
  }
  return [];
}
