/**
 * ラスタ画像の読み込み
 */

export interface RasterSource {
  name: string;
  blob: Blob;
  /** オブジェクト URL (比較表示用) */
  url: string;
  width: number;
  height: number;
  image: HTMLImageElement;
}

export const RASTER_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|tiff?)$/i;

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像を読み込めませんでした (未対応の形式の可能性があります)'));
    img.src = url;
  });
}

export async function loadRaster(blob: Blob, name: string): Promise<RasterSource> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new Error('画像のサイズを取得できませんでした');
    return { name, blob, url, width, height, image };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/** 指定倍率で ImageData を取得 (縮小・拡大時は高品質な補間) */
export function rasterToImageData(src: RasterSource, scale: number): ImageData {
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (scale < 0.5) {
    // 大きく縮小するときは段階的に縮小してエイリアシングを防ぐ
    let cur: CanvasImageSource = src.image;
    let cw = src.width, ch = src.height;
    while (cw * 0.5 > w) {
      const nw = Math.round(cw * 0.5), nh = Math.round(ch * 0.5);
      const c = document.createElement('canvas');
      c.width = nw;
      c.height = nh;
      const cx = c.getContext('2d')!;
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(cur, 0, 0, nw, nh);
      cur = c;
      cw = nw;
      ch = nh;
    }
    ctx.drawImage(cur, 0, 0, w, h);
  } else {
    ctx.drawImage(src.image, 0, 0, w, h);
  }
  return ctx.getImageData(0, 0, w, h);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function dataUrlToBlob(url: string): Promise<Blob> {
  const res = await fetch(url);
  return res.blob();
}

/** 画像をトレースせずに埋め込んだ SVG */
export async function embedSvg(src: RasterSource): Promise<string> {
  const href = await blobToDataUrl(src.blob);
  const { width: w, height: h } = src;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n` +
    `  <image width="${w}" height="${h}" href="${href}"/>\n` +
    `</svg>`
  );
}
