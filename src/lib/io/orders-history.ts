/**
 * «История заказов по дням» — общая логика выгрузки Excel (api/io/orders-history).
 *
 * Книга формируется платформой автоматически по календарю: строки заказов
 * трёх потоков — собственный парк, привлечённый транспорт (заявки платформы)
 * и биржа ATI.SU (история заказов) — раскладываются по дням и по листам-
 * состояниям. Цвета состояний — те же, что в интерфейсе платформы
 * (доктрина MONITOR: в пути — фиолетовый, погрузка — синий, завершено —
 * зелёный, ремонт — красный, стоит — серый).
 *
 * Сюда же вынесены цвета подробных состояний (STATE_STYLE): их использует и
 * выгрузка «Рейсы по дням» (api/io/trips-days), чтобы оба Excel красили
 * состояния одинаково.
 */
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { UNIFIED_STATUSES, unifiedCodeOfRequest } from '@/lib/unified-codes'

// ————————————————————————— цвета состояний —————————————————————————

export interface StateStyle { fill: string; color: string }

/**
 * Подробные состояния → цвета (светлая заливка + тёмный текст).
 * Общие для всех Excel-выгрузок платформы: интерфейс и выгрузки совпадают.
 */
export const STATE_STYLE: Record<string, StateStyle> = {
  'В пути': { fill: 'EDE9FE', color: '5B21B6' },
  'В пути на погрузку': { fill: 'E0F2FE', color: '075985' },
  'На погрузке': { fill: 'DBEAFE', color: '1E40AF' },
  'Погружен': { fill: 'DBEAFE', color: '1E40AF' },
  'Назначен': { fill: 'DBEAFE', color: '1E40AF' },
  'На выгрузке': { fill: 'CFFAFE', color: '155E75' },
  'Выгружен': { fill: 'D1FAE5', color: '047857' },
  'Завершён': { fill: 'D1FAE5', color: '047857' },
  'Закрыт': { fill: 'D1FAE5', color: '047857' },
  'В ремонте': { fill: 'FEE2E2', color: 'B91C1C' },
  'Стоит (простой)': { fill: 'E2E8F0', color: '334155' },
  'Отдых': { fill: 'FEF3C7', color: '92400E' },
  'Отменён': { fill: 'F1F5F9', color: '57534E' },
  'Сорван': { fill: 'FEE2E2', color: '991B1B' },
  // заявки биржи ATI.SU (история заказов)
  'В рейсе (ATI.SU)': { fill: 'EDE9FE', color: '5B21B6' },
  'Выполнена (ATI.SU)': { fill: 'D1FAE5', color: '047857' },
  'Согласована (ATI.SU)': { fill: 'E0F2FE', color: '075985' },
  'Отменена (ATI.SU)': { fill: 'F1F5F9', color: '57534E' },
  // заявки платформы до старта рейса
  'Исполнитель выбран': { fill: 'E0F2FE', color: '075985' },
  'Возврат СТС и паспортов': { fill: 'FEF3C7', color: '92400E' },
  'Сверка у логиста': { fill: 'FEF3C7', color: '92400E' },
  'Подтверждён': { fill: 'EDE9FE', color: '5B21B6' },
}

/** ячейка состояния с фирменной подсветкой (для стилевого сборщика xlsx) */
export interface StateCellLike { v: string; fill?: string; color?: string; bold?: boolean; align?: 'left' | 'center' | 'right' }
export const stateCell = (label: string): StateCellLike => {
  const s = STATE_STYLE[label]
  return s ? { v: label, fill: s.fill, color: s.color, bold: true, align: 'center' } : { v: label, align: 'center' }
}

// ————————————————————————— категории-листы —————————————————————————

