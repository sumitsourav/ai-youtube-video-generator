// Entry point of the in-browser renderer.
//
//   supportReport()            can this browser render a video at all?
//   renderPackage(pkg, opts)   draw + encode a package into an MP4 Blob
//   renderJob(jobId, opts)     fetch the job's package, render it, upload the MP4
//
// The server has already done the slow parts - script, narration, music, timing
// - and ships one finished audio track. This module only has to draw frames and
// mux them with that audio, which on a normal GPU is faster than real time.

import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output,
  canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { FPS, H, W, clamp01, span } from './theme.js';
import { FOV } from './stage.js';
import { loadFonts } from './draw2d.js';
import { Stage } from './stage.js';
import { buildScene } from './scenes.js';
import { PointsScene } from './cards.js';

const FADE_IN = 0.32;
const FADE_OUT = 0.22;
const TRANSITION = 0.26;      // seconds a cut takes to settle: a quick punch-in, plus a white flash when the mood changes
const OUTRO_SECONDS = 2.6;
const HOOK_SECONDS = 2.7;
// Measured at 720x1280 on a 46s render against an 8 Mbps encode of the same frames (SSIM):
//   600k 0.956 (4.0 MB) | 1.0M 0.974 (6.2 MB) | 1.4M 0.983 (8.4 MB) | 2.0M 0.989 (11.8 MB)
// 800k was chosen there for B2 egress. The output is now 1080x1920 (2.25x the
// pixels of flat, toon-shaded colour), so 1.6M keeps the same quality per pixel
// at about twice the file size (roughly 20 MB for 90 seconds).
const VIDEO_BITRATE = 1_600_000;
const AUDIO_BITRATE = 128_000;

const VIDEO_CODECS = ['avc', 'vp9', 'av1'];
const AUDIO_CODECS = ['aac', 'opus'];

export async function supportReport() {
  if (!window.isSecureContext) return { ok: false, reason: 'This needs a secure (HTTPS) connection.' };
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    return { ok: false, reason: 'This browser cannot encode video (WebCodecs is missing). Use a current Chrome, Edge or Safari.' };
  }
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) return { ok: false, reason: 'This browser or device has no WebGL 2 support.' };

  let video = null;
  for (const codec of VIDEO_CODECS) {
    // eslint-disable-next-line no-await-in-loop
    if (await canEncodeVideo(codec, { width: W, height: H, bitrate: VIDEO_BITRATE })) { video = codec; break; }
  }
  let audio = null;
  for (const codec of AUDIO_CODECS) {
    // eslint-disable-next-line no-await-in-loop
    if (await canEncodeAudio(codec, { bitrate: AUDIO_BITRATE })) { audio = codec; break; }
  }
  if (!video || !audio) return { ok: false, reason: 'This browser has no video or audio encoder it can use here.' };
  return { ok: true, video, audio };
}

/** Resolves on the next macrotask. Unlike setTimeout it isn't throttled to one
 * a second in a background tab, and unlike a bare await it lets the page
 * actually paint - without it the progress bar would sit still until the whole
 * render finished. */
const channel = new MessageChannel();
function nextTask() {
  return new Promise((resolve) => {
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
}

async function decodeAudio(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`could not load the narration audio (${res.status})`);
  const bytes = await res.arrayBuffer();
  // The context only sets the output sample rate; it never plays anything.
  const ctx = new OfflineAudioContext(2, 1, 44100);
  return ctx.decodeAudioData(bytes);
}

function sceneFor(beat, duration) {
  try {
    return buildScene(beat.scene, duration);
  } catch (err) {
    // A spec the renderer can't draw costs the viewer one beat's visual, not the video.
    console.warn('scene failed to build, using key points instead:', err);
    const sentences = beat.text.split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 3);
    return new PointsScene({ title: '', items: sentences.length ? sentences : [beat.text] }, duration);
  }
}

/** The caption for time t; with word timings, which word is being spoken and
 * how far into its pop it is. */
function captionState(cue, t) {
  const state = { text: cue.text, pop: span(t - cue.start, 0, 0.16) };
  if (cue.words && cue.words.length) {
    let active = -1;
    for (let i = 0; i < cue.words.length; i += 1) if (cue.words[i].s <= t + 0.03) active = i;
    state.words = cue.words.map((w) => w.w);
    state.active = active;
    state.wordPop = active >= 0 ? span(t - cue.words[active].s, 0, 0.14) : 0;
  }
  return state;
}

/** The time-of-day a beat opens in, to tell when a cut also changes the mood. */
function moodOf(beat) {
  const s = beat.scene || {};
  if (s.type === 'program') return (s.baked && s.baked.times && s.baked.times[0] && s.baked.times[0][1]) || 'day';
  return s.time || 'day';
}

