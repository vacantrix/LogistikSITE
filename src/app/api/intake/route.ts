import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { shortName } from '@/lib/kontur/auth'
import { pushNoteToDriverApp } from '@/lib/kontur/driver-bridge'
import { BASE_POINT } from '@/lib/kontur/planner'
import { requireUser, type SessionUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { notifyLive } from '@/lib/notify'
import { plog } from '@/lib/platform-log'
import { normalizePoint } from '@/lib/points'
import { parsePartyFields, parseRuDate, TRUCK_TYPES } from '@/lib/requests'
import { scopeAllows } from '@/lib/transport-scope'
import { bindOrderToIntake } from '@/lib/unified-state'

export const dynamic = 'force-dynamic'

// «АЭМЗ поток» — входящие заявки до распределения по линиям работы.
// В будущем их присылает 1С (кнопка «Передать заявку на АЭМЗ поток»);
// интеграция отложена, поэтому пока заявки заводятся вручную и демо-приёмом
// («Демо из 1С»). Распределение — POST /api/intake/[id].

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Следующий номер заявки потока: максимум числовой части P-N + 1 */
async function nextNumber(): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number | null }[]>`
    SELECT MAX(CAST(SUBSTR(number, 3) AS INTEGER)) AS n FROM "IntakeRequest" WHERE number LIKE 'P-%'`
  const max = Number(rows[0]?.n ?? 0)
  return (Number.isFinite(max) ? max : 0) + 1
}

const actorOf = (u: SessionUser) => ({ login: u.login, name: u.name, role: u.role })

// ————————————————————————————————————————————————————————————————
// Направленное создание «Добавить заявку» (мастер со стрелкой):
//  route=attracted → заявка потока + сразу черновик привлечённого транспорта;
//  route=own       → заявка потока + заказ собственного парка (± состав);
//  route=atisu     → сделка ATI.SU вручную (обратный груз для возврата машины) —
//                    точка на карте и карточка в разделе ATI.SU, сразу выбор водителя.
// Заявка потока при attracted/own сохраняет след «откуда пришли» (P-номер,
// статус, кто распределил) — «АЭМЗ поток» показывает её в ленте распределённых.
// ————————————————————————————————————————————————————————————————

/** Строка заявки потока при направленном создании: P-номер, поля для ленты
 *  «АЭМЗ потока» и отметка распределения (кто и когда, куда ушла — targetId) */
async function createIntakeRow(opts: {
  auth: SessionUser
  route: 'attracted' | 'own'
  fields: {
    customer: string
    cargo: string
    tonnage: number
    truckType: string
    fromPoint: string
    toPoint: string
    loadDate: string
    loadWindow: string
    comment: string
    rate: number | null
  }
  targetId: string
  number?: string
}) {
  const row = await db.intakeRequest.create({
    data: {
      number: opts.number || `P-${await nextNumber()}`,
      customer: opts.fields.customer,
      cargo: opts.fields.cargo,
      tonnage: opts.fields.tonnage,
      truckType: opts.fields.truckType,
      fromPoint: opts.fields.fromPoint,
      toPoint: opts.fields.toPoint,
      loadDate: opts.fields.loadDate,
      loadWindow: opts.fields.loadWindow,
      comment: opts.fields.comment,
      rate: opts.fields.rate,
      source: 'manual',
      managerName: null,
      managerPhone: null,
      managerEmail: null,
      // заявка потока — общая очередь (см. GET); при направленном создании
      // она распределяется в момент создания тем, кто её завёл
      ownerId: null,
      ownerName: null,
      status: opts.route,
      routedBy: opts.auth.name || opts.auth.login,
      routedAt: new Date(),
      targetId: opts.targetId,
    },
  })
  return row
}

