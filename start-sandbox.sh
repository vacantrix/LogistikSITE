#!/usr/bin/env bash
# «АЭМЗ Поток» (LogistikSITE) — запуск в песочнице.
# Вход (превью): шлюз :3000 → платформа :3100, модуль водителя :3102, ws-шина :3003.
# Команды: start (по умолчанию) | stop | status
set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
# Логи — ВНЕ дерева проекта: dev-сервер (Turbopack) следит за файлами проекта,
# и его собственный лог внутри дерева вызывал бесконечную петлю пересборки-HMR.
LOG="/home/z/my-project/.sandbox-run"; mkdir -p "$LOG"
DB="$ROOT/db/custom.db"
DRIVER_DB="$ROOT/driver/db/custom.db"

alive() { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" >/dev/null 2>&1; }

case "${1:-start}" in
  stop)
    pkill -f "stand-supervise.sh" 2>/dev/null
    rm -f "$LOG/supervisor.pid" 2>/dev/null
    pkill -f "landing-server.mjs" 2>/dev/null
    pkill -f "next dev -p 3100" 2>/dev/null
    pkill -f "next dev -p 3102" 2>/dev/null
    pkill -f "ws-service/index.ts" 2>/dev/null
    echo "остановлено (вместе с supervisor)"; exit 0;;
  status)
    for p in 3000 3100 3102 3003; do
      if alive $p; then echo ":$p — работает"; else echo ":$p — лежит"; fi
    done; exit 0;;
esac

# 1. ws-шина :3003
if ! alive 3003; then
  (cd "$ROOT" && DATABASE_URL="file:$DB" nohup bun mini-services/ws-service/index.ts >"$LOG/ws.log" 2>&1 &)
  echo "ws-шина :3003 — запускается"
fi
# 2. платформа :3100
if ! alive 3100; then
  (cd "$ROOT" && DATABASE_URL="file:$DB" nohup bunx next dev -p 3100 >"$LOG/platform.log" 2>&1 &)
  echo "платформа :3100 — запускается"
fi
# 3. модуль водителя :3102
if ! alive 3102; then
  (cd "$ROOT/driver" && DATABASE_URL="file:$DRIVER_DB" nohup bunx next dev -p 3102 >"$LOG/driver.log" 2>&1 &)
  echo "модуль водителя :3102 — запускается"
fi
# 4. шлюз :3000 (вход превью)
if ! alive 3000; then
  (cd "$ROOT" && GATEWAY_PORT=3000 GATEWAY_HOST=0.0.0.0 PLATFORM_PORT=3100 DRIVER_API_PORT=3102 \
     nohup node publish/landing-server.mjs >"$LOG/gateway.log" 2>&1 &)
  echo "шлюз :3000 — запущен"
fi
echo "Готово. Вход: http://127.0.0.1:3000/ (платформа), /kontur (диспетчерская), /driver (водитель)"
