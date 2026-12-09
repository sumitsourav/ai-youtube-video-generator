// Canvas2D helpers: text layout, rounded shapes, pills and icons.
//
// Everything on a 3D surface that isn't geometry - labels on nodes, the
// terminal and code panels, the overlay - is drawn with these and mapped onto
// planes as textures. They are ports of the server renderer's skia helpers so
// both renderers lay text out the same way.

import { PALETTE, css } from './theme.js';

export const SANS = '"DejaVu Sans", sans-serif';
export const MONO = '"DejaVu Sans Mono", monospace';

const FACES = [
  ['DejaVu Sans', '400', 'DejaVuSans.ttf'],
  ['DejaVu Sans', '700', 'DejaVuSans-Bold.ttf'],
  ['DejaVu Sans Mono', '400', 'DejaVuSansMono.ttf'],
  ['DejaVu Sans Mono', '700', 'DejaVuSansMono-Bold.ttf'],
];

/** Load the bundled typefaces. Text drawn before they arrive would silently
 * fall back to whatever the device has, so a video would look different on
 * every machine - and differently again from the server's renderer. */
export async function loadFonts(baseUrl) {
  await Promise.all(FACES.map(async ([family, weight, file]) => {
    const face = new FontFace(family, `url(${baseUrl}/${file})`, { weight });
    await face.load();
    document.fonts.add(face);
  }));
}

export const font = (weight, size, family = SANS) => `${weight} ${size}px ${family}`;

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function fillRR(ctx, x, y, w, h, r, color, alpha = 1) {
  if (alpha <= 0) return;
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = css(color, alpha);
  ctx.fill();
}

export function strokeRR(ctx, x, y, w, h, r, color, alpha = 1, lineWidth = 2) {
  if (alpha <= 0) return;
  roundRect(ctx, x, y, w, h, r);
  ctx.strokeStyle = css(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function text(ctx, str, x, y, { f, color = 'text', alpha = 1, align = 'left' } = {}) {
  if (!str || alpha <= 0) return;
  ctx.font = f;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = css(color, alpha);
  ctx.fillText(str, x, y);
}

export function measure(ctx, str, f) {
  ctx.font = f;
  return ctx.measureText(str).width;
}

/** Shrink a font until the text fits `maxWidth`. */
export function fitFont(ctx, weight, family, str, maxWidth, start, minimum = 14) {
  let size = start;
  while (size > minimum && measure(ctx, str, font(weight, size, family)) > maxWidth) size -= 1;
  return font(weight, size, family);
}

/** Greedy word wrap. A single token wider than the line (a long path or URL)
 * is broken by character instead of being left to run off the texture. */
export function wrap(ctx, str, f, maxWidth) {
  const lines = [];
  ctx.font = f;
  for (const paragraph of String(str).split('\n')) {
    let current = '';
    for (const word of paragraph.split(' ')) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) { current = candidate; continue; }
      if (current) lines.push(current);
      current = word;
      while (ctx.measureText(current).width > maxWidth && current.length > 1) {
        let cut = current.length - 1;
        while (cut > 1 && ctx.measureText(current.slice(0, cut)).width > maxWidth) cut -= 1;
        lines.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
    lines.push(current);
  }
  return lines;
}

export function pill(ctx, str, cx, cy, color, { f = font('700', 17, MONO), alpha = 1, height = 30, padX = 13 } = {}) {
  const w = measure(ctx, str, f) + padX * 2;
  const x = cx - w / 2, y = cy - height / 2;
  // Opaque backing first, so whatever passes behind the pill can't show
  // through the text.
  fillRR(ctx, x, y, w, height, height / 2, 'bg', 0.96 * alpha);
  fillRR(ctx, x, y, w, height, height / 2, color, 0.18 * alpha);
  strokeRR(ctx, x, y, w, height, height / 2, color, alpha, 1.7);
  text(ctx, str, cx, cy + parseFloat(f.match(/(\d+(?:\.\d+)?)px/)[1]) * 0.35, { f, color, alpha, align: 'center' });
  return w;
}

/** Small glyphs for node kinds, drawn inside a 28x28 box at (x, y). */
export function drawIcon(ctx, name, x, y, color = 'blue', alpha = 1) {
  ctx.save();
  ctx.strokeStyle = css(color, alpha);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const line = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x + x1, y + y1); ctx.lineTo(x + x2, y + y2); ctx.stroke(); };
  const oval = (ox, oy, ow, oh) => { ctx.beginPath(); ctx.ellipse(x + ox + ow / 2, y + oy + oh / 2, ow / 2, oh / 2, 0, 0, Math.PI * 2); ctx.stroke(); };
  const rr = (rx, ry, rw, rh, r) => { roundRect(ctx, x + rx, y + ry, rw, rh, r); ctx.stroke(); };
  const poly = (pts, close = true) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px, y + py) : ctx.moveTo(x + px, y + py)));
    if (close) ctx.closePath();
    ctx.stroke();
  };

  if (name === 'database') {
    oval(2, 1, 24, 8); oval(2, 8, 24, 8); oval(2, 15, 24, 8);
    line(2, 5, 2, 19); line(26, 5, 26, 19);
  } else if (name === 'bolt') {
    poly([[16, 1], [6, 15], [13, 15], [11, 27], [23, 11], [15, 11]]);
  } else if (name === 'monitor') {
    rr(1, 3, 26, 17, 3); line(14, 20, 14, 25); line(8, 25, 20, 25);
  } else if (name === 'stack') {
    rr(2, 2, 24, 10, 3); rr(2, 15, 24, 10, 3);
    ctx.fillStyle = css(color, alpha);
    ctx.beginPath(); ctx.arc(x + 7, y + 7, 1.3, 0, Math.PI * 2); ctx.arc(x + 7, y + 20, 1.3, 0, Math.PI * 2); ctx.fill();
  } else if (name === 'bars') {
    line(3, 5, 25, 5); line(3, 13, 25, 13); line(3, 21, 25, 21);
  } else if (name === 'cube') {
    poly([[14, 2], [25, 8], [25, 20], [14, 26], [3, 20], [3, 8]]);
    line(3, 8, 14, 14); line(25, 8, 14, 14); line(14, 14, 14, 26);
  } else if (name === 'globe') {
    ctx.beginPath(); ctx.arc(x + 14, y + 14, 12, 0, Math.PI * 2); ctx.stroke();
    oval(8, 2, 12, 24); line(2, 14, 26, 14);
  }
  ctx.restore();
}
