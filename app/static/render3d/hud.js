// The screen-space layer drawn over the 3D view: the scene title, the note that
// explains the current step, and the captions. Drawn with Canvas2D onto a
// full-frame texture, then composited after tone-mapping so text stays crisp
// and untinted.
//
// Layout (720x1280): title at the top, 3D content in the middle, the note
// banner below it, captions in the bottom strip.

import * as THREE from 'three';
import { W, H, LW, LH, SCALE, css, easeOut, clamp01 } from './theme.js';
import { SANS, fillRR, font, makeCanvas, roundRect, strokeRR, text, wrap, fitFont } from './draw2d.js';
import { canvasTexture } from './textures.js';

export const LAYOUT = {
  titleBaseline: 112,
  contentTop: 160,
  contentBottom: 930,
  bannerTop: 946,
  captionBottom: 1040,
};

export class Hud {
  constructor() {
    this.canvas = makeCanvas(W, H);
    this.ctx = this.canvas.getContext('2d');
    this.texture = canvasTexture(this.canvas, { mipmaps: false, anisotropy: 1 });
    this.signature = '';

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 0, 10);
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }),
    );
    this.scene.add(plane);
  }

  /** state: { title, titleAlpha, banner: {text, accent, alpha}, veil, caption: {text, pop} } */
  update(state) {
    const r = (x) => Math.round(x * 50) / 50;
    const sig = [
      state.title || '', r(state.titleAlpha ?? 1), state.banner?.text || '', state.banner?.accent || '',
      r(state.banner?.alpha ?? 0), r(state.veil ?? 0), state.caption?.text || '', r(state.caption?.pop ?? 1), state.caption?.active ?? -2, r(state.caption?.wordPop ?? 0),
      state.hook ? `${state.hook.text}@${Math.round(state.hook.t * 40)}` : '', Math.round((state.progress ?? -1) * 400),
      state.outro ? `${state.outro.cta}${state.outro.ask}@${Math.round(state.outro.a * 50)}` : '', r(state.flash ?? 0),
    ].join('|');
    if (sig === this.signature) return;
    this.signature = sig;

    const ctx = this.ctx;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.clearRect(0, 0, LW, LH);
    if ((state.veil ?? 0) > 0.002) {
      ctx.fillStyle = `rgba(13,17,23,${clamp01(state.veil)})`;
      ctx.fillRect(0, 0, LW, LH);
    }
    this.drawTitle(state.title, state.titleAlpha ?? 1);
    this.drawBanner(state.banner);
    this.drawCaption(state.caption);
    this.drawHook(state.hook);
    this.drawOutro(state.outro);
    this.drawProgress(state.progress);
    if ((state.flash ?? 0) > 0.004) { ctx.fillStyle = `rgba(255,255,255,${clamp01(state.flash)})`; ctx.fillRect(0, 0, LW, LH); }
    this.texture.needsUpdate = true;
  }

  drawTitle(str, alpha) {
    if (!str || alpha <= 0) return;
    const ctx = this.ctx;
    const f = fitFont(ctx, '700', SANS, str, LW - 100, 40, 26);
    const slide = (1 - easeOut(alpha)) * 14;
    const y = LAYOUT.titleBaseline + slide;
    fillRR(ctx, 40, y - 34, 6, 44, 3, 'blue', alpha);
    text(ctx, str, 62, y, { f, color: 'text', alpha });
  }

  drawBanner(banner) {
    if (!banner || !banner.text || banner.alpha <= 0) return;
    const ctx = this.ctx;
    const a = banner.alpha;
    const f = font('400', 25);
    const lines = wrap(ctx, banner.text, f, LW - 80 - 56).slice(0, 3);
    const lineH = 33;
    const h = Math.max(64, 30 + lines.length * lineH);
    const top = LAYOUT.bannerTop + (1 - a) * 10;
    fillRR(ctx, 40, top, LW - 80, h, 18, 'panel2', 0.93 * a);
    strokeRR(ctx, 40, top, LW - 80, h, 18, banner.accent || 'blue', 0.75 * a, 1.8);
    fillRR(ctx, 54, top + 16, 5, h - 32, 2.5, banner.accent || 'blue', a);
    lines.forEach((ln, i) => text(ctx, ln, 74, top + 20 + 25 + i * lineH - 6, { f, color: 'text', alpha: a }));
  }

  drawCaption(caption) {
    if (!caption || !caption.text) return;
    if (caption.words) { this.drawKineticCaption(caption); return; }
    const ctx = this.ctx;
    const f = font('700', 50);
    const lines = wrap(ctx, caption.text, f, LW - 90).slice(0, 2);
    const lineH = 62;
    const scale = 0.92 + 0.08 * easeOut(caption.pop ?? 1);
    const cx = LW / 2;
    const cy = LAYOUT.captionBottom - ((lines.length - 1) * lineH) / 2 - 16;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
    ctx.font = f;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(0,0,0,0.92)';
    ctx.fillStyle = css('text', 1);
    lines.forEach((ln, i) => {
      const y = cy - ((lines.length - 1) * lineH) / 2 + i * lineH + 17;
      ctx.strokeText(ln, cx, y);
      ctx.fillText(ln, cx, y);
    });
    ctx.restore();
  }
}

