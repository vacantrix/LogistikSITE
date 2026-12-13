'use client'

/**
 * Раздел «Планирование» — КОНСОЛЬ ПЛАНИРОВАНИЯ: один экран, панели скрываются.
 *
 * Компоновка (этап 1):
 *   ПУЛ слева — весь парк одним списком (на линии / назначены / свободны /
 *   недоступны / ремонт) + «Ждут обратную загрузку» + «Ждёт планирования»
 *   (сделки ATI.SU + заказы без рейса). КАРТА в центре — машины-индикаторы
 *   с большими стрелками курса (FleetMapPanel). ИНСПЕКТОР справа — карточка
 *   выбранного со связями машина ↔ заказ ↔ обратка. ЛЕНТА ЗАНЯТОСТИ снизу —
 *   «Сейчас» (доска) или «График» (Гант), переключается внутри ленты.
 *
 * ПРЕСЕТЫ (запоминаются в браузере): «Только карта» — всё скрыто, как прежний
 * вид «Карта»; «Диспетчер» — пул + карта + лента «Сейчас»; «Планировщик» — всё
 * открыто, лента «График». Каждая панель включается/выключается и отдельно —
 * пресет становится «Своё».
 *
 * СВЯЗАННОЕ ВЫДЕЛЕНИЕ машина ↔ заказ ↔ обратка: клик по машине (пул, карта,
 * строка ленты, дорожка графика) — синее кольцо выбора в пуле и на карте
 * (инвариант доктрины палитры), карточка в инспекторе, подсветка строки в
 * ленте; у машины — переходы к её заказу и сделке ATI, у груза — «В план».
 *
 * Права: вид «Сейчас» ленты — section:ownOccupancy, «График» и карта —
 * section:ownPlanning. Расчёт времён — общий движок src/lib/kontur/planner.ts.
 *
 * ЭТАП 4 — ГАНТ С ДРАГ-ПЕРЕНАЗНАЧЕНИЕМ: полосу рейса в графике можно
 * ПЕРЕТАЩИТЬ на дорожку другого состава — рейс отмечается черновиком
 * (kind: 'reassign_trip'), в дорожке цели появляется пунктирная рамка-призрак,
 * полосы рейса в дорожке источника гаснут. База не меняется до «Применить»
 * (та же доктрина черновика этапа 2): применение переносит рейс на новый
 * состав (водитель/тягач/прицеп), сбрасывает подтверждение и пишет в журнал
 * «было → стало». Прицел дорожки подсвечивает, примет ли она рейс: синее
 * кольцо — примет, красное — нет тягача / водитель недоступен / состав занят.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import {
  CalendarClock, CalendarDays, CalendarPlus, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FileCheck2,
  Inbox, ListChecks, MapPin, Plus, RefreshCw, RotateCcw, Rows3, Search, Truck, X,
} from 'lucide-react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/kontur/ui/select'
import { Input } from '@/components/kontur/ui/input'
import { InfoTip, Pill } from '@/components/kontur/proto/bits'
import { KpiTile } from '@/components/platform/common'
import { PlanDealDialog } from '@/components/kontur/proto/PlanDealDialog'
import { PlanEntryDialog, isoDate } from '@/components/kontur/proto/PlanEntryDialog'
import { buildPlan, fmtWhen, type PlanResult } from '@/lib/kontur/planner'
import { tripFrees } from '@/lib/kontur/availability'
import { authFetch } from '@/lib/kontur/session-token'
import { useCan } from '@/components/platform/perms'
import { useToast } from '@/hooks/use-toast'
import type { AtiDealDto, Driver, StateResponse } from '@/lib/kontur/client-types'
import { OccupancyBoard, OFF_META, type BusyRow, type PlanChip, type WeekDay } from '@/components/kontur/proto/OccupancyPanel'
import { FleetMapPanel } from '@/components/kontur/proto/FleetMapPanel'
import { cityGeo } from '@/lib/kontur/geo'
import type { ZoneFlow } from '@/components/platform/zone-map-view'
import { PlanConsolePool, PlanInspector, selectionMarkers, draftPreview, type PlanSel, type DraftOp, type ReassignDraftOp } from '@/components/kontur/proto/PlanConsole'

const DAY_MS = 86400000
const HOUR_MS = 3600000
const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

function shortName(full: string): string {
  const [fam, im, ot] = full.split(' ')
  return ot ? `${fam} ${im?.[0] ?? ''}.${ot[0]}.` : im ? `${fam} ${im[0]}.` : fam
}

/** Русское множественное число: 1 состав / 2 состава / 5 составов */
function pluralSostav(n: number): string {
  const d10 = n % 10
  const d100 = n % 100
  if (d10 === 1 && d100 !== 11) return 'состав'
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return 'состава'
  return 'составов'
}

