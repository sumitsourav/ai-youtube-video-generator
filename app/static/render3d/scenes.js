// Scene registry: spec.type -> scene class. Every scene exposes the same small
// interface, so the timeline never needs to know which one it is driving:
//   group          THREE.Group holding everything the scene draws
//   update(t)      pose the objects for local time t (seconds into the scene)
//   camera(t)      { position, target, floorY? } for that time
//   hud(t)         { title, titleAlpha, banner } for the overlay

import { FlowScene } from './flow3d.js';
import { StackScene } from './stack3d.js';
import { CodeScene, TerminalScene } from './panels.js';
import { StoryScene } from './story/story3d.js';
import { CompareScene, PointsScene, TitleScene } from './cards.js';

const REGISTRY = {
  flow: FlowScene,
  stack: StackScene,
  terminal: TerminalScene,
  code: CodeScene,
  compare: CompareScene,
  points: PointsScene,
  title: TitleScene,
  story: StoryScene,
};

export function buildScene(spec, duration) {
  const Scene = REGISTRY[spec.type];
  if (!Scene) throw new Error(`unknown scene type: ${spec.type}`);
  return new Scene(spec, duration);
}
