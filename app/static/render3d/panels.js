// Terminal and code scenes: a floating screen in 3D space showing text that
// types and reveals line by line. The screen's content is drawn with Canvas2D
// every frame it changes and mapped onto a plane; ports of TerminalScene and
// CodeScene in app/services/coded/scenes_text.py, so typing speed, wrapping and
// colouring match the 2D renderer.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { css, easeOut, hexOf, smooth, span } from './theme.js';
import { MONO, SANS, fillRR, font, makeCanvas, measure, roundRect, strokeRR, text, wrap } from './draw2d.js';
import { canvasTexture } from './textures.js';
import { bandShift, fitDistance } from './stage.js';
import { LAYOUT } from './hud.js';

// CSS-pixel size of the panel; the canvas is drawn at 2x for crisp text.
export const PW = 640, PH = 690, RES = 2;
const WORLD_W = 5.1, WORLD_H = (WORLD_W * PH) / PW;

const OUT_COLORS = { info: 'soft', ok: 'green', error: 'red', warn: 'amber', dim: 'muted' };
const BANNER_ACCENT = { error: 'red', ok: 'green', warn: 'amber' };

/** Shared body of a screen scene: the slab, its glow frame, the live texture
 * and the camera. Subclasses implement paint(ctx, t). */
class ScreenScene {
  constructor(spec, duration) {
    this.title = spec.title || '';
    this.duration = Math.max(0.5, duration);
    this.group = new THREE.Group();

    this.canvas = makeCanvas(PW * RES, PH * RES);
    this.ctx = this.canvas.getContext('2d');
    this.texture = canvasTexture(this.canvas, { anisotropy: 8 });

    const slab = new THREE.Mesh(
      new RoundedBoxGeometry(WORLD_W + 0.28, WORLD_H + 0.28, 0.18, 5, 0.1),
      new THREE.MeshPhysicalMaterial({ color: 0x0b0f15, roughness: 0.35, metalness: 0.6, clearcoat: 0.5 }),
    );
    this.frame = new THREE.Mesh(
      new RoundedBoxGeometry(WORLD_W + 0.42, WORLD_H + 0.42, 0.22, 5, 0.14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(hexOf('blue')).multiplyScalar(0.9), side: THREE.BackSide }),
    );
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_H),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true }),
    );
    screen.position.z = 0.1;
    this.group.add(slab, this.frame, screen);
    this.screen = screen;

    this.baseDistance = Math.max(12, fitDistance(WORLD_W + 0.8, WORLD_H + 0.8, 1.06));
  }

  update(t) {
    const enter = easeOut(span(t, 0, 0.55));
    this.group.scale.setScalar(0.9 + 0.1 * enter);
    this.group.position.y = (1 - enter) * -0.8;
    this.group.rotation.y = Math.sin(0.5 * t) * 0.06;
    this.group.rotation.x = Math.sin(0.37 * t + 1) * 0.025;

    const ctx = this.ctx;
    ctx.setTransform(RES, 0, 0, RES, 0, 0);
    ctx.clearRect(0, 0, PW, PH);
    this.paint(ctx, t);
    this.texture.needsUpdate = true;

    const glow = this.glowAt ? this.glowAt(t) : 0;
    this.frame.material.color.copy(new THREE.Color(hexOf(this.accentAt ? this.accentAt(t) : 'blue'))).multiplyScalar(0.8 + 2.0 * glow);
  }

  camera(t) {
    const d = this.baseDistance * (1.03 - 0.05 * smooth(span(t, 0, this.duration)));
    const yaw = 0.2 * Math.sin(0.5 * t + 0.6);
    const target = new THREE.Vector3(0, 0, 0);
    target.y -= bandShift(d, (LAYOUT.contentTop + LAYOUT.contentBottom) / 2);
    return {
      position: new THREE.Vector3(Math.sin(yaw) * d, target.y + 0.5 + 0.5 * Math.sin(0.4 * t), Math.cos(yaw) * d),
      target,
      floorY: -WORLD_H / 2 - 1.2,
    };
  }

  hud(t) {
    const note = this.noteAt(t);
    return {
      title: this.title,
      titleAlpha: easeOut(span(t, 0, 0.4)),
      banner: note ? { text: note.text, accent: note.accent, alpha: easeOut(span(t, note.at, 0.25)) } : null,
    };
  }

  chrome(ctx, name, alpha) {
    fillRR(ctx, 0, 0, PW, PH, 18, '#0a0d12', 0.97 * alpha);
    ctx.save();
    roundRect(ctx, 0, 0, PW, PH, 18);
    ctx.clip();
    ctx.fillStyle = css('panel2', alpha);
    ctx.fillRect(0, 0, PW, 42);
    ctx.restore();
    strokeRR(ctx, 1, 1, PW - 2, PH - 2, 18, 'border', alpha, 2);
    [['red', 24], ['amber', 46], ['green', 68]].forEach(([c, x]) => {
      ctx.beginPath(); ctx.arc(x, 21, 6.5, 0, Math.PI * 2); ctx.fillStyle = css(c, 0.9 * alpha); ctx.fill();
    });
    text(ctx, name, PW / 2, 27, { f: font('400', 16, MONO), color: 'muted', alpha, align: 'center' });
  }
}

