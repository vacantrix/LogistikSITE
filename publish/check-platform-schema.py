#!/usr/bin/env python3
"""Проверить, что в общей базе платформы есть таблицы и колонки текущей сборки.

Платформа и диспетчерская используют одну SQLite-базу (`db/combat.db`).
Скрипт ничего не меняет: только читает схему.

Коды возврата:
    0 — все таблицы и колонки на месте;
    2 — чего-то не хватает (нужен publish/ensure-platform-schema.ps1);
    1 — база не найдена или ошибка чтения.
"""

import os
import sqlite3
import sys

# Новые таблицы текущей сборки. Список пополняется при обновлении схемы.
REQUIRED_TABLES = [
    'AiChatSession',
    'AiSavedMessage',
    'ArchiveAccess',
    'ArchiveEntry',
    'DriverVerification',
    'IntakeRequest',
    'OcrField',
    'OcrTemplate',
    'DispatchAtiCity',
    'DispatchAtiOrderSync',
]

# Новые колонки в уже существующих таблицах. Список пополняется при обновлении схемы.
REQUIRED_COLUMNS = {
    'AiChatMessage': ['sessionId'],
    'Carrier': ['ownFleet'],
    'Driver': ['licenseUntil', 'status', 'statusComment', 'verifyStatus', 'verifiedAt'],
    'Setting': ['nnDetConf', 'nnRecConf', 'nnAutoRotate', 'nnLang', 'nnModelSet'],
    'Trailer': ['brand', 'isRepair', 'volumeM3', 'sideLoadHeightM', 'beltsCount', 'workingBoards'],
    'Truck': ['isRepair', 'capacityT', 'volumeM3'],
    'DispatchAtiDeal': ['source'],
}


def main() -> int:
    path = sys.argv[1] if len(sys.argv) > 1 else 'db/combat.db'
    if not os.path.exists(path):
        print(f'SCHEMA=ERROR database not found: {path}', file=sys.stderr)
        return 1

    con = None
    try:
        con = sqlite3.connect(path, timeout=10)
        existing = {row[0] for row in con.execute(
            "select name from sqlite_master where type='table'"
        )}
        missing_tables = [table for table in REQUIRED_TABLES if table not in existing]
        missing_columns = []
        for table, columns in REQUIRED_COLUMNS.items():
            if table not in existing:
                missing_columns.append(f'{table}.*')
                continue
            have = {row[1] for row in con.execute(f'pragma table_info("{table}")')}
            for column in columns:
                if column not in have:
                    missing_columns.append(f'{table}.{column}')
    except sqlite3.Error as exc:
        print(f'SCHEMA=ERROR {exc}', file=sys.stderr)
        return 1
    finally:
        if con is not None:
            con.close()

    if missing_tables or missing_columns:
        parts = []
        if missing_tables:
            parts.append('tables=' + ','.join(missing_tables))
        if missing_columns:
            parts.append('columns=' + ','.join(missing_columns))
        print('SCHEMA=MISSING ' + ' '.join(parts))
        return 2

    print('SCHEMA=OK')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
