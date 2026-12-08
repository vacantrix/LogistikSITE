'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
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
  type AtiBoardLoadDto, type AtiDealDto, type BoardsSyncDto, type BoardInfoDto, type StateResponse, type Trip,
} from '@/lib/kontur/client-types'
import { useToast } from '@/hooks/use-toast'
import { resolveGeoPoint } from '@/lib/geo-point'
import { pinSize } from '@/lib/pin-scale'
import { RF_BOUNDS, RF_MIN_ZOOM, inRf } from '@/lib/rf-bounds'
import type { ZoneMarker } from '@/components/platform/zone-map-view'
import {
  ArrowRight, ExternalLink, FileSignature, KeyRound, Loader2, MapPin, RefreshCw, Search, Truck, UserRoundCheck, Users,
} from 'lucide-react'
import { authFetch } from '@/lib/kontur/session-token'
import { apiFetch as fetch } from '@/lib/kontur/base-path'
import { openAtiBackhaulSearch } from '@/lib/kontur/atisu/ati-link'

// Карта Leaflet работает только в браузере — без SSR (как «Карта заказов»)
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

// ---------------------------------------------------------------------------
// Раздел «ATI.SU» — единая рабочая карта грузов и заявок биржи.
//
// Устроен по принципам раздела «АЭМЗ поток»: слева карточки, справа карта на
// весь экран, сверху чипы «Требует внимания» и фильтры (табы-статусы, поиск,
// дата, роли-источники) — фильтры делят один набор: карточки и карта меняются
// вместе. Карта — ТОЛЬКО ТОЧКИ (дуг и стрелок нет): клик по карточке — её
// точки мигают синим (погрузка) и бирюзовым (выгрузка). Подгонка вида — один
// раз (fitOnce): фильтры не сбрасывают панораму; на далёких зумах соседи
// кластеризуются.
//
// ДВА ИСТОЧНИКА — ДВА ЦВЕТА: заказы «от людей» (грузовладелец принял наше
// встречное предложение — вебхук мгновенно + съём каждые 5 с; вручную) —
// синие; «по API» (грузы закрытых площадок, где состоит фирма — бесплатный
// съём каналом) — фиолетовые. В одном городе половинки кружка НЕ смешиваются:
// кружок делится пополам, на каждой половинке — своё число. Кластеры далёких
// зумов суммируют половинки по цветам и тоже делятся пополам.
//
// Карта ограничена рамкой России (maxBounds + minZoom): «за пределы РФ мы не
// катаемся»; точки вне рамки не рисуются — честный счётчик «вне рамки».
//
// Канал площадок (вкл/выкл, «Снять сейчас», интервал) — компактная строка в
// шапке: списаний нет, страховка кошелька — баланс до/после каждого съёма,
// при списании канал отключается сам.
// ---------------------------------------------------------------------------

type AtiStatus = {
  configured: boolean
  token: { configured?: boolean; source?: string | null; masked?: string | null; expiresAt: string | null; daysLeft: number | null }
  balance: number | null
  live: { ok: boolean; error: string | null }
}

const STAGE_META: Record<string, { dot: string; label: string }> = {
  preliminary: { dot: 'bg-amber-500', label: 'Предварительное' },
  full: { dot: 'bg-emerald-500', label: 'В силе' },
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
function isHumanSource(source?: string | null): boolean {
  return source !== 'board'
}

// ——— два источника — два цвета (доктрина палитры: sky — «потенциал плеча»,
// violet — семья ATI.SU; назначенное — зелёная работа) ———
const C_HUMAN = '#0ea5e9' // заказы от людей (встречное/вручную) — sky
const C_API = '#8b5cf6' // по API (с площадки) — violet
const C_PLAN = '#059669' // назначен состав — зелёная точка/чип «назначен»
const C_LOAD = '#2563eb' // мигающая точка выбранной карточки: погрузка — синяя
const C_UNLOAD = '#0d9488' // выгрузка выбранной — бирюзовая

/** «21.11» из ISO-даты; null, если даты нет */
function fmtDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}

// ——— фильтры: стадии заявок (табы), дата погрузки, поиск, источники ———
type StageFilter = 'all' | 'awaiting' | 'preliminary' | 'planned' | 'cancelled'
type DateFilter = 'all' | 'today' | 'tomorrow' | 'week'

