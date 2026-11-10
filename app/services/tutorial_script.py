# app/services/tutorial_script.py

"""Script generation for the animated tech-tutorial category.

Instead of a search phrase per beat (which picks stock footage), each beat
carries a scene spec - JSON describing a diagram, terminal session or code
listing - that the coded renderer draws. The model describes what should
appear; it never draws, which is why the output stays consistent and doesn't
depend on a free-tier model's ability to produce good SVG.
"""

import logging

from app.services.coded.spec import normalize_scene, parse_json_loose

logger = logging.getLogger("ai_video_generator")

_BEAT = "===BEAT==="
_SCENE = "SCENE:"
_NARRATION = "NARRATION:"

# Reasoning plus a JSON scene per beat: each spec runs a few hundred tokens,
# on top of the narration itself.
_SCENE_TOKENS_PER_BEAT = 380

_PROMPT = """
Write an animated engineering tutorial about: {topic}

It has exactly {beats} beats. Each beat is a SCENE (an animation drawn by code while the beat plays) and the NARRATION spoken over it. Each beat's narration is about {per_beat_words} words ({target_words} total) and plays for roughly {per_beat_seconds} seconds - write all {beats}, do not stop early.

How to teach:
- One idea per beat, building up: what it is and why it exists, how it works, a concrete example, a common pitfall or fix, a short recap.
- The scene and the narration tell the same story, in the same order: a scene's steps happen in the order the narration mentions them.
- Spoken language, read aloud by a voice: no markdown, no symbols that sound wrong spoken. Don't read commands out character by character - say what they do; the scene shows the exact text.

Accuracy and consistency - this matters more than anything else, because viewers will copy what they see:
- Narration and scene must agree exactly: the same numbers, names, ports and commands in both. If the narration says port 8081, the scene shows 8081.
- Only state what you are certain is true. Only use commands, flags and config keys that really exist, and never attribute behaviour to an option unless that is its documented purpose (for example a restart policy does not wait for a port to be free, and docker compose does not either). If unsure of a detail, leave it out: a short correct tutorial beats a long one with a false claim.
- Explain ONE consistent mechanism and name it. Do not mix variants of a pattern (for example cache-aside, where the app talks to the database itself, versus read-through, where the cache does).
- A "terminal" scene holds only real shell commands and realistic output. SQL, Redis commands and Python are not shell commands: show them in a "code" scene, or use the real CLI (redis-cli, psql).
- Recommend safe, standard practice: for example stop a process with a plain kill before kill -9, and say why.
- Never describe the screen ("a diagram shows", "as you can see", "in this scene"). Teach the idea directly; the picture speaks for itself.
- Use realistic values in terminal output: container and image IDs are lowercase hex, PIDs are plain numbers, timestamps look like real ones.

Scene types - pick whichever SHOWS the idea best, and vary them across the video:
- "flow": components exchanging messages. {{"type":"flow","title":"Cache hit","nodes":[{{"id":"app","label":"App","kind":"service"}},{{"id":"cache","label":"Redis","kind":"cache","sub":":6379"}},{{"id":"db","label":"Postgres","kind":"database"}}],"edges":[["app","cache"],["cache","db"]],"steps":[{{"send":["app","cache"],"label":"GET user:42","note":"Check the cache first."}},{{"send":["cache","app"],"label":"value","result":"hit","note":"Found it: no database trip."}}]}}
  2-6 nodes. node kind: client, service, cache, database, queue, container, image, network, external. Each step moves one packet: "send":[from_id,to_id], optional "label" (the request or response, max 16 chars), optional "result" (hit, miss, ok, error, warn), and a "note" sentence for the viewer. Use "highlight":node_id for a step with no packet.
- "terminal": a shell session. {{"type":"terminal","title":"Fix: port in use","lines":[{{"cmd":"docker run -p 8080:80 nginx"}},{{"out":"Bind for 0.0.0.0:8080 failed: port is already allocated","kind":"error","note":"Another process owns port 8080."}},{{"cmd":"lsof -i :8080"}}]}}
  Output "kind": info, ok, error, warn, dim. Output must look realistic. Max 10 lines.
- "code": a file. {{"type":"code","title":"Order matters","filename":"Dockerfile","language":"dockerfile","lines":[{{"text":"FROM node:20"}},{{"text":"COPY package.json .","note":"Copied first so this layer caches."}}]}}
  language: dockerfile, yaml, bash, python, js, json. Max 10 lines of at most 40 characters.
- "stack": layers built bottom to top. {{"type":"stack","title":"Image layers","layers":[{{"label":"FROM node:20","tag":"base"}},{{"label":"RUN npm ci","tag":"cached","note":"Reused from cache."}}]}}  tag examples: base, cached, rebuilt, writable.
- "compare": two approaches side by side. {{"type":"compare","title":"VM vs container","left":{{"label":"VM","items":["Own OS"]}},"right":{{"label":"Container","items":["Shares kernel"]}},"verdict":"Containers are lighter."}}  Up to 5 short items per side.
- "points": key points, for the final recap only. {{"type":"points","title":"Takeaways","items":["Cache what is read often"]}}

Give every scene enough to happen across those {per_beat_seconds} seconds: a "flow" 3 to 6 steps, a "terminal" 4 to 8 lines, a "code" 5 to 9 lines, a "stack" 4 to 6 layers, a "compare" 3 to 5 items per side. A scene that finishes early leaves the viewer watching a frozen screen.

Scene rules: keep text short (titles max 36 characters, node labels max 16, notes max 80, bullet items max 60); every id used in "edges", "send" or "highlight" must be a node id. Open with a "flow", "stack" or "compare" scene that shows the core idea straight away (no title card), and finish with "points". To show a config file or any multi-line file use a "code" scene - never create files inside a "terminal" scene with heredocs.
Each SCENE must be a single line of valid, compact JSON.

Reply in exactly this format and nothing else:
{beat}
SCENE: <the scene JSON>
NARRATION: <narration for this beat>
{beat}
SCENE: <the scene JSON>
NARRATION: <narration for this beat>
"""


