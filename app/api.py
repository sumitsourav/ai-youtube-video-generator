# app/api.py

import hmac
import logging
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import bcrypt
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.middleware.sessions import SessionMiddleware

from app.config import ADMIN_USERNAMES, AUDIO_DIR, HTTPS_ONLY_COOKIES, IMAGE_DIR, INVITE_CODES, SESSION_SECRET, VIDEO_DIR
from app.services.auth_store import create_user, get_user_by_id, get_user_by_username, list_users_with_job_counts, set_admin
from app.services import browser_render
from app.services.db import init_db
from app.services.job_store import create_job, delete_job, get_job, list_all_jobs, list_jobs, update_job
from app.services.script_service import _complete, generate_script_and_keywords
from app.services.storage_service import (
    delete_video,
    get_download_url,
    is_configured as storage_configured,
    upload_video,
)
from app.services import storage_service
from app.services.topic_wise_video import topic_wise_video
from app.services.video_style import BASE_TEMPLATE, style_for
from app.services.templates import DEFAULT_TEMPLATE, TEMPLATES, get_template, template_choices
from app.services.trends_service import DEFAULT_GEO, trending_topics
from app.services.tts_service import generate_audio
from app.services.image_fetch_service import format_credit
from app.services.music_service import fetch_background_track
from app.services.video_fetch_service import fetch_beat_media
from app.services.video_service import create_video
from app.utils.file_utils import ensure_dirs

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ai_video_generator")

if not SESSION_SECRET:
    raise RuntimeError("SESSION_SECRET must be set (see .env.example)")


def _expire_unfinished_renders():
    """Close out browser-rendered jobs that were never finished, and delete
    what they were holding."""
    for job_id in browser_render.expired_job_ids():
        job = get_job(job_id)
        if job and job["status"] in BROWSER_RENDER_STATES:
            update_job(
                job_id,
                status="failed",
                error="This video was never rendered and has expired. Generate it again.",
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
        browser_render.discard(job_id)
        logger.info("Expired unfinished browser render %s", job_id)
    browser_render.sweep_orphan_uploads(VIDEO_DIR)


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_dirs([IMAGE_DIR, AUDIO_DIR, VIDEO_DIR, browser_render.PACKAGE_DIR])
    init_db()
    _expire_unfinished_renders()
    yield


app = FastAPI(title="AI YouTube Video Generator", lifespan=lifespan)

app.add_middleware(SessionMiddleware, secret_key=SESSION_SECRET, https_only=HTTPS_ONLY_COOKIES)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

MAX_TOPIC_LENGTH = 200
MAX_BRIEF_LENGTH = 1000
MAX_VIDEO_TYPE_LENGTH = 200
MIN_PASSWORD_LENGTH = 8
MAX_USERNAME_LENGTH = 50
MIN_LENGTH_MINUTES = 1
MAX_LENGTH_MINUTES = 5
STUCK_AFTER_MINUTES = 30


# ---------------------------------------------------------------------------
# auth
# ---------------------------------------------------------------------------

class AuthRequest(BaseModel):
    username: str
    password: str
    invite_code: str = ""


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode(), password_hash.encode())


def get_current_user(request: Request) -> dict:
    user_id = request.session.get("user_id")
    user = get_user_by_id(user_id) if user_id else None
    if user is None:
        raise HTTPException(status_code=401, detail="not authenticated")
    return user


def get_current_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if not current_user.get("is_admin"):
        raise HTTPException(status_code=403, detail="admin access required")
    return current_user


def _grant_admin_if_listed(user_id: int, username: str):
    """Accounts named in ADMIN_USERNAMES become admins the next time they sign up or log in."""
    if username in ADMIN_USERNAMES:
        set_admin(user_id)


def _invite_ok(code: str) -> bool:
    """True if signup is open, or `code` matches one of the invite codes. Compared
    in constant time so response timing doesn't reveal how much of a code is right."""
    if not INVITE_CODES:
        return True
    code = (code or "").strip().encode()
    return any(hmac.compare_digest(code, valid.encode()) for valid in INVITE_CODES)


@app.get("/auth/config")
def auth_config():
    """What the sign-in form needs to know before it can show the right fields."""
    return {"invite_required": bool(INVITE_CODES)}


