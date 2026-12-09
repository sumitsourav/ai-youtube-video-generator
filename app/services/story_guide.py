# app/services/story_guide.py

"""Storytelling craft for the 3D storyteller category, written as guidance for
the script model and as the vocabulary its output is validated against.

The ideas here (story shapes, how a short script should be paced, how to
choose camera moves, performances and colour) are our own wording of common
short-form storytelling practice. The skill collection at
github.com/fahniazz/claude-shorts-skills (MIT) was the starting point for
what to cover; nothing is copied from it.
"""

PLACES = ["meadow", "village", "workshop", "riverside", "castle", "railway", "city", "valley", "desert", "snow", "harbor", "office", "lab"]
# Where each is, for the writer: pick the setting the story is actually set in.
PLACE_NOTES = (
    "meadow (open countryside), village (houses and a lane), workshop (indoors: a workbench and tools), riverside (a river bank), castle (a medieval keep), "
    "railway (a track and signals), city (a street of tall buildings and traffic), valley (mountains with a wide river: good for dams and bridges), "
    "desert (sand, dunes, cacti, mesas), snow (a snowy pine forest), harbor (a pier, boats and a lighthouse), office (indoors: desks, computers, servers), "
    "lab (indoors: a research lab with screens and equipment)"
)
TIMES = ["day", "golden", "night", "amber", "heat"]
ROLES = ["person", "townsfolk", "kid", "parent", "officer", "soldier"]
HATS = ["none", "hair", "cap", "tophat", "bonnet", "shako", "hardhat", "helm", "dome", "police", "caping", "crown", "diadem", "bowler", "straw", "rail", "mop", "hijab", "blangkon"]
# What each hat looks like, for the writer: it picks one that fits the character's job and world.
HAT_NOTES = (
    "none (bare head), hair (shows hair: set \"hair\"), cap (a baseball-style cap), tophat (formal, old-fashioned), bonnet (an old-fashioned woman's bonnet), "
    "shako (a military dress hat), hardhat (a construction hard hat: engineers, builders, miners; set \"hatColor\" yellow or orange), helm (an old metal helmet with a plume: knights, ancient guards), dome (a domed metal helmet with a spike: old-world soldiers), "
    "police (a police or guard cap), caping (a conical straw field hat: farmers), crown, diadem (a small crown: royalty), bowler (a bowler hat: clerks, detectives), "
    "straw (a straw sun hat), rail (a railway cap: conductors, drivers), mop (a big curly mop of hair), hijab (a headscarf), blangkon (a batik headcloth)"
)
# Per-character appearance the writer may set, beyond role and hat.
LOOK_FIELDS = (
    '"skin" (a hex colour, from pale #fbeadf to deep #8a5a3a), "color" (jacket or coat hex), "pants" (hex), "boots" (hex), "hatColor" (hex), '
    '"hair" (hex), "hairdo" ("bun" or "braid"), "beard" (hex), "moustache" (hex), "glasses" (true), "build" ("kid", "adult", "stout" or "tall")'
)
EXPRESSIONS = [
    "neutral", "smile", "joy", "biggrin", "smug", "sly", "slygrin", "wink", "idea", "aha", "awe", "determined",
    "skeptic", "suspicious", "confused", "bored", "sheepish", "fake_smile", "worried", "sad", "cry", "shock",
    "fear", "terror", "angry", "furious", "disgust",
]
ARMS = ["point", "up", "hips", "fold", "shrug", "fist", "hug"]
SIZES = ["wide", "medium", "close", "insert"]
ANGLES = ["eye", "low", "high", "dutch"]
EFFECTS = ["burst", "puff", "stars", "ring"]
MOVES = ["hold", "push_in", "pull_back", "crane_up", "low_track", "orbit", "whip", "snap_zoom"]

# ---------------------------------------------------------------------------
# story shapes
# ---------------------------------------------------------------------------

SHAPES = {
    "chain": (
        "THE CHAIN REACTION - a small cause that snowballs. Open on an ordinary moment and one small "
        "decision. Each beat is the direct consequence of the one before, and each is bigger than the last "
        "(never 'and then': always 'so' or 'but'). The peak is the point where it can no longer be undone. "
        "Close on the lesson the chain proves, stated in one plain sentence."
    ),
    "reveal": (
        "THE HIDDEN TRUTH - something everyone believes, and the moment it breaks. Open with the belief, "
        "stated confidently. Plant one small detail that doesn't fit. Follow that detail, letting the doubt "
        "grow, until the real explanation lands. Save the explanation for the last third; the viewer should "
        "be leaning forward before they get it. Close by showing the old belief, now seen differently."
    ),
    "climb": (
        "THE LONG ODDS - someone who should lose, and how they didn't. Open on what they lack. Give them one "
        "clear goal. Make the first attempt fail for a reason that teaches something, then change the "
        "method (not just the effort). The win comes from the new method, so the audience can state why it "
        "worked. Close on what it cost or what changed."
    ),
    "layers": (
        "THE DEFENCE IN DEPTH - for how a system protects itself or gets broken. Introduce the threat first "
        "so the stakes are felt. Then bring in each defence as its own beat: what it stops, and the clever "
        "way something still slipped past it, which is why the next layer exists. End with the layers "
        "working together, so no single failure is fatal."
    ),
}

