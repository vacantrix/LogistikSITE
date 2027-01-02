#!/usr/bin/env bun
/**
 * ПРОГОН «ОБРАТНЫЙ МАРШРУТ 81/82» — фазы обратной загрузки собственного
 * парка на живом стенде АЭМЗ ПОТОК (:3100).
 *
 * Полный контур кодов 81 «Поиск обратной загрузки» и 82 «Обратная загрузка
 * выполнена» через реальные API стенда:
 *   А. Подготовка: заявка из 1С (10) → распределена (20) → подбор экипажа
 *      (30) → назначение состава + задание в приложении (32) → подтверждение
 *      водителя = схождение в 50 «Исполнитель назначен» → выезд на погрузку
 *      (55, живой START_ROUTE)
 *   Б. Обратка планируется ЗАРАНЕЕ (реальный поток платформы: сделка ATI.SU
 *      согласуется, пока основной груз везут): предварительное → документы
 *      → план «плечом к рейсу» (append). Негативы: план без документов,
 *      план чужим составом. Слой остаётся на 55 — обратка не двигает код,
 *      пока основной груз не выгружен. Выгрузка основного плеча → 81.
 *   В. Обратка выполняется: второе плечо обратки → COMPLETE_TRIP из
 *      приложения по обратному грузу (ati:<loadId>) → плечо завершено,
 *      рейс жив → 82; основной заказ завершён → 82; последнее плечо
 *      закрыто → рейс закрыт агрегацией → 95. Повторный план в закрытый
 *      рейс — 409.
 *   Г. Цикл обратки: сняли груз с состава (unplan) → плечо отменено, рейс
 *      снова «ждёт обратку» (waitingReturn) → 81 — ОТМЕНЁННАЯ обратка НЕ
 *      «выполнена» (регресс: раньше отменённое плечо читалось кодом 82);
 *      повторный план той же сделки → новое плечо → 81. Претензия на живом
 *      81 запрещена.
 *   Д. Порожний возврат: обратки нет (unplan) → 81 (машина ждёт) →
 *      COMPLETE_TRIP основного заказа (едет на базу порожняком) → все плечи
 *      закрыты → рейс закрыт → 95 без фазы выполненной обратки.
 *   Е. Срыв (96) из 81 с запланированной обраткой: откат рейса гасит и
 *      плечо обратки (не только основное), заявка 1С в очередь, поколение 2
 *      (parent_id, метка requeued).
 *   Ж. Модель: справочник (подписи/зоны/ветка), переходы прямой карты
 *      (80>81, 80>82, 80>90, 81>82, 81>90, 82>90, 90>95, 81>96, 81>97),
 *      запреты (81>50, 82>81, 81>40, 82>70) и юнит-матрица резолвера фазы.
 *   З. Лента /api/unified: коды 95/95/96/30, поколения, терминальные карточки.
 *
 * Подготовительные шаги (setup), не относящиеся к предмету прогона:
 *   - тестовый экипаж собственного парка (2 водителя + 2 тягача у служебного
 *     перевозчика «АЭМЗ — собственный парк») создаётся и удаляется самим
 *     скриптом; сделки ATI.SU прогона — снимки грузов с биржи (создаются и
 *     удаляются скриптом, реальная витрина не затрагивается);
 *   - статус «выгружен» (80) основного плеча ставится напрямую в плече:
 *     канал приложения продвигает лестницу только до конца рейса (COMPLETE_TRIP),
 *     остановиться на «выгружен» приложение не может; тот же статус, что
 *     пишет processDriverEvent, фиксируется событием в журнале.
 *
 * Запуск: DATABASE_URL=file:/home/z/my-project/logistiksite/db/custom.db bun scripts/run-backhaul-progon.ts
 * Тестовые данные создаются и удаляются в конце; демо-данные стенда не затрагиваются.
 */
import { PrismaClient } from '@prisma/client'
import { PrismaClient as KonturPrisma } from '../src/generated/kontur-client'

const GW = process.env.STAND_URL ?? 'http://127.0.0.1:3100'
const db = new PrismaClient()
const kdb = new KonturPrisma()

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; failures.push(`${name}${extra ? ` — ${extra}` : ''}`); console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`) }
}

type Auth = Record<string, string>
async function login(login: string): Promise<Auth> {
  const res = await fetch(`${GW}/api/auth/demo-login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login }),
  })
  if (!res.ok) throw new Error(`быстрый вход ${login}: HTTP ${res.status}`)
  const { token } = (await res.json()) as { token: string }
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

async function api(method: string, path: string, body: unknown, auth: Auth) {
  let last: { status: number; ok: boolean; body: Record<string, unknown> | null }
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${GW}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    last = { status: res.status, ok: res.ok, body: json }
    // транзиентная 500 (гонка журналов SQLite при параллельном прямом доступе из скрипта) — повторяем
    if (res.status !== 500 || attempt >= 3) break
    await new Promise((r2) => setTimeout(r2, 400))
  }
  return last
}

