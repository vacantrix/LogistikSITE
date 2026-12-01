'use client'

/**
 * «Карта заявок и движения» — карта в разделе «АЭМЗ поток» (внизу раздела,
 * под реестром заявок).
 *
 * Три типа точек по столбцам выгрузки 1С (lib/intake-flow-map-data.ts):
 *  — красный — куда изначально поехали со своим проданным металлом:
 *    заказчик металла (1-й столбец) — в основном Москва и центр России;
 *  — жёлтый — точка погрузки коммерческим транспортом (3-й столбец);
 *  — зелёный — точка выгрузки коммерческого транспорта (4-й столбец) —
 *    в основном Краснодарский край: «обратка» возвращается на юг к заводу.
 * Если в городе несколько ролей, кружки стоят рядом — цвета не смешиваются,
 * у Москвы читаются отдельные красные и жёлтые, в Краснодарском крае — зелёные.
 *
 * Управление картой:
 *  — легенда сворачивается и разворачивается кнопкой «Легенда и фильтры»;
 *  — каждый тип точек включается/выключается чекбоксом (наши точки);
 *  — выбранная заявка (кнопка «На карте» в реестре выше) показывает свои
 *    точки мигающими маркерами тех же цветов ролей: жёлтый — погрузка,
 *    зелёный — выгрузка.
 */
import { useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { ChevronDown, ChevronUp, Crosshair, Factory, MapPin, X } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { FLOW_EXTRA_COORDS, FLOW_META, FLOW_POINTS, type FlowPoint } from '@/lib/intake-flow-map-data'
import type { IntakeDTO } from '@/lib/types'
import type { ZoneMarker } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const FLOW_RED = '#dc2626' // куда поехали со своим проданным металлом (заказчик)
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

/** Нормализация подписи точки: нижний регистр, ё→е, без префиксов «г./ст./п./х.» */
function norm(v: string): string {
  return v
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(г|ст|п|х|с|пос|рп|сл)\.\s*/, '')
}

/** Индекс точек слоя по нормализованной подписи — для поиска координат заявки */
const POINT_INDEX = new Map<string, FlowPoint>()
for (const p of FLOW_POINTS) POINT_INDEX.set(norm(p.label), p)

/** Точка заявки (from/to): координаты из слоя или дополнительного словаря */
function resolvePoint(name: string): { lat: number; lng: number; point?: FlowPoint } | null {
  const n = norm(name)
  if (POINT_INDEX.has(n)) {
    const p = POINT_INDEX.get(n)!
    return { lat: p.lat, lng: p.lng, point: p }
  }
  if (FLOW_EXTRA_COORDS[n]) return FLOW_EXTRA_COORDS[n]
  // последний сегмент адреса: «Краснодарский край, Динской р-н, Динск» → «Динск»
  const last = n.split(',').map((s) => s.trim()).filter(Boolean).pop()
  if (last) {
    if (POINT_INDEX.has(last)) {
      const p = POINT_INDEX.get(last)!
      return { lat: p.lat, lng: p.lng, point: p }
    }
    if (FLOW_EXTRA_COORDS[last]) return FLOW_EXTRA_COORDS[last]
  }
  return null
}

/** Строки карточки заявки в подсказке мигающего маркера */
function requestRows(r: IntakeDTO): string[] {
  const rows = [
    `№${r.number} · ${r.cargo}`,
    `${r.fromPoint} → ${r.toPoint}`,
    `заказчик: ${r.customer}`,
    r.tonnage > 0 ? `${r.tonnage} т · ${r.truckType}` : r.truckType,
    r.loadDate ? `погрузка: ${r.loadDate}` : '',
    r.rate != null ? `ставка: ${r.rate.toLocaleString('ru-RU')} ₽/т` : '',
  ]
  return rows.filter(Boolean)
}

/** Чекбокс-строка легенды — он же фильтр: клик показывает/скрывает точки роли.
 * Обычный компонент вне рендера (react-hooks/static-components) */
function LegendToggle({ color, checked, onChange }: { color: string; checked: boolean; onChange: () => void }) {
  return (
    <label
      className="inline-flex cursor-pointer select-none items-center gap-1.5"
      title="клик — показать или скрыть точки этого типа на карте"
    >
      <input type="checkbox" className="sr-only" checked={checked} onChange={onChange} />
      <span
        className={`h-2.5 w-2.5 rounded-full transition-opacity ${checked ? '' : 'opacity-25'}`}
        style={{ background: color }}
        aria-hidden
      />
    </label>
  )
}

