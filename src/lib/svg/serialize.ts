/**
 * SVG のシリアライズと整形
 */

/** この要素の中は空白を含めてそのまま出力する */
const PRESERVE = new Set(['text', 'tspan', 'textPath', 'style', 'script', 'title', 'desc', 'foreignObject', 'pre']);

export function serializeSvg(root: SVGSVGElement, pretty = true): string {
  const raw = new XMLSerializer().serializeToString(root);
  return pretty ? prettyXml(raw) : raw;
}

const TOKEN_RE = /(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<[^>]+>)/g;

/** XML 文字列をインデント付きに整形する (テキストを含む要素の中身は保持) */
export function prettyXml(xml: string, indent = '  '): string {
  const tokens = xml.split(TOKEN_RE).filter((t) => t !== '');
  let out = '';
  let depth = 0;
  let i = 0;
  let lastWasOpen = false;

  const tagName = (t: string) => /^<\/?([^\s/>]+)/.exec(t)?.[1] ?? '';
  const localName = (n: string) => n.split(':').pop() ?? n;

  while (i < tokens.length) {
    const t = tokens[i];
    if (!t.startsWith('<')) {
      // タグの間のテキスト (空白のみなら捨てる)
      if (t.trim()) {
        out += t.trim();
        lastWasOpen = false;
      }
      i++;
      continue;
    }
    if (t.startsWith('<?') || t.startsWith('<!')) {
      out += (out ? '\n' : '') + indent.repeat(depth) + t;
      lastWasOpen = false;
      i++;
      continue;
    }
    if (t.startsWith('</')) {
      depth = Math.max(0, depth - 1);
      if (lastWasOpen) out += t;
      else out += '\n' + indent.repeat(depth) + t;
      lastWasOpen = false;
      i++;
      continue;
    }
    const selfClosing = t.endsWith('/>');
    const name = tagName(t);
    out += (out ? '\n' : '') + indent.repeat(depth) + t;
    if (selfClosing) {
      lastWasOpen = false;
      i++;
      continue;
    }
    if (PRESERVE.has(localName(name))) {
      // 対応する閉じタグまでそのまま出力
      let level = 1;
      i++;
      while (i < tokens.length && level > 0) {
        const u = tokens[i];
        if (u.startsWith('</') && tagName(u) === name) level--;
        else if (u.startsWith('<') && !u.startsWith('</') && !u.startsWith('<!') && !u.startsWith('<?') && !u.endsWith('/>') && tagName(u) === name) level++;
        out += u;
        i++;
      }
      lastWasOpen = false;
      continue;
    }
    depth++;
    lastWasOpen = true;
    i++;
  }
  return out + '\n';
}

export function byteSize(text: string): number {
  return new Blob([text]).size;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
