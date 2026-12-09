# app/services/tts_service.py

import json
import os
import re
import subprocess
import sys
import tempfile
from app.config import (
    AUDIO_NAME,
    EDGE_RATE,
    EDGE_VOICE,
    ELEVENLABS_API_KEY,
    POLLY_ENGINE,
    POLLY_RATE,
    POLLY_REGION,
    POLLY_VOICE_ID,
    TTS_ENGINE,
    TTS_LANGUAGE,
    TTS_RATE,
    TTS_VOICE_ID,
    TTS_VOICE_NAME,
    TTS_VOLUME,
)

# Polly's SynthesizeSpeech caps a request at 3000 billed characters. Scripts
# run past that at the longer video lengths (a 5-minute script is ~3500), so
# they're split on sentence boundaries and the parts concatenated. Kept under
# the ceiling rather than at it so a single long sentence can't tip a chunk
# over.
_POLLY_CHUNK_CHARS = 2500

# Measured end-to-end on a real generated script, paragraph breaks and all -
# clean prose reads much faster and calibrating on it produced a 2:35 video
# for a 2:00 request. Gregory on the long-form engine delivers ~127 wpm at
# its natural rate; the same script ran 108 wpm at 85% and 90 at 70%, so
# duration scales linearly with the rate, which is what lets _fit_rate solve
# for it. Rate is a voice-quality setting as much as a timing one, hence the
# clamp: ~89 wpm at the floor already drags, and the ceiling keeps a long
# script from being rushed.
_BASE_RATE_PERCENT = 100
_BASE_WPM = 127
_MIN_RATE_PERCENT = 70
_MAX_RATE_PERCENT = 130

# Past this much drift the audio is resynthesised once at a corrected rate.
# Set below the 15s the video is allowed to be off by, so a correction only
# fires when it would otherwise miss.
_RETRY_TOLERANCE_SECONDS = 8

