# app/services/script_service.py

import logging
import re

from openai import OpenAI

from app.config import (
    CEREBRAS_API_KEY,
    GOOGLE_API_KEY,
    GOOGLE_API_KEY_2,
    GROQ_API_KEY,
    HUGGINGFACE_API_KEY,
    MODAL_LLM_MODEL,
    MODAL_LLM_TOKEN,
    MODAL_LLM_URL,
    OPENROUTER_API_KEY,
    TTS_ENGINE,
)
from app.services.templates import get_template

logger = logging.getLogger("ai_video_generator")

# Free-tier quota is metered per (key, model), not per key - so every model
# listed under a key is its own separate daily allowance. Exhausting one model
# therefore costs us that model's quota, not the whole key's, and we just move
# down the list. Ordered fastest/highest-quality first within each provider.
#
# `extra` carries the provider's reasoning-suppression knob. Most of these are
# reasoning models that, left alone, spend the entire token budget on hidden
# chain-of-thought and then emit that thinking as the answer ("We need to
# produce a script about...") or return nothing at all. Measured on the real
# prompts: gpt-oss-120b went from 373 reasoning tokens to 6 with effort=low,
# and nemotron went from unusable to a clean 244-word script with exclude.
_PROVIDERS = [
    # Our own model on Modal: unmetered by free-tier quotas and able to see images,
    # so it serves both the writing calls and the frame critic. Skipped when unset.
    {
        "name": "modal",
        "base_url": MODAL_LLM_URL or "",
        "api_key": MODAL_LLM_TOKEN if (MODAL_LLM_URL and MODAL_LLM_MODEL) else None,
        "models": [MODAL_LLM_MODEL] if MODAL_LLM_MODEL else [],
        "extra": {"reasoning_effort": "low"},
        "vision": True,
    },
    {
        "name": "groq",
        "base_url": "https://api.groq.com/openai/v1",
        "api_key": GROQ_API_KEY,
        "models": [
            "openai/gpt-oss-120b",
            "openai/gpt-oss-20b",
            "qwen/qwen3.8-27b",
            "qwen/qwen3.6-27b",
        ],
        "extra": {"reasoning_effort": "low"},
    },
    {
        "name": "google-gemini-1",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "api_key": GOOGLE_API_KEY,
        "models": [
            "gemini-3.8-flash",
            "gemini-3.5-flash",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
        ],
        "extra": {},
        "vision": True,
    },
    {
        "name": "google-gemini-2",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "api_key": GOOGLE_API_KEY_2,
        "models": [
            "gemini-3.8-flash",
            "gemini-3.5-flash",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
        ],
        "extra": {},
        "vision": True,
    },
    {
        "name": "openrouter",
        "base_url": "https://openrouter.ai/api/v1",
        "api_key": OPENROUTER_API_KEY,
        "models": [
            "nvidia/nemotron-3-super-120b-a12b:free",
            "google/gemma-4-31b-it:free",
            "google/gemma-4-26b-a4b-it:free",
        ],
        "extra": {"extra_body": {"reasoning": {"effort": "low", "exclude": True}}},
    },
    {
        "name": "huggingface",
        "base_url": "https://router.huggingface.co/v1",
        "api_key": HUGGINGFACE_API_KEY,
        "models": ["openai/gpt-oss-120b:groq", "openai/gpt-oss-20b:groq"],
        "extra": {"reasoning_effort": "low"},
    },
    # Cerebras' free tier now requires a card on file (confirmed via a real 402
    # Payment Required response) - kept last as a no-op unless a funded key
    # shows up, rather than silently dropped.
    {
        "name": "cerebras",
        "base_url": "https://api.cerebras.ai/v1",
        "api_key": CEREBRAS_API_KEY,
        "models": ["gpt-oss-120b"],
        "extra": {"reasoning_effort": "low"},
    },
]

# Reasoning models that slip their scratchpad into the answer always open by
# restating the task back at us. Catching that here means a leak costs us one
# wasted model rather than shipping a video whose narration is the model
# talking to itself about writing narration.
_META_PREFIXES = (
    "we need",
    "we must",
    "we have to",
    "we should",
    "the user wants",
    "the user is asking",
    "the user asked",
    "let me",
    "i need to",
    "i should",
    "first, i",
    "okay,",
    "alright,",
)


