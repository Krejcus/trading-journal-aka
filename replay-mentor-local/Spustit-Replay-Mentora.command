#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(typeof require("node:sqlite").DatabaseSync === "function" ? 0 : 1)'; then
  print "Pro Replay je potřeba Node.js 22.13 nebo novější."
  exit 1
fi
server="mentor-lab-v26/server.mjs"
archive="mentor-lab-v26/dist"
if [[ ! -r "$server" || ! -r "$archive/index.html" ]] || ! grep -Fq 'Replay Mentor v26 · Playbook' "$archive/index.html"; then
  print "Chybí místní server nebo archiv Replaye v26. Ponech složku mentor-lab-v26 vedle spouštěče."
  exit 1
fi
print "AlphaTrade · Replay Mentor v26 · Archiv MNQ + NQ · Playbook"
print "Pro návrat ke svým zápisům otevři http://127.0.0.1:4721/ ve stejném prohlížeči jako minule."
print "Přihlášení přes ChatGPT je volitelné. Server zastavíš přes Ctrl+C."
if [[ "${1:-}" == "--check" ]]; then
  node --check "$server"
  exit 0
fi
exec node "$server" "$archive" 4721 --plan --vault --open