class TTSService:
    """Unified TTS service supporting multiple backends"""
    
    def __init__(self, engine=None, output_path=None, target_seconds=None, voice=None):
        self.engine = engine or TTS_ENGINE
        self.audio_path = output_path or AUDIO_NAME
        self.target_seconds = target_seconds
        self.beats = None          # [(text, delivery)] when the caller knows the beats
        self.voice = voice or POLLY_VOICE_ID
        # Populated only by generate_polly, since Polly is the only engine that
        # returns word-level timing. None here means "no exact timings" and
        # callers fall back to estimating caption timing from character counts.
        self.word_timings = None
        self.validate_engine()
    
    def validate_engine(self):
        """Check if selected engine is available"""
        if self.engine == "pyttsx3":
            try:
                import pyttsx3
            except ImportError:
                raise ImportError("pyttsx3 not installed. Run: pip install pyttsx3")
        elif self.engine == "gtts":
            try:
                from gtts import gTTS
            except ImportError:
                raise ImportError("gTTS not installed. Run: pip install gTTS")
        elif self.engine == "elevenlabs":
            try:
                from elevenlabs.client import ElevenLabs
            except ImportError:
                raise ImportError("elevenlabs not installed. Run: pip install elevenlabs")
            if not ELEVENLABS_API_KEY:
                raise ValueError("ELEVENLABS_API_KEY not set in .env")
        elif self.engine == "edge":
            try:
                import edge_tts  # noqa: F401
            except ImportError:
                raise ImportError("edge-tts not installed. Run: pip install edge-tts")
        elif self.engine == "polly":
            try:
                import boto3  # noqa: F401
            except ImportError:
                raise ImportError("boto3 not installed. Run: pip install boto3")
        else:
            raise ValueError(f"Unknown TTS engine: {self.engine}")
    
    def generate_pyttsx3(self, text):
        """Generate audio using pyttsx3 (free, local, natural)"""
        print("🎙️  Generating audio using pyttsx3...")
        import pyttsx3
        
        engine = pyttsx3.init()
        
        # Set voice
        voices = engine.getProperty('voices')
        if TTS_VOICE_NAME != "default" and len(voices) > 0:
            for voice in voices:
                if TTS_VOICE_NAME.lower() in voice.name.lower():
                    engine.setProperty('voice', voice.id)
                    break
        
        # Set speech rate and volume
        engine.setProperty('rate', TTS_RATE)
        engine.setProperty('volume', TTS_VOLUME)
        
        # Save to file
        engine.save_to_file(text, self.audio_path)
        engine.runAndWait()
        engine.stop()
        
        print(f"✅ Audio saved to {self.audio_path}")
        return self.audio_path
    
    def generate_gtts(self, text):
        """Generate audio using Google Text-to-Speech (free)"""
        print("🎙️  Generating audio using Google TTS...")
        from gtts import gTTS
        
        tts = gTTS(text=text, lang=TTS_LANGUAGE, slow=False)
        tts.save(self.audio_path)
        
        print(f"✅ Audio saved to {self.audio_path}")
        return self.audio_path
    
    def generate_elevenlabs(self, text):
        """Generate audio using ElevenLabs (premium, best quality)"""
        print("🎙️  Generating audio using ElevenLabs...")
        try:
            from elevenlabs.client import ElevenLabs
        except ImportError:
            from elevenlabs import ElevenLabs
        
        client = ElevenLabs(api_key=ELEVENLABS_API_KEY)
        
        # Default voice IDs if not specified
        voice_id = TTS_VOICE_ID or "21m00Tcm4TlvDq8ikWAM"  # Rachel voice
        
        audio = client.generate(
            text=text,
            voice=voice_id,
            model="eleven_monolingual_v1"
        )
        
        # Save audio
        with open(self.audio_path, 'wb') as f:
            for chunk in audio:
                f.write(chunk)
        
        print(f"✅ Audio saved to {self.audio_path}")
        return self.audio_path
    
    def generate_polly(self, text):
        """Generate audio using Amazon Polly neural voices (most realistic)"""
        print("🎙️  Generating audio using Amazon Polly...")
        import boto3

        # No explicit credentials: boto3's default chain picks up the EC2
        # instance role, so nothing secret has to live in .env.
        client = boto3.client("polly", region_name=POLLY_REGION)

        rate = _fit_rate(text, self.target_seconds)
        self._synthesize_at(client, text, rate)

        # Predicting the rate from an average words-per-minute leaves a few
        # percent of error, which is invisible on a one-minute video and about
        # 25 seconds on a five-minute one. The finished audio is right here to
        # measure, so rather than trust the estimate, check it and correct once
        # against what was actually produced.
        if self.target_seconds:
            actual = _probe_duration(self.audio_path)
            if actual and abs(actual - self.target_seconds) > _RETRY_TOLERANCE_SECONDS:
                corrected = _scale_rate(rate, actual / self.target_seconds)
                if corrected != rate:
                    print(f"   {actual:.0f}s vs {self.target_seconds}s target, retrying at {corrected}")
                    self._synthesize_at(client, text, corrected)

        print(f"✅ Audio saved to {self.audio_path}")
        return self.audio_path

    def _synthesize_at(self, client, text, rate):
        parts = []
        word_timings = []
        offset = 0.0
        try:
            for index, chunk in enumerate(_split_for_polly(text)):
                ssml = _to_ssml(chunk, rate)
                response = client.synthesize_speech(
                    Text=ssml, TextType="ssml", OutputFormat="mp3",
                    VoiceId=self.voice, Engine=POLLY_ENGINE,
                )
                part_path = f"{self.audio_path}.part{index}.mp3"
                with open(part_path, "wb") as handle:
                    handle.write(response["AudioStream"].read())
                parts.append(part_path)

                # A second request for the same text, at the same rate, gets
                # the same timing - Polly's synthesis is deterministic given
                # identical input. Marks come back as milliseconds from the
                # start of this chunk, so they're shifted by the running total
                # of the chunks already placed, using each part's real
                # measured duration rather than the requested one, since a
                # sentence-boundary split rarely divides the audio exactly
                # where the character count implied.
                for mark in _fetch_word_marks(client, ssml, self.voice):
                    word_timings.append(
                        {
                            "word": mark["value"],
                            "start": offset + mark["time"] / 1000,
                        }
                    )
                offset += _probe_duration(part_path) or 0.0

            _concat_audio(parts, self.audio_path)
            self.word_timings = word_timings or None
        finally:
            for part in parts:
                if os.path.exists(part):
                    os.remove(part)

    def generate(self, text):
        """Generate audio using configured engine"""
        if not text or len(text.strip()) == 0:
            raise ValueError("Text cannot be empty")
        
        if self.engine == "pyttsx3":
            return self.generate_pyttsx3(text)
        elif self.engine == "gtts":
            return self.generate_gtts(text)
        elif self.engine == "elevenlabs":
            return self.generate_elevenlabs(text)
        elif self.engine == "polly":
            return self.generate_polly(text)
        elif self.engine == "edge":
            return self.generate_edge(text)
        else:
            raise ValueError(f"Unknown engine: {self.engine}")

    def generate_edge(self, text):
        """Neural voices over Microsoft's Edge read-aloud service: free, no key,
        and it reports each word's start time, so captions stay exactly in sync
        as they do with Polly. It is an unofficial endpoint, so a failure (no
        network, throttling, the service changing) falls back to gTTS rather than
        failing the video."""
        print("🎙️  Generating audio using Edge neural voice...")
        voice = _edge_voice(self.voice)
        rate = EDGE_RATE
        try:
            # Beat by beat when the beats are known, so each one is delivered to
            # suit it; otherwise (or if that fails) the whole script in one go.
            synthesize = self._edge_synthesize
            if self.beats and len(self.beats) >= 2:
                synthesize = self._edge_synthesize_beats
                try:
                    synthesize(voice, rate)
                except Exception as err:
                    print(f"   per-beat delivery failed ({err}); reading the script in one go")
                    synthesize = self._edge_synthesize
                    synthesize(text, voice, rate)
            else:
                synthesize(text, voice, rate)
            # Same self-correction as Polly: the script's real length is only
            # known once it has been spoken, so measure and correct once.
            if self.target_seconds:
                actual = _probe_duration(self.audio_path)
                if actual and abs(actual - self.target_seconds) > _RETRY_TOLERANCE_SECONDS:
                    corrected = _edge_rate_for(rate, actual / self.target_seconds)
                    if corrected != rate:
                        print(f"   {actual:.0f}s vs {self.target_seconds}s target, retrying at {corrected}")
                        if synthesize == self._edge_synthesize_beats:
                            synthesize(voice, corrected)
                        else:
                            synthesize(text, voice, corrected)
        except Exception as err:
            print(f"⚠️  Edge voice failed ({err}); falling back to gTTS")
            self.word_timings = None
            return self.generate_gtts(text)
        print(f"✅ Audio saved to {self.audio_path}")
        return self.audio_path

    def _edge_synthesize(self, text, voice, rate):
        import asyncio
        import edge_tts

        words = []

        async def run():
            comm = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
            with open(self.audio_path, "wb") as handle:
                async for chunk in comm.stream():
                    if chunk["type"] == "audio":
                        handle.write(chunk["data"])
                    elif chunk["type"] == "WordBoundary":
                        # offsets arrive in 100-nanosecond ticks
                        words.append({"word": chunk["text"], "start": chunk["offset"] / 1e7})

        _run_async(run())
        if not words or not os.path.exists(self.audio_path) or os.path.getsize(self.audio_path) < 1000:
            raise RuntimeError("the service returned no audio")
        self.word_timings = words

    def _edge_synthesize_beats(self, voice, base_rate):
        """Speak each beat separately with delivery suited to it (see DELIVERY),
        leave a deliberate pause after it, and join the pieces. Word times are
        shifted by where each beat starts, so callers still get one flat list."""
        import edge_tts

        folder = tempfile.mkdtemp(prefix="edge_beats_")
        wavs, words, offset = [], [], 0.0
        try:
            for i, (text, delivery) in enumerate(self.beats):
                d_rate, d_pitch, d_volume, gap = DELIVERY.get(delivery, DELIVERY[DEFAULT_DELIVERY])
                spoken, plan = _speakable(text)
                mp3 = os.path.join(folder, f"{i}.mp3")
                marks = []

                async def run(spoken=spoken, mp3=mp3, marks=marks):
                    comm = edge_tts.Communicate(
                        spoken, voice, rate=_combine_rate(base_rate, d_rate), pitch=f"{d_pitch:+d}Hz",
                        volume=f"{d_volume:+d}%", boundary="WordBoundary",
                    )
                    with open(mp3, "wb") as handle:
                        async for chunk in comm.stream():
                            if chunk["type"] == "audio":
                                handle.write(chunk["data"])
                            elif chunk["type"] == "WordBoundary":
                                marks.append({"word": chunk["text"], "start": chunk["offset"] / 1e7})

                _run_async(run())
                if not marks or not os.path.exists(mp3) or os.path.getsize(mp3) < 500:
                    raise RuntimeError(f"beat {i + 1} came back empty")
                wav = os.path.join(folder, f"{i}.wav")
                pad = 0 if i == len(self.beats) - 1 else gap
                subprocess.run(
                    ["ffmpeg", "-y", "-loglevel", "error", "-i", mp3, "-af", f"apad=pad_dur={pad}",
                     "-ar", "24000", "-ac", "1", wav],
                    check=True, capture_output=True,
                )
                length = _probe_duration(wav)
                if not length:
                    raise RuntimeError(f"beat {i + 1} has no length")
                words += [{"word": m["word"], "start": m["start"] + offset} for m in _restore_words(marks, plan)]
                offset += length
                wavs.append(wav)
            _concat_audio(wavs, self.audio_path)
        finally:
            for name in os.listdir(folder):
                try:
                    os.remove(os.path.join(folder, name))
                except OSError:
                    pass
            os.rmdir(folder)
        self.word_timings = words

    def list_available_voices(self):
        """List available voices for current engine"""
        if self.engine == "pyttsx3":
            import pyttsx3
            engine = pyttsx3.init()
            voices = engine.getProperty('voices')
            print("\n📢 Available pyttsx3 voices:")
            for i, voice in enumerate(voices):
                print(f"  {i}: {voice.name}")
            return voices
        else:
            print(f"Voice listing not implemented for {self.engine}")
            return []