function fmtHM(ms: number): string {
  return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

function fmtDM(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
}

/**
 * Просрочена ли запись плана логиста: срок прошёл (30 минут допуска для
 * точного времени, конец дня — для «в течение дня»), а закрытия (факта) нет.
 * Единая формула для плитки «Просрочено», бейджа строки и списка планов.
 */
function manualEntryOverdue(p: { date: string; time?: string | null; closedAt?: string | null }, now: number): boolean {
  if (p.closedAt) return false
  const [y, m, dd] = p.date.split('-').map(Number)
  const dayStart = new Date(y, m - 1, dd).getTime()
  const ms = p.time
    ? dayStart + Number(p.time.slice(0, 2)) * HOUR_MS + Number(p.time.slice(3, 5)) * 60000
    : dayStart + 12 * HOUR_MS
  const deadline = p.time ? ms + 30 * 60000 : dayStart + DAY_MS
  return deadline < now
}

// ——— раскраска полос графика ———

type SegKind = 'deadhead' | 'load' | 'runOrder' | 'runAti' | 'unload' | 'base'

/** Состояние события: впереди/сейчас · прошло и закрыто (серое) · просрочка (красный пульс) */
export type SegState = 'active' | 'done' | 'overdue'

/**
 * Высота блока кодирует тип («брус» — движение, «квадрат» — операция),
 * цвет — состояние: рабочие цвета — впереди; серое — прошло и закрыто;
 * красное с пульсом — срок прошёл, а факт не закрыт (просрочка).
 */
function segCls(kind: SegKind, state: SegState): string {
  const square = kind === 'load' || kind === 'unload'
  if (state === 'overdue') {
    return `${square ? 'h-6 min-w-[12px] rounded-[5px]' : 'h-5 rounded-full'} bg-red-500 shadow-sm anim-overdue`
  }
  if (state === 'done') {
    if (kind === 'deadhead') return 'h-4 rounded-full border border-dashed border-slate-300 bg-slate-100'
    if (square) return 'h-6 min-w-[12px] rounded-[5px] bg-slate-300 shadow-sm'
    return 'h-5 rounded-full bg-slate-300'
  }
  switch (kind) {
    case 'load':
      return 'h-6 min-w-[12px] rounded-[5px] bg-blue-500 shadow-sm'
    case 'unload':
      return 'h-6 min-w-[12px] rounded-[5px] bg-amber-500 shadow-sm'
    case 'runOrder':
      return 'h-5 rounded-full bg-emerald-500'
    case 'runAti':
      return 'h-5 rounded-full bg-violet-500'
    case 'base':
      return 'h-5 rounded-full bg-teal-600'
    case 'deadhead':
      return 'h-4 rounded-full border border-dashed border-slate-400 bg-slate-200'
  }
}

/** Метка плана логиста: синий пунктир (впереди) · красный пульс (просрочка) · серое (выполнено) */
function manualCls(state: SegState): string {
  if (state === 'overdue') return 'border-red-400 bg-red-50 text-red-700 shadow-sm anim-overdue'
  if (state === 'done') return 'border-slate-300 bg-slate-50 text-slate-400'
  return 'border-dashed border-blue-400 bg-white/95 text-blue-800 shadow-sm'
}

const LANE_STATUS: Record<string, { dot: string; label: string }> = {
  on_trip: { dot: 'bg-emerald-500', label: 'на линии' },
  assigned: { dot: 'bg-blue-600', label: 'по плану' },
  free: { dot: 'bg-slate-300', label: 'на базе' },
}

const MANUAL_KIND_LABEL: Record<string, string> = {
  load: 'Погрузка',
  unload: 'Выгрузка',
  return: 'Возврат на АЭМЗ',
  note: 'Заметка',
}

/** Вид ленты занятости: доска «Сейчас» или Гант «График» */
type RibbonView = 'now' | 'gantt'

/** Пресет компоновки консоли; custom — ручное переключение панелей */
type PresetId = 'map' | 'dispatcher' | 'planner' | 'custom'

/** Состояние панелей консоли — запоминается в браузере */
type ConsoleLayout = { preset: PresetId; pool: boolean; inspector: boolean; ribbon: boolean; ribbonView: RibbonView }
const CONSOLE_KEY = 'aemz.plan.console.v1'

/** Пресеты: «Только карта» (всё скрыто — прежний вид «Карта»), «Диспетчер»
 *  (пул + карта + лента «Сейчас»), «Планировщик» (всё открыто, лента «График») */
const PRESETS: Record<'map' | 'dispatcher' | 'planner', Omit<ConsoleLayout, 'preset'>> = {
  map: { pool: false, inspector: false, ribbon: false, ribbonView: 'gantt' },
  dispatcher: { pool: true, inspector: false, ribbon: true, ribbonView: 'now' },
  planner: { pool: true, inspector: true, ribbon: true, ribbonView: 'gantt' },
}

// ——— модель строки графика ———

type Seg = {
  key: string
  kind: SegKind
  start: number // ms, обрезано окном
  end: number
  ms: number // исходное начало (для метки времени)
  label: string // текст внутри полосы — только если влезает
  title: string
  tripId?: string
  state: SegState // активная · серое «прошло-закрыто» · красный пульс «просрочка»
  showLabel: boolean
  timeLabel: number | null // px-позиция метки времени над блоком; null — скрыть
}

type Manual = { id: string; ms: number; time: string | null; label: string; title: string; state: SegState }

type Lane = {
  driverId: string
  /** машина дорожки — связанное выделение консоли (клик по строке) */
  vehicleId: string
  name: string
  sub: string
  status: 'on_trip' | 'assigned' | 'free'
  overdueCount: number // просроченных событий (рейсы + план логиста) — бейдж «!N»
  segs: Seg[]
  manuals: Manual[]
}

type Ghost = {
  key: string
  ms: number
  time: string | null
  overdue: boolean // окно погрузки прошло, а состава всё нет
  tip: string
  cls: string
  labelCls: string
  onClick: () => void
  labelX: number | null
}

// ——— объединённый раздел ———

export function PlanningPanel({ state, onChanged, onOpenTrip, onOpenAtiDeals, onFindOrder }: {
  state: StateResponse
  onChanged: () => void
  onOpenTrip: (tripId: string) => void
  onOpenAtiDeals: () => void
  onFindOrder: (number: string) => void
}) {
  const { toast } = useToast()
  const can = useCan()
  // право прежнего раздела «Занятость» открывает вид «Сейчас», право прежнего
  // «Планирования» — вид «График»: раздел доступен, если есть хотя бы одно
  const canOccupy = can('section:ownOccupancy')
  const canGantt = can('section:ownPlanning')
  const [nowTick, setNowTick] = useState(() => Date.now())
  // общий поиск раздела: фильтрует пул, карту, дорожки ленты
  const [query, setQuery] = useState('')
  // общий фильтр-чип раздела
  const [chip, setChip] = useState<PlanChip>('all')
  // компоновка консоли: пресет + открытые панели + вид ленты (запоминается)
  const [layout, setLayout] = useState<ConsoleLayout>(() => ({ preset: 'dispatcher', ...PRESETS.dispatcher }))
  // связанное выделение консоли: машина ↔ заказ ↔ обратка (инвариант выбора — синий)
  const [sel, setSel] = useState<PlanSel>(null)

  // ——— диалог «Отметить недоступность» (общая база со «Справочниками») ———
  const [markOpen, setMarkOpen] = useState(false)
  const [markDriver, setMarkDriver] = useState<Driver | null>(null)
  const [markKind, setMarkKind] = useState('sick')
  const [markComment, setMarkComment] = useState('')
  const [markQuery, setMarkQuery] = useState('')
  const [markBusy, setMarkBusy] = useState(false)
  // ——— диалог «В план» (назначение состава на груз ATI.SU) и «Запланировать работу» ———
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [entryOpen, setEntryOpen] = useState(false)
  const [entryDate, setEntryDate] = useState(() => isoDate(new Date()))
  const [entryDriverId, setEntryDriverId] = useState<string | null>(null)
  const [unplanBusy, setUnplanBusy] = useState<string | null>(null)
  // ——— ЧЕРНОВИК ПЛЕЧА ВОЗВРАТА (этап 2): операции до «Применить» ———
  const [draft, setDraft] = useState<DraftOp[]>([])
  const [applyBusy, setApplyBusy] = useState(false)
  const canPlan = can('own:plan')

  // тик каждую минуту: моменты «освободится», «обновлено» и линия «сейчас» не протухают
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  // компоновка запоминается: восстанавливаем выбор браузера (один раз при входе)
  useEffect(() => {
    let saved: Partial<ConsoleLayout> | null = null
    try { saved = JSON.parse(localStorage.getItem(CONSOLE_KEY) ?? 'null') } catch { /* приватный режим */ }
    const base: ConsoleLayout = saved && typeof saved.pool === 'boolean'
      ? { preset: saved.preset ?? 'custom', pool: !!saved.pool, inspector: !!saved.inspector, ribbon: !!saved.ribbon, ribbonView: saved.ribbonView === 'gantt' ? 'gantt' : 'now' }
      : { preset: 'dispatcher', ...PRESETS.dispatcher }
    // права: «Сейчас» — ownOccupancy, «График» — ownPlanning
    if (!canOccupy && base.ribbonView === 'now') base.ribbonView = 'gantt'
    if (!canGantt && base.ribbonView === 'gantt') base.ribbonView = 'now'
    setLayout(base)
  }, [])

  // права загрузились/изменились: вид ленты должен оставаться разрешённым —
  // корректировка при смене входа (до коммита, без каскада эффектов)
  const [permSnap, setPermSnap] = useState({ canOccupy, canGantt })
  if (permSnap.canOccupy !== canOccupy || permSnap.canGantt !== canGantt) {
    setPermSnap({ canOccupy, canGantt })
    setLayout((l) => ({ ...l, ribbonView: !canOccupy && canGantt ? 'gantt' : !canGantt && canOccupy ? 'now' : l.ribbonView }))
  }

  // единый план с «Заказами», ATI.SU и доской занятости: один движок (src/lib/kontur/planner.ts)
  const plan = useMemo(() => buildPlan(state, nowTick, state.basePoint), [state, nowTick])

  // ——— разбор занятости из рейсов (данные вида «Сейчас» и плиток) ———
  const ordersById = useMemo(() => new Map(state.orders.map((o) => [o.id, o])), [state.orders])
  const dealById = useMemo(() => new Map(state.deals.map((d) => [d.id, d])), [state.deals])
  const bindingByDriver = useMemo(() => new Map(state.bindings.map((b) => [b.driverId, b])), [state.bindings])
  const vehicleById = useMemo(() => new Map(state.vehicles.map((v) => [v.id, v])), [state.vehicles])
  const trailerById = useMemo(() => new Map(state.trailers.map((t) => [t.id, t])), [state.trailers])

  const busy = useMemo<BusyRow[]>(() => {
    const now = new Date(nowTick)
    const rows: BusyRow[] = []
    for (const trip of state.trips) {
      if (trip.status !== 'active' && trip.status !== 'draft') continue
      const open = [...trip.legs].sort((a, b) => a.seq - b.seq).filter((l) => l.status !== 'completed' && l.status !== 'cancelled')
      const frees = tripFrees(trip.legs, now)
      const order = open[0]?.orderId ? ordersById.get(open[0].orderId!) : null
      // груз с биржи ATI.SU — заказчик = грузовладелец из сделки (плечо с dealId)
      const deal = open[0]?.dealId ? dealById.get(open[0].dealId!) : null
      rows.push({
        kind: trip.status === 'active' ? 'on_trip' : 'assigned',
        trip,
        curLeg: open[0] ?? null,
        freesAt: frees ? frees.at : null,
        freesPoint: frees ? frees.point : null,
        customer: order?.customer ?? deal?.carrierFirm ?? null,
      })
    }
    // кто освободится раньше — тот выше
    rows.sort((a, b) => (a.freesAt?.getTime() ?? Infinity) - (b.freesAt?.getTime() ?? Infinity))
    return rows
  }, [state.trips, ordersById, dealById, nowTick])

  const busyDriverIds = useMemo(() => new Set(busy.map((r) => r.trip.driverId)), [busy])

  // Водитель без рейса на сломанной технике — фактически недоступен
  function repairReason(driverId: string): string | null {
    const b = bindingByDriver.get(driverId)
    if (!b) return null
    if (vehicleById.get(b.vehicleId)?.isRepair) return `тягач в ремонте · ${vehicleById.get(b.vehicleId)!.plate}`
    if (b.trailerId && trailerById.get(b.trailerId)?.isRepair) return `прицеп в ремонте · ${trailerById.get(b.trailerId)!.plate}`
    return null
  }

  // ——— свободный резерв: активные водители без рейса и на исправной технике ———
  const free = useMemo(() => {
    const rows = state.drivers.filter((d) => d.status === 'active' && !busyDriverIds.has(d.id) && repairReason(d.id) == null)
    rows.sort((a, b) => {
      const pa = bindingByDriver.has(a.id) ? 0 : 1
      const pb = bindingByDriver.has(b.id) ? 0 : 1
      return pa - pb || a.fullName.localeCompare(b.fullName, 'ru')
    })
    return rows
  }, [state.drivers, busyDriverIds, bindingByDriver, vehicleById, trailerById])

  // ——— недоступные: отметки справочника + водители без рейса на сломанной технике ———
  const off = useMemo(() => {
    const rows = state.drivers.filter((d) => {
      if (d.status !== 'active') return true
      if (busyDriverIds.has(d.id)) return false
      return repairReason(d.id) != null
    })
    // человек-причина важнее техники: у отмеченных — их статус, у остальных — ремонт
    return rows.sort((a, b) => (a.status === 'active' ? 1 : 0) - (b.status === 'active' ? 1 : 0) || a.fullName.localeCompare(b.fullName, 'ru'))
  }, [state.drivers, busyDriverIds, bindingByDriver, vehicleById, trailerById])

  const counts = useMemo(() => ({
    on_trip: busy.filter((r) => r.kind === 'on_trip').length,
    assigned: busy.filter((r) => r.kind === 'assigned').length,
    free: free.length,
    off: off.length,
    total: state.drivers.length,
  }), [busy, free, off, state.drivers.length])

  // ——— недельная готовность: сколько составов вернётся по дням ———
  // плюс плановые погрузки по дням (заказы + грузы ATI.SU) — фиолетовой полосой
  const week = useMemo<WeekDay[]>(() => {
    const start = new Date(nowTick); start.setHours(0, 0, 0, 0)
    const days = Array.from({ length: 7 }, (_, i) => {
      const from = new Date(start); from.setDate(from.getDate() + i)
      const to = new Date(from); to.setDate(to.getDate() + 1)
      const n = busy.filter((r) => r.freesAt && r.freesAt >= from && r.freesAt < to).length
      const loads = plan.rows.reduce(
        (acc, r) => acc + r.events.filter((e) => e.kind === 'load' && e.start >= from.getTime() && e.start < to.getTime()).length,
        0,
      )
      return { from, n, loads, today: i === 0 }
    })
    return days
  }, [busy, plan, nowTick])

  // ——— сводка просрочки: события рейсов без факта + планы логиста + грузы без состава ———
  const overdueManuals = useMemo(
    () => state.planEntries.filter((p) => manualEntryOverdue(p, nowTick)).length,
    [state.planEntries, nowTick],
  )
  const overdueWaiting = useMemo(
    () => [...plan.waitingDeals, ...plan.waitingOrders].filter((w) => w.loadAt != null && w.loadAt + 12 * HOUR_MS < nowTick).length,
    [plan, nowTick],
  )
  const overdueTotal = plan.summary.overdue + overdueManuals + overdueWaiting
  const waitingCount = plan.waitingDeals.length + plan.waitingOrders.length
  const repairCount = state.vehicles.filter((v) => v.isRepair).length + state.trailers.filter((t) => t.isRepair).length
  const backhaulRows = plan.rows.filter((r) => r.awaitingBackhaul)

  // карта — ЦЕНТР консоли (право ownPlanning); без права консоль живёт на ленте и пуле
  const showMap = canGantt
  // плитки-счётчики прячутся в соло-виде карты (пресет «Только карта»), иначе — всегда
  const showTiles = layout.pool || layout.inspector || layout.ribbon

  // ——— компоновка консоли: пресет / отдельная панель / лента ———

  function setLayoutAndPersist(next: ConsoleLayout) {
    setLayout(next)
    try { localStorage.setItem(CONSOLE_KEY, JSON.stringify(next)) } catch { /* приватный режим */ }
  }

  /** применить пресет: «Только карта» / «Диспетчер» / «Планировщик» */
  function applyPreset(id: 'map' | 'dispatcher' | 'planner') {
    const next: ConsoleLayout = { preset: id, ...PRESETS[id] }
    if (!canOccupy && next.ribbonView === 'now') next.ribbonView = 'gantt'
    if (!canGantt && next.ribbonView === 'gantt') next.ribbonView = 'now'
    setLayoutAndPersist(next)
  }

  /** включить/выключить одну панель (любое ручное переключение = пресет «Своё») */
  function togglePanel(key: 'pool' | 'inspector' | 'ribbon') {
    setLayoutAndPersist({ ...layout, [key]: !layout[key], preset: 'custom' })
  }

  /** открыть ленту на нужном виде (плитки «Недоступны»/«Просрочено»/«Ремонт» ведут сюда) */
  function ensureRibbon(v: RibbonView) {
    const view: RibbonView = !canOccupy && v === 'now' ? 'gantt' : !canGantt && v === 'gantt' ? 'now' : v
    setLayoutAndPersist({ ...layout, ribbon: true, ribbonView: view, preset: 'custom' })
    // фильтр должен быть валиден для открываемого вида ленты
    if (view !== 'now' && chip === 'off') setChip('all')
    if (view !== 'gantt' && chip === 'overdue') setChip('all')
  }

  /** СВЯЗАННОЕ ВЫДЕЛЕНИЕ: выбрать машину/заказ/груз — карточка в инспекторе,
   *  синее кольцо в пуле, мигание на карте, подсветка строки в ленте */
  function handleSelect(next: PlanSel) {
    setSel(next)
    if (next && !layout.inspector) setLayoutAndPersist({ ...layout, inspector: true, preset: 'custom' })
  }

  // ——— отметка недоступности / возврат в строй (общая база со «Справочниками») ———
  function openMark(d: Driver | null) {
    setMarkDriver(d)
    setMarkKind(d && d.status !== 'active' ? d.status : 'sick')
    setMarkComment(d?.statusComment ?? '')
    setMarkQuery('')
    setMarkOpen(true)
  }
  function closeMark() {
    setMarkOpen(false)
    setMarkDriver(null)
    setMarkComment('')
    setMarkQuery('')
  }

  async function patchDriverStatus(id: string, status: string, statusComment: string, name: string) {
    setMarkBusy(true)
    try {
      const res = await authFetch('/api/directory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'driver', id, status, statusComment }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: status === 'active' ? `${name} — снова в строю` : `${name}: ${OFF_META[status]?.label.toLowerCase() ?? status}`, description: statusComment || undefined })
      closeMark()
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось сохранить отметку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setMarkBusy(false)
    }
  }

  function openEntry(iso: string, driverId?: string) {
    setEntryDate(iso)
    setEntryDriverId(driverId ?? null)
    setEntryOpen(true)
  }

  // ——— снять груз ATI.SU с плана (плечо отменится, состав освободится) ———
  async function unplan(dealId: string, label: string) {
    setUnplanBusy(dealId)
    try {
      const res = await authFetch('/api/atisu/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unplan', dealId }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Груз снят с плана', description: `${label} · ${json?.message ?? ''}` })
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось снять груз с плана', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setUnplanBusy(null)
    }
  }

  // ——— ЧЕРНОВИК ПЛЕЧА ВОЗВРАТА (этап 2) ———

  /** «В черновик» — из карточки машины (этап 2) или из предложений «Предложить
   *  возвраты» (этап 3): обратка запоминается для ЛЮБОЙ машины, не только выбранной.
   *  База не меняется — до «Применить» в панели черновика. */
  function addDraft(vehicleId: string, dealId: string, label: string) {
    const row = busy.find((r) => r.trip.vehicleId === vehicleId)
    const vehicle = vehicleById.get(vehicleId)
    if (!row || !vehicle) return
    if (draft.some((op) => op.kind === 'return_deal' && op.dealId === dealId)) return // одна обратка — одна запись
    if (draft.some((op) => op.kind === 'return_deal' && op.vehicleId === vehicleId)) {
      toast({ title: 'У машины уже есть обратка в черновике', description: 'Сначала уберите её из черновика — вторая обратка рейсу не нужна' })
      return
    }
    setDraft((cur) => [
      ...cur,
      { key: `${vehicleId}:${dealId}`, kind: 'return_deal', tripId: row.trip.id, vehicleId, plate: vehicle.plate, dealId, label },
    ])
  }

  function removeDraft(key: string) {
    setDraft((cur) => cur.filter((op) => op.key !== key))
  }

  // ——— ЭТАП 4: перенос рейса на другой состав — драг полосы на Ганте ———

  /** Дроп на дорожку графика: рейс отмечается черновиком ПЕРЕНАЗНАЧЕНИЯ —
   *  база не меняется до «Применить» (доктрина черновика этапа 2).
   *  Предварительные проверки сделаны в Ганте (подсветка цели), здесь — страховка. */
  function addReassignDraft(tripId: string, fromDriverId: string, toDriverId: string) {
    const trip = state.trips.find((t) => t.id === tripId)
    if (!trip || (trip.status !== 'active' && trip.status !== 'draft')) return
    const toRow = plan.rows.find((r) => r.driverId === toDriverId)
    const fromRow = plan.rows.find((r) => r.driverId === fromDriverId)
    if (!toRow || !toRow.vehicleId || !fromRow) return
    // уже отмечено туда же — тихо выходим
    if (draft.some((op) => op.kind === 'reassign_trip' && op.tripId === tripId && op.toDriverId === toDriverId)) return
    // тягач уже получает другой рейс из черновика — один рейс на состав
    if (draft.some((op) => op.kind === 'reassign_trip' && op.tripId !== tripId && op.toVehicleId === toRow.vehicleId)) {
      toast({ title: 'Тягач уже получает рейс из черновика', description: 'Уберите прежний перенос из черновика — один рейс на состав' })
      return
    }
    const legs = [...trip.legs].sort((a, b) => a.seq - b.seq)
    const label = legs.length
      ? `${legs[0].loadPoint.split(',')[0]} → ${legs[legs.length - 1].unloadPoint.split(',')[0]}`
      : 'рейс без плеч'
    // рейс уже в работе (есть факт погрузки) — новый состав подтверждает заново
    const warn = legs.some((l) => l.loadDateFact) ? 'рейс в работе — подтверждение сбросится' : null
    const fromPlate = fromRow.vehicleLabel.split(' · ')[1] ?? trip.vehicle?.plate ?? '—'
    const toPlate = toRow.vehicleLabel.split(' · ')[1] ?? '—'
    setDraft((cur) => [
      // прежнее решение по этому рейсу заменяется новым
      ...cur.filter((op) => op.kind !== 'reassign_trip' || op.tripId !== tripId),
      { key: `mv:${tripId}`, kind: 'reassign_trip', tripId, label, fromDriverId, fromPlate, toDriverId, toDriverName: toRow.driverName, toVehicleId: toRow.vehicleId, toPlate, warn },
    ])
    // черновик живёт в инспекторе — открываем его, если скрыт
    if (!layout.inspector) setLayoutAndPersist({ ...layout, inspector: true, preset: 'custom' })
    toast({
      title: 'Перенос отмечен в черновике',
      description: `${label}: ${fromPlate} → ${toPlate} · ${toRow.driverName}. «Применить» — панель черновика в инспекторе`,
    })
  }

  /** черновик не должен переживать чужие изменения: сделка ушла из «ждёт состава»,
   *  рейс закрылся, целевой состав занялся работой — операция тихо снимается,
   *  консоль показывает только реальное (этап 4: цель переназначения —
   *  водитель из свободных, иначе перенос уже невыполним) */
  const liveDraft = useMemo(() => {
    const waitingIds = new Set(plan.waitingDeals.map((w) => w.deal.id))
    const openTrips = new Set(busy.map((r) => r.trip.id))
    const freeDriverIds = new Set(plan.rows.filter((r) => r.status === 'free').map((r) => r.driverId))
    return draft.filter((op) =>
      op.kind === 'return_deal'
        ? waitingIds.has(op.dealId) && openTrips.has(op.tripId)
        : openTrips.has(op.tripId) && freeDriverIds.has(op.toDriverId))
  }, [draft, plan.waitingDeals, plan.rows, busy])

  /** «Применить»: плечи возврата создаются, журнал пишет «было → стало» (own:plan) */
  async function applyDraft() {
    if (liveDraft.length === 0) return
    setApplyBusy(true)
    try {
      const res = await authFetch('/api/plan-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ops: liveDraft.map((op) =>
            op.kind === 'return_deal'
              ? { kind: op.kind, tripId: op.tripId, dealId: op.dealId }
              : { kind: op.kind, tripId: op.tripId, driverId: op.toDriverId, vehicleId: op.toVehicleId }),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      // журнал «было → стало» — в тост, чтобы логист видел смену плана сразу
      const lines = (json?.journal ?? []) as { vehicle: string; was: string; became: string }[]
      toast({
        title: `Черновик применён — ${json?.applied ?? lines.length}`,
        description: lines.map((l) => `${l.vehicle}: было — ${l.was}; стало — ${l.became}`).join(' | ') || json?.message || '',
      })
      setDraft([])
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось применить черновик', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setApplyBusy(false)
    }
  }

  // ——— общая колонка «Ждёт планирования» (в консоли живёт в ПУЛЕ слева):
  //  сделки ATI.SU + заказы + грузы в плане; клик по строке — ВЫБОР сущности ———
  const waitingColumn = (
    <div className="space-y-4">
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
            <ClipboardList className="h-4 w-4 text-slate-400" aria-hidden />
            Ждёт планирования
            <Pill className="bg-slate-100 text-slate-600">{waitingCount}</Pill>
            {plan.plannedDeals.length > 0 && (
              <Pill className="bg-violet-100 text-violet-700" title="Грузы ATI.SU, уже назначенные составом">в плане {plan.plannedDeals.length}</Pill>
            )}
            <InfoTip label="Что здесь">
              Согласованные на бирже грузы ATI.SU «в силе» (кнопка «В план» назначает состав —
              общий подбор с «Заказами»), новые заказы без рейса («Новый» и «К планированию»
              объединены) и грузы,
              уже назначенные составом («в плане» — кнопка «Снять» освободит состав).
              Предварительные сделки ждут обмена документами. Назначенный груз занимает
              состав на доске «Сейчас» и появляется полосой в графике. Их же видно
              пунктиром в строке «Ждут состава» на графике.
            </InfoTip>
            <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" onClick={onOpenAtiDeals} title="Все сделки в разделе ATI.SU · Мои заявки">
              Все сделки
            </Button>
          </div>

          {waitingCount === 0 && plan.plannedDeals.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">
              Незапланированной работы нет — всё назначено
            </div>
          ) : (
            <div className={`grid grid-cols-1 gap-1.5 md:grid-cols-2 ${THIN_SCROLL} max-h-80 overflow-y-auto pr-1`}>
              {plan.waitingDeals.map((w) => {
                const full = w.deal.stage === 'full'
                return (
                  <div key={w.deal.id} className="rounded-lg border border-slate-100 px-2.5 py-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <button type="button"
                        className="cursor-pointer text-xs font-semibold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 transition-colors hover:text-blue-700"
                        onClick={() => handleSelect({ kind: 'deal', id: w.deal.id })}
                        title={`${w.deal.from} → ${w.deal.to} — выбрать: карточка в инспекторе, точки маршрута мигают на карте`}>
                        {w.deal.from} → {w.deal.to}
                      </button>
                      <Pill className={full ? 'bg-violet-100 text-violet-700' : 'bg-amber-100 text-amber-700'} title={full ? 'Документы обменяны — заявка в силе' : 'Предварительное согласование — дождитесь обмена документами'}>
                        {full ? 'ATI.SU · в силе' : 'ATI.SU · док-ты не обменяны'}
                      </Pill>
                      <span className="ml-auto shrink-0 text-[10px] text-slate-400">{fmtWhen(w.loadAt, nowTick)}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="truncate">{w.deal.cargo}{w.deal.weightT != null ? ` · ${w.deal.weightT} т` : ''}</span>
                      {w.deal.rate != null && <span className="font-medium text-slate-700">{w.deal.rate.toLocaleString('ru-RU')} ₽</span>}
                    </div>
                    {full && (
                      <div className="mt-1.5 flex gap-1.5">
                        <Button
                          size="sm"
                          className="h-7 bg-slate-900 px-2.5 text-xs text-white hover:bg-slate-700"
                          onClick={() => setPlanDeal(w.deal)}
                          title="Назначить состав: свободный или освобождающийся — общий подбор с «Заказами»"
                        >
                          <CalendarPlus className="mr-1 h-3 w-3" aria-hidden />В план
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onOpenAtiDeals} title="Открыть сделку в разделе ATI.SU">
                          Сделка
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
              {plan.waitingOrders.map((w) => (
                <div key={w.order.id} className="rounded-lg border border-slate-100 px-2.5 py-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button type="button"
                      className="cursor-pointer text-xs font-semibold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 transition-colors hover:text-blue-700"
                      onClick={() => handleSelect({ kind: 'order', id: w.order.id })}
                      title={`${w.order.loadPoint.split(',')[0]} → ${w.order.unloadPoint.split(',')[0]} — выбрать: карточка в инспекторе, точки маршрута мигают на карте`}>
                      {w.order.loadPoint.split(',')[0]} → {w.order.unloadPoint.split(',')[0]}
                    </button>
                    <Pill className="bg-slate-100 text-slate-600">заказ {w.order.number}</Pill>
                    <span className="ml-auto shrink-0 text-[10px] text-slate-400">{fmtWhen(w.loadAt, nowTick)}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                    <span className="truncate">{w.order.customer} · {w.order.product}</span>
                  </div>
                  <div className="mt-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onFindOrder(w.order.number)}
                      title="Открыть заказ в разделе «Заказы»: строка подсветится; проверка и назначение состава"
                    >
                      <Inbox className="mr-1 h-3 w-3" aria-hidden />К заказу
                    </Button>
                  </div>
                </div>
              ))}
              {plan.plannedDeals.length > 0 && (
                <div className="col-span-full flex items-center gap-1.5 pt-1 text-[11px] font-bold text-violet-700">
                  <FileCheck2 className="h-3.5 w-3.5" aria-hidden />
                  ATI.SU · в плане
                  <Pill className="bg-violet-100 text-violet-700">{plan.plannedDeals.length}</Pill>
                </div>
              )}
              {plan.plannedDeals.map((w) => (
                <div key={w.deal.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-violet-100 bg-violet-50/40 px-2.5 py-1.5">
                  <button type="button"
                    className="cursor-pointer text-xs font-semibold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 transition-colors hover:text-blue-700"
                    onClick={() => handleSelect({ kind: 'deal', id: w.deal.id })}
                    title={`${w.deal.from} → ${w.deal.to} — выбрать: карточка в инспекторе, точки маршрута мигают на карте`}>
                    {w.deal.from} → {w.deal.to}
                  </button>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-slate-500">{w.driverName ? shortName(w.driverName) : '—'}</span>
                  {w.tripId && (
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => onOpenTrip(w.tripId!)} title="Карточка рейса в «Заказах»">
                      Рейс
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-slate-400 hover:text-red-700"
                    disabled={unplanBusy === w.deal.id}
                    onClick={() => void unplan(w.deal.id, `${w.deal.from} → ${w.deal.to}`)}
                    title="Снять груз с состава: плечо отменится, состав освободится"
                  >
                    Снять
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )

  const viewSegCls = (active: boolean) =>
    `h-8 px-3 text-xs font-medium transition-colors ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`

  const panelToggleCls = (on: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
      on ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:text-slate-600'
    }`

  // ——— производные связанного выделения: карта ↔ лента ———
  const selVehicleId = sel?.kind === 'vehicle' ? sel.id : null
  const selDriverId = sel?.kind === 'driver'
    ? sel.id
    : sel?.kind === 'vehicle'
      ? (plan.rows.find((r) => r.vehicleId === sel.id)?.driverId ?? state.bindings.find((b) => b.vehicleId === sel.id)?.driverId ?? null)
      : null
  const selMarkers = useMemo(() => selectionMarkers(sel, state), [sel, state])
  // превью черновика на карте: пунктирные дуги-плечи + точки П/В (потенциал)
  const draftView = useMemo(() => draftPreview(liveDraft, busy, state), [liveDraft, busy, state])

  // ——— ПОЛНЫЙ КРУГ ДВИЖЕНИЯ АВТОМОБИЛЯ — «бизнес-процесс пройден» ———
  // Рейс прошёл полный круг АЭМЗ-бизнес-процесса, если все плечи completed И
  // среди них есть ОБРАТКА С ГРУЗОМ ATI.SU (leg.type === 'return' и
  // cargoSource === 'ati' либо leg.dealId — сделка биржи): поток АЭМЗ
  // (заказ) → «Распределение и поиск обратных рейсов» (назначение состава) → прямой рейс →
  // обратный рейс по заявке ATI.SU. Такому рейсу на карте рисуется полный
  // круг стрелками: база → погрузка → выгрузка → погрузка обратки →
  // выгрузка обратки → возврат на базу (звенья по фактическим точкам плечей,
  // звено «→ база» — расчётный возврат). В шапке — бейдж-счётчик.
  const fullCircle = useMemo(() => {
    type Done = { trip: StateResponse['trips'][number]; flows: ZoneFlow[] }
    const done: Done[] = []
    const baseGeo = cityGeo(state.basePoint || 'Абинск (АЭМЗ)')
    for (const trip of state.trips) {
      const legs = [...trip.legs].sort((a, b) => a.seq - b.seq)
      if (legs.length === 0) continue
      const allDone = legs.every((l) => l.status === 'completed' || l.status === 'cancelled')
      if (!allDone) continue
      const hasAtiBackhaul = legs.some((l) => l.type === 'return' && (l.cargoSource === 'ati' || l.dealId))
      if (!hasAtiBackhaul) continue
      // круг: точки П/В плечей по порядку, затем возврат на базу
      const hops: { label: string; from: [number, number]; to: [number, number] }[] = []
      let prev: [number, number] | null = baseGeo ? [baseGeo[0], baseGeo[1]] : null
      for (const l of legs) {
        if (l.status === 'cancelled') continue
        const from = cityGeo(l.loadPoint)
        const to = cityGeo(l.unloadPoint)
        if (!from || !to) continue
        const f: [number, number] = [from[0], from[1]]
        const t: [number, number] = [to[0], to[1]]
        if (prev && (prev[0] !== f[0] || prev[1] !== f[1])) {
          hops.push({ label: 'порожняк к погрузке', from: prev, to: f })
        }
        hops.push({ label: l.type === 'return' ? 'обратка ATI.SU' : 'плечо с грузом', from: f, to: t })
        prev = t
      }
      if (prev && baseGeo && (prev[0] !== baseGeo[0] || prev[1] !== baseGeo[1])) {
        hops.push({ label: 'возврат на базу АЭМЗ', from: prev, to: [baseGeo[0], baseGeo[1]] })
      }
      if (hops.length === 0) continue
      const plate = trip.vehicle?.plate ?? 'авто'
      const flows: ZoneFlow[] = hops.map((h, i) => ({
        id: `circle-${trip.id}-${i}`,
        from: h.from,
        to: h.to,
        color: '#059669',
        count: 1,
        arrowScale: 1.8,
        title: `${plate} · полный круг · ${h.label}`,
        subtitle: 'бизнес-процесс пройден: АЭМЗ-поток → распределение и поиск → обратный рейс ATI.SU',
        rows: legs.map((l) => `${l.type === 'return' ? 'обратка' : 'плечо'}: ${(l.loadPoint || '—').split(',')[0]} → ${(l.unloadPoint || '—').split(',')[0]}${l.cargoDesc ? ` · ${l.cargoDesc}` : ''}`),
        note: 'зелёные стрелки — полный круг движения автомобиля (завод → клиент → обратка → база)',
      }))
      done.push({ trip, flows })
    }
    return { done, flows: done.flatMap((d) => d.flows) }
  }, [state.trips, state.basePoint])
  const fullCircleCount = fullCircle.done.length

  return (
    <div className="space-y-4">
      {/* Шапка консоли: заголовок · пресеты компоновки · тогглы панелей · поиск */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <CalendarDays className="h-4 w-4 text-slate-400" aria-hidden />
            <span className="text-sm font-bold text-slate-900">Планирование · парк АЭМЗ</span>
            <Pill className="bg-slate-100 text-slate-600" title="Момент пересчёта консоли">
              обновлено {new Date(nowTick).toLocaleTimeString('ru-RU')}
            </Pill>
            {/* «бизнес-процесс пройден»: круг АЭМЗ-поток → распределение и
                поиск → прямой рейс → обратный рейс ATI.SU закрыт полностью.
                На карте этим рейсам рисуется полный круг движения стрелками */}
            {fullCircleCount > 0 && (
              <Pill className="bg-emerald-100 text-emerald-700" title="Рейсы с пройденным полным кругом: заказ АЭМЗ распределён, состав выполнил прямой рейс и вернулся с обратным грузом по заявке ATI.SU. На карте — зелёные стрелки полного круга движения">
                <CheckCircle2 className="h-3 w-3" aria-hidden />
                бизнес-процесс пройден · {fullCircleCount} {fullCircleCount === 1 ? 'рейс' : 'рейса'}
              </Pill>
            )}
            <InfoTip label="Консоль планирования">
              Один экран, панели скрываются под задачу: ПУЛ слева (весь парк +
              «Ждёт планирования»), КАРТА в центре, ИНСПЕКТОР справа и ЛЕНТА
              занятости снизу («Сейчас» или «График»). Пресеты: «Только карта» —
              всё скрыто; «Диспетчер» — пул + карта + доска «Сейчас»;
              «Планировщик» — всё открыто, лента «График». Каждая панель
              включается и по одной — пресет становится «Своё».
              Клик по машине (пул, карта, лента) связывает экраны: синее кольцо
              выбора, мигание на карте, карточка в инспекторе со связями
              машина ↔ заказ ↔ обратка.
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* пресеты компоновки — быстрый способ собрать экран под задачу */}
            <div className="flex overflow-hidden rounded-lg border border-slate-200" role="group" aria-label="Пресет компоновки">
              {canGantt && (
                <button type="button" className={viewSegCls(layout.preset === 'map')} onClick={() => applyPreset('map')}
                  title="Только карта: все панели скрыты — прежний вид «Карта» (машины-индикаторы, большие стрелки курса)">
                  Только карта
                </button>
              )}
              <button type="button" className={viewSegCls(layout.preset === 'dispatcher')} onClick={() => applyPreset('dispatcher')}
                title="Диспетчер: пул + карта + лента «Сейчас» — кто чем занят и где машины">
                Диспетчер
              </button>
              <button type="button" className={viewSegCls(layout.preset === 'planner')} onClick={() => applyPreset('planner')}
                title="Планировщик: всё открыто — пул + карта + инспектор + лента «График»">
                Планировщик
              </button>
            </div>
            {/* панели по одной: пул / инспектор / лента (карта — центр консоли, всегда) */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Панели консоли">
              <button type="button" className={panelToggleCls(layout.pool)} onClick={() => togglePanel('pool')} aria-pressed={layout.pool}
                title="ПУЛ слева: весь парк по группам + «Ждут обратную загрузку» + «Ждёт планирования»">
                <Truck className="h-3.5 w-3.5" aria-hidden />Пул
              </button>
              <button type="button" className={panelToggleCls(layout.inspector)} onClick={() => togglePanel('inspector')} aria-pressed={layout.inspector}
                title="Инспектор справа: карточка выбранного (машина/заказ/груз ATI) со связями">
                <MapPin className="h-3.5 w-3.5" aria-hidden />Инспектор
              </button>
              <button type="button" className={panelToggleCls(layout.ribbon)} onClick={() => togglePanel('ribbon')} aria-pressed={layout.ribbon}
                title="Лента занятости снизу: «Сейчас» (доска) или «График» (Гант)">
                <Rows3 className="h-3.5 w-3.5" aria-hidden />Лента
              </button>
            </div>
            <label className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Водитель, госномер, маршрут…"
                className="h-8 w-56 rounded-lg border border-slate-300 bg-white pl-8 pr-2 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                aria-label="Поиск по водителю, госномеру или маршруту"
              />
            </label>
            <Button size="sm" variant="outline" className="h-8" onClick={onChanged}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" />Обновить
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Общие плитки-счётчики: показываются, пока открыта хоть одна панель
          (в соло-виде «Только карта» их нет — машину видит её цвет-индикатор) */}
      {showTiles && (
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7" role="group" aria-label="Сводка планирования">
        <KpiTile value={counts.on_trip} label="В работе" dot="bg-emerald-500" hint="Составы на линии: активные рейсы из «Заявок»"
          active={chip === 'on_trip'} onClick={() => setChip(chip === 'on_trip' ? 'all' : 'on_trip')} />
        <KpiTile value={counts.assigned} label="Назначены" dot="bg-blue-600" hint="Рейсы составлены (включая грузы ATI.SU из плана), выезд по плану"
          active={chip === 'assigned'} onClick={() => setChip(chip === 'assigned' ? 'all' : 'assigned')} />
        <KpiTile value={counts.free} label="Свободны" dot="bg-slate-400" hint="В строю и без рейса — резерв для планирования (в графике — «на базе»)"
          active={chip === 'free'} onClick={() => setChip(chip === 'free' ? 'all' : 'free')} />
        <KpiTile value={counts.off} label="Недоступны" dot="bg-amber-500" hint="Отметки больничный/отпуск/отгул из справочника и водители на сломанной технике. Клик открывает ленту «Сейчас» с этим фильтром"
          active={chip === 'off'}
          onClick={canOccupy ? () => { ensureRibbon('now'); setChip('off') } : undefined} />
        <KpiTile value={overdueTotal} label="Просрочено" dot="bg-red-500" hint="События, чей срок прошёл, а факт не закрыт: погрузки/выгрузки рейсов, планы логиста, грузы без состава. В графике пульсируют красным"
          active={chip === 'overdue'}
          onClick={() => { ensureRibbon('gantt'); setChip('overdue') }} />
        <KpiTile value={waitingCount} label="Ждут планирования" dot="bg-violet-500" hint="Согласованные грузы ATI.SU без состава и новые заказы без рейса — колонка в пуле. Клик открывает пул"
          onClick={() => { if (!layout.pool) togglePanel('pool') }} />
        <KpiTile value={repairCount} label="Ремонт" dot="bg-red-500" hint="Тягачи и прицепы с флагом ремонта в «Справочниках» — в назначение не попадают, пока флаг не снят. Клик открывает ленту «Сейчас»"
          onClick={canOccupy ? () => { ensureRibbon('now') } : undefined} />
      </div>
      )}

      {/* РАБОЧАЯ ОБЛАСТЬ консоли: ПУЛ слева · КАРТА в центре · ИНСПЕКТОР справа */}
      <div className="flex flex-col gap-4 xl:flex-row">
        {layout.pool && (
          <div className={`w-full shrink-0 xl:w-[336px] xl:max-h-[calc(70vh+10rem)] xl:overflow-y-auto ${THIN_SCROLL}`}>
            <PlanConsolePool
              state={state}
              busy={busy}
              free={free}
              off={off}
              plan={plan}
              backhaulRows={backhaulRows}
              waitingColumn={waitingColumn}
              nowTick={nowTick}
              sel={sel}
              onSelect={handleSelect}
              onOpenAtiDeals={onOpenAtiDeals}
            />
          </div>
        )}

        <div className="min-w-0 flex-1">
          {showMap ? (
            <FleetMapPanel
              state={state}
              query={query}
              highlightVehicleId={selVehicleId}
              onSelectVehicle={(id) => handleSelect({ kind: 'vehicle', id })}
              extraMarkers={[...draftView.markers, ...selMarkers]}
              extraFlows={[...fullCircle.flows, ...draftView.flows]}
              heightClass={layout.pool || layout.inspector ? 'h-[70vh] min-h-[460px]' : 'h-[78vh] min-h-[560px]'}
            />
          ) : (
            <div className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400">
              Карта парка — по праву «Планирование»; консоль работает на ленте и пуле
            </div>
          )}
        </div>

        {layout.inspector && (
          <div className="w-full shrink-0 xl:w-[352px]">
            <PlanInspector
              state={state}
              plan={plan}
              busy={busy}
              nowTick={nowTick}
              sel={sel}
              onSelect={handleSelect}
              onOpenTrip={onOpenTrip}
              onOpenAtiDeals={onOpenAtiDeals}
              onFindOrder={onFindOrder}
              onPlanDeal={(d) => setPlanDeal(d)}
              onUnplan={(id, label) => void unplan(id, label)}
              unplanBusy={unplanBusy}
              draft={liveDraft}
              canPlan={canPlan}
              applyBusy={applyBusy}
              onApplyDraft={() => void applyDraft()}
              onAddDraft={addDraft}
              onRemoveDraft={removeDraft}
              onResetDraft={() => setDraft([])}
            />
          </div>
        )}
      </div>

      {/* ЛЕНТА ЗАНЯТОСТИ: «Сейчас» (доска) или «График» (Гант) */}
      {layout.ribbon && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Rows3 className="h-4 w-4 text-slate-400" aria-hidden />
            <span className="text-sm font-bold text-slate-900">Лента занятости</span>
            <div className="flex overflow-hidden rounded-lg border border-slate-200" role="group" aria-label="Вид ленты занятости">
              {canOccupy && (
                <button type="button" className={viewSegCls(layout.ribbonView === 'now')} onClick={() => ensureRibbon('now')}
                  title="Кто чем занят сейчас: доска занятости (бывшая «Занятость»)">
                  Сейчас
                </button>
              )}
              {canGantt && (
                <button type="button" className={viewSegCls(layout.ribbonView === 'gantt')} onClick={() => ensureRibbon('gantt')}
                  title="График парка: Гант 3/7 дней, планирование кликом по дорожке, перенос рейса — перетащите полосу на дорожку другого состава (черновик → «Применить»)">
                  График
                </button>
              )}
            </div>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-400 hover:text-slate-700" onClick={() => togglePanel('ribbon')}
              title="Скрыть ленту — останутся пул, карта и инспектор">
              <ChevronDown className="h-4 w-4" aria-hidden />Скрыть
            </Button>
          </div>

          {layout.ribbonView === 'now' && canOccupy ? (
            <OccupancyBoard
              state={state}
              nowTick={nowTick}
              busy={busy}
              free={free}
              off={off}
              counts={counts}
              week={week}
              query={query}
              filter={chip}
              onFilterChange={setChip}
              onOpenTrip={onOpenTrip}
              onMarkOpen={openMark}
              onPatchDriverStatus={(id, status, comment, name) => void patchDriverStatus(id, status, comment, name)}
              waitingColumn={null}
              highlightDriverId={selDriverId}
              onSelectVehicle={(id) => handleSelect({ kind: 'vehicle', id })}
            />
          ) : canGantt ? (
            <GanttBoard
              state={state}
              plan={plan}
              nowTick={nowTick}
              query={query}
              filter={chip}
              onFilterChange={setChip}
              onChanged={onChanged}
              onOpenTrip={onOpenTrip}
              onOpenAtiDeals={onOpenAtiDeals}
              onFindOrder={onFindOrder}
              onPlanDeal={(d) => setPlanDeal(d)}
              onOpenEntry={openEntry}
              waitingColumn={null}
              highlightDriverId={selDriverId}
              onSelectVehicle={(id) => handleSelect({ kind: 'vehicle', id })}
              draft={liveDraft}
              onAddReassignDraft={addReassignDraft}
            />
          ) : null}
        </div>
      )}

      {/* Диалог «Запланировать работу» — ручной план на любую дату (график) */}
      <PlanEntryDialog
        open={entryOpen}
        initialDate={entryDate}
        initialDriverId={entryDriverId ?? undefined}
        state={state}
        onOpenChange={setEntryOpen}
        onDone={onChanged}
      />

      {/* Диалог «В план» — общий с «ATI.SU» и «Заказами»: назначение состава на груз */}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(v) => { if (!v) setPlanDeal(null) }}
        onDone={() => onChanged()}
      />

      {/* Диалог отметки недоступности — общая база со «Справочниками» */}
      <Dialog open={markOpen} onOpenChange={(v) => { if (!v) closeMark() }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle className="text-base font-bold">
              {markDriver ? `Отметка недоступности — ${markDriver.fullName}` : 'Отметить недоступность водителя'}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-md space-y-4">
          {!markDriver && (
            <div className="space-y-2">
              <Input value={markQuery} onChange={(e) => setMarkQuery(e.target.value)} placeholder="Поиск водителя…" className="h-9" />
              <div className={`max-h-44 space-y-0.5 overflow-y-auto pr-1 ${THIN_SCROLL}`}>
                {free.filter((d) => !markQuery.trim() || d.fullName.toLowerCase().includes(markQuery.trim().toLowerCase())).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-slate-700 transition-colors hover:bg-slate-50"
                    onClick={() => setMarkDriver(d)}
                  >
                    <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{d.fullName}</span>
                    <span className="shrink-0 text-xs text-slate-400">{bindingByDriver.get(d.id)?.vehicle?.plate ?? '—'}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {markDriver && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">Причина</div>
                <Select value={markKind} onValueChange={setMarkKind}>
                  <SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sick">Больничный</SelectItem>
                    <SelectItem value="vacation">Отпуск</SelectItem>
                    <SelectItem value="other">Отгул</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-500">Комментарий</div>
                <Input value={markComment} onChange={(e) => setMarkComment(e.target.value)} placeholder="Например: до 30 числа" className="h-9" />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button size="sm" variant="ghost" onClick={closeMark}>Отмена</Button>
                <Button size="sm" className="h-8" disabled={markBusy}
                  onClick={() => markDriver && void patchDriverStatus(markDriver.id, markKind, markComment, markDriver.fullName)}>
                  <CalendarClock className="mr-1 h-3.5 w-3.5" />Отметить
                </Button>
              </div>
            </div>
          )}
          </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ——— вид «График»: доска Ганта ——

/**
 * График работы парка (бывший раздел «Планирование»): строки — ВСЕ составы парка
 * (занятые + свободный резерв; при большом парке — общий поиск раздела и быстрые
 * фильтры по статусу), время идёт слева направо, рейс — ОДНА непрерывная полоса
 * от погрузки до возврата на базу. Шапка дней и колонка составов ЗАКРЕПЛЕНЫ.
 * Планирование на любую дату: клик по свободному месту строки (день подставляется
 * сам, состав уже выбран), «+» в шапке дня или кнопка «Запланировать».
 */
function GanttBoard({ state, plan, nowTick, query, filter, onFilterChange, onChanged, onOpenTrip, onOpenAtiDeals, onFindOrder, onPlanDeal, onOpenEntry, waitingColumn = null, highlightDriverId = null, onSelectVehicle, draft, onAddReassignDraft }: {
  state: StateResponse
  plan: PlanResult
  nowTick: number
  query: string
  filter: PlanChip
  onFilterChange: (f: PlanChip) => void
  onChanged: () => void
  onOpenTrip: (tripId: string) => void
  onOpenAtiDeals: () => void
  onFindOrder: (number: string) => void
  /** открыть диалог «В план» для сделки ATI.SU (пунктир «ждут состава») */
  onPlanDeal: (deal: AtiDealDto) => void
  /** открыть диалог «Запланировать работу» на дату (и составу) */
  onOpenEntry: (iso: string, driverId?: string) => void
  /** в консоли колонка живёт в пуле слева — здесь может отсутствовать */
  waitingColumn?: ReactNode
  /** водитель выбранной в консоли машины: строка дорожки подсвечена */
  highlightDriverId?: string | null
  /** клик по строке дорожки — выбор машины в консоли (лента ↔ пул ↔ карта) */
  onSelectVehicle?: (vehicleId: string) => void
  /** ЭТАП 4: черновик консоли — переназначения рисуются призраками на дорожках */
  draft: DraftOp[]
  /** ЭТАП 4: дроп полосы рейса на дорожку — отметить переназначение черновиком */
  onAddReassignDraft: (tripId: string, fromDriverId: string, toDriverId: string) => void
}) {
  const { toast } = useToast()
  const [span, setSpan] = useState<3 | 7>(3)
  const [startIso, setStartIso] = useState(() => isoDate(new Date()))
  const [removeBusy, setRemoveBusy] = useState<string | null>(null)
  const [closeBusy, setCloseBusy] = useState<string | null>(null)

  // ——— ЭТАП 4: драг рейса — перенос на дорожку другого состава ———
  // перетаскиваемый рейс + дорожка под курсором (подсветка «примет/не примет»)
  const [drag, setDrag] = useState<{ tripId: string; fromDriverId: string } | null>(null)
  const [overDriverId, setOverDriverId] = useState<string | null>(null)

  // окно графика: startIso 00:00 → +span дней (парсим локально, без UTC-сдвига)
  const startMs = useMemo(() => {
    const [y, m, d] = startIso.split('-').map(Number)
    return new Date(y, m - 1, d).getTime()
  }, [startIso])
  const winMs = span * DAY_MS
  const winEnd = startMs + winMs

  // ширина дорожки в px — для меток без наложения (меряем после монтирования)
  const laneRef = useRef<HTMLDivElement | null>(null)
  const [laneW, setLaneW] = useState(900)
  useEffect(() => {
    const update = () => setLaneW(laneRef.current?.clientWidth ?? 900)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [span])

  function shift(dir: -1 | 1) {
    setStartIso(isoDate(new Date(startMs + dir * span * DAY_MS)))
  }
  function goToday() {
    setStartIso(isoDate(new Date()))
  }

  // ——— колонки дней ———
  const days = useMemo(() => {
    const todayIso = isoDate(new Date(nowTick))
    return Array.from({ length: span }, (_, i) => {
      const ds = new Date(startMs + i * DAY_MS)
      const iso = isoDate(ds)
      const wd = ds.getDay()
      return {
        i,
        iso,
        wd: ds.toLocaleDateString('ru-RU', { weekday: 'short' }),
        dm: ds.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }),
        isToday: iso === todayIso,
        past: iso < todayIso,
        weekend: wd === 0 || wd === 6,
      }
    })
  }, [span, startMs, nowTick])

  // ——— дорожки составов: события рейсов + ручной план логиста ———
  const lanes = useMemo<Lane[]>(() => {
    // ручной план по водителям. Состояние записи считаем по ВСЕМ записям
    // (не только в окне графика): бейдж просрочки «!N» у строки должен гореть
    // и когда запись чуть за краем видимого окна
    const manualByDriver = new Map<string, Manual[]>()
    const overdueManualsByDriver = new Map<string, number>()
    for (const p of state.planEntries) {
      const [y, m, dd] = p.date.split('-').map(Number)
      const dayStart = new Date(y, m - 1, dd).getTime()
      const ms = p.time
        ? dayStart + Number(p.time.slice(0, 2)) * HOUR_MS + Number(p.time.slice(3, 5)) * 60000
        : dayStart + 12 * HOUR_MS // без времени — середина дня
      const closed = !!p.closedAt
      const overdue = manualEntryOverdue(p, nowTick)
      if (overdue) overdueManualsByDriver.set(p.driverId, (overdueManualsByDriver.get(p.driverId) ?? 0) + 1)
      if (ms < startMs || ms >= winEnd) continue
      const kindLabel = MANUAL_KIND_LABEL[p.kind] ?? p.kind
      const label =
        p.kind === 'note' ? (p.note?.trim() || 'Заметка')
        : p.kind === 'return' ? 'Возврат на АЭМЗ'
        : `${kindLabel} · ${p.point ?? '—'}`
      const man: Manual = {
        id: p.id,
        ms,
        time: p.time ?? null,
        label,
        state: closed ? 'done' : overdue ? 'overdue' : 'active',
        title:
          `${kindLabel}${p.point ? ` · ${p.point}` : ''}${p.note ? ` · ${p.note}` : ''}` +
          (closed
            ? ` · ВЫПОЛНЕНО${p.closedByName ? ` (${p.closedByName})` : ''}`
            : overdue
              ? ' · ПРОСРОЧКА: срок прошёл — закройте ✓ или снимите ×'
              : '') +
          ` · план логиста${p.createdByName ? ` (${p.createdByName})` : ''} · ✓ закрыть · × снять`,
      }
      const arr = manualByDriver.get(p.driverId) ?? []
      arr.push(man)
      manualByDriver.set(p.driverId, arr)
    }

    return plan.rows.map((r) => {
      const segs: Seg[] = []
      // оценка ширины текста text-[10px]: ~5.4px/символ + внутренние отступы
      const estPx = (t: string) => t.length * 5.4 + 14
      for (const e of r.events) {
        const start = Math.max(e.start, startMs)
        const end = Math.min(e.end, winEnd)
        if (end <= start) continue
        const kind: SegKind =
          e.kind === 'load' ? 'load'
          : e.kind === 'unload' ? 'unload'
          : e.kind === 'base_return' ? 'base'
          : e.kind === 'deadhead' ? 'deadhead'
          : e.source === 'ati' ? 'runAti' : 'runOrder'
        const state: SegState = e.overdue ? 'overdue' : e.done ? 'done' : 'active'
        const wPx = ((end - start) / winMs) * laneW
        // подпись внутри полосы — только если точно влезает, без обрезки;
        // для узких полос хода — короткая форма «→ Город»
        let text = ''
        if (kind === 'runOrder' || kind === 'runAti') {
          if (wPx >= estPx(e.label)) text = e.label
          else {
            const short = `→ ${e.label.split(' → ')[1] ?? ''}`
            if (wPx >= estPx(short)) text = short
          }
        } else if (kind === 'base') {
          if (wPx >= estPx('на базу')) text = 'на базу'
        } else if (kind === 'deadhead') {
          if (wPx >= estPx('порожняк')) text = 'порожняк'
        }
        segs.push({
          key: e.key,
          kind,
          start,
          end,
          ms: e.start,
          label: text,
          title: `${e.title}${e.fact ? ' · факт' : ''} · клик — карточка рейса · перетащить на другую дорожку — переназначить состав`,
          tripId: e.tripId,
          state,
          showLabel: text !== '',
          timeLabel: null,
        })
      }
      // метки времени над блоками погрузки/выгрузки — слева направо, без наложения
      let lastRight = -Infinity
      for (const s of segs.filter((x) => x.kind === 'load' || x.kind === 'unload').sort((a, b) => a.ms - b.ms)) {
        const cx = ((s.ms - startMs) / winMs) * laneW
        if (cx < -30 || cx > laneW + 30) continue
        if (cx - lastRight >= 30) {
          s.timeLabel = Math.max(12, Math.min(laneW - 12, Math.max(0, cx)))
          lastRight = cx + 26
        }
      }
      return {
        driverId: r.driverId,
        vehicleId: r.vehicleId,
        name: r.driverName,
        sub: r.vehicleLabel,
        status: r.status,
        overdueCount: r.overdueCount + (overdueManualsByDriver.get(r.driverId) ?? 0),
        segs,
        manuals: (manualByDriver.get(r.driverId) ?? []).sort((a, b) => a.ms - b.ms),
      }
    })
  }, [plan, state.planEntries, startMs, winMs, winEnd, laneW, nowTick])

  // ——— грузы без состава (ждут назначения) — верхняя дорожка ———
  const ghosts = useMemo<Ghost[]>(() => {
    const list: Ghost[] = []
    // окно погрузки прошло больше полудня назад, а состава всё нет — просрочка
    const ghostOverdue = (ms: number) => ms + 12 * HOUR_MS < nowTick
    for (const w of plan.waitingDeals) {
      if (w.loadAt == null || w.loadAt < startMs || w.loadAt >= winEnd) continue
      const full = w.deal.stage === 'full'
      const overdue = ghostOverdue(w.loadAt)
      list.push({
        key: `gd-${w.deal.id}`,
        ms: w.loadAt,
        time: fmtHM(w.loadAt),
        overdue,
        tip:
          (overdue
            ? 'ПРОСРОЧКА: окно погрузки прошло, состав не назначен · '
            : full
              ? 'Груз ATI.SU в силе, состав не назначен · '
              : 'Предварительное согласование ATI.SU · ') +
          `${w.deal.from} → ${w.deal.to}${w.deal.weightT != null ? ` · ${w.deal.weightT} т` : ''}` +
          (full ? ' — клик откроет подбор состава' : ' — дождитесь обмена документами; клик откроет раздел ATI.SU'),
        cls: overdue
          ? 'border-red-400 bg-red-200 anim-overdue'
          : full ? 'border-violet-400 bg-violet-100' : 'border-amber-400 bg-amber-100',
        labelCls: overdue ? 'text-red-700' : full ? 'text-violet-700' : 'text-amber-700',
        onClick: full ? () => onPlanDeal(w.deal) : onOpenAtiDeals,
        labelX: null,
      })
    }
    for (const w of plan.waitingOrders) {
      if (w.loadAt == null || w.loadAt < startMs || w.loadAt >= winEnd) continue
      const overdue = ghostOverdue(w.loadAt)
      list.push({
        key: `go-${w.order.id}`,
        ms: w.loadAt,
        time: fmtHM(w.loadAt),
        overdue,
        tip: overdue
          ? `ПРОСРОЧКА: плановая погрузка заказа прошла, состав не назначен · ${w.order.loadPoint.split(',')[0]} → ${w.order.unloadPoint.split(',')[0]} — клик откроет заказ в «Заказах», строка подсветится`
          : `Новый заказ без рейса · ${w.order.loadPoint.split(',')[0]} → ${w.order.unloadPoint.split(',')[0]} — клик откроет заказ в «Заказах», строка подсветится`,
        cls: overdue ? 'border-red-400 bg-red-200 anim-overdue' : 'border-slate-400 bg-slate-100',
        labelCls: overdue ? 'text-red-700' : 'text-slate-600',
        onClick: () => onFindOrder(w.order.number),
        labelX: null,
      })
    }
    list.sort((a, b) => a.ms - b.ms)
    let lastRight = -Infinity
    for (const g of list) {
      const cx = ((g.ms - startMs) / winMs) * laneW
      if (cx < -30 || cx > laneW + 30) {
        g.labelX = null
        continue
      }
      if (cx - lastRight >= 34) {
        g.labelX = Math.max(14, Math.min(laneW - 14, Math.max(0, cx)))
        lastRight = cx + 30
      } else {
        g.labelX = null
      }
    }
    return list
  }, [plan, startMs, winMs, winEnd, laneW, nowTick, onOpenAtiDeals, onFindOrder, onPlanDeal])

  // ——— ЭТАП 4: призраки переназначений из черновика ———
  // полосы переносимого рейса пересчитываются в дорожку ЦЕЛИ пунктирной
  // рамкой (потенциал, доктрина палитры), в дорожке источника — гаснут
  const moves = useMemo(() => {
    const out: { op: ReassignDraftOp; segs: Seg[] }[] = []
    for (const op of draft) {
      if (op.kind !== 'reassign_trip') continue
      const srcLane = lanes.find((l) => l.driverId === op.fromDriverId)
      const segs = (srcLane?.segs ?? []).filter((s) => s.tripId === op.tripId)
      if (segs.length > 0) out.push({ op, segs })
    }
    return out
  }, [draft, lanes])
  const movesByTarget = useMemo(() => {
    const m = new Map<string, { op: ReassignDraftOp; segs: Seg[] }[]>()
    for (const mv of moves) {
      const arr = m.get(mv.op.toDriverId) ?? []
      arr.push(mv)
      m.set(mv.op.toDriverId, arr)
    }
    return m
  }, [moves])
  const movedOutTripIds = useMemo(() => new Set(moves.map((mv) => mv.op.tripId)), [moves])

  /** примет ли дорожка рейс: синее кольцо — да; красное — причина отказа */
  function laneDropState(l: Lane): 'none' | 'ok' | 'no-vehicle' | 'off' | 'busy' {
    if (!drag || l.driverId === drag.fromDriverId) return 'none'
    if (!l.vehicleId) return 'no-vehicle'
    const veh = state.vehicles.find((v) => v.id === l.vehicleId)
    if (!veh || veh.isRepair || veh.ownershipType !== 'OWNED') return 'no-vehicle'
    const drv = state.drivers.find((d) => d.id === l.driverId)
    if (!drv || drv.status !== 'active') return 'off'
    // тягач/водитель в другом рейсе (кроме переносимого) — состав занят
    const busyOther = state.trips.some(
      (t) => (t.status === 'active' || t.status === 'draft') && t.id !== drag.tripId
        && (t.driverId === l.driverId || t.vehicleId === l.vehicleId),
    )
    if (busyOther) return 'busy'
    // тягач уже получает другой рейс из черновика
    const inDraft = draft.some((op) => op.kind === 'reassign_trip' && op.tripId !== drag.tripId && op.toVehicleId === l.vehicleId)
    return inDraft ? 'busy' : 'ok'
  }

  /** дроп рейса на дорожку: проверки + отметка черновиком (база не меняется) */
  function dropOnLane(l: Lane) {
    if (!drag) return
    const why = laneDropState(l)
    if (why === 'none') return
    if (why === 'no-vehicle') {
      toast({ title: 'Здесь нет тягача', description: 'Состав без закреплённой техники — рейс переназначить некуда' })
      return
    }
    if (why === 'off') {
      toast({ title: 'Водитель недоступен', description: 'Отметка справочника (больничный/отпуск) — выберите другой состав' })
      return
    }
    if (why === 'busy') {
      toast({ title: 'Состав уже занят', description: 'Тягач или водитель в другом рейсе (или ждёт рейс из черновика) — сначала освободите' })
      return
    }
    onAddReassignDraft(drag.tripId, drag.fromDriverId, l.driverId)
  }

  /** позиция по времени, в % ширины дорожки */
  const xPct = (ms: number) => `${((ms - startMs) / winMs) * 100}%`
  const wPct = (a: number, b: number) => `${((b - a) / winMs) * 100}%`

  // клик по пустому месту дорожки → план на этот день для этого состава
  function laneClick(e: ReactMouseEvent<HTMLDivElement>, lane: Lane) {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const dayIdx = Math.max(0, Math.min(span - 1, Math.floor((x / rect.width) * span)))
    onOpenEntry(isoDate(new Date(startMs + dayIdx * DAY_MS)), lane.driverId)
  }

  /** Закрыть событие плана (выполнено — перестаёт пульсировать, становится серым) или вернуть в план */
  async function setEntryClosed(id: string, close: boolean) {
    setCloseBusy(id)
    try {
      const res = await authFetch('/api/plan-entries', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action: close ? 'close' : 'reopen' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: close ? 'Событие закрыто — выполнено' : 'Возвращено в план', description: json?.message })
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось изменить запись', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setCloseBusy(null)
    }
  }

  async function removeEntry(id: string) {
    setRemoveBusy(id)
    try {
      const res = await authFetch(`/api/plan-entries?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Снято с плана', description: json?.message })
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось снять запись', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setRemoveBusy(null)
    }
  }

  const s = plan.summary
  const freeLaneCount = lanes.filter((l) => l.status === 'free').length
  const overdueLaneCount = lanes.filter((l) => l.overdueCount > 0).length
  // весь парк: без сворачивания — фильтруем общим поиском раздела и быстрыми фильтрами
  // («недоступны» — фильтр доски «Сейчас», в графике ведёт себя как «все»)
  const gFilter: 'all' | 'on_trip' | 'assigned' | 'free' | 'overdue' = filter === 'off' ? 'all' : filter
  const shownLanes = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return lanes.filter((l) => {
      if (needle && !`${l.name} ${l.sub}`.toLowerCase().includes(needle)) return false
      if (gFilter === 'all') return true
      if (gFilter === 'overdue') return l.overdueCount > 0
      return l.status === gFilter
    })
  }, [lanes, query, gFilter])
  const GANTT_FILTERS: { key: 'all' | 'on_trip' | 'assigned' | 'free' | 'overdue'; label: string; count: number }[] = [
    { key: 'all', label: 'Все', count: lanes.length },
    { key: 'on_trip', label: 'На линии', count: lanes.filter((l) => l.status === 'on_trip').length },
    { key: 'assigned', label: 'По плану', count: lanes.filter((l) => l.status === 'assigned').length },
    { key: 'free', label: 'На базе', count: freeLaneCount },
    { key: 'overdue', label: 'Просрочка', count: overdueLaneCount },
  ]
  const filterChipCls = (active: boolean, danger = false) =>
    `h-7 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
      active
        ? danger
          ? 'border-red-400 bg-red-50 text-red-700'
          : 'border-blue-400 bg-blue-50 text-blue-700 ring-2 ring-blue-100'
        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
    }`
  // просрочка — верх списка, закрытые — вниз
  const entriesAll = [...state.planEntries].sort((a, b) => {
    const rank = (p: (typeof state.planEntries)[number]) => (manualEntryOverdue(p, nowTick) ? 0 : p.closedAt ? 2 : 1)
    return rank(a) - rank(b) || (a.date + (a.time ?? '')).localeCompare(b.date + (b.time ?? ''))
  })
  const segClsSpan = (active: boolean) =>
    `h-8 px-3 text-xs font-medium transition-colors ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`

  const nowMs = nowTick
  const showNowLine = nowMs >= startMs && nowMs < winEnd

  return (
    <div className="space-y-4">
      {/* Доска Ганта: строки — составы, полосы — рейсы */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
            <ClipboardList className="h-4 w-4 text-slate-400" aria-hidden />
            График работы парка
            <Pill className="bg-slate-100 text-slate-600">
              {fmtDM(days[0]?.iso ?? startIso)} – {fmtDM(days[days.length - 1]?.iso ?? startIso)} · {span === 3 ? '3 дня' : '7 дней'}
            </Pill>
            {overdueLaneCount > 0 && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700"
                title="Составы с просроченными событиями — показаны первыми, бейдж «!N» у фамилии"
              >
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
                </span>
                просрочка у {overdueLaneCount} {pluralSostav(overdueLaneCount)}
              </span>
            )}
            {/* данные прежних плиток «сегодня»: погрузки, выгрузки, возвраты на базу */}
            <Pill className="bg-blue-50 text-blue-700" title="Плановые погрузки сегодня — заказы, грузы ATI.SU и ручной план">
              погрузок сегодня: {s.loadsToday}
            </Pill>
            <Pill className="bg-amber-50 text-amber-700" title="Плановые выгрузки сегодня по всем рейсам">
              выгрузок: {s.unloadsToday}
            </Pill>
            <Pill className="bg-teal-50 text-teal-700" title={`Составы, которые вернутся на базу АЭМЗ до конца дня (завтра: ${s.returnsTomorrow})`}>
              вернутся: {s.returnsToday}
            </Pill>
            {/* Легенда: форма блока кодирует тип операции, цвет — состояние */}
            <span className="ml-auto hidden flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-medium text-slate-500 xl:flex">
              <span className="inline-flex items-center gap-1"><span className="h-3 w-2.5 rounded-[3px] bg-blue-500" aria-hidden />погрузка</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full bg-emerald-500" aria-hidden />ход</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full bg-violet-500" aria-hidden />ход · ATI.SU</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-2.5 rounded-[3px] bg-amber-500" aria-hidden />выгрузка</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full bg-teal-600" aria-hidden />на базу</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full border border-dashed border-slate-400 bg-slate-200" aria-hidden />порожняк</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-2.5 rounded-[3px] border border-dashed border-blue-400 bg-blue-50" aria-hidden />план логиста</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-2.5 rounded-[3px] bg-red-500 anim-overdue" aria-hidden />просрочка</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-2.5 rounded-[3px] bg-slate-300" aria-hidden />прошло · закрыто</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-4 rounded-full border-2 border-dashed border-sky-500/70 bg-sky-100/60" aria-hidden />переназначение · черновик (этап 4)</span>
            </span>
          </div>

          {/* Горизонт графика: вид 3/7 дней, навигация, планирование на любую дату */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-slate-200" role="group" aria-label="Горизонт графика">
              <button type="button" className={segClsSpan(span === 3)} onClick={() => setSpan(3)} title="Быстрый вид: 3 дня">
                3 дня
              </button>
              <button type="button" className={segClsSpan(span === 7)} onClick={() => setSpan(7)} title="Быстрый вид: 7 дней">
                7 дней
              </button>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => shift(-1)} title={`Назад на ${span} дн.`}>
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </Button>
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={goToday} title="Показать график с сегодняшнего дня">
                Сегодня
              </Button>
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => shift(1)} title={`Вперёд на ${span} дн.`}>
                <ChevronRight className="h-4 w-4" aria-hidden />
              </Button>
              <Input
                type="date"
                value={startIso}
                onChange={(e) => { if (e.target.value) setStartIso(e.target.value) }}
                className="h-8 w-[150px] text-xs"
                title="Показать график с любой даты"
                aria-label="Начальная дата графика"
              />
            </div>
            <Button
              size="sm"
              className="h-8 bg-slate-900 px-3 text-xs text-white hover:bg-slate-700"
              onClick={() => onOpenEntry(startIso)}
              title="Запланировать работу состава на любую дату"
            >
              <CalendarPlus className="mr-1 h-3.5 w-3.5" aria-hidden />Запланировать
            </Button>
            <Button size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={onChanged}>
              Пересчитать
            </Button>
          </div>

          {/* Фильтры-чипы: общие с видом «Сейчас» (фильтр по статусу составов) */}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Фильтр составов по статусу">
            {GANTT_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => onFilterChange(gFilter === f.key ? 'all' : f.key)}
                className={filterChipCls(gFilter === f.key, f.key === 'overdue' && f.count > 0)}
                title={`Показать: ${f.label.toLowerCase()}`}
              >
                {f.label} <span className="tabular-nums opacity-70">{f.count}</span>
              </button>
            ))}
            {(query || gFilter !== 'all') && (
              <button
                type="button"
                onClick={() => onFilterChange('all')}
                className="text-[11px] font-medium text-blue-700 underline-offset-2 hover:underline"
                title="Поиск раздела очищается в общей шапке"
              >
                сбросить фильтр · показано {shownLanes.length} из {lanes.length}
              </button>
            )}
          </div>

          <div className={`overflow-auto ${THIN_SCROLL} max-h-[68vh] rounded-lg border border-slate-100`}>
            <div className={`flex ${span === 7 ? 'min-w-[1200px]' : 'min-w-[800px]'}`}>
              {/* Левая колонка: составы — закреплена при горизонтальной прокрутке */}
              <div className="sticky left-0 z-40 w-[212px] shrink-0 border-r border-slate-200 bg-white">
                <div className="sticky top-0 z-50 flex h-9 items-center gap-1.5 border-b border-slate-200 bg-white px-2">
                  <span className="text-[11px] font-bold text-slate-600">Составы</span>
                  <Pill className="bg-slate-100 text-slate-600" title="Всего строк в графике — весь парк">{lanes.length}</Pill>
                </div>
                {ghosts.length > 0 && (
                  <div className="flex h-[52px] items-center gap-1.5 border-b border-slate-100 px-2">
                    <Inbox className="h-3.5 w-3.5 shrink-0 text-violet-400" aria-hidden />
                    <span className="truncate text-[11px] font-semibold text-slate-700" title="Грузы и заказы, которым ещё не назначен состав">
                      Ждут состава
                    </span>
                    <Pill className="bg-violet-100 text-violet-700">{ghosts.length}</Pill>
                  </div>
                )}
                {shownLanes.map((l) => (
                  <div key={l.driverId}
                    className={`flex h-[52px] cursor-pointer flex-col justify-center gap-0.5 border-b border-slate-100 px-2 transition-colors ${
                      l.driverId === highlightDriverId ? 'bg-blue-50/80 ring-2 ring-inset ring-blue-400' : 'hover:bg-slate-50'
                    }`}
                    onClick={() => { if (onSelectVehicle) onSelectVehicle(l.vehicleId) }}
                    title={`${l.name} · ${l.sub} — клик выбирает машину: синее кольцо в пуле, мигание на карте, карточка в инспекторе`}>
                    <div className="flex min-w-0 items-center gap-1.5">
                      {l.overdueCount > 0 ? (
                        <span className="relative flex h-2 w-2 shrink-0" title="Есть просроченные события">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
                        </span>
                      ) : (
                        <span className={`h-2 w-2 shrink-0 rounded-full ${LANE_STATUS[l.status].dot}`} aria-hidden />
                      )}
                      <span className="min-w-0 truncate text-xs font-semibold text-slate-800" title={l.name}>{shortName(l.name)}</span>
                      {l.overdueCount > 0 ? (
                        <span
                          className="ml-auto shrink-0 rounded-full bg-red-100 px-1.5 py-px text-[9px] font-bold tabular-nums text-red-700"
                          title={`Просроченных событий: ${l.overdueCount} — закройте факт или отметьте выполнение`}
                        >
                          !{l.overdueCount}
                        </span>
                      ) : (
                        <span className="ml-auto shrink-0 text-[9px] font-medium text-slate-400">{LANE_STATUS[l.status].label}</span>
                      )}
                    </div>
                    <div className="min-w-0 truncate pl-3.5 text-[10px] text-slate-400" title={l.sub}>{l.sub}</div>
                  </div>
                ))}
              </div>

              {/* Дорожки времени */}
              <div className="relative min-w-0 flex-1" ref={laneRef}>
                {/* сетка дней: выходные, «сегодня», вертикальные линии */}
                <div className="pointer-events-none absolute inset-0 z-0" aria-hidden>
                  {days.map((d) => (d.isToday || d.weekend) && (
                    <div
                      key={`bg-${d.iso}`}
                      className={`absolute inset-y-0 ${d.isToday ? 'bg-blue-50/50' : 'bg-slate-50/60'}`}
                      style={{ left: xPct(startMs + d.i * DAY_MS), width: wPct(startMs + d.i * DAY_MS, startMs + (d.i + 1) * DAY_MS) }}
                    />
                  ))}
                  {days.map((d) => d.i > 0 && (
                    <div
                      key={`ln-${d.iso}`}
                      className="absolute inset-y-0 w-px bg-slate-200"
                      style={{ left: xPct(startMs + d.i * DAY_MS) }}
                    />
                  ))}
                </div>

                {/* шапка дней — закреплена при вертикальной прокрутке */}
                <div className="sticky top-0 z-30 grid h-9 border-b border-slate-200 bg-white" style={{ gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` }}>
                  {days.map((d) => (
                    <div key={d.iso} className={`flex min-w-0 items-center gap-1 px-2 ${d.i > 0 ? 'border-l border-slate-100' : ''} ${d.isToday ? 'bg-blue-50/70' : ''}`}>
                      <span className={`min-w-0 truncate text-[11px] font-bold ${d.isToday ? 'text-blue-700' : d.past ? 'text-slate-400' : 'text-slate-600'}`}>
                        {d.isToday ? `Сегодня · ${d.wd} ${d.dm}` : `${d.wd}, ${d.dm}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenEntry(d.iso)}
                        title={`Запланировать работу на ${d.wd} ${d.dm}`}
                        className="ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>

                {/* дорожка «ждут состава» */}
                {ghosts.length > 0 && (
                  <div className="relative z-10 h-[52px] border-b border-slate-100 bg-violet-50/20">
                    {ghosts.map((g) => (
                      <Fragment key={g.key}>
                        <div className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: xPct(g.ms) }}>
                          <button
                            type="button"
                            onClick={g.onClick}
                            title={g.tip}
                            aria-label={g.tip}
                            className={`flex h-6 w-3.5 items-center justify-center rounded-[4px] border border-dashed shadow-sm transition-transform hover:scale-125 ${g.cls}`}
                          />
                        </div>
                        {g.labelX != null && (
                          <span
                            className={`pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-white/85 px-0.5 text-[9px] font-semibold leading-3 tabular-nums ${g.labelCls}`}
                            style={{ left: `${g.labelX}px` }}
                          >
                            {g.time}
                          </span>
                        )}
                      </Fragment>
                    ))}
                  </div>
                )}

                {/* дорожки составов — ЭТАП 4: они же дроп-зоны переназначения */}
                {shownLanes.map((l) => {
                  // драг рейса: подсветка дорожки под курсором — примет/не примет
                  const ds = laneDropState(l)
                  const hovered = !!drag && overDriverId === l.driverId && ds !== 'none'
                  const dropRing = hovered
                    ? ds === 'ok'
                      ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-400'
                      : 'bg-red-50/60 ring-2 ring-inset ring-red-300'
                    : ''
                  /** драг-свойства полосы рейса: захват и сброс */
                  const segDrag = (tripId: string | undefined) => ({
                    draggable: !!tripId,
                    onDragStart: tripId
                      ? (e: ReactDragEvent<HTMLButtonElement>) => {
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', tripId)
                          setDrag({ tripId, fromDriverId: l.driverId })
                        }
                      : undefined,
                    onDragEnd: () => { setDrag(null); setOverDriverId(null) },
                  })
                  return (
                  <div
                    key={l.driverId}
                    className={`relative z-10 h-[52px] border-b border-slate-100 transition-colors ${drag ? 'cursor-default' : 'cursor-pointer'} ${
                      dropRing ||
                      (l.overdueCount > 0
                        ? 'bg-red-50/30 hover:bg-red-50/60'
                        : l.status === 'free'
                          ? 'bg-emerald-50/40 hover:bg-emerald-50/80'
                          : 'hover:bg-slate-50/70')
                    }`}
                    title={`${l.name} · ${l.sub}. Клик по свободному месту — запланировать работу на этот день${
                      ds === 'ok' ? ' · сюда можно перетащить рейс другой дорожки' : ''
                    }`}
                    onClick={(e) => laneClick(e, l)}
                    onDragOver={(e) => {
                      if (drag && l.driverId !== drag.fromDriverId) {
                        e.preventDefault()
                        if (overDriverId !== l.driverId) setOverDriverId(l.driverId)
                      }
                    }}
                    onDragLeave={() => { if (overDriverId === l.driverId) setOverDriverId(null) }}
                    onDrop={(e) => { e.preventDefault(); setOverDriverId(null); dropOnLane(l) }}
                  >
                    {l.status === 'free' && l.segs.length === 0 && l.manuals.length === 0 && (
                      <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center whitespace-nowrap text-[10px] font-medium text-emerald-700/60">
                        свободен — клик запланирует работу
                      </span>
                    )}
                    {l.segs.map((sg) => {
                      const dim = sg.tripId && movedOutTripIds.has(sg.tripId) ? ' opacity-40 grayscale-[40%]' : ''
                      return sg.kind === 'load' || sg.kind === 'unload' ? (
                        <Fragment key={sg.key}>
                          <button
                            type="button"
                            {...segDrag(sg.tripId)}
                            onClick={(e) => { e.stopPropagation(); if (sg.tripId) onOpenTrip(sg.tripId) }}
                            title={sg.title}
                            aria-label={sg.title}
                            className={`absolute top-1/2 z-10 -translate-y-1/2 transition-transform hover:z-20 hover:scale-110 ${sg.tripId ? 'cursor-grab active:cursor-grabbing' : ''}${dim} ${segCls(sg.kind, sg.state)}`}
                            style={{ left: xPct(sg.start), width: wPct(sg.start, sg.end) }}
                          />
                          {sg.timeLabel != null && (
                            <span
                              className={`pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-white/85 px-0.5 text-[9px] font-semibold leading-3 tabular-nums ${
                                sg.kind === 'load' ? 'text-blue-700' : 'text-amber-700'
                              } ${sg.state === 'done' ? 'opacity-50' : ''}`}
                              style={{ left: `${sg.timeLabel}px` }}
                            >
                              {fmtHM(sg.ms)}
                            </span>
                          )}
                        </Fragment>
                      ) : (
                        <button
                          key={sg.key}
                          type="button"
                          {...segDrag(sg.tripId)}
                          onClick={(e) => { e.stopPropagation(); if (sg.tripId) onOpenTrip(sg.tripId) }}
                          title={sg.title}
                          aria-label={sg.title}
                          className={`absolute top-1/2 z-0 -translate-y-1/2 text-left ${sg.tripId ? 'cursor-grab active:cursor-grabbing' : ''}${dim} ${segCls(sg.kind, sg.state)}`}
                          style={{ left: xPct(sg.start), width: wPct(sg.start, sg.end) }}
                        >
                          {sg.showLabel && (
                            <span
                              className={`pointer-events-none flex h-full items-center overflow-hidden px-2 text-[10px] font-medium leading-none ${
                                sg.state === 'active' ? 'text-white' : 'text-slate-600'
                              }`}
                            >
                              <span className="truncate">{sg.label}</span>
                            </span>
                          )}
                        </button>
                      )
                    })}
                    {/* ЭТАП 4: призраки переназначенных рейсов — пунктирная рамка sky
                        (потенциал): рейс «переехал» на эту дорожку в черновике */}
                    {movesByTarget.get(l.driverId)?.map(({ op, segs }) => (
                      <Fragment key={`mv-${op.key}`}>
                        {segs.map((s) => (
                          <div
                            key={`mv-${op.key}-${s.key}`}
                            className={`pointer-events-none absolute top-1/2 z-[5] -translate-y-1/2 border-2 border-dashed border-sky-500/70 bg-sky-100/60 ${
                              s.kind === 'load' || s.kind === 'unload' ? 'h-6 min-w-[12px] rounded-[5px]'
                              : s.kind === 'deadhead' ? 'h-4 rounded-full'
                              : 'h-5 rounded-full'
                            }`}
                            style={{ left: xPct(s.start), width: wPct(s.start, s.end) }}
                            title={`${op.label}: ${op.fromPlate} → ${op.toPlate} · ${op.toDriverName} — черновик переназначения; применит панель черновика в инспекторе (право «Планирование собственного парка»)`}
                          >
                            {(s.kind === 'runOrder' || s.kind === 'runAti') && s.showLabel && (
                              <span className="flex h-full items-center overflow-hidden px-2 text-[10px] font-medium leading-none text-sky-700">
                                <span className="truncate">{s.label}</span>
                              </span>
                            )}
                          </div>
                        ))}
                        <span className="pointer-events-none absolute left-2 top-0.5 z-[6] whitespace-nowrap rounded border border-dashed border-sky-400 bg-white/90 px-1 text-[9px] font-bold leading-3 text-sky-700">
                          ← {op.fromPlate} · черновик
                        </span>
                      </Fragment>
                    ))}
                    {/* ручной план логиста: индиго-пунктир / красный пульс / серое «выполнено» */}
                    {l.manuals.map((m) => (
                      <div
                        key={m.id}
                        className="absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `min(max(${xPct(m.ms)}, 96px), calc(100% - 96px))` }}
                        title={m.title}
                      >
                        <span className={`flex items-center gap-1 rounded-md border py-0.5 pl-1.5 pr-1 text-[10px] ${manualCls(m.state)}`}>
                          {m.state === 'done' ? (
                            <Check className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                          ) : (
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${m.state === 'overdue' ? 'bg-red-500' : 'bg-blue-600'}`} aria-hidden />
                          )}
                          {m.time && <b className="tabular-nums">{m.time}</b>}
                          <span className={`max-w-[170px] truncate ${m.state === 'done' ? 'line-through decoration-slate-300' : ''}`}>{m.label}</span>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); void setEntryClosed(m.id, m.state !== 'done') }}
                            disabled={closeBusy === m.id}
                            title={m.state === 'done' ? 'Вернуть в план — снова ждёт выполнения' : 'Закрыть: событие выполнено (перестанет пульсировать, станет серым)'}
                            className={`flex items-center rounded p-px transition-colors ${
                              m.state === 'done'
                                ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-600'
                                : 'text-red-500 hover:bg-red-100 hover:text-red-700'
                            }`}
                          >
                            {m.state === 'done' ? <RotateCcw className="h-3 w-3" aria-hidden /> : <Check className="h-3 w-3" aria-hidden />}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); void removeEntry(m.id) }}
                            disabled={removeBusy === m.id}
                            title="Снять с плана"
                            className={`flex items-center rounded p-px transition-colors ${
                              m.state === 'done'
                                ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-600'
                                : 'text-blue-500 hover:bg-blue-100 hover:text-blue-700'
                            }`}
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                  )
                })}

                {/* линия «сейчас» */}
                {showNowLine && (
                  <div className="pointer-events-none absolute inset-y-0 z-[15] w-[2px] bg-rose-500/80" style={{ left: xPct(nowMs) }}>
                    <span className="absolute left-1/2 top-[38px] -translate-x-1/2 whitespace-nowrap rounded bg-rose-500 px-1 py-px text-[9px] font-bold leading-3 text-white shadow-sm">
                      сейчас
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Общая колонка «Ждёт планирования» — в консоли живёт в пуле слева;
            здесь показывается, только если передана (соло-вызов графика) */}
        {waitingColumn && <div className="xl:col-span-2">{waitingColumn}</div>}

        {/* Правая колонка: ручной план логиста */}
        <div className="space-y-4">
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ListChecks className="h-4 w-4 text-slate-400" aria-hidden />
                Планы логиста
                <Pill className="bg-blue-100 text-blue-700">{state.planEntries.length}</Pill>
                {overdueManualsTotal(state, nowTick) > 0 && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700 anim-overdue"
                    title="Записи, чей срок прошёл, а выполнения нет — вверху списка"
                  >
                    просрочка {overdueManualsTotal(state, nowTick)}
                  </span>
                )}
                <InfoTip label="Что здесь">
                  Записи, созданные кликом по строке графика, «+» в дне или кнопкой
                  «Запланировать»: погрузки, выгрузки, возвраты на АЭМЗ и заметки на
                  любую дату. ✓ закрывает событие (выполнено — серое), ↺ возвращает
                  в план, × снимает. Пока срок не прошёл — метка индиго; срок прошёл
                  и не закрыто — пульсирует красным (просрочка).
                </InfoTip>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 w-full text-xs"
                onClick={() => onOpenEntry(startIso)}
                title="Новая запись плана на любую дату"
              >
                <CalendarPlus className="mr-1 h-3 w-3" aria-hidden />Запланировать…
              </Button>
              {entriesAll.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">
                  Ручных планов ещё нет — запланируйте работу состава на любую дату
                </div>
              ) : (
                <div className={`space-y-1 ${THIN_SCROLL} max-h-64 overflow-y-auto pr-1`}>
                  {entriesAll.map((p) => {
                    const d = state.drivers.find((x) => x.id === p.driverId)
                    const closed = !!p.closedAt
                    const overdue = manualEntryOverdue(p, nowTick)
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${
                          overdue ? 'border-red-200 bg-red-50/60' : closed ? 'border-slate-200 bg-slate-50' : 'border-blue-100 bg-blue-50/40'
                        }`}
                      >
                        <span className="flex w-11 shrink-0 flex-col leading-tight" title={`${p.date}${p.time ? ` в ${p.time}` : ' — в течение дня'}`}>
                          <span className={`text-[11px] font-semibold tabular-nums ${overdue ? 'text-red-700' : closed ? 'text-slate-400' : 'text-blue-700'}`}>{fmtDM(p.date)}</span>
                          <span className="text-[10px] tabular-nums text-slate-500">{p.time ?? 'день'}</span>
                        </span>
                        <span className="w-24 shrink-0 truncate text-[11px] font-medium text-slate-800" title={d?.fullName ?? ''}>
                          {d ? shortName(d.fullName) : '—'}
                        </span>
                        <span
                          className={`min-w-0 flex-1 truncate text-[11px] ${
                            closed ? 'text-slate-400 line-through decoration-slate-300' : overdue ? 'font-semibold text-red-700' : 'text-slate-600'
                          }`}
                          title={`${MANUAL_KIND_LABEL[p.kind] ?? p.kind}${p.kind !== 'note' && p.point ? ` · ${p.point}` : ''}${p.kind === 'note' && p.note ? ` · ${p.note}` : ''}${closed ? ` · выполнено${p.closedByName ? ` (${p.closedByName})` : ''}` : ''}`}
                        >
                          {MANUAL_KIND_LABEL[p.kind] ?? p.kind}
                          {p.kind !== 'note' && p.point ? ` · ${p.point}` : ''}
                          {p.kind === 'note' && p.note ? ` · ${p.note}` : ''}
                        </span>
                        {overdue && !closed && (
                          <span className="shrink-0 rounded-full bg-red-100 px-1.5 py-px text-[9px] font-bold text-red-700" title="Срок прошёл, выполнения нет">
                            просрочка
                          </span>
                        )}
                        <button
                          type="button"
                          title={closed ? 'Вернуть в план — снова ждёт выполнения' : 'Закрыть: событие выполнено'}
                          disabled={closeBusy === p.id}
                          onClick={() => void setEntryClosed(p.id, !closed)}
                          className={`flex shrink-0 items-center rounded p-1 transition-colors ${
                            closed ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-600' : 'text-red-500 hover:bg-red-100 hover:text-red-700'
                          }`}
                        >
                          {closed ? <RotateCcw className="h-3.5 w-3.5" aria-hidden /> : <Check className="h-3.5 w-3.5" aria-hidden />}
                        </button>
                        <button
                          type="button"
                          title="Снять с плана"
                          disabled={removeBusy === p.id}
                          onClick={() => void removeEntry(p.id)}
                          className="flex shrink-0 items-center rounded p-1 text-slate-400 transition-colors hover:bg-blue-100 hover:text-blue-700"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

/** Сколько записей ручного плана просрочено (для плашки над списком) */
function overdueManualsTotal(state: StateResponse, nowTick: number): number {
  return state.planEntries.filter((p) => manualEntryOverdue(p, nowTick)).length
}
