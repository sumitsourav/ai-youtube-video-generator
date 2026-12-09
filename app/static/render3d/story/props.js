// Larger, detailed set pieces for story scenes: a dam with gates, a bridge, a
// rocket, a server rack, a car, a lit building... Each is built from the same
// toon primitives as kit.js (no external model files), stands on the ground at
// its own origin, and is sized in the same units as a 2.3-unit-tall person.
// Detail is the point: a plain slab reads as a wall, a gate and a railing read
// as a dam.

import * as THREE from 'three';
import { ball, box, cone, cyl, place, prism, toon } from './kit.js';

export const rng = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A bright, lit surface (screens, lamps, windows, flames). */
export function lit(mesh, color, intensity = 1.0, glow = false) {
  mesh.material = toon(color, { emissive: new THREE.Color(color), emissiveIntensity: intensity });
  if (glow) mesh.material.userData.glow = true;     // brightens as the light goes down
  mesh.castShadow = false;
  return mesh;
}

export const mix = (a, b, k) => `#${new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString()}`;

export function dam(w = 16, h = 6, d = 3, color = '#b8b2a4') {
  const g = new THREE.Group();
  const dark = mix(color, '#000000', 0.25);
  // the wall: a sturdy base, the main face and a crest walkway
  g.add(place(box(w * 1.04, h * 0.14, d * 1.5, dark), 0, h * 0.07, d * 0.2));
  g.add(place(box(w, h * 0.86, d * 0.6, color), 0, h * 0.14 + h * 0.43, 0));
  g.add(place(box(w * 1.02, h * 0.07, d * 0.95, mix(color, '#ffffff', 0.15)), 0, h * 0.955, 0));
  // buttress ribs down the front
  const ribs = Math.max(3, Math.round(w / 2.6));
  for (let i = 0; i < ribs; i += 1) {
    const x = -w / 2 + (w * (i + 0.5)) / ribs;
    g.add(place(box(0.35, h * 0.8, 0.35, dark, { t: 0.03 }), x, h * 0.14 + h * 0.4, d * 0.42));
  }
  // spillway gates: dark openings with water sliding down the face
  const gates = Math.max(2, Math.min(4, Math.round(w / 5)));
  for (let i = 0; i < gates; i += 1) {
    const x = -w * 0.27 + (w * 0.54 * i) / Math.max(1, gates - 1);
    g.add(place(box(1.2, h * 0.2, 0.3, '#2c3340', { t: 0.03 }), x, h * 0.74, d * 0.34));
    g.add(place(box(0.95, h * 0.58, 0.18, '#7cc8f2', { ink: false }), x, h * 0.42, d * 0.5));
  }
  // railing along the crest
  const posts = Math.max(4, Math.round(w / 1.3));
  for (let i = 0; i <= posts; i += 1) g.add(place(box(0.08, 0.55, 0.08, '#3a3f4a', { ink: false }), -w / 2 + (w * i) / posts, h + 0.28, d * 0.4));
  g.add(place(box(w, 0.07, 0.07, '#3a3f4a', { ink: false }), 0, h + 0.52, d * 0.4));
  // the reservoir held back behind it
  g.add(place(box(w * 1.0, h * 0.78, d * 3.2, '#3f94d4', { ink: false }), 0, h * 0.39 + 0.02, -d * 1.9));
  return g;
}

export function bridge(len = 14, h = 3, color = '#9a8a7a') {
  const g = new THREE.Group();
  g.add(place(box(len, 0.4, 3.2, color), 0, h, 0));
  for (const z of [-1.55, 1.55]) {
    g.add(place(box(len, 0.1, 0.1, '#3a3f4a', { ink: false }), 0, h + 0.95, z));
    const n = Math.max(4, Math.round(len / 1.4));
    for (let i = 0; i <= n; i += 1) g.add(place(box(0.09, 0.9, 0.09, '#3a3f4a', { ink: false }), -len / 2 + (len * i) / n, h + 0.5, z));
  }
  for (const x of [-len * 0.3, len * 0.3]) g.add(place(box(1.0, h, 3.0, mix(color, '#000000', 0.2)), x, h / 2, 0));
  // two towers a side, with cables down to the deck
  const topY = h + h * 1.1;
  for (const z of [-1.5, 1.5]) {
    for (const x of [-len * 0.27, len * 0.27]) g.add(place(box(0.45, h * 1.1, 0.45, '#d0524a'), x, h + h * 0.55, z));
    for (const [x0, x1] of [[-len * 0.27, -len / 2], [-len * 0.27, len * 0.27], [len * 0.27, len / 2]]) {
      const dx = x1 - x0, dy = (x1 === len * 0.27 && x0 === -len * 0.27) ? 0 : -(topY - h - 0.2);
      const cableLen = Math.hypot(dx, dy) || 1;
      const cable = box(cableLen, 0.07, 0.07, '#3a3f4a', { ink: false, shadow: false });
      cable.rotation.z = Math.atan2(dy, dx);
      g.add(place(cable, (x0 + x1) / 2, dy === 0 ? topY : topY + dy / 2, z));
    }
  }
  return g;
}

