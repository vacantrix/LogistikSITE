import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny, requireKonturAny, OWN_SECTION_KEYS } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

/**
 * АРХИВ РЕЕСТРА (вид «Реестр» раздела «Исполнение рейсов»).
 *
 * Директива: рейсы и заказы из реестра можно удалить — они попадают в архив.
 * Это МЯГКОЕ удаление (deletedAt): рабочие разделы (Планирование, Доставка
 * готовой продукции, Исполнение рейсов, мониторинг) архив не показывают;
 * во вкладке «Архив» реестра строки видны целиком и восстанавливаются.
 *
 * GET  — архивные рейсы (с составом и плечами) и архивные заявки;
 * POST action=delete  {kind: trip|order, id} — удалить в архив
 *      (рейс архивируется вместе со своими заказами);
 * POST action=restore {kind: trip|order, id} — вернуть из архива
 *      (рейс возвращает и свои заказы).
 */

export async function GET() {
  const auth = await requireKonturAny(OWN_SECTION_KEYS)
  if (auth instanceof NextResponse) return auth

  const [drivers, vehicles, trailers] = await Promise.all([
    db.driver.findMany(),
    db.vehicle.findMany(),
    db.trailer.findMany(),
  ])
  const driverMap = new Map(drivers.map((d) => [d.id, d]))
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]))
  const trailerMap = new Map(trailers.map((t) => [t.id, t]))

  const trips = await db.trip.findMany({ where: { deletedAt: { not: null } }, orderBy: { updatedAt: 'desc' } })
  const legs = await db.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
  const legsByTrip = new Map<string, typeof legs>()
  for (const leg of legs) {
    const arr = legsByTrip.get(leg.tripId) || []
    arr.push(leg)
    legsByTrip.set(leg.tripId, arr)
  }
  const orders = await db.order.findMany({ where: { deletedAt: { not: null } }, orderBy: { updatedAt: 'desc' } })

  return NextResponse.json({
    trips: trips.map((t) => ({
      ...t,
      driver: driverMap.get(t.driverId) || null,
      vehicle: vehicleMap.get(t.vehicleId) || null,
      trailer: t.trailerId ? trailerMap.get(t.trailerId) || null : null,
      legs: legsByTrip.get(t.id) || [],
    })),
    orders,
  })
}

