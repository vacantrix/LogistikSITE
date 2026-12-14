import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

/**
 * Редактирование заказа — для случаев правки «по факту»: поменялись даты,
 * пункты, заказчик, а главное — ПЕРЕНАЗНАЧЕНИЕ РЕЙСА и смена водителя/
 * тягача/прицепа у заказа, который уже в работе.
 *
 * Три действия (все — по праву own:orderEdit, «Редактирование заказов»):
 *  — save: правка полей заказа (заказчик, груз, пункты, даты, ставка, КП);
 *    синхронно подтягиваются ещё не начатые плечи рейса (погрузка/выгрузка/даты);
 *  — reassign-composition: смена состава рейса, несущего заказ (водитель,
 *    тягач, прицеп) — рейс остаётся тем же, машина и экипаж меняются;
 *    подтверждение водителя сбрасывается (новый состав подтверждает заново);
 *  — reassign-trip: перенос заказа на другой активный рейс (плечо уезжает
 *    в другой рейс, опустевший рейс закрывается).
 *
 * Каждое изменение пишется в единый журнал платформы (журнал диспетчерской):
 * кто, что, было → стало — переназначения видны в истории рейса.
 */

/** Свободен ли элемент состава: не занят в ДРУГОМ активном/черновом рейсе */
async function busyElsewhere(kind: 'driverId' | 'vehicleId' | 'trailerId', id: string, exceptTripId: string): Promise<boolean> {
  return !!(await db.trip.findFirst({
    where: { status: { in: ['active', 'draft'] }, [kind]: id, NOT: { id: exceptTripId } },
  }))
}

/** Проверка состава собственного парка (как при назначении): своя техника,
 *  не в ремонте, водитель в строю, никто не занят в другом рейсе */
