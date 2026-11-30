#!/usr/bin/env python3
"""Аддитивно синхронизировать общую базу платформы со схемой текущей сборки.

Платформа и диспетчерская живут в одной SQLite-базе (`db/combat.db`):
диспетчерские таблицы имеют префикс Dispatch. Обычный `prisma db push` по
рабочей базе недопустим — он удаляет таблицы «чужого» контура.

Скрипт получает DDL из двух временных баз (platform и kontur), созданных
`prisma db push`, и переносит в целевую базу только недостающее:

* отсутствующие таблицы — целиком, вместе с индексами;
* отсутствующие колонки — через ALTER TABLE ADD COLUMN;
* отсутствующие индексы существующих таблиц.

Никаких DROP/DELETE/UPDATE: существующие данные и структура не меняются.
Перед изменениями при `--backup` создаётся консистентная копия целевой базы.

Использование:
    python publish/sync-platform-schema.py \
        --platform <tmp-platform.db> \
        --kontur <tmp-kontur.db> \
        --target db/combat.db \
        --backup db/combat.backup-20261130-120000-before-schema.db
"""

import argparse
import os
import sqlite3
import sys

INTERNAL_PREFIXES = ('sqlite_', '_prisma_')


def quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def list_tables(con: sqlite3.Connection) -> set[str]:
    return {
        row[0]
        for row in con.execute("select name from sqlite_master where type='table'")
        if not row[0].startswith(INTERNAL_PREFIXES)
    }


def table_ddl(con: sqlite3.Connection, table: str) -> str | None:
    row = con.execute(
        "select sql from sqlite_master where type='table' and name=?",
        (table,),
    ).fetchone()
    return row[0] if row else None


def table_indexes(con: sqlite3.Connection, table: str) -> list[tuple[str, str]]:
    return con.execute(
        "select name, sql from sqlite_master "
        "where type='index' and tbl_name=? and sql is not null order by rowid",
        (table,),
    ).fetchall()


def column_names(con: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in con.execute(f'pragma table_info({quote_ident(table)})')}


def add_column_ddl(column: tuple) -> str:
    """Собрать ADD COLUMN по строке pragma table_info.

    SQLite требует константный DEFAULT для NOT NULL-колонки, добавляемой в
    непустую таблицу. Все новые обязательные поля Prisma имеют default; на
    случай отсутствия подставляем безопасное значение по типу.
    """
    _cid, name, col_type, notnull, default, pk = column
    if pk:
        raise RuntimeError(f'невозможно добавить первичный ключ {name} через ALTER TABLE')

    parts = [quote_ident(name)]
    if col_type:
        parts.append(col_type)

    if notnull and default is None:
        upper = (col_type or '').upper()
        text_like = any(token in upper for token in ('TEXT', 'CHAR', 'CLOB'))
        fallback = "''" if text_like else '0'
        parts.append(f'NOT NULL DEFAULT {fallback}')
    else:
        if notnull:
            parts.append('NOT NULL')
        if default is not None:
            parts.append(f'DEFAULT {default}')

    return ' '.join(parts)


def make_backup(target: str, backup: str) -> None:
    if os.path.exists(backup):
        raise RuntimeError(f'файл бэкапа уже существует: {backup}')
    src = sqlite3.connect(target, timeout=30)
    dst = sqlite3.connect(backup)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def sync_table(
    src: sqlite3.Connection,
    tgt: sqlite3.Connection,
    table: str,
    target_tables: set[str],
    existing_indexes: set[str],
    created_tables: list[str],
    added_columns: list[str],
    created_indexes: list[str],
) -> None:
    if table not in target_tables:
        ddl = table_ddl(src, table)
        if not ddl:
            raise RuntimeError(f'в источнике нет DDL таблицы {table}')
        tgt.execute(ddl)
        target_tables.add(table)
        created_tables.append(table)
    else:
        have = column_names(tgt, table)
        added_notnull: list[str] = []
        for column in src.execute(f'pragma table_info({quote_ident(table)})'):
            name = column[1]
            if name in have:
                continue
            tgt.execute(f'alter table {quote_ident(table)} add column {add_column_ddl(column)}')
            added_columns.append(f'{table}.{name}')
            if column[3]:
                added_notnull.append(name)

        # SQLite хранит default добавленной колонки в схеме и подставляет его
        # при чтении старых строк, но integrity_check до первой записи видит
        # там NULL. Материализуем default в существующих строках — значения
        # не меняются, зато целостность базы подтверждается штатно.
        if added_notnull:
            assignments = ', '.join(
                f'{quote_ident(name)} = {quote_ident(name)}' for name in added_notnull
            )
            tgt.execute(f'update {quote_ident(table)} set {assignments}')

    for name, sql in table_indexes(src, table):
        if name in existing_indexes:
            continue
        tgt.execute(sql)
        existing_indexes.add(name)
        created_indexes.append(name)


def main() -> int:
    parser = argparse.ArgumentParser(description='Аддитивно обновить схему общей базы платформы.')
    parser.add_argument('--platform', required=True, help='временная база по prisma/schema.prisma')
    parser.add_argument('--kontur', required=True, help='временная база по prisma/kontur.prisma')
    parser.add_argument('--target', required=True, help='рабочая база платформы (db/combat.db)')
    parser.add_argument('--backup', help='куда сделать консистентный бэкап перед изменениями')
    args = parser.parse_args()

    if not os.path.exists(args.target):
        print(f'ERROR: целевая база не найдена: {args.target}', file=sys.stderr)
        return 1
    for source in (args.platform, args.kontur):
        if not os.path.exists(source):
            print(f'ERROR: временная схема не найдена: {source}', file=sys.stderr)
            return 1

    if args.backup:
        make_backup(args.target, args.backup)
        print(f'BACKUP={args.backup}')

    src_platform = sqlite3.connect(args.platform)
    src_kontur = sqlite3.connect(args.kontur)
    tgt = sqlite3.connect(args.target, timeout=30)

    created_tables: list[str] = []
    added_columns: list[str] = []
    created_indexes: list[str] = []

    try:
        target_tables = list_tables(tgt)
        existing_indexes = {
            row[0]
            for row in tgt.execute("select name from sqlite_master where type='index'")
        }

        tgt.execute('begin immediate')
        for src in (src_platform, src_kontur):
            for table in sorted(list_tables(src)):
                sync_table(
                    src, tgt, table, target_tables, existing_indexes,
                    created_tables, added_columns, created_indexes,
                )

        integrity = tgt.execute('pragma integrity_check').fetchone()
        if not integrity or integrity[0] != 'ok':
            raise RuntimeError(f'integrity_check не прошёл: {integrity}')
        tgt.commit()
    except Exception as exc:  # noqa: BLE001 — нужен откат при любой ошибке
        tgt.rollback()
        print(f'ERROR: {exc}', file=sys.stderr)
        return 1
    finally:
        src_platform.close()
        src_kontur.close()
        tgt.close()

    print('CREATED_TABLES=' + (','.join(created_tables) if created_tables else 'none'))
    print('ADDED_COLUMNS=' + (','.join(added_columns) if added_columns else 'none'))
    print('CREATED_INDEXES=' + (','.join(created_indexes) if created_indexes else 'none'))
    print('SCHEMA_SYNC=OK')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