/** Канал приложения водителя: заголовок X-Driver-Id вместо сессии */
async function driverApi(method: string, path: string, driverId: string, body?: unknown) {
  const res = await fetch(`${GW}${path}`, {
    method,
    headers: { 'X-Driver-Id': driverId, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return { status: res.status, ok: res.ok, body: json }
}

interface URow {
  entityType: string; entityId: string; code: number; label: string; generation: number
  tenderAttempts: number; draftReason: string | null; draftReasonLabel: string | null
  cancelReasonLabel: string | null; claimState: string | null; claimLabel: string | null
  tenderAlert: boolean; terminalCode: number | null; intakeNumber: string | null
}
async function feed(): Promise<{ rows: URow[]; terminalDisplay: Record<string, { number: string; route: string; cargo: string; head: string }> }> {
  const res = await fetch(`${GW}/api/unified`, { headers: admin })
  if (!res.ok) throw new Error(`GET /api/unified: HTTP ${res.status}`)
  return (await res.json()) as never
}
async function row(entityId: string): Promise<URow | undefined> {
  return (await feed()).rows.find((r) => r.entityType === 'dispatch_order' && r.entityId === entityId)
}

let admin!: Auth
const startedAt = new Date()
const OWN_CARRIER_ID = 'aemz-own-fleet'

const createdIntakes: string[] = []
const createdOrders: string[] = []
const createdTrips: string[] = []
const createdLegs: string[] = []
const createdDrivers: string[] = []
const createdTrucks: string[] = []
const createdDeals: string[] = []

async function newIntake(suffix: string) {
  const res = await api('POST', '/api/intake', {
    customer: 'Прогон статусов', cargo: 'проволока ГОСТ 6722', tonnage: 20,
    fromPoint: 'Абинск', toPoint: 'Краснодар', truckType: 'Тент', rate: 4800,
    loadDate: '23.12.2026', loadWindow: '08:00–12:00',
    comment: `Прогон обратного маршрута 81/82 (${suffix})`,
  }, admin)
  const body = res.body as { intake: { id: string; number: string; status: string } } | null
  if (!res.ok || !body?.intake) throw new Error(`заявка из 1С: HTTP ${res.status} ${JSON.stringify(res.body)}`)
  createdIntakes.push(body.intake.id)
  return body.intake
}

async function distributeOwn(intakeId: string) {
  const res = await api('POST', `/api/intake/${intakeId}`, { target: 'own' }, admin)
  const body = res.body as { intake: { status: string }; order: { id: string; number: string } } | null
  if (!res.ok || !body?.order) throw new Error(`распределение own: HTTP ${res.status} ${JSON.stringify(res.body)}`)
  createdOrders.push(body.order.id)
  return body
}

function plan(orderId: string, driverId: string, vehicleId: string) {
  return api('POST', '/kontur/api/orders', { action: 'plan', orderId, vehicleId, driverId }, admin)
}

function unified(action: string, entityId: string, extra: Record<string, unknown> = {}) {
  return api('POST', '/api/unified/action', { entityType: 'dispatch_order', entityId, action, ...extra }, admin)
}

function driverAction(driverId: string, orderId: string, action: string) {
  return driverApi('POST', '/kontur/api/driver/orders', driverId, { orderId, action })
}

/** Снимок груза с биржи → сделка ATI.SU (create) → документы (docs) */
async function mkDeal(tag: string, atiId: number, from: string, to: string) {
  const res = await api('POST', '/kontur/api/atisu/deals', {
    action: 'create',
    load: {
      id: `PRG-BH-${tag}`, ati_id: atiId, from, to, cargo: 'проволока ГОСТ 6722', weight_t: 18,
      date_from: '23.12.2026', date_to: '24.12.2026', rate: 5200, km: 80,
      carrier: { firm: 'ГТЭ-ТРАНСПОРТ', rating: 4.8 },
    },
  }, admin)
  const body = res.body as { deal?: { id: string; stage: string; status: string } } | null
  if (!res.ok || !body?.deal) throw new Error(`сделка ATI (${tag}): HTTP ${res.status} ${JSON.stringify(res.body)}`)
  createdDeals.push(body.deal.id)
  return body.deal
}

function dealDocs(dealId: string) {
  return api('POST', '/kontur/api/atisu/deals', { action: 'docs', dealId }, admin)
}
function dealAppend(dealId: string, driverId: string, vehicleId: string, tripId: string) {
  return api('POST', '/kontur/api/atisu/deals', { action: 'plan', mode: 'append', dealId, driverId, vehicleId, tripId }, admin)
}
function dealUnplan(dealId: string) {
  return api('POST', '/kontur/api/atisu/deals', { action: 'unplan', dealId }, admin)
}

/** Компактная подготовка заказа: заявка → own → состав → подтверждение → выезд.
 *  Возвращает заказ на коде 55 с активным рейсом (основное плечо en_route_to_loading). */
async function bringTo55() {
  const intake = await newIntake('подготовка')
  const { order } = await distributeOwn(intake.id)
  const p = await plan(order.id, driverA.id, truckA.id)
  if (!p.ok) throw new Error(`plan: HTTP ${p.status} ${JSON.stringify(p.body).slice(0, 90)}`)
  const tripId = (p.body as { tripId?: string } | null)?.tripId ?? null
  if (tripId) createdTrips.push(tripId)
  await driverAction(driverA.id, intake.number, 'ACCEPT')
  await driverAction(driverA.id, intake.number, 'START_ROUTE')
  return { intake, order, tripId }
}

/** [setup] основное плечо доведено до «выгружен» — статус, который пишет
 *  processDriverEvent, + событие в журнале (приложение не умеет останавливаться
 *  на выгрузке — только проводить весь рейс до конца) */
async function unloadMainLeg(tripId: string, orderId: string): Promise<string | null> {
  const leg = await kdb.leg.findFirst({ where: { tripId, orderId }, orderBy: { seq: 'asc' } })
  if (!leg) return null
  createdLegs.push(leg.id)
  await kdb.leg.update({ where: { id: leg.id }, data: { status: 'unloaded' } })
  await kdb.statusEvent.create({ data: { legId: leg.id, status: 'unloaded', actorRole: 'driver', result: 'applied' } })
  await new Promise((r2) => setTimeout(r2, 150))
  return leg.id
}

let driverA!: { id: string }
let driverB!: { id: string }
let truckA!: { id: string }
let truckB!: { id: string }

async function main() {
  console.log(`ПРОГОН «ОБРАТНЫЙ МАРШРУТ 81/82» · единая система статусов v2 · ${new Date().toLocaleString('ru-RU')}`)
  console.log(`стенд: ${GW}\n`)
  admin = await login('admin')
  console.log('быстрый вход: admin (Громова Е.В.) — ок')

  // ── тестовый экипаж собственного парка (setup: создаётся и убирается скриптом) ──
  await db.carrier.upsert({
    where: { id: OWN_CARRIER_ID },
    create: { id: OWN_CARRIER_ID, name: 'АЭМЗ — собственный парк', inn: 'AEMZ-OWN', ownFleet: true, role: 'CARRIER', contractNo: '—', contractDate: '—', access: false },
    update: {},
  })
  const mkDriver = async (fullName: string, phone: string) => {
    const d = await db.driver.create({ data: { carrierId: OWN_CARRIER_ID, fullName, phone, status: 'active' } })
    createdDrivers.push(d.id)
    return d
  }
  const mkTruck = async (brand: string, plate: string) => {
    const t = await db.truck.create({ data: { carrierId: OWN_CARRIER_ID, brand, plate, ownershipType: 'OWNED', isRepair: false } })
    createdTrucks.push(t.id)
    return t
  }
  driverA = await mkDriver('Прогонов Прогон Прогонович', '+7 900 000-00-01')
  truckA = await mkTruck('КАМАЗ 5490 НЕО', 'ТР 00011 26')
  driverB = await mkDriver('Прогонова Прогон Прогоновна', '+7 900 000-00-02')
  truckB = await mkTruck('MAN TGX 18.440', 'ТР 00012 26')
  console.log('setup: тестовый экипаж (2 водителя + 2 тягача у «АЭМЗ — собственный парк»)\n')

  const demoBefore = await db.request.findMany({
    where: { number: { in: ['Z-2302', 'Z-2303', 'Z-2304'] } },
    select: { number: true, status: true },
  })
  const ownBefore = await kdb.order.count()
  const dealsBefore = await kdb.atiDeal.count()

  // ═══════════ А. ПОДГОТОВКА (10 → 20 → 30 → 32 → 50 → 55) ═══════════
  console.log('\n── А. Заявка → собственный парк → состав → подтверждение → выезд ──')
  const s1 = await bringTo55()
  check('А1. заказ доведён до выезда на погрузку: слой 55 «Подача ТС»',
    (await row(s1.order.id))?.code === 55, `code=${(await row(s1.order.id))?.code}`)

  // ═══════════ Б. ВЫГРУЗКА (80) И ПЛАН ОБРАТКИ (81) ═══════════
  console.log('\n── Б. Основной груз выгружен → сделка ATI.SU → плечо обратки ──')
  const deal1 = await mkDeal('2601', 880101, 'Краснодар', 'Абинск')
  check('Б1. предварительное согласование сделки: stage=preliminary, status=active',
    deal1.stage === 'preliminary' && deal1.status === 'active', `${deal1.stage}/${deal1.status}`)

  const earlyPlan = await dealAppend(deal1.id, driverA.id, truckA.id, s1.tripId ?? '')
  check('Б2. план без обмена документами: 409 «сначала обменяйтесь документами»',
    earlyPlan.status === 409 && /документ/i.test(String(earlyPlan.body?.error?.message ?? '')), `HTTP ${earlyPlan.status}`)

  const docs1 = await dealDocs(deal1.id)
  check('Б3. документы обменяны: сделка в силе (stage=full)', docs1.ok, `HTTP ${docs1.status}`)

  // [setup] основной груз выгружен (80) — зона обратного маршрута начинается
  await unloadMainLeg(s1.tripId ?? '', s1.order.id)
  check('Б4. [setup] основной груз выгружен: слой 80 «Выгружен» — обратки нет, это не 81',
    (await row(s1.order.id))?.code === 80, `code=${(await row(s1.order.id))?.code}`)

  const wrongCrew = await dealAppend(deal1.id, driverB.id, truckB.id, s1.tripId ?? '')
  check('Б5. план чужим составом: 409 «состав рейса изменился — обновите подбор»',
    wrongCrew.status === 409 && /состав/i.test(String(wrongCrew.body?.error?.message ?? '')), `HTTP ${wrongCrew.status}`)

  const append1 = await dealAppend(deal1.id, driverA.id, truckA.id, s1.tripId ?? '')
  const append1body = append1.body as { legId?: string; tripId?: string } | null
  if (append1body?.legId) createdLegs.push(append1body.legId)
  check('Б6. груз в плане «плечом к рейсу» (append): 200, плечо обратки создано',
    append1.ok && !!append1body?.legId, `HTTP ${append1.status}: ${JSON.stringify(append1.body).slice(0, 90)}`)
  const leg1 = append1body?.legId ? await kdb.leg.findUnique({ where: { id: append1body.legId } }) : null
  check('Б7. плечо обратки: type=return, assigned, источник ATI (dealId, cargoSource=ati)',
    leg1?.type === 'return' && leg1?.status === 'assigned' && leg1?.dealId === deal1.id && leg1?.cargoSource === 'ati',
    JSON.stringify({ type: leg1?.type, status: leg1?.status, deal: leg1?.dealId === deal1.id, src: leg1?.cargoSource }))
  check('Б8. слой: 81 «Поиск обратной загрузки» — плечо обратки назначено и выполняется',
    (await row(s1.order.id))?.code === 81, `code=${(await row(s1.order.id))?.code}`)

  const dFeed = await driverApi('GET', '/kontur/api/driver/orders', driverA.id)
  const dOrders = ((dFeed.body as { orders?: { externalId: string; number: string; status: string }[] } | null)?.orders) ?? []
  const mineReturn = dOrders.find((x) => x.externalId === 'ati:PRG-BH-2601')
  check('Б9. лента приложения водителя: обратный груз ATI виден своему водителю',
    dFeed.ok && !!mineReturn && mineReturn.status === 'ASSIGNED',
    mineReturn ? `${mineReturn.number} / ${mineReturn.status}` : `в ленте ${dOrders.length} заявок, обратки нет`)

  // ═══════════ В. ОБРАТКА ВЫПОЛНЯЕТСЯ → 82 → ЗАКРЫТИЕ (81 → 82 → 95) ═══════════
  console.log('\n── В. Второе плечо обратки → COMPLETE_TRIP из приложения → 82 → 95 ──')
  const deal2 = await mkDeal('2602', 880102, 'Краснодар', 'Абинск')
  await dealDocs(deal2.id)
  const append2 = await dealAppend(deal2.id, driverA.id, truckA.id, s1.tripId ?? '')
  const append2body = append2.body as { legId?: string } | null
  if (append2body?.legId) createdLegs.push(append2body.legId)
  check('В1. второе плечо обратки к рейсу: 200; слой остаётся 81 (оба плеча в работе)',
    append2.ok && (await row(s1.order.id))?.code === 81, `HTTP ${append2.status}: code=${(await row(s1.order.id))?.code}`)

  const start1 = await driverAction(driverA.id, 'ati:PRG-BH-2601', 'START_ROUTE')
  check('В2. «начать маршрут» по обратному грузу №1 (приложение): 200 — плечо пошло по лестнице',
    start1.ok && (start1.body as { applied?: boolean } | null)?.applied === true,
    `HTTP ${start1.status}: ${JSON.stringify(start1.body).slice(0, 90)}`)
  check('В2а. слой остаётся 81: обратка в работе — не «выполнена»',
    (await row(s1.order.id))?.code === 81, `code=${(await row(s1.order.id))?.code}`)

  const fin1 = await driverAction(driverA.id, 'ati:PRG-BH-2601', 'COMPLETE_TRIP')
  check('В3. «рейс завершён» по обратному грузу №1 (приложение): 200, лестница пройдена',
    fin1.ok && (fin1.body as { applied?: boolean } | null)?.applied === true,
    `HTTP ${fin1.status}: ${JSON.stringify(fin1.body).slice(0, 90)}`)
  const ret1 = append1body?.legId ? await kdb.leg.findUnique({ where: { id: append1body.legId } }) : null
  const tripA = s1.tripId ? await kdb.trip.findUnique({ where: { id: s1.tripId } }) : null
  check('В4. плечо обратки №1 завершено (completed), рейс ЕЩЁ ЖИВ — основное и второе плечо открыты',
    ret1?.status === 'completed' && tripA?.status === 'active', JSON.stringify({ leg1: ret1?.status, trip: tripA?.status }))
  check('В5. слой: 82 «Обратная загрузка выполнена» — плечо закрыто, состав добирается',
    (await row(s1.order.id))?.code === 82, `code=${(await row(s1.order.id))?.code}`)

  const finMain = await driverAction(driverA.id, `INTAKE-${s1.intake.number}`, 'COMPLETE_TRIP')
  check('В6. «рейс завершён» по основному заказу: 200; слой остаётся 82 (второе плечо открыто)',
    finMain.ok && (await row(s1.order.id))?.code === 82, `HTTP ${finMain.status}: code=${(await row(s1.order.id))?.code}`)

  const start2 = await driverAction(driverA.id, 'ati:PRG-BH-2602', 'START_ROUTE')
  const fin2 = await driverAction(driverA.id, 'ati:PRG-BH-2602', 'COMPLETE_TRIP')
  check('В7. «начать маршрут» + «рейс завершён» по обратному грузу №2: все плечи закрыты, рейс закрыт агрегацией',
    start2.ok && fin2.ok && (fin2.body as { applied?: boolean } | null)?.applied === true,
    `HTTP ${fin2.status}: ${JSON.stringify(fin2.body).slice(0, 90)}`)
  const tripA2 = s1.tripId ? await kdb.trip.findUnique({ where: { id: s1.tripId } }) : null
  check('В8. рейс закрыт (completed); слой: терминальный 95 «Закрыт»',
    tripA2?.status === 'completed' && (await row(s1.order.id))?.code === 95,
    `trip=${tripA2?.status} code=${(await row(s1.order.id))?.code}`)

  const replan = await dealAppend(deal1.id, driverA.id, truckA.id, s1.tripId ?? '')
  check('В9. повторный план в закрытый рейс: 409 «рейс не найден или уже завершён»',
    replan.status === 409, `HTTP ${replan.status}`)

  const ladder1 = ret1
    ? (await kdb.statusEvent.findMany({ where: { legId: ret1.id }, orderBy: { serverTs: 'asc' } })).map((e) => e.status)
    : []
  check('В10. журнал лестницы плеча обратки полный: назначен → подача → погрузка → погружен → в пути → выгрузка → выгружен → завершён',
    JSON.stringify(ladder1) === JSON.stringify(['assigned', 'en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading', 'unloaded', 'completed']),
    ladder1.join(' → '))

  // ═══════════ Г. ЦИКЛ ОБРАТКИ: СНЯЛИ ПЛЕЧО → СНОВА ПОИСК (81) ═══════════
  console.log('\n── Г. Сняли обратку с состава → машина снова в поиске ──')
  const s2 = await bringTo55()
  const deal3 = await mkDeal('2603', 880103, 'Краснодар', 'Абинск')
  await dealDocs(deal3.id)
  const append3 = await dealAppend(deal3.id, driverA.id, truckA.id, s2.tripId ?? '')
  check('Г1. второй заказ: обратка запланирована до выгрузки — код 55 (основной груз везут)',
    append3.ok && (await row(s2.order.id))?.code === 55, `HTTP ${append3.status}: code=${(await row(s2.order.id))?.code}`)
  await unloadMainLeg(s2.tripId ?? '', s2.order.id)
  check('Г2. основной груз выгружен: слой 81 (плечо обратки назначено и выполняется)',
    (await row(s2.order.id))?.code === 81, `code=${(await row(s2.order.id))?.code}`)

  const unplan1 = await dealUnplan(deal3.id)
  const tripB = s2.tripId ? await kdb.trip.findUnique({ where: { id: s2.tripId } }) : null
  const ret3 = s2.tripId ? await kdb.leg.findFirst({ where: { tripId: s2.tripId, type: 'return' } }) : null
  check('Г3. снятие обратки с состава (unplan): 200; плечо отменено, рейс снова «ждёт обратку» (waitingReturn)',
    unplan1.ok && ret3?.status === 'cancelled' && tripB?.waitingReturn === true,
    JSON.stringify({ leg: ret3?.status, waitingReturn: tripB?.waitingReturn }))
  check('Г4. слой: СНОВА 81 — отменённая обратка НЕ «выполнена», машина снова в поиске (регресс: раньше читалось 82)',
    (await row(s2.order.id))?.code === 81, `code=${(await row(s2.order.id))?.code}`)

  const reappend = await dealAppend(deal3.id, driverA.id, truckA.id, s2.tripId ?? '')
  const reappendBody = reappend.body as { legId?: string } | null
  if (reappendBody?.legId) createdLegs.push(reappendBody.legId)
  const tripB2 = s2.tripId ? await kdb.trip.findUnique({ where: { id: s2.tripId } }) : null
  check('Г5. повторный план той же сделки (после снятия): 200, новое плечо; флаг ожидания снят (waitingReturn=false)',
    reappend.ok && tripB2?.waitingReturn === false, `HTTP ${reappend.status}: waiting=${tripB2?.waitingReturn}`)
  check('Г6. слой: 81 (новое плечо обратки в работе)',
    (await row(s2.order.id))?.code === 81, `code=${(await row(s2.order.id))?.code}`)

  const claimLive = await unified('claim', s2.order.id, { claimTarget: 'R1' })
  check('Г7. претензия на живом 81 запрещена: 4xx «только на терминальных»',
    !claimLive.ok && /терминальн/i.test(String(claimLive.body?.error ?? '')), `HTTP ${claimLive.status}`)

  // ═══════════ Д. ПОРОЖНИЙ ВОЗВРАТ (81 → РЕЙС ЗАКРЫТ → 95) ═══════════
  console.log('\n── Д. Обратку не нашли: порожний возврат, рейс закрывается целиком ──')
  const unplan2 = await dealUnplan(deal3.id)
  check('Д1. обратка снова снята: рейс ждёт обратку → слой 81 (машина ждёт на выгрузке)',
    unplan2.ok && (await row(s2.order.id))?.code === 81, `code=${(await row(s2.order.id))?.code}`)
  const finEmpty = await driverAction(driverA.id, `INTAKE-${s2.intake.number}`, 'COMPLETE_TRIP')
  check('Д2. «рейс завершён» по основному заказу (машина уходит на базу порожняком): 200', finEmpty.ok, `HTTP ${finEmpty.status}`)
  const tripB3 = s2.tripId ? await kdb.trip.findUnique({ where: { id: s2.tripId } }) : null
  check('Д3. все плечи закрыты (основное завершено, обратки отменены) → рейс закрыт → слой 95',
    tripB3?.status === 'completed' && (await row(s2.order.id))?.code === 95,
    `trip=${tripB3?.status} code=${(await row(s2.order.id))?.code}`)

  // ═══════════ Е. СРЫВ (96) ИЗ 81 С ЗАПЛАНИРОВАННОЙ ОБРАТКОЙ ═══════════
  console.log('\n── Е. Срыв во время обратного маршрута: откат гасит и плечо обратки ──')
  const s3 = await bringTo55()
  const deal4 = await mkDeal('2604', 880104, 'Краснодар', 'Абинск')
  await dealDocs(deal4.id)
  const append4 = await dealAppend(deal4.id, driverA.id, truckA.id, s3.tripId ?? '')
  if (append4.ok) {
    const b = append4.body as { legId?: string } | null
    if (b?.legId) createdLegs.push(b.legId)
  }
  await unloadMainLeg(s3.tripId ?? '', s3.order.id)
  check('Е1. третий заказ: 81 (выгрузка + запланированная обратка)',
    append4.ok && (await row(s3.order.id))?.code === 81, `code=${(await row(s3.order.id))?.code}`)

  const tear = await unified('tear_off', s3.order.id, { reason: 'vehicle_broken' })
  const tearBody = tear.body as { code?: number; requeued?: boolean; generationHint?: number } | null
  check('Е2. срыв из 81: код 96, заявка возвращена в очередь, подсказка поколения 2',
    tear.ok && tearBody?.code === 96 && tearBody?.requeued === true && tearBody?.generationHint === 2,
    JSON.stringify(tear.body).slice(0, 140))
  const tripC = s3.tripId ? await kdb.trip.findUnique({ where: { id: s3.tripId } }) : null
  const legsC = s3.tripId ? await kdb.leg.findMany({ where: { tripId: s3.tripId } }) : []
  check('Е3. откат: рейс снят, погашены ВСЕ плечи — основное И обратки (обратка на мёртвом рейсе не остаётся)',
    tripC?.status === 'cancelled' && legsC.length === 2 && legsC.every((l) => l.status === 'cancelled'),
    JSON.stringify({ trip: tripC?.status, legs: legsC.map((l) => `${l.type}:${l.status}`) }))
  const order3t = await kdb.order.findUnique({ where: { id: s3.order.id } })
  check('Е4. заказ закрыт терминально (cancelled), слой: код 96, причина «Поломка ТС»',
    order3t?.status === 'cancelled' && (await row(s3.order.id))?.code === 96
    && (await row(s3.order.id))?.cancelReasonLabel === 'Поломка ТС',
    `order=${order3t?.status} code=${(await row(s3.order.id))?.code}`)
  const intake3q = await db.intakeRequest.findUnique({ where: { id: s3.intake.id }, select: { status: true } })
  check('Е5. заявка 1С снова в очереди: pending', intake3q?.status === 'pending', intake3q?.status ?? '—')

  const dist3 = await distributeOwn(s3.intake.id)
  const st3 = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType: 'dispatch_order', entityId: dist3.order.id } },
  })
  check('Е6. повторное распределение = ПОКОЛЕНИЕ 2: parent → сорванный заказ, метка «вернулся из сорванного»',
    st3?.generation === 2 && st3?.parentEntityId === s3.order.id && st3?.draftReason === 'requeued',
    st3 ? `gen=${st3.generation} parent=${st3.parentEntityId === s3.order.id ? 'тот же' : 'ЧУЖОЙ'} draft=${st3.draftReason}` : 'строки слоя нет')

  // ═══════════ Ж. МОДЕЛЬ: СПРАВОЧНИК, ПЕРЕХОДЫ, РЕЗОЛВЕР ═══════════
  console.log('\n── Ж. Справочник и машина состояний: коды 81/82 ──')
  const { UNIFIED_STATUSES, unifiedCanTransition, unifiedBackhaulPhase, unifiedCodeOfOwnOrder } =
    await import('../src/lib/unified-codes')
  const u81 = UNIFIED_STATUSES[81]
  const u82 = UNIFIED_STATUSES[82]
  check('Ж1. справочник: 81 «Поиск обратной загрузки» (зона 5, ветка собственный), 82 «Обратная загрузка выполнена»',
    u81?.label === 'Поиск обратной загрузки' && u81.zone === 5 && u81.track === 'own'
    && u82?.label === 'Обратная загрузка выполнена' && u82.zone === 5 && u82.track === 'own',
    `${u81?.label}/${u82?.label}`)

  const allowed: Array<[number, number]> = [[80, 81], [80, 82], [80, 90], [81, 82], [81, 90], [82, 90], [90, 95], [81, 96], [81, 97], [82, 97], [82, 96]]
  const okMap = allowed.every(([f, t]) => unifiedCanTransition(f, t).ok)
  check('Ж2. переходы прямой карты: 80>81, 80>82, 80>90, 81>82, 81>90, 82>90, 90>95 + срыв/отмена из 81/82',
    okMap, allowed.filter(([f, t]) => !unifiedCanTransition(f, t).ok).map(([f, t]) => `${f}>${t}`).join(', '))
  const forbidden: Array<[number, number]> = [[81, 50], [82, 81], [81, 40], [82, 70], [81, 33], [82, 95]]
  const noMap = forbidden.every(([f, t]) => !unifiedCanTransition(f, t).ok)
  check('Ж3. запреты: назад через точку невозврата (81>50), «обратка не выполнена» назад (82>81), прыжки между ветками',
    noMap, forbidden.filter(([f, t]) => unifiedCanTransition(f, t).ok).map(([f, t]) => `${f}>${t}`).join(', '))
  check('Ж4. терминальные 95/96/97 — без выходов (81/82 живые)',
    !unifiedCanTransition(95, 81).ok && !unifiedCanTransition(96, 82).ok && !unifiedCanTransition(97, 90).ok,
    '')

  // юнит-матрица резолвера фазы обратного маршрута
  const phase = (main: string, returns: string[], waiting: boolean) =>
    unifiedBackhaulPhase('active', main, waiting, returns)
  check('Ж5. резолвер: основное плечо ещё везут — фазы нет (код по лестнице, не 81)',
    phase('en_route', [], false) === null && phase('en_route', ['assigned'], false) === null, '')
  check('Ж6. резолвер: выгружен без обратки — null (80); машина ждёт (waitingReturn) — поиск (81)',
    phase('unloaded', [], false) === null && phase('unloaded', [], true) === 'search', '')
  check('Ж7. резолвер: плечо обратки назначено/в работе — поиск (81); завершено — выполнено (82)',
    phase('unloaded', ['assigned'], false) === 'search' && phase('unloaded', ['en_route'], false) === 'search'
    && phase('unloaded', ['completed'], false) === 'done', '')
  check('Ж8. резолвер: ОТМЕНЁННАЯ обратка — не «выполнена»: с ожиданием — поиск (81), без ожидания — null (80)',
    phase('unloaded', ['cancelled'], true) === 'search' && phase('unloaded', ['cancelled'], false) === null, '')
  check('Ж9. резолвер: среди нескольких плеч — завершённое решает (82), открытое держит поиск (81)',
    phase('unloaded', ['cancelled', 'assigned'], false) === 'search' && phase('unloaded', ['completed', 'assigned'], false) === 'done', '')
  check('Ж10. резолвер: закрытый рейс — фазы нет (95), код заказа 95',
    unifiedBackhaulPhase('completed', 'unloaded', true, ['completed']) === null
    && unifiedCodeOfOwnOrder('planned', 'completed', 'acknowledged', 'unloaded', true, null) === 95, '')

  // ═══════════ З. ЛЕНТА /api/unified ═══════════
  console.log('\n── З. Лента «Статусы заказов»: сводный слой прогона ──')
  const f = await feed()
  const byId = new Map(f.rows.filter((r) => r.entityType === 'dispatch_order').map((r) => [r.entityId, r]))
  check('З1. лента: заказы прогона на верных кодах (95, 95, 96) + поколение 2 на подборе (30)',
    byId.get(s1.order.id)?.code === 95 && byId.get(s2.order.id)?.code === 95
    && byId.get(s3.order.id)?.code === 96 && byId.get(dist3.order.id)?.code === 30,
    [s1.order, s2.order, s3.order, dist3.order].map((x) => byId.get(x.id)?.code ?? '—').join(', '))
  check('З2. поколения: сорванный — 1, его наследник — 2',
    byId.get(s3.order.id)?.generation === 1 && byId.get(dist3.order.id)?.generation === 2,
    `gen: ${byId.get(s3.order.id)?.generation}/${byId.get(dist3.order.id)?.generation}`)
  check('З3. терминальная карточка 96: номер, маршрут, груз',
    !!f.terminalDisplay[s3.order.id] && f.terminalDisplay[s3.order.id]?.route === 'Абинск → Краснодар'
    && f.terminalDisplay[s3.order.id]?.cargo === 'проволока ГОСТ 6722',
    JSON.stringify(f.terminalDisplay[s3.order.id] ?? null).slice(0, 120))
  check('З4. заявка 1С связана с заказом в ленте',
    typeof byId.get(s1.order.id)?.intakeNumber === 'string' && (byId.get(s1.order.id)?.intakeNumber?.length ?? 0) > 0,
    String(byId.get(s1.order.id)?.intakeNumber))

  // ═══════════ ОЧИСТКА ═══════════
  console.log('\n── Очистка стенда: тестовые данные удаляются ──')
  const { left, leftIntakes, leftTrips, leftDeals } = await cleanupTest()
  check('О1. тестовые заказы, рейсы, плечи, сделки, слой, журнал и экипаж удалены',
    left === 0 && leftIntakes === 0 && leftTrips === 0 && leftDeals === 0,
    `осталось: заказов ${left}, рейсов ${leftTrips}, заявок ${leftIntakes}, сделок ${leftDeals}`)

  const demoAfter = await db.request.findMany({
    where: { number: { in: ['Z-2302', 'Z-2303', 'Z-2304'] } },
    select: { number: true, status: true },
  })
  const same = demoBefore.length === demoAfter.length
    && demoBefore.every((b) => demoAfter.find((a) => a.number === b.number && a.status === b.status))
  check('О2. демо-заявки стенда не задеты (Z-2302/2303/2304 без изменений)', same,
    `${demoBefore.map((d) => `${d.number}:${d.status}`).join(' ')} → ${demoAfter.map((d) => `${d.number}:${d.status}`).join(' ')}`)
  const ownAfter = await kdb.order.count()
  check('О3. в разделе собственного парка осталось столько же заказов, сколько было', ownAfter === ownBefore,
    `было ${ownBefore}, стало ${ownAfter}`)
  const dealsAfter = await kdb.atiDeal.count()
  check('О4. в заявках ATI.SU осталось столько же сделок, сколько было', dealsAfter === dealsBefore,
    `было ${dealsBefore}, стало ${dealsAfter}`)

  console.log(`\n══ ИТОГ ПРОГОНА «ОБРАТНЫЙ МАРШРУТ 81/82»: пройдено ${pass}, провалов ${fail} ══`)
  if (failures.length) {
    for (const x of failures) console.log(`  ✗ ${x}`)
    process.exitCode = 1
  }
}

