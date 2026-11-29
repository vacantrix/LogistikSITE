import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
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
 * Лента заявок для модуля водителя (PWA/APK). Это диспетчерский контур:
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
  const trailerIds = [...new Set(trips.map((t) => t.trailerId).filter((id): id is string => Boolean(id)))]
  const [orders, vehicles, trailers] = await Promise.all([
    db.order.findMany({ where: { id: { in: orderIds } } }),
    db.vehicle.findMany({ where: { id: { in: [...new Set(trips.map((t) => t.vehicleId))] } } }),
    db.trailer.findMany({ where: { id: { in: trailerIds } } }),
  ])
  const orderById = new Map<string, (typeof orders)[number]>(orders.map((o) => [o.id, o]))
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
      const order = leg.orderId ? orderById.get(leg.orderId) : undefined
      if (!order) return []
      const loadingAt = order.loadDatePlan ?? leg.loadDatePlan ?? trip.createdAt
      const unloadingAt = order.unloadDatePlan ?? leg.unloadDatePlan
      const done = trip.status === 'completed' || leg.status === 'completed' || leg.status === 'unloaded'
      const status = done ? 'DONE' as const : trip.ackStatus === 'pending' ? 'DISPATCH' as const : 'ASSIGNED' as const
      // Маршрут офиса из Яндекс.Карт: ссылка, точки по порядку и готовая
      // дорожная линия. Приложение строит маршрут именно по этим точкам.
      const routeWaypoints = waypointsFromJson(leg.routeWaypoints)
      const routeCoords = coordsFromGeoJson(leg.routeGeometry)
      return [{
        number: order.number,
        externalId: order.externalId,
        client: order.customer,
        cargo: order.product || leg.cargoDesc || '—',
        weightT: leg.weightT ?? 0,
        fromLabel: order.loadPoint || leg.loadPoint,
        toLabel: order.unloadPoint || leg.unloadPoint,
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