export function tower(h = 9, color = '#a79d8d') {
  const g = new THREE.Group();
  const r = h * 0.2;
  g.add(place(cyl(r * 0.82, r, h * 0.8, color, {}, 12), 0, h * 0.4, 0));
  g.add(place(cyl(r * 1.15, r * 1.0, h * 0.1, mix(color, '#ffffff', 0.15), {}, 12), 0, h * 0.85, 0));
  g.add(place(cone(r * 1.2, h * 0.22, '#b5503a', {}, 12), 0, h * 0.95 + h * 0.06, 0));
  for (const [y, a] of [[0.3, 0], [0.5, 2.1], [0.68, 4.2]]) {
    const win = lit(box(0.45, 0.8, 0.12, '#ffe39a', { t: 0.03 }), '#ffe39a', 0.25, true);
    g.add(place(win, Math.sin(a) * r * 0.9, h * y, Math.cos(a) * r * 0.9, a));
  }
  g.add(place(cyl(0.04, 0.04, 1.2, '#3a3f4a', { ink: false }), 0, h * 1.1 + 0.5, 0));
  g.add(place(box(0.7, 0.4, 0.04, '#c0353a', { ink: false }), 0.38, h * 1.1 + 0.95, 0));
  return g;
}

export function lighthouse(h = 10, color = '#f4f1ea') {
  const g = new THREE.Group();
  const r = h * 0.15;
  g.add(place(cyl(r * 0.7, r, h * 0.8, color, {}, 14), 0, h * 0.4, 0));
  for (const y of [0.2, 0.5]) g.add(place(cyl(r * (0.95 - y * 0.35), r * (1.0 - y * 0.35), h * 0.14, '#c0353a', { ink: false }, 14), 0, h * y, 0));
  g.add(place(cyl(r * 1.1, r * 1.1, 0.25, '#2c3340', {}, 14), 0, h * 0.8, 0));
  g.add(place(lit(cyl(r * 0.55, r * 0.55, h * 0.1, '#ffe9a0', { ink: false }, 12), '#ffe9a0', 1.6), 0, h * 0.86, 0));
  g.add(place(cone(r * 0.75, h * 0.14, '#c0353a', {}, 12), 0, h * 0.98, 0));
  g.add(place(box(0.5, 0.9, 0.1, '#2c3340', { t: 0.03 }), 0, 0.5, r * 0.95));
  return g;
}

export function rocket(h = 6, color = '#e8e8f0') {
  const g = new THREE.Group();
  const r = h * 0.1;
  g.add(place(cyl(r * 0.85, r, h * 0.62, color, {}, 16), 0, h * 0.14 + h * 0.31, 0));
  g.add(place(cone(r * 0.85, h * 0.24, '#c0353a', {}, 16), 0, h * 0.76 + h * 0.12, 0));
  g.add(place(cyl(r * 0.6, r * 0.85, h * 0.14, '#4a4f5a', {}, 14), 0, h * 0.07, 0));
  for (let i = 0; i < 3; i += 1) {
    const a = (i * Math.PI * 2) / 3;
    const fin = prism(r * 1.4, h * 0.26, 0.12, '#c0353a');
    fin.rotation.z = -Math.PI / 2 * 0 + 0;
    g.add(place(fin, Math.sin(a) * r * 1.35, h * 0.24, Math.cos(a) * r * 1.35, a));
  }
  g.add(place(lit(ball(r * 0.42, '#7cc8f2', { t: 0.03 }), '#7cc8f2', 0.5), 0, h * 0.58, r * 0.88));
  g.add(place(box(r * 0.3, h * 0.5, 0.04, '#c0353a', { ink: false }), 0, h * 0.4, r * 0.98));
  return g;
}

