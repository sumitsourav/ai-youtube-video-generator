# app/services/coded/scenes_text.py

"""Terminal and code scenes: text that types and reveals line by line."""

import re

import skia

from app.services.coded import draw as d
from app.services.coded.scenes import Scene, register

_OUT_COLORS = {"info": "soft", "ok": "green", "error": "red", "warn": "amber", "dim": "muted"}
_BANNER_ACCENT = {"error": "red", "ok": "green", "warn": "amber"}

PANEL_X = d.MARGIN_X
PANEL_Y = d.CONTENT_TOP + 6
PANEL_W = d.W - 2 * d.MARGIN_X
PANEL_H = d.DIAGRAM_BOTTOM - PANEL_Y


def _blink(t):
    return int(t * 2.2) % 2 == 0


def _panel_chrome(canvas, title, alpha=1.0):
    d.rrect(canvas, PANEL_X, PANEL_Y, PANEL_W, PANEL_H, 18, fill=(10, 13, 18),
            fill_alpha=0.97 * alpha, stroke="border", stroke_alpha=alpha)
    # header strip
    canvas.save()
    canvas.clipRRect(skia.RRect.MakeRectXY(skia.Rect.MakeXYWH(PANEL_X, PANEL_Y, PANEL_W, PANEL_H),
                                           18, 18), doAntiAlias=True)
    canvas.drawRect(skia.Rect.MakeXYWH(PANEL_X, PANEL_Y, PANEL_W, 42), d.paint("panel2", alpha))
    canvas.restore()
    for i, name in enumerate(("red", "amber", "green")):
        canvas.drawCircle(PANEL_X + 24 + i * 22, PANEL_Y + 21, 6.5, d.paint(name, 0.9 * alpha))
    d.draw_text(canvas, title, PANEL_X + PANEL_W / 2, PANEL_Y + 27, d.font("mono", 16), "muted",
                alpha, "center")


# ---------------------------------------------------------------------------
# terminal
# ---------------------------------------------------------------------------

