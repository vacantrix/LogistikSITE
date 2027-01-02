-- Демо-связка «Контакт организации» (директива пользователя): в тетрадь
-- добавляются организации, СОВПАДАЮЩИЕ с грузовладельцами демо-заявок
-- ATI.SU — на карточках заявок («Биржа» и карта) появляется служебная
-- подсказка: работали ранее, внутренний рейтинг/отзывы, 3 последние заказа.
INSERT OR IGNORE INTO MemoryContact (id, name, company, kind, phone, email, source, atiRef, atiFirmId, recordFormat, rating, notes, createdAt, updatedAt) VALUES
('mcvTG001demo0000000001', 'Полянский Артём Игоревич', 'ООО «ВоронежТрансГрупп»', 'shipper', '+7 917 555-28-14', 'polyanskiy@vtg.ru', 'manual', NULL, NULL, 'card', 5, 'Работаем с 2023 года: ставки без торга, окна погрузки соблюдают, документы в порядке.', datetime('now','-40 day'), datetime('now','-3 day')),
('mcYuTS002demo0000000002', 'Гончаров Руслан Ильич', 'ООО «ЮгТоргСервис»', 'shipper', '+7 861 555-19-08', 'goncharov@yugtorg.ru', 'manual', NULL, NULL, 'card', 4, 'Обратки из Геленджика закрывают стабильно. Раз попросили перенос окна — предупредили заранее.', datetime('now','-30 day'), datetime('now','-2 day')),
('mcFomI003demo00000000003', 'Фомичев Аркадий Андреевич', 'ИП Фомичев А.А.', 'carrier', '+7 918 555-64-31', '', 'manual', NULL, NULL, 'card', 3, 'Своя газель + прицеп. Аккуратен, но просит предоплату 50% — подходим по обраткам.', datetime('now','-25 day'), datetime('now','-5 day')),
('mcStaL004demo00000000004', 'Кириченко Надежда Петровна', 'ООО «СтавропольЛогистика»', 'shipper', '+7 962 555-71-93', 'kirichenko@stavlog.ru', 'manual', NULL, NULL, 'card', 4, 'Металл со Ставрополя: погрузка с 7:00, ремни обязательны. Документы через ЭДО.', datetime('now','-60 day'), datetime('now','-8 day'));

INSERT OR IGNORE INTO MemoryDeal (id, contactId, direction, route, cargo, amount, status, dealDate, notes, createdAt, updatedAt) VALUES
('mdVTG001', 'mcvTG001demo0000000001', 'load', 'Воронеж → Абинск', 'Прокат листовой в пачках', 41200, 'done', '12.10.2026', 'Первый рейс по этой связке', datetime('now','-62 day'), datetime('now','-62 day')),
('mdVTG002', 'mcvTG001demo0000000001', 'load', 'Воронеж → Абинск', 'Прокат листовой в пачках', 43800, 'done', '03.11.2026', 'Повтор — без замечаний', datetime('now','-40 day'), datetime('now','-40 day')),
('mdVTG003', 'mcvTG001demo0000000001', 'load', 'Липецк → Абинск', 'Метизы в коробах', 39500, 'lost', '21.11.2026', 'Не вышло: машина сломалась, везли сами', datetime('now','-22 day'), datetime('now','-22 day')),
('mdYUG001', 'mcYuTS002demo0000000002', 'load', 'Геленджик → Краснодар', 'Оборудование в ящиках', 14500, 'done', '05.12.2026', 'Обратка после выгрузки в Геленджике', datetime('now','-8 day'), datetime('now','-8 day')),
('mdYUG002', 'mcYuTS002demo0000000002', 'load', 'Геленджик → Новороссийск', 'Бытовая техника в коробах', 5600, 'talks', '16.12.2026', 'Обсуждаем окно на причале', datetime('now','-2 day'), datetime('now','-1 day')),
('mdFOM001', 'mcFomI003demo00000000003', 'truck', 'Абинск → Ростов-на-Дону', '(искали машину под 6 т)', 19000, 'done', '18.11.2026', 'Своя газель, довёз без замечаний', datetime('now','-25 day'), datetime('now','-25 day')),
('mdFOM002', 'mcFomI003demo00000000003', 'load', 'Абинск → Крымск', 'Арматура в связках', 8200, 'refuse', '29.11.2026', 'Отказ: нашли дешевле на 1000 ₽', datetime('now','-14 day'), datetime('now','-14 day')),
('mdSTA001', 'mcStaL004demo00000000004', 'load', 'Ставрополь → Абинск', 'Профиль металлический в связках', 22600, 'done', '24.11.2026', 'Регулярная связка, документы ЭДО', datetime('now','-19 day'), datetime('now','-19 day'));
