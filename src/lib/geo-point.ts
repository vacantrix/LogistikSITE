/**
 * Разрешение произвольного пункта (адрес/город из заявки, заказа, плана или
 * сделки ATI.SU) в координаты для мини-карточек-карт.
 *
 * Порядок как в «Карте заказов»: сначала справочник городов карты (зоны из 1С
 * и история погрузок), затем общий справочник точек платформы. Не разрешилось —
 * null: точка не показывается, карточка остаётся рабочей.
 */
import { cityPointOf, type CityPoint } from '@/lib/zone-map-data'
import { pointInfo } from '@/lib/points'

export interface GeoPoint {
  /** короткая подпись на карте («Краснодар») */
  label: string
  lat: number
  lng: number
}

export function resolveGeoPoint(point: string | null | undefined): GeoPoint | null {
  if (!point || !point.trim()) return null
  const city: CityPoint | null = cityPointOf(point)
  if (city) return { label: city.label, lat: city.lat, lng: city.lng }
  const info = pointInfo(point)
  if (info?.coords) {
    const [lat, lng] = info.coords.split(',').map(Number)
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { label: info.short, lat, lng }
  }
  return null
}
