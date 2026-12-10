import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { requireKonturPerm } from '@/lib/kontur/access'
import { shortName } from '@/lib/kontur/auth'
import { kmBetween, parseDealDate, PLAN, fmtWhen } from '@/lib/kontur/planner'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'

export const dynamic = 'force-dynamic'

// Черновик консоли планирования — операции ДО «Применить», база не меняется.
//
// ЭТАП 2 — ПЛЕЧО ВОЗВРАТА: логист отмечает кандидатам из «Ждёт планирования»
// «В черновик» — дуги-плечи показываются на карте ПУНКТИРОМ (потенциал,
// доктрина палитры). Применение создаёт плечо возврата ATI.SU и пишет в
// единый журнал платформы запись «было → стало»: было — порожний возврат
// на АЭМЗ, стало — обратка с грузом.
//
// ЭТАП 4 — ПЕРЕНАЗНАЧЕНИЕ РЕЙСА (драг полосы на Ганте): рейс тот же,
// состав меняется — водитель/тягач/прицеп (прицеп — из закрепления нового
// водителя). Подтверждение назначения сбрасывается: новый состав подтверждает
// заново (SLA 30 минут), старому и новому водителям уходят уведомления.
// В журнале: было — прежний состав, стало — новый.
//
//   POST /api/kontur/plan-draft { ops: [
//     { kind: 'return_deal',   tripId, dealId },
//     { kind: 'reassign_trip', tripId, driverId, vehicleId },
//   ] }
//
// Право — own:plan (планирование собственного парка), НЕ own:atisu:
// это действия планировщика, а не работы с биржей.

type ReturnOp = { kind: 'return_deal'; tripId: string; dealId: string }
type ReassignOp = { kind: 'reassign_trip'; tripId: string; driverId: string; vehicleId: string }
type Op = { kind?: string; tripId?: string; dealId?: string; driverId?: string; vehicleId?: string }
type Body = { ops?: Op[] }

/** строка журнала «было → стало» — в ответ и тост консоли */
type JournalLine = { tripId: string; dealId?: string; vehicle: string; driver: string; was: string; became: string }

/** Момент/пункт, где состав закончит возить основной груз (для «было») */
function tripTail(tripLegs: { seq: number; status: string; unloadPoint: string }[]): { seq: number; status: string; unloadPoint: string } | null {
  const open = tripLegs.filter((l) => l.status !== 'completed' && l.status !== 'cancelled')
  const last = open.length > 0 ? open[open.length - 1] : tripLegs.filter((l) => l.status === 'completed').slice(-1)[0] ?? null
  return last ?? null
}

/** Занят ли элемент состава в ДРУГОМ активном/черновом рейсе */
async function busyElsewhere(kind: 'driverId' | 'vehicleId' | 'trailerId', id: string, exceptTripId: string): Promise<boolean> {
  return !!(await db.trip.findFirst({
    where: { status: { in: ['active', 'draft'] }, [kind]: id, NOT: { id: exceptTripId } },
  }))
}