# Polly voice names the templates use, mapped to the closest Edge neural voice.
_EDGE_VOICE_FOR = {
    "Gregory": "en-US-AndrewNeural", "Matthew": "en-US-GuyNeural", "Stephen": "en-US-ChristopherNeural",
    "Joanna": "en-US-AriaNeural", "Ruth": "en-US-JennyNeural", "Kendra": "en-US-MichelleNeural",
    "Amy": "en-GB-SoniaNeural",
    # Multilingual neural voices: noticeably more natural and expressive.
    "Ava": "en-US-AvaMultilingualNeural", "Emma": "en-US-EmmaMultilingualNeural",
    "Brian": "en-US-BrianMultilingualNeural", "Andrew": "en-US-AndrewMultilingualNeural",
    "Guy": "en-US-GuyNeural", "Christopher": "en-US-ChristopherNeural",
}

# How each kind of beat is delivered: (rate change in percentage points, pitch in
# Hz, volume in percent, pause after the beat in seconds). A hook is brisk and
# bright; dread and reveals slow down, drop and leave room before the next line.
DELIVERY = {
    "calm": (-2, 0, 0, 0.25),
    "excited": (8, 6, 4, 0.15),
    "tense": (-5, -4, -2, 0.32),
    "dramatic": (-9, -6, 0, 0.45),
    "playful": (4, 5, 2, 0.18),
}
DEFAULT_DELIVERY = "calm"

