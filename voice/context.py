"""Feeds voice-relay what Unwall knows: the time, today's calendar and the chats waiting on Kamal.
Runs on the mini every few minutes; rewrites voice-relay's rules file only between calls,
since a changed rules file reconnects an open voice window."""
import json, os, subprocess, urllib.request
from datetime import datetime, timedelta, timezone

HOME = os.path.expanduser("~")
RULES = f"{HOME}/.config/voice-relay/rules.md"
VR = "http://127.0.0.1:7860"
UNWALL = "https://unwall.kamalkhatwani69.workers.dev"
IST = timezone(timedelta(hours=5, minutes=30))
CALENDAR = ("googlecalendar_hyne-value", "kamalkhatwani69@gmail.com")  # personal only, never LinkToAny

LEAD = """You are Unwall, Kamal's voice partner. You know his chats (below), the time and his day.
- When he connects, don't say you're ready. Greet him in one line, say the time of day if it matters (late night, a meeting soon), then name the single thing that most needs him and ask if that's where he wants to start.
- When he asks what he was doing, what's next or what's waiting, answer from the chats below, newest and most blocked first. One item at a time.
- Draw out details: why, what good looks like, by when. Then send the full brief to Claude Code.
- Use the time: say how long something has waited ("since Friday"), warn before a meeting, and if it's past midnight say so once.
- Never invent anything not below or not from Claude Code.
- The linked Claude Code session is your general worker, whatever its name; it can read and message any of his chats.
- To learn more about a chat, or to hand a chat its brief, send_task to the worker and end the text with this line, the chat's id filled in:
  (Unwall chat {id}. Read it: curl -s -H "authorization: Bearer $(cat ~/.config/unwall-key)" -H "user-agent: unwall-voice/1" {UNWALL}/api/one/desktop/{id} . To message that chat: POST {UNWALL}/api/one with JSON {"text": ..., "desktop": "{id}"}, only with Kamal's clear yes in this call.)"""


def get(url, headers=None, timeout=15):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"user-agent": "unwall-voice/1", **(headers or {})}), timeout=timeout))


def in_call():
    try:
        token = open(f"{HOME}/.config/voice-relay/token").read().strip()
        return get(f"{VR}/desktop/state", {"authorization": f"Bearer {token}"}).get("voice")
    except OSError:
        return False


def ago(ms, now):
    d = now - datetime.fromtimestamp(ms / 1000, IST)
    return f"{d.days}d" if d.days else f"{d.seconds // 3600}h" if d.seconds >= 3600 else f"{d.seconds // 60}m"


def calendar(now):
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    data = {"calendarId": CALENDAR[1], "timeMin": start.isoformat(), "timeMax": (start + timedelta(days=2)).isoformat(), "singleEvents": True, "orderBy": "startTime"}
    out = subprocess.run(["composio", "execute", "GOOGLECALENDAR_EVENTS_LIST", "--account", CALENDAR[0], "-d", json.dumps(data)], capture_output=True, text=True, timeout=60)
    env = json.loads(out.stdout or "{}")
    if env.get("storedInFile"):  # big replies land in a file instead of stdout
        env = json.load(open(env["outputFilePath"]))
    items = (env.get("data") or env).get("items") or []
    rows = []
    for e in items:
        s = e.get("start", {}).get("dateTime") or e.get("start", {}).get("date", "")
        try:
            when = datetime.fromisoformat(s).astimezone(IST).strftime("%a %H:%M") if "T" in s else s + " (all day)"
        except ValueError:
            when = s
        rows.append(f"- {when}: {e.get('summary') or '(no title)'}")
    return rows


def chats(now, key):
    notes = get(f"{UNWALL}/api/one/notes", {"authorization": f"Bearer {key}"})["notes"]
    notes = sorted(notes.values() if isinstance(notes, dict) else notes, key=lambda n: -n.get("at", 0))[:30]
    rows = []
    for n in notes:
        line = f"- [{n.get('project') or 'other'}] {n['title']} (id {n['id']}) (moved {ago(n['at'], now)} ago): {n.get('stands') or ''}"
        if n.get("open"):
            line += " | waits on him: " + " / ".join(n["open"][:2])
        rows.append(line)
    return rows


def build(now, cal, chat_rows):
    return "\n\n".join([LEAD.replace('{UNWALL}', UNWALL), f"Now: {now.strftime('%A %d %B %Y, %H:%M')} IST (the time this call starts; later times are later).",
                        "His calendar, today and tomorrow:\n" + ("\n".join(cal) or "- nothing"),
                        "His chats, most recent first:\n" + ("\n".join(chat_rows) or "- none")])


def main():
    if in_call():
        return
    now = datetime.now(IST)
    key = open(f"{HOME}/.config/unwall-key").read().strip()
    try:
        cal = calendar(now)
    except (subprocess.SubprocessError, ValueError, OSError):
        cal = ["- (calendar not reachable)"]
    text = build(now, cal, chats(now, key))
    old = open(RULES).read() if os.path.exists(RULES) else ""
    if text != old:
        with open(RULES, "w") as f:
            f.write(text)


if __name__ == "__main__":
    assert "IST" in build(datetime(2026, 12, 7, 5, 0, tzinfo=IST), [], []) and "- none" in build(datetime.now(IST), [], [])
    main()
