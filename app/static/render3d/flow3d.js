// Flow scene in 3D: components as glass slabs, messages as glowing packets that
// travel along curved tubes, and a camera that drifts and leans toward the
// action. Same spec as the server's 2D FlowScene (app/services/coded/scenes.py)
// and the same step timing, so the narration lines up identically.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  KIND_COLORS, RESULT_COLORS, clamp01, easeInOut, easeOut, easeOutBack, hexOf, lerp, smooth, span,
} from './theme.js';
import { layerNodes } from './layout.js';
import { badgeSprite, nodeLabelCanvas, pillSprite, texturedPlane } from './textures.js';
import { bandShift, fitDistance } from './stage.js';
import { LAYOUT } from './hud.js';

const NODE_H = 1.75;
const NODE_D = 1.0;
const TUBE_SEGMENTS = 44;
const TUBE_RADIAL = 8;

const color = (name) => new THREE.Color(hexOf(name));

export class FlowScene {
  constructor(spec, duration) {
    this.spec = spec;
    this.duration = Math.max(0.5, duration);
    this.title = spec.title || '';
    this.nodes = spec.nodes;
    this.steps = spec.steps || [];
    this.edges = spec.edges.map(([a, b]) => [a, b]);
    this.group = new THREE.Group();

    const count = Math.max(1, this.nodes.length);
    this.intro = this.steps.length ? Math.min(2.4, 0.28 * this.duration) : Math.min(2.6, 0.55 * this.duration);
    this.nodeStagger = (this.intro * 0.55) / count;
    this.stepStart = this.intro + 0.1;
    const usable = Math.max(0.6, this.duration - this.stepStart - 0.3);
    this.stepDur = usable / Math.max(1, this.steps.length);

    this.layout();
    this.buildNodes();
    this.buildEdges();
    this.buildPacket();
    this.buildBadges();
  }

  // -- layout --------------------------------------------------------------

  layout() {
    const ids = this.nodes.map((n) => n.id);
    const { layer } = layerNodes(ids, this.edges);
    this.layer = layer;
    const rows = Math.max(...Object.values(layer)) + 1;
    this.rows = rows;
    this.byRow = Array.from({ length: rows }, (_, r) => ids.filter((id) => layer[id] === r));

    const pitch = rows <= 3 ? 3.9 : rows <= 5 ? 3.3 : 2.9;
    this.pos = {};
    this.size = {};
    for (let r = 0; r < rows; r += 1) {
      const members = this.byRow[r];
      const n = members.length;
      const w = Math.min(3.9, (10.4 - (n - 1) * 0.6) / n);
      const total = n * w + (n - 1) * 0.6;
      members.forEach((id, k) => {
        this.size[id] = { w, h: NODE_H, d: NODE_D };
        this.pos[id] = new THREE.Vector3(-total / 2 + w / 2 + k * (w + 0.6), ((rows - 1) / 2 - r) * pitch, 0.45 * Math.sin(r * 1.9 + k * 2.3));
      });
    }

    const xs = Object.values(this.pos).map((p) => p.x);
    const ys = Object.values(this.pos).map((p) => p.y);
    const maxW = Math.max(...Object.values(this.size).map((s) => s.w));
    this.bounds = {
      minX: Math.min(...xs) - maxW / 2, maxX: Math.max(...xs) + maxW / 2,
      minY: Math.min(...ys) - NODE_H / 2, maxY: Math.max(...ys) + NODE_H / 2,
    };
    this.center = new THREE.Vector3((this.bounds.minX + this.bounds.maxX) / 2, (this.bounds.minY + this.bounds.maxY) / 2, 0);
    this.baseDistance = Math.max(13, fitDistance(this.bounds.maxX - this.bounds.minX + 1.4, this.bounds.maxY - this.bounds.minY + 1.4));
  }

  // -- objects -------------------------------------------------------------

  buildNodes() {
    this.nodeObjs = {};
    this.nodes.forEach((node, idx) => {
      const { w } = this.size[node.id];
      const accent = KIND_COLORS[node.kind] || 'blue';
      const grp = new THREE.Group();

      const body = new THREE.Mesh(
        new RoundedBoxGeometry(w, NODE_H, NODE_D, 6, 0.3),
        new THREE.MeshPhysicalMaterial({
          color: 0x141a23, roughness: 0.3, metalness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.3,
          emissive: color(accent), emissiveIntensity: 0.07,
        }),
      );
      grp.add(body);

      const frame = new THREE.Mesh(
        new RoundedBoxGeometry(w + 0.16, NODE_H + 0.16, NODE_D + 0.16, 6, 0.34),
        new THREE.MeshBasicMaterial({ color: color(accent), side: THREE.BackSide }),
      );
      grp.add(frame);

      const label = texturedPlane(nodeLabelCanvas(node, 640, Math.round((640 * NODE_H) / w)), w * 0.94, NODE_H * 0.94);
      label.position.z = NODE_D / 2 + 0.012;
      grp.add(label);

      grp.position.copy(this.pos[node.id]);
      this.group.add(grp);
      this.nodeObjs[node.id] = { grp, body, frame, accent, idx };
    });
  }

