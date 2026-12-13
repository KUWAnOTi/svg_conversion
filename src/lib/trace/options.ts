export type TraceMode = 'color' | 'mono' | 'embed';
export type BackgroundMode = 'none' | 'connected' | 'all';
export type TraceQuality = 'fast' | 'normal' | 'high';

export interface TraceOptions {
  /** color: 多色トレース / mono: 白黒(線画) / embed: トレースせず埋め込み */
  mode: TraceMode;
  /** 色数 (color モード) */
  colors: number;
  /** ノイズ除去: この面積(元画像のpx²)より小さい色の塊を周囲の色に統合 */
  noise: number;
  /** エッジ整形: 多数決フィルタの回数 */
  smoothing: number;
  /** 曲線の許容誤差 0〜10 (大きいほど滑らかで単純) */
  curve: number;
  /** 前処理のぼかし半径 (エッジは保持) */
  blur: number;
  /** 解像度 (処理速度と精度のバランス) */
  quality: TraceQuality;
  /** 背景の除去 */
  background: BackgroundMode;
  /** 色レイヤーを重ねて隙間をなくす */
  stacked: boolean;
  /** 同じ色のパスを1つにまとめる */
  mergeByColor: boolean;
  /** 直角を強調 (図形・図表向け) */
  rightAngle: boolean;
  /** 色の境界に現れるアンチエイリアスの中間色を取り除く */
  removeBlends: boolean;
  /** 白黒モードのしきい値 (null で自動) */
  threshold: number | null;
  /** 白黒モード: 明るい部分をトレース */
  invert: boolean;
  /** 白黒モードの出力色 */
  monoColor: string;
  /** 座標の小数点以下の桁数 */
  precision: number;
}

export const DEFAULT_OPTIONS: TraceOptions = {
  mode: 'color',
  colors: 16,
  noise: 3,
  smoothing: 1,
  curve: 4,
  blur: 0,
  quality: 'normal',
  background: 'none',
  stacked: true,
  mergeByColor: false,
  rightAngle: true,
  removeBlends: true,
  threshold: null,
  invert: false,
  monoColor: '#000000',
  precision: 2,
};

export interface TracePreset {
  id: string;
  label: string;
  description: string;
  options: Partial<TraceOptions>;
}

export const PRESETS: TracePreset[] = [
  {
    id: 'illustration',
    label: 'イラスト',
    description: '色の多いイラスト・アイコン',
    options: { mode: 'color', colors: 16, noise: 3, smoothing: 1, curve: 4, blur: 0, stacked: true, removeBlends: true },
  },
  {
    id: 'diagram',
    label: '図・ロゴ',
    description: '色数の少ない図形・ロゴ・スクリーンショット',
    options: { mode: 'color', colors: 8, noise: 2, smoothing: 1, curve: 3, blur: 0, stacked: true, rightAngle: true, removeBlends: true },
  },
  {
    id: 'lineart',
    label: '線画・白黒',
    description: '手書き・スキャンした線画や文字',
    options: { mode: 'mono', noise: 6, smoothing: 1, curve: 4, blur: 0, threshold: null, invert: false },
  },
  {
    id: 'photo',
    label: '写真',
    description: 'グラデーションの多い写真など',
    options: { mode: 'color', colors: 32, noise: 16, smoothing: 1, curve: 6, blur: 1, stacked: true, removeBlends: false },
  },
  {
    id: 'embed',
    label: '埋め込み',
    description: 'トレースせず画像をそのままSVGに埋め込む',
    options: { mode: 'embed' },
  },
];

/** 品質設定ごとの作業解像度 (ピクセル数) */
export const QUALITY_PIXELS: Record<TraceQuality, number> = {
  fast: 350_000,
  normal: 1_000_000,
  high: 2_500_000,
};

/** 小さい画像を拡大してトレースするときの最大倍率 */
export const MAX_UPSCALE = 4;

/** 作業解像度への倍率を求める */
export function workingScale(width: number, height: number, quality: TraceQuality): number {
  const target = QUALITY_PIXELS[quality];
  const s = Math.sqrt(target / Math.max(1, width * height));
  return Math.min(MAX_UPSCALE, s);
}