def _looks_like_reasoning(text: str) -> bool:
    return text.strip().lower().startswith(_META_PREFIXES)


def _complete(prompt: str, max_tokens: int) -> str:
    errors = []
    for provider in _PROVIDERS:
        if not provider["api_key"]:
            continue
        client = OpenAI(api_key=provider["api_key"], base_url=provider["base_url"])
        for model in provider["models"]:
            label = f"{provider['name']}/{model}"
            try:
                response = client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    max_tokens=max_tokens,
                    **provider["extra"],
                )
                content = response.choices[0].message.content
                if response.choices[0].finish_reason == "length" and (
                    not content or not content.strip() or provider["name"] == "modal"
                ):
                    # a reasoning model spent the budget thinking (empty answer) or
                    # was cut off mid-answer: give it room once. Only our own
                    # model is retried when partly written, since a free-tier
                    # provider's retry would cost quota.
                    logger.warning("%s ran out of tokens while thinking (%d); retrying with more", label, max_tokens)
                    response = client.chat.completions.create(
                        model=model,
                        messages=[{"role": "user", "content": prompt}],
                        max_tokens=min(max_tokens * 3, 32000),
                        **provider["extra"],
                    )
                    content = response.choices[0].message.content
                if not content or not content.strip():
                    errors.append(f"{label}: empty response")
                    logger.warning("%s returned an empty answer (finish_reason=%s)", label, response.choices[0].finish_reason)
                    continue
                if _looks_like_reasoning(content):
                    errors.append(f"{label}: returned reasoning instead of an answer")
                    logger.warning("%s leaked reasoning into content, trying next", label)
                    continue
                logger.info("Script generated via %s", label)
                return content
            except Exception as exc:
                errors.append(f"{label}: {exc}")
                logger.warning("Provider %s failed, trying next: %s", label, exc)

    raise RuntimeError(f"All LLM providers failed: {'; '.join(errors)}")


def _complete_vision(prompt: str, image_jpeg: bytes, max_tokens: int) -> str:
    """Like _complete, with one image attached, tried only on providers whose
    models can see. Used by the scene critic to look at rendered frames."""
    import base64

    url = "data:image/jpeg;base64," + base64.b64encode(image_jpeg).decode()
    errors = []
    for provider in _PROVIDERS:
        if not provider.get("vision") or not provider["api_key"]:
            continue
        client = OpenAI(api_key=provider["api_key"], base_url=provider["base_url"])
        for model in provider["models"]:
            label = f"{provider['name']}/{model}"
            try:
                response = client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": url}},
                    ]}],
                    max_tokens=max_tokens,
                    **provider["extra"],
                )
                content = response.choices[0].message.content
                if content and content.strip():
                    logger.info("Vision review via %s", label)
                    return content
                errors.append(f"{label}: empty response")
            except Exception as exc:
                errors.append(f"{label}: {exc}")
                logger.warning("Vision provider %s failed, trying next: %s", label, exc)
    raise RuntimeError(f"All vision providers failed: {'; '.join(errors)}")


# Measured narration pace per engine (real audio duration / word count from a
# test script), not a generic "average speaking rate" assumption. The model has
# no way to know how fast the TTS engine will read its output, and defaults to
# a much faster implicit pace (~200 wpm) than gTTS's real one - giving it a raw
# "N minutes" target overshot by 1.6x, which is what made a 3-minute request
# render as 4:54. The word count has to be derived from the pace of whichever
# engine actually speaks it, so switching engines without remeasuring here
# brings that bug straight back.
_WORDS_PER_MINUTE_BY_ENGINE = {
    "gtts": 120,
    "pyttsx3": 120,
    # Measured end-to-end on real generated scripts for the configured voice
    # (long-form Gregory). This only sets the word count asked of the model -
    # the delivered length is trued up afterwards by fitting the speaking rate
    # in tts_service - so it needs to be close enough to keep that fitted rate
    # inside its clamp, not exact.
    "polly": 127,
    "elevenlabs": 140,
    # Edge neural voices, per-beat delivery with pauses: measured at about 145 wpm
    # on real scripts (the model also overshoots its target by ~15%), so 135 is
    # asked for to land near the requested length without rushing the voice.
    "edge": 135,
}

