/**
 * Данные карты «АЭМЗ поток» (раздел «АЭМЗ поток») — агрегатор поверх полного
 * списка визитов выгрузки 1С (intake-flow-trips.ts: 1224 рейса, 06.01.2026 —
 * 01.12.2026).
 *
 * Три типа точек по столбцам выгрузки 1С (ключи red/yellow/green — исторические
 * идентификаторы ролей счётчиков; ЦВЕТА ролей — в доктрине палитры платформы,
 * lib/palette.ts / intake-flow-map.tsx: свой металл — тёмный сланец,
 * погрузка коммерческих — sky, выгрузка — teal):
 *  — red — куда изначально поехали со своим проданным металлом:
 *    заказчик металла (1-й столбец) — в основном Москва и центр России;
 *  — yellow — точка погрузки коммерческим транспортом (3-й столбец);
 *  — green — точка выгрузки коммерческого транспорта (4-й столбец) —
 *    в основном Краснодарский край: «обратка» возвращается на юг к заводу.
 *
 * Календарь карты выбирает период (from/to в ISO) — aggregateFlowPoints()
 * пересобирает точки слоя по реальным рейсам периода: счётчики и карточки
 * показывают только выбранный диапазон, а не всю выгрузку.
 *
 * Мелкие населённые пункты помечены approx — координаты приблизительные;
 * пункты без координат — в FLOW_UNRESOLVED (сноска под картой). Когда
 * включится интеграция с 1С, статичный слой заменят живые заявки.
 */

import { FLOW_GEO, FLOW_RANGE, FLOW_UNRESOLVED, FLOW_VISITS } from '@/lib/intake-flow-trips'

export { FLOW_GEO, FLOW_RANGE, FLOW_UNRESOLVED } from '@/lib/intake-flow-trips'

export interface FlowVisitLite {
  /** номер рейса в выгрузке 1С — у визитов одного рейса общий t */
  t: number
  /** дата рейса (ISO) */
  d: string
  /** роль: 0 — заказчик (red), 1 — погрузка (yellow), 2 — выгрузка (green) */
  r: 0 | 1 | 2
  /** строка карточки: дата · груз: погрузка → выгрузка */
  s: string
}

export interface FlowPoint {
  /** подпись на карте («Краснодар», «х. Ленина») */
  label: string
  lat: number
  lng: number
  /** координаты приблизительные — сноска в подсказке честно предупреждает */
  approx?: boolean
  /** red: куда поехали со своим проданным металлом (1-й столбец выгрузки) */
  red: number
  /** yellow: точка погрузки коммерческим транспортом */
  yellow: number
  /** green: точка выгрузки коммерческого транспорта */
  green: number
  /** строки карточки маркера: дата · груз · погрузка → выгрузка */
  samples: string[]
  /** визиты точки (с номерами рейсов): клик по рейсу в попапе открывает
   *  карточку рейса из истории — карта связана с историей рейсов */
  visits: FlowVisitLite[]
}

/** Диапазон календаря: ISO-даты (YYYY-MM-DD) или null = край не ограничен */
export interface FlowDateRange {
  from: string | null
  to: string | null
}

/** ISO → «06.01.2026» (подписи периодов) */
export function isoToRu(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

/**
 * Точки слоя за период: визиты выгрузки 1С группируются по геоточке.
 * from/to — ISO-строки (лексикографическое сравнение корректно для YYYY-MM-DD);
 * null = без ограничения с этой стороны. Счётчики ролей (red/yellow/green) и
 * карточки точек содержат только рейсы периода — календарь карты фильтрует
 * слой по реальным рейсам, а не по приблизительным статичным счётчикам.
 */
export function aggregateFlowPoints(from?: string | null, to?: string | null): FlowPoint[] {
  const useFrom = from ?? null
  const useTo = to ?? null
  const agg = new Map<string, FlowPoint>()
  for (const v of FLOW_VISITS) {
    if (useFrom && v.d < useFrom) continue
    if (useTo && v.d > useTo) continue
    let p = agg.get(v.k)
    if (!p) {
      const g = FLOW_GEO[v.k]
      p = { label: v.k, lat: g.lat, lng: g.lng, ...(g.approx ? { approx: true } : {}), red: 0, yellow: 0, green: 0, samples: [], visits: [] }
      agg.set(v.k, p)
    }
    if (v.r === 0) p.red += 1
    else if (v.r === 1) p.yellow += 1
    else p.green += 1
    if (p.samples.length < 40) p.samples.push(v.s)
    if (p.visits.length < 120) p.visits.push({ t: v.t, d: v.d, r: v.r, s: v.s })
  }
  return [...agg.values()].sort((a, b) => (b.red + b.yellow + b.green) - (a.red + a.yellow + a.green))
}

/** Число рейсов выгрузки в периоде (визиты одного рейса имеют общий t) */
export function flowRecordsInRange(from?: string | null, to?: string | null): number {
  const useFrom = from ?? null
  const useTo = to ?? null
  const seen = new Set<number>()
  for (const v of FLOW_VISITS) {
    if (useFrom && v.d < useFrom) continue
    if (useTo && v.d > useTo) continue
    seen.add(v.t)
  }
  return seen.size
}

/** Точки за всю выгрузку (период не задан) — индекс для поиска точек заявок */
export const FLOW_POINTS: FlowPoint[] = aggregateFlowPoints()

/** Мета выгрузки 1С за весь период (сноска «данные слоя») */
export const FLOW_META = {
  /** рейсов в выгрузке 1С */
  records: FLOW_RANGE.records,
  from: isoToRu(FLOW_RANGE.from),
  to: isoToRu(FLOW_RANGE.to),
  /** назначений-заказчиков металла (1-й столбец) в выгрузке */
  red: FLOW_POINTS.reduce((s, p) => s + p.red, 0),
  /** погрузок коммерческим транспортом (3-й столбец) */
  yellow: FLOW_POINTS.reduce((s, p) => s + p.yellow, 0),
  /** выгрузок коммерческого транспорта (4-й столбец) */
  green: FLOW_POINTS.reduce((s, p) => s + p.green, 0),
  /** пункты выгрузки 1С без координат — сноска под картой */
  unresolved: FLOW_UNRESOLVED.filter((u) => u.red + u.yellow + u.green > 0).map((u) => u.label),
} as const

/**
 * Дополнительные координаты для точек заявок (from/to), которых нет среди
 * FLOW_POINTS — чтобы выбранная заявка всегда находила обе точки на карте.
 * Ключ — нормализованная подпись (нижний регистр, без «ст./п./х.», без «г.»).
 */
export const FLOW_EXTRA_COORDS: Record<string, { lat: number; lng: number }> = {
  "абинск": { lat: 44.877, lng: 38.155 },
  "динск": { lat: 45.215, lng: 39.478 },
  "динская": { lat: 45.215, lng: 39.478 },
  "ставрополь": { lat: 45.045, lng: 41.973 },
  "волгоград": { lat: 48.708, lng: 44.51 },
  "москва": { lat: 55.755, lng: 37.617 },
  "ростов-на-дону": { lat: 47.23, lng: 39.7 },
  "абинский эмз": { lat: 44.877, lng: 38.155 },
}
