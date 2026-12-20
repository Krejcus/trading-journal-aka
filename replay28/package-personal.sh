#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/.."
dest="$PWD/../mentor-runtime-v28"
stage=$(cat "$dest/build-location")
case "$stage" in "$dest"/.web.*) ;; *) echo "Chybí sestavení z build-personal.sh"; exit 1 ;; esac
test -s "$stage/index.html"
out=$(mktemp -d "$dest/.package.XXXXXX")
pkg="$out/Replay-Mentor-v28"
mkdir -p "$pkg/mentor-runtime-v28"
cp "$dest/server.mjs" "$pkg/mentor-runtime-v28/"
cp -R "$stage" "$pkg/mentor-runtime-v28/dist"
cp replay28/{Spustit-Replay-Mentora.command,START.md} "$pkg/"
chmod u+x "$pkg/Spustit-Replay-Mentora.command"
"$pkg/Spustit-Replay-Mentora.command" --check
node scripts/check-client-secrets.mjs "$pkg"
(cd "$out" && zip -q -X -r AlphaTrade-Replay-Mentor-v28.zip Replay-Mentor-v28 && unzip -tq AlphaTrade-Replay-Mentor-v28.zip)
mv "$out/AlphaTrade-Replay-Mentor-v28.zip" "$dest/../AlphaTrade-Replay-Mentor-v28.zip"
(cd "$dest/.." && shasum -a 256 AlphaTrade-Replay-Mentor-v28.zip > AlphaTrade-Replay-Mentor-v28.zip.sha256)