/** route=attracted: заявка потока + черновик привлечённого транспорта (Z-N) */
async function createRoutedAttracted(auth: SessionUser, body: Record<string, unknown>) {
  if (!(await allowedFor(auth, 'draft:create'))) {
    return NextResponse.json({ error: permDenied('draft:create') }, { status: 403 })
  }
  const customer = str(body.customer, 200) || '—'
  const cargoTypeId = str(body.cargoTypeId, 64) || null
  const cargoType = cargoTypeId ? await db.cargoType.findUnique({ where: { id: cargoTypeId } }) : null
  if (!cargoType) return NextResponse.json({ error: 'Выберите груз из справочника грузов' }, { status: 400 })
  const tonnage = Number(body.tonnage ?? 0)
  if (!Number.isFinite(tonnage) || tonnage <= 0 || tonnage > 200) {
    return NextResponse.json({ error: 'Тоннаж — число от 1 до 200 т' }, { status: 400 })
  }
  const truckType = str(body.truckType, 40) || 'Тент'
  if (!TRUCK_TYPES.includes(truckType)) {
    return NextResponse.json({ error: `Тип ТС — ${TRUCK_TYPES.join(' или ')}` }, { status: 400 })
  }
  if (auth.role === 'logist' && !scopeAllows(auth.transportScope, truckType)) {
    return NextResponse.json({ error: `Заявки типа «${truckType}» вне вашей специализации — обратитесь к администратору` }, { status: 403 })
  }
  const fromPoint = normalizePoint(body.fromPoint)
  const toPoint = normalizePoint(body.toPoint)
  if (!fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
  if (!toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
  const loadDate = str(body.loadDate, 20) || '—'
  if (loadDate !== '—') {
    const d = parseRuDate(loadDate)
    if (!d) return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
  }
  const loadWindow = str(body.loadWindow, 40) || '08:00–12:00'
  // заказчик и грузополучатель (адресат): кто заказал, кто примет груз — ИНН, контакты, дата выгрузки
  const party = parsePartyFields(body)
  if ('error' in party) return NextResponse.json({ error: party.error }, { status: 400 })
  const rateRaw = body.rate == null || body.rate === '' ? null : Number(body.rate)
  const rate = rateRaw != null && Number.isFinite(rateRaw) && rateRaw > 0 ? Math.round(rateRaw) : null
  const comment = str(body.comment, 1000)

  // черновик Z-N: коллизия номера — пробуем следующий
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
          startRate: rate ?? 0,
          loadDate, loadWindow,
          customer: party.fields.customer,
          unloadDate: party.fields.unloadDate,
          unloadWindow: party.fields.unloadWindow,
          consigneeName: party.fields.consigneeName,
          consigneeInn: party.fields.consigneeInn,
          consigneeContact: party.fields.consigneeContact,
          consigneePhone: party.fields.consigneePhone,
          consigneeEmail: party.fields.consigneeEmail,
          deadline: null,
          status: 'DRAFT',
          events: {
            create: {
              type: 'REQUEST_DRAFTED',
              message: `Создана через «Добавить заявку» (ветка — наемный транспорт): черновик ждёт публикации на площадке`,
            },
          },
        },
      })
      const intake = await createIntakeRow({
        auth, route: 'attracted', targetId: request.id,
        fields: { customer, cargo: cargoType.name, tonnage, truckType, fromPoint, toPoint, loadDate, loadWindow, comment, rate },
      })
      // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заявка распределена → черновик-поколение в слое
      await bindOrderToIntake('request', request.id, intake.id)
      notifyLive({ type: 'INTAKE_ROUTED', requestId: request.id })
      // ——— карточка компании → «Память контактов» (как в POST /api/requests) ———
      const cc = party.fields
      if (cc.consigneeName && (cc.consigneePhone || cc.consigneeEmail || cc.consigneeContact)) {
        try {
          const same = await db.memoryContact.findMany({
            where: { company: cc.consigneeName, kind: 'shipper' },
            orderBy: { updatedAt: 'desc' },
            take: 1,
          })
          if (same.length > 0) {
            await db.memoryContact.update({
              where: { id: same[0].id },
              data: {
                phone: cc.consigneePhone || same[0].phone,
                email: cc.consigneeEmail || same[0].email,
                companyInn: cc.consigneeInn || same[0].companyInn,
              },
            })
          } else {
            await db.memoryContact.create({
              data: {
                name: cc.consigneeContact || cc.consigneeName,
                company: cc.consigneeName,
                companyInn: cc.consigneeInn,
                kind: 'shipper',
                phone: cc.consigneePhone,
                email: cc.consigneeEmail,
                source: 'manual',
                notes: `Грузополучатель по заявке №${request.number}`,
              },
            })
          }
        } catch (e) {
          console.warn('[api/intake] memory contact not saved:', e instanceof Error ? e.message : e)
        }
      }
      await plog({
        type: 'INTAKE_ROUTED',
        source: 'api/intake',
        actor: actorOf(auth),
        requestId: request.id,
        requestNumber: request.number,
        message: `«Добавить заявку» → наемный транспорт: черновик №${request.number} (${fromPoint} → ${toPoint}, ${cargoType.name}) создан в «Черновиках заявок»`,
      })
      return NextResponse.json({ intake, request: { id: request.id, number: request.number } }, { status: 201 })
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'P2002') continue
      console.error('intake routed attracted error', e)
      return NextResponse.json({ error: 'Не удалось создать черновик заявки' }, { status: 500 })
    }
  }
  return NextResponse.json({ error: 'Не удалось выдать номер заявки — повторите' }, { status: 409 })
}

