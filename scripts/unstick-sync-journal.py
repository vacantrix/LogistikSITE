#!/usr/bin/env python3
"""Расталкивание журнала синхронизации демо-сервера водителя.

Проблема: клиенты, догнавшие старый журнал (курсор 47), после пересеивания
БД (журнал урезан до 13 записей) навсегда теряют данные: pull отдаёт только
seq > 47, а новые записи пишутся с seq = 14.

Решение: дозаполнить журнал до seq 48 идемпотентными дубликатами снимка
рейса (UPSERT того же состояния — визуально ничего не меняет), а на seq 48
положить видимую водителю системную заметку «связь восстановлена».
Повторный запуск безопасен: если MAX(seq) >= 48 — ничего не делает.
"""
import json
import sqlite3
import sys
from datetime import datetime, timezone

DB = '/home/z/my-project/db/custom.db'
DEMO_DRIVER = 'a1b2c3d4-1111-4222-8333-444455556666'
TARGET_SEQ = 48
NOTE_ID = 'n-sync-restored-20261113-1600'

con = sqlite3.connect(DB)
cur = con.cursor()

max_seq = cur.execute('SELECT MAX(seq) FROM SyncJournal').fetchone()[0]
if max_seq is not None and max_seq >= TARGET_SEQ:
    print(f'Журнал уже на {max_seq} — пропуск.')
    sys.exit(0)

# формат createdAt — подражаем существующим строкам
row = cur.execute('SELECT typeof(createdAt), createdAt FROM SyncJournal WHERE seq = 1').fetchone()
print('формат createdAt:', row)
if row[0] == 'integer':
    def now():
        return int(datetime.now(timezone.utc).timestamp() * 1000)
else:
    def now():
        return datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S.%f')[:-3] + ' +00:00'

trip_payload = cur.execute("SELECT payload FROM SyncJournal WHERE seq = 1").fetchone()[0]
trip_ref = json.loads(trip_payload)['id']

cur.execute('BEGIN')
seq = max_seq + 1
while seq < TARGET_SEQ:
    cur.execute(
        'INSERT INTO SyncJournal (seq, driverId, entity, op, payload, createdAt) VALUES (?,?,?,?,?,?)',
        (seq, DEMO_DRIVER, 'TRIP', 'UPSERT', trip_payload, now()),
    )
    seq += 1

note = {
    'id': NOTE_ID,
    'driverId': DEMO_DRIVER,
    'kind': 'TRIP_UPDATED',
    'body': 'Связь с сервером восстановлена — данные актуальны. Рейс в разделе «Рейс».',
    'ref': trip_ref,
    'createdAt': int(datetime.now(timezone.utc).timestamp() * 1000),
}
cur.execute(
    'INSERT INTO SyncJournal (seq, driverId, entity, op, payload, createdAt) VALUES (?,?,?,?,?,?)',
    (TARGET_SEQ, DEMO_DRIVER, 'SYSTEM_NOTE', 'UPSERT', json.dumps(note, ensure_ascii=False), now()),
)
con.commit()

new_max = cur.execute('SELECT MAX(seq) FROM SyncJournal').fetchone()[0]
print(f'Готово: журнал до seq {new_max} ({seq - max_seq - 1} дубликатов рейса + 1 заметка).')
