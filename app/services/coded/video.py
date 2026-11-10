# app/services/coded/video.py

"""Renders a video whose picture is drawn by code.

Frames are painted with skia and piped to ffmpeg as raw pixels; ffmpeg adds the
narration, the music bed, loudness normalization and burned-in captions through
the same audio and caption pipeline the footage renderer uses.
"""

import logging
import os
import re
import subprocess
import tempfile

import skia

from app.services.coded import draw as d
from app.services.coded.scenes import build_scene
from app.services.coded.spec import fallback_scene
from app.services.video_service import (
    AUDIO_BITRATE,
    FADE_SECONDS,
    _build_srt,
    _escape_filter_path,
    _probe_duration,
    audio_filter_parts,
)

logger = logging.getLogger("ai_video_generator")

FPS = 24

# Flat graphics with thin text need more bitrate than footage to stay crisp -
# the footage renderer's CRF 30 smears 2px lines and small monospace - but the
# content is so simple that the files are still small. "medium" because there's
# no grain to reward a slower preset, and the box has two cores.
CODED_CRF = "23"
CODED_PRESET = "medium"

# Captions go in the strip under the diagrams. The footage renderer's style
# centres them mid-frame, which would sit directly on top of the content.
CODED_CAPTION_STYLE = (
    "FontName=DejaVu Sans,Bold=1,FontSize=15,PrimaryColour=&H00FFFFFF,"
    "OutlineColour=&H00000000,BorderStyle=1,Outline=3,Shadow=0,"
    "Alignment=2,MarginV=14"
)

# Scenes appear this much ahead of the first word of their beat, so the visual
# is already there when the narrator reaches it.
LEAD_SECONDS = 0.2
MIN_SCENE_SECONDS = 2.0
FADE_IN = 0.32
FADE_OUT = 0.22

_subtitles_available = None


def has_subtitles_filter():
    global _subtitles_available
    if _subtitles_available is None:
        result = subprocess.run(["ffmpeg", "-hide_banner", "-filters"], capture_output=True, text=True)
        _subtitles_available = bool(re.search(r"\bsubtitles\b", result.stdout))
    return _subtitles_available


def beat_windows(beats, duration, word_timings=None):
    """(start, end) seconds for each beat's scene.

    With Polly's word timings the boundaries land exactly where the narrator
    starts each beat; without them they're estimated from the beats' share of
    the script's characters, the same model the captions fall back to.
    """
    counts = [sum(1 for w in b["text"].split() if re.search(r"\w", w)) for b in beats]
    total = sum(counts) or 1

    boundaries = [0.0]
    if word_timings and abs(len(word_timings) - total) <= max(4, 0.04 * total):
        running = 0
        for c in counts[:-1]:
            running += c
            boundaries.append(word_timings[min(running, len(word_timings) - 1)]["start"])
    else:
        chars = [len(b["text"]) for b in beats]
        total_chars = sum(chars) or 1
        running = 0
        for c in chars[:-1]:
            running += c
            boundaries.append(running / total_chars * duration)
    boundaries.append(duration)

    n = len(beats)
    for i in range(1, n):
        boundaries[i] -= LEAD_SECONDS
    # Keep every scene long enough to be read, whatever the timings said.
    for i in range(1, n):
        boundaries[i] = max(boundaries[i], boundaries[i - 1] + MIN_SCENE_SECONDS)
    for i in range(n - 1, 0, -1):
        boundaries[i] = min(boundaries[i], boundaries[i + 1] - MIN_SCENE_SECONDS)
    boundaries[0] = 0.0
    return list(zip(boundaries[:-1], boundaries[1:]))


def _build_scenes(beats, windows):
    scenes = []
    for beat, (start, end) in zip(beats, windows):
        spec = beat.get("scene")
        scene = None
        if spec:
            try:
                scene = build_scene(spec, end - start)
            except Exception:
                logger.exception("Scene build failed for type %s", (spec or {}).get("type"))
        if scene is None:
            scene = build_scene(fallback_scene(beat["text"], beat.get("title", "")), end - start)
        scenes.append((start, end, scene))
    return scenes


def _envelope(local, duration):
    return d.clamp01(local / FADE_IN) * d.clamp01((duration - local) / FADE_OUT)


