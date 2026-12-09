// The screen-space layer drawn over the 3D view: the scene title, the note that
// explains the current step, and the captions. Drawn with Canvas2D onto a
// full-frame texture, then composited after tone-mapping so text stays crisp
// and untinted.
//
// Layout (720x1280): title at the top, 3D content in the middle, the note
// banner below it, captions in the bottom strip.

import * as THREE from 'three';
import { W, H, css, easeOut, clamp01 } from './theme.js';
import { SANS, fillRR, font, makeCanvas, roundRect, strokeRR, text, wrap, fitFont } from './draw2d.js';
import { canvasTexture } from './textures.js';

export const LAYOUT = {
  titleBaseline: 112,
  contentTop: 160,
  contentBottom: 930,
  bannerTop: 946,
  captionBottom: 1236,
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
      r(state.banner?.alpha ?? 0), r(state.veil ?? 0), state.caption?.text || '', r(state.caption?.pop ?? 1),
    ].join('|');
    if (sig === this.signature) return;
    this.signature = sig;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    if ((state.veil ?? 0) > 0.002) {
      ctx.fillStyle = `rgba(13,17,23,${clamp01(state.veil)})`;
      ctx.fillRect(0, 0, W, H);
    }
    this.drawTitle(state.title, state.titleAlpha ?? 1);
    this.drawBanner(state.banner);
    this.drawCaption(state.caption);
    this.texture.needsUpdate = true;
  }

  drawTitle(str, alpha) {
    if (!str || alpha <= 0) return;
    const ctx = this.ctx;
    const f = fitFont(ctx, '700', SANS, str, W - 100, 40, 26);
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
    const lines = wrap(ctx, banner.text, f, W - 80 - 56).slice(0, 3);
    const lineH = 33;
    const h = Math.max(64, 30 + lines.length * lineH);
    const top = LAYOUT.bannerTop + (1 - a) * 10;
    fillRR(ctx, 40, top, W - 80, h, 18, 'panel2', 0.93 * a);
    strokeRR(ctx, 40, top, W - 80, h, 18, banner.accent || 'blue', 0.75 * a, 1.8);
    fillRR(ctx, 54, top + 16, 5, h - 32, 2.5, banner.accent || 'blue', a);
    lines.forEach((ln, i) => text(ctx, ln, 74, top + 20 + 25 + i * lineH - 6, { f, color: 'text', alpha: a }));
  }

  drawCaption(caption) {
    if (!caption || !caption.text) return;
    const ctx = this.ctx;
    const f = font('700', 50);
    const lines = wrap(ctx, caption.text, f, W - 90).slice(0, 2);
    const lineH = 62;
    const scale = 0.92 + 0.08 * easeOut(caption.pop ?? 1);
    const cx = W / 2;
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

// kept for callers that want to size boxes the same way the HUD does
export { roundRect };
