#!/usr/bin/env bash
# Финальная проверка: свежий prod-сервер + UI без лишнего текста (широкий и узкий экран).
set -u
cd /home/z/my-project

echo "=== BUILD (prod) ==="
npm run build > /tmp/main-build.log 2>&1
echo "build exit: $? :: $(tail -3 /tmp/main-build.log | head -1)"

echo "=== RESTART :3000 (prod standalone) ==="
pkill -f "next dev -p 3000" 2>/dev/null
pkill -f "standalone/server.js" 2>/dev/null
sleep 2
setsid nohup npm run start > /tmp/main-prod.log 2>&1 < /dev/null &
for i in $(seq 1 20); do
  sleep 2
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://localhost:3000/)
  [ "$code" = "200" ] && break
done
echo "server: $code"
tail -3 /tmp/main-prod.log

echo "=== SW VERSION ==="
curl -s --max-time 5 http://localhost:3000/sw.js | grep -o 'azmz-driver-v[0-9]*' | head -1

echo "=== BROWSER: wide 1920x1080 ==="
agent-browser set viewport 1920 1080 >/dev/null
agent-browser open http://localhost:3000/ >/dev/null
sleep 5
agent-browser errors
agent-browser snapshot -c 2>/dev/null | head -12
agent-browser screenshot /tmp/render/check-wide.png >/dev/null

echo "=== BROWSER: phone 390x844 ==="
agent-browser set viewport 390 844 >/dev/null
agent-browser reload >/dev/null
sleep 4
agent-browser snapshot -c 2>/dev/null | head -8
agent-browser screenshot /tmp/render/check-phone.png >/dev/null
echo "=== DONE ==="
