# app/services/coded/spec.py

"""Turns whatever scene JSON a model produced into a spec the renderer can
draw, or None when there's nothing salvageable.

Model output is the least trustworthy input in the pipeline: ids that refer to
nodes that don't exist, titles three times too long for the frame, a "flow"
with no edges. Each of those is repaired here, in one place, so the scenes can
assume a clean spec and a bad generation costs one beat's visual rather than
the whole video.
"""

import json
import re

from app.services.coded import draw as d

_ALIASES = {
    "diagram": "flow", "architecture": "flow", "flowchart": "flow", "sequence": "flow",
    "layers": "stack", "layer": "stack",
    "comparison": "compare", "versus": "compare", "vs": "compare",
    "bullets": "points", "summary": "points", "takeaways": "points", "list": "points",
    "shell": "terminal", "cli": "terminal", "console": "terminal",
    "snippet": "code", "config": "code", "file": "code",
}
_KINDS = set(d.KIND_COLORS)
_RESULTS = {"hit", "miss", "ok", "error", "warn"}
_OUT_KINDS = {"info", "ok", "error", "warn", "dim"}


def _text(value, limit):
    value = re.sub(r"\s+", " ", str(value if value is not None else "")).strip()
    if len(value) <= limit:
        return value
    cut = value[: limit - 1]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(",;:") + "…"


def _verbatim(value, limit):
    """For terminal text, where spacing is the content: column alignment in
    `docker ps` or `lsof` output disappears if runs of spaces are collapsed."""
    value = str(value if value is not None else "").replace("\t", "    ").rstrip()
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "_", str(text).lower()).strip("_") or "node"


def _loads_repairing(candidate):
    """json.loads, deleting stray closing brackets the model tends to leave
    behind (`{"cmd":"x"}},{...`). The decoder reports where it stopped; if
    that's an unexpected `}` or `]`, drop it and try again."""
    for _ in range(8):
        try:
            return json.loads(candidate)
        except json.JSONDecodeError as err:
            pos = err.pos
            if 0 <= pos < len(candidate) and candidate[pos] in "}]":
                candidate = candidate[:pos] + candidate[pos + 1:]
                continue
            return None
    return None


def _balanced(candidate):
    """The candidate with its brackets made consistent: a closer that doesn't match
    the open one first closes the open one, a closer with nothing open is dropped,
    and anything still open at the end (a reply cut off or a forgotten `}`) is closed.
    Strings are skipped so brackets inside them don't count."""
    out, stack, in_str, esc = [], [], False, False
    pair = {"{": "}", "[": "]"}
    for ch in candidate:
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in pair:
            stack.append(pair[ch])
        elif ch in "}]":
            while stack and stack[-1] != ch:
                out.append(stack.pop())
            if not stack:
                continue
            stack.pop()
        out.append(ch)
    if in_str:
        out.append('"')
    out.extend(reversed(stack))
    return "".join(out)


def parse_json_loose(text):
    """json.loads that tolerates the usual model habits: code fences, a stray
    sentence before the object, trailing commas, doubled closing brackets."""
    if not text:
        return None
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.I)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        return None
    candidate = text[start:end + 1]
    no_comments = re.sub(r"(?m)^\s*//.*$|(?<=[,\[{\s])//[^\n\"]*$", "", candidate)
    no_commas = re.sub(r",\s*([}\]])", r"\1", no_comments)
    for attempt in (candidate, no_commas, re.sub(r",\s*([}\]])", r"\1", _balanced(no_commas))):
        parsed = _loads_repairing(attempt)
        if parsed is not None:
            return parsed
    return None


def normalize_scene(raw, narration=""):
    if not isinstance(raw, dict):
        return None
    kind = str(raw.get("type", "")).lower().strip()
    kind = _ALIASES.get(kind, kind)
    builder = _BUILDERS.get(kind)
    if not builder:
        return None
    try:
        spec = builder(raw)
    except (KeyError, TypeError, ValueError, AttributeError):
        return None
    if spec is None:
        return None
    spec["type"] = kind
    spec.setdefault("title", "")
    return spec