# ---------------------------------------------------------------------------
# prompt text
# ---------------------------------------------------------------------------

SCRIPT_RULES = """\
Script craft - follow all of these:
- HOOK: the first sentence must make a stranger stop scrolling. Start in the middle of something happening or with a claim that seems wrong. Never start with a greeting, a throat-clearing intro, or "Today we'll look at".
- ONE STORY, ONE QUESTION: pick the single thing the viewer wants answered and make every beat serve it. Cut anything that is merely interesting.
- CAUSE, NOT SEQUENCE: link beats with "so", "but" and "because". If two beats could be swapped without changing the story, they are not a story yet.
- RAISE THE STAKES: each beat should feel riskier, stranger or more costly than the one before. The quietest beat belongs at the start.
- CONCRETE OVER ABSTRACT: name a person, an object, a number, a place. "A baker lost 4 hundred loaves" beats "a business suffered losses".
- SPOKEN, NOT WRITTEN: this is read aloud to someone scrolling. Use contractions (it's, didn't, here's), speak to "you" now and then, keep sentences to about 14 words or fewer and one idea each, and mix in an occasional very short sentence for punch. Ask one real question out loud somewhere in the middle ("So why didn't it fall?"). Read it aloud in your head; if you run out of breath, split it. Write numbers the way you'd say them ("about four hundred", not "400").
- A TURN: somewhere in the back half, the story must change direction - a reversal, a reveal or a cost. A straight line is a list.
- LAND IT: finish on a clear final image or a single sentence the viewer will repeat. No summary of what you just said, no "so remember", no "like and subscribe".
- TRUE FACTS ONLY: this is a retelling, so every name, number and claim must be something you are certain of. If you are not sure of a detail, make it general ("a few hundred") or leave it out. Never invent quotes from real people.
- The narration is only words to be spoken: no stage directions, speaker labels, brackets or emoji."""

DIRECTING_RULES = """\
Directing - each beat is a short scene with a place, a light, the characters present and 2-4 shots:
- Each beat's shots divide its time: "at" is when the shot begins as a fraction of the beat (the first is 0, the rest ascending). Cut when the narration changes subject, not on a timer.
- Match the shot to the line. Establish where we are with a "wide". Use a "medium" for people talking or reacting. Use a "close" only for a feeling or a reveal, and save it - used on every beat it stops meaning anything. Use an "insert" for an important object.
- PACE: this is a short for people who scroll fast. Change the picture at least every 3 seconds on average (a new shot, a new angle, or a new action), and give every beat at least 2 shots. Never leave a static wide on screen for a whole beat.
- Move the camera for a reason: "push_in" when tension or attention builds; "pull_back" to reveal the bigger picture or show isolation; "crane_up" to show scale or rising consequence; "low_track" to follow movement; "orbit" for a heroic or important figure; "whip" or "snap_zoom" for a sudden surprise; "hold" when stillness is the point. A beat that is all "hold" is dull; one that is all movement is exhausting.
- Angle carries power: "low" makes someone imposing, "high" makes them small or trapped, "dutch" is for panic or things being wrong. Default to "eye".
- Set "impact": true on the one shot where something hits, crashes or is revealed - the camera shakes and a comic burst pops beside the character. Use it once or twice in the whole story, never more.
- A shot may also carry an "fx" comic card for its first moments: "burst" for a hit or a sudden idea, "puff" for a landing or a fast stop, "stars" for a dazed or stunned character, "ring" for an alarm or a shockwave. Use them sparingly; they only land when they are rare.
- Characters act through "acts": each key is a cast id and gives the expression, an arm gesture and optionally "to" (an x position, -4 to 4, to walk to). An act persists until changed, so only write what changes. Don't leave the focus character expressionless: a reaction shot is the whole point of a close-up.
- Vary expressions with the emotional beat: curiosity (confused, idea), pride (smug, joy), dread (worried, fear, terror), shock (shock, awe), anger (angry, furious), shame (sheepish, sad). Pair the arm to the feeling: "point" to accuse or direct, "up" for alarm, "fist" for resolve, "shrug" for helplessness, "hips" for confidence, "fold" for scepticism.
- "focus" is whose face or body the camera frames; leave it out for a wide that holds everyone.
- Colour tells the story's temperature through "time": "day" is normal and safe; "golden" is warmth, memory or a win; "night" is danger, secrets or loss; "amber" is a flashback or a private moment; "heat" is the peak of pressure. Move the mood on purpose across the story (for example day, then night as it goes wrong, then golden for the resolution). A beat inherits the previous beat's time unless it sets its own; a shot may also set "time" to change mid-beat."""