/** Лист книги = состояние заказа; счётчики категорий красят «Календарь по дням» */
export const ORDERS_CATEGORIES: { key: string; fill: string; color: string }[] = [
  { key: 'В пути', fill: 'EDE9FE', color: '5B21B6' },
  { key: 'Назначено и погрузка', fill: 'DBEAFE', color: '1E40AF' },
  { key: 'Согласована (ждёт рейса)', fill: 'E0F2FE', color: '075985' },
  { key: 'Завершено', fill: 'D1FAE5', color: '047857' },
  { key: 'В ремонте', fill: 'FEE2E2', color: 'B91C1C' },
  { key: 'Стоит', fill: 'E2E8F0', color: '334155' },
  { key: 'Отменено', fill: 'F1F5F9', color: '57534E' },
  { key: 'Прочее (документы и сверка)', fill: 'FEF3C7', color: '92400E' },
]

/** подробное состояние → категория-лист */
export function categoryOf(state: string): string {
  switch (state) {
    case 'В пути':
    case 'В пути на погрузку':
    case 'На выгрузке':
    case 'В рейсе (ATI.SU)':
    case 'Подтверждён':
      return 'В пути'
    case 'На погрузке':
    case 'Погружен':
    case 'Назначен':
      return 'Назначено и погрузка'
    case 'Согласована (ATI.SU)':
    case 'Исполнитель выбран':
      return 'Согласована (ждёт рейса)'
    case 'Выгружен':
    case 'Завершён':
    case 'Закрыт':
    case 'Выполнена (ATI.SU)':
      return 'Завершено'
    case 'В ремонте':
      return 'В ремонте'
    case 'Стоит (простой)':
    case 'Отдых':
      return 'Стоит'
    case 'Отменён':
    case 'Сорван':
    case 'Отменена (ATI.SU)':
      return 'Отменено'
    default:
      return 'Прочее (документы и сверка)'
  }
}

// ————————————————————————— строки заказов —————————————————————————

export interface OrderRow {
  /** сортируемый день YYYY-MM-DD (null — без даты) */
  dateKey: string | null
  transport: 'Собственный парк' | 'Привлечённый транспорт' | 'Биржа ATI.SU'
  number: string
  route: string
  cargo: string
  driver: string
  truck: string
  trailer: string
  /** подробное состояние (подпись как в интерфейсе) */
  state: string
  /** категория-лист */
  category: string
  rate: number | null
  note: string
}

/** подписи плеча рейса (лестница водителя) */
export const LEG_LABEL: Record<string, string> = {
  assigned: 'Назначен',
  en_route_to_loading: 'В пути на погрузку',
  at_loading: 'На погрузке',
  loaded: 'Погружен',
  en_route: 'В пути',
  at_unloading: 'На выгрузке',
  unloaded: 'Выгружен',
  completed: 'Завершён',
  cancelled: 'Отменён',
}

const TRIP_LABEL: Record<string, string> = {
  draft: 'Черновик',
  active: 'Идёт',
  completed: 'Завершён',
  cancelled: 'Отменён',
}

