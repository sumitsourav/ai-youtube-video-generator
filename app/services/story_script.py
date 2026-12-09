# app/services/story_script.py

"""Script generation for the 3D storyteller category: narration plus, per beat,
a directed scene (place, light, characters, camera shots) that the browser
draws as a toon-shaded diorama. The craft guidance lives in story_guide.py;
this module builds the request, parses the reply and - the important part -
repairs it, because a model will invent an expression or a camera move that
doesn't exist and one bad word shouldn't cost a beat.
"""

import logging
import re

from app.services import story_guide as guide
from app.services.coded.spec import fallback_scene, parse_json_loose

logger = logging.getLogger("ai_video_generator")

_CAST = "===CAST==="
_BEAT = "===BEAT==="
_SCENE = "SCENE:"
_NARRATION = "NARRATION:"
_DELIVERY = "DELIVERY:"
_HOOK = "HOOK:"
_ASK = "ASK:"

_SCENE_TOKENS_PER_BEAT = 420
_MAX_CAST = 4
_MAX_SHOTS = 4

_PLACES = set(guide.PLACES)
_TIMES = set(guide.TIMES)
_ROLES = set(guide.ROLES)
_HATS = set(guide.HATS)
_LOOK_COLOURS = ("color", "skin", "pants", "boots", "hatColor", "hair", "beard", "moustache")
_EXPR = set(guide.EXPRESSIONS)
_ARMS = set(guide.ARMS)
_SIZES = set(guide.SIZES)
_ANGLES = set(guide.ANGLES)
_MOVES = set(guide.MOVES)
_EFFECTS = set(guide.EFFECTS)

# words a model reaches for that mean one of ours
_EXPR_ALIAS = {
    "happy": "smile", "excited": "joy", "surprised": "shock", "surprise": "shock", "scared": "fear",
    "afraid": "fear", "nervous": "worried", "anxious": "worried", "proud": "smug", "curious": "confused",
    "thinking": "confused", "mad": "angry", "upset": "sad", "sorry": "sheepish", "embarrassed": "sheepish",
    "amazed": "awe", "shocked": "shock", "determined": "determined", "evil": "sly", "grin": "biggrin",
}
_MOVE_ALIAS = {
    "static": "hold", "still": "hold", "zoom_in": "push_in", "dolly_in": "push_in", "push": "push_in",
    "zoom_out": "pull_back", "dolly_out": "pull_back", "pull": "pull_back", "crane": "crane_up",
    "track": "low_track", "pan": "orbit", "whip_pan": "whip", "zoom": "snap_zoom",
}
_SIZE_ALIAS = {"long": "wide", "establishing": "wide", "full": "wide", "mid": "medium", "closeup": "close", "close_up": "close", "detail": "insert"}
_ANGLE_ALIAS = {"level": "eye", "neutral": "eye", "worm": "low", "bird": "high", "tilt": "dutch", "canted": "dutch"}


def _pick(value, allowed, alias=None, default=None):
    v = re.sub(r"[\s-]+", "_", str(value or "").strip().lower())
    if alias:
        v = alias.get(v, v)
    return v if v in allowed else default


def _num(value, lo, hi, default):
    try:
        return max(lo, min(hi, float(value)))
    except (TypeError, ValueError):
        return default


def parse_cast(text):
    """Clean cast list: [{id, role, variant?, hat?, glasses?, color?}]."""
    raw = parse_json_loose(text) or {}
    items = raw.get("cast") if isinstance(raw, dict) else None
    cast, seen = [], set()
    for i, c in enumerate(items or []):
        if not isinstance(c, dict):
            continue
        cid = re.sub(r"[^a-z0-9_]", "", str(c.get("id") or f"c{i}").lower()) or f"c{i}"
        if cid in seen:
            continue
        seen.add(cid)
        entry = {"id": cid, "role": _pick(c.get("role"), _ROLES, default="townsfolk"), "variant": int(_num(c.get("variant"), 0, 5, i))}
        hat = _pick(c.get("hat"), _HATS)
        if hat:
            entry["hat"] = hat
        if c.get("glasses") is True:
            entry["glasses"] = True
        for key in _LOOK_COLOURS:
            value = str(c.get(key) or "").strip()
            if re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                entry[key] = value
        if c.get("hairdo") in ("bun", "braid"):
            entry["hairdo"] = c["hairdo"]
        if c.get("build") in ("kid", "adult", "stout", "tall"):
            entry["build"] = c["build"]
        cast.append(entry)
        if len(cast) == _MAX_CAST:
            break
    return cast


