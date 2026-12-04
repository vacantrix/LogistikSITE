import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { requireKonturPerm } from '@/lib/kontur/access'
import { shortName } from '@/lib/kontur/auth'
import { kmBetween, parseDealDate, PLAN, fmtWhen } from '@/lib/kontur/planner'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'

export const dynamic = 'force-dynamic'

// Этап 2 консоли планирования: ПЛЕЧО ВОЗВРАТА через ЧЕРНОВИК.
//
// Логист собирает план обраток прямо в инспекторе консоли: кандидатам из
// «Ждёт планирования» он нажимает «В черновик» — дуги-плечи показываются
// на карте ПУНКТИРОМ (потенциал, доктрина палитры), ничего не меняется в
// базе. Кнопка «Применить» присылает сюда список операций и выполняет их
// одну за другой:
//
//   POST /api/kontur/plan-draft { ops: [{ kind:'return_deal', tripId, dealId }] }
//
// Право — own:plan (планирование собственного парка), НЕ own:atisu:
// это действие планировщика, а не работы с биржей. Каждое применённое
// плечо пишет в единый журнал платформы запись «было → стало»: было —
// порожний возврат на АЭМЗ, стало — обратка ATI.SU с грузом.

type Op = { kind?: string; tripId?: string; dealId?: string }
type Body = { ops?: Op[] }

/** Момент/пункт, где состав закончит возить основной груз (для «было») */
function tripTail(tripLegs: { seq: number; status: string; unloadPoint: string }[]): { seq: number; status: string; unloadPoint: string } | null {
  const open = tripLegs.filter((l) => l.status !== 'completed' && l.status !== 'cancelled')
  const last = open.length > 0 ? open[open.length - 1] : tripLegs.filter((l) => l.status === 'completed').slice(-1)[0] ?? null
  return last ?? null
}

