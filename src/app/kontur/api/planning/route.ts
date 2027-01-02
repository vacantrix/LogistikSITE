import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny, OWN_SECTION_KEYS } from '@/lib/kontur/access'
import { parseDealDate } from '@/lib/kontur/planner'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'
import { logDealEvent } from '@/lib/kontur/atisu/deal-events'
import { claimBoardLoad } from '@/lib/kontur/atisu/boards'
import { cityGeo, haversineKm, type LatLng } from '@/lib/kontur/geo'

export const dynamic = 'force-dynamic'

/**
 * Раздел «Планирование» (собственный транспорт) — серверная часть.
 *
 * GET  ?near=<точка>&radiusKm=100[&lat=&lng=][&limit=30]
 *   Поиск грузов для ОБРАТНОГО рейса вокруг точки выгрузки: грузы закрытых
 *   площадок ATI.SU (кэш DispatchAtiBoardLoad, бесплатный канал), у которых
 *   ПОГРУЗКА лежит в радиусе (по умолчанию +100 км — как просил заказчик:
 *   «гиперссылка от адреса выгрузки с радиусом +100 км»). Координаты точки —
 *   локальный справочник платформы → словарь городов ATI (DispatchAtiCity);
 *   клиент может передать готовые lat/lng. Неопознанная точка — фолбэк на
 *   точное совпадение города погрузки. Уже взятые в заявки грузы (есть
 *   AtiDeal по loadId) помечаются и не конкурируют за внимание.
 *
 * POST action=create — строка плана «как в Excel»: заказ собственного
 *   транспорта + (опционально) сразу состав — создаётся рейс с плечом.
 *   Результат виден во ВСЕХ разделах контура («Планирование», «Исполнение
 *   рейсов», «Реестр», мониторинг) — единая модель Trip/Leg/Order.
 * POST action=save — правка плановых полей плеча: даты, ставка, груз,
 *   контакт менеджера-контрагента (правая колонка срез-листа Excel).
 * POST action=backhaul — ОБРАТНЫЙ РЕЙС ПОД ВОДИТЕЛЯ (главный сценарий раздела:
 *   ищем обратку не под заявку, а под состав, освобождающийся на выгрузке).
 *   Найденный груз площадки сразу встаёт обратным плечом к рейсу водителя
 *   {loadId, tripId}: заявка берётся с площадки автоматически и продолжает
 *   согласование (дозвон → договорились → документы) параллельно с планом;
 *   рейс снимается с «ждёт обратку», водитель получает уведомление.
 */

/** Город из строки точки: «Абинск (АЭМЗ)» → «Абинск» */
function cityOf(point: string): string {
  return point.split(',')[0].replace(/\s*\(.*\)\s*$/, '').trim()
}

/** Координаты города: локальный справочник → словарь ATI (DispatchAtiCity) */
async function resolveCityCoords(city: string): Promise<LatLng | null> {
  const local = cityGeo(city)
  if (local) return local
  const rows = await db.atiCity.findMany({ where: { lat: { not: null }, lng: { not: null } } })
  const needle = city.toLowerCase()
  const hit = rows.find((r) => r.name.toLowerCase() === needle)
  if (hit?.lat != null && hit.lng != null) return [hit.lat, hit.lng]
  const soft = rows.find((r) => r.name.toLowerCase().includes(needle) || needle.includes(r.name.toLowerCase()))
  if (soft?.lat != null && soft.lng != null) return [soft.lat, soft.lng]
  return null
}

