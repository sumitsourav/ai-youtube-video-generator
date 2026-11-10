# app/services/coded/scenes_blocks.py

"""Stack and comparison scenes: blocks that build up or sit side by side."""

import skia

from app.services.coded import draw as d
from app.services.coded.scenes import Scene, register

_TAG_COLORS = {
    "cached": "green", "reused": "green", "ok": "green", "fast": "green", "shared": "green",
    "new": "amber", "rebuilt": "amber", "changed": "amber", "slow": "amber", "dirty": "amber",
    "invalid": "red", "invalidated": "red", "error": "red", "stale": "red",
    "base": "blue", "read-only": "blue", "readonly": "blue", "immutable": "blue",
    "writable": "pink", "container": "pink", "runtime": "pink",
}
_CYCLE = ["blue", "purple", "cyan", "orange", "pink", "green"]


# ---------------------------------------------------------------------------
# stacked layers
# ---------------------------------------------------------------------------

class StackScene(Scene):
    LAYER_H = 74
    GAP = 12

    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.layers = spec["layers"][:8]
        n = len(self.layers)
        self.h = min(self.LAYER_H, (d.DIAGRAM_BOTTOM - d.CONTENT_TOP - 40 - (n - 1) * self.GAP) / n)
        self.w = 540
        self.x = (d.W - self.w) / 2
        self.bottom = d.DIAGRAM_BOTTOM - 8

        start, end = 0.5, max(1.2, self.duration - 0.6)
        step = (end - start) / max(1, n)
        for i, layer in enumerate(self.layers):
            layer["t0"] = start + i * step
            tag = (layer.get("tag") or "").lower()
            layer["accent"] = _TAG_COLORS.get(tag, _CYCLE[i % len(_CYCLE)])

    def draw_body(self, canvas, t):
        active = None
        for layer in self.layers:
            if t >= layer["t0"]:
                active = layer

        for i, layer in enumerate(self.layers):
            if t < layer["t0"]:
                break
            land = d.span(t, layer["t0"], 0.55)
            a = d.ease_out(d.span(t, layer["t0"], 0.3))
            drop = (1 - d.ease_out_back(land)) * -70
            y = self.bottom - (i + 1) * self.h - i * self.GAP + drop
            lit = layer is active
            accent = layer["accent"]

            d.rrect(canvas, self.x, y, self.w, self.h, 16, fill="panel2", fill_alpha=0.97 * a,
                    stroke=accent, stroke_alpha=a, stroke_w=2.6 if lit else 2.0,
                    glow=accent if lit else None, glow_alpha=0.45 * a, glow_blur=14)
            canvas.drawRoundRect(skia.Rect.MakeXYWH(self.x + 14, y + 14, 6, self.h - 28), 3, 3,
                                 d.paint(accent, a))

            tag = layer.get("tag")
            tag_room = d.text_width(tag, d.font("monobold", 16)) + 52 if tag else 0
            f = d.fit_font("bold", layer["label"], self.w - 52 - tag_room, 25, 14)
            d.draw_text(canvas, layer["label"], self.x + 36, y + self.h / 2 + 9, f, "text", a)
            if tag:
                d.pill(canvas, tag, self.x + self.w - 24 - (tag_room - 52) / 2 - 12, y + self.h / 2,
                       accent, d.font("monobold", 16), alpha=a, height=30)

        if active and active.get("note"):
            d.draw_banner(canvas, active["note"], d.ease_out(d.span(t, active["t0"], 0.25)),
                          accent=active["accent"])


# ---------------------------------------------------------------------------
# side-by-side comparison
# ---------------------------------------------------------------------------

class CompareScene(Scene):
    COL_GAP = 24

    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.col_w = (d.W - 2 * d.MARGIN_X - self.COL_GAP) / 2
        self.cols = [spec["left"], spec["right"]]
        self.accents = ["blue", "green"]
        self.f = d.font("sans", 24)
        self.inner = self.col_w - 36

        n = max(len(c["items"]) for c in self.cols)
        wrapped = [[d.wrap(item, self.f, self.inner)[:4] for item in c["items"]] for c in self.cols]
        self.rows = []
        y = d.CONTENT_TOP + 86
        for k in range(n):
            lines = max(len(w[k]) if k < len(w) else 0 for w in wrapped)
            h = lines * 31 + 28
            self.rows.append((y, h))
            y += h + 14
        overflow = y - 14 - d.DIAGRAM_BOTTOM
        if overflow > 0 and self.rows:
            squeeze = overflow / len(self.rows)
            y = d.CONTENT_TOP + 86
            squeezed = []
            for (_, h) in self.rows:
                squeezed.append((y, h - squeeze))
                y += h - squeeze + 14
            self.rows = squeezed
        self.wrapped = wrapped

        self.verdict = spec.get("verdict") or ""
        self.start = 0.6
        window = max(1.0, self.duration - 1.4 - (0.9 if self.verdict else 0))
        self.step = window / max(1, 2 * n)

    def draw_body(self, canvas, t):
        for side in (0, 1):
            x = d.MARGIN_X + side * (self.col_w + self.COL_GAP)
            accent = self.accents[side]
            head = d.ease_out(d.span(t, 0.1 + side * 0.12, 0.45))
            d.rrect(canvas, x, d.CONTENT_TOP + 8 + (1 - head) * -16, self.col_w, 62, 16, fill="panel2",
                    fill_alpha=0.97 * head, stroke=accent, stroke_alpha=head, stroke_w=2.2)
            label = self.cols[side]["label"]
            f = d.fit_font("bold", label, self.col_w - 28, 27, 15)
            d.draw_text(canvas, label, x + self.col_w / 2, d.CONTENT_TOP + 8 + 40, f, accent, head,
                        "center")

            for k, (y, h) in enumerate(self.rows):
                if k >= len(self.wrapped[side]):
                    continue
                a = d.ease_out(d.span(t, self.start + (2 * k + side) * self.step, 0.45))
                if a <= 0:
                    continue
                cx = x + (1 - a) * (-34 if side == 0 else 34)
                d.rrect(canvas, cx, y, self.col_w, h, 14, fill="panel", fill_alpha=0.97 * a,
                        stroke="border", stroke_alpha=a)
                canvas.drawRoundRect(skia.Rect.MakeXYWH(cx + 10, y + 12, 5, h - 24), 2.5, 2.5,
                                     d.paint(accent, a))
                lines = self.wrapped[side][k]
                top = y + (h - len(lines) * 31) / 2 + 24
                for i, ln in enumerate(lines):
                    d.draw_text(canvas, ln, cx + 28, top + i * 31 - 2, self.f, "text", a)

        if self.verdict:
            a = d.ease_out(d.span(t, self.duration - 1.6, 0.5))
            d.draw_banner(canvas, self.verdict, a, accent="amber")


register("stack", StackScene)
register("compare", CompareScene)
