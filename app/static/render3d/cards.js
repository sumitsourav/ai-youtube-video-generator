// Card scenes: key points, side-by-side comparison and the title card. Each item
// is its own floating card at a slightly different depth, which is what makes a
// list of text read as an object in space rather than a flat slide. Same specs
// and timing as the 2D PointsScene / CompareScene / TitleScene.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { easeOut, easeOutBack, hexOf, smooth, span } from './theme.js';
import { SANS, fillRR, font, makeCanvas, measure, text, wrap } from './draw2d.js';
import { cardCanvas, texturedPlane } from './textures.js';
import { bandShift, fitDistance } from './stage.js';
import { LAYOUT } from './hud.js';

const PX_PER_UNIT = 200;

function measureCtx() { return makeCanvas(8, 8).getContext('2d'); }

/** A card mesh: translucent rounded slab with the canvas decal on its face. */
function makeCard(canvas, worldW, worldH, accent) {
  const grp = new THREE.Group();
  const col = new THREE.Color(hexOf(accent));
  const slab = new THREE.Mesh(
    new RoundedBoxGeometry(worldW, worldH, 0.16, 5, 0.07),
    new THREE.MeshPhysicalMaterial({ color: 0x131922, roughness: 0.35, metalness: 0.45, clearcoat: 0.5, emissive: col, emissiveIntensity: 0.05 }),
  );
  const decal = texturedPlane(canvas, worldW * 0.985, worldH * 0.985);
  decal.position.z = 0.09;
  grp.add(slab, decal);
  return { grp, slab };
}

class CardsBase {
  constructor(spec, duration) {
    this.title = spec.title || '';
    this.duration = Math.max(0.5, duration);
    this.group = new THREE.Group();
    this.ctx = measureCtx();
  }

  frame(width, height, centerY = 0) {
    this.width = width;
    this.height = height;
    this.centerY = centerY;
    this.baseDistance = Math.max(12, fitDistance(width + 1, height + 0.8, 1.06));
  }

  camera(t) {
    const d = this.baseDistance * (1.04 - 0.06 * smooth(span(t, 0, this.duration)));
    const yaw = 0.24 * Math.sin(0.45 * t + 0.5);
    const target = new THREE.Vector3(0, this.centerY, 0);
    target.y -= bandShift(d, (LAYOUT.contentTop + LAYOUT.contentBottom) / 2);
    return {
      position: new THREE.Vector3(Math.sin(yaw) * d, target.y + 0.6 + 0.5 * Math.sin(0.4 * t), Math.cos(yaw) * d),
      target,
      floorY: this.centerY - this.height / 2 - 1.2,
    };
  }

  hud(t) {
    return { title: this.hudTitle ?? this.title, titleAlpha: easeOut(span(t, 0, 0.4)), banner: this.bannerAt ? this.bannerAt(t) : null };
  }
}

// ---------------------------------------------------------------------------
// key points
// ---------------------------------------------------------------------------

export class PointsScene extends CardsBase {
  constructor(spec, duration) {
    super(spec, duration);
    const items = (spec.items || []).slice(0, 6);
    const W = 1100, f = font('400', 44);
    const gap = 0.4;
    let y = 0;
    this.cards = items.map((str, i) => {
      const lines = wrap(this.ctx, str, f, W - 230).slice(0, 3);
      const h = Math.round(80 + lines.length * 56);
      const canvas = cardCanvas(lines, { w: W, h, fontSize: 44, accent: 'blue', number: i + 1 });
      const worldW = W / PX_PER_UNIT, worldH = h / PX_PER_UNIT;
      const card = makeCard(canvas, worldW, worldH, 'blue');
      const entry = { ...card, h: worldH, y: 0 };
      this.group.add(card.grp);
      return entry;
    });
    const total = this.cards.reduce((s, c) => s + c.h, 0) + gap * Math.max(0, this.cards.length - 1);
    y = total / 2;
    for (const c of this.cards) { c.y = y - c.h / 2; y -= c.h + gap; }
    this.frame(W / PX_PER_UNIT, total);
  }