# Said as written, a few tech words come out wrong. Each is swapped for a
# spelling the voice says correctly just before synthesis; the captions keep
# the original word (see _restore_words).
_PRONOUNCE = {
    "kubectl": "kube control", "nginx": "engine x", "SQL": "sequel", "GPU": "G P U", "CPU": "C P U",
    "API": "A P I", "APIs": "A P Is", "DNS": "D N S", "HTTPS": "H T T P S", "HTTP": "H T T P", "TCP": "T C P",
    "URL": "U R L", "AWS": "A W S", "JSON": "jason", "CSS": "C S S", "HTML": "H T M L", "IP": "I P",
    "CI/CD": "C I C D", "GitHub": "Git Hub",
}
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")


def _edge_voice(requested):
    """An explicit EDGE_VOICE setting wins; otherwise a template's Polly voice name
    maps to its closest Edge voice, and anything unknown gets the default."""
    if os.getenv("EDGE_VOICE"):
        return EDGE_VOICE
    if requested and requested.endswith("Neural"):
        return requested
    return _EDGE_VOICE_FOR.get(requested, EDGE_VOICE)


def _speakable(text):
    """(text to synthesize, plan) for one beat. Strips markdown and emoji and
    swaps awkward tech words for a spelling the voice says correctly. The plan is
    [(original word, number of spoken words)] so captions can show what was
    written (see _restore_words)."""
    plan, spoken = [], []
    for raw in text.replace("&", " and ").split():
        word = _EMOJI.sub("", raw).replace("*", "").replace("#", "").replace("`", "").strip("_")
        if not word:
            continue
        core = word.strip(".,!?;:\"'()")
        said = word.replace(core, _PRONOUNCE[core], 1) if core in _PRONOUNCE else word
        plan.append((word, len(said.split())))
        spoken.append(said)
    return " ".join(spoken), plan


