'use client'

/**
 * «АЭМЗ поток» — рабочее место логиста на одном экране:
 *  — слева карточки заявок: приезжают «падением» сверху, клик раскрывает
 *    детали заявки и показывает её точки на карте мигающими маркерами;
 *  — в центре карта во весь экран (Leaflet через /api/map-tile);
 *  — управление картой — панель значков НАД картой: календарь выгрузки
 *    (период), область (круг/контур), роли точек, яркость прошлых заказов
 *    и легенда-попап. Объяснительных текстов нет — подсказки в title.
 *
 * Три типа точек по столбцам выгрузки 1С (lib/intake-flow-map-data.ts);
 * цвета ролей — по доктрине палитры платформы (lib/palette.ts):
 *  — тёмный сланец — куда изначально поехали со своим проданным металлом:
 *    заказчик металла (1-й столбец) — в основном Москва и центр России
 *    (нормальный поток продаж, НЕ красная «авария»);
 *  — sky (голубой) — точка погрузки коммерческим транспортом (3-й столбец);
 *  — teal (бирюзовый) — точка выгрузки коммерческого транспорта (4-й столбец) —
 *    в основном Краснодарский край: «обратка» возвращается на юг к заводу
 *    (как роль «выгрузка» во всём разделе собственного транспорта).
 *
 * Размер кружка — по числу рейсов (больше число — больше кружок, меньше —
 * меньше; lib/pin-scale.ts); в городе с несколькими ролями кружки
 * раскладываются в ряд по своим размерам. Заявки из 1С грузятся на заводе
 * АЭМЗ (Абинск) — мигает ОДНА СИНЯЯ точка заявки (выгрузка): погрузка «не
 * на заводе» — редкий случай со второй точкой. Ручные заявки — обе точки.
 * Подсветка выбранной карточки — всегда СИНЯЯ (FLOW_SELECT), цвет слоя —
 * свой: выбор не перекрашивает роли, он «дышит» поверх них (glow 15%).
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
  ArrowRight, CalendarDays, CalendarRange, ChevronDown, Circle, Container, Copy, Crosshair,
  Factory, FilePen, History, Hourglass, Inbox, Info, Lasso, ListTree, MapPin, Maximize2,
  MessageSquareText, Package, Pencil, Route, Sun, SunDim, Tractor, Truck, UserRound, Wallet, X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { StatusIcon } from '@/components/platform/common'
import {
  aggregateFlowPoints, flowRecordsInRange, FLOW_EXTRA_COORDS, FLOW_GEO, FLOW_POINTS,
  FLOW_RANGE, isoToRu, type FlowDateRange, type FlowPoint,
} from '@/lib/intake-flow-map-data'
import { FLOW_VISITS } from '@/lib/intake-flow-trips'
import type { IntakeDTO } from '@/lib/types'
import type { MapArea, ZoneMarker, ZoneMarkerItem } from '@/components/platform/zone-map-view'
import { pointInArea } from '@/lib/map-area'
import { pinSize } from '@/lib/pin-scale'
import { kmBetween } from '@/lib/kontur/planner'
import { resolveGeoPoint } from '@/lib/geo-point'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import { UnifiedCodeBadge, UnifiedSpine } from '@/components/platform/unified-spine'
import {
  CrewInfoMapBody, DriverPanel, InfoField, SquareMapBox, SpreadSection, UnitPanel, orDash,
} from '@/components/kontur/proto/card-spread'
import { CardLogsWindow, type CardLogEntry } from '@/components/kontur/proto/card-logs'
import { PointsMiniMap, type MiniFlowSpec, type MiniPoint } from '@/components/platform/points-mini-map'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

// Цвета ролей — по доктрине палитры платформы (lib/palette.ts):
// свой металл — тёмный нейтрал (это нормальный поток продаж, НЕ авария),
// погрузка коммерческих — sky «потенциал нового плеча», выгрузка — teal,
// как роль «выгрузка» во всём разделе собственного транспорта.
// Ключи red/yellow/green — исторические идентификаторы ролей в
// lib/intake-flow-map-data.ts (счётчики точек); цвет они уже не несут.
const FLOW_RED = '#1e293b' // куда поехали со своим проданным металлом (заказчик) — тёмный сланец
const FLOW_YELLOW = '#0ea5e9' // погрузка коммерческим транспортом — sky (потенциал)
const FLOW_GREEN = '#0d9488' // выгрузка коммерческого транспорта — teal (роль «выгрузка»)
const FLOW_SELECT = '#2563eb' // мигающая точка выбранной заявки — синяя (как выбранный заказ в «Заказах»)

/** Роли точек — короткие подписи для значков (title) и легенды */
const ROLE_HINT = {
  red: 'свой металл — заказчикам',
  yellow: 'погрузка коммерческих',
  green: 'выгрузка коммерческих',
} as const

// ——— СЛОЙ ЗАЯВОК ПОТОКА: визуальное различие по источнику и судьбе заявки ———
// директива диспетчерской: заявки видны на карте СРАЗУ (не только при выборе
// карточки) и различаются: сами добавили / пришли по API / уже взяли в работу.
// Цвета не совпадают с ролями слоя 1С (slate/sky/teal) и с синим выбором.
const REQ_MANUAL_COLOR = '#6366f1' // индиго — заявка добавлена вручную (сами)
const REQ_API_COLOR = '#8b5cf6' // фиолетовый — заявка пришла по API (автоприём)
const REQ_DEMO_COLOR = '#64748b' // серо-синий — демо-приём из 1С (проверка канала)
const REQ_TAKEN_COLOR = '#059669' // изумрудный — заявку взяли в работу (привлечённый/собственный)

/** Цвет маркера заявки: судьба (взяли) важнее источника */
function reqColor(r: IntakeDTO): string {
  if (r.status === 'attracted' || r.status === 'own') return REQ_TAKEN_COLOR
  if (r.source === 'manual') return REQ_MANUAL_COLOR
  if (r.source === 'api') return REQ_API_COLOR
  return REQ_DEMO_COLOR
}

/** Подпись судьбы заявки для маркера и легенды */
function reqKindLabel(r: IntakeDTO): string {
  if (r.status === 'attracted') return 'взяли — привлечённый транспорт'
  if (r.status === 'own') return 'взяли — собственный парк'
  if (r.source === 'manual') return 'добавили сами'
  if (r.source === 'api') return 'пришла по API'
  return 'демо из 1С'
}
const ROLE_COLOR: Record<keyof typeof ROLE_HINT, string> = {
  red: FLOW_RED, yellow: FLOW_YELLOW, green: FLOW_GREEN,
}

/** «За пределы РФ мы не катаемся»: рамка рабочего пояса перевозок —
 * Кубань и Кавказ на юге, Москва и Петербург на севере, Урал на востоке */
const RF_BOUNDS: [[number, number], [number, number]] = [[40.5, 24], [62.5, 67]]
/** минимальный зум: не даём уйти «в целый мир» за рамкой России */
const RF_MIN_ZOOM = 5