  update(t) {
    const n = Math.max(1, this.cards.length);
    const window = Math.max(0.8, this.duration - 1.2);
    this.cards.forEach((c, i) => {
      const a = span(t, 0.35 + i * (window / n), 0.6);
      c.grp.visible = a > 0;
      const e = easeOutBack(a);
      c.grp.position.set((1 - e) * 5, c.y, -(1 - easeOut(a)) * 2.5 + 0.18 * Math.sin(i * 2.1));
      c.grp.rotation.y = (1 - easeOut(a)) * -0.7 + 0.05 * Math.sin(0.5 * t + i);
      c.slab.material.emissiveIntensity = 0.05 + 0.4 * (1 - smooth(span(t, 0.35 + i * (window / n) + 0.3, 0.9))) * easeOut(a);
    });
  }
}

// ---------------------------------------------------------------------------
// comparison
// ---------------------------------------------------------------------------

export class CompareScene extends CardsBase {
  constructor(spec, duration) {
    super(spec, duration);
    this.verdict = spec.verdict || '';
    const cols = [spec.left, spec.right];
    const accents = ['blue', 'green'];
    const CW = 500, f = font('400', 40);
    const colWorld = CW / PX_PER_UNIT;
    const xs = [-(colWorld / 2 + 0.2), colWorld / 2 + 0.2];
    const n = Math.max(...cols.map((c) => c.items.length));

    this.heads = cols.map((c, s) => {
      const canvas = cardCanvas([c.label], { w: CW, h: 150, fontSize: 48, accent: accents[s] });
      const card = makeCard(canvas, colWorld, 150 / PX_PER_UNIT, accents[s]);
      card.grp.position.x = xs[s];
      this.group.add(card.grp);
      return { ...card, x: xs[s] };
    });

    const wrapped = cols.map((c) => c.items.map((it) => wrap(this.ctx, it, f, CW - 100).slice(0, 4)));
    const rowH = [];
    for (let k = 0; k < n; k += 1) {
      const lines = Math.max(...wrapped.map((w) => (k < w.length ? w[k].length : 0)));
      rowH.push(Math.round(70 + lines * 52));
    }
    this.cells = [];
    const headH = 150 / PX_PER_UNIT;
    const gap = 0.26;
    const rowsTotal = rowH.reduce((s, h) => s + h / PX_PER_UNIT, 0) + gap * Math.max(0, n - 1);
    const total = headH + 0.35 + rowsTotal;
    let y = total / 2;
    this.heads.forEach((h) => { h.y = y - headH / 2; });
    y -= headH + 0.35;
    for (let k = 0; k < n; k += 1) {
      const wh = rowH[k] / PX_PER_UNIT;
      cols.forEach((_, s) => {
        if (k >= wrapped[s].length) return;
        const canvas = cardCanvas(wrapped[s][k], { w: CW, h: rowH[k], fontSize: 40, accent: accents[s] });
        const card = makeCard(canvas, colWorld, wh, accents[s]);
        this.group.add(card.grp);
        this.cells.push({ ...card, x: xs[s], y: y - wh / 2, order: 2 * k + s, side: s });
      });
      y -= wh + gap;
    }
    this.frame(colWorld * 2 + 0.4, total);
    this.start = 0.6;
    const window = Math.max(1.0, this.duration - 1.4 - (this.verdict ? 0.9 : 0));
    this.step = window / Math.max(1, 2 * n);
  }

  update(t) {
    this.heads.forEach((h, s) => {
      const a = span(t, 0.1 + s * 0.12, 0.5);
      h.grp.visible = a > 0;
      h.grp.position.set(h.x, h.y + (1 - easeOut(a)) * 1.2, 0);
      h.grp.scale.setScalar(0.85 + 0.15 * easeOutBack(a));
    });
    for (const c of this.cells) {
      const a = span(t, this.start + c.order * this.step, 0.5);
      c.grp.visible = a > 0;
      const e = easeOutBack(a);
      const dir = c.side === 0 ? -1 : 1;
      c.grp.position.set(c.x + dir * (1 - e) * 3.2, c.y, (1 - easeOut(a)) * -1.8);
      c.grp.rotation.y = dir * (1 - easeOut(a)) * 0.6;
    }
  }

