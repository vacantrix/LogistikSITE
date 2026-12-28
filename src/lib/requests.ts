/**
 * Серверная логика заявок, общая для маршрутов API:
 *  — какие заявки видит пользователь;
 *  — автоматическое подведение итогов торгов по сроку (п. 9: побеждает минимальная ставка);
 *  — проверка экипажа: принадлежность, сроки техосмотра, занятость (п. 13–15).
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { notifyLive } from '@/lib/notify'
import { notifyCarrier, notifyLogists } from '@/lib/notify-users'
import { plogError } from '@/lib/platform-log'
import { isStaff, type Viewer } from '@/lib/auth'
import { BUSY_STATUSES, busyReason } from '@/lib/busy'
import { REQUEST_INCLUDE, type RequestFull } from '@/lib/serialize'
import { requestScopeWhere } from '@/lib/transport-scope'
import type { RequestDTO } from '@/lib/types'
import { bumpTenderAttempt } from '@/lib/unified-state'

/** Типы ТС площадки (Task 109: только борт и тент) */
export const TRUCK_TYPES = ['Тент', 'Борт']

export const money = (v: number) => `${new Intl.NumberFormat('ru-RU').format(Math.round(v))} ₽/т`

type Tx = Prisma.TransactionClient

/**
 * Какие заявки видит пользователь.
 * Логист — только заявки своей специализации (тент / борт); универсальный — все.
 * Администрация — все.
 * Перевозчик — открытые на площадке, свои выигранные и те, где он делал ставку.
 * Черновики (в том числе торги, закончившиеся без ставок) перевозчику не видны.
 */
export function requestWhereFor(viewer: Viewer): Prisma.RequestWhereInput {
  if (isStaff(viewer.role)) {
    // ограничение по типу транспорта действует только на логистов; админ видит весь парк
    return viewer.role === 'logist' ? requestScopeWhere(viewer.transportScope) : {}
  }
  const me = viewer.carrierId ?? '__none__'
  return {
    status: { notIn: ['DRAFT', 'DELETED'] },
    OR: [
      { status: 'PUBLISHED' },
      { winnerId: me },
      { bids: { some: { carrierId: me } } },
    ],
  }
}

/** Заявка целиком, если пользователь имеет право её видеть */
export async function loadRequestFor(id: string, viewer: Viewer): Promise<RequestFull | null> {
  return db.request.findFirst({ where: { AND: [{ id }, requestWhereFor(viewer)] }, include: REQUEST_INCLUDE })
}

/** Ошибка конкурентной записи SQLite/Prisma: транзакцию можно повторить */
function isWriteConflict(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2034' || e.code === 'P1008')) return true
  const msg = e instanceof Error ? e.message : ''
  return /database is locked|SQLITE_BUSY|write conflict|deadlock/i.test(msg)
}

/** Транзакция с повтором при одновременной записи (ставки двух перевозчиков в одну секунду) */
export async function inTx<T>(fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await db.$transaction(fn, { timeout: 15_000 })
    } catch (e) {
      if (i >= attempts || !isWriteConflict(e)) throw e
      await new Promise((r) => setTimeout(r, 50 * i))
    }
  }
}

/** Минимальная активная ставка (или null) — источник истины для bestRate */
export async function minActiveBid(tx: Tx, requestId: string): Promise<number | null> {
  const agg = await tx.bid.aggregate({ where: { requestId, withdrawn: false }, _min: { amount: true } })
  return agg._min.amount ?? null
}

/**
 * Подведение итогов по сроку (п. 9): если приём ставок закончился, заявка
 * автоматически уходит перевозчику с минимальной активной ставкой
 * (при равных суммах — тому, кто поставил раньше). Логист ничего не утверждает.
 * Без ставок заявка уходит с площадки в «Черновики заявок»: логист поправит
 * ставку или срок и опубликует её снова (moveUnansweredToDrafts).
 *
 * Вызывается «лениво» — перед чтением и действиями с заявками, поэтому отдельный
 * планировщик не нужен. Повторный вызов безопасен: смена статуса идёт через
 * условие status = PUBLISHED.
 */