/** «22.12.2026» | Date → сортируемый ключ YYYY-MM-DD */
export function dayKey(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(String(v).trim())
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

/** ключ → «22.12.2026» */
export const keyToDate = (key: string): string => `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`

/**
 * Собрать строки всех заказов платформы — три потока:
 *   собственный парк (рейсы с плечами), привлечённый транспорт (заявки в
 *   исполнении и завершённые), биржа ATI.SU (история заказов).
 * Стоящие машины парка попадают на сегодняшнюю дату («кто стоит»). Заявки
 * биржи изолируются по профилю логиста (как в разделе «История заказов»).
 */
export async function collectOrderRows(viewer: { id: string; role: string }): Promise<OrderRow[]> {
  const rows: OrderRow[] = []

  // ——— 1. собственный парк: рейсы с плечами ———
  const trips = await kdb.trip.findMany({ orderBy: { createdAt: 'asc' } })
  const legs = await kdb.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
  const legsByTrip = new Map<string, typeof legs>()
  for (const leg of legs) {
    const arr = legsByTrip.get(leg.tripId) ?? []
    arr.push(leg)
    legsByTrip.set(leg.tripId, arr)
  }
  const [ownDrivers, ownVehicles, ownTrailers] = await Promise.all([
    kdb.driver.findMany(),
    kdb.vehicle.findMany(),
    kdb.trailer.findMany(),
  ])
  const ownOrders = await kdb.order.findMany({ select: { id: true, number: true } })
  const orderNumber = new Map(ownOrders.map((o) => [o.id, o.number]))
  const ownDriverName = new Map(ownDrivers.map((d) => [d.id, d.fullName]))
  const ownVehicleLabel = new Map(ownVehicles.map((v) => [v.id, `${v.brand} (${v.plate})`]))
  const ownTrailerPlate = new Map(ownTrailers.map((t) => [t.id, t.plate]))
  const ownVehicleById = new Map(ownVehicles.map((v) => [v.id, v]))
  // заявки биржи (для подписи плеч обратки — груз ATI в рейсе парка)
  const dealsForLegs = await kdb.atiDeal.findMany({ select: { id: true, cargoNumber: true, loadId: true } })
  const dealLabel = new Map(dealsForLegs.map((d) => [d.id, d.cargoNumber ?? d.loadId.slice(0, 10)]))

  for (const trip of trips) {
    const tl = legsByTrip.get(trip.id) ?? []
    if (tl.length === 0) continue
    for (const leg of tl) {
      const day = dayKey(leg.loadDatePlan ?? trip.startedAt ?? null)
      const date = day ? keyToDate(day) : '—'
      const vehicle = trip.vehicleId ? ownVehicleById.get(trip.vehicleId) : undefined
      const tripDone = trip.status === 'completed'
      let state: string
      if (trip.status === 'cancelled') state = 'Отменён'
      else if (vehicle?.isRepair && !tripDone) state = 'В ремонте'
      else if (tripDone) state = 'Завершён'
      else state = LEG_LABEL[leg.status] ?? leg.status
      // подпись: заказ парка или груз биржи (плечо обратки живёт с dealId)
      const label = leg.dealId
        ? `Груз ATI ${dealLabel.get(leg.dealId) ?? '—'}`
        : `Рейс ${leg.orderId ? orderNumber.get(leg.orderId) ?? trip.id.slice(-5) : trip.id.slice(-5)}`
      rows.push({
        dateKey: day, transport: 'Собственный парк',
        number: `${label} · ${date}${leg.type === 'return' ? ' · обратка' : ''}`,
        route: `${leg.loadPoint} → ${leg.unloadPoint}`,
        cargo: leg.cargoDesc ?? '—',
        driver: ownDriverName.get(trip.driverId) ?? '—',
        truck: trip.vehicleId ? ownVehicleLabel.get(trip.vehicleId) ?? '—' : '—',
        trailer: trip.trailerId ? ownTrailerPlate.get(trip.trailerId) ?? '—' : '—',
        state, category: categoryOf(state),
        rate: leg.rate ?? null,
        note: TRIP_LABEL[trip.status] ?? trip.status,
      })
    }
  }

  // ——— 2. привлечённый транспорт: заявки в исполнении и завершённые ———
  const requests = await db.request.findMany({
    where: { status: { in: ['AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'CONFIRMED', 'CLOSED'] } },
    include: { winner: { select: { name: true } } },
    orderBy: { loadDate: 'asc' },
  })
  const [drivers, trucks, trailers] = await Promise.all([
    db.driver.findMany({ select: { id: true, fullName: true } }),
    db.truck.findMany({ select: { id: true, plate: true, brand: true } }),
    db.trailer.findMany({ select: { id: true, plate: true } }),
  ])
  const driverName = new Map(drivers.map((d) => [d.id, d.fullName]))
  const truckLabel = new Map(trucks.map((t) => [t.id, `${t.brand} (${t.plate})`]))
  const trailerPlate = new Map(trailers.map((t) => [t.id, t.plate]))

  for (const r of requests) {
    const key = dayKey(r.loadDate)
    const date = key ? keyToDate(key) : '—'
    const code = unifiedCodeOfRequest(r.status)
    const label = UNIFIED_STATUSES[code]?.label ?? r.status
    // подписи как в интерфейсе платформы: сверка/возврат/выбор/закрыт
    const pretty: Record<string, string> = {
      AWARDED: 'Исполнитель выбран',
      DOCS_REVIEW: 'Возврат СТС и паспортов',
      AT_LOGIST: 'Сверка у логиста',
      CONFIRMED: 'Подтверждён',
      CLOSED: 'Закрыт',
    }
    const state = r.status === 'CLOSED' ? 'Закрыт' : (pretty[r.status] ?? label)
    rows.push({
      dateKey: key, transport: 'Привлечённый транспорт',
      number: `Заявка №${r.number} · ${date}`,
      route: `${r.fromPoint} → ${r.toPoint}`, cargo: r.cargo,
      driver: r.driverId ? driverName.get(r.driverId) ?? '—' : '—',
      truck: r.truckId ? truckLabel.get(r.truckId) ?? '—' : '—',
      trailer: r.trailerId ? trailerPlate.get(r.trailerId) ?? '—' : '—',
      state, category: categoryOf(state),
      rate: r.bestRate, note: r.winner?.name ?? '—',
    })
  }

  // ——— 3. биржа ATI.SU: история заказов ———
  // изоляция профилей логистов (как в разделе «История заказов»): логист видит
  // свои заявки и новые (без владельца), администрация — все
  const deals = await kdb.atiDeal.findMany({
    where: viewer.role === 'admin' ? undefined : { OR: [{ ownerId: null }, { ownerId: viewer.id }] },
    orderBy: { updatedAt: 'asc' },
  })
  const dealLegs = await kdb.leg.findMany({ where: { dealId: { not: null } }, select: { dealId: true, status: true } })
  const legByDeal = new Map<string, string>()
  for (const l of dealLegs) if (l.dealId) legByDeal.set(l.dealId, l.status)

  for (const d of deals) {
    const day = dayKey(d.agreedAt ?? d.updatedAt)
    const date = day ? keyToDate(day) : '—'
    let state: string
    if (d.status === 'cancelled') state = 'Отменена (ATI.SU)'
    else if (legByDeal.get(d.id) === 'completed') state = 'Выполнена (ATI.SU)'
    else if (legByDeal.has(d.id)) state = 'В рейсе (ATI.SU)'
    else state = 'Согласована (ATI.SU)'
    rows.push({
      dateKey: day, transport: 'Биржа ATI.SU',
      number: `${d.cargoNumber ?? d.loadId.slice(0, 10)} · ${date}`,
      route: `${d.from} → ${d.to}`,
      cargo: d.cargo,
      driver: '—', truck: '—', trailer: '—',
      state, category: categoryOf(state),
      rate: d.rate ?? null,
      note: `${d.carrierFirm}${d.stage === 'full' ? ' · документы' : ''}${d.status === 'cancelled' && d.cancelReason ? ` · ${d.cancelReason}` : ''}`,
    })
  }

  // ——— 4. кто стоит и кто в ремонте: машины парка без активного рейса ———
  // текущее состояние техники попадает на сегодняшнюю дату («кто стоит»,
  // «кто в ремонте») — как плитка «Парк сегодня» в выгрузке «Рейсы по дням»
  const todayKey = dayKey(new Date())
  const activeVehicle = new Set(trips.filter((t) => t.status === 'active').map((t) => t.vehicleId))
  for (const v of ownVehicles) {
    if (activeVehicle.has(v.id)) continue
    const repair = v.isRepair
    rows.push({
      dateKey: todayKey, transport: 'Собственный парк',
      number: `${repair ? 'Ремонт' : 'Простой'} · ${v.plate}`,
      route: '—', cargo: '—',
      driver: '—',
      truck: `${v.brand} (${v.plate})`, trailer: '—',
      state: repair ? 'В ремонте' : 'Стоит (простой)',
      category: repair ? 'В ремонте' : 'Стоит',
      rate: null, note: repair ? 'Техника в ремонте — недоступна для планирования' : 'Нет назначенного рейса',
    })
  }

  rows.sort((a, b) =>
    (a.dateKey ?? '9999').localeCompare(b.dateKey ?? '9999') ||
    a.transport.localeCompare(b.transport) ||
    a.number.localeCompare(b.number),
  )
  return rows
}
