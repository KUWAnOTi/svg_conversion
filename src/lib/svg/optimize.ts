/**
 * SVGO による最適化 (動的 import で必要なときだけ読み込む)
 */
import { optimize } from 'svgo/browser';

export function optimizeSvg(text: string, precision = 2): string {
  const result = optimize(text, {
    multipass: true,
    floatPrecision: precision,
    plugins: [
      {
        name: 'preset-default',
        params: {
          overrides: {
            // 再トレース先のグループ id などを残す
            cleanupIds: false,
          },
        },
      },
    ],
  });
  return result.data;
}
