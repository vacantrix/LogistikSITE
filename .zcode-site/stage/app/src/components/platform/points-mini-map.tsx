'use client'

/**
 * Мини-карта с точками — для карточек и диалогов контура собственного
 * транспорта: «там, где логически должна быть карта, открывается карта
 * с точками».
 *
 * Точки (погрузка, выгрузка, возврат на АЭМЗ, пункт из плана) + дуги-потоки
 * между ними. Реализация — тот же вид карты, что «Карта заказов»
 * (Leaflet + прокси-тайлы OSM, подключение next/dynamic без SSR), только
 * компактный: фиксированная высота, вид подгоняется по точкам, попап точки —
 * его собственная подпись и строки.
 *
 * Точка без координат (адрес не разрешился в справочнике) на карту не попадает —
 * карточка остаётся рабочей, снизу подпись честно предупреждает.
 */
import dynamic from 'next/dynamic'
import { useMemo } from 'react'
import { MapPin } from 'lucide-react'
import type { ZoneFlow, ZoneMarker } from '@/components/platform/zone-map-view'

/** Мини-карта работает только в браузере — Leaflet в SSR не живёт */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-xs text-slate-400">Загружаем карту…</div>,
})

export interface MiniPoint {
  id: string
  lat: number
  lng: number
  /** подпись на карте (город) */
  label: string
  /** цвет кружка */
  color: string
  /** буквы в кружке (например «П» — погрузка, «В» — выгрузка, «АЭ» — база) */
  icon?: string
  /** заголовок попапа точки (по умолчанию — подпись) */
  title?: string
  /** подпись под заголовком попапа */
  subtitle?: string
  /** строки попапа (маршрут, даты, груз…) */
  rows?: string[]
}

export interface MiniFlowSpec {
  id: string
  fromId: string
  toId: string
  color: string
  /** число «рейсов» дуги — толщина */
  count?: number
  /** пунктир — потенциальное перемещение (не работа парка) */
  dashed?: boolean
  title?: string
}

/**
 * Мини-карта: точки + дуги. Ничего не показывается (нет ни одной точки с
 * координатами) — аккуратная заглушка со списком неразрешённых адресов,
 * чтобы «было и красиво и понятно».
 */
export function PointsMiniMap({
  points,
  flows = [],
  height = 300,
  missing = [],
}: {
  points: MiniPoint[]
  flows?: MiniFlowSpec[]
  /** высота блока карты, px; 'fill' — занять высоту контейнера (диалоги «по экрану») */
  height?: number | 'fill'
  /** пункты, не разрешившиеся в координаты — показываются подписью под картой */
  missing?: string[]
}) {
  const markers = useMemo<ZoneMarker[]>(
    () =>
      points.map((p) => ({
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        label: p.label,
        color: p.color,
        count: 1,
        icon: p.icon,
        title: p.title ?? p.label,
        subtitle: p.subtitle,
        rows: p.rows,
      })),
    [points],
  )

  const zoneFlows = useMemo<ZoneFlow[]>(() => {
    const byId = new Map(points.map((p) => [p.id, p]))
    const out: ZoneFlow[] = []
    for (const f of flows) {
      const from = byId.get(f.fromId)
      const to = byId.get(f.toId)
      if (!from || !to || (from.lat === to.lat && from.lng === to.lng)) continue
      out.push({
        id: f.id,
        from: [from.lat, from.lng],
        to: [to.lat, to.lng],
        color: f.color,
        count: f.count ?? 1,
        dashed: f.dashed,
        title: f.title ?? `${from.label} → ${to.label}`,
      })
    }
    return out
  }, [points, flows])

  if (points.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-3 text-xs text-slate-400">
        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {missing.length > 0
          ? <>Пункты без координат в справочнике: {missing.join(', ')} — на карте не показаны</>
          : 'Точек на карте нет — координаты пунктов неизвестны'}
      </div>
    )
  }

  if (height === 'fill') {
    return (
      <div className="flex h-full min-h-0 flex-col gap-1.5">
        <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white">
          <ZoneMapView markers={markers} flows={zoneFlows} minZoom={4} />
        </div>
        {missing.length > 0 && (
          <p className="shrink-0 text-[11px] leading-snug text-slate-400">
            Без координат на карте: {missing.join(', ')}
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-1.5">
      <div
        className="overflow-hidden rounded-lg border border-slate-200 bg-white"
        style={{ height }}
      >
        <ZoneMapView markers={markers} flows={zoneFlows} minZoom={4} />
      </div>
      {missing.length > 0 && (
        <p className="text-[11px] leading-snug text-slate-400">
          Без координат на карте: {missing.join(', ')}
        </p>
      )}
    </div>
  )
}
