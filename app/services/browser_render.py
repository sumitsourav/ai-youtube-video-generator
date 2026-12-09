# app/services/browser_render.py

"""The server's half of the styles that are rendered in the visitor's browser.

For these styles the server never draws a frame. It writes the script, speaks
it, picks a music bed, and then hands the browser a *package*: the scene specs,
when each one is on screen, the caption cues, and one finished audio track
(narration + music, loudness-normalized). The browser draws the 3D scenes with
three.js, encodes the MP4 with WebCodecs, and uploads it back.

That split is the whole point: a 90-second video costs the server about two
seconds of ffmpeg instead of the 5-11 minutes software WebGL would take on a
two-core box, and the user's GPU does the work for free.
"""

import json
import logging
import os
import re
import subprocess
import time

from app.config import AUDIO_DIR, OUTPUT_DIR
from app.services.coded.spec import fallback_scene
from app.services.coded.timing import beat_windows
from app.services.video_service import FADE_SECONDS, _probe_duration, audio_filter_parts, caption_cues

logger = logging.getLogger("ai_video_generator")

PACKAGE_DIR = os.path.join(OUTPUT_DIR, "packages")
PACKAGE_VERSION = 1

# Must match the browser renderer's canvas; the package states them so the two
# can't silently drift apart.
FRAME_WIDTH = 1080
FRAME_HEIGHT = 1920
FRAME_RATE = 30

# The browser draws its own captions, in a bigger face than the ffmpeg
# renderers, so a cue can carry a few more characters.
BROWSER_CAPTION_CHARS = 22

MAX_UPLOAD_BYTES = 250 * 1024 * 1024
MAX_VIDEO_SECONDS = 12 * 60
_VIDEO_CODECS = {"h264", "hevc", "vp9", "av1"}


def audio_path(job_id):
    return os.path.join(AUDIO_DIR, f"{job_id}.m4a")


def package_path(job_id):
    return os.path.join(PACKAGE_DIR, f"{job_id}.json")


def build_mixed_audio(narration_path, music_path, out_path, sfx_path=None):
    """One finished track for the browser to mux, so it never has to mix or
    master audio itself: narration, the optional music bed, and loudness
    normalization, through the exact chain the ffmpeg renderers use. Returns
    its duration in seconds."""
    duration = _probe_duration(narration_path)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", narration_path]
    music_idx = None
    if music_path:
        music_idx = 1
        cmd += ["-stream_loop", "-1", "-t", f"{duration:.3f}", "-i", music_path]

    sfx_idx = None
    if sfx_path:
        sfx_idx = 2 if music_idx is not None else 1
        cmd += ["-i", sfx_path]

    graph = ";".join(audio_filter_parts(0, music_idx, max(0.0, duration - FADE_SECONDS), sfx_idx))
    # loudnorm works at 192kHz internally and would hand AAC a rate it can't
    # encode, so the output rate is pinned.
    cmd += ["-filter_complex", graph, "-map", "[aout]", "-ar", "44100", "-ac", "2",
            "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out_path]

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"audio mix failed: {result.stderr.strip()[-600:]}")
    return _probe_duration(out_path)


def _bake_program_scene(scene, seconds):
    """A model-written scene program, run now that the beat's real length is
    known. If it no longer runs (it was checked against an estimate), the beat
    keeps the directed story scene it was written alongside."""
    from app.services.program.bake import ProgramError, bake_checked

    try:
        return {"type": "program", "baked": bake_checked(scene["code"], seconds), "fallback": scene.get("fallback"), "title": ""}
    except ProgramError as err:
        logger.warning("Scene program failed at its real length (%s); using its story scene", err)
    fallback = scene.get("fallback")
    return fallback if fallback else fallback_scene("", "")


def _cue_out(c):
    out = {"start": round(c["start"], 3), "end": round(c["end"], 3), "text": c["text"]}
    if c.get("words"):
        out["words"] = [{"w": w["w"], "s": round(w["s"], 3)} for w in c["words"]]
    return out


def _hook_text(beats):
    """The big text shown as the video opens: the writer's HOOK line, or failing
    that the first few words of the first sentence."""
    if not beats:
        return ""
    hook = (beats[0].get("hook") or "").strip()
    if hook:
        return hook
    sentence = re.split(r"(?<=[.!?])\s+", beats[0]["text"].strip())[0]
    if len(sentence.split()) <= 9:
        return sentence
    clause = sentence.split(",")[0]
    if 2 <= len(clause.split()) <= 9:
        return clause.rstrip(".:;")
    return " ".join(sentence.split()[:6]) + "..."


def build_package(job_id, beats, duration, word_timings=None):
    """Everything the browser needs to draw the video, as plain JSON.

    A beat whose scene couldn't be used gets the same key-points fallback the
    server renderer would have shown, so the browser only ever sees valid
    specs and never has to decide what to do about a bad one."""
    windows = beat_windows(beats, duration, word_timings)
    script = " ".join(b["text"] for b in beats)

    out_beats = []
    for beat, (start, end) in zip(beats, windows):
        scene = beat.get("scene") or fallback_scene(beat["text"], beat.get("title", ""))
        if scene.get("type") == "program":
            scene = _bake_program_scene(scene, end - start)
        out_beats.append({"text": beat["text"], "scene": scene,
                          "start": round(start, 3), "end": round(end, 3)})

    cues = caption_cues(script, duration, None, word_timings, max_chars=BROWSER_CAPTION_CHARS)
    return {
        "hook": _hook_text(beats),
        "outro": {"cta": "Follow for more", "ask": (beats[-1].get("ask") or "") if beats else ""},
        "version": PACKAGE_VERSION,
        "width": FRAME_WIDTH,
        "height": FRAME_HEIGHT,
        "fps": FRAME_RATE,
        "duration": round(duration, 3),
        "audio_url": f"/jobs/{job_id}/audio",
        "beats": out_beats,
        "captions": [_cue_out(c) for c in cues],
    }


