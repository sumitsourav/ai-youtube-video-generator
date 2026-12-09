// The stage owns the WebGL renderer, the post-processing chain, the persistent
// backdrop, the camera and the screen-space overlay. A scene never touches the
// renderer: it fills a group, animates it from its own local time, and says
// where the camera should be and what the overlay should read.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { W, H, LH } from './theme.js';
import { Environment } from './env.js';
import { Hud } from './hud.js';
import { disposeObject } from './textures.js';

export const FOV = 36;

// Share of the frame's height the 3D content may use: between the title and the
// note banner (see LAYOUT in hud.js).
export const BAND_FRACTION = 0.58;

export class Stage {
  constructor(canvas, { bloom = true } = {}) {
    this.canvas = canvas;
    canvas.width = W;
    canvas.height = H;

    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, W / H, 0.1, 240);

    // Soft reflections on the glassy node bodies. Generated once.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x9bbcff, 0x0d1117, 0.7);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(5, 9, 12);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6aa8ff, 1.6);
    rim.position.set(-8, 4, -8);
    this.scene.add(rim);
    this.lights = { hemi, key, rim };

    // Shadows are only switched on by looks that ask for them (the story
    // worlds); the tech scenes stay shadowless.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 80;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;

    this.env = new Environment(this.scene);
    this.content = new THREE.Group();
    this.scene.add(this.content);

    // HalfFloat so values above 1.0 survive to the bloom pass: only things made
    // deliberately brighter than white (packets, active frames) glow.
    const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(1);
    this.composer.setSize(W, H);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    if (bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.62, 0.5, 1.0);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(new OutputPass());
    // Last, on the tone-mapped picture: a gentle grade, vignette and film grain.
    // Grain is seeded by the frame number, so a render is repeatable.
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.grade);

    this.hud = new Hud();
    this.attached = null;
    this.techBackground = this.scene.background;
    this.lookKey = 'tech';
    this.skyCache = new Map();
  }

  /** Restyle the stage for a scene: sky, fog, lights, shadows, bloom and
   * whether the neon backdrop is shown. `look` null/undefined = the default
   * tech look. Applied only when the look's key changes, so a scene can hand
   * back its look every frame for free. */
  applyLook(look) {
    const key = look ? look.key : 'tech';
    if (key === this.lookKey) return;
    this.lookKey = key;
    const { hemi, key: sun, rim } = this.lights;

    const g = (look && look.grade) || null;
    const u = this.grade.uniforms;
    u.sat.value = g ? g.sat : 1; u.contrast.value = g ? g.contrast : 1;
    u.vignette.value = g ? g.vignette : 0; u.grain.value = g ? g.grain : 0;
    u.warm.value = g ? g.warm : 0;

    if (!look) {
      this.scene.background = this.techBackground;
      this.scene.fog = null;
      hemi.color.set(0x9bbcff); hemi.groundColor.set(0x0d1117); hemi.intensity = 0.7;
      sun.color.set(0xffffff); sun.intensity = 2.4; sun.position.set(5, 9, 12); sun.castShadow = false;
      rim.color.set(0x6aa8ff); rim.intensity = 1.6;
      this.env.floor.visible = true; this.env.dust.visible = true;
      if (this.bloom) { this.bloom.strength = 0.62; this.bloom.threshold = 1.0; }
      this.scene.environmentIntensity = 0.55;
      return;
    }

    this.env.floor.visible = false;
    this.env.dust.visible = false;
    this.scene.background = this.skyTexture(look.sky);
    this.scene.fog = look.fog ? new THREE.Fog(look.fog.color, look.fog.near, look.fog.far) : null;
    hemi.color.set(look.hemi.sky); hemi.groundColor.set(look.hemi.ground); hemi.intensity = look.hemi.i;
    sun.color.set(look.sun.color); sun.intensity = look.sun.i; sun.position.set(...look.sun.pos);
    sun.castShadow = look.shadows !== false;
    rim.color.set(look.rim.color); rim.intensity = look.rim.i;
    if (this.bloom) { this.bloom.strength = look.bloom ?? 0.2; this.bloom.threshold = 1.0; }
    this.scene.environmentIntensity = look.env ?? 0.25;
  }

  skyTexture(stops) {
    const id = stops.join('|');
    if (!this.skyCache.has(id)) {
      const c = document.createElement('canvas');
      c.width = 8; c.height = 512;
      const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 0, 512);
      stops.forEach((col, i) => grad.addColorStop(i / (stops.length - 1), col));
      g.fillStyle = grad; g.fillRect(0, 0, 8, 512);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      this.skyCache.set(id, t);
    }
    return this.skyCache.get(id);
  }

  attach(group) {
    if (this.attached) {
      this.content.remove(this.attached);
      disposeObject(this.attached);
    }
    this.attached = group;
    if (group) this.content.add(group);
  }

  /** frame: { t, camera: {position, target, fov?, roll?}, hud, look? } */
  render(frame) {
    this.applyLook(frame.look);
    this.grade.uniforms.seed.value = Math.floor((frame.t || 0) * 30) % 997;
    const cam = frame.camera;
    this.camera.position.copy(cam.position);
    this.camera.fov = cam.fov || FOV;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(cam.target);
    if (cam.roll) this.camera.rotateZ(cam.roll);
    if (cam.floorY !== undefined) this.env.frame(cam.target.y, cam.floorY);
    this.env.update(frame.t);

    this.composer.render();

    this.hud.update(frame.hud);
    const r = this.renderer;
    r.autoClear = false;
    r.clearDepth();
    r.render(this.hud.scene, this.hud.camera);
    r.autoClear = true;
  }

  gpuName() {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  }

  dispose() {
    this.attach(null);
    this.composer.dispose();
    this.renderer.dispose();
  }
}

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, sat: { value: 1 }, contrast: { value: 1 }, vignette: { value: 0 },
    grain: { value: 0 }, warm: { value: 0 }, seed: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float sat, contrast, vignette, grain, warm, seed;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, sat);
      c = (c - 0.5) * contrast + 0.5;
      c *= vec3(1.0 + warm, 1.0, 1.0 - warm);
      vec2 d = vUv - 0.5; d.x *= 0.62;
      c *= 1.0 - vignette * smoothstep(0.18, 0.62, length(d));
      c += (hash(vUv * vec2(1080.0, 1920.0) + seed) - 0.5) * grain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

/** Distance at which a box `width` x `height` (world units) fits the part of
 * the frame the overlay leaves free. Portrait frames are width-limited sooner
 * than height-limited, so both are checked; the height is measured against the
 * content band, not the whole frame, or the top and bottom of a tall diagram
 * end up underneath the title and the note banner. */
export function fitDistance(width, height, margin = 1.12, fov = FOV, band = BAND_FRACTION) {
  const tan = Math.tan((fov * Math.PI) / 360);
  const byHeight = (height * margin) / (2 * tan * band);
  const byWidth = (width * margin) / (2 * tan * (W / H));
  return Math.max(byHeight, byWidth);
}

/** How far to shift the look-at point down so content centred in the 3D band
 * of the frame (not the whole frame) lands where the overlay leaves room. */
export function bandShift(distance, bandCenterPx, fov = FOV) {
  const visibleHeight = 2 * distance * Math.tan((fov * Math.PI) / 360);
  return ((LH / 2 - bandCenterPx) / LH) * visibleHeight;
}
