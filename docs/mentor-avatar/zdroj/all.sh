#!/usr/bin/env bash
# Vykreslí všechny snímky do film/, hotové přeskočí. Python s balíčkem bpy jde zadat jako PY=...
cd "$(dirname "$0")" || exit 1
while read -r g; do "${PY:-python3}" anim.py 360 14 .010 1 "$g" "$PWD/film" > /dev/null & done < ids.txt
wait
