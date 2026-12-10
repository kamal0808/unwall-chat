#!/usr/bin/env python3
"""Times every wait in one voice turn against the live Unwall: hear (Whisper), Claude's first spoken sentence, first audio.
Usage: tools/voice-latency.py "what's left on billmobi?" [more phrases...]  (macOS: uses `say` to make the audio)"""
import json, os, subprocess, sys, tempfile, time, urllib.request

BASE = "https://unwall.kamalkhatwani69.workers.dev"
KEY = next(l.split("=", 1)[1].strip().strip('"') for l in open(os.path.expanduser("~/.config/unwall/env")) if l.startswith("UNWALL_KEY="))


def req(path, data=None, ctype="application/json", timeout=60):
    body = data if isinstance(data, (bytes, type(None))) else json.dumps(data).encode()
    r = urllib.request.Request(BASE + path, body, {"authorization": f"Bearer {KEY}", "content-type": ctype, "user-agent": "unwall-latency/1"})
    with urllib.request.urlopen(r, timeout=timeout) as f:
        return f.read()


def cursor():
    return (json.loads(req("/api/one?after=999999999&d=0")).get("stream") or [{}])[-1].get("id", 0)


def first_voice(after, t0, limit=40):
    while time.time() - t0 < limit:
        for e in json.loads(req(f"/api/one?after={after}&d=0")).get("stream") or []:
            after = max(after, e["id"])
            if e.get("kind") == "voice" and e.get("text") and not e["text"].startswith("```"):
                return e["text"], time.time() - t0
        time.sleep(0.15)
    return None, None


def turn(phrase):
    d = tempfile.mkdtemp()
    subprocess.run(["say", "-o", f"{d}/a.wav", "--data-format=LEI16@16000", phrase], check=True)
    wav = open(f"{d}/a.wav", "rb").read()
    t0 = time.time()
    text = json.loads(req("/api/one/hear", wav, "audio/wav")).get("text", "")
    t_hear = time.time() - t0
    after = cursor()
    t1 = time.time()
    req("/api/one/voice-turn", {"text": text})
    reply, t_reply = first_voice(after, t1)
    t2 = time.time()
    if reply:
        req("/api/one/speak", {"text": reply})
    t_tts = time.time() - t2
    print(f"{phrase!r}\n  heard {text!r}\n  hear {t_hear:.2f}s | first sentence {t_reply or -1:.2f}s | tts {t_tts:.2f}s | TOTAL {t_hear + (t_reply or 99) + t_tts:.2f}s\n  said: {reply!r}", flush=True)


if __name__ == "__main__":
    for p in sys.argv[1:] or ["Where's Billmobi at?"]:
        turn(p)
