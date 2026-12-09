# app/services/program/script.py

"""Ask the model to write a small scene program for each story beat, check
each by actually running it, and give failures one chance to be repaired.

One request covers every beat (cheap), and a second only if some programs
failed. A beat whose program still fails simply keeps its directed story
scene, so this can only improve a video, never break one.
"""

import logging
import re

from app.services import story_guide as guide
from app.services.program.bake import ProgramError, bake_checked

logger = logging.getLogger("ai_video_generator")

_MARK = "===PROGRAM==="
TOKENS_PER_PROGRAM = 1300

_API = """\
You write a short JavaScript program that stages ONE beat of an animated story in 3D. Your code runs in a sandbox; it builds a scene, and returns a function that poses everything for any time t (seconds). It must define exactly:

function scene(s) {
  // build objects here
  return function update(t) {
    // pose objects and the camera for time t (0 .. s.duration)
  };
}

THE KIT (everything available on s):
- s.place(name): the backdrop. One of: none, __PLACES__. Call it once at the start. "none" is a bare field when you build everything yourself.
- s.time = "day" | "golden" | "night" | "amber" | "heat": the light. Assign in update(t) to change the mood during the beat.
- s.duration: the beat's length in seconds.
- s.shape(kind, dims, "#hex"): box {w,h,d}, ball {r}, cyl {rt,rb,h}, cone {r,h}, prism {w,h,d}. Shapes are centred on their middle: to stand one on the ground, set y to half its height.
- s.prop(kind, opts): house {w,h,d,wall,roof}, tree {h,leaf,trunk}, pine {h,leaf}, fence {len,color}, lamp {color}, rock {r,color}, crate {s,color}, barrel {color}, table {w,color}, banner {color,w,h}, bush {r,color}, hay {}, signpost {}, cloud {s}. These stand on the ground at their own origin. All colours are "#rrggbb" hex strings.
- s.actor({role, variant, hat, glasses, color}): a person, 2.3 units tall, standing at y=0. role: __ROLES__. variant 0-5, hat: __HATS__.
- s.label("text", {w, h, color, bg}): a flat sign that always faces the camera. Max 40 characters.
- s.group(): an empty holder; group.add(child, ...) moves its children with it.
- Every node has: x, y, z (position), rx, ry, rz (rotation in radians), sx, sy, sz (scale), visible (true/false), color (hex; recolours a shape), glow (0 off, 1-3 bright), opacity (0-1). Chain helpers: node.at(x,y,z), node.turn(ry), node.scale(sx[,sy,sz]).
- Actors also have: expr (__EXPR__), arm (__ARMS__ or null) and mode ("stand", "stroll" to walk in place while you move x, "sit", "fall").
- The camera: s.cam.set(x, y, z, targetX, targetY, targetZ), optionally s.cam.roll (radians, tilt) and s.cam.fov (default 36; larger is wider). Call it EVERY frame in update(t) so it moves through the beat.
- Helpers: clamp(v, lo, hi), lerp(a, b, k), smooth(k) (eases 0..1), ramp(t, from, to) (0 before, 1 after, eased by you), wobble(t, speed, amount), Math.*.

RULES:
- y is up. The ground is y = 0. Characters usually stand within x from -5 to 5, z from -3 to 3, facing the camera at positive z. A camera at z about 10 sees a wide shot; z about 5 and y about 1.8 is a close-up of someone at z = 0.
- The camera must point at what matters each moment: tell the story with 2-4 shots across s.duration (a wide, then closer, then a reaction), cutting by switching positions at chosen times, and gliding with lerp(...) inside a shot. Keep the camera at least 2 units from its target and above y = 0.5.
- SCALE against the 2.3-unit-tall person: a door is 2.6 high, a desk 1.1, a computer screen 0.8 wide, a car 4 long, a house 5 to 8, a rocket 7 to 10 tall, a server rack 2.8, a bridge deck 14 long. Build the thing big enough to read from the camera and in proportion to the characters; a prop that matters should be at least as tall as a person.
- FRAMING: a close-up of a face is a camera about 4.5 units away at y about 1.9 aimed at y 1.8; a medium shot is about 8 units away; a wide is 14 to 20. When the subject is a big object, pull the camera back far enough to see all of it (distance at least 1.5 times its height). Never put the camera inside or right against a shape.
- update(t) must compute everything from t alone (no counters that accumulate). Use s.duration to pace: let k = t / s.duration.
- INVENT what the story needs. If the beat talks about a rocket, a server, a bridge or a flood, build it from shapes and props and animate it (a rocket's y rising, a wall's rotation tipping, a light's glow pulsing). Do not stage a generic conversation when the narration describes an event.
- Make something happen in every beat: things move, change colour or glow, characters react (expr and arm change as the narration's mood changes).
- Group parts of a thing into s.group() so they move together. At most 120 objects. Keep the program under 70 lines. No comments, no imports, no network, no document or window. Plain JavaScript only.
"""

