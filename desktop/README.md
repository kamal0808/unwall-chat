# Unwall desktop

Electron shell around the Unwall canvas. It adds live web panels (GitHub, Google Docs, GitLab, any https site) that a plain web page cannot embed.

## Run
    npm install
    npm start                                  # loads https://unwall.kamalkhatwani69.workers.dev/canvas
    npx electron . --url=http://localhost:8787/canvas   # or UNWALL_URL=...
    npx electron . --test-url=https://example.com --out=/tmp/x.png   # smoke test: opens one panel, saves screenshots, quits

## Build (macOS arm64, run on the mini)
    sh build/make-icns.sh   # icon.svg -> icon.icns (needs macOS)
    npm run dist            # dist/mac-arm64/Unwall.app (unsigned)

The rect coalescing logic has an assert test in `coalesce.test.js` (plain node).

Sessions persist: `persist:unwall` (canvas, key in localStorage) and `persist:pages` (your logins inside panels). Window size and position are remembered.

## Bridge: `window.unwallShell`
Only exists inside the app. `rect` = `{x, y, width, height}` in CSS px of the window content area (multiplied by the window zoom factor in main).

- `isShell: true`
- `open(id, url, rect)`: show an https page in a panel (a new id creates it, same id reuses it). Non-https is ignored.
- `move(id, rect)`: reposition or resize. Cheap: calls are coalesced and applied in one batch about every 8 ms.
- `close(id)`
- `closeAll()`

Links: `window.open`/`target=_blank` from the canvas open in the default browser. Links inside a panel open in that same panel. Panels close when the canvas navigates away. Microphone and notifications are granted to the canvas origin only; panels get no permissions.
