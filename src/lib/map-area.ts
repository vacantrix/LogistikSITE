/**
 * Геометрия области на карте — без Leaflet (работает и на сервере, и в браузере):
 * круг (гаверсинус) и произвольный контур (трассировка луча).
 * Карта (zone-map-view) и рабочее место «АЭМЗ поток» (intake-flow-map) пользуются
 * одним модулем — рабочее место фильтрует маркеры точкой-в-области, карта рисует
 * рамку области и ловит клики рисования.
 */

/** Область на карте: круг или произвольный контур — фильтр «что отрисовывать» */
export type MapArea =
  | { kind: 'circle'; center: [number, number]; radiusM: number }
  | { kind: 'polygon'; points: [number, number][] }

/** гаверсинус — расстояние по прямой между двумя точками (метры) */
function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/** точка в многоугольнике — трассировка луча */
function pointInPolygon(lat: number, lng: number, pts: [number, number][]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i]
    const [yj, xj] = pts[j]
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/** Точка внутри области? (круг — гаверсинус, контур — трассировка луча).
 * Без области — точка всегда «внутри»: слой не ограничен. */
export function pointInArea(lat: number, lng: number, area: MapArea | null | undefined): boolean {
  if (!area) return true
  if (area.kind === 'circle') {
    return distanceM(lat, lng, area.center[0], area.center[1]) <= area.radiusM
  }
  return area.points.length >= 3 ? pointInPolygon(lat, lng, area.points) : true
}