function cueAt(cues, t) {
  let lo = 0, hi = cues.length - 1, found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) { found = cues[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return found && t < found.end ? found : null;
}

/**
 * Draw and encode a package. opts: { canvas, onProgress(pct, info), signal,
 * fontBase, bitrate }. Resolves { blob, stats }.
 */
export async function renderPackage(pkg, opts = {}) {
  const { onProgress, signal, fontBase = '/static/render3d/fonts', bitrate = VIDEO_BITRATE } = opts;
  const support = await supportReport();
  if (!support.ok) throw new Error(support.reason);

  await loadFonts(fontBase);
  const canvas = opts.canvas || document.createElement('canvas');
  const stage = new Stage(canvas);
  const started = performance.now();
  let output = null;

  try {
    const audioBuffer = await decodeAudio(pkg.audio_url);
    signal?.throwIfAborted();

    output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new CanvasSource(canvas, { codec: support.video, bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: pkg.fps || FPS });
    const audio = new AudioBufferSource({ codec: support.audio, bitrate: AUDIO_BITRATE });
    output.addAudioTrack(audio);
    await output.start();
    await audio.add(audioBuffer);

    const fps = pkg.fps || FPS;
    const total = Math.round(pkg.duration * fps);
    const beats = pkg.beats;
    let current = -1;
    let scene = null;

    for (let frame = 0; frame < total; frame += 1) {
      signal?.throwIfAborted();
      const t = frame / fps;

      let idx = beats.findIndex((b) => t >= b.start && t < b.end);
      if (idx === -1) idx = t < beats[0].start ? 0 : beats.length - 1;
      if (idx !== current) {
        const b = beats[idx];
        scene = sceneFor(b, b.end - b.start);
        stage.attach(scene.group);
        current = idx;
      }

      const b = beats[idx];
      const local = t - b.start;
      const length = b.end - b.start;
      const envelope = clamp01(local / FADE_IN) * clamp01((length - local) / FADE_OUT);

      scene.update(local);
      const hud = scene.hud(local);
      const cue = cueAt(pkg.captions, t);
      const camera = scene.camera(local);

      // Cuts: a short punch-in that settles, plus a white flash when the mood of
      // the story changes. No dips to black, which lose viewers.
      const sinceCut = idx > 0 ? local : 99;
      if (sinceCut < TRANSITION) {
        const k = 1 - sinceCut / TRANSITION;
        camera.fov = (camera.fov || FOV) * (1 - 0.13 * k * k);
      }
      const flash = idx > 0 && moodOf(beats[idx]) !== moodOf(beats[idx - 1]) ? Math.max(0, 0.55 * (1 - sinceCut / 0.16)) : 0;

      stage.render({
        t,
        look: scene.look ? scene.look(local) : null,
        camera,
        hud: {
          ...hud,
          titleAlpha: (hud.titleAlpha ?? 1) * envelope,
          veil: 0,
          caption: cue ? captionState(cue, t) : null,
          hook: pkg.hook && t < HOOK_SECONDS ? { text: pkg.hook, t } : null,
          progress: t / pkg.duration,
          outro: pkg.outro && pkg.duration > 12 && t > pkg.duration - OUTRO_SECONDS
            ? { cta: pkg.outro.cta, ask: pkg.outro.ask, a: span(t, pkg.duration - OUTRO_SECONDS, 0.35) }
            : null,
          flash,
        },
      });

      await video.add(t, 1 / fps);

      if (frame % 6 === 0) {
        onProgress?.(Math.min(99, Math.floor((frame * 100) / total)), { frame, total });
        await nextTask();
      }
    }

    video.close();
    audio.close();
    await output.finalize();
    const buffer = output.target.buffer;
    onProgress?.(100, { frame: total, total });

    const ms = performance.now() - started;
    return {
      blob: new Blob([buffer], { type: 'video/mp4' }),
      stats: { frames: total, ms, fps: total / (ms / 1000), codec: support.video, audioCodec: support.audio, bytes: buffer.byteLength, gpu: stage.gpuName() },
    };
  } catch (err) {
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {});
    throw err;
  } finally {
    stage.dispose();
  }
}

async function jsonOrThrow(res, what) {
  if (res.ok) return res.json();
  const body = await res.json().catch(() => ({}));
  throw new Error(body.detail || `${what} failed (${res.status})`);
}

/** Render a waiting job end to end. opts: { onProgress, signal, canvas }. */
export async function renderJob(jobId, opts = {}) {
  const pkg = await jsonOrThrow(await fetch(`/jobs/${jobId}/package`), 'loading the render package');

  // Tell the server how far along we are, so History shows it too - but not on
  // every frame.
  let lastSent = -10, lastAt = 0;
  const report = (pct) => {
    const now = performance.now();
    if (pct - lastSent < 5 && pct < 100) return;
    if (now - lastAt < 1500 && pct < 100) return;
    lastSent = pct; lastAt = now;
    fetch(`/jobs/${jobId}/render-progress`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pct }),
    }).catch(() => {});
  };

  const { blob, stats } = await renderPackage(pkg, {
    ...opts,
    onProgress: (pct, info) => { report(pct); opts.onProgress?.(pct, info); },
  });

  const res = await fetch(`/jobs/${jobId}/video`, { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: blob });
  const job = await jsonOrThrow(res, 'uploading the video');
  return { job, stats };
}
