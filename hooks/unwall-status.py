#!/usr/bin/env python3
"""Claude Code hook (Air): tells Unwall the moment a chat starts working, stops, or waits for Kamal.
Events: UserPromptSubmit -> working, Notification -> asked, Stop -> asked if the last reply asks him something, else new."""
import json, os, re, subprocess, sys

URL = "https://unwall.kamalkhatwani69.workers.dev/api/relay/status"


def key():
    try:
        for line in open(os.path.expanduser("~/.config/unwall/env")):
            if line.startswith("UNWALL_KEY="):
                return line.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    return ""


def last_reply(path):
    """The last thing Claude said in the transcript, as plain text."""
    try:
        with open(path, "rb") as f:
            f.seek(0, 2); f.seek(max(0, f.tell() - 400_000))
            lines = f.read().decode("utf-8", "ignore").splitlines()
    except OSError:
        return ""
    for line in reversed(lines):
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if ev.get("type") == "assistant" and not ev.get("isSidechain"):
            text = " ".join(b.get("text", "") for b in (ev.get("message") or {}).get("content") or [] if isinstance(b, dict) and b.get("type") == "text").strip()
            if text:
                return text
    return ""


def status(ev):
    name = ev.get("hook_event_name")
    if name == "UserPromptSubmit":
        return "working", ""
    if name == "Notification":
        return "asked", ev.get("message", "")
    if name == "Stop":
        text = re.sub(r"```[\s\S]*?```", "", last_reply(ev.get("transcript_path", "")))
        asks = [q.strip(" -*>") for q in re.findall(r"[^\n.!?]*\?", text[-600:]) if len(q.strip()) > 10]
        return ("asked", asks[-1]) if asks else ("new", "")
    return None, ""


def main():
    if os.environ.get("UNWALL_RELAY"):  # the relay's own headless brain
        return
    ev = json.load(sys.stdin)
    state, ask = status(ev)
    k = key()
    if not state or not k or not ev.get("session_id"):
        return
    body = json.dumps({"cli": ev["session_id"], "state": state, "ask": ask[:400]})
    # fire and forget: never slow the chat down
    subprocess.Popen(["curl", "-s", "-m", "10", "-X", "POST", URL, "-H", "content-type: application/json", "-H", f"authorization: Bearer {k}",
                      "-H", "user-agent: unwall-hook/1", "--data-binary", body], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


if __name__ == "__main__":
    assert status({"hook_event_name": "UserPromptSubmit"}) == ("working", "")
    try:
        main()
    except Exception:
        pass  # a hook must never break the chat