// ---------------------------------------------------------------------------
// terminal
// ---------------------------------------------------------------------------

function hardWrap(str, width) {
  if (width < 4) return [str];
  const rows = [];
  for (const paragraph of str.split('\n')) {
    let rest = paragraph;
    while (rest.length > width) {
      let cut = rest.lastIndexOf(' ', width);
      if (cut < width * 0.4) cut = width;
      rows.push(rest.slice(0, cut).trimEnd());
      rest = rest[cut] === ' ' ? rest.slice(cut).trimStart() : rest.slice(cut);
    }
    rows.push(rest);
  }
  return rows;
}

export class TerminalScene extends ScreenScene {
  constructor(spec, duration) {
    super(spec, duration);
    this.shell = spec.shell || 'bash';
    this.fs = 23;
    this.lineH = 32;
    this.padX = 22;
    this.f = font('400', this.fs, MONO);
    this.fb = font('700', this.fs, MONO);
    this.cw = measure(this.ctx, 'M', this.f);
    this.cols = Math.floor((PW - 2 * this.padX) / this.cw);
    this.capacity = Math.floor((PH - 42 - 36) / this.lineH);

    this.entries = spec.lines.map((raw) => {
      const isCmd = 'cmd' in raw;
      const str = isCmd ? raw.cmd : raw.out || '';
      return {
        cmd: isCmd, text: str, kind: raw.kind || 'info', note: raw.note || null,
        rows: hardWrap(str, this.cols - (isCmd ? 2 : 0)),
      };
    });
    const weights = this.entries.map((e) => (e.cmd ? 0.7 + 0.05 * e.text.length : 0.45));
    const start = 0.5, end = Math.max(1.5, this.duration - 0.6);
    const scale = (end - start) / (weights.reduce((a, b) => a + b, 0) || 1);
    let clock = start;
    this.entries.forEach((e, i) => { e.t0 = clock; e.t1 = clock + weights[i] * scale; clock = e.t1; });
  }

  lastNote(t) {
    let found = null;
    for (const e of this.entries) if (t >= e.t0 && e.note) found = e;
    return found;
  }

  noteAt(t) {
    const e = this.lastNote(t);
    return e ? { text: e.note, accent: BANNER_ACCENT[e.kind] || 'blue', at: e.t0 } : null;
  }

  accentAt(t) { const e = this.lastNote(t); return e ? BANNER_ACCENT[e.kind] || 'blue' : 'blue'; }

  glowAt(t) {
    const e = this.lastNote(t);
    return e ? easeOut(span(t, e.t0, 0.2)) * (1 - smooth(span(t, e.t0 + 0.4, 1.2))) : 0;
  }