export async function GET(req: Request) {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, OWN_SECTION_KEYS))) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Нет доступа к разделам собственного транспорта' } }, { status: 403 })
  }

  const { searchParams } = new URL(req.url)
  const near = (searchParams.get('near') ?? '').trim()
  const latParam = Number(searchParams.get('lat'))
  const lngParam = Number(searchParams.get('lng'))
  const radiusKm = Math.min(500, Math.max(10, Number(searchParams.get('radiusKm')) || 100))
  const limit = Math.min(60, Math.max(5, Number(searchParams.get('limit')) || 30))

  let center: LatLng | null =
    Number.isFinite(latParam) && Number.isFinite(lngParam) && (latParam !== 0 || lngParam !== 0)
      ? [latParam, lngParam]
      : null
  let resolvedBy: 'client' | 'platform' | null = center ? 'client' : null
  if (!center && near) {
    center = await resolveCityCoords(cityOf(near))
    if (center) resolvedBy = 'platform'
  }

  const loads = await db.atiBoardLoad.findMany({ where: { removedAt: null } })
  // взятые в заявки грузы: AtiDeal по loadId
  const deals = await db.atiDeal.findMany({ where: { status: 'active' }, select: { loadId: true, ownerId: true, ownerName: true } })
  const takenLoadIds = new Set(deals.map((d) => d.loadId))
  const takerByLoad = new Map(deals.map((d) => [d.loadId, d.ownerName ?? '']))

  type Hit = {
    id: string; loadId: string; cargoNumber: string | null; boardName: string | null
    from: string; fromRegion: string | null; to: string; toRegion: string | null
    km: number | null; bodies: string | null; cargo: string; weightT: number | null; volumeM3: number | null
    loadDateFrom: string | null; loadDateTo: string | null; rate: number | null; perKm: number | null
    payment: string | null; note: string | null; offerCount: number | null
    distanceKm: number | null; claimed: boolean; claimedBy: string | null
  }

  const hits: Hit[] = []
  for (const l of loads) {
    const claimed = takenLoadIds.has(l.loadId)
    let distanceKm: number | null = null
    if (center && l.fromLat != null && l.fromLng != null) {
      const d = haversineKm(center, [l.fromLat, l.fromLng])
      if (d <= radiusKm) distanceKm = Math.round(d)
    } else if (center) {
      continue // центр известен, а у груза нет координат — в радиус не попадаём
    }
    if (distanceKm == null) {
      // центр не опознан ИЛИ груз без координат: точное совпадение города погрузки
      if (!near || cityOf(l.from).toLowerCase() !== cityOf(near).toLowerCase()) continue
    }
    hits.push({
      id: l.id, loadId: l.loadId, cargoNumber: l.cargoNumber, boardName: l.boardName,
      from: l.from, fromRegion: l.fromRegion, to: l.to, toRegion: l.toRegion,
      km: l.km, bodies: l.bodies, cargo: l.cargo, weightT: l.weightT, volumeM3: l.volumeM3,
      loadDateFrom: l.loadDateFrom, loadDateTo: l.loadDateTo, rate: l.rate, perKm: l.perKm,
      payment: l.payment, note: l.note, offerCount: l.offerCount,
      distanceKm, claimed, claimedBy: claimed ? (takerByLoad.get(l.loadId) ?? '') : null,
    })
  }

  // сначала свободные грузы по расстоянию; взятые — в конце (видно, что уходит)
  hits.sort((a, b) => {
    if (a.claimed !== b.claimed) return a.claimed ? 1 : -1
    if (a.distanceKm == null) return 1
    if (b.distanceKm == null) return -1
    return a.distanceKm - b.distanceKm
  })

  return NextResponse.json({
    center: near ? { point: near, city: cityOf(near), lat: center?.[0] ?? null, lng: center?.[1] ?? null, resolvedBy } : null,
    radiusKm,
    total: hits.length,
    freeCount: hits.filter((h) => !h.claimed).length,
    loads: hits.slice(0, limit),
  })
}

