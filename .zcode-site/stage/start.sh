#!/usr/bin/env bash
# ZCode Sites start.sh — «АЭМЗ Поток» (LogistikSITE: Next.js 16 standalone + Prisma/SQLite).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/app"
export PORT="${PORT:-3000}"
export HOSTNAME=0.0.0.0
export NODE_ENV=production
DATA="${DATA_DIR:-/home/z/my-project/.zcode-site/run-data}"
mkdir -p "$DATA"
DB="$DATA/potok.db"
if [ ! -f "$DB" ]; then cp db/initial.db "$DB" 2>/dev/null || true; fi
export DATABASE_URL="file:$DB"
AUTH_SECRET="${AUTH_SECRET:-aemz_potok_demo_stand_secret_0123456789abcdef}"
export AUTH_SECRET
export NEXT_PUBLIC_DEMO_PASSWORD="${NEXT_PUBLIC_DEMO_PASSWORD:-demo2026}"
# Быстрый вход на экране входа без пароля (клик по плашке учётки):
# рантайм-флаг сервера — плашки показываются и вход идёт без набора пароля.
export DEMO_LOGIN="${DEMO_LOGIN:-1}"
export KONTUR_AUTOSEED="${KONTUR_AUTOSEED:-1}"
exec node server.js