export function computer(s = 1, color = '#3a3f4a') {
  const g = new THREE.Group();
  g.add(place(box(2.2, 0.12, 1.2, '#a8743a'), 0, 1.0, 0));
  for (const [x, z] of [[-0.95, -0.45], [0.95, -0.45], [-0.95, 0.45], [0.95, 0.45]]) g.add(place(box(0.12, 1.0, 0.12, '#7a5230', { ink: false }), x, 0.5, z));
  g.add(place(box(1.3, 0.85, 0.1, color, { t: 0.03 }), 0, 1.58, -0.2));
  g.add(place(lit(box(1.14, 0.7, 0.04, '#43e0a0', { ink: false }), '#43e0a0', 0.9), 0, 1.58, -0.14));
  for (let i = 0; i < 4; i += 1) g.add(place(lit(box(0.6 - i * 0.08, 0.05, 0.02, '#0f3a2a', { ink: false }), '#0f3a2a', 0.2), -0.18, 1.8 - i * 0.14, -0.115));
  g.add(place(box(0.25, 0.3, 0.15, color, { ink: false }), 0, 1.22, -0.2));
  g.add(place(box(1.0, 0.06, 0.34, '#d6d9de', { t: 0.02 }), 0, 1.09, 0.3));
  g.scale.setScalar(s);
  return g;
}

export function server(h = 2.8, color = '#3a3f4a') {
  const g = new THREE.Group();
  g.add(place(box(1.1, h, 0.95, color, { t: 0.04 }), 0, h / 2, 0));
  const rows = Math.max(3, Math.floor(h / 0.38));
  const rand = rng(11);
  for (let r = 0; r < rows; r += 1) {
    const y = 0.28 + r * ((h - 0.5) / rows);
    g.add(place(box(0.95, 0.26, 0.04, '#252a33', { ink: false }), 0, y, 0.49));
    for (let l = 0; l < 4; l += 1) {
      const c = rand() > 0.82 ? '#ffb347' : '#5df08a';
      g.add(place(lit(box(0.05, 0.05, 0.03, c, { ink: false }), c, 1.4), -0.3 + l * 0.1, y + 0.05, 0.52));
    }
  }
  return g;
}

export function car(color = '#c0353a') {
  const g = new THREE.Group();
  g.add(place(box(4, 0.7, 1.9, color), 0, 0.75, 0));
  g.add(place(box(2.1, 0.7, 1.75, mix(color, '#ffffff', 0.1)), -0.1, 1.4, 0));
  for (const z of [-0.9, 0.9]) g.add(place(box(1.8, 0.45, 0.05, '#bfe6f8', { ink: false }), -0.1, 1.42, z));
  g.add(place(box(0.05, 0.4, 1.5, '#bfe6f8', { ink: false }), 0.96, 1.42, 0));
  for (const [x, z] of [[-1.3, -1], [1.3, -1], [-1.3, 1], [1.3, 1]]) {
    const w = cyl(0.42, 0.42, 0.3, '#23262d', {}, 14);
    w.rotation.x = Math.PI / 2;
    g.add(place(w, x, 0.42, z));
  }
  for (const z of [-0.6, 0.6]) g.add(place(lit(box(0.08, 0.2, 0.3, '#fff2b0', { ink: false }), '#fff2b0', 1.2), 2.0, 0.85, z));
  return g;
}

export function boat(color = '#c0533a') {
  const g = new THREE.Group();
  g.add(place(box(4.2, 0.9, 1.8, color), 0, 0.5, 0));
  const bow = prism(1.8, 1.3, 0.9, color);
  bow.rotation.z = -Math.PI / 2;
  g.add(place(bow, 2.5, 0.5, 0));
  g.add(place(box(1.4, 0.8, 1.2, '#f4efe4'), -0.6, 1.3, 0));
  g.add(place(box(1.2, 0.3, 1.25, '#bfe6f8', { ink: false }), -0.6, 1.4, 0));
  g.add(place(cyl(0.07, 0.07, 3.2, '#6b4423', { ink: false }), 0.9, 2.1, 0));
  const sail = prism(0.1, 2.4, 1.5, '#f4efe4');
  g.add(place(sail, 0.9, 2.3, 0.85));
  return g;
}

