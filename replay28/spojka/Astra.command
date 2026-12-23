#!/bin/zsh
# Dvojklik spustí místní Astru. Okno nech otevřené, Ctrl+C ji zastaví.
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then print "Chybí Node.js 22.13 nebo novější."; exit 1; fi
if /usr/bin/curl --noproxy '*' --fail --max-time 2 --silent http://127.0.0.1:4721/ | /usr/bin/grep -Fq 'Replay Mentor v28 · Astra'; then
  print "Astra už běží."
  exec /usr/bin/open http://127.0.0.1:4721/
fi
exec node server.mjs dist 4721 --plan --open
