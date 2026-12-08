#!/usr/bin/env bash
# Полный рестарт: убить все next-процессы, снести кэш .next, поднять dev-сервер.
set -u
cd /home/z/my-project
PAT1="next dev -p 3000"
PAT2="next-server"
pkill -f "$PAT1" 2>/dev/null
pkill -f "$PAT2" 2>/dev/null
sleep 3
# убедиться, что порт свободен
if ss -ltn 2>/dev/null | grep -q ":3000"; then
  echo "WARN: port 3000 still busy"; ss -ltnp 2>/dev/null | grep :3000
  pkill -9 -f "$PAT2" 2>/dev/null
  sleep 2
fi
rm -rf .next
setsid nohup npm run dev > /tmp/main-dev.log 2>&1 < /dev/null &
for i in $(seq 1 60); do
  sleep 2
  curl -s -o /dev/null --max-time 2 http://localhost:3000/ && break
done
echo "server: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/)"
# что реально отдаёт сервер в HTML
curl -s "http://localhost:3000/" -o /tmp/page.html
CHUNKS=$(grep -o 'src_[a-z0-9._-]*\.js' /tmp/page.html | sort -u | tr '\n' ' ')
echo "chunks: $CHUNKS"
# проверка: в отданных чанках есть splash и mockgps?
for c in $CHUNKS; do
  url="http://localhost:3000/_next/dev/static/chunks/$c"
  body=$(curl -s --max-time 10 "$url" 2>/dev/null)
  sp=$(echo "$body" | grep -c "azmz-sp" 2>/dev/null || true)
  mk=$(echo "$body" | grep -c "mockgps" 2>/dev/null || true)
  echo "  $c: splash=$sp mock=$mk"
done
