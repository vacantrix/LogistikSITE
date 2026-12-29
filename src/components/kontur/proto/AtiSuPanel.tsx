'use client'

// ---------------------------------------------------------------------------
// Раздел «ATI.SU» (бывшая «Биржа») — ВНУТРЕННИЕ заявки ATI.SU: линейный
// пайплайн работы (директива: «когда берём — статус идёт дальше и попадает
// в категорию; не терять недозвоны и договорённости»). КАРТА раздела —
// переключатель «Карта | Карточки» в шапке раздела: внешние заказы (грузы
// закрытых площадок, не взятые в работу) — фиолетовыми точками там; здесь —
// карточки заявок с информацией, чтобы понимать и не терять.
//
// Пайплайн ЛИНЕЕН (shared-модуль atisu/pipeline.ts):
//   Взята → Не дозвонились → Связались → Договорились → В силе → Назначен
//   состав → Выполнено / Отказ. Табы-категории сверху — фильтры пайплайна:
//   «недозвон» — отдельная категория («не смог дозвониться, а потерять не
//   хочу»), заявка из неё НЕ исчезает.
//
// ВНУТРИ карточки заявки:
//   • степпер стадий — где заявка на линейке сейчас;
//   • ЖУРНАЛ работы (AtiDealEvent): кто, кому и когда звонил, с кем связался
//     и на что договорился — лента шагов с исходами;
//   • «Ранее с фирмой» — последние 3 заявки того же грузовладельца;
//   • шаги работы: «Не дозвонился» / «Дозвонился» / «Договорились» →
//     «Документы» → «Назначить водителя» (диалог подбора состава) → рейс.
//
// Каналы приёма и настройки площадок — в шапке (как прежде): встречное
// предложение (вебхук/съём), грузы площадок (бесплатный канал), ручное.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { Input } from '@/components/kontur/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/kontur/ui/select'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { InfoTip, Pill } from './bits'
import { PlanDealDialog } from './PlanDealDialog'
import { AttentionChip, useLiveTab } from '@/components/platform/common'
import { kmBetween } from '@/lib/kontur/planner'
import {
  fmtDateTime,
  type AtiBoardLoadDto, type AtiDealDto, type AtiDealEventDto, type BoardsSyncDto, type BoardInfoDto, type StateResponse, type Trip,
} from '@/lib/kontur/client-types'
import {
  PIPELINE_META, PIPELINE_ORDER, dealPipelineStep, type AtiPipelineStep,
} from '@/lib/kontur/atisu/pipeline'
import { useToast } from '@/hooks/use-toast'
import { authFetch } from '@/lib/kontur/session-token'
import {
  ArrowRight, CheckCircle2, FileSignature, HandCoins, KeyRound, Library, Loader2, MapPin,
  PhoneCall, PhoneOff, Power, RefreshCw, RotateCcw, Search, Send, Truck, UserRoundCheck, Users,
  Download, PenLine, X,
} from 'lucide-react'
import { SuRouteMiniMap } from '@/components/kontur/proto/route-mini-map'
import { C_ATI, C_TAKEN } from '@/components/kontur/proto/OrdersMapMode'
import { OrgContactHint, fetchOrgContacts, orgKey, type OrgContactDTO } from './org-contact-hint'
import { ConductTripButton } from './ConductTripButton'

type AtiStatus = {
  configured: boolean
  token: { configured?: boolean; source?: string | null; masked?: string | null; expiresAt: string | null; daysLeft: number | null }
  balance: number | null
  live: { ok: boolean; error: string | null }
}

// Словари ATI.SU — локальная копия официальных словарей (бесплатный раздел
// «Словари ATI.SU»: 32 словаря из 6 групп документации)
type AtiDictMetaDto = { name: string; title: string; group: string; used: boolean; note?: string; count: number }
type AtiDictsDto = {
  registry: AtiDictMetaDto[]
  sync: {
    lastSyncAt: string | null
    lastOk: boolean
    lastDurationMs: number
    totalItems: number
    dictsOk: number
    dictsFailed: number
    lastError: string | null
  } | null
}

// Откуда заявка: «с площадки» — взята из грузов закрытых площадок (по API);
// «встречное …» — грузовладелец принял наше встречное предложение (человек:
// вебхук мгновенно, съём API по расписанию); вручную — согласовано логистом
const SOURCE_LABEL: Record<string, string> = {
  board: 'с площадки',
  webhook: 'встречное · вебхук',
  auto: 'встречное · съём',
  demo: 'демо',
  manual: 'вручную',
}

/** Цвет бейджа источника: площадка — фиолетовый (по API), от людей — небо */
function sourceBadgeClass(source?: string | null): string {
  if (source === 'board') return 'bg-violet-100 text-violet-700'
  if (source === 'webhook' || source === 'auto') return 'bg-sky-100 text-sky-700'
  if (source === 'demo') return 'bg-amber-100 text-amber-700'
  return 'bg-slate-100 text-slate-600'
}

/** Заявка «от людей»? (встречное/вебхук/вручную/демо — человек согласовал;
 *  board — снята с площадки автоматически, по API) */
export function isHumanSource(source?: string | null): boolean {
  return source !== 'board'
}

const C_API = '#8b5cf6' // категория «по API» (фильтр источников)

/** «21.11» из ISO-даты; null, если даты нет */
function fmtDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}

function plural(n: number, forms: [string, string, string]): string {
  const d = n % 10
  const h = n % 100
  if (d === 1 && h !== 11) return forms[0]
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return forms[1]
  return forms[2]
}

// ——— фильтры: стадии пайплайна (табы-категории), дата погрузки, поиск ———
type StageFilter = 'all' | AtiPipelineStep
type DateFilter = 'all' | 'today' | 'tomorrow' | 'week'

const STAGE_TABS: { value: StageFilter; label: string; dot?: string; hint: string }[] = [
  { value: 'all', label: 'Все заявки', hint: 'Все заявки — без фильтра стадии' },
  { value: 'new', label: 'Взяты', dot: 'bg-sky-500', hint: 'Заявки взяты — работа ещё не начата' },
  { value: 'noanswer', label: 'Не дозвонились', dot: 'bg-amber-500', hint: 'Звонили — не дозвонились: заявки НЕ теряются, нужно повторить звонок' },
  { value: 'reached', label: 'Связались', dot: 'bg-cyan-500', hint: 'Контакт установлен — обсуждаем условия' },
  { value: 'agreed', label: 'Договорились', dot: 'bg-violet-500', hint: 'Условия согласованы — документы ещё не обменяны' },
  { value: 'full', label: 'В силе', dot: 'bg-emerald-600', hint: 'Документы обменяны — заявки в силе' },
  { value: 'planned', label: 'Назначены', dot: 'bg-emerald-500', hint: 'Назначен состав — плечо рейса в работе (включая выполненные)' },
  { value: 'cancelled', label: 'Отказ', dot: 'bg-red-500', hint: 'История несостоявшихся договорённостей' },
]

const DATE_FILTERS: { value: DateFilter; label: string }[] = [
  { value: 'all', label: 'Все даты погрузки' },
  { value: 'today', label: 'Сегодня' },
  { value: 'tomorrow', label: 'Завтра' },
  { value: 'week', label: 'Неделя' },
]

/** Дата погрузки в фильтре (как реестр «Заказов»: сегодня/завтра/неделя) */
function inDateRange(iso: string | null | undefined, f: DateFilter): boolean {
  if (f === 'all') return true
  if (!iso) return false
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return false
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const ts = dayStart(d)
  const today = dayStart(new Date())
  const dayMs = 86400000
  if (f === 'today') return ts === today
  if (f === 'tomorrow') return ts === today + dayMs
  return ts >= today && ts <= today + 7 * dayMs
}

// ——— журнал заявки: подпись шага ленты («кто · что · комули звонили») ———
const CALL_RESULT_LABEL: Record<string, string> = {
  noanswer: 'не дозвонился',
  reached: 'связался',
  agreed: 'договорился',
}

