#!/usr/bin/env bash
# Regenerates the header logo, favicons, and app icons from the original
# watercolor boot (design/brand/muddy-boot-original.png). Needs ImageMagick 7.
#
#   scripts/brand-icons.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=design/brand/muddy-boot-original.png
OUT=public/brand
PAPER='#FBF9F4' # the header colour (--panel in src/App.css)
mkdir -p "$OUT"

# the boot cropped to its painted area (ignoring near-invisible wash at the edges),
# then padded to a square so it sits centred in square icons
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
magick "$SRC" -channel A -fx 'a<0.03?0:a' +channel -trim +repage "$TMP/boot.png"
magick "$TMP/boot.png" -background none -gravity center \
  -extent "%[fx:max(w,h)*1.04]x%[fx:max(w,h)*1.04]" "$TMP/square.png"

# header logo: the trimmed boot at 2x of its largest on-screen size
magick "$TMP/boot.png" -resize x112 -strip "$OUT/muddy-boot.png"

# browser favicons stay transparent and use the whole square; extra saturation,
# contrast, and sharpening keep the laces and sole readable on light and dark tabs
magick "$TMP/boot.png" -background none -gravity center -extent "%[fx:max(w,h)]x%[fx:max(w,h)]" "$TMP/tight.png"
for s in 16 32; do
  magick "$TMP/tight.png" -modulate 100,135 -sigmoidal-contrast 4x50% -filter Lanczos -resize "${s}x${s}" \
    -unsharp 0x0.5+1.2 -strip "$OUT/favicon-$s.png"
done
# home-screen icons get the page colour behind them: iOS turns transparency black
magick "$TMP/square.png" -resize 150x150 -background "$PAPER" -gravity center -extent 180x180 -flatten -strip "$OUT/apple-touch-icon.png"
for s in 192 512; do
  magick "$TMP/square.png" -resize "$((s * 80 / 100))x$((s * 80 / 100))" -background "$PAPER" -gravity center -extent "${s}x${s}" -flatten -strip "$OUT/icon-$s.png"
done