export async function finalizeExpired(now = new Date()): Promise<void> {
  await moveOverdueToDrafts(now)
  await moveUnansweredToDrafts(now)
  const due = await db.request.findMany({
    where: { status: 'PUBLISHED', deadline: { lte: now }, bids: { some: { withdrawn: false } } },
    select: { id: true },
  })
  for (const { id } of due) {
    try {
      const awarded = await inTx(async (tx) => {
        const best = await tx.bid.findFirst({
          where: { requestId: id, withdrawn: false, carrier: { access: true } },
          orderBy: [{ amount: 'asc' }, { createdAt: 'asc' }],
          include: { carrier: { select: { name: true } } },
        })
        if (!best) return null
        const moved = await tx.request.updateMany({
          where: { id, status: 'PUBLISHED', deadline: { lte: now } },
          data: { status: 'AWARDED', winnerId: best.carrierId, bestRate: best.amount },
        })
        if (moved.count === 0) return null // уже подвёл итоги другой запрос
        await tx.bid.updateMany({ where: { requestId: id }, data: { isWinner: false } })
        await tx.bid.update({ where: { id: best.id }, data: { isWinner: true } })
        await tx.event.create({
          data: {
            requestId: id, carrierId: best.carrierId, type: 'WINNER_AWARDED',
            message: `Приём ставок завершён — ваша ставка минимальная: ${best.carrier.name}, ${money(best.amount)}`,
          },
        })
        await tx.event.create({
          data: { requestId: id, type: 'AUCTION_FINISHED', message: 'Приём ставок завершён, победитель определён по минимальной ставке' },
        })
        const losers = await losingBidders(tx, id, best.carrierId)
        return { carrierId: best.carrierId, carrierName: best.carrier.name, amount: best.amount, losers }
      })
      if (awarded) {
        notifyLive({ type: 'WINNER_AWARDED', requestId: id })
        // персональные уведомления (Task 69): победителю и логистам
        const req = await db.request.findUnique({ where: { id }, select: { number: true, fromPoint: true, toPoint: true } })
        if (req) {
          await notifyCarrier(awarded.carrierId, {
            type: 'WINNER_AWARDED',
            title: `Вы выиграли заявку · №${req.number}`,
            body: `Ставка ${money(awarded.amount)} — ${req.fromPoint} → ${req.toPoint}. Укажите экипаж и подайте документы`,
            requestId: id,
          }).catch((e) => console.error('notification error WINNER_AWARDED', e))
          await notifyLogists({
            type: 'AUCTION_FINISHED',
            title: `Итоги торгов · №${req.number}`,
            body: `Приём ставок завершён — победитель: ${awarded.carrierName}, ${money(awarded.amount)}`,
            requestId: id,
          }).catch((e) => console.error('notification error AUCTION_FINISHED', e))
          for (const l of awarded.losers) {
            await notifyCarrier(l.carrierId, lostNotice(req.number, l.amount, awarded.amount, id))
              .catch((e) => console.error('notification error AUCTION_FINISHED (участник)', e))
          }
        }
      }
    } catch (e) {
      console.error('finalizeExpired error', id, e)
      // журнал платформы (Task 76): сбой автоподведения итогов — ошибка в журнале
      await plogError('lib/requests/finalizeExpired', e, {
        type: 'FINALIZE_FAILED', source: 'lib/requests/finalizeExpired', requestId: id,
        message: 'Сбой автоподведения итогов торгов — победитель не определён, повтор на следующем запросе',
      })
    }
  }
}

/** Участники торгов, кроме победителя, с их лучшей активной ставкой — им уходит «Итоги торгов» */
export async function losingBidders(tx: Tx, requestId: string, winnerId: string): Promise<{ carrierId: string; amount: number }[]> {
  const rows = await tx.bid.groupBy({
    by: ['carrierId'],
    where: { requestId, withdrawn: false, carrierId: { not: winnerId } },
    _min: { amount: true },
  })
  return rows.map((r) => ({ carrierId: r.carrierId, amount: r._min.amount ?? 0 }))
}

