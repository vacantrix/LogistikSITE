/**
 * Seed: компактные демо-данные платформы «Привлечённый транспорт» (АЭМЗ).
 * Запуск: bun prisma/seed.ts  (или bun run db:seed)
 *
 * Наполнение небольшое, но покрывает все стадии контура: черновик, площадка
 * (закрываются скоро / без ставок), победитель, сверка у логиста, доработка у
 * агента, подтверждённый и закрытый рейсы. Учётные записи (Task 113) — те же,
 * пароль из SEED_PASSWORD (.env), иначе случайный (печатается один раз).
 */
import { scryptSync, randomBytes } from 'crypto'
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

// ---------- helpers ----------
function docSvg(title: string, lines: string[], accent: string): string {
  const rows = lines
    .map((l, i) => `<text x="40" y="${150 + i * 44}" font-family="Arial" font-size="24" fill="#1f2937">${l}</text>`)
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">
  <rect width="640" height="420" rx="14" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
  <rect x="0" y="0" width="640" height="64" rx="14" fill="${accent}"/>
  <text x="40" y="42" font-family="Arial" font-size="24" font-weight="bold" fill="#ffffff">${title}</text>
  <rect x="40" y="90" width="170" height="200" fill="#e2e8f0" stroke="#94a3b8"/>
  <text x="70" y="200" font-family="Arial" font-size="18" fill="#64748b">ФОТО</text>
  ${rows}
</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000)
const inHours = (h: number) => new Date(Date.now() + h * 3600_000)

/** Дата через N дней (или N дней назад, если N < 0) — для сроков документов */
const dateInDays = (d: number): string => {
  const dt = new Date(Date.now() + d * 86_400_000)
  return `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.${dt.getFullYear()}`
}