export default function IntakeFlowMap({ selected, onClear }: { selected?: IntakeDTO | null; onClear?: () => void }) {
  // фильтры «наших точек»: какие типы точек показываются
  const [show, setShow] = useState({ red: true, yellow: true, green: true })
  // легенда сворачивается и разворачивается
  const [legendOpen, setLegendOpen] = useState(true)

  // города по ролям — для счётчиков легенды
  const stats = useMemo(
    () => {
      let red = 0
      let yellow = 0
      let green = 0
      for (const p of FLOW_POINTS) {
        if (p.red > 0) red += 1
        if (p.yellow > 0) yellow += 1
        if (p.green > 0) green += 1
      }
      return { red, yellow, green }
    },
    [],
  )

  // маркеры слоя: отдельный кружок на роль, в городе с несколькими ролями
  // кружки раскладываются рядом (сдвиг dx) — цвета читаются без смешивания
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    FLOW_POINTS.forEach((p, i) => {
      const isFactory = p.label === 'АЭМЗ (Абинск)'
      const roles: { key: string; count: number; color: string; name: string }[] = []
      if (show.red && p.red > 0) roles.push({ key: 'red', count: p.red, color: FLOW_RED, name: 'выгрузка металла у заказчика' })
      if (show.yellow && p.yellow > 0) roles.push({ key: 'yellow', count: p.yellow, color: FLOW_YELLOW, name: 'погрузка коммерческим транспортом' })
      if (show.green && p.green > 0) roles.push({ key: 'green', count: p.green, color: FLOW_GREEN, name: 'выгрузка коммерческого транспорта' })
      roles.forEach((role, k) => {
        const dx = Math.round((k - (roles.length - 1) / 2) * 34)
        out.push({
          id: `flow-${i}-${role.key}`,
          lat: p.lat,
          lng: p.lng,
          label: p.label,
          color: role.color,
          count: role.count,
          dx,
          icon: isFactory && role.key === 'green' ? 'АЭ' : undefined,
          title: p.label,
          subtitle: `${role.name}: ${role.count} ${pluralRu(role.count, ['рейс', 'рейса', 'рейсов'])}`,
          rows: p.samples.slice(0, 8),
          note: p.approx
            ? 'координаты приблизительные'
            : isFactory && role.key === 'green'
              ? 'завод АЭМЗ: сюда возвращается коммерческая «обратка», отсюда уходит металл заказчикам'
              : undefined,
        })
      })
    })

    // мигающие точки выбранной заявки: жёлтая — погрузка, зелёная — выгрузка
    if (selected) {
      const from = resolvePoint(selected.fromPoint)
      const to = resolvePoint(selected.toPoint)
      if (from) {
        const sameIcon = from.point && from.point.yellow > 0 ? String(from.point.yellow) : '•'
        out.push({
          id: 'req-from',
          lat: from.lat,
          lng: from.lng,
          label: selected.fromPoint,
          color: FLOW_YELLOW,
          count: from.point?.yellow ?? 0,
          icon: sameIcon === '•' ? '•' : undefined,
          blink: true,
          title: selected.fromPoint,
          subtitle: 'точка погрузки выбранной заявки',
          rows: requestRows(selected),
          note: 'жёлтый мигающий маркер — погрузка этой заявки',
        })
      }
      if (to) {
        const sameIcon = to.point && to.point.green > 0 ? String(to.point.green) : '•'
        out.push({
          id: 'req-to',
          lat: to.lat,
          lng: to.lng,
          label: selected.toPoint,
          color: FLOW_GREEN,
          count: to.point?.green ?? 0,
          icon: sameIcon === '•' ? '•' : undefined,
          blink: true,
          title: selected.toPoint,
          subtitle: 'точка выгрузки выбранной заявки',
          rows: requestRows(selected),
          note: 'зелёный мигающий маркер — выгрузка этой заявки',
        })
      }
    }
    return out
  }, [show.red, show.yellow, show.green, selected])

  // точки выбранной заявки, которых не нашли на карте
  const missing = useMemo(() => {
    if (!selected) return [] as string[]
    const miss: string[] = []
    if (!resolvePoint(selected.fromPoint)) miss.push(selected.fromPoint)
    if (!resolvePoint(selected.toPoint)) miss.push(selected.toPoint)
    return miss
  }, [selected])

  const toggle = (key: 'red' | 'yellow' | 'green') => setShow((s) => ({ ...s, [key]: !s[key] }))

  return (
    <Card className="border-slate-200 shadow-sm">
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <MapPin className="h-4 w-4 text-slate-400" aria-hidden />
            Карта заявок и движения
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-[11px] text-slate-400">
              выгрузка 1С: {FLOW_META.from} — {FLOW_META.to} · {FLOW_META.records} {pluralRu(FLOW_META.records, ['рейс', 'рейса', 'рейсов'])}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={() => setLegendOpen((v) => !v)}
              aria-expanded={legendOpen}
              title={legendOpen ? 'Скрыть легенду и фильтры' : 'Показать легенду и фильтры'}
            >
              {legendOpen ? <ChevronUp className="mr-1 h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="mr-1 h-3.5 w-3.5" aria-hidden />}
              Легенда и фильтры
            </Button>
          </div>
        </div>

        {/* легенда с фильтрами — открывается и скрывается кнопкой выше */}
        {legendOpen && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <LegendToggle color={FLOW_RED} checked={show.red} onChange={() => toggle('red')} />
                <span className={show.red ? '' : 'text-slate-400'}>
                  красные — куда поехали со своим проданным металлом (заказчики, 1-й столбец):{' '}
                  <b className="text-slate-800">{FLOW_META.red}</b>
                  {pluralRu(FLOW_META.red, ['рейс', 'рейса', 'рейсов'])} · {stats.red} {pluralRu(stats.red, ['город', 'города', 'городов'])}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <LegendToggle color={FLOW_YELLOW} checked={show.yellow} onChange={() => toggle('yellow')} />
                <span className={show.yellow ? '' : 'text-slate-400'}>
                  жёлтые — погрузка коммерческим транспортом:{' '}
                  <b className="text-slate-800">{FLOW_META.yellow}</b>
                  {pluralRu(FLOW_META.yellow, ['рейс', 'рейса', 'рейсов'])} · {stats.yellow} {pluralRu(stats.yellow, ['город', 'города', 'городов'])}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <LegendToggle color={FLOW_GREEN} checked={show.green} onChange={() => toggle('green')} />
                <span className={show.green ? '' : 'text-slate-400'}>
                  зелёные — выгрузка коммерческого транспорта:{' '}
                  <b className="text-slate-800">{FLOW_META.green}</b>
                  {pluralRu(FLOW_META.green, ['рейс', 'рейса', 'рейсов'])} · {stats.green} {pluralRu(stats.green, ['город', 'города', 'городов'])}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                <Factory className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                АЭМЗ — Абинск: сюда возвращается «обратка», отсюда уходит металл
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
              В городе несколько ролей — кружки стоят рядом, число в кружке — рейсов через точку.
              Заявка из реестра выше подсвечивается мигающими маркерами: жёлтый — погрузка, зелёный — выгрузка.
            </p>
          </div>
        )}

        {/* выбранная заявка: её точки мигают на карте */}
        {selected && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Crosshair className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
              <span className="font-semibold text-slate-800">Заявка №{selected.number}</span>
              <span className="text-slate-700">
                {selected.fromPoint} → {selected.toPoint} · {selected.cargo}
                {selected.tonnage > 0 ? ` · ${selected.tonnage} т` : ''}
              </span>
              <span className="text-[11px] text-slate-500">
                точки заявки мигают: жёлтая — погрузка, зелёная — выгрузка
              </span>
            </div>
            {onClear && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900" onClick={onClear}>
                <X className="mr-1 h-3 w-3" aria-hidden />Снять
              </Button>
            )}
            {missing.length > 0 && (
              <div className="w-full text-[11px] text-amber-700">
                без координат на карте: {missing.join(', ')}
              </div>
            )}
          </div>
        )}

        {/* карта */}
        <div className="mt-3 h-[540px] overflow-hidden rounded-xl border border-slate-100 bg-slate-50">
          <ZoneMapView markers={markers} />
        </div>

        <p className="mt-2 px-1 text-[11px] leading-relaxed text-slate-400">
          Красный — куда изначально поехали со своим проданным металлом (заказчики, 1-й столбец выгрузки 1С; в основном
          Москва и центр России, местные заказчики — ст. Ивановская, х. Ленина — тоже красные). Жёлтый — где коммерческий
          транспорт берёт погрузку (3-й столбец), зелёный — где выгружается (4-й столбец; в основном Краснодарский край —
          «обратка» возвращается на юг). Мелкие населённые пункты стоят приблизительно, а без координат остались:{' '}
          {FLOW_META.unresolved.join(', ')} — когда включится интеграция с 1С, статичный слой заменят живые заявки.
        </p>
      </CardContent>
    </Card>
  )
}
