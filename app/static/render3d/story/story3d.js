// A story beat: one place, a small cast, and a list of shots. The scene holds
// no animation state of its own - every pose and camera is computed from the
// time, so frames render identically whatever order they are asked for.
//
// spec: {
//   type: 'story', place, time, cast: [{id, role, variant, hat, glasses, color, x}],
//   shots: [{ at: 0..1, size, angle, move, focus, impact, time,
//             acts: { <id>: { expr, arm, mode, to } } }]
// }

import * as THREE from 'three';
import { buildPlace } from './places.js';
import { Actor, blinking } from './actors.js';
import { cameraFor } from './shots.js';
import { lookFor } from './look.js';
import { Effect } from './effects.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => v * v * (3 - 2 * v);
const WALK_SECONDS = 2.0;
const ARM_SECONDS = 0.4;

export class StoryScene {
  constructor(spec, duration) {
    this.spec = spec;
    this.duration = Math.max(0.5, duration);
    this.group = new THREE.Group();
    this.group.add(buildPlace(spec.place));

    const cast = (spec.cast && spec.cast.length ? spec.cast : [{ id: 'a', role: 'townsfolk' }]).slice(0, 5);
    const n = cast.length;
    this.actors = cast.map((def, i) => {
      const a = new Actor(def, i + 3);
      const spread = n === 1 ? 0 : -2.5 + (5.0 * i) / (n - 1);
      a.home = typeof def.x === 'number' ? def.x : spread;
      a.z = (i % 2) * -0.9;
      a.x = a.home;
      this.group.add(a.group);
      return a;
    });
    this.byId = new Map(this.actors.map((a) => [a.id, a]));

    // shots in time order, each running until the next one starts
    const raw = (spec.shots && spec.shots.length ? spec.shots : [{ at: 0, size: 'wide' }])
      .map((s) => ({ ...s, at: clamp01(Number(s.at) || 0) }))
      .sort((a, b) => a.at - b.at);
    raw[0].at = 0;
    this.shots = raw.map((s, i) => ({
      ...s,
      start: s.at * this.duration,
      end: (i + 1 < raw.length ? raw[i + 1].at : 1) * this.duration,
    }));
    this.timeline = this.buildTimeline();

    // one effect card per shot that asks for one (an impact shot gets a burst)
    this.effects = this.shots.map((shot) => {
      const kind = shot.fx || (shot.impact ? 'burst' : null);
      if (!kind) return null;
      const fx = new Effect(kind);
      this.group.add(fx.mesh);
      return fx;
    });
  }

  /** Per-actor script: when each acts / walks, resolved once. */
  buildTimeline() {
    const tl = new Map();
    this.actors.forEach((a) => tl.set(a.id, { x: a.home, events: [{ start: 0, expr: 'neutral', arm: null, mode: 'stand', from: a.home, to: a.home }] }));
    this.shots.forEach((shot) => {
      Object.entries(shot.acts || {}).forEach(([id, act]) => {
        const line = tl.get(id);
        if (!line) return;
        const prev = line.events[line.events.length - 1];
        const lastX = prev.to;
        line.events.push({
          start: shot.start,
          expr: act.expr || prev.expr,
          arm: act.arm === undefined ? prev.arm : act.arm,
          mode: act.mode || 'stand',
          from: lastX,
          to: typeof act.to === 'number' ? act.to : lastX,
          armChanged: act.arm !== undefined && act.arm !== prev.arm,
          armAt: shot.start,
          armFrom: prev.arm,
        });
      });
    });
    return tl;
  }

  shotIndexAt(t) {
    let idx = 0;
    for (let i = 0; i < this.shots.length; i += 1) if (t >= this.shots[i].start) idx = i;
    return idx;
  }

  poseOf(actor, t) {
    const line = this.timeline.get(actor.id);
    let ev = line.events[0];
    let armSince = 0;
    for (const e of line.events) {
      if (e.start <= t) {
        ev = e;
        if (e.armChanged) armSince = e.armAt;
      }
    }
    const walking = ev.to !== ev.from;
    const k = walking ? clamp01((t - ev.start) / WALK_SECONDS) : 1;
    const moving = walking && k < 1;
    const x = ev.from + (ev.to - ev.from) * smooth(k);
    const armK = ev.arm ? smooth(clamp01((t - armSince) / ARM_SECONDS)) : 1;
    return {
      x,
      pose: {
        expr: ev.expr,
        arm: moving ? null : ev.arm,
        armK,
        mode: moving ? 'stroll' : (ev.mode === 'stroll' ? 'stand' : ev.mode),
        phase: moving ? (t - ev.start) * 1.1 : 0,
        blink: blinking(t, actor.seed),
        crouch: 0,
      },
    };
  }

  update(t) {
    this.lastT = t;
    this.actors.forEach((a) => {
      const { x, pose } = this.poseOf(a, t);
      a.x = x;
      a.group.position.set(x, 0, a.z);
      a.draw(pose);
    });
    const i = this.shotIndexAt(t);
    this.effects.forEach((fx, j) => {
      if (!fx) return;
      if (j !== i) { fx.show(null); return; }
      const subject = this.subjectFor(this.shots[j]);
      fx.show(t - this.shots[j].start, subject.x + (fx.kind === 'puff' ? 0 : 1.2), fx.kind === 'puff' ? 0.3 : 1.9, subject.z + 0.6);
    });
  }

  subjectFor(shot) {
    // a tight shot needs someone in it: the named focus, else whoever acts, else the lead
    let focus = shot.focus && this.byId.get(shot.focus);
    if (!focus && shot.size !== 'wide') {
      const acting = Object.keys(shot.acts || {}).find((id) => this.byId.has(id));
      focus = this.byId.get(acting) || this.actors[0];
    }
    if (focus) return { x: focus.x, z: focus.z };
    const xs = this.actors.map((a) => a.x);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: 0 };
  }

  camera(t) {
    const i = this.shotIndexAt(t);
    const shot = this.shots[i];
    const cam = cameraFor(shot, this.subjectFor(shot), t - shot.start, shot.end - shot.start);
    // turn each card toward the camera (around the vertical axis only)
    this.actors.forEach((a) => {
      a.card.rotation.y = Math.atan2(cam.position.x - a.x, cam.position.z - a.z) * 0.85;
    });
    this.effects.forEach((fx) => {
      if (fx) fx.mesh.rotation.y = Math.atan2(cam.position.x - fx.mesh.position.x, cam.position.z - fx.mesh.position.z);
    });
    return { position: cam.position, target: cam.target, roll: cam.roll, fov: cam.fov };
  }

  look(t) {
    const i = this.shotIndexAt(t);
    const base = this.spec.time || 'day';
    // the light eases from the previous shot's time to this one's
    let prev = base;
    for (let j = 0; j < i; j += 1) prev = this.shots[j].time || prev;
    const cur = this.shots[i].time || prev;
    const k = smooth(clamp01((t - this.shots[i].start) / 0.8));
    const look = lookFor(prev, cur, cur === prev ? 0 : k);
    this.actors.forEach((a) => a.tint(look.tint));
    // windows glow as the light goes
    if (!this.glows) {
      this.glows = [];
      this.group.traverse((o) => { if (o.material && o.material.userData && o.material.userData.glow) this.glows.push(o.material); });
    }
    const dark = clamp01((1 - (look.tint[0] + look.tint[1] + look.tint[2]) / 3) / 0.35);
    this.glows.forEach((m) => { m.emissiveIntensity = 0.18 + 1.5 * dark; });
    return look;
  }

  hud() {
    return { title: '', titleAlpha: 0, banner: null };
  }
}