async function main() {
  // порядок важен: сначала дочерние таблицы заявок (FK), затем сами заявки.
  // Полная очистка наполнения платформы: заявки, документы, уведомления,
  // обращения, память контактов, ИИ-чаты, фото справочника и журнал платформы.
  await db.aiChatMessage.deleteMany()
  await db.aiChatSession.deleteMany()
  await db.aiLog.deleteMany()
  await db.aiFavoriteMessage.deleteMany()
  await db.aiFavorite.deleteMany()
  await db.aiListItem.deleteMany()
  await db.aiSavedMessage.deleteMany()
  await db.aiRight.deleteMany()
  await db.ticketAttachment.deleteMany()
  await db.ticketMessage.deleteMany()
  await db.ticket.deleteMany()
  await db.memoryDeal.deleteMany()
  await db.memoryContact.deleteMany()
  await db.notification.deleteMany()
  await db.event.deleteMany()
  await db.document.deleteMany()
  await db.bid.deleteMany()
  await db.requestFile.deleteMany()
  await db.edoDocument.deleteMany()
  await db.request.deleteMany()
  await db.cargoType.deleteMany()
  await db.driver.deleteMany()
  await db.truck.deleteMany()
  await db.trailer.deleteMany()
  await db.directoryPhoto.deleteMany()
  await db.driverVerification.deleteMany()
  await db.platformLog.deleteMany()
  await db.carrier.deleteMany()
  await db.setting.deleteMany()

  await db.setting.create({
    data: {
      id: 'main',
      confReupload: 0.6,
      confAuto: 0.95,
      minQuality: 60,
      rules: JSON.stringify({
        passport: 'Серия — 4 цифры, номер — 6 цифр; дата выдачи позже даты рождения; серия и номер читаются с полей страницы, две копии должны совпасть',
        plate: 'Буква, 3 цифры, 2 буквы, регион 2–3 цифры; только буквы А В Е К М Н О Р С Т У Х',
        vin: '17 символов, без букв I, O, Q',
        fio: 'Совпадают с заявкой; е/ё, регистр и пробелы — не ошибка',
        stsOwner: 'Собственник по СТС может отличаться от водителя — это не ошибка',
      }),
    },
  })

  // ---------- Перевозчики ----------
  const carrierA = await db.carrier.create({
    data: {
      name: 'ООО «КубаньТрансЛогистик»', inn: '2310055021', contractNo: '31-КТЛ', contractDate: '09.01.2026',
      drivers: {
        create: [
          { fullName: 'Пахомов Игорь Витальевич', birthDate: '04.02.1987', passport: '23 17 201454', createdAt: hoursAgo(24 * 14) },
          { fullName: 'Рябцев Михаил Андреевич', birthDate: '19.11.1992', passport: '23 18 312566', createdAt: hoursAgo(24 * 9) },
          { fullName: 'Гладких Валерий Романович', birthDate: '07.06.1984', passport: '23 19 423677', createdAt: hoursAgo(24 * 5) },
        ],
      },
      trucks: {
        create: [
          { brand: 'КАМАЗ 5490 НЕО', plate: 'УТ 52714 23', vin: 'XTC4R5E02H2074210', sts: '23 51 301247', techTill: dateInDays(-6), owner: 'ООО «КубаньТрансЛогистик»', createdAt: hoursAgo(24 * 14) },
          { brand: 'MAN TGX 18.440', plate: 'УТ 64802 23', vin: 'WMA06XXH4CP056712', sts: '23 52 412358', techTill: dateInDays(24), owner: 'ООО «КубаньТрансЛогистик»', createdAt: hoursAgo(24 * 8) },
        ],
      },
      trailers: {
        create: [
          { plate: 'МВ 21154 23', sts: '23 53 523469', type: 'Полуприцеп тент', techTill: dateInDays(51), createdAt: hoursAgo(24 * 14) },
          { plate: 'МВ 62297 23', sts: '23 54 634570', type: 'Полуприцеп реф', techTill: dateInDays(12), createdAt: hoursAgo(24 * 7) },
        ],
      },
    },
  })

  const carrierB = await db.carrier.create({
    data: {
      name: 'ООО «ЮгАвтоПеревозки»', inn: '2310055032', contractNo: '34-ЮАП', contractDate: '27.01.2026',
      drivers: {
        create: [
          { fullName: 'Терёхин Денис Валерьевич', birthDate: '13.03.1989', passport: '23 20 534781', createdAt: hoursAgo(24 * 11) },
          { fullName: 'Луговой Степан Григорьевич', birthDate: '28.08.1994', passport: '23 21 645892', createdAt: hoursAgo(24 * 4) },
        ],
      },
      trucks: {
        create: [
          { brand: 'Volvo FH 460', plate: 'ЕК 39165 23', vin: 'YV2RT40A9FA445672', sts: '23 55 745691', techTill: dateInDays(88), owner: 'ООО «ЮгАвтоПеревозки»', createdAt: hoursAgo(24 * 11) },
        ],
      },
      trailers: { create: [{ plate: 'АК 15682 23', sts: '23 56 856702', type: 'Полуприцеп борт', techTill: dateInDays(33), createdAt: hoursAgo(24 * 6) }] },
    },
  })

  const carrierV = await db.carrier.create({
    // демо-экспедитор: рейсы получают поручение экспедитору вместо заказ-заявки
    data: {
      name: 'ООО «Экспедитор-Юг»', role: 'FORWARDER', inn: '2310055043', contractNo: '37-ЭЮ', contractDate: '05.02.2026',
      drivers: {
        create: [
          { fullName: 'Шевцов Николай Иванович', birthDate: '21.05.1986', passport: '23 22 756913', createdAt: hoursAgo(24 * 10) },
          { fullName: 'Примак Ольга Сергеевна', birthDate: '16.10.1990', passport: '23 23 867024', createdAt: hoursAgo(24 * 3) },
        ],
      },
      trucks: {
        create: [{ brand: 'Scania R450', plate: 'ОР 41293 23', vin: 'YS2R4X2000557831', sts: '23 57 967813', techTill: dateInDays(160), owner: 'ООО «Экспедитор-Юг»', createdAt: hoursAgo(24 * 10) }],
      },
      trailers: { create: [{ plate: 'АЕ 70831 23', sts: '23 58 178924', type: 'Полуприцеп контейнеровоз', techTill: dateInDays(105), createdAt: hoursAgo(24 * 5) }] },
    },
  })

  const carrierG = await db.carrier.create({
    data: {
      name: 'ИП Фомин Аркадий Германович', inn: '2310055054', contractNo: '40-АФ', contractDate: '18.02.2026',
      drivers: {
        create: [
          { fullName: 'Фомин Аркадий Германович', birthDate: '02.12.1979', passport: '23 24 989035', createdAt: hoursAgo(24 * 6) },
        ],
      },
      trucks: {
        create: [{ brand: 'МАЗ 5440', plate: 'ВМ 51937 23', vin: 'Y3M5440Z1H1088902', sts: '23 59 289146', techTill: dateInDays(220), owner: 'ИП Фомин А.Г.', createdAt: hoursAgo(24 * 6) }],
      },
      trailers: { create: [{ plate: 'АТ 54206 23', sts: '23 60 390257', type: 'Полуприцеп тент', techTill: dateInDays(75), createdAt: hoursAgo(24 * 2) }] },
    },
  })

  // ——— Пользователи платформы (вход по логину, /api/auth/*) ———
  // Демо-контур: пароль один, логины разные. Пароль — из SEED_PASSWORD, иначе случайный
  // (печатается один раз в консоль). Учётки перевозчиков связаны со своими компаниями.
  // Task 113 — персонажи платформы: у каждой учётки есть ФИО, должность и организация —
  // они показываются в плашке аккаунта вместо логина и подписи роли.
  const FIO = {
    admin: 'Громова Елена Викторовна',
    logist1: 'Соколов Дмитрий Алексеевич',
    logist2: 'Морозова Анна Сергеевна',
    carrierA: 'Ковалёв Игорь Петрович',
    carrierB: 'Богданов Сергей Михайлович',
    carrierV: 'Литвинов Артём Владимирович',
    carrierG: 'Ткачёв Николай Андреевич',
  }
  const AEMZ = 'ООО «АЭМЗ»'
  const hashPassword = (password: string): string => {
    const salt = randomBytes(16).toString('hex')
    return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
  }
  const userAccounts = [
    { login: 'admin', name: FIO.admin, role: 'admin', carrierId: null as string | null },
    { login: 'logist1', name: FIO.logist1, role: 'logist', carrierId: null as string | null },
    { login: 'logist2', name: FIO.logist2, role: 'logist', carrierId: null as string | null },
    { login: 'carrier-a', name: FIO.carrierA, role: 'carrier', carrierId: carrierA.id },
    { login: 'carrier-b', name: FIO.carrierB, role: 'carrier', carrierId: carrierB.id },
    { login: 'carrier-v', name: FIO.carrierV, role: 'carrier', carrierId: carrierV.id },
    { login: 'carrier-g', name: FIO.carrierG, role: 'carrier', carrierId: carrierG.id },
  ]
  const seedPassword = process.env.SEED_PASSWORD || randomBytes(9).toString('base64url')
  if (!process.env.SEED_PASSWORD) console.log(`Пароль демо-пользователей (сохраните): ${seedPassword}`)
  for (const u of userAccounts) {
    const existing = await db.user.upsert({
      where: { login: u.login },
      update: { name: u.name, role: u.role, carrierId: u.carrierId, passwordHash: hashPassword(seedPassword) },
      create: { ...u, passwordHash: hashPassword(seedPassword) },
    })
    // проформа (плашка аккаунта): ФИО, должность, организация, контакты (Task 113)
    const profileData = ({
      admin: { fullName: FIO.admin, position: 'Администратор платформы', phone: '+7 (86131) 5-02-01', email: 'e.gromova@aemz.ru', companyName: AEMZ },
      logist1: { fullName: FIO.logist1, position: 'Ведущий специалист по логистике', phone: '+7 (86131) 5-03-12', email: 'd.sokolov@aemz.ru', companyName: AEMZ },
      logist2: { fullName: FIO.logist2, position: 'Специалист по логистике', phone: '+7 (86131) 5-03-15', email: 'a.morozova@aemz.ru', companyName: AEMZ },
      'carrier-a': { fullName: FIO.carrierA, position: 'Руководитель отдела перевозок', phone: '+7 (918) 402-11-05', email: 'kovalev@kubantrans.ru', companyName: carrierA.name, inn: carrierA.inn },
      'carrier-b': { fullName: FIO.carrierB, position: 'Директор', phone: '+7 (903) 411-22-18', email: 'bogdanov@ugavto.ru', companyName: carrierB.name, inn: carrierB.inn },
      'carrier-v': { fullName: FIO.carrierV, position: 'Руководитель экспедиции', phone: '+7 (495) 621-33-90', email: 'litvinov@expeditor-ug.ru', companyName: carrierV.name, inn: carrierV.inn },
      'carrier-g': { fullName: FIO.carrierG, position: 'Директор по логистике', phone: '+7 (863) 250-44-27', email: 'tkachev@fomin-ag.ru', companyName: carrierG.name, inn: carrierG.inn },
    } as Record<string, { fullName: string; position: string; phone: string; email: string; companyName: string; inn?: string }>)[u.login]
    if (!profileData) continue
    const profileUpsert = {
      fullName: profileData.fullName, position: profileData.position, phone: profileData.phone,
      email: profileData.email, companyName: profileData.companyName,
      ...(profileData.inn ? { inn: profileData.inn } : {}),
    }

    await db.profile.upsert({
      where: { userId: existing.id },
      update: profileUpsert,
      create: { userId: existing.id, ...profileUpsert },
    })
  }

  // ——— Персональные права (Task 113) ———
  // logist1 — ведущий специалист: работает по роли логиста (почти все права платформы).
  // logist2 — линейный сотрудник: урезанный набор — готовит заявки и документы,
  // но без операционных решений: публикации, удалений, продлений и повышений ставок,
  // прямых предложений, решений сверки, ЭДО, рассылки агентам, закрытия рейсов и отчётов.
  const logist1User = await db.user.findUnique({ where: { login: 'logist1' } })
  const logist2User = await db.user.findUnique({ where: { login: 'logist2' } })
  if (logist1User) {
    await db.user.update({ where: { id: logist1User.id }, data: { permOverrides: null, profileEditOwn: null } })
  }
  if (logist2User) {
    await db.user.update({
      where: { id: logist2User.id },
      data: {
        permOverrides: JSON.stringify({
          'request:publish': 'deny',
          'request:delete': 'deny',
          'request:extend': 'deny',
          'request:raise': 'deny',
          'request:offer': 'deny',
          'verify:decide': 'deny',
          'edo:sync': 'deny',
          'edo:sign': 'deny',
          'edo:send': 'deny',
          'notify:agent': 'deny',
          'trip:close': 'deny',
          'reports:view': 'deny',
        } satisfies Record<string, 'allow' | 'deny'>),
      },
    })
  }

  // ---------- Справочник грузов: единые имена, группы, рекомендуемый ТС ----------
  // Эталонный пул задан номенклатурой АЭМЗ (список пользователя):
  // готовая продукция — проволока, арматура, катанка, моток, пруток,
  // плюс автоуслуги для собственных подразделений и перевозка металлолома.
  // Каждый груз из справочника используется минимум в одной заявке — экраны логиста
  // и перевозчика всегда показывают один и тот же пул.
  const cargoWire = await db.cargoType.create({ data: { name: 'Перевозка готовой продукции - проволока', category: 'Готовая продукция', truckType: 'Тент' } })
  const cargoRebar = await db.cargoType.create({ data: { name: 'Перевозка готовой продукции - арматура', category: 'Готовая продукция', truckType: 'Борт' } })
  const cargoWireRod = await db.cargoType.create({ data: { name: 'Перевозка готовой продукции - катанка', category: 'Готовая продукция', truckType: 'Борт' } })
  const cargoCoil = await db.cargoType.create({ data: { name: 'Перевозка готовой продукции - моток', category: 'Готовая продукция', truckType: 'Борт' } })
  const cargoBar = await db.cargoType.create({ data: { name: 'Перевозка готовой продукции - пруток', category: 'Готовая продукция', truckType: 'Борт' } })
  const cargoAuto = await db.cargoType.create({ data: { name: 'Автоуслуги для собственных подразделений', category: 'Услуги', truckType: 'Тент' } })
  const cargoScrap = await db.cargoType.create({ data: { name: 'Перевозка металлолома', category: 'Металлолом', truckType: 'Борт' } })

  // ---------- Площадка: активные заявки ----------
  // Z-2301: торги закрываются меньше чем через час — чип «Требует внимания»
  const z2301 = await db.request.create({
    data: {
      number: 'Z-2301', fromPoint: 'Абинск', toPoint: 'Краснодар, распределительный центр', cargo: 'Перевозка готовой продукции - арматура', cargoTypeId: cargoRebar.id,
      tonnage: 20, truckType: 'Тент', mode: 'AUCTION', startRate: 8400, bestRate: 7900,
      status: 'PUBLISHED', loadDate: dateInDays(2), loadWindow: '08:00–12:00', createdBy: FIO.logist1,
      deadline: inHours(0.6),
      createdAt: hoursAgo(22),
      events: { create: { type: 'REQUEST_PUBLISHED', message: 'Заявка опубликована: стартовая ставка 8 400 ₽/т, торги до срока', createdAt: hoursAgo(22) } },
    },
  })
  const bids2301 = [
    { carrier: carrierA, amount: 7900, h: 8.2 },
    { carrier: carrierB, amount: 8150, h: 6.4 },
  ]
  for (const b of bids2301) {
    await db.bid.create({
      data: { requestId: z2301.id, carrierId: b.carrier.id, amount: b.amount, createdAt: hoursAgo(b.h) },
    })
    await db.event.create({ data: { requestId: z2301.id, type: 'BID_PLACED', message: `${b.carrier.name}: ставка ${b.amount.toLocaleString('ru-RU')} ₽/т`, createdAt: hoursAgo(b.h) } })
  }

  // Z-2302: на площадке давно, ни одной ставки — чип «без ставок, стоит поднять цену»
  await db.request.create({
    data: {
      number: 'Z-2302', fromPoint: 'Абинск', toPoint: 'Ставрополь, промзона', cargo: 'Перевозка готовой продукции - пруток', cargoTypeId: cargoBar.id,
      tonnage: 18, truckType: 'Тент', mode: 'AUCTION', startRate: 6800, bestRate: null,
      status: 'PUBLISHED', loadDate: dateInDays(3), loadWindow: '09:00–13:00', createdBy: FIO.logist2,
      deadline: inHours(26),
      createdAt: hoursAgo(20),
      events: { create: { type: 'REQUEST_PUBLISHED', message: 'Заявка опубликована: стартовая ставка 6 800 ₽/т', createdAt: hoursAgo(20) } },
    },
  })

  // Z-2303: закрытые ставки
  await db.request.create({
    data: {
      number: 'Z-2303', fromPoint: 'Абинск', toPoint: 'Воронеж, северная площадка', cargo: 'Перевозка готовой продукции - арматура', cargoTypeId: cargoRebar.id,
      tonnage: 20, truckType: 'Борт', mode: 'CLOSED', startRate: 11500, bestRate: null,
      status: 'PUBLISHED', loadDate: dateInDays(4), loadWindow: '08:00–11:00', createdBy: FIO.logist1,
      deadline: inHours(28),
      createdAt: hoursAgo(14),
      events: { create: { type: 'REQUEST_PUBLISHED', message: 'Заявка опубликована: закрытые ставки, участники не видят цены друг друга', createdAt: hoursAgo(14) } },
    },
  })

  // ---------- Черновик: чип «В черновиках» ----------
  await db.request.create({
    data: {
      number: 'Z-2304', fromPoint: 'Абинск', toPoint: 'Новороссийск, терминал', cargo: 'Перевозка металлолома', cargoTypeId: cargoScrap.id,
      tonnage: 20, truckType: 'Борт', mode: 'AUCTION', startRate: 5300,
      status: 'DRAFT', loadDate: dateInDays(4), loadWindow: '08:00–11:00', createdBy: FIO.logist2,
      comment: 'Черновик Морозовой — согласовать стартовую ставку с ведущим специалистом',
      createdAt: hoursAgo(3),
      events: { create: { type: 'DRAFT_CREATED', message: `Черновик создан: ${FIO.logist2}`, createdAt: hoursAgo(3) } },
    },
  })

  // ---------- Выигранная перевозчиком Б: готовится к подаче заявки ----------
  await db.request.create({
    data: {
      number: 'Z-2305', fromPoint: 'Абинск', toPoint: 'Ростов-на-Дону, складская зона', cargo: 'Перевозка готовой продукции - моток', cargoTypeId: cargoCoil.id,
      tonnage: 18, truckType: 'Тент', mode: 'AUCTION', startRate: 8800, bestRate: 8200,
      status: 'AWARDED', loadDate: dateInDays(2), loadWindow: '08:00–12:00', createdBy: FIO.logist1,
      winnerId: carrierB.id,
      createdAt: hoursAgo(30), updatedAt: hoursAgo(8),
      bids: { create: [{ carrierId: carrierB.id, amount: 8200, isWinner: true, createdAt: hoursAgo(12) }] },
      events: {
        create: [
          { type: 'REQUEST_PUBLISHED', message: 'Заявка опубликована: стартовая ставка 8 800 ₽/т', createdAt: hoursAgo(30) },
          { type: 'WINNER_AWARDED', message: `Логист согласовал победителя: ${carrierB.name} — 8 200 ₽/т`, createdAt: hoursAgo(8) },
        ],
      },
    },
  })

  // ---------- Z-2306: у логиста (сверка фото и полей) — чип «На сверке» ----------
  const driverA = await db.driver.findFirst({ where: { carrierId: carrierA.id, fullName: 'Пахомов Игорь Витальевич' } })
  const truckA = await db.truck.findFirst({ where: { carrierId: carrierA.id, plate: 'УТ 52714 23' } })
  const trailerA = await db.trailer.findFirst({ where: { carrierId: carrierA.id } })

  const z2306 = await db.request.create({
    data: {
      number: 'Z-2306', fromPoint: 'Абинск', toPoint: 'Краснодар, база «Прибой»', cargo: 'Перевозка готовой продукции - катанка', cargoTypeId: cargoWireRod.id,
      tonnage: 20, truckType: 'Тент', mode: 'AUCTION', startRate: 10500, bestRate: 9800,
      status: 'AT_LOGIST', loadDate: dateInDays(1), loadWindow: '08:00–12:00', createdBy: FIO.logist1,
      winnerId: carrierA.id, driverId: driverA?.id, truckId: truckA?.id, trailerId: trailerA?.id,
      createdAt: hoursAgo(52), updatedAt: hoursAgo(4),
      bids: { create: [{ carrierId: carrierA.id, amount: 9800, isWinner: true, createdAt: hoursAgo(48) }] },
      events: {
        create: [
          { type: 'WINNER_AWARDED', message: `Логист согласовал победителя: ${carrierA.name} — 9 800 ₽/т`, createdAt: hoursAgo(47) },
          { type: 'DOC_VERIFIED', message: 'Комплект документов прошёл проверку — передан логисту', createdAt: hoursAgo(4) },
        ],
      },
    },
  })

  const passFields = { 'Фамилия': 'ПАХОМОВ', 'Имя': 'ИГОРЬ', 'Отчество': 'ВИТАЛЬЕВИЧ', 'Дата рождения': '04.02.1987', 'Серия и номер': '23 17 201454', 'Дата выдачи': '12.06.2019', 'Код подразделения': '232-017' }
  const passConf = { 'Фамилия': 0.987, 'Имя': 0.995, 'Отчество': 0.981, 'Дата рождения': 0.999, 'Серия и номер': 0.998, 'Дата выдачи': 0.997, 'Код подразделения': 0.999 }
  await db.document.create({
    data: {
      requestId: z2306.id, type: 'PASSPORT_PHOTO', fileName: 'passport_photo.jpg',
      dataUri: docSvg('ПАСПОРТ РФ · стр. с фото', ['ГУ МВД РОССИИ', 'ПО КРАСНОДАРСКОМУ КРАЮ', 'ПАХОМОВ ИГОРЬ ВИТАЛЬЕВИЧ', '04.02.1987', '23 17 201454'], '#0f3b66'),
      status: 'PASSED', quality: 96, engine: 'PaddleOCR-демо',
      fields: JSON.stringify(passFields), confidence: JSON.stringify(passConf),
      // все оценки ≥ 0,95 — движок флагов не оставляет (как в живой автопроверке)
      issues: JSON.stringify([]),
      createdAt: hoursAgo(30), updatedAt: hoursAgo(29.5),
    },
  })
  await db.document.create({
    data: {
      requestId: z2306.id, type: 'PASSPORT_REG', fileName: 'passport_reg.jpg',
      dataUri: docSvg('ПАСПОРТ РФ · регистрация', ['ЗАРЕГИСТРИРОВАН', 'КРАСНОДАРСКИЙ КРАЙ', 'Г. АБИНСК', 'УЛ. ЗАВОДСКАЯ, Д. 4', '12.06.2019  232-017'], '#0f3b66'),
      status: 'MANUAL', quality: 91, engine: 'PaddleOCR-демо',
      fields: JSON.stringify({ 'Дата регистрации': '12.06.2019', 'Код подразделения': '232-017', 'Адрес регистрации': 'КРАСНОДАРСКИЙ КРАЙ, Г. АБИНСК, УЛ. ЗАВОДСКАЯ, Д. 4' }),
      confidence: JSON.stringify({ 'Дата регистрации': 1.0, 'Код подразделения': 0.95, 'Адрес регистрации': 0.48 }),
      issues: JSON.stringify(['Адрес на штампе прочитан с ошибками (оценка 0,48) — смотрит оператор']),
      createdAt: hoursAgo(30), updatedAt: hoursAgo(29.5),
    },
  })
  await db.document.create({
    data: {
      requestId: z2306.id, type: 'STS', fileName: 'sts_front.jpg',
      dataUri: docSvg('СТС ТЯГАЧА', ['Регистрационный знак: УТ 52714 23', 'VIN: XTC4R5E02H2074210', 'Модель: КАМАЗ 5490 НЕО', 'Собственник: КУБАНЬТРАНСЛОГИСТИК'], '#14532d'),
      status: 'PASSED', quality: 97, engine: 'PaddleOCR-демо',
      fields: JSON.stringify({ 'Госномер': 'УТ 52714 23', 'VIN': 'XTC4R5E02H2074210', 'Номер СТС': '23 51 301247', 'Владелец': 'КУБАНЬТРАНСЛОГИСТИК' }),
      confidence: JSON.stringify({ 'Госномер': 0.99, 'VIN': 0.998, 'Номер СТС': 0.995, 'Владелец': 0.97 }),
      issues: JSON.stringify([]),
      createdAt: hoursAgo(28), updatedAt: hoursAgo(27.7),
    },
  })
  // дата на скане заявки перевозчика — согласована с созданием заявки (два дня назад),
  // маршрут на скане — тот же, что в заявке платформы (Абинск → Краснодар)
  const z2306DocDate = dateInDays(-2)
  await db.document.create({
    data: {
      requestId: z2306.id, type: 'REQUEST_DOC', fileName: 'zayavka_scan.jpg',
      dataUri: docSvg('ЗАЯВКА НА ПЕРЕВОЗКУ', ['№ Z-2306', z2306DocDate, 'ГРУЗ: КАТАНКА, 20 Т', 'МАРШРУТ: АБИНСК → КРАСНОДАР', 'СТАВКА: 9 800 РУБ/Т'], '#9a3412'),
      status: 'PASSED', quality: 95, engine: 'PaddleOCR-демо',
      fields: JSON.stringify({ 'Номер заявки': 'Z-2306', 'Дата заявки': z2306DocDate, 'Груз': 'КАТАНКА, 20 Т', 'Ставка': '9 800 РУБ/Т' }),
      // уверенность номера ниже автопорога 0,95, но есть подтверждения (формат + совпадение)
      // — ровно тот случай, когда движок пишет положительный флаг «принято по подтверждениям»
      confidence: JSON.stringify({ 'Номер заявки': 0.91, 'Дата заявки': 0.99, 'Груз': 0.98, 'Ставка': 0.96 }),
      issues: JSON.stringify(['Поле «Номер заявки»: уверенность 0.91 — принято по подтверждениям (строгий формат, совпадает с заявкой)']),
      createdAt: hoursAgo(27.6), updatedAt: hoursAgo(27.3),
    },
  })
  await db.document.create({
    data: {
      requestId: z2306.id, type: 'POA', fileName: 'doverennost.jpg',
      dataUri: docSvg('ДОВЕРЕННОСТЬ № 61', ['№ 61', '02.02.2026', 'ООО «КУБАНЬТРАНСЛОГИСТИК»', 'ПАХОМОВ ИГОРЬ ВИТАЛЬЕВИЧ', '30.06.2026'], '#3f6212'),
      status: 'PASSED', quality: 93, engine: 'PaddleOCR-демо',
      fields: JSON.stringify({ 'Номер доверенности': '61', 'Дата выдачи': '02.02.2026', 'Действительна до': '30.06.2026', 'Кем выдана (перевозчик)': 'ООО «КубаньТрансЛогистик»', 'Представитель (ФИО)': 'ПАХОМОВ ИГОРЬ ВИТАЛЬЕВИЧ' }),
      confidence: JSON.stringify({ 'Номер доверенности': 0.98, 'Дата выдачи': 0.99, 'Действительна до': 0.995, 'Кем выдана (перевозчик)': 0.97, 'Представитель (ФИО)': 0.98 }),
      issues: JSON.stringify([]),
      createdAt: hoursAgo(27.2), updatedAt: hoursAgo(27),
    },
  })

  // ---------- Z-2307: у агента на исправлении — чип «На исправлении» ----------
  await db.request.create({
    data: {
      number: 'Z-2307', fromPoint: 'Абинск', toPoint: 'Таганрог, порт', cargo: 'Перевозка готовой продукции - проволока', cargoTypeId: cargoWire.id,
      tonnage: 10, truckType: 'Тент', mode: 'AUCTION', startRate: 4100, bestRate: 3850,
      status: 'DOCS_REVIEW', loadDate: dateInDays(1), loadWindow: '13:00–17:00', createdBy: FIO.logist2,
      winnerId: carrierG.id,
      createdAt: hoursAgo(44), updatedAt: hoursAgo(9),
      bids: { create: [{ carrierId: carrierG.id, amount: 3850, isWinner: true, createdAt: hoursAgo(18) }] },
      events: {
        create: [
          { type: 'WINNER_AWARDED', message: `Логист согласовал победителя: ${carrierG.name} — 3 850 ₽/т`, createdAt: hoursAgo(17) },
          { type: 'DOC_RETURNED', message: 'Документы возвращены агенту: фото паспорта не читается, переснимите разворот с фото', createdAt: hoursAgo(9) },
        ],
      },
    },
  })

  // ---------- Реестр: подтверждённый и закрытый рейсы ----------
  await db.request.create({
    data: {
      number: 'Z-2298', fromPoint: 'Абинск', toPoint: 'Краснодар, распределительный центр', cargo: 'Перевозка готовой продукции - катанка', cargoTypeId: cargoWireRod.id,
      tonnage: 20, truckType: 'Тент', mode: 'AUCTION', startRate: 11200, bestRate: 10400,
      status: 'CONFIRMED', loadDate: dateInDays(-1), loadWindow: '08:00–12:00', createdBy: FIO.logist1,
      winnerId: carrierA.id, passPackage: true, etrnStatus: 'SENT',
      createdAt: hoursAgo(96), updatedAt: hoursAgo(70),
      bids: { create: [{ carrierId: carrierA.id, amount: 10400, isWinner: true, createdAt: hoursAgo(84) }] },
      events: { create: { type: 'CONFIRMED_1C', message: 'Документы сверены и подтверждены — рейс выполняется', createdAt: hoursAgo(70) } },
    },
  })
  await db.request.create({
    data: {
      number: 'Z-2295', fromPoint: 'Абинск', toPoint: 'Воронеж, северная площадка', cargo: 'Перевозка металлолома', cargoTypeId: cargoScrap.id,
      tonnage: 20, truckType: 'Борт', mode: 'AUCTION', startRate: 5400, bestRate: 5150,
      status: 'CLOSED', loadDate: dateInDays(-5), loadWindow: '09:00–13:00', createdBy: FIO.logist2,
      winnerId: carrierB.id, passPackage: true, etrnStatus: 'SIGNED',
      createdAt: hoursAgo(190), updatedAt: hoursAgo(150),
      bids: { create: [{ carrierId: carrierB.id, amount: 5150, isWinner: true, createdAt: hoursAgo(178) }] },
      events: { create: { type: 'CONFIRMED_1C', message: 'Рейс закрыт — ЭТрН подписана, оплата проведена', createdAt: hoursAgo(150) } },
    },
  })

  console.log('Seed complete:',
    await db.carrier.count(), 'carriers,',
    await db.cargoType.count(), 'cargoTypes,',
    await db.request.count(), 'requests,',
    await db.bid.count(), 'bids,',
    await db.document.count(), 'documents')
}

main().finally(() => db.$disconnect())
