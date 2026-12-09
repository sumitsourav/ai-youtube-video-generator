// Canvas -> texture helpers and the small textured objects (labels, badges)
// that scenes hang off their geometry.

import * as THREE from 'three';
import { KIND_COLORS, KIND_ICONS, RESULT_BADGES, css } from './theme.js';
import {
  MONO, SANS, drawIcon, fillRR, fitFont, font, makeCanvas, measure, pill, roundRect, strokeRR, text,
} from './draw2d.js';

export function canvasTexture(canvas, { mipmaps = true, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.generateMipmaps = mipmaps;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

/** A flat textured plane, `worldW` x `worldH` units. */
export function texturedPlane(canvas, worldW, worldH, { opacity = 1, depthWrite = false } = {}) {
  const map = canvasTexture(canvas);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(worldW, worldH),
    new THREE.MeshBasicMaterial({ map, transparent: true, opacity, depthWrite }),
  );
  mesh.userData.map = map;
  return mesh;
}

/** The label that sits on a node's front face: icon, name, optional subtitle. */
export function nodeLabelCanvas(node, w = 640, h = 320) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const accent = KIND_COLORS[node.kind] || 'blue';
  const icon = KIND_ICONS[node.kind];
  const hasSub = Boolean(node.sub);

  const textLeft = icon ? 150 : 40;
  const maxW = w - textLeft - 36;
  const f = fitFont(ctx, '700', SANS, node.label, maxW, 84, 30);
  const cy = h / 2;
  if (icon) {
    ctx.save();
    ctx.translate(46, cy - (hasSub ? 40 : 28));
    ctx.scale(2.3, 2.3);
    drawIcon(ctx, icon, 0, 0, accent, 1);
    ctx.restore();
  }
  text(ctx, node.label, textLeft, cy + (hasSub ? 6 : 26), { f, color: 'text' });
  if (hasSub) {
    const sf = fitFont(ctx, '400', MONO, node.sub, maxW, 40, 22);
    text(ctx, node.sub, textLeft, cy + 70, { f: sf, color: 'muted' });
  }
  return c;
}

/** A pill-shaped label as a camera-facing sprite (packet labels, badges). */
export function pillSprite(str, colorName, { height = 34, fontSize = 22, worldHeight = 0.52 } = {}) {
  const f = font('700', fontSize, MONO);
  const probe = makeCanvas(8, 8).getContext('2d');
  const w = Math.ceil(measure(probe, str, f) + 36);
  const pad = 6;
  const c = makeCanvas(w + pad * 2, height + pad * 2);
  const ctx = c.getContext('2d');
  pill(ctx, str, c.width / 2, c.height / 2, colorName, { f, height, padX: 18 });
  const map = canvasTexture(c, { anisotropy: 4 });
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  const aspect = c.width / c.height;
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  sprite.renderOrder = 50;
  sprite.userData.map = map;
  return sprite;
}

export function badgeSprite(result) {
  const color = { hit: 'green', ok: 'green', miss: 'red', error: 'red', warn: 'amber' }[result] || 'blue';
  return pillSprite(RESULT_BADGES[result] || result.toUpperCase(), color, { height: 40, fontSize: 28, worldHeight: 0.62 });
}

/** A rounded card for list items, comparison rows and layer faces. */
export function cardCanvas(lines, { w, h, fontSize = 40, accent = 'blue', number = null, tag = null, fill = 'panel2' }) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  fillRR(ctx, 4, 4, w - 8, h - 8, 34, fill, 0.97);
  strokeRR(ctx, 4, 4, w - 8, h - 8, 34, accent, 0.8, 4);
  fillRR(ctx, 26, 30, 9, h - 60, 4.5, accent, 1);

  let left = 62;
  if (number !== null) {
    ctx.beginPath(); ctx.arc(left + 28, h / 2, 34, 0, Math.PI * 2);
    ctx.fillStyle = css(accent, 0.18); ctx.fill();
    ctx.strokeStyle = css(accent, 1); ctx.lineWidth = 4; ctx.stroke();
    text(ctx, String(number), left + 28, h / 2 + 13, { f: font('700', 36), color: accent, align: 'center' });
    left += 88;
  }
  let right = w - 36;
  if (tag) {
    const tf = font('700', 28, MONO);
    const tw = measure(ctx, tag, tf) + 40;
    pill(ctx, tag, right - tw / 2, h / 2, accent, { f: tf, height: 48, padX: 20 });
    right -= tw + 16;
  }
  const f = font('400', fontSize);
  const wrapped = Array.isArray(lines) ? lines : [lines];
  const lineH = fontSize * 1.28;
  const top = h / 2 - ((wrapped.length - 1) * lineH) / 2 + fontSize * 0.34;
  wrapped.forEach((ln, i) => text(ctx, ln, left, top + i * lineH, { f, color: 'text' }));
  return c;
}

/** The decal on a stacked layer's front face: accent bar, name, optional tag. */
export function layerFaceCanvas(label, tag, accent, w = 1280, h = 264) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  fillRR(ctx, 40, 52, 11, h - 104, 5.5, accent, 1);
  let right = w - 50;
  if (tag) {
    const tf = font('700', 38, MONO);
    const tw = measure(ctx, tag, tf) + 56;
    pill(ctx, tag, right - tw / 2, h / 2, accent, { f: tf, height: 66, padX: 28 });
    right -= tw + 24;
  }
  const f = fitFont(ctx, '700', SANS, label, right - 100, 78, 34);
  text(ctx, label, 90, h / 2 + 27, { f, color: 'text' });
  return c;
}

export function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.map) m.map.dispose();
      if (m.userData && m.userData.map) m.userData.map.dispose();
      m.dispose();
    }
    if (o.userData && o.userData.map) o.userData.map.dispose();
  });
}

export { roundRect };