/** route=own: заявка потока + заказ собственного парка (сразу составом или без) */
async function createRoutedOwn(auth: SessionUser, body: Record<string, unknown>) {
  if (!(await allowedFor(auth, 'own:process'))) {
    return NextResponse.json({ error: permDenied('own:process') }, { status: 403 })
  }
  const customer = str(body.customer, 200)
  const cargo = str(body.cargo, 120)
  const fromPoint = normalizePoint(body.fromPoint)
  const toPoint = normalizePoint(body.toPoint)
  if (!customer) return NextResponse.json({ error: 'Укажите заказчика' }, { status: 400 })
  if (!cargo) return NextResponse.json({ error: 'Укажите груз' }, { status: 400 })
  if (!fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
  if (!toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
  const tonnage = Number(body.tonnage ?? 0)
  if (!Number.isFinite(tonnage) || tonnage < 0 || tonnage > 200) {
    return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
  }
  // назначение перевозки: commercial — зарабатываем (ставка обязательна);
  // internal — хозяйственная для предприятия, без выручки (ставки нет)
  const purpose = str(body.purpose, 20) === 'internal' ? 'internal' : 'commercial'
  const loadDate = str(body.loadDate, 20)
  const parsed = parseRuDate(loadDate || '—')
  if (loadDate && !parsed) {
    return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
  }
  const loadPlan = parsed ? new Date(parsed.getTime() + 9 * 3600_000) : null
  const rateRaw = body.rate == null || body.rate === '' ? null : Number(body.rate)
  if (purpose === 'commercial' && (rateRaw == null || !Number.isFinite(rateRaw) || rateRaw <= 0)) {
    return NextResponse.json({ error: 'Коммерческая перевозка — укажите ставку, ₽/т' }, { status: 400 })
  }
  const rate = rateRaw != null && Number.isFinite(rateRaw) && rateRaw > 0 ? rateRaw : null
  const tariff = purpose === 'internal' ? null : rate != null ? Math.round(rate * (tonnage > 0 ? tonnage : 1)) : null
  const loadWindow = str(body.loadWindow, 40) || '08:00–12:00'
  const comment = str(body.comment, 1000)
  const truckType = str(body.truckType, 40) || 'Тент'
  if (!TRUCK_TYPES.includes(truckType)) {
    return NextResponse.json({ error: `Тип ТС — ${TRUCK_TYPES.join(' или ')}` }, { status: 400 })
  }

  // ——— ПОЛЯ ТРАНСПОРТНОЙ НАКЛАДНОЙ (полная карточка заказа): грузополучатель,
  // дата/окно выгрузки, объём. Валидация — общая с веткой наёмного транспорта ———
  const party = parsePartyFields(body)
  if ('error' in party) return NextResponse.json({ error: party.error }, { status: 400 })
  const unloadParsed = party.fields.unloadDate !== '—' ? parseRuDate(party.fields.unloadDate) : null
  const unloadPlan = unloadParsed ? new Date(unloadParsed.getTime() + 9 * 3600_000) : null
  const volumeRaw = body.volumeM3 == null || body.volumeM3 === '' ? null : Number(body.volumeM3)
  const volumeM3 = volumeRaw != null && Number.isFinite(volumeRaw) && volumeRaw > 0 ? volumeRaw : null

  const driverId = str(body.driverId, 64) || null
  const vehicleId = str(body.vehicleId, 64) || null
  const trailerId = str(body.trailerId, 64) || null
  const tripId = str(body.tripId, 64) || null
  const append = !!tripId
  const newTrip = !tripId && !!driverId && !!vehicleId
  const assign = append || newTrip
  if (assign && !(await allowedFor(auth, 'own:assign'))) {
    return NextResponse.json({ error: permDenied('own:assign') }, { status: 403 })
  }

  // проверка состава при новом рейсе (как в /kontur/api/orders action=plan)
  if (newTrip) {
    const vehicle = await kdb.vehicle.findUnique({ where: { id: vehicleId! } })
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
    const driver = await kdb.driver.findUnique({ where: { id: driverId! } })
    if (!driver || driver.status !== 'active') {
      return NextResponse.json({ error: 'Водитель должен быть из штатного состава и готов к работе' }, { status: 400 })
    }
    const busy = await kdb.trip.findFirst({
      where: {
        status: { in: ['active', 'draft'] },
        OR: [{ vehicleId: vehicleId! }, { driverId: driverId! }, ...(trailer ? [{ trailerId: trailer.id }] : [])],
      },
    })
    if (busy) {
      return NextResponse.json({ error: 'ТС/водитель/прицеп уже в активном рейсе — выберите свободные из парка' }, { status: 409 })
    }
  }
  if (append) {
    const trip = await kdb.trip.findUnique({ where: { id: tripId! } })
    if (!trip || trip.status !== 'active') {
      return NextResponse.json({ error: 'Рейс не найден или уже завершён' }, { status: 409 })
    }
    if (driverId && trip.driverId !== driverId) {
      return NextResponse.json({ error: 'Состав рейса изменился — обновите подсказки' }, { status: 409 })
    }
  }

  const intakeNumber = `P-${await nextNumber()}`
  const order = await kdb.order.create({
    data: {
      externalId: `INTAKE-${intakeNumber}`,
      number: intakeNumber,
      customer,
      product: cargo,
      loadPoint: fromPoint,
      unloadPoint: toPoint,
      loadDatePlan: loadPlan,
      unloadDatePlan: unloadPlan,
      tariff,
      kp: null,
      source: 'intake',
      // ПОЛЯ ТРАНСПОРТНОЙ НАКЛАДНОЙ: карточка заказа показывает полную
      // информацию — стоимость, тип ТС, вес/объём, окна, стороны, комментарий
      // водителю (мастер «Добавить заявку» синхронизирован с этими полями)
      truckType,
      weightT: tonnage > 0 ? tonnage : null,
      volumeM3,
      loadWindow,
      unloadWindow: party.fields.unloadWindow || null,
      purpose,
      rate,
      driverComment: comment || null,
      consignorName: fromPoint.toLowerCase().includes('абинск') ? 'Абинский ЭМЗ (завод)' : null,
      consigneeName: party.fields.consigneeName || null,
      consigneeInn: party.fields.consigneeInn || null,
      consigneeContact: party.fields.consigneeContact || null,
      consigneePhone: party.fields.consigneePhone || null,
      consigneeEmail: party.fields.consigneeEmail || null,
      extra: JSON.stringify({
        from: 'Добавить заявку · собственный транспорт',
        purpose,
        comment: comment || undefined,
      }),
      status: assign ? 'planned' : 'new',
    },
  })
  // грузополучатель — в «Память контактов» (как в ветке наёмного транспорта):
  // следующий заказ на этого адресата заполнится в один клик
  const cc = party.fields
  if (cc.consigneeName && (cc.consigneePhone || cc.consigneeEmail || cc.consigneeContact)) {
    try {
      const same = await db.memoryContact.findMany({
        where: { company: cc.consigneeName, kind: 'shipper' },
        orderBy: { updatedAt: 'desc' },
        take: 1,
      })
      if (same.length > 0) {
        await db.memoryContact.update({
          where: { id: same[0].id },
          data: {
            phone: cc.consigneePhone || same[0].phone,
            email: cc.consigneeEmail || same[0].email,
            companyInn: cc.consigneeInn || same[0].companyInn,
          },
        })
      } else {
        await db.memoryContact.create({
          data: {
            name: cc.consigneeContact || cc.consigneeName,
            company: cc.consigneeName,
            companyInn: cc.consigneeInn,
            kind: 'shipper',
            phone: cc.consigneePhone,
            email: cc.consigneeEmail,
            source: 'manual',
            notes: `Грузополучатель по заказу №${order.number}`,
          },
        })
      }
    } catch (e) {
      console.warn('[api/intake] memory contact not saved:', e instanceof Error ? e.message : e)
    }
  }

  let tripIdOut: string | null = null
  let driverName: string | null = null
  let driverNotified = false
  if (newTrip || append) {
    if (newTrip) {
      const driver = await kdb.driver.findUnique({ where: { id: driverId! } })
      const vehicle = await kdb.vehicle.findUnique({ where: { id: vehicleId! } })
      const trip = await kdb.trip.create({
        data: { vehicleId: vehicleId!, trailerId: trailerId || null, driverId: driverId!, status: 'active', ackStatus: 'pending' },
      })
      const leg = await kdb.leg.create({
        data: {
          tripId: trip.id, seq: 1, type: 'main', cargoSource: 'manual',
          loadPoint: order.loadPoint, unloadPoint: order.unloadPoint,
          loadDatePlan: order.loadDatePlan, unloadDatePlan: order.unloadDatePlan,
          cargoDesc: order.product, rate: order.tariff, weightT: order.weightT, orderId: order.id,
          status: 'assigned', statusSource: 'driver',
        },
      })
      await kdb.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
      await kdb.tripEvent.create({ data: { tripId: trip.id, type: 'assigned' } })
      tripIdOut = trip.id
      driverName = driver?.fullName ?? null
      // комментарий водителю уходит в приложение вместе с назначением рейса
      const noteText = `Назначен рейс по заказу №${order.number}: ${order.loadPoint} → ${order.unloadPoint} · ${order.product}`
        + (order.truckType ? ` · ${order.truckType}` : '')
        + (order.weightT ? ` · ${order.weightT} т` : '')
        + (order.driverComment ? ` · ${order.driverComment}` : '')
      const note = await pushNoteToDriverApp(driverId!, noteText, 'info')
      driverNotified = note.sent
      await audit({
        actorRole: auth.role === 'admin' ? 'admin' : 'logist',
        actorName: shortName(auth.name || auth.login),
        object: 'trip', objectId: trip.id, field: 'assigned',
        became: `${driver?.fullName ?? '—'} · ${vehicle?.brand ?? ''} (${vehicle?.plate ?? '—'})`,
        comment: `Назначение из «Добавить заявку»: заказ №${order.number}`,
      })
    } else {
      const trip = await kdb.trip.findUnique({ where: { id: tripId! } })
      const maxSeq = await kdb.leg.findFirst({ where: { tripId: tripId! }, orderBy: { seq: 'desc' } })
      const leg = await kdb.leg.create({
        data: {
          tripId: tripId!, seq: (maxSeq?.seq ?? 0) + 1, type: 'main', cargoSource: 'manual',
          loadPoint: order.loadPoint, unloadPoint: order.unloadPoint,
          loadDatePlan: order.loadDatePlan, unloadDatePlan: order.unloadDatePlan,
          cargoDesc: order.product, rate: order.tariff, weightT: order.weightT, orderId: order.id,
          status: 'assigned', statusSource: 'driver',
        },
      })
      await kdb.statusEvent.create({ data: { legId: leg.id, status: 'assigned', actorRole: 'system', result: 'applied' } })
      await kdb.tripEvent.create({
        data: { tripId: tripId!, type: 'leg_appended', actorId: shortName(auth.name || auth.login), payload: JSON.stringify({ orderId: order.id, legId: leg.id }) },
      })
      tripIdOut = tripId!
      driverName = trip?.driverId ? (await kdb.driver.findUnique({ where: { id: trip.driverId } }))?.fullName ?? null : null
      if (trip?.driverId) {
        const note = await pushNoteToDriverApp(
          trip.driverId,
          `К рейсу добавлен заказ №${order.number}: ${order.loadPoint} → ${order.unloadPoint} · ${order.product}`
            + (order.driverComment ? ` · ${order.driverComment}` : ''),
          'info',
        )
        driverNotified = note.sent
      }
      await audit({
        actorRole: auth.role === 'admin' ? 'admin' : 'logist',
        actorName: shortName(auth.name || auth.login),
        object: 'trip', objectId: tripId!, field: 'leg_appended',
        became: `заказ №${order.number} (из «Добавить заявку»)`,
        comment: `Заказ №${order.number} добавлен плечом к рейсу`,
      })
    }
  }

  const intake = await createIntakeRow({
    auth, route: 'own', targetId: order.id, number: intakeNumber,
    fields: { customer, cargo, tonnage, truckType, fromPoint, toPoint, loadDate, loadWindow, comment, rate },
  })
  // ЕДИНАЯ СИСТЕМА СТАТУСОВ: заявка распределена → заказ-поколение в слое
  await bindOrderToIntake('dispatch_order', order.id, intake.id)
  notifyLive({ type: 'INTAKE_ROUTED' })
  await plog({
    type: 'INTAKE_ROUTED',
    source: 'api/intake',
    actor: actorOf(auth),
    message: assign
      ? `«Добавить заявку» → собственный транспорт: заказ №${order.number}${driverName ? ` назначен ${driverName}` : ' (плечом к рейсу)'}, рейс создан`
      : `«Добавить заявку» → собственный транспорт: заказ №${order.number} ожидает назначения состава в «Заказах»`,
  })
  return NextResponse.json({ intake, order: { id: order.id, number: order.number }, tripId: tripIdOut, driverNotified }, { status: 201 })
}

/** route=atisu: сделка ATI.SU вручную — обратный груз с биржи для возврата машины.
 *  Создаётся сразу «в силе» (stage=full): логист договорился и вводит согласованное,
 *  дальше сразу выбирает водителя из списка по планированию. */
async function createRoutedAtisu(auth: SessionUser, body: Record<string, unknown>) {
  if (!(await allowedFor(auth, 'own:atisu'))) {
    return NextResponse.json({ error: permDenied('own:atisu') }, { status: 403 })
  }
  const from = normalizePoint(body.from)
  const to = normalizePoint(body.to)
  const cargo = str(body.cargo, 120)
  const carrierFirm = str(body.carrierFirm, 200)
  if (!from) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
  if (!to) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
  if (!cargo) return NextResponse.json({ error: 'Укажите груз' }, { status: 400 })
  if (!carrierFirm) return NextResponse.json({ error: 'Укажите грузовладельца' }, { status: 400 })
  const weightT = Number(body.weightT ?? 0)
  if (!Number.isFinite(weightT) || weightT < 0 || weightT > 200) {
    return NextResponse.json({ error: 'Вес — число от 0 до 200 т' }, { status: 400 })
  }
  const rateRaw = body.rate == null || body.rate === '' ? null : Number(body.rate)
  const rate = rateRaw != null && Number.isFinite(rateRaw) && rateRaw > 0 ? Math.round(rateRaw) : null
  const loadDate = str(body.loadDate, 20) || null
  if (loadDate && !parseRuDate(loadDate)) {
    return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
  }
  const contactName = str(body.contactName, 120) || null
  const contactPhone = str(body.contactPhone, 60) || null
  const contactEmail = str(body.contactEmail, 120) || null
  const comment = str(body.comment, 1000) || null

  // loadId — уникальный «номер груза»: ручные сделки получают префикс MAN-
  const deal = await kdb.atiDeal.create({
    data: {
      loadId: `MAN-${Date.now().toString(36).toUpperCase()}`,
      atiId: null,
      from, to,
      fromRegion: null, toRegion: null,
      km: null, bodies: null,
      cargo,
      weightT: weightT > 0 ? weightT : null,
      volumeM3: null,
      loadDateFrom: loadDate,
      loadDateTo: null,
      rate, perKm: null, payment: null, ndsPct: null,
      carrierFirm, carrierRating: null,
      contactName, contactPhone, contactEmail,
      stage: 'full',
      status: 'active',
      source: 'manual',
      ownerId: auth.id,
      ownerName: auth.name || auth.login,
      comment,
      cancelReason: null,
      agreedAt: new Date(),
      docsAt: new Date(),
      createdById: auth.id,
      createdByName: shortName(auth.name || auth.login),
    },
  })
  await audit({
    actorRole: auth.role === 'admin' ? 'admin' : 'logist',
    actorName: shortName(auth.name || auth.login),
    object: 'ati_deal', objectId: deal.id,
    field: 'full',
    became: `${from} → ${to} · ${carrierFirm}`,
    comment: 'Обратный груз с биржи введён вручную через «Добавить заявку» — заявка сразу в силе',
  })
  notifyLive({ type: 'ATI_DEAL_CREATED' })
  await plog({
    type: 'INTAKE_ROUTED',
    source: 'api/intake',
    actor: actorOf(auth),
    message: `«Добавить заявку» → ATI.SU (возврат машины): обратный груз ${from} → ${to} · ${cargo} · ${carrierFirm} — точка на карте и карточка в разделе ATI.SU`,
  })
  return NextResponse.json({ deal }, { status: 201 })
}

/** Следующий номер черновика привлечённого транспорта (Z-N): как в /api/requests */
async function nextRequestNumber(): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number | null }[]>`
    SELECT MAX(CAST(SUBSTR(number, 3) AS INTEGER)) AS n FROM "Request" WHERE number LIKE 'Z-%'`
  const max = Number(rows[0]?.n ?? 1000)
  return (Number.isFinite(max) ? Math.max(max, 1000) : 1000) + 1
}

