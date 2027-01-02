'use client'

/**
 * «Исполнение рейсов» — лента рейсов СОБСТВЕННОГО транспорта по датам
 * (объединённый раздел: бывшие «Исполнение рейсов» + «Реестр рейсов и
 * заказов»; вид «Реестр» — таблица RegistryPanel). Лента — как «Статусы
 * заказов» у заявок (по системе «АЭМЗ потока»: один экран, плитки-счётчики,
 * фильтры по статусам, быстрый поиск, живое обновление) — единая система
 * статусов с остальной платформой.
 *
 * Что показывает раздел — ИСПОЛНЕНИЕ рейса, от назначения до закрытия:
 *  — лента по датам погрузки: дни — широкими полосами (сегодня — синяя,
 *    завтра — изумрудная, будущие — нейтральные, прошедшие — красные с ⚠),
 *    под полосой — карточки рейсов парка;
 *  — у каждой карточки ПОЗВОНОЧНИК единой системы статусов — одна
 *    линия узлов с кодами 10–97 в том же стиле, что «Статусы заказов»
 *    (директива: единая система с ОДНИМ стилем, без развилок и стрелок);
 *    схему можно свернуть в компактный чип с кодом;
 *  — состав исполнения: водитель (кнопка звонка), тягач и прицеп,
 *    плечи с лестницей статусов, документы, груз и связанный заказ;
 *  — плитки-счётчики (клик — фильтр): в исполнении (50–82), задание
 *    отправлено (32), в пути (70), поиск обратной загрузки (81),
 *    документы и сверка (90), закрыт (95) — ЕДИНЫЙ СПРАВОЧНИК 10–97;
 *  — фильтры-чипы по статусу исполнения (коды 30–95 + 97) + быстрый
 *    поиск по водителю, госномеру, городам, грузу и номеру заказа;
 *  — КЛИК ПО КАРТОЧКЕ — карточка рейса (drill-down прямо в ленте,
 *    как у реестра привлечённого транспорта): исполнение по плечам,
 *    документы, действия; «На мониторинг» — карта машин сейчас.
 *
 * Рабочие действия (назначение состава, статусы плеч) — в карточке рейса
 * и «Планировании». Данные — общий /api/state рабочего пространства.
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
import { UnifiedSpine, UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import { unifiedPositionOfTrip, type UnifiedPosition } from '@/lib/unified-status'
import { ACK_LABELS, STATUS_LABELS, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import type { StateResponse, Trip, Leg } from '@/lib/kontur/client-types'
import { CallButton } from './CallButton'
import { TripView } from './TripView'
import { ConductTripButton } from './ConductTripButton'

// ——— фильтры по стадии исполнения: названия/цвета — из ЕДИНОГО
//     СПРАВОЧНИКА 10–97 (unified-codes.ts); чип = фильтр главного
//     статуса, code — для подсказки ———
type StageKey = 'sent' | 'ack' | 'in_trip' | 'trip_done' | 'backhaul' | 'backhaul_done' | 'done' | 'cancelled'

const STAGE_META: Record<StageKey, { label: string; dot: string; code: number }> = {
  sent: { label: 'Задание отправлено', dot: 'bg-blue-600', code: 32 },   // задание у водителя, ждём подтверждения
  ack: { label: 'Задание принято', dot: 'bg-teal-500', code: 33 },
  in_trip: { label: 'В пути', dot: 'bg-emerald-500', code: 70 },      // исполнение 55–75 по фактам плеч
  trip_done: { label: 'Выгружен', dot: 'bg-teal-600', code: 80 },
  backhaul: { label: 'Поиск обратной загрузки', dot: 'bg-violet-500', code: 81 },
  backhaul_done: { label: 'Обратная загрузка выполнена', dot: 'bg-violet-600', code: 82 },
  done: { label: 'Закрыт', dot: 'bg-slate-600', code: 95 },
  cancelled: { label: 'Отменён', dot: 'bg-red-400', code: 97 },
}

/** Стадия исполнения рейса — ключ фильтра (та же лестница, что в позвоночнике) */
function stageOf(pos: UnifiedPosition): StageKey {
  if (pos.endStage === 1) return 'cancelled'
  if (pos.endStage === 0) return 'done'
  if (pos.railStage <= 1) return 'sent'
  if (pos.railStage === 2) return 'ack'
  if (pos.railStage === 3) return 'in_trip'
  if (pos.railStage === 4) return 'trip_done'
  if (pos.railStage === 5) return 'backhaul'
  return 'backhaul_done'
}