def normalize_story_scene(raw, cast, previous_time="day"):
    """A renderable scene spec from the model's JSON, with every unknown word
    replaced by something valid. Returns None only if there is nothing usable."""
    if not isinstance(raw, dict) or not cast:
        return None
    ids = {c["id"] for c in cast}
    present = [p for p in (raw.get("present") or []) if p in ids] or [c["id"] for c in cast][:3]
    scene_cast = [c for c in cast if c["id"] in present]
    time = _pick(raw.get("time"), _TIMES, default=previous_time)

    shots = []
    for s in raw.get("shots") or []:
        if not isinstance(s, dict):
            continue
        acts = {}
        for cid, act in (s.get("acts") or {}).items():
            if cid not in present or not isinstance(act, dict):
                continue
            a = {}
            expr = _pick(act.get("expr"), _EXPR, _EXPR_ALIAS)
            if expr:
                a["expr"] = expr
            if "arm" in act:
                arm = _pick(act.get("arm"), _ARMS)
                a["arm"] = arm  # None clears the gesture
            if act.get("to") is not None:
                a["to"] = _num(act["to"], -4, 4, 0)
            if a:
                acts[cid] = a
        shot = {
            "at": _num(s.get("at"), 0, 0.95, 0),
            "size": _pick(s.get("size"), _SIZES, _SIZE_ALIAS, "medium"),
            "angle": _pick(s.get("angle"), _ANGLES, _ANGLE_ALIAS, "eye"),
            "move": _pick(s.get("move"), _MOVES, _MOVE_ALIAS, "hold"),
            "acts": acts,
        }
        if s.get("focus") in present:
            shot["focus"] = s["focus"]
        elif shot["size"] != "wide":
            # a medium, close or insert needs a subject to frame
            shot["focus"] = next(iter(acts), present[0])
        if s.get("impact") is True:
            shot["impact"] = True
        fx = _pick(s.get("fx"), _EFFECTS)
        if fx:
            shot["fx"] = fx
        shot_time = _pick(s.get("time"), _TIMES)
        if shot_time:
            shot["time"] = shot_time
        shots.append(shot)
        if len(shots) == _MAX_SHOTS:
            break

    return {
        "type": "story",
        "title": "",
        "place": _pick(raw.get("place"), _PLACES, default="meadow"),
        "time": time,
        "cast": scene_cast,
        "shots": finish_shots(shots, scene_cast),
    }


def finish_shots(shots, cast):
    """Order shots, make sure the first starts the beat and drop ones that start
    almost on top of each other. With none usable, a plain wide-then-medium
    plan keeps the beat watchable instead of leaving the camera frozen."""
    shots = sorted(shots, key=lambda s: s["at"])
    kept = []
    for s in shots:
        if kept and s["at"] - kept[-1]["at"] < 0.12:
            continue
        kept.append(s)
    if not kept:
        lead = cast[0]["id"]
        return [
            {"at": 0, "size": "wide", "angle": "eye", "move": "crane_up", "acts": {}},
            {"at": 0.45, "size": "medium", "angle": "eye", "move": "push_in", "focus": lead, "acts": {lead: {"expr": "smile"}}},
        ]
    kept[0]["at"] = 0
    return kept


def parse_story(text):
    """(cast, [(narration, scene or None)]) from the model's reply."""
    cast = []
    body = text
    if _CAST in text:
        _, _, rest = text.partition(_CAST)
        cast_text, _, body = rest.partition(_BEAT)
        body = _BEAT + body if body else ""
        cast = parse_cast(cast_text)
    beats = []
    time = "day"
    for block in body.split(_BEAT)[1:]:
        if _NARRATION not in block:
            continue
        head, _, narration = block.partition(_NARRATION)
        narration = " ".join(narration.split())
        if not narration:
            continue
        extras = {}
        for label, key in ((_HOOK, "hook"), (_ASK, "ask")):
            if label in head:
                before, _, after = head.partition(label)
                line, _, rest = after.partition("\n")
                extras[key] = " ".join(line.split()).strip("\"' ")[:90]
                head = before + rest
        delivery = ""
        if _DELIVERY in head:
            before, _, after = head.partition(_DELIVERY)
            delivery_line, _, rest = after.partition("\n")
            delivery = delivery_line.strip().lower().split(" ")[0].strip(".,;:") if delivery_line.strip() else ""
            head = before + rest
        scene_text = head.split(_SCENE, 1)[1] if _SCENE in head else head
        raw = parse_json_loose(scene_text)
        spec = normalize_story_scene(raw, cast, time) if raw else None
        if spec is None:
            logger.warning("Story beat had no usable scene; scene text began: %r", scene_text.strip()[:160])
        else:
            time = spec["time"]
        beats.append((narration, spec, delivery, extras))
    return cast, beats


