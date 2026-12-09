#!/usr/bin/env python3
"""Runs the relay's voice brain locally (no Cloudflare) and prints what it would say, with timings.
Usage: CLAUDE_CONFIG_DIR=... tools/brain-test.py brief.txt "turn one" "turn two" ..."""
import importlib.util, json, os, sys, threading, time
spec = importlib.util.spec_from_file_location("relay", os.path.join(os.path.dirname(__file__), "..", "air-relay.py"))
R = importlib.util.module_from_spec(spec); spec.loader.exec_module(R)
if os.environ.get("CLAUDE_CONFIG_DIR"):
    R.CFG["CLAUDE_CODE_OAUTH_TOKEN"] = ""
done, T = threading.Event(), [time.time()]
def event(**e):
    dt = f"{time.time() - T[0]:5.2f}s"
    if e.get("done"): print(f"  {dt} (done)"); done.set()
    elif e.get("tool"): print(f"  {dt} tool {e['tool']}")
    else: print(f"  {dt} {e.get('text','')}")
R.event = event
# dry run: the brain can read, but can't run commands, start agents or write, so nothing reaches anyone
_popen = R.subprocess.Popen
R.subprocess.Popen = lambda cmd, **kw: _popen(cmd + ["--disallowedTools", "Bash", "Agent", "Task", "Write", "Edit", "WebFetch"], **kw)
b = R.Brain()
b.desk = json.load(open(sys.argv[1] + ".desk.json")) if os.path.exists(sys.argv[1] + ".desk.json") else []
with b.lock: b.start()
while b.quiet: time.sleep(0.2)
for i, text in enumerate([open(sys.argv[1]).read()] + sys.argv[2:]):
    print(f"\nKAMAL: {text[:120]}"); done.clear(); T[0] = time.time()
    b.say(text, fresh=(i == 0)); done.wait(120)
    if b.notes: print("  queued notes:", [n[:80] for n in b.notes])
b.p.terminate()