class TerminalScene(Scene):
    FONT_SIZE = 23
    LINE_H = 32
    PAD_X = 22

    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.shell = spec.get("shell", "bash")
        self.f = d.font("mono", self.FONT_SIZE)
        self.fb = d.font("monobold", self.FONT_SIZE)
        self.cw = d.text_width("M", self.f)
        self.cols = int((PANEL_W - 2 * self.PAD_X) // self.cw)
        self.capacity = int((PANEL_H - 42 - 36) // self.LINE_H)

        self.entries = []
        for raw in spec["lines"]:
            is_cmd = "cmd" in raw
            text = raw["cmd"] if is_cmd else raw.get("out", "")
            width = self.cols - (2 if is_cmd else 0)
            rows = _hard_wrap(text, width) or [""]
            self.entries.append({
                "cmd": is_cmd, "text": text, "rows": rows,
                "kind": raw.get("kind", "info"), "note": raw.get("note"),
            })

        weights = [0.7 + 0.05 * len(e["text"]) if e["cmd"] else 0.45 for e in self.entries]
        start, end = 0.5, max(1.5, self.duration - 0.6)
        scale = (end - start) / (sum(weights) or 1)
        clock = start
        for e, w in zip(self.entries, weights):
            e["t0"], e["t1"] = clock, clock + w * scale
            clock = e["t1"]

    def draw_body(self, canvas, t):
        _panel_chrome(canvas, f"{self.shell}", d.ease_out(d.span(t, 0.0, 0.4)))

        rows = []  # (kind, text, first_row_of_cmd, entry)
        active = None
        for e in self.entries:
            if t < e["t0"]:
                break
            active = e
            if e["cmd"]:
                typing = d.span(t, e["t0"], (e["t1"] - e["t0"]) * 0.82)
                typed = int(round(typing * len(e["text"])))
                consumed = 0
                for i, row in enumerate(e["rows"]):
                    shown = row[: max(0, typed - consumed)]
                    consumed += len(row)
                    if shown or i == 0:
                        rows.append(("cmd", shown, i == 0, e))
            else:
                fade = d.span(t, e["t0"], 0.18)
                for row in e["rows"]:
                    rows.append((e["kind"], row, False, e, fade))

        finished = bool(self.entries) and t >= self.entries[-1]["t1"]
        if finished:
            rows.append(("prompt", "", True, None))

        if len(rows) > self.capacity:
            rows = rows[len(rows) - self.capacity:]

        x0 = PANEL_X + self.PAD_X
        y0 = PANEL_Y + 42 + 36
        last_x = last_y = None
        for i, row in enumerate(rows):
            kind, text, first, entry = row[0], row[1], row[2], row[3]
            fade = row[4] if len(row) > 4 else 1.0
            y = y0 + i * self.LINE_H
            if kind in ("cmd", "prompt"):
                if first:
                    d.draw_text(canvas, "$", x0, y, self.fb, "green")
                tx = x0 + 2 * self.cw
                self._draw_command(canvas, text, tx, y, first and kind == "cmd")
                last_x, last_y = tx + len(text) * self.cw, y
            else:
                self._draw_plain(canvas, text, x0, y, _OUT_COLORS.get(kind, "soft"), fade)
                last_x, last_y = None, None

        if last_x is not None and (_blink(t) or not finished):
            canvas.drawRect(skia.Rect.MakeXYWH(last_x + 1, last_y - self.FONT_SIZE + 3,
                                               self.cw * 0.9, self.FONT_SIZE + 3),
                            d.paint("text", 0.85))

        noted = None
        for e in self.entries:
            if t >= e["t0"] and e["note"]:
                noted = e
        if noted:
            d.draw_banner(canvas, noted["note"], d.ease_out(d.span(t, noted["t0"], 0.25)),
                          accent=_BANNER_ACCENT.get(noted["kind"], "blue"))

    def _draw_plain(self, canvas, text, x, y, name, alpha):
        d.draw_text(canvas, text, x, y, self.f, name, alpha)

    def _draw_command(self, canvas, text, x, y, color_first):
        """Command name cyan, flags amber, the rest plain - enough structure
        to read a long docker invocation at a glance."""
        pos = 0
        first_token = True
        for token in re.split(r"(\s+)", text):
            if not token:
                continue
            if token.isspace():
                pos += len(token)
                continue
            if color_first and first_token:
                name = "cyan"
            elif token.startswith("-"):
                name = "amber"
            else:
                name = "text"
            first_token = False
            d.draw_text(canvas, token, x + pos * self.cw, y, self.f, name)
            pos += len(token)


def _hard_wrap(text, width):
    """Wrap a terminal line at a fixed column count, breaking at spaces where
    possible - monospace, so width is simply a character count."""
    if width < 4:
        return [text]
    rows = []
    for paragraph in text.split("\n"):
        remaining = paragraph
        while len(remaining) > width:
            cut = remaining.rfind(" ", 0, width + 1)
            if cut < width * 0.4:
                cut = width
            rows.append(remaining[:cut].rstrip())
            remaining = remaining[cut:].lstrip() if remaining[cut:cut + 1] == " " else remaining[cut:]
        rows.append(remaining)
    return rows


# ---------------------------------------------------------------------------
# code
# ---------------------------------------------------------------------------

_KEYWORDS = {
    "dockerfile": {"FROM", "RUN", "CMD", "COPY", "ADD", "WORKDIR", "ENV", "EXPOSE", "ENTRYPOINT",
                   "ARG", "USER", "VOLUME", "LABEL", "HEALTHCHECK", "AS", "ONBUILD", "SHELL"},
    "python": {"def", "class", "return", "import", "from", "if", "else", "elif", "for", "in", "while",
               "with", "as", "try", "except", "finally", "lambda", "None", "True", "False", "not",
               "and", "or", "raise", "yield", "async", "await", "pass"},
    "js": {"const", "let", "var", "function", "return", "if", "else", "for", "while", "await", "async",
           "import", "from", "export", "new", "class", "try", "catch", "throw", "null", "true", "false"},
    "bash": {"if", "then", "fi", "for", "do", "done", "while", "case", "esac", "function", "export"},
    "yaml": set(),
    "json": set(),
}
_TOKEN = re.compile(
    r"""(?P<comment>\#.*|//.*)|(?P<string>"[^"]*"|'[^']*')|(?P<number>\b\d+(?:\.\d+)?\b)|(?P<word>[A-Za-z_][\w.-]*)""")


def highlight(text, language):
    """Per-character colours for one line. Deliberately small: a handful of
    rules that make Dockerfiles, YAML and shell read as code, not a lexer."""
    colors = ["soft"] * len(text)
    language = (language or "").lower()
    language = {"docker": "dockerfile", "sh": "bash", "shell": "bash", "yml": "yaml",
                "javascript": "js", "node": "js", "py": "python"}.get(language, language)
    keywords = _KEYWORDS.get(language, set())

    if language == "yaml":
        m = re.match(r"^(\s*-?\s*)([\w.\-/]+)(:)", text)
        if m:
            for i in range(m.start(2), m.end(2)):
                colors[i] = "blue"

    for m in _TOKEN.finditer(text):
        kind = m.lastgroup
        name = None
        if kind == "comment":
            name = "muted"
        elif kind == "string":
            name = "cyan"
        elif kind == "number":
            name = "orange"
        elif kind == "word":
            word = m.group()
            if word in keywords:
                name = "pink"
            elif language == "bash" and m.start() == len(text) - len(text.lstrip()):
                name = "blue"
        if name:
            for i in range(m.start(), m.end()):
                if colors[i] == "soft":
                    colors[i] = name
    return colors


class CodeScene(Scene):
    FONT_SIZE = 24
    LINE_H = 40
    GUTTER = 56

    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.language = spec.get("language", "")
        self.filename = spec.get("filename") or spec.get("language") or "code"
        self.f = d.font("mono", self.FONT_SIZE)
        self.cw = d.text_width("M", self.f)
        self.cols = int((PANEL_W - self.GUTTER - 28) // self.cw)
        self.capacity = int((PANEL_H - 42 - 30) // self.LINE_H)

        self.lines = []
        for raw in spec["lines"]:
            text = raw if isinstance(raw, str) else raw.get("text", "")
            note = None if isinstance(raw, str) else raw.get("note")
            colors = highlight(text, self.language)
            self.lines.append({"text": text, "colors": colors, "note": note,
                               "rows": self._rows(text)})

        start, end = 0.5, max(1.5, self.duration - 0.7)
        step = (end - start) / max(1, len(self.lines))
        for i, ln in enumerate(self.lines):
            ln["t0"] = start + i * step
            ln["t1"] = ln["t0"] + step

    def _rows(self, text):
        """Row spans (start, end) into the line; continuation rows get a
        hanging indent so wrapped code stays legible."""
        width = self.cols
        if len(text) <= width:
            return [(0, len(text))]
        rows, i = [], 0
        while i < len(text):
            w = width if not rows else width - 4
            end = min(len(text), i + w)
            if end < len(text):
                cut = text.rfind(" ", i, end)
                if cut > i + w * 0.4:
                    end = cut + 1
            rows.append((i, end))
            i = end
        return rows

    def draw_body(self, canvas, t):
        _panel_chrome(canvas, self.filename, d.ease_out(d.span(t, 0.0, 0.4)))

        visible = [ln for ln in self.lines if t >= ln["t0"]]
        active = visible[-1] if visible else None

        # scroll so the newest line stays in view
        row_count = [(ln, len(ln["rows"])) for ln in visible]
        total = sum(n for _, n in row_count)
        skip = max(0, total - self.capacity)

        y_row = 0
        number = 0
        y0 = PANEL_Y + 42 + 40
        for idx, ln in enumerate(self.lines):
            number += 1
            if t < ln["t0"]:
                break
            a = d.ease_out(d.span(t, ln["t0"], 0.3))
            is_active = ln is active
            for r, (s, e) in enumerate(ln["rows"]):
                if y_row < skip:
                    y_row += 1
                    continue
                y = y0 + (y_row - skip) * self.LINE_H
                if is_active:
                    canvas.drawRect(skia.Rect.MakeXYWH(PANEL_X + 4, y - 27, PANEL_W - 8, self.LINE_H - 2),
                                    d.paint("blue", 0.13 * a))
                    canvas.drawRect(skia.Rect.MakeXYWH(PANEL_X + 4, y - 27, 4, self.LINE_H - 2),
                                    d.paint("blue", a))
                if r == 0:
                    d.draw_text(canvas, str(number), PANEL_X + self.GUTTER - 14, y, d.font("mono", 18),
                                "muted", a * 0.8, "right")
                x = PANEL_X + self.GUTTER + (self.cw * 4 if r else 0) + (1 - a) * 14
                self._draw_run(canvas, ln, s, e, x, y, a)
                y_row += 1

        if active and active["note"]:
            d.draw_banner(canvas, active["note"], d.ease_out(d.span(t, active["t0"], 0.25)))

    def _draw_run(self, canvas, ln, s, e, x, y, alpha):
        text, colors = ln["text"], ln["colors"]
        i = s
        while i < e:
            j = i
            while j < e and colors[j] == colors[i]:
                j += 1
            d.draw_text(canvas, text[i:j], x + (i - s) * self.cw, y, self.f, colors[i], alpha)
            i = j


register("terminal", TerminalScene)
register("code", CodeScene)
