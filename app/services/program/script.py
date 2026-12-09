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
- s.prop(kind, opts): small things: house {w,h,d,wall,roof}, tree {h,leaf,trunk}, pine {h,leaf}, fence {len,color}, lamp {color}, rock {r,color}, crate {s,color}, barrel {color}, table {w,color}, banner {color,w,h}, bush {r,color}, hay {}, signpost {}, cloud {s}. Ready-made detailed set pieces (PREFER THESE to building the same thing from boxes): dam {w,h,d,color} (a wall with gates, ribs, railing and the reservoir behind it; try w 16, h 6), bridge {len,h,color}, tower {h,color}, lighthouse {h,color}, rocket {h,color}, computer {s,color} (desk with a glowing screen), server {h,color} (rack with blinking lights), car {color}, boat {color}, windmill {h,color}, tent {color}, building {w,h,color} (lit windows), road {len,color}, water {w,d,color}, mountain {h,w,color}, flowers {n,color}, pipe {len,color}, fire {s}, chip {s,color}. They stand on the ground at their own origin; build with shapes only what no prop covers. All colours are "#rrggbb" hex strings.
- s.actor({role, variant, hat, glasses, color, skin, pants, boots, hatColor, hair, hairdo, beard, moustache, build}): a person, 2.3 units tall, standing at y=0. role: __ROLES__. hat: __HATS__. Colours are hex strings. Use EXACTLY the s.actor(...) call given for each character in the beat list: it already carries the look designed for the story.
- s.label("text", {w, h, color, bg}): a flat sign that always faces the camera. Max 40 characters.
- THE SET, BUILT FOR THIS STORY: s.ground("#hex") colours the floor when place is "none" (sand, snow, grass, tiles); s.sky("#top", "#middle", "#horizon") sets the sky; s.backdrop(kind, "#hex") adds a distant layer ("mountains", "skyline", "forest" or "hills"); s.scatter(kind, count, {area: [x0, x1, z0, z1], seed, ...propOptions}) places up to 30 of any prop across an area (it keeps the stage in front clear) and returns the nodes, for example s.scatter('pine', 14, {area: [-30, 30, -28, -8], h: 6}) or s.scatter('building', 8, {area: [-30, 30, -24, -14], h: 14}). Use these with ready-made props to make the world the narration describes instead of a generic field.
- s.group(): an empty holder; group.add(child, ...) moves its children with it.
- Every node has: x, y, z (position), rx, ry, rz (rotation in radians), sx, sy, sz (scale), visible (true/false), color (hex; recolours a shape), glow (0 off, 1-3 bright), opacity (0-1). Chain helpers: node.at(x,y,z), node.turn(ry), node.scale(sx[,sy,sz]).
- Actors also have: expr (__EXPR__), arm (__ARMS__ or null) and mode ("stand", "stroll" to walk in place while you move x, "sit", "fall").
- THE CAMERA: frame every shot with s.cam.shot(target, size, {angle, elev, zoom}) and call it EVERY frame in update(t). target is a node (an actor, a prop, a group) or an array of nodes; size is "close" (an actor's face and shoulders), "medium" (an actor from the knees up), "wide" (the people and the scene around them, favouring the people) or "full" (all of the target, however big). It works out the distance from the target's real size, so you never have to guess coordinates and a shot can never end up inside a wall. angle is a swing around the target in radians (0 = straight on from the front, 0.4 = a little to the right, -0.4 = a little left); elev lifts the camera (0.1 low-ish, 0.5 high looking down); zoom above 1 pushes in. s.cam.roll (radians) tilts and s.cam.fov (default 36) widens. Only use s.cam.set(x, y, z, targetX, targetY, targetZ) for something s.cam.shot cannot do.
- Helpers: clamp(v, lo, hi), lerp(a, b, k), smooth(k) (eases 0..1), ramp(t, from, to) (0 before, 1 after, eased by you), wobble(t, speed, amount), Math.*.

RULES:
- y is up. The ground is y = 0. Characters usually stand within x from -5 to 5, z from -3 to 3, facing the camera at positive z. A camera at z about 10 sees a wide shot; z about 5 and y about 1.8 is a close-up of someone at z = 0.
- Tell the story with 2-4 shots across s.duration (a wide, then a medium, then a close reaction), cutting by calling s.cam.shot on a different target or size at chosen times, and gliding inside a shot by lerping its angle or zoom (for example angle: lerp(-0.3, 0.3, k)). Every shot must have a subject: usually a character, or the key object the narration is about.
- SCALE against the 2.3-unit-tall person: a door is 2.6 high, a desk 1.1, a computer screen 0.8 wide, a car 4 long, a house 5 to 8, a rocket 7 to 10 tall, a server rack 2.8, a bridge deck 14 long. Build the thing big enough to read from the camera and in proportion to the characters; a prop that matters should be at least as tall as a person.
- FRAMING: don't make one object so large it fills the screen and hides the people. If the narration is about something huge (a dam, a bridge, a rocket), build it at a readable size (a dam wall 5 to 8 units tall and 12 to 16 wide) and put characters in front of it. A shot of an object with no one in it is a blank wall, so frame it together with a character (s.cam.shot([dam, kid], 'wide')), and use "medium"/"close" on the characters for the rest. Give big objects detail (windows, rails, lights, gates, ripples) instead of one plain slab.
- update(t) must compute everything from t alone (no counters that accumulate). Use s.duration to pace: let k = t / s.duration.
- BUILD THE SETTING THE NARRATION DESCRIBES. Pick the closest place (__PLACES__) or use "none" and make the set yourself, then dress it with props from the story's own world: a dam story is a valley with a dam, water and mountains; a hacking story is an office or lab with servers and screens; a pirate story is a harbor with boats and crates. Never leave a beat on an empty plain field, and keep the stage in front of the camera (x between -5 and 5, z between -3 and 4) clear for the characters.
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
    if (k < 0.3) s.cam.shot([kid, rocket], 'wide', {angle: 0.2});
    else if (k < 0.6) s.cam.shot(kid, 'medium', {angle: lerp(-0.3, 0.2, ramp(k, 0.3, 0.6))});
    else s.cam.shot(kid, 'close', {zoom: lerp(1, 1.25, ramp(k, 0.6, 1))});
  };
}
"""


def _api_text():
    return (_API.replace("__PLACES__", ", ".join(guide.PLACES)).replace("__ROLES__", ", ".join(guide.ROLES))
            .replace("__HATS__", ", ".join(guide.HATS)).replace("__EXPR__", ", ".join(guide.EXPRESSIONS))
            .replace("__ARMS__", ", ".join(guide.ARMS)))


def build_prompt(infos, bible=None, plans=None):
    beats = []
    for i, info in enumerate(infos, 1):
        cast = "; ".join(f"{c['id']} = {actor_call(c)}" for c in info.get("cast", [])) or "none given"
        beats.append(
            f"BEAT {i} ({info['seconds']} seconds). Mood/place suggested: {info.get('time', 'day')} in the {info.get('place', 'meadow')}. "
            f"Characters: {cast}.\nNarration: {info['text']}"
            + (f"\nDIRECTOR'S PLAN for this beat:\n{plans[i - 1]}" if plans and plans[i - 1] else "")
        )
    return f"""{_api_text()}
{_EXAMPLE}
{_bible_block(bible)}Write one program for each of the {len(infos)} beats below. Create each character with EXACTLY the s.actor(...) call given for them (copy it), in every beat, so viewers recognise them.{" Follow the director's style bible and each beat's plan: build the recurring objects the same way every time they appear, and use the palette." if bible else ""}