def render_coded_video(beats, audio_file, script_text, output_path, progress_callback=None,
                       word_timings=None, music_path=None):
    audio_duration = _probe_duration(audio_file)
    windows = beat_windows(beats, audio_duration, word_timings)
    scenes = _build_scenes(beats, windows)
    total_frames = int(round(audio_duration * FPS))

    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "bgra", "-s", f"{d.W}x{d.H}", "-r", str(FPS), "-i", "pipe:0",
        "-i", audio_file,
    ]
    music_idx = None
    if music_path:
        music_idx = 2
        cmd += ["-stream_loop", "-1", "-t", f"{audio_duration:.3f}", "-i", music_path]

    srt_file = tempfile.NamedTemporaryFile(mode="w", suffix=".srt", delete=False, encoding="utf-8")
    try:
        srt_file.write(_build_srt(script_text, audio_duration, None, word_timings))
        srt_file.close()

        fade_out_start = max(0.0, audio_duration - FADE_SECONDS)
        video = f"[0:v]format=yuv420p,fade=t=in:st=0:d={FADE_SECONDS},fade=t=out:st={fade_out_start:.3f}:d={FADE_SECONDS}"
        if has_subtitles_filter():
            video += (
                f",subtitles=filename={_escape_filter_path(srt_file.name)}:"
                f"original_size={d.W}x{d.H}:force_style='{CODED_CAPTION_STYLE}'"
            )
        else:
            logger.warning("ffmpeg has no subtitles filter; rendering without captions")
        video += "[vout]"

        filter_parts = [video] + audio_filter_parts(1, music_idx, fade_out_start)
        cmd += [
            "-filter_complex", ";".join(filter_parts),
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-crf", CODED_CRF, "-preset", CODED_PRESET, "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", AUDIO_BITRATE,
            "-shortest", "-movflags", "+faststart",
            output_path,
        ]

        # stderr goes to a file, not a pipe: ffmpeg blocks if a pipe nobody is
        # reading fills up, and this process is busy feeding it frames.
        err = tempfile.TemporaryFile()
        process = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=err)

        info = skia.ImageInfo.Make(d.W, d.H, skia.kBGRA_8888_ColorType, skia.kPremul_AlphaType)
        surface = skia.Surface.MakeRaster(info)
        canvas = surface.getCanvas()

        failed_scenes = set()
        scene_idx = 0
        last_pct = -1
        try:
            for frame in range(total_frames):
                t = frame / FPS
                while scene_idx < len(scenes) - 1 and t >= scenes[scene_idx][1]:
                    scene_idx += 1
                start, end, scene = scenes[scene_idx]
                local = t - start

                d.draw_background(canvas)
                alpha = _envelope(local, end - start)
                if scene_idx not in failed_scenes and alpha > 0:
                    try:
                        if alpha < 0.999:
                            canvas.saveLayerAlpha(skia.Rect.MakeWH(d.W, d.H), int(alpha * 255))
                            scene.draw(canvas, local)
                            canvas.restore()
                        else:
                            scene.draw(canvas, local)
                    except Exception:
                        # A drawing bug in one scene shouldn't cost the viewer
                        # the whole video; log it and carry on with the rest.
                        logger.exception("Scene %d (%s) failed while drawing", scene_idx,
                                         type(scene).__name__)
                        failed_scenes.add(scene_idx)
                        canvas.restoreToCount(1)

                process.stdin.write(surface.makeImageSnapshot().tobytes())

                pct = int(frame * 100 / max(1, total_frames))
                if progress_callback and pct != last_pct:
                    last_pct = pct
                    progress_callback(pct)
            process.stdin.close()
        except BrokenPipeError:
            pass  # ffmpeg died early; its stderr below says why

        process.wait()
        if process.returncode != 0:
            err.seek(0)
            detail = err.read().decode("utf-8", "replace").strip()[-1500:]
            raise RuntimeError(f"ffmpeg failed (exit {process.returncode}): {detail}")
        if progress_callback:
            progress_callback(100)
    finally:
        try:
            os.remove(srt_file.name)
        except OSError:
            pass

    return output_path, audio_duration
