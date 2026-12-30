import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { db as platformDb } from '@/lib/db'
import { requireKonturAny, OWN_SECTION_KEYS } from '@/lib/kontur/access'
import { buildTripTrail } from '@/lib/kontur/trail'

export const dynamic = 'force-dynamic'

// Карточка рейса: плечи, таймлайн (status_events + trip_events), документы, аудит,
// ХРОНОЛОГИЯ СТАТУСОВ (трейл — когда и какой статус был принят, единые коды 10–97).
// Аудит — из единого журнала платформы (PlatformLog, источник dispatcher):
// отдельной таблицы аудита диспетчерской больше нет.
// Доступ — любой раздел собственного транспорта (как /api/state): карточка
// открывается из «Исполнения», реестра, планирования и мониторинга.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireKonturAny(OWN_SECTION_KEYS)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const trip = await db.trip.findUnique({ where: { id } })
  if (!trip) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Рейс не найден' } }, { status: 404 })

  const legIds = (await db.leg.findMany({ where: { tripId: id }, select: { id: true } })).map((l) => l.id)
  const [legs, statusEvents, tripEvents, files, audit] = await Promise.all([
    db.leg.findMany({ where: { tripId: id }, orderBy: { seq: 'asc' } }),
    db.statusEvent.findMany({ where: { legId: { in: legIds } }, orderBy: { serverTs: 'asc' } }),
    db.tripEvent.findMany({ where: { tripId: id }, orderBy: { at: 'asc' } }),
    db.fileRec.findMany({ where: { ownerType: 'leg', ownerId: { in: legIds } }, orderBy: { createdAt: 'asc' } }),
    platformDb.platformLog.findMany({
      // «Логи» карточки: ВСЕ изменения по рейсу — и по плечам, и по рейсу
      // в целом (корректировки, маршруты, состав, архив); окно логов
      // показывает новые записи сверху, поэтому берём с запасом
      where: { contour: 'dispatcher', objectType: { in: ['leg', 'trip'] }, objectId: { in: [...legIds, id] } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }).then((rows) => rows.map((r) => ({
      id: r.id,
      actorRole: r.actorRole ?? 'system',
      actorName: r.actorName,
      object: r.objectType ?? 'leg',
      objectId: r.objectId ?? '',
      field: r.type?.includes('.') ? r.type.split('.').slice(1).join('.') : null,
      was: r.before,
      became: r.after,
      comment: r.message,
      at: r.createdAt.toISOString(),
    }))),
  ])

  const [driver, vehicle, trailer] = await Promise.all([
    db.driver.findUnique({ where: { id: trip.driverId } }),
    db.vehicle.findUnique({ where: { id: trip.vehicleId } }),
    trip.trailerId ? db.trailer.findUnique({ where: { id: trip.trailerId } }) : null,
  ])

  // ЗАКАЗЫ ПЛЕЧЕЙ + СДЕЛКИ ATI.SU: карточка рейса показывает ПОЛНУЮ
  // информацию о перевозке между фото состава и квадратной картой —
  // стороны, груз, вес, стоимость, комментарий водителю. Плечо тащит
  // либо заказ завода (orderId), либо сделку биржи обратки (dealId).
  const orderIds = [...new Set(legs.map((l) => l.orderId).filter((v): v is string => !!v))]
  const dealIds = [...new Set(legs.map((l) => l.dealId).filter((v): v is string => !!v))]
  const [orders, atiDeals] = await Promise.all([
    orderIds.length > 0 ? db.order.findMany({ where: { id: { in: orderIds } } }) : Promise.resolve([]),
    dealIds.length > 0 ? db.atiDeal.findMany({ where: { id: { in: dealIds } } }) : Promise.resolve([]),
  ])

  // ХРОНОЛОГИЯ СТАТУСОВ: тот же построитель, что в реестре — карточка и
  // строка реестра показывают один и тот же порядок статусов
  const drivers = await db.driver.findMany()
  const driverNames = new Map(drivers.map((d) => [d.id, d.fullName]))
  const trail = buildTripTrail(trip, legs, tripEvents, statusEvents, driverNames)

  return NextResponse.json({ trip, legs, statusEvents, tripEvents, files, audit, driver, vehicle, trailer, trail, orders, atiDeals })
}
