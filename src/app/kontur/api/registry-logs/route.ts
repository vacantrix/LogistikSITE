import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { db as platformDb } from '@/lib/db'
import { requireKonturAny, OWN_SECTION_KEYS } from '@/lib/kontur/access'
import { buildTripTrail, buildOrderTrail } from '@/lib/kontur/trail'

export const dynamic = 'force-dynamic'

/**
 * ЛОГИ СТАТУСОВ РЕЕСТРА (вид «Реестр» раздела «Исполнение рейсов»).
 *
 * Директива: реестры по рейсам и заказам показывают полный порядок —
 * визуализацию статусов и логи, КОГДА и КАКОЙ статус был принят. Один
 * запрос собирает ленту для всех строк реестра:
 *
 *  trips  — хронология рейса (построитель lib/kontur/trail): события рейса
 *           + события статусов плеч → единые коды 10–97;
 *  orders — хронология заявки без рейса: создание (30 Подбор экипажа) +
 *           записи единого журнала платформы по этому заказу.
 *
 * Чип статуса в строке реестра — гиперссылка: клик открывает карточку рейса
 * (или заявки), где видна та же хронология целиком.
 */
export async function GET() {
  const auth = await requireKonturAny(OWN_SECTION_KEYS)
  if (auth instanceof NextResponse) return auth

  // ——— рейсы (включая архивные: их строки видны во вкладке «Архив») ———
  const trips = await db.trip.findMany()
  const legs = await db.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
  const legIds = legs.map((l) => l.id)
  const [tripEvents, statusEvents, drivers] = await Promise.all([
    db.tripEvent.findMany({ orderBy: { at: 'asc' } }),
    legIds.length
      ? db.statusEvent.findMany({ where: { legId: { in: legIds } }, orderBy: { serverTs: 'asc' } })
      : Promise.resolve([]),
    db.driver.findMany(),
  ])
  const driverNames = new Map(drivers.map((d) => [d.id, d.fullName]))

  const tripTrails = new Map<string, ReturnType<typeof buildTripTrail>>()
  for (const trip of trips) {
    tripTrails.set(trip.id, buildTripTrail(trip, legs, tripEvents, statusEvents, driverNames))
  }

  // ——— заявки без рейса (строки-заявки реестра) ———
  const orders = await db.order.findMany({ where: { status: { not: 'cancelled' } } })
  // заказ → живой рейс (не архивный): плечо с orderId
  const liveTripByOrder = new Map<string, { status: string; id: string; updatedAt: Date }>()
  for (const leg of legs) {
    if (!leg.orderId) continue
    const trip = trips.find((t) => t.id === leg.tripId)
    if (trip && !trip.deletedAt && !liveTripByOrder.has(leg.orderId)) {
      liveTripByOrder.set(leg.orderId, trip)
    }
  }
  const freeOrders = orders.filter((o) => {
    const link = liveTripByOrder.get(o.id)
    return !link || link.status === 'cancelled' || link.status === 'draft'
  })

  // записи единого журнала платформы по заявкам (contour=dispatcher, object=order)
  const orderLogs = freeOrders.length
    ? await platformDb.platformLog.findMany({
        where: { contour: 'dispatcher', objectType: 'order', objectId: { in: freeOrders.map((o) => o.id) } },
        orderBy: { createdAt: 'asc' },
        take: 400,
      })
    : []
  const logsByOrder = new Map<string, typeof orderLogs>()
  for (const log of orderLogs) {
    const arr = logsByOrder.get(log.objectId ?? '') ?? []
    arr.push(log)
    logsByOrder.set(log.objectId ?? '', arr)
  }

  const orderTrails = new Map<string, TrailOrder>()
  for (const o of freeOrders) {
    const link = liveTripByOrder.get(o.id)
    orderTrails.set(o.id, buildOrderTrail(o, logsByOrder.get(o.id) ?? [], link?.status === 'cancelled' ? link.updatedAt : null))
  }

  return NextResponse.json({
    trips: Object.fromEntries(tripTrails),
    orders: Object.fromEntries(orderTrails),
  })
}

type TrailOrder = ReturnType<typeof buildOrderTrail>
