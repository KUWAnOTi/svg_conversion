/**
 * 動作確認用のサンプル画像 (キャンバスで描いた PNG)
 */

export async function makeSampleImage(kind: 'illustration' | 'lineart'): Promise<Blob> {
  const w = 480;
  const h = 320;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (kind === 'illustration') {
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, w, h);
    // 太陽
    ctx.fillStyle = '#f6b73c';
    ctx.beginPath();
    ctx.arc(380, 80, 42, 0, Math.PI * 2);
    ctx.fill();
    // 山
    ctx.fillStyle = '#3d7a5a';
    ctx.beginPath();
    ctx.moveTo(-10, 260);
    ctx.lineTo(140, 110);
    ctx.lineTo(250, 220);
    ctx.lineTo(320, 150);
    ctx.lineTo(490, 270);
    ctx.lineTo(490, 330);
    ctx.lineTo(-10, 330);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(140, 110);
    ctx.lineTo(172, 142);
    ctx.lineTo(150, 136);
    ctx.lineTo(128, 150);
    ctx.lineTo(112, 138);
    ctx.closePath();
    ctx.fill();
    // 湖
    ctx.fillStyle = '#2f6db5';
    ctx.beginPath();
    ctx.ellipse(250, 280, 150, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    // 文字
    ctx.fillStyle = '#c4413b';
    ctx.font = 'bold 56px system-ui, sans-serif';
    ctx.fillText('SVG', 28, 76);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    // 家の線画
    ctx.beginPath();
    ctx.moveTo(120, 260);
    ctx.lineTo(120, 150);
    ctx.lineTo(220, 70);
    ctx.lineTo(320, 150);
    ctx.lineTo(320, 260);
    ctx.closePath();
    ctx.stroke();
    ctx.strokeRect(195, 190, 50, 70);
    ctx.strokeRect(140, 165, 40, 35);
    ctx.strokeRect(260, 165, 40, 35);
    // 雲
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(390, 80, 22, Math.PI * 0.9, Math.PI * 1.9);
    ctx.arc(420, 70, 26, Math.PI * 1.1, Math.PI * 2.0);
    ctx.arc(445, 90, 18, Math.PI * 1.4, Math.PI * 0.4);
    ctx.lineTo(380, 102);
    ctx.stroke();
    ctx.font = '28px "Hiragino Sans", "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#111';
    ctx.fillText('手描き風の線画', 120, 308);
    ctx.beginPath();
    ctx.moveTo(40, 268);
    ctx.lineTo(440, 268);
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('sample'))), 'image/png'));
}