/** ЕДИНЫЙ КОД рейса (10–97) для позвоночника и компактного чипа — те же
 *  слова и краски, что в «Статусах заказов» и «Доставке готовой продукции»:
 *  рейс существует → задание уже отправлено (32), подтверждено — 33,
 *  исполнение по фактам плеч — 50–82, финал — 95/97 */
function tripCodeOf(pos: UnifiedPosition): number {
  if (pos.endStage === 1) return 97
  if (pos.endStage === 0) return 95
  const stage = Math.max(pos.railStage, 0)
  return [30, 32, 33, 70, 80, 81, 82][stage] ?? 70
}

// ——— KPI-плитки: значение считаем по всему парку, клик — фильтр ленты.
//     Названия и цвета — из ЕДИНОГО СПРАВОЧНИКА 10–97: плитка = фильтр
//     главного статуса, код — в чипе справа от числа ———
type KpiKey = 'active' | 'ack' | 'moving' | 'backhaul' | 'docs' | 'done'

// ——— цвета статусов плеч (лестница B5.1): ЕДИНЫЕ, из справочника кодов
//     (50–75 — исполнение emerald, 80 выгрузка teal, отмена red) ———
const LEG_DOT: Record<string, string> = {
  assigned: 'bg-emerald-600',        // 50 — плечо назначено (исполнитель назначен)
  en_route_to_loading: 'bg-emerald-500', // 55 — подача ТС
  at_loading: 'bg-emerald-500',     // 60 — погрузка
  loaded: 'bg-emerald-500',          // 65 — погружен
  en_route: 'bg-emerald-500',        // 70 — в пути
  at_unloading: 'bg-emerald-500',    // 75 — выгрузка
  unloaded: 'bg-teal-600',            // 80 — выгружен
  completed: 'bg-teal-600',          // 80+ — плечо закрыто
  cancelled: 'bg-red-400',           // — плечо снято
}

/** тип плеча: основное / возврат с грузом / порожний возврат */
const LEG_TYPE_META: Record<string, { label: string; icon: LucideIcon; chip: string }> = {
  main: { label: 'основное плечо', icon: Package, chip: 'bg-blue-50 text-blue-700' },
  return: { label: 'обратное плечо', icon: Repeat2, chip: 'bg-violet-50 text-violet-700' },
  empty_return: { label: 'порожний возврат', icon: Undo2, chip: 'bg-teal-50 text-teal-700' },
}

