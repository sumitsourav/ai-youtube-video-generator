// The worlds a story can take place in. Each is built from toon primitives with
// the stage kept clear: characters stand near z = 0 within x = -5..5, the
// camera looks toward -z, and the scenery sits behind and beside them.
//
// Scale: a character is 2.2 units tall, so a door is ~2, a house 4-5.

import * as THREE from 'three';
import {
  ball, banner, barrel, box, bush, cloud, hay, signpost, stones, tuft, cone, crate, cyl, fence, flat, ground, hill, house, lamp, pine, place, prism,
  rock, table, toon, tree,
} from './kit.js';

import { SETTINGS, SETTING_NAMES } from './settings.js';

export const PLACES = ['meadow', 'village', 'workshop', 'riverside', 'castle', 'railway', ...SETTING_NAMES];

// deterministic scatter, so a place looks the same every time it is built
function rng(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

function sky(g, rnd, n = 5) {
  for (let i = 0; i < n; i += 1) g.add(cloud(-40 + rnd() * 80, 14 + rnd() * 10, -38 - rnd() * 14, 1.2 + rnd() * 1.1));
}

function flowers(g, rnd, n, cols = ['#ff7aa8', '#ffd24a', '#ffffff', '#8ab4ff']) {
  for (let i = 0; i < n; i += 1) {
    const f = ball(0.11, cols[i % cols.length], { ink: false, shadow: false });
    g.add(place(f, -14 + rnd() * 28, 0.1, -9 + rnd() * 14));
  }
}

// grass tufts and bushes scattered on the open ground, kept off the path and the
// area right behind the characters so nothing sprouts through a character
function dress(g, rnd, { tufts = 30, bushes = 6, zNear = 4, zFar = -16 } = {}) {
  for (let i = 0; i < tufts; i += 1) {
    const x = -22 + rnd() * 44;
    if (Math.abs(x) < 1.6) continue;
    g.add(place(tuft(i % 3 ? '#4e9a45' : '#5fae52'), x, 0, zFar + rnd() * (zNear - zFar), rnd() * 3));
  }
  for (let i = 0; i < bushes; i += 1) {
    const side = i % 2 ? 1 : -1;
    g.add(place(bush(0.7 + rnd() * 0.7, i % 3 ? '#4a9e50' : '#5cb05c'), side * (7 + rnd() * 14), 0, -7 - rnd() * 8, rnd() * 3));
  }
}

const BUILDERS = {
  meadow() {
    const g = new THREE.Group();
    const rnd = rng(11);
    g.add(ground('#79c466'));
    g.add(flat(2.8, 70, '#dcbc80', 0, -14));
    [[-26, -34, 12, '#6fb85c'], [8, -44, 17, '#5ea84e'], [34, -30, 11, '#7cc566'], [-6, -27, 8, '#86ca6e'], [-40, -22, 9, '#68b455']]
      .forEach(([x, z, r, c]) => g.add(place(hill(r, c), x, -r * 0.18, z)));
    [[-9, -6, 5], [10, -8, 6], [-15, -14, 6.5], [14, -16, 5.5], [-6, -18, 4.5], [5, -22, 6.5], [-3, -9, 4]]
      .forEach(([x, z, h], i) => g.add(place(i % 3 === 1 ? pine(h) : tree(h, i % 2 ? '#5bb85e' : '#4aa653'), x, 0, z)));
    g.add(place(fence(14), -9, 0, -3.4, 0.1));
    g.add(place(fence(10), 11, 0, -3.8, -0.15));
    [[-7, 3.2], [8.5, 4.2], [-12, 1]].forEach(([x, z]) => g.add(place(rock(0.7 + (x % 3) * 0.1), x, 0.3, z)));
    flowers(g, rnd, 40);
    dress(g, rnd, { tufts: 40, bushes: 8 });
    g.add(place(signpost(), -4.8, 0, -4.4, 0.25));
    g.add(place(stones(5, 3.5, 3.6, 8.5, 5.2), 0, 0, 0));
    sky(g, rnd);
    return g;
  },

  village() {
    const g = new THREE.Group();
    const rnd = rng(23);
    g.add(ground('#86c26c'));
    g.add(flat(70, 4.4, '#bdb6a6', 0, -3.4));
    g.add(flat(70, 0.5, '#9a9486', 0, -1.0));
    const walls = ['#f2d9b0', '#e8b9a0', '#cfe3d0', '#f0e2a8', '#d9c4e0', '#ffd2b0'];
    const roofs = ['#b5503a', '#8a4a32', '#4f6f9a', '#a0462e', '#6a4a8a'];
    [[-17, 4.6, 4.4, 4.4], [-10, 4.2, 5.6, 4.2], [-3, 5.0, 4.0, 4.6], [4, 4.4, 4.2, 4.0], [11, 4.8, 5.0, 4.4], [18, 4.2, 4.4, 4.2]]
      .forEach(([x, w, h, d], i) => g.add(place(house(w, h, d, walls[i % 6], roofs[i % 5]), x, 0, -9.5 - (i % 2) * 0.8)));
    [[-14, 6, 6.5, 5], [-4, 5.4, 7, 4.6], [8, 6.4, 6, 5], [20, 5.6, 6.8, 4.6]]
      .forEach(([x, w, h, d], i) => g.add(place(house(w, h, d, walls[(i + 3) % 6], roofs[(i + 1) % 5]), x, 0, -19)));
    g.add(place(cyl(2.0, 2.2, 11, '#d8d2c2'), 25, 5.5, -14));
    g.add(place(cone(2.5, 4.5, '#b5503a'), 25, 13.2, -14));
    // a well
    const well = new THREE.Group();
    well.add(place(cyl(1.1, 1.2, 1.0, '#a8a8a0'), 0, 0.5, 0));
    well.add(place(box(0.14, 2.4, 0.14, '#7a5230', { t: 0.03 }), -1.0, 1.8, 0));
    well.add(place(box(0.14, 2.4, 0.14, '#7a5230', { t: 0.03 }), 1.0, 1.8, 0));
    well.add(place(prism(3.0, 0.9, 2.0, '#b5503a'), 0, 3.4, 0));
    g.add(place(well, -7.5, 0, 2.5));
    [[-4.6, -1.4], [4.6, -1.4], [-12, -1.4], [12, -1.4]].forEach(([x, z]) => g.add(place(lamp(), x, 0, z)));
    [[-21, -8, 5.5], [23, -7, 6], [-24, -16, 6.5]].forEach(([x, z, h]) => g.add(place(tree(h), x, 0, z)));
    // a market stall
    const stall = new THREE.Group();
    stall.add(place(table(3.4), 0, 0, 0));
    stall.add(place(box(3.8, 0.12, 2.0, '#d9534a', { t: 0.03 }), 0, 2.7, -0.2));
    [-1.7, 1.7].forEach((x) => stall.add(place(box(0.12, 2.7, 0.12, '#7a5230', { t: 0.03 }), x, 1.35, -0.6)));
    g.add(place(stall, 9, 0, 1.2));
    flowers(g, rnd, 18);
    dress(g, rnd, { tufts: 16, bushes: 4, zFar: -8 });
    [[-9.5, 3.4], [-8.2, 3.9]].forEach(([x, z]) => g.add(place(hay(), x, 0, z, 0.3)));
    sky(g, rnd, 4);
    return g;
  },

  workshop() {
    const g = new THREE.Group();
    g.userData.indoor = true;
    const wood = '#a9794a';
    g.add(place(box(60, 0.4, 60, wood, { ink: false }), 0, -0.2, 14));
    for (let i = -14; i <= 14; i += 1) g.add(flat(0.05, 56, '#7d5532', i * 1.9, 12, 0.02));
    g.add(place(box(34, 12, 0.5, '#ead9b8', { ink: false }), 0, 6, -9));
    g.add(place(box(0.5, 12, 26, '#e2cfa8', { ink: false }), -16, 6, -3));
    g.add(place(box(0.5, 12, 26, '#e2cfa8', { ink: false }), 16, 6, -3));
    g.add(place(box(34, 0.5, 26, '#8a5f38', { ink: false, shadow: false }), 0, 11.5, -3));
    [-10, -3.5, 3.5, 10].forEach((x) => g.add(place(box(0.7, 0.7, 26, '#6e4726', { t: 0.04, shadow: false }), x, 10.7, -3)));
    // a tall window with a pale shaft of light
    g.add(place(box(3.6, 4.8, 0.3, '#4a3320', { t: 0.05 }), -5, 5.2, -8.7));
    const pane = box(3.0, 4.2, 0.2, '#bfe6ff', { ink: false, shadow: false });
    pane.material = toon('#bfe6ff', { emissive: new THREE.Color('#bfe6ff'), emissiveIntensity: 0.9 });
    g.add(place(pane, -5, 5.2, -8.55));
    const shaft = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 11),
      new THREE.MeshBasicMaterial({ color: 0xfff1c8, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    shaft.position.set(-3.6, 3.2, -6.2);
    shaft.rotation.z = -0.42;
    g.add(shaft);
    // a work table, shelves, crates, barrels
    g.add(place(table(4.6), 7, 0, -4));
    g.add(place(box(2.4, 0.2, 1.2, '#6e7480', { t: 0.04 }), 6.6, 1.18, -4));
    g.add(place(box(0.5, 0.5, 0.5, '#d97a3a', { t: 0.04 }), 8.2, 1.35, -4));
    for (let i = 0; i < 3; i += 1) {
      g.add(place(box(7, 0.18, 1.2, '#7d5532', { t: 0.04 }), 9.5, 2.2 + i * 2.2, -8.3));
      [[-2.4, '#c9a06a'], [-0.8, '#d8b27a'], [0.9, '#b98a52'], [2.5, '#c98f5a']].forEach(([dx, c]) => g.add(place(crate(0.9 - i * 0.05, c), 9.5 + dx, 2.75 + i * 2.2, -8.3)));
    }
    [[-12, -6], [-13, -3.6], [-10.8, -7.4]].forEach(([x, z]) => g.add(place(barrel(), x, 0, z)));
    g.add(place(crate(1.6), -9, 0.8, -2));
    // the hanging lamp
    g.add(place(cyl(0.03, 0.03, 4.5, '#3a3a48', { ink: false }), 2, 9.2, -3));
    const bulb = ball(0.5, '#ffe3a0', { ink: false, shadow: false });
    bulb.material = toon('#ffe3a0', { emissive: new THREE.Color('#ffd070'), emissiveIntensity: 2.2 });
    g.add(place(bulb, 2, 6.8, -3));
    return g;
  },

  riverside() {
    const g = new THREE.Group();
    const rnd = rng(37);
    g.add(ground('#79c466'));
    const water = new THREE.Mesh(new THREE.PlaneGeometry(90, 11), toon('#4aa8e0'));
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, 0.03, -9);
    g.add(water);
    g.add(flat(90, 0.9, '#d8c79a', 0, -3.2, 0.025));
    g.add(flat(90, 0.9, '#c9b888', 0, -14.4, 0.025));
    g.add(place(ground('#6db85a', 90), 0, 0, -48));
    // the bridge: planks, rails and posts across the river
    const bridge = new THREE.Group();
    bridge.add(place(box(4.2, 0.3, 13.5, '#a9794a'), 0, 0.55, 0));
    [-2, 2].forEach((x) => {
      bridge.add(place(box(0.14, 0.12, 13.5, '#7d5532', { t: 0.03 }), x, 1.5, 0));
      for (let z = -6; z <= 6; z += 2) bridge.add(place(box(0.16, 1.1, 0.16, '#7d5532', { t: 0.03 }), x, 1.0, z));
    });
    [-5, 5].forEach((z) => [-1.8, 1.8].forEach((x) => bridge.add(place(box(0.4, 1.3, 0.4, '#6a4426', { t: 0.04 }), x, 0.0, z))));
    g.add(place(bridge, 6, 0, -9));
    [[-11, -3], [-14, -5], [14, -4], [-2, 5.5]].forEach(([x, z]) => g.add(place(rock(0.55 + rnd() * 0.5), x, 0.2, z)));
    for (let i = 0; i < 26; i += 1) {
      const x = -22 + rnd() * 44;
      g.add(place(cone(0.1, 1.3 + rnd(), '#5a9a4a', { ink: false, shadow: false }), x, 0.65, -3.5 - rnd() * 0.6));
    }
    [[-14, -17, 6.5], [-5, -19, 5.5], [13, -18, 7], [24, -20, 6]].forEach(([x, z, h]) => g.add(place(tree(h, '#4fae5a'), x, 0, z)));
    [[-24, -2, 6], [22, -1, 5.5]].forEach(([x, z, h]) => g.add(place(tree(h), x, 0, z)));
    [[-30, -42, 13, '#6fb85c'], [20, -48, 17, '#5ea84e']].forEach(([x, z, r, c]) => g.add(place(hill(r, c), x, -r * 0.18, z)));
    dress(g, rnd, { tufts: 24, bushes: 5, zFar: -3 });
    sky(g, rnd);
    return g;
  },

  castle() {
    const g = new THREE.Group();
    const rnd = rng(51);
    g.add(ground('#79c466'));
    g.add(flat(40, 22, '#aaa59b', 0, -3, 0.02));
    for (let i = -9; i <= 9; i += 1) g.add(flat(0.05, 22, '#8a857b', i * 2, -3, 0.03));
    for (let i = -4; i <= 4; i += 1) g.add(flat(40, 0.05, '#8a857b', 0, -3 + i * 2.4, 0.03));
    g.add(place(box(40, 8, 2.4, '#bdb6a6'), 0, 4, -12));
    for (let i = -19; i <= 19; i += 2) g.add(place(box(1.1, 1.2, 2.4, '#bdb6a6', { t: 0.05 }), i, 8.6, -12));
    g.add(place(box(5, 6, 2.8, '#2a2630', { t: 0.06 }), 0, 3, -11.9));
    g.add(place(box(6.2, 1.0, 3.0, '#8a857b', { t: 0.06 }), 0, 6.5, -11.9));
    [-17.5, 17.5].forEach((x) => {
      g.add(place(cyl(3.0, 3.3, 14, '#c9c2b2'), x, 7, -12));
      g.add(place(cone(3.8, 5.2, '#b5503a'), x, 16.6, -12));
    });
    [[-5.5, '#c0353a'], [5.5, '#3a5fb5'], [-11, '#e0b030'], [11, '#c0353a']].forEach(([x, c]) => g.add(place(banner(c), x - 0.5, 4.4, -10.6)));
    [-8, 8].forEach((x) => {
      g.add(place(cyl(0.08, 0.1, 2.6, '#3a3a48', { ink: false }), x, 1.3, -9));
      const fire = ball(0.34, '#ffb347', { ink: false, shadow: false });
      fire.material = toon('#ffb347', { emissive: new THREE.Color('#ff9a2a'), emissiveIntensity: 2.4 });
      g.add(place(fire, x, 2.8, -9));
    });
    [[-8, -6], [-9.5, -5.2], [10, -6.5]].forEach(([x, z]) => g.add(place(barrel(), x, 0, z)));
    [[-13, -7, 1.4], [13, -7.5, 1.2]].forEach(([x, z, s]) => g.add(place(crate(s), x, s / 2, z)));
    [[-24, -8, 6], [26, -9, 6.5]].forEach(([x, z, h]) => g.add(place(tree(h), x, 0, z)));
    [[-30, -36, 14, '#6fb85c'], [22, -40, 16, '#5ea84e']].forEach(([x, z, r, c]) => g.add(place(hill(r, c), x, -r * 0.18, z)));
    sky(g, rnd, 4);
    return g;
  },

  railway() {
    const g = new THREE.Group();
    const rnd = rng(63);
    g.add(ground('#82bf68'));
    g.add(flat(5.2, 110, '#9a8f7c', 0, -30));
    for (let z = 20; z > -85; z -= 1.15) g.add(place(box(3.4, 0.14, 0.4, '#6b4a2e', { ink: false, shadow: false }), 0, 0.08, z));
    [-0.75, 0.75].forEach((x) => g.add(place(box(0.16, 0.2, 110, '#7a828c', { ink: false }), x, 0.24, -30)));
    for (let z = 8; z > -80; z -= 9) {
      g.add(place(cyl(0.14, 0.18, 6.4, '#6b4a2e', { t: 0.04 }), 4.2, 3.2, z));
      g.add(place(box(2.2, 0.16, 0.16, '#6b4a2e', { t: 0.03 }), 4.2, 6.0, z));
    }
    g.add(place(cyl(0.1, 0.1, 3.6, '#3a3a48', { ink: false }), -3.6, 1.8, -4));
    const sig = box(0.6, 1.0, 0.3, '#d8403a', { t: 0.04 });
    g.add(place(sig, -3.6, 3.6, -3.9));
    [[-24, -26, 11, '#6fb85c'], [20, -34, 15, '#5ea84e'], [-8, -50, 18, '#78c262']].forEach(([x, z, r, c]) => g.add(place(hill(r, c), x, -r * 0.18, z)));
    [[-12, -6, 5], [13, -10, 5.5], [-17, -16, 6]].forEach(([x, z, h]) => g.add(place(tree(h), x, 0, z)));
    flowers(g, rnd, 24);
    dress(g, rnd, { tufts: 30, bushes: 5 });
    sky(g, rnd);
    return g;
  },
};

/** Build a place, falling back to the meadow for a name the world doesn't have. */
export function buildPlace(name) {
  const all = { ...BUILDERS, ...SETTINGS };
  const make = all[name] || all.meadow;
  const group = make();
  group.userData.name = all[name] ? name : 'meadow';
  return group;
}