export async function POST(req: Request) {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, OWN_SECTION_KEYS))) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Нет доступа к разделам собственного транспорта' } }, { status: 403 })
  }
  const denied = await denyUnless(user, 'own:process')
  if (denied) return denied

  const body = (await req.json().catch(() => null)) as
    | { action?: 'delete' | 'restore'; kind?: 'trip' | 'order'; id?: string }
    | null
  const { action, kind, id } = body ?? {}
  if (!action || !kind || !id) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Нужны action (delete/restore), kind (trip/order) и id' } }, { status: 400 })
  }
  const actor = { actorRole: user.role === 'admin' ? 'admin' : 'logist', actorName: shortName(user.fullName) }

  // КАРАНТИН (директива: «когда заявка или рейс в карантине, то можно только
  // тогда удалить»): удаление в архив — только из карантина заказа. Проверка
  // общая: рейс — по своим заказам, заявка — сама. Восстановление свободно.
  const quarantined = async (orderIds: string[]): Promise<string | null> => {
    if (action !== 'delete' || orderIds.length === 0) return null
    const { unifiedStateOf } = await import('@/lib/unified-state')
    for (const oid of orderIds) {
      const st = await unifiedStateOf('dispatch_order', oid)
      if (st?.quarantinedAt) return oid
    }
    return null
  }

  // ——— рейс: архивируем вместе с заказами, восстановление возвращает их ———
  if (kind === 'trip') {
    const trip = await db.trip.findUnique({ where: { id } })
    if (!trip) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Рейс не найден' } }, { status: 404 })

    const legs = await db.leg.findMany({ where: { tripId: id } })
    const orderIds = [...new Set(legs.map((l) => l.orderId).filter((x): x is string => !!x))]

    if (action === 'delete') {
      // карантин: хотя бы один заказ рейса должен быть в карантине
      const qOk = await quarantined(orderIds)
      if (!qOk && orderIds.length > 0) {
        return NextResponse.json(
          { error: { code: 'STATE', message: 'Удаление рейса доступно только из карантина: сначала поместите заказ в карантин (кнопка «Карантин» в «Статусах заказов»), затем удаляйте' } },
          { status: 409 },
        )
      }
      // заказ архивируется вместе с рейсом, если ни один другой живой рейс его не везёт
      const otherLegs = orderIds.length
        ? await db.leg.findMany({ where: { orderId: { in: orderIds }, tripId: { not: id } }, select: { orderId: true, tripId: true } })
        : []
      const otherTrips = otherLegs.length
        ? await db.trip.findMany({ where: { id: { in: otherLegs.map((l) => l.tripId) } }, select: { id: true, deletedAt: true } })
        : []
      const carriedElsewhere = new Set(
        otherLegs.filter((l) => {
          const t = otherTrips.find((x) => x.id === l.tripId)
          return t && !t.deletedAt
        }).map((l) => l.orderId!),
      )
      const now = new Date()
      const archivedOrders = orderIds.filter((oid) => !carriedElsewhere.has(oid))
      await db.trip.update({ where: { id }, data: { deletedAt: now } })
      for (const oid of archivedOrders) {
        await db.order.update({ where: { id: oid }, data: { deletedAt: now } })
      }
      await audit({
        ...actor,
        object: 'trip',
        objectId: id,
        field: 'archive',
        was: 'в реестре',
        became: 'в архиве',
        comment: `Рейс удалён из реестра в архив${archivedOrders.length ? ` (вместе с ${archivedOrders.length} заказом/ами)` : ''}`,
      })
      notifyLive({ type: 'own_registry_archive' })
      return NextResponse.json({ ok: true, archivedOrders: archivedOrders.length })
    }

    // restore
    await db.trip.update({ where: { id }, data: { deletedAt: null } })
    for (const oid of orderIds) {
      await db.order.update({ where: { id: oid }, data: { deletedAt: null } })
    }
    await audit({
      ...actor,
      object: 'trip',
      objectId: id,
      field: 'archive',
      was: 'в архиве',
      became: 'в реестре',
      comment: 'Рейс восстановлен из архива',
    })
    notifyLive({ type: 'own_registry_restore' })
    return NextResponse.json({ ok: true, restoredOrders: orderIds.length })
  }

  // ——— заявка: свободную (без живого рейса) можно удалить/вернуть ———
  const order = await db.order.findUnique({ where: { id } })
  if (!order) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })

  if (action === 'delete') {
    // карантин: заявка удаляется только из карантина
    const qOk = await quarantined([id])
    if (!qOk) {
      return NextResponse.json(
        { error: { code: 'STATE', message: 'Удаление заявки доступно только из карантина: сначала поместите заказ в карантин (кнопка «Карантин» в «Статусах заказов»), затем удаляйте' } },
        { status: 409 },
      )
    }
    const liveLeg = await db.leg.findFirst({ where: { orderId: id } })
    if (liveLeg) {
      const carrier = await db.trip.findUnique({ where: { id: liveLeg.tripId } })
      if (carrier && !carrier.deletedAt) {
        return NextResponse.json(
          { error: { code: 'STATE', message: 'Заявка едет в рейсе — удалите из архива сам рейс' } },
          { status: 409 },
        )
      }
    }
    await db.order.update({ where: { id }, data: { deletedAt: new Date() } })
    await audit({
      ...actor,
      object: 'order',
      objectId: id,
      field: 'archive',
      was: 'в реестре',
      became: 'в архиве',
      comment: `Заявка №${order.number} удалена из реестра в архив`,
    })
    notifyLive({ type: 'own_registry_archive' })
    return NextResponse.json({ ok: true })
  }

  await db.order.update({ where: { id }, data: { deletedAt: null } })
  await audit({
    ...actor,
    object: 'order',
    objectId: id,
    field: 'archive',
    was: 'в архиве',
    became: 'в реестре',
    comment: `Заявка №${order.number} восстановлена из архива`,
  })
  notifyLive({ type: 'own_registry_restore' })
  return NextResponse.json({ ok: true })
}
