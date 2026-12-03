'use client'

/**
 * «Заказы» — режим «Карта» (контур собственного транспорта).
 *
 * Устроено по принципу раздела «АЭМЗ поток»: слева — компактные карточки
 * заказов (клик — раскрывается, погрузка мигает на карте СИНИМ — «откуда
 * отправляем»), справа — карта с точками и дугами. Смысл режима — «что и куда
 * пойдёт»: погрузка на заводе (база АЭМЗ — зелёный значок) → выгрузка у
 * заказчика (бирюзовый кружок, размер — по числу заказов в город), дуга —
 * поток; сплошная — работа парка (запланирован/в рейсе), пунктир янтарный —
 * новые заказы, которым состав ещё не назначен (куда пойдёт — предполагается).
 * Подсветка выбранного заказа мягкая: базовая яркость 15% (см. globals.css).
 *
 * Точки и дуги агрегируются по городам: больше заказов — крупнее кружок и
 * толще дуга (та же шкала pinSize, что в «Карте заказов» и «АЭМЗ потоке»).
 * Пункт, не разрешившийся в координаты, в список «без координат» — честно,
 * как в мини-картах карточек.
 *
 * Совмещение с «Картой заказов»: гиперссылка «К полной карте» — раздел
 * «Карта заказов» (там же движение водителей и план); статусные табы
 * («Новые», «Запланирован»…) фильтруют и список, и карту — режимы делят
 * один набор заказов.
 *
 * Данные: тот же state контура (/api/state), карточка заказа открывается
 * тем же диалогом реестра (onOpenOrder) — режимы не расходятся.
 */
