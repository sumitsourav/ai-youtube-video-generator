// The persistent backdrop behind every scene: a gradient, a perspective grid
// floor and slowly drifting particles. Scenes change; this stays, which is what
// makes a cut between two of them read as the same place rather than a
// slideshow of unrelated pictures.
//
// Everything here is a pure function of time (the particles are positioned in
// the vertex shader from a uniform), so a frame can be drawn at any timestamp.

import * as THREE from 'three';
import { H } from './theme.js';

const GRID_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const GRID_FRAG = /* glsl */ `
  varying vec3 vWorld;
  uniform vec3 uColor;
  uniform float uOpacity;
  float lines(vec2 p, float cell) {
    vec2 g = p / cell;
    vec2 d = abs(fract(g - 0.5) - 0.5) / fwidth(g);
    return 1.0 - min(min(d.x, d.y), 1.0);
  }
  void main() {
    float minor = lines(vWorld.xz, 1.0);
    float major = lines(vWorld.xz, 5.0);
    float dist = length(vWorld.xz - cameraPosition.xz);
    float fade = 1.0 - smoothstep(8.0, 60.0, dist);
    float a = (minor * 0.45 + major * 0.55) * fade * uOpacity;
    gl_FragColor = vec4(uColor, a);
  }
`;

const DUST_VERT = /* glsl */ `
  attribute vec4 aSeed;      // xyz: home position, w: phase
  attribute vec3 aTint;
  uniform float uTime;
  uniform float uScale;
  varying vec3 vTint;
  varying float vTwinkle;
  void main() {
    vec3 p = position;
    // rise slowly and wrap, with a small sideways sway
    p.y = mod(p.y + uTime * (0.18 + aSeed.w * 0.22) + 14.0, 28.0) - 14.0;
    p.x += sin(uTime * 0.35 + aSeed.w * 6.28) * 0.5;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uScale * (0.55 + aSeed.w * 0.9) / max(0.1, -mv.z);
    vTint = aTint;
    vTwinkle = 0.55 + 0.45 * sin(uTime * 1.3 + aSeed.w * 12.0);
  }
`;

const DUST_FRAG = /* glsl */ `
  varying vec3 vTint;
  varying float vTwinkle;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, d);
    gl_FragColor = vec4(vTint, a * a * 0.55 * vTwinkle);
  }
`;

function gradientTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#142033');
  grad.addColorStop(0.45, '#0e141d');
  grad.addColorStop(1, '#090c12');
  g.fillStyle = grad; g.fillRect(0, 0, 8, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Environment {
  constructor(scene, { floorY = -8 } = {}) {
    scene.background = gradientTexture();

    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(220, 220),
      new THREE.ShaderMaterial({
        vertexShader: GRID_VERT,
        fragmentShader: GRID_FRAG,
        uniforms: { uColor: { value: new THREE.Color(0x3b6fb8) }, uOpacity: { value: 0.5 } },
        transparent: true,
        depthWrite: false,
        extensions: { derivatives: true },
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = floorY;
    this.floor.renderOrder = -10;
    scene.add(this.floor);

    // Deterministic pseudo-random, so the same frame is the same on every run.
    let seed = 1337;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const N = 240;
    const pos = new Float32Array(N * 3), seeds = new Float32Array(N * 4), tint = new Float32Array(N * 3);
    const palette = [new THREE.Color(0x58a6ff), new THREE.Color(0x39d3d7), new THREE.Color(0xbc8cff), new THREE.Color(0xffffff)];
    for (let i = 0; i < N; i += 1) {
      pos.set([(rnd() - 0.5) * 30, (rnd() - 0.5) * 28, -12 + rnd() * 20], i * 3);
      seeds.set([0, 0, 0, rnd()], i * 4);
      const c = palette[Math.floor(rnd() * palette.length)];
      tint.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
    this.dust = new THREE.Points(geo, new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms: { uTime: { value: 0 }, uScale: { value: H * 0.5 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    this.dust.frustumCulled = false;
    this.dust.renderOrder = -5;
    scene.add(this.dust);
  }

  /** Keep the floor just under the content and the dust centred on it. */
  frame(centerY, floorY) {
    this.floor.position.y = floorY;
    this.dust.position.y = centerY;
  }

  update(t) {
    this.dust.material.uniforms.uTime.value = t;
  }
}