def build_prompt(topic, beats, per_beat_words, target_words, per_beat_seconds):
    return _PROMPT.format(
        topic=topic, beats=beats, per_beat_words=per_beat_words,
        target_words=target_words, per_beat_seconds=per_beat_seconds, beat=_BEAT,
    )


def parse_tutorial_beats(text):
    """[(narration, scene spec or None)] from the model's reply. A beat whose
    scene is unusable keeps its narration and gets None, which the renderer
    replaces with a key-points card - one bad scene shouldn't cost the beat."""
    beats = []
    for block in text.split(_BEAT)[1:]:
        if _NARRATION not in block:
            continue
        head, _, narration = block.partition(_NARRATION)
        narration = " ".join(narration.split())
        if not narration:
            continue
        scene_text = head.split(_SCENE, 1)[1] if _SCENE in head else head
        raw = parse_json_loose(scene_text)
        spec = normalize_scene(raw, narration) if raw else None
        if spec is None:
            logger.warning(
                "Tutorial beat had no usable scene (parsed=%s type=%r); scene text began: %r",
                raw is not None,
                raw.get("type") if isinstance(raw, dict) else None,
                scene_text.strip()[:160],
            )
        beats.append((narration, spec))
    return beats


def generate_tutorial_beats(topic, length_minutes, style, complete, word_target, beat_count,
                            headroom_tokens):
    """Returns (script, beats). `complete` and the sizing helpers come from
    script_service, which owns provider fallback and the length calibration -
    passed in rather than imported to keep the two modules from importing each
    other."""
    target_words = word_target(length_minutes)
    n = beat_count(length_minutes)
    per_beat = max(24, round(target_words / n))
    prompt = build_prompt(topic, n, per_beat, target_words, round(length_minutes * 60 / n))
    text = complete(prompt, max_tokens=target_words * 3 + headroom_tokens + n * _SCENE_TOKENS_PER_BEAT)

    parsed = parse_tutorial_beats(text)
    if not parsed:
        # The model ignored the format. Salvage what's readable as one beat so
        # the job still produces a video rather than failing on formatting.
        plain = " ".join(text.split())
        if not plain:
            raise RuntimeError("Tutorial script generation returned nothing usable")
        parsed = [(plain, None)]

    beats = []
    for narration, spec in parsed:
        beats.append({"text": narration, "scene": spec, "title": (spec or {}).get("title", "")})
    script = "\n\n".join(b["text"] for b in beats)
    return script, beats
