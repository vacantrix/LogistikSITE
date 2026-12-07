'use client'

/**
 * «Распределение и поиск» — вид «Карта» (контур собственного транспорта).
 *
 * Изначальный экран объединённого раздела: слева — карточки заказов АЭМЗ
 * (клик — раскрывается, точки мигают: погрузка СИНИМ, выгрузка бирюзовым),
 * справа — карта ТОЛЬКО С ТОЧКАМИ и СЛОЯМИ, как «АЭМЗ поток»:
 *
 *  — заказы АЭМЗ и ATI.SU — ВКЛЮЧЕНЫ СРАЗУ: вся работа биржи и завода
 *    видна без переключений (пользователь просил систему «как АЭМЗ поток»:
 *    точки-фильтры включают/выключают слои, но не обязательно включать):
 *    заказы — погрузка на заводе (зелёный значок «АЭ») и выгрузка у
 *    заказчиков (бирюзовый кружок, размер — по числу заказов в город);
 *    ATI.SU — заявки биржи точками погрузки/выгрузки, «от людей» и «по API»
 *    два цвета (sky/violet), в одном городе кружок делится пополам;
 *  — составы парка (выключен по умолчанию): В РЕЙСЕ — янтарные кружки у
 *    точки выгрузки текущего плеча, СВОБОДНЫЕ — изумрудный кружок на базе;
 *
 *  — КЛИК ПО ТОЧКЕ ATI.SU — краткая карточка ФИРМЫ-грузовладельца в попапе:
 *    GET /api/atisu/firm?atiId → официальный метод биржи GET /v1.0/firms/
 *    summary/{atiId} (ИНН, город, рейтинг-звёзды, «Светофор», рекомендации
 *    и претензии) — догружается в открытый попап точки; без токена —
 *    детерминированный демо-снимок (source: stub) с теми же полями.
 *
 * Инструменты — по аналогии с «АЭМЗ потоком»: значки-переключатели слоёв
 * (подсказки — наведением, с счётчиками), обводка области (круг/контур),
 * ползунок яркости слоёв и легенда-попап. Карта — рамка России, соседние
 * маркеры на далёких зумах кластеризуются.
 *
 * Назначение водителя с тягачом и прицепом, который поедет на точку заказа, —
 * прямо из карточки слева («Назначить состав») или полной карточкой заказа
 * (onOpenOrder) — диалог реестра с умным подбором: кандидаты помечены ярло
 * «в рейсе»/«свободен».
 */
import dynamic from 'next/dynamic'
import { useCallback, useMemo, useRef, useState } from 'react'
import {
  CalendarDays, Circle, Gavel, Info, Lasso, MapPin, Package, Route, Sun, SunDim, Truck, Warehouse, X,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Slider } from '@/components/ui/slider'