/** Автоприглушение слоя прошлых заказов при выборе заявки */
const AUTO_DIM = 0.35

/** Статус заявки потока — ЗНАЧОК в шапке карточки (слово — при наведении):
 *  ждёт — песочные часы, ушла в привлечённый — документ, в собственный — машина */
const STATUS_META: Record<string, { dot: string; icon: LucideIcon; label: string }> = {
  pending: { dot: 'bg-amber-500', icon: Hourglass, label: 'ждёт распределения' },
  attracted: { dot: 'bg-blue-500', icon: FilePen, label: 'в черновиках привлечённого' },
  own: { dot: 'bg-emerald-600', icon: Truck, label: 'в заказах собственного парка' },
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

/** Точка заявки (from/to): координаты из слоя или дополнительного словаря.
 *  Адрес произвольной формы «г Краснодар, ул. Строителей, 12» ищется по ВСЕМ
 *  сегментам (город может быть и первым сегментом — адрес пишется от региона
 *  к улице) и в общем справочнике платформы (CITY_POINTS + точки маршрутов):
 *  без этого ручные заявки с адресом выгрузки не находили точку на карте. */
function resolvePoint(name: string): { lat: number; lng: number; point?: FlowPoint } | null {
  const n = norm(name)
  if (POINT_INDEX.has(n)) {
    const p = POINT_INDEX.get(n)!
    return { lat: p.lat, lng: p.lng, point: p }
  }
  if (FLOW_EXTRA_COORDS[n]) return FLOW_EXTRA_COORDS[n]
  // сегменты адреса: «Краснодар, ул. Строителей» → «Краснодар», «ул. Строителей»;
  // «Краснодарский край, Динской р-н, Динск» → последний сегмент «Динск»
  const segments = n.split(',').map((s) => s.trim()).filter(Boolean)
  for (const seg of [segments[0], segments[segments.length - 1]]) {
    if (!seg) continue
    if (POINT_INDEX.has(seg)) {
      const p = POINT_INDEX.get(seg)!
      return { lat: p.lat, lng: p.lng, point: p }
    }
    if (FLOW_EXTRA_COORDS[seg]) return FLOW_EXTRA_COORDS[seg]
  }
  // общий справочник платформы: города и точки, которых нет в выгрузке 1С
  // (Москва и другие центры выгрузок) — по ним строятся точки заказов и карт
  const geo = resolveGeoPoint(name)
  if (geo) return { lat: geo.lat, lng: geo.lng }
  return null
}

/** Завод АЭМЗ (Абинск) — координаты из слоя: погрузка заявок из 1С
 * происходит на заводе, поэтому точка погрузки заявке из 1С не нужна —
 * на карте уже стоит значок «АЭ». Допуск ~5 км покрывает и подписи
 * «Абинск» / «Абинский ЭМЗ» из дополнительного словаря координат */
const FACTORY_POINT = POINT_INDEX.get(norm('АЭМЗ (Абинск)'))
function nearFactory(p: { lat: number; lng: number }): boolean {
  if (!FACTORY_POINT) return false
  return Math.abs(p.lat - FACTORY_POINT.lat) < 0.05 && Math.abs(p.lng - FACTORY_POINT.lng) < 0.05
}
/** Заявка пришла из 1С: демо-приём сейчас, API-интеграция потом */
const is1CSource = (r: IntakeDTO): boolean => r.source === 'demo' || r.source === 'api'

/** Разбор строки выгрузки 1С: «04.09.2026 · Отцепные массы: Боровичи — АЭМЗ»
 *  → дата / груз / маршрут — для кнопок-рейсов и карточки рейса из истории */
function parseSample(s: string): { date: string; cargo: string; route: string } {
  const [d = '', rest = ''] = s.split(' · ')
  const ci = rest.indexOf(': ')
  return {
    date: d,
    cargo: ci >= 0 ? rest.slice(0, ci) : rest,
    route: ci >= 0 ? rest.slice(ci + 2) : '',
  }
}

/** роль маркера → роль визита в выгрузке 1С (red=0, yellow=1, green=2) */
const ROLE_VISIT: Record<'red' | 'yellow' | 'green', 0 | 1 | 2> = { red: 0, yellow: 1, green: 2 }

/** Роль визита — подпись и цвет для карточки рейса и кнопок */
const VISIT_ROLE_META: Record<0 | 1 | 2, { label: string; color: string }> = {
  0: { label: 'выгрузка металла у заказчика', color: FLOW_RED },
  1: { label: 'погрузка коммерческим транспортом', color: FLOW_YELLOW },
  2: { label: 'выгрузка коммерческого транспорта', color: FLOW_GREEN },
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
  { label: 'всё', from: null, to: null },
  { label: 'мес', from: minusMonths(FLOW_RANGE.to, 1), to: FLOW_RANGE.to },
  { label: '3 мес', from: minusMonths(FLOW_RANGE.to, 3), to: FLOW_RANGE.to },
  { label: '6 мес', from: minusMonths(FLOW_RANGE.to, 6), to: FLOW_RANGE.to },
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
  /** закреплённая точка профиля — к ней считается «до точки N км» в карточке */
  anchorLabel?: string
  onToggle: () => void
  onRouteAttracted: () => void
  onRouteOwn: () => void
  onNavigate: () => void
  /** дублирование: окно создания новой заявки с предзаполненными данными */
  onDuplicate: () => void
  /** правка заявки до распределения — только у кого есть право intake:edit */
  canEdit: boolean
  onEdit: () => void
  /** «Подробнее» — третий уровень детализации: полное досье заявки в окне */
  onDetails: () => void
}

/** Карточка заявки: ТРИ УРОВНЯ ДЕТАЛИЗАЦИИ.
 *  1 (закрыта) — совсем короткая: маршрут, груз, тонна, ставка, дата.
 *  2 (клик) — чуть больше: заказчик, судьба, короткий комментарий + кнопка
 *     «Подробнее» и действия по распределению.
 *  3 («Подробнее») — полное досье заявки в окне (RequestDetailsDialog).
 * Клик по карточке раскрывает её и выбирает заявку на карте (точки мигают).
 * Заявка потока — общая очередь на распределение: никаких закреплений за
 * человеком в разделе нет (закреплённый человек = собственный транспорт). */
function RequestCard({
  r, index, pending, firstPending, selected, expanded, flash, missing, anchorLabel, onToggle, onRouteAttracted, onRouteOwn, onNavigate, onDuplicate, canEdit, onEdit, onDetails,
}: RequestCardProps) {
  const status = STATUS_META[r.status] ?? { dot: 'bg-slate-400', icon: Hourglass, label: r.status }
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
            <StatusIcon dot="bg-amber-500" icon={Hourglass} label="ждёт распределения" className="ml-auto" />
          ) : (
            <StatusIcon dot={status.dot} icon={status.icon} label={status.label} className="ml-auto" />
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
            {pending && anchorLabel && (
              <>
                <dt className="text-slate-400">до точки</dt>
                <dd>{kmBetween(r.toPoint, anchorLabel) != null ? `${kmBetween(r.toPoint, anchorLabel)} км — выгрузка → закреплённая точка «${anchorLabel}»` : '—'}</dd>
              </>
            )}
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
                <dd className="truncate text-slate-700" title={r.comment}>{r.comment}</dd>
              </>
            )}
          </dl>

          {missing.length > 0 && (
            <div className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
              без координат: {missing.join(', ')}
            </div>
          )}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Button
              size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-600 hover:text-slate-900"
              onClick={onDetails}
              title="Стандартизированная карточка заявки: состав, полная информация, карта маршрута, статусы и логи — как в заказах и рейсах"
            >
              <Maximize2 className="mr-1 h-3 w-3" aria-hidden />Подробнее
            </Button>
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
                {canEdit && (
                  <Button
                    size="sm" variant="outline" className="h-7 text-xs"
                    onClick={onEdit}
                    title="Исправить поля заявки — доступно до распределения (право «Правка заявок потока»)"
                  >
                    <Pencil className="mr-1 h-3 w-3" aria-hidden />Изменить
                  </Button>
                )}
              </>
            ) : (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900" onClick={onNavigate}>
                {r.status === 'attracted' ? 'Открыть черновики' : 'Открыть заказы'}
                <ArrowRight className="ml-1 h-3 w-3" aria-hidden />
              </Button>
            )}
            <Button
              size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900"
              onClick={onDuplicate}
              title="Открыть мастер создания заявки с данными этой — выберите контур и подтвердите"
            >
              <Copy className="mr-1 h-3 w-3" aria-hidden />Дублировать
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ——— «Подробнее»: СТАНДАРТИЗИРОВАННАЯ КАРТОЧКА заявки (третий уровень
// детализации) — та же раскладка, что у заказов и рейсов: слева состав
// (водитель, тягач, прицеп — до распределения честные заглушки «не
// назначен»), в центре полная информация о перевозке, справа квадратная
// карта маршрута; ниже — статусы позвоночником единой системы и одно окно
// логов (новые записи сверху). Что есть — то полное, чего нет — пусто:
// заявка потока «показывает себя» будущим заказом платформы.

function RequestDetailsDialog({
  r, pending, anchorLabel, onClose, onRouteAttracted, onRouteOwn, onNavigate, onDuplicate, canEdit, onEdit,
}: {
  r: IntakeDTO
  pending: boolean
  anchorLabel: string
  onClose: () => void
  onRouteAttracted: () => void
  onRouteOwn: () => void
  onNavigate: (tab: 'drafts' | 'own-requests') => void
  onDuplicate: () => void
  canEdit: boolean
  onEdit: () => void
}) {
  const status = STATUS_META[r.status] ?? { dot: 'bg-slate-400', icon: Hourglass, label: r.status }
  const km = kmBetween(r.fromPoint, r.toPoint)
  const cost = r.rate != null && r.tonnage > 0 ? Math.round(r.rate * r.tonnage) : null
  const kmAnchor = pending ? kmBetween(r.toPoint, anchorLabel) : null
  // единый код: 10 — ждёт распределения (очередь), 20 — распределена
  const code = pending ? 10 : 20
  const track: 'queue' | 'own' | 'attracted' = r.status === 'own' ? 'own' : r.status === 'attracted' ? 'attracted' : 'queue'

  // квадратная карта маршрута: точки погрузки и выгрузки (координаты —
  // общий словарь потока); адрес без координат — честно в подпись под картой
  const routeMap = useMemo(() => {
    const points: MiniPoint[] = []
    const missing: string[] = []
    const add = (raw: string, icon: string, color: string, subtitle: string) => {
      if (!raw) return
      const geo = resolvePoint(raw)
      if (!geo) {
        missing.push(raw)
        return
      }
      const id = `ip-${icon}-${geo.lat.toFixed(3)}-${geo.lng.toFixed(3)}`
      if (!points.some((p) => p.id === id)) {
        points.push({
          id, lat: geo.lat, lng: geo.lng, label: raw, color, icon, title: raw, subtitle,
          rows: [subtitle, r.cargo, r.tonnage > 0 ? `${r.tonnage} т · ${r.truckType}` : r.truckType],
        })
      }
    }
    add(r.fromPoint, 'П', '#2563eb', 'погрузка')
    add(r.toPoint, 'В', '#0d9488', 'выгрузка')
    const flows: MiniFlowSpec[] = points.length >= 2 && points[0].id !== points[points.length - 1].id
      ? [{ id: 'if-req', fromId: points[0].id, toId: points[points.length - 1].id, color: '#2563eb', count: 1, title: `${r.fromPoint} → ${r.toPoint}` }]
      : []
    return { points, flows, missing }
  }, [r.fromPoint, r.toPoint, r.cargo, r.tonnage, r.truckType])

  // окно логов: что известно о жизни заявки — новые записи сверху
  const logEntries = useMemo<CardLogEntry[]>(() => {
    const entries: CardLogEntry[] = []
    if (r.routedAt) {
      entries.push({
        id: 'routed', at: r.routedAt, code: 20, kind: 'status',
        title: `Заявка распределена — ${status.label}`,
        detail: r.targetNumber ? `заказ №${r.targetNumber}` : null,
        actor: r.routedBy ?? '—',
      })
    }
    entries.push({
      id: 'created', at: r.createdAt, code: 10, kind: 'status',
      title: 'Заявка заведена в «АЭМЗ поток»',
      detail: `источник: ${SOURCE_LABEL[r.source] ?? r.source}`,
      actor: SOURCE_LABEL[r.source] ?? r.source,
    })
    return entries
  }, [r, status.label])

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="flex max-h-[94dvh] max-w-[1240px] flex-col gap-4 overflow-y-auto p-5 sm:max-w-[1240px]">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-lg">
            <span className="font-mono text-base font-bold text-slate-900">№&thinsp;{r.number}</span>
            <UnifiedCodeBadge code={code} title={`${code} · ${UNIFIED_STATUSES[code].label}`} />
            <span className="text-sm font-medium text-slate-700">{pending ? 'ждёт распределения' : status.label}</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600" title="Источник заявки">
              {SOURCE_LABEL[r.source] ?? r.source}
            </span>
          </DialogTitle>
          <DialogDescription>
            Стандартная карточка платформы: состав, полная информация, карта маршрута, статусы и логи
          </DialogDescription>
        </DialogHeader>

        {/* состав слева (заглушки до распределения) · полная информация
            в центре · квадратная карта маршрута справа */}
        <CrewInfoMapBody
          crew={
            <>
              <DriverPanel
                driverId={null}
                fullName="Водитель не назначен"
                emptyNote="Водитель появится после распределения заявки и планирования состава"
              />
              <UnitPanel
                title="Тягач"
                icon={Tractor}
                unitKind="truck"
                unitId={null}
                photoTitle=""
                lines={null}
                emptyNote="После планирования здесь появятся марка, номер и фото из базы"
              />
              <UnitPanel
                title="Прицеп"
                icon={Container}
                unitKind="trailer"
                unitId={null}
                photoTitle=""
                lines={null}
                emptyNote="После планирования здесь появятся тип, номер и фото из базы"
              />
            </>
          }
          info={
            <>
              <SpreadSection title="Заказ и стоимость" icon={Wallet}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <InfoField label="Номер заявки">
                    <span className="font-mono font-semibold">№&thinsp;{r.number}</span>
                  </InfoField>
                  <InfoField label="Заказчик">{orDash(r.customer)}</InfoField>
                  <InfoField label="Источник">{orDash(SOURCE_LABEL[r.source] ?? r.source)}</InfoField>
                  <InfoField label="Ставка, ₽/т">
                    {r.rate != null
                      ? <span className="tabular-nums">{r.rate.toLocaleString('ru-RU')} ₽/т</span>
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Стоимость перевозки">
                    {cost != null
                      ? <span className="font-semibold tabular-nums">≈ {cost.toLocaleString('ru-RU')} ₽</span>
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Расстояние">
                    {km != null
                      ? <span className="tabular-nums">≈ {km.toLocaleString('ru-RU')} км</span>
                      : orDash(null)}
                  </InfoField>
                </dl>
              </SpreadSection>

              <SpreadSection title="Маршрут и график" icon={Route}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                      <MapPin className="h-3 w-3" aria-hidden />Погрузка (точка А)
                    </div>
                    <div className="text-sm font-medium leading-snug text-slate-900">{r.fromPoint || '—'}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {[
                        r.loadDate && r.loadDate !== '—' ? `дата ${r.loadDate}` : '',
                        r.loadWindow && r.loadWindow !== '—' ? `окно ${r.loadWindow}` : '',
                      ].filter(Boolean).join(' · ') || 'срок не указан'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                      <MapPin className="h-3 w-3" aria-hidden />Выгрузка (точка Б)
                    </div>
                    <div className="text-sm font-medium leading-snug text-slate-900">{r.toPoint || '—'}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {kmAnchor != null
                        ? `выгрузка → закреплённая точка «${anchorLabel}» — ${kmAnchor} км`
                        : 'точка доставки груза'}
                    </div>
                  </div>
                </div>
              </SpreadSection>

              <SpreadSection title="Груз и транспорт" icon={Package}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <InfoField label="Груз">{orDash(r.cargo)}</InfoField>
                  <InfoField label="Вес груза">
                    {r.tonnage > 0
                      ? <span className="tabular-nums">{r.tonnage.toLocaleString('ru-RU')} т</span>
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Тип ТС (кузов)">{orDash(r.truckType)}</InfoField>
                </dl>
              </SpreadSection>

              <SpreadSection title="Заказчик и менеджер" icon={UserRound}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <InfoField label="Заказчик">{orDash(r.customer)}</InfoField>
                  <InfoField label="Менеджер">{orDash(r.managerName ?? null)}</InfoField>
                  <InfoField label="Телефон">
                    {r.managerPhone
                      ? <a className="tabular-nums text-blue-700 hover:underline" href={`tel:${r.managerPhone.replace(/[^\d+]/g, '')}`}>{r.managerPhone}</a>
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Почта">
                    {r.managerEmail
                      ? <a className="break-all text-blue-700 hover:underline" href={`mailto:${r.managerEmail}`}>{r.managerEmail}</a>
                      : orDash(null)}
                  </InfoField>
                </dl>
              </SpreadSection>

              <SpreadSection title="Судьба заявки" icon={FilePen}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                  <InfoField label="Статус">{pending ? 'ждёт распределения' : status.label}</InfoField>
                  <InfoField label="Ушла в">
                    {!pending
                      ? `${status.label}${r.targetNumber ? ` · №${r.targetNumber}` : ''}`
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Распределил">
                    {r.routedBy
                      ? `${r.routedBy}${r.routedAt ? ` · ${fmtRouted(r.routedAt)}` : ''}`
                      : orDash(null)}
                  </InfoField>
                  <InfoField label="Создана">{orDash(fmtCreated(r.createdAt))}</InfoField>
                  <InfoField label="Обновлена">{orDash(fmtCreated(r.updatedAt))}</InfoField>
                  <InfoField label="Источник">{orDash(SOURCE_LABEL[r.source] ?? r.source)}</InfoField>
                </dl>
              </SpreadSection>

              <SpreadSection title="Комментарий" icon={MessageSquareText}>
                {r.comment ? (
                  <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-2.5 text-sm leading-relaxed text-slate-700">{r.comment}</div>
                ) : (
                  <div className="text-sm text-slate-400">Комментарий не задан</div>
                )}
              </SpreadSection>
            </>
          }
          map={
            <div className="flex h-full flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  Маршрут заявки на карте
                </span>
                <span className="text-xs text-slate-400">
                  {routeMap.points.length > 0 ? 'точки погрузки и выгрузки' : 'координаты заявки неизвестны'}
                </span>
              </div>
              <SquareMapBox>
                <PointsMiniMap points={routeMap.points} flows={routeMap.flows} height="fill" missing={routeMap.missing} />
              </SquareMapBox>
            </div>
          }
        />

        {/* статусы — позвоночник единой системы (как в карточках заказов) */}
        <section aria-label="Статусы" className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <ListTree className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Статусы
          </div>
          <UnifiedSpine code={code} track={track} />
        </section>

        {/* логи: одно окно всех изменений по заявке — новые записи сверху */}
        <section aria-label="Логи" className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <History className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Логи
            <span className="font-normal normal-case tracking-normal">все изменения по заявке · новые сверху</span>
          </div>
          <CardLogsWindow entries={logEntries} />
        </section>

        <DialogFooter className="flex-wrap gap-2">
          {pending ? (
            <>
              <Button
                size="sm" variant="outline"
                onClick={onRouteAttracted}
                title="Создать черновик заявки в «Черновиках заявок» привлечённого транспорта"
              >
                <FilePen className="mr-1 h-3.5 w-3.5" aria-hidden />В привлечённый
              </Button>
              <Button
                size="sm"
                onClick={onRouteOwn}
                title="Создать заказ в «Заказах» собственного парка — можно сразу назначить состав к окну погрузки"
              >
                <Truck className="mr-1 h-3.5 w-3.5" aria-hidden />В собственный
              </Button>
              {canEdit && (
                <Button
                  size="sm" variant="outline"
                  onClick={onEdit}
                  title="Исправить поля заявки — доступно до распределения (право «Правка заявок потока»)"
                >
                  <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />Изменить
                </Button>
              )}
            </>
          ) : (
            <Button
              size="sm" variant="outline"
              onClick={() => onNavigate(r.status === 'attracted' ? 'drafts' : 'own-requests')}
              title="Перейти в раздел, где живет заказ этой заявки"
            >
              {r.status === 'attracted' ? 'Открыть черновики' : 'Открыть заказы'}
              <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
            </Button>
          )}
          <Button
            size="sm" variant="ghost" className="text-slate-500 hover:text-slate-900"
            onClick={onDuplicate}
            title="Открыть мастер создания заявки с данными этой — выберите контур и подтвердите"
          >
            <Copy className="mr-1 h-3.5 w-3.5" aria-hidden />Дублировать
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  /** дублирование: открыть окно создания заявки с данными существующей */
  onDuplicate: (r: IntakeDTO) => void
  /** правка заявки до распределения (право intake:edit) — кнопка «Изменить» */
  canEditIntake: boolean
  onEdit: (r: IntakeDTO) => void
  /** чип «Требует распределения» подсвечивает все карточки, ждущие распределения */
  flashPending: boolean
  /** закреплённая точка профиля — якорь потока (по умолчанию завод АЭМЗ):
   *  значок на карте, «до точки N км» в карточках заявк */
  anchorPoint?: string | null
}

export default function IntakeFlowWorkspace({
  requests, selected, onSelect, onRouteAttracted, onRouteOwn, onNavigate, onDuplicate, canEditIntake, onEdit, flashPending, anchorPoint,
}: IntakeFlowWorkspaceProps) {
  // фильтры «наших точек»: какие цвета показываются на карте
  const [show, setShow] = useState({ red: true, yellow: true, green: true })
  // слой заявок потока: заявки на карте всегда (не только при выборе карточки)
  const [showRequests, setShowRequests] = useState(true)
  // яркость слоя прошлых заказов (выгрузка 1С) — ползунок справа
  const [pastDim, setPastDim] = useState(1)
  // легенда в правой колонке сворачивается и разворачивается
  const [legendOpen, setLegendOpen] = useState(false)
  // раскрытая карточка заявки — единственная, синхронна с выбором на карте
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // распределённые заявки СКРЫТЫ (директива: ушли — не захламляют экран
  // логиста); посмотреть при желании можно тумблером под очередью
  const [showRouted, setShowRouted] = useState(false)
  // «Подробнее» — полное досье заявки в окне (третий уровень детализации)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  // календарь выгрузки: период (ISO) или null = край не ограничен
  const [range, setRange] = useState<FlowDateRange>({ from: null, to: null })
  // инструмент рисования области и сама область (круг/контур)
  const [drawMode, setDrawMode] = useState<'circle' | 'polygon' | null>(null)
  const [area, setArea] = useState<MapArea | null>(null)
  // рейс из истории 1С: клик по кнопке рейса в попапе точки (или по кружку
  // «паутинки») открывает карточку рейса — что показано на карте, связано
  // с историей: в заказ можно «зайти» прямо с точки
  const [tripOpen, setTripOpen] = useState<number | null>(null)
  // наведение вида из карточки рейса: «Показать на карте» — карта едет к точке
  const [focusView, setFocusView] = useState<{ lat: number; lng: number; ts: number } | null>(null)

  const pending = useMemo(() => requests.filter((r) => r.status === 'pending'), [requests])
  const routed = useMemo(() => requests.filter((r) => r.status !== 'pending'), [requests])
  // заявка в окне «Подробнее» (третий уровень детализации карточки)
  const details = useMemo(() => requests.find((x) => x.id === detailsId) ?? null, [requests, detailsId])

  // точки рейса из истории (клик по кнопке в попапе точки): все визиты рейса —
  // с датой, грузом и ролью каждой точки; из карточки можно показать рейс на карте
  const tripVisits = useMemo(
    () => (tripOpen == null ? [] : FLOW_VISITS.filter((v) => v.t === tripOpen)),
    [tripOpen],
  )

  // закреплённая точка профиля — якорь потока (по умолчанию завод АЭМЗ):
  // значок и заметка на карте, «до точки N км» в карточках заявок. Выбор
  // пользователя, закрепление за профилем — у каждого логиста свой якорь.
  const anchorLabel = useMemo(() => {
    const raw = (anchorPoint ?? '').trim()
    if (!raw) return 'АЭМЗ (Абинск)'
    const resolved = resolvePoint(raw)
    return resolved?.point?.label ?? raw
  }, [anchorPoint])
  const anchorIsFactory = anchorLabel === 'АЭМЗ (Абинск)'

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

  // маркеры слоя: отдельный кружок на роль; размер кружка — по числу
  // рейсов (lib/pin-scale). В городе с несколькими ролями кружки
  // раскладываются в ряд ПО СВОИМ РАЗМЕРАМ (сдвиг dx) — крупный кружок
  // не наезжает на соседа, цвета читаются без смешивания. Календарь
  // ограничивает слой периодом, область — районом; мигающие точки
  // выбранной заявки всегда полные. Статичный слой прошлых заказов
  // затемняется ползунком (dim), мигающие точки — всегда полные
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    points.forEach((p, i) => {
      if (area && !pointInArea(p.lat, p.lng, area)) return
      const isFactory = p.label === anchorLabel
      // размер кружка роли: значок якоря не мельче 34 px
      const roles: { key: string; count: number; color: string; name: string; size: number }[] = []
      if (show.red && p.red > 0) roles.push({ key: 'red', count: p.red, color: FLOW_RED, name: 'выгрузка металла у заказчика', size: pinSize(p.red) })
      if (show.yellow && p.yellow > 0) roles.push({ key: 'yellow', count: p.yellow, color: FLOW_YELLOW, name: 'погрузка коммерческим транспортом', size: pinSize(p.yellow) })
      if (show.green && p.green > 0) roles.push({ key: 'green', count: p.green, color: FLOW_GREEN, name: 'выгрузка коммерческого транспорта', size: isFactory ? Math.max(34, pinSize(p.green)) : pinSize(p.green) })
      // ряд кружков города: ширина по размерам + зазор, ряд центрируется
      const ROW_GAP = 6
      let cursor = -(roles.reduce((s, r) => s + r.size, 0) + ROW_GAP * (roles.length - 1)) / 2
      roles.forEach((role) => {
        const dx = Math.round(cursor + role.size / 2)
        cursor += role.size + ROW_GAP
        // рейсы этой роли точки — КНОПКИ попапа («зайти в заказ из истории»):
        // клик по рейсу открывает карточку из истории 1С — карта связана
        // с историей, заказы не просто показываются строками
        const roleVisits = p.visits.filter((v) => v.r === ROLE_VISIT[role.key as 'red' | 'yellow' | 'green'])
        const tripItems: ZoneMarkerItem[] = roleVisits.map((v) => {
          const parts = parseSample(v.s)
          return {
            id: `flow-trip-${v.t}`,
            label: `${parts.date} · ${parts.cargo}`,
            sub: parts.route || v.s,
            color: role.color,
            payload: String(v.t),
          }
        })
        out.push({
          id: `flow-${i}-${role.key}`,
          lat: p.lat,
          lng: p.lng,
          label: p.label,
          color: role.color,
          count: role.count,
          dx,
          dim: true,
          icon: isFactory && role.key === 'green' ? (anchorIsFactory ? 'АЭ' : '•') : undefined,
          // попап с кнопками рейсов + поиском: выбор без приближения,
          // «Раскрыть точки» — кружки-выборы прямо на карте
          spread: tripItems.length > 0 ? true : undefined,
          items: tripItems.length > 0 ? tripItems : undefined,
          title: p.label,
          subtitle: `${role.name}: ${role.count} ${pluralRu(role.count, ['рейс', 'рейса', 'рейсов'])}`,
          rows: roleVisits.slice(0, 8).map((v) => v.s),
          note: p.approx
            ? 'координаты приблизительные'
            : isFactory && role.key === 'green'
              ? anchorIsFactory
                ? 'завод АЭМЗ: сюда возвращается коммерческая «обратка», отсюда уходит металл заказчикам'
                : `закреплённая точка «${anchorLabel}» профиля: сюда возвращается коммерческая «обратка»`
              : 'кнопка — карточка рейса из истории; «Раскрыть точки» — кружки-выборы',
        })
      })
    })

    // ——— СЛОЙ ЗАЯВОК ПОТОКА (директива «заявки на карте сразу, различать по
    // источнику»): каждая заявка — ЗНАЧОК «З» в точке выгрузки (крепится к
    // карте, виден с любого зума, слоем выше кружков 1С): индиго — добавили
    // сами, фиолетовый — пришли по API, изумруд — взяли в работу. Несколько
    // заявок в одном городе — один значок с числом и кнопками выбора ———
    if (showRequests && requests.length > 0) {
      const byCity = new Map<string, { lat: number; lng: number; label: string; items: { r: IntakeDTO; color: string }[] }>()
      for (const r of requests) {
        const to = resolvePoint(r.toPoint)
        if (!to) continue
        if (area && !pointInArea(to.lat, to.lng, area)) continue
        const key = `${to.lat.toFixed(3)},${to.lng.toFixed(3)}`
        const cell = byCity.get(key) ?? { lat: to.lat, lng: to.lng, label: r.toPoint, items: [] }
        cell.items.push({ r, color: reqColor(r) })
        byCity.set(key, cell)
      }
      for (const [key, cell] of byCity) {
        const single = cell.items.length === 1
        const r0 = cell.items[0].r
        // секторы по цветам: в одном городе заявки разной судьбы НЕ смешиваются
        // в один цвет — кружок делится на секторы (индиго/фиолетовый/изумруд),
        // каждый со своим числом; один цвет — обычный кружок (или значок «З»)
        const byColor = new Map<string, { color: string; count: number }>()
        for (const { color } of cell.items) {
          const cur = byColor.get(color) ?? { color, count: 0 }
          cur.count += 1
          byColor.set(color, cur)
        }
        const sectors = [...byColor.values()]
        out.push({
          id: `reqs-${key}`,
          lat: cell.lat,
          lng: cell.lng,
          label: cell.label,
          color: cell.items[0].color,
          count: cell.items.length,
          icon: single ? 'З' : undefined,
          pinned: true,
          ...(single
            ? { payload: `req:${r0.id}` }
            : {
                sectors: sectors.length >= 2 ? sectors : undefined,
                spread: true,
                items: cell.items.map(({ r, color }) => ({
                  id: `req-item-${r.id}`,
                  label: `№${r.number} · ${r.cargo}`,
                  sub: `${r.fromPoint} → ${r.toPoint} · ${reqKindLabel(r)}`,
                  color,
                  payload: `req:${r.id}`,
                })),
              }),
          title: single ? `Заявка №${r0.number} · ${r0.fromPoint} → ${r0.toPoint}` : `Заявки потока · ${cell.items.length}`,
          subtitle: single
            ? reqKindLabel(r0)
            : `в этом городе ${cell.items.length} ${pluralRu(cell.items.length, ['заявка', 'заявки', 'заявок'])} — клик по кнопке откроет карточку`,
          rows: single ? requestRows(r0) : cell.items.slice(0, 8).map(({ r }) => `№${r.number} · ${reqKindLabel(r)} · ${r.fromPoint} → ${r.toPoint}`),
          note: single
            ? 'клик — раскрыть карточку заявки: она мигает синими точками (погрузка и выгрузка)'
            : 'цвет кнопки — судьба заявки: индиго — сами добавили, фиолетовый — по API, изумруд — взяли в работу',
        })
      }
    }

    // мигающие точки выбранной заявки — обе СИНИЕ (цвет выбора карточки,
    // не цвет роли слоя): заявка из 1С грузится на заводе АЭМЗ — погрузка
    // уже на карте значком «АЭ», подсвечивается ОДНА точка (выгрузка);
    // погрузка «не на заводе» — редкий случай со второй синей точкой.
    // Ручные заявки показывают обе точки
    if (selected) {
      const from1C = is1CSource(selected)
      const from = resolvePoint(selected.fromPoint)
      const to = resolvePoint(selected.toPoint)
      if (from && (!from1C || !nearFactory(from))) {
        out.push({
          id: 'req-from',
          lat: from.lat,
          lng: from.lng,
          label: selected.fromPoint,
          color: FLOW_SELECT,
          count: from.point?.yellow ?? 0,
          icon: from.point && from.point.yellow > 0 ? undefined : '•',
          blink: true,
          title: selected.fromPoint,
          subtitle: from1C ? 'редкий случай: погрузка не на заводе' : 'точка погрузки выбранной заявки',
          rows: requestRows(selected),
          note: 'синий мигающий маркер — погрузка этой заявки',
        })
      }
      if (to) {
        out.push({
          id: 'req-to',
          lat: to.lat,
          lng: to.lng,
          label: selected.toPoint,
          color: FLOW_SELECT,
          count: to.point?.green ?? 0,
          icon: to.point && to.point.green > 0 ? undefined : '•',
          blink: true,
          title: selected.toPoint,
          subtitle: 'точка выгрузки выбранной заявки',
          rows: requestRows(selected),
          note: from1C
            ? 'погрузка — завод АЭМЗ (Абинск): отдельной точки не требует'
            : 'синий мигающий маркер — выгрузка этой заявки',
        })
      }
    }
    return out
  }, [show.red, show.yellow, show.green, showRequests, requests, selected, points, area, anchorLabel, anchorIsFactory])

  // точки выбранной заявки, которых не нашли на карте. Заявки из 1С
  // грузятся на заводе — точка погрузки на карте не нужна, ищем выгрузку;
  // ручные заявки — обе точки
  const missing = useMemo(() => {
    if (!selected) return [] as string[]
    const miss: string[] = []
    if (!is1CSource(selected) && !resolvePoint(selected.fromPoint)) miss.push(selected.fromPoint)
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
      // карта едет к заявке: клик по карточке = «покажи мне её на карте» —
      // мигающие точки погрузки/выгрузки не должны остаться за экраном
      const to = resolvePoint(r.toPoint)
      const from = is1CSource(r) ? null : resolvePoint(r.fromPoint)
      const aim = to ?? from
      if (aim) setFocusView({ lat: aim.lat, lng: aim.lng, ts: Date.now() })
    }
  }

  const firstPendingId = pending[0]?.id
  let cardIndex = 0

  return (
    <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
      {/* ——— слева: карточки заявок «падают» в колонку ——— */}
      <aside className="flex w-full shrink-0 flex-col gap-1.5 xl:w-[336px]">
        <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
          <Inbox className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          Заявки потока · {pending.length}
          {pending.length > 0 && (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden />
              {pending.length} {pluralRu(pending.length, ['ждёт', 'ждут', 'ждут'])} распределения
            </span>
          )}
        </div>
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-0.5">
          {requests.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-6 text-center text-xs text-slate-400">
              Заявок в потоке нет
            </div>
          )}
          {pending.length === 0 && routed.length > 0 && (
            <div className="rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-4 py-4 text-center text-xs text-emerald-700">
              Очередь распределения пуста — все заявки разобраны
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
              onDuplicate={() => onDuplicate(r)}
              canEdit={canEditIntake && r.status === 'pending'}
              onEdit={() => onEdit(r)}
              onDetails={() => setDetailsId(r.id)}
              anchorLabel={anchorLabel}
              onNavigate={() => onNavigate('drafts')}
            />
          ))}
          {/* распределённые — скрыты: очередь потока чистая (только ждущие);
              тумблер под списком достаёт их по желанию — судьба не теряется */}
          {routed.length > 0 && (
            <button
              type="button"
              onClick={() => setShowRouted((v) => !v)}
              aria-expanded={showRouted}
              title={showRouted
                ? 'Скрыть распределённые заявки — экран потока занимает только очередь распределения'
                : 'Показать распределённые заявки — куда ушли, кем и когда (скрыто, чтобы не захламлять очередь)'}
              className="flex w-full items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white/70 px-3 py-1.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-700"
            >
              <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${showRouted ? 'rotate-180' : ''}`} aria-hidden />
              Распределённые · {routed.length}
              <span className="ml-auto hidden sm:inline">{showRouted ? 'скрыть' : 'показать'}</span>
            </button>
          )}
          {showRouted && routed.map((r) => (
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
              onDuplicate={() => onDuplicate(r)}
              canEdit={false}
              onEdit={() => onEdit(r)}
              onDetails={() => setDetailsId(r.id)}
              anchorLabel={anchorLabel}
              onNavigate={() => onNavigate(r.status === 'attracted' ? 'drafts' : 'own-requests')}
            />
          ))}
        </div>
      </aside>

      {/* ——— центр: панель значков над картой + карта во весь экран ——— */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {/* панель управления: только значки и данные — подсказки в title */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
          {/* период выгрузки */}
          <div className="flex items-center gap-1" role="group" aria-label="Период выгрузки">
            <CalendarRange className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            {PERIOD_PRESETS.map((p) => {
              const active = range.from === p.from && range.to === p.to
              return (
                <Button
                  key={p.label}
                  size="sm" variant={active ? 'default' : 'ghost'}
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setRange({ from: p.from, to: p.to })}
                  title={p.from ? `с ${isoToRu(p.from)} по ${isoToRu(p.to ?? FLOW_RANGE.to)}` : 'вся выгрузка 1С'}
                >
                  {p.label}
                </Button>
              )
            })}
            <input
              type="date"
              className="h-6 w-[104px] rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
              value={range.from ?? ''}
              min={FLOW_RANGE.from}
              max={FLOW_RANGE.to}
              onChange={(e) => {
                const v = e.target.value || null
                setRange((r) => ({ from: v, to: r.to && v && r.to < v ? v : r.to }))
              }}
              aria-label="Начало периода выгрузки"
            />
            <span className="text-slate-300" aria-hidden>—</span>
            <input
              type="date"
              className="h-6 w-[104px] rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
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

          <span className="h-5 w-px bg-slate-200" aria-hidden />

          {/* роли точек */}
          <div className="flex items-center gap-1" role="group" aria-label="Типы точек на карте">
            {(Object.keys(ROLE_HINT) as (keyof typeof ROLE_HINT)[]).map((key) => {
              const on = show[key]
              return (
                <Button
                  key={key}
                  variant="ghost" size="sm"
                  className={`h-6 w-6 p-0 ${on ? '' : 'opacity-40'}`}
                  onClick={() => toggle(key)}
                  aria-pressed={on}
                  aria-label={`${on ? 'Скрыть' : 'Показать'}: ${ROLE_HINT[key]}`}
                  title={`${on ? 'Скрыть' : 'Показать'}: ${ROLE_HINT[key]} · ${stats[key]} ${pluralRu(stats[key], ['рейс', 'рейса', 'рейсов'])}`}
                >
                  <span className="mx-auto h-2.5 w-2.5 rounded-full" style={{ background: ROLE_COLOR[key] }} aria-hidden />
                </Button>
              )
            })}
          </div>

          <span className="h-5 w-px bg-slate-200" aria-hidden />

          {/* слой заявок потока: значки «З» по точкам выгрузки */}
          <div className="flex items-center gap-1" role="group" aria-label="Слой заявок потока">
            <Button
              variant="ghost" size="sm"
              className={`h-6 gap-1.5 px-1.5 ${showRequests ? '' : 'opacity-40'}`}
              onClick={() => setShowRequests((v) => !v)}
              aria-pressed={showRequests}
              aria-label={`${showRequests ? 'Скрыть' : 'Показать'} заявки потока`}
              title={`${showRequests ? 'Скрыть' : 'Показать'} заявки потока · ${requests.length} ${pluralRu(requests.length, ['заявка', 'заявки', 'заявок'])}: индиго — сами добавили, фиолетовый — по API, изумруд — взяли в работу`}
            >
              <Inbox className="h-3.5 w-3.5" aria-hidden />
              <span className="flex items-center gap-0.5" aria-hidden>
                <span className="h-2 w-2 rounded-full" style={{ background: REQ_MANUAL_COLOR }} />
                <span className="h-2 w-2 rounded-full" style={{ background: REQ_API_COLOR }} />
                <span className="h-2 w-2 rounded-full" style={{ background: REQ_TAKEN_COLOR }} />
              </span>
              <span className="font-mono text-[11px] text-slate-500">{requests.length}</span>
            </Button>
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

          {/* яркость слоя прошлых заказов */}
          <div className="flex items-center gap-1.5" role="group" aria-label="Яркость прошлых заказов">
            <SunDim className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <Slider
              className="w-24"
              value={[Math.round(pastDim * 100)]}
              min={15}
              max={100}
              step={5}
              onValueChange={(v) => setPastDim(v[0] / 100)}
              aria-label="Яркость слоя прошлых заказов"
            />
            <span className="w-8 text-right font-mono text-[11px] text-slate-500">{Math.round(pastDim * 100)}%</span>
            {pastDim < 1 && (
              <Button
                variant="ghost" size="sm"
                className="h-6 w-6 p-0"
                onClick={() => setPastDim(1)}
                title="Полная яркость"
                aria-label="Полная яркость"
              >
                <Sun className="h-3.5 w-3.5" aria-hidden />
              </Button>
            )}
          </div>

          {/* счётчик периода и легенда */}
          <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
            {records} {pluralRu(records, ['рейс', 'рейса', 'рейсов'])} · {points.length} {pluralRu(points.length, ['город', 'города', 'городов'])}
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
          dim={pastDim}
          maxBounds={RF_BOUNDS}
          minZoom={RF_MIN_ZOOM}
          fitOnce
          cluster
          drawMode={drawMode}
          area={area}
          onAreaChange={handleArea}
          focusView={focusView}
          onMarkerClick={(_, payload) => {
            // заявка потока (значок «З» / кнопка кластера заявок): выбрать её —
            // карточка раскроется, точки заявки замигают синим
            if (typeof payload === 'string' && payload.startsWith('req:')) {
              const r = requests.find((x) => x.id === payload.slice(4))
              if (r) {
                setExpandedId(r.id)
                // выбор распределённой заявки с карты достаёт её карточку:
                // тумблер раскрывается сам, иначе клик «в никуда» выглядит ошибкой
                if (r.status !== 'pending') setShowRouted(true)
                onSelect(r)
                if (pastDim === 1) setPastDim(AUTO_DIM)
              }
              return
            }
            // кнопка рейса в попапе точки / кружок «паутинки»: карточка рейса
            const t = Number(payload)
            if (Number.isFinite(t) && t > 0) setTripOpen(t)
          }}
        />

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
                : `контур · ${area.points.length} ${pluralRu(area.points.length, ['вершина', 'вершины', 'вершин'])}`}
            </span>
            <span>· {areaStats.inside}/{areaStats.total}</span>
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
            <Button
              variant="ghost" size="sm"
              className="h-6 w-6 p-0 text-slate-400 hover:text-slate-800"
              onClick={() => { onSelect(null); setExpandedId(null) }}
              title="Снять заявку с карты"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </Button>
            {missing.length > 0 && (
              <div className="w-full text-[11px] text-amber-700">без координат: {missing.join(', ')}</div>
            )}
          </div>
        )}

        {/* легенда — компактный попап поверх карты */}
        {legendOpen && (
          <div className="absolute right-2.5 top-2.5 z-[800] w-[228px] rounded-lg border border-slate-200 bg-white/95 p-2.5 shadow-md backdrop-blur">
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
              {(Object.keys(ROLE_HINT) as (keyof typeof ROLE_HINT)[]).map((key) => (
                <span key={key} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: ROLE_COLOR[key] }} aria-hidden />
                  {ROLE_HINT[key]}
                </span>
              ))}
              <span className="flex items-center gap-2">
                <span className="flex shrink-0 items-center gap-1" aria-hidden>
                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
                  <span className="h-2 w-2 rounded-full bg-slate-400" />
                  <span className="h-3 w-3 rounded-full bg-slate-500" />
                </span>
                размер кружка — число рейсов
              </span>
              <span className="flex items-center gap-2">
                <Factory className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
                завод АЭМЗ (Абинск)
              </span>
              <span className="flex items-center gap-2">
                <span className="intake-pin-blink h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: FLOW_SELECT }} aria-hidden />
                точки выбранной заявки — мигают синим (яркость 15%)
              </span>
              <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Заявки потока — значки «З»</span>
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: REQ_MANUAL_COLOR }} aria-hidden />
                сами добавили
              </span>
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: REQ_API_COLOR }} aria-hidden />
                пришли по API
              </span>
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: REQ_TAKEN_COLOR }} aria-hidden />
                взяли в работу
              </span>
            </div>
          </div>
        )}
      </div>
      </div>

      {/* ——— рейс из истории 1С: карточка по клику на кнопку рейса в попапе точки ——— */}
      <Dialog open={tripOpen != null} onOpenChange={(v) => { if (!v) setTripOpen(null) }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Рейс {tripOpen != null ? `№${tripOpen}` : ''} · история рейсов</DialogTitle>
            <DialogDescription>
              Карточка рейса из выгрузки 1С — то, чем точка карты связана с историей:
              с {isoToRu(FLOW_RANGE.from)} по {isoToRu(FLOW_RANGE.to)}.
            </DialogDescription>
          </DialogHeader>
          {tripVisits.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
              Рейс в истории не найден
            </div>
          ) : (() => {
            const head = parseSample(tripVisits[0].s)
            return (
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                  <div className="font-semibold leading-snug text-slate-900">{head.cargo}</div>
                  <div className="mt-0.5 text-slate-600">{head.route || '—'}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {head.date} · рейс из выгрузки 1С
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Точки рейса</div>
                  <ul className="space-y-1.5">
                    {tripVisits.map((v) => {
                      const meta = VISIT_ROLE_META[v.r]
                      const geo = FLOW_GEO[v.k]
                      return (
                        <li key={`${v.k}-${v.r}`} className="flex items-center gap-2 rounded-md border border-slate-100 bg-white px-2.5 py-1.5">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: meta.color }} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-slate-800">{v.k}</span>
                            <span className="block truncate text-[11px] text-slate-500">{meta.label}</span>
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 shrink-0 px-2 text-[11px] text-slate-500 hover:text-slate-900"
                            title="Приблизить карту к точке рейса"
                            onClick={() => {
                              if (!geo) return
                              setFocusView({ lat: geo.lat, lng: geo.lng, ts: Date.now() })
                              setTripOpen(null)
                            }}
                          >
                            на карте
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>
            )
          })()}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setTripOpen(null)}>Закрыть</Button>
            <Button
              onClick={() => {
                const v = tripVisits[0]
                const geo = v ? FLOW_GEO[v.k] : undefined
                if (geo) setFocusView({ lat: geo.lat, lng: geo.lng, ts: Date.now() })
                setTripOpen(null)
              }}
            >
              <Crosshair className="mr-1 h-4 w-4" aria-hidden />
              Показать на карте
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ——— «Подробнее»: полное досье заявки (третий уровень детализации
          карточки) — действия из окна закрывают его и продолжают сценарий ——— */}
      {details && (
        <RequestDetailsDialog
          r={details}
          pending={details.status === 'pending'}
          anchorLabel={anchorLabel}
          onClose={() => setDetailsId(null)}
          onRouteAttracted={() => { setDetailsId(null); onRouteAttracted(details) }}
          onRouteOwn={() => { setDetailsId(null); onRouteOwn(details) }}
          onNavigate={(tab) => { setDetailsId(null); onNavigate(tab) }}
          onDuplicate={() => { setDetailsId(null); onDuplicate(details) }}
          canEdit={canEditIntake && details.status === 'pending'}
          onEdit={() => { setDetailsId(null); onEdit(details) }}
        />
      )}

    </div>
  )
}
