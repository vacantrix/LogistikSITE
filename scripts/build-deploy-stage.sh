#!/usr/bin/env bash
# Сборка стейджа деплоя «АЭМЗ Поток» (ZCode Sites).
# Стек (как на текущем стенде): шлюз :3000 → платформа :3100 (Next standalone),
# модуль водителя :3102 (Next standalone, basePath /driver), шина WS :3003.
# Данные: platform/db/custom.db — живой снимок стенда (плюс демо-сид), у
# модуля водителя своя база (ленивый демо-сид при первом обращении).
set -euo pipefail
cd "$(dirname "$0")"

ROOT=/home/z/my-project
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
  case "$item" in
    prisma) # клиент платформы и словари гео — только schema не нужна, копируем целиком
      cp -r "$item" "$STAGE/platform/" ;;
    *) cp -r "$item" "$STAGE/platform/" ;;
  esac
done
# .next/static уже внутри (.next скопирован вместе со static)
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
cd "$STAGE/ws" && npm install --omit=dev --no-audit --no-fund --silent socket.io 2>&1 | tail -1 || true

echo "STAGE_ASSEMBLED"
du -sh "$STAGE"/* | sort -rh
find "$STAGE" -type f | wc -l
