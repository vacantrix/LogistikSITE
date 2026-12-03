'use client'

/**
 * «Карта заказов» — раздел контура собственного транспорта: где парк
 * берёт погрузки, наглядно.
 *
 * На карте ТОЧКИ и СЛОИ:
 *  — база АЭМЗ (Абинск): с этих погрузок парк возвращается в Краснодарский
 *    край и далее в Абинск;
 *  — заказы собственного парка в работе (точки выгрузки актуальных заказов);
 *  — заявки «АЭМЗ потока» из 1С, ждущие распределения (точки погрузки);
 *  — ГРУЗОВЫЕ ПОТОКИ (интеграция с «Планированием»): дуги город → город по
 *    заказам в работе, обратным плечам ATI.SU и заявкам из 1С — видно, куда и
 *    сколько катается парк; толщина дуги — по числу рейсов, пунктир —
 *    потенциальный поток (ещё не работа парка);
 *  — ДВИЖЕНИЕ ВОДИТЕЛЕЙ из мобильного приложения (/api/monitor): машины —
 *    значки цвета статуса со стрелкой курса и треком движения, обновление
 *    живьём (пульс платформы и шина WS);
 *  — ПЛАН логиста из раздела «Планирование» (plan-entries): точки записей —
 *    погрузки/выгрузки/возвраты, чтобы карта и план были согласованы;
 *  — «старые заказы» (кнопка): временный перенос истории погрузок из
 *    выгрузки 1С (06.01–06.02.2026), сгруппированной по городам и зонам —
 *    федеральным округам. Маркеры истории красятся зонами: видно, куда и
 *    что катается парк.
 *  Гиперссылки «К планированию» и «Мониторинг» — переход в нужный блок.
 *
 * Данные: /api/state (контур собственного транспорта — доступ по правам
 * section:own*), /api/monitor (движение водителей — section:ownMonitor) и
 * /api/intake (заявки из 1С — section:intake). Без права слой молча не
 * строится, раздел остаётся полезным остальным.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { CalendarDays, ClipboardList, History, MapPin, Radar, RefreshCw } from 'lucide-react'
import { LoadingBlock, SectionHeader, useLiveTab, type TabProps } from '@/components/platform/common'
import { useCan } from '@/components/platform/perms'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { pointInfo } from '@/lib/points'
import { MONITOR_STATUSES } from '@/lib/kontur/constants'
import type { StateResponse } from '@/lib/kontur/client-types'
import type { MonitorRow } from '@/components/kontur/proto/MonitoringPanel'
import type { IntakeDTO } from '@/lib/types'
import type { PermKey } from '@/lib/perm-catalog'
import { BASE_CITY, OLD_ORDERS, ZONES, cityPointOf, oldOrdersByCity, type CityPoint } from '@/lib/zone-map-data'
import { pinSize } from '@/lib/pin-scale'
import type { DriverPin, ZoneMarker, ZoneFlow } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта доставки») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

/** доступ к контуру собственного транспорта — тем же списком, что /api/state */
const OWN_PERMS: PermKey[] = [
  'section:ownRequests', 'section:ownAtisu', 'section:ownBackhaul', 'section:ownOccupancy',
  'section:ownPlanning', 'section:ownMonitor', 'section:ownRegistry', 'section:ownDirectory',
]

/** Формы множественного числа */
function pluralRu(n: number, forms: [string, string, string]): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return forms[0]
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1]
  return forms[2]
}

const COLOR_BASE = '#059669' // база АЭМЗ — изумрудный
const COLOR_ORDER = '#2563eb' // заказы парка — синий
const COLOR_INTAKE = '#8b5cf6' // заявки из 1С — фиолетовый (цвет АЭМЗ потока)
const COLOR_DEAL = '#059669' // обратные плечи ATI.SU — изумрудный
const COLOR_PLAN = '#d97706' // план логиста (из «Планирования») — янтарный

/** Источники грузовых потоков: цвет дуги и пунктир для потенциальных */
const FLOW_KIND_META: Record<string, { label: string; color: string; dashed?: boolean }> = {
  order: { label: 'заказы парка', color: COLOR_ORDER },
  deal: { label: 'обратные плечи ATI.SU', color: COLOR_DEAL, dashed: true },
  intake: { label: 'заявки из 1С', color: COLOR_INTAKE, dashed: true },
}

