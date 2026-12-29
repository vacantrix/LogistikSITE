'use client'

/**
 * «ОБРАТНЫЕ РЕЙСЫ ATI.SU» — списочная (карточная) версия объединённого
 * раздела: КВАДРАТНЫЕ карточки плеч с описанием — при клике карточка чуть
 * расширяется и открывает МИНИ-КАРТУ плеча (директива пользователя);
 * «Провести поездку» проводит рейс в пути вручную (приложения водителя
 * ещё нет — заказы не стопорятся). Заявки ATI.SU (карточки биржи с
 * пайплайном согласования) — вторым блоком ниже (kontur-workspace).
 * Карта с фиолетовыми точками грузов биржи — переключатель «Карта | Список»
 * в шапке раздела.
 *
 * Главный сценарий — ПОИСК ОБРАТНЫХ РЕЙСОВ ПОД ВОДИТЕЛЕЙ (не под заявки):
 * сверху лента «Водителям нужна обратка» — составы, освобождающиеся на
 * выгрузке без обратного плеча; кнопка «Найти обратку» открывает поиск
 * грузов вокруг точки выгрузки, найденный груз сразу закрепляется
 * «Обраткой к рейсу» (заявка берётся с площадки и продолжает согласование).
 * Ниже — рабочая лента диспетчера (как Excel-планировщик):
 *  — ЛЕНТА ПО ДАТАМ: строки-рейсы по дню погрузки, полосы дней как в
 *    «Статусах заказов» (сегодня синяя, завтра изумрудная, просрочка красная);
 *  — СТРОКА = ПЛЕЧО рейса: даты погрузки/выгрузки, клиент, продукт,
 *    точки-ГИПЕРССЫЛКИ (клик — поиск грузов в радиусе +100 км от точки),
 *    тягач (марка + гос.№ из справочника платформы), прицеп, водитель,
 *    ставка, ПРИМЕЧАНИЕ;
 *  — ЦВЕТА ПО СТАТУСАМ: левая кромка строки и чип — единый справочник 10–97
 *    (назначен → в пути → выгружен → поиск обратки → закрыт);
 *  — СПРАВА ДАННЫЕ МЕНЕДЖЕРА-контрагента (с кем заключалась сделка):
 *    имя, телефон-кнопка, почта — из заявки ATI.SU или заполненные логистом;
 *  — РАЗДЕЛЕНИЕ ПО ТИПАМ МАШИН: фильтр-чипы по типу прицепа (тент/реф/борт/
 *    контейнеровоз) + поиск по госномеру/марке/водителю/клиенту.
 *
 * ОЧЕРЕДЬ «К ПЛАНУ» (заказы без рейса и сделки ATI.SU без состава) живёт
 * в виде «Список» раздела «Собственный транспорт» — единый реестр источников.
 *
 * Данные — общий /api/state рабочего пространства (пульс 30 с + шина):
 * панель только отражает план, статусы двигает исполнение (водитель/логист).
 */
import { useMemo, useState } from 'react'
import {
  AlertTriangle, ArrowRight, Calendar, CalendarClock, CalendarDays, ChevronDown, ChevronRight, ClipboardList,
  Factory, Mail, MapPin, Package, Pencil, Plus, Radar, Repeat2, Search, Truck, Undo2, X, type LucideIcon,
} from 'lucide-react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EmptyState, KpiTile } from '@/components/platform/common'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { STATUS_LABELS, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import { buildPlan, fmtWhen } from '@/lib/kontur/planner'
import { UNIFIED_STATUSES, unifiedCodeOfLeg } from '@/lib/unified-codes'
import type { AtiDealDto, Leg, PlanningRadiusLoad, StateResponse, Trip } from '@/lib/kontur/client-types'
import { CallButton } from './CallButton'
import { Pill } from './bits'
import { RadiusLoadDialog } from './RadiusLoadDialog'
import { PlanRowDialog } from './PlanRowDialog'
import { PlanDealDialog } from './PlanDealDialog'
import { IntakeQuickDialog, type IntakeLoadPrefill } from '@/components/platform/intake'
import { SuRouteMiniMap } from './route-mini-map'
import { ConductTripButton } from './ConductTripButton'

// ——— цвета статусов плеч (лестница): единый справочник 10–97 ———
const LEG_DOT: Record<string, string> = {
  assigned: 'bg-emerald-600',
  en_route_to_loading: 'bg-emerald-500',
  at_loading: 'bg-emerald-500',
  loaded: 'bg-emerald-500',
  en_route: 'bg-emerald-500',
  at_unloading: 'bg-emerald-500',
  unloaded: 'bg-teal-600',
  completed: 'bg-teal-600',
  cancelled: 'bg-red-400',
}
const LEG_BORDER: Record<string, string> = {
  assigned: 'border-l-emerald-500',
  en_route_to_loading: 'border-l-emerald-400',
  at_loading: 'border-l-emerald-400',
  loaded: 'border-l-emerald-400',
  en_route: 'border-l-emerald-400',
  at_unloading: 'border-l-emerald-400',
  unloaded: 'border-l-teal-500',
  completed: 'border-l-teal-600',
  cancelled: 'border-l-red-400',
}

