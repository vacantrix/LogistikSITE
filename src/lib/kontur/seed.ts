// Демо-данные контура «Собственный транспорт» (выбор пользователя: демо-парк).
// Компактный набор, покрывающий все жизненные стадии и алерты:
//   парк — 8 водителей, 8 тягачей, 6 прицепов (часть с истекающими/истёкшими
//   документами — блок «Сроки документов» в Справочниках);
//   заказы — 10 во всех стадиях: новые, к планированию,
//   запланированные, в рейсе, выполненные;
//   рейсы — 4: в пути (двухточечный развоз), ожидает подтверждения водителя
//   (SLA-алерт), завершённый с недоставленным документом обратки (алерт),
//   чисто завершённый.
// Наполнение контура в работе — загрузка файла (шаблон Excel в разделе «Заказы»);
// эти данные — только кнопка «Пересоздать демо-данные».
// Парк — собственный АЭМЗ: справочники единые с платформой (таблицы
// Driver/Truck/Trailer, служебный перевозчик-«АЭМЗ» с ownFleet = true, скоуп
// зашит в клиенте контура); назначение — из своего парка.
import { db, ensureOwnFleetCarrier } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import type { Prisma } from '@/generated/kontur-client'

function minutesAgo(min: number): Date {
  return new Date(Date.now() - min * 60000)
}
function daysAgo(d: number): Date {
  return new Date(Date.now() - d * 86400000)
}
const pad2 = (n: number): string => String(n).padStart(2, '0')
/** Дата в формате ДД.ММ.ГГГГ со сдвигом в днях от сегодня (может быть отрицательным) */
function dateStr(daysFromNow: number): string {
  const d = new Date(Date.now() + daysFromNow * 86400000)
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`
}

export async function seedDemo() {
  // собственный парк АЭМЗ живёт в общих таблицах Driver/Truck/Trailer —
  // сначала служебный перевозчик-«АЭМЗ» (ownFleet), к которому крепится парк
  await ensureOwnFleetCarrier()
  await db.statusEvent.deleteMany()
  await db.tripEvent.deleteMany()
  await db.fileRec.deleteMany()
  await db.leg.deleteMany()
  await db.trip.deleteMany()
  await db.order.deleteMany()
  await db.atiDeal.deleteMany()
  await db.device.deleteMany()
  await db.driverOnline.deleteMany()
  await db.driverGeoPoint.deleteMany()
  await db.vehicleBinding.deleteMany()
  await db.planEntry.deleteMany()
  await db.callTask.deleteMany()
  await db.driver.deleteMany()
  await db.vehicle.deleteMany()
  await db.trailer.deleteMany()

  // --- Справочники: компактный парк с живыми сроками документов ---
  const CORE_DRIVERS = [
    { fullName: 'Гончаров Виктор Ильич', phone: '+79183415601', status: 'active', birthDate: '14.03.1983', passport: '23 09 112233', licenseUntil: dateStr(540), createdAt: daysAgo(9) },
    { fullName: 'Лапин Андрей Петрович', phone: '+79183415602', status: 'active', birthDate: '02.08.1991', passport: '23 10 223344', licenseUntil: dateStr(21), createdAt: daysAgo(11) },
    { fullName: 'Черных Олег Валерьевич', phone: '+79183415603', status: 'active', birthDate: '25.05.1979', passport: '23 04 334455', licenseUntil: dateStr(-6), createdAt: daysAgo(15) },
    { fullName: 'Бабенко Сергей Иванович', phone: '+79183415604', status: 'active', birthDate: '09.12.1986', passport: '23 06 445566', licenseUntil: dateStr(310), createdAt: daysAgo(18) },
    { fullName: 'Демидов Руслан Наилевич', phone: '+79183415605', status: 'vacation', statusComment: 'Отпуск по графику до конца месяца', birthDate: '17.01.1990', passport: '23 02 556677', licenseUntil: dateStr(200), createdAt: daysAgo(21) },
    { fullName: 'Ковалевская Ольга Дмитриевна', phone: '+79183415606', status: 'active', birthDate: '30.06.1993', passport: '23 08 667788', licenseUntil: dateStr(430), createdAt: daysAgo(24) },
    { fullName: 'Мартынов Григорий Аркадьевич', phone: '+79183415607', status: 'active', birthDate: '11.09.1981', passport: '23 03 778899', licenseUntil: dateStr(14), createdAt: daysAgo(27) },
    { fullName: 'Юсупов Марат Фаридович', phone: '+79183415608', status: 'active', birthDate: '22.04.1988', passport: '23 11 889900', licenseUntil: dateStr(600), createdAt: daysAgo(30) },
  ]
  const drivers = await Promise.all(
    CORE_DRIVERS.map((d) => db.driver.create({ data: { carrierId: 'aemz-own-fleet', ...d } })),
  )

  const CORE_VEHICLES = [
    { brand: 'КАМАЗ 5490 НЕО', plate: 'РВ 48215 23', capacityT: 20, volumeM3: 86, ownershipType: 'OWNED', vin: 'XTC4R5E01H2031578', sts: '23 41 901122', techTill: dateStr(240), createdAt: daysAgo(9) },
    { brand: 'MAN TGX 18.440', plate: 'РВ 51362 23', capacityT: 21, volumeM3: 90, ownershipType: 'OWNED', vin: 'WMA06XXH1CP092845', sts: '23 42 101345', techTill: dateStr(-11), createdAt: daysAgo(12) },
    { brand: 'Volvo FH 460', plate: 'РВ 53709 23', capacityT: 22, volumeM3: 92, ownershipType: 'OWNED', vin: 'YV2RT40A8FA114730', sts: '23 43 112678', techTill: dateStr(25), createdAt: daysAgo(14) },
    { brand: 'Scania R400', plate: 'РВ 56444 23', capacityT: 20, volumeM3: 88, ownershipType: 'OWNED', vin: 'YS2R4X2000549310', sts: '23 44 123901', techTill: dateStr(150), createdAt: daysAgo(16) },
    { brand: 'SITRAK C7H', plate: 'РВ 58117 23', capacityT: 20, volumeM3: 85, ownershipType: 'OWNED', isRepair: true, vin: 'LSH9GA006FH084521', sts: '23 45 134234', techTill: dateStr(95), createdAt: daysAgo(20) },
    { brand: 'МАЗ 5440', plate: 'РВ 60388 23', capacityT: 19, volumeM3: 82, ownershipType: 'OWNED', vin: 'Y3M5440Z0H1076543', sts: '23 46 145567', techTill: dateStr(330), createdAt: daysAgo(23) },
  ]
  const vehicles = await Promise.all(
    CORE_VEHICLES.map((v) => db.vehicle.create({ data: { carrierId: 'aemz-own-fleet', ...v } })),
  )

  const CORE_TRAILERS = [
    { brand: 'Тонар 9678', plate: 'АЕ 71223 23', type: 'шторный', volumeM3: 92, sideLoadHeightM: 1.2, beltsCount: 12, workingBoards: true, sts: '23 47 156789', techTill: dateStr(180), createdAt: daysAgo(10) },
    { brand: 'МАЗ 9758', plate: 'АЕ 73456 23', type: 'шторный', volumeM3: 88, sideLoadHeightM: 1.1, beltsCount: 10, workingBoards: true, sts: '23 48 167890', techTill: dateStr(-15), createdAt: daysAgo(13) },
    { brand: 'СЗАП 9327', plate: 'АЕ 75671 23', type: 'бортовой', volumeM3: 58, sideLoadHeightM: 1.4, beltsCount: 8, workingBoards: false, sts: '23 49 178901', techTill: dateStr(60), createdAt: daysAgo(17) },
    { brand: 'Schmitz S.KO', plate: 'АЕ 77883 23', type: 'шторный', volumeM3: 90, sideLoadHeightM: 1.15, beltsCount: 12, workingBoards: true, sts: '23 50 189012', techTill: dateStr(270), createdAt: daysAgo(19) },
  ]
  const trailers = await Promise.all(
    CORE_TRAILERS.map((t) => db.trailer.create({ data: { carrierId: 'aemz-own-fleet', ...t } })),
  )

  // --- Заказы (десев демо): 10 во всех стадиях контура ---
  type OrderRow = Prisma.OrderCreateInput
  const ordersData: OrderRow[] = [
    {
      externalId: 'ЗК-2101', number: 'ЗК-2101', customer: 'ООО «Кубань Металлобаза»',
      product: 'Арматура А500С 14 мм', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Краснодар, ул. Тепличная, 42',
      loadDatePlan: daysAgo(0), unloadDatePlan: daysAgo(-1), tariff: 1380, kp: 'КП-401', status: 'new',
    },
    {
      externalId: 'ЗК-2102', number: 'ЗК-2102', customer: 'ООО «ЕвроМетСервис»',
      product: 'Проволока ВР-1 4 мм', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Новороссийск, ул. Портовая, 17',
      loadDatePlan: daysAgo(-1), unloadDatePlan: daysAgo(-1), tariff: 1520, kp: null, status: 'new',
    },
    {
      externalId: 'ЗК-2103', number: 'ЗК-2103', customer: 'АО «Кропоткинский Элеватор»',
      product: 'Катанка К8', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Кропоткин, ул. Первомайская, 104',
      loadDatePlan: daysAgo(-2), unloadDatePlan: daysAgo(-2), tariff: 1240, kp: 'КП-407', status: 'new',
    },
    {
      externalId: 'ЗК-2104', number: 'ЗК-2104', customer: 'ООО «АрмавирСтройДеталь»',
      product: 'Уголок 75×75×6', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Армавир, ул. Кочубея, 184',
      loadDatePlan: daysAgo(-1), unloadDatePlan: daysAgo(-2), tariff: 2050, kp: 'КП-411', status: 'new',
    },
    {
      externalId: 'ЗК-2105', number: 'ЗК-2105', customer: 'ООО «ЕйскПортТрейд»',
      product: 'Швеллер 18П', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Ейск, ул. Армавирская, 70',
      loadDatePlan: daysAgo(-2), unloadDatePlan: daysAgo(-3), tariff: 1870, kp: null, status: 'new',
    },
    {
      externalId: 'ЗК-2106', number: 'ЗК-2106', customer: 'ООО «ГеленджикСтройИнвест»',
      product: 'Труба профильная 80×80×5', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Геленджик, ул. Островского, 15',
      loadDatePlan: daysAgo(0), unloadDatePlan: daysAgo(-1), tariff: 1690, kp: 'КП-415', status: 'planned', // рейс 2 (Лапин, ack pending)
    },
    {
      externalId: 'ЗК-2107', number: 'ЗК-2107', customer: 'ООО «ТихорецкМаш»',
      product: 'Круг 14 А500С', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Тихорецк, ул. Красная, 60',
      loadDatePlan: daysAgo(-1), unloadDatePlan: daysAgo(0), tariff: 1480, kp: null, status: 'planned', // рейс 1, плечо 1 (en_route)
    },
    {
      externalId: 'ЗК-2108', number: 'ЗК-2108', customer: 'ООО «Усть-Лабинск Агро»',
      product: 'Полоса 40×4', loadPoint: 'Тихорецк, ул. Красная, 60', unloadPoint: 'Усть-Лабинск, ул. Крестьянская, 118',
      loadDatePlan: daysAgo(0), unloadDatePlan: daysAgo(-1), tariff: 760, kp: null, status: 'planned', // рейс 1, плечо 2 (at_loading): развоз двумя точками
    },
    {
      externalId: 'ЗК-2109', number: 'ЗК-2109', customer: 'ООО «ЛабинскМеталл»',
      product: 'Лист г/к 3 мм', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Лабинск, ул. Победы, 67',
      loadDatePlan: daysAgo(-4), unloadDatePlan: daysAgo(-3), tariff: 1730, kp: 'КП-402', status: 'planned', // рейс 3 (Черных, завершён)
    },
    {
      externalId: 'ЗК-2110', number: 'ЗК-2110', customer: 'ООО «КореновскЗерно»',
      product: 'Балка 20Б1', loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Кореновск, ул. Линейная, 33',
      loadDatePlan: daysAgo(-6), unloadDatePlan: daysAgo(-5), tariff: 1590, kp: null, status: 'planned', // рейс 4 (Бабенко, завершён чисто)
    },
  ]
  const orders = await Promise.all(ordersData.map((o) => db.order.create({ data: { ...o, source: 'manual' } })))
  const order = (n: string) => orders.find((o) => o.number === n)!

  // --- Устройства B4.23: одно legacy (алерт обновления приложения) ---
  await db.device.createMany({
    data: [
      { id: 'DEV-101', driverId: drivers[0].id, appVersion: '2.6.1', isLegacy: false, lastSeenAt: minutesAgo(4) },
      { id: 'DEV-102', driverId: drivers[1].id, appVersion: '1.8.0', isLegacy: true, lastSeenAt: minutesAgo(32) },
      { id: 'DEV-103', driverId: drivers[2].id, appVersion: '2.3.0', isLegacy: false, lastSeenAt: minutesAgo(11) },
    ],
  })

  // --- Рейс 1 (активный, двухточечный развоз): Гончаров, плечо 1 в пути, плечо 2 на погрузке ---
  const trip1 = await db.trip.create({
    data: {
      vehicleId: vehicles[0].id, trailerId: trailers[0].id, driverId: drivers[0].id,
      status: 'active', ackStatus: 'acknowledged', ackAt: minutesAgo(220), startedAt: minutesAgo(210),
    },
  })
  const leg11 = await db.leg.create({
    data: {
      tripId: trip1.id, seq: 1, type: 'main', cargoSource: 'manual',
      loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Тихорецк, ул. Красная, 60',
      loadDatePlan: daysAgo(-1), unloadDatePlan: daysAgo(0),
      cargoDesc: 'Круг 14 А500С', weightT: 19.4, volumeM3: 38, kmPlan: 128,
      odometerStart: 412305, rate: 1480, orderId: order('ЗК-2107').id,
      status: 'en_route', statusSource: 'driver', statusSetAt: minutesAgo(36),
    },
  })
  const leg12 = await db.leg.create({
    data: {
      tripId: trip1.id, seq: 2, type: 'main', cargoSource: 'manual',
      loadPoint: 'Тихорецк, ул. Красная, 60', unloadPoint: 'Усть-Лабинск, ул. Крестьянская, 118',
      loadDatePlan: daysAgo(0), unloadDatePlan: daysAgo(-1),
      cargoDesc: 'Полоса 40×4 (догруз по точке)', weightT: 4.6, kmPlan: 96,
      rate: 760, orderId: order('ЗК-2108').id,
      status: 'at_loading', statusSource: 'driver', statusSetAt: minutesAgo(9),
    },
  })
  await db.statusEvent.createMany({
    data: [
      { legId: leg11.id, status: 'assigned', actorRole: 'system', serverTs: minutesAgo(220), result: 'applied' },
      { legId: leg11.id, status: 'en_route_to_loading', actorRole: 'driver', actorId: drivers[0].id, deviceId: 'DEV-101', seqNo: 1, clientTs: minutesAgo(205), serverTs: minutesAgo(204), result: 'applied' },
      { legId: leg11.id, status: 'at_loading', actorRole: 'driver', actorId: drivers[0].id, deviceId: 'DEV-101', seqNo: 2, clientTs: minutesAgo(190), serverTs: minutesAgo(189), result: 'applied' },
      { legId: leg11.id, status: 'loaded', actorRole: 'driver', actorId: drivers[0].id, deviceId: 'DEV-101', seqNo: 3, clientTs: minutesAgo(150), serverTs: minutesAgo(149), result: 'applied', requiredFiles: JSON.stringify([{ clientId: 'seed-tttn-1-1', kind: 'tttn' }]) },
      { legId: leg11.id, status: 'en_route', actorRole: 'driver', actorId: drivers[0].id, deviceId: 'DEV-101', seqNo: 4, clientTs: minutesAgo(37), serverTs: minutesAgo(36), result: 'applied' },
      { legId: leg12.id, status: 'assigned', actorRole: 'system', serverTs: minutesAgo(220), result: 'applied' },
      { legId: leg12.id, status: 'at_loading', actorRole: 'driver', actorId: drivers[0].id, deviceId: 'DEV-101', seqNo: 1, clientTs: minutesAgo(10), serverTs: minutesAgo(9), result: 'applied' },
    ],
  })
  await db.fileRec.create({
    data: {
      ownerType: 'leg', ownerId: leg11.id, kind: 'tttn', clientId: 'seed-tttn-1-1',
      state: 'confirmed', sizeBytes: 1350000, createdAt: minutesAgo(148),
    },
  })
  await db.tripEvent.createMany({
    data: [
      { tripId: trip1.id, type: 'assigned', at: minutesAgo(222) },
      { tripId: trip1.id, type: 'ack', at: minutesAgo(220), payload: JSON.stringify({ by: 'driver' }) },
    ],
  })
  await audit({ actorRole: 'logist', actorName: 'Соколов Д.А.', object: 'trip', objectId: trip1.id, field: 'assigned', became: drivers[0].fullName, comment: 'Назначение состава из собственного парка АЭМЗ' })

  // --- Рейс 2 (активный, ack pending 41 мин — SLA 30 мин, алерт): Лапин ---
  const trip2 = await db.trip.create({
    data: {
      vehicleId: vehicles[1].id, trailerId: trailers[1].id, driverId: drivers[1].id,
      status: 'active', ackStatus: 'pending',
    },
  })
  const leg21 = await db.leg.create({
    data: {
      tripId: trip2.id, seq: 1, type: 'main', cargoSource: 'manual',
      loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Геленджик, ул. Островского, 15',
      loadDatePlan: daysAgo(0), unloadDatePlan: daysAgo(-1),
      cargoDesc: 'Труба профильная 80×80×5', weightT: 20.1, kmPlan: 176,
      rate: 1690, orderId: order('ЗК-2106').id,
      status: 'assigned', statusSource: 'driver', statusSetAt: minutesAgo(41),
    },
  })
  await db.statusEvent.create({ data: { legId: leg21.id, status: 'assigned', actorRole: 'system', serverTs: minutesAgo(41), result: 'applied' } })
  await db.tripEvent.create({ data: { tripId: trip2.id, type: 'assigned', at: minutesAgo(41) } })
  await audit({ actorRole: 'logist', actorName: 'Соколов Д.А.', object: 'trip', objectId: trip2.id, field: 'assigned', became: drivers[1].fullName, comment: 'Назначение состава из собственного парка АЭМЗ' })

  // --- Рейс 3 (завершён): Черных; обратное плечо ATI.SU с недоставленным документом (алерт) ---
  const trip3 = await db.trip.create({
    data: {
      vehicleId: vehicles[2].id, trailerId: trailers[2].id, driverId: drivers[2].id,
      status: 'completed', ackStatus: 'acknowledged', ackAt: daysAgo(5), startedAt: daysAgo(5), endedAt: daysAgo(4),
    },
  })
  const leg31 = await db.leg.create({
    data: {
      tripId: trip3.id, seq: 1, type: 'main', cargoSource: 'manual',
      loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Лабинск, ул. Победы, 67',
      loadDatePlan: daysAgo(5), unloadDatePlan: daysAgo(4), loadDateFact: daysAgo(5), unloadDateFact: daysAgo(4),
      cargoDesc: 'Лист г/к 3 мм', weightT: 21, kmPlan: 210, kmFact: 214,
      odometerStart: 398770, odometerEnd: 398984, rate: 1730, orderId: order('ЗК-2109').id,
      status: 'completed', statusSource: 'driver', statusSetAt: daysAgo(4),
    },
  })
  const leg32 = await db.leg.create({
    data: {
      tripId: trip3.id, seq: 2, type: 'return', cargoSource: 'ati',
      loadPoint: 'Лабинск, ул. Победы, 67', unloadPoint: 'Краснодар, база «Кубань-Терминал»',
      loadDatePlan: daysAgo(4), unloadDatePlan: daysAgo(4),
      cargoDesc: 'Обратный груз: кирпич силикатный', weightT: 20, kmPlan: 190, kmFact: 188,
      odometerStart: 398984, odometerEnd: 399172, rate: 1580, paymentType: 'нал',
      status: 'completed', statusSource: 'driver', statusSetAt: daysAgo(3.2),
      docsPending: true, // недоставленный документ — алерт DOC_PENDING_ALERT_HOURS (24 ч)
    },
  })
  await db.statusEvent.createMany({
    data: [
      { legId: leg31.id, status: 'completed', actorRole: 'driver', actorId: drivers[2].id, deviceId: 'DEV-103', serverTs: daysAgo(4), result: 'applied' },
      { legId: leg32.id, status: 'loaded', actorRole: 'driver', actorId: drivers[2].id, deviceId: 'DEV-103', serverTs: daysAgo(4), result: 'applied', requiredFiles: JSON.stringify([{ clientId: 'seed-tttn-3-2', kind: 'tttn' }]) },
      { legId: leg32.id, status: 'completed', actorRole: 'driver', actorId: drivers[2].id, deviceId: 'DEV-103', serverTs: daysAgo(3.2), result: 'applied' },
    ],
  })
  await db.fileRec.create({
    data: { ownerType: 'leg', ownerId: leg32.id, kind: 'tttn', clientId: 'seed-tttn-3-2', state: 'uploaded', sizeBytes: 1020000, createdAt: daysAgo(3.2) },
  })
  await audit({ actorRole: 'logist', actorName: 'Морозова А.С.', object: 'trip', objectId: trip3.id, field: 'assigned', became: drivers[2].fullName, comment: 'Назначение состава из собственного парка АЭМЗ' })

  // --- Рейс 4 (завершён чисто): Бабенко ---
  const trip4 = await db.trip.create({
    data: {
      vehicleId: vehicles[3].id, trailerId: trailers[3].id, driverId: drivers[3].id,
      status: 'completed', ackStatus: 'acknowledged', ackAt: daysAgo(7), startedAt: daysAgo(7), endedAt: daysAgo(6),
    },
  })
  const leg41 = await db.leg.create({
    data: {
      tripId: trip4.id, seq: 1, type: 'main', cargoSource: 'manual',
      loadPoint: 'Абинск (АЭМЗ)', unloadPoint: 'Кореновск, ул. Линейная, 33',
      loadDatePlan: daysAgo(7), unloadDatePlan: daysAgo(6), loadDateFact: daysAgo(7), unloadDateFact: daysAgo(6),
      cargoDesc: 'Балка 20Б1', weightT: 22, kmPlan: 96, kmFact: 98,
      odometerStart: 405118, odometerEnd: 405216, rate: 1590, orderId: order('ЗК-2110').id,
      status: 'completed', statusSource: 'driver', statusSetAt: daysAgo(6),
    },
  })
  await db.statusEvent.create({ data: { legId: leg41.id, status: 'completed', actorRole: 'driver', actorId: drivers[3].id, serverTs: daysAgo(6), result: 'applied' } })
  await audit({ actorRole: 'logist', actorName: 'Морозова А.С.', object: 'trip', objectId: trip4.id, field: 'assigned', became: drivers[3].fullName, comment: 'Назначение состава из собственного парка АЭМЗ' })

  // --- Закрепления состава (водитель ↔ тягач ↔ прицеп) ---
  await db.vehicleBinding.createMany({
    data: [
      { driverId: drivers[0].id, vehicleId: vehicles[0].id, trailerId: trailers[0].id, pinnedAt: daysAgo(35) },
      { driverId: drivers[1].id, vehicleId: vehicles[1].id, trailerId: trailers[1].id, pinnedAt: daysAgo(52) },
      { driverId: drivers[2].id, vehicleId: vehicles[2].id, trailerId: trailers[2].id, pinnedAt: daysAgo(80) },
      { driverId: drivers[3].id, vehicleId: vehicles[3].id, trailerId: trailers[3].id, pinnedAt: daysAgo(64) },
      { driverId: drivers[5].id, vehicleId: vehicles[4].id, trailerId: null, pinnedAt: daysAgo(41) }, // SITRAK — в ремонте
    ],
  })

  // --- Ручной план логиста (календарь «Планирования») ---
  const planDay = (d: number) => {
    const dt = new Date(Date.now() + d * 86400000)
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`
  }
  await db.planEntry.createMany({
    data: [
      { driverId: drivers[6].id, vehicleId: vehicles[5].id, date: planDay(1), time: '09:00', kind: 'note', point: 'Абинск (АЭМЗ), сервисная зона', note: 'Плановая профилактика тормозной системы, пост №2', createdByName: 'Соколов Д. А.' },
      { driverId: drivers[7].id, date: planDay(2), time: '14:00', kind: 'load', point: 'Краснодар, база «Кубань-Терминал»', note: 'Передать машину Юсупову после выгрузки', createdByName: 'Морозова А. С.' },
    ],
  })

  // --- Заявки ATI.SU (грузы, по которым договорились) ---
  const isoDay = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10)
  await db.atiDeal.createMany({
    data: [
      {
        loadId: '2341-7702', atiId: 511907,
        from: 'Воронеж', fromRegion: 'Воронежская область', to: 'Абинск', toRegion: 'Краснодарский край', km: 710,
        bodies: 'тент', cargo: 'Прокат листовой в пачках', weightT: 21, volumeM3: 78,
        loadDateFrom: isoDay(1), loadDateTo: isoDay(2),
        rate: 43800, perKm: 61.7, payment: 'cashless_vat', ndsPct: 22,
        carrierFirm: 'ООО «ВоронежТрансГрупп»', carrierRating: 4.6,
        contactName: 'Полянский Артём Игоревич', contactPhone: '+7 917 555-28-14',
        stage: 'preliminary', status: 'active',
        comment: 'Ставка 43 800 ₽, погрузка с 8:00, тент 82 м³, ремни обязательны',
        agreedAt: minutesAgo(75), createdById: 'seed', createdByName: 'Соколов Д. А.',
      },
      {
        loadId: '2341-6814', atiId: 508831,
        from: 'Абинск', fromRegion: 'Краснодарский край', to: 'Ставрополь', toRegion: 'Ставропольский край', km: 310,
        bodies: 'бортовая', cargo: 'Профиль металлический в связках', weightT: 19, volumeM3: 42,
        loadDateFrom: isoDay(2), loadDateTo: isoDay(2),
        rate: 22600, perKm: 72.9, payment: 'cashless_vat', ndsPct: 22,
        carrierFirm: 'ООО «СтавропольЛогистика»', carrierRating: 4.4,
        contactName: 'Кириченко Надежда Петровна', contactPhone: '+7 962 555-71-93',
        stage: 'full', status: 'active',
        comment: 'Заявка подписана через ATI.Docs, предоплата 40%, выгрузка двумя точками',
        agreedAt: daysAgo(2), docsAt: daysAgo(1), createdById: 'seed', createdByName: 'Морозова А. С.',
      },
      // --- обратки для скоринга (этап 3): окупающие порожняк грузы из Геленджика,
      //     где после выгрузки ждёт обратку состав рейса Геленджика ---
      {
        loadId: '2341-9042', atiId: 512433,
        from: 'Геленджик', fromRegion: 'Краснодарский край', to: 'Краснодар', toRegion: 'Краснодарский край', km: 180,
        bodies: 'тент', cargo: 'Оборудование в ящиках', weightT: 8, volumeM3: 46,
        loadDateFrom: isoDay(1), loadDateTo: isoDay(1),
        rate: 14500, perKm: 80.6, payment: 'cashless_vat', ndsPct: 22,
        carrierFirm: 'ООО «ЮгТоргСервис»', carrierRating: 4.7,
        contactName: 'Гончаров Руслан Ильич', contactPhone: '+7 861 555-19-08',
        stage: 'full', status: 'active',
        comment: 'Заявка в силе через ATI.Docs, погрузка со склада на Тельмана, straps обязательны',
        agreedAt: daysAgo(1), docsAt: minutesAgo(220), createdById: 'seed', createdByName: 'Морозова А. С.',
      },
      {
        loadId: '2341-9117', atiId: 512508,
        from: 'Геленджик', fromRegion: 'Краснодарский край', to: 'Новороссийск', toRegion: 'Краснодарский край', km: 60,
        bodies: 'тент', cargo: 'Бытовая техника в коробах', weightT: 6, volumeM3: 60,
        loadDateFrom: isoDay(1), loadDateTo: isoDay(2),
        rate: 5600, perKm: 93.3, payment: 'cashless', ndsPct: 22,
        carrierFirm: 'ИП Фомичев А.А.', carrierRating: 4.1,
        contactName: 'Фомичев Аркадий Андреевич', contactPhone: '+7 918 555-64-31',
        stage: 'full', status: 'active',
        comment: 'Мягкие мешки и короба, выгрузка на причале, работа сутки',
        agreedAt: daysAgo(1), docsAt: minutesAgo(140), createdById: 'seed', createdByName: 'Соколов Д. А.',
      },
      {
        loadId: '2338-1129', atiId: 497210,
        from: 'Ростов-на-Дону', fromRegion: 'Ростовская область', to: 'Абинск', toRegion: 'Краснодарский край', km: 320,
        bodies: 'тент', cargo: 'Метизы в коробах', weightT: 12, volumeM3: 58,
        loadDateFrom: isoDay(-2), loadDateTo: isoDay(-1),
        rate: 19400, perKm: 60.6, payment: 'cashless', ndsPct: 22,
        carrierFirm: 'ИП Ларин В.С.', carrierRating: 4.2,
        contactName: 'Ларин Виктор Сергеевич', contactPhone: '+7 928 555-40-77',
        stage: 'preliminary', status: 'cancelled',
        cancelReason: 'Грузовладелец нашёл перевозчика ближе к погрузке',
        agreedAt: daysAgo(3), createdById: 'seed', createdByName: 'Соколов Д. А.',
      },
    ],
  })

  return {
    drivers: CORE_DRIVERS.length, vehicles: CORE_VEHICLES.length, trailers: CORE_TRAILERS.length,
    orders: orders.length, trips: 4,
  }
}