def _restore_words(marks, plan):
    """The service's word marks relabelled with the beat's original words, when
    the counts line up (several spoken words that came from one written word
    collapse to one, at the first one's time). Otherwise the marks as given."""
    if sum(n for _, n in plan) != len(marks):
        return marks
    out, i = [], 0
    for word, n in plan:
        out.append({"word": word, "start": marks[i]["start"]})
        i += n
    return out


def _combine_rate(base, delta_points):
    """Edge rate string for a base rate with a beat's change applied on top."""
    factor = (1 + float(base.rstrip("%")) / 100) * (1 + delta_points / 100)
    return f"{round(max(-35, min(50, (factor - 1) * 100))):+d}%"


def _edge_rate_for(rate, factor):
    """Edge rates are signed percents relative to normal speed. Speaking faster
    by `factor` shortens the audio by that factor, so scale the speed multiplier,
    clamped where the voice still sounds natural."""
    current = 1 + float(rate.rstrip("%")) / 100
    scaled = max(0.8, min(1.3, current * factor))
    return f"{round((scaled - 1) * 100):+d}%"


def _run_async(coro):
    """Run a coroutine to completion from sync code, including when a loop is
    already running on this thread (then it goes to a helper thread)."""
    import asyncio
    import threading

    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    box = {}

    def target():
        try:
            box["value"] = asyncio.run(coro)
        except BaseException as err:  # noqa: BLE001 - re-raised below
            box["error"] = err

    thread = threading.Thread(target=target)
    thread.start()
    thread.join()
    if "error" in box:
        raise box["error"]
    return box.get("value")


def _to_ssml(text, rate=None):
    """Wrap narration in SSML so its rate can be set. The escape matters: an
    unescaped & or < in a script would make Polly reject the whole request as
    malformed SSML."""
    escaped = (
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    )
    return f'<speak><prosody rate="{rate or POLLY_RATE}">{escaped}</prosody></speak>'