def fallback_scene(narration, title=""):
    """What a beat gets when its scene couldn't be used: the narration's own
    ideas as key points, so the screen still carries something.

    A single long sentence is split at its commas rather than cut off
    mid-clause, and fragments too short to stand alone are folded into the
    clause before them."""
    sentences = [x.strip() for x in re.split(r"(?<=[.!?])\s+", narration.strip()) if x.strip()]
    pieces = list(sentences)
    if len(pieces) < 3 and pieces:
        longest = max(range(len(pieces)), key=lambda i: len(pieces[i]))
        clauses = [c.strip() for c in re.split(r",\s+|;\s+", pieces[longest]) if c.strip()]
        merged = []
        for c in clauses:
            if merged and len(c) < 22:
                merged[-1] = f"{merged[-1]}, {c}"
            else:
                merged.append(c)
        pieces[longest:longest + 1] = merged
    items = [_text(x.rstrip(".,;"), 70) for x in pieces if x][:4]
    return {"type": "points", "title": _text(title, 40), "items": items or [_text(narration, 70)]}


# ---------------------------------------------------------------------------
# per-type builders
# ---------------------------------------------------------------------------

def _title(raw, limit=42):
    return _text(raw.get("title", ""), limit)


def _build_title(raw):
    title = _text(raw.get("title", ""), 70)
    if not title:
        return None
    return {"title": title, "subtitle": _text(raw.get("subtitle", ""), 100)}


def _build_points(raw):
    items = raw.get("items") or raw.get("points") or raw.get("bullets") or []
    items = [_text(i if not isinstance(i, dict) else i.get("text", ""), 84) for i in items]
    items = [i for i in items if i][:5]
    if not items:
        return None
    return {"title": _title(raw), "items": items}


def _build_flow(raw):
    nodes, seen = [], set()
    for n in raw.get("nodes") or []:
        if isinstance(n, str):
            n = {"label": n}
        label = _text(n.get("label") or n.get("name") or n.get("id") or "", 22)
        if not label:
            continue
        nid = _slug(n.get("id") or label)
        while nid in seen:
            nid += "_"
        seen.add(nid)
        kind = str(n.get("kind") or n.get("type") or "generic").lower()
        nodes.append({"id": nid, "label": label, "kind": kind if kind in _KINDS else "generic",
                      "sub": _text(n.get("sub") or n.get("subtitle") or "", 26)})
    nodes = nodes[:8]
    if len(nodes) < 2:
        return None
    ids = {n["id"] for n in nodes}
    by_label = {_slug(n["label"]): n["id"] for n in nodes}

    def ref(value):
        key = _slug(value)
        if value in ids:
            return value
        if key in ids:
            return key
        return by_label.get(key)

    steps = []
    for s in raw.get("steps") or []:
        if not isinstance(s, dict):
            continue
        send = s.get("send")
        if not send and (s.get("from") and s.get("to")):
            send = [s["from"], s["to"]]
        pair = None
        if isinstance(send, (list, tuple)) and len(send) == 2:
            a, b = ref(send[0]), ref(send[1])
            if a and b and a != b:
                pair = [a, b]
        step = {"note": _text(s.get("note", ""), 112), "label": _text(s.get("label", ""), 22)}
        if pair:
            step["send"] = pair
        result = str(s.get("result") or "").lower()
        if result in _RESULTS:
            step["result"] = result
        hl = ref(s.get("highlight")) if s.get("highlight") else None
        if hl:
            step["highlight"] = hl
        if s.get("color") in d.PALETTE:
            step["color"] = s["color"]
        if step.get("send") or step.get("highlight") or step["note"]:
            steps.append(step)
    steps = steps[:9]

    edges = []
    for e in raw.get("edges") or []:
        if isinstance(e, dict):
            e = [e.get("from"), e.get("to")]
        if isinstance(e, (list, tuple)) and len(e) >= 2:
            a, b = ref(e[0]), ref(e[1])
            if a and b and a != b and [a, b] not in edges:
                edges.append([a, b])
    # Edges a step travels along but the model forgot to declare.
    for s in steps:
        pair = s.get("send")
        if pair and pair not in edges and pair[::-1] not in edges:
            edges.append(pair)
    if not edges:
        edges = [[nodes[i]["id"], nodes[i + 1]["id"]] for i in range(len(nodes) - 1)]

    return {"title": _title(raw), "nodes": nodes, "edges": edges, "steps": steps}