/** Уведомление участнику, чья ставка не выиграла: без имени победителя (коммерческая тайна торгов) */
export function lostNotice(number: string, own: number, winning: number, requestId: string) {
  return {
    type: 'AUCTION_FINISHED' as const,
    title: `Торги завершены · №${number}`,
    body: own > winning
      ? `Заявка ушла другому перевозчику по ставке ${money(winning)}; ваша ставка — ${money(own)}`
      : `Заявка передана другому перевозчику; ваша ставка — ${money(own)}`,
    requestId,
  }
}

/** Фоновое подведение итогов: победитель узнаёт о выигрыше, даже если в этот момент никто не открыл платформу */
let sweeping = false
export async function sweepAuctions(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    await finalizeExpired()
  } finally {
    sweeping = false
  }
}

/**
 * Дата погрузки прошла, а заявка ещё на торгах: рейс в этот день уже не выполнить —
 * заявка уходит в «Черновики заявок» (логист поправит дату и опубликует заново),
 * логисты и участники торгов получают уведомление. Иначе на площадке висели бы
 * заявки с прошедшей погрузкой, а победитель определялся бы на несуществующий рейс.
 */
async function moveOverdueToDrafts(now: Date): Promise<void> {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const published = await db.request.findMany({
    where: { status: 'PUBLISHED' },
    select: { id: true, number: true, fromPoint: true, toPoint: true, loadDate: true },
  })
  for (const r of published) {
    const load = parseRuDate(r.loadDate)
    if (!load || load >= today) continue
    try {
      const bidders = await inTx(async (tx) => {
        const res = await tx.request.updateMany({ where: { id: r.id, status: 'PUBLISHED' }, data: { status: 'DRAFT', bestRate: null } })
        if (res.count === 0) return null
        const active = await tx.bid.findMany({ where: { requestId: r.id, withdrawn: false }, select: { carrierId: true }, distinct: ['carrierId'] })
        await tx.bid.updateMany({ where: { requestId: r.id }, data: { withdrawn: true, isWinner: false } })
        await tx.event.create({
          data: { requestId: r.id, type: 'MOVED_TO_DRAFT', message: `Дата погрузки ${r.loadDate} прошла — заявка снята с торгов и перенесена в «Черновики заявок»` },
        })
        return active.map((b) => b.carrierId)
      })
      if (!bidders) continue
      // ЕДИНАЯ СИСТЕМА СТАТУСОВ: провал тендера 40→15 — итерация тендера +1,
      // метка «дата погрузки прошла»; с 3-го круга — алерт диспетчеру
      await bumpTenderAttempt(r.id, 'tender_overdue').catch((e) => console.error('bumpTenderAttempt error', e))
      notifyLive({ type: 'MOVED_TO_DRAFT', requestId: r.id })
      await notifyLogists({
        type: 'MOVED_TO_DRAFT',
        title: `Дата погрузки прошла · №${r.number}`,
        body: `${r.fromPoint} → ${r.toPoint}: погрузка ${r.loadDate} уже прошла — заявка снята с торгов, в «Черновиках заявок». Поправьте дату и опубликуйте заново`,
        requestId: r.id,
      }).catch((e) => console.error('notification error MOVED_TO_DRAFT (overdue)', e))
      for (const carrierId of bidders) {
        await notifyCarrier(carrierId, {
          type: 'REQUEST_DELETED',
          title: `Заявка снята с торгов · №${r.number}`,
          body: `${r.fromPoint} → ${r.toPoint}: дата погрузки ${r.loadDate} прошла — ваша ставка больше не действует`,
          requestId: r.id,
        }).catch((e) => console.error('notification error overdue carrier', e))
      }
    } catch (e) {
      await plogError('lib/requests/finalizeExpired', e, {
        type: 'FINALIZE_FAILED', source: 'lib/requests/finalizeExpired', requestId: r.id,
        message: 'Сбой снятия с торгов заявки с прошедшей датой погрузки — повтор при следующей проверке',
      })
    }
  }
}

