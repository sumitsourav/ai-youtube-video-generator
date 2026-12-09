# app/services/program/preview.py

"""Render a few frames of baked scenes in headless Chrome, with the same
three.js renderer the visitor's browser uses, and lay them out as one
labelled contact sheet for the vision critic.

Optional: it needs Playwright and a Chromium build. Where they're missing
(the slim production image) previews() returns None and the critic step is
skipped - the video is still made, just without the extra review.
"""

import base64
import io
import logging
import pathlib
import threading
from urllib.parse import urlparse

logger = logging.getLogger("ai_video_generator")

STATIC = pathlib.Path(__file__).resolve().parents[2] / "static"
ORIGIN = "https://preview.local"   # a secure origin, served from STATIC by route
THUMB_W, THUMB_H = 240, 427

_PAGE = """<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{
 "three":"/static/render3d/vendor/three.module.js",
 "three/addons/":"/static/render3d/vendor/addons/"}}</script>
</head><body style="margin:0;background:#000"><canvas id="c"></canvas>
<script type="module">
import { Stage } from '/static/render3d/stage.js';
import { loadFonts } from '/static/render3d/draw2d.js';
import { buildScene } from '/static/render3d/scenes.js';
let stage;
window.errors = [];
window.addEventListener('error', (e) => window.errors.push(String(e.message)));
window.init = async () => { await loadFonts('/static/render3d/fonts'); stage = new Stage(document.getElementById('c'), { bloom: true }); return true; };
window.shoot = (spec, duration, times) => {
  const scene = buildScene(spec, duration);
  stage.attach(scene.group);
  return times.map((t) => {
    scene.update(t);
    const cam = scene.camera(t);
    stage.render({ t, look: scene.look ? scene.look(t) : null, camera: cam, hud: scene.hud(t) });
    return stage.canvas.toDataURL('image/jpeg', 0.85);
  });
};
window.ready = true;
</script></body></html>"""

_TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".ttf": "font/ttf", ".json": "application/json"}


def _serve(route):
    path = urlparse(route.request.url).path
    if path == "/":
        return route.fulfill(status=200, body=_PAGE, content_type="text/html")
    if path.startswith("/static/"):
        f = (STATIC / path[len("/static/"):]).resolve()
        if STATIC in f.parents and f.is_file():
            return route.fulfill(status=200, body=f.read_bytes(), content_type=_TYPES.get(f.suffix, "application/octet-stream"))
    return route.fulfill(status=404, body="")


def _launch(pw):
    # a real Chrome with the GPU where there is one (fast); else bundled
    # Chromium with software GL (slow, but only a handful of frames)
    try:
        return pw.chromium.launch(channel="chrome", headless=True, args=["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"])
    except Exception:
        return pw.chromium.launch(headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"])


def _render(jobs):
    """jobs: [(spec, duration, [times])] -> [[jpeg bytes per time]]"""
    from playwright.sync_api import sync_playwright

    out = []
    with sync_playwright() as pw:
        browser = _launch(pw)
        try:
            ctx = browser.new_context(viewport={"width": 720, "height": 1280})
            ctx.route(f"{ORIGIN}/**", _serve)
            page = ctx.new_page()
            page.goto(f"{ORIGIN}/")
            page.wait_for_function("window.ready === true", timeout=60000)
            page.evaluate("window.init()")
            for spec, duration, times in jobs:
                shots = page.evaluate("([s, d, t]) => window.shoot(s, d, t)", [spec, duration, times])
                out.append([base64.b64decode(u.split(",", 1)[1]) for u in shots])
            errors = page.evaluate("window.errors")
            if errors:
                logger.warning("Preview page errors: %s", errors[:3])
        finally:
            browser.close()
    return out


def render_frames(jobs):
    """Run in a helper thread: Playwright's sync API refuses to start on a
    thread that already has an asyncio loop (as FastAPI's may)."""
    box = {}

    def target():
        try:
            box["frames"] = _render(jobs)
        except Exception as err:  # noqa: BLE001 - reported to the caller
            box["error"] = err

    t = threading.Thread(target=target)
    t.start()
    t.join(timeout=300)
    if "error" in box:
        raise box["error"]
    return box.get("frames")


def contact_sheet(rows, labels):
    """One JPEG: a row of thumbnails per beat, labelled on the left."""
    from PIL import Image, ImageDraw, ImageFont

    cols = max(len(r) for r in rows)
    gutter = 70
    sheet = Image.new("RGB", (gutter + cols * (THUMB_W + 6), len(rows) * (THUMB_H + 8)), "#101014")
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype(str(STATIC / "render3d/fonts/DejaVuSans-Bold.ttf"), 20)
    except OSError:
        font = ImageFont.load_default()
    for ri, (frames, label) in enumerate(zip(rows, labels)):
        y = ri * (THUMB_H + 8) + 4
        draw.text((6, y + THUMB_H // 2 - 12), label.replace(" ", "\n"), fill="#ffffff", font=font)
        for ci, jpeg in enumerate(frames):
            img = Image.open(io.BytesIO(jpeg)).convert("RGB").resize((THUMB_W, THUMB_H))
            sheet.paste(img, (gutter + ci * (THUMB_W + 6), y))
    buf = io.BytesIO()
    sheet.save(buf, "JPEG", quality=82)
    return buf.getvalue()


def previews(baked_by_beat, times_frac=(0.15, 0.5, 0.85)):
    """{beat index: baked} -> (contact sheet jpeg, [beat indexes in row order])
    or None if frames can't be rendered here."""
    try:
        import playwright  # noqa: F401
    except ImportError:
        logger.info("Playwright not installed; skipping the visual review of scene programs")
        return None
    order = sorted(baked_by_beat)
    jobs = []
    for i in order:
        b = baked_by_beat[i]
        d = b["duration"]
        jobs.append(({"type": "program", "baked": b, "title": ""}, d, [round(d * f, 2) for f in times_frac]))
    try:
        frames = render_frames(jobs)
    except Exception as err:
        logger.warning("Could not render previews for the critic (%s); skipping review", err)
        return None
    if not frames:
        return None
    return contact_sheet(frames, [f"BEAT {i + 1}" for i in order]), order