_FORMAT = """\
Reply in exactly this format and nothing else:
===CAST===
{{"cast":[{{"id":"a","role":"person","hat":"helm","color":"#f08a2c","pants":"#3b3f52","skin":"#c99067","beard":"#3a2a1a","build":"stout"}},{{"id":"b","role":"kid","hat":"cap","hatColor":"#3b72d9"}}]}}
===BEAT===
HOOK: <7 words or fewer: the on-screen text for the first two seconds>
DELIVERY: excited
SCENE: {{"place":"village","time":"day","present":["a","b"],"shots":[{{"at":0,"size":"wide","move":"crane_up","acts":{{"a":{{"expr":"smile"}}}}}},{{"at":0.5,"size":"medium","focus":"b","move":"push_in","acts":{{"b":{{"expr":"shock","arm":"up"}}}}}}]}}
NARRATION: <the words spoken during this beat>
===BEAT===
DELIVERY: <...>
SCENE: <the next scene as one line of compact JSON>
NARRATION: <...>

Cast rules: 2 to 4 characters. DESIGN EACH ONE FOR THIS STORY: who would really be there, given its subject, setting, era and the kind of video asked for? Give them a job and a world (an engineer on a dam, an astronaut, a baker, a medieval guard, a lab scientist, a farmer, a detective) and dress them to show it. Use role "person" for adults (their whole look is yours to set), "kid" for a child, and the other roles only for what they literally are. Per character you may set: "variant" (0-5), "hat" (one of {hats}), and these looks: {looks}. Always set "hat", "color", "pants" and "skin" so each character looks like their job and the cast is easy to tell apart (different colours and different silhouettes: one stout, one tall, one with a beard...). Characters are generic figures: a real person is represented by their job and outfit, never named on screen.
Places: {places}. Pick the place the story is actually set in (never default to meadow): {place_notes}. Times: {times}. Expressions: {expressions}. Arms: {arms}. Sizes: {sizes}. Angles: {angles}. Moves: {moves}. Effects: {effects}.
HOOK appears only in the first beat: a punchy line of seven words or fewer shown big on screen while the story opens (a bold claim or a question; never the whole first sentence). ASK appears only in the last beat, on its own line before NARRATION: one short question for viewers to answer in the comments ("ASK: Would you have spotted the crack?").
DELIVERY is how the narrator should say this beat, one word: calm (steady, explaining), excited (the hook, a win, a surprise), tense (building danger or doubt), dramatic (the reveal, the cost, the turn), playful (light, funny). Vary it with the story; the first beat is usually excited.
Every SCENE is one line of compact valid JSON. Use only the words listed above. Only cast ids may appear in "present", "focus" and "acts"."""


def prompt(topic, shape, beats, per_beat_words, target_words, per_beat_seconds, notes=None):
    story_shape = SHAPES.get(shape) or SHAPES["chain"]
    fmt = _FORMAT.format(
        roles=", ".join(ROLES), hats=HAT_NOTES, looks=LOOK_FIELDS, places=", ".join(PLACES), place_notes=PLACE_NOTES, times=", ".join(TIMES),
        expressions=", ".join(EXPRESSIONS), arms=", ".join(ARMS), sizes=", ".join(SIZES),
        angles=", ".join(ANGLES), moves=", ".join(MOVES), effects=", ".join(EFFECTS),
    )
    return f"""Write a short animated story for a vertical video about: {topic}

It is told in exactly {beats} beats. Each beat's narration is about {per_beat_words} words ({target_words} words total) and plays for roughly {per_beat_seconds} seconds - write all {beats}, do not stop early.

Story shape to use:
{story_shape}

{(notes + chr(10)) if notes else ''}{SCRIPT_RULES}

{DIRECTING_RULES}

{fmt}
"""


def pick_shape(topic):
    """A starting shape for the topic. The model may adapt it, but starting
    from a fitting shape beats a generic 'tell a story'."""
    t = topic.lower()
    if any(w in t for w in ("attack", "defen", "security", "protect", "hack", "firewall", "encrypt", "immune")):
        return "layers"
    if any(w in t for w in ("myth", "truth", "secret", "really", "mystery", "why do", "why does", "actually", "hidden")):
        return "reveal"
    if any(w in t for w in ("rise", "underdog", "from nothing", "comeback", "won", "beat", "overcame", "journey", "built")):
        return "climb"
    return "chain"
