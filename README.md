# SVG Conversion

画像や図形を **ドラッグ＆ドロップ / 貼り付け / アップロード** して SVG に変換し、そのままブラウザ上で修正できる Web アプリです。
処理はすべてブラウザ内で行われ、画像がサーバーに送信されることはありません。

## できること

### 入力
- **ドラッグ＆ドロップ**: 画像ファイル・SVG ファイル (他のタブからの画像ドラッグも可能な範囲で対応)
- **貼り付け (Ctrl+V / ⌘+V)**: スクリーンショット、PowerPoint・Excel・Keynote などでコピーした図形 (画像として渡されたもの)、SVG コードのテキスト、Figma の「Copy as SVG」など
- **ファイル選択**: PNG / JPEG / GIF / WebP / BMP / SVG
- ドキュメントを開いているときは「新しく開く」か「レイヤーとして追加」を選べます (ドロップ時に選択、貼り付けはツールバーの「読み込み時」で切り替え、`Ctrl+Shift+V` で常に追加)

### ラスタ画像 → SVG 変換 (トレース)
- プリセット: **イラスト / 図・ロゴ / 線画・白黒 / 写真 / 埋め込み**
- カラー (k-means 減色) と白黒 (大津の 2 値化) の 2 方式
- 調整項目: 色数、ノイズ除去、エッジ整形、なめらかさ、ぼかし、背景の透明化、解像度など
- アンチエイリアスで生じる「境界の中間色」を自動で取り除き、くっきりした輪郭に
- 色レイヤーを重ねて、色と色の間に隙間ができないように出力
- 小さな画像は自動で拡大してからトレースし、なめらかな曲線を得ます
- 元画像を重ねて比較表示
- 変換は Web Worker で実行 (UI が固まりません)。設定を変えると自動で再変換

### SVG の修正
- クリック / 範囲ドラッグで選択、ドラッグで移動、ハンドルで拡大縮小 (Shift で縦横比固定、Alt で中心基準)
- グループのダブルクリックで中に入って編集、`Ctrl+クリック` で直接選択
- 塗り・線・線の太さ・不透明度・位置とサイズ (X/Y/W/H)・テキストの内容や文字サイズ
- **カラーパレット**: 使われている色の一覧から、色をまとめて置き換え・その色の図形を選択/削除・近い色の統合
- 複製・削除・グループ化/解除・反転・90° 回転・重ね順の変更
- 四角形・楕円・直線・テキストの追加
- レイヤーパネル (表示/非表示の切り替え)
- 背景色、viewBox、出力サイズ、内容に合わせたトリミング
- 小さな図形の一括削除、同じ色のパスの結合、**SVGO による最適化**
- **コード**タブで SVG を直接編集 (`Ctrl+Enter` で反映)
- 元に戻す / やり直し、作業内容の自動保存 (ブラウザの localStorage)

### 書き出し
- SVG ダウンロード (整形済み / SVGO で最適化)
- SVG コードをコピー
- PNG ダウンロード / PNG をクリップボードにコピー (1x / 2x / 4x)

## キーボードショートカット

| 操作 | キー |
| --- | --- |
| 貼り付け (読み込み) | `Ctrl+V` (レイヤーとして追加: `Ctrl+Shift+V`) |
| ファイルを開く / SVG を保存 | `Ctrl+O` / `Ctrl+S` |
| 元に戻す / やり直し | `Ctrl+Z` / `Ctrl+Shift+Z`・`Ctrl+Y` |
| 選択ツール / 手のひら / 四角形 / 楕円 / 直線 / テキスト | `V` / `H` / `R` / `O` / `L` / `T` |
| 一時的に手のひら | `Space` + ドラッグ |
| すべて選択 / コピー / 切り取り / 複製 | `Ctrl+A` / `Ctrl+C` / `Ctrl+X` / `Ctrl+D` |
| 削除 | `Delete` / `Backspace` |
| 移動 (1px / 10px) | 矢印キー / `Shift`+矢印キー |
| グループ化 / 解除 | `Ctrl+G` / `Ctrl+Shift+G` |
| 前面へ / 背面へ (最前面・最背面は `Shift`) | `Ctrl+]` / `Ctrl+[` |
| ズーム / 画面に合わせる / 100% | ホイール・`Ctrl+±` / `Ctrl+0` / `Ctrl+1` |
| 選択解除・グループから出る | `Esc` |

