// Гео-слой мониторинга: координаты городов из адресов рейсов, дистанции,
// направление движения и интерполяция маршрута. Используется сервером
// (/api/monitor — «до выгрузки осталось N км») и симулятором приложения.

export type LatLng = [number, number] // [широта, долгота]

// Города, встречающиеся в заявках/плечах (Краснодарский край и соседи).
// Координаты — центры населённых пунктов (OSM), точности адреса не требуется:
// используется для расчёта остатка км и отрисовки трека.
const CITY_GEO: Record<string, LatLng> = {
  'абинск': [44.8684, 38.1587],
  'краснодар': [45.0355, 38.9753],
  'славянск-на-кубани': [45.2585, 38.1256],
  'крымск': [44.9308, 37.9909],
  'динская': [45.2065, 39.2333],
  'кореновск': [45.4708, 38.6272],
  'горячий ключ': [44.6303, 39.1337],
  'усть-лабинск': [45.2158, 39.6889],
  'новороссийск': [44.7239, 37.7688],
  'анапа': [44.8908, 37.3164],
  'геленджик': [44.5622, 38.0848],
  'сочи': [43.5855, 39.7231],
  'армавир': [44.9892, 41.1266],
  'тихорецк': [45.8567, 40.1265],
  'кропоткин': [45.4333, 40.575],
  'темрюк': [45.2717, 37.3822],
  'ейск': [46.7053, 38.2756],
  'ростов-на-дону': [47.2357, 39.7015],
  'таганрог': [47.2362, 38.8969],
  'ставрополь': [45.0428, 41.9734],
  'майкоп': [44.6098, 40.1006],
  'лабинск': [44.6383, 40.7303],
  // федеральные города и областные центры — встречаются в грузах ATI.SU
  // (сделки Москвы/Воронежа/Казани и расчёт возврата на базу из них)
  'москва': [55.7558, 37.6173],
  'санкт-петербург': [59.9311, 30.3609],
  'воронеж': [51.672, 39.1843],
  'казань': [55.7963, 49.1088],
  'самара': [53.1959, 50.1002],
  'волгоград': [48.708, 44.5133],
  'саратов': [51.5336, 46.0343],
  'тула': [54.1961, 37.6182],
  'липецк': [52.6031, 39.5708],
  'курск': [51.7373, 36.1874],
  'белгород': [50.5952, 36.5872],
  'брянск': [53.2521, 34.3717],
  'орёл': [52.9668, 36.0625],
}

// Имена городов, отсортированные по длине (сначала длинные — «Ростов-на-Дону»
// раньше «Ростов», «Славянск-на-Кубани» раньше «Славянск»)
const CITY_KEYS = Object.keys(CITY_GEO).sort((a, b) => b.length - a.length)

/** Из строки адреса («Абинск (АЭМЗ)», «Краснодар, ул. Тополиная, 8») — координаты города */
export function cityGeo(point: string | null | undefined): LatLng | null {
  if (!point) return null
  const norm = point.toLowerCase().replace('ё', 'е').trim()
  for (const key of CITY_KEYS) {
    if (norm.startsWith(key)) return CITY_GEO[key]
  }
  return null
}

/** Краткое имя города из адреса (для подписей на карте) */
export function cityLabel(point: string | null | undefined): string {
  if (!point) return '—'
  const norm = point.toLowerCase().replace('ё', 'е').trim()
  for (const key of CITY_KEYS) {
    if (norm.startsWith(key)) {
      return point.slice(0, key.length).replace(/^./, (c) => c.toUpperCase())
    }
  }
  return point.split(',')[0]?.trim() ?? point
}

const R_EARTH_KM = 6371
const rad = (d: number) => (d * Math.PI) / 180
const deg = (r: number) => (r * 180) / Math.PI

/** Расстояние по большому кругу, км */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b[0] - a[0])
  const dLng = rad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Азимут из a на b, градусы 0–360 (курс движения) */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]))
  const x =
    Math.cos(rad(a[0])) * Math.sin(rad(b[0])) -
    Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]))
  return (deg(Math.atan2(y, x)) + 360) % 360
}

/** Точка на отрезке a→b с долей t (0..1) — линейная интерполяция маршрута */
export function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  const clamped = Math.max(0, Math.min(1, t))
  return [a[0] + (b[0] - a[0]) * clamped, a[1] + (b[1] - a[1]) * clamped]
}

