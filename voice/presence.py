"""The Den knows who walked in: a phone of Kamal's on the same local network as this Mac (a direct Tailscale path
over a private address) means he's here. Runs on the Den's Mac; posts arrivals and departures to Unwall as the note "presence"."""
import json, os, re, subprocess, time, urllib.request

HOME = os.path.expanduser("~")
UNWALL = "https://unwall.kamalkhatwani69.workers.dev"
TAILSCALE = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
PEOPLE = {"Kamal": ["pixel-11"]}  # whose phones, by Tailscale name
GONE_AFTER = 15 * 60  # phones drop off Wi-Fi when asleep: only call it "left" after this long unseen
LOCAL = re.compile(r"via (192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)")


def here(device):
    out = subprocess.run([TAILSCALE, "ping", "-c", "2", "--timeout", "3s", device], capture_output=True, text=True, timeout=20).stdout
    return bool(LOCAL.search(out))


def post(who, state):
    key = open(f"{HOME}/.config/unwall-key").read().strip()
    body = json.dumps({"id": "presence", "note": {"who": who, "state": state, "at": int(time.time() * 1000)}}).encode()
    urllib.request.urlopen(urllib.request.Request(f"{UNWALL}/api/relay/note", body, {"content-type": "application/json", "authorization": f"Bearer {key}", "user-agent": "unwall-den/1"}), timeout=20).read()


def main():
    seen, state = {}, {}
    while True:
        for who, devices in PEOPLE.items():
            try:
                if any(here(d) for d in devices):
                    seen[who] = time.time()
                    if state.get(who) != "arrived":
                        state[who] = "arrived"; post(who, "arrived"); print(time.strftime("%H:%M"), who, "arrived", flush=True)
                elif state.get(who) == "arrived" and time.time() - seen.get(who, 0) > GONE_AFTER:
                    state[who] = "left"; post(who, "left"); print(time.strftime("%H:%M"), who, "left", flush=True)
            except Exception as e:
                print("presence:", str(e)[:200], flush=True)
        time.sleep(10)


if __name__ == "__main__":
    assert LOCAL.search("pong from pixel-11 (100.1.2.3) via 192.168.1.44:41641 in 8ms")
    assert not LOCAL.search("pong from pixel-11 (100.1.2.3) via [2401:4900::1]:59902 in 199ms")
    main()
