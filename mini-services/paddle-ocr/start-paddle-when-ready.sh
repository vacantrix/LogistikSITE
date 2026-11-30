#!/bin/bash
# start-paddle-when-ready.sh — ждёт окончания pip-установки .venv
# (метка PADDLE_VENV_OK в .venv-install.log), затем стартует
# paddle-ocr сервер :3031 в фоне и пишет статус в тот же лог.
cd /home/z/logistiksite/mini-services/paddle-ocr || exit 1
LOG=.venv-install.log

for i in $(seq 1 1200); do
  grep -q PADDLE_VENV_OK "$LOG" 2>/dev/null && break
  sleep 10
done
if ! grep -q PADDLE_VENV_OK "$LOG" 2>/dev/null; then
  echo "[$(date '+%F %T')] paddle-venv не завершился вовремя, старт отменён" >>"$LOG"
  exit 1
fi

echo "[$(date '+%F %T')] venv готов, стартую paddle-ocr :3031" >>"$LOG"
setsid bash -c 'cd /home/z/logistiksite/mini-services/paddle-ocr && PADDLE_PDX_CACHE_HOME=.models OCR_UPSCALE_BELOW=1100 .venv/bin/python server.py' \
  </dev/null >>/home/z/logistiksite/.zscripts/mini-service-paddle-ocr.log 2>&1 &
disown

sleep 30
for i in $(seq 1 90); do
  if curl -s -o /dev/null --max-time 5 http://127.0.0.1:3031/ 2>/dev/null; then
    echo "[$(date '+%F %T')] paddle-ocr READY :3031" >>"$LOG"
    exit 0
  fi
  sleep 2
done
echo "[$(date '+%F %T')] paddle-ocr :3031 не поднялся — смотри .zscripts/mini-service-paddle-ocr.log" >>"$LOG"
exit 1
