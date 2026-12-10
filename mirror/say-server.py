#!/usr/bin/env python3
"""The backup box's voice (unwall-tasks#60): Kokoro (open-source, ~/tts on the mini) turns text into raw 24 kHz 16-bit
audio, so calls through the mini can speak when Cloudflare's voice can't be reached. macOS `say` only if Kokoro is missing. Local only: 127.0.0.1:8814, POST /say {"text": "..."}."""
import json, os, subprocess, tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VOICE = os.environ.get("SAY_VOICE", "Samantha")
TTS = os.path.expanduser("~/tts")
try:
    import numpy as np
    from kokoro_onnx import Kokoro
    KOKORO = Kokoro(f"{TTS}/kokoro-v1.0.onnx", f"{TTS}/voices-v1.0.bin")
except Exception:
    KOKORO = None


def kokoro(text):
    a, _ = KOKORO.create(text, voice=os.environ.get("KOKORO_VOICE", "af_heart"), speed=1.05, lang="en-us")
    return (np.clip(a, -1, 1) * 32767).astype("<i2").tobytes()


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            text = str(json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}").get("text") or "")[:2000]
        except ValueError:
            text = ""
        if not text.strip():
            self.send_response(400); self.end_headers(); return
        if KOKORO:
            pcm = kokoro(text)
        else:
          with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "a.wav")
            subprocess.run(["say", "-v", VOICE, "-o", f, "--data-format=LEI16@24000", "--", text], check=False, timeout=30)
            b = open(f, "rb").read() if os.path.exists(f) else b""
          i = b.find(b"data")
          pcm = b[i + 8:] if i >= 0 else b""
        self.send_response(200 if pcm else 502)
        self.send_header("content-type", "audio/l16;rate=24000"); self.send_header("content-length", str(len(pcm))); self.end_headers()
        self.wfile.write(pcm)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8814), H).serve_forever()
