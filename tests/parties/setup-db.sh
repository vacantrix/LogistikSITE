#!/usr/bin/env bash
# Тестовая БД поиска контрагентов: свежий файл с платформенной схемой Prisma
# (модель Party — кэш карточек DaData). Боевая db/custom.db не затрагивается.
set -euo pipefail
cd "$(dirname "$0")/../.."

mkdir -p tests/parties/tmp
rm -f tests/parties/tmp/test.db

export DATABASE_URL="file:$(pwd)/tests/parties/tmp/test.db"
npx prisma db push --schema prisma/schema.prisma --skip-generate > /dev/null

echo "Тестовая БД поиска контрагентов: $DATABASE_URL"
