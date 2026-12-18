#!/bin/sh
# Page + Worker deploy from the mini (AGENTS.md)
set -e
cd "$(dirname "$0")/.."
node --check cf/worker.js
scp -q cf/worker.js cf/wrangler.jsonc mini:dev/unwall-cf/ && scp -q cf/public/* mini:dev/unwall-cf/public/
ssh mini 'cd ~/dev/unwall-cf && CLOUDFLARE_API_TOKEN=$(cat ~/.config/cloudflare/workers-token) CLOUDFLARE_ACCOUNT_ID=d38b2e19ccaed24b3a1813736b1a59b2 PATH=/opt/homebrew/bin:$PATH npx -y wrangler@4.162.0 deploy 2>&1 | tail -3'
