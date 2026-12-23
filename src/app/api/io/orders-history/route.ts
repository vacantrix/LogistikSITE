import { NextResponse, type NextRequest } from 'next/server'
import { requireUser } from '@/lib/auth'
import { plog, plogError } from '@/lib/platform-log'
import { buildStyledXlsx, type StyledSheet, type StyledCell } from '@/lib/io/xlsx-style'
import {
  collectOrderRows, ORDERS_CATEGORIES, stateCell, dayKey, keyToDate, type OrderRow,
} from '@/lib/io/orders-history'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/io/orders-history — выгрузка «История заказов по дням» (Excel,
 * стилевая). Книга формируется платформой автоматически по календарю:
 *
 *   лист «Календарь по дням» — каждый день (пустые дни тоже видны) ×
 *     транспорт (собственный парк / привлечённый / биржа ATI.SU), счётчики
 *     по состояниям — цветными числами;
 *   листы-состояния «В пути», «Назначено и погрузка», «Согласована (ждёт
 *     рейса)», «Завершено», «В ремонте», «Стоит», «Отменено»,
 *     «Прочее (документы и сверка)» — строки состояния расписаны по дням,
 *     цвета соответствуют статусам платформы (доктрина MONITOR).
 *
 * Тело (необязательно): { from?: 'ДД.ММ.ГГГГ', to?: 'ДД.ММ.ГГГГ' } — окно дат;
 * по умолчанию — вся история. Данные: собственный парк + привлечённый
 * транспорт + заявки биржи ATI.SU (история заказов).
 *
 * Доступ: логист/админ (кнопка в «Функции → История заказов»).
 */

const fmtDate = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

const TRANSPORTS: OrderRow['transport'][] = ['Собственный парк', 'Привлечённый транспорт', 'Биржа ATI.SU']

// ————————————————————————— сборка книги —————————————————————————

async function buildBook(viewer: { id: string; role: string }, from: Date | null, to: Date | null): Promise<{ book: Buffer; days: number; rows: number }> {
  const rows = await collectOrderRows(viewer)

  // окно дат: без окна — вся история
  const inRange = (key: string | null): boolean => {
    if (!key) return false
    if (from && key < (dayKey(from) ?? '')) return false
    if (to && key > (dayKey(to) ?? '9999')) return false
    return true
  }
  const visible = from || to ? rows.filter((r) => inRange(r.dateKey)) : rows

  // ——— лист 1: календарь по дням (автоматически, включая пустые дни) ———
  const daySet = new Set<string>()
  for (const r of visible) if (r.dateKey) daySet.add(r.dateKey)
  const sortedDays = [...daySet].sort()
  // календарная решётка: каждый день от первого до последнего события
  // (защита от разрастания — не более 400 дней)
  const grid: string[] = []
  if (sortedDays.length > 0) {
    const start = new Date(`${sortedDays[0]}T00:00:00`)
    const end = new Date(`${sortedDays[sortedDays.length - 1]}T00:00:00`)
    for (let d = new Date(start); d <= end && grid.length < 400; d.setDate(d.getDate() + 1)) {
      grid.push(dayKey(d) as string)
    }
  }

  interface DayAgg { total: number; cats: Record<string, number> }
  const byDay = new Map<string, Map<string, DayAgg>>()
  for (const r of visible) {
    if (!r.dateKey) continue
    if (!byDay.has(r.dateKey)) byDay.set(r.dateKey, new Map())
    const byT = byDay.get(r.dateKey)!
    if (!byT.has(r.transport)) byT.set(r.transport, { total: 0, cats: {} })
    const agg = byT.get(r.transport)!
    agg.total += 1
    agg.cats[r.category] = (agg.cats[r.category] ?? 0) + 1
  }

  const calRows: (StyledCell | string | number | null)[][] = []
  for (const day of grid) {
    const byT = byDay.get(day)
    const dateLabel = keyToDate(day)
    for (const transport of TRANSPORTS) {
      const agg = byT?.get(transport)
      if (!agg) {
        // пустой день-транспорт: строка-«заглушка» — календарь непрерывен
        calRows.push([
          { v: dateLabel, color: '94A3B8' },
          { v: transport, color: '94A3B8' },
          { v: 0, color: '94A3B8', align: 'center' },
          ...ORDERS_CATEGORIES.map(() => ({ v: 0, color: 'CBD5E1', align: 'center' as const })),
        ])
        continue
      }
      calRows.push([
        { v: dateLabel, bold: true },
        { v: transport },
        { v: agg.total, bold: true, align: 'center' },
        ...ORDERS_CATEGORIES.map((c) => {
          const n = agg.cats[c.key] ?? 0
          return { v: n, fill: n > 0 ? c.fill : undefined, color: n > 0 ? c.color : '94A3B8', bold: n > 0, align: 'center' as const }
        }),
      ])
    }
  }
  const sheetCal: StyledSheet = {
    name: 'Календарь по дням',
    columns: [
      { header: 'Дата', width: 12 },
      { header: 'Транспорт', width: 21 },
      { header: 'Всего', width: 9, align: 'center' },
      ...ORDERS_CATEGORIES.map((c) => ({ header: c.key, width: 14, align: 'center' as const })),
    ],
    rows: calRows,
  }

  // ——— листы-состояния: строки расписаны по дням, цвета платформы ———
  const stateSheets: StyledSheet[] = []
  for (const cat of ORDERS_CATEGORIES) {
    const catRows = visible.filter((r) => r.category === cat.key)
    if (catRows.length === 0) continue
    const sheet: StyledSheet = {
      name: cat.key.length > 31 ? cat.key.slice(0, 31) : cat.key,
      columns: [
        { header: 'Дата', width: 12 },
        { header: 'Транспорт', width: 21 },
        { header: '№ рейса / заявки', width: 26 },
        { header: 'Маршрут', width: 40 },
        { header: 'Груз', width: 24 },
        { header: 'Водитель', width: 24 },
        { header: 'Тягач', width: 20 },
        { header: 'Прицеп', width: 12 },
        { header: 'Состояние', width: 22, align: 'center' },
        { header: 'Ставка/тариф, ₽', width: 14, align: 'right' },
        { header: 'Примечание', width: 26 },
      ],
      rows: catRows.map((r) => [
        r.dateKey ? { v: keyToDate(r.dateKey), bold: true } : { v: '—' },
        r.transport,
        r.number,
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
    stateSheets.push(sheet)
  }

  return { book: buildStyledXlsx([sheetCal, ...stateSheets]), days: grid.length, rows: visible.length }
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
    const { book, days, rows } = await buildBook({ id: user.id, role: user.role }, from, to)
    const name = `История_заказов_по_дням_${fmtDate(new Date())}.xlsx`
    await plog({
      type: 'IO_EXPORTED', source: 'api/io/orders-history',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Выгрузка «История заказов по дням»: ${rows} строк, ${days} дней, ${book.length} байт${from ? ` с ${fmtDate(from)}` : ''}${to ? ` по ${fmtDate(to)}` : ''}`,
    })
    return new NextResponse(new Uint8Array(book), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    await plogError('api/io/orders-history', e, {
      type: 'IO_EXPORT_FAILED', source: 'api/io/orders-history',
      actor: { login: user.login, name: user.name, role: user.role },
      message: 'Не удалось выгрузить «Историю заказов по дням»',
    })
    return NextResponse.json({ error: 'Не удалось сформировать выгрузку — повторите' }, { status: 500 })
  }
}
