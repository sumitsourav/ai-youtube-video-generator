// Shared constants and easing for the 3D renderer.
//
// The palette and kind -> colour mapping match the server's 2D renderer
// (app/services/coded/draw.py) so a cache is amber and a database is green
// whichever renderer drew the video.

// Layouts are written in a 720x1280 space (LW x LH) and drawn at SCALE times that
// size: 1080x1920 output, the resolution Shorts viewers expect.
export const LW = 720;
export const LH = 1280;
export const SCALE = 1.5;
export const W = LW * SCALE;
export const H = LH * SCALE;
export const FPS = 30;

export const PALETTE = {
  bg: '#0d1117', bg2: '#121821', panel: '#161b22', panel2: '#21262d', border: '#363d46',
  text: '#e6edf3', soft: '#c9d1d9', muted: '#8b949e',
  blue: '#58a6ff', green: '#3fb950', red: '#f85149', amber: '#e3b341', purple: '#bc8cff',
  pink: '#ff7bc4', cyan: '#39d3d7', orange: '#f0883e',
};

export const KIND_COLORS = {
  client: 'blue', browser: 'blue', user: 'blue',
  service: 'purple', app: 'purple', server: 'purple', api: 'purple',
  cache: 'amber', database: 'green', db: 'green',
  queue: 'pink', worker: 'pink',
  container: 'cyan', image: 'cyan', network: 'orange',
  external: 'muted', generic: 'blue',
};

export const KIND_ICONS = {
  database: 'database', db: 'database', cache: 'bolt',
  client: 'monitor', browser: 'monitor', user: 'monitor',
  service: 'stack', app: 'stack', server: 'stack', api: 'stack',
  queue: 'bars', worker: 'bars', container: 'cube', image: 'cube', network: 'globe',
};

export const RESULT_COLORS = { hit: 'green', ok: 'green', miss: 'red', error: 'red', warn: 'amber' };
export const RESULT_BADGES = { hit: 'HIT', ok: 'OK', miss: 'MISS', error: 'ERROR', warn: 'WARN' };

export function hexOf(name) {
  const value = PALETTE[name] || name;
  return value.startsWith('#') ? value : PALETTE.text;
}

export function rgbOf(name) {
  const h = hexOf(name).slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function css(name, alpha = 1) {
  const [r, g, b] = rgbOf(name);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`;
}

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
export const easeInOut = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
export const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
export function easeOutBack(x) {
  x = clamp01(x);
  const c1 = 1.4, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Progress 0..1 of `t` through the window [start, start + length]. */
export function span(t, start, length) {
  if (length <= 0) return t >= start ? 1 : 0;
  return clamp01((t - start) / length);
}