export async function POST(req: Request) {
  const auth = await requireKonturPerm('own:plan')
  if (auth instanceof NextResponse) return auth

  const body = (await req.json().catch(() => null)) as Body | null
  const ops = (body?.ops ?? []).filter((o) => o?.kind === 'return_deal' && o.tripId && o.dealId) as { kind: 'return_deal'; tripId: string; dealId: string }[]
  if (ops.length === 0) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Черновик пуст — отметьте плечи возврата' } }, { status: 400 })
  }
  // дубликаты не нужны: одна машина + одна сделка
  const seen = new Set<string>()
  for (const o of ops) {
    const key = `${o.tripId}:${o.dealId}`
    if (seen.has(key)) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'В черновике есть повторы — одна сделка на рейс' } }, { status: 400 })
    }
    seen.add(key)
  }

  const actor = shortName(auth.user.fullName)
  const actorRole = auth.user.role === 'admin' ? 'admin' : 'logist'
  const journal: { tripId: string; dealId: string; vehicle: string; driver: string; was: string; became: string }[] = []

  for (const op of ops) {
    const trip = await db.trip.findUnique({ where: { id: op.tripId } })
    if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: `Рейс ${op.tripId.slice(0, 8)} не найден или уже завершён — обновите консоль` } }, { status: 409 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: op.dealId } })
    if (!deal || deal.status !== 'active' || deal.stage !== 'full') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: `Сделка ${deal?.from ?? ''} → ${deal?.to ?? ''} не в силе — сначала обменяйте документами` } }, { status: 409 })
    }
    const already = await db.leg.findFirst({
      where: { dealId: deal.id, status: { notIn: ['completed', 'cancelled'] } },
    })
    if (already) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: `Груз ${deal.from} → ${deal.to} уже в плане — снимите его с состава` } }, { status: 409 })
    }
    // уже есть открытое плечо возврата — вторая обратка не нужна
    const hasReturn = await db.leg.findFirst({
      where: { tripId: trip.id, type: 'return', status: { notIn: ['completed', 'cancelled'] } },
    })
    if (hasReturn) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'У рейса уже есть обратное плечо' } }, { status: 409 })
    }

    const driver = await db.driver.findUnique({ where: { id: trip.driverId } })
    if (!driver || driver.status !== 'active') {
      return NextResponse.json({ error: { code: 'VALIDATION', message: `Водитель рейса ${trip.id.slice(0, 8)} недоступен` } }, { status: 400 })
    }
    const vehicle = await db.vehicle.findUnique({ where: { id: trip.vehicleId } })
    if (!vehicle || vehicle.ownershipType !== 'OWNED' || vehicle.isRepair) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: `Тягач рейса ${trip.id.slice(0, 8)} недоступен (ремонт/не свой)` } }, { status: 400 })
    }
    if (deal.weightT != null && vehicle.capacityT != null && vehicle.capacityT < deal.weightT) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: `Ёмкость ${Math.round(vehicle.capacityT)} т меньше веса груза ${deal.weightT} т` } }, { status: 400 })
    }

    // «БЫЛО»: порожний возврат после выгрузки последнего плеча на базу АЭМЗ
    const legs = await db.leg.findMany({ where: { tripId: trip.id }, orderBy: { seq: 'asc' } })
    const tail = tripTail(legs)
    const wasKm = tail ? kmBetween(tail.unloadPoint, 'Абинск (АЭМЗ)') : null
    const was = `порожний возврат: ${tail ? tail.unloadPoint.split(',')[0] : 'после закрытия плеч'} → АЭМЗ${wasKm != null ? ` · ~${wasKm} км без груза` : ''}`

    const leg = await db.leg.create({
      data: {
        tripId: trip.id,
        seq: (legs[legs.length - 1]?.seq ?? 0) + 1,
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
        payload: JSON.stringify({ dealId: deal.id, legId: leg.id, source: 'ati', return: true, via: 'plan-draft' }),
      },
    })
    // обратка запланирована — рейс больше не «ждёт обратный маршрут»
    if (trip.waitingReturn) {
      await db.trip.update({ where: { id: trip.id }, data: { waitingReturn: false } })
    }

    // «СТАЛО»: обратка ATI.SU с грузом (дальше — возврат на АЭМЗ от выгрузки обратки)
    const returnKm = kmBetween(deal.to, 'Абинск (АЭМЗ)')
    const became = `обратка ATI.SU: ${deal.from} → ${deal.to}${deal.km != null ? ` · ${deal.km} км с грузом` : ''}${deal.rate != null ? ` · ${deal.rate.toLocaleString('ru-RU')} ₽` : ''} + возврат на АЭМЗ${returnKm != null ? ` (~${returnKm} км)` : ''}`

    // ЖУРНАЛ «было → стало»: смена плана возврата рейса — в единый журнал платформы
    await audit({
      actorRole,
      actorName: actor,
      object: 'trip',
      objectId: trip.id,
      field: 'return_leg',
      was,
      became,
      comment: `Плечо возврата применено из черновика консоли: ${deal.from} → ${deal.to}${deal.weightT != null ? ` · ${deal.weightT} т` : ''}${deal.km != null ? ` · ${deal.km} км` : ''}, погрузка ${deal.loadDateFrom ? fmtWhen(parseDealDate(deal.loadDateFrom)?.getTime() ?? null, Date.now()) : 'по договорённости'} (норматив погрузки ${PLAN.LOAD_H} ч)`,
    })

    // уведомление водителю: появился обратный маршрут (заметка в приложение)
    await pushNoteToDriverApp(
      driver.id,
      `Появился обратный маршрут: ${deal.from} → ${deal.to} · ${deal.cargo}${deal.rate != null ? ` · ${deal.rate.toLocaleString('ru-RU')} ₽` : ''}`,
      'return',
    ).catch(() => null)

    journal.push({
      tripId: trip.id,
      dealId: deal.id,
      vehicle: `${vehicle.brand} (${vehicle.plate})`,
      driver: driver.fullName,
      was,
      became,
    })
  }

  // все окна платформы узнают о применении мгновенно (WS-шина)
  notifyLive({ type: 'PLAN_DRAFT_APPLIED' })

  return NextResponse.json({
    ok: true,
    applied: journal.length,
    journal,
    message: journal.length === 1
      ? `${journal[0].vehicle}: ${journal[0].was} → ${journal[0].became}`
      : `Применено плечей возврата: ${journal.length}. Журнал «было → стало» — в «Журнале платформы»`,
  })
}
