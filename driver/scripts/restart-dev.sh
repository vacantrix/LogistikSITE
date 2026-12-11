#!/usr/bin/env bash
# Перезапуск dev-сервера основного приложения (порт 3000) + ожидание готовности.
set -u
cd /home/z/my-project
PAT1="next dev -p 3000"
PAT2="next-server (v"
pkill -f "$PAT1" 2>/dev/null
pkill -f "$PAT2" 2>/dev/null
sleep 2
setsid nohup npm run dev > /tmp/main-dev.log 2>&1 < /dev/null &
for i in $(seq 1 40); do
  sleep 2
  curl -s -o /dev/null --max-time 2 http://localhost:3000/ && break
done
echo "server: $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/)"
