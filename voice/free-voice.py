"""Unwall's free voice, on the Mac mini: the same wire protocol as Gemini Live, so call.js only changes its address.
Moonshine hears (local), Claude Haiku talks (TOPC's monthly API credits), Kokoro speaks (local). (unwall-tasks#76)
Run: <voice-relay venv>/bin/python free-voice.py   (listens on 127.0.0.1:8796; `tailscale serve` puts it on the tailnet)
Needs ANTHROPIC_API_KEY in ~/.config/unwall-voice/env."""
import asyncio, base64, glob, json, os, re, time
import numpy as np, websockets, anthropic
from kokoro_onnx import Kokoro
from moonshine_voice import Transcriber, get_model_for_language, string_to_model_arch
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams, VADState

HOME = os.path.expanduser("~")
for line in open(os.path.join(HOME, ".config/unwall-voice/env")):
    if "=" in line:
        k, v = line.strip().split("=", 1)
        os.environ.setdefault(k, v.strip('"'))
MODEL = os.environ.get("VOICE_MODEL", "claude-haiku-5-5")
VOICE = os.environ.get("VOICE_NAME", "af_heart")
KD = os.path.join(HOME, ".cache/pipecat/kokoro-onnx")
TTS = Kokoro(glob.glob(KD + "/*.onnx")[0], glob.glob(KD + "/*.bin")[0])
STT = Transcriber(*get_model_for_language("en", string_to_model_arch("small-streaming")))
LLM = anthropic.AsyncAnthropic()
SENTENCE = re.compile(r"(.+?[.!?])(\s+|$)", re.S)


def b64(pcm):
    return base64.b64encode(pcm).decode()


def schema(p):
    """Gemini's upper-case types to JSON Schema."""
    if isinstance(p, dict):
        return {k: (v.lower() if k == "type" and isinstance(v, str) else schema(v)) for k, v in p.items()}
    return [schema(x) for x in p] if isinstance(p, list) else p


def tools_of(setup):
    out = []
    for t in setup.get("tools") or []:
        for f in t.get("functionDeclarations") or []:
            out.append({"name": f["name"], "description": f.get("description", ""),
                        "input_schema": schema(f.get("parameters") or {"type": "OBJECT", "properties": {}})})
        if "googleSearch" in t:
            out.append({"type": "web_search_20250305", "name": "web_search", "max_uses": 2})
    return out


def speak(text):
    """Kokoro at 24 kHz, as 16-bit PCM."""
    a, _ = TTS.create(text, voice=VOICE, speed=1.05, lang="en-us")
    return (np.clip(a, -1, 1) * 32767).astype("<i2").tobytes()


