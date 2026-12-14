'use client'

/**
 * «Исполнение рейсов» — лента рейсов СОБСТВЕННОГО транспорта по датам,
 * как «Статусы заказов» у заявок (по системе «АЭМЗ потока»: один экран,
 * плитки-счётчики, фильтры по статусам, быстрый поиск, живое обновление).
 *
 * Что показывает раздел — ИСПОЛНЕНИЕ рейса, от назначения до закрытия:
 *  — лента по датам погрузки: дни — широкими полосами (сегодня — синяя,
 *    завтра — изумрудная, будущие — нейтральные, прошедшие — красные с ⚠),
 *    под полосой — карточки рейсов парка;
 *  — у каждой карточки ромбовая схема статусов (верхняя грань — свой
 *    транспорт): Состав назначен → Водитель подтвердил → В рейсе → Рейс
 *    выполнен → Поиск заявки обратного маршрута → Обратная заявка
 *    выполнена → Выполнено; схему можно свернуть в компактный чип;
 *  — состав исполнения: водитель (кнопка звонка), тягач и прицеп,
 *    плечи с лестницей статусов (Назначен → … → Завершён), документы
 *    (фото ТТН ожидается / утрачено), груз и связанный заказ;
 *  — плитки-счётчики (клик — фильтр): в работе, ждут подтверждения,
 *    в движении, ждут обратку, документы, завершены;
 *  — фильтры-чипы по стадии исполнения + быстрый поиск по водителю,
 *    госномеру, городам, грузу и номеру заказа;
 *  — быстрые действия: «Карточка рейса» (рабочий реестр «Распределения
 *    и поиска обратных рейсов») и «На мониторинг» (карта машин сейчас).
 *
 * Рабочие действия (назначение состава, статусы плеч) остаются в
 * «Распределении и поиске обратных рейсов»: здесь — ЧТЕНИЕ исполнения.
 * Данные — общий /api/state рабочего пространства (пульс 30 с + шина).
 */
