# app/services/coded/draw.py

"""Drawing primitives for code-rendered video: palette, fonts, text layout,
shapes and easing. Everything here is deterministic - a frame is a pure
function of time - so a scene can be rendered at any timestamp in any order.
"""

import math
import os

import skia

W, H = 720, 1280

# Where the scenes may draw. Captions sit below CONTENT_BOTTOM; the note
# banner takes the strip just above them.
MARGIN_X = 40
TITLE_BASELINE = 112
CONTENT_TOP = 176
DIAGRAM_BOTTOM = 872
BANNER_TOP = 892
BANNER_HEIGHT = 104
CONTENT_BOTTOM = BANNER_TOP + BANNER_HEIGHT

_FONT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "fonts")
_FONT_FILES = {
    "sans": "DejaVuSans.ttf",
    "bold": "DejaVuSans-Bold.ttf",
    "mono": "DejaVuSansMono.ttf",
    "monobold": "DejaVuSansMono-Bold.ttf",
}

PALETTE = {
    "bg": (13, 17, 23),
    "bg2": (18, 24, 33),
    "panel": (22, 27, 34),
    "panel2": (33, 38, 45),
    "border": (54, 61, 70),
    "text": (230, 237, 243),
    "soft": (201, 209, 217),
    "muted": (139, 148, 158),
    "blue": (88, 166, 255),
    "green": (63, 185, 80),
    "red": (248, 81, 73),
    "amber": (227, 179, 65),
    "purple": (188, 140, 255),
    "pink": (255, 123, 196),
    "cyan": (57, 211, 215),
    "orange": (240, 136, 62),
}

# Node/layer kinds map to an accent so the same concept looks the same from
# scene to scene - a cache is always amber, a database always green.
KIND_COLORS = {
    "client": "blue",
    "browser": "blue",
    "user": "blue",
    "service": "purple",
    "app": "purple",
    "server": "purple",
    "api": "purple",
    "cache": "amber",
    "database": "green",
    "db": "green",
    "queue": "pink",
    "worker": "pink",
    "container": "cyan",
    "image": "cyan",
    "network": "orange",
    "external": "muted",
    "generic": "blue",
}

_font_cache = {}
_typeface_cache = {}


def rgb(name_or_tuple):
    if isinstance(name_or_tuple, tuple):
        return name_or_tuple
    return PALETTE.get(name_or_tuple, PALETTE["text"])


def color(name_or_tuple, alpha=1.0):
    r, g, b = rgb(name_or_tuple)
    return skia.Color(r, g, b, int(max(0.0, min(1.0, alpha)) * 255))


def paint(name_or_tuple="text", alpha=1.0, **kwargs):
    p = skia.Paint(AntiAlias=True, **kwargs)
    p.setColor(color(name_or_tuple, alpha))
    return p


def font(kind="sans", size=24):
    key = (kind, size)
    cached = _font_cache.get(key)
    if cached is not None:
        return cached
    typeface = _typeface_cache.get(kind)
    if typeface is None:
        typeface = skia.Typeface.MakeFromFile(os.path.join(_FONT_DIR, _FONT_FILES[kind]))
        _typeface_cache[kind] = typeface
    f = skia.Font(typeface, size)
    f.setSubpixel(True)
    f.setEdging(skia.Font.Edging.kSubpixelAntiAlias)
    _font_cache[key] = f
    return f


# ---------------------------------------------------------------------------
# easing
# ---------------------------------------------------------------------------

def clamp01(x):
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def ease_out(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def ease_in_out(x):
    x = clamp01(x)
    return 4 * x ** 3 if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2


def ease_out_back(x):
    x = clamp01(x)
    c1, c3 = 1.4, 2.4
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2


def span(t, start, length):
    """Progress 0..1 of `t` through the window [start, start+length]."""
    if length <= 0:
        return 1.0 if t >= start else 0.0
    return clamp01((t - start) / length)


# ---------------------------------------------------------------------------
# text
# ---------------------------------------------------------------------------

def text_width(text, f):
    return f.measureText(text)


def draw_text(canvas, text, x, y, f, name="text", alpha=1.0, align="left"):
    if not text or alpha <= 0:
        return
    if align != "left":
        w = f.measureText(text)
        x = x - w / 2 if align == "center" else x - w
    canvas.drawString(text, x, y, f, paint(name, alpha))


def fit_font(kind, text, max_width, start, minimum=14):
    size = start
    while size > minimum and text_width(text, font(kind, size)) > max_width:
        size -= 1
    return font(kind, size)


def wrap(text, f, max_width):
    """Greedy word wrap. A single token wider than the line (a long path or
    URL) is broken by character rather than allowed to run off the frame."""
    lines = []
    for paragraph in str(text).split("\n"):
        current = ""
        for word in paragraph.split(" "):
            candidate = word if not current else f"{current} {word}"
            if text_width(candidate, f) <= max_width:
                current = candidate
                continue
            if current:
                lines.append(current)
            current = word
            while text_width(current, f) > max_width and len(current) > 1:
                cut = len(current) - 1
                while cut > 1 and text_width(current[:cut], f) > max_width:
                    cut -= 1
                lines.append(current[:cut])
                current = current[cut:]
        lines.append(current)
    return lines


def draw_wrapped(canvas, text, x, y, f, max_width, line_height, name="text",
                 alpha=1.0, align="left"):
    """Draws wrapped text starting at baseline y; returns the number of lines."""
    lines = wrap(text, f, max_width)
    for i, line in enumerate(lines):
        draw_text(canvas, line, x, y + i * line_height, f, name, alpha, align)
    return len(lines)


# ---------------------------------------------------------------------------
# shapes
# ---------------------------------------------------------------------------

def rrect(canvas, x, y, w, h, r, fill=None, fill_alpha=1.0, stroke=None,
          stroke_alpha=1.0, stroke_w=2.0, glow=None, glow_alpha=0.5, glow_blur=14):
    rect = skia.Rect.MakeXYWH(x, y, w, h)
    if glow:
        g = paint(glow, glow_alpha)
        g.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, glow_blur))
        canvas.drawRoundRect(skia.Rect.MakeXYWH(x - 2, y - 2, w + 4, h + 4), r, r, g)
    if fill:
        canvas.drawRoundRect(rect, r, r, paint(fill, fill_alpha))
    if stroke:
        s = paint(stroke, stroke_alpha, Style=skia.Paint.kStroke_Style, StrokeWidth=stroke_w)
        canvas.drawRoundRect(rect, r, r, s)


