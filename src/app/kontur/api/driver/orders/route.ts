import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { processDriverEvent } from '@/lib/kontur/engine'
import { notifyLive } from '@/lib/notify'
import { coordsFromGeoJson, waypointsFromJson } from '@/lib/kontur/yandex-route'

export const dynamic = 'force-dynamic'

function formatWindow(d: Date | null): string {
  if (!d) return 'по прибытии'
  return d.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow',
  })
}

/**
 * Лента заявок для модуля водителя (PWA/APK). Это диспетчерская платформы:
 * рейс → плечо → заявка. Водитель получает только свои рейсы; чужой
 * X-Driver-Id не раскрывает данные.
 *
 * Демо-водитель приложения пока не заведён в DispatchDriver, поэтому для него
 * возвращается пустая лента — клиент остаётся на офлайн-сайде и не ломается.
 * Когда появится карточка водителя с тем же id, лента заработает без правок APK.
 */
const DEMO_DRIVER_ID = '06c075d1-3088-45f2-a7ae-090e8c355447'

async function driverOrders(driverId: string) {
  let trips = await db.trip.findMany({
    where: { driverId, status: { in: ['active', 'draft'] } },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  // Пилот с одним телефоном: водителя приложения ещё нет в справочнике,
  // поэтому показываем рейс, на который офис только что сохранил маршрут.
  // В парке DRIVER_APP_SINGLE_DRIVER=0 — работает строгая выборка по driverId.
  if (
    trips.length === 0 &&
    driverId === DEMO_DRIVER_ID &&
    process.env.DRIVER_APP_SINGLE_DRIVER === '1'
  ) {
    const routedLeg = await db.leg.findFirst({
      where: { routeLink: { not: null } },
      orderBy: { routeUpdatedAt: 'desc' },
    })
    if (routedLeg) {
      const routedTrip = await db.trip.findFirst({
        where: { id: routedLeg.tripId, status: { in: ['active', 'draft'] } },
      })
      if (routedTrip) trips = [routedTrip]
    }
  }

  if (trips.length === 0) return []

  const legs = await db.leg.findMany({
    where: { tripId: { in: trips.map((t) => t.id) } },
    orderBy: { seq: 'asc' },
  })
  const orderIds = [...new Set(legs.map((l) => l.orderId).filter((id): id is string => Boolean(id)))]
  const dealIds = [...new Set(legs.map((l) => l.dealId).filter((id): id is string => Boolean(id)))]
  const trailerIds = [...new Set(trips.map((t) => t.trailerId).filter((id): id is string => Boolean(id)))]
  const [orders, atiDeals, vehicles, trailers] = await Promise.all([
    db.order.findMany({ where: { id: { in: orderIds } } }),
    db.atiDeal.findMany({ where: { id: { in: dealIds } } }),
    db.vehicle.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.vehicleId))] } } }),
    db.trailer.findMany({ where: { id: { in: trailerIds } } }),
  ])
  const orderById = new Map<string, (typeof orders)[number]>(orders.map((o) => [o.id, o]))
  const dealById = new Map<string, (typeof atiDeals)[number]>(atiDeals.map((d) => [d.id, d]))
  const vehicleById = new Map<string, (typeof vehicles)[number]>(vehicles.map((v) => [v.id, v]))
  const trailerById = new Map<string, (typeof trailers)[number]>(trailers.map((t) => [t.id, t]))
  const legsByTrip = new Map<string, typeof legs>()
  for (const leg of legs) {
    const list = legsByTrip.get(leg.tripId) ?? []
    list.push(leg)
    legsByTrip.set(leg.tripId, list)
  }

  return trips.flatMap((trip) => {
    const vehicle = vehicleById.get(trip.vehicleId)
    const trailer = trip.trailerId ? trailerById.get(trip.trailerId) : undefined
    return (legsByTrip.get(trip.id) ?? []).flatMap((leg) => {
      // источник плеча: заказ из 1С (orderId) или груз с биржи ATI.SU (dealId) —
      // обратные маршруты ATI.SU попадают в ленту водителя так же, как заказы
      const order = leg.orderId ? orderById.get(leg.orderId) : undefined
      const deal = leg.dealId ? dealById.get(leg.dealId) : undefined
      if (!order && !deal) return []
      const loadingAt = order?.loadDatePlan ?? leg.loadDatePlan ?? trip.createdAt
      const unloadingAt = order?.unloadDatePlan ?? leg.unloadDatePlan
      const done = trip.status === 'completed' || leg.status === 'completed' || leg.status === 'unloaded'
      const status = done ? 'DONE' as const : trip.ackStatus === 'pending' ? 'DISPATCH' as const : 'ASSIGNED' as const
      // Маршрут офиса из Яндекс.Карт: ссылка, точки по порядку и готовая
      // дорожная линия. Приложение строит маршрут именно по этим точкам.
      const routeWaypoints = waypointsFromJson(leg.routeWaypoints)
      const routeCoords = coordsFromGeoJson(leg.routeGeometry)
      return [{
        number: order
          ? order.number
          : `ATI ${deal?.atiId != null ? deal.atiId : deal?.loadId.slice(0, 10) ?? ''}`,
        externalId: order?.externalId ?? `ati:${deal?.loadId ?? leg.id}`,
        client: order?.customer ?? deal?.carrierFirm ?? 'Грузовладелец ATI.SU',
        cargo: order
          ? order.product || leg.cargoDesc || '—'
          : deal?.cargo ?? leg.cargoDesc ?? 'Груз с биржи',
        weightT: leg.weightT ?? deal?.weightT ?? 0,
        fromLabel: order?.loadPoint || leg.loadPoint,
        toLabel: order?.unloadPoint || leg.unloadPoint,
        loadingAt: loadingAt.toISOString(),
        unloadingWindow: formatWindow(unloadingAt ?? null),
        vehicle: vehicle ? `${vehicle.brand} ${vehicle.plate}` : '—',
        trailer: trailer ? `${trailer.brand} ${trailer.plate}` : '—',
        docs: [] as string[],
        distanceKm: leg.kmPlan ?? (leg.routeDistanceM ? Math.round(leg.routeDistanceM / 1000) : 0),
        durationMin: leg.routeDurationS ? Math.round(leg.routeDurationS / 60) : 0,
        status,
        assignedBy: 'Диспетчер',
        routeLink: leg.routeLink ?? null,
        routeWaypoints,
        routeCoords,
        routeDistanceM: leg.routeDistanceM ?? null,
        routeDurationS: leg.routeDurationS ?? null,
        routeSource: leg.routeLink
          ? (leg.routeSource === 'yandex' ? 'yandex' as const : 'osrm' as const)
          : null,
      }]
    })
  })
}