/**
 * Торги без откликов: срок приёма ставок вышел, а активных ставок нет (или все
 * участники потеряли доступ к площадке) — заявка уходит в «Черновики заявок».
 * Перевозчики её больше не видят, логист получает уведомление.
 */
async function moveUnansweredToDrafts(now: Date): Promise<void> {
  const due = await db.request.findMany({
    where: {
      status: 'PUBLISHED', deadline: { lte: now },
      NOT: { bids: { some: { withdrawn: false, carrier: { access: true } } } },
    },
    select: { id: true, number: true, fromPoint: true, toPoint: true },
  })
  for (const r of due) {
    try {
      const moved = await inTx(async (tx) => {
        const res = await tx.request.updateMany({
          where: { id: r.id, status: 'PUBLISHED', deadline: { lte: now } },
          data: { status: 'DRAFT', bestRate: null },
        })
        if (res.count === 0) return false
        await tx.event.create({
          data: { requestId: r.id, type: 'MOVED_TO_DRAFT', message: 'Приём ставок завершён без откликов — заявка перенесена в «Черновики заявок»' },
        })
        return true
      })
      if (!moved) continue
      // ЕДИНАЯ СИСТЕМА СТАТУСОВ: провал тендера 40→15 — итерация тендера +1,
      // метка «никто не взял»; с 3-го круга — алерт диспетчеру
      await bumpTenderAttempt(r.id, 'tender_no_carrier').catch((e) => console.error('bumpTenderAttempt error', e))
      notifyLive({ type: 'MOVED_TO_DRAFT', requestId: r.id })
      await notifyLogists({
        type: 'MOVED_TO_DRAFT',
        title: `Нет откликов · №${r.number}`,
        body: `${r.fromPoint} → ${r.toPoint}: ставок не было — заявка в «Черновиках заявок», её можно поправить и опубликовать снова`,
        requestId: r.id,
      }).catch((e) => console.error('notification error MOVED_TO_DRAFT', e))
    } catch (e) {
      console.error('moveUnansweredToDrafts error', r.id, e)
      await plogError('lib/requests/finalizeExpired', e, {
        type: 'FINALIZE_FAILED', source: 'lib/requests/finalizeExpired', requestId: r.id,
        message: 'Сбой переноса заявки без откликов в черновики — повтор на следующем запросе',
      })
    }
  }
}

// ———————————————— экипаж ————————————————

/** ДД.ММ.ГГГГ → Date (начало дня) или null */
export function parseRuDate(s: string | null | undefined): Date | null {
  const m = (s ?? '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  if (!m) return null
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]))
  return Number.isNaN(d.getTime()) ? null : d
}

// ———————————————— заказчик и грузополучатель (адресат) ————————————————

export interface RequestPartyFields {
  /** заказчик (кто заказал перевозку) */
  customer: string
  /** дата выгрузки ДД.ММ.ГГГГ; «—» — не указана */
  unloadDate: string
  /** окно выгрузки */
  unloadWindow: string
  /** грузополучатель — организация или ФИО */
  consigneeName: string
  /** ИНН грузополучателя (10 или 12 цифр) */
  consigneeInn: string
  /** контактное лицо на выгрузке */
  consigneeContact: string
  /** контактные телефоны на выгрузке */
  consigneePhone: string
  /** e-mail на выгрузке */
  consigneeEmail: string
}

/** Разбор и проверка полей «заказчик + грузополучатель» из тела запроса.
 *  Возвращает поля для записи или текст ошибки (клиент покажет его как есть). */