{chr(10).join(beats)}

Reply with the programs only, each preceded by a line containing exactly {_MARK}, in beat order. No explanations, no markdown fences."""


def actor_call(c):
    """The exact constructor for a cast member, so every beat draws them the same."""
    import json

    look = {"role": c["role"], "variant": c.get("variant", 0)}
    for k in ("hat", "glasses", "color", "skin", "pants", "boots", "hatColor", "hair", "hairdo", "beard", "moustache", "build"):
        if c.get(k):
            look[k] = c[k]
    return f"s.actor({json.dumps(look, separators=(',', ':'))})"


def _clean(code):
    code = re.sub(r"^```(?:javascript|js)?\s*|\s*```$", "", code.strip(), flags=re.I | re.M)
    return code.strip()


def parse_programs(text, expected):
    parts = [_clean(p) for p in text.split(_MARK)[1:]]
    parts = [p for p in parts if p]
    return (parts + [None] * expected)[:expected]


def _bible_block(bible):
    return f"STYLE BIBLE (from the director - follow it):\n{bible}\n\n" if bible else ""


def _passes(code, seconds):
    try:
        bake_checked(code, seconds)
        return None
    except ProgramError as err:
        return str(err)


def _write_and_repair(infos, complete, headroom_tokens, bible=None, plans=None):
    """First drafts for every beat in one request, then one repair request for
    the ones that don't run."""
    text = complete(build_prompt(infos, bible, plans), max_tokens=TOKENS_PER_PROGRAM * len(infos) + headroom_tokens)
    codes = parse_programs(text, len(infos))

    errors = {}
    for i, code in enumerate(codes):
        err = "no program was written for this beat" if not code else _passes(code, infos[i]["seconds"])
        if err:
            errors[i] = err
    if not errors:
        return codes

    for i, err in errors.items():
        logger.warning("Scene program %d failed first try: %s", i + 1, err)
    fixes = "\n\n".join(
        f"BEAT {i + 1} PROBLEM: {err}\nYOUR CODE:\n{codes[i] or '(missing)'}" for i, err in errors.items()
    )
    repair = (
        f"{_api_text()}\n{_bible_block(bible)}These scene programs failed when run. Fix each one: keep its idea, change only what the problem needs. "
        f"Reply with the corrected full programs only, in the same order, each preceded by a line containing exactly {_MARK}.\n\n{fixes}"
    )
    fixed = parse_programs(complete(repair, max_tokens=TOKENS_PER_PROGRAM * len(errors) + headroom_tokens), len(errors))
    for (i, _), code in zip(errors.items(), fixed):
        codes[i] = None
        if not code:
            continue
        err = _passes(code, infos[i]["seconds"])
        if err:
            logger.warning("Scene program %d still failing after repair: %s", i + 1, err)
        else:
            codes[i] = code
    return codes