def _build_terminal(raw):
    lines = []
    for item in raw.get("lines") or raw.get("steps") or []:
        if isinstance(item, str):
            item = {"cmd": item[2:]} if item.startswith("$ ") else {"out": item}
        if not isinstance(item, dict):
            continue
        note = _text(item.get("note", ""), 112) or None
        if item.get("cmd") or item.get("command"):
            cmd = str(item.get("cmd") or item.get("command")).strip()
            if cmd.startswith("$ "):
                cmd = cmd[2:]
            lines.append({"cmd": _verbatim(cmd, 170), "note": note})
        elif item.get("out") is not None or item.get("output") is not None:
            out = str(item.get("out") if item.get("out") is not None else item.get("output"))
            kind = str(item.get("kind") or "info").lower()
            lines.append({"out": _verbatim(out, 200), "kind": kind if kind in _OUT_KINDS else "info",
                          "note": note})
    lines = [ln for ln in lines if (ln.get("cmd") or ln.get("out"))][:14]
    if not any("cmd" in ln for ln in lines):
        return None
    return {"title": _title(raw), "lines": lines, "shell": _text(raw.get("shell", "bash"), 14)}


def _build_code(raw):
    lines = []
    for item in raw.get("lines") or []:
        if isinstance(item, str):
            item = {"text": item}
        if not isinstance(item, dict):
            continue
        text = str(item.get("text", "")).rstrip()
        if len(text) > 96:
            text = text[:95] + "…"
        lines.append({"text": text, "note": _text(item.get("note", ""), 112) or None})
    if not lines and isinstance(raw.get("code"), str):
        lines = [{"text": ln.rstrip()[:96], "note": None} for ln in raw["code"].splitlines()]
    lines = lines[:14]
    if not lines:
        return None
    return {"title": _title(raw), "lines": lines, "language": _text(raw.get("language", ""), 12),
            "filename": _text(raw.get("filename") or raw.get("file") or "", 22)}


def _build_stack(raw):
    layers = []
    for item in raw.get("layers") or []:
        if isinstance(item, str):
            item = {"label": item}
        if not isinstance(item, dict):
            continue
        label = _text(item.get("label") or item.get("name") or "", 30)
        if not label:
            continue
        layers.append({"label": label, "tag": _text(item.get("tag", ""), 12).lower() or None,
                       "note": _text(item.get("note", ""), 112) or None})
    layers = layers[:8]
    if len(layers) < 2:
        return None
    return {"title": _title(raw), "layers": layers}


def _build_compare(raw):
    cols = raw.get("columns")
    left = raw.get("left") or (cols[0] if isinstance(cols, list) and len(cols) > 1 else None)
    right = raw.get("right") or (cols[1] if isinstance(cols, list) and len(cols) > 1 else None)
    out = []
    for side in (left, right):
        if not isinstance(side, dict):
            return None
        items = [_text(i, 64) for i in (side.get("items") or []) if i]
        items = [i for i in items if i][:6]
        label = _text(side.get("label") or side.get("title") or "", 24)
        if not items or not label:
            return None
        out.append({"label": label, "items": items})
    return {"title": _title(raw), "left": out[0], "right": out[1],
            "verdict": _text(raw.get("verdict") or raw.get("note") or "", 112)}


_BUILDERS = {
    "title": _build_title,
    "points": _build_points,
    "flow": _build_flow,
    "terminal": _build_terminal,
    "code": _build_code,
    "stack": _build_stack,
    "compare": _build_compare,
}
