'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { DotWord, InfoTip, Pill } from './bits'
import { CallButton } from './CallButton'
import { PlanDealDialog } from './PlanDealDialog'
import { AttentionChip, useLiveTab } from '@/components/platform/common'
import { kmBetween } from '@/lib/kontur/planner'
import {
  fmtDateTime,
  type AtiBoardLoadDto, type AtiDealDto, type BoardsSyncDto, type BoardInfoDto, type StateResponse, type Trip,
} from '@/lib/kontur/client-types'
import { useToast } from '@/hooks/use-toast'
import { resolveGeoPoint } from '@/lib/geo-point'
import type { ZoneMarker, ZoneFlow } from '@/components/platform/zone-map-view'
import {
  ArrowRight, ExternalLink, FileCheck2, FileSignature, KeyRound, Loader2, MapPin, RefreshCw, Truck, UserRoundCheck, Users,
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
// Раздел «ATI.SU» — заявки биржи и грузы с закрытых площадок, единый язык
// «АЭМЗ потока»: слева карточки, справа карта, сверху чипы внимания.
//
// Заявки (AtiDeal): заказы, по которым грузовладелец принял встречное
// предложение АЭМЗ, приходят сами (вебхук мгновенно + съём API каждые 5 с);
// взятые с площадок — со значком «с площадки». Профили логистов закрыты:
// логист видит свои заявки и новые (без владельца), чужие — нет.
//
// Грузы с закрытых площадок (AtiBoardLoad): фирма состоит в закрытых группах
// грузовладельцев — их грузы приходят бесплатным каналом (списаний нет,
// баланс проверяется при каждом съёме). Груз можно взять в заявки —
// дальше обычный путь: документы → в силу → назначить водителя.
//
// Три режима — «Карта» (по умолчанию, как у «АЭМЗ потока»: карточки слева,
// карта справа, клик — точки мигают синим), «Реестр» (таблица заявок),
// «Площадки» (грузы с площадок и состояние канала).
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

// Откуда заявка: «с площадки» — взята из грузов закрытых площадок;
// «встречное …» — грузовладелец принял наше встречное предложение
// (вебхук мгновенно, съём API по расписанию); вручную — согласовано логистом
const SOURCE_LABEL: Record<string, string> = {
  board: 'с площадки',
  webhook: 'встречное · вебхук',
  auto: 'встречное · съём',
  demo: 'демо',
  manual: 'вручную',
}

/** Цвет бейджа источника: площадка — фиолетовый (ATI), встречное — синее небо */
function sourceBadgeClass(source?: string | null): string {
  if (source === 'board') return 'bg-violet-100 text-violet-700'
  if (source === 'webhook') return 'bg-sky-100 text-sky-700'
  if (source === 'demo') return 'bg-amber-100 text-amber-700'
  return 'bg-slate-100 text-slate-600'
}

/** Цвет сделки на карте — стадия (язык платформы: фиолетовый — ATI.SU) */
const C_FULL = '#8b5cf6' // в силе, ждёт водителя — сплошная фиолетовая
const C_PRELIM = '#d97706' // предварительная — янтарный пунктир
const C_PLANNED = '#059669' // назначен состав — зелёная работа
const C_CANCEL = '#94a3b8' // отменена — серая
const C_BOARD = '#a78bfa' // предложение с площадки — светлый фиолетовый пунктир
const C_LOAD = '#2563eb' // мигающая точка выбранной сделки: погрузка — синяя
const C_UNLOAD = '#0d9488' // выгрузка выбранной — бирюзовая

/** «21.11» из ISO-даты; null, если даты нет */
function fmtDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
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

  // порядок реестра: сначала рабочие незакреплённые (свежие выше), затем
  // назначенные, отменённые — в конце
  const visible = useMemo(() => {
    const rank = (d: AtiDealDto) => {
      if (d.status === 'cancelled') return 2
      const planned = plannedByDealId.get(d.id)
      if (planned && planned.status !== 'completed') return 1
      return 0
    }
    return [...deals].sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
  }, [deals, plannedByDealId])

  // ——— режим раздела: карта (как «АЭМЗ поток», по умолчанию) / реестр / площадки ———
  const [viewMode, setViewMode] = useState<'map' | 'list' | 'boards'>('map')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // чипы-фильтры карточек на карте: заявки / грузы с площадок
  const [showDeals, setShowDeals] = useState(true)
  const [showBoards, setShowBoards] = useState(true)

  const active = deals.filter((d) => d.status === 'active')
  const awaitingDriver = active.filter((d) => d.stage === 'full' && !plannedByDealId.get(d.id))
  const connected = !!status?.configured && status.live.ok
  const lostLink = !!status?.configured && !status.live.ok

  // активные грузы с площадок (снятые — история, серые)
  const liveLoads = boardLoads.filter((l) => !l.removedAt)
  const removedLoads = boardLoads.filter((l) => l.removedAt)
  // грузы, которые уже в заявках (независимо от стадии) — не предлагаем снова
  const claimedLoadIds = useMemo(() => new Set(deals.filter((d) => d.status === 'active').map((d) => d.loadId)), [deals])

  // ——— карта: точки и дуги заявок + грузов с площадок; выбор — мигает синим ———
  const atiMap = useMemo(() => {
    const markers: ZoneMarker[] = []
    const flows: ZoneFlow[] = []
    const colorOf = (d: AtiDealDto): string => {
      if (d.status === 'cancelled') return C_CANCEL
      if (plannedByDealId.get(d.id)) return C_PLANNED
      return d.stage === 'full' ? C_FULL : C_PRELIM
    }
    const byCity = new Map<string, { lat: number; lng: number; label: string; color: string; role: 'from' | 'to'; n: number; samples: string[] }>()
    const addCity = (role: 'from' | 'to', point: string, color: string, sample: string) => {
      const g = resolveGeoPoint(point)
      if (!g) return
      const key = `${role}:${g.label}`
      const cur = byCity.get(key) ?? { lat: g.lat, lng: g.lng, label: g.label, color, role, n: 0, samples: [] as string[] }
      cur.n += 1
      if (cur.samples.length < 8) cur.samples.push(sample)
      byCity.set(key, cur)
    }
    const addFlow = (from: string, to: string, color: string, dashed: boolean, title: string, subtitle: string, rows: string[]) => {
      const gf = resolveGeoPoint(from)
      const gt = resolveGeoPoint(to)
      if (!gf || !gt || (gf.lat === gt.lat && gf.lng === gt.lng)) return
      flows.push({ id: `flow-${title}-${flows.length}`, from: [gf.lat, gf.lng], to: [gt.lat, gt.lng], color, count: 1, dashed, title, subtitle, rows })
    }
    if (showDeals) {
      for (const d of visible) {
        const color = colorOf(d)
        const sample = `${d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)} · ${d.source === 'board' ? 'с площадки' : d.stage === 'full' ? 'в силе' : 'предварительно'}`
        addCity('from', d.from, color, sample)
        addCity('to', d.to, color, sample)
        const planned = plannedByDealId.get(d.id)
        addFlow(d.from, d.to, color, d.stage === 'preliminary' || d.status === 'cancelled', `${d.from} → ${d.to}`,
          planned ? `назначена: ${planned.driverName ?? '—'}` : d.status === 'cancelled' ? 'отменена' : d.stage === 'full' ? 'в силе — ждёт водителя' : 'предварительная — документы не обменяны',
          [d.cargo, ...(d.rate != null ? [`${d.rate.toLocaleString('ru-RU')} ₽`] : []), `грузовладелец: ${d.carrierFirm}`, ...(d.source === 'board' ? ['взята с площадки'] : [])])
      }
    }
    if (showBoards) {
      for (const l of liveLoads) {
        const sample = `${l.atiId != null ? `ATI ${l.atiId}` : (l.cargoNumber ?? l.loadId.slice(0, 8))} · с площадки${l.boardName ? ` «${l.boardName}»` : ''}`
        addCity('from', l.from, C_BOARD, sample)
        addCity('to', l.to, C_BOARD, sample)
        addFlow(l.from, l.to, C_BOARD, true, `${l.from} → ${l.to}`,
          `предложение с площадки${l.boardName ? ` «${l.boardName}»` : ''} — можно взять в заявки`,
          [l.cargo, ...(l.rate != null ? [`${l.rate.toLocaleString('ru-RU')} ₽`] : []), ...(l.km != null ? [`~${l.km} км`] : []), ...(kmBetween(l.to, basePoint) != null ? [`до точки: ${kmBetween(l.to, basePoint)} км`] : [])])
      }
    }
    for (const { lat, lng, label, color, role, n, samples } of byCity.values()) {
      markers.push({
        id: `pt-${role}-${label}`,
        lat, lng, label,
        color, count: n,
        title: label,
        subtitle: `${role === 'from' ? 'погрузка' : 'выгрузка'} · ${n} ${n === 1 ? 'позиция' : 'позиций'}`,
        rows: samples,
      })
    }
    // выбранная карточка — её точки мигают СИНИМ (погрузка) и бирюзовым (выгрузка),
    // как заявки в «АЭМЗ потоке» и заказы в «Заказах» — один язык выбора
    const selDeal = selectedId && !selectedId.startsWith('load:') ? visible.find((d) => d.id === selectedId) ?? null : null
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
    const selLoad = selectedId?.startsWith('load:') ? liveLoads.find((l) => `load:${l.loadId}` === selectedId) ?? null : null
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
    return { markers, flows }
  }, [visible, liveLoads, plannedByDealId, selectedId, showDeals, showBoards, basePoint])

  const candidates = useMemo<Trip[]>(
    () => [...state.trips].filter((t) => t.status === 'active' || t.status === 'draft'),
    [state.trips],
  )

  // карточки на карте: заявки + грузы с площадок, рабочие сверху
  const cards = useMemo(() => {
    type Card = { kind: 'deal'; d: AtiDealDto } | { kind: 'board'; b: AtiBoardLoadDto }
    const out: Card[] = []
    if (showDeals) for (const d of visible) out.push({ kind: 'deal', d })
    if (showBoards) {
      const boardCards: { kind: 'board'; b: AtiBoardLoadDto }[] = liveLoads
        .filter((l) => !claimedLoadIds.has(l.loadId))
        .map((b) => ({ kind: 'board' as const, b }))
      boardCards.sort((a, b) => b.b.seenAt.localeCompare(a.b.seenAt))
      out.push(...boardCards)
    }
    return out
  }, [visible, liveLoads, claimedLoadIds, showDeals, showBoards])

  const openBoardOnAti = useCallback((l: AtiBoardLoadDto) => {
    void openAtiBackhaulSearch(l.from).then(({ copied }) => {
      toast({
        title: 'Биржа ATI.SU открыта',
        description: `Город погрузки «${l.from}» ${copied ? 'скопирован в буфер — вставьте в поле «Загрузка» на бирже' : '— вставьте его в поле «Загрузка» на бирже'}`,
      })
    })
  }, [toast])

  return (
    <div className="space-y-4">
      {/* Состояние канала: одна компактная строка */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Truck className="h-4 w-4 text-slate-400" aria-hidden />
            {viewMode === 'boards' ? 'Грузы с закрытых площадок' : 'Реестр заказов ATI.SU'}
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
              <FileCheck2 className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              заявок: <b className="text-slate-900">{active.length}</b>
            </span>
            {awaitingDriver.length > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <UserRoundCheck className="h-3.5 w-3.5" aria-hidden />
                ждут водителя: {awaitingDriver.length}
              </span>
            )}
            {liveLoads.length > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-violet-700" title="Грузы с закрытых площадок — бесплатный канал">
                <MapPin className="h-3.5 w-3.5" aria-hidden />
                с площадок: <b>{liveLoads.length}</b>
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
            Заявки биржи, по которым грузовладелец принял ваше встречное предложение, приходят сами: мгновенно вебхуком
            ATI.SU и съёмом из API (каждые 5 с). Грузы с закрытых площадок — отдельный бесплатный канал (режим «Площадки»):
            списаний нет, баланс проверяется при каждом съёме. Дальше логист назначает водителя — заказ становится плечом
            рейса и виден в консоли «Планирования». Токен — «Функции» → «Токен ATI.SU».
          </InfoTip>
          <div className="ml-auto flex items-center gap-2">
            {/* три режима: карта (как «АЭМЗ поток») / реестр / площадки */}
            <div className="flex overflow-hidden rounded-lg border border-slate-300 bg-slate-100 p-0.5" role="tablist" aria-label="Режим раздела">
              {([
                ['map', 'Карта', 'Карточки + карта — как «АЭМЗ поток»: клик по карточке — точки мигают синим'],
                ['list', 'Реестр', 'Реестр заявок биржи — таблица'],
                ['boards', 'Площадки', 'Грузы с закрытых площадок — бесплатный канал и состояние съёма'],
              ] as const).map(([mode, label, title]) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                  className={`h-7 px-3 text-xs font-medium transition-colors ${viewMode === mode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  title={title}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => { void load(); void loadStatus(); void loadBoards() }}
              disabled={loading || boardsLoading}
              title="Перечитать реестр, грузы площадок и состояние биржи"
            >
              {(loading || boardsLoading) ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Обновить
            </Button>
          </div>
          {!connected && (
            <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              <KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden />
              {status?.configured
                ? 'Связь с ATI.SU не отвечает — заказы могли обновиться не полностью. Попробуйте «Обновить» ещё раз.'
                : 'Токен ATI.SU не задан: реальные заказы появятся после подключения биржи (раздел «Функции» → «Токен ATI.SU»). Пока канал можно проверить демо-приёмом в «Токене ATI.SU».'}
            </div>
          )}
          <div className="w-full text-[11px] leading-relaxed text-slate-400">
            Каналы приёма: встречное предложение (вебхук — мгновенно, съём заказов — каждые 5 с), грузы с закрытых
            площадок (бесплатный съём), ручное согласование. Реестр обновляется сам — без обновления страницы.
          </div>
        </CardContent>
      </Card>

      {/* ——— чипы «Требует внимания»: как «АЭМЗ поток» ——— */}
      {(awaitingDriver.length > 0 || liveLoads.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5" role="status" aria-label="Требует внимания">
          <span className="mr-1 text-xs font-medium text-amber-700">Требует внимания:</span>
          {awaitingDriver.length > 0 && (
            <AttentionChip
              icon={<UserRoundCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              label="ждут водителя"
              count={awaitingDriver.length}
              title="Заявки в силе без состава — назначьте водителя (режим «Реестр»)"
              onClick={() => setViewMode('list')}
            />
          )}
          {liveLoads.length > 0 && (
            <AttentionChip
              icon={<MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              label="грузы с площадок"
              count={liveLoads.filter((l) => !claimedLoadIds.has(l.loadId)).length}
              title="Грузы с закрытых площадок ждут решения — посмотреть в режиме «Площадки»"
              onClick={() => setViewMode('boards')}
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

      {/* ——— режим «Карта»: слева карточки (заявки + грузы с площадок), справа карта ——— */}
      {viewMode === 'map' && (
        <div className="flex h-[76vh] min-h-[560px] flex-col gap-3 xl:flex-row">
          <aside className="flex w-full shrink-0 flex-col gap-1.5 overflow-hidden xl:w-[330px]">
            <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5 text-xs font-semibold text-slate-700">
              <Truck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Карточки · {cards.length}
              {/* чипы-фильтры: заявки / грузы с площадок */}
              <button
                type="button"
                onClick={() => setShowDeals((v) => !v)}
                className={`rounded-full px-2 py-px text-[10px] font-bold transition-colors ${showDeals ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-400'}`}
                title="Показывать заявки биржи"
              >
                заявки: {deals.length}
              </button>
              <button
                type="button"
                onClick={() => setShowBoards((v) => !v)}
                className={`rounded-full px-2 py-px text-[10px] font-bold transition-colors ${showBoards ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-400'}`}
                title="Показывать грузы с площадок"
              >
                с площадок: {liveLoads.filter((l) => !claimedLoadIds.has(l.loadId)).length}
              </button>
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
                  return (
                    <div
                      key={d.id}
                      className={`rounded-lg border bg-white p-2.5 transition-shadow ${selected ? 'border-slate-300 shadow-md' : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'} ${flash ? 'animate-in fade-in' : ''}`}
                    >
                      <button type="button" className="w-full text-left"
                        onClick={() => setSelectedId(selected ? null : d.id)}
                        aria-expanded={selected}
                        title={selected ? 'Свернуть карточку и снять точки с карты' : 'Показать точки заявки на карте'}>
                        <div className="flex items-center gap-2">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${d.status === 'cancelled' ? 'bg-slate-300' : stage.dot}`} aria-hidden />
                          <span className="font-mono text-xs font-bold text-slate-900">{d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)}</span>
                          <span className="truncate text-xs text-slate-500" title={d.carrierFirm}>{d.carrierFirm}</span>
                          <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${sourceBadgeClass(d.source)}`} title={d.source === 'board' ? 'Заявка началась с груза на закрытой площадке' : 'Источник заявки'}>
                            {SOURCE_LABEL[d.source ?? ''] ?? d.source ?? ''}
                          </span>
                        </div>
                        <div className="mt-1 text-sm font-semibold leading-snug text-slate-900">
                          {d.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {d.to}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                          <span className="max-w-full truncate">{d.cargo}</span>
                          {d.weightT != null && <span>{d.weightT} т</span>}
                          {d.rate != null && <span className="font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽</span>}
                          {toBase != null && <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: {toBase} км</span>}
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
                            {d.status === 'active' && d.stage === 'full' && !planned && (
                              <Button size="sm" className="h-7 w-full text-[11px]" disabled={candidates.length === 0} onClick={() => setPlanDeal(d)}>
                                <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />Назначить водителя
                              </Button>
                            )}
                            {planned && (
                              <Button size="sm" variant="outline" className="h-7 w-full text-[11px]" onClick={() => onOpenTrip?.(planned.tripId)}>
                                <Truck className="mr-1 h-3 w-3" aria-hidden />Карточка рейса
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
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_BOARD }} aria-hidden />
                        <span className="font-mono text-xs font-bold text-slate-900">{l.atiId != null ? `ATI ${l.atiId}` : (l.cargoNumber ?? l.loadId.slice(0, 8))}</span>
                        <span className="rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-bold text-violet-700" title="Груз с закрытой площадки — бесплатный канал ATI.SU">
                          с площадки
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-semibold leading-snug text-slate-900">
                        {l.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {l.to}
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
                  Пусто: заявок нет{boardsSync?.enabled ? ', грузы площадок не сняты' : ', канал площадок выключен (режим «Площадки»)'}. Включите
                  канал площадок или отправьте встречное предложение на ATI.SU.
                </div>
              )}
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-200 bg-white">
              <ZoneMapView markers={atiMap.markers} flows={atiMap.flows} minZoom={4} cluster />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_FULL }} aria-hidden />в силе — ждёт водителя</span>
              <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded border-b border-dashed" style={{ borderColor: C_PRELIM }} aria-hidden />предварительная — документы не обменяны</span>
              <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: C_PLANNED }} aria-hidden />назначен состав</span>
              <span className="inline-flex items-center gap-1"><span className="h-0.5 w-4 rounded border-b border-dashed" style={{ borderColor: C_BOARD }} aria-hidden />с площадки — можно взять в заявки</span>
              <span className="inline-flex items-center gap-1" title="Клик по карточке слева — точки мигают синим (погрузка) и бирюзовым (выгрузка)">
                <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_LOAD }} aria-hidden />выбранное — мигает синим
              </span>
              <span className="ml-auto text-slate-400">без координат: {visible.filter((d) => !resolveGeoPoint(d.from) || !resolveGeoPoint(d.to)).length}</span>
            </div>
          </div>
        </div>
      )}

      {/* ——— режим «Площадки»: грузы с закрытых площадок + состояние бесплатного канала ——— */}
      {viewMode === 'boards' && (
        <div className="space-y-4">
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardContent className="space-y-2.5 p-3.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Users className="h-4 w-4 text-slate-400" aria-hidden />
                  Канал площадок
                  {boardsSync ? (
                    boardsSync.charged ? (
                      <Pill className="bg-red-100 text-red-700" title="ATI списал деньги за канал — съём отключён автоматически; включайте только разобравшись в тарификации">
                        <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />обнаружено списание
                      </Pill>
                    ) : boardsSync.enabled ? (
                      <Pill className="bg-emerald-100 text-emerald-700" title="Съём работает; баланс проверяется до и после каждого съёма">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />включён · бесплатно
                      </Pill>
                    ) : (
                      <Pill className="bg-slate-100 text-slate-600">выключен</Pill>
                    )
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>площадок: <b className="text-slate-900">{boardsInfo.length}</b></span>
                  <span>грузов: <b className="text-slate-900">{liveLoads.length}</b>{removedLoads.length > 0 && <span className="text-slate-400"> · снято с площадок: {removedLoads.length}</span>}</span>
                  {boardsSync?.lastSyncAt && <span>съём: {fmtDateTime(boardsSync.lastSyncAt)}</span>}
                  {boardsSync?.balanceRub != null && (
                    <span className="font-medium text-emerald-700" title="Баланс ATI.SU на момент последнего съёма — списаний за канал нет">
                      баланс: {boardsSync.balanceRub.toLocaleString('ru-RU')} ₽ · списаний нет
                    </span>
                  )}
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={boardsSync?.enabled ? 'outline' : 'default'}
                    className="h-8"
                    disabled={busy === 'boards-toggle'}
                    onClick={() => void runBoardsAction('boards-toggle', { action: 'settings', enabled: !boardsSync?.enabled }, boardsSync?.enabled ? 'Канал площадок выключен' : 'Канал площадок включён')}
                    title={boardsSync?.enabled ? 'Остановить съём грузов с площадок' : 'Включить бесплатный съём грузов с закрытых площадок'}
                  >
                    {busy === 'boards-toggle' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                    {boardsSync?.enabled ? 'Выключить канал' : 'Включить канал'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={busy === 'boards-sync'}
                    onClick={() => void runBoardsAction('boards-sync', { action: 'sync' }, 'Съём площадок выполнен')}
                    title="Снять грузы с закрытых площадок сейчас (бесплатно)"
                  >
                    {busy === 'boards-sync' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
                    Снять сейчас
                  </Button>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600" title="Как часто платформа сама снимает грузы площадок (выдача ATI запоминается на 15 минут)">
                    съём каждые
                    <select
                      className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs"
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
                Фирма состоит в закрытых группах грузовладельцев — ATI.SU отдаёт их грузы по API бесплатно
                (общая биржа в поиск не входит). Проверено живым токеном: чтение выдачи не списывает денег;
                страховка — баланс читается до и после каждого съёма, при списании канал отключается сам.
                Грузы приходят «сами», как встречные заявки: смотрите, выбирайте, берите в заявки.
              </div>
            </CardContent>
          </Card>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">Груз</th>
                  <th className="px-3 py-2 font-medium">Направление и условия</th>
                  <th className="px-3 py-2 font-medium">Площадка</th>
                  <th className="px-3 py-2 font-medium">Погрузка</th>
                  <th className="px-3 py-2 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody className={boardsLoading && boardLoads.length === 0 ? 'opacity-60' : undefined}>
                {boardLoads.map((l) => {
                  const claimed = claimedLoadIds.has(l.loadId)
                  const toBase = kmBetween(l.to, basePoint)
                  return (
                    <tr
                      key={l.id}
                      className={`border-b border-slate-100 last:border-0 transition-colors ${l.removedAt ? 'bg-slate-50/70 text-slate-400' : flashIds.has(`load:${l.loadId}`) ? 'animate-in fade-in bg-violet-50/70' : 'hover:bg-slate-50/60'}`}
                    >
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <div className="font-mono text-xs text-slate-500">
                          {l.atiId != null ? `ATI ${l.atiId}` : (l.cargoNumber ?? l.loadId.slice(0, 10))}
                        </div>
                        {l.offerCount != null && (
                          <div className="text-[11px] text-slate-400" title="Встречных предложений на бирже">откликов: {l.offerCount}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className={`font-semibold ${l.removedAt ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                          {l.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {l.to}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                          <span className="max-w-56 truncate">{l.cargo}</span>
                          {l.weightT != null && <span>{l.weightT} т</span>}
                          {l.km != null && <span>~{l.km} км</span>}
                          {l.rate != null && <span className="font-semibold text-slate-700">{l.rate.toLocaleString('ru-RU')} ₽{l.perKm != null ? ` (~${l.perKm} ₽/км)` : ''}</span>}
                          {toBase != null && (
                            <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: <b className="text-slate-600">{toBase} км</b></span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top text-xs">
                        {l.boardName ? (
                          <div className="max-w-44 truncate font-medium text-violet-700" title={`Закрытая площадка: «${l.boardName}»`}>«{l.boardName}»</div>
                        ) : (
                          <div className="text-slate-400">—</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-600">
                        {l.loadDateFrom ?? '—'}{l.loadDateTo ? `–${l.loadDateTo}` : ''}
                        {l.removedAt && <div className="text-[11px] text-amber-700" title={fmtDateTime(l.removedAt)}>снят с площадки</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {claimed && !l.removedAt && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700" title="Груз уже в заявках — см. реестр">
                              <UserRoundCheck className="h-3 w-3" aria-hidden />в заявках
                            </span>
                          )}
                          {!l.removedAt && !claimed && (
                            <>
                              <Button
                                size="sm"
                                className="h-7 text-xs"
                                disabled={busy === `claim-${l.loadId}`}
                                onClick={() => void runBoardsAction(`claim-${l.loadId}`, { action: 'claim', loadId: l.loadId }, 'Груз с площадки взят в заявки')}
                                title="Создать заявку (предварительное согласование) со значком «с площадки» — заявка закрепится за вами"
                              >
                                {busy === `claim-${l.loadId}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />}
                                Взять в заявки
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => openBoardOnAti(l)}
                                title="Открыть биржу грузов ATI.SU в новой вкладке — город погрузки уйдёт в буфер обмена"
                              >
                                <ExternalLink className="mr-1 h-3 w-3" aria-hidden />На биржу
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {!boardsLoading && boardLoads.length === 0 && !boardsError && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center">
                      <div className="mx-auto max-w-md space-y-1.5">
                        <div className="text-sm font-medium text-slate-700">Грузов с площадок пока нет</div>
                        <div className="text-xs leading-relaxed text-slate-500">
                          {boardsSync?.enabled
                            ? 'Канал включён — ближайший съём принесёт грузы. Нажмите «Снять сейчас», чтобы не ждать.'
                            : 'Канал выключен. Включите его — грузы с закрытых площадок, где состоит фирма, будут приходить сами и бесплатно.'}
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {boardsLoading && boardLoads.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-400">Загружаем грузы с площадок…</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {boardsInfo.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-slate-500">
              <span className="font-medium text-slate-600">Площадки фирмы:</span>
              {boardsInfo.map((b) => (
                <span key={b.id} className="rounded-full bg-slate-100 px-2 py-px text-slate-600" title={`${b.contentCount} грузов на площадке`}>
                  {b.name.trim()} · {b.contentCount}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Реестр заявок биржи (режим «Реестр») */}
      {viewMode === 'list' && (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 font-medium">Заказ</th>
              <th className="px-3 py-2 font-medium">Направление и груз</th>
              <th className="px-3 py-2 font-medium">Грузовладелец</th>
              <th className="px-3 py-2 font-medium">Погрузка</th>
              <th className="px-3 py-2 font-medium">Состояние</th>
              <th className="px-3 py-2 font-medium">Водитель / рейс</th>
              <th className="px-3 py-2 text-right font-medium">Действия</th>
            </tr>
          </thead>
          <tbody className={loading && visible.length === 0 ? 'opacity-60' : undefined}>
            {visible.map((d) => {
              const planned = plannedByDealId.get(d.id) ?? null
              const stage = STAGE_META[d.stage] ?? STAGE_META.preliminary
              const flash = flashIds.has(d.id)
              const toBase = kmBetween(d.to, basePoint)
              const mineOrFree = !d.ownerId || d.ownerId === me?.id
              const canClaim = me?.role === 'logist' && !d.ownerId && d.status === 'active'
              return (
                <tr
                  key={d.id}
                  className={`border-b border-slate-100 last:border-0 transition-colors ${flash ? 'animate-in fade-in bg-emerald-50/70' : 'hover:bg-slate-50/60'}`}
                >
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="font-mono text-xs text-slate-500">
                      {d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 12)}
                    </div>
                    <div className="text-[11px] text-slate-400">{fmtDateTime(d.createdAt)}</div>
                    <span
                      className={`mt-1 inline-block rounded-full px-1.5 py-px text-[10px] font-bold ${sourceBadgeClass(d.source)}`}
                      title={
                        d.source === 'board'
                          ? 'Заявка началась с груза на закрытой площадке — бесплатный канал ATI.SU'
                          : d.source === 'webhook'
                            ? 'Встречное предложение принято — прислано вебхуком биржи мгновенно'
                            : d.source === 'auto'
                              ? 'Встречное предложение принято — снято из ATI.SU API по расписанию'
                              : d.source === 'demo'
                                ? 'Демо-приём канала'
                                : 'Согласовано вручную'
                      }
                    >
                      {SOURCE_LABEL[d.source ?? ''] ?? d.source ?? ''}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="font-semibold text-slate-900">{d.from} → {d.to}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="max-w-56 truncate">{d.cargo}</span>
                      {d.weightT != null && <span>{d.weightT} т</span>}
                      {d.km != null && <span>~{d.km} км</span>}
                      {d.rate != null && <span className="font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽</span>}
                      {toBase != null && <span title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки: {toBase} км</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top text-xs">
                    <div className="max-w-44 truncate font-medium text-slate-800" title={d.carrierFirm}>{d.carrierFirm}</div>
                    {d.contactName && <div className="text-slate-500">{d.contactName}</div>}
                    {d.contactPhone && (
                      <CallButton phone={d.contactPhone} name={d.contactName ?? d.carrierFirm} withLabel={false} className="h-6 w-6 p-0" />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-600">
                    {d.loadDateFrom ?? '—'}{d.loadDateTo ? `–${d.loadDateTo}` : ''}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    {d.status === 'cancelled' ? (
                      <DotWord dot="bg-red-500">Отменена</DotWord>
                    ) : (
                      <DotWord dot={stage.dot}>{stage.label}</DotWord>
                    )}
                    {/* логист-владелец: профили заявок закрыты; свою видно по имени, чужие — не попадают в реестр */}
                    {d.ownerName && d.ownerId === me?.id && (
                      <div className="mt-1 text-[10px] font-semibold text-emerald-700" title="Вы ведёте эту заявку">ведёте вы</div>
                    )}
                    {!mineOrFree && (
                      <div className="mt-1 text-[10px] text-slate-400" title={`Заявку ведёт ${d.ownerName}`}>ведёт {d.ownerName ?? 'другой логист'}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top text-xs">
                    {planned ? (
                      <>
                        <div className="font-medium text-slate-800">{planned.driverName ?? '—'}</div>
                        <DotWord dot={planned.status === 'completed' ? 'bg-emerald-600' : 'bg-violet-500'}>
                          {planned.status === 'completed' ? 'обратка выполнена' : planned.legType === 'return' ? 'обратное плечо в работе' : 'рейс в работе'}
                        </DotWord>
                      </>
                    ) : (
                      <DotWord dot="bg-slate-400">{d.status === 'cancelled' ? '—' : 'ждёт назначения'}</DotWord>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {canClaim && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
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
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={busy === `docs-${d.id}`}
                          onClick={() => void runDealAction(`docs-${d.id}`, { action: 'docs', dealId: d.id }, 'Заявка вступила в силу')}
                          title="Документы с грузовладельцем обменяны — заявка вступает в силу"
                        >
                          {busy === `docs-${d.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileSignature className="mr-1 h-3 w-3" />}
                          Документы
                        </Button>
                      )}
                      {d.status === 'active' && d.stage === 'full' && !planned && mineOrFree && (
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          disabled={candidates.length === 0}
                          onClick={() => setPlanDeal(d)}
                          title="Назначить водителя и состав — заказ станет плечом рейса в «Планировании»"
                        >
                          <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />
                          Назначить водителя
                        </Button>
                      )}
                      {planned && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => onOpenTrip?.(planned.tripId)}
                            title="Карточка рейса в «Заказах»"
                          >
                            <Truck className="mr-1 h-3 w-3" aria-hidden />Рейс
                          </Button>
                          {mineOrFree && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs text-slate-500"
                              disabled={busy === `unplan-${d.id}`}
                              onClick={() => void runDealAction(`unplan-${d.id}`, { action: 'unplan', dealId: d.id }, 'Груз снят с состава')}
                            >
                              Снять
                            </Button>
                          )}
                        </>
                      )}
                      {d.status === 'active' && mineOrFree && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-slate-400 hover:text-red-600"
                          disabled={busy === `cancel-${d.id}`}
                          onClick={() => void runDealAction(`cancel-${d.id}`, { action: 'cancel', dealId: d.id, reason: 'Договорённость не состоялась' }, 'Заявка отменена')}
                          title="Отменить заявку (плечо снимается с плана)"
                        >
                          {busy === `cancel-${d.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Отменить'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
            {!loading && visible.length === 0 && !error && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center">
                  <div className="mx-auto max-w-md space-y-1.5">
                    <div className="text-sm font-medium text-slate-700">Заявок с биржи пока нет</div>
                    <div className="text-xs leading-relaxed text-slate-500">
                      Отправьте встречное предложение на ATI.SU (когда грузовладелец его примет, заявка придёт сама:
                      вебхук — мгновенно, съём API — каждые 5 с) или возьмите груз с закрытой площадки —
                      режим «Площадки» рядом.
                    </div>
                  </div>
                </td>
              </tr>
            )}
            {loading && visible.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-400">Загружаем реестр заявок…</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {visible.length > 0 && viewMode === 'list' && (
        <p className="px-1 text-[11px] leading-relaxed text-slate-400">
          Стадии: «Предварительное» — договорённость есть, документы ещё не обменяны; после «Документов» заявка в силе —
          назначайте водителя. Значок «с площадки» — заявка началась с груза закрытой площадки, «встречное …» —
          грузовладелец принял наше встречное предложение. Профили заявок закрыты: логист видит свои и новые,
          чужие — нет (администрация видит все). «До точки» — расстояние выгрузки до закреплённой точки профиля ({basePoint}).
        </p>
      )}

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