class Call:
    def __init__(self, ws):
        self.ws, self.history, self.system, self.tools = ws, [], "", []
        self.reply = None  # the task speaking now
        self.waiting = {}  # tool call id -> future
        self.vad = SileroVADAnalyzer(params=VADParams(confidence=0.7, start_secs=0.2, stop_secs=0.7, min_volume=0.5))
        self.vad.set_sample_rate(16000)
        self.heard, self.pre, self.state = bytearray(), bytearray(), VADState.QUIET

    async def send(self, m):
        await self.ws.send(json.dumps(m))

    def user(self, text):
        if self.history and self.history[-1]["role"] == "user" and all(b.get("type") == "text" for b in self.history[-1]["content"]):
            self.history[-1]["content"].append({"type": "text", "text": text})
        else:
            self.history.append({"role": "user", "content": [{"type": "text", "text": text}]})

    async def interrupt(self):
        if self.reply and not self.reply.done():
            self.reply.cancel()
            await self.send({"serverContent": {"interrupted": True}})

    def answer(self):
        self.reply = asyncio.create_task(self.respond())

    async def respond(self):
        said = []
        try:
            while True:
                async with LLM.messages.stream(model=MODEL, max_tokens=600, tools=self.tools, messages=self.history,
                                               system=[{"type": "text", "text": self.system, "cache_control": {"type": "ephemeral"}}]) as s:
                    buf = ""
                    async for ev in s:
                        if ev.type == "content_block_delta" and ev.delta.type == "text_delta":
                            buf += ev.delta.text
                            while (m := SENTENCE.match(buf)):
                                await self.say(m.group(1).strip()); said.append(m.group(1)); buf = buf[m.end():]
                    if buf.strip():
                        await self.say(buf.strip()); said.append(buf)
                    msg = await s.get_final_message()
                self.history.append({"role": "assistant", "content": [b.model_dump(exclude_none=True) for b in msg.content]})
                calls = [b for b in msg.content if b.type == "tool_use"]
                if not calls:
                    break
                futs = {c.id: asyncio.get_running_loop().create_future() for c in calls}
                self.waiting.update(futs)
                await self.send({"toolCall": {"functionCalls": [{"id": c.id, "name": c.name, "args": c.input} for c in calls]}})
                results = await asyncio.wait_for(asyncio.gather(*futs.values()), 30)
                self.history.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": json.dumps(r)[:8000]}
                                                                 for i, r in zip(futs, results)]})
            await self.send({"serverContent": {"turnComplete": True}})
        except asyncio.CancelledError:
            # cut off: keep only what he heard, so the history matches the call
            last = self.history[-1] if self.history else {}
            if last.get("role") == "assistant":
                ids = [x["id"] for x in last["content"] if x.get("type") == "tool_use"]
                if ids:  # a request needs its answer, or the next one is refused
                    self.history.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": "(he cut in)"} for i in ids]})
            elif said:
                self.history.append({"role": "assistant", "content": [{"type": "text", "text": "".join(said) + " —"}]})
            raise
        except Exception as e:
            print("reply:", repr(e)[:300], flush=True)
            await self.send({"serverContent": {"turnComplete": True}})

    async def say(self, text):
        pcm = await asyncio.to_thread(speak, text)
        await self.send({"serverContent": {"outputTranscription": {"text": text + " "}}})
        for i in range(0, len(pcm), 9600):
            await self.send({"serverContent": {"modelTurn": {"parts": [{"inlineData": {"mimeType": "audio/pcm;rate=24000", "data": b64(pcm[i:i + 9600])}}]}}})

    async def audio(self, pcm):
        st = await self.vad.analyze_audio(pcm)
        if st in (VADState.STARTING, VADState.SPEAKING) and self.state == VADState.QUIET:
            self.heard = bytearray(self.pre)
        if st != VADState.QUIET:
            self.heard += pcm
        if st == VADState.SPEAKING and self.state != VADState.SPEAKING:
            await self.interrupt()
        if st == VADState.QUIET and self.state != VADState.QUIET and len(self.heard) > 16000 * 2 * 0.3:
            a = np.frombuffer(bytes(self.heard), dtype="<i2").astype(np.float32) / 32768
            r = await asyncio.to_thread(STT.transcribe_without_streaming, a.tolist(), 16000)
            text = " ".join(l.text for l in getattr(r, "lines", []) if l.text).strip()
            if text:
                await self.send({"serverContent": {"inputTranscription": {"text": text}}})
                await self.interrupt()
                self.user(text)
                self.answer()
        self.state = st
        self.pre = (self.pre + pcm)[-16000 * 2 * 3 // 10:]

    async def run(self):
        async for raw in self.ws:
            m = json.loads(raw)
            if "setup" in m:
                s = m["setup"]
                self.system = "".join(p.get("text", "") for p in (s.get("systemInstruction") or {}).get("parts", [])) + \
                    "\n\nThis is a spoken call: no markdown, lists or emoji, and only short sentences. His words come from imperfect speech recognition, so names are often misheard (\"gas stock\" is GoStock): take the closest of his project names, never ask what a garbled word means. Before calling a tool, say a few words first so he isn't left in silence."
                self.tools = tools_of(s)
                await self.send({"setupComplete": {}})
            elif "realtimeInput" in m:
                await self.audio(base64.b64decode(m["realtimeInput"]["audio"]["data"]))
            elif "clientContent" in m:
                c = m["clientContent"]
                for t in c.get("turns") or []:
                    self.user("".join(p.get("text", "") for p in t.get("parts", [])))
                if c.get("turnComplete") and not (self.reply and not self.reply.done()):
                    self.answer()
            elif "toolResponse" in m:
                for r in m["toolResponse"].get("functionResponses") or []:
                    f = self.waiting.pop(r.get("id"), None)
                    if f and not f.done():
                        f.set_result(r.get("response"))


async def handle(ws):
    print("call from", ws.remote_address, time.strftime("%H:%M"), flush=True)
    try:
        await Call(ws).run()
    except websockets.ConnectionClosed:
        pass
    print("call ended", time.strftime("%H:%M"), flush=True)


async def main():
    async with websockets.serve(handle, "127.0.0.1", int(os.environ.get("VOICE_PORT", 8796)), max_size=2**22):
        print("free voice ready", flush=True)
        await asyncio.Future()

if __name__ == "__main__":
    asyncio.run(main())
