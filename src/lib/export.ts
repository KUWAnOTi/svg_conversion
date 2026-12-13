/**
 * 書き出し (SVG / PNG のダウンロード・クリップボードへのコピー)
 */
import { loadImage } from './raster';

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadSvg(text: string, name: string) {
  downloadBlob(new Blob([text], { type: 'image/svg+xml' }), `${name || 'image'}.svg`);
}

/** SVG を PNG に変換 */
export async function svgToPng(text: string, width: number, height: number, background: string | null = null): Promise<Blob> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  // 幅・高さを明示した SVG として読み込む (比率を保つ)
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  const blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG を生成できませんでした'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}

export async function copyImage(blob: Blob) {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    throw new Error('このブラウザは画像のコピーに対応していません');
  }
  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}