  buildEdges() {
    this.edgeObjs = [];
    const seen = new Set();
    for (const [a, b] of this.edges) {
      if (!this.pos[a] || !this.pos[b] || seen.has(`${a}|${b}`)) continue;
      seen.add(`${a}|${b}`);
      const curve = this.curveFor(a, b);
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, TUBE_SEGMENTS, 0.05, TUBE_RADIAL, false),
        new THREE.MeshBasicMaterial({ color: color('muted'), transparent: true, opacity: 0.5 }),
      );
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.17, 0.42, 18),
        new THREE.MeshBasicMaterial({ color: color('muted'), transparent: true, opacity: 0.5 }),
      );
      this.orientHead(head, curve, 1);
      this.group.add(tube, head);
      this.edgeObjs.push({ a, b, curve, tube, head, order: this.edgeObjs.length });
    }
  }

  curveFor(a, b) {
    const A = this.pos[a], B = this.pos[b];
    const sa = this.size[a], sb = this.size[b];
    const la = this.layer[a], lb = this.layer[b];
    let p0, p2, ctrl;
    if (lb > la) {
      p0 = new THREE.Vector3(A.x, A.y - sa.h / 2 - 0.04, A.z);
      p2 = new THREE.Vector3(B.x, B.y + sb.h / 2 + 0.04, B.z);
      ctrl = p0.clone().add(p2).multiplyScalar(0.5);
      if (lb - la > 1 && this.obstructed(p0, p2, la, lb)) {
        ctrl.x += (ctrl.x > this.center.x ? -1 : 1) * 3.6;
        ctrl.z += 1.4;
      }
    } else if (lb === la) {
      const right = B.x > A.x;
      p0 = new THREE.Vector3(A.x + (right ? 1 : -1) * (sa.w / 2 + 0.04), A.y, A.z);
      p2 = new THREE.Vector3(B.x + (right ? -1 : 1) * (sb.w / 2 + 0.04), B.y, B.z);
      ctrl = p0.clone().add(p2).multiplyScalar(0.5);
      ctrl.z += 0.9;
    } else {
      p0 = new THREE.Vector3(A.x + sa.w / 2 + 0.04, A.y, A.z);
      p2 = new THREE.Vector3(B.x + sb.w / 2 + 0.04, B.y, B.z);
      ctrl = new THREE.Vector3(Math.max(p0.x, p2.x) + 2.6, (p0.y + p2.y) / 2, 1.6);
    }
    return new THREE.QuadraticBezierCurve3(p0, ctrl, p2);
  }

  obstructed(p0, p2, la, lb) {
    for (let r = la + 1; r < lb; r += 1) {
      for (const id of this.byRow[r] || []) {
        const p = this.pos[id], s = this.size[id];
        const frac = (p.y - p0.y) / ((p2.y - p0.y) || 1);
        const lx = p0.x + (p2.x - p0.x) * frac;
        if (lx >= p.x - s.w / 2 - 0.5 && lx <= p.x + s.w / 2 + 0.5) return true;
      }
    }
    return false;
  }

  orientHead(mesh, curve, atEnd) {
    const tip = curve.getPoint(atEnd);
    const dir = curve.getTangent(atEnd).multiplyScalar(atEnd ? 1 : -1).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    mesh.position.copy(tip).addScaledVector(dir, -0.21);
  }

  buildPacket() {
    this.packet = new THREE.Group();
    this.packetCore = new THREE.Mesh(new THREE.SphereGeometry(0.24, 28, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39d3d7).multiplyScalar(3.2) }));
    this.packet.add(this.packetCore);
    this.packetTrail = [];
    for (let i = 0; i < 6; i += 1) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.2 - i * 0.022, 16, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x39d3d7).multiplyScalar(2.2), transparent: true, opacity: 0.5 - i * 0.07 }));
      this.group.add(s);
      this.packetTrail.push(s);
    }
    this.packetLight = new THREE.PointLight(0x39d3d7, 26, 8, 2);
    this.packet.add(this.packetLight);
    this.group.add(this.packet);
    this.packet.visible = false;
    this.packetLabels = new Map();
  }

  labelSprite(str, colorName) {
    const key = `${str}|${colorName}`;
    if (!this.packetLabels.has(key)) {
      const s = pillSprite(str, colorName, { height: 36, fontSize: 24, worldHeight: 0.56 });
      s.visible = false;
      this.group.add(s);
      this.packetLabels.set(key, s);
    }
    return this.packetLabels.get(key);
  }

  buildBadges() {
    this.badges = [];
    this.steps.forEach((step, j) => {
      if (!step.send || !step.result || !this.pos[step.send[1]]) return;
      const sprite = badgeSprite(step.result);
      sprite.userData.baseW = sprite.scale.x;
      sprite.userData.baseH = sprite.scale.y;
      sprite.visible = false;
      this.group.add(sprite);
      this.badges.push({ j, step, sprite });
    });
  }

  // -- timeline ------------------------------------------------------------

  stepAt(t) {
    if (!this.steps.length || t < this.stepStart) return { i: null, local: 0 };
    const raw = (t - this.stepStart) / this.stepDur;
    const i = Math.min(this.steps.length - 1, Math.floor(raw));
    return { i, local: raw < this.steps.length ? raw - i : 1 };
  }

  arrival(j) { return this.stepStart + j * this.stepDur + 0.62 * this.stepDur; }

  nodeFlash(t) {
    const out = {};
    this.steps.forEach((step, j) => {
      const start = this.stepStart + j * this.stepDur;
      const end = start + this.stepDur;
      if (t < start || t > end + 0.45) return;
      const hl = step.highlight;
      if (hl && this.pos[hl]) {
        const s = easeOut(span(t, start, 0.25)) * (1 - span(t, end, 0.4));
        if (!out[hl] || s * 0.8 > out[hl].strength) out[hl] = { hue: step.highlight_color || 'amber', strength: s * 0.8 };
      }
      const dest = step.send && step.send[1];
      if (dest && this.pos[dest]) {
        const arrive = this.arrival(j);
        if (t >= arrive) {
          const pop = easeOut(span(t, arrive, 0.15));
          const fade = 1 - span(t, end, 0.45);
          out[dest] = { hue: RESULT_COLORS[step.result] || 'cyan', strength: pop * fade * (step.result ? 1 : 0.55) };
        }
      }
    });
    return out;
  }

  // -- per-frame -----------------------------------------------------------

  update(t) {
    const { i: stepI, local } = this.stepAt(t);
    const step = stepI === null ? null : this.steps[stepI];
    const flash = this.nodeFlash(t);

    for (const node of this.nodes) {
      const o = this.nodeObjs[node.id];
      const a = span(t, 0.12 + o.idx * this.nodeStagger, 0.45);
      const s = Math.max(0.0001, easeOutBack(a));
      o.grp.visible = a > 0;
      o.grp.scale.setScalar(s);
      o.grp.position.y = this.pos[node.id].y + (1 - easeOut(a)) * -0.6;
      o.grp.rotation.y = Math.sin(t * 0.6 + o.idx * 1.7) * 0.05;

      const f = flash[node.id];
      const k = f ? f.strength : 0;
      const hue = f ? f.hue : o.accent;
      o.body.material.emissive.copy(color(hue));
      o.body.material.emissiveIntensity = 0.07 + 0.55 * k;
      o.frame.material.color.copy(color(hue)).multiplyScalar(0.85 + 2.6 * k);
    }

    const active = step && step.send ? step.send : null;
    for (const e of this.edgeObjs) {
      const prog = easeOut(span(t, this.intro * 0.42 + e.order * 0.06, this.intro * 0.5));
      const visible = prog > 0.001;
      e.tube.visible = visible;
      e.head.visible = prog > 0.97;
      if (!visible) continue;
      e.tube.geometry.setDrawRange(0, Math.floor(prog * TUBE_SEGMENTS) * TUBE_RADIAL * 6);
      const lit = active && ((active[0] === e.a && active[1] === e.b) || (active[0] === e.b && active[1] === e.a));
      const c = lit ? new THREE.Color(0x39d3d7).multiplyScalar(2.0) : color('muted');
      e.tube.material.color.copy(c);
      e.head.material.color.copy(c);
      e.tube.material.opacity = e.head.material.opacity = lit ? 0.95 : 0.4;
      // the head must point the way the packet is travelling
      const reverse = lit && active[0] === e.b;
      this.orientHead(e.head, e.curve, reverse ? 0 : 1);
    }

    this.updatePacket(step, local);
    this.updateBadges(t);
  }

  edgePoint(a, b, u) {
    const e = this.edgeObjs.find((x) => x.a === a && x.b === b);
    if (e) return e.curve.getPoint(u);
    const r = this.edgeObjs.find((x) => x.a === b && x.b === a);
    if (r) return r.curve.getPoint(1 - u);
    return this.pos[a].clone().lerp(this.pos[b], u);
  }

  updatePacket(step, local) {
    for (const s of this.packetLabels.values()) s.visible = false;
    const show = step && step.send && local >= 0.08 && local <= 0.7 && this.pos[step.send[0]] && this.pos[step.send[1]];
    this.packet.visible = Boolean(show);
    this.packetTrail.forEach((s) => { s.visible = Boolean(show); });
    if (!show) return;

    const travel = easeInOut(span(local, 0.08, 0.54));
    const fade = local < 0.62 ? 1 : 1 - span(local, 0.62, 0.08);
    const hue = new THREE.Color(hexOf(step.color || 'cyan'));
    this.packetCore.material.color.copy(hue).multiplyScalar(3.2);
    this.packetLight.color.copy(hue);
    this.packet.scale.setScalar(Math.max(0.01, fade));

    const [a, b] = step.send;
    const here = this.edgePoint(a, b, travel);
    this.packet.position.copy(here);
    this.packetTrail.forEach((s, k) => {
      s.position.copy(this.edgePoint(a, b, Math.max(0, travel - (k + 1) * 0.035)));
      s.material.color.copy(hue).multiplyScalar(2.2);
      s.scale.setScalar(Math.max(0.01, fade));
    });

    if (step.label) {
      const sprite = this.labelSprite(step.label, step.color || 'cyan');
      sprite.visible = fade > 0.05;
      sprite.material.opacity = fade;
      const side = here.x < this.center.x ? 1 : -1;
      sprite.position.set(here.x + side * (sprite.scale.x / 2 + 0.45), here.y + 0.1, here.z + 0.8);
    }
  }

  updateBadges(t) {
    for (const b of this.badges) {
      const arrive = this.arrival(b.j);
      const end = this.stepStart + (b.j + 1) * this.stepDur;
      const on = t >= arrive && t <= end + 0.3;
      b.sprite.visible = on;
      if (!on) continue;
      const a = easeOutBack(span(t, arrive, 0.24)) * (1 - span(t, end, 0.3));
      const p = this.pos[b.step.send[1]], s = this.size[b.step.send[1]];
      b.sprite.position.set(p.x + s.w / 2 - 0.4, p.y + NODE_H / 2 + 0.55 + 0.25 * (1 - a), p.z + 0.7);
      b.sprite.scale.set(Math.max(0.001, b.sprite.userData.baseW * a), Math.max(0.001, b.sprite.userData.baseH * a), 1);
    }
  }

  // -- camera + overlay ----------------------------------------------------

  focusPoint(t) {
    const c = this.center;
    if (!this.steps.length || t < this.stepStart) return c.clone();
    const keyOf = (step) => {
      const id = (step.send && step.send[1]) || step.highlight;
      return id && this.pos[id] ? this.pos[id] : null;
    };
    const { i } = this.stepAt(t);
    const start = this.stepStart + i * this.stepDur;
    const prevStep = i > 0 ? this.steps[i - 1] : null;
    const from = (prevStep && keyOf(prevStep)) || c;
    const to = keyOf(this.steps[i]) || from;
    const eased = smooth(span(t, start, 0.5));
    const enter = smooth(span(t, this.stepStart - 0.4, 0.8));
    return c.clone().lerp(from.clone().lerp(to, eased), 0.34 * enter);
  }

  camera(t) {
    const dur = this.duration;
    const dolly = 1 - 0.07 * smooth(span(t, 0, dur)) + 0.05 * (1 - smooth(span(t, 0, 1.2)));
    const d = this.baseDistance * dolly;
    const yaw = 0.2 * Math.sin(0.55 * t + 0.3);
    const lift = 0.9 * Math.sin(0.42 * t) + 0.8;
    const target = this.focusPoint(t);
    target.y -= bandShift(d, (LAYOUT.contentTop + LAYOUT.contentBottom) / 2);
    const position = new THREE.Vector3(target.x + Math.sin(yaw) * d, target.y + lift, target.z + Math.cos(yaw) * d);
    return { position, target, floorY: this.bounds.minY - 3.4 };
  }

  hud(t) {
    const { i, local } = this.stepAt(t);
    const step = i === null ? null : this.steps[i];
    return {
      title: this.title,
      titleAlpha: easeOut(span(t, 0, 0.4)),
      banner: step && step.note
        ? { text: step.note, accent: RESULT_COLORS[step.result] || 'blue', alpha: easeOut(span(local, 0, 0.18)) }
        : null,
    };
  }
}

export { clamp01, lerp };
