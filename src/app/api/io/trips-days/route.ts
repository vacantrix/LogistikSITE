import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { requireUser } from '@/lib/auth'
import { plog, plogError } from '@/lib/platform-log'
import { UNIFIED_STATUSES, unifiedCodeOfRequest } from '@/lib/unified-codes'
import { buildStyledXlsx, type StyledSheet, type StyledCell } from '@/lib/io/xlsx-style'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/io/trips-days — выгрузка «Рейсы по дням» (Excel, стилевая):
 * привлечённый и собственный транспорт по дням, каждое состояние видно
 * (в пути / на погрузке / назначен / завершён / в ремонте / стоит).
 *
 * Тело (необязательно): { from?: 'ДД.ММ.ГГГГ', to?: 'ДД.ММ.ГГГГ' } — окно дат;
 * по умолчанию — все рейсы.
 *
 * Листы книги:
 *   «Рейсы по дням» — плоская таблица всех рейсов, состояния подсвечены;
 *   «Сводка по дням» — день × транспорт, счётчики по состояниям;
 *   «Парк сегодня» — текущее состояние каждой машины (в пути/ремонт/стоит).
 *
 * Доступ: логист/админ (кнопка в «Статусах заказов» и «Исполнении рейсов»).
 */

// ————————————————————————— состояния и цвета —————————————————————————

interface StateStyle { fill: string; color: string }

const STATE_STYLE: Record<string, StateStyle> = {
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
  'Отменён': { fill: 'E2E8F0', color: '475569' },
  'Сорван': { fill: 'FEE2E2', color: '991B1B' },
}

/** подсветка состояния: свои цвета на светлой заливке */
const stateCell = (label: string): StyledCell => {
  const s = STATE_STYLE[label]
  return s ? { v: label, fill: s.fill, color: s.color, bold: true, align: 'center' } : { v: label, align: 'center' }
}

/** категория состояния для сводки по дням */
function stateCategory(label: string): string {
  if (label === 'В пути' || label === 'В пути на погрузку' || label === 'На выгрузке') return 'В пути'
  if (label === 'На погрузке' || label === 'Погружен' || label === 'Назначен') return 'Назначено/погрузка'
  if (label === 'Завершён' || label === 'Закрыт' || label === 'Выгружен') return 'Завершено'
  if (label === 'В ремонте') return 'В ремонте'
  if (label === 'Стоит (простой)' || label === 'Отдых') return 'Стоит'
  return 'Прочее'
}

const fmtDate = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

