#!/usr/bin/env bash
# Живая проверка навигации: сервер + браузер в ОДНОМ вызове (сервер умирает между вызовами).
# Сценарий A: обычная езда по маршруту (?mockgps=1) — баннер манёвра, нет ложного схода.
# Сценарий B: отклонение от маршрута (?mockgps=1&deviate=N) — красная плашка «сошли»
#             и перемаршрутизация через OSRM (маршрут перестроен, баннер вернулся).
set -u
cd /home/z/my-project

PID=$(ss -ltnp 2>/dev/null | grep :3000 | grep -oP 'pid=\K[0-9]+' | head -1)
[ -n "$PID" ] && kill -9 $PID 2>/dev/null
PAT="next dev -p 3000"
pkill -9 -f "$PAT" 2>/dev/null
sleep 1
rm -rf .next/dev
setsid nohup npm run dev > /tmp/main-dev.log 2>&1 < /dev/null &
for i in $(seq 1 60); do
  sleep 2
  curl -s -o /dev/null --max-time 2 http://localhost:3000/ && break
done
echo "server: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/)"
mkdir -p /tmp/render

# --- полный флоу до старта рейса: заявка → подготовка (6 фото) → «Начать маршрут»
run_flow() {
  agent-browser set viewport 390 844 >/dev/null
  agent-browser eval "(async()=>{try{const rs=await navigator.serviceWorker.getRegistrations();for(const r of rs)await r.unregister();const ks=await caches.keys();for(const k of ks)await caches.delete(k)}catch(e){};return 'sw-cleared'})()" >/dev/null
  agent-browser open "http://localhost:3000/?mockgps=1$1" >/dev/null
  sleep 5
  agent-browser find role button click --name "Взять заявку" >/dev/null 2>&1
  sleep 7
  agent-browser find role button click --name "К подготовке к рейсу" >/dev/null 2>&1
  sleep 2
  for i in 1 2 3 4 5 6; do
    agent-browser click "button[aria-label^='Сделать фото']" >/dev/null 2>&1
    agent-browser upload 'input[type=file]' /home/z/my-project/public/icons/icon-192.png >/dev/null 2>&1
    sleep 0.6
  done
  agent-browser find role button click --name "Начать маршрут" >/dev/null 2>&1
  sleep 3
}

snapgrep() {
  agent-browser snapshot -c 2>/dev/null | grep -E "$1" | head -6
}

echo "=== СЦЕНАРИЙ A: обычная езда (?mockgps=1) ==="
run_flow ""
sleep 6
echo "--- баннер манёвра (t=9 c после старта):"
snapgrep "км|м\$|Поверните|Продолжайте|Держитесь|Плавно|Разверн"
agent-browser screenshot /tmp/render/nav-a1.png >/dev/null
sleep 12
echo "--- баннер манёвра (t=21 c):"
snapgrep "км|м\$|Поверните|Продолжайте|Держитесь|Плавно|Разверн"
agent-browser screenshot /tmp/render/nav-a2.png >/dev/null
echo "--- ложный сход (не должно быть; 'НЕТ' = ок):"
if agent-browser snapshot -c 2>/dev/null | grep -q "сошли с маршрута"; then echo "ОШИБКА: ложный сход!"; else echo "НЕТ (ок)"; fi
echo "--- ошибки консоли A:"
agent-browser errors 2>&1 | head -5

echo ""
echo "=== СЦЕНАРИЙ B: отклонение и перемаршрутизация (?mockgps=1&deviate=30) ==="
run_flow "&deviate=30"
# отклонение стартует через ~30 с после постройки маршрута (мок едет по активному
# маршруту), подтверждение схода — ещё ~5 с. Красная плашка при быстром OSRM
# живёт секунды и может мигнуть между опросами — эпизод подтверждаем по ЛОГУ
# автомата (__azmzNavLog копит все переходы на странице).
FOUND=""
for i in $(seq 1 45); do
  sleep 2
  HASCONF=$(agent-browser eval "(window.__azmzNavLog||[]).some(l=>l.includes('\"conf\":1')) ? 'yes' : 'no'" 2>/dev/null | tr -d '"')
  if [ "$HASCONF" = "yes" ]; then FOUND="log"; break; fi
  if agent-browser snapshot -c 2>/dev/null | grep -q "сошли с маршрута"; then FOUND="banner"; break; fi
done
if [ -n "$FOUND" ]; then
  echo "--- сход подтверждён (источник: $FOUND, на $((i*2)) с):"
  agent-browser eval "(window.__azmzNavLog||[]).filter(l=>l.includes('\"conf\":1')||l.includes('\"phase\":\"working\"')).slice(0,3).map(s=>s.replace(/\"t\":1[0-9]+,/,'')).join('\n')" 2>/dev/null
  agent-browser screenshot /tmp/render/nav-b1-offroute.png >/dev/null
else
  echo "ОШИБКА: эпизод схода не зафиксирован за 90 с"
  agent-browser screenshot /tmp/render/nav-b-fail.png >/dev/null
fi
# ждём восстановления: conf=0, маршрут перестроен (rerouted), баннер манёвра жив
BACK=""
STATE=""
for i in $(seq 1 25); do
  sleep 2
  STATE=$(agent-browser eval "(d=>(d&&d.offRouteConfirmed?1:0)+','+(d&&d.route&&d.route.rerouted?1:0))(window.__azmzNavDebug)" 2>/dev/null | tr -d '"')
  if [ "$STATE" = "0,1" ]; then BACK="yes"; break; fi
done
if [ -n "$BACK" ]; then
  echo "--- после перемаршрутизации (conf=0, маршрут перестроен, баннер манёвра снова на месте):"
  snapgrep "км|м\$|Поверните|Продолжайте|Держитесь|Плавно|Разверн|пересчитан"
  agent-browser screenshot /tmp/render/nav-b2-rerouted.png >/dev/null
else
  echo "ПРЕДУПРЕЖДЕНИЕ: восстановления за 50 с не видно ($STATE)"
  agent-browser screenshot /tmp/render/nav-b-stuck.png >/dev/null
fi
echo "--- ошибки консоли B:"
agent-browser errors 2>&1 | head -5
echo "=== ГОТОВО ==="
