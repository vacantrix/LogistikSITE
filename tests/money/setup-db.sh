#!/usr/bin/env bash
# Тестовая БД денежной логики: свежий файл с ПЛАТФОРМЕННОЙ схемой Prisma
# (заявки, ставки, события — всё, что нужно src/lib/requests.ts).
#
# ВНИМАНИЕ: kontur.prisma сюда НЕ заливается — «prisma db push» второй схемой
# снесла бы таблицы первой (поэтому в бою схемы сливает scripts/ensure-schema.sh).
# Контурный клиент импортируется транзитивно (unified-state), но в тестовых
# путях не опрашивается — достаточно, чтобы файл существовал.
# Боевая db/custom.db не затрагивается никогда.
set -euo pipefail
cd "$(dirname "$0")/../.."

mkdir -p tests/money/tmp
rm -f tests/money/tmp/test.db

export DATABASE_URL="file:$(pwd)/tests/money/tmp/test.db"
npx prisma db push --schema prisma/schema.prisma --skip-generate > /dev/null

echo "Тестовая БД денежной логики: $DATABASE_URL"