@app.post("/auth/signup")
def signup(payload: AuthRequest, request: Request):
    username = payload.username.strip()
    if not username or len(username) > MAX_USERNAME_LENGTH:
        raise HTTPException(status_code=400, detail="invalid username")
    if len(payload.password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"password must be at least {MIN_PASSWORD_LENGTH} characters",
        )
    if not _invite_ok(payload.invite_code):
        raise HTTPException(status_code=403, detail="a valid invite code is required to sign up")
    if get_user_by_username(username):
        raise HTTPException(status_code=409, detail="username already taken")

    user_id = create_user(
        username, hash_password(payload.password), datetime.now(timezone.utc).isoformat()
    )
    _grant_admin_if_listed(user_id, username)
    request.session["user_id"] = user_id
    return {"username": username}


@app.post("/auth/login")
def login(payload: AuthRequest, request: Request):
    user = get_user_by_username(payload.username.strip())
    if user is None or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="invalid username or password")
    _grant_admin_if_listed(user["id"], user["username"])
    request.session["user_id"] = user["id"]
    return {"username": user["username"]}


@app.post("/auth/logout")
def logout(request: Request):
    request.session.clear()
    return {"status": "ok"}


@app.get("/auth/me")
def auth_me(current_user: dict = Depends(get_current_user)):
    return {"username": current_user["username"], "is_admin": bool(current_user.get("is_admin"))}


# ---------------------------------------------------------------------------
# video pipeline
# ---------------------------------------------------------------------------

def _validate_topic(topic: str, limit: int = MAX_TOPIC_LENGTH) -> str:
    topic = topic.strip()
    if not topic:
        raise HTTPException(status_code=400, detail="topic must not be empty")
    if len(topic) > limit:
        raise HTTPException(
            status_code=400,
            detail=f"topic must be at most {limit} characters",
        )
    return topic


def _get_owned_job(job_id: str, current_user: dict) -> dict:
    job = get_job(job_id)
    is_owner = job is not None and job.get("user_id") == current_user["id"]
    if job is None or not (is_owner or current_user.get("is_admin")):
        raise HTTPException(status_code=404, detail="job not found")
    return job


_STEP_LABELS = {
    "queued": "startup",
    "generating_script": "script generation",
    "generating_audio": "voiceover generation",
    "fetching_videos": "fetching stock footage",
    "rendering_video": "video rendering",
    "ready_to_render": "waiting for the browser to render",
    "server_render": "rendering on the server",
    "uploading": "uploading to storage",
}

# Statuses in which a browser-rendered job is waiting on, or mid-way through,
# the visitor's tab drawing it.
BROWSER_RENDER_STATES = ("ready_to_render", "rendering_video")


def _set_step(job_id: str, step: str):
    update_job(job_id, status=step, last_step=step)


def _discard_source_media(beats):
    """Delete the footage and photographs downloaded for a job once it's been
    rendered into the video. Every job pulls down a dozen or so source files
    and they used to accumulate forever - 934MB across 251 orphaned clips,
    which is what eventually filled the disk and started failing builds."""
    for beat in beats or []:
        paths = list(beat.get("clips") or [])
        paths += [image["path"] for image in beat.get("stills") or []]
        for path in paths:
            try:
                os.remove(path)
            except OSError:
                pass


def _publish_video(job_id: str, video_path: str, duration_seconds: float):
    """Make a finished video the job's result: record its length and size
    (before the B2 upload, which deletes the local copy), upload it if storage
    is configured, and mark the job done. Shared by every way a video can get
    finished - the server renderers and the browser upload."""
    update_job(
        job_id,
        actual_duration_seconds=duration_seconds,
        video_size_bytes=os.path.getsize(video_path),
    )

    video_key = None
    if storage_configured():
        _set_step(job_id, "uploading")
        video_key = f"{job_id}.mp4"
        upload_video(video_path, video_key)
        try:
            os.remove(video_path)
        except OSError:
            logger.warning("Could not remove local copy after upload: %s", video_path)

    update_job(
        job_id,
        status="done",
        video_path=video_path,
        video_key=video_key,
        finished_at=datetime.now(timezone.utc).isoformat(),
    )
    logger.info("Job %s finished (video_key=%s)", job_id, video_key)


