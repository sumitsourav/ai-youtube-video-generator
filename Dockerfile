FROM python:3.11-slim

WORKDIR /app

# ffmpeg is required by moviepy for video rendering.
# espeak-ng (+ its espeak-compatible shim) is required by pyttsx3 for offline TTS.
# Prefer TTS_ENGINE=gtts in production - it needs no native library, only outbound internet.
# libegl1 is skia-python's one runtime requirement (it draws the animated tutorials);
# without it `import skia` fails.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    espeak-ng \
    espeak-ng-espeak \
    libegl1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

ENV PORT=8000
EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.api:app --host 0.0.0.0 --port ${PORT}"]