  bannerAt(t) {
    if (!this.verdict) return null;
    const at = this.duration - 1.6;
    return t >= at ? { text: this.verdict, accent: 'amber', alpha: easeOut(span(t, at, 0.5)) } : null;
  }
}

// ---------------------------------------------------------------------------
// title
// ---------------------------------------------------------------------------

export class TitleScene extends CardsBase {
  constructor(spec, duration) {
    super(spec, duration);
    this.hudTitle = '';
    const ctx = this.ctx;
    const big = font('700', 112);
    const subFont = font('400', 58);
    const LIMIT = 1240;
    const titleLines = wrap(ctx, spec.title || '', big, LIMIT - 80).slice(0, 4);
    const sub = spec.subtitle || '';
    const subLines = sub ? wrap(ctx, sub, subFont, LIMIT - 80).slice(0, 3) : [];
    // Crop the canvas to the words: a canvas wider than the text makes the
    // frame fit the empty margin, and the title ends up small.
    const widest = Math.max(...titleLines.map((l) => measure(ctx, l, big)), ...subLines.map((l) => measure(ctx, l, subFont)), 600);
    const W = Math.ceil(widest + 90);
    const H = 60 + titleLines.length * 132 + (subLines.length ? 40 + subLines.length * 76 : 0) + 40;

    const c = makeCanvas(W, H);
    const g = c.getContext('2d');
    let y = 60 + 100;
    titleLines.forEach((ln) => { text(g, ln, 40, y, { f: big, color: 'text' }); y += 132; });
    if (subLines.length) {
      y += 6;
      subLines.forEach((ln) => { text(g, ln, 40, y, { f: subFont, color: 'muted' }); y += 76; });
    }
    this.plane = texturedPlane(c, W / 190, H / 190);
    this.worldW = W / 190; this.worldH = H / 190;
    this.textY = -1.6;
    this.plane.position.y = this.textY;
    this.group.add(this.plane);

    const bar = new THREE.Mesh(new RoundedBoxGeometry(2.2, 0.16, 0.16, 3, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(hexOf('blue')).multiplyScalar(2) }));
    bar.position.set(-this.worldW / 2 + 1.25, this.textY + this.worldH / 2 + 0.3, 0);
    this.group.add(bar);
    this.bar = bar;

    // A hero object above the text - never behind it, where its lines would cut
    // through the words: a slowly turning wireframe solid inside a ring.
    this.heroY = this.textY + this.worldH / 2 + 3.2;
    this.solid = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(hexOf('purple')).multiplyScalar(1.6), wireframe: true, transparent: true, opacity: 0.7 }));
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(hexOf('cyan')).multiplyScalar(1.8) }));
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.04, 12, 120), new THREE.MeshBasicMaterial({ color: new THREE.Color(hexOf('cyan')).multiplyScalar(1.8), transparent: true, opacity: 0.7 }));
    this.hero = new THREE.Group();
    this.hero.add(this.solid, this.core, this.ring);
    this.hero.position.set(0, this.heroY, 0);
    this.group.add(this.hero);

    const top = this.heroY + 2.8, bottom = this.textY - this.worldH / 2;
    this.frame(Math.max(this.worldW + 0.6, 5.6), top - bottom, (top + bottom) / 2);
  }

  update(t) {
    const a = easeOut(span(t, 0, 0.7));
    this.plane.position.set((1 - a) * -1.4, this.textY, 0);
    this.plane.material.opacity = a;
    this.bar.scale.x = Math.max(0.001, easeOut(span(t, 0.15, 0.6)));
    this.solid.rotation.set(t * 0.35, t * 0.5, 0);
    this.core.rotation.set(-t * 0.6, t * 0.4, 0);
    this.ring.rotation.set(1.1 + t * 0.15, t * 0.25, 0);
    this.hero.scale.setScalar(Math.max(0.001, easeOutBack(span(t, 0.05, 0.9))));
    this.hero.position.y = this.heroY + 0.15 * Math.sin(t * 1.1);
  }
}

export { SANS, fillRR };
