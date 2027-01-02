#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ПРОГОН 4 — реальные статусы раздела «Привлечённый» через модельный стенд
+ автосверка словаря переходов платформы и стенда (модель v2).

Источник переходов платформы — код актуальной сборки (LogistikSITE, f52d001):
  * src/app/api/requests/[id]/action/route.ts     — publish/bid/withdraw/extend/
    raise-rate/direct-offer/assign/approve-crew/confirm/return/close/quarantine/
    unquarantine/delete/edit
  * src/app/api/requests/[id]/documents/route.ts — AWARDED → DOCS_REVIEW
  * src/app/api/requests/[id]/verify/route.ts     — DOCS_REVIEW → AT_LOGIST
  * src/lib/requests.ts (finalizeExpired)         — автоподведение итогов +
    moveUnansweredToDrafts (провал тендера → черновик)

Сверка против единой модели v2 (scripts/test_status_model.py, 166 проверок,
0 провалов; четыре гэпа закрыты решениями от 21.12.2026 — 31→30, 32→30,
41→15, 42→15 уже В СПРАВОЧНИКЕ): каждый переход платформы отображается на
машиночитаемые коды модели и проверяется:
  ПРЯМОЙ  — переход есть в модели как есть;
  ПУТЬ n  — платформа сжимает несколько модельных шагов (разрешено);
  СЛОЙ    — движение не по позвоночнику (карантин — как претензии в модели);
  ЗАЗОР   — модель не разрешает даже путём (семантическое расхождение).

Дополнительно: ЦЕЛОСТНОСТЬ СПРАВОЧНИКА — множество переходов стенда
(TRANSITIONS) сверяется с множеством UNIFIED_TRANSITIONS из
src/lib/unified-codes.ts (дамп через bun scripts/dump-unified-transitions.ts):
стенд и платформа обязаны работать по одному словарю.