import { ORDER_STATUS_META, STATUS_LABELS, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { resolveGeoPoint } from '@/lib/geo-point'
import { withBasePath } from '@/lib/kontur/base-path'
import { BASE_CITY } from '@/lib/zone-map-data'
import { pinSize } from '@/lib/pin-scale'
import { pointInArea } from '@/lib/map-area'
import { RF_BOUNDS, RF_MIN_ZOOM, inRf } from '@/lib/rf-bounds'
import type { Order, StateResponse } from '@/lib/kontur/client-types'
import type { AtiFirmSummary } from '@/lib/kontur/atisu/types'
import type { MapArea, ZoneMarker } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const C_LOAD = '#2563eb' // погрузка (не завод) — синий
const C_BASE = '#059669' // база АЭМЗ — зелёный
const C_UNLOAD = '#0d9488' // выгрузка — бирюзовый
const C_ATI_HUMAN = '#0ea5e9' // заявка ATI.SU «от людей» — sky (как в разделе ATI.SU)
const C_ATI_API = '#8b5cf6' // заявка ATI.SU «по API» (с площадки) — violet
const C_TRIP = '#f59e0b' // состав в рейсе — янтарь: занятость видна ярко
const C_FREE = '#10b981' // свободный состав на базе — изумрудный (светлее базы)

const plural = (n: number, f: [string, string, string]): string => {
  const abs = Math.abs(n) % 100
  const d = abs % 10
  if (abs > 10 && abs < 20) return f[2]
  if (d > 1 && d < 5) return f[1]
  if (d === 1) return f[0]
  return f[2]
}

/** Заявка биржи «от людей»? (встречное/вебхук/вручную/демо; board — по API) */
const isHumanSource = (source?: string | null): boolean => source !== 'board'

/** Слои карты — «выбрать, что отображается»: значки с точками цветов */
type LayerKey = 'aemz' | 'atisu' | 'fleet'
const LAYER_COLOR: Record<LayerKey, string> = { aemz: C_UNLOAD, atisu: C_ATI_API, fleet: C_TRIP }
const LAYER_LABEL: Record<LayerKey, string> = {
  aemz: 'заказы АЭМЗ',
  atisu: 'заявки ATI.SU',
  fleet: 'составы парка',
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
  onPlan,
}: {
  state: StateResponse
  /** заказы после табов-статусов/поиска/даты — те же, что в реестре */
  orders: StateResponse['orders']
  /** открыть карточку заказа — тот же диалог, что в реестре */
  onOpenOrder: (id: string) => void
  /** назначить водителя с тягачом и прицепом на точку заказа — диалог реестра */
  onPlan: (o: Order) => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // что показывать на карте: заказы АЭМЗ и биржа ATI.SU — ВКЛЮЧЕНЫ СРАЗУ
  // (вся работа видна без переключений), составы парка — по желанию
  const [show, setShow] = useState<Record<LayerKey, boolean>>({ aemz: true, atisu: true, fleet: false })
  // инструменты карты (как «АЭМЗ поток»): обводка области и яркость слоёв
  const [drawMode, setDrawMode] = useState<'circle' | 'polygon' | null>(null)
  const [area, setArea] = useState<MapArea | null>(null)
  const [layerDim, setLayerDim] = useState(1)
  const [legendOpen, setLegendOpen] = useState(false)
  // карточка фирмы ATI.SU — догружается кликом по точке биржи в открытый
  // попап (кэш в состоянии; фирма на карте одна — точки города суммируют
  // сделки разных грузовладельцев, показываем первую + счётчик сделок)
  const [firmCard, setFirmCard] = useState<{ markerId: string; firm: AtiFirmSummary; source: 'live' | 'stub' } | null>(null)
  const firmReqId = useRef<string | null>(null)

  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])

  // заказы АЭМЗ — карточки слева и слой точек по умолчанию (ATI-заказы приходят
  // через слой биржи: их сделки остаются в state.deals)
  const aemzOrders = useMemo(() => orders.filter((o) => o.source !== 'api'), [orders])
  const selected = aemzOrders.find((o) => o.id === selectedId) ?? null

  /** привязка заказа: погрузка — координата города погрузки (для завода —
   *  база АЭМЗ: «погрузка всегда на заводе»), выгрузка — координата города */
  const geoOf = useMemo(() => {
    const loads = new Map<string, CityAgg | null>()
    const unloads = new Map<string, CityAgg | null>()
    for (const o of aemzOrders) {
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
  }, [aemzOrders])

  /** точки-агрегаты заказов АЭМЗ: погрузка (завод — база АЭМЗ) и выгрузка */
  const cities = useMemo(() => {
    const loadBy = new Map<string, { agg: CityAgg; n: number; samples: string[] }>()
    const unloadBy = new Map<string, { agg: CityAgg; n: number; samples: string[] }>()
    const miss: string[] = []
    for (const o of aemzOrders) {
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
  }, [aemzOrders, geoOf])

  /** ——— слой ATI.SU: активные сделки биржи точками погрузки/выгрузки ———
   *  (тот же агрегат, что в разделе ATI.SU: города → роли, в роли два рода —
   *  «от людей» и «по API», в смешанном городе кружок делится пополам).
   *  В попапе точки — заявки города и ГРУЗОВЛАДЕЛЕЦ: клик догружает карточку
   *  фирмы (GET /api/atisu/firm → ИНН, рейтинг-звёзды, «Светофор») */
  const atiAgg = useMemo(() => {
    type RoleAgg = {
      human: { n: number; samples: string[] }
      api: { n: number; samples: string[] }
      firms: string[] // имена грузовладельцев города (для попапа и демо-подсказки)
      dealAtiIds: number[] // коды АТИ грузов (клик — карточка фирмы грузовладельца)
    }
    const byCity = new Map<string, { lat: number; lng: number; label: string; from: RoleAgg | null; to: RoleAgg | null }>()
    const noGeo = new Set<string>()
    const outOfRf = new Set<string>()
    const geoOf = (point: string) => {
      const g = resolveGeoPoint(point)
      if (!g) { noGeo.add(point); return null }
      if (!inRf(g.lat, g.lng)) { outOfRf.add(g.label); return null }
      return g
    }
    const add = (role: 'from' | 'to', deal: { point: string; kind: 'human' | 'api'; sample: string; firm: string; atiId: number | null }) => {
      const g = geoOf(deal.point)
      if (!g) return
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, from: null as RoleAgg | null, to: null as RoleAgg | null }
      const agg = cur[role] ?? { human: { n: 0, samples: [] as string[] }, api: { n: 0, samples: [] as string[] }, firms: [] as string[], dealAtiIds: [] as number[] }
      agg[deal.kind].n += 1
      if (agg[deal.kind].samples.length < 6) agg[deal.kind].samples.push(deal.sample)
      if (!agg.firms.includes(deal.firm) && agg.firms.length < 6) agg.firms.push(deal.firm)
      if (deal.atiId != null && !agg.dealAtiIds.includes(deal.atiId)) agg.dealAtiIds.push(deal.atiId)
      cur[role] = agg
      byCity.set(g.label, cur)
    }
    for (const d of state.deals) {
      if (d.status === 'cancelled') continue // отмена — история, слой не загромождает
      const kind: 'human' | 'api' = isHumanSource(d.source) ? 'human' : 'api'
      const shortId = d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)
      const sample = `${shortId} · ${kind === 'human' ? 'от людей' : 'по API'} · ${d.cargo}`
      // фирма сделки — для попапа и подсказки демо-карточке (atiId груза ≠ код
      // фирмы; в демо-снимке имя грузовладельца подставится с карты)
      const rec = {
        point: String(d.from),
        kind,
        sample,
        firm: String(d.carrierFirm || 'грузовладелец не указан'),
        atiId: d.atiId != null ? Number(d.atiId) : null,
      }
      add('from', rec)
      add('to', { ...rec, point: String(d.to) })
    }
    return { byCity, noGeo: noGeo.size, outOfRf: outOfRf.size, total: state.deals.filter((d) => d.status !== 'cancelled').length }
  }, [state.deals])

  /** ——— слой «Составы парка»: в рейсе (текущее плечо → точка выгрузки) и
   *  свободные (на базе) — занятость парка видна ярко до назначения ——— */
  const fleet = useMemo(() => {
    const activeTrips = state.trips.filter((t) => t.status === 'active')
    // текущее плечо рейса: первое незавершённое (иначе — последнее): его
    // выгрузка и есть «куда сейчас едет состав»
    const destOf = (t: StateResponse['trips'][number]): string | null => {
      const legs = [...t.legs].sort((a, b) => a.seq - b.seq)
      if (legs.length === 0) return null
      const cur = legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? legs[legs.length - 1]
      return cur.unloadPoint ?? cur.loadPoint ?? null
    }
    const byCity = new Map<string, { lat: number; lng: number; label: string; trips: StateResponse['trips'] }>()
    const noGeo: string[] = []
    for (const t of activeTrips) {
      const dest = destOf(t)
      if (!dest) continue
      const g = resolveGeoPoint(dest)
      if (!g) { noGeo.push(dest); continue }
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, trips: [] as StateResponse['trips'] }
      cur.trips.push(t)
      byCity.set(g.label, cur)
    }
    // свободные составы: активные водители без активного рейса — на базе
    const freeDrivers = state.drivers.filter(
      (d) => d.status === 'active' && !activeTrips.some((t) => t.driverId === d.id),
    )
    return { activeTrips, freeDrivers, byCity, noGeo }
  }, [state.trips, state.drivers])

  /** маркеры слоёв: точки агрегируются по городам, кружки одного города
   *  раскладываются в ряд по своим размерам (крупный не наезжает на соседа) */
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    const inArea = (lat: number, lng: number): boolean => !area || pointInArea(lat, lng, area)
    const ROW_GAP = 6

    // — заказы АЭМЗ: погрузка (завод — база) и выгрузка —
    if (show.aemz) {
      for (const { agg, n, samples } of cities.loadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const isBase = agg.lat === BASE_CITY.lat && agg.lng === BASE_CITY.lng
        out.push({
          id: `load-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: isBase ? C_BASE : C_LOAD,
          count: n,
          icon: isBase ? 'АЭ' : 'П',
          dim: true,
          title: agg.label,
          subtitle: isBase
            ? `завод АЭМЗ — погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`
            : `погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
          rows: samples,
          note: isBase ? 'погрузка всегда на заводе — отсюда заказы уходят заказчикам' : undefined,
        })
      }
      for (const { agg, n, samples } of cities.unloadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        out.push({
          id: `unload-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_UNLOAD,
          count: n,
          dim: true,
          title: agg.label,
          subtitle: `выгрузка у заказчика · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
          rows: samples,
        })
      }
    }

    // — ATI.SU: заявки биржи — города с ролями погрузки/выгрузки; «от людей»
    // и «по API» в одном городе делят кружок пополам с числами каждого рода.
    // payload точки — код АТИ сделки и грузовладелец: клик по точке догружает
    // карточку фирмы в попап (GET /api/atisu/firm → GET /v1.0/firms/summary)
    if (show.atisu) {
      for (const [label, agg] of atiAgg.byCity.entries()) {
        const roles: ('from' | 'to')[] = (['from', 'to'] as const).filter((r) => agg[r])
        const sizes = roles.map((r) => pinSize(agg[r]!.human.n + agg[r]!.api.n))
        let cursor = -(sizes.reduce((s, v) => s + v, 0) + ROW_GAP * Math.max(roles.length - 1, 0)) / 2
        roles.forEach((role, i) => {
          const a = agg[role]!
          const total = a.human.n + a.api.n
          const mixed = a.human.n > 0 && a.api.n > 0
          const size = sizes[i]
          const dx = Math.round(cursor + size / 2)
          cursor += size + ROW_GAP
          if (!inArea(agg.lat, agg.lng)) return
          // код АТИ первой сделки точки + имя грузовладельца для демо-подсказки
          const dealAtiId = a.dealAtiIds[0] ?? null
          const firmName = a.firms[0] ?? ''
          const payload = dealAtiId != null
            ? JSON.stringify({ atiId: dealAtiId, firm: firmName, city: label })
            : undefined
          out.push({
            id: `ati-${role}-${label}`,
            lat: agg.lat, lng: agg.lng, label: agg.label,
            color: a.human.n >= a.api.n ? C_ATI_HUMAN : C_ATI_API,
            count: total,
            dx,
            halves: mixed ? [{ color: C_ATI_HUMAN, count: a.human.n }, { color: C_ATI_API, count: a.api.n }] : undefined,
            dim: true,
            payload,
            title: agg.label,
            subtitle: mixed
              ? `${role === 'from' ? 'погрузка' : 'выгрузка'} ATI.SU · от людей ${a.human.n} · по API ${a.api.n}`
              : `${role === 'from' ? 'погрузка' : 'выгрузка'} ATI.SU · ${total} ${plural(total, ['заявка', 'заявки', 'заявок'])} · ${a.human.n > 0 ? 'от людей' : 'по API'}`,
            rows: [...a.human.samples, ...a.api.samples].slice(0, 8),
            note: mixed ? 'кружок разделён: левая половина — заявки от людей, правая — по API' : undefined,
          })
        })
      }
    }

    // — составы парка: В РЕЙСЕ — янтарные у точки выгрузки текущего плеча;
    // СВОБОДНЫЕ — изумрудный кружок на базе (кандидаты «Назначить состав») —
    if (show.fleet) {
      for (const [label, agg] of fleet.byCity.entries()) {
        if (!inArea(agg.lat, agg.lng)) continue
        out.push({
          id: `trip-${label}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_TRIP,
          count: agg.trips.length,
          dim: true,
          title: agg.label,
          subtitle: `в рейсе · ${agg.trips.length} ${plural(agg.trips.length, ['состав', 'состава', 'составов'])} едет в город`,
          rows: agg.trips.slice(0, 8).map((t) =>
            `${t.driver?.fullName ?? '—'} · ${t.vehicle?.plate ?? '—'}${t.trailer ? ` · ${t.trailer.plate}` : ''}`,
          ),
          note: 'янтарная точка — выгрузка текущего плеча: куда состав едет сейчас',
        })
      }
      if (fleet.freeDrivers.length > 0 && inArea(BASE_CITY.lat, BASE_CITY.lng)) {
        out.push({
          id: 'fleet-free',
          lat: BASE_CITY.lat, lng: BASE_CITY.lng, label: BASE_CITY.label,
          color: C_FREE,
          count: fleet.freeDrivers.length,
          icon: 'Ф',
          dim: true,
          title: `${BASE_CITY.label} — свободные составы`,
          subtitle: `на базе · ${fleet.freeDrivers.length} ${plural(fleet.freeDrivers.length, ['состав', 'состава', 'составов'])}`,
          rows: fleet.freeDrivers.slice(0, 8).map((d) => d.fullName),
          note: 'свободные составы — кандидаты «Назначить состав» в карточках заказов',
        })
      }
    }

    // мигающие точки выбранного заказа: погрузка («откуда отправляем») —
    // всегда СИНЯЯ, выгрузка — бирюзовая (яркость не приглушается ползунком)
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
          note: 'мигающая точка — выгрузка этого заказа: состав поедет сюда',
        })
      }
    }
    return out
  }, [show.aemz, show.atisu, show.fleet, selected, cities, atiAgg, fleet, area, geoOf])

  // область готова (или снята Esc'ом): сохраняем и гасим инструмент рисования
  const handleArea = useCallback((a: MapArea | null) => {
    setArea(a)
    setDrawMode(null)
  }, [])

  // ——— клик по точке ATI.SU: карточка фирмы-грузовладельца ———
  // payload = {atiId, firm, city}: GET /api/atisu/firm догружает официальную
  // карточку биржи (GET /v1.0/firms/summary/{atiId}: ИНН, город, рейтинг-звёзды,
  // «Светофор», рекомендации). Ответ рисуется плашкой поверх карты — рядом
  // с точкой, не закрывая её (Leaflet-папап уже открыт — там заявки города).
  const handleMarkerClick = useCallback((id: string, payload?: string) => {
    if (!payload) return
    let data: { atiId?: number; firm?: string; city?: string }
    try { data = JSON.parse(payload) } catch { return }
    if (!data.atiId) return
    // повторный клик по той же точке — карточка уже висит: свернуть
    if (firmCard?.markerId === id) { setFirmCard(null); return }
    const reqId = `${id}#${Date.now()}`
    firmReqId.current = reqId
    setFirmCard(null)
    fetch(withBasePath(`/kontur/api/atisu/firm?atiId=${data.atiId}${data.firm ? `&firm=${encodeURIComponent(data.firm)}` : ''}${data.city ? `&city=${encodeURIComponent(data.city)}` : ''}`))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((res: { firm: AtiFirmSummary | null; source: 'live' | 'stub' }) => {
        if (firmReqId.current !== reqId) return // пришёл позднее другого клика
        if (res.firm) setFirmCard({ markerId: id, firm: res.firm, source: res.source })
      })
      .catch(() => {/* сеть недоступна — карточка просто не откроется */ })
  }, [firmCard])

  // цвет «Светофора» фирмы — для чипа карточки
  const tfTone = (tf?: string): { label: string; cls: string } => {
    switch (tf) {
      case 'Green': return { label: 'зелёный', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' }
      case 'Yellow': return { label: 'жёлтый', cls: 'bg-amber-100 text-amber-700 border-amber-200' }
      case 'Red': return { label: 'красный', cls: 'bg-red-100 text-red-700 border-red-200' }
      default: return { label: 'нет данных', cls: 'bg-slate-100 text-slate-500 border-slate-200' }
    }
  }

  const unresolvable = aemzOrders.filter((o) => !geoOf.loads.get(o.id) || !geoOf.unloads.get(o.id)).length

  const toggle = (key: LayerKey) => setShow((s) => ({ ...s, [key]: !s[key] }))

  // подсказки значков слоёв — с счётчиками (наведение, как «АЭМЗ поток»)
  const layerTitle = (key: LayerKey): string => {
    const on = show[key]
    if (key === 'aemz') {
      return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.aemz} · ${aemzOrders.length} ${plural(aemzOrders.length, ['заказ', 'заказа', 'заказов'])} — погрузка (завод) и выгрузка у заказчиков`
    }
    if (key === 'atisu') {
      return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.atisu} · ${atiAgg.total} ${plural(atiAgg.total, ['заявка', 'заявки', 'заявок'])} — точки погрузки и выгрузки сделок биржи (от людей / по API)`
    }
    return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.fleet} · ${fleet.activeTrips.length} ${plural(fleet.activeTrips.length, ['в рейсе', 'в рейсе', 'в рейсе'])} · ${fleet.freeDrivers.length} ${plural(fleet.freeDrivers.length, ['свободен', 'свободно', 'свободно'])} — занятость парка до назначения состава`
  }

  // счётчик точек на карте (после области)
  const pointCount = markers.filter((m) => !m.blink).length

  return (
    <div className="space-y-3">
      <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
        {/* ——— слева: карточки заказов АЭМЗ (клик — детали + мигание на карте) ——— */}
        <aside className="flex w-full shrink-0 flex-col gap-1.5 overflow-hidden xl:w-[330px]">
          <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
            <Truck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
            Заказы АЭМЗ · {aemzOrders.length}
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <MapPin className="h-3 w-3" aria-hidden />
              клик — точки на карте
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
            {aemzOrders.map((o) => {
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
                      {!link && <div className="italic text-slate-400">состав не назначен — точки выгрузки ждут водителя с тягачом</div>}
                      {d === 'new' && (
                        <Button
                          size="sm"
                          className="h-7 w-full text-[11px]"
                          onClick={() => onPlan(o)}
                          title="Назначить водителя с тягачом и прицепом, который поедет на точку заказа: свободные составы — зелёная точка, в рейсе — янтарная"
                        >
                          <Truck className="h-3 w-3" aria-hidden />Назначить состав на точку
                        </Button>
                      )}
                      <Button size="sm" variant="outline" className="h-7 w-full text-[11px]" onClick={() => onOpenOrder(o.id)}>
                        Открыть карточку заказа
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
            {aemzOrders.length === 0 && (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-6 text-center text-xs text-slate-400">
                Заказов АЭМЗ по выбранным фильтрам нет — сбросьте таб-статус или поиск
              </div>
            )}
          </div>
        </aside>

        {/* ——— центр: панель инструментов над картой + карта ——— */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {/* панель управления слоями и инструментами: только значки и данные —
              подсказки в title (наведением), как у карты «АЭМЗ поток» */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
            {/* слои: что отображается на карте */}
            <div className="flex items-center gap-1" role="group" aria-label="Слои карты">
              {(Object.keys(LAYER_LABEL) as LayerKey[]).map((key) => {
                const on = show[key]
                return (
                  <Button
                    key={key}
                    variant="ghost" size="sm"
                    className={`h-6 w-6 p-0 ${on ? '' : 'opacity-40'}`}
                    onClick={() => toggle(key)}
                    aria-pressed={on}
                    aria-label={`${on ? 'Скрыть' : 'Показать'} слой: ${LAYER_LABEL[key]}`}
                    title={layerTitle(key)}
                  >
                    <span className="mx-auto h-2.5 w-2.5 rounded-full" style={{ background: LAYER_COLOR[key] }} aria-hidden />
                  </Button>
                )
              })}
            </div>

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* область на карте */}
            <div className="flex items-center gap-1" role="group" aria-label="Область на карте">
              <Button
                variant={drawMode === 'circle' ? 'default' : 'ghost'} size="sm"
                className="h-6 w-6 p-0"
                onClick={() => { setDrawMode((m) => (m === 'circle' ? null : 'circle')) }}
                aria-pressed={drawMode === 'circle'}
                aria-label="Обвести область кругом"
                title="Круг: клик — центр, клик — радиус"
              >
                <Circle className="h-3.5 w-3.5" aria-hidden />
              </Button>
              <Button
                variant={drawMode === 'polygon' ? 'default' : 'ghost'} size="sm"
                className="h-6 w-6 p-0"
                onClick={() => { setDrawMode((m) => (m === 'polygon' ? null : 'polygon')) }}
                aria-pressed={drawMode === 'polygon'}
                aria-label="Обвести область контуром"
                title="Контур: клики — вершины, двойной клик — замкнуть"
              >
                <Lasso className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* яркость слоёв (мигающие точки выбранного заказа — всегда полные) */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Яркость слоёв">
              <SunDim className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
              <Slider
                className="w-24"
                value={[Math.round(layerDim * 100)]}
                min={15}
                max={100}
                step={5}
                onValueChange={(v) => setLayerDim(v[0] / 100)}
                aria-label="Яркость слоёв"
              />
              <span className="w-8 text-right font-mono text-[11px] text-slate-500">{Math.round(layerDim * 100)}%</span>
              {layerDim < 1 && (
                <Button
                  variant="ghost" size="sm"
                  className="h-6 w-6 p-0"
                  onClick={() => setLayerDim(1)}
                  title="Полная яркость"
                  aria-label="Полная яркость"
                >
                  <Sun className="h-3.5 w-3.5" aria-hidden />
                </Button>
              )}
            </div>

            {/* счётчик и легенда */}
            <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-slate-500" title="Заказы АЭМЗ и точки слоёв внутри обведённой области">
              {aemzOrders.length} {plural(aemzOrders.length, ['заказ', 'заказа', 'заказов'])} · {pointCount} {plural(pointCount, ['точка', 'точки', 'точек'])}
            </span>
            <Button
              variant="ghost" size="sm"
              className="h-6 w-6 p-0"
              onClick={() => setLegendOpen((v) => !v)}
              aria-pressed={legendOpen}
              aria-label="Легенда"
              title="Легенда"
            >
              <Info className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>

          <div className="relative min-h-[380px] flex-1 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
            <ZoneMapView
              markers={markers}
              dim={layerDim}
              maxBounds={RF_BOUNDS}
              minZoom={RF_MIN_ZOOM}
              fitOnce
              cluster
              splitHalves
              drawMode={drawMode}
              area={area}
              onAreaChange={handleArea}
              onMarkerClick={handleMarkerClick}
            />

            {/* карточка фирмы ATI.SU — клик по точке биржи: официальные данные
                GET /v1.0/firms/summary/{atiId} (ИНН, город, рейтинг-звёзды,
                «Светофор», рекомендации) — плашка поверх карты, не закрывает точку */}
            {firmCard && (
              <div className="absolute bottom-2.5 right-2.5 z-[800] w-[268px] rounded-xl border border-violet-200 bg-white/97 p-3 shadow-lg backdrop-blur">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Gavel className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden />
                      <span className="truncate text-xs font-bold text-slate-900" title={firmCard.firm.firmName}>{firmCard.firm.firmName}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      ATI.SU · код {firmCard.firm.atiId}
                      {firmCard.source === 'stub' && ' · демо-снимок (нет live-токена)'}
                    </div>
                  </div>
                  <Button
                    variant="ghost" size="sm"
                    className="h-6 w-6 shrink-0 p-0 text-slate-400 hover:text-slate-800"
                    onClick={() => setFirmCard(null)}
                    title="Скрыть карточку фирмы"
                    aria-label="Скрыть карточку фирмы"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                  <span className="text-slate-500">рейтинг</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {firmCard.firm.score != null ? `${firmCard.firm.score.toFixed(1)} ★` : '—'}
                  </span>
                  <span className="text-slate-500">«Светофор»</span>
                  <span className={`inline-flex w-fit rounded border px-1.5 font-medium ${tfTone(firmCard.firm.tfFirmColor).cls}`}>
                    {tfTone(firmCard.firm.tfFirmColor).label}
                  </span>
                  <span className="text-slate-500">ИНН</span>
                  <span className="font-mono text-slate-800">{firmCard.firm.inn ?? '—'}</span>
                  <span className="text-slate-500">город</span>
                  <span className="truncate text-slate-800" title={firmCard.firm.city}>{firmCard.firm.city ?? '—'}</span>
                  <span className="text-slate-500">рекомендации</span>
                  <span className="font-mono text-emerald-700">{firmCard.firm.recommendationsCount ?? 0}</span>
                  <span className="text-slate-500">претензии</span>
                  <span className={`font-mono ${(firmCard.firm.claimsCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-600'}`}>
                    {firmCard.firm.claimsCount ?? 0}
                  </span>
                </div>
                {firmCard.firm.address && (
                  <div className="mt-1.5 truncate text-[11px] text-slate-500" title={firmCard.firm.address}>
                    {firmCard.firm.address}
                  </div>
                )}
                {firmCard.firm.infoReference && (
                  <a
                    href={firmCard.firm.infoReference}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:text-violet-900"
                    title="Карточка фирмы на ATI.SU (открывается на сайте биржи)"
                  >
                    карточка на ATI.SU ↗
                  </a>
                )}
                <div className="mt-1 text-[10px] leading-snug text-slate-400">
                  {firmCard.source === 'live'
                    ? 'живые данные официального API биржи (GET /v1.0/firms/summary)'
                    : 'демо-стенд: подключите токен ATI.SU — карточка станет живой'}
                </div>
              </div>
            )}

            {/* подсказка инструмента рисования области */}
            {drawMode && (
              <div className="absolute left-2.5 top-2.5 z-[800] rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-md backdrop-blur">
                {drawMode === 'circle'
                  ? 'круг: клик — центр · клик — радиус · Esc'
                  : 'контур: клики — вершины · двойной клик — замкнуть · Esc'}
              </div>
            )}

            {/* выбранная область — плашка поверх карты */}
            {area && !drawMode && (
              <div className="absolute left-2.5 top-2.5 z-[800] flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-md backdrop-blur">
                <span className="font-semibold text-slate-800">
                  {area.kind === 'circle'
                    ? `круг · R ${Math.round(area.radiusM / 1000)} км`
                    : `контур · ${area.points.length} ${plural(area.points.length, ['вершина', 'вершины', 'вершин'])}`}
                </span>
                <Button
                  variant="ghost" size="sm"
                  className="h-5 w-5 p-0 text-slate-400 hover:text-slate-800"
                  onClick={() => setArea(null)}
                  title="Снять область"
                  aria-label="Снять область"
                >
                  <X className="h-3 w-3" aria-hidden />
                </Button>
              </div>
            )}

            {/* выбранный заказ — плашка поверх карты */}
            {selected && (
              <div className="absolute left-1/2 top-2.5 z-[800] flex max-w-[min(92%,560px)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-200 bg-white/95 px-3 py-1.5 shadow-md backdrop-blur">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                  Заказ {selected.number}
                </span>
                <span className="text-xs text-slate-600">
                  {selected.loadPoint ?? '—'} → {selected.unloadPoint ?? '—'} · {selected.customer}
                </span>
                <Button
                  variant="ghost" size="sm"
                  className="h-6 w-6 p-0 text-slate-400 hover:text-slate-800"
                  onClick={() => setSelectedId(null)}
                  title="Снять заказ с карты"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            )}

            {/* легенда — компактный попап поверх карты */}
            {legendOpen && (
              <div className="absolute right-2.5 top-2.5 z-[800] w-[248px] rounded-lg border border-slate-200 bg-white/95 p-2.5 shadow-md backdrop-blur">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                  Легенда
                  <button
                    type="button"
                    className="text-slate-400 hover:text-slate-800"
                    onClick={() => setLegendOpen(false)}
                    aria-label="Скрыть легенду"
                    title="Скрыть легенду"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
                <div className="mt-2 flex flex-col gap-1.5 text-[11px] text-slate-600">
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_BASE }} aria-hidden />погрузка — завод АЭМЗ (значок «АЭ»)</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />выгрузка у заказчика — размер по числу заказов</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI_HUMAN }} aria-hidden />ATI.SU «от людей» · <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI_API }} aria-hidden />по API — клик по точке: карточка фирмы</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_TRIP }} aria-hidden />состав в рейсе — точка выгрузки текущего плеча</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_FREE }} aria-hidden />свободные составы — на базе, значок «Ф»</span>
                  <span className="flex items-center gap-2"><span className="intake-pin-blink h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: C_LOAD }} aria-hidden />выбранный заказ — точки мигают (яркость 15%)</span>
                  <span className="flex items-center gap-2" title="Клик по значку слоя — включить/выключить; обводка кругом или контуром фильтрует точки">
                    <Gavel className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    значки над картой — слои и инструменты
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* строка счётчиков под картой */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_BASE }} aria-hidden />погрузка — завод АЭМЗ</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />выгрузка — размер по числу заказов</span>
            <span className="inline-flex items-center gap-1" title="Клик по точке биржи — карточка фирмы: ИНН, рейтинг-звёзды, «Светофор» (официальное API ATI.SU)">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_ATI_HUMAN }} aria-hidden />
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_ATI_API }} aria-hidden />
              ATI.SU — клик по точке: карточка фирмы
            </span>
            <span className="inline-flex items-center gap-1" title="Клик по карточке слева — точки мигают; подсветка мягкая, 15% яркости">
              <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_LOAD }} aria-hidden />выбранный заказ — мигает синим
            </span>
            <span className="ml-auto flex items-center gap-2">
              {unresolvable > 0 && (
                <span className="text-slate-400" title={cities.miss.join('; ')}>без координат: {unresolvable}</span>
              )}
              {show.atisu && atiAgg.outOfRf > 0 && (
                <span className="text-slate-400" title="Заявки ATI.SU за рамкой России на карту не идут">вне рамки РФ: {atiAgg.outOfRf}</span>
              )}
              {show.fleet && fleet.noGeo.length > 0 && (
                <span className="text-slate-400" title={fleet.noGeo.join('; ')}>без маршрута: {fleet.noGeo.length}</span>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
