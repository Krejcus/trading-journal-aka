#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
version="${REPLAY_VERSION:-25}"
dest="$PWD/../mentor-lab-v$version"
if [[ "$version" = 25 && ! -e "$dest/days.json" ]]; then python3 replay25/history.py; fi
test -e "$dest/days.json"
mkdir -p "$dest"
cp -R components services hooks utils lib types.ts tsconfig.json package.json index.css "$dest/"
cp -R ../mentor-lab-v24-playbook/public/logos "$dest/public/"
cp ../mentor-lab-v24-playbook/vite.config.js "$dest/"
cp ../mentor-lab-v24-playbook/tape.js "$dest/july.js"
for f in backtestRunService backtestCandleStore supabase replayAccess; do cp "../mentor-lab-v24-playbook/services/$f.ts" "$dest/services/";done
sed 's/Replay NY · Playbook · Mentor v24/Replay Mentor v25 · Playbook/' ../mentor-lab-v24-playbook/index.html > "$dest/index.html"
cp replay25/{mentor.jsx,tape.js,lobby.css,backup.js} "$dest/"
if [[ "$version" = 26 ]]; then
  sed 's/Replay Mentor v25/Replay Mentor v26/' "$dest/index.html" > "$dest/next.html"
  mv "$dest/next.html" "$dest/index.html"
  { echo "import {previewLoad} from '../tape'"; sed 's/= loadMarketCandles,/= previewLoad,/' services/backtestCandleStore.ts; } > "$dest/services/backtestCandleStore.ts"
else
  echo '[]' > "$dest/hours.json"
fi
test -e "$dest/node_modules" || ln -s "$PWD/node_modules" "$dest/node_modules"
node_modules/.bin/esbuild scripts/replay-mentor-local.ts --bundle --platform=node --format=esm --target=node22 --outfile="$dest/server.mjs"
(cd "$dest" && node_modules/.bin/vite build --config vite.config.js)
node scripts/check-client-secrets.mjs "$dest/dist"
