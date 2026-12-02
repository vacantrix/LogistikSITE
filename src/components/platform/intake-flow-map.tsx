'use client'

/**
 * «АЭМЗ поток» — рабочее место логиста на одном экране:
 *  — слева карточки заявок: приезжают «падением» сверху, клик раскрывает
 *    детали заявки и показывает её точки на карте мигающими маркерами;
 *  — в центре карта во весь экран (Leaflet через /api/map-tile);
 *  — справа управление картой: КАЛЕНДАРЬ ВЫГРУЗКИ (период — слой пересобирается
 *    по реальным рейсам периода), ОБЛАСТЬ НА КАРТЕ (круг или произвольный
 *    контур — на карте остаются только точки района), фильтры точек по цветам,
 *    ползунок яркости прошлых заказов, сворачиваемая легенда и данные слоя.
 *
 * Три типа точек по столбцам выгрузки 1С (lib/intake-flow-map-data.ts):
 *  — красный — куда изначально поехали со своим проданным металлом:
 *    заказчик металла (1-й столбец) — в основном Москва и центр России;
 *  — жёлтый — точка погрузки коммерческим транспортом (3-й столбец);
 *  — зелёный — точка выгрузки коммерческого транспорта (4-й столбец) —
 *    в основном Краснодарский край: «обратка» возвращается на юг к заводу.
 *
 * Скорость карты: вид не сбрасывается фильтрами, календарём и областью
 * (подгонка один раз), затемнение слоя прошлых заказов идёт CSS-переменной —
 * маркеры не перестраиваются; вне видимого экрана маркеры не рисуются,
 * а на далёких зумах соседи сливаются в кластеры (cluster в ZoneMapView).
 * За пределы РФ не катаемся — панорамирование ограничено рамкой России.
 */

import { useCallback, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  ArrowRight, CalendarDays, CalendarRange, ChevronDown, Circle, Crosshair, Eraser,
  Factory, FilePen, Inbox, Lasso, MapPin, SunDim, Truck, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Slider } from '@/components/ui/slider'
import {
  aggregateFlowPoints, flowRecordsInRange, FLOW_EXTRA_COORDS, FLOW_META, FLOW_POINTS,
  FLOW_RANGE, isoToRu, type FlowDateRange, type FlowPoint,
} from '@/lib/intake-flow-map-data'
import type { IntakeDTO } from '@/lib/types'
import type { MapArea, ZoneMarker } from '@/components/platform/zone-map-view'
import { pointInArea } from '@/lib/map-area'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const FLOW_RED = '#dc2626' // куда поехали со своим проданным металлом (заказчик)
const FLOW_YELLOW = '#eab308' // погрузка коммерческим транспортом
const FLOW_GREEN = '#16a34a' // выгрузка коммерческого транспорта

/** «За пределы РФ мы не катаемся»: рамка рабочего пояса перевозок —
 * Кубань и Кавказ на юге, Москва и Петербург на севере, Урал на востоке */
const RF_BOUNDS: [[number, number], [number, number]] = [[40.5, 24], [62.5, 67]]
/** минимальный зум: не даём уйти «в целый мир» за рамкой России */
const RF_MIN_ZOOM = 5

/** Автоприглушение слоя прошлых заказов при выборе заявки */
const AUTO_DIM = 0.35

const STATUS_META: Record<string, { dot: string; label: string }> = {
  pending: { dot: 'bg-amber-500', label: 'ждёт распределения' },
  attracted: { dot: 'bg-blue-500', label: 'в черновиках привлечённого' },
  own: { dot: 'bg-emerald-600', label: 'в заказах собственного парка' },
}

const SOURCE_LABEL: Record<string, string> = { manual: 'вручную', demo: 'демо из 1С', api: 'API' }

const fmtCreated = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const fmtRouted = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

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
  // последний сегмент адреса: «Краснодарский край, Динский р-н, Динск» → «Динск»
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

/** Дата на N месяцев раньше (ISO) — быстрые периоды календаря */
function minusMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() - months)
  return d.toISOString().slice(0, 10)
}

/** Быстрые периоды календаря относительно конца выгрузки 1С */
const PERIOD_PRESETS: { label: string; from: string | null; to: string | null }[] = [
  { label: 'всё время', from: null, to: null },
  { label: 'месяц', from: minusMonths(FLOW_RANGE.to, 1), to: FLOW_RANGE.to },
  { label: '3 месяца', from: minusMonths(FLOW_RANGE.to, 3), to: FLOW_RANGE.to },
  { label: 'полгода', from: minusMonths(FLOW_RANGE.to, 6), to: FLOW_RANGE.to },
]

