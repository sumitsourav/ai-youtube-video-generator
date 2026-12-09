// Building blocks for the story worlds: toon-shaded materials, ink outlines and
// a few set-dressing shapes (houses, trees, fences, lamps...). Everything is a
// plain three.js primitive - there are no external model or texture files.

import * as THREE from 'three';

export const INK = 0x241726;

let gradient = null;
function toonGradient() {
  if (!gradient) {
    // four hard light bands: the cel look
    gradient = new THREE.DataTexture(new Uint8Array([88, 150, 214, 255]), 4, 1, THREE.RedFormat);
    gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return gradient;
}

export const toon = (color, opts = {}) => new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...opts });
const inkMaterial = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });

/** An ink outline: a slightly larger copy of the mesh drawn from the inside,
 * so only its rim shows. Thickness is in world units, so lines stay a
 * consistent weight whatever the object's size. Geometry must be centred. */
export function inked(mesh, t = 0.07) {
  mesh.geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  mesh.geometry.boundingBox.getSize(size);
  const hull = new THREE.Mesh(mesh.geometry, inkMaterial);
  hull.scale.set((size.x + 2 * t) / Math.max(size.x, 0.001), (size.y + 2 * t) / Math.max(size.y, 0.001), (size.z + 2 * t) / Math.max(size.z, 0.001));
  hull.castShadow = false;
  hull.receiveShadow = false;
  mesh.add(hull);
  return mesh;
}

function shaded(mesh, { ink = true, shadow = true, t } = {}) {
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return ink ? inked(mesh, t) : mesh;
}

export function box(w, h, d, color, opts) {
  return shaded(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), toon(color)), opts);
}
export function ball(r, color, opts) {
  return shaded(new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), toon(color)), opts);
}
export function cyl(rt, rb, h, color, opts, seg = 14) {
  return shaded(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), toon(color)), opts);
}
export function cone(r, h, color, opts, seg = 14) {
  return shaded(new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), toon(color)), opts);
}

/** A gabled roof: a triangular prism, centred. */
export function prism(w, h, d, color, opts) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(0, h / 2); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  g.center();
  return shaded(new THREE.Mesh(g, toon(color)), opts);
}

export function place(obj, x, y, z, ry = 0) {
  obj.position.set(x, y, z);
  obj.rotation.y = ry;
  return obj;
}

/** The ground: a big flat slab, optionally with a path laid on it. */
export function ground(color, size = 90) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), toon(color));
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  return m;
}

export function flat(w, d, color, x, z, y = 0.015) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), toon(color));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}

export function house(w, h, d, wall, roof, { door = '#6b4423', window: win = '#ffe39a' } = {}) {
  const g = new THREE.Group();
  g.add(place(box(w, h, d, wall), 0, h / 2, 0));
  g.add(place(prism(w + 0.7, h * 0.5, d + 0.5, roof), 0, h + h * 0.25, 0));
  g.add(place(box(0.9, 1.7, 0.12, door, { t: 0.04 }), -w * 0.18, 0.85, d / 2 + 0.05));
  for (const sx of [0.22, 0.38]) {
    const pane = box(0.8, 0.8, 0.1, win, { t: 0.04, shadow: false });
    pane.material = toon(win, { emissive: new THREE.Color(win), emissiveIntensity: 0.18 });
    g.add(place(pane, w * sx, h * 0.62, d / 2 + 0.05));
  }
  g.add(place(box(0.45, 1.1, 0.45, '#8a8a92'), w * 0.28, h + h * 0.38, -d * 0.1));
  return g;
}

export function tree(h = 4, leaf = '#4fae5a', trunk = '#7a5230') {
  const g = new THREE.Group();
  g.add(place(cyl(0.22, 0.3, h * 0.5, trunk), 0, h * 0.25, 0));
  g.add(place(ball(h * 0.34, leaf), 0, h * 0.62, 0));
  g.add(place(ball(h * 0.24, leaf), h * 0.16, h * 0.84, 0.1));
  return g;
}

export function pine(h = 5, leaf = '#2f8a55') {
  const g = new THREE.Group();
  g.add(place(cyl(0.18, 0.24, h * 0.3, '#6b4423'), 0, h * 0.15, 0));
  for (let i = 0; i < 3; i += 1) g.add(place(cone(h * (0.3 - i * 0.07), h * 0.42, leaf), 0, h * (0.32 + i * 0.24), 0));
  return g;
}

export function fence(len, color = '#e8d3a8') {
  const g = new THREE.Group();
  const n = Math.max(2, Math.round(len / 0.9));
  for (let i = 0; i <= n; i += 1) g.add(place(box(0.14, 0.9, 0.14, color, { t: 0.03 }), -len / 2 + (len * i) / n, 0.45, 0));
  g.add(place(box(len, 0.1, 0.1, color, { t: 0.03 }), 0, 0.7, 0));
  g.add(place(box(len, 0.1, 0.1, color, { t: 0.03 }), 0, 0.35, 0));
  return g;
}

export function lamp(color = '#ffe08a') {
  const g = new THREE.Group();
  g.add(place(cyl(0.07, 0.1, 3.0, '#3a3a48', { t: 0.03 }), 0, 1.5, 0));
  const bulb = ball(0.28, color, { t: 0.03, shadow: false });
  bulb.material = toon(color, { emissive: new THREE.Color(color), emissiveIntensity: 1.4 });
  g.add(place(bulb, 0, 3.1, 0));
  return g;
}

export function rock(r, color = '#9aa0a6') {
  const m = ball(r, color);
  m.scale.set(1.2, 0.75, 1);
  return m;
}

export function hill(r, color, sx = 2.2, sy = 0.55) {
  const m = ball(r, color, { ink: false, shadow: false });
  m.scale.set(sx, sy, 1.2);
  return m;
}

export function cloud(x, y, z, s = 1) {
  const g = new THREE.Group();
  [[0, 0, 1.4], [1.5, 0.2, 1.1], [-1.5, 0.1, 1.0], [0.6, 0.7, 0.9]].forEach(([dx, dy, r]) => {
    const b = ball(r * s, '#ffffff', { ink: false, shadow: false });
    b.material = toon('#ffffff', { emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.35 });
    g.add(place(b, dx * s, dy * s, 0));
  });
  g.position.set(x, y, z);
  return g;
}

export function crate(s, color = '#b98a52') {
  return box(s, s, s, color);
}

export function barrel(color = '#8a5a30') {
  const g = new THREE.Group();
  g.add(place(cyl(0.5, 0.5, 1.0, color), 0, 0.5, 0));
  for (const y of [0.25, 0.75]) g.add(place(cyl(0.52, 0.52, 0.08, '#3a3a48', { ink: false }), 0, y, 0));
  return g;
}

export function table(w = 3, color = '#a8743a') {
  const g = new THREE.Group();
  g.add(place(box(w, 0.14, 1.4, color), 0, 1.0, 0));
  for (const [x, z] of [[-1, -0.55], [1, -0.55], [-1, 0.55], [1, 0.55]]) g.add(place(box(0.14, 1.0, 0.14, color, { t: 0.03 }), (x * w) / 2.3, 0.5, z));
  return g;
}

export function banner(color, w = 1.0, h = 2.4) {
  const g = new THREE.Group();
  g.add(place(cyl(0.05, 0.05, h + 0.4, '#3a3a48', { ink: false }), 0, (h + 0.4) / 2, 0));
  g.add(place(box(w, h, 0.06, color, { t: 0.03 }), w / 2 + 0.05, h * 0.55, 0));
  return g;
}