export async function POST(req: Request) {
  const body = await req.json()
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const action = String(body.action ?? '')
  const withComposition = action === 'create' && !!body.vehicleId && !!body.driverId
  // обратка — назначение груза ATI.SU на собственный состав (как в заявках);
  // остальные действия раздела — обработка заказов
  const denied = await denyUnless(
    user,
    action === 'create' ? 'own:assign' : action === 'backhaul' ? 'own:atisu' : 'own:process',
  )
  if (denied) return denied
  const actor = shortName(user.fullName)

  // ——— создание строки плана: заказ + (состав → рейс с плечом) ———
  if (action === 'create') {
    const customer = String(body.customer ?? '').trim()
    const product = String(body.product ?? '').trim()
    const loadPoint = String(body.loadPoint ?? '').trim()
    const unloadPoint = String(body.unloadPoint ?? '').trim()
    if (!customer || !product || !loadPoint || !unloadPoint) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Заполните клиента, груз и точки маршрута' } }, { status: 400 })
    }
    const num = String(body.number ?? '').trim() || `PLN-${Date.now()}`
    const extra: Record<string, unknown> = { from: 'Планирование', comment: body.comment ?? null }
    if (body.source) extra.source = body.source
    if (body.searchPoint) extra.searchPoint = body.searchPoint
    if (body.searchRadiusKm) extra.searchRadiusKm = body.searchRadiusKm

    // проверки состава — ДО создания заказа: неудачное назначение не оставляет
    // «сироту» в очереди (заказ создаётся только вместе с рейсом или сам по себе)
    const vehicle = withComposition ? await db.vehicle.findUnique({ where: { id: body.vehicleId } }) : null
    if (withComposition && (!vehicle || vehicle.ownershipType !== 'OWNED')) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'ТС должен принадлежать собственному парку АЭМЗ' } }, { status: 400 })
    }
    if (vehicle?.isRepair) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'ТС в ремонте — назначение недоступно' } }, { status: 400 })
    }
    const trailer = withComposition && body.trailerId ? await db.trailer.findUnique({ where: { id: body.trailerId } }) : null
    if (withComposition && body.trailerId && (!trailer || trailer.ownershipType !== 'OWNED')) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Прицеп должен принадлежать собственному парку АЭМЗ' } }, { status: 400 })
    }
    const driver = withComposition ? await db.driver.findUnique({ where: { id: body.driverId } }) : null
    if (withComposition && (!driver || driver.status !== 'active')) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Водитель должен быть из штатного состава и готов к работе' } }, { status: 400 })
    }
    if (withComposition) {
      const busy = await db.trip.findFirst({
        where: {
          status: { in: ['active', 'draft'] },
          OR: [{ vehicleId: vehicle!.id }, { driverId: driver!.id }, ...(trailer ? [{ trailerId: trailer.id }] : [])],
        },
      })
      if (busy) {
        return NextResponse.json(
          { error: { code: 'STATE', message: 'ТС/водитель/прицеп уже в активном рейсе — выберите свободные из парка' } },
          { status: 409 },
        )
      }
    }

    const order = await db.order.create({
      data: {
        externalId: body.externalId || `PLN-${Date.now()}`,
        number: num,
        customer,
        product,
        loadPoint,
        unloadPoint,
        loadDatePlan: body.loadDatePlan ? new Date(body.loadDatePlan) : null,
        unloadDatePlan: body.unloadDatePlan ? new Date(body.unloadDatePlan) : null,
        tariff: body.rate != null && Number.isFinite(Number(body.rate)) ? Number(body.rate) : null,
        source: 'manual',
        extra: JSON.stringify(extra),
        status: 'new',
      },
    })

    // состав не выбран — заказ ждёт назначения в общем списке (раздел «Заказы»)
    if (!withComposition) {
      await audit({
        actorRole: user.role === 'admin' ? 'admin' : 'logist',
        actorName: shortName(user.fullName),
        object: 'order',
        objectId: order.id,
        field: 'plan_row',
        became: `${customer} · ${loadPoint} → ${unloadPoint}`,
        comment: 'Строка плана без состава — ждёт назначения',
      })
      return NextResponse.json({ ok: true, orderId: order.id, tripId: null })
    }

    // проверки состава выполнены выше (до создания заказа)

    const trip = await db.trip.create({
      data: { vehicleId: vehicle!.id, trailerId: trailer?.id ?? null, driverId: driver!.id, status: 'active', ackStatus: 'pending' },
    })
    const leg = await db.leg.create({
      data: {
        tripId: trip.id,
        seq: 1,
        type: 'main',
        cargoSource: 'manual',
        loadPoint,
        unloadPoint,
        loadDatePlan: order.loadDatePlan,
        unloadDatePlan: order.unloadDatePlan,
        cargoDesc: product,
        weightT: body.weightT != null && Number.isFinite(Number(body.weightT)) ? Number(body.weightT) : null,
        rate: order.tariff,
        orderId: order.id,
        managerName: body.managerName ? String(body.managerName).trim() : null,
        managerPhone: body.managerPhone ? String(body.managerPhone).trim() : null,
        managerEmail: body.managerEmail ? String(body.managerEmail).trim() : null,
        status: 'assigned',
        statusSource: 'driver',
      },
    })
    await db.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
    await db.tripEvent.create({ data: { tripId: trip.id, type: 'assigned' } })
    await db.order.update({ where: { id: order.id }, data: { status: 'planned' } })
    await audit({
      actorRole: user.role === 'admin' ? 'admin' : 'logist',
      actorName: shortName(user.fullName),
      object: 'trip',
      objectId: trip.id,
      field: 'plan_row',
      became: `${driver!.fullName} · ${vehicle!.brand} (${vehicle!.plate})`,
      comment: `Строка плана: ${customer} · ${loadPoint} → ${unloadPoint}`,
    })
    return NextResponse.json({ ok: true, orderId: order.id, tripId: trip.id, legId: leg.id })
  }

  // ——— правка плановых полей плеча: даты/ставка/груз/менеджер ———
  if (action === 'save') {
    const leg = await db.leg.findUnique({ where: { id: body.legId } })
    if (!leg) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Плечо не найдено' } }, { status: 404 })
    }
    const notStarted = leg.status === 'assigned'
    const data: Record<string, unknown> = {}
    // контакт менеджера обновляется всегда (договорённости уточняются и в пути)
    if (body.managerName !== undefined) data.managerName = body.managerName || null
    if (body.managerPhone !== undefined) data.managerPhone = body.managerPhone || null
    if (body.managerEmail !== undefined) data.managerEmail = body.managerEmail || null
    if (notStarted) {
      if (body.loadDatePlan !== undefined) data.loadDatePlan = body.loadDatePlan ? new Date(body.loadDatePlan) : null
      if (body.unloadDatePlan !== undefined) data.unloadDatePlan = body.unloadDatePlan ? new Date(body.unloadDatePlan) : null
      if (body.rate !== undefined) data.rate = body.rate != null && Number.isFinite(Number(body.rate)) ? Number(body.rate) : null
      if (body.cargoDesc !== undefined) data.cargoDesc = String(body.cargoDesc || '').trim() || null
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Нет изменений' } }, { status: 400 })
    }
    await db.leg.update({ where: { id: leg.id }, data })

    // синхронизация с заказом (точки/даты/ставка живут в заказе — источник истины)
    if (leg.orderId && notStarted) {
      const odata: Record<string, unknown> = {}
      if (body.loadDatePlan !== undefined) odata.loadDatePlan = body.loadDatePlan ? new Date(body.loadDatePlan) : null
      if (body.unloadDatePlan !== undefined) odata.unloadDatePlan = body.unloadDatePlan ? new Date(body.unloadDatePlan) : null
      if (body.rate !== undefined) odata.tariff = body.rate != null && Number.isFinite(Number(body.rate)) ? Number(body.rate) : null
      if (body.cargoDesc !== undefined && String(body.cargoDesc || '').trim()) odata.product = String(body.cargoDesc).trim()
      if (Object.keys(odata).length > 0) {
        await db.order.update({ where: { id: leg.orderId }, data: odata })
      }
    }

    await audit({
      actorRole: user.role === 'admin' ? 'admin' : 'logist',
      actorName: shortName(user.fullName),
      object: 'leg',
      objectId: leg.id,
      field: 'plan_edit',
      became: notStarted ? 'план плеча обновлён' : 'контакт менеджера обновлён',
      comment: body.comment ?? null,
    })
    return NextResponse.json({ ok: true, editable: notStarted })
  }

  // ——— ОБРАТНЫЙ РЕЙС ПОД ВОДИТЕЛЯ: груз площадки → обратное плечо рейса ———
  // Драйверный сценарий раздела: диспетчер ищет обратку не под заявку, а под
  // состав, освобождающийся на выгрузке. Найденный груз сразу встаёт в план
  // водителя — без круга «сначала заявка, потом состав». Заявка берётся с
  // площадки автоматически (изоляция профилей соблюдается) и продолжает
  // согласование параллельно; снятие/отмена заявки каскадно снимет и плечо.
  if (action === 'backhaul') {
    const loadId = String(body.loadId ?? '').trim()
    const tripId = String(body.tripId ?? '').trim()
    if (!loadId || !tripId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите груз и рейс водителя' } }, { status: 400 })
    }

    const trip = await db.trip.findUnique({ where: { id: tripId } })
    if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Рейс водителя не найден или уже завершён' } }, { status: 409 })
    }
    const driver = await db.driver.findUnique({ where: { id: trip.driverId } })
    if (!driver || driver.status !== 'active') {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'За рейсом нет действующего водителя' } }, { status: 400 })
    }
    const vehicle = await db.vehicle.findUnique({ where: { id: trip.vehicleId } })

    // груз площадки → заявка (первое действие закрепляет её за логистом)
    let dealId: string
    try {
      ({ dealId } = await claimBoardLoad(loadId, { id: user.id, fullName: actor }))
    } catch (e) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: e instanceof Error ? e.message : String(e) } },
        { status: 409 },
      )
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка по грузу не найдена' } }, { status: 404 })
    }
    const alreadyPlanned = await db.leg.findFirst({
      where: { dealId: deal.id, status: { notIn: ['completed', 'cancelled'] } },
    })
    if (alreadyPlanned) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Груз уже в плане — сначала снимите его с состава' } }, { status: 409 })
    }
    if (deal.weightT != null && vehicle?.capacityT != null && vehicle.capacityT < deal.weightT) {
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: `Ёмкость ${Math.round(vehicle.capacityT)} т меньше веса груза ${deal.weightT} т — подберите другой груз` } },
        { status: 400 },
      )
    }

    const maxSeq = await db.leg.findFirst({ where: { tripId: trip.id }, orderBy: { seq: 'desc' } })
    const leg = await db.leg.create({
      data: {
        tripId: trip.id,
        seq: (maxSeq?.seq ?? 0) + 1,
        type: 'return',
        cargoSource: 'ati',
        dealId: deal.id,
        loadPoint: deal.from,
        unloadPoint: deal.to,
        loadDatePlan: parseDealDate(deal.loadDateFrom),
        cargoDesc: deal.cargo,
        weightT: deal.weightT,
        rate: deal.rate,
        kmPlan: deal.km,
        status: 'assigned',
        statusSource: 'driver',
      },
    })
    await db.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
    await db.tripEvent.create({
      data: {
        tripId: trip.id,
        type: 'leg_appended',
        actorId: actor,
        payload: JSON.stringify({ dealId: deal.id, legId: leg.id, source: 'ati', return: true, via: 'planning-backhaul' }),
      },
    })
    await logDealEvent(deal.id, {
      kind: 'plan',
      userName: actor,
      comment: `Обратное плечо из «Планирования»: ${driver.fullName} — ${deal.from} → ${deal.to} (заявка продолжает согласование)`,
    })
    // обратка запланирована — рейс больше не «ждёт обратный маршрут»
    if (trip.waitingReturn) {
      await db.trip.update({ where: { id: trip.id }, data: { waitingReturn: false } })
    }
    await audit({
      actorRole: user.role === 'admin' ? 'admin' : 'logist',
      actorName: actor,
      object: 'ati_deal',
      objectId: deal.id,
      field: 'planned',
      became: `обратное плечо ${leg.seq} к рейсу ${trip.id.slice(0, 8)} · ${driver.fullName}`,
      comment: `Обратка водителю из «Планирования»: груз ${deal.from} → ${deal.to}`,
    })
    // уведомление водителю: появился обратный маршрут
    const note = await pushNoteToDriverApp(
      driver.id,
      `Появился обратный маршрут: ${deal.from} → ${deal.to} · ${deal.cargo}${deal.rate != null ? ` · ${deal.rate.toLocaleString('ru-RU')} ₽` : ''}`,
      'return',
    )
    notifyLive({ type: 'ATI_DEAL_PLANNED' })
    return NextResponse.json({
      ok: true,
      tripId: trip.id,
      legId: leg.id,
      dealId: deal.id,
      driverNotified: note.sent,
      message: `Обратка ${deal.from} → ${deal.to} закреплена за рейсом ${driver.fullName}. ${
        note.sent ? 'Водитель получил уведомление о появлении обратного маршрута.' : 'Водитель увидит обратку в ленте заказов приложения.'
      } Заявка взята с площадки и продолжает согласование.`,
    })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