export function parsePartyFields(body: Record<string, unknown>): { fields: RequestPartyFields } | { error: string } {
  const s = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const customer = s(body.customer, 200)
  const consigneeName = s(body.consigneeName, 200)
  const consigneeContact = s(body.consigneeContact, 120)
  const consigneePhone = s(body.consigneePhone, 120)
  const consigneeEmail = s(body.consigneeEmail, 120)
  if (consigneeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(consigneeEmail)) {
    return { error: 'E-mail на выгрузке выглядит опечаткой — проверьте адрес' }
  }
  let consigneeInn = s(body.consigneeInn, 12).replace(/\s/g, '')
  if (consigneeInn && !/^\d{10}(\d{2})?$/.test(consigneeInn)) {
    return { error: 'ИНН грузополучателя — 10 цифр для организации или 12 для ИП' }
  }
  const unloadWindow = s(body.unloadWindow, 40)
  const unloadRaw = s(body.unloadDate, 20)
  const unloadDate = unloadRaw && unloadRaw !== '—' ? unloadRaw : '—'
  if (unloadDate !== '—') {
    const d = parseRuDate(unloadDate)
    if (!d) return { error: 'Дата выгрузки — в формате ДД.ММ.ГГГГ' }
  }
  // выгрузка не раньше погрузки (если обе даты указаны)
  const loadRaw = s(body.loadDate, 20)
  if (unloadDate !== '—' && loadRaw && loadRaw !== '—') {
    const load = parseRuDate(loadRaw)
    const unload = parseRuDate(unloadDate)
    if (load && unload && unload < load) return { error: 'Дата выгрузки не может быть раньше даты погрузки' }
  }
  return {
    fields: { customer, unloadDate, unloadWindow, consigneeName, consigneeInn, consigneeContact, consigneePhone, consigneeEmail },
  }
}

/** Дата, на которую экипаж должен быть «в сроке»: день погрузки, а если он не указан — сегодня */
function checkDate(loadDate: string): Date {
  const load = parseRuDate(loadDate)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return load && load > today ? load : today
}

/** Документ действует на дату (срок «до ДД.ММ.ГГГГ» включает весь этот день) */
function validOn(till: string, on: Date): 'ok' | 'expired' | 'unknown' {
  const d = parseRuDate(till)
  if (!d) return 'unknown'
  return d >= on ? 'ok' : 'expired'
}

export interface CrewInput {
  driverId?: unknown
  truckId?: unknown
  trailerId?: unknown
}

export interface CrewOk {
  driver: { id: string; fullName: string; verifyStatus: string }
  truck: { id: string; brand: string; plate: string }
  trailer: { id: string; plate: string; type: string }
}

/**
 * Полная проверка экипажа на сервере (раньше — только в интерфейсе):
 *  — водитель, тягач и прицеп обязательны и принадлежат перевозчику-победителю;
 *  — техосмотр тягача и прицепа действует на день погрузки;
 *  — никто из экипажа не закреплён за другой заявкой в работе (правило занятости).
 * Возвращает найденные записи или текст ошибки.
 */
/** «Полуприцеп тент», «шторный» → Тент; «бортовой» → Борт; прочее (реф, контейнеровоз…) — не определяем */
function trailerKind(type: string): string | null {
  const v = (type ?? '').toLowerCase()
  const tent = v.includes('тент') || v.includes('штор')
  const bort = v.includes('борт')
  if (tent === bort) return null
  return tent ? 'Тент' : 'Борт'
}

