#!/usr/bin/env bash
# Проверка UI №2: без dev-значка + флоу «Взять заявку → маршрут → подготовка».
set -u
cd /home/z/my-project

# рестарт сервера (конфиг менялся)
pkill -f "next dev -p 3000" 2>/dev/null; sleep 2
setsid nohup npm run dev > /tmp/main-dev.log 2>&1 < /dev/null &
for i in $(seq 1 30); do
  sleep 2
  curl -s -o /dev/null --max-time 2 http://localhost:3000/ && break
done
echo "server: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/)"

agent-browser set viewport 390 844 >/dev/null
agent-browser open http://localhost:3000/ >/dev/null
sleep 4
agent-browser reload >/dev/null
sleep 3
echo "=== ERRORS ==="
agent-browser errors
echo "=== ШАГ 0: на главную ==="
agent-browser find role button click --name "Главная"
sleep 2
echo "=== ШАГ 1: взять заявку ==="
agent-browser find role button click --name "Взять заявку"
sleep 6
agent-browser snapshot -c 2>/dev/null | head -30
agent-browser screenshot /tmp/render/check-route.png >/dev/null
echo "=== ШАГ 2: к подготовке ==="
agent-browser find role button click --name "К подготовке к рейсу"
sleep 2
agent-browser snapshot -c 2>/dev/null | head -40
agent-browser screenshot /tmp/render/check-prep.png >/dev/null
echo "=== DONE ==="
