#!/usr/bin/env python3
"""Подготовка фото завода АЭМЗ для мастера «Создать заявку»:
- public/aemz-plant.jpg — чёткая мини-карточка (апскейл ×2 Lanczos для retina, ~144px CSS)
- public/aemz-plant-soft.jpg — мягкий фон блока «Отправитель» (апскейл 1400w + blur 3)
"""
from PIL import Image, ImageFilter, ImageEnhance

SRC = '/home/z/my-project/upload/getVideoPreview.png'
im = Image.open(SRC).convert('RGB')
w, h = im.size
print('исходник:', w, 'x', h)

# 1) чёткая карточка: ×2.25 Lanczos (720×405) — для 2x retina при показе ~300px шириной
crisp = im.resize((720, 405), Image.LANCZOS)
crisp = ImageEnhance.Contrast(crisp).enhance(1.04)
crisp = ImageEnhance.Color(crisp).enhance(1.06)
crisp.save('/home/z/my-project/public/aemz-plant.jpg', 'JPEG', quality=86, optimize=True)

# 2) мягкий фон: 1400w + blur (soft-focus, читается как текстура завода)
soft = im.resize((1400, 788), Image.LANCZOS)
soft = soft.filter(ImageFilter.GaussianBlur(radius=3.2))
soft = ImageEnhance.Brightness(soft).enhance(1.06)
soft.save('/home/z/my-project/public/aemz-plant-soft.jpg', 'JPEG', quality=76, optimize=True)

import os
for p in ('/home/z/my-project/public/aemz-plant.jpg', '/home/z/my-project/public/aemz-plant-soft.jpg'):
    print(p, Image.open(p).size, os.path.getsize(p), 'bytes')
