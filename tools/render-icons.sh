#!/usr/bin/env bash
# Voltline — render icons/icon.svg to the PNG sizes the manifest and iOS want.
# Uses tools/shot.py (one headless Chromium at a time, see docs/SPEC.md §7) on tools/icon.html, then Pillow.
#   bash tools/render-icons.sh
# The PNGs are committed build output: nothing here runs in the game.
set -euo pipefail
cd "$(dirname "$0")/.."
base="http://127.0.0.1:8777/tools/icon.html"
shot() { python3 tools/shot.py --url "$1" --size "$2" --wait 0.5 --wait-ready --out "$3"; }
shot "$base"                      192x192 icons/icon-192.png
shot "$base"                      512x512 icons/icon-512.png
shot "$base"                      180x180 icons/apple-touch-icon.png
# R2-APP-07: the manifest icons are quantised to 256 colours (median cut refined by k-means: no stray pixels, no
# visible banding at 1:1; icon-512 234 KB -> 65 KB). The apple-touch-icon stays 24-bit RGB, as iOS expects.
# One file serves both purposes: the artwork is full-bleed and the car sits inside the central 80 % safe zone, so
# manifest.webmanifest names icon-192 / icon-512 once as "any" and once as "maskable" (no byte-identical copies);
# `?inner=0.9` on tools/icon.html would add a margin if a later redraw needs a separate maskable picture.
python3 -I - icons/icon-192.png icons/icon-512.png <<'PY'
import sys
from PIL import Image
for path in sys.argv[1:]:
    Image.open(path).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, kmeans=3).save(path, optimize=True)
PY
ls -la icons/
