#!/usr/bin/env bash
# Юнит-тесты ядра отслеживания: компилируем nav-tracking.ts в чистый JS и гоняем на node.
set -u
cd /home/z/my-project
rm -rf /tmp/navtest && mkdir -p /tmp/navtest
npx tsc src/lib/nav-tracking.ts \
  --outDir /tmp/navtest --module commonjs --target es2022 --skipLibCheck 2>&1 | head -5
node scripts/test-nav-tracking.mjs