export function windmill(h = 8, color = '#e8e2d0') {
  const g = new THREE.Group();
  g.add(place(cyl(h * 0.1, h * 0.2, h * 0.8, color, {}, 10), 0, h * 0.4, 0));
  g.add(place(cone(h * 0.19, h * 0.22, '#b5503a', {}, 10), 0, h * 0.8 + h * 0.11, 0));
  g.add(place(box(0.7, 1.1, 0.12, '#6b4423', { t: 0.03 }), 0, 0.55, h * 0.2));
  const hubY = h * 0.78;
  g.add(place(ball(h * 0.05, '#6b4423'), 0, hubY, h * 0.15));
  for (let i = 0; i < 4; i += 1) {
    const blade = new THREE.Group();
    blade.add(place(box(h * 0.07, h * 0.42, 0.06, '#f6f2e8', { t: 0.03 }), 0, h * 0.24, 0));
    blade.rotation.z = (i * Math.PI) / 2 + 0.35;
    g.add(place(blade, 0, hubY, h * 0.21));
  }
  return g;
}

export function tent(color = '#d9a03c') {
  const g = new THREE.Group();
  g.add(place(prism(3.2, 2.3, 3.0, color), 0, 1.15, 0));
  g.add(place(prism(1.0, 1.4, 0.12, '#2c2a30', { ink: false }), 0, 0.7, 1.52));
  g.add(place(cyl(0.05, 0.05, 0.8, '#6b4423', { ink: false }), 0, 2.6, 0));
  g.add(place(box(0.5, 0.3, 0.03, '#c0353a', { ink: false }), 0.28, 2.85, 0));
  return g;
}

export function building(w = 4, h = 10, color = '#8aa0b8') {
  const g = new THREE.Group();
  g.add(place(box(w, h, w, color), 0, h / 2, 0));
  g.add(place(box(w * 1.04, 0.35, w * 1.04, mix(color, '#000000', 0.25)), 0, h + 0.17, 0));
  const rows = Math.max(2, Math.floor((h - 1.5) / 1.5)), cols = Math.max(1, Math.floor(w / 1.2));
  const rand = rng(Math.round(h * 7 + w * 3));
  for (const face of [0, 1]) {
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const on = rand() > 0.45;
        const col = on ? '#ffe39a' : mix(color, '#1a2433', 0.55);
        const pane = on ? lit(box(0.62, 0.8, 0.08, col, { ink: false }), col, 0.22, true) : box(0.62, 0.8, 0.08, col, { ink: false });
        const x = -w / 2 + (w * (c + 0.5)) / cols;
        const y = 1.6 + r * ((h - 2.4) / rows);
        if (face === 0) g.add(place(pane, x, y, w / 2 + 0.03));
        else { pane.rotation.y = Math.PI / 2; g.add(place(pane, w / 2 + 0.03, y, x)); }
      }
    }
  }
  g.add(place(box(0.9, 1.6, 0.1, '#2c3340', { t: 0.03 }), 0, 0.8, w / 2 + 0.04));
  g.add(place(cyl(0.05, 0.05, 1.6, '#3a3f4a', { ink: false }), w * 0.3, h + 1.1, w * 0.2));
  return g;
}

export function road(len = 24, color = '#4a4d55') {
  const g = new THREE.Group();
  g.add(place(box(len, 0.08, 5, color, { ink: false }), 0, 0.04, 0));
  const dashes = Math.max(4, Math.round(len / 2.4));
  for (let i = 0; i < dashes; i += 1) g.add(place(box(1.1, 0.02, 0.18, '#f2d035', { ink: false, shadow: false }), -len / 2 + (len * (i + 0.5)) / dashes, 0.09, 0));
  for (const z of [-2.3, 2.3]) g.add(place(box(len, 0.02, 0.1, '#f5f5f5', { ink: false, shadow: false }), 0, 0.09, z));
  return g;
}

export function water(w = 12, d = 8, color = '#4aa8e8') {
  const g = new THREE.Group();
  g.add(place(box(w, 0.3, d, color, { ink: false }), 0, 0.12, 0));
  const rand = rng(Math.round(w * 5 + d));
  for (let i = 0; i < Math.max(5, Math.round((w * d) / 14)); i += 1) {
    g.add(place(box(0.8 + rand() * 1.2, 0.02, 0.07, mix(color, '#ffffff', 0.55), { ink: false, shadow: false }), (rand() - 0.5) * w * 0.85, 0.28, (rand() - 0.5) * d * 0.85));
  }
  return g;
}

