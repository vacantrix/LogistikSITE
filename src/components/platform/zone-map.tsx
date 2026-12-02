'use client'

/**
 * «Карта заказов» — раздел контура собственного транспорта: где парк
 * берёт погрузки, наглядно.
 *
 * На карте ТОЧКИ (маршруты пока не строим — так решил заказчик до включения
 * интеграции с 1С):
 *  — база АЭМЗ (Абинск): с этих погрузок парк возвращается в Краснодарский
 *    край и далее в Абинск;
 *  — заказы собственного парка в работе (точки выгрузки актуальных заказов);
 *  — заявки «АЭМЗ потока» из 1С, ждущие распределения (точки погрузки);
 *  — «старые заказы» (кнопка): временный перенос истории погрузок из
 *    выгрузки 1С (06.01–06.02.2026), сгруппированной по городам и зонам —
 *    федеральным округам. Маркеры истории красятся зонами: видно, куда и
 *    что катается парк.
 *
 * Данные: /api/state (контур собственного транспорта — доступ по правам
 * section:own*) и /api/intake (заявки из 1С — section:intake). Без права
 * слой молча не строится, раздел остаётся полезным остальным.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { History, MapPin, RefreshCw } from 'lucide-react'
import { LoadingBlock, SectionHeader, useLiveTab, type TabProps } from '@/components/platform/common'
import { useCan } from '@/components/platform/perms'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { pointInfo } from '@/lib/points'
import type { StateResponse } from '@/lib/kontur/client-types'
import type { IntakeDTO } from '@/lib/types'
import type { PermKey } from '@/lib/perm-catalog'
import { BASE_CITY, OLD_ORDERS, ZONES, oldOrdersByCity, cityPointOf } from '@/lib/zone-map-data'
import { pinSize } from '@/lib/pin-scale'
import type { ZoneMarker } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта доставки») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

/** доступ к контуру собственного транспорта — тем же списком, что /api/state */
const OWN_PERMS: PermKey[] = [
  'section:ownRequests', 'section:ownAtisu', 'section:ownBackhaul', 'section:ownOccupancy',
  'section:ownPlanning', 'section:ownMonitor', 'section:ownRegistry', 'section:ownDirectory',
  'section:ownAudit',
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

export default function ZoneMapTab({ liveTick }: TabProps) {
  const can = useCan()
  const canState = OWN_PERMS.some((k) => can(k))
  const canIntake = can('section:intake')

  const [state, setState] = useState<StateResponse | null>(null)
  const [stateDenied, setStateDenied] = useState(false)
  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [intakeDenied, setIntakeDenied] = useState(false)
  const [showOld, setShowOld] = useState(false)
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
    await Promise.all(jobs)
    setLoading(false)
  }, [canState, canIntake])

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
    return list
  }, [orderLayer, intakeLayer, oldLayer, showOld])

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
        desc="Зоны заказов из 1С: куда и что катается парк — база АЭМЗ в Абинске, актуальные заказы парка (точки выгрузки) и заявки АЭМЗ потока из 1С (точки погрузки). По кнопке «Старые заказы» на карту ложится история погрузок из выгрузки 1С — точки сгруппированы по городам и зонам (федеральным округам); маршруты пока не строятся."
      >
        <div className="flex flex-wrap items-center gap-2">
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
        </CardContent>
      </Card>

      {/* карта */}
      <div className="h-[560px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <LoadingBlock label="Собираем заказы на карту…" />
        ) : (
          <ZoneMapView markers={markers} />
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
        край и далее на базу АЭМЗ в Абинск. Слой «старые
        заказы» — временный перенос истории (06.01–06.02.2026, {oldLoadsTotal} {pluralRu(oldLoadsTotal, ['погрузка', 'погрузки', 'погрузок'])});
        когда заработает интеграция с 1С, историю заменят живые заказы из системы.
      </p>
    </div>
  )
}