WORDS_PER_MINUTE = _WORDS_PER_MINUTE_BY_ENGINE.get(TTS_ENGINE, 120)

def _compensated_word_target(length_minutes):
    """Ask for fewer words than the arithmetic suggests, because the model
    reliably overruns the number it's given - and overruns it further the
    larger the number gets. Measured against real generations: +6% at 2
    minutes, +11% at 3, +15% at 5. Asking for the raw target therefore drifts
    a 5-minute video nearly a minute long, so the known overshoot is divided
    back out here. The correction has to taper to nothing at the short end -
    a flat per-minute rate over-corrected a 2-minute script into 1:47."""
    expected_overshoot = 0.03 * (length_minutes - 1)
    return round(length_minutes * WORDS_PER_MINUTE / (1 + expected_overshoot))


_SCRIPT_MARKER = "===SCRIPT==="
_KEYWORDS_MARKER = "===KEYWORDS==="
_LIST_MARKER = re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+")

# Reasoning models bill their hidden thinking against the same max_tokens as
# the answer, and this prompt provokes a lot of it - a 4-minute script spent
# 2487 tokens reasoning and had 400 left to write with, so it stopped
# mid-sentence and the video came out 1:00 instead of 4:00. reasoning_effort
# "low" does not hold it down on a prompt with this many constraints, so the
# budget carries the thinking instead. Unused headroom costs nothing.
_REASONING_HEADROOM_TOKENS = 4000

_BEAT_MARKER = "===BEAT==="
_PHRASE_LABEL = "PHRASE:"
_NARRATION_LABEL = "NARRATION:"
_ARCHIVAL_LABEL = "ARCHIVAL:"


def _archival_instructions(style):
    """Only the documentary style looks for photographs of real subjects, so
    only it gets asked for them - a comic monologue has no real person to
    photograph, and asking anyway just invites the model to invent one."""
    if not style["use_archival"]:
        return ""
    return f"""
Each beat also gets an {_ARCHIVAL_LABEL} line naming the real person, event, place or object that beat is about, if there is one - this is searched against a photo archive, so here proper nouns are exactly what's wanted ("Sachin Tendulkar", "Wankhede Stadium", "Gutenberg printing press"). Write "none" when the beat is about something general with no specific subject to photograph.
- Like the search phrase, this is looked up with no other context, so it has to identify the subject on its own: "2011 Cricket World Cup final", not "2011 World Cup final", which returns the rugby one.
- When the video follows one person or organisation, put that name in every {_ARCHIVAL_LABEL} line, even where the beat is about an event: "Sachin Tendulkar 1998 South Africa tour", because "1998 South Africa tour" on its own returns a US presidential visit.
"""


def _archival_format_line(style):
    return f"{_ARCHIVAL_LABEL} <real subject, or none>\n" if style["use_archival"] else ""


def _beat_count(length_minutes):
    """Enough beats that the footage keeps up with the narration, few enough
    that the model actually writes all of them.

    Nine is where compliance stops: asked for nine the model writes nine, and
    asked for ten it writes five and quits mid-story. Longer videos therefore
    get more words per beat rather than more beats. Cut frequency doesn't
    depend on this, since shots are subdivided within each beat.
    """
    return max(4, min(9, length_minutes * 3))


