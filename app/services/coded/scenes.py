# app/services/coded/scenes.py

"""Scenes drawn entirely from a spec - no footage. Every scene is a pure
function of time: draw(canvas, t) paints the frame at `t` seconds into the
scene, so frames can be produced in any order and a scene can be rendered
standalone for testing."""

import math

import skia

from app.services.coded import draw as d


class Scene:
    def __init__(self, spec, duration):
        self.spec = spec
        self.duration = max(0.5, duration)
        self.title = spec.get("title", "")

    def draw(self, canvas, t):
        d.draw_title(canvas, self.title, alpha=d.ease_out(d.span(t, 0.0, 0.4)))
        self.draw_body(canvas, t)

    def draw_body(self, canvas, t):
        raise NotImplementedError


# ---------------------------------------------------------------------------
# title card
# ---------------------------------------------------------------------------

class TitleScene(Scene):
    def draw(self, canvas, t):
        self.draw_body(canvas, t)

    def draw_body(self, canvas, t):
        a = d.ease_out(d.span(t, 0.0, 0.55))
        slide = (1 - a) * 28
        title = self.spec.get("title", "")
        sub = self.spec.get("subtitle", "")

        big = d.font("bold", 58)
        lines = d.wrap(title, big, d.W - 2 * d.MARGIN_X - 20)[:4]
        block = len(lines) * 72 + (60 if sub else 0)
        y = (d.CONTENT_TOP + d.DIAGRAM_BOTTOM) / 2 - block / 2 + 52 + slide

        bar_w = 120 * d.ease_out(d.span(t, 0.15, 0.6))
        canvas.drawRoundRect(skia.Rect.MakeXYWH(d.MARGIN_X, y - 92, bar_w, 8), 4, 4,
                             d.paint("blue", a))
        for i, ln in enumerate(lines):
            d.draw_text(canvas, ln, d.MARGIN_X, y + i * 72, big, "text", a)
        if sub:
            sf = d.font("sans", 30)
            sy = y + len(lines) * 72 + 6
            d.draw_wrapped(canvas, sub, d.MARGIN_X, sy, sf, d.W - 2 * d.MARGIN_X, 40, "muted",
                           d.ease_out(d.span(t, 0.35, 0.5)))


# ---------------------------------------------------------------------------
# key points
# ---------------------------------------------------------------------------

class PointsScene(Scene):
    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.items = spec.get("items", [])[:6]
        self.f = d.font("sans", 29)
        self.cards = []
        y = d.CONTENT_TOP + 8
        inner = d.W - 2 * d.MARGIN_X - 112
        for text in self.items:
            lines = d.wrap(text, self.f, inner)[:3]
            h = len(lines) * 38 + 34
            self.cards.append((y, h, lines))
            y += h + 18
        # If the cards run past the diagram area, tighten them to fit.
        overflow = y - 18 - d.DIAGRAM_BOTTOM
        if overflow > 0 and self.cards:
            squeeze = overflow / len(self.cards)
            y = d.CONTENT_TOP + 8
            squeezed = []
            for (_, h, lines) in self.cards:
                squeezed.append((y, h - squeeze, lines))
                y += h - squeeze + 18
            self.cards = squeezed

    def draw_body(self, canvas, t):
        n = max(1, len(self.cards))
        window = max(0.8, self.duration - 1.2)
        for i, (y, h, lines) in enumerate(self.cards):
            start = 0.35 + i * (window / n)
            a = d.ease_out(d.span(t, start, 0.5))
            if a <= 0:
                continue
            x = d.MARGIN_X + (1 - a) * 60
            d.rrect(canvas, x, y, d.W - 2 * d.MARGIN_X, h, 18, fill="panel2", fill_alpha=0.95 * a,
                    stroke="border", stroke_alpha=a)
            cx, cy = x + 40, y + h / 2
            canvas.drawCircle(cx, cy, 19, d.paint("blue", 0.18 * a))
            canvas.drawCircle(cx, cy, 19, d.paint("blue", a, Style=skia.Paint.kStroke_Style,
                                                    StrokeWidth=2))
            d.draw_text(canvas, str(i + 1), cx, cy + 8, d.font("bold", 22), "blue", a, "center")
            top = y + (h - len(lines) * 38) / 2 + 28
            for k, ln in enumerate(lines):
                d.draw_text(canvas, ln, x + 78, top + k * 38 - 4, self.f, "text", a)


# ---------------------------------------------------------------------------
# flow diagram
# ---------------------------------------------------------------------------

_RESULT_COLORS = {"hit": "green", "ok": "green", "miss": "red", "error": "red", "warn": "amber"}
_RESULT_BADGES = {"hit": "HIT", "ok": "OK", "miss": "MISS", "error": "ERROR", "warn": "WARN"}


