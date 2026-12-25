/**
 * Демо-данные раздела «Планирование парка» (собственный транспорт) —
 * срез-лист по мотивам рабочей Excel-таблицы диспетчера заказчика (фото):
 * строки-рейсы с датами погрузки/выгрузки, клиентом, продуктом, точками,
 * тягачом/прицепом/водителем (из справочника платформы), ставкой и
 * контактом менеджера-контрагента справа.
 *
 * Статусы — во всех фазах единой системы: назначен (50), в пути (70),
 * на выгрузке (75), выполнен (80+) + обратка по сделке ATI.SU (в силе,
 * документы обменяны) плечом к рейсу. Пара заказов остаётся в очереди
 * «к плану» — без состава.
 *
 * Идемпотентность: сносит ТОЛЬКО демо-рейсы/плечи/заказы планирования
 * (externalId PLN-*) и пересоздаёт; сделку ATI.SU и парк не трогает.
 *
 * Запуск (из корня платформы):
 *   DATABASE_URL="file:/home/z/my-project/logistiksite/db/custom.db" bun scripts/seed-planning.ts
 */
import { db as kdb } from '../src/lib/kontur/db'
import { db as pdb } from '../src/lib/db'

const DAY = 86400000
function d(daysFromNow: number, hour = 9, min = 0): Date {
  const d0 = new Date(Date.now() + daysFromNow * DAY)
  return new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), hour, min, 0, 0)
}

