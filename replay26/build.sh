#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
dest="$PWD/../mentor-lab-v26"
mkdir -p "$dest/public"
cp -R ../mentor-lab-v25/public/assets "$dest/public/"
python3 replay26/history.py
REPLAY_VERSION=26 bash replay25/build.sh
