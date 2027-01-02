#!/bin/bash
# Sestaví malou místní Astru (server + stránka pro připojení) bez soukromého archivu.
# Použití: bash replay28/spojka/build.sh [cílová složka]   (výchozí ~/AlphaTrade-Astra)
set -eu
cd "$(dirname "$0")/../.."
out="${1:-$HOME/AlphaTrade-Astra}"
mkdir -p "$out/dist/assets"
# Výpočty mentora běží v QuickJS, balíky musí být nainstalované.
[ -d node_modules/quickjs-emscripten-core ] || npm ci --ignore-scripts
if [ -x node_modules/.bin/esbuild ]; then bundle=node_modules/.bin/esbuild; else bundle="npx --yes esbuild@0.25"; fi
$bundle scripts/replay-mentor-local.ts --bundle --platform=node --format=esm --target=node22 --outfile="$out/server.mjs" --log-level=warning
$bundle replay28/spojka/spojka.ts --bundle --format=esm --target=es2022 --outfile="$out/dist/assets/spojka.js" --log-level=warning
cp replay28/spojka/spojka.css "$out/dist/assets/"
cp replay28/spojka/index.html "$out/dist/"
cp replay28/spojka/Astra.command replay28/spojka/Spoustet-samo.command "$out/"
chmod u+x "$out/Astra.command" "$out/Spoustet-samo.command"
node --check "$out/server.mjs"
echo "Hotovo: $out/Astra.command"
