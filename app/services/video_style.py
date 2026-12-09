# app/services/video_style.py

"""Adapt the whole video to what the user asked for.

The form has two free-text boxes: what the video is about (the brief) and what
kind of video they want ("funny explainer for kids", "serious documentary",
"cozy bedtime story"). There is no fixed list of types. One model call turns the
second box, in light of the first, into concrete choices that shape every stage:
how the narration sounds, how the scenes look and move, the music and the voice.
"""

import logging

from app.services.coded.spec import parse_json_loose
from app.services.templates import TEMPLATES

logger = logging.getLogger("ai_video_generator")

# Every video is told through the 3D storyteller; what changes is the style.
BASE_TEMPLATE = "storyteller_3d_custom"

MOODS = ["cinematic", "quirky", "ambient", "electronic", "happy"]
VOICES = ["Gregory", "Matthew", "Stephen", "Guy", "Brian", "Joanna", "Ruth", "Kendra", "Amy", "Ava", "Emma"]

_PROMPT = """A user wants an animated 3D video. They described what it is about and what type of video they want. Decide how to make it fit.

ABOUT: {brief}
TYPE OF VIDEO: {video_type}

Reply with JSON only:
{{
  "narration": "4-6 short rules for how the narration should sound and be structured to suit this type and subject (tone, humour or seriousness, vocabulary, pacing, how it opens and ends)",
  "visuals": "3-5 short rules for how it should look and move (lighting and time of day, colour mood, camera energy, how big or small the shots are, what the world and characters feel like)",
  "music": one of {moods},
  "voice": one of {voices} (men: Gregory warm and steady, Matthew, Stephen, Guy energetic, Brian casual and approachable; women: Joanna, Ruth, Kendra, Amy, Ava expressive and engaging, Emma cheerful and conversational; pick what suits the type)
}}"""


def _text(value):
    if isinstance(value, list):
        value = " ".join(str(v) for v in value)
    return str(value or "").strip()[:900]


def style_for(brief, video_type, complete):
    """A style dict (the base storyteller template plus this video's adjustments).
    Never raises: if the model call fails the video still gets made, with the
    user's own words as the style note."""
    style = dict(TEMPLATES[BASE_TEMPLATE])
    video_type = (video_type or "").strip()
    if not video_type:
        return style

    narration = visuals = ""
    try:
        raw = parse_json_loose(complete(
            _PROMPT.format(brief=brief, video_type=video_type, moods=", ".join(MOODS), voices=", ".join(VOICES)),
            max_tokens=1500,
        )) or {}
        narration, visuals = _text(raw.get("narration")), _text(raw.get("visuals"))
        if raw.get("music") in MOODS:
            style["music_mood"] = raw["music"]
        if raw.get("voice") in VOICES:
            style["voice"] = raw["voice"]
    except Exception as exc:
        logger.warning("Style step failed (%s); using the type as written", exc)
    style["notes"] = (
        f'The user asked for this type of video: "{video_type}". Everything must feel like that.\n'
        + (f"Narration style:\n{narration}\n" if narration else "")
        + (f"Visual style:\n{visuals}\n" if visuals else "")
    )
    return style
