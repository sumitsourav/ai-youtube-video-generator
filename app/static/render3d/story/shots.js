// Camera grammar for story shots: how big the subject is (size), from where
// (angle), and how the camera moves while the shot plays (move). A shot is a
// small JSON object; this turns it into a camera pose for any time inside it.

import * as THREE from 'three';
import { bandShift } from '../stage.js';

export const SIZES = {
  wide:   { dist: 23,  aim: 1.5, lift: 2.2 },   // the whole set, everyone small
  medium: { dist: 8.8, aim: 1.3, lift: 0.5 },   // waist up, a conversation
  close:  { dist: 4.6, aim: 1.8, lift: 0.1 },   // the face
  insert: { dist: 3.2, aim: 1.0, lift: 0.1 },   // a prop or detail near the ground
};
export const ANGLES = ['eye', 'low', 'high', 'dutch'];
export const MOVES = ['hold', 'push_in', 'pull_back', 'crane_up', 'low_track', 'orbit', 'whip', 'snap_zoom'];

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => v * v * (3 - 2 * v);
const easeOut = (v) => 1 - (1 - v) ** 3;

/**
 * shot: { size, angle, move, impact }; subject: {x, z} world position to frame.
 * t: seconds into the shot, dur: shot length. Returns {position, target, roll, fov}.
 */
export function cameraFor(shot, subject, t, dur) {
  const size = SIZES[shot.size] || SIZES.medium;
  const k = clamp01(dur > 0 ? t / dur : 0);
  let dist = size.dist;
  let yaw = 0.16 * (subject.x >= 0 ? -1 : 1);        // a little off-axis reads as 3D
  let lift = size.lift;
  let aim = size.aim;
  let slide = 0;
  let fov = 36;

  switch (shot.move) {
    case 'push_in': dist *= 1 - 0.22 * smooth(k); break;
    case 'pull_back': dist *= 1 + 0.28 * smooth(k); break;
    case 'crane_up': lift += 4.2 * smooth(k); aim -= 0.5 * smooth(k); dist *= 1 + 0.1 * k; break;
    case 'low_track': slide = -1.8 + 3.6 * smooth(k); lift = Math.min(lift, 0.3); yaw += 0.05; break;
    case 'orbit': yaw += -0.55 + 1.1 * smooth(k); break;
    case 'whip': yaw += 0.9 * (1 - easeOut(clamp01(t / 0.35))); break;
    case 'snap_zoom': dist *= 1 + 0.55 * (1 - easeOut(clamp01(t / 0.3))); fov = 36 + 5 * (1 - easeOut(clamp01(t / 0.3))); break;
    default: dist *= 1 - 0.03 * k; yaw += 0.03 * Math.sin(t * 0.6);   // "hold" still creeps a hair
  }

  let roll = 0;
  switch (shot.angle) {
    case 'low': lift -= size.lift * 0.9 + 0.3; aim += 0.6; break;
    case 'high': lift += 2.2 + size.dist * 0.18; aim -= 0.3; break;
    case 'dutch': roll = 0.13; break;
    default: break;
  }

  // hit / impact: a decaying shake over the first half second
  let sx = 0; let sy = 0;
  if (shot.impact) {
    const decay = (1 - clamp01(t / 0.5)) ** 2;
    sx = Math.sin(t * 61) * 0.11 * decay;
    sy = Math.cos(t * 53) * 0.08 * decay;
  }

  const target = new THREE.Vector3(subject.x + slide + sx, aim, subject.z);
  // sit the subject in the upper-middle of the frame, clear of the captions
  target.y -= bandShift(dist, 560, fov);
  const position = new THREE.Vector3(
    subject.x + slide + Math.sin(yaw) * dist + sx,
    aim + lift + sy,
    subject.z + Math.cos(yaw) * dist,
  );
  return { position, target, roll, fov };
}