const TRIP_DOT: Record<string, string> = {
  draft: 'bg-slate-400',        // рейс-черновик (не поехал)
  active: 'bg-emerald-500',     // исполнение 50–82
  completed: 'bg-slate-600',    // 95 — закрыт
  cancelled: 'bg-red-400',      // отмена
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

export function TripExecutionPanel({ state, onChanged, onOpenMonitor, onFindOrder }: {
  state: StateResponse
  /** обновление состояния после действий в карточке рейса (drill-down) */
  onChanged?: () => void
  /** открыть подвкладку «Мониторинг» и навестись на водителя рейса */
  onOpenMonitor?: (driverId: string) => void
  /** перейти к строке заказа в рабочем реестре (по номеру) */
  onFindOrder?: (number: string) => void
}) {
  const [activeKpi, setActiveKpi] = useState<KpiKey | null>(null)
  const [activeStages, setActiveStages] = useState<Set<StageKey>>(() => new Set())
  const [q, setQ] = useState('')
  const [todayKey] = useState(() => dayKeyOf(Date.now()))
  /** свёрнутые карточки (позвоночник → компактный статус) */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  /** карточка рейса (drill-down в ленте): клик по строке рейса открывает
   *  карточку — как у реестра привлечённого транспорта */
  const [tripViewId, setTripViewId] = useState<string | null>(null)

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

  const kpiMeta: { id: KpiKey; label: string; dot: string; code: number | [number, number] | null }[] = [
    // плитка = фильтр главного статуса: подпись и цвет из справочника 10–97,
    // диапазон [50,82] — все живые стадии исполнения собственного парка
    { id: 'active', label: 'в исполнении', dot: 'bg-emerald-600', code: [50, 82] },
    { id: 'ack', label: 'задание отправлено', dot: 'bg-blue-600', code: 32 },
    { id: 'moving', label: 'в пути', dot: 'bg-emerald-500', code: 70 },
    { id: 'backhaul', label: 'поиск обратной загрузки', dot: 'bg-violet-500', code: 81 },
    { id: 'docs', label: 'документы и сверка', dot: 'bg-teal-600', code: 90 },
    { id: 'done', label: 'закрыт', dot: 'bg-slate-600', code: 95 },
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

  // ——— карточка рейса: drill-down прямо в ленте (клик по карточке) ———
  if (tripViewId) {
    return (
      <TripView
        tripId={tripViewId}
        state={state}
        onChanged={onChanged ?? (() => {})}
        onBack={() => setTripViewId(null)}
        backLabel="К исполнению"
      />
    )
  }

  return (
    <div className="space-y-3">
      {/* ——— KPI-плитки парка: клик — фильтр ленты; коды — чипами ——— */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {kpiMeta.map((k) => {
          const codeChip =
            k.code == null ? null
            : Array.isArray(k.code) ? (
              <span
                className="inline-flex h-5 items-center rounded-full bg-emerald-600 px-1.5 font-mono text-[10px] font-bold text-white"
                title="Коды исполнения 50–82: от назначения исполнителя до доставки обратной загрузки"
                aria-label="Коды исполнения 50–82"
              >
                {k.code[0]}–{k.code[1]}
              </span>
            ) : (
              <UnifiedCodeBadge code={k.code} title={`${k.code} · ${UNIFIED_STATUSES[k.code]?.label ?? ''} — единый статус`} />
            )
          return (
            <KpiTile
              key={k.id}
              value={kpiCounts[k.id] ?? 0}
              label={k.label}
              dot={k.dot}
              icon={codeChip}
              active={activeKpi === k.id}
              onClick={() => setActiveKpi(activeKpi === k.id ? null : k.id)}
              hint={activeKpi === k.id ? 'Сбросить фильтр' : `Показать только: ${k.label}`}
            />
          )
        })}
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
                    title={`Фильтр по статусу «${STAGE_META[k].label}» (код ${STAGE_META[k].code}) — ${stageCounts.get(k)}`}
                    className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                      on
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${STAGE_META[k].dot} ${on ? 'ring-2 ring-white/30' : ''}`} aria-hidden />
                    {STAGE_META[k].label}
                    <span className={`font-mono text-[10px] ${on ? 'text-white/50' : 'text-slate-300'}`}>{STAGE_META[k].code}</span>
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
            hint="Назначьте состав заявке в «Планировании» — рейс появится здесь и в «Доставке готовой продукции»"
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
                    onOpenTrip={() => setTripViewId(r.trip.id)}
                    onOpenMonitor={onOpenMonitor}
                    onFindOrder={onFindOrder}
                    onChanged={onChanged}
                  />
                ))}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** компактный статус свёрнутой карточки: точка текущего кода + код + подпись
 *  (словарь единого справочника — тот же, что в позвоночнике) */
function CompactTripStatus({ pos }: { pos: UnifiedPosition }) {
  const code = tripCodeOf(pos)
  const meta = UNIFIED_STATUSES[code]
  const label = meta?.label ?? '—'
  const dot = meta?.dot ?? 'bg-slate-400'
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
      title={`${code} · ${label} — текущий узел исполнения (разверните — увидите всю схему)`}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      <span className="font-mono text-[10px] text-slate-400">{code}</span>
      {label}
    </span>
  )
}

/** строка одного плеча рейса: тип, маршрут, лестница статусов, документы */
function LegRow({ leg, ordersById, onFindOrder, onChanged }: {
  leg: Leg
  ordersById: Map<string, StateResponse['orders'][number]>
  onFindOrder?: (number: string) => void
  /** перечитать состояние после проведения плеча */
  onChanged?: () => void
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
          onClick={(e) => { e.stopPropagation(); onFindOrder(order.number) }}
          title={`Открыть заказ №${order.number} в «Доставке готовой продукции»`}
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
      {/* «Провести поездку» в строке плеча: следующий этап лестницы —
          50 Назначен → 55 Подача → 60 Погрузка → 65 Погружен → 70 В пути →
          75 Выгрузка → 80 Выгружен → завершено; без приложения водителя
          логист ведёт заказ кликами прямо из ленты */}
      <span className="ml-auto shrink-0" onClick={(e) => e.stopPropagation()}>
        <ConductTripButton
          legId={leg.id}
          status={leg.status}
          onChanged={onChanged}
          className="h-5 px-2 text-[10px]"
        />
      </span>
    </div>
  )
}

/** карточка рейса в ленте исполнения: КЛИК — карточка рейса (drill-down
 *  прямо в ленте), кнопки справа — мониторинг и сворачивание схемы */
function TripCard({ row, ordersById, collapsed, onToggleCollapse, onOpenTrip, onOpenMonitor, onFindOrder, onChanged }: {
  row: Row
  ordersById: Map<string, StateResponse['orders'][number]>
  collapsed: boolean
  onToggleCollapse: () => void
  onOpenTrip?: (tripId: string) => void
  onOpenMonitor?: (driverId: string) => void
  onFindOrder?: (number: string) => void
  /** перечитать состояние после проведения плеча (кнопки в строках плечей) */
  onChanged?: () => void
}) {
  const { trip: t } = row
  const legs = [...(t.legs ?? [])].sort((a, b) => a.seq - b.seq)
  return (
    <div
      className={`rounded-lg border bg-white px-3 py-2.5 transition-colors ${onOpenTrip ? 'cursor-pointer hover:border-emerald-300 hover:bg-emerald-50/30' : 'border-slate-200'} border-slate-200`}
      onClick={() => onOpenTrip?.(t.id)}
      title={onOpenTrip ? 'Карточка рейса — исполнение по плечам, документы и действия' : undefined}
    >
      {/* строка-заголовок: водитель, состав, статусы, быстрые действия */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700" title="Собственный транспорт — парк АЭМЗ">
          <Truck className="h-3 w-3" aria-hidden />собственный
        </span>
        <span className="text-sm font-semibold text-slate-900" title="Водитель состава">
          {t.driver?.fullName ?? 'Состав не назначен'}
        </span>
        {t.driver?.phone && (
          <span onClick={(e) => e.stopPropagation()} className="flex items-center">
            <CallButton phone={t.driver.phone} name={t.driver.fullName} driverId={t.driverId} withLabel={false} className="h-6 w-6 p-0" />
          </span>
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
              onClick={(e) => { e.stopPropagation(); onOpenMonitor(t.driverId) }}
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
              onClick={(e) => { e.stopPropagation(); onOpenTrip(t.id) }}
              title="Открыть карточку рейса — исполнение по плечам, документы, действия"
              aria-label="Открыть карточку рейса"
              className="grid h-7 w-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleCollapse() }}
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
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-violet-50 px-2 text-[11px] font-semibold text-violet-700" title="Код 81 · Поиск обратной загрузки: машина освободилась и ждёт заявку обратного маршрута (биржа ATI.SU)">
            поиск обратной загрузки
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

      {/* плечи исполнения: лестница статусов каждого плеча + кнопка
          «Провести поездку» — логист ведёт плечо по этапам прямо из ленты */}
      {legs.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {legs.map((l) => (
            <LegRow key={l.id} leg={l} ordersById={ordersById} onFindOrder={onFindOrder} onChanged={onChanged} />
          ))}
        </div>
      )}

      {/* схема исполнения: ПОЗВОНОЧНИК единой системы статусов — одна
          линия узлов с кодами 10–97 в том же стиле, что «Статусы заказов»
          (директива: единая система статусов с одним стилем); свёрнутая
          карточка — компактный чип текущего кода */}
      <div className="mt-2">
        {collapsed ? <CompactTripStatus pos={row.position} /> : <UnifiedSpine code={tripCodeOf(row.position)} track="own" />}
      </div>
    </div>
  )
}