def pill(canvas, text, cx, cy, name="blue", f=None, alpha=1.0, filled=True, pad_x=12, height=28):
    """A small rounded label centred on (cx, cy)."""
    f = f or font("monobold", 15)
    w = text_width(text, f) + pad_x * 2
    x, y = cx - w / 2, cy - height / 2
    # Opaque backing first: the tinted fill is translucent, and a node border
    # or edge passing underneath would otherwise run straight through the text.
    rrect(canvas, x, y, w, height, height / 2, fill="bg", fill_alpha=0.96 * alpha)
    if filled:
        rrect(canvas, x, y, w, height, height / 2, fill=name, fill_alpha=0.18 * alpha,
              stroke=name, stroke_alpha=alpha, stroke_w=1.6)
    else:
        rrect(canvas, x, y, w, height, height / 2, stroke=name, stroke_alpha=alpha, stroke_w=1.6)
    draw_text(canvas, text, cx, cy + f.getSize() * 0.35, f, name, alpha, align="center")
    return w


def line(canvas, x1, y1, x2, y2, name="muted", alpha=1.0, width=2.0):
    canvas.drawLine(x1, y1, x2, y2, paint(name, alpha, Style=skia.Paint.kStroke_Style,
                                          StrokeWidth=width, StrokeCap=skia.Paint.kRound_Cap))


def arrow_head(canvas, x, y, dx, dy, name="muted", alpha=1.0, size=12):
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    px, py = -uy, ux
    path = skia.Path()
    path.moveTo(x, y)
    path.lineTo(x - ux * size + px * size * 0.55, y - uy * size + py * size * 0.55)
    path.lineTo(x - ux * size - px * size * 0.55, y - uy * size - py * size * 0.55)
    path.close()
    canvas.drawPath(path, paint(name, alpha))


def glow_dot(canvas, x, y, name="blue", radius=9, alpha=1.0):
    g = paint(name, 0.55 * alpha)
    g.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, radius * 0.9))
    canvas.drawCircle(x, y, radius * 1.9, g)
    canvas.drawCircle(x, y, radius, paint(name, alpha))
    canvas.drawCircle(x, y, radius * 0.45, paint((255, 255, 255), 0.9 * alpha))


# ---------------------------------------------------------------------------
# icons - small glyphs drawn inside a 28x28 box at (x, y)
# ---------------------------------------------------------------------------