const STAGE_TABS: { value: StageFilter; label: string; dot?: string; hint: string }[] = [
  { value: 'all', label: 'Все заявки', hint: 'Все заявки биржи — без фильтра стадии' },
  { value: 'awaiting', label: 'Ждут водителя', dot: 'bg-emerald-500', hint: 'Заявки в силе без состава — назначьте водителя' },
  { value: 'preliminary', label: 'Предварительные', dot: 'bg-amber-500', hint: 'Документы с грузовладельцем не обменяны' },
  { value: 'planned', label: 'Назначены', dot: 'bg-emerald-600', hint: 'Назначен состав — плечо рейса в работе' },
  { value: 'cancelled', label: 'Отменённые', dot: 'bg-red-500', hint: 'История отменённых заявок' },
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

const pluralPos = (n: number): string => {
  const d = n % 10
  const h = n % 100
  if (d === 1 && h !== 11) return 'позиция'
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'позиции'
  return 'позиций'
}

export function AtiSuPanel({ state, onChanged, onOpenTrip, onOpenPlanning, liveTick }: {
  state: StateResponse
  /** обновление состояния после действий (назначение, документы) */
  onChanged?: () => void
  /** переход к карточке рейса в «Заказах» */
  onOpenTrip?: (tripId: string) => void
  /** переход в консоль «Планирования» — назначенный заказ виден в её пуле и графике */
  onOpenPlanning?: () => void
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
  // грузы с закрытых площадок + состояние бесплатного канала
  const [boardLoads, setBoardLoads] = useState<AtiBoardLoadDto[]>([])
  const [boardsInfo, setBoardsInfo] = useState<BoardInfoDto[]>([])
  const [boardsSync, setBoardsSync] = useState<BoardsSyncDto | null>(null)
  const [boardsLoading, setBoardsLoading] = useState(false)
  const [boardsError, setBoardsError] = useState<string | null>(null)
  // «Назначить водителя»: диалог подбора состава для заявки в силе
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  // после назначения показываем строку-подводку в консоль «Планирования»
  const [assignedHint, setAssignedHint] = useState<string | null>(null)

  // гео-словарь городов ATI (name → координаты): карта ставит точки по нему,
  // когда локальный справочник платформы города не знает (грузы площадок
  // ходят по всей стране); тянем один раз вместе с грузами
  const [atiCities, setAtiCities] = useState<Map<string, { lat: number; lng: number }>>(new Map())
  useEffect(() => {
    let alive = true
    fetch('/kontur/api/atisu/cities')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { cities?: { name: string; lat: number; lng: number }[] } | null) => {
        if (!alive || !j?.cities) return
        const m = new Map<string, { lat: number; lng: number }>()
        for (const c of j.cities) m.set(c.name.toLowerCase(), { lat: c.lat, lng: c.lng })
        setAtiCities(m)
      })
      .catch(() => { /* словарь недоступен — карта деградирует до локальных справочников */ })
    return () => { alive = false }
  }, [])

  // ——— фильтры: одна и та же выборка кормит карточки и карту ———
  const [stageFilter, setStageFilter] = useState<StageFilter>('all')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [query, setQuery] = useState('')
  const [showHuman, setShowHuman] = useState(true)
  const [showApi, setShowApi] = useState(true)
  // выбранная карточка — её точки мигают на карте синим
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // закреплённая точка профиля: к ней платформа считает «до точки N км»
  const basePoint = state.basePoint || 'Абинск (АЭМЗ)'

  const loadStatus = useCallback(async () => {
    setStatusLoading(true)
    try {
      const res = await fetch('/api/atisu/status')
      setStatus(await res.json())
    } catch {
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [])

  // ——— реестр заявок: тихое обновление, новые всплывают тостом ———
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

  // ——— грузы с закрытых площадок (бесплатный канал) ———
  const hasBoardsRef = useRef(false)
  const knownLoadIdsRef = useRef<Set<string>>(new Set())
  const loadBoards = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent
    if (!silent) setBoardsLoading(true)
    try {
      const res = await authFetch('/api/atisu/boards')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      const loads = (json.loads ?? []) as AtiBoardLoadDto[]
      // новые грузы с площадок — тост и подсветка (как новые заявки)
      if (hasBoardsRef.current) {
        const fresh = loads.filter((l) => !l.removedAt && !knownLoadIdsRef.current.has(l.loadId))
        if (fresh.length > 0) {
          const ids = new Set(fresh.map((l) => `load:${l.loadId}`))
          setFlashIds((prev) => new Set([...prev, ...ids]))
          for (const l of fresh.slice(0, 3)) {
            toast({
              title: 'Груз с площадки',
              description: `${l.from} → ${l.to} · ${l.cargo}${l.boardName ? ` · «${l.boardName}»` : ''}`,
            })
          }
          window.setTimeout(() => setFlashIds(new Set()), 8000)
        }
      }
      knownLoadIdsRef.current = new Set(loads.filter((l) => !l.removedAt).map((l) => l.loadId))
      hasBoardsRef.current = true
      setBoardLoads(loads)
      setBoardsInfo((json.boards ?? []) as BoardInfoDto[])
      setBoardsSync((json.sync ?? null) as BoardsSyncDto | null)
      setBoardsError(null)
    } catch (e) {
      if (!silent) setBoardsError(e instanceof Error ? e.message : String(e))
    } finally {
      if (!silent) setBoardsLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
    void loadStatus()
    void loadBoards()
    // первичная загрузка выполняется один раз
  }, [load, loadStatus, loadBoards])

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

  // действие по каналу площадок (съём / настройки / взять в заявки)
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
      if (body.action === 'claim' && r.ok) {
        await load({ silent: true })
        onChanged?.()
      }
      return r
    },
    [boardsAction, load, loadBoards, onChanged, toast],
  )

  // ——— связка заявок с плечами рейсов: по dealId видно назначение и статус ——
  const plannedByDealId = useMemo(() => {
    const m = new Map<string, { tripId: string; driverName: string | null; status: string; legType: string }>()
    for (const trip of state.trips) {
      for (const leg of trip.legs) {
        if (leg.dealId && leg.status !== 'cancelled' && !m.has(leg.dealId)) {
          m.set(leg.dealId, {
            tripId: trip.id,
            driverName: trip.driver?.fullName ?? null,
            status: leg.status,
            legType: leg.type,
          })
        }
      }
    }
    return m
  }, [state.trips])

  // стадия заявки для табов-фильтров
  const stageByDeal = useMemo(() => {
    const m = new Map<string, StageFilter>()
    for (const d of deals) {
      const planned = plannedByDealId.get(d.id)
      if (d.status === 'cancelled') m.set(d.id, 'cancelled')
      else if (planned) m.set(d.id, 'planned')
      else m.set(d.id, d.stage === 'full' ? 'awaiting' : 'preliminary')
    }
    return m
  }, [deals, plannedByDealId])

  // счётчики табов (по всем заявкам, не по фильтру)
  const counts = useMemo(() => {
    const c = new Map<StageFilter, number>()
    for (const t of STAGE_TABS) c.set(t.value, 0)
    for (const d of deals) {
      const st = stageByDeal.get(d.id) ?? 'awaiting'
      c.set(st, (c.get(st) ?? 0) + 1)
    }
    c.set('all', deals.length)
    return c
  }, [deals, stageByDeal])

  const active = deals.filter((d) => d.status === 'active')
  const awaitingDriver = active.filter((d) => d.stage === 'full' && !plannedByDealId.get(d.id))
  const connected = !!status?.configured && status.live.ok
  const lostLink = !!status?.configured && !status.live.ok

  // активные грузы с площадок (снятые — история)
  const liveLoads = boardLoads.filter((l) => !l.removedAt)
  const removedLoads = boardLoads.filter((l) => l.removedAt)
  // грузы, которые уже в заявках (независимо от стадии) — не предлагаем снова
  const claimedLoadIds = useMemo(() => new Set(deals.filter((d) => d.status === 'active').map((d) => d.loadId)), [deals])
  const unclaimedLoads = liveLoads.filter((l) => !claimedLoadIds.has(l.loadId))

  // ——— выборка фильтров: одна и та же для карточек и карты ———
  const visibleDeals = useMemo(() => {
    const q = query.trim().toLowerCase()
    const RANK: Record<StageFilter, number> = { all: 0, awaiting: 0, preliminary: 0, planned: 1, cancelled: 2 }
    return deals
      .filter((d) => {
        if (stageFilter !== 'all' && stageByDeal.get(d.id) !== stageFilter) return false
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
        const ra = RANK[stageByDeal.get(a.id) ?? 'awaiting']
        const rb = RANK[stageByDeal.get(b.id) ?? 'awaiting']
        return ra - rb || b.updatedAt.localeCompare(a.updatedAt)
      })
  }, [deals, stageByDeal, stageFilter, dateFilter, query, showHuman, showApi])

  const visibleLoads = useMemo(() => {
    const q = query.trim().toLowerCase()
    return liveLoads
      .filter((l) => {
        if (!showApi) return false
        if (claimedLoadIds.has(l.loadId)) return false
        if (!inDateRange(l.loadDateFrom, dateFilter)) return false
        if (q) {
          const hay = [
            l.from, l.to, l.fromRegion, l.toRegion, l.cargo, l.boardName, l.cargoNumber,
            l.atiId != null ? `ATI ${l.atiId}` : null,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      .sort((a, b) => b.seenAt.localeCompare(a.seenAt))
  }, [liveLoads, claimedLoadIds, showApi, dateFilter, query])

  // ——— карта: города с половинками «от людей»/«по API» — только ТОЧКИ; рамка РФ ———
  const atiMap = useMemo(() => {
    const markers: ZoneMarker[] = []
    // город → роли (погрузка/выгрузка); в каждой роли — счётчики двух родов
    type RoleAgg = { human: { n: number; samples: string[] }; api: { n: number; samples: string[] } }
    const byCity = new Map<string, {
      lat: number; lng: number; label: string
      from: RoleAgg | null
      to: RoleAgg | null
    }>()
    const outOfRf = new Set<string>()
    const noGeo = new Set<string>()

    // рамка России: точки за рамкой на карту не идут (честный счётчик).
    // Координаты приоритетно от биржи (lat/lng города груза из словаря ATI —
    // грузы площадок ходят по всей стране, локальный справочник платформы их
    // не знает); запасной путь — старый resolveGeoPoint по названию.
    const geoOf = (point: string, lat?: number | null, lng?: number | null) => {
      if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
        if (!inRf(lat, lng)) {
          outOfRf.add(point)
          return null
        }
        return { label: point, lat, lng }
      }
      const g = resolveGeoPoint(point)
      if (!g) {
        // словарь городов ATI (съёмы биржи): и там города нет — вот теперь
        // честно «без координат»
        const ati = atiCities.get(point.trim().toLowerCase())
        if (ati) {
          if (!inRf(ati.lat, ati.lng)) {
            outOfRf.add(point)
            return null
          }
          return { label: point, lat: ati.lat, lng: ati.lng }
        }
        noGeo.add(point)
        return null
      }
      if (!inRf(g.lat, g.lng)) {
        outOfRf.add(g.label)
        return null
      }
      return g
    }

    const addCity = (role: 'from' | 'to', point: string, kind: 'human' | 'api', sample: string, lat?: number | null, lng?: number | null) => {
      const g = geoOf(point, lat, lng)
      if (!g) return
      const cur = byCity.get(g.label) ?? {
        lat: g.lat, lng: g.lng, label: g.label,
        from: null as RoleAgg | null,
        to: null as RoleAgg | null,
      }
      const agg = cur[role] ?? {
        human: { n: 0, samples: [] as string[] },
        api: { n: 0, samples: [] as string[] },
      }
      agg[kind].n += 1
      if (agg[kind].samples.length < 6) agg[kind].samples.push(sample)
      cur[role] = agg
      byCity.set(g.label, cur)
    }

    // Дуги «откуда → куда» больше не рисуются: карта ATI.SU — ТОЛЬКО ТОЧКИ
    // (город погрузки и город выгрузки — кружки ролей с числами). Направление
    // читается по карточкам слева; мигание выбранной заявки — как было.

    for (const d of visibleDeals) {
      if (d.status === 'cancelled') continue // отмена — история, карту не загромождает
      const kind: 'human' | 'api' = isHumanSource(d.source) ? 'human' : 'api'
      const shortId = d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)
      const sample = `${shortId} · ${kind === 'human' ? 'от людей' : 'по API'} · ${SOURCE_LABEL[d.source ?? ''] ?? d.source ?? ''}`
      addCity('from', d.from, kind, sample)
      addCity('to', d.to, kind, sample)
    }
    for (const l of visibleLoads) {
      const shortId = l.atiId != null ? `ATI ${l.atiId}` : (l.cargoNumber ?? l.loadId.slice(0, 8))
      const sample = `${shortId} · по API${l.boardName ? ` · «${l.boardName}»` : ''}`
      addCity('from', l.from, 'api', sample, l.fromLat, l.fromLng)
      addCity('to', l.to, 'api', sample, l.toLat, l.toLng)
    }

    // город → РЯД кружков ролей (погрузка/выгрузка раскладываются рядом по dx,
    // как роли точек «АЭМЗ потока» — кружки не накрывают друг друга);
    // в кружке роли заказы «от людей» и «по API» не смешиваются — кружок делится
    // пополам, на каждой половинке своё число
    const ROW_GAP = 6
    for (const [label, agg] of byCity.entries()) {
      const roles: ('from' | 'to')[] = (['from', 'to'] as const).filter((r) => agg[r])
      const sizes = roles.map((r) => pinSize(agg[r]!.human.n + agg[r]!.api.n))
      let cursor = -(sizes.reduce((s, v) => s + v, 0) + ROW_GAP * (roles.length - 1)) / 2
      roles.forEach((role, i) => {
        const a = agg[role]!
        const total = a.human.n + a.api.n
        const mixed = a.human.n > 0 && a.api.n > 0
        const size = sizes[i]
        const dx = Math.round(cursor + size / 2)
        cursor += size + ROW_GAP
        markers.push({
          id: `pt-${role}-${label}`,
          lat: agg.lat,
          lng: agg.lng,
          label: agg.label,
          color: a.human.n >= a.api.n ? C_HUMAN : C_API,
          count: total,
          dx,
          halves: mixed ? [{ color: C_HUMAN, count: a.human.n }, { color: C_API, count: a.api.n }] : undefined,
          title: agg.label,
          subtitle: mixed
            ? `${role === 'from' ? 'погрузка' : 'выгрузка'} · от людей ${a.human.n} · по API ${a.api.n}`
            : `${role === 'from' ? 'погрузка' : 'выгрузка'} · ${total} ${pluralPos(total)} · ${a.human.n > 0 ? 'от людей' : 'по API'}`,
          rows: [...a.human.samples, ...a.api.samples].slice(0, 8),
          note: mixed ? 'кружок разделён: левая половина — заказы от людей, правая — по API; числа на половинках — сколько каких' : undefined,
        })
      })
    }

    // выбранная карточка — её точки мигают СИНИМ (погрузка) и бирюзовым (выгрузка)
    const selDeal = selectedId && !selectedId.startsWith('load:') ? visibleDeals.find((d) => d.id === selectedId) ?? null : null
    if (selDeal) {
      const from = resolveGeoPoint(selDeal.from)
      const to = resolveGeoPoint(selDeal.to)
      if (from) markers.push({
        id: 'sel-from', lat: from.lat, lng: from.lng, label: from.label,
        color: C_LOAD, count: 1, blink: true,
        title: selDeal.from, subtitle: 'погрузка выбранной заявки',
        rows: [selDeal.cargo, `грузовладелец: ${selDeal.carrierFirm}`],
        note: 'синяя мигающая точка — «откуда отправляем»: погрузка этой заявки',
      })
      if (to) markers.push({
        id: 'sel-to', lat: to.lat, lng: to.lng, label: to.label,
        color: C_UNLOAD, count: 1, blink: true,
        title: selDeal.to, subtitle: 'выгрузка выбранной заявки',
        rows: [selDeal.cargo, `грузовладелец: ${selDeal.carrierFirm}`],
        note: 'мигающая точка — выгрузка этой заявки',
      })
    }
    const selLoad = selectedId?.startsWith('load:') ? visibleLoads.find((l) => `load:${l.loadId}` === selectedId) ?? null : null
    if (selLoad) {
      const from = resolveGeoPoint(selLoad.from)
      const to = resolveGeoPoint(selLoad.to)
      if (from) markers.push({
        id: 'sel-from', lat: from.lat, lng: from.lng, label: from.label,
        color: C_LOAD, count: 1, blink: true,
        title: selLoad.from, subtitle: 'погрузка выбранного груза с площадки',
        rows: [selLoad.cargo, ...(selLoad.boardName ? [`площадка «${selLoad.boardName}»`] : [])],
        note: 'мигающая точка — погрузка этого груза',
      })
      if (to) markers.push({
        id: 'sel-to', lat: to.lat, lng: to.lng, label: to.label,
        color: C_UNLOAD, count: 1, blink: true,
        title: selLoad.to, subtitle: 'выгрузка выбранного груза с площадки',
        rows: [selLoad.cargo, selLoad.boardName ? `площадка «${selLoad.boardName}»` : ''],
        note: 'мигающая точка — выгрузка этого груза',
      })
    }
    return { markers, outOfRf: outOfRf.size, noGeo: noGeo.size }
  }, [visibleDeals, visibleLoads, selectedId, basePoint, atiCities])

  const candidates = useMemo<Trip[]>(
    () => [...state.trips].filter((t) => t.status === 'active' || t.status === 'draft'),
    [state.trips],
  )

  // карточки на карте: заявки + грузы с площадок — одна выборка с картой
  const cards = useMemo(() => {
    type Card = { kind: 'deal'; d: AtiDealDto } | { kind: 'board'; b: AtiBoardLoadDto }
    const out: Card[] = []
    for (const d of visibleDeals) out.push({ kind: 'deal', d })
    out.push(...visibleLoads.map((b) => ({ kind: 'board' as const, b })))
    return out
  }, [visibleDeals, visibleLoads])

  const humanShown = visibleDeals.filter((d) => isHumanSource(d.source)).length
  const apiShown = visibleDeals.length - humanShown + visibleLoads.length

  const openBoardOnAti = useCallback((l: AtiBoardLoadDto) => {
    void openAtiBackhaulSearch(l.from).then(({ copied }) => {
      toast({
        title: 'Биржа ATI.SU открыта',
        description: `Город погрузки «${l.from}» ${copied ? 'скопирован в буфер — вставьте в поле «Загрузка» на бирже' : '— вставьте его в поле «Загрузка» на бирже'}`,
      })
    })
  }, [toast])

  // чип «грузы с площадок»: показать только канал по API
  const focusBoards = useCallback(() => {
    setStageFilter('all')
    setDateFilter('all')
    setQuery('')
    setShowApi(true)
    setShowHuman(false)
  }, [])

  const hasFilters = stageFilter !== 'all' || dateFilter !== 'all' || query.trim() !== '' || !showHuman || !showApi

  return (
    <div className="space-y-4">
      {/* Состояние каналов + компактное управление площадками */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-2.5 p-3.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Truck className="h-4 w-4 text-slate-400" aria-hidden />
              Карта грузов и заявок ATI.SU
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
              {unclaimedLoads.length > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-violet-700" title="Грузы с закрытых площадок — бесплатный канал">
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  с площадок: <b>{unclaimedLoads.length}</b>
                </span>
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
              Карта грузов и заявок ATI.SU. «От людей» — грузовладелец принял встречное предложение (вебхук — мгновенно,
              съём заказов — каждые 5 с) или согласовано вручную; «по API» — грузы закрытых площадок, где состоит фирма:
              бесплатный съём, списаний нет. Два рода — два цвета; в одном городе кружок делится пополам с числами
              каждого рода. Карта ограничена рамкой России. Дальше логист назначает водителя — заказ становится плечом
              рейса и виден в «Планировании». Токен — «Функции» → «Токен ATI.SU».
            </InfoTip>
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                onClick={() => { void load(); void loadStatus(); void loadBoards() }}
                disabled={loading || boardsLoading}
                title="Перечитать заявки, грузы площадок и состояние биржи"
              >
                {(loading || boardsLoading) ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
                Обновить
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
          {/* канал площадок: компактная строка (управление не теряется без «Площадок») */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 font-medium text-slate-700">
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
            <span>грузов: <b className="text-slate-900">{liveLoads.length}</b>{removedLoads.length > 0 && <span className="text-slate-400"> · снято с площадок: {removedLoads.length}</span>}</span>
            {boardsSync?.lastSyncAt && <span>съём: {fmtDateTime(boardsSync.lastSyncAt)}</span>}
            {(boardsSync?.balanceRub ?? status?.balance) != null && (
              <span className="font-medium text-emerald-700" title="Баланс ATI.SU на момент последнего съёма — списаний за канал нет">
                баланс: {(boardsSync?.balanceRub ?? status?.balance ?? 0).toLocaleString('ru-RU')} ₽ · списаний нет
              </span>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant={boardsSync?.enabled ? 'outline' : 'default'}
                className="h-7 text-[11px]"
                disabled={busy === 'boards-toggle'}
                onClick={() => void runBoardsAction('boards-toggle', { action: 'settings', enabled: !boardsSync?.enabled }, boardsSync?.enabled ? 'Канал площадок выключен' : 'Канал площадок включён')}
                title={boardsSync?.enabled ? 'Остановить съём грузов с площадок' : 'Включить бесплатный съём грузов с закрытых площадок'}
              >
                {busy === 'boards-toggle' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                {boardsSync?.enabled ? 'Выключить' : 'Включить канал'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                disabled={busy === 'boards-sync'}
                onClick={() => void runBoardsAction('boards-sync', { action: 'sync' }, 'Съём площадок выполнен')}
                title="Снять грузы с закрытых площадок сейчас (бесплатно)"
              >
                {busy === 'boards-sync' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                Снять сейчас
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
          <div className="text-[11px] leading-relaxed text-slate-400">
            Каналы приёма: встречное предложение (вебхук — мгновенно, съём заказов — каждые 5 с), грузы с закрытых
            площадок (бесплатный съём), ручное согласование. Карточки и карта обновляются сами — без обновления страницы.
          </div>
        </CardContent>
      </Card>

      {/* ——— чипы «Требует внимания»: фильтруют карту, не переключают раздел ——— */}
      {(awaitingDriver.length > 0 || unclaimedLoads.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5" role="status" aria-label="Требует внимания">
          <span className="mr-1 text-xs font-medium text-amber-700">Требует внимания:</span>
          {awaitingDriver.length > 0 && (
            <AttentionChip
              dot="bg-emerald-500" icon={UserRoundCheck} shape="circle"
              label="ждут водителя"
              count={awaitingDriver.length}
              title="Заявки в силе без состава — показать их фильтром"
              onClick={() => setStageFilter('awaiting')}
            />
          )}
          {unclaimedLoads.length > 0 && (
            <AttentionChip
              dot="bg-violet-500" icon={MapPin} shape="square"
              label="грузы с площадок"
              count={unclaimedLoads.length}
              title="Показать только грузы с закрытых площадок (по API)"
              onClick={focusBoards}
            />
          )}
        </div>
      )}

      {assignedHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm text-emerald-900">
          <span>{assignedHint}</span>
          <Button size="sm" variant="outline" className="h-8" onClick={() => onOpenPlanning?.()}>
            Открыть «Планирование»<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {/* ——— табы-стадии (как статусы заказов в «Заказах») ——— */}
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

      {/* ——— фильтры: поиск + дата + источники (два цвета) ——— */}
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
                aria-label="Поиск по заявкам и грузам"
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
            {/* два источника — два цвета (роли точек, как в «АЭМЗ потоке») */}
            <Button
              variant="ghost" size="sm"
              className={`h-8 gap-1.5 px-2 ${showHuman ? '' : 'opacity-40'}`}
              onClick={() => setShowHuman((v) => !v)}
              aria-pressed={showHuman}
              title={`${showHuman ? 'Скрыть' : 'Показать'}: заказы от людей (встречное/вручную) · ${deals.filter((d) => isHumanSource(d.source)).length} шт.`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_HUMAN }} aria-hidden />
              от людей
            </Button>
            <Button
              variant="ghost" size="sm"
              className={`h-8 gap-1.5 px-2 ${showApi ? '' : 'opacity-40'}`}
              onClick={() => setShowApi((v) => !v)}
              aria-pressed={showApi}
              title={`${showApi ? 'Скрыть' : 'Показать'}: по API (грузы с площадок и заявки «с площадки») · ${deals.filter((d) => !isHumanSource(d.source)).length + unclaimedLoads.length} шт.`}
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_API }} aria-hidden />
              по API
            </Button>
            {hasFilters && (
              <Button size="sm" variant="ghost" className="h-9" onClick={() => { setStageFilter('all'); setDateFilter('all'); setQuery(''); setShowHuman(true); setShowApi(true) }}>
                Сбросить
              </Button>
            )}
            <div className="ml-auto text-xs text-slate-500">
              Показано: <b className="text-slate-700">{visibleDeals.length + visibleLoads.length}</b> из {deals.length + liveLoads.length}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ——— рабочее место: карточки слева + карта на весь экран справа ——— */}
      <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
        <aside className="flex w-full shrink-0 flex-col gap-1.5 overflow-hidden xl:w-[330px]">
          <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
            <Truck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
            Карточки · {cards.length}
            <span className="rounded-full bg-sky-100 px-2 py-px text-[10px] font-bold text-sky-700" title="Заказы от людей: встречное предложение, вебхук, вручную">
              от людей: {humanShown}
            </span>
            <span className="rounded-full bg-violet-100 px-2 py-px text-[10px] font-bold text-violet-700" title="По API: снятые с закрытых площадок и заявки «с площадки»">
              по API: {apiShown}
            </span>
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
              <MapPin className="h-3 w-3" aria-hidden />
              клик — точки на карте
            </span>
          </div>
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {cards.map((card) => {
              if (card.kind === 'deal') {
                const d = card.d
                const planned = plannedByDealId.get(d.id) ?? null
                const stage = STAGE_META[d.stage] ?? STAGE_META.preliminary
                const selected = selectedId === d.id
                const flash = flashIds.has(d.id)
                const toBase = kmBetween(d.to, basePoint)
                const mineOrFree = !d.ownerId || d.ownerId === me?.id
                const canClaim = me?.role === 'logist' && !d.ownerId && d.status === 'active'
                return (
                  <div
                    key={d.id}
                    className={`rounded-lg border bg-white p-2.5 transition-shadow ${selected ? 'border-slate-300 shadow-md' : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'} ${flash ? 'animate-in fade-in' : ''}`}
                  >
                    <button type="button" className="w-full text-left"
                      onClick={() => setSelectedId(selected ? null : d.id)}
                      aria-expanded={selected}
                      title={selected ? 'Свернуть карточку и снять точки с карты' : 'Показать точки заявки на карте'}>
                      {/* ОДНА строка маршрута: точки-источник, номер, «откуда → куда» и
                          стадия сразу в ней — карточка не разворачивается в две строки */}
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${d.status === 'cancelled' ? 'bg-slate-300' : isHumanSource(d.source) ? 'bg-sky-500' : 'bg-violet-500'}`} aria-hidden />
                        <span className="font-mono text-xs font-bold text-slate-900">{d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)}</span>
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800" title={`${d.from} → ${d.to} · ${d.carrierFirm}`}>
                          {d.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {d.to}
                        </span>
                        <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold text-slate-600" title={`Стадия: ${stage.label}`}>
                          {stage.label}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                        <span className="max-w-full truncate">{d.cargo}</span>
                        {d.weightT != null && <span>{d.weightT} т</span>}
                        {d.rate != null && <span className="font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽</span>}
                        {toBase != null && <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: {toBase} км</span>}
                        <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${sourceBadgeClass(d.source)}`} title={d.source === 'board' ? 'Заявка началась с груза на закрытой площадке (по API)' : 'Заказ от людей: встречное/вручную'}>
                          {isHumanSource(d.source) ? 'от людей' : 'по API'}
                        </span>
                      </div>
                    </button>
                    {selected && (
                      <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                        <div>погрузка: {d.loadDateFrom ?? '—'}{d.loadDateTo ? `–${d.loadDateTo}` : ''}</div>
                        {d.ownerName && <div title="Логист, который ведёт заявку (профили заявок закрыты)">ведёт: {d.ownerName}</div>}
                        {planned ? (
                          <div className="flex items-center gap-1.5">
                            <Truck className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                            рейс: {planned.driverName ?? '—'} · {planned.legType === 'return' ? 'обратное плечо' : 'плечо'} {planned.status === 'completed' ? 'выполнено' : 'в работе'}
                          </div>
                        ) : (
                          <div className="italic text-slate-400">
                            {d.status === 'cancelled' ? 'заявка отменена' : d.stage === 'full' ? 'ждёт назначения водителя' : 'документы не обменяны — стадия предварительная'}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          {canClaim && (
                            <Button
                              size="sm" variant="outline" className="h-7 w-full text-[11px]"
                              disabled={busy === `claim-${d.id}`}
                              onClick={() => void runDealAction(`claim-${d.id}`, { action: 'claim', dealId: d.id }, 'Заявка закреплена за вами')}
                              title="Взять заявку себе — чужим логистам она станет невидима (изоляция профилей)"
                            >
                              {busy === `claim-${d.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                              Взять себе
                            </Button>
                          )}
                          {d.status === 'active' && d.stage === 'preliminary' && mineOrFree && (
                            <Button
                              size="sm" variant="outline" className="h-7 w-full text-[11px]"
                              disabled={busy === `docs-${d.id}`}
                              onClick={() => void runDealAction(`docs-${d.id}`, { action: 'docs', dealId: d.id }, 'Заявка вступила в силу')}
                              title="Документы с грузовладельцем обменяны — заявка вступает в силу"
                            >
                              {busy === `docs-${d.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileSignature className="mr-1 h-3 w-3" />}
                              Документы
                            </Button>
                          )}
                          {d.status === 'active' && d.stage === 'full' && !planned && mineOrFree && (
                            <Button size="sm" className="h-7 w-full text-[11px]" disabled={candidates.length === 0} onClick={() => setPlanDeal(d)}>
                              <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />Назначить водителя
                            </Button>
                          )}
                          {planned && (
                            <Button size="sm" variant="outline" className="h-7 w-full text-[11px]" onClick={() => onOpenTrip?.(planned.tripId)}>
                              <Truck className="mr-1 h-3 w-3" aria-hidden />Карточка рейса
                            </Button>
                          )}
                          {d.status === 'active' && mineOrFree && (
                            <Button
                              size="sm" variant="ghost"
                              className="h-7 w-full text-[11px] text-slate-400 hover:text-red-600"
                              disabled={busy === `cancel-${d.id}`}
                              onClick={() => void runDealAction(`cancel-${d.id}`, { action: 'cancel', dealId: d.id, reason: 'Договорённость не состоялась' }, 'Заявка отменена')}
                              title="Отменить заявку (плечо снимается с плана)"
                            >
                              {busy === `cancel-${d.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : 'Отменить'}
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              }
              // карточка груза с площадки
              const l = card.b
              const selected = selectedId === `load:${l.loadId}`
              const flash = flashIds.has(`load:${l.loadId}`)
              const toBase = kmBetween(l.to, basePoint)
              return (
                <div
                  key={`load-${l.loadId}`}
                  className={`rounded-lg border bg-white p-2.5 transition-shadow ${selected ? 'border-violet-300 shadow-md' : 'border-slate-200 hover:border-violet-200 hover:shadow-sm'} ${flash ? 'animate-in fade-in' : ''}`}
                >
                  <button type="button" className="w-full text-left"
                    onClick={() => setSelectedId(selected ? null : `load:${l.loadId}`)}
                    aria-expanded={selected}
                    title={selected ? 'Свернуть карточку и снять точки с карты' : 'Показать точки груза на карте'}>
                    {/* ОДНА строка маршрута: источник-точка, номер и «откуда → куда» в ней же */}
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_API }} aria-hidden />
                      <span className="font-mono text-xs font-bold text-slate-900">{l.atiId != null ? `ATI ${l.atiId}` : (l.cargoNumber ?? l.loadId.slice(0, 8))}</span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800" title={`${l.from} → ${l.to}${l.boardName ? ` · площадка «${l.boardName}»` : ''}`}>
                        {l.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {l.to}
                      </span>
                      <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-bold text-violet-700" title="Груз с закрытой площадки — бесплатный канал по API">
                        с площадки
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="max-w-full truncate">{l.cargo}</span>
                      {l.weightT != null && <span>{l.weightT} т</span>}
                      {l.rate != null && <span className="font-semibold text-slate-700">{l.rate.toLocaleString('ru-RU')} ₽</span>}
                      {toBase != null && <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: {toBase} км</span>}
                    </div>
                    {l.boardName && (
                      <div className="mt-1 truncate text-[10px] text-violet-600/80" title={`Закрытая площадка, на которой висит груз: «${l.boardName}»`}>
                        площадка «{l.boardName}»
                      </div>
                    )}
                  </button>
                  {selected && (
                    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                      <div>погрузка: {l.loadDateFrom ?? '—'}{l.loadDateTo ? `–${l.loadDateTo}` : ''}{l.km != null ? ` · ~${l.km} км` : ''}</div>
                      {l.perKm != null && <div>ставка: {l.rate?.toLocaleString('ru-RU')} ₽ (~{l.perKm} ₽/км)</div>}
                      {l.offerCount != null && <div>встречных предложений на бирже: {l.offerCount}</div>}
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm" className="h-7 w-full text-[11px]"
                          disabled={busy === `claim-${l.loadId}`}
                          onClick={() => void runBoardsAction(`claim-${l.loadId}`, { action: 'claim', loadId: l.loadId }, 'Груз с площадки взят в заявки')}
                          title="Создать заявку (предварительное согласование) со значком «с площадки» — заявка закрепится за вами"
                        >
                          {busy === `claim-${l.loadId}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />}
                          Взять в заявки
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 w-full text-[11px]" onClick={() => openBoardOnAti(l)}
                          title="Открыть биржу грузов ATI.SU в новой вкладке — город погрузки уйдёт в буфер обмена">
                          <ExternalLink className="mr-1 h-3 w-3" aria-hidden />Открыть на ATI.SU
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {cards.length === 0 && !loading && !boardsLoading && !error && (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-6 text-center text-xs text-slate-400">
                Пусто: по фильтрам ничего нет.
                {hasFilters
                  ? ' Сбросьте фильтры — «Сбросить» в фильтрах выше.'
                  : boardsSync?.enabled
                    ? ' Канал площадок включён — ближайший съём принесёт грузы; встречные заявки придёт сами (вебхук).'
                    : ' Включите канал площадок или отправьте встречное предложение на ATI.SU.'}
              </div>
            )}
            {(loading || boardsLoading) && cards.length === 0 && (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-6 text-center text-xs text-slate-400">Загружаем заявки и грузы площадок…</div>
            )}
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {/* рамка России: панорамирование упирается в РФ, минимальный зум
                держит обзор; кластеризация + подгонка один раз (fitOnce) —
                принципы карты «АЭМЗ потока» */}
            <ZoneMapView
              markers={atiMap.markers}
              maxBounds={RF_BOUNDS}
              minZoom={RF_MIN_ZOOM}
              cluster
              splitHalves
              fitOnce
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_HUMAN }} aria-hidden />от людей — встречное/вручную</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_API }} aria-hidden />по API — с площадки</span>
            <span className="inline-flex items-center gap-1" title="В одном городе заказы от людей и по API не смешиваются: кружок делится пополам, числа — на каждой половинке">
              <span className="inline-flex overflow-hidden rounded-full" style={{ width: 14, height: 14, border: '1.5px solid #fff', boxShadow: '0 0 0 1px rgba(15,23,42,.25)' }} aria-hidden>
                <span style={{ width: 7, background: C_HUMAN }} />
                <span style={{ width: 7, background: C_API }} />
              </span>
              половинки — числа каждого рода
            </span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_PLAN }} aria-hidden />назначен состав</span>
            <span className="inline-flex items-center gap-1" title="Клик по карточке слева — точки мигают синим (погрузка) и бирюзовым (выгрузка)">
              <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_LOAD }} aria-hidden />выбранное — мигает синим
            </span>
            <span className="ml-auto text-slate-400" title="Карта ограничена рамкой России: точки за рамкой и без координат не рисуем — считаем честно">
              рамка: РФ · вне рамки: {atiMap.outOfRf} · без координат: {atiMap.noGeo}
            </span>
          </div>
        </div>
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
              `Назначено: ${d?.from} → ${d?.to}${d ? ` · ${d.cargo}` : ''}. Водитель получил уведомление — плечо видно в консоли «Планирования».`,
            )
          }
        }}
      />
    </div>
  )
}
