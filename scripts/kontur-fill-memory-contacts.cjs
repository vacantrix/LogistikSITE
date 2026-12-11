// Наполнение «Памяти контактов» (тетради логиста) — сине-циановые точки
// на карте «Распределение и поиск» (города сделок из маршрутов).
// Точечная вставка БЕЗ очистки: таблицы MemoryContact/MemoryDeal пусты.
// bun fill-memory-contacts.cjs
const { Database } = require('bun:sqlite')
const db = new Database('/home/z/my-project/logistiksite/db/custom.db')

const now = Date.now()
const agoMin = (m) => now - m * 60000
const agoDay = (d) => now - d * 86400000
const dateStr = (daysBack) => {
  const dt = new Date(now - daysBack * 86400000)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(dt.getDate())}.${p(dt.getMonth() + 1)}.${dt.getFullYear()}`
}
const cuid = (i) => `mc${String(i).padStart(3, '0')}${String(now % 100000)}x${i}`

// Контакты тетради: перевозчики, грузовладельцы и водители юга России.
// Маршруты сделок — только города из локального справочника карты
// (zone-map-data / points), чтобы каждая сине-циановая точка разрешалась
// в координаты: Абинск, Краснодар, Новороссийск, Тихорецк, Армавир, Ейск,
// Волгодонск, Таганрог, Волгоград, Воронеж, Ставрополь, Пятигорск, Курск…
const CONTACTS = [
  { name: 'Мельник Андрей Витальевич', company: 'ООО «КубаньТрансЛогистик»', kind: 'carrier', phone: '+7 918 341-22-08', email: 'melnik@kubantrans.ru', source: 'ati', atiRef: 'фирма 23118', rating: 5, notes: 'Возит металл аккуратно, всегда с ремнями. Платит без задержек.', deals: [
    { route: 'Абинск → Новороссийск', cargo: 'Прокат листовой в пачках', amount: 31500, status: 'done', days: 12, direction: 'truck' },
    { route: 'Краснодар → Воронеж', cargo: 'Профиль металлический в связках', amount: 68000, status: 'done', days: 34, direction: 'truck' },
    { route: 'Тихорецк → Армавир', cargo: 'Трубы профильные 60×60', amount: 24800, status: 'talks', days: 1, direction: 'load' },
  ]},
  { name: 'Гордеева Людмила Степановна', company: 'ООО «ЕвроМетСервис»', kind: 'shipper', phone: '+7 861 210-55-71', email: 'gordeeva@euromet.ru', source: 'manual', rating: 4, notes: 'Грузовладелец, выгрузка на складе по будням до 17:00.', deals: [
    { route: 'Новороссийск → Краснодар', cargo: 'Метизы в ящиках', amount: 27400, status: 'done', days: 8, direction: 'load' },
    { route: 'Нижний Новгород → Таганрог', cargo: 'Стальной канат в барабанах', amount: 92500, status: 'done', days: 21, direction: 'load' },
  ]},
  { name: 'Шевцов Николай Петрович', company: 'ИП Шевцов (манипулятор)', kind: 'carrier', phone: '+7 960 475-19-03', email: '', source: 'manual', rating: 3, notes: 'Кран-манипулятор 10 т, работает по Краснодару и району.', deals: [
    { route: 'Абинск → Славянск-на-Кубани', cargo: 'Оборудование на паллетах', amount: 18600, status: 'done', days: 5, direction: 'truck' },
    { route: 'Геленджик → Краснодар', cargo: 'Бетонные кольца', amount: 22300, status: 'refuse', days: 16, direction: 'truck' },
  ]},
  { name: 'Абрамян Гарик Ашотович', company: 'ООО «Ростов-Авто»', kind: 'carrier', phone: '+7 928 110-48-52', email: 'abramyan@rostov-auto.ru', source: 'ati', atiRef: 'фирма 40962', rating: 4, notes: 'Бортовые машины под металл, Ставрополь и Ростов.', deals: [
    { route: 'Волгодонск → Ейск', cargo: 'Арматура в связках', amount: 41200, status: 'done', days: 27, direction: 'truck' },
    { route: 'Пятигорск → Краснодар', cargo: 'Трубы ВГП 57 мм', amount: 55900, status: 'done', days: 44, direction: 'truck' },
    { route: 'Волгоград → Абинск', cargo: 'Прокат сортовой', amount: 87400, status: 'talks', days: 2, direction: 'load' },
  ]},
  { name: 'Ткаченко Ольга Ивановна', company: 'ООО «АгроХимЮг»', kind: 'shipper', phone: '+7 861 302-74-90', email: 'tkachenko@agrohimug.ru', source: 'manual', rating: 5, notes: 'Регулярные сыпучие грузы, погрузка с 7:00.', deals: [
    { route: 'Кореновск → Усть-Лабинск', cargo: 'Удобрения в биг-бэгах', amount: 19800, status: 'done', days: 10, direction: 'load' },
    { route: 'Динск → Кропоткин', cargo: 'Зерновые остатки', amount: 14500, status: 'lost', days: 23, direction: 'load' },
  ]},
  { name: 'Юсупов Марат Фаридович', company: 'ООО «Каспий-Трейд»', kind: 'carrier', phone: '+7 963 880-31-17', email: '', source: 'ati', atiRef: 'фирма 55311', rating: 5, notes: 'Рефрижераторы под продуктами, аккуратен со сроками.', deals: [
    { route: 'Санкт-Петербург → Краснодар', cargo: 'Заморозка в паллетах', amount: 124000, status: 'done', days: 18, direction: 'truck' },
    { route: 'Курск → Новороссийск', cargo: 'Консервы в коробах', amount: 67500, status: 'done', days: 31, direction: 'truck' },
  ]},
  { name: 'Белов Сергей Анатольевич', company: 'водитель (свободный)', kind: 'driver', phone: '+7 903 456-77-12', email: '', source: 'manual', rating: 4, notes: 'Свой тягач MAN, ищет обратную загрузку из ЦФО.', deals: [
    { route: 'Домодедово → Тихорецк', cargo: 'Метизы россыпью', amount: 58000, status: 'done', days: 14, direction: 'load' },
  ]},
  { name: 'Ковалёва Ирина Григорьевна', company: 'ООО «БалаковоМетиз»', kind: 'shipper', phone: '+7 845 494-08-22', email: 'kovaleva@balmetiz.ru', source: 'manual', rating: 4, notes: 'Жёсткие окна погрузки, штраф за опоздание.', deals: [
    { route: 'Балаково → Саратов', cargo: 'Крепёж в ящиках', amount: 22700, status: 'done', days: 9, direction: 'load' },
    { route: 'Саратов → Воронеж', cargo: 'Пруток калиброванный', amount: 49600, status: 'done', days: 26, direction: 'load' },
    { route: 'Балаково → Волгоград', cargo: 'Лента стальная в рулонах', amount: 38200, status: 'talks', days: 0, direction: 'load' },
  ]},
  { name: 'Дорошенко Виктор Павлович', company: 'ООО «Кавказ-Логистик»', kind: 'carrier', phone: '+7 918 004-56-38', email: 'doroshenko@kavlog.ru', source: 'ati', atiRef: 'фирма 18744', rating: 2, notes: 'Дважды срывал подачу под погрузку — работаем только по предоплате.', deals: [
    { route: 'Будённовск → Армавир', cargo: 'Сборный груз', amount: 26400, status: 'lost', days: 40, direction: 'truck' },
  ]},
  { name: 'Ларионова Анна Юрьевна', company: 'ООО «ТверьПолимер»', kind: 'shipper', phone: '+7 482 265-11-04', email: 'larionova@tverpolymer.ru', source: 'manual', rating: 3, notes: 'Тара и упаковка, считают каждую копейку.', deals: [
    { route: 'Тверь → Рязань', cargo: 'Плёнка стрейч в рулонах', amount: 31900, status: 'done', days: 37, direction: 'load' },
    { route: 'Тверь → Брянск', cargo: 'Скотч упаковочный', amount: 17300, status: 'refuse', days: 52, direction: 'load' },
  ]},
  { name: 'Оганесян Арам Викторович', company: 'ООО «Юг-СпецПеревозки»', kind: 'carrier', phone: '+7 928 220-90-45', email: '', source: 'ati', atiRef: 'фирма 61027', rating: 5, notes: 'Трал 40 т, негабарит — только он берёт без сюрпризов.', deals: [
    { route: 'Волгоград → Астрахань', cargo: 'Экскаватор на трале', amount: 158000, status: 'done', days: 7, direction: 'truck' },
    { route: 'Челябинск → Краснодар', cargo: 'Станок ЧПУ на трале', amount: 295000, status: 'done', days: 29, direction: 'truck' },
  ]},
  { name: 'Прохорова Вера Ивановна', company: 'ООО «ПодольскМаш»', kind: 'shipper', phone: '+7 496 750-32-18', email: 'prokhorova@podmash.ru', source: 'manual', rating: 4, notes: 'Выгрузка строго днём, нужна гидроборт-платформа.', deals: [
    { route: 'Подольск → Екатеринбург', cargo: 'Станки в деревянных обрешётках', amount: 187400, status: 'done', days: 48, direction: 'load' },
    { route: 'Подольск → Домодедово', cargo: 'Запчасти к линиям', amount: 15400, status: 'done', days: 3, direction: 'load' },
  ]},
]

let contacts = 0, deals = 0
const insC = db.prepare(`INSERT INTO MemoryContact
  (id, name, company, kind, phone, email, source, atiRef, atiFirmId, recordFormat, rating, notes, createdAt, updatedAt)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
