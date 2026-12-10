import os
from dotenv import load_dotenv

load_dotenv()

PEXELS_API_KEY = os.getenv("PEXELS_API_KEY")
ELEVENLABS_API_KEY = os.getenv("ELEVENLABS_API_KEY")

# LLM providers for script generation, tried in priority order in
# script_service.py so a daily quota hit on one doesn't block generation.
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")
GOOGLE_API_KEY_2 = os.getenv("GOOGLE_API_KEY_2")
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY")
HUGGINGFACE_API_KEY = os.getenv("HUGGINGFACE_API_KEY")
CEREBRAS_API_KEY = os.getenv("CEREBRAS_API_KEY")
# Self-hosted OpenAI-compatible model on Modal (e.g. Qwen). When MODAL_LLM_URL and
# MODAL_LLM_TOKEN are set it is tried before every free provider.
# MODAL_LLM_URL is the endpoint's base URL ending in /v1; MODAL_LLM_TOKEN is the
# proxy-auth credential as "<token id>.<token secret>" (sent as a Bearer token).
_modal_url = (os.getenv("MODAL_LLM_URL") or "").strip().rstrip("/")
# OpenAI-style calls live under /v1; add it if the setting was pasted without it.
MODAL_LLM_URL = (_modal_url if _modal_url.endswith("/v1") else _modal_url + "/v1") if _modal_url else None
MODAL_LLM_TOKEN = os.getenv("MODAL_LLM_TOKEN")
MODAL_LLM_MODEL = os.getenv("MODAL_LLM_MODEL")

# Backblaze B2 (optional). When all four are set, finished videos are uploaded
# here instead of only staying on local disk, so they survive redeploys/restarts.
B2_KEY_ID = os.getenv("B2_KEY_ID")
B2_APPLICATION_KEY = os.getenv("B2_APPLICATION_KEY")
B2_BUCKET_NAME = os.getenv("B2_BUCKET_NAME")
B2_ENDPOINT = os.getenv("B2_ENDPOINT")

# Signs session cookies for login. Required.
SESSION_SECRET = os.getenv("SESSION_SECRET")

# Invite codes for signup, comma-separated in INVITE_CODES. When any are set,
# creating an account needs one of them; when none are set signup is open
# (local development). Existing accounts are unaffected.
# Usernames, comma-separated in ADMIN_USERNAMES, that are made admins when they
# sign up or log in. There is no other way to become one on a host without a shell.
ADMIN_USERNAMES = [u.strip() for u in (os.getenv("ADMIN_USERNAMES") or "").split(",") if u.strip()]
INVITE_CODES = [c.strip() for c in (os.getenv("INVITE_CODES") or "").split(",") if c.strip()]

# Set to "true" once the app is only reachable over HTTPS (e.g. behind Caddy)
# so session cookies get the Secure flag. Leave unset for local HTTP dev.
HTTPS_ONLY_COOKIES = os.getenv("HTTPS_ONLY_COOKIES", "false").lower() == "true"

OUTPUT_DIR = "assets"
IMAGE_DIR = f"{OUTPUT_DIR}/images"
AUDIO_DIR = f"{OUTPUT_DIR}/audio"
VIDEO_DIR = f"{OUTPUT_DIR}/videos"

VIDEO_NAME = f"{VIDEO_DIR}/output2.mp4"
AUDIO_NAME = f"{AUDIO_DIR}/voice.wav"

# Jamendo (optional). Background music bed under narration. Needs a free
# developer account at devportal.jamendo.com - register an app there and
# paste its client_id here. Left unset, videos render with narration only;
# nothing else in the pipeline depends on it.
JAMENDO_CLIENT_ID = os.getenv("JAMENDO_CLIENT_ID")

# TTS Configuration
# Options: "polly" (AWS neural, most realistic), "gtts" (free, google),
# "pyttsx3" (free, offline), "elevenlabs" (premium, tiny free quota)
TTS_ENGINE = os.getenv("TTS_ENGINE", "pyttsx3")

# Amazon Polly. Credentials come from the standard boto3 chain - on EC2 that's
# the instance's IAM role, so no keys need to live in .env.
#
# long-form is Polly's narration engine and sounds markedly better than neural
# for this. It isn't offered in every region - notably not ap-south-1, where
# the instance runs - so Polly is called cross-region. IAM is global, so the
# instance role still covers it, and TTS latency is a rounding error next to
# the render.
POLLY_REGION = os.getenv("POLLY_REGION", "us-east-1")
POLLY_VOICE_ID = os.getenv("POLLY_VOICE_ID", "Gregory")
# Free neural voices (TTS_ENGINE=edge). Rate is a signed percent; a touch above
# normal speed suits a short video. Each beat adds its own delivery on top.
EDGE_VOICE = os.getenv("EDGE_VOICE", "en-US-AndrewNeural")
EDGE_RATE = os.getenv("EDGE_RATE", "+4%")
POLLY_ENGINE = os.getenv("POLLY_ENGINE", "long-form")
# long-form already reads at a measured 127 wpm unprompted, so unlike the
# neural voices it needs no slowing down. See _fit_rate in tts_service.py.
POLLY_RATE = os.getenv("POLLY_RATE", "100%")
TTS_VOICE_ID = os.getenv("TTS_VOICE_ID", "")  # For ElevenLabs: use voice ID
TTS_VOICE_NAME = os.getenv("TTS_VOICE_NAME", "default")  # For pyttsx3: voice name
TTS_RATE = int(os.getenv("TTS_RATE", "150"))  # Speech rate (75-300, default 150)
TTS_VOLUME = float(os.getenv("TTS_VOLUME", "1.0"))  # Volume (0.0-1.0)
TTS_LANGUAGE = os.getenv("TTS_LANGUAGE", "en")  # Language code