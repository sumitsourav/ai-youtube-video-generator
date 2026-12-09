// Story characters: each is a camera-facing card in the 3D diorama. The figure
// is drawn by toon.js (Canvas2D) into a transparent texture and redrawn only
// when its pose changes. A soft blob under the feet grounds it on the floor.

import * as THREE from 'three';
import { KID, OFFICER, PARENT, Pen, bodyFront, soldier, townsfolk } from './toon.js';

export const EXPRESSIONS = [
  'neutral', 'smile', 'joy', 'biggrin', 'smug', 'sly', 'slygrin', 'wink', 'idea', 'aha', 'awe', 'determined',
  'skeptic', 'suspicious', 'confused', 'bored', 'sheepish', 'fake_smile', 'worried', 'sad', 'cry', 'shock',
  'fear', 'terror', 'angry', 'furious', 'disgust',
];
export const ARMS = ['point', 'up', 'hips', 'fold', 'shrug', 'fist', 'hug'];
export const MODES = ['stand', 'stroll', 'sit', 'fall'];

const PERSON_COATS = ['#5a8fc2', '#c25a7a', '#5aa07a', '#d9a441', '#8a6ac2', '#c0624a'];
const PERSON_SKINS = ['#fbeadf', '#ffe2c2', '#f5c9a0', '#ecd0b6', '#c99067'];

const ROLES = {
  // a blank adult: the story sets the whole look (jacket, pants, skin, hat, hair...)
  person: (v) => ({ jacket: PERSON_COATS[v % 6], pants: '#3b3f52', boots: '#4a3426', skin: PERSON_SKINS[v % 5] }),
  townsfolk: (v) => townsfolk(v),
  kid: () => ({ ...KID }),
  parent: () => ({ ...PARENT, hat: 'hair', hair: '#4a2c1a' }),
  officer: () => ({ ...OFFICER }),
  soldier: (v) => soldier(v, { rifle: false }),
};
export const ROLE_NAMES = Object.keys(ROLES);

export function outfitFor(def) {
  const make = ROLES[def.role] || ROLES.townsfolk;
  const o = make(def.variant | 0);
  if (def.hat) o.hat = def.hat === 'none' ? undefined : def.hat;
  // hats the library draws from a colour need one
  if (o.hat === 'cap' && !o.cap) o.cap = '#e2453c';
  if (o.hat === 'hair' && !o.hair) o.hair = '#4a2c1a';
  if (o.hat === 'bonnet' && !o.dress) o.dress = '#c25a7a';
  if (def.glasses) o.glasses = true;
  if (def.hair) o.hair = def.hair;
  if (def.color) o.jacket = def.color;
  if (def.skin) o.skin = def.skin;
  if (def.pants) o.pants = def.pants;
  if (def.boots) o.boots = def.boots;
  if (def.hatColor) { o.cap = def.hatColor; if (o.hat === 'bonnet') o.dress = def.hatColor; }
  if (def.hairdo) o.hairdo = def.hairdo;
  if (def.beard) o.beard = def.beard;
  if (def.moustache) o.moustache = def.moustache;
  if (def.build) o.build = def.build;
  return o;
}

const CARD_W = 450;
const CARD_H = 750;
export const HEIGHT = 2.3;                    // world units, head to toe
const WIDTH = HEIGHT * (600 / 1000);

let shadowTexture = null;
function blobShadow() {
  if (!shadowTexture) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(20,10,30,0.55)');
    grad.addColorStop(1, 'rgba(20,10,30,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    shadowTexture = new THREE.CanvasTexture(c);
  }
  return shadowTexture;
}

export class Actor {
  constructor(def, seed) {
    this.id = def.id;
    this.outfit = outfitFor(def);
    this.seed = seed;
    this.canvas = document.createElement('canvas');
    this.canvas.width = CARD_W;
    this.canvas.height = CARD_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, alphaTest: 0.04, depthWrite: true });
    this.card = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), this.material);
    this.card.position.y = HEIGHT / 2;
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(WIDTH * 1.5, WIDTH * 0.8),
      new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.02;
    this.group = new THREE.Group();
    this.group.add(this.shadow, this.card);
    this.signature = '';
    this.x = 0;
    this.z = 0;
  }

  /** Redraw the card if the pose differs from what is already on it. */
  draw(pose) {
    const q = (v, n) => Math.round(v * n) / n;
    const sig = [pose.expr, pose.arm || '', pose.mode, q(pose.phase || 0, 24), pose.blink ? 1 : 0, q(pose.armK ?? 1, 12), q(pose.talk || 0, 6), q(pose.look || 0, 6), q(pose.crouch || 0, 8)].join('|');
    if (sig === this.signature) return;
    this.signature = sig;
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, CARD_W, CARD_H);
    g.save();
    g.scale(CARD_W / 600, CARD_H / 1000);
    const opts = {
      seed: this.seed, expr: pose.expr, mode: pose.mode, phase: pose.phase || 0, blink: pose.blink ? 1 : 0, look: pose.look || 0,
      light: undefined, crouch: pose.crouch || 0,
    };
    if (pose.arm) { opts.arm = pose.arm; opts.armK = pose.armK ?? 1; }
    if (pose.talk) opts.talk = pose.talk;
    try {
      bodyFront(new Pen(g), this.outfit, opts);
    } catch {
      // a pose the character library can't draw falls back to a plain stance
      g.clearRect(0, 0, 600, 1000);
      bodyFront(new Pen(g), { ...this.outfit, hat: undefined }, { seed: this.seed, expr: 'neutral', mode: 'stand' });
    }
    g.restore();
    this.texture.needsUpdate = true;
  }

  /** Colour the card with the time-of-day tint so it sits in the light. */
  tint(rgb) { this.material.color.setRGB(rgb[0], rgb[1], rgb[2]); }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.card.geometry.dispose();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
  }
}

/** Blink on a slow irregular rhythm, per actor. */
export function blinking(t, seed) {
  const period = 3.1 + (seed % 5) * 0.37;
  const k = (t + seed * 0.9) % period;
  return k < 0.14;
}
