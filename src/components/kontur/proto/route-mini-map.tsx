'use client'

/**
 * МИНИ-КАРТА МАРШРУТА ОДНОЙ сущности (директива «при открытии карточки
 * высвечивался рейс с карты — только именно этот — в небольшом маленьком
 * размере»): точки погрузки «П» и выгрузки «В» + дуга со стрелкой между
 * ними — тот же вид, что на большой карте «Распределения и поиска обратных рейсов», только
 * компактный и БЕЗ остальных слоёв: ровно этот рейс.
 *
 * Используется в карточках:
 *  — «Биржа» (развернутая карточка заявки): маршрут сделки от погрузки к
 *    выгрузке цветом стадии (взятая с площадки — изумруд, обычная — фиолет);
 *  — плавающая карточка на «Карте»: маршрут открытой сущности.
 *
 * Города решаются локальным справочником платформы + словарём ATI.SU
 * (вся страна — Тахтамукай, Домодедово…): запрос один на вкладку (кэш
 * модуля useAtiCities). Город без координат честно уходит подписью
 * «без координат» под картой.
 */
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'

/** готовая пара (точки + дуга) маршрута from → to в цвете сущности */
export function SuRouteMiniMap({
  from,
  to,
  color,
  height = 110,
  /** чем занята точка Б (подпись в попапе выгрузки) */
  toTitle,
}: {
  from: string | null | undefined
  to: string | null | undefined
  /** цвет дуги и точек — цвет сущности на большой карте (violet / изумруд) */
  color: string
  /** высота карты: px | 'fill' — занять высоту контейнера (квадратная карта
   *  в карточке: обёртка aspect-square + height='fill') */
  height?: number | 'fill'
  toTitle?: string
}) {
  const atiCities = useAtiCities()
  const fromGeo = resolvePointWithAti(from, atiCities)
  const toGeo = resolvePointWithAti(to, atiCities)

  const points: MiniPoint[] = []
  const missing: string[] = []
  if (fromGeo) {
    points.push({
      id: 'rm-from', lat: fromGeo.lat, lng: fromGeo.lng, label: fromGeo.label,
      color, icon: 'П', title: fromGeo.label, subtitle: 'погрузка',
      rows: [`погрузка: ${from ?? fromGeo.label}`],
    })
  } else if (from) {
    missing.push(from)
  }
  if (toGeo) {
    points.push({
      id: 'rm-to', lat: toGeo.lat, lng: toGeo.lng, label: toGeo.label,
      color, icon: 'В', title: toGeo.label, subtitle: 'выгрузка',
      rows: [toTitle ?? `выгрузка: ${to ?? toGeo.label}`],
    })
  } else if (to) {
    missing.push(to)
  }

  return (
    <PointsMiniMap
      points={points}
      flows={points.length === 2 ? [{
        id: 'rm-arc', fromId: 'rm-from', toId: 'rm-to', color, count: 1,
        title: `${from} → ${to}`,
      }] : []}
      height={height}
      missing={missing}
    />
  )
}