/** Цвет значка водителя по статусу движения (телеметрия мобильного приложения) */
const DRIVER_STATUS_COLOR: Record<string, string> = {
  en_route: '#0284c7', // едет (гружёный пробег)
  en_route_loading: '#d97706', // едет на погрузку
  at_loading: '#b45309', // на погрузке
  loaded: '#0369a1', // погрузилась
  near_unload: '#059669', // скоро завершит рейс
  at_unload: '#0d9488', // на выгрузке
  waiting_backhaul: '#7c3aed', // ждёт обратку
  breakdown: '#dc2626', // поломка
  rest: '#64748b', // отдых
  repair: '#64748b', // ремонт
  offline: '#94a3b8', // нет связи
  idle: '#94a3b8', // простой
  assigned: '#475569', // назначен на рейс
}

/** Цвет маркера плана по виду записи «Планирования» */
const PLAN_KIND_META: Record<string, { label: string; color: string }> = {
  load: { label: 'Погрузка', color: COLOR_ORDER },
  unload: { label: 'Выгрузка', color: COLOR_DEAL },
  return: { label: 'Возврат на АЭМЗ', color: COLOR_INTAKE },
  note: { label: 'Заметка', color: '#64748b' },
}

/** Точка с координатами и подписью — для потоков и плана */
interface GeoPoint { label: string; lat: number; lng: number }

/** Разрешить точку (адрес/город) в координаты: справочник карты → общий справочник */
function resolvePoint(point: string): GeoPoint | null {
  const city: CityPoint | null = cityPointOf(point)
  if (city) return { label: city.label, lat: city.lat, lng: city.lng }
  const info = pointInfo(point)
  if (info?.coords) {
    const [lat, lng] = info.coords.split(',').map(Number)
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { label: info.short, lat, lng }
  }
  return null
}

interface CityAgg {
  key: string
  label: string
  lat: number
  lng: number
  count: number
  rows: string[]
}

/** Добавить погрузку в агрегат города (общее для слоёв заказов и заявок) */
function addToAgg(agg: Map<string, CityAgg>, key: string, label: string, lat: number, lng: number, row: string) {
  const found = agg.get(key)
  if (found) { found.count += 1; found.rows.push(row) } else {
    agg.set(key, { key, label, lat, lng, count: 1, rows: [row] })
  }
}