async function main() {
  // ——— чистим только своё демо (планирование) ———
  // сносим все рейсы/плечи/события контура (их источник — демо планирования)
  // и заказы с externalId PLN-*; сделку ATI.SU и парк не трогаем
  await kdb.statusEvent.deleteMany()
  await kdb.tripEvent.deleteMany()
  await kdb.leg.deleteMany()
  await kdb.trip.deleteMany()
  await kdb.order.deleteMany({ where: { externalId: { startsWith: 'PLN-' } } })

  // ——— парк из справочника платформы: собственный парк АЭМЗ (aemz-own-fleet)
  // если пуст — создаём: тягачи/прицепы/водители собственного парка
  // (госномера двух машин — с рабочей Excel-таблицы заказчика) ———
  const existingVehicles = await kdb.vehicle.findMany()
  if (existingVehicles.length === 0) {
    const OWN = 'aemz-own-fleet'
    const t = (plate: string, brand: string, cap: number, vol: number) =>
      kdb.vehicle.create({ data: { carrierId: OWN, brand, plate, capacityT: cap, volumeM3: vol, ownershipType: 'OWNED' } })
    const tl = (plate: string, type: string, brand: string, vol: number) =>
      kdb.trailer.create({ data: { carrierId: OWN, plate, type, brand, volumeM3: vol, ownershipType: 'OWNED' } })
    const dr = (fullName: string, phone: string) =>
      kdb.driver.create({ data: { carrierId: OWN, fullName, phone, status: 'active' } })
    await Promise.all([
      t('А 390 ХА 123', 'КАМАЗ 5490 НЕО', 20, 86),
      t('ВМ 21918 23', 'MAN TGX 18.440', 21, 90),
      t('ЕК 48207 23', 'Volvo FH 460', 22, 92),
      t('ОР 61532 23', 'Scania R450', 20, 88),
      t('УТ 14709 23', 'МАЗ 5440', 19, 82),
    ])
    await Promise.all([
      tl('МК 707 23', 'Полуприцеп тент', 'МАЗ 975830', 92),
      tl('МВ 31405 23', 'Полуприцеп реф', 'Schmitz S.KO', 88),
      tl('АК 19260 23', 'Полуприцеп борт', 'НефАЗ 93341', 0),
      tl('АЕ 55141 23', 'Полуприцеп контейнеровоз', 'Kässbohrer', 0),
      tl('АТ 90704 23', 'Полуприцеп тент', 'Kögel Cargo', 90),
    ])
    await Promise.all([
      dr('Пахомов Игорь Витальевич', '+7 918 355-12-04'),
      dr('Рябцев Михаил Андреевич', '+7 961 522-77-19'),
      dr('Гладких Валерий Романович', '+7 988 411-90-52'),
      dr('Терёхин Денис Валерьевич', '+7 929 830-44-16'),
      dr('Луговой Степан Григорьевич', '+7 903 688-25-43'),
      dr('Фомин Аркадий Германович', '+7 918 200-18-95'),
    ])
  }

  const veh = async (plate: string) => {
    const v = await kdb.vehicle.findFirst({ where: { plate } })
    if (!v) throw new Error(`Тягач ${plate} не найден в справочнике`)
    return v
  }
  const trl = async (plate: string) => {
    const t = await kdb.trailer.findFirst({ where: { plate } })
    if (!t) throw new Error(`Прицеп ${plate} не найден в справочнике`)
    return t
  }
  const drv = async (namePart: string) => {
    const x = await kdb.driver.findFirst({ where: { fullName: { contains: namePart } } })
    if (!x) throw new Error(`Водитель ${namePart} не найден`)
    return x
  }

  const [man, volvo, scania, kamaz, maz] = await Promise.all([
    veh('ВМ 21918 23'), veh('ЕК 48207 23'), veh('ОР 61532 23'), veh('А 390 ХА 123'), veh('УТ 14709 23'),
  ])
  const [tentMv, refrMv, boardAk, kontAe, tentAt] = await Promise.all([
    trl('МК 707 23'), trl('МВ 31405 23'), trl('АК 19260 23'), trl('АЕ 55141 23'), trl('АТ 90704 23'),
  ])
  const [pahomov, ryabtsev, gladkih, terehin, lugovoy] = await Promise.all([
    drv('Пахомов'), drv('Рябцев'), drv('Гладких'), drv('Терёхин'), drv('Луговой'),
  ])

  // ——— тетрадь контактов: менеджеры контрагентов (правая колонка Excel) ———
  const managers = [
    { name: 'Ирина Петрова', company: 'ООО «ЛипецкСтройОпт»', kind: 'shipper', phone: '+7 903 442-19-08', email: 'irina@lipstroyopt.ru', source: 'manual' },
    { name: 'Сергей Ковалёв', company: 'ООО «Обойный двор»', kind: 'shipper', phone: '+7 495 731-05-64', email: 'kovalev@oboydvor.ru', source: 'manual' },
    { name: 'Марина Зотова', company: '«Керамик Юг»', kind: 'shipper', phone: '+7 861 210-33-45', email: 'zotova@ceramic-ug.ru', source: 'manual' },
    { name: 'Денис Рыбин', company: 'ООО «ВоронежХимПром»', kind: 'shipper', phone: '+7 473 220-91-17', email: 'rybin@vrnhimprom.ru', source: 'manual' },
  ]
  for (const m of managers) {
    const exists = await pdb.memoryContact.findFirst({ where: { company: m.company } })
    if (!exists) await pdb.memoryContact.create({ data: { ...m, rating: 4 } })
  }

  // ——— сделка ATI.SU (в силе) для обратного плеча: Липецк → Балаково ———
  const deal = await kdb.atiDeal.findFirst({ where: { cargoNumber: 'VYE113850' } })
  if (!deal) throw new Error('Сделка VYE113850 не найдена — сначала ati:connect')

  let seq = 0
  const nextNum = () => `ПЛ-${String(++seq).padStart(3, '0')}`

  // ——— helper: создать заказ + рейс с одним плечом ———
  async function planTrip(opts: {
    vehicle: { id: string }; trailer: { id: string }; driver: { id: string; fullName: string }
    customer: string; product: string; from: string; to: string
    loadPlan: Date; unloadPlan: Date; rate: number; weightT: number; km: number
    legStatus: string; loadFact?: Date; unloadFact?: Date
    managerName?: string; managerPhone?: string; managerEmail?: string
    comment?: string; ackStatus?: string; waitingReturn?: boolean
    returnLeg?: {
      loadPlan: Date; unloadPlan: Date; status: string
      dealId: string; from: string; to: string; cargo: string; weightT: number; rate: number
      managerName?: string; managerPhone?: string
    }
  }) {
    const num = nextNum()
    const order = await kdb.order.create({
      data: {
        externalId: `PLN-${num}-${Date.now()}`,
        number: num,
        customer: opts.customer,
        product: opts.product,
        loadPoint: opts.from,
        unloadPoint: opts.to,
        loadDatePlan: opts.loadPlan,
        unloadDatePlan: opts.unloadPlan,
        tariff: opts.rate,
        source: 'manual',
        extra: JSON.stringify({ from: 'Планирование', comment: opts.comment ?? '' }),
        status: 'planned',
      },
    })
    const trip = await kdb.trip.create({
      data: {
        vehicleId: opts.vehicle.id, trailerId: opts.trailer.id, driverId: opts.driver.id,
        status: 'active', ackStatus: opts.ackStatus ?? 'acknowledged',
        waitingReturn: opts.waitingReturn ?? false, notes: opts.comment ?? null,
      },
    })
    const leg = await kdb.leg.create({
      data: {
        tripId: trip.id, seq: 1, type: 'main', cargoSource: 'manual',
        loadPoint: opts.from, unloadPoint: opts.to,
        loadDatePlan: opts.loadPlan, unloadDatePlan: opts.unloadPlan,
        loadDateFact: opts.loadFact ?? null, unloadDateFact: opts.unloadFact ?? null,
        cargoDesc: opts.product, weightT: opts.weightT, rate: opts.rate, kmPlan: opts.km,
        orderId: order.id,
        managerName: opts.managerName ?? null, managerPhone: opts.managerPhone ?? null, managerEmail: opts.managerEmail ?? null,
        status: opts.legStatus, statusSource: 'driver',
      },
    })
    await kdb.statusEvent.create({ data: { legId: leg.id, status: opts.legStatus, actorRole: 'system', result: 'applied' } })
    await kdb.tripEvent.create({ data: { tripId: trip.id, type: 'assigned' } })

    if (opts.returnLeg) {
      const rl = opts.returnLeg
      const rleg = await kdb.leg.create({
        data: {
          tripId: trip.id, seq: 2, type: 'return', cargoSource: 'ati',
          loadPoint: rl.from, unloadPoint: rl.to,
          loadDatePlan: rl.loadPlan, unloadDatePlan: rl.unloadPlan,
          cargoDesc: rl.cargo, weightT: rl.weightT, rate: rl.rate,
          dealId: rl.dealId,
          managerName: rl.managerName ?? null, managerPhone: rl.managerPhone ?? null,
          status: rl.status, statusSource: 'driver',
        },
      })
      await kdb.statusEvent.create({ data: { legId: rleg.id, status: rl.status, actorRole: 'system', result: 'applied' } })
      await kdb.tripEvent.create({
        data: { tripId: trip.id, type: 'leg_appended', payload: JSON.stringify({ dealId: rl.dealId, legId: rleg.id }) },
      })
    }
    return { order, trip }
  }

  // ——— Рейс 1 (реф): стройматериалы АЭМЗ → Липецк, ВЫПОЛНЕН +
  //     обратка по сделке ATI.SU (Липецк → Балаково) назначена плечом ———
  await planTrip({
    vehicle: volvo, trailer: refrMv, driver: ryabtsev,
    customer: 'ООО «ЛипецкСтройОпт»', product: 'Стройматериалы',
    from: 'Абинск (АЭМЗ)', to: 'Липецк',
    loadPlan: d(-2, 9), unloadPlan: d(-1, 18), loadFact: d(-2, 9, 40), unloadFact: d(-1, 17, 20),
    rate: 156000, weightT: 19, km: 1090,
    legStatus: 'completed',
    managerName: 'Ирина Петрова', managerPhone: '+7 903 442-19-08', managerEmail: 'irina@lipstroyopt.ru',
    comment: 'ПЛ выгружен, документы в работе',
    returnLeg: {
      loadPlan: d(1, 9), unloadPlan: d(2, 17), status: 'assigned',
      dealId: deal.id, from: 'Липецк', to: 'Балаково',
      cargo: deal.cargo, weightT: deal.weightT ?? 20, rate: deal.rate ?? 82000,
      managerName: deal.contactName ?? null, managerPhone: deal.contactPhone ?? null,
    },
  })

  // ——— Рейс 2 (тент): щебень Орёл → Липецк, В ПУТИ ———
  await planTrip({
    vehicle: man, trailer: tentMv, driver: pahomov,
    customer: 'ООО «ОрёлКарьерСервис»', product: 'Щебень гранитный',
    from: 'Орёл', to: 'Липецк',
    loadPlan: d(-1, 8), unloadPlan: d(0, 15),
    rate: 148000, weightT: 20, km: 350,
    legStatus: 'en_route',
    managerName: 'Андрей Шульга', managerPhone: '+7 4862 44-07-12', managerEmail: 'shulga@orelkareer.ru',
    comment: 'ПЛ: взвешивание на площадке',
  })

  // ——— Рейс 3 (борт): керамогранит Софрино → Краснодар, НАЗНАЧЕН (задание ушло) ———
  await planTrip({
    vehicle: scania, trailer: boardAk, driver: gladkih,
    customer: '«Керамик Юг»', product: 'Керамогранит',
    from: 'Софрино (Москва)', to: 'Краснодар',
    loadPlan: d(1, 7), unloadPlan: d(3, 16),
    rate: 165000, weightT: 21, km: 1370,
    legStatus: 'assigned',
    ackStatus: 'pending',
    managerName: 'Марина Зотова', managerPhone: '+7 861 210-33-45', managerEmail: 'zotova@ceramic-ug.ru',
    comment: 'ПЛ: паллеты вернуть',
  })

  // ——— Рейс 4 (тент): обои Москва → Абинск, НА ВЫГРУЗКЕ (скоро освободится — искать обратку) ———
  await planTrip({
    vehicle: kamaz, trailer: tentAt, driver: terehin,
    customer: 'ООО «Обойный двор»', product: 'Обои',
    from: 'Москва', to: 'Абинск (АЭМЗ)',
    loadPlan: d(-1, 12), unloadPlan: d(0, 14),
    rate: 152000, weightT: 18, km: 1340,
    legStatus: 'at_unloading',
    managerName: 'Сергей Ковалёв', managerPhone: '+7 495 731-05-64', managerEmail: 'kovalev@oboydvor.ru',
    comment: 'ПЛ: разгрузка у третьего цеха',
  })

  // ——— Рейс 5 (контейнеровоз): бытовая химия Краснодар → Воронеж, ПОДАЧА ТС ———
  await planTrip({
    vehicle: maz, trailer: kontAe, driver: lugovoy,
    customer: 'ООО «ВоронежХимПром»', product: 'Бытовая химия',
    from: 'Краснодар', to: 'Воронеж',
    loadPlan: d(0, 16), unloadPlan: d(2, 12),
    rate: 138000, weightT: 17, km: 840,
    legStatus: 'en_route_to_loading',
    managerName: 'Денис Рыбин', managerPhone: '+7 473 220-91-17', managerEmail: 'rybin@vrnhimprom.ru',
    comment: 'ПЛ: контейнера 2 шт.',
  })

  // ——— очередь к плану: заказы без состава ———
  const queueOrders = [
    { customer: 'ООО «ЮгПолимер»', product: 'Пластиковая посуда', from: 'Абинск (АЭМЗ)', to: 'Ростов-на-Дону', loadPlan: d(1, 9), rate: 96000 },
    { customer: 'ООО «ВторметЦентр»', product: 'Металлолом', from: 'Краснодар', to: 'Абинск (АЭМЗ)', loadPlan: d(2, 8), rate: 84000 },
    { customer: 'ИП Гаджиев К.М.', product: 'Сантехника', from: 'Абинск (АЭМЗ)', to: 'Сочи', loadPlan: d(3, 10), rate: 112000 },
  ]
  for (const q of queueOrders) {
    await kdb.order.create({
      data: {
        externalId: `PLN-Q-${nextNum()}-${Date.now()}`,
        number: nextNum(),
        customer: q.customer, product: q.product,
        loadPoint: q.from, unloadPoint: q.to,
        loadDatePlan: q.loadPlan, tariff: q.rate,
        source: 'manual', extra: JSON.stringify({ from: 'Планирование', comment: 'ждёт состава' }),
        status: 'new',
      },
    })
  }

  const trips = await kdb.trip.count()
  const legs = await kdb.leg.count()
  const orders = await kdb.order.count()
  console.log(`SEED_PLANNING_OK trips=${trips} legs=${legs} orders=${orders}`)
  await kdb.$disconnect()
  await pdb.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
