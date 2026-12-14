#!/usr/bin/env bash
# build-stage.sh — bangun paket deploy ZCode Sites untuk TerjemahBuku
# Pemakaian: bash scripts/build-stage.sh && node <skill>/scripts/zcode-site.mjs check .zcode-site/stage
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# 1) pastikan dependensi terpasang
if [ ! -d node_modules ]; then
  npm ci --omit=dev
fi

# 2) panggung bersih: hanya berkas yang berjalan di produksi
rm -rf .zcode-site/stage
mkdir -p .zcode-site/stage
rsync -a \
  --exclude .git --exclude .zcode-site --exclude .zcode-site.json \
  --exclude node_modules --exclude data --exclude server.log \
  --exclude test-data --exclude scripts \
  --exclude '*.epub' --exclude '*.docx' --exclude '*.pdf' \
  ./ .zcode-site/stage/
cp -r node_modules .zcode-site/stage/node_modules
cp /home/z/my-project/skills/site-deploy/templates/node.sh .zcode-site/stage/start.sh
chmod +x .zcode-site/stage/start.sh

# 3) buang biner skia 30 MB — hanya dipakai untuk MERENDER PDF ke gambar;
#    TerjemahBuku hanya mengekstrak teks (diverifikasi: hasil identik tanpa biner ini),
#    dan batas berkas paket ZCode Sites adalah 25 MB.
rm -rf .zcode-site/stage/node_modules/@napi-rs/canvas-*-gnu \
       .zcode-site/stage/node_modules/@napi-rs/canvas-*-musl \
       .zcode-site/stage/node_modules/@napi-rs/canvas-darwin-* \
       .zcode-site/stage/node_modules/@napi-rs/canvas-win32-* \
       .zcode-site/stage/node_modules/@napi-rs/canvas-android-*

echo "Stage siap: $(du -sh .zcode-site/stage | cut -f1)"
