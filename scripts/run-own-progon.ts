#!/usr/bin/env bun
/**
 * ПРОГОН «СОБСТВЕННЫЙ ПАРК» — единая система статусов v2 на живом стенде АЭМЗ ПОТОК (:3100).
 *
 * Полный контур ветки собственного транспорта через реальные API стенда:
 *   А. Приём и распределение: заявка из 1С (10) → распределена (20) → заказ
 *      без состава (30 «Подбор экипажа»)
 *   Б. Подбор экипажа: негативы назначения (без состава, состав занят,
 *      повторное назначение) → состав назначен, задание в приложении (32);
 *      лента приложения водителя видит заказ
 *   В. Подтверждение водителя: чужой водитель отвергнут, свой ACCEPT →
 *      схождение веток в 50 «Исполнитель назначен» (31/33 — переходные узлы:
 *      назначение = мгновенная отправка задания, ack + плечо «assigned» = 50)
 *   Г. Петли до 50: 32→30 «экипаж отвалился» + повторное назначение;
 *      петля с 50 запрещена (точка невозврата); петля не для своего транспорта
 *   Д. Полный цикл: подача ТС (55, живой START_ROUTE) → лестница исполнения
 *      водителем (60→65→70→75→80) → закрыт (95); срыв закрытого запрещён
 *   Е. Срыв (96) из 70 «в пути»: откат рейса, заявка 1С в очередь, поколение 2 (parent_id)
 *   Ж. Отмена (97): два класса причин на собственном транспорте
 *   З. Претензионный слой R1→R2→R3 только на терминальных, перепрыгивания запрещены
 *   И. Лента /api/unified: коды собственного парка, поколения, терминальные карточки
 *
 * Подготовительные шаги (setup), не относящиеся к предмету прогона:
 *   - тестовый экипаж собственного парка (водитель + ТС у служебного
 *     перевозчика «АЭМЗ — собственный парк») создаётся и удаляется самим скриптом;
 *   - статус «в пути» (70) выставляется напрямую в плече: пошаговое продвижение
 *     по лестнице из приложения — только до конца (COMPLETE_TRIP проводит всю
 *     лестницу разом), разбор промежуточных шагов — в секции Д по журналу.
 *
 * Запуск: DATABASE_URL=file:$(pwd)/db/custom.db bun scripts/run-own-progon.ts
 * Тестовые данные создаются и удаляются в конце; демо-заявки стенда не затрагиваются.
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

async function newIntake(suffix: string) {
  const res = await api('POST', '/api/intake', {
    customer: 'Прогон статусов', cargo: 'проволока ГОСТ 6722', tonnage: 20,
    fromPoint: 'Абинск', toPoint: 'Краснодар', truckType: 'Тент', rate: 4800,
    loadDate: '22.12.2026', loadWindow: '08:00–12:00',
    comment: `Прогон единой системы статусов, собственный парк (${suffix})`,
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

async function main() {
  console.log(`ПРОГОН «СОБСТВЕННЫЙ ПАРК» · единая система статусов v2 · ${new Date().toLocaleString('ru-RU')}`)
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
  const [driverA, truckA] = [await mkDriver('Прогонов Прогон Прогонович', '+7 900 000-00-01'), await mkTruck('КАМАЗ 5490 НЕО', 'ТР 00001 26')]
  const [driverB, truckB] = [await mkDriver('Прогонов Прогон Прогоновна', '+7 900 000-00-02'), await mkTruck('MAN TGX 18.440', 'ТР 00002 26')]
  console.log('setup: тестовый экипаж собственного парка (2 водителя + 2 тягача у перевозчика «АЭМЗ — собственный парк»)\n')

  const demoBefore = await db.request.findMany({
    where: { number: { in: ['Z-2302', 'Z-2303', 'Z-2304'] } },
    select: { number: true, status: true },
  })
  const ownBefore = await kdb.order.count()

  // ═══════════ А. ПРИЁМ И РАСПРЕДЕЛЕНИЕ (10 → 20 → 30) ═══════════
  console.log('\n── А. Заявка из 1С → очередь → распределение в собственный парк ──')
  const intake1 = await newIntake('А: приём')
  check('А1. заявка из 1С в очереди потока (позиция 10 НОВЫЙ): status=pending', intake1.status === 'pending', intake1.status)

  const dist1 = await distributeOwn(intake1.id)
  check('А2. распределение target=own → 200, заказ создан', dist1.order?.id != null, JSON.stringify(dist1).slice(0, 120))
  const order1 = dist1.order
  const o1 = await kdb.order.findUnique({ where: { id: order1.id } })
  check('А3. заказ собственного парка без состава: status=new → позиция 30 «Подбор экипажа»', o1?.status === 'new', o1?.status ?? '—')
  const intake1db = await db.intakeRequest.findUnique({ where: { id: intake1.id }, select: { status: true } })
  check('А4. заявка потока распределена (позиция 20 РАСПРЕДЕЛЁН): status=own', intake1db?.status === 'own', intake1db?.status ?? '—')
  const rowA = await row(order1.id)
  check('А5. слой: код 30, поколение 1, метка причины не стоит',
    rowA?.code === 30 && rowA?.generation === 1 && rowA?.draftReason == null,
    rowA ? `code=${rowA.code} gen=${rowA.generation} draft=${rowA.draftReason}` : 'строки слоя нет')
  const reroute = await api('POST', `/api/intake/${intake1.id}`, { target: 'own' }, admin)
  check('А6. повторное распределение уже распределённой заявки: 4xx платформы', !reroute.ok, `HTTP ${reroute.status}`)

  // ═══════════ Б. ПОДБОР ЭКИПАЖА (30 → 31 → 32) ═══════════
  console.log('\n── Б. Назначение состава: негативы → задание ушло в приложение ──')
  const n1 = await plan(order1.id, '', truckA.id)
  check('Б1. назначение без водителя: 4xx «Выберите ТС и водителя»',
    !n1.ok && /Выберите ТС и водителя/.test(String(n1.body?.error?.message ?? n1.body?.error ?? '')), `HTTP ${n1.status}: ${JSON.stringify(n1.body).slice(0, 90)}`)
  const n2 = await plan(order1.id, driverA.id, 'несуществующий-тс')
  check('Б2. назначение с чужим ТС: 4xx «ТС должен принадлежать собственному парку»',
    !n2.ok && /собственн[а-я]* парк/i.test(String(n2.body?.error?.message ?? '')), `HTTP ${n2.status}`)

  const plan1 = await plan(order1.id, driverA.id, truckA.id)
  check('Б3. назначение состава: 200, рейс создан', plan1.ok, `HTTP ${plan1.status}: ${JSON.stringify(plan1.body).slice(0, 90)}`)
  const trip1Id = (plan1.body as { tripId?: string } | null)?.tripId ?? null
  if (trip1Id) createdTrips.push(trip1Id)
  const trip1 = trip1Id ? await kdb.trip.findUnique({ where: { id: trip1Id } }) : null
  check('Б4. рейс активен, задание ждёт подтверждения: status=active, ackStatus=pending',
    trip1?.status === 'active' && trip1?.ackStatus === 'pending', JSON.stringify({ status: trip1?.status, ack: trip1?.ackStatus }))
  const order1p = await kdb.order.findUnique({ where: { id: order1.id } })
  check('Б5. заказ переведён в работу: status=planned', order1p?.status === 'planned', order1p?.status ?? '—')
  const rowB = await row(order1.id)
  check('Б6. слой: код 32 «Задание отправлено» (в приложении водителя, ждём ack)',
    rowB?.code === 32, rowB ? `code=${rowB.code} (${rowB.label})` : '—')

  const dFeed = await driverApi('GET', '/kontur/api/driver/orders', driverA.id)
  const dOrders = ((dFeed.body as { orders?: { externalId: string; status: string; vehicle: string }[] } | null)?.orders) ?? []
  const mine = dOrders.find((x) => x.externalId === `INTAKE-${intake1.number}`)
  check('Б7. лента приложения водителя: заказ доставлен своему водителю, ждёт подтверждения (DISPATCH)',
    dFeed.ok && !!mine && mine.status === 'DISPATCH' && mine.vehicle.includes('КАМАЗ'),
    mine ? `${mine.status} / ${mine.vehicle}` : `в ленте ${dOrders.length} заявок, своей нет`)

  const intake2 = await newIntake('Б: занятость')
  const order2 = (await distributeOwn(intake2.id)).order
  const busy = await plan(order2.id, driverA.id, truckA.id)
  check('Б8. занятый состав (водитель/тягач в активном рейсе): 4xx «выберите свободные»',
    !busy.ok && /уже в активном рейсе/.test(String(busy.body?.error?.message ?? '')), `HTTP ${busy.status}`)

  // ═══════════ В. ПОДТВЕРЖДЕНИЕ ВОДИТЕЛЯ (32 → 33 → 50) ═══════════
  console.log('\n── В. Водитель подтверждает задание в приложении ──')
  const ackWrong = await driverApi('POST', '/kontur/api/driver/orders', driverB.id, { orderId: intake1.number, action: 'ACCEPT' })
  check('В1. подтверждение чужим водителем: 403 «Заказ назначен другому водителю»',
    ackWrong.status === 403, `HTTP ${ackWrong.status}: ${JSON.stringify(ackWrong.body).slice(0, 90)}`)
  const ack = await driverApi('POST', '/kontur/api/driver/orders', driverA.id, { orderId: intake1.number, action: 'ACCEPT' })
  check('В2. свой водитель подтвердил задание (ACCEPT): 200', ack.ok, `HTTP ${ack.status}`)
  const trip1ack = trip1Id ? await kdb.trip.findUnique({ where: { id: trip1Id } }) : null
  check('В3. подтверждение зафиксировано: ackStatus=acknowledged', trip1ack?.ackStatus === 'acknowledged', trip1ack?.ackStatus ?? '—')
  const rowC = await row(order1.id)
  check('В4. слой: код 50 «Исполнитель назначен» — точка схождения веток (33 «принято» переходно: ack + плечо)',
    rowC?.code === 50, rowC ? `code=${rowC.code} (${rowC.label})` : '—')
  const ackEvent = trip1Id ? await kdb.tripEvent.findFirst({ where: { tripId: trip1Id, type: 'confirmed' } }) : null
  check('В5. журнал: событие подтверждения рейса (confirmed, via driver-app)', !!ackEvent)

  // ═══════════ Г. ПЕТЛИ ДО 50 И ЗАПРЕТЫ МАШИНЫ СОСТОЯНИЙ ═══════════
  console.log('\n── Г. Петля 32→30 «экипаж отвалился» + запреты машины состояний ──')
  const plan2 = await plan(order2.id, driverB.id, truckB.id)
  check('Г1. второму заказу назначен второй состав (свободный): 200', plan2.ok, `HTTP ${plan2.status}`)
  const trip2Id = (plan2.body as { tripId?: string } | null)?.tripId ?? null
  if (trip2Id) createdTrips.push(trip2Id)
  check('Г2. слой: заказ 2 на коде 32', (await row(order2.id))?.code === 32, `code=${(await row(order2.id))?.code}`)

  const loop = await unified('loop_crew', order2.id, { reason: 'Экипаж недоступен' })
  check('Г3. петля 32→30 «экипаж отвалился до принятия задания»: 200, плечо мёртвого рейса погашено',
    loop.ok && loop.body?.code === 30, JSON.stringify(loop.body).slice(0, 90))
  const order2db = await kdb.order.findUnique({ where: { id: order2.id } })
  const trip2db = trip2Id ? await kdb.trip.findUnique({ where: { id: trip2Id } }) : null
  const deadLeg = trip2Id ? await kdb.leg.findFirst({ where: { tripId: trip2Id, status: 'cancelled' } }) : null
  check('Г4. откат: заказ снова «новый» (подбор), рейс снят, плечо погашено',
    order2db?.status === 'new' && trip2db?.status === 'cancelled' && !!deadLeg,
    JSON.stringify({ order: order2db?.status, trip: trip2db?.status, leg: deadLeg?.status ?? 'жив' }))
  check('Г5. слой: код 30 «Подбор экипажа»', (await row(order2.id))?.code === 30, `code=${(await row(order2.id))?.code}`)

  const plan2b = await plan(order2.id, driverB.id, truckB.id)
  check('Г6. повторное назначение после петли (состав освободился): 200', plan2b.ok, `HTTP ${plan2.status}`)
  const trip2bId = (plan2b.body as { tripId?: string } | null)?.tripId ?? null
  if (trip2bId) createdTrips.push(trip2bId)
  const planTwice = await plan(order2.id, driverB.id, truckB.id)
  check('Г7. повторное назначение уже назначенному заказу: 4xx «только новому заказу»',
    !planTwice.ok, `HTTP ${planTwice.status}: ${JSON.stringify(planTwice.body).slice(0, 80)}`)
  const ack2 = await driverApi('POST', '/kontur/api/driver/orders', driverB.id, { orderId: intake2.number, action: 'ACCEPT' })
  check('Г8. второй заказ подтверждён водителем (живое плечо, не мёртвый рейс петли): код 50',
    ack2.ok && (await row(order2.id))?.code === 50, `HTTP ${ack2.status}: code=${(await row(order2.id))?.code}`)

  const loopAfter50 = await unified('loop_crew', order2.id, { reason: 'проверка' })
  check('Г9. петля с 50 запрещена (точка невозврата): 4xx «до кода 33 включительно»',
    !loopAfter50.ok && /33/.test(String(loopAfter50.body?.error ?? '')), `HTTP ${loopAfter50.status}: ${String(loopAfter50.body?.error).slice(0, 90)}`)
  const loopForeign = await api('POST', '/api/unified/action', { entityType: 'request', entityId: order2.id, action: 'loop_crew' }, admin)
  check('Г10. петля подбора — только собственный транспорт: 4xx', !loopForeign.ok, `HTTP ${loopForeign.status}`)
  const draftForeign = await unified('carrier_back_draft', order2.id)
  check('Г11. возврат в черновик — только привлечённый транспорт: 4xx',
    !draftForeign.ok && /привлечённого/.test(String(draftForeign.body?.error ?? '')), `HTTP ${draftForeign.status}`)
  const claimLive = await unified('claim', order2.id, { claimTarget: 'R1' })
  check('Г12. претензия на живом заказе (50) запрещена: 4xx «только на терминальных»',
    !claimLive.ok && /терминальн/i.test(String(claimLive.body?.error ?? '')), `HTTP ${claimLive.status}`)

  // ═══════════ Д. ПОЛНЫЙ ЦИКЛ ДО ЗАКРЫТИЯ (50 → 55 → … → 95) ═══════════
  console.log('\n── Д. Полный цикл: подача → лестница исполнения водителем → закрыт ──')
  const start = await driverApi('POST', '/kontur/api/driver/orders', driverA.id, { orderId: intake1.number, action: 'START_ROUTE' })
  check('Д1. «начать маршрут» из приложения: 200', start.ok, `HTTP ${start.status}`)
  const rowD1 = await row(order1.id)
  check('Д2. слой: код 55 «Подача ТС» — машина выехала на погрузку',
    rowD1?.code === 55, rowD1 ? `code=${rowD1.code} (${rowD1.label})` : '—')

  const finish = await driverApi('POST', '/kontur/api/driver/orders', driverA.id, { orderId: intake1.number, action: 'COMPLETE_TRIP' })
  check('Д3. «рейс завершён» из приложения: 200', finish.ok, `HTTP ${finish.status}: ${JSON.stringify(finish.body).slice(0, 90)}`)
  const leg1 = trip1Id ? await kdb.leg.findFirst({ where: { tripId: trip1Id, type: 'main' } }) : null
  if (leg1) createdLegs.push(leg1.id)
  check('Д4. плечо проведено по лестнице до «Завершён»: leg=completed',
    leg1?.status === 'completed', leg1?.status ?? '—')
  const trip1done = trip1Id ? await kdb.trip.findUnique({ where: { id: trip1Id } }) : null
  check('Д5. рейс закрыт агрегацией (все плечи завершены): trip=completed', trip1done?.status === 'completed', trip1done?.status ?? '—')
  const rowD2 = await row(order1.id)
  check('Д6. слой: терминальная позиция 95 «Закрыт»',
    rowD2?.code === 95, rowD2 ? `code=${rowD2.code} (${rowD2.label})` : '—')

  // лестница по журналу: каждый шаг водителя применён и отображается кодом справочника
  const { unifiedCodeOfLeg } = await import('../src/lib/unified-codes')
  const ladderEvents = leg1
    ? await kdb.statusEvent.findMany({ where: { legId: leg1.id }, orderBy: { serverTs: 'asc' } })
    : []
  const ladder = ladderEvents.map((e) => e.status)
  const expect = ['assigned', 'en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading', 'unloaded', 'completed']
  check('Д7. журнал лестницы полный: назначен → подача → погрузка → погружен → в пути → выгрузка → выгружен → завершён',
    JSON.stringify(ladder) === JSON.stringify(expect), ladder.join(' → '))
  const codes = ladder.slice(1).map((s) => unifiedCodeOfLeg(s, s === 'completed'))
  check('Д8. каждый шаг лестницы — позиция справочника: 55 → 60 → 65 → 70 → 75 → 80 → 95',
    JSON.stringify(codes) === JSON.stringify([55, 60, 65, 70, 75, 80, 95]), codes.join(' → '))

  const tearClosed = await unified('tear_off', order1.id, { reason: 'no_show' })
  check('Д9. срыв закрытого (95) запрещён: 4xx «терминальный — выходов нет»',
    !tearClosed.ok && /терминальн/i.test(String(tearClosed.body?.error ?? '')), `HTTP ${tearClosed.status}`)

  // ═══════════ Е. СРЫВ (96) ИЗ 70 С ОТКАТОМ И ПОКОЛЕНИЕМ 2 ═══════════
  console.log('\n── Е. Срыв в пути: откат рейса, заявка 1С в очередь, поколение 2 ──')
  // [setup] плечо «в пути» (70): пошаговый канал из приложения продвигает только до
  // конца рейса, поэтому движение фиксируем напрямую — тот же статус, что пишет processDriverEvent
  if (trip2bId) {
    const leg2 = await kdb.leg.findFirst({ where: { tripId: trip2bId, type: 'main' } })
    if (leg2) {
      createdLegs.push(leg2.id)
      await kdb.leg.update({ where: { id: leg2.id }, data: { status: 'en_route' } })
      await kdb.statusEvent.create({ data: { legId: leg2.id, status: 'en_route', actorRole: 'driver', result: 'applied' } })
    }
    await new Promise((r2) => setTimeout(r2, 150))
  }
  const rowE0 = await row(order2.id)
  check('Е1. [setup] машина в пути: слой видит код 70 «В пути»',
    rowE0?.code === 70, rowE0 ? `code=${rowE0.code} (${rowE0.label})` : '—')

  const tear = await unified('tear_off', order2.id, { reason: 'vehicle_broken' })
  const tearBody = tear.body as { code?: number; requeued?: boolean; generationHint?: number } | null
  check('Е2. срыв из 70: код 96, заявка возвращена в очередь, подсказка поколения 2',
    tear.ok && tearBody?.code === 96 && tearBody?.requeued === true && tearBody?.generationHint === 2,
    JSON.stringify(tear.body).slice(0, 140))
  const order2t = await kdb.order.findUnique({ where: { id: order2.id } })
  const trip2t = trip2bId ? await kdb.trip.findUnique({ where: { id: trip2bId } }) : null
  check('Е3. откат внутри заказа: заказ закрыт терминально (cancelled, как DELETED у привлечённого), рейс снят, задание аннулировано',
    order2t?.status === 'cancelled' && trip2t?.status === 'cancelled', JSON.stringify({ order: order2t?.status, trip: trip2t?.status }))
  const rowE = await row(order2.id)
  check('Е4. слой: код 96 (терминальный), причина «Поломка ТС»',
    rowE?.code === 96 && rowE?.terminalCode === 96 && rowE?.cancelReasonLabel === 'Поломка ТС',
    rowE ? `code=${rowE.code} terminal=${rowE.terminalCode} reason=${rowE.cancelReasonLabel}` : '—')
  const intake2q = await db.intakeRequest.findUnique({ where: { id: intake2.id }, select: { status: true } })
  check('Е5. заявка 1С снова в очереди распределения: pending', intake2q?.status === 'pending', intake2q?.status ?? '—')

  const dist2 = await distributeOwn(intake2.id)
  const order2b = dist2.order
  const st2b = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType: 'dispatch_order', entityId: order2b.id } },
  })
  check('Е6. повторное распределение = ПОКОЛЕНИЕ 2: parent → сорванный заказ, метка «вернулся из сорванного»',
    st2b?.generation === 2 && st2b?.parentEntityId === order2.id && st2b?.draftReason === 'requeued',
    st2b ? `gen=${st2b.generation} parent=${st2b.parentEntityId === order2.id ? 'тот же' : 'ЧУЖОЙ'} draft=${st2b.draftReason}` : 'строки слоя нет')
  check('Е7. слой: поколение 2 в ленте', (await row(order2b.id))?.generation === 2, `gen=${(await row(order2b.id))?.generation}`)

  // ═══════════ Ж. ОТМЕНА (97): ДВА КЛАССА ПРИЧИН ═══════════
  console.log('\n── Ж. Отмена: класс причины решает судьбу заявки 1С ──')
  const cancel1 = await unified('cancel', order2b.id, { reason: 'client_cancelled' })
  const c1 = cancel1.body as { code?: number; requeued?: boolean } | null
  check('Ж1. отмена «отменил заказчик» (потребность исчезла): код 97, БЕЗ возврата заявки',
    cancel1.ok && c1?.code === 97 && c1?.requeued === false, JSON.stringify(cancel1.body).slice(0, 140))
  const intake2c = await db.intakeRequest.findUnique({ where: { id: intake2.id }, select: { status: true } })
  check('Ж2. заявка 1С не в очереди: status=own', intake2c?.status === 'own', intake2c?.status ?? '—')
  const rowF = await row(order2b.id)
  check('Ж3. слой: код 97, причина «Отменил заказчик»',
    rowF?.code === 97 && rowF?.terminalCode === 97 && rowF?.cancelReasonLabel === 'Отменил заказчик',
    rowF ? `code=${rowF.code} reason=${rowF.cancelReasonLabel}` : '—')

  const intake3 = await newIntake('Ж: экипаж')
  const order3 = (await distributeOwn(intake3.id)).order
  const tear30 = await unified('tear_off', order3.id, { reason: 'no_show' })
  check('Ж4. срыв до 50 запрещён (из 30 «подбор экипажа»): 4xx «исполнитель ещё не назначен»',
    !tear30.ok && /Срыв невозможен|ещё не назначен/i.test(String(tear30.body?.error ?? '')), `HTTP ${tear30.status}: ${String(tear30.body?.error).slice(0, 90)}`)
  const cancel2 = await unified('cancel', order3.id, { reason: 'crew_unavailable' })
  const c2 = cancel2.body as { code?: number; requeued?: boolean } | null
  check('Ж5. отмена «экипаж недоступен» (проблема исполнения): код 97, заявка ВОЗВРАЩЕНА',
    cancel2.ok && c2?.code === 97 && c2?.requeued === true, JSON.stringify(cancel2.body).slice(0, 140))
  const intake3q = await db.intakeRequest.findUnique({ where: { id: intake3.id }, select: { status: true } })
  check('Ж6. заявка 1С в очереди: pending', intake3q?.status === 'pending', intake3q?.status ?? '—')
  const order3b = (await distributeOwn(intake3.id)).order
  const st3b = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType: 'dispatch_order', entityId: order3b.id } },
  })
  check('Ж7. новое поколение 2: parent → отменённый заказ, метка «вернулся»',
    st3b?.generation === 2 && st3b?.parentEntityId === order3.id && st3b?.draftReason === 'requeued',
    st3b ? `gen=${st3b.generation} parent=${st3b.parentEntityId === order3.id ? 'тот же' : 'ЧУЖОЙ'} draft=${st3b.draftReason}` : '—')

  // ═══════════ З. ПРЕТЕНЗИОННЫЙ СЛОЙ R1–R4 НА ТЕРМИНАЛЬНЫХ ═══════════
  console.log('\n── З. Претензионный слой (только на терминальных) ──')
  const cl1 = await unified('claim', order2.id, { claimTarget: 'R1' })
  check('З1. на сорванном заказе претензия выставлена: R1',
    cl1.ok && cl1.body?.claimState === 'R1', JSON.stringify(cl1.body).slice(0, 100))
  const clSkip = await unified('claim', order2.id, { claimTarget: 'R3' })
  check('З2. перепрыгнуть R1→R3 нельзя: 4xx', !clSkip.ok, `HTTP ${clSkip.status}`)
  const cl2 = await unified('claim', order2.id, { claimTarget: 'R2' })
  check('З3. претензия в работе: R2', cl2.ok && cl2.body?.claimState === 'R2', JSON.stringify(cl2.body).slice(0, 100))
  const cl3 = await unified('claim', order2.id, { claimTarget: 'R3' })
  check('З4. претензия удовлетворена: R3', cl3.ok && cl3.body?.claimState === 'R3', JSON.stringify(cl3.body).slice(0, 100))
  const cl4 = await unified('claim', order2.id, { claimTarget: 'R4' })
  check('З5. после R3 переходов нет: R4 отклонён', !cl4.ok, `HTTP ${cl4.status}`)
  const rowG = await row(order2.id)
  check('З6. слой: claimState=R3, подпись «Претензия удовлетворена»',
    rowG?.claimState === 'R3' && rowG?.claimLabel === 'Претензия удовлетворена', rowG ? `${rowG.claimState} / ${rowG.claimLabel}` : '—')
  const clLive2 = await unified('claim', order3b.id, { claimTarget: 'R1' })
  check('З7. претензия на живом заказе (поколение 2, код 30) запрещена: 4xx', !clLive2.ok, `HTTP ${clLive2.status}`)

  // ═══════════ И. ЛЕНТА /api/unified ═══════════
  console.log('\n── И. Лента «Статусы заказов»: сводный слой собственного парка ──')
  const f = await feed()
  const own = f.rows.filter((r) => r.entityType === 'dispatch_order')
  const byId = new Map(own.map((r) => [r.entityId, r]))
  check('И1. лента содержит все 5 заказов прогона с верными кодами (95, 96, 97, 97, 30)',
    byId.get(order1.id)?.code === 95 && byId.get(order2.id)?.code === 96
    && byId.get(order2b.id)?.code === 97 && byId.get(order3.id)?.code === 97
    && byId.get(order3b.id)?.code === 30,
    [order1, order2, order2b, order3, order3b].map((x) => byId.get(x.id)?.code ?? '—').join(', '))
  check('И2. терминальные карточки 96/97 в ленте: номер, маршрут, груз',
    !!f.terminalDisplay[order2.id] && !!f.terminalDisplay[order2b.id] && !!f.terminalDisplay[order3.id]
    && f.terminalDisplay[order2.id]?.route === 'Абинск → Краснодар'
    && f.terminalDisplay[order2.id]?.cargo === 'проволока ГОСТ 6722',
    JSON.stringify(f.terminalDisplay[order2.id] ?? null).slice(0, 120))
  check('И3. поколения в ленте: сорванный 96 — 1, его наследник 97 — 2, вторая цепочка — 2',
    byId.get(order2.id)?.generation === 1 && byId.get(order2b.id)?.generation === 2 && byId.get(order3b.id)?.generation === 2,
    `gen: ${byId.get(order2.id)?.generation}/${byId.get(order2b.id)?.generation}/${byId.get(order3b.id)?.generation}`)
  const linked = byId.get(order1.id)?.intakeNumber
  check('И4. заявка потока связана с заказом в ленте (номер заявки 1С)',
    typeof linked === 'string' && linked.length > 0, String(linked))
  check('И5. претензия видна в ленте терминальной карточки (R3 на сорванном)',
    byId.get(order2.id)?.claimState === 'R3', byId.get(order2.id)?.claimState ?? '—')

  // ═══════════ ОЧИСТКА ═══════════
  console.log('\n── Очистка стенда: тестовые данные удаляются ──')
  const { left, leftIntakes, leftTrips } = await cleanupTest()
  check('О1. тестовые заказы, рейсы, плечи, слой, журнал и экипаж удалены',
    left === 0 && leftIntakes === 0 && leftTrips === 0, `осталось: заказов ${left}, рейсов ${leftTrips}, заявок ${leftIntakes}`)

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

  console.log(`\n══ ИТОГ ПРОГОНА «СОБСТВЕННЫЙ ПАРК»: пройдено ${pass}, провалов ${fail} ══`)
  if (failures.length) {
    for (const x of failures) console.log(`  ✗ ${x}`)
    process.exitCode = 1
  }
}

/** Удаление всех тестовых сущностей прогона (создаются и убираются самим скриптом). */
async function cleanupTest(): Promise<{ left: number; leftIntakes: number; leftTrips: number }> {
  // диспетчерский контур: плечи → события → рейсы → заказы (+ устройство приложения)
  if (createdLegs.length) await kdb.statusEvent.deleteMany({ where: { legId: { in: createdLegs } } })
  if (createdTrips.length) {
    await kdb.tripEvent.deleteMany({ where: { tripId: { in: createdTrips } } })
    await kdb.leg.deleteMany({ where: { tripId: { in: createdTrips } } })
    for (const d of createdDrivers) await kdb.device.deleteMany({ where: { id: `app-${d.slice(0, 12)}` } })
    await kdb.trip.deleteMany({ where: { id: { in: createdTrips } } })
  }
  // страховка: плечи/события всех рейсов тестовых заказов (петли создавали новые рейсы)
  if (createdOrders.length) {
    const legs = await kdb.leg.findMany({ where: { orderId: { in: createdOrders } }, select: { id: true, tripId: true } })
    const tripIds = [...new Set(legs.map((l) => l.tripId))]
    if (legs.length) await kdb.statusEvent.deleteMany({ where: { legId: { in: legs.map((l) => l.id) } } })
    if (tripIds.length) {
      await kdb.tripEvent.deleteMany({ where: { tripId: { in: tripIds } } })
      await kdb.leg.deleteMany({ where: { tripId: { in: tripIds } } })
      await kdb.trip.deleteMany({ where: { id: { in: tripIds } } })
    }
    await kdb.order.deleteMany({ where: { id: { in: createdOrders } } })
  }
  // слой платформы: строки, журнал, уведомления
  if (createdOrders.length) {
    await db.unifiedOrderState.deleteMany({ where: { entityType: 'dispatch_order', entityId: { in: createdOrders } } })
    await db.notification.deleteMany({ where: { requestId: { in: createdOrders } } })
    await db.platformLog.deleteMany({
      where: {
        OR: [
          { contour: 'dispatcher', objectId: { in: [...createdTrips, ...createdLegs, ...createdOrders, ...createdDrivers, ...createdTrucks] } },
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
  const leftTrips = createdTrips.length ? await kdb.trip.count({ where: { id: { in: createdTrips } } }) : 0
  const leftIntakes = await db.intakeRequest.count({ where: { id: { in: createdIntakes } } })
  return { left, leftIntakes, leftTrips }
}

main()
  .catch(async (e) => {
    console.error('Прогон не отработал:', e)
    console.log('\n── Аварийная очистка тестовых данных ──')
    const c = await cleanupTest().catch(() => ({ left: -1, leftIntakes: -1, leftTrips: -1 }))
    console.log(`очищено: осталось заказов ${c.left}, рейсов ${c.leftTrips}, заявок ${c.leftIntakes}`)
    process.exitCode = 1
  })
  .finally(async () => { await db.$disconnect(); await kdb.$disconnect() })