/** Доля пути a→b, на которой находится точка p (проекция на отрезок, 0..1) */
export function progressOnSegment(a: LatLng, b: LatLng, p: LatLng): number {
  const total = haversineKm(a, b)
  if (total < 0.001) return 1
  const t = haversineKm(a, p) / total
  return Math.max(0, Math.min(1, t))
}

// ——— Полилинии маршрута: проекция, дистанция, движение по линии ———
// Используются слоем мониторинга водителя (трек ↔ плановый маршрут: отклонения,
// прохождение контрольных точек) и симулятором приложения.

/** Полилиния — упорядоченный набор точек [широта, долгота] */
export type Poly = LatLng[]

/** Ближайшая точка отрезка a→b к p (в плоской аппроксимации — на малых
 *  расстояниях погрешность пренебрежима) */
export function closestOnSegment(a: LatLng, b: LatLng, p: LatLng): LatLng {
  const ax = a[1], ay = a[0], bx = b[1], by = b[0], px = p[1], py = p[0]
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-12) return a
  let t = ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return [ay + t * dy, ax + t * dx]
}

/** Расстояние от точки до полилинии, км (минимум по всем отрезкам) */
export function distanceToPolylineKm(p: LatLng, line: Poly): number {
  if (line.length === 0) return Number.POSITIVE_INFINITY
  let best = Number.POSITIVE_INFINITY
  for (let i = 0; i + 1 < line.length; i++) {
    const c = closestOnSegment(line[i]!, line[i + 1]!, p)
    best = Math.min(best, haversineKm(p, c))
  }
  if (line.length === 1) best = haversineKm(p, line[0]!)
  return best
}

/** Накопленная длина полилинии, км: у точки i — путь от начала до неё */
export function polylineCumulativeKm(line: Poly): number[] {
  const acc = [0]
  for (let i = 1; i < line.length; i++) acc.push(acc[i - 1]! + haversineKm(line[i - 1]!, line[i]!))
  return acc
}

/** Полная длина полилинии, км */
export function polylineLengthKm(line: Poly): number {
  const acc = polylineCumulativeKm(line)
  return acc[acc.length - 1] ?? 0
}

/** Точка полилинии на дистанции km от начала (по накопленной длине) */
export function pointAtKm(line: Poly, km: number): LatLng | null {
  if (line.length === 0) return null
  const acc = polylineCumulativeKm(line)
  const total = acc[acc.length - 1]!
  const target = Math.max(0, Math.min(total, km))
  for (let i = 1; i < line.length; i++) {
    if (acc[i]! >= target) {
      const seg = acc[i]! - acc[i - 1]!
      const t = seg > 0.000001 ? (target - acc[i - 1]!) / seg : 0
      return interpolate(line[i - 1]!, line[i]!, t)
    }
  }
  return line[line.length - 1]!
}

/** Позиция точки на полилинии: дистанция от начала линии до ближайшей
 *  проекции, км. null — линия пустая. */
export function positionAlongPolylineKm(p: LatLng, line: Poly): number | null {
  if (line.length === 0) return null
  const acc = polylineCumulativeKm(line)
  let bestKm: number | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (let i = 0; i + 1 < line.length; i++) {
    const c = closestOnSegment(line[i]!, line[i + 1]!, p)
    const d = haversineKm(p, c)
    if (d < bestDist) {
      bestDist = d
      const seg = acc[i + 1]! - acc[i]!
      const t = seg > 0.000001 ? haversineKm(line[i]!, c) / seg : 0
      bestKm = acc[i]! + t * seg
    }
  }
  return bestKm
}

/** Курс движения в точке полилинии на дистанции km (для симуляции телеметрии) */
export function headingAtKm(line: Poly, km: number): number {
  const acc = polylineCumulativeKm(line)
  for (let i = 1; i < line.length; i++) {
    if (acc[i]! >= km) return bearingDeg(line[i - 1]!, line[i]!)
  }
  return line.length >= 2 ? bearingDeg(line[line.length - 2]!, line[line.length - 1]!) : 0
}

/** Ближайший город из справочника к координате (радиус, км) — подпись
 *  контрольной точки на карте мониторинга */
export function nearestCityLabel(p: LatLng, withinKm = 25): string | null {
  let best: string | null = null
  let bestDist = withinKm
  for (const [name, c] of Object.entries(CITY_GEO)) {
    const d = haversineKm(p, c)
    if (d < bestDist) {
      bestDist = d
      best = name.replace(/^./, (ch) => ch.toUpperCase())
    }
  }
  return best
}