export async function validateCrew(
  tx: Tx,
  request: { id: string; winnerId: string | null; loadDate: string; truckType?: string },
  input: CrewInput,
  /** экипаж, уже выбранный в этой же пачке (массовое назначение из Excel) */
  takenInBatch?: { drivers: Map<string, string>; trucks: Map<string, string>; trailers: Map<string, string> },
): Promise<CrewOk | string> {
  const driverId = typeof input.driverId === 'string' ? input.driverId : ''
  const truckId = typeof input.truckId === 'string' ? input.truckId : ''
  const trailerId = typeof input.trailerId === 'string' ? input.trailerId : ''
  if (!driverId || !truckId || !trailerId) return 'Выберите водителя, тягач и прицеп — все три обязательны'
  if (!request.winnerId) return 'У заявки нет перевозчика-победителя'

  const [driver, truck, trailer] = await Promise.all([
    tx.driver.findUnique({ where: { id: driverId } }),
    tx.truck.findUnique({ where: { id: truckId } }),
    tx.trailer.findUnique({ where: { id: trailerId } }),
  ])
  if (!driver || driver.carrierId !== request.winnerId) return 'Водитель не найден в базе перевозчика-победителя'
  if (!truck || truck.carrierId !== request.winnerId) return 'Тягач не найден в базе перевозчика-победителя'
  if (!trailer || trailer.carrierId !== request.winnerId) return 'Прицеп не найден в базе перевозчика-победителя'

  // тип прицепа — под тип ТС заявки: на тент не ставим борт и наоборот (неочевидные типы не блокируем)
  const kind = trailerKind(trailer.type)
  if (kind && request.truckType && TRUCK_TYPES.includes(request.truckType) && kind !== request.truckType) {
    return `Заявка на «${request.truckType}», а прицеп ${trailer.plate} — «${trailer.type}». Выберите прицеп под тип ТС заявки`
  }

  // сроки документов — на день погрузки
  const on = checkDate(request.loadDate)
  const onText = on.toLocaleDateString('ru-RU')
  const tt = validOn(truck.techTill, on)
  if (tt === 'expired') return `Техосмотр тягача ${truck.plate} действует до ${truck.techTill} — на ${onText} уже просрочен`
  if (tt === 'unknown') return `У тягача ${truck.plate} не указан срок техосмотра — заполните его в «Справочниках»`
  const zt = validOn(trailer.techTill, on)
  if (zt === 'expired') return `Техосмотр прицепа ${trailer.plate} действует до ${trailer.techTill} — на ${onText} уже просрочен`
  if (zt === 'unknown') return `У прицепа ${trailer.plate} не указан срок техосмотра — заполните его в «Справочниках»`

  // занятость в этой же загрузке
  if (takenInBatch) {
    const dn = takenInBatch.drivers.get(driverId)
    if (dn) return `Водитель ${driver.fullName} уже назначен в этой загрузке на заявку ${dn}`
    const tn = takenInBatch.trucks.get(truckId)
    if (tn) return `Тягач ${truck.plate} уже назначен в этой загрузке на заявку ${tn}`
    const zn = takenInBatch.trailers.get(trailerId)
    if (zn) return `Прицеп ${trailer.plate} уже назначен в этой загрузке на заявку ${zn}`
  }

  // занятость другими заявками в работе
  const hit = await tx.request.findFirst({
    where: {
      status: { in: BUSY_STATUSES },
      id: { not: request.id },
      OR: [{ driverId }, { truckId }, { trailerId }],
    },
    select: { number: true, status: true, driverId: true, truckId: true, trailerId: true },
  })
  if (hit) {
    const place = `— ${busyReason(hit.status as RequestDTO['status'])} по заявке ${hit.number}`
    if (hit.driverId === driverId) return `Водитель ${driver.fullName} занят ${place}`
    if (hit.truckId === truckId) return `Тягач ${truck.brand} (${truck.plate}) занят ${place}`
    return `Прицеп ${trailer.plate} занят ${place}`
  }

  return {
    driver: { id: driver.id, fullName: driver.fullName, verifyStatus: driver.verifyStatus },
    truck: { id: truck.id, brand: truck.brand, plate: truck.plate },
    trailer: { id: trailer.id, plate: trailer.plate, type: trailer.type },
  }
}

/**
 * Записать экипаж в заявку. Если состав изменился, уже проверенные документы
 * снова ставятся в очередь проверки — их нужно сверить с новым экипажем.
 */
export async function applyCrew(tx: Tx, request: { id: string; driverId: string | null; truckId: string | null; trailerId: string | null }, crew: CrewOk): Promise<void> {
  const changed = request.driverId !== crew.driver.id || request.truckId !== crew.truck.id || request.trailerId !== crew.trailer.id
  await tx.request.update({
    where: { id: request.id },
    data: { driverId: crew.driver.id, truckId: crew.truck.id, trailerId: crew.trailer.id },
  })
  if (changed && (request.driverId || request.truckId)) {
    await tx.document.updateMany({
      where: { requestId: request.id, status: { not: 'PENDING' } },
      data: { status: 'PENDING', message: 'Экипаж изменён — документ будет сверен с новым составом' },
    })
  }
}