def prepare(job_id, beats, narration_path, music_path, word_timings):
    """Build and store the package and the mixed audio for a job."""
    os.makedirs(PACKAGE_DIR, exist_ok=True)
    os.makedirs(os.path.dirname(audio_path(job_id)), exist_ok=True)
    # The package (and its timeline) comes first, so the sound effects can be
    # placed on its cuts and impacts before the final mix.
    duration = _probe_duration(narration_path)
    package = build_package(job_id, beats, duration, word_timings)
    sfx_path = None
    try:
        from app.services import sfx

        sfx_path = sfx.render_track(sfx.events_for(package["beats"]), duration, audio_path(job_id) + ".sfx.wav", beds=sfx.beds_for(package["beats"]))
    except Exception:
        logger.exception("Sound effects failed; mixing without them")
    try:
        build_mixed_audio(narration_path, music_path, audio_path(job_id), sfx_path)
    finally:
        if sfx_path and os.path.exists(sfx_path):
            os.remove(sfx_path)

    # word_timings stay server-side: the client has no use for them (it gets
    # finished caption cues), but the server-render fallback does.
    stored = {"package": package, "word_timings": word_timings or []}
    tmp = package_path(job_id) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(stored, f)
    os.replace(tmp, package_path(job_id))
    return package


def load_stored(job_id):
    try:
        with open(package_path(job_id), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def discard(job_id):
    for path in (audio_path(job_id), package_path(job_id)):
        try:
            os.remove(path)
        except OSError:
            pass


def validate_upload(path, expected_duration):
    """Check an uploaded file is really a video before it's served to anyone.

    The browser is the one producing this file, so it is untrusted input: the
    type and length are taken from ffprobe's reading of the bytes, never from
    the filename, content-type header or anything the client claims."""
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
            capture_output=True, text=True, timeout=30,
        )
        info = json.loads(result.stdout or "{}")
    except (subprocess.TimeoutExpired, ValueError):
        raise ValueError("the uploaded file could not be read as a video")
    if result.returncode != 0 or not info.get("streams"):
        raise ValueError("the uploaded file could not be read as a video")

    if "mp4" not in info.get("format", {}).get("format_name", ""):
        raise ValueError("the uploaded file is not an MP4")

    video = next((s for s in info["streams"] if s.get("codec_type") == "video"), None)
    audio = next((s for s in info["streams"] if s.get("codec_type") == "audio"), None)
    if not video or video.get("codec_name") not in _VIDEO_CODECS:
        raise ValueError("the uploaded MP4 has no usable video track")
    if not audio:
        raise ValueError("the uploaded MP4 has no audio track")

    width, height = int(video.get("width", 0)), int(video.get("height", 0))
    if not (240 <= width <= 4096 and 240 <= height <= 4096):
        raise ValueError(f"unexpected video size {width}x{height}")

    try:
        duration = float(info["format"]["duration"])
    except (KeyError, ValueError):
        raise ValueError("the uploaded video has no readable duration")
    if duration < 1 or duration > MAX_VIDEO_SECONDS:
        raise ValueError(f"unexpected video length {duration:.0f}s")
    # The browser renders exactly the audio it was given, so a video far off
    # that length means a render that died partway or the wrong file.
    if expected_duration and abs(duration - expected_duration) > max(3.0, 0.1 * expected_duration):
        raise ValueError(
            f"video is {duration:.0f}s but the narration is {expected_duration:.0f}s - "
            "the render looks incomplete"
        )
    return {"duration": duration, "width": width, "height": height,
            "video_codec": video["codec_name"], "audio_codec": audio.get("codec_name")}


# A render nobody finishes - the tab was closed and never reopened - would
# otherwise keep its package and audio on disk forever. Each is a couple of MB;
# the disk was previously filled by exactly this kind of leak.
EXPIRE_AFTER_SECONDS = 3 * 24 * 3600
_UPLOAD_ORPHAN_SECONDS = 3600


def expired_job_ids(max_age_seconds=EXPIRE_AFTER_SECONDS):
    """Job ids whose render package is older than the limit."""
    cutoff = time.time() - max_age_seconds
    ids = []
    try:
        names = os.listdir(PACKAGE_DIR)
    except OSError:
        return ids
    for name in names:
        if not name.endswith(".json"):
            continue
        try:
            if os.path.getmtime(os.path.join(PACKAGE_DIR, name)) < cutoff:
                ids.append(name[: -len(".json")])
        except OSError:
            continue
    return ids


def sweep_orphan_uploads(video_dir, max_age_seconds=_UPLOAD_ORPHAN_SECONDS):
    """Remove half-written uploads left behind if the process died mid-request."""
    cutoff = time.time() - max_age_seconds
    removed = 0
    try:
        names = os.listdir(video_dir)
    except OSError:
        return 0
    for name in names:
        path = os.path.join(video_dir, name)
        if name.endswith(".upload") and os.path.getmtime(path) < cutoff:
            try:
                os.remove(path)
                removed += 1
            except OSError:
                pass
    return removed