macOS では `Ctrl` の代わりに `⌘` を使います。

## 開発

Node.js 20 以上が必要です。

```bash
npm install
```

```bash
npm run dev
```

ブラウザで表示された URL (通常 http://localhost:5173) を開きます。

```bash
npm test          # 変換処理のユニットテスト (Vitest)
npm run build     # 型チェック + 本番ビルド (dist/)
npm run preview   # ビルド結果の確認
```

## 公開 (GitHub Pages)

`.github/workflows/deploy.yml` が `main` ブランチへの push 時にビルドして GitHub Pages に公開します。
初回のみ、リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** に設定してください
(設定前のワークフロー実行はデプロイ手順で失敗します。設定後に Actions タブから再実行してください)。

`vite.config.ts` で `base: './'` にしているため、どのサブパスに置いても動作します。`dist/` を任意の静的ホスティングに置くこともできます。

## 仕組み

```
src/
├── lib/
│   ├── trace/          ラスタ → SVG 変換 (DOM 非依存、Web Worker で実行)
│   │   ├── quantize.ts   k-means 減色 (OKLab)・中間色の除去・2 値化
│   │   ├── filters.ts    ぼかし・多数決フィルタ・小さな塊の統合・背景除去
│   │   ├── pipeline.ts   色ごとの輪郭抽出と曲線近似 (imagetracerjs) → SVG 文字列
│   │   └── worker.ts / client.ts
│   ├── svg/            SVG の解析・サニタイズ・整形・色・座標変換・最適化 (SVGO)
│   ├── import.ts       ドロップ / 貼り付け内容の判別
│   ├── raster.ts       画像の読み込み
│   └── export.ts       SVG / PNG の書き出し
└── editor/             エディタ UI (React + zustand)
    ├── Canvas.tsx      シャドウ DOM 上での描画・選択・移動・拡大縮小・図形作成
    ├── actions.ts      ドキュメント操作・履歴・トレースの実行
    └── panels/         変換 / 編集 / コード / レイヤーの各パネル
```

変換の流れ:

1. 画像を作業解像度に拡大・縮小 (小さい画像は最大 4 倍に拡大)
2. (任意) エッジを保持したぼかし
3. 減色: ベタ塗り部分の色を優先して初期値を選ぶ k-means (OKLab 色空間)、または大津の方法による 2 値化
4. 境界の中間色 (アンチエイリアス) を両側の色に振り分け、多数決フィルタ・小さな塊の統合・背景の透明化
5. 各色のマスクから輪郭を抽出し、直線と 2 次ベジェ曲線で近似 ([imagetracerjs](https://github.com/jankovicsandras/imagetracerjs))
6. 元のサイズの座標に戻して SVG を生成

読み込んだ SVG からは `<script>` やイベントハンドラ属性などを取り除き、シャドウ DOM 内に表示するので、SVG 内のスタイルがアプリに影響することはありません。

## 使用ライブラリ

- [React](https://react.dev/) (MIT) / [zustand](https://github.com/pmndrs/zustand) (MIT) / [lucide](https://lucide.dev/) (ISC)
- [imagetracerjs](https://github.com/jankovicsandras/imagetracerjs) (Unlicense / パブリックドメイン)
- [SVGO](https://github.com/svg/svgo) (MIT)
- [Vite](https://vite.dev/) / [Vitest](https://vitest.dev/) (MIT)
