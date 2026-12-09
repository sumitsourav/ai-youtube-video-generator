# app/services/program/bake.py

"""Run a model-written scene program and turn it into data.

The code is executed in QuickJS - an embedded engine with no network, no
files, no DOM and no way back into this process - under a time and memory
limit. What comes out is plain JSON (the objects and how they move, sampled
over time) that the browser plays back. The browser never runs the model's
code, which is what makes this safe to offer to visitors.

validate() then catches the failures that would otherwise ship a broken
video: a camera that looks at nothing, values that blow up, an empty scene.
"""

import json
import logging
import math
import pathlib

import quickjs

from app.services import story_guide as guide

logger = logging.getLogger("ai_video_generator")

_RECORDER = (pathlib.Path(__file__).with_name("recorder.js")).read_text()
BAKE_FPS = 12                  # the browser interpolates between samples
TIME_LIMIT_SECONDS = 4
MEMORY_LIMIT = 96 * 1024 * 1024
MAX_CODE_CHARS = 9000
MAX_DURATION = 40


class ProgramError(Exception):
    """The program didn't run or produced something unusable. The message is
    written to be sent back to the model so it can fix the code."""


def _lists():
    return {
        "roles": guide.ROLES, "hats": guide.HATS, "expr": guide.EXPRESSIONS, "arms": guide.ARMS,
        "modes": ["stand", "stroll", "sit", "fall"], "times": guide.TIMES, "places": guide.PLACES,
    }


def _where(trace, code):
    """' (line N: <that line of the program>)' for the first stack frame that is in the
    model's code, so a repair can point at the exact statement."""
    import re
    names = set(re.findall(r"function\s+([A-Za-z_$][\w$]*)", code)) | {"update", "scene"}
    lines = code.splitlines()
    for name, n in re.findall(r"at ([\w$<>.]+) \(<input>:(\d+)\)", trace):
        if name in names and 1 <= int(n) <= len(lines):
            return f" (line {n}: {lines[int(n) - 1].strip()[:140]})"
    return ""


def bake(code, duration, fps=BAKE_FPS):
    """Baked scene dict for `code` played over `duration` seconds."""
    if not isinstance(code, str) or not code.strip():
        raise ProgramError("the program is empty")
    if len(code) > MAX_CODE_CHARS:
        raise ProgramError(f"the program is too long ({len(code)} characters, max {MAX_CODE_CHARS})")
    duration = max(1.0, min(float(duration), MAX_DURATION))

    ctx = quickjs.Context()
    ctx.set_memory_limit(MEMORY_LIMIT)
    ctx.set_time_limit(TIME_LIMIT_SECONDS)
    try:
        ctx.eval(f"globalThis.__LISTS = {json.dumps(_lists())};")
        ctx.eval(_RECORDER)
        ctx.eval(code)
        raw = ctx.eval(f"JSON.stringify(__bake({duration}, {fps}))")
    except quickjs.JSException as err:
        text = str(err).strip().splitlines()[0] if str(err).strip() else "the program raised an error"
        if "interrupted" in str(err).lower():
            text = f"the program ran for more than {TIME_LIMIT_SECONDS} seconds (an infinite or very heavy loop)"
        raise ProgramError(text + _where(str(err), code)) from err
    except Exception as err:  # engine-level failures, e.g. memory
        raise ProgramError(f"the program could not run: {err}") from err
    return json.loads(raw)


# ---------------------------------------------------------------------------
# validation
# ---------------------------------------------------------------------------

def _series(value, i):
    return value[min(i, len(value) - 1)] if isinstance(value, list) else value


def _world(baked, node_id, i, by_id):
    """Approximate world position: parents' offsets summed (rotation and scale
    ignored - enough to ask whether something is roughly in view)."""
    x = y = z = 0.0
    nid = node_id
    guard = 0
    while nid and guard < 8:
        data = by_id[nid]
        merged = {**baked["init"].get(nid, {}), **{k: _series(v, i) for k, v in baked["tracks"].get(nid, {}).items()}}
        x += merged.get("x", 0)
        y += merged.get("y", 0)
        z += merged.get("z", 0)
        nid = data["parent"]
        guard += 1
    return x, y, z


def _visible(baked, node_id, i, by_id):
    nid = node_id
    guard = 0
    while nid and guard < 8:
        merged = {**baked["init"].get(nid, {}), **{k: _series(v, i) for k, v in baked["tracks"].get(nid, {}).items()}}
        if merged.get("visible", True) is False:
            return False
        nid = by_id[nid]["parent"]
        guard += 1
    return True