def generate_story_beats(topic, length_minutes, style, complete, word_target, beat_count, headroom_tokens):
    """Returns (script, beats); parameters mirror generate_tutorial_beats so
    script_service can route to either the same way."""
    target_words = word_target(length_minutes)
    n = beat_count(length_minutes)
    per_beat = max(24, round(target_words / n))
    prompt = guide.prompt(topic, guide.pick_shape(topic), n, per_beat, target_words, round(length_minutes * 60 / n), style.get("notes"))
    text = complete(prompt, max_tokens=target_words * 3 + headroom_tokens + n * _SCENE_TOKENS_PER_BEAT)

    cast, parsed = parse_story(text)
    if not parsed:
        plain = " ".join(text.split())
        if not plain:
            raise RuntimeError("Story script generation returned nothing usable")
        parsed = [(plain, None, "", {})]

    beats = []
    for narration, spec, delivery, extras in parsed:
        if spec is None and cast:
            # keep the beat on the same stage with a plain camera plan, not a
            # points card that would break the story's look
            spec = {"type": "story", "title": "", "place": "meadow", "time": "day", "cast": cast[:3], "shots": finish_shots([], cast[:3])}
        beats.append({"text": narration, "scene": spec or fallback_scene(narration), "title": "", "delivery": delivery, **extras})
    _tighten(beats, target_words, complete)
    if style.get("programs"):
        _add_programs(beats, round(length_minutes * 60 / n), complete, headroom_tokens, style.get("notes"))
    script = "\n\n".join(b["text"] for b in beats)
    return script, beats


def _tighten(beats, target_words, complete):
    """The model sometimes writes far past the word count it was given, and a
    script that is 40% too long can only be fitted by rushing the voice. When
    the total is well over, one short call asks for each beat to be cut down,
    keeping the hook, the turn and the last line. Kept only if the beat count
    matches and the result really is shorter; otherwise the script is left as is."""
    total = sum(len(b["text"].split()) for b in beats)
    if len(beats) < 2 or total <= target_words * 1.25:
        return
    per_beat = max(12, round(target_words / len(beats)))
    numbered = "\n".join(f"{i}. {b['text']}" for i, b in enumerate(beats, 1))
    prompt = (
        f"These are the narration lines of a short video, one per beat. They total {total} words; the video must be about {target_words}. "
        f"Cut each line to about {per_beat} words, keeping the opening hook, the turn and the final line, in the same spoken style "
        f"(contractions, short sentences). Reply with exactly {len(beats)} lines, numbered the same way, and nothing else.\n\n{numbered}"
    )
    try:
        reply = complete(prompt, max_tokens=total * 3 + 800)
    except Exception:
        logger.warning("Tightening the script failed; keeping it as written")
        return
    lines = {}
    for m in re.finditer(r"(?m)^\s*(\d+)[.)]\s*(.+?)\s*$", reply):
        lines[int(m.group(1))] = m.group(2)
    if sorted(lines) != list(range(1, len(beats) + 1)):
        return
    new_total = sum(len(t.split()) for t in lines.values())
    if new_total >= total or new_total < target_words * 0.6:
        return
    for i, b in enumerate(beats, 1):
        b["text"] = lines[i]
    logger.info("Script tightened from %d to %d words (target %d)", total, new_total, target_words)


def _add_programs(beats, seconds, complete, headroom_tokens, notes=None):
    """Upgrade each beat with a model-written scene program. The program is
    checked at an estimated length now and baked at the real one when the
    package is built; the directed story scene stays attached as its fallback,
    so a beat whose program fails still renders as before."""
    from app.services.program.script import produce_programs
    from app.services.script_service import _complete_vision

    infos = []
    for b in beats:
        scene = b["scene"] if b["scene"].get("type") == "story" else {}
        infos.append({"text": b["text"], "seconds": seconds, "place": scene.get("place"), "time": scene.get("time"), "cast": scene.get("cast", [])})
    try:
        codes = produce_programs(infos, complete, _complete_vision, headroom_tokens, notes)
    except Exception:
        logger.exception("Scene programs failed; keeping the directed story scenes")
        return
    for b, code in zip(beats, codes):
        if code:
            b["scene"] = {"type": "program", "code": code, "fallback": b["scene"], "title": ""}