def generate_programs(infos, complete, headroom_tokens=0):
    """One program (source string) per beat, or None where the model's code
    didn't pass (it then keeps its story scene). No director or critic."""
    if not infos:
        return []
    return _write_and_repair(infos, complete, headroom_tokens)


# ---------------------------------------------------------------------------
# director
# ---------------------------------------------------------------------------

_DIRECTOR = """You are the director of a short animated vertical video told in a toon-shaded 3D world. Before any scene is built, you decide how the whole film looks and plan every beat, so the beats feel like one film made by one person rather than separate clips.

The world is built from simple pieces: boxes, balls, cylinders, cones, prisms, and ready props (__PROPS__). Characters are 2.3 units tall toon figures (roles: __ROLES__; hats: __HATS__) with expressions and arm gestures. The light can be day, golden, night, amber (flashback/private) or heat (peak pressure). Places: none, __PLACES__.

The story, beat by beat:
__BEATS__

Write:
===BIBLE===
PALETTE: 4-6 hex colours and what each means in this story (for example the danger is always #d94040).
CHARACTERS: the characters are already designed for this story (their exact s.actor calls are given with the beats); keep those looks and say who each is in 3 words.
THE WORLD: the one setting (or two or three) this film takes place in, drawn from the story and the kind of video: which place preset or custom set, the ground and sky colours, the distant backdrop, and the 4 to 6 set pieces and props that fill it (from the ready-made props where possible). Every beat builds its part of this world, so the film feels like one place and nothing is a generic field.
RECURRING OBJECTS: each important object that appears in more than one beat: its name, exactly how to build it (which shapes or props, sizes in units relative to a 2.3-unit person, colours), and in which beats it appears. Make the key object big and readable.
VISUAL RULES: 3 to 5 rules that give the film a consistent language (for example: the light goes from day to night as things go wrong; the camera only goes low on the villain; every reveal is a push_in).
Then, for each beat:
===BEAT n===
SET: place (or custom set), light, and what is built where, using props from the world described in THE WORLD (positions in units; characters stand within x -5..5).
ACTION: what visibly happens from start to end of the beat - something must move or change.
SHOTS: 2 to 4 shots in order, each with when it starts (fraction of the beat), size (wide/medium/close/insert), what it frames, and how the camera moves.
REACTIONS: which character feels what, and when (expression and gesture).

Plain text, concise: at most 120 words per beat."""


