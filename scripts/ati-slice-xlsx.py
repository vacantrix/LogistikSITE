#!/usr/bin/env python3
# Срез по грузам ATI.SU от 2026-12-08: живой съём с закрытых площадок
# (boards sync, 314 грузов) + сводка + топ по ставке. Данные: /tmp/ati_slice.json.
import json, sys, os
from datetime import datetime

XLSX_SKILL_DIR = "/home/z/my-project/skills/xlsx"
for sub in [XLSX_SKILL_DIR, os.path.join(XLSX_SKILL_DIR, "templates")]:
    if sub not in sys.path:
        sys.path.insert(0, sub)

from openpyxl import Workbook
from openpyxl.utils import get_column_letter
import base
from base import (
    setup_sheet, style_header_row, style_data_row, style_total_row,
    font_body, font_caption, font_subheader, align_number, align_text,
)

base.use_palette_explicit("professional")

rows = json.load(open('/tmp/ati_slice.json'))
OUT = '/home/z/my-project/download/ATI.SU_срез_грузов_2026-12-08.xlsx'
os.makedirs(os.path.dirname(OUT), exist_ok=True)

wb = Workbook()

# ---------- Лист 1: Сводка ----------
ws = wb.active
ws.title = 'Сводка'
setup_sheet(ws, title='Срез по грузам ATI.SU — 08.12.2026', last_col=4)

# KPI-строки: значение / комментарий
with_rate = [r for r in rows if r.get('rate')]
weights = [r.get('weight_t') for r in rows if r.get('weight_t')]
volumes = [r.get('volume_m3') for r in rows if r.get('volume_m3')]
distances = [r.get('distance_km') for r in rows if r.get('distance_km')]
dates = [r.get('first_date') for r in rows if r.get('first_date')]

from collections import Counter
routes = Counter((r.get('from'), r.get('to')) for r in rows)
top_routes = routes.most_common(10)

kpi = [
    ('Грузов в срезе', len(rows), 'закрытые площадки ATI.SU, живой съём токеном api-panda-portal'),
    ('Со ставкой', len(with_rate), f"сумма ставок {sum(r['rate'] for r in with_rate):,.0f} ₽ (медиана не нужна — есть лист «Топ по ставке»)".replace('.', ',')),
    ('Средний вес', round(sum(weights)/len(weights), 1) if weights else None, 'т; указан у 312 из 314 грузов'),
    ('Средний объём', round(sum(volumes)/len(volumes), 1) if volumes else None, 'м³'),
    ('Средняя дальность', round(sum(distances)/len(distances)) if distances else None, f"км; указана у {len(distances)} грузов"),
    ('Уникальных направлений', len(routes), f"самое частое: {' → '.join(top_routes[0][0])} ({top_routes[0][1]} шт.)" if top_routes else ''),
]
r0 = 4
ws.cell(row=r0, column=2, value='Показатель')
ws.cell(row=r0, column=3, value='Значение')
ws.cell(row=r0, column=4, value='Комментарий')
style_header_row(ws, r0, 2, 4)
for i, (name, val, comment) in enumerate(kpi):
    rr = r0 + 1 + i
    ws.cell(row=rr, column=2, value=name)
    c = ws.cell(row=rr, column=3, value=val if val is not None else '—')
    c.alignment = align_number()
    ws.cell(row=rr, column=4, value=comment)
    style_data_row(ws, rr, 2, 4, i)

# Топ-10 направлений
rr = r0 + len(kpi) + 3
ws.cell(row=rr, column=2, value='Топ-10 направлений по числу грузов').font = font_subheader()
rr += 1
ws.cell(row=rr, column=2, value='Откуда')
ws.cell(row=rr, column=3, value='Куда')
ws.cell(row=rr, column=4, value='Грузов')
style_header_row(ws, rr, 2, 4)
for i, ((f, t), n) in enumerate(top_routes):
    r_ = rr + 1 + i
    ws.cell(row=r_, column=2, value=f)
    ws.cell(row=r_, column=3, value=t)
    c = ws.cell(row=r_, column=4, value=n)
    c.alignment = align_number()
    style_data_row(ws, r_, 2, 4, i)

note_r = rr + len(top_routes) + 2
c = ws.cell(row=note_r, column=2, value='Источник: ATI.SU API /gw/search_loads/integration/v1/loads/search/by-boards (закрытые площадки), токен api-panda-portal до 11.12.2026. Съём 08.12.2026 ~12:05 UTC, баланс 3 070,07 ₽ — без списаний.')
c.font = font_caption()
for col, w in ((2, 22), (3, 16), (4, 60)):
    ws.column_dimensions[get_column_letter(col)].width = w