import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'
import { CalendarDays, ExternalLink, MapPin, Package, Route, Truck, Warehouse } from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { ORDER_STATUS_META, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { resolveGeoPoint } from '@/lib/geo-point'
import { BASE_CITY } from '@/lib/zone-map-data'
import type { StateResponse } from '@/lib/kontur/client-types'
import type { ZoneMarker, ZoneFlow } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const C_LOAD = '#2563eb' // погрузка (не завод) — синий
const C_BASE = '#059669' // база АЭМЗ — зелёный
const C_UNLOAD = '#0d9488' // выгрузка — бирюзовый
const C_WORK = '#059669' // дуга работы парка — зелёная сплошная
const C_NEW = '#d97706' // дуга «куда пойдёт» (новые) — янтарный пунктир

const plural = (n: number, f: [string, string, string]): string => {
  const abs = Math.abs(n) % 100
  const d = abs % 10
  if (abs > 10 && abs < 20) return f[2]
  if (d > 1 && d < 5) return f[1]
  if (d === 1) return f[0]
  return f[2]
}

/** точка на карте с координатами города (агрегат) */
interface CityAgg {
  key: string
  lat: number
  lng: number
  label: string
}

export function OrdersMapMode({
  state,
  orders,
  onOpenOrder,
  onNavigateMap,
}: {
  state: StateResponse
  /** заказы после табов-статусов/поиска/даты — те же, что в реестре */
  orders: StateResponse['orders']
  /** открыть карточку заказа — тот же диалог, что в реестре */
  onOpenOrder: (id: string) => void
  /** гиперссылка «К полной карте» — раздел «Карта заказов» */
  onNavigateMap: () => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])
  const selected = orders.find((o) => o.id === selectedId) ?? null

  /** привязка заказа: погрузка — координата города погрузки (для завода —
   *  база АЭМЗ: «погрузка всегда на заводе»), выгрузка — координата города */
  const geoOf = useMemo(() => {
    const loads = new Map<string, CityAgg | null>()
    const unloads = new Map<string, CityAgg | null>()
    for (const o of orders) {
      if (!loads.has(o.id)) {
        const g = o.loadPoint ? resolveGeoPoint(o.loadPoint) : null
        loads.set(o.id, g ? { key: `L${g.lat},${g.lng}`, lat: g.lat, lng: g.lng, label: g.label } : null)
      }
      if (!unloads.has(o.id)) {
        const g = resolveGeoPoint(o.unloadPoint)
        unloads.set(o.id, g ? { key: `U${g.lat},${g.lng}`, lat: g.lat, lng: g.lng, label: g.label } : null)
      }
    }
    return { loads, unloads }
  }, [orders])

  /** точки-агрегаты: погрузка (завод — база АЭМЗ) и выгрузка */
  const cities = useMemo(() => {
    const loadBy = new Map<string, { agg: CityAgg; n: number; samples: string[] }>()
    const unloadBy = new Map<string, { agg: CityAgg; n: number; samples: string[] }>()
    const miss: string[] = []
    for (const o of orders) {
      const l = geoOf.loads.get(o.id)
      if (l) {
        const cur = loadBy.get(l.key) ?? { agg: l, n: 0, samples: [] as string[] }
        cur.n += 1
        if (cur.samples.length < 8) cur.samples.push(o.number)
        loadBy.set(l.key, cur)
      } else if (o.loadPoint) miss.push(`погрузка: ${o.loadPoint}`)
      const u = geoOf.unloads.get(o.id)
      if (u) {
        const cur = unloadBy.get(u.key) ?? { agg: u, n: 0, samples: [] as string[] }
        cur.n += 1
        if (cur.samples.length < 8) cur.samples.push(o.number)
        unloadBy.set(u.key, cur)
      } else if (o.unloadPoint) miss.push(`выгрузка: ${o.unloadPoint}`)
    }
    return { loadBy, unloadBy, miss }
  }, [orders, geoOf])

  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    // погрузки: завод (база АЭМЗ) — зелёный значок «АЭ», прочие города — «П»
    for (const { agg, n, samples } of cities.loadBy.values()) {
      const isBase = agg.lat === BASE_CITY.lat && agg.lng === BASE_CITY.lng
      out.push({
        id: `load-${agg.key}`,
        lat: agg.lat,
        lng: agg.lng,
        label: agg.label,
        color: isBase ? C_BASE : C_LOAD,
        count: n,
        icon: isBase ? 'АЭ' : 'П',
        title: agg.label,
        subtitle: isBase
          ? `завод АЭМЗ — погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`
          : `погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
        rows: samples,
        note: isBase ? 'погрузка всегда на заводе — отсюда заказы уходят заказчикам' : undefined,
      })
    }
    // выгрузки: бирюзовый кружок, размер — по числу заказов
    for (const { agg, n, samples } of cities.unloadBy.values()) {
      out.push({
        id: `unload-${agg.key}`,
        lat: agg.lat,
        lng: agg.lng,
        label: agg.label,
        color: C_UNLOAD,
        count: n,
        title: agg.label,
        subtitle: `выгрузка у заказчика · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
        rows: samples,
      })
    }
    // мигающие точки выбранного заказа — как заявки в «АЭМЗ потоке».
    // Погрузка («откуда отправляем») — всегда СИНЯЯ, в том числе на заводе:
    // клик по карточке подсвечивает точку отправки синим, выгрузка — бирюзовая
    if (selected) {
      const l = geoOf.loads.get(selected.id)
      const u = geoOf.unloads.get(selected.id)
      if (l) {
        out.push({
          id: 'sel-load', lat: l.lat, lng: l.lng, label: l.label,
          color: C_LOAD, count: 1, blink: true,
          title: selected.loadPoint ?? l.label,
          subtitle: 'погрузка выбранного заказа',
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: 'синяя мигающая точка — «откуда отправляем»: погрузка этого заказа',
        })
      }
      if (u) {
        out.push({
          id: 'sel-unload', lat: u.lat, lng: u.lng, label: u.label,
          color: C_UNLOAD, count: 1, blink: true,
          title: selected.unloadPoint ?? u.label,
          subtitle: 'выгрузка выбранного заказа',
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: 'мигающая точка — выгрузка этого заказа',
        })
      }
    }
    return out
  }, [cities, geoOf, selected])

  /** дуги «что и куда пойдёт»: город погрузки → город выгрузки */
  const flows = useMemo<ZoneFlow[]>(() => {
    const by = new Map<string, { from: CityAgg; to: CityAgg; n: number; work: number; fresh: number }>()
    for (const o of orders) {
      const l = geoOf.loads.get(o.id)
      const u = geoOf.unloads.get(o.id)
      if (!l || !u || (l.lat === u.lat && l.lng === u.lng)) continue
      const k = `${l.key}→${u.key}`
      const cur = by.get(k) ?? { from: l, to: u, n: 0, work: 0, fresh: 0 }
      cur.n += 1
      const d = orderDisplayStatus(o, tripByOrder.get(o.id))
      if (d === 'new') cur.fresh += 1
      else cur.work += 1
      by.set(k, cur)
    }
    return [...by.values()].map((f, i) => ({
      id: `flow-${i}`,
      from: [f.from.lat, f.from.lng] as [number, number],
      to: [f.to.lat, f.to.lng] as [number, number],
      color: f.work > 0 ? C_WORK : C_NEW,
      count: f.n,
      dashed: f.work === 0,
      title: `${f.from.label} → ${f.to.label} · ${f.n} ${plural(f.n, ['заказ', 'заказа', 'заказов'])}` +
        (f.work === 0 ? ' (новые — состав не назначен)' : ''),
    }))
  }, [orders, geoOf, tripByOrder])

  const unresolvable = orders.filter((o) => !geoOf.loads.get(o.id) || !geoOf.unloads.get(o.id)).length

  return (
    <div className="space-y-3">
      <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
        {/* ——— слева: карточки заказов (клик — детали + мигание на карте) ——— */}
        <aside className="flex w-full shrink-0 flex-col gap-1.5 overflow-hidden xl:w-[330px]">
          <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
            <Truck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
            Заказы на карте · {orders.length}
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <MapPin className="h-3 w-3" aria-hidden />
              клик — точка на карте
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
            {orders.map((o) => {
              const d = orderDisplayStatus(o, tripByOrder.get(o.id))
              const meta = ORDER_STATUS_META[d]
              const expanded = selectedId === o.id
              const link = tripByOrder.get(o.id)
              return (
                <div
                  key={o.id}
                  className={`rounded-lg border bg-white p-2.5 transition-shadow ${expanded ? 'border-slate-300 shadow-md' : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'}`}
                >
                  <button
                    type="button"
                    className="w-full text-left"
                    onClick={() => setSelectedId(expanded ? null : o.id)}
                    aria-expanded={expanded}
                    title={expanded ? 'Свернуть карточку и снять точки с карты' : 'Показать точки заказа на карте'}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
                      <span className="font-mono text-xs font-bold text-slate-900">{o.number}</span>
                      <span className="truncate text-xs text-slate-500">{o.customer}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-slate-400">{meta.label}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-[11px] leading-snug text-slate-600">
                      <Warehouse className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                      <span className="truncate" title={o.loadPoint ?? '—'}>{o.loadPoint ?? 'погрузка не указана'}</span>
                      <span className="shrink-0 text-slate-400">→</span>
                      <MapPin className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                      <span className="truncate" title={o.unloadPoint ?? '—'}>{o.unloadPoint ?? 'выгрузка не указана'}</span>
                    </div>
                  </button>
                  {expanded && (
                    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                      {o.product && (
                        <div className="flex items-center gap-1.5"><Package className="h-3 w-3 shrink-0 text-slate-400" aria-hidden /><span className="truncate" title={o.product}>{o.product}</span></div>
                      )}
                      <div className="flex items-center gap-1.5"><CalendarDays className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />погрузка: {o.loadDatePlan ? new Date(o.loadDatePlan).toLocaleDateString('ru-RU') : '—'}</div>
                      {link && (
                        <div className="flex items-center gap-1.5"><Route className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />рейс: {link.trip.driver?.fullName ?? '—'} · {link.trip.vehicle?.plate ?? '—'} · {TRIP_STATUS_LABELS[link.trip.status as keyof typeof TRIP_STATUS_LABELS] ?? link.trip.status}</div>
                      )}
                      {!link && <div className="italic text-slate-400">состав не назначен — заказ «куда пойдёт» пунктиром на карте</div>}
                      <Button size="sm" className="mt-1 h-7 w-full text-[11px]" onClick={() => onOpenOrder(o.id)}>
                        Открыть карточку заказа
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
            {orders.length === 0 && (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-6 text-center text-xs text-slate-400">
                Заказов по выбранным фильтрам нет — сбросьте таб-статус или поиск
              </div>
            )}
          </div>
        </aside>

        {/* ——— справа: карта — точки и дуги «что и куда пойдёт» ——— */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white">
            <ZoneMapView markers={markers} flows={flows} minZoom={4} cluster />
          </div>
          {/* легенда + счётчики + совмещение с «Картой заказов» */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_BASE }} aria-hidden />погрузка — завод АЭМЗ</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />выгрузка — размер по числу заказов</span>
            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded" style={{ background: C_WORK }} aria-hidden />работа парка</span>
            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded border-b border-dashed" style={{ borderColor: C_NEW }} aria-hidden />новые — куда пойдёт</span>
            <span className="inline-flex items-center gap-1" title="Клик по карточке слева — точка погрузки мигает синим, выгрузка — бирюзовым; подсветка мягкая, 15% яркости">
              <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_LOAD }} aria-hidden />выбранный заказ — мигает синим
            </span>
            <span className="ml-auto flex items-center gap-2">
              {unresolvable > 0 && (
                <span className="text-slate-400" title={cities.miss.join('; ')}>без координат: {unresolvable}</span>
              )}
              <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={onNavigateMap} title="Раздел «Карта заказов»: полная операционная картина — потоки, движение водителей, план">
                <ExternalLink className="mr-1 h-3 w-3" />К полной карте заказов
              </Button>
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