def draw_icon(canvas, kind, x, y, name="blue", alpha=1.0):
    s = paint(name, alpha, Style=skia.Paint.kStroke_Style, StrokeWidth=2.2,
              StrokeCap=skia.Paint.kRound_Cap, StrokeJoin=skia.Paint.kRound_Join)
    k = KIND_COLORS_ICON.get(kind, "box")
    if k == "database":
        for i in range(3):
            oy = y + 5 + i * 7
            canvas.drawOval(skia.Rect.MakeXYWH(x + 2, oy - 4 if i == 0 else oy - 3, 24, 8), s)
        canvas.drawLine(x + 2, y + 1, x + 2, y + 22, s)
        canvas.drawLine(x + 26, y + 1, x + 26, y + 22, s)
    elif k == "bolt":
        path = skia.Path()
        path.moveTo(x + 16, y + 1)
        path.lineTo(x + 6, y + 15)
        path.lineTo(x + 13, y + 15)
        path.lineTo(x + 11, y + 27)
        path.lineTo(x + 23, y + 11)
        path.lineTo(x + 15, y + 11)
        path.close()
        canvas.drawPath(path, s)
    elif k == "monitor":
        canvas.drawRoundRect(skia.Rect.MakeXYWH(x + 1, y + 3, 26, 17), 3, 3, s)
        canvas.drawLine(x + 14, y + 20, x + 14, y + 25, s)
        canvas.drawLine(x + 8, y + 25, x + 20, y + 25, s)
    elif k == "stack":
        canvas.drawRoundRect(skia.Rect.MakeXYWH(x + 2, y + 2, 24, 10), 3, 3, s)
        canvas.drawRoundRect(skia.Rect.MakeXYWH(x + 2, y + 15, 24, 10), 3, 3, s)
        canvas.drawPoint(x + 7, y + 7, s)
        canvas.drawPoint(x + 7, y + 20, s)
    elif k == "bars":
        for i in range(3):
            canvas.drawLine(x + 3, y + 5 + i * 8, x + 25, y + 5 + i * 8, s)
    elif k == "cube":
        path = skia.Path()
        path.moveTo(x + 14, y + 2)
        path.lineTo(x + 25, y + 8)
        path.lineTo(x + 25, y + 20)
        path.lineTo(x + 14, y + 26)
        path.lineTo(x + 3, y + 20)
        path.lineTo(x + 3, y + 8)
        path.close()
        canvas.drawPath(path, s)
        canvas.drawLine(x + 3, y + 8, x + 14, y + 14, s)
        canvas.drawLine(x + 25, y + 8, x + 14, y + 14, s)
        canvas.drawLine(x + 14, y + 14, x + 14, y + 26, s)
    elif k == "globe":
        canvas.drawCircle(x + 14, y + 14, 12, s)
        canvas.drawOval(skia.Rect.MakeXYWH(x + 8, y + 2, 12, 24), s)
        canvas.drawLine(x + 2, y + 14, x + 26, y + 14, s)


KIND_COLORS_ICON = {
    "database": "database",
    "db": "database",
    "cache": "bolt",
    "client": "monitor",
    "browser": "monitor",
    "user": "monitor",
    "service": "stack",
    "app": "stack",
    "server": "stack",
    "api": "stack",
    "queue": "bars",
    "worker": "bars",
    "container": "cube",
    "image": "cube",
    "network": "globe",
}


# ---------------------------------------------------------------------------
# background
# ---------------------------------------------------------------------------

_background = None


def background_image():
    """The dark gradient with a faint dot grid, painted once and reused."""
    global _background
    if _background is not None:
        return _background

    surface = skia.Surface(W, H)
    canvas = surface.getCanvas()
    shader = skia.GradientShader.MakeLinear(
        [(0, 0), (0, H)],
        [color("bg2"), color("bg")],
    )
    canvas.drawRect(skia.Rect.MakeWH(W, H), skia.Paint(Shader=shader))

    dots = paint((255, 255, 255), 0.055)
    for gx in range(28, W, 40):
        for gy in range(28, H, 40):
            canvas.drawCircle(gx, gy, 1.3, dots)

    glow = skia.GradientShader.MakeRadial(
        (W * 0.2, 90), 520,
        [color("blue", 0.10), color("blue", 0.0)],
    )
    canvas.drawRect(skia.Rect.MakeWH(W, H), skia.Paint(Shader=glow))

    _background = surface.makeImageSnapshot()
    return _background


def draw_background(canvas):
    canvas.drawImage(background_image(), 0, 0)


def draw_title(canvas, text, alpha=1.0, slide=0.0):
    if not text:
        return
    f = fit_font("bold", text, W - MARGIN_X * 2 - 20, 40, 26)
    y = TITLE_BASELINE + slide
    canvas.drawRoundRect(skia.Rect.MakeXYWH(MARGIN_X, y - 34, 6, 44), 3, 3, paint("blue", alpha))
    draw_text(canvas, text, MARGIN_X + 22, y, f, "text", alpha)


def draw_banner(canvas, text, alpha=1.0, accent="blue"):
    """The note strip under the diagram: what the viewer should take from the
    step currently on screen."""
    if not text or alpha <= 0:
        return
    f = font("sans", 25)
    lines = wrap(text, f, W - MARGIN_X * 2 - 56)[:3]
    line_h = 33
    height = max(64, 30 + len(lines) * line_h)
    top = BANNER_TOP + (BANNER_HEIGHT - height) / 2 + (1 - alpha) * 10
    rrect(canvas, MARGIN_X, top, W - MARGIN_X * 2, height, 18, fill="panel2",
          fill_alpha=0.92 * alpha, stroke=accent, stroke_alpha=0.75 * alpha, stroke_w=1.8)
    canvas.drawRoundRect(skia.Rect.MakeXYWH(MARGIN_X + 14, top + 16, 5, height - 32), 2.5, 2.5,
                         paint(accent, alpha))
    for i, ln in enumerate(lines):
        draw_text(canvas, ln, MARGIN_X + 34, top + 20 + 25 + i * line_h - 6, f, "text", alpha)
