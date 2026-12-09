# app/services/coded/timing.py

"""When each beat's scene is on screen. Kept free of skia so the browser-render
path, which never draws a frame on the server, can use it too."""

import re

# Scenes appear this much ahead of the first word of their beat, so the visual
# is already there when the narrator reaches it.
LEAD_SECONDS = 0.2
MIN_SCENE_SECONDS = 2.0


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