def generate_script_and_keywords(topic, length_minutes=2, template=None, style=None):
    """Generate the narration already divided into beats, each carrying the
    search phrase for what should be on screen while it's spoken.

    Returns (full_script, beats) where each beat is {"text", "phrase"}.

    Asking for one set of phrases for the whole video meant footage had no
    relationship to what was being said at any given moment - a tribute to a
    cricketer played forest footage under the line about the World Cup. Tying
    each phrase to the beat it illustrates is what lets the render place a
    clip during the narration it actually matches.

    Phrases have to stay generic: stock libraries have no footage of specific
    people or events, so a phrase naming one returns something unrelated
    rather than nothing.
    """
    style = style or get_template(template)
    if style.get("render") in ("coded", "browser"):
        if style.get("script") == "story":
            from app.services.story_script import generate_story_beats as generate_beats
        else:
            from app.services.tutorial_script import generate_tutorial_beats as generate_beats

        return generate_beats(
            topic, length_minutes, style,
            complete=_complete,
            word_target=_compensated_word_target,
            beat_count=_beat_count,
            headroom_tokens=_REASONING_HEADROOM_TOKENS,
        )

    target_words = _compensated_word_target(length_minutes)
    beats = _beat_count(length_minutes)
    per_beat_words = max(20, round(target_words / beats))
    prompt = f"""
Write exactly {beats} beats of a YouTube {style['label'].lower()} voiceover script about: {topic}

Each beat is approximately {per_beat_words} words of narration ({target_words} words total). Write all {beats} beats and give each one its full {per_beat_words} words - do not stop early because the story feels finished. Read end to end the beats are one continuous script; a listener should not hear where one ends and the next begins.

Each beat also gets a stock-footage search phrase for what is ON SCREEN while it is spoken:
- 2-4 words naming concrete filmable things: objects, places, actions, nature, settings
- It must match what THAT beat is talking about
- Never a proper noun - stock libraries hold no footage of specific people or events, so describe the generic scene ("cricket stadium crowd", never "Sachin Tendulkar")
- Each phrase is searched on its own with no other context, so name the subject in every one. For a cricket story write "cricket crowd cheering", not "crowd cheering" - the bare phrase returns football and rugby instead.
{style['visuals'].strip()}

{_archival_instructions(style)}{style['narration']}- Vary sentence length so it doesn't read as a monotonous run of short sentences
- Narration text only: no scene descriptions, no speaker labels, no brackets, no "cut to"

Reply in exactly this format, with no other text:
{_BEAT_MARKER}
{_PHRASE_LABEL} <search phrase>
{_archival_format_line(style)}{_NARRATION_LABEL} <narration for this beat>
{_BEAT_MARKER}
{_PHRASE_LABEL} <search phrase>
{_archival_format_line(style)}{_NARRATION_LABEL} <narration for this beat>
"""
    text = _complete(prompt, max_tokens=target_words * 3 + _REASONING_HEADROOM_TOKENS)
    return _parse_beats(text, topic)


def _parse_beats(text, topic):
    beats = []
    for block in text.split(_BEAT_MARKER)[1:]:
        phrase = narration = archival = ""
        collecting = None
        for line in block.splitlines():
            stripped = _LIST_MARKER.sub("", line).strip()
            if stripped.upper().startswith(_PHRASE_LABEL):
                phrase = stripped[len(_PHRASE_LABEL):].strip()
                collecting = "phrase"
            elif stripped.upper().startswith(_ARCHIVAL_LABEL):
                archival = stripped[len(_ARCHIVAL_LABEL):].strip()
                collecting = "archival"
            elif stripped.upper().startswith(_NARRATION_LABEL):
                narration = stripped[len(_NARRATION_LABEL):].strip()
                collecting = "narration"
            elif stripped and collecting == "narration":
                # Narration that wrapped onto its own lines.
                narration = f"{narration} {stripped}".strip()

        if narration:
            if archival.lower() in {"none", "n/a", "-", ""}:
                archival = ""
            beats.append(
                {"text": narration, "phrase": phrase or topic, "archival": archival}
            )

    if not beats:
        # Model ignored the format. Rather than spend another provider's quota
        # retrying, fall back to the old whole-script behaviour: usable video,
        # just without beat-aligned footage.
        fallback = text.split(_SCRIPT_MARKER, 1)[-1].split(_KEYWORDS_MARKER, 1)[0].strip()
        if not fallback:
            raise RuntimeError("Script generation returned no usable narration")
        return fallback, [{"text": fallback, "phrase": topic, "archival": ""}]

    script = "\n\n".join(beat["text"] for beat in beats)
    return script, beats


def generate_script(topic, length_minutes=2):
    script, _ = generate_script_and_keywords(topic, length_minutes=length_minutes)
    return script
