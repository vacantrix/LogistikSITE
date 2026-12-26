#!/usr/bin/env bash
# SUPERVISOR стенда «АЭМЗ Поток» — автозапуск и автовосстановление.
#
# Зачем: 11.12.2026 превью «падало» дважды — (а) платформу перезапускали в
# момент, когда у пользователя была открыта вкладка, и до 06:54 шлюз отдавал
# ECONNREFUSED; (б) OOM-killer на памяти 3.9 ГБ убивал процессы (chrome +
# next-build). Плюс после перезапуска песочницы стенд вообще никто не
# поднимал: загрузка запускала «npm run dev» корневого скаффолда на :3000.
#
# Что делает этот скрипт:
#   1. запускается ОДНОЙ копией (pid-lock в .run/supervisor.pid);
#   2. освобождает :3000 от чужого процесса (старый скаффолд next dev -p 3000);
#   3. каждые 15 с проверяет шину :3003, платформу :3100, водителя :3102 и
#      шлюз :3000 — упавший компонент поднимается через start-sandbox.sh;
#   4. после подъёма платформы/шлюза прогревает маршруты (компиляция
#      turbopack на первом запросе занимала до 8.8 с — из-за этого после
#      рестарта складывалось впечатление «вечной загрузки»);
#   5. все события пишет в .run/supervisor.log.
#
# Запуск: bash stand-supervise.sh  (или через «npm run dev» корня песочницы —
# package.json корня указывает сюда, поэтому стенд поднимается сам при
# перезагрузке песочницы).
set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
# Логи — ВНЕ дерева проекта: dev-сервер (Turbopack) следит за файлами проекта,
# и его собственный лог внутри дерева вызывал бесконечную петлю пересборки-HMR.
RUN="/home/z/my-project/.sandbox-run"; mkdir -p "$RUN"
LOCK="$RUN/supervisor.pid"
LOG="$RUN/supervisor.log"

if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; then
  echo "supervisor уже работает (pid $(cat "$LOCK")) — выходим"
  exit 0
fi
echo $$ > "$LOCK"
trap 'rm -f "$LOCK"; exit 0' INT TERM EXIT

say() { echo "[$(date -u +%FT%TZ)] $*" >> "$LOG"; }
alive() { curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$1/" >/dev/null 2>&1; }

# Прогрев маршрутов: компилируем route handlers и страницы, чтобы первый
# заход пользователя не ждал сборки dev-сервера.
prewarm() {
  for u in "/" "/api/auth/me" "/api/auth/demo-login" "/api/intake" \
           "/api/notifications" "/api/contacts" "/api/requests" \
           "/kontur/api/state" "/kontur/api/atisu/boards?lite=1" \
           "/kontur/api/atisu/cities" "/kontur/api/atisu/deals" "/landing"; do
    curl -s -o /dev/null --max-time 90 "http://127.0.0.1:3100$u" >/dev/null 2>&1
  done
}

# :3000 занят чужим процессом (скаффолд корня после перезагрузки песочницы,
# когда стартовал старый «npm run dev»)? Освобождаем.
if alive 3000 && ! pgrep -f "publish/landing-server.mjs" >/dev/null 2>&1; then
  say ":3000 занят чужим процессом — освобождаем"
  pkill -f "next dev -p 3000" 2>/dev/null
  sleep 2
fi

say "supervisor запущен (pid $$)"
# Разовый запуск: поднимает всё, чего не хватает
bash "$ROOT/start-sandbox.sh" >> "$LOG" 2>&1
sleep 10
if alive 3100; then
  say "прогрев маршрутов (стартовый)"
  prewarm >> "$LOG" 2>&1
fi

while true; do
  for p in 3003 3100 3102 3000; do
    if alive "$p"; then continue; fi
    say ":$p не отвечает — поднимаем (start-sandbox.sh)"
    bash "$ROOT/start-sandbox.sh" >> "$LOG" 2>&1
    sleep 8
    if alive "$p"; then
      say ":$p восстановлен"
      # после рестарта платформы/шлюза турбопаку нужна компиляция — греем
      if [ "$p" = "3100" ] || [ "$p" = "3000" ]; then
        say "прогрев маршрутов после :$p"
        prewarm >> "$LOG" 2>&1
      fi
    else
      say ":$p НЕ поднялся — повторим через цикл"
    fi
  done
  sleep 15
done