def _extent(n, baked, i):
    """Half-sizes (x, y, z) of a shape or prop's box and how far its centre sits above
    its origin, or None for things that aren't solid. A real box rather than a
    bounding sphere, so a wide flat water or ground slab doesn't count as
    something the camera is 'inside' just because its far corner is a long way off."""
    a = n["args"]
    merged = {**baked["init"].get(n["id"], {}), **{k: _series(v, i) for k, v in baked["tracks"].get(n["id"], {}).items()}}
    sx, sy, sz = (abs(merged.get(k, 1)) for k in ("sx", "sy", "sz"))
    if n["kind"] == "shape":
        kind = n["sub"]
        if kind in ("box", "prism"):
            half = (a[0] / 2, a[1] / 2, a[2] / 2)
        elif kind == "ball":
            half = (a[0], a[0], a[0])
        elif kind == "cyl":
            r = max(a[0], a[1])
            half = (r, a[2] / 2, r)
        elif kind == "cone":
            half = (a[0], a[1] / 2, a[0])
        else:
            return None
        lift = 0.0
    elif n["kind"] == "prop" and n["sub"] == "house":
        half, lift = (a[0] / 2, a[1] / 2, a[2] / 2), a[1] / 2
    elif n["kind"] == "prop" and n["sub"] in ("tree", "pine"):
        half, lift = (a[0] / 3, a[0] / 2, a[0] / 3), a[0] / 2
    else:
        return None
    half = (half[0] * sx, half[1] * sy, half[2] * sz)
    tilted = abs(merged.get("rx", 0)) > 0.3 or abs(merged.get("rz", 0)) > 0.3
    if tilted:                                 # unknown orientation: use the smallest size so we only flag certain cases
        m = min(half)
        half = (m, m, m)
    return half, lift * sy, merged.get("ry", 0.0)


def _inside(px, py, pz, half, yaw, shrink):
    """Is the point (relative to the box centre) inside the box turned by yaw?"""
    c, s_ = math.cos(-yaw), math.sin(-yaw)
    lx, lz = px * c + pz * s_, -px * s_ + pz * c
    return abs(lx) < half[0] * shrink and abs(py) < half[1] * shrink and abs(lz) < half[2] * shrink


def _blocking(baked, nodes, by_id, c, i):
    """Describe a solid object the camera is inside, or one sitting on the line
    between the camera and its target close to the camera; None if clear."""
    cx, cy, cz = c["x"], c["y"], c["z"]
    dx, dy, dz = c["tx"] - cx, c["ty"] - cy, c["tz"] - cz
    for n in nodes:
        if n["kind"] not in ("shape", "prop") or not _visible(baked, n["id"], i, by_id):
            continue
        ext = _extent(n, baked, i)
        if not ext:
            continue
        half, lift, yaw = ext
        if max(half) < 0.35:
            continue
        wx, wy, wz = _world(baked, n["id"], i, by_id)
        wy += lift
        name = n["sub"] or n["kind"]
        where = f"at ({wx:.1f}, {wy:.1f}, {wz:.1f})"
        if _inside(cx - wx, cy - wy, cz - wz, half, yaw, 1.0):
            return f"inside the {name} {where}"
        for k in (0.08, 0.15, 0.25, 0.35, 0.45, 0.55):      # along the line to the target, near the camera
            if _inside(cx + k * dx - wx, cy + k * dy - wy, cz + k * dz - wz, half, yaw, 0.9):
                return f"looking straight into the {name} {where}, which blocks the view of the target"
    return None


def validate(baked):
    """Raise ProgramError (with a fix-it message) if the scene would look broken."""
    nodes = baked["nodes"]
    if not nodes:
        raise ProgramError("the scene has no objects: build some with s.shape, s.prop, s.actor or s.label")
    if baked["place"] == "none" and not any(n["kind"] in ("shape", "prop", "actor") for n in nodes):
        raise ProgramError("place is 'none' and nothing was built, so the screen would be empty")

    by_id = {n["id"]: n for n in nodes}
    cam = baked["cam"]
    frames = baked["frames"]
    samples = sorted({0, frames // 4, frames // 2, (3 * frames) // 4, frames - 1})

    seen_something = False
    for i in samples:
        c = {k: _series(v, i) for k, v in cam.items()}
        dx, dy, dz = c["tx"] - c["x"], c["ty"] - c["y"], c["tz"] - c["z"]
        dist = math.sqrt(dx * dx + dy * dy + dz * dz)
        t = i / baked["fps"]
        if dist < 1.2:
            raise ProgramError(f"the camera is too close to its target ({dist:.1f} units at t={t:.1f}s): keep it at least 2 units away")
        if dist > 80:
            raise ProgramError(f"the camera is too far from its target ({dist:.0f} units at t={t:.1f}s): keep it under 60")
        if c["y"] < 0.2:
            raise ProgramError(f"the camera is underground at t={t:.1f}s: keep s.cam.y above 0.5")
        # is any visible object roughly inside the view cone?
        for n in nodes:
            if n["kind"] == "group" or not _visible(baked, n["id"], i, by_id):
                continue
            wx, wy, wz = _world(baked, n["id"], i, by_id)
            if n["kind"] == "actor":
                wy += 1.1
            vx, vy, vz = wx - c["x"], wy - c["y"], wz - c["z"]
            vl = math.sqrt(vx * vx + vy * vy + vz * vz) or 1
            cosang = (vx * dx + vy * dy + vz * dz) / (vl * dist)
            if cosang > math.cos(math.radians(24)) and vl < 90:
                seen_something = True
                break
        blocker = _blocking(baked, nodes, by_id, c, i)
        if blocker:
            raise ProgramError(
                f"at t={t:.1f}s the camera is {blocker} - move the camera or the object so the view to the target is clear"
            )
    if not seen_something:
        raise ProgramError("at the sampled moments the camera never points at any object: aim s.cam.set(...) at the story's subject")


def bake_checked(code, duration):
    baked = bake(code, duration)
    validate(baked)
    return baked
