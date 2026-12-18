#!/bin/sh
# Unwall's box on a Mac at home (unwall-tasks#60). UNWALL_KEY goes in .dev.vars here (never committed);
# chats and media stay local in .wrangler/state. The Air runs a second relay pointed at it (com.kamal.unwall-relay-mini).
cd "$(dirname "$0")"
export PATH=/opt/homebrew/bin:$PATH WRANGLER_SEND_METRICS=false
exec npx -y wrangler@4 dev -c wrangler.mirror.jsonc --ip "${IP:-127.0.0.1}" --port "${PORT:-8813}" --show-interactive-dev-session=false
