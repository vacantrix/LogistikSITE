import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import { parseDealDate } from '@/lib/kontur/planner'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'

export const dynamic = 'force-dynamic'

// Заявки на грузы ATI.SU, по которым АЭМЗ договорилась с грузовладельцем.
// Отдельный раздел, сужающий общий подбор витрины до согласованных грузов.
// Две стадии согласования:
//   preliminary — предварительная договорённость (обычно по телефону):
//                 ставка и условия согласованы, документы ещё не обменяны;
//   full        — полное согласование: документы обменяны, заявка вступила
//                 в силу (docsAt — момент обмена документами).
//
//   GET  /api/atisu/deals                        → список заявок
//   POST /api/atisu/deals { action:'create', load, comment? }
//                                                → предварительное согласование
//   POST /api/atisu/deals { action:'docs', dealId }
//                                                → документы обменяны → в силу
//   POST /api/atisu/deals { action:'plan', dealId, mode:'new'|'append',
//                           driverId, vehicleId, trailerId?, tripId? }
//                                                → груз в плане: рейс (черновик) или
//                                                   плечо к текущему рейсу — видно
//                                                   в «Заявках», «Занятости», «Планировании»
//   POST /api/atisu/deals { action:'unplan', dealId }
//                                                → снять груз с состава (плечо отменяется)
//   POST /api/atisu/deals { action:'cancel', dealId, reason? }
//                                                → договорённость не состоялась
//                                                   (назначенное плечо отменяется каскадом)
//   POST /api/atisu/deals { action:'restore', dealId }
//                                                → вернуть отменённую к предварительной
//   POST /api/atisu/deals { action:'note', dealId, comment }
//                                                → обновить условия договорённости
//   POST /api/atisu/deals { action:'call', dealId, result:'noanswer'|'reached'
//                           |'agreed', contactName?, comment? }
//                                                → шаг звонка в журнал + стадия
//   POST /api/atisu/deals { action:'pipeline', dealId, pipeline, comment? }
//                                                → сменить линейную стадию работы

type LoadSnapshot = {
  id?: string
  ati_id?: number
  from?: string
  from_region?: string
  to?: string
  to_region?: string
  km?: number
  bodies?: string[]
  cargo?: string
  weight_t?: number
  volume_m3?: number
  date_from?: string
  date_to?: string
  rate?: number
  per_km?: number
  payment?: string
  nds_pct?: number
  contact_name?: string
  contact_phone?: string
  carrier?: { firm?: string; rating?: number }
}

async function listDeals(userId: string, role: 'logist' | 'admin') {
  const rows = await db.atiDeal.findMany()
  // ——— журнал работы по каждой заявке (лента шагов: дозвоны, стадии,
  // заметки) — последние 30 событий, свежие сверху ———
  const events = await db.atiDealEvent.findMany({ orderBy: { createdAt: 'desc' } })
  const byDeal = new Map<string, typeof events>()
  for (const e of events) {
    const arr = byDeal.get(e.dealId) ?? []
    if (arr.length < 30) arr.push(e)
    byDeal.set(e.dealId, arr)
  }
  // ——— изоляция профилей логистов: заявка ведёт один логист ———
  // логист видит свои заявки и новые (без владельца — общая очередь до первого
  // действия); чужие заявки закрыты; администрация видит все
  const visible = role === 'admin' ? rows : rows.filter((d) => d.ownerId == null || d.ownerId === userId)
  const stageOf = (d: (typeof rows)[number]) =>
    d.status === 'cancelled' ? 2 : d.stage === 'full' ? 1 : 0
  return visible
    .slice()
    .sort((a, b) => stageOf(a) - stageOf(b) || b.updatedAt.getTime() - a.updatedAt.getTime())
    .map((d) => ({ ...d, events: byDeal.get(d.id) ?? [] }))
}

/** Записать шаг в журнал заявки (директива «видно до кого дозвонился, с кем
 *  связался и на что договорился»): каждая запись — род шага, автор, контакт
 *  и исход/комментарий. Огонь и из действий логиста, и из автоприёма. */
