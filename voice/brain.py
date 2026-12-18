"""Answers a voice call's lookups in TOPC's brain. Runs on the mini, next to the brain (launchd com.kamal.unwall-brain), and
holds one request open to Unwall until a call asks. `python3 brain.py "query"` looks one thing up and prints it."""
import json, os, re, sys, threading, time, urllib.request

UNWALL = "https://unwall.kamalkhatwani69.workers.dev"
BRAIN = "http://127.0.0.1:8765/mcp"
# client work stays off Gemini, as on the call's own list
CLIENT = re.compile(r"gostock|stockup|qbd|quickbooks|peoplewiz|dashoz|apricot|timey|linktoany", re.I)
sid = None


def mcp(method, params, notify=False):
    global sid
    body = {"jsonrpc": "2.0", "method": method, "params": params, **({} if notify else {"id": 1})}
    req = urllib.request.Request(BRAIN, json.dumps(body).encode(), {"content-type": "application/json", "accept": "application/json, text/event-stream", **({"mcp-session-id": sid} if sid else {})})
    with urllib.request.urlopen(req, timeout=9) as r:
        sid = r.headers.get("mcp-session-id") or sid
        data = [l[5:] for l in r.read().decode().splitlines() if l.startswith("data:")]
        return json.loads(data[-1]) if data else None


def search(q):
    r = mcp("tools/call", {"name": "bm_search", "arguments": {"project": "topc", "query": q, "page_size": 4, "lines": 0, "max_matches": 40}})
    return "\n".join(c.get("text", "") for c in r["result"]["content"])


def look_up(q):
    """The best notes' current facts, without facts since replaced or client work."""
    global sid
    try:
        found = search(q)
    except Exception:  # no session yet, or the brain restarted
        sid = None
        mcp("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "unwall-call", "version": "1"}})
        mcp("notifications/initialized", {}, notify=True)
        found = search(q)
    words = lambda t: set(re.findall(r"\w{3,}", t.lower()))
    out = []
    for note in re.split(r"^- things/", found, flags=re.M)[1:]:
        title, _, rest = note.partition("\n")
        facts = [re.sub(r"^\s*\d+: - ", "- ", l)[:500] for l in rest.splitlines() if re.match(r"\s*\d+: - \[", l) and "#replaced" not in l and not CLIENT.search(l)]
        # most words in common first, then newest
        facts.sort(key=lambda l: (len(words(q) & words(l)), max(re.findall(r"20\d\d-\d\d-\d\d", l), default="")), reverse=True)
        if facts and not CLIENT.search(title):
            out.append(title.split("|")[-1].strip() + ":\n" + "\n".join(facts[:8]))
    return "\n\n".join(out) or "Nothing found."


def call(path, body, timeout):
    key = open(os.path.expanduser("~/.config/unwall-key")).read().strip()
    req = urllib.request.Request(UNWALL + path, json.dumps(body).encode(), {"content-type": "application/json", "authorization": f"Bearer {key}", "user-agent": "unwall-brain/1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b"null")


def answer(job):
    t = time.time()
    try:
        text = look_up(job["q"])
    except Exception as e:
        print("lookup:", str(e)[:200], flush=True)
        text = "The brain can't be reached right now; use ask_claude."
    call("/api/relay/brain", {"re": job["re"], "text": text}, 10)
    print(f"answered in {time.time() - t:.1f}s", flush=True)


def main():
    while True:
        try:
            for job in call("/api/relay/brain-next", {}, 40)["jobs"]:
                threading.Thread(target=answer, args=(job,)).start()
        except Exception as e:
            print("waiting:", str(e)[:160], flush=True)
            time.sleep(5)


if __name__ == "__main__":
    print(look_up(" ".join(sys.argv[1:]))) if len(sys.argv) > 1 else main()