async function checkComposition(vehicleId: string, driverId: string, trailerId: string | null, exceptTripId: string): Promise<string | null> {
  const vehicle = await db.vehicle.findUnique({ where: { id: vehicleId } })
  if (!vehicle || vehicle.ownershipType !== 'OWNED') return 'ТС должен принадлежать собственному парку АЭМЗ'
  if (vehicle.isRepair) return `ТС ${vehicle.plate} в ремонте — назначение недоступно`
  if (trailerId) {
    const trailer = await db.trailer.findUnique({ where: { id: trailerId } })
    if (!trailer || trailer.ownershipType !== 'OWNED') return 'Прицеп должен принадлежать собственному парку АЭМЗ'
    if (trailer.isRepair) return `Прицеп ${trailer.plate} в ремонте — назначение недоступно`
    if (await busyElsewhere('trailerId', trailerId, exceptTripId)) return `Прицеп ${trailer.plate} уже в другом рейсе`
  }
  const driver = await db.driver.findUnique({ where: { id: driverId } })
  if (!driver || driver.status !== 'active') return 'Водитель должен быть из штатного состава и готов к работе'
  if (await busyElsewhere('vehicleId', vehicleId, exceptTripId)) return `Тягач ${vehicle.plate} уже в другом рейсе`
  if (await busyElsewhere('driverId', driverId, exceptTripId)) return `Водитель ${driver.fullName} уже в другом рейсе`
  return null
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const date = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v.trim()) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  if (!body || typeof body.orderId !== 'string') {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Не указан заказ' } }, { status: 400 })
  }
  // право едино для всех действий: и правка полей, и переназначение рейса/состава
  const denied = await denyUnless(user, 'own:orderEdit')
  if (denied) return denied

  const order = await db.order.findUnique({ where: { id: body.orderId } })
  if (!order) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заказ не найден' } }, { status: 404 })
  }
  const actor = { actorRole: user.role === 'admin' ? 'admin' : 'logist', actorName: shortName(user.fullName) }
  const action = String(body.action ?? '')

  // ——— правка полей заказа ———
  if (action === 'save') {
    // патчатся только поля, ЯВНО переданные в запросе (не передано — не трогаем):
    // частичная правка не должна стирать неуказанные даты и ставку
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
    const patch: Record<string, string | number | Date | null> = {}
    const fields: { key: string; label: string; was: string | number | null; became: string | number | null }[] = []
    const textFields: [string, string][] = [
      ['customer', 'заказчик'], ['product', 'груз'], ['loadPoint', 'погрузка'], ['unloadPoint', 'выгрузка'], ['kp', 'КП/спецификация'],
    ]
    for (const [k, label] of textFields) {
      if (!has(k)) continue
      const was = order[k as 'customer'] ?? ''
      const became = str(body[k]) || was
      if (became !== was) {
        patch[k] = became
        fields.push({ key: k, label, was, became })
      }
    }
    for (const k of ['loadDatePlan', 'unloadDatePlan'] as const) {
      if (!has(k)) continue
      const became = date(body[k])
      const wasMs = order[k] ? order[k]!.getTime() : null
      if ((became ? became.getTime() : null) !== wasMs) {
        patch[k] = became
        fields.push({
          key: k,
          label: k === 'loadDatePlan' ? 'дата погрузки' : 'дата выгрузки',
          was: order[k]?.toLocaleDateString('ru-RU') ?? '—',
          became: became?.toLocaleDateString('ru-RU') ?? '—',
        })
      }
    }
    if (has('tariff')) {
      const became = body.tariff === null ? null : num(body.tariff)
      const was = order.tariff ?? null
      if (became !== was && !(became == null && was == null)) {
        patch.tariff = became
        fields.push({ key: 'tariff', label: 'ставка', was: was?.toLocaleString('ru-RU') ?? '—', became: became?.toLocaleString('ru-RU') ?? '—' })
      }
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ ok: true, changed: 0, message: 'Нет изменений' })
    }
    const updated = await db.order.update({ where: { id: order.id }, data: { ...patch, updatedAt: new Date() } })

    // синхронизация ещё не начатых плечей рейса: маршрут и даты заказа —
    // плечо везёт именно этот заказ; начатые/закрытые плечи не трогаем
    const legs = await db.leg.findMany({ where: { orderId: order.id, status: 'assigned' } })
    for (const leg of legs) {
      await db.leg.update({
        where: { id: leg.id },
        data: {
          ...(patch.loadPoint != null ? { loadPoint: patch.loadPoint as string } : {}),
          ...(patch.unloadPoint != null ? { unloadPoint: patch.unloadPoint as string } : {}),
          ...(patch.loadDatePlan !== undefined ? { loadDatePlan: patch.loadDatePlan as Date | null } : {}),
          ...(patch.unloadDatePlan !== undefined ? { unloadDatePlan: patch.unloadDatePlan as Date | null } : {}),
          ...(patch.tariff !== undefined && leg.rate === order.tariff ? { rate: patch.tariff as number | null } : {}),
        },
      })
    }
    for (const f of fields) {
      await audit({ ...actor, object: 'order', objectId: order.id, field: f.key, was: String(f.was ?? '—'), became: String(f.became ?? '—'), comment: `Правка заказа ${order.number}: ${f.label}` })
    }
    return NextResponse.json({ ok: true, order: updated, changed: fields.length })
  }

  // ——— смена состава рейса, несущего заказ (водитель/тягач/прицеп) ———
  if (action === 'reassign-composition') {
    if (!body.vehicleId || !body.driverId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Выберите тягач и водителя' } }, { status: 400 })
    }
    const leg = await db.leg.findFirst({ where: { orderId: order.id }, orderBy: { seq: 'asc' } })
    if (!leg) {
      return NextResponse.json({ error: { code: 'STATE', message: 'У заказа нет рейса — назначьте состав из карточки заказа' } }, { status: 409 })
    }
    const trip = await db.trip.findUnique({ where: { id: leg.tripId } })
    if (!trip || trip.status !== 'active') {
      return NextResponse.json({ error: { code: 'STATE', message: 'Рейс не активен — переназначение состава недоступно' } }, { status: 409 })
    }
    const trailerId = typeof body.trailerId === 'string' && body.trailerId ? body.trailerId : null
    const problem = await checkComposition(body.vehicleId, body.driverId, trailerId, trip.id)
    if (problem) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: problem } }, { status: 400 })
    }
    const [oldDriver, oldVehicle, oldTrailer, driver, vehicle, trailer] = await Promise.all([
      db.driver.findUnique({ where: { id: trip.driverId } }),
      db.vehicle.findUnique({ where: { id: trip.vehicleId } }),
      trip.trailerId ? db.trailer.findUnique({ where: { id: trip.trailerId } }) : null,
      db.driver.findUnique({ where: { id: body.driverId } }),
      db.vehicle.findUnique({ where: { id: body.vehicleId } }),
      trailerId ? db.trailer.findUnique({ where: { id: trailerId } }) : null,
    ])
    const was = `${oldDriver?.fullName ?? '—'} · ${oldVehicle?.brand ?? '—'} (${oldVehicle?.plate ?? '—'})${oldTrailer ? ` · прицеп ${oldTrailer.plate}` : ''}`
    const became = `${driver?.fullName ?? '—'} · ${vehicle?.brand ?? '—'} (${vehicle?.plate ?? '—'})${trailer ? ` · прицеп ${trailer.plate}` : ''}`

    const updated = await db.trip.update({
      where: { id: trip.id },
      // подтверждение сбрасывается: новый состав подтверждает назначение заново (SLA 30 мин)
      data: { driverId: body.driverId, vehicleId: body.vehicleId, trailerId, ackStatus: 'pending', ackAt: null },
    })
    await db.tripEvent.create({
      data: { tripId: trip.id, type: 'reassigned', actorId: shortName(user.fullName), payload: JSON.stringify({ was, became, orderId: order.id }) },
    })
    await audit({ ...actor, object: 'trip', objectId: trip.id, field: 'composition', was, became, comment: `Переназначение состава рейса заказа ${order.number}` })
    return NextResponse.json({ ok: true, trip: updated })
  }

  // ——— перенос заказа на другой активный рейс ———
  if (action === 'reassign-trip') {
    if (typeof body.targetTripId !== 'string' || !body.targetTripId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Выберите рейс, на который переносится заказ' } }, { status: 400 })
    }
    const target = await db.trip.findUnique({ where: { id: body.targetTripId } })
    if (!target || target.status !== 'active') {
      return NextResponse.json({ error: { code: 'STATE', message: 'Целевой рейс не найден или не активен' } }, { status: 409 })
    }
    // переносимы только неначатые плечи заказа
    const legs = await db.leg.findMany({ where: { orderId: order.id, status: 'assigned' } })
    if (legs.length === 0) {
      return NextResponse.json({ error: { code: 'STATE', message: 'Нет подвижных плеч заказа — рейс уже в работе' } }, { status: 409 })
    }
    const sourceIds = [...new Set(legs.map((l) => l.tripId))]
    if (sourceIds.includes(target.id)) {
      return NextResponse.json({ error: { code: 'STATE', message: 'Заказ уже в этом рейсе' } }, { status: 409 })
    }
    const maxSeq = await db.leg.findFirst({ where: { tripId: target.id }, orderBy: { seq: 'desc' } })
    let seq = maxSeq?.seq ?? 0
    for (const leg of legs) {
      seq += 1
      await db.leg.update({ where: { id: leg.id }, data: { tripId: target.id, seq } })
      await db.statusEvent.create({ data: { legId: leg.id, status: leg.status, actorRole: 'system', comment: 'плечо перенесено на другой рейс', result: 'applied' } })
    }
    await db.tripEvent.create({
      data: { tripId: target.id, type: 'leg_appended', actorId: shortName(user.fullName), payload: JSON.stringify({ orderId: order.id, reassign: true, legs: legs.length }) },
    })
    // опустевшие рейсы закрываются: их состав освобождается для новых заказов
    for (const srcId of sourceIds) {
      const rest = await db.leg.findFirst({ where: { tripId: srcId } })
      if (!rest) {
        await db.trip.update({ where: { id: srcId }, data: { status: 'cancelled' } })
        await db.tripEvent.create({ data: { tripId: srcId, type: 'cancelled', actorId: shortName(user.fullName), payload: JSON.stringify({ reason: 'order_reassigned', orderId: order.id }) } })
      }
    }
    const driver = await db.driver.findUnique({ where: { id: target.driverId } })
    await audit({
      ...actor, object: 'trip', objectId: target.id, field: 'reassign',
      was: `заказ ${order.number} в прежнем рейсе`, became: `заказ ${order.number} → ${driver?.fullName ?? 'рейс'}`,
      comment: 'Переназначение рейса: заказ перенесён на другой рейс (опустевший рейс закрыт)',
    })
    return NextResponse.json({ ok: true, tripId: target.id })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
