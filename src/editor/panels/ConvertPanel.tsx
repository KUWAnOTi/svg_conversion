import { ImageIcon, RefreshCw, Wand2 } from 'lucide-react';
import { useEditor, setState } from '../store';
import { runTrace, setTraceOptions } from '../actions';
import { PRESETS, workingScale, type BackgroundMode, type TraceMode, type TraceQuality } from '../../lib/trace/options';
import { formatBytes } from '../../lib/svg/serialize';
import { ColorInput, Section, Segmented, Slider, Toggle } from '../ui';

export function ConvertPanel() {
  const source = useEditor((s) => s.source);
  const opts = useEditor((s) => s.traceOptions);
  const preset = useEditor((s) => s.activePreset);
  const tracing = useEditor((s) => s.tracing);
  const stats = useEditor((s) => s.traceStats);
  const showOriginal = useEditor((s) => s.showOriginal);
  const originalOpacity = useEditor((s) => s.originalOpacity);
  const root = useEditor((s) => s.root);

  if (!source) {
    return (
      <div className="panel-empty">
        <Wand2 size={28} strokeWidth={1.5} />
        <p>PNG・JPEG などの画像を読み込むと、ここでSVGへの変換設定を調整できます。</p>
        {root && (
          <p className="muted">
            SVG はそのまま編集できます。
            <button type="button" className="link-btn" onClick={() => setState({ rightTab: 'edit' })}>
              編集タブへ
            </button>
          </p>
        )}
      </div>
    );
  }

  const isColor = opts.mode === 'color';
  const isMono = opts.mode === 'mono';
  const isEmbed = opts.mode === 'embed';
  const ws = workingScale(source.width, source.height, opts.quality);

  return (
    <div className="panel-scroll">
      <div className="source-card">
        <img src={source.url} alt="" />
        <div>
          <div className="source-name" title={source.name}>
            {source.name}
          </div>
          <div className="muted">
            {source.width} × {source.height} px
          </div>
        </div>
      </div>

      <Section title="プリセット">
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={'preset' + (preset === p.id ? ' active' : '')}
              title={p.description}
              onClick={() => setTraceOptions(p.options, p.id)}
            >
              <span className="preset-label">{p.label}</span>
              <span className="preset-desc">{p.description}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="変換設定">
        <Segmented<TraceMode>
          value={opts.mode}
          onChange={(mode) => setTraceOptions({ mode })}
          options={[
            { value: 'color', label: 'カラー', title: '色ごとに輪郭をトレース' },
            { value: 'mono', label: '白黒', title: '明暗で2値化してトレース (線画・文字向け)' },
            { value: 'embed', label: '埋め込み', title: 'トレースせずに画像を埋め込む' },
          ]}
        />

        {isEmbed && <p className="muted small">画像をそのまま SVG の &lt;image&gt; として埋め込みます。パスとしての編集はできません。</p>}

        {isColor && (
          <Slider
            label="色数"
            value={opts.colors}
            min={2}
            max={64}
            onChange={(colors) => setTraceOptions({ colors })}
            hint="使用する色の最大数。少ないほどシンプルな SVG になります"
          />
        )}

        {isMono && (
          <>
            <Toggle
              label="しきい値を自動で決める"
              checked={opts.threshold === null}
              onChange={(auto) => setTraceOptions({ threshold: auto ? null : (stats?.threshold ?? 128) })}
            />
            <Slider
              label="しきい値"
              value={opts.threshold ?? stats?.threshold ?? 128}
              min={1}
              max={254}
              disabled={opts.threshold === null}
              onChange={(threshold) => setTraceOptions({ threshold })}
              hint="この明るさより暗い部分をトレースします"
            />
            <Toggle label="明暗を反転" checked={opts.invert} onChange={(invert) => setTraceOptions({ invert })} />
            <div className="row">
              <span className="field-label">塗りの色</span>
              <ColorInput value={opts.monoColor} onCommit={(monoColor) => setTraceOptions({ monoColor })} />
            </div>
          </>
        )}

        {!isEmbed && (
          <>
            <Slider
              label="ノイズ除去"
              value={opts.noise}
              min={0}
              max={100}
              onChange={(noise) => setTraceOptions({ noise })}
              format={(v) => (v === 0 ? 'なし' : `${v} px²`)}
              hint="この面積より小さい色の塊を周囲の色にまとめます"
            />
            <Slider
              label="エッジ整形"
              value={opts.smoothing}
              min={0}
              max={4}
              onChange={(smoothing) => setTraceOptions({ smoothing })}
              format={(v) => (v === 0 ? 'なし' : `${v}`)}
              hint="輪郭のギザギザや孤立した点を整えます"
            />
            <Slider
              label="なめらかさ"
              value={opts.curve}
              min={0}
              max={10}
              onChange={(curve) => setTraceOptions({ curve })}
              hint="大きいほど曲線がなめらかになり、点の数が減ります (細部は失われます)"
            />
            <Slider
              label="ぼかし"
              value={opts.blur}
              min={0}
              max={5}
              onChange={(blur) => setTraceOptions({ blur })}
              format={(v) => (v === 0 ? 'なし' : `${v}`)}
              hint="写真や JPEG のノイズを減らします (エッジは保持)"
            />
          </>
        )}

        {isColor && (
          <div className="field-stack">
            <span className="field-label">背景</span>
            <Segmented<BackgroundMode>
              size="sm"
              value={opts.background}
              onChange={(background) => setTraceOptions({ background })}
              options={[
                { value: 'none', label: '残す' },
                { value: 'connected', label: '外側を透明に', title: '外周とつながっている背景色を透明にします' },
                { value: 'all', label: '背景色をすべて透明に', title: '背景色と同じ色の部分をすべて透明にします' },
              ]}
            />
          </div>
        )}
      </Section>

      {!isEmbed && (
        <Section title="詳細設定" defaultOpen={false}>
          <div className="field-stack">
            <span className="field-label">解像度 (精度と速度)</span>
            <Segmented<TraceQuality>
              size="sm"
              value={opts.quality}
              onChange={(quality) => setTraceOptions({ quality })}
              options={[
                { value: 'fast', label: '高速' },
                { value: 'normal', label: '標準' },
                { value: 'high', label: '高精度' },
              ]}
            />
            <span className="muted small">
              作業解像度: {Math.round(source.width * ws)} × {Math.round(source.height * ws)} px
              {ws > 1.01 ? ` (${ws.toFixed(1)} 倍に拡大して処理)` : ''}
            </span>
          </div>
          {isColor && (
            <Toggle
              label="色を重ねて隙間をなくす"
              checked={opts.stacked}
              onChange={(stacked) => setTraceOptions({ stacked })}
              hint="下の色を上の色の下まで広げて、色の境界にすき間ができないようにします"
            />
          )}
          {isColor && (
            <Toggle
              label="境界の中間色を取り除く"
              checked={opts.removeBlends}
              onChange={(removeBlends) => setTraceOptions({ removeBlends })}
              hint="アンチエイリアスで生じる色の境界のにじみを、両側の色に振り分けてくっきりさせます"
            />
          )}
          <Toggle
            label="直角を強調"
            checked={opts.rightAngle}
            onChange={(rightAngle) => setTraceOptions({ rightAngle })}
            hint="図形の角をシャープに保ちます"
          />
          <Toggle
            label="同じ色のパスを 1 つにまとめる"
            checked={opts.mergeByColor}
            onChange={(mergeByColor) => setTraceOptions({ mergeByColor })}
            hint="ファイルは小さくなりますが、個別の図形として選択できなくなります"
          />
          <Slider
            label="座標の精度 (小数点以下)"
            value={opts.precision}
            min={0}
            max={3}
            onChange={(precision) => setTraceOptions({ precision })}
          />
        </Section>
      )}

      <Section title="結果">
        {tracing ? (
          <div className="progress">
            <div className="progress-bar">
              <div style={{ width: `${Math.round(tracing.progress * 100)}%` }} />
            </div>
            <span className="muted small">{tracing.stage}…</span>
          </div>
        ) : stats ? (
          <dl className="stats">
            <dt>処理時間</dt>
            <dd>{(stats.ms / 1000).toFixed(2)} 秒</dd>
            {!isEmbed && (
              <>
                <dt>パス数</dt>
                <dd>{stats.pathCount.toLocaleString()}</dd>
                <dt>色数</dt>
                <dd>{stats.colors}</dd>
              </>
            )}
            {stats.threshold !== undefined && (
              <>
                <dt>しきい値</dt>
                <dd>{stats.threshold}</dd>
              </>
            )}
            <dt>サイズ</dt>
            <dd>{formatBytes(stats.bytes)}</dd>
          </dl>
        ) : null}
        <Toggle
          label={
            <>
              <ImageIcon size={14} /> 元の画像を重ねて比較
            </>
          }
          checked={showOriginal}
          onChange={(v) => setState({ showOriginal: v })}
        />
        {showOriginal && (
          <Slider
            label="元画像の不透明度"
            value={Math.round(originalOpacity * 100)}
            min={0}
            max={100}
            format={(v) => `${v}%`}
            onChange={(v) => setState({ originalOpacity: v / 100 })}
          />
        )}
        <button type="button" className="btn" onClick={() => runTrace()} disabled={!!tracing}>
          <RefreshCw size={14} /> 再変換
        </button>
        <p className="muted small">
          設定を変えると自動で再変換されます。変換後の SVG は「編集」タブで色や形を修正できます (再変換すると編集内容は置き換わります)。
        </p>
      </Section>
    </div>
  );
}
