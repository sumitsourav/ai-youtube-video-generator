// More worlds for stories to happen in, and distant backdrops a scene can add:
// a city street, a mountain valley with a river, desert, snow, a harbour and two
// indoor places (an office and a lab). Same rules as places.js: characters stand
// near z = 0 within x = -5..5, the camera looks toward -z, scenery sits behind
// and beside them. Built from props.js and kit.js, so they match the toon look.

import * as THREE from 'three';
import {
  ball, box, cone, crate, cyl, flat, ground, hill, lamp, pine, place, rock, table, toon, tree, barrel,
} from './kit.js';
import {
  boat, building, car, chip, computer, lighthouse, lit, mix, mountain, pipe, rng, road, server, water,
} from './props.js';

function rand(seed) {
  const r = rng(seed);
  return r;
}

function clouds(g, r, n = 4) {
  for (let i = 0; i < n; i += 1) {
    const c = ball(1.4 + r() * 1.2, '#ffffff', { ink: false, shadow: false });
    c.scale.set(2.4, 0.8, 1);
    c.material = toon('#ffffff', { emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.3 });
    g.add(place(c, -40 + r() * 80, 15 + r() * 9, -40 - r() * 12));
  }
}

// ---- distant layers a scene can ask for -------------------------------------

export function backdrop(kind, color) {
  const g = new THREE.Group();
  const r = rand(97);
  if (kind === 'mountains') {
    const base = color || '#8a8f98';
    [[-52, 20, 28], [-30, 26, 32], [-6, 19, 26], [18, 28, 34], [42, 22, 30], [62, 17, 24]].forEach(([x, h, w], i) => {
      g.add(place(mountain(h, w, mix(base, '#3a4a6a', 0.12 * (i % 3))), x, 0, -58 - (i % 2) * 8));
    });
  } else if (kind === 'skyline') {
    const base = color || '#8aa0b8';
    for (let i = 0; i < 22; i += 1) {
      const w = 4 + r() * 3, h = 10 + r() * 28;
      g.add(place(building(w, h, mix(base, '#1a2a44', r() * 0.35)), -60 + i * 5.6, 0, -46 - r() * 6));
    }
  } else if (kind === 'forest') {
    for (let i = 0; i < 34; i += 1) g.add(place(pine(8 + r() * 6, mix(color || '#2f8a55', '#0e2a1c', r() * 0.4)), -55 + i * 3.3, 0, -34 - r() * 8));
  } else {  // hills
    [[-36, -40, 16, 0], [-8, -46, 20, 1], [26, -42, 17, 2], [54, -50, 22, 0]].forEach(([x, z, rr, k]) => {
      g.add(place(hill(rr, mix(color || '#6fb85c', '#3a6a3a', k * 0.18)), x, -rr * 0.18, z));
    });
  }
  return g;
}

export const BACKDROPS = ['mountains', 'skyline', 'forest', 'hills'];

// ---- places ------------------------------------------------------------------

function walls(g, wall, w = 30, h = 11, z = -13) {
  g.add(place(box(w * 2, h, 0.6, wall, { ink: false }), 0, h / 2, z));
  for (const x of [-w, w]) g.add(place(box(0.6, h, 26, mix(wall, '#000000', 0.08), { ink: false }), x, h / 2, z + 12));
}

function windowsOn(g, z, n, y = 6.2) {
  for (let i = 0; i < n; i += 1) {
    const w = lit(box(3.6, 3.2, 0.2, '#bfe6f8', { t: 0.04 }), '#bfe6f8', 0.5);
    g.add(place(w, -22 + i * (44 / (n - 1)), y, z + 0.4));
  }
}