  paint(ctx, t) {
    this.chrome(ctx, this.shell, 1);

    const rows = [];
    for (const e of this.entries) {
      if (t < e.t0) break;
      if (e.cmd) {
        const typed = Math.round(span(t, e.t0, (e.t1 - e.t0) * 0.82) * e.text.length);
        let consumed = 0;
        e.rows.forEach((row, i) => {
          const shown = row.slice(0, Math.max(0, typed - consumed));
          consumed += row.length;
          if (shown || i === 0) rows.push({ kind: 'cmd', text: shown, first: i === 0 });
        });
      } else {
        const fade = span(t, e.t0, 0.18);
        e.rows.forEach((row) => rows.push({ kind: e.kind, text: row, fade }));
      }
    }
    const last = this.entries[this.entries.length - 1];
    const finished = last && t >= last.t1;
    if (finished) rows.push({ kind: 'prompt', text: '', first: true });
    const visible = rows.length > this.capacity ? rows.slice(rows.length - this.capacity) : rows;

    const x0 = this.padX, y0 = 42 + 36;
    let cursor = null;
    visible.forEach((row, i) => {
      const y = y0 + i * this.lineH;
      if (row.kind === 'cmd' || row.kind === 'prompt') {
        if (row.first) text(ctx, '$', x0, y, { f: this.fb, color: 'green' });
        this.command(ctx, row.text, x0 + 2 * this.cw, y, row.first && row.kind === 'cmd');
        cursor = { x: x0 + 2 * this.cw + row.text.length * this.cw, y };
      } else {
        text(ctx, row.text, x0, y, { f: this.f, color: OUT_COLORS[row.kind] || 'soft', alpha: row.fade });
        cursor = null;
      }
    });

    if (cursor && (Math.floor(t * 2.2) % 2 === 0 || !finished)) {
      ctx.fillStyle = css('text', 0.85);
      ctx.fillRect(cursor.x + 1, cursor.y - this.fs + 3, this.cw * 0.9, this.fs + 3);
    }
  }

  /** Command name cyan, flags amber, the rest plain - enough structure to read a
   * long docker invocation at a glance. */
  command(ctx, str, x, y, colourFirst) {
    let pos = 0;
    let first = true;
    for (const token of str.split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) { pos += token.length; continue; }
      const name = colourFirst && first ? 'cyan' : token.startsWith('-') ? 'amber' : 'text';
      first = false;
      text(ctx, token, x + pos * this.cw, y, { f: this.f, color: name });
      pos += token.length;
    }
  }
}

// ---------------------------------------------------------------------------
// code
// ---------------------------------------------------------------------------