def run_video_pipeline(job_id: str, topic: str, length_minutes: int, video_type: str = ""):
    beats = []
    music_path = None
    audio_path = None
    try:
        _set_step(job_id, "generating_script")
        # The user described the kind of video in their own words: turn that into
        # this video's narration, visual, music and voice choices.
        style = style_for(topic, video_type, _complete)
        script, beats = generate_script_and_keywords(
            topic, length_minutes=length_minutes, style=style
        )
        if not script:
            raise RuntimeError("Script generation returned empty text")
        update_job(job_id, script=script)

        # Footage and music don't depend on the audio, so both download in the
        # background while the (much slower) voiceover renders, keeping them
        # off the critical path.
        browser = style.get("render") == "browser"
        coded = style.get("render") in ("coded", "browser")
        with ThreadPoolExecutor(max_workers=2) as fetch_executor:
            # Code-drawn styles have no footage to fetch: the picture is
            # rendered from each beat's scene spec.
            fetch_future = None if coded else fetch_executor.submit(fetch_beat_media, beats)
            music_future = fetch_executor.submit(
                fetch_background_track, style["music_mood"]
            )

            _set_step(job_id, "generating_audio")
            audio_path = os.path.join(AUDIO_DIR, f"{job_id}.wav")
            _, word_timings = generate_audio(
                script,
                output_path=audio_path,
                target_seconds=length_minutes * 60,
                voice=style["voice"],
                beats=[(b["text"], b.get("delivery")) for b in beats],
            )

            if fetch_future is not None:
                _set_step(job_id, "fetching_videos")
                beats = fetch_future.result()
            # Music is a nice-to-have, not a required input - Jamendo being
            # unconfigured or unreachable shouldn't fail the job.
            try:
                music_path = music_future.result()
            except Exception:
                logger.warning("Job %s: background music fetch failed", job_id)
                music_path = None

        if browser:
            # The picture is drawn by the visitor's browser. Everything it
            # needs is prepared here; the job then waits for it.
            browser_render.prepare(job_id, beats, audio_path, music_path, word_timings)
            update_job(job_id, status="ready_to_render", last_step="ready_to_render", render_progress=None)
            logger.info("Job %s is ready for the browser to render", job_id)
            return

        if not coded and not any(beat["clips"] or beat["stills"] for beat in beats):
            raise RuntimeError("No source videos found for this topic")

        # Commons images are commercial-use but attribution-bearing, so the
        # credits are stored with the job rather than left to be reconstructed.
        credits = [
            format_credit(image) for beat in beats for image in beat.get("stills") or []
        ]
        if credits:
            update_job(job_id, image_credits="\n".join(dict.fromkeys(credits)))

        _set_step(job_id, "rendering_video")
        update_job(job_id, render_progress=0)
        video_path = os.path.join(VIDEO_DIR, f"{job_id}.mp4")
        if coded:
            # Imported here, not at the top: it pulls in skia, a native
            # library, and a machine missing it should fail these jobs - not
            # keep the whole service from starting.
            from app.services.coded.video import render_coded_video as render
        else:
            render = create_video
        _, actual_duration_seconds = render(
            beats,
            audio_path,
            script,
            output_path=video_path,
            progress_callback=lambda pct: update_job(job_id, render_progress=pct),
            word_timings=word_timings,
            music_path=music_path,
        )
        _publish_video(job_id, video_path, actual_duration_seconds)
    except Exception as exc:
        logger.exception("Job %s failed", job_id)
        current_job = get_job(job_id)
        failed_step = (current_job or {}).get("last_step")
        step_label = _STEP_LABELS.get(failed_step, failed_step or "the pipeline")
        update_job(
            job_id,
            status="failed",
            error=f"Failed during {step_label}: {exc}",
            finished_at=datetime.now(timezone.utc).isoformat(),
        )
    finally:
        # Also on failure: a job that died mid-render has no more use for its
        # downloads either, and those were the ones piling up unnoticed.
        _discard_source_media(beats)
        # The narration .wav and music file are inputs only. The wav was never
        # cleaned up and accumulated alongside the footage that used to.
        for leftover in (music_path, audio_path):
            if leftover and os.path.exists(leftover):
                try:
                    os.remove(leftover)
                except OSError:
                    pass


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/templates")
def get_templates():
    return {"templates": template_choices(), "default": DEFAULT_TEMPLATE}