function eventText(e: AtiDealEventDto): string {
  const to = e.contactName ? ` (${e.contactName})` : ''
  let text: string
  switch (e.kind) {
    case 'create': text = 'заявка заведена'; break
    case 'claim': text = 'взята логистом'; break
    case 'call': text = `звонок: ${CALL_RESULT_LABEL[e.result ?? ''] ?? ''}${to}`; break
    case 'stage': {
      const step = (e.result ?? '') as AtiPipelineStep
      text = `стадия → ${PIPELINE_META[step]?.label ?? e.result ?? ''}`
      break
    }
    case 'note': text = 'условия договорённости'; break
    case 'counter': text = 'встречное предложение на ATI.SU'; break
    case 'docs': text = 'документы обменяны — заявка в силе'; break
    case 'plan': text = 'состав назначен / снят'; break
    case 'cancel': text = 'отказ'; break
    case 'restore': text = 'возвращена в работу'; break
    default: text = e.kind
  }
  return e.comment ? `${text} — ${e.comment}` : text
}

export function AtiSuPanel({ state, onChanged, onOpenTrip, onOpenPlanning, onOpenExternalBoards, liveTick }: {
  state: StateResponse
  /** обновление состояния после действий (назначение, документы) */
  onChanged?: () => void
  /** переход к карточке рейса в «Заказах» */
  onOpenTrip?: (tripId: string) => void
  /** переход в ленту «Исполнения рейсов» — назначенный заказ виден там стадией исполнения */
  onOpenPlanning?: () => void
  /** грузы с площадок — ВНЕШНИЕ заказы: показать их на «Карте» раздела «ATI.SU» */
  onOpenExternalBoards?: () => void
  /** общий «пульс» платформы + мгновенные события WS-шины: реестр живой */
  liveTick: number
}) {
  const { toast } = useToast()
  const [deals, setDeals] = useState<AtiDealDto[]>([])
  const [me, setMe] = useState<{ id: string; role: 'logist' | 'admin' } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<AtiStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set())
  // грузы с закрытых площадок: только для состояния канала в шапке (сами
  // грузы — внешние заказы «Карты»/«Списка», здесь их карточек нет);
  // «ещё не в заявках» считаем по связке с заявками клиента
  const [boardLoads, setBoardLoads] = useState<AtiBoardLoadDto[]>([])
  // ——— тетрадь контактов для подсказки «Контакт организации» в карточках
  // заявок (директива: контакт — категория за организациями, не статус):
  // грузится один раз на вкладку (модульный кэш делит ответ с картой) ———
  const [orgContacts, setOrgContacts] = useState<OrgContactDTO[]>([])
  useEffect(() => {
    let alive = true
    void fetchOrgContacts().then((list) => { if (alive) setOrgContacts(list) })
    return () => { alive = false }
  }, [])
  const [boardsSync, setBoardsSync] = useState<BoardsSyncDto | null>(null)
  const [boardsInfo, setBoardsInfo] = useState<BoardInfoDto[]>([])
  const [boardsLoading, setBoardsLoading] = useState(false)
  const [boardsError, setBoardsError] = useState<string | null>(null)
  // ——— словари ATI.SU: локальная копия официальных словарей биржи (фильтры
  // работают по ней и без сети); управление синхронизацией — здесь ———
  const [dicts, setDicts] = useState<AtiDictsDto | null>(null)
  const [dictsBusy, setDictsBusy] = useState(false)
  // «Назначить водителя»: диалог подбора состава для заявки в силе
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  // после назначения показываем строку-подводку в ленту «Исполнения рейсов»
  const [assignedHint, setAssignedHint] = useState<string | null>(null)

  // закреплённая точка профиля: к ней карточки считают «до точки N км»
  const basePoint = state.basePoint || 'Абинск (АЭМЗ)'

  const loadStatus = useCallback(async () => {
    setStatusLoading(true)
    try {
      const res = await authFetch('/api/atisu/status')
      setStatus(await res.json())
    } catch {
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [])

  // ——— реестр заявок (с журналом шагов): тихое обновление, новые всплывают тостом ———
  const hasDataRef = useRef(false)
  const knownIdsRef = useRef<Set<string>>(new Set())
  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent
    if (!silent) setLoading(true)
    try {
      const res = await authFetch('/api/atisu/deals')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      const list = (json.deals ?? []) as AtiDealDto[]
      setMe(json.me ?? null)
      // новые заявки: появились без перезагрузки — сообщаем и подсвечиваем
      if (hasDataRef.current) {
        const fresh = list.filter((d) => !knownIdsRef.current.has(d.id) && d.status === 'active')
        if (fresh.length > 0) {
          const ids = new Set(fresh.map((d) => d.id))
          setFlashIds(ids)
          for (const d of fresh.slice(0, 3)) {
            toast({
              title: d.source === 'board' ? 'Заявка с площадки' : 'Новый заказ ATI.SU',
              description: `${d.from} → ${d.to} · ${d.cargo}${d.rate != null ? ` · ${d.rate.toLocaleString('ru-RU')} ₽` : ''}${d.source === 'webhook' ? ' · вебхук' : d.source === 'board' ? ' · взят с площадки' : ''}`,
            })
          }
          window.setTimeout(() => setFlashIds(new Set()), 8000)
        }
      }
      knownIdsRef.current = new Set(list.map((d) => d.id))
      hasDataRef.current = true
      setDeals(list)
      setError(null)
    } catch (e) {
      if (!silent) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [toast])

  // ——— состояние канала площадок (внешние грузы: сколько ждёт на карте) ———
  const loadBoards = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent
    if (!silent) setBoardsLoading(true)
    try {
      const res = await authFetch('/api/atisu/boards')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setBoardLoads((json.loads ?? []) as AtiBoardLoadDto[])
      setBoardsSync((json.sync ?? null) as BoardsSyncDto | null)
      setBoardsInfo((json.boards ?? []) as BoardInfoDto[])
      setBoardsError(null)
    } catch (e) {
      if (!silent) setBoardsError(e instanceof Error ? e.message : String(e))
    } finally {
      if (!silent) setBoardsLoading(false)
    }
  }, [])

  // ——— словари ATI.SU: локальная копия + синхронизация ———
  const loadDicts = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent
    try {
      const res = await authFetch('/api/atisu/dictionaries')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setDicts(json as AtiDictsDto)
    } catch {
      if (!silent) setDicts(null)
    }
  }, [])

  const runDictsSync = useCallback(async () => {
    setDictsBusy(true)
    try {
      const res = await authFetch('/api/atisu/dictionaries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Словари ATI.SU', description: json?.message ?? 'Синхронизировано' })
      await loadDicts({ silent: true })
    } catch (e) {
      toast({ title: 'Синхронизация не удалась', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setDictsBusy(false)
    }
  }, [loadDicts, toast])

  useEffect(() => {
    void load()
    void loadStatus()
    void loadBoards()
    void loadDicts()
    // первичная загрузка выполняется один раз
  }, [load, loadStatus, loadBoards, loadDicts])

  // живой реестр: мгновенные события шины WS (вебхук завёл заявку — она
  // появляется сама) + свой тихий такт каждые 5 с — без обновления страницы
  useLiveTab(() => { void load({ silent: true }); void loadBoards({ silent: true }) }, liveTick, 5000)

  const dealAction = useCallback(async (body: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> => {
    try {
      const res = await authFetch('/api/atisu/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      return { ok: true, message: json.message as string | undefined }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }, [])

  const runDealAction = useCallback(
    async (what: string, body: Record<string, unknown>, okTitle: string) => {
      setBusy(what)
      const r = await dealAction(body)
      setBusy(null)
      toast({ title: r.ok ? okTitle : 'Не получилось', description: r.message })
      if (r.ok) {
        await load({ silent: true })
        onChanged?.()
      }
      return r
    },
    [dealAction, load, onChanged, toast],
  )

  // ——— ВСТРЕЧНОЕ ПРЕДЛОЖЕНИЕ по API биржи (директива «встречка прямо из
  // карточки груза»): предложить грузовладельцу СВОЮ цену — POST
  // /api/atisu/counter-offer → cargo-counter-offers-api ATI.SU. Шаг пишется
  // в журнал заявки (kind='counter'); если ставку примут — придёт
  // приглашение на сделку (следующий этап интеграции) ———
  const runCounterAction = useCallback(
    async (what: string, body: Record<string, unknown>, okTitle: string) => {
      setBusy(what)
      let r: { ok: boolean; message?: string }
      try {
        const res = await authFetch('/api/atisu/counter-offer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
        r = { ok: true, message: json.message as string | undefined }
      } catch (e) {
        r = { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
      setBusy(null)
      toast({ title: r.ok ? okTitle : 'Встречное предложение не ушло', description: r.message, ...(r.ok ? {} : { variant: 'destructive' }) })
      if (r.ok) {
        await load({ silent: true })
        onChanged?.()
      }
      return r
    },
    [load, onChanged, toast],
  )

  // действие по каналу площадок (съём / настройки) — грузы остаются внешними
  const boardsAction = useCallback(async (body: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> => {
    try {
      const res = await authFetch('/api/atisu/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      return { ok: json.ok !== false, message: json.message as string | undefined }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }, [])

  const runBoardsAction = useCallback(
    async (what: string, body: Record<string, unknown>, okTitle: string) => {
      setBusy(what)
      const r = await boardsAction(body)
      setBusy(null)
      toast({ title: r.ok ? okTitle : 'Не получилось', description: r.message })
      await loadBoards({ silent: true })
      return r
    },
    [boardsAction, loadBoards, toast],
  )

  // ——— связка заявок с плечами рейсов: по dealId видно назначение и статус ——
  const plannedByDealId = useMemo(() => {
    const m = new Map<string, { tripId: string; legId: string; driverName: string | null; status: string; legType: string }>()
    for (const trip of state.trips) {
      for (const leg of trip.legs) {
        if (leg.dealId && leg.status !== 'cancelled' && !m.has(leg.dealId)) {
          m.set(leg.dealId, {
            tripId: trip.id,
            legId: leg.id,
            driverName: trip.driver?.fullName ?? null,
            status: leg.status,
            legType: leg.type,
          })
        }
      }
    }
    return m
  }, [state.trips])

  // ——— линейная стадия каждой заявки (пайплайн: new → … → planned/cancelled) ———
  const stepByDeal = useMemo(() => {
    const m = new Map<string, AtiPipelineStep>()
    for (const d of deals) {
      const planned = plannedByDealId.get(d.id)
      m.set(d.id, dealPipelineStep(d, { planned: !!planned, legCompleted: planned?.status === 'completed' }))
    }
    return m
  }, [deals, plannedByDealId])

  // счётчики табов-категорий (по всем заявкам, не по фильтру); «Назначены»
  // включают выполненные, «Все» — общее число
  const counts = useMemo(() => {
    const c = new Map<StageFilter, number>()
    for (const t of STAGE_TABS) c.set(t.value, 0)
    for (const d of deals) {
      const st = stepByDeal.get(d.id) ?? 'agreed'
      c.set(st, (c.get(st) ?? 0) + 1)
      if (st === 'done') c.set('planned', (c.get('planned') ?? 0) + 1)
    }
    c.set('all', deals.length)
    return c
  }, [deals, stepByDeal])

  const active = deals.filter((d) => d.status === 'active')
  const awaitingDriver = active.filter((d) => d.stage === 'full' && !plannedByDealId.get(d.id))
  const noAnswer = active.filter((d) => stepByDeal.get(d.id) === 'noanswer')
  const connected = !!status?.configured && status.live.ok
  const lostLink = !!status?.configured && !status.live.ok

  // внешние грузы площадок, ещё НЕ взятые в заявки (категория «по API»):
  // их место — «Карта»/«Список»; в шапке — только счётчик с переходом
  const claimedLoadIds = useMemo(() => new Set(active.map((d) => d.loadId)), [active])
  const unclaimedCount = useMemo(
    () => boardLoads.filter((l) => !l.removedAt && !claimedLoadIds.has(l.loadId)).length,
    [boardLoads, claimedLoadIds],
  )

  // ——— выборка фильтров ———
  const [stageFilter, setStageFilter] = useState<StageFilter>('all')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [query, setQuery] = useState('')
  const [showHuman, setShowHuman] = useState(true)
  const [showApi, setShowApi] = useState(true)
  // развёрнутая карточка (подробности, журнал, шаги)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const visibleDeals = useMemo(() => {
    const q = query.trim().toLowerCase()
    // линейный порядок пайплайна сверху вниз, отказ — в конец истории
    const RANK: Record<AtiPipelineStep, number> = { new: 0, noanswer: 1, reached: 2, agreed: 3, full: 4, planned: 5, done: 6, cancelled: 7 }
    return deals
      .filter((d) => {
        const step = stepByDeal.get(d.id) ?? 'agreed'
        if (stageFilter !== 'all') {
          if (stageFilter === 'planned' && step !== 'planned' && step !== 'done') return false
          if (stageFilter !== 'planned' && step !== stageFilter) return false
        }
        if (!inDateRange(d.loadDateFrom, dateFilter)) return false
        if (isHumanSource(d.source) ? !showHuman : !showApi) return false
        if (q) {
          const hay = [
            d.from, d.to, d.fromRegion, d.toRegion, d.cargo, d.carrierFirm, d.contactName, d.ownerName,
            d.atiId != null ? `ATI ${d.atiId}` : null, d.loadId,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      .sort((a, b) => {
        const ra = RANK[stepByDeal.get(a.id) ?? 'agreed']
        const rb = RANK[stepByDeal.get(b.id) ?? 'agreed']
        return ra - rb || b.updatedAt.localeCompare(a.updatedAt)
      })
  }, [deals, stepByDeal, stageFilter, dateFilter, query, showHuman, showApi])

  const humanShown = visibleDeals.filter((d) => isHumanSource(d.source)).length
  const apiShown = visibleDeals.length - humanShown

  const candidates = useMemo<Trip[]>(
    () => [...state.trips].filter((t) => t.status === 'active' || t.status === 'draft'),
    [state.trips],
  )

  const hasFilters = stageFilter !== 'all' || dateFilter !== 'all' || query.trim() !== '' || !showHuman || !showApi

  return (
    <div className="space-y-4">
      {/* Состояние каналов + компактное управление площадками */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-2.5 p-3.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Truck className="h-4 w-4 text-slate-400" aria-hidden />
              Заявки ATI.SU — линейный пайплайн
              {connected ? (
                <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />Биржа подключена</Pill>
              ) : lostLink ? (
                <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />Нет связи</Pill>
              ) : (
                <Pill className="bg-slate-100 text-slate-600" title="Токен не задан — заказы приходят демо-каналом">Демо-канал</Pill>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1">
                заявок: <b className="text-slate-900">{active.length}</b>
              </span>
              {awaitingDriver.length > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                  <UserRoundCheck className="h-3.5 w-3.5" aria-hidden />
                  ждут водителя: {awaitingDriver.length}
                </span>
              )}
              {noAnswer.length > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-amber-700" title="Не дозвонились — заявки не теряются: категория пайплайна «Не дозвонились»">
                  <PhoneOff className="h-3.5 w-3.5" aria-hidden />
                  не дозвонились: {noAnswer.length}
                </span>
              )}
              {unclaimedCount > 0 && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-medium text-violet-700 hover:underline"
                  title="Грузы с закрытых площадок — ВНЕШНИЕ заказы: открыть их на «Карте» раздела «ATI.SU»"
                  onClick={() => onOpenExternalBoards?.()}
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  с площадок (на карте): {unclaimedCount}
                </button>
              )}
              <span className="inline-flex items-center gap-1" title={`Закреплённая точка профиля — расчёт «до точки» ведётся к ней (меню аккаунта → Профиль)`}>
                <MapPin className="h-3 w-3" aria-hidden />
                точка: {basePoint}
              </span>
              {fmtDay(status?.token.expiresAt ?? null) && (
                <span className={(status?.token.daysLeft ?? 99) <= 3 ? 'font-semibold text-amber-700' : ''}>
                  токен до {fmtDay(status?.token.expiresAt ?? null)}
                </span>
              )}
            </div>
            <InfoTip>
              Внутренние заявки ATI.SU — линейный пайплайн работы: Взята → Не дозвонились → Связались → Договорились → В силе → Назначен состав. Категория «Не дозвонились» не даёт потерять заявку: видно, кому звонили и когда. В карточке — журнал шагов («до кого дозвонился, с кем связался и на что договорился») и последние заявки той же фирмы. Грузы закрытых площадок (внешние) — на «Карте» и в «Списке»: взять их в заявки можно там. Документы и назначение состава — как прежде: сначала «в силе», потом водитель.
            </InfoTip>
            <div className="ml-auto flex items-center gap-1.5">
              {/* ——— КНОПКИ-ИКОНКИ (директива «с биржи кнопки сделай в виде
                  иконок»): компактные квадратные кнопки с подсказками ——— */}
              <Button
                size="icon" variant="outline"
                className="h-8 w-8"
                onClick={() => { void load(); void loadStatus(); void loadBoards(); void loadDicts() }}
                disabled={loading || boardsLoading}
                aria-label="Обновить: заявки, грузы площадок и состояние биржи"
                title="Перечитать заявки, грузы площадок и состояние биржи"
              >
                {(loading || boardsLoading) ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              </Button>
            </div>
          </div>
          {!connected && (
            <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              <KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden />
              {status?.configured
                ? 'Связь с ATI.SU не отвечает — заказы могли обновиться не полностью. Попробуйте «Обновить» ещё раз.'
                : 'Токен ATI.SU не задан: реальные заказы появятся после подключения биржи (раздел «Функции» → «Токен ATI.SU»). Пока канал можно проверить демо-приёмом в «Токене ATI.SU».'}
            </div>
          )}
          {/* канал площадок: компактная строка — сами грузы остались внешними
              (Карта/Список), здесь только состояние канала и управление съёмом */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-xs text-slate-600">
            <span
              className="inline-flex items-center gap-1 font-medium text-slate-700"
              title="Бесплатный API ATI.SU отдаёт грузы ТОЛЬКО закрытых площадок, где состоит фирма (9 персональных групп грузовладельцев). Общая биржа на сайте ati.su в этот канал не входит — поэтому часть грузов с сайта здесь не видна. Данные — снимок: выдача биржи кэшируется ATI до 15 минут, платформа снимает её по расписанию"
            >
              <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Канал площадок:
            </span>
            {boardsSync ? (
              boardsSync.charged ? (
                <span className="inline-flex items-center gap-1 font-semibold text-red-700" title="ATI списал деньги за канал — съём отключён автоматически; включайте только разобравшись в тарификации">
                  <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />обнаружено списание
                </span>
              ) : boardsSync.enabled ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700" title="Съём работает; баланс проверяется до и после каждого съёма">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />включён · бесплатно
                </span>
              ) : (
                <span className="text-slate-500">выключен</span>
              )
            ) : null}
            <span title={boardsInfo.length > 0 ? boardsInfo.map((b) => `${b.name.trim()} (${b.contentCount})`).join(', ') : 'Закрытые площадки, где состоит фирма'}>
              площадок: <b className="text-slate-900">{boardsInfo.length}</b>
            </span>
            {boardsSync?.lastSyncAt && (
              <span
                title="Время последнего съёма. Расхождение с сайтом ATI.SU: (1) здесь только закрытые площадки — общая биржа в бесплатный API не входит; (2) это снимок на момент съёма — выдача биржи кэшируется ATI до 15 минут; свежее с сайта — кнопка съёма сейчас"
              >
                съём: {fmtDateTime(boardsSync.lastSyncAt)} · грузов {boardsSync.seen}
              </span>
            )}
            {(boardsSync?.balanceRub ?? status?.balance) != null && (
              <span className="font-medium text-emerald-700" title="Баланс ATI.SU на момент последнего съёма — списаний за канал нет">
                баланс: {(boardsSync?.balanceRub ?? status?.balance ?? 0).toLocaleString('ru-RU')} ₽ · списаний нет
              </span>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button
                size="icon"
                variant={boardsSync?.enabled ? 'outline' : 'default'}
                className="h-7 w-7"
                disabled={busy === 'boards-toggle'}
                onClick={() => void runBoardsAction('boards-toggle', { action: 'settings', enabled: !boardsSync?.enabled }, boardsSync?.enabled ? 'Канал площадок выключен' : 'Канал площадок включён')}
                aria-label={boardsSync?.enabled ? 'Выключить канал площадок' : 'Включить канал площадок'}
                title={boardsSync?.enabled ? 'Остановить съём грузов с закрытых площадок' : 'Включить бесплатный съём грузов с закрытых площадок'}
              >
                {busy === 'boards-toggle' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="h-7 w-7"
                disabled={busy === 'boards-sync'}
                onClick={() => void runBoardsAction('boards-sync', { action: 'sync' }, 'Съём площадок выполнен')}
                aria-label="Снять грузы с площадок сейчас"
                title="Снять грузы с закрытых площадок сейчас (бесплатно) — появятся на «Карте» и в «Списке»"
              >
                {busy === 'boards-sync' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              </Button>
              <label className="flex items-center gap-1 text-[11px]" title="Как часто платформа сама снимает грузы площадок (выдача ATI запоминается на 15 минут)">
                съём каждые
                <select
                  className="h-7 rounded-lg border border-slate-300 bg-white px-1.5 text-[11px]"
                  value={boardsSync?.intervalSec ?? 180}
                  onChange={(e) => void runBoardsAction('boards-interval', { action: 'settings', intervalSec: Number(e.target.value) }, 'Интервал съёма площадок обновлён')}
                >
                  {[180, 300, 600, 900, 1800].map((sec) => (
                    <option key={sec} value={sec}>{sec < 600 ? `${sec / 60} мин` : `${Math.round(sec / 60)} мин`}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          {boardsSync?.lastError && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
              {boardsSync.charged ? 'Страховка кошелька: ' : 'Последняя ошибка съёма: '}
              {boardsSync.lastError}
            </div>
          )}
          {boardsError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{boardsError}</div>
          )}
          {/* ——— словари ATI.SU: локальная копия официальных словарей биржи ———
              (бесплатный раздел «Словари»; фильтры работают по копии и без сети) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                <Library className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                Словари ATI.SU:
              </span>
              {dicts?.sync?.lastSyncAt ? (
                <span
                  className="inline-flex items-center gap-1 font-medium text-emerald-700"
                  title="Локальная копия официальных словарей: кузова, способы загрузки, наименования грузов, упаковка, формы оплаты, автопарк, фирмы, претензии…"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
                  скопировано {dicts.sync.dictsOk} из {dicts.registry.length} · {dicts.sync.totalItems.toLocaleString('ru-RU')} эл.
                </span>
              ) : (
                <span className="text-slate-500">копии ещё нет — синхронизируйте</span>
              )}
              {dicts?.sync?.lastSyncAt && <span>съём: {fmtDateTime(dicts.sync.lastSyncAt)}</span>}
              <div className="ml-auto flex items-center gap-1.5">
                <Button
                  size="icon"
                  variant="outline"
                  className="h-7 w-7"
                  disabled={dictsBusy}
                  onClick={() => void runDictsSync()}
                  aria-label="Синхронизировать словари ATI.SU"
                  title="Скопировать все официальные словари ATI.SU в платформу (бесплатно): фильтры биржи будут работать и без сети"
                >
                  {dictsBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                </Button>
              </div>
            </div>
            {dicts?.sync?.lastError && (
              <div className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] leading-relaxed text-amber-800">
                Ошибки словарей: {dicts.sync.lastError}
              </div>
            )}
            {dicts && (
              <details className="group mt-1.5">
                <summary className="cursor-pointer select-none text-[11px] text-slate-500 hover:text-slate-700">
                  32 официальных словаря · группы: Грузы, Машины, Автопарк, Фирмы, Документы, АТИ-Доки, Претензии
                </summary>
                <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                  {Object.entries(
                    dicts.registry.reduce<Record<string, typeof dicts.registry>>((acc, d) => {
                      ;(acc[d.group] ??= []).push(d)
                      return acc
                    }, {}),
                  ).map(([group, list]) => (
                    <div key={group} className="rounded border border-slate-200 bg-white px-2 py-1.5">
                      <div className="mb-1 text-[11px] font-semibold text-slate-600">{group}</div>
                      <ul className="space-y-0.5">
                        {list.map((d) => (
                          <li key={d.name} className="flex items-baseline justify-between gap-2 text-[11px] leading-snug">
                            <span className="text-slate-600" title={`${d.name}${d.note ? ` — ${d.note}` : ''}`}>
                              {d.used && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 align-middle" aria-hidden />}
                              {d.title}
                            </span>
                            <b className={d.count > 0 ? 'text-slate-700' : 'text-slate-300'}>{d.count}</b>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <div className="mt-1 text-[10px] leading-relaxed text-slate-400">
                  Зелёная точка — словарь используется фильтрами биржи прямо сейчас. Число — элементов в локальной копии.
                </div>
              </details>
            )}
          </div>
          <div className="text-[11px] leading-relaxed text-slate-400">
            Каналы приёма: встречное предложение (вебхук — мгновенно, съём заказов — каждые 5 с), грузы с закрытых площадок (бесплатный съём — на «Карте»), ручное согласование. Карточки и стадии обновляются сами — без обновления страницы.
          </div>
        </CardContent>
      </Card>

      {/* ——— чипы «Требует внимания»: фильтруют пайплайн, не переключают раздел ——— */}
      {(awaitingDriver.length > 0 || noAnswer.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5" role="status" aria-label="Требует внимания">
          <span className="mr-1 text-xs font-medium text-amber-700">Требует внимания:</span>
          {noAnswer.length > 0 && (
            <AttentionChip
              dot="bg-amber-500" icon={PhoneOff} shape="circle"
              label="не дозвонились"
              count={noAnswer.length}
              title="Заявки, по которым звонок не прошёл — НЕ теряются: показать категорию «Не дозвонились»"
              onClick={() => setStageFilter('noanswer')}
            />
          )}
          {awaitingDriver.length > 0 && (
            <AttentionChip
              dot="bg-emerald-500" icon={UserRoundCheck} shape="circle"
              label="ждут водителя"
              count={awaitingDriver.length}
              title="Заявки в силе без состава — показать стадию «В силе»"
              onClick={() => setStageFilter('full')}
            />
          )}
        </div>
      )}

      {assignedHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm text-emerald-900">
          <span>{assignedHint}</span>
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => onOpenPlanning?.()} aria-label="Открыть раздел «Исполнение рейсов»" title="Открыть раздел «Исполнение рейсов» — там стадии рейсов парка и составы">
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {/* ——— табы-категории линейного пайплайна ——— */}
      <Tabs value={stageFilter} onValueChange={(v) => setStageFilter(v as StageFilter)}>
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          {STAGE_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="gap-1.5 data-[state=active]:bg-white" title={t.hint}>
              {t.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${t.dot}`} aria-hidden />}
              {t.label}
              <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{counts.get(t.value) ?? 0}</Badge>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* ——— фильтры: поиск + дата + источники ——— */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Город, груз, грузовладелец, ATI №…"
                className="h-9 w-[280px] pl-8 text-xs"
                aria-label="Поиск по заявкам"
              />
            </div>
            <Select value={dateFilter} onValueChange={(v) => setDateFilter(v as DateFilter)}>
              <SelectTrigger className="h-9 w-[190px]" aria-label="Фильтр по дате погрузки">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATE_FILTERS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="h-6 w-px bg-slate-200" aria-hidden />
            {/* фильтр-источники: заявки «от людей» и «по API» (с площадок) */}
            <Button
              variant="ghost" size="sm"
              className={`h-8 gap-1.5 px-2 ${showHuman ? '' : 'opacity-40'}`}
              onClick={() => setShowHuman((v) => !v)}
              aria-pressed={showHuman}
              title={`${showHuman ? 'Скрыть' : 'Показать'}: заказы от людей (встречное/вручную) · ${deals.filter((d) => isHumanSource(d.source)).length} шт.`}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500" aria-hidden />
              от людей
            </Button>
            <Button
              variant="ghost" size="sm"
              className={`h-8 gap-1.5 px-2 ${showApi ? '' : 'opacity-40'}`}
              onClick={() => setShowApi((v) => !v)}
              aria-pressed={showApi}
              title={`${showApi ? 'Скрыть' : 'Показать'}: по API (заявки «с площадки») · ${deals.filter((d) => !isHumanSource(d.source)).length} шт.`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_API }} aria-hidden />
              по API
            </Button>
            {hasFilters && (
              <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => { setStageFilter('all'); setDateFilter('all'); setQuery(''); setShowHuman(true); setShowApi(true) }} aria-label="Сбросить все фильтры" title="Сбросить все фильтры: стадия, дата, поиск и источники">
                <RotateCcw className="h-4 w-4" aria-hidden />
              </Button>
            )}
            <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">
              <span>
                от людей: <b className="text-slate-700">{humanShown}</b> · по API: <b className="text-slate-700">{apiShown}</b>
              </span>
              <span>
                Показано: <b className="text-slate-700">{visibleDeals.length}</b> из {deals.length}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ——— карточки заявок: линейный пайплайн, журнал, история фирмы ——— */}
      <div className="grid gap-1.5">
        {visibleDeals.map((d) => (
          <DealCard
            key={d.id}
            d={d}
            deals={deals}
            step={stepByDeal.get(d.id) ?? 'agreed'}
            planned={plannedByDealId.get(d.id) ?? null}
            me={me}
            busy={busy}
            flash={flashIds.has(d.id)}
            expanded={selectedId === d.id}
            basePoint={basePoint}
            orgContacts={orgContacts}
            onToggle={() => setSelectedId(selectedId === d.id ? null : d.id)}
            runDealAction={runDealAction}
            runCounterAction={runCounterAction}
            onOpenTrip={onOpenTrip}
            planCandidates={candidates.length}
            onPlan={() => setPlanDeal(d)}
            onConduct={() => { onChanged?.(); void load({ silent: true }) }}
          />
        ))}
        {visibleDeals.length === 0 && !loading && !error && (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-8 text-center text-xs text-slate-400">
            Пусто: по фильтрам ничего нет.
            {hasFilters
              ? ' Сбросьте фильтры — «Сбросить» в фильтрах выше.'
              : ' Заказы приходят каналами: встречное предложение (вебхук/съём), грузы площадок — взять на «Карте», либо согласуйте груз вручную в витрине.'}
          </div>
        )}
        {loading && visibleDeals.length === 0 && (
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-8 text-center text-xs text-slate-400">Загружаем заявки и стадии пайплайна…</div>
        )}
      </div>

      {/* Назначение водителя: общий диалог подбора состава */}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(open) => { if (!open) setPlanDeal(null) }}
        onDone={(tripId) => {
          setPlanDeal(null)
          onChanged?.()
          void load({ silent: true })
          if (tripId) {
            const d = planDeal
            setAssignedHint(
              `Назначено: ${d?.from} → ${d?.to}${d ? ` · ${d.cargo}` : ''}. Водитель получил уведомление — плечо видно в ленте «Исполнения рейсов».`,
            )
          }
        }}
      />
    </div>
  )
}

// ——— карточка заявки: пайплайн, журнал шагов, «ранее с фирмой», шаги работы ———
function DealCard({ d, deals, step, planned, me, busy, flash, expanded, basePoint, onToggle, runDealAction, runCounterAction, onOpenTrip, planCandidates, onPlan, orgContacts, onConduct }: {
  d: AtiDealDto
  /** все видимые заявки — для блока «ранее с фирмой» (последние 3) */
  deals: AtiDealDto[]
  step: AtiPipelineStep
  planned: { tripId: string; legId: string; driverName: string | null; status: string; legType: string } | null
  me: { id: string; role: 'logist' | 'admin' } | null
  busy: string | null
  flash: boolean
  expanded: boolean
  basePoint: string
  onToggle: () => void
  runDealAction: (what: string, body: Record<string, unknown>, okTitle: string) => Promise<{ ok: boolean; message?: string }>
  /** встречное предложение по API биржи (cargo-counter-offers): своя цена
   *  грузовладельцу — шаг в журнал заявки */
  runCounterAction: (what: string, body: Record<string, unknown>, okTitle: string) => Promise<{ ok: boolean; message?: string }>
  onOpenTrip?: (tripId: string) => void
  planCandidates: number
  onPlan: () => void
  /** тетрадь контактов — подсказка «Контакт организации» (категория за
   *  организациями по ИНН/КПП, не статус карты) */
  orgContacts: OrgContactDTO[]
  /** перечитать всё после «Провести поездку» (плечо переведено логистом) */
  onConduct: () => void
}) {
  // локальные поля шагов работы: кому звонили, условия, причина отказа
  const [callTo, setCallTo] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [cancelWhy, setCancelWhy] = useState('')
  // ——— встречное предложение (карточка-форма): ставка/НДС/предоплата/примечание ———
  const [counterOpen, setCounterOpen] = useState(false)
  const [counterPrice, setCounterPrice] = useState('')
  const [counterNds, setCounterNds] = useState(true)
  const [counterPrepay, setCounterPrepay] = useState('')
  const [counterNote, setCounterNote] = useState('')
  const toggleCounterForm = () => {
    if (counterOpen) { setCounterOpen(false); return }
    setCounterPrice(d.rate != null ? String(Math.round(d.rate)) : '')
    setCounterNds((d.ndsPct ?? 22) > 0)
    setCounterPrepay('')
    setCounterNote('')
    setCounterOpen(true)
  }

  const meta = PIPELINE_META[step]
  const toBase = kmBetween(d.to, basePoint)
  const mineOrFree = !d.ownerId || d.ownerId === me?.id
  const canClaim = me?.role === 'logist' && !d.ownerId && d.status === 'active'
  const isDone = step === 'done'

  // ——— «ранее с фирмой»: последние 3 заказа организации (директива:
  // сопоставление по организации — нормализованное имя; статусы — ВСЕ:
  // завершённые и не завершённые, включая отказы) ———
  const firmAll = useMemo(
    () => deals.filter((dd) => orgKey(dd.carrierFirm) === orgKey(d.carrierFirm) && dd.id !== d.id),
    [deals, d],
  )
  const firmRecent = useMemo(
    () => firmAll.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3),
    [firmAll],
  )
  // стадия шагов звонков доступна до «в силе» (full) — дальше работа формальная
  const callsEnabled = d.status === 'active' && mineOrFree && step !== 'full' && step !== 'planned' && step !== 'done'

  const contactVal = callTo || ''

  return (
    <div
      className={`rounded-lg border bg-white p-2.5 transition-shadow ${expanded ? 'border-slate-300 shadow-md' : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'} ${flash ? 'animate-in fade-in' : ''}`}
    >
      <button type="button" className="w-full text-left" onClick={onToggle} aria-expanded={expanded}
        title={expanded ? 'Свернуть карточку' : 'Развернуть: стадии, журнал работы и шаги по заявке'}>
        {/* строка 1: стадия пайплайна, номер, маршрут */}
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot} ${d.status === 'cancelled' ? 'opacity-60' : ''}`} aria-hidden title={`Стадия пайплайна: ${meta.label}`} />
          <span className="font-mono text-xs font-bold text-slate-900">{d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)}</span>
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800" title={`${d.from} → ${d.to} · ${d.carrierFirm}`}>
            {d.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {d.to}
          </span>
          <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold text-slate-600" title={`Стадия пайплайна: ${meta.label} — ${meta.hint}`}>
            {meta.label}
          </span>
        </div>
        {/* строка 2: груз, деньги, «до точки», кто ведёт, источник */}
        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
          <span className="max-w-full truncate">{d.cargo}</span>
          {d.weightT != null && <span>{d.weightT} т</span>}
          {d.rate != null && <span className="font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽</span>}
          {toBase != null && <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: {toBase} км</span>}
          {d.ownerName && <span title="Логист, который ведёт заявку">ведёт: {d.ownerName}</span>}
          <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${sourceBadgeClass(d.source)}`} title={d.source === 'board' ? 'Заявка началась с груза на закрытой площадке (по API)' : 'Заказ от людей: встречное/вручную'}>
            {isHumanSource(d.source) ? 'от людей' : 'по API'}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="mt-2 space-y-2.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
          {/* ——— МИНИ-КАРТА РЕЙСА (директива «при открытии карточки высвечивается
              рейс с карты — только именно этот — в небольшом маленьком
              размере»): дуга от погрузки «П» к выгрузке «В» этой заявки —
              как на большой карте раздела, только компактно и без других
              слоёв; цвет — категория на карте (взятая с площадки — изумруд) ——— */}
          <div className="overflow-hidden rounded-lg border border-slate-100" title="Рейс этой заявки на маленькой карте: погрузка «П» → выгрузка «В», дуга со стрелкой — как на большой карте «Распределения и поиска обратных рейсов»">
            <SuRouteMiniMap from={d.from} to={d.to} color={d.source === 'board' && d.status === 'active' ? C_TAKEN : C_ATI} height={110} toTitle={`выгрузка: ${d.to}`} />
          </div>

          {/* степпер линейного пайплайна: где заявка сейчас */}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
            {PIPELINE_ORDER.map((s, i) => (
              <span key={s} className="inline-flex items-center gap-1">
                {i > 0 && <span className="text-slate-300" aria-hidden>→</span>}
                <span
                  className={`rounded-full px-1.5 py-px text-[10px] font-bold ${step === s ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'}`}
                  title={PIPELINE_META[s].hint}
                >
                  {PIPELINE_META[s].label}
                </span>
              </span>
            ))}
            {isDone && (
              <span className="rounded-full bg-teal-600 px-1.5 py-px text-[10px] font-bold text-white" title={PIPELINE_META.done.hint}>
                {PIPELINE_META.done.label}
              </span>
            )}
            {step === 'cancelled' && (
              <span className="rounded-full bg-red-500 px-1.5 py-px text-[10px] font-bold text-white" title={PIPELINE_META.cancelled.hint}>
                {PIPELINE_META.cancelled.label}
              </span>
            )}
          </div>

          {/* контакт грузовладельца: с кем говорим */}
          {(d.contactName || d.contactPhone) && (
            <div className="flex flex-wrap items-baseline gap-x-1.5" title="Контакт по заявке (из данных биржи/шага звонка)">
              <span className="text-slate-500">контакт:</span>
              <span className="font-medium text-slate-800">{d.contactName ?? '—'}</span>
              {d.contactPhone && (
                <a
                  className="font-mono text-sky-700 hover:underline"
                  href={`tel:${d.contactPhone.replace(/[^\d+]/g, '')}`}
                  title="Позвонить — набор пойдёт с устройства логиста"
                >
                  {d.contactPhone}
                </a>
              )}
            </div>
          )}

          {/* условия договорённости (снимок) */}
          {d.comment && (
            <div className="rounded-md bg-slate-50 px-2 py-1 text-[11px] leading-snug text-slate-600" title={d.comment}>
              <span className="font-semibold text-slate-500">условия: </span>{d.comment}
            </div>
          )}

          {/* формальный статус согласования + рейс */}
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${d.stage === 'full' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {d.stage === 'full' ? 'документы обменяны — в силе' : 'предварительное согласование'}
            </span>
            {planned && (
              <span className="inline-flex items-center gap-1 text-slate-600">
                <Truck className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                рейс: {planned.driverName ?? '—'} · {planned.legType === 'return' ? 'обратное плечо' : 'плечо'} {planned.status === 'completed' ? 'выполнено' : 'в работе'}
              </span>
            )}
            {/* назначенное плечо в пути — «Провести поездку»: пока приложения
                водителя нет, логист проводит этапы сам, заказ не стопорится */}
            {planned && planned.status !== 'completed' && (
              <ConductTripButton legId={planned.legId} status={planned.status} onChanged={onConduct} className="h-6 text-[11px]" />
            )}
            {d.status === 'cancelled' && d.cancelReason && (
              <span className="text-[10px] text-slate-500" title={d.cancelReason}>причина: {d.cancelReason}</span>
            )}
          </div>

          {/* ЖУРНАЛ работы: «до кого дозвонился, с кем связался и на что
              договорился» — лента шагов, свежие сверху */}
          {d.events && d.events.length > 0 && (
            <div className="rounded-md border border-slate-100 bg-slate-50/40 px-2 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Журнал работы · {d.events.length}</div>
              <div className="mt-1 space-y-0.5">
                {d.events.slice(0, 6).map((e) => (
                  <div key={e.id} className="flex gap-1.5 leading-snug">
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">{fmtDateTime(e.createdAt)}</span>
                    <span className="text-[11px] text-slate-600">
                      {e.userName && <b className="text-slate-700">{e.userName} · </b>}
                      {eventText(e)}
                    </span>
                  </div>
                ))}
                {d.events.length > 6 && (
                  <div className="text-[10px] text-slate-400">и ещё {d.events.length - 6} шаг{plural(d.events.length - 6, ['', 'а', 'ов'])} в истории</div>
                )}
              </div>
            </div>
          )}

          {/* «ранее с фирмой»: последние 3 заявки этого грузовладельца */}
          {firmRecent.length > 0 && (
            <div className="rounded-md border border-slate-100 bg-slate-50/40 px-2 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500" title="Директива: в карточке заявки показывать последние 3 заявки, если ранее работали с компанией">
                Ранее с фирмой «{d.carrierFirm}» · {firmAll.length} {plural(firmAll.length, ['заявка', 'заявки', 'заявок'])}
              </div>
              <div className="mt-1 space-y-1">
                {firmRecent.map((dd) => {
                  const st = dealPipelineStep(dd)
                  const stMeta = PIPELINE_META[st]
                  const isCancel = dd.status === 'cancelled'
                  return (
                    <div key={dd.id} className="rounded-md border border-slate-100 bg-white px-1.5 py-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-slate-800">{dd.atiId != null ? `ATI ${dd.atiId}` : dd.loadId.slice(0, 8)}</span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${isCancel ? 'bg-slate-100 text-slate-500' : st === 'done' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}
                          title={`Статус заказа: ${stMeta.label} — ${stMeta.hint}`}
                        >
                          {isCancel ? 'отказ' : stMeta.label.toLowerCase()}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-slate-600" title={`${dd.from} → ${dd.to} · ${dd.cargo}`}>
                          {dd.from} → {dd.to}
                        </span>
                        {dd.rate != null && <span className="shrink-0 font-mono text-[10px] text-slate-500">{dd.rate.toLocaleString('ru-RU')} ₽</span>}
                        <span className="shrink-0 font-mono text-[10px] text-slate-400" title="Окно погрузки">{fmtDay(dd.loadDateFrom) ?? '—'}</span>
                      </div>
                    </div>
                  )
                })}
                {firmAll.length > 3 && (
                  <div className="text-[10px] text-slate-400">и ещё {firmAll.length - 3} — вся история на «Карте» и в «Функциях → История заказов»</div>
                )}
              </div>
            </div>
          )}

          {/* «КОНТАКТ ОРГАНИЗАЦИИ» — служебная подсказка логисту (категория за
              организациями по ИНН/КПП, не статус): с кем ранее работали,
              внутренний рейтинг и отзывы, 3 последние заказа — завершённые
              и нет. Раздел «Контакты» — рядом с «Биржей» */}
          <OrgContactHint firmName={d.carrierFirm} contacts={orgContacts} />

          {/* ——— шаги работы: дозвоны → договорились ——— */}
          {callsEnabled && (
            <div className="rounded-md border border-amber-100 bg-amber-50/40 px-2 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700" title="Каждый шаг пишется в журнал заявки: видно, кому звонили и что вышло">
                Шаги работы
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {/* ——— КНОПКИ-ИКОНКИ (директива «с биржи кнопки сделай в виде
                    иконок»): шаги звонков — компактные иконки с подсказкой ——— */}
                <Input
                  value={contactVal}
                  onChange={(e) => setCallTo(e.target.value)}
                  placeholder={d.contactName ?? 'кому звонили (контакт)'}
                  className="h-7 w-[190px] text-[11px]"
                  aria-label="Кому звонили — контакт"
                />
                <Button
                  size="icon" variant="outline" className="h-7 w-7 text-amber-600 hover:bg-amber-50"
                  disabled={busy === `call-${d.id}`}
                  onClick={() => void runDealAction(`call-${d.id}`, {
                    action: 'call', dealId: d.id, result: 'noanswer',
                    ...(contactVal.trim() ? { contactName: contactVal.trim() } : {}),
                  }, 'Записано: не дозвонились — заявка не теряется')}
                  aria-label="Не дозвонился — записать шаг в журнал"
                  title="Не дозвонился — заявка уйдёт в категорию «Не дозвонились» (в журнале — кому звонили)"
                >
                  {busy === `call-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneOff className="h-3.5 w-3.5" aria-hidden />}
                </Button>
                <Button
                  size="icon" variant="outline" className="h-7 w-7 text-cyan-600 hover:bg-cyan-50"
                  disabled={busy === `call-${d.id}`}
                  onClick={() => void runDealAction(`call-${d.id}`, {
                    action: 'call', dealId: d.id, result: 'reached',
                    ...(contactVal.trim() ? { contactName: contactVal.trim() } : {}),
                  }, 'Записано: связались')}
                  aria-label="Дозвонился — стадия «Связались»"
                  title="Дозвонился — стадия «Связались», в журнале останется контакт"
                >
                  <PhoneCall className="h-3.5 w-3.5" aria-hidden />
                </Button>
                <Button
                  size="icon" variant="outline" className="h-7 w-7 text-emerald-600 hover:bg-emerald-50"
                  disabled={busy === `call-${d.id}`}
                  onClick={() => void runDealAction(`call-${d.id}`, {
                    action: 'call', dealId: d.id, result: 'agreed',
                    ...(contactVal.trim() ? { contactName: contactVal.trim() } : {}),
                  }, 'Записано: договорились (предварительное согласование)')}
                  aria-label="Договорились — стадия «Договорились»"
                  title="Договорились — стадия «Договорились» (= предварительное согласование), дальше — документы"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            </div>
          )}

          {/* ——— ВСТРЕЧНОЕ ПРЕДЛОЖЕНИЕ (директива «встречка прямо из
              карточки груза»): своя цена грузовладельцу по API биржи —
              шаг переговоров в журнале заявки; заявку без груза биржи
              (создана вручную) встречкой не отправить ——— */}
          {callsEnabled && !!d.loadId && (
            <div className="rounded-md border border-violet-100 bg-violet-50/40 px-2 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-violet-700" title="Встречное предложение уходит на ATI.SU от контакта фирмы-токена; если грузовладельца устроит ставка — придёт приглашение на сделку">
                Встречное предложение · по API биржи
              </div>
              {!counterOpen ? (
                <Button
                  size="icon" variant="outline" className="mt-1 h-7 w-7 text-violet-600 hover:bg-violet-50"
                  onClick={toggleCounterForm}
                  aria-label="Предложить свою цену — встречное предложение по API"
                  title="Предложить грузовладельцу свою цену (POST cargo-counter-offers): ставка, НДС, предоплата, примечание"
                >
                  <HandCoins className="h-3.5 w-3.5" aria-hidden />
                </Button>
              ) : (
                <div className="mt-1 space-y-1.5">
                  <div className="grid grid-cols-[max-content_1fr] items-center gap-x-2 gap-y-1 text-[11px]">
                    <span className="text-slate-500">ставка, ₽</span>
                    <Input
                      value={counterPrice}
                      onChange={(e) => setCounterPrice(e.target.value)}
                      inputMode="decimal"
                      placeholder={d.rate != null ? String(Math.round(d.rate)) : 'например 95000'}
                      className="h-7 text-[11px]"
                      aria-label="Ставка встречного предложения"
                    />
                    <span className="text-slate-500">оплата</span>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => setCounterNds(true)}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${counterNds ? 'bg-violet-600 text-white' : 'border border-slate-300 bg-white text-slate-600'}`}
                        title="Безналичная ставка с НДС (22%)"
                      >б/нал · с НДС 22%</button>
                      <button type="button" onClick={() => setCounterNds(false)}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${!counterNds ? 'bg-violet-600 text-white' : 'border border-slate-300 bg-white text-slate-600'}`}
                        title="Безналичная ставка без НДС"
                      >б/нал · без НДС</button>
                    </div>
                    <span className="text-slate-500" title="Процент предоплаты (0–100), необязательно">предоплата, %</span>
                    <Input
                      value={counterPrepay}
                      onChange={(e) => setCounterPrepay(e.target.value)}
                      inputMode="numeric"
                      placeholder="0"
                      className="h-7 text-[11px]"
                      aria-label="Процент предоплаты"
                    />
                    <span className="text-slate-500" title="Дата загрузки — окно погрузки груза">загрузка</span>
                    <span className="font-mono text-slate-800">
                      {d.loadDateFrom ? fmtDay(d.loadDateFrom) : '—'}{d.loadDateTo ? ` – ${fmtDay(d.loadDateTo)}` : ''}
                    </span>
                    <span className="text-slate-500">примечание</span>
                    <Input
                      value={counterNote}
                      onChange={(e) => setCounterNote(e.target.value)}
                      maxLength={512}
                      placeholder="необязательно · до 512 символов"
                      className="h-7 text-[11px]"
                      aria-label="Примечание к встречному предложению"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="icon" className="h-7 w-7"
                      disabled={busy === `counter-${d.id}`}
                      onClick={() => {
                        const price = Number(counterPrice.replace(/\s/g, '').replace(',', '.'))
                        // пустая/нулевая ставка — сервер ответит понятной ошибкой (VALIDATION)
                        void runCounterAction(`counter-${d.id}`, {
                          dealId: d.id,
                          ...(Number.isFinite(price) && price > 0 ? { price } : {}),
                          nds: counterNds,
                          ndsPercent: (d.ndsPct ?? 22) || 22,
                          ...(counterPrepay.trim() && Number.isFinite(Number(counterPrepay)) ? { prepayPercent: Number(counterPrepay) } : {}),
                          ...(d.loadDateFrom ? { loadingDate: String(d.loadDateFrom).slice(0, 10) } : {}),
                          ...(counterNote.trim() ? { note: counterNote.trim().slice(0, 512) } : {}),
                        }, 'Встречное предложение отправлено').then((r) => { if (r.ok) setCounterOpen(false) })
                      }}
                      aria-label="Отправить встречное предложение на ATI.SU"
                      title="Отправить на ATI.SU (POST cargo-counter-offers) — от контакта фирмы-токена"
                    >
                      {busy === `counter-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" aria-hidden />}
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-slate-700" disabled={busy === `counter-${d.id}`} onClick={() => setCounterOpen(false)} aria-label="Отменить встречное предложение" title="Свернуть форму — встречное предложение не отправится">
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ——— формальные действия: документы / состав / владение / отмена ——— */}
          <div className="flex flex-wrap gap-1.5">
            {canClaim && (
              <Button
                size="icon" variant="outline" className="h-7 w-7 text-violet-600 hover:bg-violet-50"
                disabled={busy === `claim-${d.id}`}
                onClick={() => void runDealAction(`claim-${d.id}`, { action: 'claim', dealId: d.id }, 'Заявка закреплена за вами')}
                aria-label="Взять заявку себе"
                title="Взять заявку себе — чужим логистам она станет невидима (изоляция профилей)"
              >
                {busy === `claim-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            )}
            {d.status === 'active' && d.stage === 'preliminary' && mineOrFree && (
              <Button
                size="icon" variant="outline" className="h-7 w-7 text-emerald-600 hover:bg-emerald-50"
                disabled={busy === `docs-${d.id}`}
                onClick={() => void runDealAction(`docs-${d.id}`, { action: 'docs', dealId: d.id }, 'Заявка вступила в силу')}
                aria-label="Документы — заявка вступает в силу"
                title="Документы с грузовладельцем обменяны — заявка вступает в силу"
              >
                {busy === `docs-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSignature className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            )}
            {d.status === 'active' && d.stage === 'full' && !planned && mineOrFree && (
              <Button size="icon" className="h-7 w-7" disabled={planCandidates === 0} onClick={onPlan}
                aria-label="Назначить водителя с составом"
                title="Назначить водителя с составом — груз станет плечом рейса">
                <UserRoundCheck className="h-3.5 w-3.5" aria-hidden />
              </Button>
            )}
            {planned && (
              <Button size="icon" variant="outline" className="h-7 w-7 text-slate-600 hover:bg-slate-50" onClick={() => onOpenTrip?.(planned.tripId)} aria-label="Карточка рейса заявки" title="Карточка рейса — исполнение назначенного плеча">
                <Truck className="h-3.5 w-3.5" aria-hidden />
              </Button>
            )}
            {d.status === 'cancelled' && (
              <Button
                size="icon" variant="outline" className="h-7 w-7 text-sky-600 hover:bg-sky-50"
                disabled={busy === `restore-${d.id}`}
                onClick={() => void runDealAction(`restore-${d.id}`, { action: 'restore', dealId: d.id }, 'Заявка возвращена в работу')}
                aria-label="Вернуть отменённую заявку в работу"
                title="Вернуть отменённую заявку в работу — стадия «Договорились» (предварительное согласование)"
              >
                {busy === `restore-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            )}
          </div>

          {/* условия договорённости — заметка в журнал */}
          {d.status === 'active' && mineOrFree && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={d.comment ? `уточнить: ${d.comment.slice(0, 40)}…` : 'на что договорились: ставка, время, нюансы'}
                className="h-7 min-w-52 flex-1 text-[11px]"
                aria-label="Условия договорённости"
              />
              <Button
                size="icon" variant="outline" className="h-7 w-7 text-slate-600 hover:bg-slate-50"
                disabled={!noteDraft.trim() || busy === `note-${d.id}`}
                onClick={() => {
                  void runDealAction(`note-${d.id}`, { action: 'note', dealId: d.id, comment: noteDraft.trim() }, 'Условия записаны')
                  setNoteDraft('')
                }}
                aria-label="Записать условия договорённости"
                title="Записать условия договорённости — обновит снимок и добавит шаг в журнал"
              >
                {busy === `note-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PenLine className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            </div>
          )}

          {/* отказ — с причиной, чтобы история была честной */}
          {d.status === 'active' && mineOrFree && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                value={cancelWhy}
                onChange={(e) => setCancelWhy(e.target.value)}
                placeholder="причина отказа (необязательно)"
                className="h-7 min-w-52 flex-1 text-[11px]"
                aria-label="Причина отказа"
              />
              <Button
                size="icon" variant="ghost"
                className="h-7 w-7 text-slate-400 hover:text-red-600 hover:bg-red-50"
                disabled={busy === `cancel-${d.id}`}
                onClick={() => void runDealAction(`cancel-${d.id}`, {
                  action: 'cancel', dealId: d.id,
                  ...(cancelWhy.trim() ? { reason: cancelWhy.trim() } : {}),
                }, 'Заявка отменена')}
                aria-label="Отказ — отменить заявку"
                title="Отказ: заявка уйдёт в «Отказ» (назначенное плечо снимается каскадом)"
              >
                {busy === `cancel-${d.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
