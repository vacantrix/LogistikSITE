/**
 * Демо-поля транспортной накладной для заказов собственного парка.
 *
 * ЕДИНЫЙ ИСТОЧНИК для сида (src/lib/kontur/seed.ts, scripts/seed-demo.ts) и
 * бэкфилла живой базы (scripts/backfill-order-tn.ts): одна и та же карточка
 * «полной информации» на любом стенде.
 *
 * Все значения — демо-фикстуры (как и сами фирмы в сидах): вес/объём/окна,
 * грузополучатель = покупатель продукции АЭМЗ на выгрузке (завод отгружает
 * готовую продукцию заказчику), комментарий водителю — типовые указания
 * по заезду и приёмке. Чего в карте нет — остаётся NULL, карточка покажет «—».
 */

export type OrderTnDemo = {
  truckType?: string
  weightT?: number
  volumeM3?: number
  packages?: string
  loadWindow?: string
  unloadWindow?: string
  purpose?: string
  driverComment?: string
  consignorPhone?: string
  consigneeName?: string
  consigneeContact?: string
  consigneePhone?: string
  consigneeEmail?: string
}

/** телефон приёмки на выгрузке — по стилю сида, синтетический */
const phone = (code: string, n: string) => `+7 (${code}) ${n}`

export const ORDER_TN_DEMO: Record<string, OrderTnDemo> = {
  'ЗК-2101': {
    truckType: 'Тент', weightT: 24, volumeM3: 62, packages: 'связки по 2 т',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Погрузка со склада №3 (заезд со стороны ж/д ветки). В Краснодаре — терминал «Кубань Металлобаза», спросить на КПП склад приёмки.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Кубань Металлобаза»', consigneeContact: 'Приёмка, склад №1',
    consigneePhone: phone('861', '274-82-10'), consigneeEmail: 'sklad@kuban-metall.demo',
  },
  'ЗК-2102': {
    truckType: 'Тент', weightT: 22, volumeM3: 58, packages: 'мотки на поддонах',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–17:00', purpose: 'commercial',
    driverComment: 'Влагочувствительный груз — тент не рвать, крайние мотки крепить ремнями. Выгрузка в порту, пропуск оформлен на тягач.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ЕвроМетСервис»', consigneeContact: 'Кладовщик Никитин А. В.',
    consigneePhone: phone('861', '261-04-77'), consigneeEmail: 'office@euromet.demo',
  },
  'ЗК-2103': {
    truckType: 'Тент', weightT: 25, volumeM3: 60, packages: 'бухты, 30 шт.',
    loadWindow: '08:00–11:00', unloadWindow: '08:00–16:00', purpose: 'commercial',
    driverComment: 'Погрузка после 9:00 — очередь на весовой. В Кропоткине заезд со двора, навесу не оставлять.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'АО «Кропоткинский Элеватор»', consigneeContact: 'Зав. складом',
    consigneePhone: phone('861', '238-15-90'), consigneeEmail: 'sklad@krop-elevator.demo',
  },
  'ЗК-2104': {
    truckType: 'Борт', weightT: 23, volumeM3: 46, packages: 'пачки, стропы',
    loadWindow: '09:00–13:00', unloadWindow: '08:30–17:30', purpose: 'commercial',
    driverComment: 'Уголок грузим пачками на борт — коники застегнуть, верхний ряд увязать. Разгрузка краном на площадке заказчика.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «АрмавирСтройДеталь»', consigneeContact: 'Мастер площадки',
    consigneePhone: phone('861', '237-44-16'), consigneeEmail: 'sklad@asdetail.demo',
  },
  'ЗК-2105': {
    truckType: 'Борт', weightT: 24, volumeM3: 48, packages: 'пачки, 12 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–16:00', purpose: 'commercial',
    driverComment: 'Швеллер 18П — только борт, тент не пойдёт. В Ейске выгрузка на причале, работа в две смены.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ЕйскПортТрейд»', consigneeContact: 'Приёмщик, причал №2',
    consigneePhone: phone('861', '235-90-31'), consigneeEmail: 'port@eysk-port.demo',
  },
  'ЗК-2106': {
    truckType: 'Борт', weightT: 20.1, volumeM3: 44, packages: 'пачки, 8 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Профтруба — борт с наращенными бортами, каждый ярус крепить. В Геленджике узкий заезд, разворот перед площадкой.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ГеленджикСтройИнвест»', consigneeContact: 'Прораб Ковтун С.',
    consigneePhone: phone('861', '240-77-52'), consigneeEmail: 'info@gsi.demo',
  },
  'ЗК-2107': {
    truckType: 'Тент', weightT: 19.4, volumeM3: 52, packages: 'прутки в связках',
    loadWindow: '08:00–12:00', unloadWindow: '08:30–17:00', purpose: 'commercial',
    driverComment: 'Круг 14 — верхняя погрузка, борта проверить. На выгрузке весы поверенные, взвешивание с тарой по правилам заказчика.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ТихорецкМаш»', consigneeContact: 'ОТК, корпус Б',
    consigneePhone: phone('861', '226-13-08'), consigneeEmail: 'otk@tmash.demo',
  },
  'ЗК-2108': {
    truckType: 'Борт', weightT: 4.6, volumeM3: 18, packages: 'полосы в пачках',
    loadWindow: '13:00–16:00', unloadWindow: '09:00–15:00', purpose: 'commercial',
    driverComment: 'Догруз по точке Тихорецк — забрать с площадки «ТихорецкМаш» после выгрузки основного груза. Полоса лёгкая, крепление через каждый метр.',
    consignorPhone: phone('861', '226-13-08'),
    consigneeName: 'ООО «Усть-Лабинск Агро»', consigneeContact: 'Складчик Дёмин Р.',
    consigneePhone: phone('861', '236-28-45'), consigneeEmail: 'sklad@ulagro.demo',
  },
  'ЗК-2109': {
    truckType: 'Тент', weightT: 21, volumeM3: 56, packages: 'листы в пачках',
    loadWindow: '08:00–11:00', unloadWindow: '08:00–17:00', purpose: 'commercial',
    driverComment: 'Лист г/к — низкая посадка, на нижней раме не возить. После выгрузки в Лабинске ждать подтверждения обратки от логиста.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ЛабинскМеталл»', consigneeContact: 'Приёмка, ангар',
    consigneePhone: phone('861', '261-93-24'), consigneeEmail: 'priemka@labmet.demo',
  },
  'ЗК-2110': {
    truckType: 'Борт', weightT: 22, volumeM3: 50, packages: 'пачки, 10 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–17:00', purpose: 'commercial',
    driverComment: 'Балка 20Б1 — длинномер, вылет за габарит проверить по маркировке. В Кореновске выгрузка козловым краном.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «КореновскЗерно»', consigneeContact: 'Склад №2',
    consigneePhone: phone('861', '244-61-19'), consigneeEmail: 'sklad2@koren-zerno.demo',
  },
  'ЗК-2111': {
    truckType: 'Тент', weightT: 18, volumeM3: 74, packages: 'карты-паллеты',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Сетка в картах — не нагружать выше конников. Приёмка в Славянске по количеству карт, пересчёт при водителе.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «СлавянскМетиз»', consigneeContact: 'Старший смены',
    consigneePhone: phone('861', '246-35-77'), consigneeEmail: 'smena@slavyansk-metiz.demo',
  },
  'ЗК-2112': {
    truckType: 'Тент', weightT: 16.5, volumeM3: 86, packages: 'пачки на ложементах',
    loadWindow: '09:00–13:00', unloadWindow: '08:00–16:00', purpose: 'commercial',
    driverComment: 'Профнастил — ложементы не смещать, верхний пачки стропить мягкими чалками. В Анапе выгрузка на двух машинах по очереди.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'АО «АнапаСтройКомплект»', consigneeContact: 'Склад, въезд №3',
    consigneePhone: phone('861', '233-52-88'), consigneeEmail: 'sklad@ask.demo',
  },
  'ЗК-2113': {
    truckType: 'Тент', weightT: 25, volumeM3: 64, packages: 'связки по 2,5 т',
    loadWindow: '08:00–10:00', unloadWindow: '09:00–19:00', purpose: 'commercial',
    driverComment: 'Сочи — серпантин, скорость по регламенту, тент на верхних вязках ослабить нельзя. Пропуск в центр оформляет заказчик.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Сочинские Металлы»', consigneeContact: 'Логист площадки',
    consigneePhone: phone('862', '266-11-45'), consigneeEmail: 'logist@sochimet.demo',
  },
  'ЗК-2114': {
    truckType: 'Борт', weightT: 19, volumeM3: 40, packages: 'пачки, 9 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '08:00–17:00', purpose: 'commercial',
    driverComment: 'Уголок 50 — лёгкий, не перегружать заднюю ось. Крымск, выгрузка боковая автопогрузчиком.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «КрымскАгроМаш»', consigneeContact: 'Приёмщик, цех №1',
    consigneePhone: phone('861', '238-70-12'), consigneeEmail: 'ceh1@krym-agro.demo',
  },
  'ЗК-2115': {
    truckType: 'Тент', weightT: 12, volumeM3: 38, packages: 'связки, 14 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–16:00', purpose: 'commercial',
    driverComment: 'Профтруба 60×60 — половинный груз, крепить через каждые 2 метра. После Динской машина свободна: ждать обратку, не уезжать с базы заказчика.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Динская Птицефабрика»', consigneeContact: 'Завхоз Пелипенко И.',
    consigneePhone: phone('861', '262-08-53'), consigneeEmail: 'hoz@dinsk-ptica.demo',
  },
  'ЗК-2116': {
    truckType: 'Борт', weightT: 18, volumeM3: 42, packages: 'пачки, 7 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '08:00–15:00', purpose: 'commercial',
    driverComment: 'Швеллер — борт, увязка «в замок». После выгрузки в Горячем Ключе возврат порожняком на базу, топливо по карте на АЗС у развязки.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Горячий Ключ Строй»', consigneeContact: 'Мастер СМО',
    consigneePhone: phone('861', '259-14-66'), consigneeEmail: 'smo@gk-stroy.demo',
  },
  'ЗК-2117': {
    truckType: 'Тент', weightT: 25, volumeM3: 66, packages: 'связки по 2 т',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Тула — длинное плечо, режим труда/отдыха по тахографу, ночная стоянка на базе М-4 (267 км). Пропуск на территорию заказчика — у охраны, назвать номер заказа.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Тульский Металлобаза»', consigneeContact: 'Приёмка, склад №4',
    consigneePhone: phone('487', '245-19-03'), consigneeEmail: 'sklad4@tula-metall.demo',
  },
  'ЗК-2118': {
    truckType: 'Тент', weightT: 23, volumeM3: 60, packages: 'пачки, 11 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–17:00', purpose: 'commercial',
    driverComment: 'Липецк — ночная езда по М-4/Дон, стоянка каждые 4 часа по плану. Полоса в пачках — верхний ряд увязать крестом.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «ЛипецкСтальТорг»', consigneeContact: 'Зав. складом Рябинин К.',
    consigneePhone: phone('474', '235-42-18'), consigneeEmail: 'sklad@lip-stal.demo',
  },
  // —— «Добавить заявку» → собственный транспорт (мастер, демо-прогон) ——
  'INTAKE-001': {
    truckType: 'Тент', weightT: 24, volumeM3: 62, packages: 'связки по 2 т',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Арматура на РЦ Краснодар: заезд по пропуску тягача, выгрузка на пандусе №2, паллеты не нужны — кран заказчика.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Краснодар РЦ Металл»', consigneeContact: 'Нач. склада Гуляев Д.',
    consigneePhone: phone('861', '210-55-31'), consigneeEmail: 'rc@krd-metall.demo',
  },
  'INTAKE-002': {
    truckType: 'Тент', weightT: 26, volumeM3: 68, packages: 'бухты, 24 шт.',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–17:00', purpose: 'commercial',
    driverComment: 'Катанка 6,5 — бухты рядами, прокладки между ярусами. Славянск-на-Кубани, терминал: подъезд с ул. Портовой.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Славянск Терминал»', consigneeContact: 'Диспетчер терминала',
    consigneePhone: phone('861', '246-92-14'), consigneeEmail: 'info@sl-term.demo',
  },
  'INTAKE-003': {
    truckType: 'Тент', weightT: 28, volumeM3: 72, packages: 'связки по 2,5 т',
    loadWindow: '08:00–11:00', unloadWindow: '08:00–17:00', purpose: 'commercial',
    driverComment: 'Пруток 12 — Воронеж, северная площадка: ночная доставка, охрана впускает по звонку логиста. Крепление ремнями через каждый ряд.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Металлсервис Воронеж»', consigneeContact: 'Склад, ворота 5',
    consigneePhone: phone('473', '220-37-86'), consigneeEmail: 'sklad@metallserv-vrn.demo',
  },
  'INTAKE-004': {
    truckType: 'Тент', weightT: 24, volumeM3: 58, packages: 'связки по 2 т',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Арматура А400 — Ростов, складская зона ЗЖБИ: выгрузка козловым краном, стропы заказчика. Возврат — по указанию логиста.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Кубань-Опора Ростов»', consigneeContact: 'Мастер склада',
    consigneePhone: phone('863', '218-64-09'), consigneeEmail: 'sklad@kuban-opora.demo',
  },
  'INTAKE-005': {
    truckType: 'Борт', weightT: 24, volumeM3: 52, packages: 'брикеты на поддонах',
    loadWindow: '08:00–12:00', unloadWindow: '08:00–16:00', purpose: 'commercial',
    driverComment: 'Металлолом брикетами — борт, паллеты вернуть (возвратная тара). Новороссийск, терминал: ветер на причале, борта фиксировать.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'ООО «Новоросметалл Терминал»', consigneeContact: 'Весовая, буфет 2 этаж',
    consigneePhone: phone('861', '273-90-25'), consigneeEmail: 'ves@nrmetall.demo',
  },
  'INTAKE-006': {
    truckType: 'Тент', weightT: 24, volumeM3: 62, packages: 'связки по 2 т',
    loadWindow: '08:00–12:00', unloadWindow: '09:00–18:00', purpose: 'commercial',
    driverComment: 'Катанка 8 — Таганрог, порт: пограничный контроль на въезде, документы (ТН, паспорт) держать под рукой. Мост через Дон — ограничение по высоте 4,1 м.',
    consignorPhone: phone('861', '255-11-40'),
    consigneeName: 'АО «Тагмет-Трейд Порт»', consigneeContact: 'Приёмщик, причал 7',
    consigneePhone: phone('863', '244-12-77'), consigneeEmail: 'port7@tagmet-treid.demo',
  },
}
