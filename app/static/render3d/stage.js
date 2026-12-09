// The stage owns the WebGL renderer, the post-processing chain, the persistent
// backdrop, the camera and the screen-space overlay. A scene never touches the
// renderer: it fills a group, animates it from its own local time, and says
// where the camera should be and what the overlay should read.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { W, H } from './theme.js';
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

    this.scene.add(new THREE.HemisphereLight(0x9bbcff, 0x0d1117, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(5, 9, 12);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6aa8ff, 1.6);
    rim.position.set(-8, 4, -8);
    this.scene.add(rim);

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

    this.hud = new Hud();
    this.attached = null;
  }

  attach(group) {
    if (this.attached) {
      this.content.remove(this.attached);
      disposeObject(this.attached);
    }
    this.attached = group;
    if (group) this.content.add(group);
  }

  /** frame: { t, camera: {position, target, fov?}, hud } */
  render(frame) {
    const cam = frame.camera;
    this.camera.position.copy(cam.position);
    this.camera.fov = cam.fov || FOV;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(cam.target);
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
  return ((H / 2 - bandCenterPx) / H) * visibleHeight;
}