export async function POST(req: Request) {
  const auth = await requireKonturPerm('own:plan')
  if (auth instanceof NextResponse) return auth

  const body = (await req.json().catch(() => null)) as Body | null
  const ops = (body?.ops ?? []).filter((o): o is ReturnOp | ReassignOp =>
    (o?.kind === 'return_deal' && !!o.tripId && !!o.dealId)
    || (o?.kind === 'reassign_trip' && !!o.tripId && !!o.driverId && !!o.vehicleId))
  if (ops.length === 0) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Черновик пуст — отметьте обратки или переназначения' } }, { status: 400 })
  }
  // дубликаты не нужны: одна обратка на рейс, один перенос на рейс
  const seenReturn = new Set<string>()
  const seenMove = new Set<string>()
  for (const o of ops) {
    if (o.kind === 'return_deal') {
      const key = `${o.tripId}:${o.dealId}`
      if (seenReturn.has(key)) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: 'В черновике есть повторы — одна сделка на рейс' } }, { status: 400 })
      }
      seenReturn.add(key)
    } else {
      if (seenMove.has(o.tripId)) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: 'Рейс отмечен переназначением дважды' } }, { status: 400 })
      }
      seenMove.add(o.tripId)
    }
  }

  const actor = shortName(auth.user.fullName)
  const actorRole = auth.user.role === 'admin' ? 'admin' : 'logist'
  const journal: JournalLine[] = []

  for (const op of ops) {
    // ——— ЭТАП 4: переназначение рейса на другой состав (драг на Ганте) ———
    if (op.kind === 'reassign_trip') {
      const trip = await db.trip.findUnique({ where: { id: op.tripId } })
      if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) {
        return NextResponse.json({ error: { code: 'CONFLICT', message: `Рейс ${op.tripId.slice(0, 8)} не найден или уже завершён — обновите консоль` } }, { status: 409 })
      }
      const driver = await db.driver.findUnique({ where: { id: op.driverId } })
      if (!driver || driver.status !== 'active') {
        return NextResponse.json({ error: { code: 'VALIDATION', message: `Водитель рейса ${trip.id.slice(0, 8)} недоступен — состав не примет рейс` } }, { status: 400 })
      }
      const vehicle = await db.vehicle.findUnique({ where: { id: op.vehicleId } })
      if (!vehicle || vehicle.ownershipType !== 'OWNED' || vehicle.isRepair) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: `Тягач ${op.vehicleId.slice(0, 8)} недоступен (ремонт/не свой)` } }, { status: 400 })
      }
      if (await busyElsewhere('driverId', driver.id, trip.id)) {
        return NextResponse.json({ error: { code: 'CONFLICT', message: `${driver.fullName} уже в другом рейсе — обновите консоль` } }, { status: 409 })
      }
      if (await busyElsewhere('vehicleId', vehicle.id, trip.id)) {
        return NextResponse.json({ error: { code: 'CONFLICT', message: `Тягач ${vehicle.plate} уже в другом рейсе — обновите консоль` } }, { status: 409 })
      }
      // прицеп — из закрепления нового водителя: состав = водитель + его техника
      const binding = await db.vehicleBinding.findUnique({ where: { driverId: driver.id } })
      const trailerId = binding?.trailerId ?? null
      let trailer: Awaited<ReturnType<typeof db.trailer.findUnique>> = null
      if (trailerId) {
        trailer = await db.trailer.findUnique({ where: { id: trailerId } })
        if (!trailer || trailer.ownershipType !== 'OWNED' || trailer.isRepair) {
          return NextResponse.json({ error: { code: 'VALIDATION', message: 'Прицеп закрепления недоступен (ремонт/не свой)' } }, { status: 400 })
        }
        if (await busyElsewhere('trailerId', trailer.id, trip.id)) {
          return NextResponse.json({ error: { code: 'CONFLICT', message: `Прицеп ${trailer.plate} уже в другом рейсе` } }, { status: 409 })
        }
      }

      const [oldDriver, oldVehicle, oldTrailer] = await Promise.all([
        db.driver.findUnique({ where: { id: trip.driverId } }),
        db.vehicle.findUnique({ where: { id: trip.vehicleId } }),
        trip.trailerId ? db.trailer.findUnique({ where: { id: trip.trailerId } }) : null,
      ])
      const was = `${oldDriver?.fullName ?? '—'} · ${oldVehicle?.brand ?? '—'} (${oldVehicle?.plate ?? '—'})${oldTrailer ? ` · прицеп ${oldTrailer.plate}` : ''}`
      const became = `${driver.fullName} · ${vehicle.brand} (${vehicle.plate})${trailer ? ` · прицеп ${trailer.plate}` : ''}`

      // маршрут и состояние рейса — для журнала и уведомления
      const legs = await db.leg.findMany({ where: { tripId: trip.id }, orderBy: { seq: 'asc' } })
      const route = legs.length
        ? `${legs[0].loadPoint.split(',')[0]} → ${legs[legs.length - 1].unloadPoint.split(',')[0]}`
        : 'рейс без плеч'
      const started = legs.some((l) => l.loadDateFact)

      await db.trip.update({
        where: { id: trip.id },
        // подтверждение сбрасывается: новый состав подтверждает назначение заново (SLA 30 мин)
        data: { driverId: driver.id, vehicleId: vehicle.id, trailerId, ackStatus: 'pending', ackAt: null },
      })
      await db.tripEvent.create({
        data: {
          tripId: trip.id,
          type: 'reassigned',
          actorId: actor,
          payload: JSON.stringify({ was, became, via: 'plan-draft' }),
        },
      })
      // ЖУРНАЛ «было → стало»: смена состава рейса — в единый журнал платформы
      await audit({
        actorRole,
        actorName: actor,
        object: 'trip',
        objectId: trip.id,
        field: 'composition',
        was,
        became,
        comment: `Переназначение состава рейса из черновика консоли (Гант): ${route}${started ? ' · рейс уже в работе — подтверждение нового состава сброшено' : ''}`,
      })

      // уведомления: новый состав узнаёт о рейсе, прежний — о передаче
      await pushNoteToDriverApp(
        driver.id,
        `Вам переназначен рейс: ${route}${legs[0]?.cargoDesc ? ` · ${legs[0].cargoDesc}` : ''} — подтвердите назначение в приложении`,
        'info',
      ).catch(() => null)
      if (oldDriver && oldDriver.id !== driver.id) {
        await pushNoteToDriverApp(
          oldDriver.id,
          `Рейс ${route} передан другому составу (${driver.fullName})`,
          'info',
        ).catch(() => null)
      }

      journal.push({ tripId: trip.id, vehicle: `${vehicle.brand} (${vehicle.plate})`, driver: driver.fullName, was, became })
      continue
    }

    // ——— ЭТАП 2: плечо возврата (обратка ATI.SU) ———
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
      : `Применено операций черновика: ${journal.length}. Журнал «было → стало» — в «Журнале платформы»`,
  })
}
