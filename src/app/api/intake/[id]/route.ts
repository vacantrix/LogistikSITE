import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'
import { requireUser, type SessionUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { notifyLive } from '@/lib/notify'
import { plog } from '@/lib/platform-log'
import { normalizePoint } from '@/lib/points'
import { parseRuDate, TRUCK_TYPES } from '@/lib/requests'
import { scopeAllows } from '@/lib/transport-scope'
import { bindOrderToIntake } from '@/lib/unified-state'

export const dynamic = 'force-dynamic'

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const actorOf = (u: SessionUser) => ({ login: u.login, name: u.name, role: u.role })

/** Следующий номер черновика привлечённого транспорта (Z-N): как в /api/requests */
async function nextRequestNumber(): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number | null }[]>`
    SELECT MAX(CAST(SUBSTR(number, 3) AS INTEGER)) AS n FROM "Request" WHERE number LIKE 'Z-%'`
  const max = Number(rows[0]?.n ?? 1000)
  return (Number.isFinite(max) ? Math.max(max, 1000) : 1000) + 1
}

/**
 * POST /api/intake/[id] — распределить заявку «АЭМЗ потока»:
 *  target=attracted → черновик заявки привлечённого транспорта (Request, DRAFT);
 *  target=own       → заказ собственного парка (DispatchOrder): без назначения
 *                     (статус «новый», дальше работа в «Заказах») или сразу
 *                     составом из подсказки планирования (driverId/vehicleId —
 *                     новый рейс; tripId — плечом к рейсу в работе).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const { id } = await ctx.params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })
  const target = str(body.target, 20)

  const intake = await db.intakeRequest.findUnique({ where: { id } })
  if (!intake) return NextResponse.json({ error: 'Заявка потока не найдена' }, { status: 404 })
  if (intake.status !== 'pending') {
    return NextResponse.json({ error: 'Заявка уже распределена' }, { status: 409 })
  }

  // ——— заявки потока — общая очередь на распределение: кто первый, тот и
  // распределяет. Закрепления за логистом нет (изоляция профилей действует
  // на заявки ATI.SU), серверного барьера между логистами здесь не нужно ———

  // ——— привлечённый транспорт: черновик заявки (как «Сохранить в черновики») ———
  if (target === 'attracted') {
    if (!(await allowedFor(auth, 'draft:create'))) {
      return NextResponse.json({ error: permDenied('draft:create') }, { status: 403 })
    }
    const cargoTypeId = str(body.cargoTypeId, 64) || null
    const cargoType = cargoTypeId ? await db.cargoType.findUnique({ where: { id: cargoTypeId } }) : null
    if (!cargoType) return NextResponse.json({ error: 'Выберите груз из справочника грузов' }, { status: 400 })
    const tonnage = Number(body.tonnage ?? intake.tonnage)
    if (!Number.isFinite(tonnage) || tonnage <= 0 || tonnage > 200) {
      return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
    }
    const truckType = str(body.truckType, 40) || intake.truckType
    if (!TRUCK_TYPES.includes(truckType)) {
      return NextResponse.json({ error: `Тип ТС — ${TRUCK_TYPES.join(' или ')}` }, { status: 400 })
    }
    // специализация логиста: нельзя завести заявку в чужой группе транспорта
    if (auth.role === 'logist' && !scopeAllows(auth.transportScope, truckType)) {
      return NextResponse.json({ error: `Заявки типа «${truckType}» вне вашей специализации — обратитесь к администратору` }, { status: 403 })
    }
    const fromPoint = normalizePoint(body.fromPoint ?? intake.fromPoint)
    const toPoint = normalizePoint(body.toPoint ?? intake.toPoint)
    if (!fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
    if (!toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })

    const rateRaw = body.rate == null || body.rate === '' ? intake.rate : Number(body.rate)
    const rate = rateRaw != null && Number.isFinite(rateRaw) && rateRaw > 0 ? Math.round(rateRaw) : 0
    const loadDate = str(body.loadDate ?? intake.loadDate, 20) || '—'
    if (loadDate !== '—') {
      const d = parseRuDate(loadDate)
      if (!d) return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
    }
    const comment = str(body.comment ?? intake.comment, 1000)
    const loadWindow = str(body.loadWindow ?? intake.loadWindow, 40) || '08:00–12:00'

    // номер черновика: Z-N; при коллизии пробуем следующий
    for (let attempt = 0; attempt < 5; attempt++) {
      const number = `Z-${(await nextRequestNumber()) + attempt}`
      try {
        const request = await db.request.create({
          data: {
            number,
            fromPoint, toPoint,
            cargo: cargoType.name,
            cargoTypeId: cargoType.id,
            comment,
            createdBy: auth.name || '—',
            tonnage, truckType,
            mode: 'AUCTION',
            startRate: rate,
            loadDate, loadWindow,
            deadline: null,
            status: 'DRAFT',
            events: {
              create: {
                type: 'REQUEST_DRAFTED',
                message: `Из «АЭМЗ потока» (заявка №${intake.number}): заявка сохранена в черновики — на площадку не опубликована`,
              },
            },
          },
        })
        // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заявка распределена → заказ-поколение в слое
        // (если заявку уже возили — это поколение N+1 со ссылкой на предыдущее)
        await bindOrderToIntake('request', request.id, intake.id)
        const updated = await db.intakeRequest.update({
          where: { id: intake.id },
          data: { status: 'attracted', routedBy: auth.name || auth.login, routedAt: new Date(), targetId: request.id },
        })
        notifyLive({ type: 'INTAKE_ROUTED', requestId: request.id })
        await plog({
          type: 'INTAKE_ROUTED',
          source: 'api/intake',
          actor: actorOf(auth),
          requestId: request.id,
          requestNumber: request.number,
          message: `Заявка потока №${intake.number} распределена в привлечённый транспорт: черновик №${request.number} (${fromPoint} → ${toPoint}, ${cargoType.name})`,
        })
        return NextResponse.json({ intake: updated, request: { id: request.id, number: request.number } })
      } catch (e) {
        const code = (e as { code?: string }).code
        if (code === 'P2002') continue
        console.error('intake route attracted error', e)
        return NextResponse.json({ error: 'Не удалось создать черновик заявки' }, { status: 500 })
      }
    }
    return NextResponse.json({ error: 'Не удалось выдать номер заявки — повторите' }, { status: 409 })
  }

  // ——— собственный транспорт: заказ в «Заказах» (с назначением или без) ———
  if (target === 'own') {
    if (!(await allowedFor(auth, 'own:process'))) {
      return NextResponse.json({ error: permDenied('own:process') }, { status: 403 })
    }
    const driverId = str(body.driverId, 64) || null
    const vehicleId = str(body.vehicleId, 64) || null
    const trailerId = str(body.trailerId, 64) || null
    const tripId = str(body.tripId, 64) || null
    // плечо к рейсу в работе (подсказка «освобождается к погрузке») приоритетнее
    // нового рейса: у кандидата есть и driverId/vehicleId, и tripId — это
    // именно добавление плеча, а не отдельный рейс
    const append = !!tripId
    const newTrip = !tripId && !!driverId && !!vehicleId
    const assign = append || newTrip
    if (assign && !(await allowedFor(auth, 'own:assign'))) {
      return NextResponse.json({ error: permDenied('own:assign') }, { status: 403 })
    }

    // заказ создаём с внешним ключом потока: externalId уникален
    const loadDate = str(body.loadDate ?? intake.loadDate, 20)
    const parsed = parseRuDate(loadDate || '—')
    if (loadDate && !parsed) {
      return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
    }
    const loadPlan = parsed ? new Date(parsed.getTime() + 9 * 3600_000) : null
    const rate = intake.rate != null && intake.tonnage > 0
      ? Math.round(intake.rate * intake.tonnage)
      : intake.rate != null ? Math.round(intake.rate) : null

    // проверка состава при новом рейсе (как в /kontur/api/orders action=plan)
    if (newTrip) {
      const vehicle = await kdb.vehicle.findUnique({ where: { id: vehicleId } })
      if (!vehicle || vehicle.ownershipType !== 'OWNED') {
        return NextResponse.json({ error: 'ТС должен принадлежать собственному парку АЭМЗ' }, { status: 400 })
      }
      if (vehicle.isRepair) {
        return NextResponse.json({ error: 'ТС в ремонте — назначение недоступно' }, { status: 400 })
      }
      const trailer = trailerId ? await kdb.trailer.findUnique({ where: { id: trailerId } }) : null
      if (trailerId && (!trailer || trailer.ownershipType !== 'OWNED')) {
        return NextResponse.json({ error: 'Прицеп должен принадлежать собственному парку АЭМЗ' }, { status: 400 })
      }
      const driver = await kdb.driver.findUnique({ where: { id: driverId } })
      if (!driver || driver.status !== 'active') {
        return NextResponse.json({ error: 'Водитель должен быть из штатного состава и готов к работе' }, { status: 400 })
      }
      const busy = await kdb.trip.findFirst({
        where: {
          status: { in: ['active', 'draft'] },
          OR: [
            { vehicleId },
            { driverId },
            ...(trailer ? [{ trailerId: trailer.id }] : []),
          ],
        },
      })
      if (busy) {
        return NextResponse.json({ error: 'ТС/водитель/прицеп уже в активном рейсе — выберите свободные из парка' }, { status: 409 })
      }
    }

    // рейс плечом к текущему (подсказка «освобождается к погрузке»): проверяем рейс —
    // состав рейса уже занят своим рейсом (это ожидаемо), проверяем только совпадение
    if (append) {
      const trip = await kdb.trip.findUnique({ where: { id: tripId! } })
      if (!trip || trip.status !== 'active') {
        return NextResponse.json({ error: 'Рейс не найден или уже завершён' }, { status: 409 })
      }
      if (driverId && trip.driverId !== driverId) {
        return NextResponse.json({ error: 'Состав рейса изменился — обновите подсказки' }, { status: 409 })
      }
    }

    // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заявку уже могли возить (срыв/отмена с возвратом
    // в очередь) — новый заказ станет поколением N+1. Номер остаётся номером
    // заявки, а технический externalId обязан быть уникальным между поколениями
    const prevStates = await db.unifiedOrderState.findMany({
      where: { intakeId: intake.id },
      orderBy: { generation: 'desc' },
    })
    const generation = (prevStates[0]?.generation ?? 0) + 1
    const externalId = generation > 1 ? `INTAKE-${intake.number}-G${generation}` : `INTAKE-${intake.number}`

    const konturUser = await getSessionUser() // роль и имя для журнала платформы
    const order = await kdb.order.create({
      data: {
        externalId,
        number: intake.number,
        customer: str(body.customer ?? intake.customer, 200) || intake.customer,
        product: str(body.cargo ?? intake.cargo, 120) || intake.cargo,
        loadPoint: intake.fromPoint,
        unloadPoint: intake.toPoint,
        loadDatePlan: loadPlan,
        unloadDatePlan: null,
        tariff: rate,
        kp: null,
        source: 'intake',
        extra: JSON.stringify({
          from: 'АЭМЗ поток',
          intakeId: intake.id,
          intakeNumber: intake.number,
          loadWindow: intake.loadWindow || '',
          comment: intake.comment || '',
          searchSource: intake.source || '',
        }),
        status: assign ? 'planned' : 'new',
      },
    })

    // ——— назначение сразу из подсказки планирования: новый рейс или плечо к рейсу ———
    let tripIdOut: string | null = null
    let legIdOut: string | null = null
    let driverName: string | null = null
    let driverNotified = false
    if (newTrip) {
      const driver = await kdb.driver.findUnique({ where: { id: driverId } })
      const vehicle = await kdb.vehicle.findUnique({ where: { id: vehicleId } })
      const trip = await kdb.trip.create({
        data: { vehicleId, trailerId: trailerId || null, driverId, status: 'active', ackStatus: 'pending' },
      })
      const leg = await kdb.leg.create({
        data: {
          tripId: trip.id,
          seq: 1,
          type: 'main',
          cargoSource: 'manual',
          loadPoint: order.loadPoint,
          unloadPoint: order.unloadPoint,
          loadDatePlan: order.loadDatePlan,
          unloadDatePlan: order.unloadDatePlan,
          cargoDesc: order.product,
          rate: order.tariff,
          orderId: order.id,
          // контакт менеджера-контрагента заявки → строка плана (срез-лист)
          managerName: intake.managerName ?? null,
          managerPhone: intake.managerPhone ?? null,
          managerEmail: intake.managerEmail ?? null,
          status: 'assigned',
          statusSource: 'driver',
        },
      })
      await kdb.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
      await kdb.tripEvent.create({ data: { tripId: trip.id, type: 'assigned' } })
      tripIdOut = trip.id
      legIdOut = leg.id
      driverName = driver?.fullName ?? null
      // уведомление водителю в приложение: назначен рейс по заявке из потока
      const note = await pushNoteToDriverApp(
        driverId,
        `Назначен рейс по заявке №${intake.number}: ${order.loadPoint} → ${order.unloadPoint} · ${order.product}`,
        'info',
      )
      driverNotified = note.sent
      await audit({
        actorRole: konturUser?.role === 'admin' ? 'admin' : 'logist',
        actorName: shortName((konturUser?.fullName ?? (auth.name || auth.login))),
        object: 'trip',
        objectId: trip.id,
        field: 'assigned',
        became: `${driver?.fullName ?? '—'} · ${vehicle?.brand ?? ''} (${vehicle?.plate ?? '—'})`,
        comment: `Назначение из «АЭМЗ потока»: заявка №${intake.number}`,
      })
    } else if (append) {
      const trip = await kdb.trip.findUnique({ where: { id: tripId } })
      const maxSeq = await kdb.leg.findFirst({ where: { tripId }, orderBy: { seq: 'desc' } })
      const leg = await kdb.leg.create({
        data: {
          tripId,
          seq: (maxSeq?.seq ?? 0) + 1,
          type: 'main',
          cargoSource: 'manual',
          loadPoint: order.loadPoint,
          unloadPoint: order.unloadPoint,
          loadDatePlan: order.loadDatePlan,
          unloadDatePlan: order.unloadDatePlan,
          cargoDesc: order.product,
          rate: order.tariff,
          orderId: order.id,
          // контакт менеджера-контрагента заявки → строка плана (срез-лист)
          managerName: intake.managerName ?? null,
          managerPhone: intake.managerPhone ?? null,
          managerEmail: intake.managerEmail ?? null,
          status: 'assigned',
          statusSource: 'driver',
        },
      })
      await kdb.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
      await kdb.tripEvent.create({
        data: { tripId, type: 'leg_appended', actorId: shortName((konturUser?.fullName ?? (auth.name || auth.login))), payload: JSON.stringify({ orderId: order.id, legId: leg.id }) },
      })
      tripIdOut = tripId
      legIdOut = leg.id
      driverName = trip?.driverId ? (await kdb.driver.findUnique({ where: { id: trip.driverId } }))?.fullName ?? null : null
      // уведомление водителю в приложение: к его рейсу добавлено плечо по заявке потока
      if (trip?.driverId) {
        const note = await pushNoteToDriverApp(
          trip.driverId,
          `К рейсу добавлена заявка №${intake.number}: ${order.loadPoint} → ${order.unloadPoint} · ${order.product}`,
          'info',
        )
        driverNotified = note.sent
      }
      await audit({
        actorRole: konturUser?.role === 'admin' ? 'admin' : 'logist',
        actorName: shortName((konturUser?.fullName ?? (auth.name || auth.login))),
        object: 'trip',
        objectId: tripId,
        field: 'leg_appended',
        became: `заказ №${order.number} (плечо из «АЭМЗ потока»)`,
        comment: `Заявка потока №${intake.number} добавлена плечом к рейсу`,
      })
    }

    // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заявка распределена → заказ-поколение в слое
    // (если заявку уже возили — это поколение N+1 со ссылкой на предыдущее)
    await bindOrderToIntake('dispatch_order', order.id, intake.id)
    const updated = await db.intakeRequest.update({
      where: { id: intake.id },
      data: { status: 'own', routedBy: auth.name || auth.login, routedAt: new Date(), targetId: order.id },
    })
    notifyLive({ type: 'INTAKE_ROUTED' })
    await plog({
      type: 'INTAKE_ROUTED',
      source: 'api/intake',
      actor: actorOf(auth),
      message: assign
        ? `Заявка потока №${intake.number} распределена в собственный транспорт: заказ №${order.number}${driverName ? ` назначен ${driverName}` : ' (плечом к рейсу)'}, рейс создан`
        : `Заявка потока №${intake.number} распределена в собственный транспорт: заказ №${order.number} ожидает назначения состава в «Заказах»`,
    })
    return NextResponse.json({ intake: updated, order: { id: order.id, number: order.number }, tripId: tripIdOut, legId: legIdOut, driverNotified })
  }

  return NextResponse.json({ error: 'Неизвестное направление распределения' }, { status: 400 })
}

/**
 * PATCH /api/intake/[id] — правка входящей заявки «АЭМЗ потока» ДО распределения
 * (право intake:edit). Правится любая часть полей: опечатки, уточнение тоннажа,
 * смена точки или даты — заявка ещё не ушла ни в один контур. После распределения
 * (status ≠ pending) правка запрещена: данные уже скопированы в черновик
 * привлечённого транспорта или заказ собственного парка, менять нужно там.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'intake:edit'))) {
    return NextResponse.json({ error: permDenied('intake:edit') }, { status: 403 })
  }
  const { id } = await ctx.params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })

  const intake = await db.intakeRequest.findUnique({ where: { id } })
  if (!intake) return NextResponse.json({ error: 'Заявка потока не найдена' }, { status: 404 })
  if (intake.status !== 'pending') {
    return NextResponse.json({ error: 'Заявка уже распределена — правка недоступна. Меняйте черновик или заказ, куда она ушла.' }, { status: 409 })
  }

  const customer = str(body.customer, 200)
  const cargo = str(body.cargo, 120)
  const fromPoint = str(body.fromPoint, 200)
  const toPoint = str(body.toPoint, 200)
  if (!customer) return NextResponse.json({ error: 'Укажите заказчика' }, { status: 400 })
  if (!cargo) return NextResponse.json({ error: 'Укажите груз' }, { status: 400 })
  if (!fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
  if (!toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
  const tonnage = Number(body.tonnage ?? 0)
  if (!Number.isFinite(tonnage) || tonnage < 0 || tonnage > 200) {
    return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
  }
  const rate = body.rate == null || body.rate === '' ? null : Number(body.rate)
  if (rate != null && (!Number.isFinite(rate) || rate <= 0)) {
    return NextResponse.json({ error: 'Ставка — положительное число, ₽/т' }, { status: 400 })
  }
  const truckType = str(body.truckType, 40) || 'Тент'
  if (!TRUCK_TYPES.includes(truckType)) {
    return NextResponse.json({ error: `Тип ТС — ${TRUCK_TYPES.join(' или ')}` }, { status: 400 })
  }
  const loadDate = str(body.loadDate, 20) || ''
  const loadWindow = str(body.loadWindow, 40) || ''
  const comment = str(body.comment, 1000) || ''

  const updated = await db.intakeRequest.update({
    where: { id: intake.id },
    data: { customer, cargo, tonnage, truckType, fromPoint, toPoint, loadDate, loadWindow, comment, rate },
  })
  notifyLive({ type: 'INTAKE_EDITED' })

  // журнал «было → стало»: что фактически поменяли в заявке
  const changes: string[] = []
  const cmp = (label: string, was: unknown, now: unknown) => {
    if (String(was ?? '') !== String(now ?? '')) changes.push(`${label}: ${String(was ?? '') || '—'} → ${String(now ?? '') || '—'}`)
  }
  cmp('заказчик', intake.customer, customer)
  cmp('груз', intake.cargo, cargo)
  cmp('тоннаж', intake.tonnage, tonnage)
  cmp('тип ТС', intake.truckType, truckType)
  cmp('погрузка', intake.fromPoint, fromPoint)
  cmp('выгрузка', intake.toPoint, toPoint)
  cmp('дата', intake.loadDate, loadDate)
  cmp('окно', intake.loadWindow, loadWindow)
  cmp('ставка', intake.rate, rate)
  cmp('комментарий', intake.comment, comment)

  await plog({
    type: 'INTAKE_EDITED',
    source: 'api/intake',
    actor: actorOf(auth),
    message: changes.length > 0
      ? `Заявка №${intake.number} исправлена до распределения — ${changes.join('; ').slice(0, 800)}`
      : `Заявка №${intake.number} пересохранена без изменений`,
  })
  return NextResponse.json({ intake: updated })
}