/** GET /api/intake — список заявок потока: сначала ждут распределения, затем распределённые.
 *  Для распределённых — номер целевого объекта (черновик Z-… или заказ), чтобы
 *  реестр сразу показывал, куда заявка ушла.
 *  Заявки потока — ОБЩАЯ ОЧЕРЕДЬ на распределение (кто первый, тот и распределяет):
 *  закрепления за логистом здесь нет и быть не может — «закреплён человек» в этом
 *  разделе читалось бы как назначенный водитель, а это уже собственный транспорт.
 *  Изоляция профилей действует на заявки ATI.SU (AtiDeal), не на поток. Плюс
 *  закреплённая точка профиля — якорь потока (расчёт «до точки»), по умолчанию
 *  база АЭМЗ. */
export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const rows = await db.intakeRequest.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] })
  // метки целевых объектов: черновики (Request) и заказы собственного парка (DispatchOrder)
  const attractedIds = rows.filter((r) => r.status === 'attracted' && r.targetId).map((r) => r.targetId!)
  const ownIds = rows.filter((r) => r.status === 'own' && r.targetId).map((r) => r.targetId!)
  const [requestRows, orderRows] = await Promise.all([
    attractedIds.length
      ? db.request.findMany({ where: { id: { in: attractedIds } }, select: { id: true, number: true } })
      : Promise.resolve([]),
    ownIds.length
      ? kdb.order.findMany({ where: { id: { in: ownIds } }, select: { id: true, number: true } })
      : Promise.resolve([]),
  ])
  const labelById = new Map<string, string>()
  for (const r of requestRows) labelById.set(r.id, r.number)
  for (const o of orderRows) labelById.set(o.id, o.number)

  // закреплённая точка профиля — якорь «АЭМЗ потока»: к ней платформа считает
  // расстояния заявок (по умолчанию — база АЭМЗ)
  let basePoint = BASE_POINT
  try {
    const profile = await db.profile.findUnique({ where: { userId: auth.id }, select: { pinnedPoint: true } })
    if (profile?.pinnedPoint) basePoint = profile.pinnedPoint
  } catch {
    // профиля нет — база АЭМЗ
  }

  return NextResponse.json({
    basePoint,
    intake: rows.map((r) => ({ ...r, targetNumber: r.targetId ? labelById.get(r.targetId) ?? null : null })),
  })
}

