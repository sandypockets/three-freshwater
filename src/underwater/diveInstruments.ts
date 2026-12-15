import type { DiveGear } from '../water/diveWaters';

export function drawViewport(canvas: HTMLCanvasElement, gear: DiveGear) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight,
    ratio = Math.min(2, devicePixelRatio);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx || !width || !height) return;
  ctx.scale(ratio, ratio);
  const sub = gear === 'sub',
    cx = width * 0.5,
    cy = height * (sub ? 0.43 : 0.4);
  const rx = width * (sub ? 0.592 : 0.7),
    ry = height * (sub ? 0.667 : 0.8);
  const shape = (scale: number) => {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * scale, ry * scale, 0, 0, Math.PI * 2);
  };
  const steel = ctx.createLinearGradient(0, 0, width * 0.37, height);
  for (const [at, color] of [
    [0, '#53635e'],
    [0.14, '#252f30'],
    [0.42, '#182221'],
    [0.74, '#3b4945'],
    [0.88, '#1b2424'],
    [1, '#0b1213'],
  ] as const)
    steel.addColorStop(at, color);
  ctx.fillStyle = sub ? steel : '#141b1b';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'black';
  shape(0.973);
  ctx.fill();
  ctx.restore();
  shape(0.974);
  ctx.lineWidth = sub ? 5 : 3;
  ctx.strokeStyle = '#162422';
  ctx.stroke();
  shape(0.984);
  ctx.lineWidth = sub ? 9 : 4;
  ctx.strokeStyle = '#27302e';
  ctx.stroke();
  shape(0.994);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(180,192,173,.46)';
  ctx.stroke();
  if (sub) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 28) {
      const x = cx + rx * 1.027 * Math.cos(a),
        y = cy + ry * 1.027 * Math.sin(a),
        r = Math.max(2.8, height * 0.0055);
      if (x < -r || x > width + r || y < -r || y > height + r) continue;
      const bevel = ctx.createRadialGradient(x - r * 0.35, y - r * 0.5, 0.1, x, y, r);
      bevel.addColorStop(0, '#a9b2a0');
      bevel.addColorStop(0.35, '#768178');
      bevel.addColorStop(0.68, '#47524a');
      bevel.addColorStop(0.85, '#151c1a');
      bevel.addColorStop(1, '#66736a');
      ctx.fillStyle = bevel;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = '#26312c';
      ctx.lineWidth = r * 0.3;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.4, y + r * 0.24);
      ctx.lineTo(x + r * 0.4, y - r * 0.24);
      ctx.stroke();
    }
  }
  const vignette = ctx.createRadialGradient(cx, cy, width * 0.12, cx, cy, Math.max(width * 0.64, height * 0.76));
  vignette.addColorStop(0, 'transparent');
  vignette.addColorStop(0.7, 'rgba(4,19,17,.04)');
  vignette.addColorStop(1, 'rgba(4,16,15,.29)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}
