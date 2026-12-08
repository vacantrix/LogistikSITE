#!/usr/bin/env bash
# Тонкая диагностика старта рейса: трейс автомата схода каждые 300 мс.
set -u
cd /home/z/my-project

PID=$(ss -ltnp 2>/dev/null | grep :3000 | grep -oP 'pid=\K[0-9]+' | head -1)
[ -n "$PID" ] && kill -9 $PID 2>/dev/null
pkill -9 -f "next dev -p 3000" 2>/dev/null
sleep 1
rm -rf .next/dev
setsid nohup npm run dev > /tmp/main-dev.log 2>&1 < /dev/null &
for i in $(seq 1 60); do
  sleep 2
  curl -s -o /dev/null --max-time 2 http://localhost:3000/ && break
done
echo "server: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/)"

agent-browser set viewport 390 844 >/dev/null
agent-browser eval "(async()=>{try{const rs=await navigator.serviceWorker.getRegistrations();for(const r of rs)await r.unregister()}catch(e){};return 'ok'})()" >/dev/null
agent-browser open "http://localhost:3000/?mockgps=1" >/dev/null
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

echo "=== трейс 30 с (печатаем только изменения):"
PREV=""
for i in $(seq 1 75); do
  LINE=$(agent-browser eval "JSON.stringify((w=>({off:w.offRouteM==null?null:Math.round(w.offRouteM),along:w.distAlongM==null?null:Math.round(w.distAlongM),conf:w.offRouteConfirmed?1:0,phase:w.reroutePhase,streak:w.machine?.streak??null,anchor:w.anchor?.alongM==null?null:Math.round(w.anchor.alongM),epoch:w.anchor?.epoch??null,rte:w.route?Math.round(w.route.polyLenM)+'/'+(w.route.builtAt%10000)+(w.route.rerouted?'/R':''):null,hdg:w.gps?.heading==null?null:Math.round(w.gps.heading)}))(window.__azmzNavDebug||{ }))" 2>/dev/null)
  if [ -n "$LINE" ] && [ "$LINE" != "$PREV" ]; then
    echo "[$((i*400))ms] $LINE"
    PREV="$LINE"
  fi
  sleep 0.4
done
echo "=== ошибки:"
agent-browser errors 2>&1 | head -5