def _fetch_word_marks(client, ssml, voice):
    """Word-level timing for one chunk. Polly only emits speech marks for
    OutputFormat=json, separate from the audio request - there's no combined
    call - so this doubles the request count per chunk. It's still one extra
    request per beat's-worth of narration, not per word."""
    response = client.synthesize_speech(
        Text=ssml, TextType="ssml", OutputFormat="json",
        SpeechMarkTypes=["word"], VoiceId=voice, Engine=POLLY_ENGINE,
    )
    raw = response["AudioStream"].read().decode("utf-8")
    marks = []
    for line in raw.splitlines():
        if line.strip():
            marks.append(json.loads(line))
    return marks


def _probe_duration(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", path],
        capture_output=True, text=True,
    )
    try:
        return float(result.stdout.strip())
    except ValueError:
        return None


def _scale_rate(rate, factor):
    """Speaking faster by `factor` shortens the audio by the same factor, so
    the correction is just the current rate times how far off it came out."""
    current = float(rate.rstrip("%"))
    scaled = current * factor
    return f"{round(max(_MIN_RATE_PERCENT, min(_MAX_RATE_PERCENT, scaled)))}%"


def _fit_rate(text, target_seconds):
    """Pick the speaking rate that makes this script land on the requested
    length.

    The model will not reliably write to a word count. Asked for the same
    3-minute script twice it returned 344 words once and 212 the next time,
    which is the difference between a 3:14 video and a 1:47 one, and no amount
    of prompt tightening made it dependable. Rather than keep guessing at the
    word target, the script is taken as given and the delivery is fitted to
    it, which is arithmetic rather than persuasion.

    Clamped because rate is a voice quality setting as much as a timing one -
    past these bounds the narration starts to sound wrong, so an extremely
    short script stays short instead of being dragged out into a drawl.
    """
    words = len(text.split())
    if not words or not target_seconds:
        return POLLY_RATE

    required_wpm = words / (target_seconds / 60)
    rate = _BASE_RATE_PERCENT * required_wpm / _BASE_WPM
    return f"{round(max(_MIN_RATE_PERCENT, min(_MAX_RATE_PERCENT, rate)))}%"


def _split_for_polly(text, limit=_POLLY_CHUNK_CHARS):
    """Split on sentence boundaries so no chunk ends mid-sentence - Polly would
    otherwise drop the intonation of a clipped sentence and the seam would be
    audible where the parts join."""
    sentences = re.split(r"(?<=[.!?])\s+", text.strip())
    chunks = []
    current = ""
    for sentence in sentences:
        if current and len(current) + len(sentence) + 1 > limit:
            chunks.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        chunks.append(current)
    return chunks or [text]


def _concat_audio(parts, output_path):
    """Join the synthesized parts. Re-encoding through ffmpeg's concat demuxer
    rather than splicing the MP3 bytes directly, so the result carries one
    coherent timeline - the render step measures this file's duration to time
    the captions, and a byte-spliced MP3 reports its length unreliably."""
    if len(parts) == 1:
        os.replace(parts[0], output_path)
        return

    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as manifest:
        for part in parts:
            manifest.write(f"file '{os.path.abspath(part)}'\n")
        manifest_path = manifest.name

    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-f", "concat", "-safe", "0",
                "-i", manifest_path, "-c", "copy", output_path,
            ],
            check=True,
            capture_output=True,
        )
    finally:
        os.remove(manifest_path)


# Backward compatibility function
def generate_audio(text, engine=None, output_path=None, target_seconds=None, voice=None, beats=None):
    """Returns (audio_path, word_timings). word_timings is a list of
    {"word", "start"} in seconds for engines that report it (Polly); None for
    the others, so callers fall back to estimating caption timing from
    character counts."""
    service = TTSService(engine=engine, output_path=output_path, target_seconds=target_seconds, voice=voice)
    service.beats = beats
    path = service.generate(text)
    return path, service.word_timings