const LEG_TYPE_META: Record<string, { label: string; chip: string }> = {
  main: { label: 'основное плечо', chip: 'bg-blue-50 text-blue-700' },
  return: { label: 'обратное плечо', chip: 'bg-violet-50 text-violet-700' },
  empty_return: { label: 'порожний возврат', chip: 'bg-teal-50 text-teal-700' },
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

/** дата из ISO; null — не разобрана */
function dateMsOf(raw: string | null | undefined): number | null {
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isNaN(t) ? null : t
}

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

/** тип состава по прицепу: «Полуприцеп тент» → «Тент» */
export function vehicleTypeOf(trip: Trip | null | undefined): string {
  const t = norm(trip?.trailer?.type)
  if (!t) return 'Без прицепа'
  if (t.includes('тент')) return 'Тент'
  if (t.includes('реф')) return 'Реф'
  if (t.includes('борт')) return 'Борт'
  if (t.includes('контейнер')) return 'Контейнеровоз'
  if (t.includes('изотерм')) return 'Изотерм'
  return 'Прочий'
}

const TYPE_ORDER = ['Тент', 'Реф', 'Борт', 'Контейнеровоз', 'Изотерм', 'Прочий', 'Без прицепа']

/** строка ленты — одно плечо рейса (строка срез-листа Excel) */
interface PlanRow {
  key: string
  leg: Leg
  trip: Trip
  customer: string
  comment: string
  vehicleType: string
  overdue: boolean
  awaitingBackhaul: boolean
  freesPoint: string | null
}

/** очередь к плану (заказ без рейса либо сделка ATI.SU без состава) —
 *  единый реестр источников в виде «Список» раздела; здесь — только счётчик */
export function queueCountOf(state: StateResponse): number {
  const plannedOrderIds = new Set(state.trips.flatMap((t) => t.legs.map((l) => l.orderId).filter(Boolean)))
  const plannedDealIds = new Set(state.trips.flatMap((t) => t.legs.map((l) => l.dealId).filter(Boolean)))
  const orders = state.orders.filter((o) => !plannedOrderIds.has(o.id)).length
  const deals = state.deals.filter((d) => d.status === 'active' && !plannedDealIds.has(d.id)).length
  return orders + deals
}

export function BackhaulPanel({ state, onChanged, nowTick, onOpenTrip, cardGrid = false }: {
  state: StateResponse
  /** перечитать /api/state после действий */
  onChanged: () => void
  nowTick: number
  onOpenTrip?: (tripId: string) => void
  /** карточная версия раздела «Обратные рейсы»: план плеч по дням — карточки
   *  заказов сеткой 2×2 (две колонки), а не вертикальная лента */
  cardGrid?: boolean
}) {
  const [q, setQ] = useState('')
  const [typeFilter, setTypeFilter] = useState<string>('Все')
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(new Set())

  // модалы
  const [radiusTarget, setRadiusTarget] = useState<{
    point: string
    kind: 'unload' | 'load'
    tripId: string | null
    /** водитель рейса — для кнопки «Обраткой к рейсу» (сценарий «под водителя») */
    trip: { driverName: string; vehicleLabel: string } | null
  } | null>(null)
  const [rowDialog, setRowDialog] = useState<{ mode: 'create' } | { mode: 'edit'; leg: Leg; customer: string; comment: string } | null>(null)
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [intakePrefill, setIntakePrefill] = useState<IntakeLoadPrefill | null>(null)

  const todayKey = dayKeyOf(nowTick)

  // ——— движок планирования: освобождения, обратки, сводка ———
  const plan = useMemo(
    () => buildPlan(state, nowTick, state.basePoint),
    [state, nowTick],
  )
  const freesByTrip = useMemo(() => {
    const m = new Map<string, { at: number | null; point: string | null; awaiting: boolean }>()
    for (const r of plan.rows) {
      if (!r.tripId) continue
      const unload = r.events.filter((e) => e.kind === 'unload').slice(-1)[0]
      m.set(r.tripId, { at: r.freesAt, point: unload?.toPoint ?? null, awaiting: r.awaitingBackhaul })
    }
    return m
  }, [plan])

  const ordersById = useMemo(() => new Map(state.orders.map((o) => [o.id, o])), [state.orders])

  // ——— составы, которым нужна обратка — драйверная очередь раздела ———
  // сценарий «под водителя»: диспетчер ищет обратные рейсы водителям, а не
  // заявкам — отсюда один клик до поиска грузов вокруг точки выгрузки
  const awaitingDrivers = useMemo(() => {
    const seen = new Set<string>()
    const out: {
      tripId: string
      driverName: string
      phone: string | null
      vehicleLabel: string
      vehicleType: string
      freesAt: number | null
      freesPoint: string | null
    }[] = []
    for (const r of plan.rows) {
      if (!r.awaitingBackhaul || !r.tripId || seen.has(r.tripId)) continue
      seen.add(r.tripId)
      const trip = state.trips.find((t) => t.id === r.tripId) ?? null
      out.push({
        tripId: r.tripId,
        driverName: r.driverName,
        phone: r.phone,
        vehicleLabel: r.vehicleLabel,
        vehicleType: vehicleTypeOf(trip),
        freesAt: r.freesAt,
        freesPoint: freesByTrip.get(r.tripId)?.point ?? null,
      })
    }
    out.sort((a, b) => (a.freesAt ?? Infinity) - (b.freesAt ?? Infinity))
    return out
  }, [plan.rows, state.trips, freesByTrip])

  // ——— строки ленты: плечи всех живых рейсов ———
  const rows = useMemo<PlanRow[]>(() => {
    const out: PlanRow[] = []
    for (const trip of state.trips) {
      if (trip.status === 'cancelled') continue
      const frees = freesByTrip.get(trip.id) ?? null
      for (const leg of trip.legs) {
        if (leg.status === 'cancelled') continue
        const order = leg.orderId ? ordersById.get(leg.orderId) : null
        const deal = leg.dealId ? state.deals.find((d) => d.id === leg.dealId) : null
        let comment = ''
        try {
          if (order?.extra) comment = (JSON.parse(order.extra) as { comment?: string }).comment ?? ''
        } catch { /* extra не JSON — пропускаем */ }
        const loadMs = dateMsOf(leg.loadDatePlan ?? leg.loadDateFact)
        const overdue = !!leg.loadDatePlan && dateMsOf(leg.loadDatePlan) != null && loadMs! < todayKey && leg.status !== 'completed' && leg.status !== 'unloaded' && !leg.loadDateFact
        out.push({
          key: leg.id,
          leg,
          trip,
          customer: order?.customer ?? deal?.carrierFirm ?? '—',
          comment: comment || deal?.comment || '',
          vehicleType: vehicleTypeOf(trip),
          overdue,
          awaitingBackhaul: !!(frees?.awaiting && leg.type !== 'return'),
          freesPoint: frees?.point ?? null,
        })
      }
    }
    // по дате погрузки, затем по рейсу и порядку плеч
    out.sort((a, b) => {
      const da = dateMsOf(a.leg.loadDatePlan) ?? dateMsOf(a.trip.createdAt) ?? Infinity
      const db = dateMsOf(b.leg.loadDatePlan) ?? dateMsOf(b.trip.createdAt) ?? Infinity
      return da - db || a.trip.id.localeCompare(b.trip.id) || a.leg.seq - b.leg.seq
    })
    return out
  }, [state.trips, state.deals, ordersById, freesByTrip, todayKey])

  // ——— очередь к плану: только счётчик для KPI — сам блок в виде «Список» ———
  const queueCount = useMemo(() => queueCountOf(state), [state])

  // ——— фильтры ———
  const typeCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r.vehicleType, (m.get(r.vehicleType) ?? 0) + 1)
    return m
  }, [rows])

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows) {
      const key = r.leg.status
      m.set(key, (m.get(key) ?? 0) + 1)
    }
    return m
  }, [rows])

  const filtered = useMemo(() => {
    const needle = norm(q)
    return rows.filter((r) => {
      if (typeFilter !== 'Все' && r.vehicleType !== typeFilter) return false
      if (statusFilter && r.leg.status !== statusFilter) return false
      if (!needle) return true
      const hay = [
        r.trip.vehicle?.brand, r.trip.vehicle?.plate, r.trip.trailer?.plate,
        r.trip.driver?.fullName, r.customer, r.leg.cargoDesc, r.leg.loadPoint, r.leg.unloadPoint,
        r.leg.managerName, r.leg.managerPhone,
      ].map(norm).join(' ')
      return hay.includes(needle)
    })
  }, [rows, q, typeFilter, statusFilter])

  // группировка по дню погрузки
  const groups = useMemo(() => {
    const g = new Map<number, PlanRow[]>()
    for (const r of filtered) {
      const ms = dateMsOf(r.leg.loadDatePlan) ?? dateMsOf(r.trip.createdAt) ?? nowTick
      const k = dayKeyOf(ms)
      const arr = g.get(k) ?? []
      arr.push(r)
      g.set(k, arr)
    }
    return [...g.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([key, rs]) => ({ key: `d${key}`, dayKey: key, rows: rs, ...dayLabel(key, todayKey) }))
  }, [filtered, nowTick, todayKey])

  // ——— KPI ———
  const kpi = useMemo(() => {
    const activeTrips = state.trips.filter((t) => t.status === 'active').length
    const busyDrivers = new Set(state.trips.filter((t) => t.status === 'active' || t.status === 'draft').map((t) => t.driverId))
    const freeCompositions = state.drivers.filter((d) => d.status === 'active' && !busyDrivers.has(d.id)).length
    return {
      activeTrips,
      loadsToday: plan.summary.loadsToday,
      unloadsToday: plan.summary.unloadsToday,
      awaiting: plan.rows.filter((r) => r.awaitingBackhaul).length,
      freeCompositions,
      queue: queueCount,
      overdue: rows.filter((r) => r.overdue).length,
    }
  }, [state.trips, state.drivers, plan, queueCount, rows])

  const hasFilters = q.trim() !== '' || typeFilter !== 'Все' || statusFilter != null
  const resetAll = () => { setQ(''); setTypeFilter('Все'); setStatusFilter(null) }

  return (
    <div className="space-y-4">
      {/* ——— плитки-счётчики (клик — фильтр) ——— */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiTile
          label="Рейсов в плане"
          value={kpi.activeTrips}
          dot="bg-emerald-500"
          hint="Активные рейсы собственного парка — строки ленты ниже"
          onClick={() => setStatusFilter(null)}
        />
        <KpiTile
          label="Погрузок сегодня"
          value={kpi.loadsToday}
          dot="bg-blue-500"
          hint="События погрузки по плану на сегодня (включая факт)"
        />
        <KpiTile
          label="Выгрузок сегодня"
          value={kpi.unloadsToday}
          dot="bg-teal-500"
          hint="События выгрузки по плану на сегодня — машина освободится, ищите обратку"
        />
        <KpiTile
          label="Ждут обратку"
          value={kpi.awaiting}
          dot="bg-violet-500"
          hint="Составы на выгрузке без обратного плеча — лента «Водителям нужна обратка» сверху: ищите груз под водителя, кнопка «Найти обратку»"
        />
        <KpiTile
          label="Очередь к плану"
          value={kpi.queue}
          dot="bg-amber-500"
          hint={`Заказы без рейса и заявки ATI.SU без состава — блок «Очередь к плану» в виде «Список» раздела · свободных водителей ${kpi.freeCompositions}`}
        />
      </div>

      {/* ——— фильтры: поиск + типы машин + статусы ——— */}
      <Card>
        <CardContent className="space-y-2.5 p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1 md:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Госномер, марка, водитель, клиент, груз, точка…"
                className="h-8 pl-8 text-xs"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Очистить поиск">
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </div>
            {/* типы машин: разделение срез-листа по типу прицепа */}
            <div className="flex flex-wrap gap-1.5">
              {['Все', ...TYPE_ORDER.filter((t) => typeCounts.get(t))].map((t) => {
                const count = t === 'Все' ? rows.length : typeCounts.get(t) ?? 0
                const active = typeFilter === t
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    aria-pressed={active}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
                      active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                    title={t === 'Все' ? 'Все типы составов' : `Составы с прицепом: ${t.toLowerCase()}`}
                  >
                    {t}
                    <span className={`rounded-full px-1 text-[10px] tabular-nums ${active ? 'bg-white/20' : 'bg-slate-100'}`}>{count}</span>
                  </button>
                )
              })}
            </div>
            <div className="ml-auto flex items-center gap-2">
              {hasFilters && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={resetAll}>Сбросить</Button>
              )}
              <Button size="sm" className="h-7 text-[11px]" onClick={() => setRowDialog({ mode: 'create' })} title="Новая строка плана: клиент, маршрут, состав — как строка Excel-планировщика">
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />Рейс в план
              </Button>
            </div>
          </div>
          {/* статусы плеч: единый справочник 10–97 */}
          <div className="flex flex-wrap gap-1.5">
            {[...statusCounts.entries()]
              .sort((a, b) => (LEG_ORDER[a[0]] ?? 99) - (LEG_ORDER[b[0]] ?? 99))
              .map(([status, count]) => {
                const active = statusFilter === status
                const label = STATUS_LABELS[status] ?? status
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(active ? null : status)}
                    aria-pressed={active}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
                      active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${LEG_DOT[status] ?? 'bg-slate-400'}`} aria-hidden />
                    {label}
                    <span className={`rounded-full px-1 text-[10px] tabular-nums ${active ? 'bg-white/20' : 'bg-slate-100'}`}>{count}</span>
                  </button>
                )
              })}
            {kpi.overdue > 0 && (
              <Pill className="bg-red-50 text-red-700" >⚠ просрочка: {kpi.overdue}</Pill>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ——— ВОДИТЕЛЯМ НУЖНА ОБРАТКА — драйверная очередь раздела ———
          главный сценарий: ищем обратные рейсы под водителей (не под заявки):
          состав без обратного плеча — отсюда в один клик открывается поиск
          грузов вокруг точки выгрузки этого водителя */}
      {awaitingDrivers.length > 0 && (
        <Card className="border-violet-200 bg-violet-50/40 shadow-sm">
          <CardContent className="p-3.5">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Radar className="h-4 w-4 text-violet-600" aria-hidden />
              <span className="text-sm font-bold text-slate-800">Водителям нужна обратка</span>
              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-700">
                {awaitingDrivers.length} {plural(awaitingDrivers.length, ['состав', 'состава', 'составов'])}
              </span>
              <span className="ml-auto truncate text-xs text-slate-400">
                освободятся на выгрузке без обратного плеча — ищите груз под водителя
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-1.5 xl:grid-cols-2">
              {awaitingDrivers.map((d) => {
                const freesPoint = d.freesPoint ?? state.basePoint ?? ''
                const freed = d.freesAt != null && d.freesAt <= nowTick
                return (
                  <div
                    key={d.tripId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-violet-200/70 bg-white px-3 py-2 transition-colors hover:border-violet-300"
                  >
                    <div className="min-w-0 flex-1 basis-56">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-slate-900" title={d.driverName}>{d.driverName}</span>
                        {d.phone && <CallButton phone={d.phone} name={d.driverName} withLabel={false} className="h-5 w-5 p-0" />}
                      </div>
                      <div className="truncate text-xs text-slate-500" title={`${d.vehicleLabel} · ${d.vehicleType}`}>
                        {d.vehicleLabel} · {d.vehicleType}
                      </div>
                    </div>
                    <div className="min-w-0 basis-64 text-xs text-slate-600">
                      {freed ? (
                        <span className="font-semibold text-violet-700">
                          свободен · ждёт обратку{freesPoint ? ` в ${freesPoint}` : ''}
                        </span>
                      ) : (
                        <span>
                          освободится <b>{fmtWhen(d.freesAt, nowTick)}</b>
                          {freesPoint ? ` · ${freesPoint}` : ''}
                        </span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => setRadiusTarget({
                        point: freesPoint,
                        kind: 'unload',
                        tripId: d.tripId,
                        trip: { driverName: d.driverName, vehicleLabel: d.vehicleLabel },
                      })}
                      title={`Грузы в радиусе +100 км от ${freesPoint}: найденный груз закрепится обратным плечом за рейсом ${d.driverName}`}
                    >
                      <Radar className="mr-1 h-3 w-3" aria-hidden />Найти обратку
                    </Button>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ——— лента по датам: полоса дня + строки-плечи ——— */}
      {groups.length === 0 ? (
        rows.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="h-8 w-8 text-slate-300" aria-hidden />}
            title="План пока пуст"
            hint="Добавьте рейс в план («Рейс в план») или назначьте состав заказу — строки появятся в ленте по датам"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
            <p className="font-medium text-slate-700">Под фильтры ничего не подошло</p>
            <p className="text-xs text-slate-400">в плане {rows.length} {plural(rows.length, ['строка', 'строки', 'строк'])} — сбросьте фильтры или измените поиск</p>
            <Button size="sm" variant="outline" onClick={resetAll}>Сбросить фильтры</Button>
          </div>
        )
      ) : (
        <div className="space-y-2">
          {groups.map((g) => {
            const T = DAY_TONE[g.tone]
            const DayIcon = T.Icon
            const collapsed = collapsedDays.has(g.key)
            return (
              <div key={g.key} className="space-y-1.5">
                <div className={`z-20 flex items-center gap-2.5 rounded-lg border px-3 py-2 shadow-sm md:sticky md:top-[var(--header-h,105px)] ${T.band}`}>
                  <button type="button" onClick={() => setCollapsedDays(toggleDays(collapsedDays, g.key))} className="shrink-0" aria-label={collapsed ? 'Развернуть день' : 'Свернуть день'}>
                    {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
                  </button>
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${T.chip}`} aria-hidden>
                    <DayIcon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 truncate text-sm font-bold tracking-tight">{g.text}</span>
                  <span className="ml-auto shrink-0 rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums opacity-80" title="Строк плана в этот день">
                    {g.rows.length} {plural(g.rows.length, ['рейс', 'рейса', 'рейсов'])}
                  </span>
                </div>
                {/* карточная версия — сетка 2×2: план плеч дня КВАДРАТНЫМИ
                    карточками (клик чуть расширяет карточку и открывает
                    мини-карту — директива «списочная форма квадратами») */}
                <div className={cardGrid ? 'grid grid-cols-1 gap-2 xl:grid-cols-2' : 'space-y-1.5'}>
                  {!collapsed && g.rows.map((r) => (
                    <PlanLine
                      key={r.key}
                      row={r}
                      onPointClick={(point, kind) => setRadiusTarget({
                        point,
                        kind,
                        tripId: r.trip.id,
                        trip: {
                          driverName: r.trip.driver?.fullName ?? '',
                          vehicleLabel: r.trip.vehicle ? `${r.trip.vehicle.brand} · ${r.trip.vehicle.plate}` : '—',
                        },
                      })}
                      onEdit={() => setRowDialog({ mode: 'edit', leg: r.leg, customer: r.customer, comment: r.comment })}
                      onOpenTrip={onOpenTrip}
                      onChanged={onChanged}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ——— легенда чтения строки ——— */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
        <span className="font-medium text-slate-600">Как читать строку:</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden />назначен (50)</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden />в пути (55–75)</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-teal-600" aria-hidden />выгружен (80+)</span>
        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3 text-violet-500" aria-hidden />клик по точке — грузы в радиусе +100 км</span>
        <span className="inline-flex items-center gap-1"><Radar className="h-3 w-3 text-violet-500" aria-hidden />«найти обратку» — от точки выгрузки, «Обраткой к рейсу» — груз сразу в план водителя</span>
        <span className="inline-flex items-center gap-1 text-emerald-700"><Truck className="h-3 w-3" aria-hidden />марка ТС, госномера и прицеп — из справочника платформы</span>
      </div>

      {/* ——— модалы ——— */}
      <RadiusLoadDialog
        point={radiusTarget?.point ?? null}
        kind={radiusTarget?.kind ?? 'unload'}
        tripId={radiusTarget?.tripId ?? null}
        trip={radiusTarget?.trip ?? null}
        onClose={() => setRadiusTarget(null)}
        onChanged={onChanged}
        onCreateIntake={(load, searchPoint, radiusKm) => {
          setRadiusTarget(null)
          // заявка в «АЭМЗ поток» с автозаполнением из найденного груза:
          // платформа подтягивает всё, что возможно; источник — внутренняя площадка
          setIntakePrefill({
            cargo: load.cargo || '',
            weightT: load.weightT,
            fromPoint: load.from || searchPoint,
            toPoint: load.to || '',
            loadDate: load.loadDateFrom || '',
            rate: load.rate ?? undefined,
            note: load.note || '',
            source: load.loadId ? 'ati-board' : 'manual',
            cargoNumber: load.cargoNumber || null,
            searchPoint, radiusKm,
          })
        }}
      />
      <IntakeQuickDialog
        prefillLoad={intakePrefill}
        basePoint={state.basePoint ?? null}
        onDone={onChanged}
        onClose={() => setIntakePrefill(null)}
      />
      {rowDialog && (
        <PlanRowDialog
          open
          mode={rowDialog.mode}
          initial={rowDialog.mode === 'edit' ? { leg: rowDialog.leg, customer: rowDialog.customer, comment: rowDialog.comment } : null}
          state={state}
          onClose={() => setRowDialog(null)}
          onChanged={onChanged}
        />
      )}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(o) => { if (!o) setPlanDeal(null) }}
        onDone={(tripId) => { setPlanDeal(null); onChanged(); if (tripId) onOpenTrip?.(tripId) }}
      />
    </div>
  )
}

function toggleDays(prev: Set<string>, key: string): Set<string> {
  const next = new Set(prev)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

/** порядок статусов плеча в фильтрах (лестница исполнения) */
const LEG_ORDER: Record<string, number> = {
  assigned: 0, en_route_to_loading: 1, at_loading: 2, loaded: 3, en_route: 4, at_unloading: 5, unloaded: 6, completed: 7,
}

/** КАРТОЧКА ПЛЕЧА ПЛАНА — квадратная карточка с описанием (директива:
 *  «списочная форма — квадратами, в которых описание, при клике чуть
 *  расширяется и открывается мини-карта»): свёрнутая карточка читается
 *  сверху вниз (статус → клиент → маршрут → состав → дата), КЛИК чуть
 *  расширяет её и открывает МИНИ-КАРТУ плеча + срез-лист Excel (даты,
 *  ставки, менеджер) и действия. Рейс в пути — кнопка «Провести поездку»
 *  прямо на карточке (пока приложения водителя нет, логист проводит
 *  этапы сам — заказы не стопорятся). Клик по точке — поиск грузов
 *  вокруг неё (радиус +100 км) */
function PlanLine({ row, onPointClick, onEdit, onOpenTrip, onChanged }: {
  row: PlanRow
  onPointClick: (point: string, kind: 'load' | 'unload') => void
  onEdit: () => void
  onOpenTrip?: (tripId: string) => void
  /** перечитать /api/state после «Провести поездку» */
  onChanged?: () => void
}) {
  const { leg, trip } = row
  const [open, setOpen] = useState(false)
  const type = LEG_TYPE_META[leg.type] ?? { label: leg.type, chip: 'bg-slate-100 text-slate-600' }
  const status = leg.status
  const code = unifiedCodeOfLeg(status, trip.status === 'completed')
  const inTransit = status === 'en_route'

  return (
    <div
      className={`rounded-lg border border-l-4 border-slate-200 bg-white px-3 py-2.5 transition-all ${open ? 'border-slate-300 shadow-md' : 'hover:border-slate-300 hover:shadow-sm'} ${LEG_BORDER[status] ?? 'border-l-slate-300'} ${row.overdue ? 'bg-red-50/40' : ''} ${open ? 'animate-in fade-in slide-in-from-top-1 duration-200' : ''}`}
    >
      {/* ——— ЗАГОЛОВОК (всегда виден): клик чуть расширяет карточку и
          открывает мини-карту ——— */}
      <button
        type="button"
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={open ? 'Свернуть карточку' : 'Раскрыть: мини-карта плеча, детали и действия'}
      >
        <span className="shrink-0 text-slate-400 transition-transform duration-200" aria-hidden>
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>
        <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[10px] font-semibold ${type.chip}`} title={`Плечо ${leg.seq} · ${type.label}`}>
          {leg.type === 'return' ? <Repeat2 className="h-3 w-3" aria-hidden /> : leg.type === 'empty_return' ? <Undo2 className="h-3 w-3" aria-hidden /> : <Package className="h-3 w-3" aria-hidden />}
          {leg.seq}
        </span>
        <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600" title={`Статус плеча: ${STATUS_LABELS[status] ?? status}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${LEG_DOT[status] ?? 'bg-slate-400'}`} aria-hidden />
          {STATUS_LABELS[status] ?? status}
        </span>
        <UnifiedCodeBadge code={code} />
        {leg.cargoSource === 'ati' && <Pill className="bg-violet-50 text-violet-700" title="Плечо — согласованный груз с биржи ATI.SU">ATI.SU</Pill>}
        {row.awaitingBackhaul && (
          <Pill className="animate-pulse bg-violet-100 text-violet-800" title="Состав освобождается на выгрузке — нужен обратный груз (клик по точке выгрузки)">
            нужен обратный груз
          </Pill>
        )}
        {row.overdue && <Pill className="bg-red-50 text-red-700">просрочка</Pill>}
        {/* клиент — крупно на карточке */}
        <span className="min-w-0 flex-1 basis-40 truncate text-sm font-semibold text-slate-900" title={row.customer}>{row.customer}</span>
        <span className="ml-auto shrink-0 font-mono text-xs font-semibold text-slate-500" title={`Погрузка: ${fmtDate(leg.loadDatePlan ?? leg.loadDateFact)}`}>
          {fmtDate(leg.loadDatePlan ?? leg.loadDateFact)}
        </span>
      </button>

      {/* ——— ОПИСАНИЕ (свернуто): маршрут → состав → ставка — читается
          одним взглядом без раскрытия ——— */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-slate-800">
          <MapPin className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
          <span className="truncate font-semibold" title={`Погрузка: ${leg.loadPoint}`}>{leg.loadPoint}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-slate-300" aria-hidden />
          <span className="truncate font-semibold text-violet-800" title={`Выгрузка: ${leg.unloadPoint}`}>{leg.unloadPoint}</span>
        </span>
        <span className="inline-flex min-w-0 items-center gap-1" title={trip.vehicle ? `${trip.vehicle.brand} (${trip.vehicle.plate})${trip.driver ? ` · ${trip.driver.fullName}` : ''}` : 'состав не назначен'}>
          <Truck className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
          <span className="truncate">{trip.vehicle ? `${trip.vehicle.plate}${trip.driver ? ` · ${trip.driver.fullName}` : ''}` : '—'}</span>
        </span>
        <span className="ml-auto shrink-0 font-mono font-bold text-slate-900" title="Ставка плеча">
          {leg.rate != null ? `${Math.round(leg.rate).toLocaleString('ru-RU')} ₽` : '—'}
        </span>
      </div>

      {/* рейс в пути — кнопка «Провести поездку» прямо на карточке: пока
          приложения водителя нет, заказы не стопорятся */}
      {inTransit && (
        <div className="mt-2">
          <ConductTripButton legId={leg.id} status={leg.status} onChanged={onChanged} />
        </div>
      )}

      {/* ——— РАСКРЫТАЯ ЧАСТЬ: мини-карта плеча + срез-лист Excel + действия ——— */}
      {open && (
        <div className="mt-2.5 space-y-2.5 border-t border-slate-100 pt-2.5">
          {/* мини-карта плеча: погрузка «П» → выгрузка «В» + дуга (как на
              большой карте раздела, только компактно) */}
          <div className="overflow-hidden rounded-lg border border-slate-100" title="Маршрут плеча на маленькой карте: погрузка «П» → выгрузка «В», дуга со стрелкой — как на большой карте раздела">
            <SuRouteMiniMap
              from={leg.loadPoint}
              to={leg.unloadPoint}
              color={leg.type === 'return' ? '#7c3aed' : '#0d9488'}
              height={110}
              toTitle={`выгрузка: ${leg.unloadPoint}`}
            />
          </div>

          {/* действия раскрытой карточки: провести поездку (все активные
              статусы), правка, карточка рейса */}
          <div className="flex flex-wrap items-center gap-1.5">
            <ConductTripButton legId={leg.id} status={leg.status} onChanged={onChanged} />
            <Button size="sm" variant="outline" className="h-8" onClick={onEdit} title="Правка плановых полей строки: даты, ставка, груз, менеджер">
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden />Правка
            </Button>
            {onOpenTrip && (
              <Button size="sm" variant="outline" className="h-8" onClick={() => onOpenTrip(trip.id)} title="Карточка рейса в реестре — исполнение, документы, статусы">
                <ClipboardList className="mr-1 h-3.5 w-3.5" aria-hidden />Рейс
              </Button>
            )}
          </div>

          {/* тело строки — колонки срез-листа Excel + СПРАВА блок менеджера */}
          <div className="flex flex-wrap gap-x-4 gap-y-2">
        {/* даты */}
        <div className="min-w-0 shrink-0 text-xs">
          <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Погрузка</div>
          <div className={`font-mono font-semibold ${row.overdue ? 'text-red-600' : 'text-slate-800'}`}>
            {fmtDate(leg.loadDatePlan ?? leg.loadDateFact)}
          </div>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Выгрузка</div>
          <div className="font-mono font-semibold text-slate-800">{fmtDate(leg.unloadDatePlan ?? leg.unloadDateFact)}</div>
        </div>

        {/* клиент + продукт */}
        <div className="min-w-0 basis-40">
          <div className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            <Factory className="h-3 w-3" aria-hidden />Клиент
          </div>
          <div className="truncate text-sm font-semibold text-slate-900" title={row.customer}>{row.customer}</div>
          <div className="mt-0.5 truncate text-xs text-slate-500" title={leg.cargoDesc ?? ''}>
            {leg.cargoDesc || '—'}{leg.weightT != null ? ` · ${leg.weightT} т` : ''}
          </div>
        </div>

        {/* точки-гиперссылки: клик — поиск грузов в радиусе +100 км */}
        <div className="min-w-0 basis-56">
          <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Маршрут</div>
          <button
            type="button"
            onClick={() => onPointClick(leg.loadPoint, 'load')}
            className="flex max-w-full items-center gap-1 text-left text-xs font-semibold text-blue-700 underline decoration-blue-200 decoration-dotted underline-offset-2 transition-colors hover:decoration-blue-500"
            title={`${leg.loadPoint} — грузы в радиусе +100 км от точки погрузки`}
          >
            <MapPin className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">{leg.loadPoint}</span>
          </button>
          <div className="my-0.5 flex items-center gap-1 pl-1 text-slate-300">
            <ArrowRight className="h-3 w-3" aria-hidden />
          </div>
          <button
            type="button"
            onClick={() => onPointClick(leg.unloadPoint, 'unload')}
            className="flex max-w-full items-center gap-1 text-left text-xs font-semibold text-violet-700 underline decoration-violet-200 decoration-dotted underline-offset-2 transition-colors hover:decoration-violet-500"
            title={`${leg.unloadPoint} — обратный груз в радиусе +100 км от точки выгрузки`}
          >
            <MapPin className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">{leg.unloadPoint}</span>
          </button>
        </div>

        {/* тягач + прицеп + водитель — из справочника платформы */}
        <div className="min-w-0 basis-52">
          <div className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            <Truck className="h-3 w-3" aria-hidden />Состав
          </div>
          <div className="truncate text-xs font-semibold text-slate-800" title={trip.vehicle ? `${trip.vehicle.brand} (${trip.vehicle.plate})` : '—'}>
            {trip.vehicle ? `${trip.vehicle.brand} · ${trip.vehicle.plate}` : '—'}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-500" title={trip.trailer ? `${trip.trailer.brand} · ${trip.trailer.type}` : 'прицеп не назначен'}>
            {trip.trailer ? `${trip.trailer.plate} · ${vehicleTypeOf(trip)}` : 'без прицепа'}
          </div>
          {trip.driver && (
            <div className="mt-1 flex items-center gap-1.5">
              <span className="truncate text-xs font-medium text-slate-700" title={trip.driver.fullName}>{trip.driver.fullName}</span>
              {trip.driver.phone && <CallButton phone={trip.driver.phone} name={trip.driver.fullName} driverId={trip.driverId} withLabel={false} className="h-5 w-5 p-0" />}
            </div>
          )}
        </div>

        {/* ставка */}
        <div className="min-w-0 shrink-0">
          <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Ставка</div>
          <div className="font-mono text-sm font-bold text-slate-900">
            {leg.rate != null ? `${Math.round(leg.rate).toLocaleString('ru-RU')} ₽` : '—'}
          </div>
          {leg.kmPlan != null && <div className="mt-0.5 font-mono text-[11px] text-slate-500">{leg.kmPlan.toLocaleString('ru-RU')} км</div>}
        </div>

        {/* СПРАВА: данные менеджера — с кем заключались (как правая колонка Excel) */}
        <div className="ml-auto min-w-0 max-w-xs flex-1 basis-52 rounded-lg border border-emerald-100 bg-emerald-50/60 px-3 py-2">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Менеджер контрагента</div>
          {leg.managerName || leg.managerPhone || leg.managerEmail ? (
            <div className="space-y-1 text-xs">
              <div className="truncate font-semibold text-slate-800" title={leg.managerName ?? ''}>{leg.managerName || '—'}</div>
              <div className="flex items-center gap-1.5">
                {leg.managerPhone && <CallButton phone={leg.managerPhone} name={leg.managerName ?? 'Менеджер'} withLabel={false} className="h-5 w-5 p-0" />}
                <span className="font-mono text-[11px] text-slate-600">{leg.managerPhone || 'телефона нет'}</span>
              </div>
              {leg.managerEmail && (
                <a href={`mailto:${leg.managerEmail}`} className="flex items-center gap-1 truncate text-[11px] font-medium text-blue-700 hover:underline" title={leg.managerEmail}>
                  <Mail className="h-3 w-3 shrink-0" aria-hidden />
                  <span className="truncate">{leg.managerEmail}</span>
                </a>
              )}
            </div>
          ) : (
            <button type="button" onClick={onEdit} className="text-[11px] font-medium text-emerald-700 hover:underline">
              + указать контакт
            </button>
          )}
        </div>
          </div>

          {/* примечание */}
          {row.comment && (
            <div className="rounded-md bg-amber-50/70 px-2 py-1 text-[11px] leading-snug text-amber-900" title={row.comment}>
              ПЛ: {row.comment}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** «25.12, 14:30» из ISO; '—' если даты нет */
function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const d = new Date(t)
  const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + (hasTime ? `, ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '')
}
