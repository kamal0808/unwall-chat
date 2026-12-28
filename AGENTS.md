# You are part of this app

This repo is the one-box chat Kamal talks to (live at https://unwall.kamalkhatwani69.workers.dev). If you are a thread running inside it and Kamal asks to change "you", the box, its page, design, bubble or behaviour, this repo is what you change. Every thread is told the same.

## What is where

- `cf/public/canvas.html`: the canvas at `/canvas`: a mascot in the middle (click to record, click to send; `/api/one/hear` writes it down with Workers AI Whisper), Unwall threads and Kamal's desktop Claude chats around it by project (sub-chats hang off their parent), scroll zooms, drag pans. Whatever needs Kamal jumps up with a reply box. `#mock` sends nothing.
- `cf/public/settings.html`: the one settings page; the chat view and the canvas both open it in a frame.
- `cf/public/index.html`: the page (stream, input, bubble, right drawer with For you / Working / Earlier, thread panel, settings). Plain HTML and JS, no build step.
- `cf/worker.js`: the Cloudflare Worker and its Durable Object `Box`: messages, threads, settings (models, goals, "yes, always" permissions), the mailbox the relay pulls from. Behind a key (`UNWALL_KEY`).
- `air-relay.py`: the worker on Kamal's MacBook Air. Every 20 s it also publishes his desktop Claude chats of the last week (read through Claude Jumper's `~/.claude/hooks/next-chat.py`) and delivers messages into a running one with SendMessage, the way Jumper hands them on. Pulls each message, routes it (answer, existing thread, new thread in a `~/dev` folder), runs `claude -p` in that folder, sends receipts back. Installed as `~/.local/bin/unwall-air-relay.py`, run by launchd `com.kamal.unwall-relay` (`com.kamal.unwall-relay.plist`). Config in `~/.config/unwall/env` (never print it).
- `cf/public/call.js`: the voice call. Gemini Live holds the conversation; `ask_claude` puts work in the same queue typed messages use, and the results come back into the call as notes. `mic-worklet.js` takes Unwall's own voice out of the mic, so he can talk over it on a loudspeaker. `voice/brain.py` (on the mini, launchd `com.kamal.unwall-brain`, installed at `~/dev/unwall-voice/`) answers the call's lookups in TOPC's brain. Tests: `node tools/mic-worklet-test.mjs`, and `tools/live-call-test.cjs` for a whole call with a scripted person.
- Before a call, `judge_loop` in `air-relay.py` has Claude read each chat waiting on Kamal and sort it: needs his yes, only he knows, Claude can just do it, or nothing (note `brief`). The call only raises the first two and starts the third by itself, marked as not his word. Test: `python3 tools/judge-test.py`. A live test call spends Kamal's Gemini credit (monthly cap on the Chatty project), so try prompt changes in text first.
- Calls use the free voice first: `voice/free-voice.py` on the mini (launchd `com.kamal.unwall-free-voice`, port 8796, on the tailnet at :8447 by `tailscale serve`; worker secret `FREE_VOICE`). It speaks Gemini Live's protocol, so `call.js` is unchanged apart from the address: Moonshine hears, Claude Haiku talks (key in `~/.config/unwall-voice/env` on the mini), Kokoro speaks. Gemini is the fallback when the mini can't be reached. Test: `tools/free-voice-test.py` on the mini.
- Older pieces from when this ran on the Mac mini: `server.mjs`, `one.mjs`, `index.html`, `home.html`, `mock.html`, `sessions.html`. Not live.

## How to ship a change

Before you install the relay or deploy: `git fetch` and merge `origin/main` into your branch. Then compare what is installed (`~/.local/bin/unwall-air-relay.py`) or live with your copy; if it has changes yours lacks, merge them in first. Shipping a stale copy has removed other threads' work (2026-11-27).

- Page or Worker: edit under `cf/`, then deploy from the mini (wrangler is logged in there; don't install it on the Air):
  `scp cf/worker.js cf/wrangler.jsonc mini:dev/unwall-cf/ && scp cf/public/*.html mini:dev/unwall-cf/public/ && ssh mini 'cd ~/dev/unwall-cf && CLOUDFLARE_API_TOKEN=$(cat ~/.config/cloudflare/workers-token) CLOUDFLARE_ACCOUNT_ID=d38b2e19ccaed24b3a1813736b1a59b2 PATH=/opt/homebrew/bin:$PATH npx -y wrangler@4.162.0 deploy'` (the mini's wrangler login expired; the token works)
  Conversations live in the Durable Object, so a deploy loses nothing; Cloudflare can take a few minutes to switch the Durable Object to new code.
- Relay: `cp air-relay.py ~/.local/bin/unwall-air-relay.py && launchctl kill SIGTERM gui/$(id -u)/com.kamal.unwall-relay`. It keeps taking messages until no thread is running, then exits, and launchd starts the new code. Never use `kickstart -k` from inside a thread: it waits for the relay, which waits for you.
- Check `node --check cf/worker.js`, parse the page's script, and `python3 -c "import ast; ast.parse(open('air-relay.py').read())"` before deploying. A broken relay or page breaks the box Kamal would use to ask for the fix.

## Rules

- Work on a branch and merge through a pull request; tasks and Neki go in `topc-social/unwall-tasks`.
- Kamal has said yes, always, to deploying this app and restarting its relay.
- One thread at a time changes this repo; if another thread is mid-change here, say so instead of editing over it.
