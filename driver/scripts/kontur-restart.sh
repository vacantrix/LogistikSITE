#!/bin/bash
# Перезапуск платформы «АЭМЗ Поток» на порту 3001.
# Использование: bash <корень репозитория>/driver/scripts/kontur-restart.sh
set -e

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "Останавливаю прежний процесс (если был)…"
pkill -f "next dev -p 3001" 2>/dev/null && sleep 2 || true

echo "Запускаю платформу на http://127.0.0.1:3001 …"
(cd "$ROOT" && setsid nohup ./node_modules/.bin/next dev -p 3001 > dev.log 2>&1 &)

for i in $(seq 1 30); do
  if curl -s -o /dev/null --max-time 2 http://127.0.0.1:3001/kontur/api/driver/orders; then
    echo "Готово: платформа отвечает, приложение водителя подключено через KONTUR_URL."
    exit 0
  fi
  sleep 1
done
echo "Платформа не поднялась за 30 с — смотри $ROOT/dev.log"
exit 1