export const SETTINGS = {
  city() {
    const g = new THREE.Group();
    const r = rand(31);
    g.add(ground('#a9adb3'));
    g.add(place(road(90, '#4a4d55'), 0, 0, -8));
    for (let i = 0; i < 4; i += 1) g.add(place(car(['#c0353a', '#3b72d9', '#f2d035', '#f5f5f5'][i]), -22 + i * 15 + r() * 3, 0, -8.8 + (i % 2) * 3.2, i % 2 ? Math.PI : 0));
    for (let x = -34; x <= 34; x += 7.5) {
      const h = 9 + r() * 14;
      g.add(place(building(5.5 + r() * 2, h, ['#8aa0b8', '#b8a898', '#9aa8a0', '#a89ab8'][Math.floor(r() * 4)]), x + r() * 1.5, 0, -17 - r() * 3));
    }
    g.add(backdrop('skyline', '#9ab0c8'));
    for (const x of [-9, 9, -18, 18, -27, 27]) g.add(place(lamp(), x, 0, -4.8));
    [[-12, -3.4], [13, -3.8]].forEach(([x, z]) => g.add(place(tree(3.6), x, 0, z)));
    clouds(g, r, 3);
    return g;
  },

  valley() {
    const g = new THREE.Group();
    const r = rand(41);
    g.add(ground('#79b865'));
    g.add(place(water(90, 9, '#4aa8e8'), 0, 0, -10));
    g.add(flat(2.6, 14, '#d8bc84', 0, 2.5));
    g.add(backdrop('mountains', '#8a929c'));
    for (let i = 0; i < 12; i += 1) g.add(place(pine(5 + r() * 4), (i % 2 ? 1 : -1) * (9 + r() * 22), 0, -17 - r() * 6));
    for (let i = 0; i < 8; i += 1) g.add(place(rock(0.7 + r() * 0.9, '#8a8f98'), (r() - 0.5) * 50, 0.3, -5 - r() * 3));
    [[-8, 4, 5.5], [11, 3.2, 6]].forEach(([x, z, h]) => g.add(place(tree(h), x, 0, z - 6)));
    clouds(g, r, 5);
    return g;
  },

  desert() {
    const g = new THREE.Group();
    const r = rand(53);
    g.add(ground('#e4c27c'));
    [[-30, -22, 12], [10, -30, 16], [38, -24, 13], [-8, -16, 8]].forEach(([x, z, rr], i) => g.add(place(hill(rr, i % 2 ? '#dcb66e' : '#eccb88'), x, -rr * 0.2, z)));
    [[-34, -44, 14, 22], [4, -50, 16, 26], [40, -46, 12, 20]].forEach(([x, z, h, w]) => {
      g.add(place(box(w, h, w * 0.7, '#c8744a'), x, h / 2, z));
      g.add(place(box(w * 0.85, h * 0.3, w * 0.6, '#d98a5a'), x, h + h * 0.15, z));
    });
    for (let i = 0; i < 7; i += 1) {
      const x = (i % 2 ? 1 : -1) * (7 + r() * 16), z = -4 - r() * 12, h = 2.2 + r() * 1.6;
      const cactus = new THREE.Group();
      cactus.add(place(cyl(0.34, 0.38, h, '#4f9a55'), 0, h / 2, 0));
      cactus.add(place(cyl(0.2, 0.22, 1.1, '#4f9a55'), 0.7, h * 0.6, 0));
      cactus.add(place(cyl(0.2, 0.22, 0.9, '#4f9a55'), -0.6, h * 0.45, 0));
      g.add(place(cactus, x, 0, z));
    }
    for (let i = 0; i < 9; i += 1) g.add(place(rock(0.5 + r() * 0.8, '#b89a70'), (r() - 0.5) * 50, 0.2, -3 - r() * 12));
    clouds(g, r, 2);
    return g;
  },

  snow() {
    const g = new THREE.Group();
    const r = rand(67);
    g.add(ground('#d3dfea'));
    g.add(flat(18, 8, '#bfe0f4', -4, -11));
    [[-30, -26, 14], [8, -34, 18], [40, -28, 13]].forEach(([x, z, rr], i) => g.add(place(hill(rr, i % 2 ? '#e2ebf4' : '#f6f9fc'), x, -rr * 0.2, z)));
    for (let i = 0; i < 16; i += 1) {
      const h = 5 + r() * 4, x = (i % 2 ? 1 : -1) * (8 + r() * 22), z = -7 - r() * 12;
      const t = pine(h, '#2a6a58');
      t.add(place(cone(h * 0.22, h * 0.18, '#ffffff', { ink: false }), 0, h * 0.97, 0));
      g.add(place(t, x, 0, z));
    }
    for (let i = 0; i < 8; i += 1) g.add(place(rock(0.6 + r() * 0.8, '#9aa4ae'), (r() - 0.5) * 46, 0.25, -4 - r() * 10));
    g.add(backdrop('mountains', '#aab6c4'));
    clouds(g, r, 3);
    return g;
  },

  harbor() {
    const g = new THREE.Group();
    const r = rand(79);
    g.add(ground('#8a6a44'));
    g.add(place(water(120, 40, '#3f9ad8'), 0, -0.05, -32));
    for (let x = -30; x <= 30; x += 3) g.add(place(box(0.14, 0.4, 28, '#6b4a2e', { ink: false, shadow: false }), x, 0.04, 8));
    [[-12, -16, '#c0533a'], [10, -22, '#3b72d9'], [24, -14, '#f5f5f5']].forEach(([x, z, c]) => g.add(place(boat(c), x, 0.1, z, 0.3)));
    g.add(place(lighthouse(14), 30, 0, -30));
    for (let i = 0; i < 10; i += 1) g.add(place(cyl(0.16, 0.2, 1.2, '#3a3028'), -28 + i * 6, 0.6, -5.2));
    [[-9, -4], [-7.2, -4.4], [9, -4.6]].forEach(([x, z]) => g.add(place(crate(1.2), x, 0.6, z)));
    g.add(place(barrel(), 11.5, 0, -4));
    clouds(g, r, 4);
    return g;
  },

  office() {
    const g = new THREE.Group();
    g.add(ground('#c4b8a2'));
    walls(g, '#dcd6c8');
    windowsOn(g, -13, 5);
    for (let i = 0; i < 4; i += 1) g.add(place(computer(1.1), -13 + i * 8.5, 0, -9.5));
    for (const x of [-18, -16.8, 18, 19.2]) g.add(place(server(3), x, 0, -10.5));
    g.add(place(table(3.4, '#8a6a44'), 11, 0, -3.2));
    [[-20, -4], [21, -5]].forEach(([x, z]) => g.add(place(ball(0.9, '#4f9a55'), x, 1.4, z)));
    for (const x of [-12, 0, 12]) g.add(place(lit(box(2.6, 0.2, 1.2, '#fff6dc', { ink: false }), '#fff6dc', 1.0), x, 10.7, -6));
    return g;
  },

  lab() {
    const g = new THREE.Group();
    g.add(ground('#d6dde3'));
    walls(g, '#eef2f5');
    g.add(place(lit(box(14, 5, 0.3, '#43e0a0', { t: 0.05 }), '#43e0a0', 0.6), 0, 6.4, -12.5));
    for (let i = 0; i < 6; i += 1) g.add(place(lit(box(10 - i, 0.14, 0.05, '#0f3a2a', { ink: false }), '#0f3a2a', 0.2), -2, 8 - i * 0.7, -12.3));
    [[-10, -7], [10, -7]].forEach(([x, z]) => {
      g.add(place(table(4, '#cfd6dc'), x, 0, z));
      g.add(place(chip(0.6), x, 1.15, z));
    });
    g.add(place(computer(1.2), 0, 0, -8));
    for (const x of [-20, 20]) g.add(place(server(3.4), x, 0, -9));
    g.add(place(pipe(9, '#9aa4ae'), -14, 0, -11.2));
    return g;
  },
};

export const SETTING_NAMES = Object.keys(SETTINGS);
