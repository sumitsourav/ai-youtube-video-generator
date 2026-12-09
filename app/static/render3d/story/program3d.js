// Plays back a baked scene program. The server ran the model's code in an
// isolated engine and recorded every object and how it moves, sampled over
// time (see app/services/program). This file only builds those objects from
// our own kit and applies the recorded values - it never runs model code.

import * as THREE from 'three';
import { buildPlace } from './places.js';
import { backdrop } from './settings.js';
import {
  ball, banner, barrel, box, bush, cloud, cone, crate, cyl, fence, ground, hay, house, lamp, pine, prism, rock,
  signpost, table, tree,
} from './kit.js';
import {
  boat, bridge, building, car, chip, computer, dam, fire, flowers, lighthouse, mountain, pipe, road, rocket, server, tent, tower, water,
  windmill,
} from './props.js';
import { Actor, blinking } from './actors.js';
import { lookFor } from './look.js';
import { bandShift } from '../stage.js';
import { SANS } from '../draw2d.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => v * v * (3 - 2 * v);
const ARM_SECONDS = 0.4;

const SHAPES = {
  box: (a, c) => box(a[0], a[1], a[2], c),
  ball: (a, c) => ball(a[0], c),
  cyl: (a, c) => cyl(a[0], a[1], a[2], c),
  cone: (a, c) => cone(a[0], a[1], c),
  prism: (a, c) => prism(a[0], a[1], a[2], c),
};
const PROPS = {
  house: (a) => house(a[0], a[1], a[2], a[3], a[4]),
  tree: (a) => tree(a[0], a[1], a[2]),
  pine: (a) => pine(a[0], a[1]),
  fence: (a) => fence(a[0], a[1]),
  lamp: (a) => lamp(a[0]),
  rock: (a) => rock(a[0], a[1]),
  crate: (a) => crate(a[0], a[1]),
  barrel: (a) => barrel(a[0]),
  table: (a) => table(a[0], a[1]),
  banner: (a) => banner(a[0], a[1], a[2]),
  bush: (a) => bush(a[0], a[1]),
  hay: () => hay(),
  signpost: () => signpost(),
  cloud: (a) => cloud(0, 0, 0, a[0]),
  dam: (a) => dam(a[0], a[1], a[2], a[3]),
  bridge: (a) => bridge(a[0], a[1], a[2]),
  tower: (a) => tower(a[0], a[1]),
  lighthouse: (a) => lighthouse(a[0], a[1]),
  rocket: (a) => rocket(a[0], a[1]),
  computer: (a) => computer(a[0], a[1]),
  server: (a) => server(a[0], a[1]),
  car: (a) => car(a[0]),
  boat: (a) => boat(a[0]),
  windmill: (a) => windmill(a[0], a[1]),
  tent: (a) => tent(a[0]),
  building: (a) => building(a[0], a[1], a[2]),
  road: (a) => road(a[0], a[1]),
  water: (a) => water(a[0], a[1], a[2]),
  mountain: (a) => mountain(a[0], a[1], a[2]),
  flowers: (a) => flowers(a[0], a[1]),
  pipe: (a) => pipe(a[0], a[1]),
  fire: (a) => fire(a[0]),
  chip: (a) => chip(a[0], a[1]),
};

function labelObject(text, color, bg, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * 160);
  c.height = Math.round(h * 160);
  const g = c.getContext('2d');
  const r = Math.min(c.height * 0.25, 40);
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(4, 4, c.width - 8, c.height - 8, r);
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = '#241726';
  g.stroke();
  let size = Math.round(c.height * 0.5);
  g.font = `bold ${size}px ${SANS}`;
  while (g.measureText(text).width > c.width - 40 && size > 12) { size -= 4; g.font = `bold ${size}px ${SANS}`; }
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + size * 0.04);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }));
}

