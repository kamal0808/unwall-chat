# canvas
Status (2026-12-09): live, PR kamal0808/unwall-chat#16 open. Latest: calls with no waiting (unwall-tasks#58).
For: canvas + voice calls. Flux live hearing, fillers, streamed voice, talk-over, queue Unwall drives.
Test: /canvas, tap the mascot, talk. `node tools/call-test.mjs "phrase"` times every wait; `tools/brain-test.py` dry-runs the brain.
Blocked: voice brain needs a working Claude account (plan limit hit) or VOICE_ANTHROPIC_API_KEY in ~/.config/unwall/env.
