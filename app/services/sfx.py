# app/services/sfx.py

"""Sound effects for the animated story videos, synthesized in code (no
sample files): a whoosh on camera cuts, a low thump on impacts, a soft pop
when a comic effect appears.

Where they go comes from the video's own timeline - the story scenes' shot
lists, and for scene programs, the camera track (a jump between two samples
is a cut) - so the sound lands on the picture rather than on a guess.
"""

import wave

import numpy as np

RATE = 44100
MIN_GAP = 0.45            # seconds between two effects, so cuts don't machine-gun
CUT_JUMP_UNITS = 2.5      # camera moved further than this in one sample = a cut


def _env(n, attack, release):
    a = max(1, int(attack * RATE))
    e = np.ones(n)
    e[:a] = np.linspace(0, 1, a)
    r = max(1, int(release * RATE))
    e[-r:] *= np.linspace(1, 0, r) ** 2
    return e


def _noise(n, seed):
    return np.random.default_rng(seed).uniform(-1, 1, n)


def _lowpass(x, cutoff):
    """One-pole low-pass; cutoff may be an array (a sweep)."""
    k = 1 - np.exp(-2 * np.pi * np.asarray(cutoff, dtype=float) / RATE)
    k = np.broadcast_to(k, x.shape)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc += k[i] * (x[i] - acc)
        y[i] = acc
    return y


