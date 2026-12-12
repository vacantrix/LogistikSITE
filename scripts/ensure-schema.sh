#!/usr/bin/env bash
# ensure-schema.sh — безопасно дополнить общую базу платформы (Linux/macOS).
#
# Это аналог publish/ensure-platform-schema.ps1 для не-Windows окружений.
#
# Зачем: платформа и диспетчерская используют одну SQLite-базу
# (db/custom.db, диспетчерские таблицы с префиксом Dispatch*).
# `prisma db push` синхронизирует базу под ОДНУ схему и удаляет таблицы
# другой — на рабочей базе это недопустимо.
#
# Скрипт создаёт две временные пустые базы (по prisma/schema.prisma и
# prisma/kontur.prisma), берёт из них DDL только недостающих таблиц, колонок
# и индексов и добавляет их в рабочую базу. Перед изменениями делается
# консистентный бэкап. Существующие таблицы и данные не изменяются.
#
# Адрес рабочей базы берётся из .env / .env.local репозитория
# (DATABASE_URL); переменная окружения снаружи намеренно игнорируется,
# чтобы скрипт не уехал в чужой каталог. База обязана лежать внутри
# репозитория.
#
# Запуск: bash scripts/ensure-schema.sh   (или: npm run db:ensure)

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# DATABASE_URL из .env / .env.local репозитория (последний приоритетнее)
DB_URL="file:../db/custom.db"
for envfile in .env .env.local; do
  if [ -f "$envfile" ]; then
    v="$(grep -E '^DATABASE_URL=' "$envfile" | tail -1 | cut -d= -f2- || true)"
    [ -n "$v" ] && DB_URL="$v"
  fi
done

# нормализуем в путь внутри репозитория
case "$DB_URL" in
  file:/*) DB_FILE="${DB_URL#file:}" ;;                 # абсолютный file:/...
  file:*)  DB_FILE="$ROOT/prisma/${DB_URL#file:}" ;;    # file:../db/custom.db
  *) echo "ERROR: DATABASE_URL должен быть SQLite file:-URL (сейчас: $DB_URL)"; exit 1 ;;
esac

# защита от чужих баз: файл обязан лежать внутри репозитория
case "$DB_FILE" in
  "$ROOT"/*) ;;
  *) echo "ERROR: база вне репозитория ($DB_FILE) — отклонено, чтобы не тронуть чужую БД"; exit 1 ;;
esac

if [ ! -f "$DB_FILE" ]; then
  echo "ERROR: база платформы не найдена: $DB_FILE"
  echo "Сначала создайте её: npm run db:push (только на чистой базе)"
  exit 1
fi

command -v python3 >/dev/null || { echo 'ERROR: не найден python3'; exit 1; }

STAMP="$(date +%Y%m%d-%H%M%S)"
TMP_PLATFORM="db/.platform-schema-tmp-$$.db"
TMP_KONTUR="db/.kontur-schema-tmp-$$.db"
BACKUP="db/backup-${STAMP}-before-schema.db"
trap 'rm -f "$TMP_PLATFORM" "$TMP_KONTUR"' EXIT

echo "=== Рабочая база: $DB_FILE ==="
echo '=== Временная схема платформы (только для DDL) ==='
DATABASE_URL="file:$ROOT/$TMP_PLATFORM" bunx prisma db push \
  --schema prisma/schema.prisma --skip-generate --accept-data-loss >/dev/null

echo '=== Временная схема диспетчерской (только для DDL) ==='
DATABASE_URL="file:$ROOT/$TMP_KONTUR" bunx prisma db push \
  --schema prisma/kontur.prisma --skip-generate --accept-data-loss >/dev/null

echo '=== Добавляем недостающие таблицы/колонки/индексы в рабочую базу ==='
python3 publish/sync-platform-schema.py \
  --platform "$TMP_PLATFORM" \
  --kontur "$TMP_KONTUR" \
  --target "$DB_FILE" \
  --backup "$BACKUP"

echo '=== Проверяем итоговую схему ==='
python3 publish/check-platform-schema.py "$DB_FILE"

echo "SCHEMA_READY: $DB_FILE"
echo "BACKUP: $BACKUP"