async function logDealEvent(dealId: string, data: {
  kind: string
  userName?: string | null
  contactName?: string | null
  result?: string | null
  comment?: string | null
}): Promise<void> {
  await db.atiDealEvent.create({
    data: {
      dealId,
      kind: data.kind,
      userName: data.userName ?? null,
      contactName: data.contactName ?? null,
      result: data.result ?? null,
      comment: data.comment?.trim() ? data.comment.trim() : null,
    },
  })
}

// Отмена назначенных плеч сделки (каскад при отмене/снятии с плана):
// открытые плечи с dealId закрываются, черновой рейс без открытых плеч — тоже.
// Так «Занятость» и «Планирование» не показывают работу по несостоявшейся сделке.
// Живой рейс, у которого после отмены обратного плеча груза назад нет, снова
// помечается waitingReturn: машина возвращается в «Ждут обратную загрузку»
// консоли планирования — цикл обратки замкнут (снял → снова ищи обратку).
async function cancelPlannedLegs(dealId: string, comment: string) {
  const legs = await db.leg.findMany({
    where: { dealId, status: { notIn: ['completed', 'cancelled'] } },
  })
  const cancelledTrips: string[] = []
  const touchedTrips = new Set<string>()
  for (const leg of legs) {
    touchedTrips.add(leg.tripId)
    await db.leg.update({
      where: { id: leg.id },
      data: { status: 'cancelled', version: { increment: 1 } },
    })
    await db.statusEvent.create({
      data: { legId: leg.id, status: 'cancelled', actorRole: 'system', comment, result: 'applied' },
    })
    // черновой рейс без открытых плеч — отменяется целиком
    const siblings = await db.leg.findMany({ where: { tripId: leg.tripId } })
    const anyOpen = siblings.some((l) => l.status !== 'completed' && l.status !== 'cancelled')
    const trip = await db.trip.findUnique({ where: { id: leg.tripId } })
    if (!anyOpen && trip && trip.status === 'draft') {
      await db.trip.update({ where: { id: trip.id }, data: { status: 'cancelled', endedAt: new Date() } })
      await db.tripEvent.create({
        data: { tripId: trip.id, type: 'cancelled', payload: JSON.stringify({ reason: comment }) },
      })
      cancelledTrips.push(trip.id)
    }
  }
  // живой рейс остался без обратного плеча — снова ждёт обратную загрузку
  for (const tripId of touchedTrips) {
    if (cancelledTrips.includes(tripId)) continue
    const trip = await db.trip.findUnique({ where: { id: tripId } })
    if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) continue
    const openLegs = await db.leg.findMany({ where: { tripId, status: { notIn: ['completed', 'cancelled'] } } })
    const hasOpenMain = openLegs.some((l) => l.type !== 'return')
    const hasOpenReturn = openLegs.some((l) => l.type === 'return')
    if (hasOpenMain && !hasOpenReturn && !trip.waitingReturn) {
      await db.trip.update({ where: { id: tripId }, data: { waitingReturn: true } })
    }
  }
  return { legs: legs.map((l) => l.id), cancelledTrips }
}

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy']))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к сделкам ATI.SU. Его выдаёт администрация в «Профилях и доступах»' } },
      { status: 403 },
    )
  }
  return NextResponse.json({ deals: await listDeals(user.id, user.role), me: { id: user.id, role: user.role } })
}

