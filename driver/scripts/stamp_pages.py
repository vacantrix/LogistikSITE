#!/usr/bin/env python3
"""Номера страниц + метаданные для инструкции (Creative Flow PDF).

Схема нумерации (pagination.md, раздел 6): обложка = скрытая страница 1,
основной поток нумеруется арабскими цифрами с 1. Финальная страница
продолжает нумерацию. Без знаменателя («N из M» запрещено).
"""
import io

import pypdf
from reportlab.lib.colors import HexColor
from reportlab.pdfgen import canvas

SRC = '/home/z/my-project/download/instrukciya-kontur1c-drivemobile.pdf'
DST = SRC  # пишем поверх после чтения

reader = pypdf.PdfReader(SRC)
n = len(reader.pages)
box = reader.pages[0].mediabox
W, H = float(box.width), float(box.height)
print(f'pages={n}, size={W:.1f}x{H:.1f}pt')

# оверлей с номерами: страница 1 (обложка) — пустая
buf = io.BytesIO()
c = canvas.Canvas(buf, pagesize=(W, H))
for i in range(n):
    if i > 0:
        c.setFont('Helvetica', 8.5)
        c.setFillColor(HexColor('#8A94A0'))
        c.drawCentredString(W / 2, 14, str(i))
    c.showPage()
c.save()
buf.seek(0)
overlay = pypdf.PdfReader(buf)

writer = pypdf.PdfWriter()
for i, page in enumerate(reader.pages):
    if i > 0:
        page.merge_page(overlay.pages[i])
    writer.add_page(page)

writer.add_metadata({
    '/Title': 'АЗМЗ Логистика — рабочая инструкция: платформа «Контур 1С» и приложение водителя drivemobile',
    '/Author': 'Z.ai',
    '/Subject': 'Полный цикл рейса: создание заявки, маршрут из Яндекс.Карт, назначение ТС и водителя, предрейсовая фотофиксация, выполнение и завершение рейса',
    '/Creator': 'Z.ai · PDF Creative Flow',
    '/Keywords': 'АЗМЗ, Контур 1С, drivemobile, инструкция, диспетчерская, водитель, заявка, маршрут',
})

with open(DST, 'wb') as f:
    writer.write(f)
print('OK: номера страниц проставлены, метаданные записаны')
