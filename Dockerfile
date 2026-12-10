FROM python:3.11-slim

WORKDIR /app

# ffmpeg is required by moviepy for video rendering.
# espeak-ng (+ its espeak-compatible shim) is required by pyttsx3 for offline TTS.
# Prefer TTS_ENGINE=gtts in production - it needs no native library, only outbound internet.
# build-essential compiles quickjs (the scene-program sandbox), which has no wheel on every platform.
# libegl1 is skia-python's one runtime requirement (it draws the animated tutorials);
# without it `import skia` fails.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    espeak-ng \
    espeak-ng-espeak \
    libegl1 \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --from=litestream/litestream:0.3.13 /usr/local/bin/litestream /usr/local/bin/litestream

COPY . .

ENV PORT=8000
EXPOSE 8000

CMD ["sh", "/app/start.sh"]