def whoosh(seed=1, length=0.42):
    n = int(length * RATE)
    sweep = np.concatenate([np.linspace(300, 3200, n // 2), np.linspace(3200, 500, n - n // 2)])
    x = _lowpass(_noise(n, seed), sweep)
    x *= np.sin(np.linspace(0, np.pi, n)) ** 1.6
    return x / (np.abs(x).max() or 1)


def impact(seed=2, length=0.55):
    n = int(length * RATE)
    t = np.arange(n) / RATE
    freq = 95 * np.exp(-t * 6) + 42
    body = np.sin(2 * np.pi * np.cumsum(freq) / RATE) * np.exp(-t * 7)
    crack = _lowpass(_noise(n, seed), 1800) * np.exp(-t * 30) * 0.6
    x = (body + crack) * _env(n, 0.002, 0.08)
    return x / (np.abs(x).max() or 1)


def pop(seed=3, length=0.14):
    n = int(length * RATE)
    t = np.arange(n) / RATE
    freq = 900 * np.exp(-t * 18) + 380
    x = np.sin(2 * np.pi * np.cumsum(freq) / RATE) * np.exp(-t * 28)
    return x / (np.abs(x).max() or 1)


_SOUNDS = {"whoosh": (whoosh, 0.22), "impact": (impact, 0.55), "pop": (pop, 0.25)}


def _series(v, i):
    return v[min(i, len(v) - 1)] if isinstance(v, list) else v


def program_cuts(baked):
    """Seconds (into the beat) where a baked program's camera jumps."""
    cam = baked["cam"]
    if not all(isinstance(cam.get(k), list) for k in ("x", "y", "z")) and not any(isinstance(cam.get(k), list) for k in ("x", "y", "z")):
        return []
    cuts = []
    for i in range(1, baked["frames"]):
        d = sum((_series(cam[k], i) - _series(cam[k], i - 1)) ** 2 for k in ("x", "y", "z")) ** 0.5
        if d > CUT_JUMP_UNITS:
            cuts.append(i / baked["fps"])
    return cuts


def events_for(beats):
    """[(seconds, kind)] for a package's beats."""
    events = []
    for bi, beat in enumerate(beats):
        start, end = beat["start"], beat["end"]
        length = end - start
        scene = beat.get("scene") or {}
        if bi > 0:
            events.append((start, "whoosh"))
        if scene.get("type") == "story":
            for si, shot in enumerate(scene.get("shots") or []):
                at = start + float(shot.get("at", 0)) * length
                if si > 0:
                    events.append((at, "whoosh"))
                if shot.get("impact"):
                    events.append((at + 0.02, "impact"))
                elif shot.get("fx"):
                    events.append((at + 0.02, "pop"))
        elif scene.get("type") == "program":
            events.extend((start + c, "whoosh") for c in program_cuts(scene["baked"]) if c < length - 0.2)
    # thin out: impacts win over whooshes that crowd them
    events.sort()
    kept = []
    for t, kind in events:
        if kept and t - kept[-1][0] < MIN_GAP:
            if kind == "impact" and kept[-1][1] != "impact":
                kept[-1] = (t, kind)
            continue
        kept.append((t, kind))
    return kept


BED_LEVEL = 0.03          # RMS of an ambient bed: felt more than heard under the narration
BED_FADE = 0.5            # seconds a bed takes to fade in and out at a beat boundary


def _band_noise(n, lo, hi, seed):
    """Noise limited to lo..hi Hz, made in the frequency domain (fast, and smooth edges)."""
    spec = np.fft.rfft(_noise(n, seed))
    freqs = np.fft.rfftfreq(n, 1 / RATE)
    gain = np.clip(np.minimum((freqs - lo) / (lo * 0.4 + 1), (hi - freqs) / (hi * 0.4 + 1)), 0, 1)
    x = np.fft.irfft(spec * gain, n)
    return x / (np.abs(x).max() or 1)


def _slow(n, rate_hz, seed, depth):
    """A smooth random 1 - depth .. 1 envelope that wanders about rate_hz times a second."""
    pts = max(4, int(n / RATE * rate_hz * 2) + 2)
    knots = np.random.default_rng(seed).uniform(1 - depth, 1, pts)
    return np.interp(np.linspace(0, pts - 1, n), np.arange(pts), knots)


def bed(kind, length, seed=5):
    """A quiet ambient loop for a place: wind, water, night crickets or room tone."""
    n = int(length * RATE)
    if kind == "water":
        x = 0.7 * _band_noise(n, 600, 3500, seed) * _slow(n, 6, seed + 1, 0.55) + 0.5 * _band_noise(n, 100, 500, seed + 2)
    elif kind == "night":
        t = np.arange(n) / RATE
        chirp = (np.sin(2 * np.pi * 4300 * t) * (np.sin(2 * np.pi * 7 * t) > 0.2) * (np.sin(2 * np.pi * 0.9 * t) > -0.2))
        x = 0.35 * chirp * _slow(n, 0.5, seed + 3, 0.5) + 0.9 * _band_noise(n, 90, 600, seed) * _slow(n, 0.2, seed + 4, 0.6)
    elif kind == "room":
        t = np.arange(n) / RATE
        x = 0.6 * _band_noise(n, 60, 400, seed) + 0.25 * np.sin(2 * np.pi * 110 * t)
    else:  # wind
        x = _band_noise(n, 120, 900, seed) * _slow(n, 0.25, seed + 1, 0.7)
    return x / (np.sqrt(np.mean(x ** 2)) or 1) * BED_LEVEL


def _bed_kind(scene):
    if scene.get("type") == "program":
        baked = scene.get("baked") or {}
        place, time = baked.get("place"), ((baked.get("times") or [[0, "day"]])[0][1])
    else:
        place, time = scene.get("place"), scene.get("time")
    if time == "night":
        return "night"
    if place == "riverside":
        return "water"
    if place == "workshop":
        return "room"
    return "wind"


def beds_for(beats):
    """[(start, end, kind)] of ambient sound under each beat."""
    return [(b["start"], b["end"], _bed_kind(b.get("scene") or {})) for b in beats]


def render_track(events, duration, path, beds=None):
    """Write a mono WAV of the effects (and any ambient beds) placed at their
    times. Returns path, or None if there is nothing to play."""
    if not events and not beds:
        return None
    total = int((duration + 1) * RATE)
    track = np.zeros(total)
    for start, end, kind in beds or []:
        a, b = int(max(0, start - BED_FADE / 2) * RATE), min(total, int((end + BED_FADE / 2) * RATE))
        if b <= a:
            continue
        seg = bed(kind, (b - a) / RATE + 0.01, seed=int(start * 10) + 5)[: b - a]
        fade = min(len(seg) // 2, int(BED_FADE * RATE))
        env = np.ones(len(seg))
        env[:fade] = np.linspace(0, 1, fade)
        env[-fade:] = np.linspace(1, 0, fade)
        track[a:b] += seg * env
    cache = {}
    for i, (t, kind) in enumerate(events):
        make, gain = _SOUNDS[kind]
        if kind not in cache:
            cache[kind] = make()
        snd = cache[kind] * gain
        # whooshes are centred on the cut; hits start on it
        at = int(max(0.0, t - (0.2 if kind == "whoosh" else 0.0)) * RATE)
        end = min(total, at + len(snd))
        if at < total:
            track[at:end] += snd[: end - at]
    track = np.clip(track, -1, 1)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((track * 32767).astype("<i2").tobytes())
    return path
