#!/usr/bin/env bash
# Compress the 3D world GLBs (WebP textures + Draco geometry) into a SEPARATE
# folder, so the originals stay untouched until the result has been checked
# in the browser. Usage: scripts/compress-glb.sh [src_dir] [out_dir]
set -euo pipefail

SRC="${1:-TES3D/assets}"
OUT="${2:-TES3D/assets_compressed}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

for f in "$SRC"/*.glb; do
  name="$(basename "$f")"
  echo "-> $name"
  npx --yes @gltf-transform/cli webp "$f" "$TMP/$name"
  npx --yes @gltf-transform/cli draco "$TMP/$name" "$OUT/$name"
done

du -ch "$SRC"/*.glb | tail -1 | sed 's/total/original/'
du -ch "$OUT"/*.glb | tail -1 | sed 's/total/compressed/'
echo "Check every model in the browser, then copy $OUT/*.glb over $SRC/."