/**
 * GET /api/driver/orders с заголовком X-Driver-Id — лента модуля водителя
 * (PWA/APK): свои рейсы, плечи и заявки с маршрутом офиса.
 */
export async function GET(req: Request) {
  const driverId = req.headers.get('x-driver-id')?.trim()
  if (!driverId) {
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: 'Укажите заголовок X-Driver-Id' } },
      { status: 400 },
    )
  }
  return NextResponse.json(
    { ok: true, orders: await driverOrders(driverId) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

// ---------------------------------------------------------------------------
// Обратный канал статусов из приложения водителя (PWA/APK): приложение шлёт
// { orderId, action } по тому же адресу (прокси /api/orders модуля водителя).
// orderId — номер, который видит водитель: номер заказа (1С) или «ATI <номер>»
// для грузов биржи. Действия бизнес-процесса собственного транспорта:
//
//   ACCEPT        — водитель подтвердил назначенный заказ: рейс получает
//                   ackStatus=acknowledged (у логиста уходит «не подтверждено»)
//   PRETRIP_STEP  — шаг предрейсового осмотра (журнал, состояние рейса не меняет)
//   START_ROUTE   — «начать маршрут»: плечо переходит в «В пути на погрузку»
//                   (первый статус лестницы B5.1 от водителя)
//   COMPLETE_TRIP — рейс завершён: плечо проводится по лестнице до «Завершён»,
//                   рейс закрывается, когда все плечи закончены
// ---------------------------------------------------------------------------

type DriverOrderAction = 'ACCEPT' | 'PRETRIP_STEP' | 'START_ROUTE' | 'COMPLETE_TRIP' | 'ASSIGN'

/** Открытое плечо по идентификатору заказа, который видит водитель */
async function resolveOpenLeg(orderId: string): Promise<{ legId: string; tripId: string } | null> {
  const open = { status: { notIn: ['completed', 'cancelled'] as string[] } }
  const atiNum = /^ATI\s+(\d+)$/i.exec(orderId)?.[1]
  if (atiNum) {
    const deal = await db.atiDeal.findFirst({ where: { atiId: Number(atiNum) } })
    if (deal) {
      const leg = await db.leg.findFirst({ where: { dealId: deal.id, ...open }, orderBy: { seq: 'desc' } })
      if (leg) return { legId: leg.id, tripId: leg.tripId }
    }
    return null
  }
  if (/^ati:/i.test(orderId)) {
    const loadId = orderId.slice(4)
    const deal = await db.atiDeal.findUnique({ where: { loadId } })
    if (deal) {
      const leg = await db.leg.findFirst({ where: { dealId: deal.id, ...open }, orderBy: { seq: 'desc' } })
      if (leg) return { legId: leg.id, tripId: leg.tripId }
    }
    return null
  }
  // поколения заказа (единая система статусов): номер заявки может носить
  // несколько заказов (срыв/отмена → новое поколение) — открытое плечо ищем
  // среди всех поколений с этим номером, чтобы подтверждение водителя не
  // цеплялось к мёртвому рейсу прошлого поколения
  const orders = await db.order.findMany({ where: { OR: [{ number: orderId }, { externalId: orderId }] } })
  for (const order of orders) {
    const leg = await db.leg.findFirst({ where: { orderId: order.id, ...open }, orderBy: { seq: 'desc' } })
    if (leg) return { legId: leg.id, tripId: leg.tripId }
  }
  return null
}

const LADDER_CHAIN = ['en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading', 'unloaded', 'completed'] as const

/**
 * Приложение водителя ↔ рейс офиса: id приложения может отличаться от id
 * водителя в справочнике платформы (карта DRIVER_APP_ID_MAP, пилот с одним
 * телефоном DRIVER_APP_SINGLE_DRIVER). Подтверждать можно только «свой» рейс.
 */
function tripAllowedForApp(trip: { driverId: string }, appDriverId: string): boolean {
  if (trip.driverId === appDriverId) return true
  const mapRaw = process.env.DRIVER_APP_ID_MAP?.trim()
  if (mapRaw) {
    try {
      const map = JSON.parse(mapRaw) as Record<string, string>
      if (map[trip.driverId] === appDriverId) return true
    } catch { /* карта с ошибкой — строгая проверка ниже */ }
  }
  // пилот с одним телефоном: демо-устройство приложения подтверждает рейсы,
  // которые офис отправлял на него мостом маршрутов
  return process.env.DRIVER_APP_SINGLE_DRIVER === '1'
}

export async function POST(req: Request) {
  const driverId = req.headers.get('x-driver-id')?.trim()
  if (!driverId) {
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: 'Укажите заголовок X-Driver-Id' } },
      { status: 400 },
    )
  }
  const body = await req.json().catch(() => null)
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : ''
  const action = (typeof body?.action === 'string' ? body.action.toUpperCase() : '') as DriverOrderAction
  if (!orderId || !action) {
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: 'Укажите orderId и action' } },
      { status: 400 },
    )
  }

  const target = await resolveOpenLeg(orderId)
  if (!target) {
    // заказа с открытым плечом нет — подтверждаем приём, чтобы приложение не
    // ретраило: демо-заказы приложения не связаны с рейсами платформы
    return NextResponse.json({ ok: true, applied: false, message: 'Открытого плеча по заказу нет — состояние платформы не изменилось' })
  }
  const trip = await db.trip.findUnique({ where: { id: target.tripId } })
  if (!trip || !tripAllowedForApp(trip, driverId)) {
    // строгая проверка: подтверждать можно только свой рейс
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Заказ назначен другому водителю' } },
      { status: 403 },
    )
  }

  // --- ACCEPT: водитель подтвердил заказ в приложении ---
  if (action === 'ACCEPT') {
    if (trip.ackStatus === 'pending') {
      await db.trip.update({ where: { id: trip.id }, data: { ackStatus: 'acknowledged', ackAt: new Date() } })
      await db.tripEvent.create({
        data: { tripId: trip.id, type: 'confirmed', actorId: driverId, payload: JSON.stringify({ orderId, via: 'driver-app' }) },
      })
      notifyLive({ type: 'TRIP_ACK' })
    }
    return NextResponse.json({ ok: true, applied: true, message: 'Назначение подтверждено водителем' })
  }

  // --- PRETRIP_STEP / ASSIGN: журнал без изменения рейса ---
  if (action === 'PRETRIP_STEP' || action === 'ASSIGN') {
    return NextResponse.json({ ok: true, applied: true, message: 'Действие приложения учтено' })
  }

  // --- START_ROUTE: «начать маршрут» — плечо уходит в «В пути на погрузку» ---
  if (action === 'START_ROUTE') {
    const r = await processDriverEvent({
      clientId: `app-${driverId}-start-${target.legId}-${Date.now()}`,
      legId: target.legId,
      status: 'en_route_to_loading',
      deviceId: `app-${driverId.slice(0, 12)}`,
      driverId: trip.driverId, // события пишутся от водителя офиса — мониторинг считает его
    })
    notifyLive({ type: 'TRIP_STATUS' })
    return NextResponse.json({ ok: r.ok, applied: r.result === 'applied', message: r.reason ?? 'Выезд на погрузку зафиксирован' })
  }

  // --- COMPLETE_TRIP: заказ выполнен — проводим плечо по лестнице до «Завершён» ---
  if (action === 'COMPLETE_TRIP') {
    // каждый шаг: перечитываем плечо и применяем СЛЕДУЮЩИЙ статус лестницы
    // после текущего. Простое приложение без seq/файлов — это legacy-канал
    // B7.2.12: события применяются без требования фото ТТН, порядок честно
    // пишется в журнал; недопустимый переход останавливает цепочку —
    // остальное разбирает логист
    let applied = 0
    for (let guard = 0; guard < LADDER_CHAIN.length; guard += 1) {
      const leg = await db.leg.findUnique({ where: { id: target.legId } })
      if (!leg || leg.status === 'completed' || leg.status === 'cancelled') break
      const cur = (LADDER_CHAIN as readonly string[]).indexOf(leg.status)
      const status = cur >= 0 && cur + 1 < LADDER_CHAIN.length ? LADDER_CHAIN[cur + 1] : null
      if (!status) break
      const r = await processDriverEvent({
        clientId: `app-${driverId}-finish-${leg.id}-${status}-${Date.now()}`,
        legId: leg.id,
        status,
        deviceId: `app-${driverId.slice(0, 12)}`,
        driverId: trip.driverId,
      })
      if (r.result === 'applied') applied += 1
      else break
    }
    notifyLive({ type: 'TRIP_STATUS' })
    return NextResponse.json({
      ok: applied > 0,
      applied: applied > 0,
      message: applied > 0 ? 'Рейс завершён по подтверждению водителя' : 'Статус не изменился — завершение требует разбора логиста',
    })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: `Неизвестное действие: ${action}` } }, { status: 400 })
}