export default function ZoneMapTab({ liveTick, onNavigate }: TabProps) {
  const can = useCan()
  const canState = OWN_PERMS.some((k) => can(k))
  const canIntake = can('section:intake')
  const canMonitor = can('section:ownMonitor')

  const [state, setState] = useState<StateResponse | null>(null)
  const [stateDenied, setStateDenied] = useState(false)
  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [intakeDenied, setIntakeDenied] = useState(false)
  // движение водителей из мобильного приложения (раздел «Мониторинг»)
  const [monitor, setMonitor] = useState<MonitorRow[] | null>(null)
  const [showOld, setShowOld] = useState(false)
  // слои карты: грузовые потоки, водители, план — по умолчанию включены
  const [showFlows, setShowFlows] = useState(true)
  const [showDrivers, setShowDrivers] = useState(true)
  const [showPlan, setShowPlan] = useState(true)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const jobs: Promise<void>[] = []
    if (canState) {
      jobs.push((async () => {
        try {
          const res = await authFetch('/api/state')
          if (res.status === 403) { setStateDenied(true); return }
          const json = await res.json()
          if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
          setState(json as StateResponse)
          setStateDenied(false)
        } catch { setState(null) }
      })())
    }
    if (canIntake) {
      jobs.push((async () => {
        try {
          const d = await api.listIntake()
          setIntake(d.intake)
          setIntakeDenied(false)
        } catch { setIntakeDenied(true) }
      })())
    }
    // движение водителей из мобильного приложения — тем же тактом, что и заказы:
    // позиции машин на карте живые (пульс + шина WS); без права — слой не строится
    if (canMonitor) {
      jobs.push((async () => {
        try {
          const res = await authFetch('/api/monitor')
          if (!res.ok) {
            setMonitor(null)
            return
          }
          const json = (await res.json()) as { rows?: MonitorRow[] }
          setMonitor(Array.isArray(json?.rows) ? json.rows : [])
        } catch { setMonitor(null) }
      })())
    }
    await Promise.all(jobs)
    setLoading(false)
  }, [canState, canIntake, canMonitor])

  useEffect(() => { void Promise.resolve().then(() => { void load() }) }, [load])
  useLiveTab(load, liveTick)

  // ——— слой «старые заказы»: города истории, сгруппированные по зонам ———
  const oldLayer = useMemo(() => oldOrdersByCity(), [])
  const oldZoneStats = useMemo(() => {
    const stats = new Map<string, number>()
    for (const p of oldLayer.points) stats.set(p.city.zone, (stats.get(p.city.zone) ?? 0) + p.loads.length)
    return [...stats.entries()].sort((a, b) => b[1] - a[1])
  }, [oldLayer])

  // ——— текущие заказы парка: точки выгрузки активных заказов ———
  const orderLayer = useMemo(() => {
    if (!state) return { points: [] as CityAgg[], missing: [] as string[] }
    const links = tripLinksByOrder(state.trips)
    const active = state.orders.filter((o) => orderDisplayStatus(o, links.get(o.id)) !== 'done')
    const agg = new Map<string, CityAgg>()
    const missing = new Set<string>()
    for (const o of active) {
      // город выгрузки — сначала справочник карты (зоны из 1С), затем общий справочник
      const city = cityPointOf(o.unloadPoint)
      if (city) {
        addToAgg(agg, `ord-${city.label}`, city.label, city.lat, city.lng, `№${o.number} · ${o.product} → ${city.label}`)
        continue
      }
      const info = pointInfo(o.unloadPoint)
      if (info.coords) {
        const [lat, lng] = info.coords.split(',').map(Number)
        addToAgg(agg, `ord-${info.short}`, info.short, lat, lng, `№${o.number} · ${o.product} → ${info.short}`)
      } else {
        missing.add(o.unloadPoint)
      }
    }
    return { points: [...agg.values()].sort((a, b) => b.count - a.count), missing: [...missing] }
  }, [state])

  // ——— заявки АЭМЗ потока (из 1С), ждущие распределения: точки погрузки ———
  const intakeLayer = useMemo(() => {
    if (!intake) return { points: [] as CityAgg[], missing: [] as string[] }
    const pending = intake.filter((r) => r.status === 'pending')
    const agg = new Map<string, CityAgg>()
    const missing = new Set<string>()
    for (const r of pending) {
      // точки из 1С сначала ищем в справочнике карты (города истории),
      // затем — в общем справочнике точек платформы
      const city = cityPointOf(r.fromPoint)
      const info = city ? null : pointInfo(r.fromPoint)
      if (city) {
        addToAgg(agg, `int-${city.label}`, city.label, city.lat, city.lng, `№${r.number} · ${r.cargo} → ${r.toPoint}`)
      } else if (info?.coords) {
        const [latRaw, lngRaw] = info.coords.split(',').map(Number)
        addToAgg(agg, `int-${info.short}`, info.short, latRaw, lngRaw, `№${r.number} · ${r.cargo} → ${r.toPoint}`)
      } else {
        missing.add(r.fromPoint)
      }
    }
    return { points: [...agg.values()].sort((a, b) => b.count - a.count), missing: [...missing] }
  }, [intake])

  // ——— грузовые потоки (интеграция с «Планированием»): дуги город → город ———
  // по заказам в работе (сплошные), обратным плечам ATI.SU и заявкам из 1С
  // (пунктир — потенциальный поток); толщина дуги — по числу рейсов
  const flows = useMemo<ZoneFlow[]>(() => {
    const agg = new Map<string, {
      from: [number, number]; to: [number, number]
      fromLabel: string; toLabel: string
      count: number; kinds: Map<string, number>; rows: string[]
    }>()
    const push = (kind: string, from: GeoPoint | null, to: GeoPoint | null, row: string) => {
      // погрузка на заводе — адрес, которого нет в справочнике: поток от базы
      const f = from ?? { label: BASE_CITY.label, lat: BASE_CITY.lat, lng: BASE_CITY.lng }
      if (!to || f.label === to.label) return
      const key = `${f.label}→${to.label}`
      const found = agg.get(key)
      if (found) {
        found.count += 1
        found.kinds.set(kind, (found.kinds.get(kind) ?? 0) + 1)
        found.rows.push(row)
      } else {
        agg.set(key, {
          from: [f.lat, f.lng], to: [to.lat, to.lng],
          fromLabel: f.label, toLabel: to.label,
          count: 1, kinds: new Map([[kind, 1]]), rows: [row],
        })
      }
    }
    if (state) {
      const links = tripLinksByOrder(state.trips)
      // 1) заказы парка в работе: погрузка (завод АЭМЗ) → выгрузка
      for (const o of state.orders) {
        if (orderDisplayStatus(o, links.get(o.id)) === 'done') continue
        push('order', resolvePoint(o.loadPoint), resolvePoint(o.unloadPoint), `№${o.number} · ${o.product} → ${o.unloadPoint}`)
      }
      // 2) обратные плечи ATI.SU в силе: from → to
      for (const d of state.deals ?? []) {
        if (d.status === 'cancelled') continue
        push('deal', resolvePoint(d.from), resolvePoint(d.to), `${d.from} → ${d.to} · ${d.cargo}`)
      }
    }
    // 3) заявки АЭМЗ потока из 1С (ждут распределения): пунктирный поток
    if (intake) {
      for (const r of intake.filter((x) => x.status === 'pending')) {
        push('intake', resolvePoint(r.fromPoint), resolvePoint(r.toPoint), `№${r.number} · ${r.cargo}: ${r.fromPoint} → ${r.toPoint}`)
      }
    }
    return [...agg.values()].map((v) => {
      // цвет дуги — доминирующий источник; пунктир — если вся дуга потенциальная
      let dominant = { count: -1, kind: 'order' }
      let solidCount = 0
      for (const [kind, n] of v.kinds) {
        if (n > dominant.count) dominant = { count: n, kind }
        if (!FLOW_KIND_META[kind]?.dashed) solidCount += n
      }
      const meta = FLOW_KIND_META[dominant.kind] ?? FLOW_KIND_META.order
      const kindsLine = [...v.kinds.entries()]
        .map(([k, n]) => `${FLOW_KIND_META[k]?.label ?? k}: ${n}`)
        .join(' · ')
      return {
        id: `flow-${v.fromLabel}-${v.toLabel}`,
        from: v.from, to: v.to,
        color: meta.color,
        count: v.count,
        dashed: solidCount === 0,
        title: `${v.fromLabel} → ${v.toLabel}`,
        subtitle: `поток · ${v.count} ${pluralRu(v.count, ['рейс/заявка', 'рейса/заявки', 'рейсов/заявок'])}`,
        rows: v.rows.slice(0, 12),
        note: kindsLine,
      }
    })
  }, [state, intake])

  // ——— движение водителей (мобильное приложение): машины с курсом и треком ———
  const driverPins = useMemo<DriverPin[]>(() => {
    if (!monitor) return []
    return monitor
      .filter((r) => !!r.point)
      .map((r) => {
        const [lat, lng] = r.point as [number, number]
        const statusLabel = MONITOR_STATUSES[r.status] ?? r.status
        const rows = [
          r.vehicle ? `${r.vehicle.brand} ${r.vehicle.plate}` : 'машина не назначена',
          r.order ? `заказ №${r.order.number} · ${r.order.customer}` : null,
          r.cargo?.desc ?? null,
          r.kmLeft != null ? `осталось ${Math.round(r.kmLeft)} км${r.etaMin != null ? ` · ETA ~${Math.round(r.etaMin)} мин` : ''}` : null,
          r.speedKmh != null ? `${Math.round(r.speedKmh)} км/ч` : null,
          r.lastSeenAt ? `связь: ${new Date(r.lastSeenAt).toLocaleString('ru-RU')}` : null,
        ].filter((s): s is string => !!s)
        return {
          id: `driver-${r.driverId}`,
          lat, lng,
          label: r.fullName,
          color: DRIVER_STATUS_COLOR[r.status] ?? '#475569',
          headingDeg: r.headingDeg,
          track: (r.track ?? []) as [number, number][],
          title: r.fullName,
          subtitle: `${statusLabel}${r.speedKmh != null ? ` · ${Math.round(r.speedKmh)} км/ч` : ''}`,
          rows,
          note: 'движение из мобильного приложения водителя (телеметрия); подробнее — раздел «Мониторинг»',
        }
      })
  }, [monitor])

  // ——— план логиста из «Планирования»: точки записей календаря на карте ———
  type PlanAgg = CityAgg & { kinds: Map<string, number> }
  const planLayer = useMemo<{ points: PlanAgg[]; total: number }>(() => {
    if (!state) return { points: [] as PlanAgg[], total: 0 }
    const agg = new Map<string, PlanAgg>()
    const driverName = new Map(state.drivers.map((d) => [d.id, d.fullName]))
    for (const p of state.planEntries ?? []) {
      if (!p.point || p.closedAt) continue // закрытые записи план не мешают
      const geo = resolvePoint(p.point)
      if (!geo) continue
      const kind = PLAN_KIND_META[p.kind]?.label ?? p.kind
      const who = driverName.get(p.driverId)
      const row = `${p.date}${p.time ? ` ${p.time}` : ''} · ${kind}${who ? ` · ${who}` : ''}${p.note ? ` · ${p.note}` : ''}`
      const key = `plan-${geo.label}`
      const found = agg.get(key)
      if (found) {
        found.count += 1
        found.rows.push(row)
        found.kinds.set(p.kind, (found.kinds.get(p.kind) ?? 0) + 1)
      } else {
        agg.set(key, { key, label: geo.label, lat: geo.lat, lng: geo.lng, count: 1, rows: [row], kinds: new Map([[p.kind, 1]]) })
      }
    }
    return { points: [...agg.values()], total: [...agg.values()].reduce((s, p) => s + p.count, 0) }
  }, [state])

  // ——— сборка маркеров: база + слои ———
  const markers = useMemo<ZoneMarker[]>(() => {
    const list: ZoneMarker[] = [{
      id: 'base',
      lat: BASE_CITY.lat, lng: BASE_CITY.lng,
      label: 'Абинск — база АЭМЗ', color: COLOR_BASE, count: 1, icon: 'АЭ',
      title: 'Абинск — база АЭМЗ',
      subtitle: 'возврат в Краснодарский край и далее на базу',
      rows: ['Завод Абинский электрометаллургический — точка отсчёта погрузок'],
    }]
    for (const p of orderLayer.points) {
      list.push({
        id: p.key, lat: p.lat, lng: p.lng, label: p.label, color: COLOR_ORDER, count: p.count,
        title: p.label,
        subtitle: `заказы парка · ${p.count} ${pluralRu(p.count, ['выгрузка', 'выгрузки', 'выгрузок'])}`,
        rows: p.rows,
        note: 'точки выгрузки заказов в работе',
      })
    }
    for (const p of intakeLayer.points) {
      // заявки из 1С грузятся на заводе: фиолетовый кружок в Абинске стоит
      // на значке базы «АЭ» — сдвигаем его вправо на полразмера кружка,
      // чтобы оба читались; кружки масштабируются по числу заявок
      const atBase = p.label === BASE_CITY.label
      const size = pinSize(p.count)
      list.push({
        id: p.key, lat: p.lat, lng: p.lng, label: p.label, color: COLOR_INTAKE, count: p.count,
        dx: atBase ? Math.round(34 / 2 + size / 2 + 6) : undefined,
        title: p.label,
        subtitle: `из 1С · ${p.count} ${pluralRu(p.count, ['заявка ждёт распределения', 'заявки ждут распределения', 'заявок ждут распределения'])}`,
        rows: p.rows,
        note: 'АЭМЗ поток: погрузки заявок из 1С',
      })
    }
    if (showOld) {
      for (const p of oldLayer.points) {
        const zone = ZONES[p.city.zone]
        list.push({
          id: `old-${p.city.label}`, lat: p.city.lat, lng: p.city.lng,
          label: p.city.label, color: zone.color, count: p.loads.length,
          title: p.city.label,
          subtitle: `${zone.label} · ${p.loads.length} ${pluralRu(p.loads.length, ['погрузка', 'погрузки', 'погрузок'])}`,
          rows: p.loads.map((l) => `${l.date} · погрузка${l.note ? ` — ${l.note}` : ''}`),
          note: p.city.approx ? 'координаты приблизительные' : 'история 1С: 06.01–06.02.2026',
        })
      }
    }
    // слой «План» — записи календаря «Планирования» на карте: точки записей,
    // цвет — по доминирующему виду (погрузка/выгрузка/возврат); янтарный кружок
    // в городе плана читается рядом с синими точками заказов
    if (showPlan) {
      for (const p of planLayer.points) {
        let dominantKind = 'note'
        let maxN = -1
        for (const [k, n] of p.kinds) if (n > maxN) { maxN = n; dominantKind = k }
        const meta = PLAN_KIND_META[dominantKind] ?? PLAN_KIND_META.note
        const atBase = p.label === BASE_CITY.label
        const size = pinSize(p.count)
        list.push({
          id: p.key, lat: p.lat, lng: p.lng, label: p.label, color: meta.color, count: p.count,
          dx: atBase ? Math.round(34 / 2 + size / 2 + 6) : undefined,
          title: p.label,
          subtitle: `план · ${p.count} ${pluralRu(p.count, ['запись', 'записи', 'записей'])}`,
          rows: p.rows,
          note: `записи раздела «Планирование» — ${[...p.kinds.keys()].map((k) => PLAN_KIND_META[k]?.label ?? k).join(', ')}`,
        })
      }
    }
    return list
  }, [orderLayer, intakeLayer, oldLayer, showOld, planLayer, showPlan])

  const missingAll = useMemo(() => {
    const set = new Set([...orderLayer.missing, ...intakeLayer.missing])
    return [...set]
  }, [orderLayer, intakeLayer])

  const oldLoadsTotal = OLD_ORDERS.length

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Собственный транспорт"
        tone="emerald"
        title="Карта заказов"
        desc="Единая операционная картина парка: точки заказов (база АЭМЗ, выгрузки заказов в работе, заявки из 1С) плюс грузовые потоки — дуги город → город с толщиной по числу рейсов (пунктир — заявки и обратные плечи, ещё не работа), движение водителей с мобильного приложения и план из раздела «Планирование». Слои включаются тумблерами под сводкой; гиперссылки — переход в нужный блок."
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* гиперссылки в нужные блоки: карта ↔ планирование ↔ мониторинг ↔ заказы —
              согласованность карты и реестра проверяется переходом в один клик */}
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => onNavigate('own-requests')}
            title="Открыть раздел «Заказы»: реестр и карта заказов парка — те же заказы списком (режим «Карта» — точки и дуги «что и куда пойдёт»)"
          >
            <ClipboardList className="mr-1 h-3.5 w-3.5" />
            К заказам
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => onNavigate('own-planning')}
            title="Открыть раздел «Планирование»: доска занятости и график — план, который карта показывает точками"
          >
            <CalendarDays className="mr-1 h-3.5 w-3.5" />
            К планированию
          </Button>
          {canMonitor && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => onNavigate('own-monitor')}
              title="Открыть «Мониторинг»: подробная карточка каждой машины — прогресс плеча, документы, хронология"
            >
              <Radar className="mr-1 h-3.5 w-3.5" />
              Мониторинг
            </Button>
          )}
          <Button
            variant={showOld ? 'default' : 'outline'}
            size="sm"
            className="h-9"
            onClick={() => setShowOld((v) => !v)}
            aria-pressed={showOld}
            title={showOld ? 'Скрыть историю погрузок из выгрузки 1С' : 'Показать историю погрузок из выгрузки 1С (06.01–06.02.2026)'}
          >
            <History className="mr-1 h-3.5 w-3.5" />
            Старые заказы
            <Badge variant="outline" className="ml-1 h-5 border-slate-200 bg-white/80 px-1.5 text-[11px] text-slate-600">{oldLoadsTotal}</Badge>
          </Button>
          <Button variant="outline" size="sm" className="h-9" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />Обновить
          </Button>
        </div>
      </SectionHeader>

      {/* сводка слоёв и зоны */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="flex flex-wrap items-center gap-x-5 gap-y-2.5 p-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden />На карте:
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR_BASE }} aria-hidden />
            база АЭМЗ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR_ORDER }} aria-hidden />
            заказы парка: {orderLayer.points.length} {pluralRu(orderLayer.points.length, ['город', 'города', 'городов'])}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR_INTAKE }} aria-hidden />
            из 1С ждут распределения: {intakeLayer.points.length} {pluralRu(intakeLayer.points.length, ['город', 'города', 'городов'])}
          </span>
          {showOld && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
              <History className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              старые заказы по зонам:
              {oldZoneStats.map(([zoneKey, n]) => (
                <span key={zoneKey} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  <span className="h-2 w-2 rounded-full" style={{ background: ZONES[zoneKey as keyof typeof ZONES].color }} aria-hidden />
                  {ZONES[zoneKey as keyof typeof ZONES].label} · {n}
                </span>
              ))}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR_DEAL }} aria-hidden />
            обратные плечи ATI.SU
          </span>
        </CardContent>
        {/* тумблеры слоёв: потоки, водители, план — карта настраивается под задачу */}
        <CardContent className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-semibold text-slate-700">Слои:</span>
          <Button
            variant={showFlows ? 'default' : 'outline'}
            size="sm"
            className="h-8"
            onClick={() => setShowFlows((v) => !v)}
            aria-pressed={showFlows}
            title="Грузовые потоки: дуги город → город по заказам в работе, обратным плечам ATI.SU и заявкам из 1С — толщина по числу рейсов"
          >
            <span className="mr-1.5 inline-block h-0.5 w-4 rounded-full" style={{ background: showFlows ? '#fff' : COLOR_ORDER }} aria-hidden />
            Грузовые потоки
            <Badge variant="outline" className="ml-1 h-5 border-slate-200 bg-white/80 px-1.5 text-[11px] text-slate-600">{flows.length}</Badge>
          </Button>
          <Button
            variant={showDrivers ? 'default' : 'outline'}
            size="sm"
            className="h-8"
            onClick={() => setShowDrivers((v) => !v)}
            aria-pressed={showDrivers}
            title="Движение водителей из мобильного приложения: значки машин с курсом и треком, обновление живьём"
          >
            <Radar className="mr-1 h-3.5 w-3.5" aria-hidden />
            Водители (приложение)
            <Badge variant="outline" className="ml-1 h-5 border-slate-200 bg-white/80 px-1.5 text-[11px] text-slate-600">{driverPins.length}</Badge>
          </Button>
          <Button
            variant={showPlan ? 'default' : 'outline'}
            size="sm"
            className="h-8"
            onClick={() => setShowPlan((v) => !v)}
            aria-pressed={showPlan}
            title="План логиста из раздела «Планирование»: точки записей календаря — погрузки, выгрузки, возвраты"
          >
            <CalendarDays className="mr-1 h-3.5 w-3.5" aria-hidden />
            План
            <Badge variant="outline" className="ml-1 h-5 border-slate-200 bg-white/80 px-1.5 text-[11px] text-slate-600">{planLayer.total}</Badge>
          </Button>
        </CardContent>
      </Card>

      {/* карта */}
      <div className="h-[560px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <LoadingBlock label="Собираем заказы, потоки и движение на карту…" />
        ) : (
          <ZoneMapView
            markers={markers}
            flows={showFlows ? flows : []}
            drivers={showDrivers ? driverPins : []}
          />
        )}
      </div>

      {missingAll.length > 0 && (
        <p className="px-1 text-[11px] leading-relaxed text-slate-400">
          Без координат на карте (адрес из заявки, города нет в справочнике): {missingAll.join(', ')} —
          добавьте город в справочник точек карты, и маркеры появятся.
        </p>
      )}

      <p className="px-1 text-[11px] leading-relaxed text-slate-400">
        Точки из 1С сгруппированы по городам: кружок показывает число погрузок и масштабируется по нему
        (больше погрузок — больше кружок), цвет — зону (федеральный округ). Возврат — с погрузок в Краснодарский
        край и далее на базу АЭМЗ в Абинск. Грузовые потоки — дуги город → город: сплошные синие — заказы парка
        в работе, пунктир фиолетовый — заявки из 1С (ещё ждут распределения), пунктир изумрудный — обратные
        плечи ATI.SU; толщина дуги — по числу рейсов. Машины водителей — телеметрия мобильного приложения:
        стрелка на значке — курс, пунктирная линия — пройденный трек, цвет — статус (в движении, погрузка,
        поломка). Слой «План» — записи раздела «Планирование» на карте. Слой «старые
        заказы» — временный перенос истории (06.01–06.02.2026, {oldLoadsTotal} {pluralRu(oldLoadsTotal, ['погрузка', 'погрузки', 'погрузок'])});
        когда заработает интеграция с 1С, историю заменят живые заказы из системы.
      </p>
    </div>
  )
}