Hud.prototype.drawKineticCaption = function drawKineticCaption(caption) {
  // Word by word: the word being spoken turns yellow and pops; words already
  // said stay white, words still to come are dimmed. Laid out by hand so each
  // word can be styled on its own.
  const ctx = this.ctx;
  const f = font('700', 52);
  ctx.font = f;
  const space = ctx.measureText(' ').width;
  const maxW = LW - 90;
  const lines = [[]];
  let lineW = 0;
  caption.words.forEach((w, i) => {
    const ww = ctx.measureText(w).width;
    if (lines[lines.length - 1].length && lineW + space + ww > maxW && lines.length < 2) { lines.push([]); lineW = 0; }
    lines[lines.length - 1].push({ w, i, ww });
    lineW += (lineW ? space : 0) + ww;
  });
  const lineH = 64;
  const scale = 0.92 + 0.08 * easeOut(caption.pop ?? 1);
  const cx = LW / 2;
  const cy = LAYOUT.captionBottom - ((lines.length - 1) * lineH) / 2 - 16;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  lines.forEach((line, li) => {
    const total = line.reduce((a, x) => a + x.ww, 0) + space * (line.length - 1);
    let x = cx - total / 2;
    const y = cy - ((lines.length - 1) * lineH) / 2 + li * lineH + 17;
    line.forEach(({ w, i, ww }) => {
      const isActive = i === caption.active;
      const said = i < caption.active;
      const s = isActive ? 1 + 0.07 * (1 - easeOut(caption.wordPop ?? 1)) + 0.03 : 1;
      ctx.save();
      ctx.translate(x + ww / 2, y - 18);
      ctx.scale(s, s);
      ctx.translate(-(x + ww / 2), -(y - 18));
      ctx.lineWidth = 12;
      ctx.strokeStyle = 'rgba(0,0,0,0.92)';
      ctx.strokeText(w, x, y);
      ctx.fillStyle = isActive ? '#ffd93a' : said ? '#ffffff' : 'rgba(255,255,255,0.72)';
      ctx.fillText(w, x, y);
      ctx.restore();
      x += ww + space;
    });
  });
  ctx.restore();
};

// The opening line: big words that pop in one after another over the first
// two seconds, the way short-form editors open, then clear out of the way.
const HOOK_SECONDS = 2.7;
Hud.prototype.drawHook = function drawHook(hook) {
  if (!hook || !hook.text || hook.t >= HOOK_SECONDS) return;
  const ctx = this.ctx;
  const out = 1 - clamp01((hook.t - (HOOK_SECONDS - 0.4)) / 0.4);
  const words = hook.text.toUpperCase().split(/\s+/).filter(Boolean);
  ctx.font = font('900', 74);
  const space = ctx.measureText(' ').width;
  const maxW = LW - 90;
  const lines = [[]];
  let lineW = 0;
  words.forEach((w, i) => {
    const ww = ctx.measureText(w).width;
    if (lines[lines.length - 1].length && lineW + space + ww > maxW) { lines.push([]); lineW = 0; }
    lines[lines.length - 1].push({ w, i, ww });
    lineW += (lineW ? space : 0) + ww;
  });
  const longest = words.reduce((a, w, i) => (w.length > words[a].length ? i : a), 0);
  const lineH = 88;
  const top = 300 - ((lines.length - 1) * lineH) / 2;
  ctx.save();
  ctx.globalAlpha = out;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  lines.forEach((line, li) => {
    const total = line.reduce((a, x) => a + x.ww, 0) + space * (line.length - 1);
    let x = LW / 2 - total / 2;
    const y = top + li * lineH;
    line.forEach(({ w, i, ww }) => {
      const k = clamp01((hook.t - 0.08 - i * 0.17) / 0.22);
      if (k > 0) {
        const s = 0.55 + 0.45 * (1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2);   // ease-out-back
        ctx.save();
        ctx.translate(x + ww / 2, y - 28);
        ctx.scale(s, s);
        ctx.translate(-(x + ww / 2), -(y - 28));
        ctx.lineWidth = 16;
        ctx.strokeStyle = 'rgba(0,0,0,0.92)';
        ctx.strokeText(w, x, y);
        ctx.fillStyle = i === longest ? '#ffd93a' : '#ffffff';
        ctx.fillText(w, x, y);
        ctx.restore();
      }
      x += ww + space;
    });
  });
  ctx.restore();
};

// A thin bar along the top that fills as the video plays, so a viewer can see
// the end coming and stays for it.
Hud.prototype.drawProgress = function drawProgress(p) {
  if (p === undefined || p === null || p < 0) return;
  const ctx = this.ctx;
  const w = LW - 80;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath(); roundRect(ctx, 40, 24, w, 7, 3.5); ctx.fill();
  ctx.fillStyle = '#ffd93a';
  ctx.beginPath(); roundRect(ctx, 40, 24, Math.max(7, w * clamp01(p)), 7, 3.5); ctx.fill();
  ctx.restore();
};

// The last couple of seconds: dim the picture and ask for the follow and a comment.
Hud.prototype.drawOutro = function drawOutro(outro) {
  if (!outro || outro.a <= 0) return;
  const ctx = this.ctx;
  const a = clamp01(outro.a);
  ctx.save();
  ctx.fillStyle = `rgba(8,10,20,${0.5 * a})`;
  ctx.fillRect(0, 0, LW, LH);
  const s = 0.85 + 0.15 * easeOut(a);
  ctx.translate(LW / 2, 560);
  ctx.scale(s, s);
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.font = fitFont(ctx, '900', SANS, outro.cta.toUpperCase(), LW - 110, 66, 40);
  ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(outro.cta.toUpperCase(), 0, 0);
  ctx.fillStyle = '#ffd93a';
  ctx.fillText(outro.cta.toUpperCase(), 0, 0);
  if (outro.ask) {
    const f = font('700', 48);
    ctx.font = f;
    const lines = wrap(ctx, outro.ask, f, LW - 150).slice(0, 3);
    lines.forEach((ln, i) => {
      ctx.lineWidth = 11; ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.strokeText(ln, 0, 90 + i * 62);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ln, 0, 90 + i * 62);
    });
  }
  ctx.restore();
};

// kept for callers that want to size boxes the same way the HUD does
export { roundRect };
