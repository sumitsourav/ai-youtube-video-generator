// Time-of-day looks for story worlds: sky, fog, light, and the tint the
// camera-facing characters take from it. The colour script - warm day, golden
// late light, deep blue night, a candle-amber flashback, a magenta heat glow -
// is set per shot and blended, so the colour follows the temperature of the
// story instead of being fixed for the whole video.

import * as THREE from 'three';

const T = {
  day: {
    sky: ['#6fb8f5', '#bfe3fb', '#f3f9ee'], fog: ['#d9ecf5', 40, 120],
    hemi: ['#cfe4ff', '#8a9a6a', 1.0], sun: ['#fff1d6', 3.0, [8, 13, 9]], rim: ['#9ec4ff', 0.7],
    tint: [1.0, 1.0, 1.0], bloom: 0.12, grade: [1.1, 1.06, 0.26, 0.03, 0.0],
  },
  golden: {
    sky: ['#ff8a4c', '#ffc07a', '#ffe6b8'], fog: ['#ffd29c', 30, 100],
    hemi: ['#ffd2a8', '#6a5560', 0.85], sun: ['#ffb36b', 3.2, [-12, 5, 8]], rim: ['#ff7a8a', 0.9],
    tint: [1.0, 0.86, 0.72], bloom: 0.2, grade: [1.12, 1.07, 0.3, 0.03, 0.03],
  },
  night: {
    sky: ['#070b24', '#1b2160', '#3a3f86'], fog: ['#1a2050', 22, 80],
    hemi: ['#5568b8', '#14142c', 0.85], sun: ['#8fa0ff', 1.5, [5, 9, 7]], rim: ['#5a7cff', 1.1],
    tint: [0.55, 0.6, 0.95], bloom: 0.35, grade: [0.96, 1.1, 0.4, 0.04, -0.02],
  },
  amber: {
    // a flashback or a secret: candle-lit warm light with a darker edge
    sky: ['#1c1008', '#6b4018', '#c58a3c'], fog: ['#6b4318', 18, 70],
    hemi: ['#ffcf8a', '#3a2410', 0.7], sun: ['#ffae4a', 2.4, [3, 5, 9]], rim: ['#ff8a3a', 0.8],
    tint: [1.0, 0.78, 0.5], bloom: 0.3, grade: [0.95, 1.08, 0.45, 0.05, 0.04],
  },
  heat: {
    // pressure near the climax: a magenta glow on everything
    sky: ['#ff4f9a', '#ff9a6a', '#ffd08a'], fog: ['#ff9ab8', 26, 90],
    hemi: ['#ffb0d0', '#6a3050', 0.9], sun: ['#ff5ad0', 3.0, [-8, 8, 9]], rim: ['#ff9a4a', 1.0],
    tint: [1.0, 0.76, 0.92], bloom: 0.3, grade: [1.15, 1.1, 0.38, 0.04, 0.02],
  },
};

export const TIMES = Object.keys(T);

const mixColor = (a, b, k) => `#${new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString()}`;
const mixNum = (a, b, k) => a + (b - a) * k;
const mixVec = (a, b, k) => a.map((v, i) => mixNum(v, b[i], k));

/** The look for `time`, or a blend of two when a shot changes the light. */
export function lookFor(time, toTime = null, k = 0) {
  const a = T[time] || T.day;
  const b = toTime && T[toTime] ? T[toTime] : a;
  const kk = b === a ? 0 : Math.round(k * 20) / 20;
  const m = (fa, fb) => (kk === 0 ? fa : fb);
  return {
    key: `story:${time}>${toTime || time}:${kk}`,
    sky: a.sky.map((c, i) => mixColor(c, b.sky[i], kk)),
    fog: { color: mixColor(a.fog[0], b.fog[0], kk), near: mixNum(a.fog[1], b.fog[1], kk), far: mixNum(a.fog[2], b.fog[2], kk) },
    hemi: { sky: mixColor(a.hemi[0], b.hemi[0], kk), ground: mixColor(a.hemi[1], b.hemi[1], kk), i: mixNum(a.hemi[2], b.hemi[2], kk) },
    sun: { color: mixColor(a.sun[0], b.sun[0], kk), i: mixNum(a.sun[1], b.sun[1], kk), pos: mixVec(a.sun[2], b.sun[2], kk) },
    rim: { color: mixColor(a.rim[0], b.rim[0], kk), i: mixNum(a.rim[1], b.rim[1], kk) },
    tint: mixVec(a.tint, b.tint, kk),
    bloom: mixNum(a.bloom, b.bloom, kk),
    grade: (([sat, contrast, vignette, grain, warm]) => ({ sat, contrast, vignette, grain, warm }))(mixVec(a.grade, b.grade, kk)),
    env: 0.25,
    shadows: true,
    _a: m(time, toTime),
  };
}