export function mountain(h = 12, w = 14, color = '#8a8f98') {
  const g = new THREE.Group();
  const r = w / 2;
  g.add(place(cone(r, h, color, {}, 7), 0, h / 2, 0));
  g.add(place(cone(r * 0.62, h * 0.7, mix(color, '#2b3f2a', 0.2), {}, 7), r * 0.75, h * 0.35, r * 0.2));
  g.add(place(cone(r * 0.3, h * 0.28, '#f5f7fa', { ink: false }, 7), 0, h * 0.86, 0));
  return g;
}

export function flowers(n = 10, color = '#f27aa8') {
  const g = new THREE.Group();
  const rand = rng(Math.round(n * 13));
  const heads = [color, '#f2d035', '#ffffff', '#8a5ac9'];
  for (let i = 0; i < Math.min(40, Math.round(n)); i += 1) {
    const x = (rand() - 0.5) * 3, z = (rand() - 0.5) * 3, hh = 0.35 + rand() * 0.3;
    g.add(place(cyl(0.02, 0.02, hh, '#3f8a45', { ink: false }, 5), x, hh / 2, z));
    g.add(place(ball(0.1, heads[i % heads.length], { ink: false }), x, hh + 0.04, z));
  }
  return g;
}

export function pipe(len = 6, color = '#8a8f98') {
  const g = new THREE.Group();
  const body = cyl(0.35, 0.35, len, color, {}, 14);
  body.rotation.z = Math.PI / 2;
  g.add(place(body, 0, 0.5, 0));
  for (const x of [-len / 2, 0, len / 2]) {
    const ring = cyl(0.46, 0.46, 0.18, mix(color, '#000000', 0.3), {}, 14);
    ring.rotation.z = Math.PI / 2;
    g.add(place(ring, x, 0.5, 0));
  }
  g.add(place(cyl(0.05, 0.05, 0.5, '#3a3f4a', { ink: false }, 6), 0, 1.05, 0));
  g.add(place(cyl(0.26, 0.26, 0.06, '#c0353a', { ink: false }, 12), 0, 1.33, 0));
  return g;
}

export function fire(s = 1) {
  const g = new THREE.Group();
  for (const [x, z, ry] of [[0, 0, 0.5], [0, 0, -0.5]]) {
    const log = cyl(0.14, 0.14, 1.5, '#6b4423', {}, 8);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = ry;
    g.add(place(log, x, 0.14, z));
  }
  g.add(place(lit(cone(0.4, 1.1, '#d94a1a', { ink: false }, 8), '#d94a1a', 1.3), -0.34, 0.7, 0.05));
  g.add(place(lit(cone(0.38, 1.3, '#ff7a1a', { ink: false }, 8), '#ff7a1a', 1.5), 0.3, 0.8, 0.0));
  g.add(place(lit(cone(0.34, 1.8, '#ffb02a', { ink: false }, 8), '#ffb02a', 1.7), 0.0, 1.0, 0.12));
  g.add(place(lit(cone(0.18, 1.0, '#fff1a0', { ink: false }, 8), '#fff1a0', 2.0), 0.0, 0.7, 0.28));
  g.scale.setScalar(s);
  return g;
}

export function chip(s = 1, color = '#2f6a4a') {
  const g = new THREE.Group();
  g.add(place(box(2, 0.16, 2, color, { t: 0.03 }), 0, 0.08, 0));
  g.add(place(box(1.0, 0.18, 1.0, '#1c1f26', { t: 0.03 }), 0, 0.25, 0));
  for (let i = 0; i < 6; i += 1) {
    const o = -0.75 + i * 0.3;
    for (const [x, z] of [[o, 1.05], [o, -1.05], [1.05, o], [-1.05, o]]) g.add(place(box(0.1, 0.05, 0.1, '#d8c070', { ink: false, shadow: false }), x, 0.1, z));
  }
  for (const [x, z, w, d] of [[-0.9, 0.55, 0.6, 0.04], [0.9, -0.5, 0.6, 0.04], [0.6, 0.9, 0.04, 0.6]]) g.add(place(lit(box(w, 0.02, d, '#43e0a0', { ink: false, shadow: false }), '#43e0a0', 1.2), x, 0.17, z));
  g.scale.setScalar(s);
  return g;
}
