import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { db as platformDb } from '@/lib/db'
import { seedDemo } from '@/lib/kontur/seed'
import { BASE_POINT } from '@/lib/kontur/planner'
import { CONSTANTS } from '@/lib/kontur/constants'
import type { Alert } from '@/lib/kontur/client-types'
import { getSessionUser } from '@/lib/kontur/auth'
import { konturAllowedAny, OWN_SECTION_KEYS } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// Собираем состояние кабинета одним запросом (доска, шапка-бейджи, алерты B8.2)
export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, OWN_SECTION_KEYS))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа ни к одному разделу собственного транспорта' } },
      { status: 403 },
    )
  }

  // Автосев демо раздела — только с явным флагом KONTUR_AUTOSEED=1 (по умолчанию
  // выключен: намеренно очищенная база не наполняется демо «сама»). Наполнить
  // раздел вручную — кнопка «Пересоздать демо-данные» или загрузка файла.
  if ((await db.trip.count()) === 0 && process.env.KONTUR_AUTOSEED === '1') {
    await seedDemo()
  }

  const [drivers, vehicles, trailers] = await Promise.all([
    db.driver.findMany(),
    db.vehicle.findMany(),
    db.trailer.findMany(),
  ])
  const driverMap = new Map(drivers.map((d) => [d.id, d]))
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]))
  const trailerMap = new Map(trailers.map((t) => [t.id, t]))

  // АРХИВ РЕЕСТРА: удалённые рейсы (deletedAt) не показываются рабочими
  // разделами — восстановить можно во вкладке «Архив» вида «Реестр»
  const trips = await db.trip.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'asc' } })
  const legs = await db.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
  const legsByTrip = new Map<string, typeof legs>()
  for (const leg of legs) {
    const arr = legsByTrip.get(leg.tripId) || []
    arr.push(leg)
    legsByTrip.set(leg.tripId, arr)
  }

  const needsReviewEvents = await db.statusEvent.findMany({
    where: { needsReview: true, reviewState: 'pending', skippedConflict: false },
    orderBy: { serverTs: 'asc' },
  })
  const legIds = new Set(needsReviewEvents.map((e) => e.legId))
  const reviewLegs = await db.leg.findMany({ where: { id: { in: [...legIds] } } })
  const reviewLegMap = new Map(reviewLegs.map((l) => [l.id, l]))

  const devices = await db.device.findMany({ orderBy: { id: 'asc' } })
  // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заказы со статусом cancelled — терминальные
  // (срыв 96/отмена 97): путь их поколения закончен, рабочие реестры больше
  // их не показывают — как DELETED у привлечённых; карточки истории живут
  // в ленте единой системы статусов (слой UnifiedOrderState).
  // АРХИВ РЕЕСТРА: удалённые из реестра (deletedAt) строки тоже не показываются —
  // они во вкладке «Архив» вида «Реестр» раздела «Исполнение рейсов»
  const orders = await db.order.findMany(
    { where: { status: { not: 'cancelled' }, deletedAt: null }, orderBy: { createdAt: 'asc' } },
  )

  // Согласованные грузы ATI.SU — единая картина для «Планирования» и «Занятости»:
  // по dealId плеча видно, какая сделка уже назначена составом
  // ЗАКРЕПЛЕНИЕ ЗА ЛОГИСТАМИ (директива «карточки показываются только под
  // пользователя»): логист видит СВОИ заявки и новые (общая очередь без
  // владельца — до первого действия), чужие заявки закрыты; админ — все.
  // Так карта/зеркало «Распределения и поиска обратных рейсов» показывают переговорки
  // именно этого логиста с контрагентами ATI.SU
  const allDeals = await db.atiDeal.findMany({ orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] })
  const deals = user.role === 'admin'
    ? allDeals
    : allDeals.filter((d) => d.ownerId == null || d.ownerId === user.id)

  // журнал работы по заявкам (директива «видно до кого дозвонился, с кем
  // связался и на что договорился») — последние 5 шагов каждой ВИДИМОЙ
  // заявки: карточка на карте показывает ленту, не выходя из раздела
  const dealEvents = await db.atiDealEvent.findMany({ orderBy: { createdAt: 'desc' } })
  const eventsByDeal = new Map<string, typeof dealEvents>()
  for (const e of dealEvents) {
    const arr = eventsByDeal.get(e.dealId) ?? []
    if (arr.length < 5) arr.push(e)
    eventsByDeal.set(e.dealId, arr)
  }

  // Закрепления состава (водитель ↔ тягач ↔ прицеп) — для подбора и справочника
  const bindingRows = await db.vehicleBinding.findMany({ orderBy: { updatedAt: 'desc' } })
  const bindings = bindingRows.map((b) => ({
    ...b,
    driver: driverMap.get(b.driverId) || null,
    vehicle: vehicleMap.get(b.vehicleId) || null,
    trailer: b.trailerId ? trailerMap.get(b.trailerId) || null : null,
  }))

  const now = Date.now()
  // Алерты — структура (kind + цель), лицевая панель рисует их кнопками-ссылками:
  // клик ведёт к проблеме — карточка рейса в «Заявках», устройства/сводка — «Мониторинг».
  // В тексте — человекочитаемое (водитель), без сырых id записей.
  const alerts: Alert[] = []
  const tripDriver = (tripId: string): string => {
    const t = trips.find((x) => x.id === tripId)
    const name = t ? driverMap.get(t.driverId)?.fullName : undefined
    return name ?? 'Рейс'
  }

  // B8.2/B6.6: не подтверждено N (эскалация при pending > ACK_SLA_MIN)
  for (const trip of trips) {
    if (trip.ackStatus === 'pending' && trip.status === 'active') {
      const ageMin = (now - trip.createdAt.getTime()) / 60000
      if (ageMin > CONSTANTS.ACK_SLA_MIN) {
        alerts.push({
          level: 'red',
          kind: 'trip_ack',
          tripId: trip.id,
          text: `${driverMap.get(trip.driverId)?.fullName ?? 'Рейс'} · нет подтверждения ${CONSTANTS.ACK_SLA_MIN}+ мин`,
        })
      }
    }
  }
  // B5.4: docs_pending > DOC_PENDING_ALERT_HOURS
  for (const leg of legs) {
    if (leg.docsPending && leg.statusSetAt) {
      const ageH = (now - leg.statusSetAt.getTime()) / 3600000
      if (ageH > CONSTANTS.DOC_PENDING_ALERT_HOURS) {
        alerts.push({
          level: 'red',
          kind: 'leg_docs',
          tripId: leg.tripId,
          legId: leg.id,
          text: `${tripDriver(leg.tripId)} · документы не доставлены ${CONSTANTS.DOC_PENDING_ALERT_HOURS}+ ч`,
        })
      }
    }
    if (leg.docsLost) {
      alerts.push({
        level: 'red',
        kind: 'leg_docs_lost',
        tripId: leg.tripId,
        legId: leg.id,
        text: `${tripDriver(leg.tripId)} · документ утрачен`,
      })
    }
  }
  // B7.2.13: systematic_skew
  for (const d of devices) {
    if (d.systematicSkew)
      alerts.push({
        level: 'amber',
        kind: 'device_skew',
        deviceId: d.id,
        text: `Устройство ${d.id} · сдвиг часов (${d.clockSkewCount24h} за ${CONSTANTS.CLOCK_SKEW_WINDOW_HOURS} ч)`,
      })
    if (d.isLegacy)
      alerts.push({
        level: 'amber',
        kind: 'device_legacy',
        deviceId: d.id,
        text: `Устройство ${d.id} · legacy-приложение`,
      })
  }
  // Новые заказы (статусы «Новый» и «К планированию» объединены — считаем вместе)
  const newOrders = orders.filter((o) => o.status === 'new' || o.status === 'ready_to_plan').length
  if (newOrders) alerts.push({ level: 'info', kind: 'new_orders', text: `Новые заказы: ${newOrders}` })

  // Обратный маршрут (бизнес-процесс собственного транспорта): рейс близок к
  // завершению или прямо ждёт обратку, а открытого обратного плеча ATI.SU нет —
  // платформа напоминает логисту искать обратный маршрут на бирже. Кнопка-ссылка
  // ведёт в раздел «Обратные рейсы».
  for (const trip of trips) {
    if (trip.status !== 'active') continue
    const tripLegs = legsByTrip.get(trip.id) || []
    if (tripLegs.length === 0) continue
    const hasOpenReturn = tripLegs.some(
      (l) => l.type === 'return' && l.status !== 'completed' && l.status !== 'cancelled',
    )
    if (hasOpenReturn) continue
    const mainLegs = tripLegs.filter((l) => l.type !== 'return')
    const openMain = mainLegs.find((l) => l.status !== 'completed' && l.status !== 'cancelled')
    const nearEnd =
      trip.waitingReturn ||
      (openMain && (openMain.status === 'at_unloading' || openMain.status === 'unloaded')) ||
      mainLegs.every((l) => l.status === 'completed' || l.status === 'cancelled')
    if (nearEnd) {
      alerts.push({
        level: 'amber',
        kind: 'return_needed',
        tripId: trip.id,
        text: `${driverMap.get(trip.driverId)?.fullName ?? 'Рейс'} · нужен обратный маршрут`,
      })
    }
  }

  // Закреплённая точка профиля (пусто — база АЭМЗ): точка, к которой платформа
  // считает возвраты составов и «до точки N км» в заявках; выбор пользователя,
  // закрепление за профилем («Профиль» в меню аккаунта)
  let basePoint = BASE_POINT
  try {
    const profile = await platformDb.profile.findUnique({
      where: { userId: user.id },
      select: { pinnedPoint: true },
    })
    if (profile?.pinnedPoint) basePoint = profile.pinnedPoint
  } catch {
    // профиля нет — база АЭМЗ
  }

  return NextResponse.json({
    // кто в кабинете: карточкам на карте нужно «своя/чужая/общая» заявка и
    // право «Взять себе» (закрепление) — без отдельного запроса
    me: { id: user.id, role: user.role },
    trips: trips.map((t) => ({
      ...t,
      driver: driverMap.get(t.driverId) || null,
      vehicle: vehicleMap.get(t.vehicleId) || null,
      trailer: t.trailerId ? trailerMap.get(t.trailerId) || null : null,
      legs: legsByTrip.get(t.id) || [],
    })),
    orders,
    // карточки заявки: журнал шагов прикладывается к каждой видимой заявке
    deals: deals.map((d) => ({ ...d, events: eventsByDeal.get(d.id) ?? [] })),
    devices: devices.map((d) => ({ ...d, driver: d.driverId ? driverMap.get(d.driverId) || null : null })),
    drivers,
    vehicles,
    trailers,
    bindings,
    needsReview: needsReviewEvents.map((e) => ({
      ...e,
      leg: reviewLegMap.get(e.legId) || null,
    })),
    alerts,
    basePoint,
  })
}