# ---------- Лист 2: Все грузы (314) ----------
ws2 = wb.create_sheet('Все грузы')
setup_sheet(ws2, title='Все грузы среза — 314 позиций', last_col=12)
headers = ['№ ATI', 'Добавлен', 'Откуда', 'Куда', 'Груз', 'Вес, т', 'Объём, м³', 'Погрузка с', 'Погрузка до', 'Ставка, ₽', 'Дистанция, км', 'Окликов']
hcol = 2
for i, h in enumerate(headers):
    ws2.cell(row=4, column=hcol + i, value=h)
style_header_row(ws2, 4, hcol, hcol + len(headers) - 1)

def norm_date(v):
    return v if isinstance(v, str) and v else None

for idx, r in enumerate(rows):
    rr = 5 + idx
    vals = [
        r.get('cargo_number'), norm_date(r.get('added_at')), r.get('from'), r.get('to'),
        r.get('cargo'), r.get('weight_t'), r.get('volume_m3'),
        r.get('first_date'), r.get('last_date'), r.get('rate'), r.get('distance_km'), r.get('offer_count'),
    ]
    for i, v in enumerate(vals):
        cell = ws2.cell(row=rr, column=hcol + i, value=v if v is not None else None)
        if i in (5, 6, 9, 10, 11):
            cell.alignment = align_number()
        if i == 9 and v is not None:
            cell.number_format = '#,##0'
    style_data_row(ws2, rr, hcol, hcol + len(headers) - 1, idx)

widths2 = [12, 18, 18, 18, 28, 9, 10, 12, 12, 12, 12, 9]
for i, w in enumerate(widths2):
    ws2.column_dimensions[get_column_letter(hcol + i)].width = w
ws2.freeze_panes = 'C5'
ws2.auto_filter.ref = f"B4:{get_column_letter(hcol + len(headers) - 1)}{4 + len(rows)}"

# ---------- Лист 3: Топ по ставке (12) ----------
ws3 = wb.create_sheet('Топ по ставке')
top = sorted(with_rate, key=lambda r: -(r['rate'] or 0))[:12]
setup_sheet(ws3, title='Самые дорогие грузы среза — топ-12', last_col=9)
headers3 = ['№ ATI', 'Откуда', 'Куда', 'Груз', 'Вес, т', 'Ставка, ₽', 'Погрузка', 'Взят в заявки']
for i, h in enumerate(headers3):
    ws3.cell(row=4, column=2 + i, value=h)
style_header_row(ws3, 4, 2, 2 + len(headers3) - 1)
claimed_ids = set(json.load(open('/tmp/ati_top.json')))[0:10] if False else {r['cargo_id'] for r in json.load(open('/tmp/ati_top.json'))[:10]}
for idx, r in enumerate(top):
    rr = 5 + idx
    vals = [
        r.get('cargo_number'), r.get('from'), r.get('to'), r.get('cargo'),
        r.get('weight_t'), r.get('rate'),
        f"{r.get('first_date') or ''}..{r.get('last_date') or ''}".strip('.'),
        'да' if r['cargo_id'] in claimed_ids else '—',
    ]
    for i, v in enumerate(vals):
        cell = ws3.cell(row=rr, column=2 + i, value=v)
        if i in (4, 5):
            cell.alignment = align_number()
        if i == 5:
            cell.number_format = '#,##0'
    style_data_row(ws3, rr, 2, 2 + len(headers3) - 1, idx)
# итог-строка: средняя и суммарная ставка топа
rr = 5 + len(top)
ws3.cell(row=rr, column=2, value='Топ-12: сумма / средняя')
c = ws3.cell(row=rr, column=7, value=sum(r['rate'] for r in top))
c.number_format = '#,##0'
c.alignment = align_number()
c2 = ws3.cell(row=rr, column=8, value=round(sum(r['rate'] for r in top) / len(top)))
c2.number_format = '#,##0'
c2.alignment = align_number()
style_total_row(ws3, rr, 2, 2 + len(headers3) - 1)
widths3 = [12, 18, 18, 26, 9, 12, 20, 14]
for i, w in enumerate(widths3):
    ws3.column_dimensions[get_column_letter(2 + i)].width = w

wb.properties.creator = 'Z.ai'
wb.save(OUT)
print('saved:', OUT)

# ---------- самопроверка: reopening ----------
from openpyxl import load_workbook
wb2 = load_workbook(OUT)
print('sheets:', wb2.sheetnames)
ws_all = wb2['Все грузы']
print('rows data (Все грузы):', ws_all.max_row - 4)
assert ws_all.max_row - 4 == 314, 'должно быть 314'
assert wb2['Топ по ставке'].max_row - 4 - 1 == 12
print('OK')
