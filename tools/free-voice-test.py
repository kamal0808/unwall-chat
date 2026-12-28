"""Talks to the free voice like call.js does: a setup, then spoken clips in real time; prints what it hears and how long each reply takes.
Run on the mini with the voice-relay venv: python free-voice-test.py clip1.wav clip2.wav (16 kHz mono)."""
import asyncio, base64, json, sys, time, wave
import websockets

async def main(clips):
    async with websockets.connect("ws://127.0.0.1:8796") as ws:
        await ws.send(json.dumps({"setup": {"systemInstruction": {"parts": [{"text": "You are Unwall, Kamal's friend on a voice call. Short, warm, plain English."}]},
                                            "tools": [{"functionDeclarations": [{"name": "search_brain", "description": "Look up TOPC's memory.", "parameters": {"type": "OBJECT", "properties": {"query": {"type": "STRING"}}, "required": ["query"]}}]}]}}))
        print(json.loads(await ws.recv()))
        await ws.send(json.dumps({"clientContent": {"turns": [{"role": "user", "parts": [{"text": "(Kamal just picked up. Greet him in one short line.)"}]}], "turnComplete": True}}))
        state = {"t": time.time(), "first": None}
        async def reader():
            async for raw in ws:
                m = json.loads(raw); c = m.get("serverContent", {})
                if "toolCall" in m:
                    print(f'  {time.time()-state["t"]:.2f}s TOOL', m["toolCall"]["functionCalls"])
                    await ws.send(json.dumps({"toolResponse": {"functionResponses": [{"id": f["id"], "name": f["name"], "response": {"found": "GoStock: the release goes out Friday; Kamal tests it first."}} for f in m["toolCall"]["functionCalls"]]}}))
                if c.get("modelTurn") and state["first"] is None:
                    state["first"] = time.time() - state["t"]; print(f'  first audio {state["first"]:.2f}s after he stopped')
                for k in ("inputTranscription", "outputTranscription"):
                    if k in c: print(f'  {time.time()-state["t"]:.2f}s {"HEARD" if k[0]=="i" else "SAYS"}:', c[k]["text"])
                if c.get("turnComplete"): print("  -- turn done")
        r = asyncio.create_task(reader())
        await asyncio.sleep(6)
        silence = b"\0" * 640
        for clip in clips:
            pcm = wave.open(clip).readframes(10**9)
            print("HE SAYS", clip)
            for i in range(0, len(pcm), 640):
                await ws.send(json.dumps({"realtimeInput": {"audio": {"data": base64.b64encode(pcm[i:i+640]).decode()}}})); await asyncio.sleep(0.02)
            state["t"], state["first"] = time.time(), None
            for _ in range(500):
                await ws.send(json.dumps({"realtimeInput": {"audio": {"data": base64.b64encode(silence).decode()}}})); await asyncio.sleep(0.02)
        r.cancel()

asyncio.run(main(sys.argv[1:]))