/** Удаление всех тестовых сущностей прогона (создаются и убираются самим скриптом). */
async function cleanupTest(): Promise<{ left: number; leftIntakes: number; leftTrips: number; leftDeals: number }> {
  // сделки ATI: журнал шагов → сами сделки
  if (createdDeals.length) {
    await kdb.atiDealEvent.deleteMany({ where: { dealId: { in: createdDeals } } })
    await kdb.atiDeal.deleteMany({ where: { id: { in: createdDeals } } })
  }
  // диспетчерский контур: плечи → события → рейсы → заказы (+ устройство приложения)
  const allTripIds = new Set(createdTrips)
  if (createdOrders.length) {
    const legs = await kdb.leg.findMany({ where: { orderId: { in: createdOrders } }, select: { id: true, tripId: true } })
    for (const l of legs) { createdLegs.push(l.id); allTripIds.add(l.tripId) }
  }
  if (allTripIds.size) {
    const tripLegs = await kdb.leg.findMany({ where: { tripId: { in: [...allTripIds] } }, select: { id: true } })
    for (const l of tripLegs) createdLegs.push(l.id)
    await kdb.statusEvent.deleteMany({ where: { legId: { in: [...new Set(createdLegs)] } } })
    await kdb.tripEvent.deleteMany({ where: { tripId: { in: [...allTripIds] } } })
    await kdb.leg.deleteMany({ where: { id: { in: [...new Set(createdLegs)] } } })
    for (const d of createdDrivers) await kdb.device.deleteMany({ where: { id: `app-${d.slice(0, 12)}` } })
    await kdb.trip.deleteMany({ where: { id: { in: [...allTripIds] } } })
  }
  if (createdOrders.length) await kdb.order.deleteMany({ where: { id: { in: createdOrders } } })
  // слой платформы: строки, журнал, уведомления
  if (createdOrders.length) {
    await db.unifiedOrderState.deleteMany({ where: { entityType: 'dispatch_order', entityId: { in: createdOrders } } })
    await db.notification.deleteMany({ where: { requestId: { in: createdOrders } } })
    await db.platformLog.deleteMany({
      where: {
        OR: [
          { contour: 'dispatcher', objectId: { in: [...createdTrips, ...createdLegs, ...createdOrders, ...createdDrivers, ...createdTrucks, ...createdDeals] } },
          {
            source: { in: ['api/intake', 'lib/unified-state', 'api/unified/action'] },
            createdAt: { gte: startedAt },
          },
        ],
      },
    })
  }
  if (createdIntakes.length) await db.intakeRequest.deleteMany({ where: { id: { in: createdIntakes } } })
  if (createdTrucks.length) await db.truck.deleteMany({ where: { id: { in: createdTrucks } } })
  if (createdDrivers.length) await db.driver.deleteMany({ where: { id: { in: createdDrivers } } })
  const left = await kdb.order.count({ where: { id: { in: createdOrders } } })
  const leftTrips = allTripIds.size ? await kdb.trip.count({ where: { id: { in: [...allTripIds] } } }) : 0
  const leftIntakes = await db.intakeRequest.count({ where: { id: { in: createdIntakes } } })
  const leftDeals = createdDeals.length ? await kdb.atiDeal.count({ where: { id: { in: createdDeals } } }) : 0
  return { left, leftIntakes, leftTrips, leftDeals }
}

main()
  .catch(async (e) => {
    console.error('Прогон не отработал:', e)
    console.log('\n── Аварийная очистка тестовых данных ──')
    const c = await cleanupTest().catch(() => ({ left: -1, leftIntakes: -1, leftTrips: -1, leftDeals: -1 }))
    console.log(`очищено: осталось заказов ${c.left}, рейсов ${c.leftTrips}, заявок ${c.leftIntakes}, сделок ${c.leftDeals}`)
    process.exitCode = 1
  })
  .finally(async () => { await db.$disconnect(); await kdb.$disconnect() })