_EXAMPLE = """\
Example of a good program (for "the rocket lifts off, but the kid panics"):
function scene(s) {
  s.place('meadow');
  const kid = s.actor({role: 'kid'}).at(-2.5, 0, 1);
  const rocket = s.group().at(2, 0, -2);
  rocket.add(s.shape('cyl', {rt: 0.6, rb: 0.8, h: 4}, '#e8e8f0').at(0, 2, 0));
  rocket.add(s.shape('cone', {r: 0.6, h: 1.4}, '#c0353a').at(0, 4.7, 0));
  const flame = s.shape('cone', {r: 0.5, h: 1.6}, '#ffb347').at(0, -0.6, 0).turn(0);
  flame.rx = Math.PI;
  rocket.add(flame);
  return function update(t) {
    const k = t / s.duration;
    const lift = smooth(ramp(k, 0.3, 1)) * 18;
    rocket.y = lift;
    flame.glow = 2 + wobble(t, 18, 1);
    flame.visible = k > 0.3;
    kid.expr = k < 0.3 ? 'smile' : 'terror';
    kid.arm = k < 0.3 ? null : 'up';
    s.time = k > 0.7 ? 'heat' : 'day';
    if (k < 0.4) s.cam.set(0, 3, 13, 0, 2, 0);
    else s.cam.set(lerp(2, 0, smooth(ramp(k, 0.4, 1))), 2 + lift * 0.5, 13, 2, 3 + lift * 0.7, -2);
  };
}
"""


def _api_text():
    return (_API.replace("__PLACES__", ", ".join(guide.PLACES)).replace("__ROLES__", ", ".join(guide.ROLES))
            .replace("__HATS__", ", ".join(guide.HATS)).replace("__EXPR__", ", ".join(guide.EXPRESSIONS))
            .replace("__ARMS__", ", ".join(guide.ARMS)))


def build_prompt(infos):
    beats = []
    for i, info in enumerate(infos, 1):
        cast = "; ".join(
            f"{c['id']}: role {c['role']}" + (f", hat {c['hat']}" if c.get("hat") else "") + (", glasses" if c.get("glasses") else "")
            for c in info.get("cast", [])
        ) or "none given"
        beats.append(
            f"BEAT {i} ({info['seconds']} seconds). Mood/place suggested: {info.get('time', 'day')} in the {info.get('place', 'meadow')}. "
            f"Characters: {cast}.\nNarration: {info['text']}"
        )
    return f"""{_api_text()}
{_EXAMPLE}
Write one program for each of the {len(infos)} beats below. Keep the same characters (same roles, hats and variants) across beats so viewers recognise them.

{chr(10).join(beats)}

Reply with the programs only, each preceded by a line containing exactly {_MARK}, in beat order. No explanations, no markdown fences."""


def _clean(code):
    code = re.sub(r"^```(?:javascript|js)?\s*|\s*```$", "", code.strip(), flags=re.I | re.M)
    return code.strip()


def parse_programs(text, expected):
    parts = [_clean(p) for p in text.split(_MARK)[1:]]
    parts = [p for p in parts if p]
    return (parts + [None] * expected)[:expected]


def generate_programs(infos, complete, headroom_tokens=0):
    """One program (source string) per beat, or None where the model's code
    didn't pass (it then keeps its story scene)."""
    if not infos:
        return []
    text = complete(build_prompt(infos), max_tokens=TOKENS_PER_PROGRAM * len(infos) + headroom_tokens)
    codes = parse_programs(text, len(infos))

    errors = {}
    for i, code in enumerate(codes):
        if not code:
            errors[i] = "no program was written for this beat"
            continue
        try:
            bake_checked(code, infos[i]["seconds"])
        except ProgramError as err:
            errors[i] = str(err)
    if not errors:
        return codes

    for i, err in errors.items():
        logger.warning("Scene program %d failed first try: %s", i + 1, err)
    fixes = "\n\n".join(
        f"BEAT {i + 1} PROBLEM: {err}\nYOUR CODE:\n{codes[i] or '(missing)'}" for i, err in errors.items()
    )
    repair = (
        f"{_api_text()}\nThese scene programs failed when run. Fix each one: keep its idea, change only what the problem needs. "
        f"Reply with the corrected full programs only, in the same order, each preceded by a line containing exactly {_MARK}.\n\n{fixes}"
    )
    fixed = parse_programs(complete(repair, max_tokens=TOKENS_PER_PROGRAM * len(errors) + headroom_tokens), len(errors))
    for (i, _), code in zip(errors.items(), fixed):
        codes[i] = None
        if not code:
            continue
        try:
            bake_checked(code, infos[i]["seconds"])
            codes[i] = code
        except ProgramError as err:
            logger.warning("Scene program %d still failing after repair: %s", i + 1, err)
    return codes