@app.get("/trending")
def get_trending(geo: str = Query(DEFAULT_GEO, min_length=2, max_length=2)):
    return {"topics": trending_topics(geo.upper()), "geo": geo.upper()}


@app.get("/")
def index():
    return FileResponse(
        os.path.join(STATIC_DIR, "index.html"),
        headers={"Cache-Control": "no-cache"},
    )


@app.post("/generate")
def generate_video(
    background_tasks: BackgroundTasks,
    topic: str = Query(...),
    length_minutes: int = Query(2, ge=MIN_LENGTH_MINUTES, le=MAX_LENGTH_MINUTES),
    video_type: str = Query("", max_length=MAX_VIDEO_TYPE_LENGTH),
    current_user: dict = Depends(get_current_user),
):
    topic = _validate_topic(topic, MAX_BRIEF_LENGTH)
    video_type = video_type.strip()

    job_id = uuid.uuid4().hex
    create_job(
        job_id,
        topic,
        "queued",
        datetime.now(timezone.utc).isoformat(),
        user_id=current_user["id"],
        length_minutes=length_minutes,
        template=BASE_TEMPLATE,
        video_type=video_type,
    )

    background_tasks.add_task(run_video_pipeline, job_id, topic, length_minutes, video_type)

    return {
        "job_id": job_id,
        "status": "queued",
        "status_url": f"/status/{job_id}",
    }


@app.get("/status/{job_id}")
def get_status(job_id: str, current_user: dict = Depends(get_current_user)):
    return _get_owned_job(job_id, current_user)


@app.get("/jobs")
def get_jobs(limit: int = Query(20, ge=1, le=100), current_user: dict = Depends(get_current_user)):
    return {"jobs": list_jobs(user_id=current_user["id"], limit=limit)}


@app.get("/download/{job_id}")
def download_video(job_id: str, current_user: dict = Depends(get_current_user)):
    job = _get_owned_job(job_id, current_user)
    if job["status"] != "done":
        raise HTTPException(status_code=409, detail=f"job is {job['status']}, not ready yet")

    if job.get("video_key"):
        return RedirectResponse(get_download_url(job["video_key"]))

    video_path = job["video_path"]
    if not video_path or not os.path.exists(video_path):
        raise HTTPException(status_code=410, detail="video file no longer available")

    return FileResponse(video_path, media_type="video/mp4", filename=f"{job_id}.mp4")


@app.get("/jobs/{job_id}/link")
def get_job_link(job_id: str, current_user: dict = Depends(get_current_user)):
    job = _get_owned_job(job_id, current_user)
    if job["status"] != "done":
        raise HTTPException(status_code=409, detail=f"job is {job['status']}, not ready yet")
    if not job.get("video_key"):
        raise HTTPException(status_code=404, detail="no shareable link available for this video")
    return {"url": get_download_url(job["video_key"])}


# ---------------------------------------------------------------------------
# browser-rendered styles
#
# These jobs stop at "ready_to_render". The visitor's tab then fetches the
# package and audio, draws the video, and uploads the MP4 back. Only the job's
# owner may do any of it - an admin can watch a finished video, but rendering
# someone else's job is not something to allow.
# ---------------------------------------------------------------------------

def _owned_render_job(job_id: str, current_user: dict) -> dict:
    job = get_job(job_id)
    if job is None or job.get("user_id") != current_user["id"]:
        raise HTTPException(status_code=404, detail="job not found")
    if job["status"] not in BROWSER_RENDER_STATES:
        raise HTTPException(status_code=409, detail=f"job is {job['status']}, not waiting for a render")
    return job


@app.get("/jobs/{job_id}/package")
def get_render_package(job_id: str, current_user: dict = Depends(get_current_user)):
    _owned_render_job(job_id, current_user)
    stored = browser_render.load_stored(job_id)
    if not stored:
        raise HTTPException(status_code=410, detail="the render package is no longer available")
    # Never cached: the audio it points at is deleted once the job is done.
    return JSONResponse(stored["package"], headers={"Cache-Control": "no-store"})