/** «22.12.2026» | Date → сортируемый ключ YYYY-MM-DD */
function dayKey(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(String(v).trim())
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

const LEG_LABEL: Record<string, string> = {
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

// ————————————————————————— сборка книги —————————————————————————

async function buildBook(from: Date | null, to: Date | null): Promise<Buffer> {
  const inRange = (key: string | null): boolean => {
    if (!key) return false
    if (from && key < `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`) return false
    if (to && key > `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}-${String(to.getDate()).padStart(2, '0')}`) return false
    return true
  }

  // ——— привлечённый транспорт: заявки в исполнении и завершённые ———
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
  const truckPlate = new Map(trucks.map((t) => [t.id, t.plate]))
  const trailerPlate = new Map(trailers.map((t) => [t.id, t.plate]))

  interface TripRow {
    dateKey: string | null
    transport: 'Собственный парк' | 'Привлечённый транспорт'
    number: string
    route: string
    cargo: string
    driver: string
    truck: string
    trailer: string
    state: string
    rate: number | null
    note: string
  }
  const rows: TripRow[] = []

  for (const r of requests) {
    const key = dayKey(r.loadDate)
    const date = key ? `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}` : '—'
    const code = unifiedCodeOfRequest(r.status)
    const label = UNIFIED_STATUSES[code]?.label ?? r.status
    const state = r.status === 'CLOSED' ? 'Закрыт' : label
    rows.push({
      dateKey: key, transport: 'Привлечённый транспорт', number: `Заявка №${r.number} · ${date}`,
      route: `${r.fromPoint} → ${r.toPoint}`, cargo: r.cargo,
      driver: r.driverId ? driverName.get(r.driverId) ?? '—' : '—',
      truck: r.truckId ? truckLabel.get(r.truckId) ?? '—' : '—',
      trailer: r.trailerId ? trailerPlate.get(r.trailerId) ?? '—' : '—',
      state, rate: r.bestRate, note: r.winner?.name ?? '—',
    })
  }

  // ——— собственный парк: рейсы с плечами ———
  const trips = await kdb.trip.findMany({ orderBy: { createdAt: 'asc' } })
  const legs = await kdb.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
  const legsByTrip = new Map<string, typeof legs>()
  for (const leg of legs) {
    const arr = legsByTrip.get(leg.tripId) || []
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

  for (const trip of trips) {
    const tl = legsByTrip.get(trip.id) ?? []
    if (tl.length === 0) continue
    for (const leg of tl) {
      const day = dayKey(leg.loadDatePlan ?? trip.startedAt ?? null)
      const date = day ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : '—'
      const vehicle = trip.vehicleId ? ownVehicleById.get(trip.vehicleId) : undefined
      const tripDone = trip.status === 'completed'
      let state: string
      if (trip.status === 'cancelled') state = 'Отменён'
      else if (vehicle?.isRepair && !tripDone) state = 'В ремонте'
      else if (tripDone) state = 'Завершён'
      else state = LEG_LABEL[leg.status] ?? leg.status
      rows.push({
        dateKey: day, transport: 'Собственный парк',
        number: `Рейс ${leg.orderId ? orderNumber.get(leg.orderId) ?? trip.id.slice(-5) : trip.id.slice(-5)} · ${date}${leg.type === 'return' ? ' · обратка' : ''}`,
        route: `${leg.loadPoint} → ${leg.unloadPoint}`,
        cargo: leg.cargoDesc ?? '—',
        driver: ownDriverName.get(trip.driverId) ?? '—',
        truck: trip.vehicleId ? ownVehicleLabel.get(trip.vehicleId) ?? '—' : '—',
        trailer: trip.trailerId ? ownTrailerPlate.get(trip.trailerId) ?? '—' : '—',
        state,
        rate: leg.rate ?? null,
        note: TRIP_LABEL[trip.status] ?? trip.status,
      })
    }
  }

  // окно дат: без окна — все рейсы
  const visible = from || to ? rows.filter((r) => inRange(r.dateKey)) : rows
  visible.sort((a, b) => (a.dateKey ?? '9999').localeCompare(b.dateKey ?? '9999') || a.transport.localeCompare(b.transport) || a.number.localeCompare(b.number))

  // ——— лист 1: рейсы по дням ———
  const sheet1: StyledSheet = {
    name: 'Рейсы по дням',
    columns: [
      { header: '№ рейса / заявка · дата', width: 26 },
      { header: 'Транспорт', width: 21 },
      { header: 'Маршрут', width: 40 },
      { header: 'Груз', width: 24 },
      { header: 'Водитель', width: 24 },
      { header: 'Тягач', width: 20 },
      { header: 'Прицеп', width: 12 },
      { header: 'Состояние', width: 20, align: 'center' },
      { header: 'Ставка/тариф, ₽', width: 14, align: 'right' },
      { header: 'Примечание', width: 24 },
    ],
    rows: visible.map((r) => [
      r.number,
      r.transport,
      r.route,
      r.cargo,
      r.driver,
      r.truck,
      r.trailer,
      stateCell(r.state),
      r.rate,
      r.note,
    ]),
  }

  // ——— лист 2: сводка по дням ———
  interface DayAgg { transport: string; total: number; cats: Record<string, number> }
  const byDay = new Map<string, Map<string, DayAgg>>()
  for (const r of visible) {
    if (!r.dateKey) continue
    if (!byDay.has(r.dateKey)) byDay.set(r.dateKey, new Map())
    const byT = byDay.get(r.dateKey)!
    if (!byT.has(r.transport)) byT.set(r.transport, { transport: r.transport, total: 0, cats: {} })
    const agg = byT.get(r.transport)!
    agg.total += 1
    const cat = stateCategory(r.state)
    agg.cats[cat] = (agg.cats[cat] ?? 0) + 1
  }
  const CATS: { key: string; label: string; fill: string; color: string }[] = [
    { key: 'В пути', label: 'В пути', fill: 'EDE9FE', color: '5B21B6' },
    { key: 'Назначено/погрузка', label: 'Назначено / погрузка', fill: 'DBEAFE', color: '1E40AF' },
    { key: 'Завершено', label: 'Завершено', fill: 'D1FAE5', color: '047857' },
    { key: 'В ремонте', label: 'В ремонте', fill: 'FEE2E2', color: 'B91C1C' },
    { key: 'Стоит', label: 'Стоит', fill: 'E2E8F0', color: '334155' },
    { key: 'Прочее', label: 'Прочее (документы, выгрузка…)', fill: 'FEF3C7', color: '92400E' },
  ]
  const summaryRows: (StyledCell | string | number | null)[][] = []
  const sortedDays = [...byDay.keys()].sort()
  for (const day of sortedDays) {
    for (const transport of ['Собственный парк', 'Привлечённый транспорт']) {
      const agg = byDay.get(day)!.get(transport)
      if (!agg) continue
      const dateLabel = `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
      summaryRows.push([
        { v: dateLabel, bold: true },
        { v: transport },
        { v: agg.total, bold: true, align: 'center' },
        ...CATS.map((c) => ({ v: agg.cats[c.key] ?? 0, fill: c.fill, color: c.color, bold: (agg.cats[c.key] ?? 0) > 0, align: 'center' as const })),
      ])
    }
  }
  const sheet2: StyledSheet = {
    name: 'Сводка по дням',
    columns: [
      { header: 'Дата', width: 12 },
      { header: 'Транспорт', width: 21 },
      { header: 'Рейсов', width: 10, align: 'center' },
      ...CATS.map((c) => ({ header: c.label, width: 16, align: 'center' as const })),
    ],
    rows: summaryRows,
  }

  // ——— лист 3: парк сегодня (кто в пути, кто в ремонте, кто стоит) ———
  const activeTripByVehicle = new Map<string, { trip: (typeof trips)[number]; legs: typeof legs }>()
  for (const trip of trips) {
    if (trip.status !== 'active') continue
    if (activeTripByVehicle.has(trip.vehicleId)) continue
    activeTripByVehicle.set(trip.vehicleId, { trip, legs: legsByTrip.get(trip.id) ?? [] })
  }
  const parkRows: (StyledCell | string | null)[][] = []
  for (const v of ownVehicles) {
    const active = activeTripByVehicle.get(v.id)
    let state: string
    if (v.isRepair) state = 'В ремонте'
    else if (!active) state = 'Стоит (простой)'
    else {
      const openLeg = active.legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? active.legs[active.legs.length - 1]
      state = LEG_LABEL[openLeg?.status ?? 'assigned'] ?? 'Назначен'
    }
    const driver = active ? ownDriverName.get(active.trip.driverId) ?? '—' : '—'
    const route = active && active.legs.length > 0
      ? `${active.legs[0].loadPoint} → ${active.legs[active.legs.length - 1].unloadPoint}`
      : '—'
    parkRows.push([
      { v: v.plate, bold: true },
      v.brand,
      stateCell(state),
      driver,
      route,
      v.techTill ?? '—',
    ])
  }
  // привлечённый: экипажи в исполнении (кто сейчас возит)
  for (const r of requests) {
    if (r.status !== 'CONFIRMED' && r.status !== 'AT_LOGIST') continue
    const state = r.status === 'CONFIRMED' ? 'В пути' : (UNIFIED_STATUSES[unifiedCodeOfRequest(r.status)]?.label ?? r.status)
    parkRows.push([
      { v: r.truckId ? truckPlate.get(r.truckId) ?? '—' : '—', bold: true },
      { v: 'Привлечённый транспорт' },
      stateCell(state),
      r.driverId ? driverName.get(r.driverId) ?? '—' : '—',
      `${r.fromPoint} → ${r.toPoint}`,
      '—',
    ])
  }
  const sheet3: StyledSheet = {
    name: 'Парк сегодня',
    columns: [
      { header: 'Госномер тягача', width: 16 },
      { header: 'Марка / транспорт', width: 26 },
      { header: 'Текущее состояние', width: 20, align: 'center' },
      { header: 'Водитель', width: 24 },
      { header: 'Маршрут', width: 40 },
      { header: 'Техосмотр до', width: 14 },
    ],
    rows: parkRows,
  }

  return buildStyledXlsx([sheet1, sheet2, sheet3])
}

// ————————————————————————— роут —————————————————————————

export async function POST(req: NextRequest) {
  const user = await requireUser('logist', 'admin')
  if (user instanceof NextResponse) return user

  const body = (await req.json().catch(() => null)) as { from?: unknown; to?: unknown } | null
  const parse = (v: unknown, addDays: number): Date | null => {
    if (typeof v !== 'string' || !/^\d{2}\.\d{2}\.\d{4}$/.test(v.trim())) return null
    const [d, m, y] = v.trim().split('.').map(Number)
    const date = new Date(y, m - 1, d + addDays)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const from = parse(body?.from, 0)
  const to = parse(body?.to, 1) // включительно → +1 день

  try {
    const book = await buildBook(from, to)
    const name = `Рейсы_по_дням_${fmtDate(new Date())}.xlsx`
    await plog({
      type: 'IO_EXPORTED', source: 'api/io/trips-days',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Выгрузка «Рейсы по дням»: ${book.length} байт${from ? ` c ${fmtDate(from)}` : ''}${to ? ` по ${fmtDate(to)}` : ''}`,
    })
    return new NextResponse(new Uint8Array(book), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    await plogError('api/io/trips-days', e, {
      type: 'IO_EXPORT_FAILED', source: 'api/io/trips-days',
      actor: { login: user.login, name: user.name, role: user.role },
      message: 'Не удалось выгрузить «Рейсы по дням»',
    })
    return NextResponse.json({ error: 'Не удалось сформировать выгрузку — повторите' }, { status: 500 })
  }
}