// ——— карточка заявки в левой колонке ———

interface RequestCardProps {
  r: IntakeDTO
  index: number
  pending: boolean
  firstPending: boolean
  selected: boolean
  expanded: boolean
  flash: boolean
  missing: string[]
  onToggle: () => void
  onRouteAttracted: () => void
  onRouteOwn: () => void
  onNavigate: () => void
}

/** Карточка заявки: сверху маршрут и груз, внутри (по клику) — детали и действия.
 * Клик по карточке раскрывает её и выбирает заявку на карте (точки мигают). */
function RequestCard({
  r, index, pending, firstPending, selected, expanded, flash, missing,
  onToggle, onRouteAttracted, onRouteOwn, onNavigate,
}: RequestCardProps) {
  const status = STATUS_META[r.status] ?? { dot: 'bg-slate-400', label: r.status }
  return (
    <div
      id={firstPending ? 'intake-pending-first' : undefined}
      className={`intake-card-drop rounded-xl border shadow-sm transition-colors ${
        selected ? 'border-amber-300 ring-2 ring-amber-200/70' : pending ? 'border-slate-200 bg-white hover:border-slate-300' : 'border-slate-200/80 bg-slate-50/60'
      } ${flash ? 'attention-flash' : ''}`}
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <button type="button" onClick={onToggle} className="w-full px-3 py-2.5 text-left" aria-expanded={expanded}>
        <div className="flex items-center gap-2">
          <span className={`font-mono text-xs font-semibold ${pending ? 'text-slate-700' : 'text-slate-500'}`}>№{r.number}</span>
          <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-500" title="Источник заявки">
            {SOURCE_LABEL[r.source] ?? r.source}
          </span>
          {pending ? (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />ждёт
            </span>
          ) : (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} aria-hidden />{status.label}
            </span>
          )}
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
        </div>
        <div className="mt-1 text-sm font-semibold leading-snug text-slate-900">
          {r.fromPoint} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {r.toPoint}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
          <span className="max-w-full truncate">{r.cargo}</span>
          {r.tonnage > 0 && <span>{r.tonnage} т</span>}
          <span>{r.truckType}</span>
          {r.rate != null && <span className="font-semibold text-slate-700">{r.rate.toLocaleString('ru-RU')} ₽/т</span>}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
          <CalendarDays className="h-3 w-3 shrink-0" aria-hidden />
          {r.loadDate || 'дата не задана'}{r.loadWindow ? ` · ${r.loadWindow}` : ''}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 px-3 py-2.5 text-xs text-slate-600">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-slate-400">заказчик</dt>
            <dd className="text-slate-800">{r.customer}</dd>
            <dt className="text-slate-400">создана</dt>
            <dd>{fmtCreated(r.createdAt)}</dd>
            {!pending && (
              <>
                <dt className="text-slate-400">ушла в</dt>
                <dd className="text-slate-800">
                  {status.label}{r.targetNumber ? ` · №${r.targetNumber}` : ''}
                </dd>
                {r.routedBy && (
                  <>
                    <dt className="text-slate-400">распределил</dt>
                    <dd>{r.routedBy}{r.routedAt ? ` · ${fmtRouted(r.routedAt)}` : ''}</dd>
                  </>
                )}
              </>
            )}
            {r.comment && (
              <>
                <dt className="text-slate-400">комментарий</dt>
                <dd className="text-slate-700">{r.comment}</dd>
              </>
            )}
          </dl>

          {selected && (
            <div className="mt-2 flex items-center gap-1.5 rounded-md bg-amber-50/80 px-2 py-1 text-[11px] text-amber-800">
              <Crosshair className="h-3 w-3 shrink-0" aria-hidden />
              точки заявки мигают на карте: жёлтая — погрузка, зелёная — выгрузка
            </div>
          )}
          {missing.length > 0 && (
            <div className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
              без координат на карте: {missing.join(', ')}
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {pending ? (
              <>
                <Button
                  size="sm" variant="outline" className="h-7 text-xs"
                  onClick={onRouteAttracted}
                  title="Создать черновик заявки в «Черновиках заявок» привлечённого транспорта"
                >
                  <FilePen className="mr-1 h-3 w-3" aria-hidden />В привлечённый
                </Button>
                <Button
                  size="sm" className="h-7 text-xs"
                  onClick={onRouteOwn}
                  title="Создать заказ в «Заказах» собственного парка — можно сразу назначить состав к окну погрузки"
                >
                  <Truck className="mr-1 h-3 w-3" aria-hidden />В собственный
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900" onClick={onNavigate}>
                {r.status === 'attracted' ? 'Открыть черновики' : 'Открыть заказы'}
                <ArrowRight className="ml-1 h-3 w-3" aria-hidden />
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ——— строка фильтра в правой колонке ———

interface LayerFilterRowProps {
  id: string
  color: string
  checked: boolean
  onToggle: () => void
  title: string
  desc: string
  trips: number
  cities: number
}

/** Чекбокс видимости типа точек — крупный и читаемый: скрывает/показывает
 * сразу весь слой цвета на карте */
function LayerFilterRow({ id, color, checked, onToggle, title, desc, trips, cities }: LayerFilterRowProps) {
  return (
    <label htmlFor={id} className="flex cursor-pointer select-none items-start gap-2.5 rounded-lg p-1.5 hover:bg-slate-100/70">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={onToggle}
        className="mt-0.5"
        aria-label={`${checked ? 'Скрыть' : 'Показать'}: ${title}`}
      />
      <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
      <span className={`min-w-0 flex-1 text-xs leading-snug ${checked ? 'text-slate-700' : 'text-slate-400'}`}>
        <span className="font-semibold">{title}</span>
        <span className="ml-1">— {desc}</span>
        <span className="mt-0.5 block text-[11px] text-slate-400">
          <b className={checked ? 'text-slate-600' : ''}>{trips}</b> {pluralRu(trips, ['рейс', 'рейса', 'рейсов'])} · {cities} {pluralRu(cities, ['город', 'города', 'городов'])}
        </span>
      </span>
    </label>
  )
}

// ——— рабочее место «АЭМЗ поток» ———

export interface IntakeFlowWorkspaceProps {
  /** все заявки потока: сначала ждущие распределения, затем распределённые */
  requests: IntakeDTO[]
  /** выбранная заявка (карточка раскрыта) — её точки мигают на карте */
  selected: IntakeDTO | null
  /** клик по карточке: раскрыть заявку и показать на карте (null — снять) */
  onSelect: (r: IntakeDTO | null) => void
  onRouteAttracted: (r: IntakeDTO) => void
  onRouteOwn: (r: IntakeDTO) => void
  onNavigate: (tab: 'drafts' | 'own-requests') => void
  /** чип «Требует распределения» подсвечивает все карточки, ждущие распределения */
  flashPending: boolean
}

export default function IntakeFlowWorkspace({
  requests, selected, onSelect, onRouteAttracted, onRouteOwn, onNavigate, flashPending,
}: IntakeFlowWorkspaceProps) {
  // фильтры «наших точек»: какие цвета показываются на карте
  const [show, setShow] = useState({ red: true, yellow: true, green: true })
  // яркость слоя прошлых заказов (выгрузка 1С) — ползунок справа
  const [pastDim, setPastDim] = useState(1)
  // легенда в правой колонке сворачивается и разворачивается
  const [legendOpen, setLegendOpen] = useState(true)
  // раскрытая карточка заявки — единственная, синхронна с выбором на карте
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // календарь выгрузки: период (ISO) или null = край не ограничен
  const [range, setRange] = useState<FlowDateRange>({ from: null, to: null })
  // инструмент рисования области и сама область (круг/контур)
  const [drawMode, setDrawMode] = useState<'circle' | 'polygon' | null>(null)
  const [area, setArea] = useState<MapArea | null>(null)

  const pending = useMemo(() => requests.filter((r) => r.status === 'pending'), [requests])
  const routed = useMemo(() => requests.filter((r) => r.status !== 'pending'), [requests])

  // точки слоя за выбранный период: счётчики и карточки — по реальным рейсам
  // периода (календарь), а не по статичной выгрузке целиком
  const points = useMemo(
    () => aggregateFlowPoints(range.from, range.to),
    [range.from, range.to],
  )
  // число рейсов в периоде (визиты одного рейса имеют общий номер)
  const records = useMemo(
    () => flowRecordsInRange(range.from, range.to),
    [range.from, range.to],
  )

  // города и рейсы по ролям — для счётчиков фильтров (динамика периода)
  const stats = useMemo(() => {
    let red = 0
    let yellow = 0
    let green = 0
    let redCities = 0
    let yellowCities = 0
    let greenCities = 0
    for (const p of points) {
      if (p.red > 0) { red += p.red; redCities += 1 }
      if (p.yellow > 0) { yellow += p.yellow; yellowCities += 1 }
      if (p.green > 0) { green += p.green; greenCities += 1 }
    }
    return { red, yellow, green, redCities, yellowCities, greenCities }
  }, [points])

  // точки выбранного периода внутри области: счётчик для карточки области
  const areaStats = useMemo(() => {
    if (!area) return { inside: 0, total: points.length }
    let inside = 0
    for (const p of points) if (pointInArea(p.lat, p.lng, area)) inside += 1
    return { inside, total: points.length }
  }, [area, points])

  // маркеры слоя: отдельный кружок на роль, в городе с несколькими ролями
  // кружки раскладываются рядом (сдвиг dx) — цвета читаются без смешивания.
  // Календарь ограничивает слой периодом, область — районом; мигающие точки
  // выбранной заявки всегда полные. Статичный слой прошлых заказов затемняется
  // ползунком (dim), мигающие точки выбранной заявки всегда полные
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    points.forEach((p, i) => {
      if (area && !pointInArea(p.lat, p.lng, area)) return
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
          dim: true,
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
        out.push({
          id: 'req-from',
          lat: from.lat,
          lng: from.lng,
          label: selected.fromPoint,
          color: FLOW_YELLOW,
          count: from.point?.yellow ?? 0,
          icon: from.point && from.point.yellow > 0 ? undefined : '•',
          blink: true,
          title: selected.fromPoint,
          subtitle: 'точка погрузки выбранной заявки',
          rows: requestRows(selected),
          note: 'жёлтый мигающий маркер — погрузка этой заявки',
        })
      }
      if (to) {
        out.push({
          id: 'req-to',
          lat: to.lat,
          lng: to.lng,
          label: selected.toPoint,
          color: FLOW_GREEN,
          count: to.point?.green ?? 0,
          icon: to.point && to.point.green > 0 ? undefined : '•',
          blink: true,
          title: selected.toPoint,
          subtitle: 'точка выгрузки выбранной заявки',
          rows: requestRows(selected),
          note: 'зелёный мигающий маркер — выгрузка этой заявки',
        })
      }
    }
    return out
  }, [show.red, show.yellow, show.green, selected, points, area])

  // точки выбранной заявки, которых не нашли на карте
  const missing = useMemo(() => {
    if (!selected) return [] as string[]
    const miss: string[] = []
    if (!resolvePoint(selected.fromPoint)) miss.push(selected.fromPoint)
    if (!resolvePoint(selected.toPoint)) miss.push(selected.toPoint)
    return miss
  }, [selected])

  const toggle = (key: 'red' | 'yellow' | 'green') => setShow((s) => ({ ...s, [key]: !s[key] }))

  // область готова (или снята Esc'ом): сохраняем и гасим инструмент рисования
  const handleArea = useCallback((a: MapArea | null) => {
    setArea(a)
    setDrawMode(null)
  }, [])

  // клик по карточке: раскрыть детали заявки и показать её точки на карте;
  // повторный клик по раскрытой карточке — свернуть и снять с карты.
  // Вместе с выбором слой прошлых заказов приглушается сам — мигающие точки
  // заявки не перекрываются маркерами истории (вернуть можно ползунком)
  const toggleCard = (r: IntakeDTO) => {
    if (selected?.id === r.id && expandedId === r.id) {
      setExpandedId(null)
      onSelect(null)
    } else {
      setExpandedId(r.id)
      onSelect(r)
      if (pastDim === 1) setPastDim(AUTO_DIM)
    }
  }

  const firstPendingId = pending[0]?.id
  let cardIndex = 0

  const periodLabel = `${range.from ? isoToRu(range.from) : FLOW_META.from} — ${range.to ? isoToRu(range.to) : FLOW_META.to}`

  return (
    <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
      {/* ——— слева: карточки заявок «падают» в колонку ——— */}
      <aside className="flex w-full shrink-0 flex-col gap-1.5 xl:w-[336px]">
        <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
          <Inbox className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          Заявки потока · {requests.length}
          {pending.length > 0 && (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
              {pending.length} {pluralRu(pending.length, ['ждёт', 'ждут', 'ждут'])} распределения
            </span>
          )}
        </div>
        <p className="px-1 text-[11px] text-slate-400">
          клик по карточке — детали заявки и её точки мигают на карте
        </p>

        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-0.5">
          {requests.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-6 text-center text-xs leading-relaxed text-slate-400">
              Заявок в потоке пока нет. Нажмите «Демо из 1С» — заявка появится здесь,
              как будто её передал грузовладелец из 1С, или «Добавить заявку» для ручного ввода.
            </div>
          )}
          {pending.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              index={cardIndex++}
              pending
              firstPending={r.id === firstPendingId}
              selected={selected?.id === r.id}
              expanded={expandedId === r.id}
              flash={flashPending}
              missing={selected?.id === r.id ? missing : []}
              onToggle={() => toggleCard(r)}
              onRouteAttracted={() => onRouteAttracted(r)}
              onRouteOwn={() => onRouteOwn(r)}
              onNavigate={() => onNavigate('drafts')}
            />
          ))}
          {routed.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              index={cardIndex++}
              pending={false}
              firstPending={false}
              selected={selected?.id === r.id}
              expanded={expandedId === r.id}
              flash={false}
              missing={selected?.id === r.id ? missing : []}
              onToggle={() => toggleCard(r)}
              onRouteAttracted={() => onRouteAttracted(r)}
              onRouteOwn={() => onRouteOwn(r)}
              onNavigate={() => onNavigate(r.status === 'attracted' ? 'drafts' : 'own-requests')}
            />
          ))}
        </div>
      </aside>

      {/* ——— центр: карта во весь экран ——— */}
      <div className="relative min-h-[420px] min-w-0 flex-1 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
        <ZoneMapView
          markers={markers}
          dim={pastDim}
          maxBounds={RF_BOUNDS}
          minZoom={RF_MIN_ZOOM}
          fitOnce
          cluster
          drawMode={drawMode}
          area={area}
          onAreaChange={handleArea}
        />

        {/* подсказка инструмента рисования области */}
        {drawMode && (
          <div className="absolute left-2.5 top-2.5 z-[800] max-w-[min(92%,420px)] rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] leading-relaxed text-slate-600 shadow-md backdrop-blur">
            {drawMode === 'circle'
              ? 'круг: клик — центр, второй клик — радиус · Esc — снять'
              : 'контур: клики — вершины, двойной клик или клик по первой точке — замкнуть · Esc — снять'}
          </div>
        )}

        {/* выбранная область — плашка поверх карты */}
        {area && !drawMode && (
          <div className="absolute left-2.5 top-2.5 z-[800] flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-md backdrop-blur">
            <span className="font-semibold text-slate-800">
              {area.kind === 'circle'
                ? `круг · R ${Math.round(area.radiusM / 1000)} км`
                : `контур · ${area.points.length} ${pluralRu(area.points.length, ['вершина', 'вершины', 'вершин'])}`}
            </span>
            <span>· {areaStats.inside} {pluralRu(areaStats.inside, ['точка', 'точки', 'точек'])} из {areaStats.total}</span>
            <Button
              variant="ghost" size="sm"
              className="h-6 px-1.5 text-[11px] text-slate-400 hover:text-slate-800"
              onClick={() => setArea(null)}
              title="Снять область — показать весь слой периода"
            >
              снять
            </Button>
          </div>
        )}

        {/* выбранная заявка — плашка поверх карты */}
        {selected && (
          <div className="absolute left-1/2 top-2.5 z-[800] flex max-w-[min(92%,560px)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-200 bg-white/95 px-3 py-1.5 shadow-md backdrop-blur">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Crosshair className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
              Заявка №{selected.number}
            </span>
            <span className="text-xs text-slate-600">
              {selected.fromPoint} → {selected.toPoint} · {selected.cargo}
              {selected.tonnage > 0 ? ` · ${selected.tonnage} т` : ''}
            </span>
            <span className="text-[11px] text-slate-400">точки мигают</span>
            <Button
              variant="ghost" size="sm"
              className="h-6 w-6 p-0 text-slate-400 hover:text-slate-800"
              onClick={() => { onSelect(null); setExpandedId(null) }}
              title="Снять заявку с карты"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </Button>
            {missing.length > 0 && (
              <div className="w-full text-[11px] text-amber-700">без координат на карте: {missing.join(', ')}</div>
            )}
          </div>
        )}
      </div>

      {/* ——— справа: управление картой ——— */}
      <aside className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto xl:w-[292px]">
        {/* календарь выгрузки: период фильтрует слой по реальным рейсам */}
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <CalendarRange className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Календарь выгрузки
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {PERIOD_PRESETS.map((p) => {
                const active = range.from === p.from && range.to === p.to
                return (
                  <Button
                    key={p.label}
                    size="sm" variant={active ? 'default' : 'outline'}
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setRange({ from: p.from, to: p.to })}
                    title={p.from ? `с ${isoToRu(p.from)} по ${isoToRu(p.to ?? FLOW_RANGE.to)}` : 'вся выгрузка 1С'}
                  >
                    {p.label}
                  </Button>
                )
              })}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs">
              <input
                type="date"
                className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
                value={range.from ?? ''}
                min={FLOW_RANGE.from}
                max={FLOW_RANGE.to}
                onChange={(e) => {
                  const v = e.target.value || null
                  setRange((r) => ({ from: v, to: r.to && v && r.to < v ? v : r.to }))
                }}
                aria-label="Начало периода выгрузки"
              />
              <span className="text-slate-400">—</span>
              <input
                type="date"
                className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
                value={range.to ?? ''}
                min={FLOW_RANGE.from}
                max={FLOW_RANGE.to}
                onChange={(e) => {
                  const v = e.target.value || null
                  setRange((r) => ({ from: r.from && v && v < r.from ? v : r.from, to: v }))
                }}
                aria-label="Конец периода выгрузки"
              />
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
              {periodLabel}: {records} {pluralRu(records, ['рейс', 'рейса', 'рейсов'])} · {points.length}{' '}
              {pluralRu(points.length, ['город', 'города', 'городов'])}.
              Слой карты пересобирается по рейсам периода.
            </p>
          </CardContent>
        </Card>

        {/* область на карте: круг или произвольный контур */}
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Lasso className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Область на карте
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button
                size="sm" variant={drawMode === 'circle' ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => { setDrawMode((m) => (m === 'circle' ? null : 'circle')) }}
                title="Клик по карте — центр круга, второй клик — радиус"
              >
                <Circle className="mr-1 h-3.5 w-3.5" aria-hidden />Кругом
              </Button>
              <Button
                size="sm" variant={drawMode === 'polygon' ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => { setDrawMode((m) => (m === 'polygon' ? null : 'polygon')) }}
                title="Клики по карте — вершины контура, двойной клик — замкнуть"
              >
                <Lasso className="mr-1 h-3.5 w-3.5" aria-hidden />Произвольно
              </Button>
              {area && (
                <Button
                  size="sm" variant="ghost"
                  className="h-7 text-xs text-slate-500 hover:text-slate-900"
                  onClick={() => setArea(null)}
                  title="Снять область — слой покажет весь период"
                >
                  <Eraser className="mr-1 h-3.5 w-3.5" aria-hidden />Снять
                </Button>
              )}
            </div>
            {area ? (
              <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                {area.kind === 'circle'
                  ? `круг радиусом ${Math.round(area.radiusM / 1000)} км — на карте остались точки района`
                  : `произвольный контур из ${area.points.length} ${pluralRu(area.points.length, ['вершины', 'вершин', 'вершин'])} — на карте остались точки района`}
                : {areaStats.inside} из {areaStats.total}.
              </p>
            ) : (
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                Обведите район прямо на карте: «кругом» или «произвольно» — слой
                покажет только его точки. Календарь и область действуют вместе.
              </p>
            )}
          </CardContent>
        </Card>

        {/* фильтры: какие типы точек показываются */}
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Точки на карте
              <span className="flex gap-1">
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[10px] text-slate-500" onClick={() => setShow({ red: true, yellow: true, green: true })}>все</Button>
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[10px] text-slate-500" onClick={() => setShow({ red: false, yellow: false, green: false })}>никто</Button>
              </span>
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              <LayerFilterRow
                id="flow-filter-red"
                color={FLOW_RED}
                checked={show.red}
                onToggle={() => toggle('red')}
                title="красные"
                desc="куда поехали со своим проданным металлом (заказчики, 1-й столбец)"
                trips={stats.red}
                cities={stats.redCities}
              />
              <LayerFilterRow
                id="flow-filter-yellow"
                color={FLOW_YELLOW}
                checked={show.yellow}
                onToggle={() => toggle('yellow')}
                title="жёлтые"
                desc="погрузка коммерческим транспортом (3-й столбец)"
                trips={stats.yellow}
                cities={stats.yellowCities}
              />
              <LayerFilterRow
                id="flow-filter-green"
                color={FLOW_GREEN}
                checked={show.green}
                onToggle={() => toggle('green')}
                title="зелёные"
                desc="выгрузка коммерческого транспорта (4-й столбец)"
                trips={stats.green}
                cities={stats.greenCities}
              />
            </div>
          </CardContent>
        </Card>

        {/* ползунок яркости прошлых заказов */}
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <SunDim className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Яркость прошлых заказов
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <Slider
                className="flex-1"
                value={[Math.round(pastDim * 100)]}
                min={15}
                max={100}
                step={5}
                onValueChange={(v) => setPastDim(v[0] / 100)}
                aria-label="Яркость слоя прошлых заказов (выгрузка 1С)"
              />
              <span className="w-10 text-right font-mono text-[11px] text-slate-500">{Math.round(pastDim * 100)}%</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
              Прошлые рейсы из выгрузки 1С — статичный слой. Затемните его, когда смотрите заявку:
              её мигающие точки не перекрываются маркерами истории. При выборе заявки слой
              приглушается сам — верните ползунком, если он нужен ярко.
            </p>
            {pastDim < 1 && (
              <Button
                variant="ghost" size="sm" className="mt-1 h-6 px-2 text-[11px] text-slate-500"
                onClick={() => setPastDim(1)}
                title="Вернуть полную яркость слою прошлых заказов"
              >
                вернуть полную яркость
              </Button>
            )}
          </CardContent>
        </Card>

        {/* легенда — сворачивается и разворачивается */}
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-3">
            <button
              type="button"
              className="flex w-full items-center justify-between text-xs font-semibold text-slate-700"
              onClick={() => setLegendOpen((v) => !v)}
              aria-expanded={legendOpen}
              title={legendOpen ? 'Скрыть легенду' : 'Показать легенду'}
            >
              Легенда
              <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${legendOpen ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {legendOpen && (
              <div className="mt-2 flex flex-col gap-1.5 text-[11px] leading-relaxed text-slate-500">
                <div className="flex gap-1.5">
                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FLOW_RED }} aria-hidden />
                  <span>куда изначально поехали со своим проданным металлом — заказчики (1-й столбец; в основном Москва и центр России).</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FLOW_YELLOW }} aria-hidden />
                  <span>точки погрузки коммерческим транспортом (3-й столбец).</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: FLOW_GREEN }} aria-hidden />
                  <span>точки выгрузки коммерческого транспорта (4-й столбец; в основном Краснодарский край — «обратка» возвращается к заводу).</span>
                </div>
                <div className="flex gap-1.5">
                  <Factory className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
                  <span>АЭМЗ (Абинск) — завод: сюда возвращается коммерческая «обратка», отсюда уходит металл заказчикам.</span>
                </div>
                <div className="flex gap-1.5">
                  <Crosshair className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                  <span>мигающие маркеры — точки выбранной заявки (жёлтый — погрузка, зелёный — выгрузка).</span>
                </div>
                <p className="mt-1 border-t border-slate-100 pt-1.5 text-slate-400">
                  В городе несколько ролей — кружки стоят рядом, число в кружке — рейсов через точку
                  за выбранный период. На далёких зумах соседи сливаются в кластер — приблизьте,
                  чтобы разделить. Мелкие населённые пункты стоят приблизительно.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* данные слоя и ограничение обзора */}
        <Card className="border-slate-200/70 bg-slate-50/50 shadow-sm">
          <CardContent className="p-3 text-[11px] leading-relaxed text-slate-400">
            <div>
              выгрузка 1С: {FLOW_META.from} — {FLOW_META.to} · {FLOW_META.records}{' '}
              {pluralRu(FLOW_META.records, ['рейс', 'рейса', 'рейсов'])}
              {range.from || range.to ? ` · в периоде ${periodLabel}: ${records}` : ''}
            </div>
            <div className="mt-1">
              без координат: {FLOW_META.unresolved.join(', ')} — когда включится интеграция
              с 1С, статичный слой заменят живые заявки.
            </div>
            <div className="mt-1.5 flex gap-1.5 text-slate-500">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              за пределы РФ не катаемся — обзор карты ограничен рамкой России.
            </div>
          </CardContent>
        </Card>
      </aside>
    </div>
  )
}