export class ProgramScene {
  constructor(spec, duration) {
    this.baked = spec.baked;
    this.duration = duration;
    this.fps = this.baked.fps;
    this.group = new THREE.Group();
    if (this.baked.place === 'none') this.group.add(ground(this.baked.ground || '#79c466'));
    else this.group.add(buildPlace(this.baked.place));
    if (this.baked.backdrop) this.group.add(backdrop(this.baked.backdrop.kind, this.baked.backdrop.color));

    this.holders = new Map();
    this.actors = new Map();
    this.labels = [];
    this.nodes = this.baked.nodes;

    this.nodes.forEach((n, i) => {
      const holder = new THREE.Group();
      let inner = null;
      const init = this.baked.init[n.id] || {};
      if (n.kind === 'shape') inner = SHAPES[n.sub](n.args, init.color || (this.baked.tracks[n.id]?.color?.[0]) || '#cccccc');
      else if (n.kind === 'prop') inner = PROPS[n.sub](n.args);
      else if (n.kind === 'label') { inner = labelObject(n.args[0], n.args[1], n.args[2], n.args[3], n.args[4]); this.labels.push(holder); }
      else if (n.kind === 'actor') {
        const [variant, hat, glasses, color, look] = n.args;
        const a = new Actor({ ...(look || {}), id: n.id, role: n.sub, variant, hat: hat || undefined, glasses, color: color || undefined }, i + 3);
        this.actors.set(n.id, a);
        inner = a.group;
      }
      if (inner) holder.add(inner);
      holder.userData.mats = [];
      holder.userData.inks = [];      // the dark outline shells (back-face hulls), faded with their object
      holder.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        if (o.material.side === THREE.BackSide) holder.userData.inks.push(o.material);
        else if (o.material.isMeshToonMaterial) holder.userData.mats.push(o.material);
      });
      this.holders.set(n.id, holder);
    });
    this.nodes.forEach((n) => {
      const holder = this.holders.get(n.id);
      (n.parent ? this.holders.get(n.parent) : this.group).add(holder);
    });
    this.fades = new Map();
    this.update(0);
  }

  /** Objects standing between the camera and what it is looking at fade to a
   * ghost, so a pole or wall that drifts into the shot never hides the story.
   * Runs after update(), which resets every object's opacity each frame. */
  fadeBlockers(t, position, subject) {
    const dt = this.lastFadeT === undefined ? 1 : Math.abs(t - this.lastFadeT);
    this.lastFadeT = t;
    const step = dt > 0.3 ? 1 : Math.min(1, dt * 9);
    const dir = subject.clone().sub(position);
    const len = dir.length() || 1;
    dir.divideScalar(len);
    const box = new THREE.Box3();
    this.nodes.forEach((n) => {
      if (n.kind !== 'shape' && n.kind !== 'prop') return;
      const h = this.holders.get(n.id);
      if (!h.visible) return;
      box.setFromObject(h).expandByScalar(0.2);
      let hit = false;
      if (box.containsPoint(position)) hit = true;
      else if (!box.containsPoint(subject)) {
        // does the segment camera -> subject pass through the box (not the last 8% before the subject)?
        const ray = new THREE.Ray(position, dir);
        const p = ray.intersectBox(box, new THREE.Vector3());
        hit = Boolean(p) && position.distanceTo(p) < len * 0.92;
      }
      const goal = hit ? 0.16 : 1;
      const cur = this.fades.has(n.id) ? this.fades.get(n.id) : 1;
      const next = cur + (goal - cur) * step;
      this.fades.set(n.id, next);
      const fading = next < 0.999;
      for (const m of h.userData.mats) {
        if (fading) {
          m.opacity *= next;
          if (!m.transparent) { m.transparent = true; m.needsUpdate = true; }
        }
      }
      for (const m of h.userData.inks) {
        if (m.userData.baseOpacity === undefined) m.userData.baseOpacity = m.opacity;
        m.opacity = m.userData.baseOpacity * (fading ? next : 1);
        const transparent = fading || m.userData.baseOpacity < 0.999;
        if (m.transparent !== transparent) { m.transparent = transparent; m.needsUpdate = true; }
      }
    });
  }

  /** The value of a field at frame position f: numbers blend, the rest step. */
  value(id, field, f) {
    const track = this.baked.tracks[id]?.[field];
    if (!track) return this.baked.init[id]?.[field];
    const i = Math.min(track.length - 1, Math.floor(f));
    const v = track[i];
    if (typeof v !== 'number') return v;
    const j = Math.min(track.length - 1, i + 1);
    return v + (track[j] - v) * (f - i);
  }

  frameAt(t) { return Math.max(0, Math.min(this.baked.frames - 1, t * this.fps)); }

  update(t) {
    const f = this.frameAt(t);
    this.t = t;
    this.nodes.forEach((n) => {
      const h = this.holders.get(n.id);
      const v = (field, d) => { const x = this.value(n.id, field, f); return x === undefined ? d : x; };
      h.position.set(v('x', 0), v('y', 0), v('z', 0));
      h.rotation.set(v('rx', 0), v('ry', 0), v('rz', 0));
      h.scale.set(v('sx', 1), v('sy', 1), v('sz', 1));
      h.visible = v('visible', true);
      if (n.kind === 'shape' || n.kind === 'prop') {
        const color = v('color', null);
        const glow = v('glow', 0);
        const opacity = v('opacity', 1);
        for (const m of h.userData.mats) {
          if (color && n.kind === 'shape') m.color.set(color);
          if (glow > 0) { m.emissive.set(color || m.color); m.emissiveIntensity = glow; } else if (m.emissiveIntensity > 0 && m.userData.glowed) m.emissiveIntensity = 0;
          m.userData.glowed = glow > 0;
          const transparent = opacity < 0.999;
          if (m.transparent !== transparent) { m.transparent = transparent; m.needsUpdate = true; }
          m.opacity = opacity;
        }
      }
      if (n.kind === 'actor') this.poseActor(n, this.actors.get(n.id), f, t);
    });
  }

  poseActor(n, actor, f, t) {
    const expr = this.value(n.id, 'expr', f) || 'neutral';
    const arm = this.value(n.id, 'arm', f) || null;
    const mode = this.value(n.id, 'mode', f) || 'stand';
    // how long the current gesture has been up, to ease the arm in
    const armTrack = this.baked.tracks[n.id]?.arm;
    let since = 0;
    if (armTrack) {
      let i = Math.floor(f);
      while (i > 0 && armTrack[i - 1] === armTrack[i]) i -= 1;
      since = i / this.fps;
    }
    const walking = mode === 'stroll';
    actor.draw({
      expr, arm, mode: walking ? 'stroll' : mode, phase: walking ? t * 1.1 : 0, blink: blinking(t, actor.seed),
      armK: arm ? smooth(clamp01((t - since) / ARM_SECONDS)) : 1,
    });
  }

  camera(t) {
    const f = this.frameAt(t);
    const c = {};
    Object.keys(this.baked.cam).forEach((k) => {
      const v = this.baked.cam[k];
      if (!Array.isArray(v)) { c[k] = v; return; }
      const i = Math.floor(f);
      const j = Math.min(v.length - 1, i + 1);
      c[k] = v[Math.min(v.length - 1, i)] + (v[j] - v[Math.min(v.length - 1, i)]) * (f - i);
    });
    const position = new THREE.Vector3(c.x, c.y, c.z);
    const target = new THREE.Vector3(c.tx, c.ty, c.tz);
    this.fadeBlockers(t, position, target.clone());
    // sit the subject above the caption strip, as the shot camera does
    target.y -= bandShift(position.distanceTo(target), 560, c.fov);
    // cards and labels turn to face the camera
    const wp = new THREE.Vector3();
    const face = (holder) => {
      holder.updateWorldMatrix(true, false);
      holder.getWorldPosition(wp);
      return Math.atan2(position.x - wp.x, position.z - wp.z);
    };
    this.actors.forEach((a, id) => {
      a.card.rotation.y = (face(this.holders.get(id)) - this.holders.get(id).rotation.y) * 0.85;
    });
    this.labels.forEach((h) => { h.children[0].rotation.y = face(h) - h.rotation.y; });
    return { position, target, roll: c.roll, fov: c.fov };
  }

  look(t) {
    const f = Math.floor(this.frameAt(t));
    const times = this.baked.times;
    let i = 0;
    for (let k = 0; k < times.length; k += 1) if (times[k][0] <= f) i = k;
    const cur = times[i][1];
    const prev = i > 0 ? times[i - 1][1] : cur;
    const k = smooth(clamp01((t - times[i][0] / this.fps) / 0.8));
    const look = lookFor(prev, cur, cur === prev ? 0 : k);
    if (this.baked.sky) {
      look.sky = this.baked.sky;
      look.fog = { ...look.fog, color: this.baked.sky[1] };
      look.key += `|${this.baked.sky.join('')}`;
    }
    this.actors.forEach((a) => a.tint(look.tint));
    if (!this.glows) {
      this.glows = [];
      this.group.traverse((o) => { if (o.material && o.material.userData && o.material.userData.glow) this.glows.push(o.material); });
    }
    const dark = clamp01((1 - (look.tint[0] + look.tint[1] + look.tint[2]) / 3) / 0.35);
    this.glows.forEach((m) => { m.emissiveIntensity = 0.18 + 1.5 * dark; });
    return look;
  }

  hud() { return { title: '', titleAlpha: 0, banner: null }; }
}
