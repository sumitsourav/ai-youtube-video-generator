// Stacked layers in 3D: slabs that drop into place one on top of another while
// the camera circles to show their thickness. Same spec and timing as the 2D
// StackScene (app/services/coded/scenes_blocks.py).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { easeOut, easeOutBack, hexOf, smooth, span } from './theme.js';
import { layerFaceCanvas, texturedPlane } from './textures.js';
import { bandShift, fitDistance } from './stage.js';
import { LAYOUT } from './hud.js';

const TAG_COLORS = {
  cached: 'green', reused: 'green', ok: 'green', fast: 'green', shared: 'green',
  new: 'amber', rebuilt: 'amber', changed: 'amber', slow: 'amber', dirty: 'amber',
  invalid: 'red', invalidated: 'red', error: 'red', stale: 'red',
  base: 'blue', 'read-only': 'blue', readonly: 'blue', immutable: 'blue',
  writable: 'pink', container: 'pink', runtime: 'pink',
};
const CYCLE = ['blue', 'purple', 'cyan', 'orange', 'pink', 'green'];

const SLAB_W = 4.8, SLAB_H = 0.95, SLAB_D = 2.5, GAP = 0.2;

export class StackScene {
  constructor(spec, duration) {
    this.title = spec.title || '';
    this.duration = Math.max(0.5, duration);
    this.layers = spec.layers.slice(0, 8).map((l, i) => ({
      ...l, accent: TAG_COLORS[(l.tag || '').toLowerCase()] || CYCLE[i % CYCLE.length],
    }));
    this.group = new THREE.Group();

    const n = this.layers.length;
    const start = 0.5, end = Math.max(1.2, this.duration - 0.6);
    const step = (end - start) / Math.max(1, n);
    this.height = n * SLAB_H + (n - 1) * GAP;

    this.layers.forEach((layer, i) => {
      layer.t0 = start + i * step;
      layer.y = -this.height / 2 + SLAB_H / 2 + i * (SLAB_H + GAP);
      const col = new THREE.Color(hexOf(layer.accent));

      const grp = new THREE.Group();
      const body = new THREE.Mesh(
        new RoundedBoxGeometry(SLAB_W, SLAB_H, SLAB_D, 6, 0.24),
        new THREE.MeshPhysicalMaterial({ color: 0x141a23, roughness: 0.3, metalness: 0.5, clearcoat: 0.6, clearcoatRoughness: 0.3, emissive: col, emissiveIntensity: 0.06 }),
      );
      const frame = new THREE.Mesh(
        new RoundedBoxGeometry(SLAB_W + 0.15, SLAB_H + 0.15, SLAB_D + 0.15, 6, 0.28),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.BackSide }),
      );
      const face = texturedPlane(layerFaceCanvas(layer.label, layer.tag, layer.accent), SLAB_W * 0.96, (SLAB_W * 0.96 * 264) / 1280);
      face.position.z = SLAB_D / 2 + 0.012;
      grp.add(body, frame, face);
      this.group.add(grp);
      layer.obj = { grp, body, frame, col };
    });

    this.baseDistance = Math.max(14, fitDistance(SLAB_W + 2.4, this.height + 1.4, 1.1));
    this.stepLength = step;
  }

  activeIndex(t) {
    let idx = -1;
    this.layers.forEach((l, i) => { if (t >= l.t0) idx = i; });
    return idx;
  }

  update(t) {
    const active = this.activeIndex(t);
    this.layers.forEach((layer, i) => {
      const o = layer.obj;
      const land = span(t, layer.t0, 0.6);
      o.grp.visible = land > 0;
      const drop = (1 - easeOutBack(land)) * 6.0;
      o.grp.position.set(0, layer.y + drop, 0);
      o.grp.rotation.y = (1 - easeOut(land)) * 0.5;
      o.grp.scale.setScalar(0.5 + 0.5 * easeOut(span(t, layer.t0, 0.3)));
      const lit = i === active ? 1 - 0.5 * smooth(span(t, layer.t0 + 0.5, this.stepLength)) : 0;
      o.body.material.emissiveIntensity = 0.06 + 0.5 * lit;
      o.frame.material.color.copy(o.col).multiplyScalar(0.9 + 2.2 * lit);
    });
  }

  camera(t) {
    const d = this.baseDistance * (1.04 - 0.06 * smooth(span(t, 0, this.duration)));
    const yaw = 0.62 + 0.45 * Math.sin(0.38 * t);
    const target = new THREE.Vector3(0, 0, 0);
    target.y -= bandShift(d, (LAYOUT.contentTop + LAYOUT.contentBottom) / 2);
    const lift = 3.4 + 0.8 * Math.sin(0.3 * t);
    return {
      position: new THREE.Vector3(Math.sin(yaw) * d, target.y + lift, Math.cos(yaw) * d),
      target,
      floorY: -this.height / 2 - 0.9,
    };
  }

  hud(t) {
    const i = this.activeIndex(t);
    const layer = i >= 0 ? this.layers[i] : null;
    return {
      title: this.title,
      titleAlpha: easeOut(span(t, 0, 0.4)),
      banner: layer && layer.note ? { text: layer.note, accent: layer.accent, alpha: easeOut(span(t, layer.t0, 0.25)) } : null,
    };
  }
}
