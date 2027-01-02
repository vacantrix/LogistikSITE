#!/usr/bin/env python3
"""Аддитивная миграция: новые колонки официальной модели cargoes.on_boards
в DispatchAtiBoardLoad и DispatchAtiDeal (общая база двух контуров —
prisma db push по живой базе недопустим, добавляем только недостающее)."""
import sqlite3
import sys

DB = sys.argv[1] if len(sys.argv) > 1 else 'db/custom.db'

COLUMNS = {
    'DispatchAtiBoardLoad': [
        ('boardIds', 'TEXT'), ('loadingAll', 'BOOLEAN'),
        ('roadTrain', 'BOOLEAN'), ('airSuspension', 'BOOLEAN'),
        ('tempFrom', 'INTEGER'), ('tempTo', 'INTEGER'),
        ('tir', 'BOOLEAN'), ('cmr', 'BOOLEAN'), ('t1', 'BOOLEAN'),
        ('medicalCard', 'BOOLEAN'), ('prepayFuel', 'BOOLEAN'),
        ('reservation', 'BOOLEAN'), ('rateNoVat', 'REAL'),
        ('cashRate', 'REAL'), ('onCard', 'BOOLEAN'),
        ('payMode', 'TEXT'), ('payDelayDays', 'INTEGER'),
        ('auctionId', 'TEXT'),
    ],
    'DispatchAtiDeal': [
        ('boardIds', 'TEXT'), ('loadingAll', 'BOOLEAN'),
        ('roadTrain', 'BOOLEAN'), ('airSuspension', 'BOOLEAN'),
        ('tempFrom', 'INTEGER'), ('tempTo', 'INTEGER'),
        ('tir', 'BOOLEAN'), ('cmr', 'BOOLEAN'), ('t1', 'BOOLEAN'),
        ('medicalCard', 'BOOLEAN'), ('prepayFuel', 'BOOLEAN'),
        ('reservation', 'BOOLEAN'), ('rateNoVat', 'REAL'),
        ('cashRate', 'REAL'), ('onCard', 'BOOLEAN'),
        ('payMode', 'TEXT'), ('payDelayDays', 'INTEGER'),
        ('auctionId', 'TEXT'),
    ],
}

con = sqlite3.connect(DB)
for table, cols in COLUMNS.items():
    have = {r[1] for r in con.execute(f'PRAGMA table_info("{table}")')}
    if not have:
        print(f'!! таблица {table} не найдена — пропускаем')
        continue
    for name, typ in cols:
        if name in have:
            continue
        con.execute(f'ALTER TABLE "{table}" ADD COLUMN "{name}" {typ}')
        print(f'+ {table}.{name} {typ}')
con.commit()
con.close()
print('готово')