/** Демо-заявка «из 1С»: случайные, но правдоподобные данные — как будто
 *  грузовладелец нажал в 1С «Передать заявку на АЭМЗ поток». Погрузка —
 *  почти всегда завод АЭМЗ (Абинск): «не на заводе» — редкий случай;
 *  выгрузка — города заказчиков металла (центр и юг) */
function demoIntake(): { customer: string; cargo: string; tonnage: number; fromPoint: string; toPoint: string; truckType: string; rate: number } {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
  const customers = ['Абинский ЭМЗ', 'Кузнечный завод «Тяжмаш»', 'Агрокомплекс Ростов', 'Металлоторг', 'Юг-Полимер', 'Крымский консервный завод']
  const cargoes = ['Металлоконструкции', 'Лист стальной', 'Арматура', 'Оборудование', 'Трубы ВГП', 'Кабель на барабанах']
  // выгрузка — куда уходит проданный металл (заказчики: центр и юг)
  const destinations = ['Москва', 'Подольск', 'Орёл', 'Курск', 'Воронеж', 'Ростов-на-Дону', 'Краснодар', 'Новороссийск', 'Ставрополь', 'Волгоград', 'Нижний Новгород', 'Санкт-Петербург']
  // редкая погрузка «не на заводе»: площадки рядом с Абинском
  const rareOrigins = ['Афипский', 'Ильский', 'Аксай']
  // погрузка на заводе АЭМЗ — 9 заявок из 10
  const from = Math.random() < 0.9 ? 'АЭМЗ (Абинск)' : pick(rareOrigins)
  const to = pick(destinations)
  return {
    customer: pick(customers),
    cargo: pick(cargoes),
    tonnage: Math.round((8 + Math.random() * 22) * 10) / 10,
    fromPoint: from,
    toPoint: to,
    truckType: pick(['Тент', 'Борт']),
    rate: Math.round((1500 + Math.random() * 2500) / 10) * 10,
  }
}