def _direct(infos, complete, headroom_tokens, notes=None):
    beats = "\n".join(
        f"BEAT {i} (~{info['seconds']}s, suggested {info.get('time', 'day')} in the {info.get('place', 'meadow')}): {info['text']}"
        for i, info in enumerate(infos, 1)
    )
    cast = sorted({(c["id"], c["role"]) for info in infos for c in info.get("cast", [])})
    if cast:
        looks = {c["id"]: actor_call(c) for info in infos for c in info.get("cast", [])}
        beats += "\nCharacters already chosen (keep these exact looks in the bible): " + "; ".join(f"{cid} = {call}" for cid, call in looks.items())
    from app.services.program.recorder_lists import PROP_KINDS

    prompt = (_DIRECTOR.replace("__PROPS__", ", ".join(PROP_KINDS)).replace("__ROLES__", ", ".join(guide.ROLES))
              .replace("__HATS__", ", ".join(guide.HATS)).replace("__PLACES__", ", ".join(guide.PLACES)).replace("__BEATS__", beats))
    if notes:
        prompt = notes + "\n" + prompt
    text = complete(prompt, max_tokens=260 * len(infos) + 600 + headroom_tokens)
    return parse_direction(text, len(infos))


def parse_direction(text, n):
    """(bible text or None, [plan text or None per beat])."""
    bible = None
    if "===BIBLE===" in text:
        bible = text.split("===BIBLE===", 1)[1].split("===BEAT", 1)[0].strip() or None
    plans = [None] * n
    for m in re.finditer(r"===BEAT\s*(\d+)\s*===(.*?)(?====BEAT|\Z)", text, re.S):
        idx = int(m.group(1)) - 1
        if 0 <= idx < n:
            plans[idx] = m.group(2).strip() or None
    return bible, plans


# ---------------------------------------------------------------------------
# critic
# ---------------------------------------------------------------------------

_CRITIC = """You are a demanding animation supervisor reviewing a short vertical (9:16) animated video before it ships. The image is a contact sheet: each row is one beat, labelled on the left, showing three frames from early, middle and late in that beat. Captions are added later at the bottom, so the lower fifth of each frame should stay free of the main subject.

What each beat is supposed to show:
__BEATS__

__BIBLE__For each beat, judge the frames as a viewer would:
1. Is the subject of the moment clearly visible, big enough, and framed (not tiny in a corner, not cut off, the camera not inside or pressed against an object)?
2. Does the picture show what the narration describes, so a viewer understands it without the voice?
3. Does something visibly change across the three frames (movement, reaction, light, camera)?
4. Are sizes believable next to the 2.3-unit characters, and is it consistent with the style bible?

Framing limits the programmer must respect (do not suggest anything outside them): a face close-up needs the camera at least 4.5 units from the character with the target at y 1.8; a medium shot about 8 units; a wide 14 to 20. The frame centre sits a little above the middle, so a target at a character's chest puts their head near the top. Never ask for objects in front of a character's face.

Score each beat 1-5 (5 = a professional would ship it; 3 or below needs work). For a beat scoring 3 or below, give up to 3 concrete fixes in terms the scene programmer can apply: object sizes in units, positions, colours, camera positions and targets (s.cam.set(x, y, z, tx, ty, tz)), timing as a fraction of the beat.

Reply with only a JSON array, one entry per beat: [{"beat": 1, "score": 4, "fixes": []}, {"beat": 2, "score": 2, "fixes": ["..."]}]"""


