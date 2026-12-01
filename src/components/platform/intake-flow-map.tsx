'use client'

/**
 * «Карта заявок и движения» — карта прямо в разделе «АЭМЗ поток».
 *
 * Три типа точек (перенос выгрузки 1С, см. lib/intake-flow-map-data.ts):
 *  — красный — выгрузка металла у заказчика: АЭМЗ → заказчик металла (1-й столбец);
 *  — жёлтый — точка погрузки коммерческим транспортом (3-й столбец);
 *  — зелёный — точка выгрузки коммерческого транспорта (4-й столбец).
 *
 * Город, где совмещаются роли (например, Орёл — и заказчик металла, и погрузка),
 * красится секторным градиентом по долям ролей: по цвету кружка видно, что
 * через точку идёт сразу встречное и попутное движение. АЭМЗ (Абинск) —
 * зелёный завод с меткой «АЭ». Карта — Leaflet через прокси тайлов
 * /api/map-tile (как «Карта доставки» и «Карта заказов»), без SSR.
 */
import { useMemo } from 'react'
import dynamic from 'next/dynamic'
import { Factory, MapPin } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { FLOW_META, FLOW_POINTS, type FlowPoint } from '@/lib/intake-flow-map-data'
import type { ZoneMarker } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const FLOW_RED = '#dc2626' // выгрузка металла у заказчика
const FLOW_YELLOW = '#eab308' // погрузка коммерческим транспортом
const FLOW_GREEN = '#16a34a' // выгрузка коммерческого транспорта

/** Формы множественного числа (как в «Карте заказов») */
function pluralRu(n: number, forms: [string, string, string]): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return forms[0]
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1]
  return forms[2]
}

/** Цвет кружка: чистая роль — сплошной цвет, смешанная — секторы по долям ролей */
function roleColor(p: FlowPoint): string {
  const total = p.red + p.yellow + p.green
  if (total <= 0) return FLOW_GREEN
  if (p.red === total) return FLOW_RED
  if (p.yellow === total) return FLOW_YELLOW
  if (p.green === total) return FLOW_GREEN
  let acc = 0
  const segs: string[] = []
  const push = (n: number, color: string) => {
    if (n <= 0) return
    const from = Math.round((acc / total) * 100)
    acc += n
    const to = Math.round((acc / total) * 100)
    segs.push(`${color} ${from}% ${to}%`)
  }
  push(p.red, FLOW_RED)
  push(p.yellow, FLOW_YELLOW)
  push(p.green, FLOW_GREEN)
  return `conic-gradient(${segs.join(', ')})`
}

/** Маркеры карты: один маркер на город, число — рейсов через точку */
function flowMarkers(): ZoneMarker[] {
  return FLOW_POINTS.map((p, i) => {
    const total = p.red + p.yellow + p.green
    const isFactory = p.label === 'АЭМЗ (Абинск)'
    const roles: string[] = []
    if (p.red > 0) roles.push(`выгрузка металла у заказчика: ${p.red}`)
    if (p.yellow > 0) roles.push(`погрузка коммерческим: ${p.yellow}`)
    if (p.green > 0) roles.push(`выгрузка коммерческого: ${p.green}`)
    return {
      id: `flow-${i}`,
      lat: p.lat,
      lng: p.lng,
      label: p.label,
      color: roleColor(p),
      count: total,
      icon: isFactory ? 'АЭ' : undefined,
      title: p.label,
      subtitle: roles.join(' · '),
      rows: p.samples,
      note: p.approx ? 'координаты приблизительные' : isFactory ? 'завод: сюда везут груз, отсюда — металл заказчикам' : undefined,
    }
  })
}

export default function IntakeFlowMap() {
  const markers = useMemo(() => flowMarkers(), [])
  const stats = useMemo(() => {
    let red = 0
    let yellow = 0
    let green = 0
    for (const p of FLOW_POINTS) {
      if (p.red > 0) red += 1
      if (p.yellow > 0) yellow += 1
      if (p.green > 0) green += 1
    }
    return { red, yellow, green }
  }, [])

  return (
    <Card className="border-slate-200 shadow-sm">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <MapPin className="h-4 w-4 text-slate-400" aria-hidden />
            Карта заявок и движения
          </div>
          <div className="text-[11px] text-slate-400">
            выгрузка 1С: {FLOW_META.from} — {FLOW_META.to} · {FLOW_META.records} {pluralRu(FLOW_META.records, ['рейс', 'рейса', 'рейсов'])}
          </div>
        </div>

        {/* легенда трёх типов точек */}
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: FLOW_RED }} aria-hidden />
            выгрузка металла — АЭМЗ → заказчик:
            <b className="text-slate-800">{FLOW_META.red}</b>
            {pluralRu(FLOW_META.red, ['рейс', 'рейса', 'рейсов'])} · {stats.red} {pluralRu(stats.red, ['город', 'города', 'городов'])}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: FLOW_YELLOW }} aria-hidden />
            погрузка коммерческим транспортом:
            <b className="text-slate-800">{FLOW_META.yellow}</b>
            {pluralRu(FLOW_META.yellow, ['рейс', 'рейса', 'рейсов'])} · {stats.yellow} {pluralRu(stats.yellow, ['город', 'города', 'городов'])}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: FLOW_GREEN }} aria-hidden />
            выгрузка коммерческого транспорта:
            <b className="text-slate-800">{FLOW_META.green}</b>
            {pluralRu(FLOW_META.green, ['рейс', 'рейса', 'рейсов'])} · {stats.green} {pluralRu(stats.green, ['город', 'города', 'городов'])}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Factory className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            АЭМЗ — Абинск: куда везут груз и откуда уходит металл
          </span>
          <Badge variant="outline" className="h-5 border-slate-200 bg-white/80 px-1.5 text-[11px] text-slate-600">
            кружок — рейсов через точку; секторный цвет — смешанные роли
          </Badge>
        </div>

        {/* карта */}
        <div className="mt-3 h-[540px] overflow-hidden rounded-xl border border-slate-100 bg-slate-50">
          <ZoneMapView markers={markers} />
        </div>

        <p className="mt-2 px-1 text-[11px] leading-relaxed text-slate-400">
          Три цвета точек читаются по столбцам выгрузки 1С: красный — куда уходит металл с АЭМЗ (заказчики, 1-й столбец),
          жёлтый — где коммерческий транспорт берёт погрузку (3-й столбец), зелёный — где выгружается (4-й столбец;
          главный зелёный узел — сам АЭМЗ в Абинске). Город с разными ролями закрашивается секторами — видно, что точка
          работает сразу в обе стороны движения. Мелкие населённые пункты стоят приблизительно, а без координат
          остались: {FLOW_META.unresolved.join(', ')} — когда включится интеграция с 1С, статичный слой заменят живые заявки.
        </p>
      </CardContent>
    </Card>
  )
}