@app.get("/jobs/{job_id}/audio")
def get_render_audio(job_id: str, current_user: dict = Depends(get_current_user)):
    _owned_render_job(job_id, current_user)
    path = browser_render.audio_path(job_id)
    if not os.path.exists(path):
        raise HTTPException(status_code=410, detail="the audio is no longer available")
    return FileResponse(path, media_type="audio/mp4", headers={"Cache-Control": "no-store"})


class RenderProgress(BaseModel):
    pct: int


@app.post("/jobs/{job_id}/render-progress")
def report_render_progress(job_id: str, payload: RenderProgress,
                           current_user: dict = Depends(get_current_user)):
    job = _owned_render_job(job_id, current_user)
    if job.get("last_step") == "server_render":
        raise HTTPException(status_code=409, detail="the server is rendering this video")
    pct = max(0, min(100, payload.pct))
    update_job(job_id, status="rendering_video", last_step="rendering_video", render_progress=pct)
    return {"status": "rendering_video", "render_progress": pct}


@app.post("/jobs/{job_id}/video")
async def upload_rendered_video(job_id: str, request: Request,
                                current_user: dict = Depends(get_current_user)):
    job = _owned_render_job(job_id, current_user)
    if job.get("last_step") == "server_render":
        # Two finished videos for one job would race to publish.
        raise HTTPException(status_code=409, detail="the server is rendering this video")

    limit = browser_render.MAX_UPLOAD_BYTES
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise HTTPException(status_code=413, detail="video is too large")

    # Written beside the final location so the move into place is atomic, and
    # under a name the video routes can never serve until it has been checked.
    upload_path = os.path.join(VIDEO_DIR, f"{job_id}.upload")
    size = 0
    try:
        with open(upload_path, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(status_code=413, detail="video is too large")
                f.write(chunk)

        stored = browser_render.load_stored(job_id) or {}
        expected = (stored.get("package") or {}).get("duration")
        try:
            info = await run_in_threadpool(browser_render.validate_upload, upload_path, expected)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

        video_path = os.path.join(VIDEO_DIR, f"{job_id}.mp4")
        os.replace(upload_path, video_path)
        try:
            await run_in_threadpool(_publish_video, job_id, video_path, info["duration"])
        except Exception as exc:
            logger.exception("Job %s: could not store the uploaded video", job_id)
            # Put the job back where it was so the browser can simply retry:
            # _publish_video moves it to "uploading" first, which is not a
            # state the upload route accepts, and the half-placed file would
            # otherwise sit on disk with nothing pointing at it.
            update_job(job_id, status=job["status"], last_step=job["status"])
            try:
                os.remove(video_path)
            except OSError:
                pass
            raise HTTPException(status_code=502, detail=f"could not store the video: {exc}")
    finally:
        if os.path.exists(upload_path):
            try:
                os.remove(upload_path)
            except OSError:
                pass

    browser_render.discard(job_id)
    logger.info("Job %s: browser-rendered video accepted (%s, %.1fs, %d bytes)",
                job_id, info["video_codec"], info["duration"], size)
    return get_job(job_id)


def run_server_render(job_id: str):
    """The fallback for a browser that can't render the 3D video, or a tab
    that was closed partway: draw the same scenes on the server with the 2D
    renderer, from the stored package. Slower to look at but needs nothing
    from the visitor."""
    stored = browser_render.load_stored(job_id)
    job = get_job(job_id)
    try:
        if not stored or not job:
            raise RuntimeError("the render package is no longer available")
        package = stored["package"]
        beats = [{"text": b["text"], "scene": b["scene"]} for b in package["beats"]]

        # Imported here for the same reason as in the main pipeline.
        from app.services.coded.video import render_coded_video

        video_path = os.path.join(VIDEO_DIR, f"{job_id}.mp4")
        # The stored audio already carries the music bed and has been
        # loudness-normalized, so no music is passed in again.
        _, duration = render_coded_video(
            beats,
            browser_render.audio_path(job_id),
            job.get("script") or " ".join(b["text"] for b in beats),
            output_path=video_path,
            progress_callback=lambda pct: update_job(job_id, render_progress=pct),
            word_timings=stored.get("word_timings") or None,
            music_path=None,
        )
        _publish_video(job_id, video_path, duration)
        browser_render.discard(job_id)
    except Exception as exc:
        logger.exception("Job %s: server-side render failed", job_id)
        update_job(
            job_id,
            status="failed",
            error=f"Failed during video rendering: {exc}",
            finished_at=datetime.now(timezone.utc).isoformat(),
        )


@app.post("/jobs/{job_id}/render-on-server")
def render_on_server(job_id: str, background_tasks: BackgroundTasks,
                     current_user: dict = Depends(get_current_user)):
    job = _owned_render_job(job_id, current_user)
    if job.get("last_step") == "server_render":
        raise HTTPException(status_code=409, detail="this video is already rendering on the server")
    if not browser_render.load_stored(job_id):
        raise HTTPException(status_code=410, detail="the render package is no longer available")
    # last_step tells the UI this is the server rendering, not a browser render
    # that was interrupted - both are "rendering_video" otherwise.
    update_job(job_id, status="rendering_video", last_step="server_render", render_progress=0)
    background_tasks.add_task(run_server_render, job_id)
    return {"status": "rendering_video"}


def _is_stuck(job: dict) -> bool:
    if job["status"] in ("done", "failed"):
        return False
    age = datetime.now(timezone.utc) - datetime.fromisoformat(job["created_at"])
    return age.total_seconds() / 60 > STUCK_AFTER_MINUTES


@app.delete("/jobs/{job_id}")
def delete_job_route(job_id: str, current_user: dict = Depends(get_current_user)):
    job = _get_owned_job(job_id, current_user)
    if job["status"] not in ("done", "failed") and not _is_stuck(job):
        raise HTTPException(status_code=409, detail="cannot delete a job that is still in progress")

    if job.get("video_key") and storage_configured():
        try:
            delete_video(job["video_key"])
        except Exception:
            logger.exception("Failed to delete %s from storage", job["video_key"])

    video_path = job.get("video_path")
    if video_path and os.path.exists(video_path):
        try:
            os.remove(video_path)
        except OSError:
            logger.warning("Could not remove local video file: %s", video_path)

    browser_render.discard(job_id)
    delete_job(job_id)
    return {"status": "deleted"}


@app.get("/video_by_topic")
def get_video(topic: str, current_user: dict = Depends(get_current_user)):
    topic = _validate_topic(topic)
    return {"videos": topic_wise_video(topic)}


# ---------------------------------------------------------------------------
# admin
# ---------------------------------------------------------------------------

@app.get("/admin/users")
def admin_list_users(admin: dict = Depends(get_current_admin)):
    return {"users": list_users_with_job_counts()}


@app.get("/admin/jobs")
def admin_list_jobs(limit: int = Query(100, ge=1, le=500), admin: dict = Depends(get_current_admin)):
    return {"jobs": list_all_jobs(limit=limit)}


@app.get("/admin/bucket")
def admin_bucket(admin: dict = Depends(get_current_admin)):
    """Every video file in the storage bucket, matched to its job and owner where
    a record exists (a file without one is an orphan, e.g. after a database reset)."""
    if not storage_service.is_configured():
        return {"configured": False, "videos": [], "total_bytes": 0}
    try:
        files = storage_service.list_videos()
    except Exception as exc:  # network, permissions, wrong bucket
        logger.warning("Listing the bucket failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"could not list the bucket: {exc}")
    jobs = {j["job_id"]: j for j in list_all_jobs(limit=100000)}
    videos = []
    for f in files:
        job = jobs.get(f["key"].rsplit("/", 1)[-1][: -len(".mp4")])
        videos.append({
            **f,
            "topic": job["topic"] if job else None,
            "username": (job.get("username") or "(deleted user)") if job else None,
            "job_id": job["job_id"] if job else None,
            "url": storage_service.get_download_url(f["key"], expires_in=3600),
        })
    return {"configured": True, "videos": videos, "total_bytes": sum(f["size"] for f in files)}


@app.get("/admin")
def admin_page():
    return FileResponse(
        os.path.join(STATIC_DIR, "admin.html"),
        headers={"Cache-Control": "no-cache"},
    )