Запуск: python3 scripts/test-model-crosscheck.py
"""
import importlib.util
import json
import os
import subprocess
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
spec = importlib.util.spec_from_file_location('status_model', os.path.join(HERE, 'test_status_model.py'))
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)  # __main__-guard: 166 проверок не запускаются

TRANS = set(model.TRANSITIONS)

# отображение статусов платформы на коды модели
MAP = {
    'DRAFT': 15, 'PUBLISHED': 40, 'AWARDED': 41,
    'DOCS_REVIEW': 42, 'AT_LOGIST': 42, 'CONFIRMED': 50,
    'CLOSED': 95, 'DELETED': 97,
}

# переходы платформы: (действие, из, в, комментарий)
PTRANS = [
    ('publish — публикация черновика',            'DRAFT',      'PUBLISHED',  'стартовая ставка + срок приёма'),
    ('bid — ставка перевозчика',                 'PUBLISHED',  'PUBLISHED',  'петля внутри торгов (bestRate)'),
    ('withdraw — снятие ставки',                 'PUBLISHED',  'PUBLISHED',  'петля внутри торгов'),
    ('extend — продлить приём ставок',           'PUBLISHED',  'PUBLISHED',  'петля внутри торгов'),
    ('raise-rate — поднять стартовую',           'PUBLISHED',  'PUBLISHED',  'петля внутри торгов'),
    ('direct-offer — напрямую перевозчику',      'PUBLISHED',  'AWARDED',    'без торгов'),
    ('finalize — итоги по сроку',                'PUBLISHED',  'AWARDED',    'победитель — минимальная ставка'),
    ('finalize — провал (нет откликов)',         'PUBLISHED',  'DRAFT',      'moveUnansweredToDrafts'),
    ('документы — первый загружен',               'AWARDED',    'DOCS_REVIEW','нейропроверка'),
    ('verify — пересчёт по документам',          'DOCS_REVIEW','DOCS_REVIEW','петля проверки'),
    ('verify — комплект собран',                  'DOCS_REVIEW','AT_LOGIST',  'сверка логиста'),
    ('confirm — сверена и подтверждена',          'AT_LOGIST',  'CONFIRMED',  'пропуск + ЭТрН'),
    ('return — возврат на доработку',             'AT_LOGIST',  'AWARDED',    'победитель сохраняется'),
    ('close — рейс закрыт',                       'CONFIRMED',  'CLOSED',     'реестр + отчёты'),
    ('delete — из черновика',                     'DRAFT',      'DELETED',    'архивный снимок'),
    ('delete — с торгов',                         'PUBLISHED',  'DELETED',    'архивный снимок'),
    ('delete — у победителя',                     'AWARDED',    'DELETED',    'архивный снимок'),
    ('delete — на проверке документов',          'DOCS_REVIEW','DELETED',    'архивный снимок'),
    ('delete — у логиста',                        'AT_LOGIST',  'DELETED',    'архивный снимок'),
]

# карантин: платформа вводит статус-приостановку из любого живого статуса
QUAR_FROM = ['DRAFT', 'PUBLISHED', 'AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'CONFIRMED']


def path_len(a: int, b: int, maxlen: int = 9):
    """BFS по модели: длина кратчайшего пути a→b (None — недостижимо)."""
    if a == b:
        return 0
    seen = {a}
    q = deque([(a, 0)])
    while q:
        cur, d = q.popleft()
        if d >= maxlen:
            continue
        for (x, y) in TRANS:
            if x == cur and y not in seen:
                if y == b:
                    return d + 1
                seen.add(y)
                q.append((y, d + 1))
    return None


def classify(fr: str, to: str):
    """(категория, детали) для перехода платформы fr→to."""
    a, b = MAP[fr], MAP[to]
    if a == b:
        return 'ПЕТЛЯ', f'внутри зоны {a} (подстатус)'
    if (a, b) in TRANS:
        return 'ПРЯМОЙ', f'{a}→{b}'
    p = path_len(a, b)
    if p is not None:
        return f'ПУТЬ {p}', f'{a}→…→{b} сжато'
    return 'ЗАЗОР', f'модель не разрешает {a}→{b}'


def dump_platform():
    """Дамп справочника платформы (unified-codes.ts) через bun."""
    out = subprocess.run(
        ['bun', 'scripts/dump-unified-transitions.ts'],
        cwd=REPO, capture_output=True, text=True, timeout=120,
    )
    if out.returncode != 0:
        raise RuntimeError('bun dump-unified-transitions.ts: ' + out.stderr.strip()[:400])
    return json.loads(out.stdout)


def integrity_section():
    """Автосверка словарей: стенд модели == справочник платформы."""
    print('── Целостность справочника: стенд ↔ платформа ──')
    d = dump_platform()
    platform = set()
    for t in d['transitions']:
        a, b = str(t).split('>', 1)
        platform.add((int(a), int(b)))
    stand = TRANS
    only_stand = sorted(stand - platform)
    only_platform = sorted(platform - stand)
    ok = not only_stand and not only_platform
    print(f'  переходов в стенде: {len(stand)}; в платформе: {len(platform)}')
    for a, b in only_stand:
        print(f'  ✗ только в стенде: {a}→{b}')
    for a, b in only_platform:
        print(f'  ✗ только в платформе: {a}→{b}')
    if ok:
        print('  ✓ словари переходов совпадают один в один')
    # сверка правил вне словаря переходов
    checks = [
        ('порог алерта тендера TENDER_ALERT_AT', d['tenderAlertAt'], model.TENDER_ALERT_AT),
        ('классов причин отмены', len(d['cancelClasses']), len(model.CANCEL_CLASSES)),
    ]
    for label, have, need in checks:
        mark = '✓' if have == need else '✗'
        print(f'  {mark} {label}: платформа {have}, стенд {need}')
        if have != need:
            ok = False
    classes = set(d['cancelClasses'].values())
    if not {'need_gone', 'execution_problem'} <= classes:
        print('  ✗ в платформе нет обоих классов причин отмены')
        ok = False
    else:
        print('  ✓ оба класса причин отмены на месте (need_gone / execution_problem)')
    return ok


def main():
    print('══ ПРОГОН 4 (модель v2): реальные статусы «Привлечённого» через модель ══\n')
    integrity_ok = integrity_section()
    print()
    rows = []
    verdicts: dict[str, int] = {}
    for action, fr, to, note in PTRANS:
        cat, det = classify(fr, to)
        key = cat if not cat.startswith('ПУТЬ') else 'ПУТЬ n'
        verdicts[key] = verdicts.get(key, 0) + 1
        rows.append((action, fr, to, cat, det, note))
        print(f'  {cat:9} {fr:12} → {to:12} | {action}  [{det}]')

    print('\n── Карантин (слой приостановки) ──')
    for fr in QUAR_FROM:
        print(f'  quarantine {fr:12} → QUARANTINE → unquarantine → {fr}: слой, позвоночник возвращается')

    print('\n── Сводка ──')
    for k, v in sorted(verdicts.items()):
        print(f'  {k}: {v}')
    gaps = [r for r in rows if r[3] == 'ЗАЗОР']
    print(f'\nЗАЗОРОВ: {len(gaps)}')
    for g in gaps:
        print(f'  ✗ {g[0]} ({g[1]}→{g[2]}): {g[4]}')
    if not integrity_ok:
        print('✗ СЛОВАРИ НЕ СХОДЯТСЯ — стенд и платформа работают по разным правилам')
    else:
        print('✓ целостность справочника подтверждена')
    return 0 if (not gaps and integrity_ok) else 1


if __name__ == '__main__':
    raise SystemExit(main())
