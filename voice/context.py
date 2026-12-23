"""Posts Kamal's personal calendar (today and tomorrow) to Unwall every few minutes, as the note "today", so the call knows his day,
and Ramu Kaka's coaching script for calls as the note "coach"."""
import json, os, subprocess, urllib.request
from datetime import datetime, timedelta, timezone

HOME = os.path.expanduser("~")
UNWALL = "https://unwall.kamalkhatwani69.workers.dev"
IST = timezone(timedelta(hours=5, minutes=30))
COACH = f"{HOME}/dev/ramu-kaka/capabilities/call-coach.md"  # personal, so it stays in Ramu Kaka (gitignored), never in this repo
CALENDAR = ("googlecalendar_hyne-value", "kamalkhatwani69@gmail.com")  # personal only, never LinkToAny


def calendar(now):
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    data = {"calendarId": CALENDAR[1], "timeMin": start.isoformat(), "timeMax": (start + timedelta(days=2)).isoformat(), "singleEvents": True, "orderBy": "startTime"}
    out = subprocess.run(["composio", "execute", "GOOGLECALENDAR_EVENTS_LIST", "--account", CALENDAR[0], "-d", json.dumps(data)], capture_output=True, text=True, timeout=60)
    env = json.loads(out.stdout or "{}")
    if env.get("storedInFile"):  # big replies land in a file instead of stdout
        env = json.load(open(env["outputFilePath"]))
    rows = []
    for e in (env.get("data") or env).get("items") or []:
        s = e.get("start", {}).get("dateTime") or e.get("start", {}).get("date", "")
        when = datetime.fromisoformat(s).astimezone(IST).strftime("%a %d %b %H:%M") if "T" in s else s + " (all day)"
        rows.append(f"- {when}: {e.get('summary') or '(no title)'}")
    return rows


def main():
    key = open(f"{HOME}/.config/unwall-key").read().strip()
    post = lambda id, text: urllib.request.urlopen(urllib.request.Request(f"{UNWALL}/api/relay/note", json.dumps({"id": id, "note": {"text": text}}).encode(),
                                 {"content-type": "application/json", "authorization": f"Bearer {key}", "user-agent": "unwall-voice/1"}), timeout=20).read()
    post("coach", open(COACH).read() if os.path.exists(COACH) else "")
    post("today", "\n".join(calendar(datetime.now(IST))) or "- nothing")


if __name__ == "__main__":
    main()
