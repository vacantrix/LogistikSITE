#!/usr/bin/env bash
# Сборка стейджа деплоя «АЭМЗ Поток» (ZCode Sites).
# Стек (как на стенде): шлюз :3000 → платформа :3100 (Next standalone),
# модуль водителя :3102 (Next standalone, basePath /driver), шина WS :3003.
# Данные: platform/db/custom.db — живой снимок стенда, у модуля водителя
# своя база (ленивый демо-сид при первом обращении).
#
# ВАЖНО (урок деплоя 2026-12-29):
#  1) симлинки .next/node_modules/* НЕ выживают упаковку ZCode Sites —
#     обязательна материализация реальными копиями (dereference);
#  2) лишние бинарники утяжеляют пакет: вырезаем musl-сборки sharp, WASM-движки
#     чужих БД Prisma и typescript из рантайма.
set -euo pipefail
cd "$(dirname "$0")/.."

ROOT="$PWD"
STAGE="$ROOT/.zcode-site/stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"

# ——— шлюз (вход :3000) ———
mkdir -p "$STAGE/gateway/landing" "$STAGE/gateway/portal"
cp "$ROOT/publish/landing-server.mjs" "$STAGE/gateway/"
cp "$ROOT/publish/landing/index.html" "$STAGE/gateway/landing/" 2>/dev/null || true
[ -d "$ROOT/publish/portal/dl" ] && cp -r "$ROOT/publish/portal/dl" "$STAGE/gateway/portal/" || true

# ——— платформа (standalone-сборка минус тяжёлый мусор корня) ———
mkdir -p "$STAGE/platform"
cd "$ROOT/.next/standalone"
for item in server.js package.json .next node_modules src public prisma; do
  [ -e "$item" ] || continue
  cp -r "$item" "$STAGE/platform/"
done
mkdir -p "$STAGE/platform/db"
cp "$ROOT/db/custom.db" "$STAGE/platform/db/custom.db"

# ——— модуль водителя (standalone, basePath /driver) ———
mkdir -p "$STAGE/driver"
cd "$ROOT/driver/.next/standalone"
for item in server.js package.json .next node_modules src public; do
  [ -e "$item" ] || continue
  cp -r "$item" "$STAGE/driver/"
done
mkdir -p "$STAGE/driver/db"
cp "$ROOT/driver/db/custom.db" "$STAGE/driver/db/custom.db"

# ——— шина WS (socket.io под Node 24: TS исполняется напрямую) ———
mkdir -p "$STAGE/ws"
cp "$ROOT/mini-services/ws-service/index.ts" "$STAGE/ws/index.ts"
cp "$ROOT/mini-services/ws-service/package.json" "$STAGE/ws/package.json" 2>/dev/null || echo '{"name":"ws-bus","private":true}' > "$STAGE/ws/package.json"
( cd "$STAGE/ws" && npm install --omit=dev --no-audit --no-fund --silent socket.io 2>&1 | tail -1 ) || true

# ———trim (ya-tyanem): только linux-x64 (Debian glibc) и движок SQLite ———
rm -rf "$STAGE/driver/node_modules/typescript"
for side in platform driver; do
  rm -rf "$STAGE/$side/node_modules/@img/sharp-libvips-linuxmusl-x64" \
         "$STAGE/$side/node_modules/@img/sharp-linuxmusl-x64" \
         "$STAGE/$side/node_modules/next/node_modules/sharp/node_modules/@img/sharp-libvips-linuxmusl-x64" \
         "$STAGE/$side/node_modules/next/node_modules/sharp/node_modules/@img/sharp-linuxmusl-x64"
  # WASM-движки всех БД, кроме SQLite (нативный движок SQLite в .prisma/client)
  find "$STAGE/$side/node_modules/@prisma/client/runtime" \
    -name 'query_engine_bg.*' ! -name '*sqlite*' ! -name 'query_engine_bg.wasm' -type f -delete
  # компилятор запросов Prisma: чужие СУБД (sqlite остаётся)
  find "$STAGE/$side/node_modules/@prisma/client/runtime" \
    \( -name 'query_compiler_bg.cockroachdb*' -o -name 'query_compiler_bg.mysql*' \
    -o -name 'query_compiler_bg.postgresql*' -o -name 'query_compiler_bg.sqlserver*' \) -type f -delete
done
# APK драйвера 57 МБ: превышает лимит пакета 25 МБ/файл и раздувает пакет
# (живой сайт его и раньше не отдавал — ссылка ставится из других источников)
rm -f "$STAGE/platform/public/azmz-driver.apk"

# ——— симлинки .next/node_modules → реальные копии ———
cd "$STAGE"
while IFS= read -r l; do
  target=$(readlink "$l")
  dir=$(dirname "$l")
  resolved=$(cd "$dir" && realpath -m "$target")
  rm "$l"
  cp -rL "$resolved" "$l"
  echo "dereferenced: $l"
done < <(find . -type l)

# ——— start.sh: шлюз 0.0.0.0:$PORT, платформа/драйвер/шина на localhost ———
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
cat > "$STAGE/start.sh" <<EOF
#!/bin/bash
# «АЭМЗ Поток» — запуск стенда в облаке ZCode Sites.
# Шлюз :3000 (вход, \$PORT) проксирует платформу :3100 (Next standalone),
# модуль водителя :3102 (Next standalone, basePath /driver) и шину WS :3003.
# Быстрый вход демо-учёток включён (DEMO_LOGIN=1).
set -u
cd "\$(dirname "\$0")"

export NODE_ENV=production
export AUTH_SECRET='$SECRET'
export DEMO_LOGIN=1

# ——— платформа :3100 (единая база db/custom.db — живой снимок стенда) ———
(
  cd platform
  exec env PORT=3100 HOSTNAME=127.0.0.1 DATABASE_URL="file:\$OLDPWD/platform/db/custom.db" node server.js
) &

# ——— модуль водителя :3102 (своя база, ленивый демо-сид) ———
(
  cd driver
  exec env PORT=3102 HOSTNAME=127.0.0.1 DATABASE_URL="file:\$OLDPWD/driver/db/custom.db" node server.js
) &

# ——— real-time шина :3003 (socket.io) ———
(
  cd ws
  exec env AUTH_SECRET="\$AUTH_SECRET" node index.ts
) &

# ——— шлюз :3000 — вход стенда ———
cd gateway
exec env GATEWAY_PORT="\${PORT:-3000}" GATEWAY_HOST=0.0.0.0 PLATFORM_PORT=3100 DRIVER_API_PORT=3102 node landing-server.mjs
EOF
chmod +x "$STAGE/start.sh"

echo "STAGE_ASSEMBLED"
du -sh "$STAGE"/* | sort -rh
find "$STAGE" -type f | wc -l