def parse_review(text):
    """[{beat, score, fixes}] from the critic's reply; [] if unreadable. Reads
    each {...} entry on its own, so a reply cut off mid-array (models that
    think before answering can run out of tokens) still yields the beats it
    finished."""
    import json

    out = []
    for m in re.finditer(r"\{[^{}]*\}", text or "", re.S):
        try:
            it = json.loads(re.sub(r",\s*([}\]])", r"\1", m.group(0)))
        except json.JSONDecodeError:
            continue
        if not isinstance(it, dict) or "beat" not in it or "score" not in it:
            continue
        beat = re.search(r"\d+", str(it.get("beat")))
        score = re.search(r"\d+", str(it.get("score")))
        if not beat or not score:
            continue
        fixes = [str(f)[:300] for f in (it.get("fixes") or []) if str(f).strip()][:3]
        out.append({"beat": int(beat.group(0)), "score": max(1, min(5, int(score.group(0)))), "fixes": fixes})
    return out


def _review(codes, infos, bible, plans, complete_vision):
    """Render frames of every passing program and have a vision model score
    them. Returns {beat index: {score, fixes}} - empty if review isn't possible."""
    from app.services.program.preview import previews

    baked = {}
    for i, code in enumerate(codes):
        if code:
            try:
                baked[i] = bake_checked(code, infos[i]["seconds"])
            except ProgramError:
                continue
    if not baked:
        return {}
    shot = previews(baked)
    if not shot:
        return {}
    sheet, order = shot
    beats = "\n".join(
        f"BEAT {i + 1}: {infos[i]['text']}" + (f"\n  Plan: {plans[i]}" if plans and plans[i] else "") for i in order
    )
    prompt = _CRITIC.replace("__BEATS__", beats).replace("__BIBLE__", f"Style bible:\n{bible}\n\n" if bible else "")
    try:
        reply = complete_vision(prompt, sheet, max_tokens=6000)
    except Exception as err:
        logger.warning("Visual review unavailable (%s); keeping the programs as written", err)
        return {}
    review = {r["beat"] - 1: r for r in parse_review(reply) if r["beat"] - 1 in baked}
    if not review:
        logger.warning("Critic reply had no usable scores; it began: %r", (reply or "")[:300])
    logger.info("Critic scores: %s", {i + 1: r["score"] for i, r in sorted(review.items())})
    return review


def _revise(codes, infos, bible, plans, review, complete, headroom_tokens):
    """Rewrite the beats the critic marked down. A revision replaces the
    original only if it still runs; otherwise the original stands."""
    weak = [i for i, r in sorted(review.items()) if r["score"] <= 3 and r["fixes"]]
    if not weak:
        return codes
    notes = "\n\n".join(
        f"BEAT {i + 1}: {infos[i]['text']}\n"
        + (f"PLAN: {plans[i]}\n" if plans and plans[i] else "")
        + "REVIEWER'S FIXES:\n- " + "\n- ".join(review[i]["fixes"])
        + f"\nCURRENT CODE:\n{codes[i]}"
        for i in weak
    )
    prompt = (
        f"{_api_text()}\n{_bible_block(bible)}An animation supervisor looked at rendered frames of these scenes and asked for changes. "
        f"Apply every fix while keeping what already works. Reply with the full revised programs only, in the same order, "
        f"each preceded by a line containing exactly {_MARK}.\n\n{notes}"
    )
    revised = parse_programs(complete(prompt, max_tokens=TOKENS_PER_PROGRAM * len(weak) + headroom_tokens), len(weak))
    for i, code in zip(weak, revised):
        if not code:
            continue
        err = _passes(code, infos[i]["seconds"])
        if err:
            logger.warning("Revision of beat %d didn't run (%s); keeping the original", i + 1, err)
        else:
            codes[i] = code
    return codes


def produce_programs(infos, complete, complete_vision=None, headroom_tokens=0, notes=None):
    """The full pipeline: director -> writer (+repair) -> rendered-frame critic
    -> reviser. Every stage after the writer is best-effort: if it fails, the
    programs from the stage before are used."""
    if not infos:
        return []
    bible, plans = None, None
    try:
        bible, plans = _direct(infos, complete, headroom_tokens, notes)
    except Exception:
        logger.exception("Director stage failed; writing scenes without a style bible")
    codes = _write_and_repair(infos, complete, headroom_tokens, bible, plans)
    if complete_vision:
        try:
            review = _review(codes, infos, bible, plans, complete_vision)
            codes = _revise(codes, infos, bible, plans, review, complete, headroom_tokens)
        except Exception:
            logger.exception("Review stage failed; keeping the programs as written")
    return codes