/** POST /api/intake — завести заявку в поток: вручную (форма логиста) или демо-приёмом «из 1С».
 *  Заявки потока — общая очередь: поля ownerId/ownerName не заполняются (см. GET). */
export async function POST(req: NextRequest) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })

  // ——— направленное создание из мастера «Добавить заявку»: контур выбран сразу,
  // промежуточная очередь не нужна — заявка создаётся сразу в целевом разделе ———
  const route = str(body.route, 20)
  if (route === 'attracted') return createRoutedAttracted(auth, body as Record<string, unknown>)
  if (route === 'own') return createRoutedOwn(auth, body as Record<string, unknown>)
  if (route === 'atisu') return createRoutedAtisu(auth, body as Record<string, unknown>)

  const demo = body.demo === true
  // ручная заявка: поля проверяем; демо — генерируем сами
  const data = demo ? demoIntake() : {
    customer: str(body.customer, 200),
    cargo: str(body.cargo, 120),
    tonnage: Number(body.tonnage ?? 0),
    fromPoint: str(body.fromPoint, 200),
    toPoint: str(body.toPoint, 200),
    truckType: str(body.truckType, 40) || 'Тент',
    rate: body.rate == null || body.rate === '' ? null : Number(body.rate),
  }
  if (!demo) {
    if (!data.customer) return NextResponse.json({ error: 'Укажите заказчика' }, { status: 400 })
    if (!data.cargo) return NextResponse.json({ error: 'Укажите груз' }, { status: 400 })
    if (!data.fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
    if (!data.toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
    if (!Number.isFinite(data.tonnage) || data.tonnage < 0 || data.tonnage > 200) {
      return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
    }
    if (data.rate != null && (!Number.isFinite(data.rate) || data.rate <= 0)) {
      return NextResponse.json({ error: 'Ставка — положительное число, ₽/т' }, { status: 400 })
    }
  }

  const loadDate = str(body.loadDate, 20) || ''
  const loadWindow = str(body.loadWindow, 40) || ''
  const comment = str(body.comment, 1000) || ''
  const manualNumber = str(body.number, 40)
  // контакт менеджера-контрагента (реестры/ввод логиста) и источник поиска
  // обратного рейса: ati-board — внутренняя площадка, ati-market — открытая биржа
  const managerName = demo ? null : str(body.managerName, 120) || null
  const managerPhone = demo ? null : str(body.managerPhone, 60) || null
  const managerEmail = demo ? null : str(body.managerEmail, 120) || null
  const searchSourceRaw = demo ? '' : str(body.searchSource, 20)
  const searchSource = searchSourceRaw === 'ati-board' || searchSourceRaw === 'ati-market' ? searchSourceRaw : ''

  // номер: P-N (или ручной — уникален); при коллизии пробуем следующий
  for (let attempt = 0; attempt < 5; attempt++) {
    const auto = `P-${(await nextNumber()) + attempt}`
    const number = attempt === 0 && manualNumber ? manualNumber : auto
    try {
      const row = await db.intakeRequest.create({
        data: {
          number,
          customer: data.customer,
          cargo: data.cargo,
          tonnage: data.tonnage,
          truckType: data.truckType,
          fromPoint: data.fromPoint,
          toPoint: data.toPoint,
          loadDate,
          loadWindow,
          comment,
          rate: data.rate ?? null,
          source: demo ? 'demo' : (searchSource || 'manual'),
          managerName,
          managerPhone,
          managerEmail,
          // заявка потока — общая очередь на распределение: закрепления за
          // логистом нет («закреплён человек» = собственный транспорт, не поток)
          ownerId: null,
          ownerName: null,
        },
      })
      notifyLive({ type: 'INTAKE_CREATED' })
      await plog({
        type: 'INTAKE_CREATED',
        source: 'api/intake',
        actor: actorOf(auth),
        message: demo
          ? `Демо-приём «из 1С»: заявка №${row.number} ${row.fromPoint} → ${row.toPoint} (${row.cargo}) ждёт распределения`
          : `Заявка №${row.number} ${row.fromPoint} → ${row.toPoint} (${row.cargo}) заведена в «АЭМЗ поток»`,
      })
      return NextResponse.json({ intake: row }, { status: 201 })
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'P2002') continue // номер занят — пробуем следующий
      console.error('intake create error', e)
      return NextResponse.json({ error: 'Не удалось завести заявку' }, { status: 500 })
    }
  }
  return NextResponse.json({ error: 'Не удалось выдать номер заявки — повторите' }, { status: 409 })
}