const KEYWORDS = {
  dockerfile: ['FROM', 'RUN', 'CMD', 'COPY', 'ADD', 'WORKDIR', 'ENV', 'EXPOSE', 'ENTRYPOINT', 'ARG', 'USER', 'VOLUME', 'LABEL', 'HEALTHCHECK', 'AS', 'ONBUILD', 'SHELL'],
  python: ['def', 'class', 'return', 'import', 'from', 'if', 'else', 'elif', 'for', 'in', 'while', 'with', 'as', 'try', 'except', 'finally', 'lambda', 'None', 'True', 'False', 'not', 'and', 'or', 'raise', 'yield', 'async', 'await', 'pass'],
  js: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'await', 'async', 'import', 'from', 'export', 'new', 'class', 'try', 'catch', 'throw', 'null', 'true', 'false'],
  bash: ['if', 'then', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac', 'function', 'export'],
  yaml: [], json: [],
};
const LANG_ALIASES = { docker: 'dockerfile', sh: 'bash', shell: 'bash', yml: 'yaml', javascript: 'js', node: 'js', py: 'python' };
const TOKEN = /(?<comment>#.*|\/\/.*)|(?<string>"[^"]*"|'[^']*')|(?<number>\b\d+(?:\.\d+)?\b)|(?<word>[A-Za-z_][\w.-]*)/g;

/** Per-character colour names for one line. Deliberately small: a handful of
 * rules that make Dockerfiles, YAML and shell read as code, not a lexer. */
export function highlight(str, language) {
  const colors = new Array(str.length).fill('soft');
  const lang = LANG_ALIASES[(language || '').toLowerCase()] || (language || '').toLowerCase();
  const keywords = new Set(KEYWORDS[lang] || []);

  if (lang === 'yaml') {
    const m = /^(\s*-?\s*)([\w.\-/]+)(:)/.exec(str);
    if (m) for (let i = m[1].length; i < m[1].length + m[2].length; i += 1) colors[i] = 'blue';
  }
  for (const m of str.matchAll(TOKEN)) {
    const g = m.groups;
    let name = null;
    if (g.comment) name = 'muted';
    else if (g.string) name = 'cyan';
    else if (g.number) name = 'orange';
    else if (g.word) {
      if (keywords.has(g.word)) name = 'pink';
      else if (lang === 'bash' && m.index === str.length - str.trimStart().length) name = 'blue';
    }
    if (name) for (let i = m.index; i < m.index + m[0].length; i += 1) if (colors[i] === 'soft') colors[i] = name;
  }
  return colors;
}

export class CodeScene extends ScreenScene {
  constructor(spec, duration) {
    super(spec, duration);
    this.language = spec.language || '';
    this.filename = spec.filename || spec.language || 'code';
    this.fs = 24;
    this.lineH = 40;
    this.gutter = 56;
    this.f = font('400', this.fs, MONO);
    this.cw = measure(this.ctx, 'M', this.f);
    this.cols = Math.floor((PW - this.gutter - 28) / this.cw);
    this.capacity = Math.floor((PH - 42 - 30) / this.lineH);

    this.lines = spec.lines.map((raw) => {
      const str = typeof raw === 'string' ? raw : raw.text || '';
      return { text: str, note: typeof raw === 'string' ? null : raw.note || null, colors: highlight(str, this.language), rows: this.rowsOf(str) };
    });
    const start = 0.5, end = Math.max(1.5, this.duration - 0.7);
    const step = (end - start) / Math.max(1, this.lines.length);
    this.lines.forEach((ln, i) => { ln.t0 = start + i * step; ln.t1 = ln.t0 + step; });
  }

  /** Row spans into the line; continuation rows get a hanging indent so wrapped
   * code stays legible. */
  rowsOf(str) {
    if (str.length <= this.cols) return [[0, str.length]];
    const rows = [];
    let i = 0;
    while (i < str.length) {
      const w = rows.length ? this.cols - 4 : this.cols;
      let end = Math.min(str.length, i + w);
      if (end < str.length) {
        const cut = str.lastIndexOf(' ', end);
        if (cut > i + w * 0.4) end = cut + 1;
      }
      rows.push([i, end]);
      i = end;
    }
    return rows;
  }

  active(t) {
    let a = null;
    for (const ln of this.lines) if (t >= ln.t0) a = ln;
    return a;
  }

  noteAt(t) { const a = this.active(t); return a && a.note ? { text: a.note, accent: 'blue', at: a.t0 } : null; }
  glowAt(t) { const a = this.active(t); return a ? easeOut(span(t, a.t0, 0.2)) * (1 - smooth(span(t, a.t0 + 0.2, 0.9))) * 0.6 : 0; }

  paint(ctx, t) {
    this.chrome(ctx, this.filename, 1);
    const shown = this.lines.filter((ln) => t >= ln.t0);
    const active = shown[shown.length - 1];
    const total = shown.reduce((n, ln) => n + ln.rows.length, 0);
    const skip = Math.max(0, total - this.capacity);

    let yRow = 0;
    const y0 = 42 + 40;
    this.lines.forEach((ln, idx) => {
      if (t < ln.t0) return;
      const a = easeOut(span(t, ln.t0, 0.3));
      ln.rows.forEach(([s, e], r) => {
        if (yRow < skip) { yRow += 1; return; }
        const y = y0 + (yRow - skip) * this.lineH;
        if (ln === active) {
          ctx.fillStyle = css('blue', 0.13 * a); ctx.fillRect(4, y - 27, PW - 8, this.lineH - 2);
          ctx.fillStyle = css('blue', a); ctx.fillRect(4, y - 27, 4, this.lineH - 2);
        }
        if (r === 0) text(ctx, String(idx + 1), this.gutter - 14, y, { f: font('400', 18, MONO), color: 'muted', alpha: a * 0.8, align: 'right' });
        const x = this.gutter + (r ? this.cw * 4 : 0) + (1 - a) * 14;
        let i = s;
        while (i < e) {
          let j = i;
          while (j < e && ln.colors[j] === ln.colors[i]) j += 1;
          text(ctx, ln.text.slice(i, j), x + (i - s) * this.cw, y, { f: this.f, color: ln.colors[i], alpha: a });
          i = j;
        }
        yRow += 1;
      });
    });
  }
}

export { SANS, wrap };
