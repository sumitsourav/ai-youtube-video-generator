// Comic effect cards - a burst for a hit, a dust puff, dizzy stars, a shock
// ring - drawn by toon.js onto a transparent card that pops beside the
// character a shot is framing, for the first moments of that shot.

import * as THREE from 'three';
import { Pen, fxRing, fxStars } from './toon.js';

export const EFFECTS = ['burst', 'puff', 'stars', 'ring'];
const SIZE = 400;
const DURATION = { burst: 0.8, puff: 0.9, stars: 1.6, ring: 1.1 };

// where each effect's artwork sits in its own coordinates, so it can be centred
const ORIGIN = { burst: [250, 250, 1.0], puff: [150, 160, 1.0], stars: [210, 110, 1.15], ring: [300, 300, 0.55] };


const INK = '#241726';

/** A spiky comic "POW" shape: yellow, orange core, ink outline, popping then fading. */
function spikyBurst(g, t) {
  const grow = 1 - (1 - Math.min(1, t * 2.2)) ** 3;
  const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
  g.globalAlpha = Math.max(0, fade);
  const shape = (r) => {
    g.beginPath();
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * Math.PI * 2 + 0.2;
      const rr = (i % 2 ? 0.55 : 1) * r * (1 + 0.12 * Math.sin(i * 2.3));
      g.lineTo(250 + rr * Math.cos(a), 250 + rr * Math.sin(a));
    }
    g.closePath();
  };
  shape(190 * grow);
  g.fillStyle = '#ffd93a'; g.fill();
  g.lineWidth = 10; g.strokeStyle = INK; g.lineJoin = 'round'; g.stroke();
  shape(110 * grow);
  g.fillStyle = '#ff8a2a'; g.fill();
  g.globalAlpha = 1;
}

/** Cream dust clouds rolling outward along the ground. */
function dustPuff(g, t) {
  g.globalAlpha = Math.max(0, 1 - t * t);
  for (let i = 0; i < 6; i += 1) {
    const side = i % 2 ? 1 : -1;
    const d = (50 + 110 * t) * (0.6 + (i >> 1) * 0.35);
    const r = (46 + 14 * (i % 3)) * (0.7 + 0.5 * t);
    g.beginPath();
    g.ellipse(150 + side * d, 190 - 50 * t - (i >> 1) * 8, r, r * 0.8, 0, 0, Math.PI * 2);
    g.fillStyle = '#f2e6d0'; g.fill();
    g.lineWidth = 7; g.strokeStyle = INK; g.stroke();
  }
  g.globalAlpha = 1;
}

function draw(kind, g, t) {
  const [ox, oy, scale] = ORIGIN[kind];
  g.save();
  g.translate(SIZE / 2, SIZE / 2);
  g.scale(scale * 0.8, scale * 0.8);
  g.translate(-ox, -oy);
  const pen = new Pen(g);
  if (kind === 'burst') spikyBurst(g, t);
  else if (kind === 'puff') dustPuff(g, t);
  else if (kind === 'stars') fxStars(pen, t);
  else fxRing(pen, t);
  g.restore();
}

export class Effect {
  constructor(kind, size = { burst: 2.5, puff: 1.7 }[kind] || 3.2) {
    this.kind = kind;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
    this.last = -1;
  }

  /** Show the effect `age` seconds after its shot began (null = hidden). */
  show(age, x, y, z) {
    const life = DURATION[this.kind];
    if (age == null || age < 0 || age > life) { this.mesh.visible = false; return; }
    const t = age / life;
    const q = Math.round(t * 24) / 24;
    if (q !== this.last) {
      this.last = q;
      this.ctx.clearRect(0, 0, SIZE, SIZE);
      draw(this.kind, this.ctx, q);
      this.texture.needsUpdate = true;
    }
    this.mesh.visible = true;
    this.mesh.position.set(x, y, z);
  }
}
