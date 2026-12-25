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
# Mentor běží na Claude Code přihlášeném tvým předplatným. Bez něj zůstane ChatGPT.
export PATH="$HOME/.local/bin:$PATH"
if command -v claude >/dev/null && ! claude auth status >/dev/null 2>&1; then
  print "Přihlas se ke Claude (otevře se prohlížeč). Ctrl+C to přeskočí."
  claude auth login || true
fi
exec node server.mjs dist 4721 --claude --plan --open
