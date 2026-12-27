#!/usr/bin/env bash
# Тестовая БД настроек ИИ: свежий файл с платформенной схемой Prisma
# (модель AiSetting — переопределения промпта). Боевая db/custom.db не затрагивается.
set -euo pipefail
cd "$(dirname "$0")/../.."

mkdir -p tests/ai-prompt/tmp
rm -f tests/ai-prompt/tmp/test.db

export DATABASE_URL="file:$(pwd)/tests/ai-prompt/tmp/test.db"
npx prisma db push --schema prisma/schema.prisma --skip-generate > /dev/null

echo "Тестовая БД настроек ИИ: $DATABASE_URL"
