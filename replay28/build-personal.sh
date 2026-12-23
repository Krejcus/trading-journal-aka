#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
dest="$PWD/../mentor-runtime-v28"
base="$PWD/../mentor-lab-v27"
test -e "$base/days.json"
mkdir -p "$dest"
cp -R components services hooks utils lib types.ts tsconfig.json package.json index.css "$dest/"
cp -R "$base/public" "$dest/"
cp "$base"/{vite.config.js,july.js,days.json,hours.json} "$dest/"
for f in backtestRunService supabase replayAccess; do cp "$base/services/$f.ts" "$dest/services/"; done
{ echo "import {previewLoad} from '../tape'"; sed 's/= loadMarketCandles,/= previewLoad,/' services/backtestCandleStore.ts; } > "$dest/services/backtestCandleStore.ts"
sed 's/Replay Mentor v27 · Playbook/Replay Mentor v28 · Astra/' "$base/index.html" > "$dest/index.html"
cp replay25/{tape.js,lobby.css,backup.js} replay28/{desktop.jsx,desktop.css} "$dest/"
cp replay28/personal.jsx "$dest/mentor.jsx"
sed "s/'v26'/'v28'/g" replay25/mentor.jsx | sed '/aria-label="Změnit motiv"/i\
              aria-label="Připojení ChatGPT" onClick={()=>{location.hash="astra"}}><ChartCandlestick/> ChatGPT</button><button
' | sed 's/^menu().catch/restore().then(n=>menu(null,n?"Doplněno ze zálohy na Macu · "+n:"")).catch(()=>menu(null,"Zálohu se nepodařilo načíst. Původní data zůstala zachovaná.")).catch/' > "$dest/replay.jsx"
test -e "$dest/node_modules" || ln -s "$PWD/node_modules" "$dest/node_modules"
node_modules/.bin/esbuild scripts/replay-mentor-local.ts --bundle --platform=node --format=esm --target=node22 --outfile="$dest/server.mjs"
# Keep hashed assets available to local replay tabs opened before the rebuild.
# Publish the new entry point only when every file is present and checked.
stage=$(mktemp -d "$dest/.web.XXXXXX")
(cd "$dest" && node_modules/.bin/vite build --config vite.config.js --outDir "$stage")
node scripts/check-client-secrets.mjs "$stage"
mkdir -p "$dest/dist"
cp -R "$stage"/assets "$dest/dist/"
for entry in "$stage"/*; do
  case "${entry##*/}" in assets|index.html) continue;; esac
  cp -R "$entry" "$dest/dist/"
done
cp "$stage/index.html" "$dest/dist/index.next"
mv "$dest/dist/index.next" "$dest/dist/index.html"
printf '%s\n' "$stage" > "$dest/build-location"