def layer_nodes(ids, edges):
    """Assign each node a row: its longest distance from a source, with back
    edges (cycles, like a response returning to the client) ignored so they
    don't push everything downward forever."""
    adj = {i: [] for i in ids}
    for a, b in edges:
        if a in adj and b in adj:
            adj[a].append(b)
    state, back = {}, set()

    def visit(u):
        state[u] = 1
        for v in adj[u]:
            if state.get(v) == 1:
                back.add((u, v))
            elif v not in state:
                visit(v)
        state[u] = 2

    for i in ids:
        if i not in state:
            visit(i)

    layer = {i: 0 for i in ids}
    for _ in range(len(ids)):
        changed = False
        for a, b in edges:
            if (a, b) in back or a not in layer or b not in layer:
                continue
            if layer[b] < layer[a] + 1:
                layer[b] = layer[a] + 1
                changed = True
        if not changed:
            break
    return layer


def _bezier(p0, p1, p2, t):
    u = 1 - t
    return (u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
            u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1])


class FlowScene(Scene):
    def __init__(self, spec, duration):
        super().__init__(spec, duration)
        self.nodes = {n["id"]: n for n in spec["nodes"]}
        self.order = [n["id"] for n in spec["nodes"]]
        self.edges = [tuple(e) for e in spec["edges"]]
        self.steps = spec.get("steps", [])
        self._layout()

        count = max(1, len(self.order))
        self.intro = min(2.4, 0.28 * self.duration) if self.steps else min(2.6, 0.55 * self.duration)
        self.node_stagger = (self.intro * 0.55) / count
        self.step_start = self.intro + 0.1
        usable = max(0.6, self.duration - self.step_start - 0.3)
        self.step_dur = usable / max(1, len(self.steps))

        self.geom = {}
        for a, b in self.edges:
            if a in self.pos and b in self.pos:
                self.geom[(a, b)] = self._edge_geom(a, b)

    # -- layout ------------------------------------------------------------

    def _layout(self):
        ids = self.order
        layer = layer_nodes(ids, self.edges)
        rows = max(layer.values()) + 1
        by_row = {r: [i for i in ids if layer[i] == r] for r in range(rows)}

        node_h = 96 if rows <= 5 else 84 if rows <= 7 else 74
        top, bottom = d.CONTENT_TOP + 22, d.DIAGRAM_BOTTOM - 8
        avail = bottom - top
        gap = min(150, (avail - rows * node_h) / (rows - 1)) if rows > 1 else 0
        y0 = top + (avail - (rows * node_h + (rows - 1) * gap)) / 2

        self.pos = {}
        self.layer = layer
        self.row_nodes = by_row
        for r in range(rows):
            members = by_row[r]
            n = len(members)
            w = min(222, (d.W - 2 * d.MARGIN_X - (n - 1) * 26) / n)
            x0 = (d.W - (n * w + (n - 1) * 26)) / 2
            for k, nid in enumerate(members):
                self.pos[nid] = (x0 + k * (w + 26), y0 + r * (node_h + gap), w, node_h)

    def _edge_geom(self, a, b):
        ax, ay, aw, ah = self.pos[a]
        bx, by, bw, bh = self.pos[b]
        la, lb = self.layer[a], self.layer[b]

        if lb > la:
            p0, p2 = (ax + aw / 2, ay + ah), (bx + bw / 2, by)
            ctrl = ((p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2)
            if lb - la > 1 and self._obstructed(p0, p2, la, lb):
                side = -1 if ctrl[0] > d.W / 2 else 1
                ctrl = (ctrl[0] + side * 170, ctrl[1])
        elif lb == la:
            if bx > ax:
                p0, p2 = (ax + aw, ay + ah / 2), (bx, by + bh / 2)
            else:
                p0, p2 = (ax, ay + ah / 2), (bx + bw, by + bh / 2)
            ctrl = ((p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2)
        else:
            p0, p2 = (ax + aw, ay + ah / 2), (bx + bw, by + bh / 2)
            out = min(d.W - 18, max(ax + aw, bx + bw) + 64)
            ctrl = (out, (p0[1] + p2[1]) / 2)
        return p0, ctrl, p2

    def _obstructed(self, p0, p2, la, lb):
        for r in range(la + 1, lb):
            for nid in self.row_nodes.get(r, []):
                x, y, w, h = self.pos[nid]
                cy = y + h / 2
                frac = (cy - p0[1]) / ((p2[1] - p0[1]) or 1)
                lx = p0[0] + (p2[0] - p0[0]) * frac
                if x - 14 <= lx <= x + w + 14:
                    return True
        return False

    def _path_for(self, a, b):
        """Geometry for travelling a -> b, reversing a stored edge if it was
        declared the other way round, or drawing a straight line if the spec
        never declared one."""
        if (a, b) in self.geom:
            return self.geom[(a, b)]
        if (b, a) in self.geom:
            p0, c, p2 = self.geom[(b, a)]
            return p2, c, p0
        if a in self.pos and b in self.pos:
            return self._edge_geom(a, b)
        return None

    # -- drawing -----------------------------------------------------------

    def draw_body(self, canvas, t):
        step_i, local = self._step_at(t)

        self._draw_edges(canvas, t, step_i)
        flash = self._node_flash(t)
        for idx, nid in enumerate(self.order):
            self._draw_node(canvas, t, idx, nid, flash.get(nid), step_i)

        if step_i is not None:
            step = self.steps[step_i]
            self._draw_packet(canvas, step, local)
            d.draw_banner(canvas, step.get("note", ""), d.ease_out(d.span(local, 0.0, 0.18)),
                          accent=_RESULT_COLORS.get(step.get("result"), "blue"))

    def _step_at(self, t):
        if not self.steps or t < self.step_start:
            return None, 0.0
        raw = (t - self.step_start) / self.step_dur
        i = min(len(self.steps) - 1, int(raw))
        return i, min(1.0, raw - i) if raw < len(self.steps) else 1.0

    def _draw_edges(self, canvas, t, step_i):
        active = None
        if step_i is not None:
            send = self.steps[step_i].get("send")
            if send:
                active = (tuple(send), tuple(reversed(send)))

        for j, ((a, b), (p0, c, p2)) in enumerate(self.geom.items()):
            prog = d.ease_out(d.span(t, self.intro * 0.42 + j * 0.06, self.intro * 0.5))
            if prog <= 0:
                continue
            lit = active is not None and (a, b) in active
            reverse = lit and tuple(self.steps[step_i]["send"]) == (b, a)
            name = "cyan" if lit else "muted"
            alpha = 0.95 if lit else 0.42
            width = 3.0 if lit else 2.0

            pts = [_bezier(p0, c, p2, prog * k / 26) for k in range(27)]
            path = skia.Path()
            path.moveTo(*pts[0])
            for pt in pts[1:]:
                path.lineTo(*pt)
            canvas.drawPath(path, d.paint(name, alpha, Style=skia.Paint.kStroke_Style,
                                          StrokeWidth=width, StrokeCap=skia.Paint.kRound_Cap,
                                          StrokeJoin=skia.Paint.kRound_Join))
            if prog > 0.97:
                # The head points the way the packet is travelling, which is
                # backwards for a response sent along an edge declared as a
                # request.
                if reverse:
                    tip, tangent = p0, (2 * (p0[0] - c[0]), 2 * (p0[1] - c[1]))
                else:
                    tip, tangent = p2, (2 * (p2[0] - c[0]), 2 * (p2[1] - c[1]))
                d.arrow_head(canvas, tip[0], tip[1], tangent[0], tangent[1], name, alpha, 12)

    def _node_flash(self, t):
        """node id -> (colour, strength) for the node that's lighting up now."""
        out = {}
        for j, step in enumerate(self.steps):
            start = self.step_start + j * self.step_dur
            end = start + self.step_dur
            if t < start:
                break
            if t > end + 0.45:
                continue

            nid = step.get("highlight")
            if nid in self.pos:
                s = d.ease_out(d.span(t, start, 0.25)) * (1 - d.span(t, end, 0.4))
                prev = out.get(nid)
                if not prev or s > prev[1]:
                    out[nid] = (step.get("highlight_color", "amber"), s * 0.8)

            send = step.get("send")
            if send and send[1] in self.pos:
                arrive = start + 0.62 * self.step_dur
                if t >= arrive:
                    hue = _RESULT_COLORS.get(step.get("result"), "cyan")
                    pop = d.ease_out(d.span(t, arrive, 0.15))
                    fade = 1 - d.span(t, end, 0.45)
                    out[send[1]] = (hue, pop * fade * (1.0 if step.get("result") else 0.55))
        return out

    def _draw_node(self, canvas, t, idx, nid, flash, step_i):
        node = self.nodes[nid]
        x, y, w, h = self.pos[nid]
        a = d.span(t, 0.12 + idx * self.node_stagger, 0.42)
        if a <= 0:
            return
        scale = 0.86 + 0.14 * d.ease_out_back(a)
        alpha = d.ease_out(a)

        cx, cy = x + w / 2, y + h / 2
        canvas.save()
        canvas.translate(cx, cy)
        canvas.scale(scale, scale)
        canvas.translate(-cx, -cy)

        kind = node.get("kind", "generic")
        accent = d.KIND_COLORS.get(kind, "blue")
        glow, strength = (flash if flash else (None, 0.0))
        d.rrect(canvas, x, y, w, h, 18, fill="panel", fill_alpha=0.97 * alpha,
                stroke=glow or accent, stroke_alpha=alpha * (0.85 + 0.15 * strength),
                stroke_w=2.4 + 1.6 * strength, glow=glow, glow_alpha=0.65 * strength,
                glow_blur=16)

        icon = d.KIND_COLORS_ICON.get(kind)
        has_sub = bool(node.get("sub"))
        label_font = d.fit_font("bold", node["label"], w - (62 if icon else 28), 27, 15)
        text_x = x + (w + (38 if icon else 0)) / 2
        label_y = cy + (-2 if has_sub else 9)
        if icon:
            d.draw_icon(canvas, kind, x + 18, cy - 14 - (6 if has_sub else 0), accent, alpha)
        d.draw_text(canvas, node["label"], text_x, label_y, label_font, "text", alpha, "center")
        if has_sub:
            d.draw_text(canvas, node["sub"], text_x, cy + 26,
                        d.fit_font("mono", node["sub"], w - 20, 16, 11), "muted", alpha, "center")
        canvas.restore()

        # result badge, pinned to the node's top-right corner
        if step_i is not None:
            self._draw_badge(canvas, t, nid, x, y, w)

    def _draw_badge(self, canvas, t, nid, x, y, w):
        for j, step in enumerate(self.steps):
            send = step.get("send")
            result = step.get("result")
            if not send or send[1] != nid or not result:
                continue
            start = self.step_start + j * self.step_dur
            arrive = start + 0.62 * self.step_dur
            end = start + self.step_dur
            if not (arrive <= t <= end + 0.3):
                continue
            a = d.ease_out_back(d.span(t, arrive, 0.22)) * (1 - d.span(t, end, 0.3))
            text = step.get("badge") or _RESULT_BADGES.get(result, result.upper())
            d.pill(canvas, text, x + w - 44, y - 2 - 6 * (1 - a), _RESULT_COLORS[result],
                   d.font("monobold", 17), alpha=min(1.0, a), height=30)

    def _draw_packet(self, canvas, step, local):
        send = step.get("send")
        if not send:
            return
        path = self._path_for(send[0], send[1])
        if not path:
            return
        travel = d.ease_in_out(d.span(local, 0.08, 0.54))
        if local < 0.08 or local > 0.7:
            return
        p0, c, p2 = path
        fade = 1.0 if local < 0.62 else 1 - d.span(local, 0.62, 0.08)
        for k in range(4, 0, -1):  # a short fading trail
            tt = max(0.0, travel - k * 0.035)
            x, y = _bezier(p0, c, p2, tt)
            d.glow_dot(canvas, x, y, step.get("color", "cyan"), 5.5 - k * 0.7, 0.28 * fade)
        x, y = _bezier(p0, c, p2, travel)
        d.glow_dot(canvas, x, y, step.get("color", "cyan"), 9, fade)

        label = step.get("label")
        if label:
            f = d.font("monobold", 17)
            lw = d.text_width(label, f) + 26
            lx = x + (lw / 2 + 22 if x < d.W / 2 else -(lw / 2 + 22))
            lx = max(lw / 2 + 12, min(d.W - lw / 2 - 12, lx))
            ly = self._clamp_to_gap(send, y)
            d.pill(canvas, label, lx, ly, step.get("color", "cyan"), f, alpha=fade, height=32)

    def _clamp_to_gap(self, send, y):
        """Keep a label in the open space between the two nodes it connects,
        so it never lands across a node's border."""
        if send[0] not in self.pos or send[1] not in self.pos:
            return y
        ax, ay, aw, ah = self.pos[send[0]]
        bx, by, bw, bh = self.pos[send[1]]
        if ay + ah <= by:
            lo, hi = ay + ah, by
        elif by + bh <= ay:
            lo, hi = by + bh, ay
        else:
            return y
        if hi - lo < 44:
            return y
        return max(lo + 22, min(hi - 22, y))


def build_scene(spec, duration):
    from app.services.coded import scenes_text, scenes_blocks  # noqa: F401 - registers kinds

    kind = spec.get("type")
    cls = _REGISTRY.get(kind)
    if cls is None:
        raise ValueError(f"unknown scene type: {kind}")
    return cls(spec, duration)


_REGISTRY = {
    "title": TitleScene,
    "points": PointsScene,
    "flow": FlowScene,
}


def register(kind, cls):
    _REGISTRY[kind] = cls