import { useMemo, useState } from 'react'
import {
  AlertTriangle, ArrowUpRight, Calendar, CalendarClock, CalendarDays, ChevronDown, ChevronRight,
  ClipboardList, FileWarning, Package, Radar, Repeat2, RotateCcw, Search, Truck, Undo2, X,
  type LucideIcon,
} from 'lucide-react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState, KpiTile } from '@/components/platform/common'
import { UnifiedTrack } from '@/components/platform/unified-track'
import { UNIFIED_OWN, unifiedPositionOfTrip, type UnifiedPosition } from '@/lib/unified-status'
import { ACK_LABELS, STATUS_LABELS, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import type { StateResponse, Trip, Leg } from '@/lib/kontur/client-types'
import { CallButton } from './CallButton'

// ——— фильтры по стадии исполнения (верхняя грань ромба) ———
type StageKey = 'crew' | 'ack' | 'in_trip' | 'trip_done' | 'backhaul' | 'backhaul_done' | 'done' | 'cancelled'

const STAGE_META: Record<StageKey, { label: string; dot: string }> = {
  crew: { label: 'Состав назначен', dot: 'bg-blue-600' },
  ack: { label: 'Подтверждён', dot: 'bg-teal-500' },
  in_trip: { label: 'В рейсе', dot: 'bg-emerald-500' },
  trip_done: { label: 'Рейс выполнен', dot: 'bg-teal-500' },
  backhaul: { label: 'Поиск обратки', dot: 'bg-violet-500' },
  backhaul_done: { label: 'Обратка выполнена', dot: 'bg-violet-600' },
  done: { label: 'Выполнено', dot: 'bg-emerald-600' },
  cancelled: { label: 'Отменён', dot: 'bg-slate-400' },
}

/** Стадия исполнения рейса на грани ромба — ключ фильтра */
function stageOf(pos: UnifiedPosition): StageKey {
  if (pos.endStage === 1) return 'cancelled'
  if (pos.endStage === 0) return 'done'
  if (pos.railStage <= 1) return 'crew'
  if (pos.railStage === 2) return 'ack'
  if (pos.railStage === 3) return 'in_trip'
  if (pos.railStage === 4) return 'trip_done'
  if (pos.railStage === 5) return 'backhaul'
  return 'backhaul_done'
}

/** KPI-плитки: значение считаем по всему парку, клик — фильтр ленты */
type KpiKey = 'active' | 'ack' | 'moving' | 'backhaul' | 'docs' | 'done'

// ——— цвета статусов плеч (лестница B5.1; доктрина палитры платформы) ———
const LEG_DOT: Record<string, string> = {
  assigned: 'bg-blue-600',
  en_route_to_loading: 'bg-sky-500',
  at_loading: 'bg-blue-500',
  loaded: 'bg-blue-600',
  en_route: 'bg-violet-500',
  at_unloading: 'bg-cyan-600',
  unloaded: 'bg-emerald-500',
  completed: 'bg-emerald-600',
  cancelled: 'bg-slate-400',
}

/** тип плеча: основное / возврат с грузом / порожний возврат */
const LEG_TYPE_META: Record<string, { label: string; icon: LucideIcon; chip: string }> = {
  main: { label: 'основное плечо', icon: Package, chip: 'bg-blue-50 text-blue-700' },
  return: { label: 'обратное плечо', icon: Repeat2, chip: 'bg-violet-50 text-violet-700' },
  empty_return: { label: 'порожний возврат', icon: Undo2, chip: 'bg-teal-50 text-teal-700' },
}

const TRIP_DOT: Record<string, string> = {
  draft: 'bg-slate-400',
  active: 'bg-emerald-500',
  completed: 'bg-emerald-600',
  cancelled: 'bg-slate-400',
}

/** дата из «dd.mm.yyyy» или ISO; null — не разобрана */
function dateMsOf(raw: string | null | undefined): number | null {
  if (!raw) return null
  const s = raw.trim()
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime()
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** календарный день (локальная полночь) */
const dayKeyOf = (ms: number): number => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

type DayTone = 'overdue' | 'today' | 'tomorrow' | 'future'

const DAY_TONE: Record<DayTone, { band: string; chip: string; Icon: LucideIcon }> = {
  overdue: { band: 'border-red-200 bg-red-50 text-red-700', chip: 'bg-red-100 text-red-600', Icon: AlertTriangle },
  today: { band: 'border-blue-200 bg-blue-50 text-blue-700', chip: 'bg-blue-100 text-blue-600', Icon: CalendarDays },
  tomorrow: { band: 'border-emerald-200 bg-emerald-50 text-emerald-700', chip: 'bg-emerald-100 text-emerald-600', Icon: CalendarClock },
  future: { band: 'border-slate-200 bg-slate-100 text-slate-600', chip: 'bg-slate-200 text-slate-500', Icon: Calendar },
}

function dayLabel(dayKey: number, todayKey: number): { text: string; tone: DayTone } {
  const d = new Date(dayKey)
  const dm = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' })
  if (dayKey < todayKey) return { text: `${wd} ${dm}`, tone: 'overdue' }
  if (dayKey === todayKey) return { text: `Сегодня · ${wd} ${dm}`, tone: 'today' }
  if (dayKey === todayKey + 86_400_000) return { text: `Завтра · ${wd} ${dm}`, tone: 'tomorrow' }
  return { text: `${wd} ${dm}`, tone: 'future' }
}

const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

const norm = (s: string | null | undefined): string => (s ?? '').toString().toLowerCase().trim()

/** строка ленты — один рейс парка */
interface Row {
  key: string
  trip: Trip
  position: UnifiedPosition
  stage: StageKey
  /** дата погрузки первого плеча (или создания рейса) */
  dateMs: number
  kmTotal: number
  docsPending: number
  docsLost: number
  haystack: string
}

export function TripExecutionPanel({ state, onOpenTrip, onOpenMonitor, onFindOrder }: {
  state: StateResponse
  /** открыть карточку рейса в рабочем реестре «Распределения и поиска» */
  onOpenTrip?: (tripId: string) => void
  /** открыть подвкладку «Мониторинг» и навестись на водителя рейса */
  onOpenMonitor?: (driverId: string) => void
  /** перейти к строке заказа в рабочем реестре (по номеру) */
  onFindOrder?: (number: string) => void
}) {
  const [activeKpi, setActiveKpi] = useState<KpiKey | null>(null)
  const [activeStages, setActiveStages] = useState<Set<StageKey>>(() => new Set())
  const [q, setQ] = useState('')
  const [todayKey] = useState(() => dayKeyOf(Date.now()))
  /** свёрнутые карточки (ромб → компактный статус) */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())

  const ordersById = useMemo(() => new Map(state.orders.map((o) => [o.id, o])), [state.orders])

  // ——— строки ленты: все рейсы парка ———
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const t of state.trips) {
      const position = unifiedPositionOfTrip(t)
      const legs = t.legs ?? []
      const dateMs =
        legs.map((l) => dateMsOf(l.loadDatePlan)).filter((v): v is number => v != null).sort((a, b) => a - b)[0]
        ?? dateMsOf(legs[0]?.unloadDatePlan)
        ?? new Date(t.createdAt).getTime()
      const docsPending = legs.filter((l) => l.docsPending).length
      const docsLost = legs.filter((l) => l.docsLost).length
      const orderNumbers = legs
        .map((l) => (l.orderId ? ordersById.get(l.orderId)?.number : null))
        .filter((n): n is string => !!n)
      out.push({
        key: t.id,
        trip: t,
        position,
        stage: stageOf(position),
        dateMs,
        kmTotal: legs.reduce((n, l) => n + (l.kmPlan ?? 0), 0),
        docsPending,
        docsLost,
        haystack: norm([
          t.driver?.fullName, t.vehicle?.plate, t.vehicle?.brand, t.trailer?.plate,
          ...legs.flatMap((l) => [l.loadPoint, l.unloadPoint, l.cargoDesc, STATUS_LABELS[l.status]]),
          ...orderNumbers,
        ].join(' ')),
      })
    }
    return out.sort((a, b) => a.dateMs - b.dateMs)
  }, [state.trips, ordersById])

  // ——— счётчики KPI по всему парку ———
  const kpiCounts = useMemo(() => {
    const activeTrips = rows.filter((r) => r.trip.status === 'active')
    return {
      active: activeTrips.length,
      ack: activeTrips.filter((r) => r.trip.ackStatus === 'pending').length,
      moving: rows.filter((r) => r.stage === 'in_trip').length,
      backhaul: rows.filter((r) => r.trip.status === 'active' && (r.trip.waitingReturn || r.stage === 'backhaul')).length,
      docs: rows.filter((r) => r.docsPending > 0 || r.docsLost > 0).length,
      done: rows.filter((r) => r.trip.status === 'completed').length,
    } as Record<KpiKey, number>
  }, [rows])

  const kpiMeta: { id: KpiKey; label: string; dot: string }[] = [
    { id: 'active', label: 'в работе', dot: 'bg-emerald-500' },
    { id: 'ack', label: 'ждут подтверждения', dot: 'bg-amber-500' },
    { id: 'moving', label: 'в движении', dot: 'bg-violet-500' },
    { id: 'backhaul', label: 'ждут обратку', dot: 'bg-violet-600' },
    { id: 'docs', label: 'документы', dot: 'bg-orange-500' },
    { id: 'done', label: 'завершены', dot: 'bg-teal-600' },
  ]

  const kpiMatch = (r: Row, kpi: KpiKey): boolean => {
    const active = r.trip.status === 'active'
    switch (kpi) {
      case 'active': return active
      case 'ack': return active && r.trip.ackStatus === 'pending'
      case 'moving': return r.stage === 'in_trip'
      case 'backhaul': return active && (r.trip.waitingReturn || r.stage === 'backhaul')
      case 'docs': return r.docsPending > 0 || r.docsLost > 0
      case 'done': return r.trip.status === 'completed'
    }
  }

  // ——— счётчики фильтров-стадий: показываем только существующие ———
  const stageCounts = useMemo(() => {
    const m = new Map<StageKey, number>()
    for (const r of rows) m.set(r.stage, (m.get(r.stage) ?? 0) + 1)
    return m
  }, [rows])

  // ——— применённые фильтры + поиск ———
  const shown = useMemo(() => {
    const query = norm(q)
    return rows.filter((r) => {
      if (activeKpi && !kpiMatch(r, activeKpi)) return false
      if (activeStages.size > 0 && !activeStages.has(r.stage)) return false
      if (query && !r.haystack.includes(query)) return false
      return true
    })
  }, [rows, activeKpi, activeStages, q])

  // ——— группировка по датам: день — полоса с датой и счётчиком ———
  const groups = useMemo(() => {
    const gs: { key: string; dayKey: number; tone: DayTone; text: string; rows: Row[] }[] = []
    for (const r of shown) {
      const dk = dayKeyOf(r.dateMs)
      const last = gs[gs.length - 1]
      if (last && last.dayKey === dk) last.rows.push(r)
      else {
        const { text, tone } = dayLabel(dk, todayKey)
        gs.push({ key: `d-${dk}`, dayKey: dk, tone, text, rows: [r] })
      }
    }
    return gs
  }, [shown, todayKey])

  const toggleStage = (k: StageKey) => {
    setActiveStages((prev) => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }
  const resetAll = () => {
    setActiveKpi(null)
    setActiveStages(new Set())
    setQ('')
  }
  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const hasFilters = activeKpi !== null || activeStages.size > 0 || q !== ''

  return (
    <div className="space-y-3">
      {/* ——— KPI-плитки парка: клик — фильтр ленты ——— */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {kpiMeta.map((k) => (
          <KpiTile
            key={k.id}
            value={kpiCounts[k.id] ?? 0}
            label={k.label}
            dot={k.dot}
            active={activeKpi === k.id}
            onClick={() => setActiveKpi(activeKpi === k.id ? null : k.id)}
            hint={activeKpi === k.id ? 'Сбросить фильтр' : `Показать только: ${k.label}`}
          />
        ))}
      </div>

      {/* ——— быстрый поиск + фильтры по стадиям исполнения ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-2.5 p-3.5">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Быстрый поиск: водитель, госномер, город, груз, № заказа…"
                className="h-9 pr-8 pl-8 text-sm"
                aria-label="Быстрый поиск по рейсам парка"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ('')}
                  className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  aria-label="Очистить поиск"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </div>
            {hasFilters && (
              <Button size="sm" variant="ghost" className="h-9 text-xs text-slate-500" onClick={resetAll}>
                <RotateCcw className="mr-1 h-3 w-3" aria-hidden />Сбросить всё
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(STAGE_META) as StageKey[])
              .filter((k) => (stageCounts.get(k) ?? 0) > 0)
              .map((k) => {
                const on = activeStages.has(k)
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => toggleStage(k)}
                    aria-pressed={on}
                    title={`Фильтр по стадии «${STAGE_META[k].label}» — ${stageCounts.get(k)}`}
                    className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                      on
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${STAGE_META[k].dot} ${on ? 'ring-2 ring-white/30' : ''}`} aria-hidden />
                    {STAGE_META[k].label}
                    <span className={`text-[10px] ${on ? 'text-white/70' : 'text-slate-400'}`}>{stageCounts.get(k)}</span>
                  </button>
                )
              })}
          </div>
        </CardContent>
      </Card>

      {/* ——— лента по датам: день — полоса на всю ширину, карточки под ней ——— */}
      {groups.length === 0 ? (
        rows.length === 0 ? (
          <EmptyState
            icon={<Truck className="h-8 w-8 text-slate-300" aria-hidden />}
            title="Рейсов пока нет"
            hint="Назначьте состав заказу в «Распределении и поиске обратных рейсов» — рейс появится здесь"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
            <p className="font-medium text-slate-700">Под фильтры ничего не подошло</p>
            <p className="text-xs text-slate-400">в ленте {rows.length} рейс(ов) — сбросьте фильтры или измените поиск</p>
            <Button size="sm" variant="outline" onClick={resetAll}>Сбросить фильтры</Button>
          </div>
        )
      ) : (
        <div className="space-y-2">
          {groups.map((g) => {
            const T = DAY_TONE[g.tone]
            const DayIcon = T.Icon
            return (
              <div key={g.key} className="space-y-1.5">
                {/* полоса дня: иконка-квадрат, дата, счётчик; прилипает под шапкой */}
                <div
                  className={`z-20 flex items-center gap-2.5 rounded-lg border px-3 py-2 shadow-sm md:sticky md:top-[var(--header-h,105px)] ${T.band}`}
                >
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${T.chip}`} aria-hidden>
                    <DayIcon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 truncate text-sm font-bold tracking-tight">{g.text}</span>
                  <span
                    className="ml-auto shrink-0 rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums opacity-80"
                    title="Рейсов в этот день"
                  >
                    {g.rows.length} {plural(g.rows.length, ['рейс', 'рейса', 'рейсов'])}
                  </span>
                </div>
                {g.rows.map((r) => (
                  <TripCard
                    key={r.key}
                    row={r}
                    ordersById={ordersById}
                    collapsed={collapsed.has(r.key)}
                    onToggleCollapse={() => toggleCollapse(r.key)}
                    onOpenTrip={onOpenTrip}
                    onOpenMonitor={onOpenMonitor}
                    onFindOrder={onFindOrder}
                  />
                ))}
              </div>
            )
          })}
        </div>
      )}

      {/* как читать ромбовую схему исполнения */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
        <span className="font-medium text-slate-600">Как читать схему:</span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-400" aria-hidden />пройденный узел
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-violet-500" aria-hidden />текущий узел исполнения
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-200" aria-hidden />впереди
        </span>
        <span className="inline-flex items-center gap-1 text-emerald-700">
          <Truck className="h-3 w-3" aria-hidden />грань — собственный транспорт: от «Состав назначен» до «Выполнено»
        </span>
        <span className="inline-flex items-center gap-1">
          <Radar className="h-3 w-3" aria-hidden />«На мониторинг» показывает машину на карте сейчас
        </span>
      </div>
    </div>
  )
}

/** компактный статус свёрнутой карточки: точка текущего узла + подпись */
function CompactTripStatus({ pos }: { pos: UnifiedPosition }) {
  let label: string
  let dot: string
  if (pos.endStage === 1) {
    label = 'Отменён'; dot = 'bg-slate-400'
  } else if (pos.endStage === 0) {
    label = 'Выполнено'; dot = 'bg-emerald-600'
  } else {
    const n = UNIFIED_OWN[Math.max(pos.railStage, 0)]
    label = n.label
    dot = n.dot
  }
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
      title="Текущий узел исполнения (разверните — увидите всю схему)"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  )
}

/** строка одного плеча рейса: тип, маршрут, лестница статусов, документы */
function LegRow({ leg, ordersById, onFindOrder }: {
  leg: Leg
  ordersById: Map<string, StateResponse['orders'][number]>
  onFindOrder?: (number: string) => void
}) {
  const type = LEG_TYPE_META[leg.type] ?? { label: leg.type, icon: Package, chip: 'bg-slate-100 text-slate-600' }
  const TypeIcon = type.icon
  const order = leg.orderId ? ordersById.get(leg.orderId) : null
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-slate-100 bg-slate-50/40 px-2.5 py-1.5 text-xs">
      <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[10px] font-semibold ${type.chip}`} title={`Плечо ${leg.seq} · ${type.label}`}>
        <TypeIcon className="h-3 w-3" aria-hidden />
        {leg.seq}
      </span>
      <span className="min-w-0 font-medium text-slate-700" title={`${leg.loadPoint} → ${leg.unloadPoint} · ${type.label}`}>
        {leg.loadPoint} → {leg.unloadPoint}
      </span>
      <span
        className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600"
        title={`Статус плеча: ${STATUS_LABELS[leg.status] ?? leg.status}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${LEG_DOT[leg.status] ?? 'bg-slate-400'}`} aria-hidden />
        {STATUS_LABELS[leg.status] ?? leg.status}
      </span>
      {leg.kmPlan != null && (
        <span className="inline-flex h-5 items-center rounded-full bg-slate-100 px-2 font-mono text-[11px] font-semibold text-slate-600" title="Плановое расстояние плеча">
          {leg.kmPlan.toLocaleString('ru-RU')} км
        </span>
      )}
      {leg.cargoDesc && (
        <span className="inline-flex h-5 min-w-0 items-center gap-1 text-slate-600" title="Груз">
          <Package className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
          <span className="max-w-44 truncate">{leg.cargoDesc}</span>
        </span>
      )}
      {leg.weightT != null && (
        <span className="inline-flex h-5 items-center rounded-full bg-amber-50 px-2 text-[11px] font-semibold text-amber-700" title="Вес груза">
          {leg.weightT} т
        </span>
      )}
      {order && onFindOrder && (
        <button
          type="button"
          onClick={() => onFindOrder(order.number)}
          title={`Открыть заказ №${order.number} в «Распределении и поиске обратных рейсов»`}
          className="inline-flex h-5 items-center gap-1 rounded-full bg-blue-50 px-2 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100"
        >
          зак. №{order.number}
        </button>
      )}
      {(leg.docsPending || leg.docsLost) && (
        <span
          className={`inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium ${leg.docsLost ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}
          title={leg.docsLost ? 'Фото ТТН утрачено — перешлите водителю запрос' : 'Фото ТТН ожидается от водителя'}
        >
          <FileWarning className="h-3 w-3" aria-hidden />
          {leg.docsLost ? 'ТТН утрачена' : 'ТТН ожидается'}
        </span>
      )}
    </div>
  )
}

/** карточка рейса в ленте исполнения */
function TripCard({ row, ordersById, collapsed, onToggleCollapse, onOpenTrip, onOpenMonitor, onFindOrder }: {
  row: Row
  ordersById: Map<string, StateResponse['orders'][number]>
  collapsed: boolean
  onToggleCollapse: () => void
  onOpenTrip?: (tripId: string) => void
  onOpenMonitor?: (driverId: string) => void
  onFindOrder?: (number: string) => void
}) {
  const { trip: t } = row
  const legs = [...(t.legs ?? [])].sort((a, b) => a.seq - b.seq)
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      {/* строка-заголовок: водитель, состав, статусы, быстрые действия */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700" title="Собственный транспорт — парк АЭМЗ">
          <Truck className="h-3 w-3" aria-hidden />собственный
        </span>
        <span className="text-sm font-semibold text-slate-900" title="Водитель состава">
          {t.driver?.fullName ?? 'Состав не назначен'}
        </span>
        {t.driver?.phone && (
          <CallButton phone={t.driver.phone} name={t.driver.fullName} driverId={t.driverId} withLabel={false} className="h-6 w-6 p-0" />
        )}
        {t.vehicle && (
          <span className="min-w-0 truncate text-xs text-slate-500" title="Тягач и прицеп состава">
            {t.vehicle.plate} · {t.vehicle.brand}
            {t.trailer ? ` + ${t.trailer.plate}` : ''}
          </span>
        )}
        <span className="ml-auto flex items-center gap-0.5">
          {t.driver && onOpenMonitor && (
            <button
              type="button"
              onClick={() => onOpenMonitor(t.driverId)}
              title="Показать водителя на мониторинге: где машина сейчас, трек и контрольные точки"
              aria-label="Открыть мониторинг водителя"
              className="grid h-7 w-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <Radar className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          {onOpenTrip && (
            <button
              type="button"
              onClick={() => onOpenTrip(t.id)}
              title="Открыть карточку рейса в «Распределении и поиске обратных рейсов» — статусы плеч и документы"
              aria-label="Открыть карточку рейса"
              className="grid h-7 w-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Развернуть схему исполнения' : 'Свернуть схему в компактный статус'}
            aria-label={collapsed ? 'Развернуть схему исполнения' : 'Свернуть схему'}
            className="grid h-7 w-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
          </button>
        </span>
      </div>

      {/* строка статусов: рейс, подтверждение, обратка, документы */}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex h-5 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600" title={`Рейс: ${TRIP_STATUS_LABELS[t.status] ?? t.status}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${TRIP_DOT[t.status] ?? 'bg-slate-400'}`} aria-hidden />
          {TRIP_STATUS_LABELS[t.status] ?? t.status}
        </span>
        {t.ackStatus === 'pending' && t.status === 'active' && (
          <span className="inline-flex h-5 items-center rounded-full bg-amber-50 px-2 text-[11px] font-semibold text-amber-700" title={ACK_LABELS[t.ackStatus]}>
            не подтверждён водителем
          </span>
        )}
        {t.ackStatus === 'problem' && (
          <span className="inline-flex h-5 items-center rounded-full bg-red-50 px-2 text-[11px] font-semibold text-red-700" title={ACK_LABELS[t.ackStatus]}>
            водитель не может
          </span>
        )}
        {t.waitingReturn && (
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-violet-50 px-2 text-[11px] font-semibold text-violet-700" title="Машина освободилась и ждёт заявку обратного маршрута (биржа ATI.SU)">
            ждёт обратку
          </span>
        )}
        {t.incidentOpen && (
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-red-50 px-2 text-[11px] font-semibold text-red-700" title="По рейсу открыт инцидент — смотрите карточку">
            инцидент
          </span>
        )}
        {row.docsPending > 0 && (
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-amber-50 px-2 text-[11px] font-medium text-amber-700" title="У плечей рейса ожидаются фото ТТН">
            <FileWarning className="h-3 w-3" aria-hidden />документы: {row.docsPending}
          </span>
        )}
        {row.docsLost > 0 && (
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-red-50 px-2 text-[11px] font-medium text-red-700" title="Фото ТТН утрачено — нужен пересъём">
            <FileWarning className="h-3 w-3" aria-hidden />утрачено: {row.docsLost}
          </span>
        )}
        {row.kmTotal > 0 && (
          <span className="inline-flex h-5 items-center rounded-full bg-slate-100 px-2 font-mono text-[11px] font-semibold text-slate-600" title="Суммарный плановый пробег рейса">
            {row.kmTotal.toLocaleString('ru-RU')} км
          </span>
        )}
      </div>

      {/* плечи исполнения: лестница статусов каждого плеча */}
      {legs.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {legs.map((l) => (
            <LegRow key={l.id} leg={l} ordersById={ordersById} onFindOrder={onFindOrder} />
          ))}
        </div>
      )}

      {/* схема исполнения: ромб или компактный статус свёрнутой карточки */}
      <div className="mt-2">
        {collapsed ? <CompactTripStatus pos={row.position} /> : <UnifiedTrack position={row.position} />}
      </div>
    </div>
  )
}