const insD = db.prepare(`INSERT INTO MemoryDeal
  (id, contactId, direction, route, cargo, amount, status, dealDate, notes, createdAt, updatedAt)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`)

for (let i = 0; i < CONTACTS.length; i++) {
  const c = CONTACTS[i]
  const exists = db.query('SELECT id FROM MemoryContact WHERE name = ?').get(c.name)
  if (exists) { console.log('пропуск (есть):', c.name); continue }
  const cid = cuid(i + 1)
  insC.run(cid, c.name, c.company, c.kind, c.phone, c.email, c.source, c.atiRef || null, null, 'card', c.rating, c.notes, agoDay(55), agoDay(c.deals[0]?.days || 1))
  contacts++
  for (let j = 0; j < c.deals.length; j++) {
    const d = c.deals[j]
    insD.run(cuid(100 + contacts * 10 + j), cid, d.direction || 'load', d.route, d.cargo,
      d.amount, d.status, dateStr(d.days), '', agoDay(d.days), agoDay(d.days))
    deals++
  }
}
console.log(`вставлено: контактов ${contacts}, сделок ${deals}`)
console.log('итого в БД:', db.query('SELECT COUNT(*) c FROM MemoryContact').get().c, 'контактов,',
  db.query('SELECT COUNT(*) c FROM MemoryDeal').get().c, 'сделок')
