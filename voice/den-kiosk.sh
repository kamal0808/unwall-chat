#!/bin/bash
# Opens the Den: the Unwall canvas full screen on the office monitor, mic and sound allowed without a tap,
# so the call starts by itself when Kamal walks in. Run on the Den's Mac.
KEY=$(cat ~/.config/unwall-key)
open -na "Google Chrome" --args --user-data-dir="$HOME/.unwall-den-chrome" --kiosk \
  --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required \
  "https://unwall.kamalkhatwani69.workers.dev/canvas?den#key=$KEY"
