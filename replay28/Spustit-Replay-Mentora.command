#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(typeof require("node:sqlite").DatabaseSync === "function" ? 0 : 1)'; then
  print "Pro Replay je potřeba Node.js 22.13 nebo novější."
  exit 1
fi
server="mentor-runtime-v28/server.mjs"
archive="mentor-runtime-v28/dist"
if [[ ! -r "$server" || ! -r "$archive/index.html" ]] || ! grep -Fq 'Replay Mentor v28 · Astra' "$archive/index.html"; then
  print "Chybí místní server nebo archiv Replay v28. Ponech složku mentor-runtime-v28 vedle spouštěče."
  exit 1
fi
print "AlphaTrade · Replay Mentor v28 · Archiv MNQ + NQ · Kresby Astry"
print "Pro návrat ke svým zápisům otevři http://127.0.0.1:4721/ ve stejném prohlížeči jako minule."
print "Přihlášení přes ChatGPT je volitelné. Server zastavíš přes Ctrl+C."
if [[ "${1:-}" == "--check" ]]; then
  node --check "$server"
  exit 0
fi
if /usr/bin/curl --noproxy '*' --fail --max-time 2 --silent http://127.0.0.1:4721/ | /usr/bin/grep -Fq 'Replay Mentor v28 · Astra'; then
  print "V28 už běží. Otevírám Replay v prohlížeči."
  exec /usr/bin/open http://127.0.0.1:4721/
fi
exec node "$server" "$archive" 4721 --plan --vault --open