export async function POST(req: Request) {
  const body = await req.json()
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'own:atisu')
  if (denied) return denied
  const actor = shortName(user.fullName)
  // локальная ссылка: TS не теряет не-null в замыканиях ниже
  const me = user

  // ——— изоляция профилей логистов: заявку ведёт один логист ———
  // Логист действует только со своими заявками и новыми (без владельца):
  // первое действие с новой заявкой забирает её себе — дальше чужой она закрыта.
  // Администрация работает со всеми. null — доступ есть.
  function dealForbidden(deal: { ownerId: string | null }): string | null {
    if (me.role === 'admin') return null
    if (deal.ownerId == null || deal.ownerId === me.id) return null
    return 'Заявку ведёт другой логист — профили заявок закрыты'
  }

  async function claimDealIfNeeded(deal: { id: string; ownerId: string | null }): Promise<void> {
    if (me.role === 'logist' && deal.ownerId == null) {
      await db.atiDeal.update({
        where: { id: deal.id },
        data: { ownerId: me.id, ownerName: me.fullName },
      })
    }
  }

  // --- взять заявку себе: логист закрепляет новую заявку за профилем ---
  if (body.action === 'claim') {
    const { dealId } = body as { dealId?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.ownerId && deal.ownerId !== user.id) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: `Заявку уже ведёт ${deal.ownerName ?? 'другой логист'}` } }, { status: 409 })
    }
    if (deal.ownerId === user.id) {
      return NextResponse.json({ ok: true, message: 'Заявка уже за вами' })
    }
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: { ownerId: user.id, ownerName: user.fullName },
    })
    await logDealEvent(deal.id, {
      kind: 'claim',
      userName: actor,
      comment: `Заявка взята логистом (изоляция профилей)`,
    })
    await audit({
      actorRole: 'logist', actorName: actor, object: 'ati_deal', objectId: deal.id,
      field: 'claimed', became: `${deal.from} → ${deal.to}`,
      comment: 'Заявка закреплена за логистом (изоляция профилей)',
    })
    return NextResponse.json({ ok: true, deal: updated, message: `Заявка ${deal.from} → ${deal.to} закреплена за ${actor}` })
  }

  // --- предварительное согласование: снимок груза уходит в заявку ---
  if (body.action === 'create') {
    const load = (body.load ?? {}) as LoadSnapshot
    if (!load.id || !load.from || !load.to || !load.cargo || !load.carrier?.firm) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неполные данные груза' } }, { status: 400 })
    }

    const existing = await db.atiDeal.findUnique({ where: { loadId: load.id } })
    if (existing && existing.status === 'active') {
      return NextResponse.json({
        error: { code: 'CONFLICT', message: `Груз уже в заявках (${existing.stage === 'full' ? 'в силе' : 'предварительное'})` },
      }, { status: 409 })
    }

    const data = {
      loadId: load.id,
      atiId: load.ati_id ?? null,
      from: load.from,
      fromRegion: load.from_region ?? null,
      to: load.to,
      toRegion: load.to_region ?? null,
      km: load.km ?? null,
      bodies: Array.isArray(load.bodies) ? load.bodies.join(' / ') : null,
      cargo: load.cargo,
      weightT: load.weight_t ?? null,
      volumeM3: load.volume_m3 ?? null,
      loadDateFrom: load.date_from ?? null,
      loadDateTo: load.date_to ?? null,
      rate: load.rate ?? null,
      perKm: load.per_km ?? null,
      payment: load.payment ?? null,
      ndsPct: load.nds_pct ?? null,
      carrierFirm: load.carrier.firm,
      carrierRating: load.carrier.rating ?? null,
      contactName: load.contact_name ?? null,
      contactPhone: load.contact_phone ?? null,
      stage: 'preliminary',
      status: 'active',
      // ручное согласование — заявка уже «договорились» (до этого этапа —
      // только у взятых с площадки/биржи грузов, они стартуют с «взята»)
      pipeline: 'agreed',
      comment: typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null,
      cancelReason: null,
      docsAt: null,
      agreedAt: new Date(),
      createdById: user.id,
      createdByName: actor,
      ownerId: user.id,
      ownerName: user.fullName,
    }

    // раньше уже отменяли этот груз? — заводим заявку заново поверх (loadId уникален)
    const deal = existing
      ? await db.atiDeal.update({ where: { loadId: load.id }, data })
      : await db.atiDeal.create({ data })

    await logDealEvent(deal.id, {
      kind: 'create',
      userName: actor,
      comment: `Предварительное согласование: ставка ${load.rate != null ? `${load.rate} ₽` : '—'}, погрузка ${load.date_from ?? '—'}`,
    })
    await audit({
        actorRole: 'logist',
        actorName: actor,
        object: 'ati_deal',
        objectId: deal.id,
        field: 'preliminary',
        became: `${load.from} → ${load.to} · ${load.carrier.firm}`,
        comment: 'Предварительное согласование груза с биржи ATI.SU',
      })
    return NextResponse.json({
      ok: true,
      deal,
      message: `Предварительное согласование: ${load.from} → ${load.to} (${load.carrier.firm}). Документы ещё не обменяны.`,
    })
  }

  // --- документы обменяны: заявка вступает в силу ---
  if (body.action === 'docs') {
    const { dealId } = body as { dealId?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status !== 'active') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка отменена — сначала верните её в работу' } }, { status: 409 })
    }
    if (deal.stage === 'full') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Документы уже обменяны — заявка в силе' } }, { status: 409 })
    }
    const closed = dealForbidden(deal)
    if (closed) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closed } }, { status: 403 })
    await claimDealIfNeeded(deal)
    const updated = await db.atiDeal.update({ where: { id: dealId }, data: { stage: 'full', docsAt: new Date(), pipeline: 'agreed' } })
    await logDealEvent(deal.id, {
      kind: 'docs',
      userName: actor,
      comment: 'Документы обменяны — заявка вступила в силу',
    })
    await audit({
        actorRole: 'logist',
        actorName: actor,
        object: 'ati_deal',
        objectId: deal.id,
        field: 'full',
        was: 'preliminary',
        became: 'full',
        comment: `Документы обменяны — заявка вступила в силу: ${deal.from} → ${deal.to}`,
      })
    return NextResponse.json({
      ok: true,
      deal: updated,
      message: `Заявка вступила в силу: ${deal.from} → ${deal.to}. Документы обменяны.`,
    })
  }

  // --- груз в плане: назначаем состав (черновой рейс) или добавляем плечо к рейсу ---
  if (body.action === 'plan') {
    const { dealId, mode = 'new', driverId, vehicleId, trailerId, tripId } = body as {
      dealId?: string; mode?: 'new' | 'append'; driverId?: string; vehicleId?: string; trailerId?: string; tripId?: string
    }
    if (!dealId || !driverId || !vehicleId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите сделку, водителя и тягач' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status !== 'active') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка отменена — сначала верните её в работу' } }, { status: 409 })
    }
    if (deal.stage !== 'full') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Сначала обменяйтесь документами — заявка должна вступить в силу' } }, { status: 409 })
    }
    const closedPlan = dealForbidden(deal)
    if (closedPlan) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedPlan } }, { status: 403 })
    await claimDealIfNeeded(deal)
    const alreadyPlanned = await db.leg.findFirst({
      where: { dealId: deal.id, status: { notIn: ['completed', 'cancelled'] } },
    })
    if (alreadyPlanned) {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Груз уже в плане — сначала снимите его с состава' } }, { status: 409 })
    }

    const driver = await db.driver.findUnique({ where: { id: driverId } })
    if (!driver || driver.status !== 'active') {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Водитель должен быть в строю' } }, { status: 400 })
    }
    const vehicle = await db.vehicle.findUnique({ where: { id: vehicleId } })
    if (!vehicle || vehicle.ownershipType !== 'OWNED' || vehicle.isRepair) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Тягач должен быть из собственного парка и не в ремонте' } }, { status: 400 })
    }
    if (deal.weightT != null && vehicle.capacityT != null && vehicle.capacityT < deal.weightT) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: `Ёмкость ${Math.round(vehicle.capacityT)} т меньше веса груза ${deal.weightT} т` } }, { status: 400 })
    }

    const legData = {
      cargoSource: 'ati' as const,
      dealId: deal.id,
      loadPoint: deal.from,
      unloadPoint: deal.to,
      loadDatePlan: parseDealDate(deal.loadDateFrom),
      cargoDesc: deal.cargo,
      weightT: deal.weightT,
      rate: deal.rate,
      kmPlan: deal.km,
      status: 'assigned' as const,
      statusSource: 'driver' as const,
    }

    if (mode === 'append') {
      // груз встаёт следующим плечом к текущему рейсу (обратка без порожняка)
      if (!tripId) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите рейс для добавления плеча' } }, { status: 400 })
      }
      const trip = await db.trip.findUnique({ where: { id: tripId } })
      if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) {
        return NextResponse.json({ error: { code: 'CONFLICT', message: 'Рейс не найден или уже завершён' } }, { status: 409 })
      }
      if (trip.driverId !== driverId || trip.vehicleId !== vehicleId) {
        return NextResponse.json({ error: { code: 'CONFLICT', message: 'Состав рейса изменился — обновите подбор' } }, { status: 409 })
      }
      const maxSeq = await db.leg.findFirst({ where: { tripId: trip.id }, orderBy: { seq: 'desc' } })
      const leg = await db.leg.create({
        data: { ...legData, tripId: trip.id, seq: (maxSeq?.seq ?? 0) + 1, type: 'return' },
      })
      await db.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
      await db.tripEvent.create({
        data: { tripId: trip.id, type: 'leg_appended', actorId: actor, payload: JSON.stringify({ dealId: deal.id, legId: leg.id, source: 'ati', return: true }) },
      })
      await logDealEvent(deal.id, {
        kind: 'plan',
        userName: actor,
        comment: `Назначен состав: ${driver.fullName} — плечо (обратка) к рейсу`,
      })
      // обратка запланирована — рейс больше не «ждёт обратный маршрут»
      if (trip.waitingReturn) {
        await db.trip.update({ where: { id: trip.id }, data: { waitingReturn: false } })
      }
      await audit({
          actorRole: 'logist', actorName: actor, object: 'ati_deal', objectId: deal.id,
          field: 'planned', became: `плечо ${leg.seq} к рейсу ${trip.id.slice(0, 8)} · ${driver.fullName}`,
          comment: `Груз ATI.SU ${deal.from} → ${deal.to} добавлен плечом к рейсу`,
        })
      // уведомление водителю: появился обратный маршрут (заметка в приложение,
      // лента заказов обновится сама при ближайшем опросе)
      const note = await pushNoteToDriverApp(
        driver.id,
        `Появился обратный маршрут: ${deal.from} → ${deal.to} · ${deal.cargo}${deal.rate != null ? ` · ${deal.rate.toLocaleString('ru-RU')} ₽` : ''}`,
        'return',
      )
      // все окна платформы узнают о назначении мгновенно (WS-шина)
      notifyLive({ type: 'ATI_DEAL_PLANNED' })
      return NextResponse.json({ ok: true, tripId: trip.id, legId: leg.id, driverNotified: note.sent, message: `Груз ${deal.from} → ${deal.to} — плечо к рейсу ${driver.fullName}. ${note.sent ? 'Водитель получил уведомление о появлении обратного маршрута.' : 'Водитель увидит обратку в ленте заказов приложения.'} Видно в «Обратных рейсах» и «Планировании».` })
    }

    // mode=new: новый рейс-черновик под груз (назначен, выезд по плану)
    const trailer = trailerId ? await db.trailer.findUnique({ where: { id: trailerId } }) : null
    if (trailerId && (!trailer || trailer.ownershipType !== 'OWNED')) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Прицеп должен принадлежать собственному парку' } }, { status: 400 })
    }
    const busy = await db.trip.findFirst({
      where: {
        status: { in: ['active', 'draft'] },
        OR: [
          { vehicleId: vehicle.id },
          { driverId: driver.id },
          ...(trailer ? [{ trailerId: trailer.id }] : []),
        ],
      },
    })
    if (busy) {
      return NextResponse.json({ error: { code: 'STATE', message: 'Состав уже занят (рейс в работе или назначен) — выберите другого' } }, { status: 409 })
    }
    const trip = await db.trip.create({
      // активный сразу: заказ назначен водителю (как с заказами 1С) — водитель
      // подтверждает его в приложении, рейс идёт по лестнице статусов
      data: { vehicleId: vehicle.id, trailerId: trailer?.id ?? null, driverId: driver.id, status: 'active', ackStatus: 'pending' },
    })
    const leg = await db.leg.create({ data: { ...legData, tripId: trip.id, seq: 1, type: 'main' } })
    await db.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
    await db.tripEvent.create({
      data: { tripId: trip.id, type: 'assigned', actorId: actor, payload: JSON.stringify({ dealId: deal.id, source: 'ati' }) },
    })
    await logDealEvent(deal.id, {
      kind: 'plan',
      userName: actor,
      comment: `Назначен состав: ${driver.fullName} на ${vehicle.plate} — новый рейс`,
    })
    await audit({
        actorRole: 'logist', actorName: actor, object: 'ati_deal', objectId: deal.id,
        field: 'planned', became: `новый рейс ${trip.id.slice(0, 8)} · ${driver.fullName} · ${vehicle.brand} (${vehicle.plate})`,
        comment: `Груз ATI.SU ${deal.from} → ${deal.to} назначен свободному составу`,
      })
    // уведомление водителю: назначен рейс по грузу с биржи (заметка в приложение)
    const note = await pushNoteToDriverApp(
      driver.id,
      `Назначен рейс по грузу ATI.SU: ${deal.from} → ${deal.to} · ${deal.cargo}${deal.rate != null ? ` · ${deal.rate.toLocaleString('ru-RU')} ₽` : ''}`,
      'return',
    )
    notifyLive({ type: 'ATI_DEAL_PLANNED' })
    return NextResponse.json({
      ok: true, tripId: trip.id, legId: leg.id, driverNotified: note.sent,
      message: `Груз ${deal.from} → ${deal.to} в плане: ${driver.fullName} на ${vehicle.plate}. Рейс назначен — водитель получит уведомление и подтвердит его в приложении.`,
    })
  }

  // --- снять груз с состава (плечо отменяется, рейс-черновик закрывается) ---
  if (body.action === 'unplan') {
    const { dealId } = body as { dealId?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    const closedUnplan = dealForbidden(deal)
    if (closedUnplan) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedUnplan } }, { status: 403 })
    const res = await cancelPlannedLegs(deal.id, 'Груз ATI.SU снят с состава')
    await logDealEvent(deal.id, {
      kind: 'plan',
      userName: actor,
      comment: 'Снят с состава — заявка снова ждёт назначения',
    })
    await audit({
        actorRole: 'logist', actorName: actor, object: 'ati_deal', objectId: deal.id,
        field: 'unplanned', was: 'planned', became: 'снят с состава',
        comment: `Груз ${deal.from} → ${deal.to} снят с плана (плеч отменено: ${res.legs.length})`,
      })
    return NextResponse.json({ ok: true, ...res, message: `Груз снят с плана (плеч отменено: ${res.legs.length})` })
  }

  // --- договорённость не состоялась ---
  if (body.action === 'cancel') {
    const { dealId, reason } = body as { dealId?: string; reason?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status === 'cancelled') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка уже отменена' } }, { status: 409 })
    }
    const closedCancel = dealForbidden(deal)
    if (closedCancel) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedCancel } }, { status: 403 })
    await claimDealIfNeeded(deal)
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: { status: 'cancelled', cancelReason: typeof reason === 'string' && reason.trim() ? reason.trim() : null },
    })
    // каскад: назначенное по сделке плечо отменяется — занятость и график обновляются
    const cascade = await cancelPlannedLegs(deal.id, 'Сделка ATI.SU отменена')
    await logDealEvent(deal.id, {
      kind: 'cancel',
      userName: actor,
      comment: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Договорённость не состоялась',
    })
    await audit({
        actorRole: 'logist',
        actorName: actor,
        object: 'ati_deal',
        objectId: deal.id,
        field: 'cancelled',
        was: deal.stage,
        became: 'cancelled',
        comment: `Отмена заявки: ${deal.from} → ${deal.to}${typeof reason === 'string' && reason.trim() ? ` — ${reason.trim()}` : ''}`,
      })
    return NextResponse.json({
      ok: true,
      deal: updated,
      message: `Заявка отменена: ${deal.from} → ${deal.to}${cascade.legs.length ? ` · назначенное плечо снято с плана` : ''}`,
    })
  }

  // --- вернуть отменённую заявку к предварительной ---
  if (body.action === 'restore') {
    const { dealId } = body as { dealId?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status !== 'cancelled') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка не отменена' } }, { status: 409 })
    }
    const closedRestore = dealForbidden(deal)
    if (closedRestore) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedRestore } }, { status: 403 })
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: { status: 'active', stage: 'preliminary', cancelReason: null, docsAt: null, agreedAt: new Date(), pipeline: 'agreed', ownerId: user.id, ownerName: user.fullName },
    })
    await logDealEvent(deal.id, {
      kind: 'restore',
      userName: actor,
      comment: 'Заявка возвращена в работу (предварительное согласование)',
    })
    await audit({
        actorRole: 'logist',
        actorName: actor,
        object: 'ati_deal',
        objectId: deal.id,
        field: 'restored',
        was: 'cancelled',
        became: 'preliminary',
        comment: `Заявка возвращена в работу: ${deal.from} → ${deal.to}`,
      })
    return NextResponse.json({ ok: true, deal: updated, message: `Заявка возвращена к предварительному согласованию: ${deal.from} → ${deal.to}` })
  }

  // --- условия договорённости ---
  if (body.action === 'note') {
    const { dealId, comment } = body as { dealId?: string; comment?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    const closedNote = dealForbidden(deal)
    if (closedNote) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedNote } }, { status: 403 })
    await claimDealIfNeeded(deal)
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: { comment: typeof comment === 'string' && comment.trim() ? comment.trim() : null },
    })
    await logDealEvent(deal.id, {
      kind: 'note',
      userName: actor,
      comment: typeof comment === 'string' ? comment : null,
    })
    return NextResponse.json({ ok: true, deal: updated, message: 'Условия договорённости обновлены' })
  }

  // --- шаг работы по заявке: дозвон / связались / договорились (журнал +
  //     стадия пайплайна). «Может быть, что я не смог дозвониться, а потерять
  //     не хочу» — шаг не дозвон НЕ закрывает заявку, а оставляет её в
  //     категории «Не дозвонились» с записью «кому звонили» ---
  if (body.action === 'call') {
    const { dealId, result, contactName, comment } = body as {
      dealId?: string; result?: string; contactName?: string; comment?: string
    }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const RESULT_TO_PIPELINE: Record<string, { pipeline: string; label: string }> = {
      noanswer: { pipeline: 'noanswer', label: 'не дозвонились' },
      reached: { pipeline: 'reached', label: 'связались' },
      agreed: { pipeline: 'agreed', label: 'договорились' },
    }
    const mapped = result ? RESULT_TO_PIPELINE[result] : undefined
    if (!mapped) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Исход шага: noanswer / reached / agreed' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status !== 'active') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка отменена — сначала верните её в работу' } }, { status: 409 })
    }
    const closedCall = dealForbidden(deal)
    if (closedCall) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedCall } }, { status: 403 })
    await claimDealIfNeeded(deal)
    // «договорились» — тоже предварительное согласование (как прежде)
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: {
        pipeline: mapped.pipeline,
        ...(mapped.pipeline === 'agreed' ? { stage: 'preliminary', agreedAt: new Date() } : {}),
        ...(contactName && contactName.trim() ? { contactName: contactName.trim() } : {}),
      },
    })
    await logDealEvent(deal.id, {
      kind: 'call',
      userName: actor,
      contactName: contactName && contactName.trim() ? contactName.trim() : deal.contactName,
      result: mapped.pipeline,
      comment: typeof comment === 'string' ? comment : null,
    })
    return NextResponse.json({
      ok: true,
      deal: updated,
      message: `Шаг записан: ${mapped.label}${contactName && contactName.trim() ? ` · ${contactName.trim()}` : ''}`,
    })
  }

  // --- смена линейной стадии работы без звонка (шаг назад/вперёд вручную) ---
  if (body.action === 'pipeline') {
    const { dealId, pipeline, comment } = body as { dealId?: string; pipeline?: string; comment?: string }
    if (!dealId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите заявку' } }, { status: 400 })
    }
    const PIPELINES = ['new', 'noanswer', 'reached', 'agreed'] as const
    if (!pipeline || !(PIPELINES as readonly string[]).includes(pipeline)) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Стадия: new / noanswer / reached / agreed' } }, { status: 400 })
    }
    const deal = await db.atiDeal.findUnique({ where: { id: dealId } })
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    if (deal.status !== 'active') {
      return NextResponse.json({ error: { code: 'CONFLICT', message: 'Заявка отменена — сначала верните её в работу' } }, { status: 409 })
    }
    const closedPipe = dealForbidden(deal)
    if (closedPipe) return NextResponse.json({ error: { code: 'FORBIDDEN', message: closedPipe } }, { status: 403 })
    await claimDealIfNeeded(deal)
    const updated = await db.atiDeal.update({
      where: { id: dealId },
      data: {
        pipeline,
        ...(pipeline === 'agreed' ? { stage: 'preliminary', agreedAt: new Date() } : {}),
      },
    })
    await logDealEvent(deal.id, {
      kind: 'stage',
      userName: actor,
      result: pipeline,
      comment: typeof comment === 'string' ? comment : null,
    })
    return NextResponse.json({ ok: true, deal: updated, message: 'Стадия заявки обновлена' })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
