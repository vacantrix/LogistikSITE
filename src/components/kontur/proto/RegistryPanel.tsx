'use client'

/**
 * «Реестр» — таблица объединённого раздела «Исполнение рейсов» (бывший
 * отдельный раздел «Реестр рейсов и заказов» — объединён по директиве
 * «показывались статусы и при клике открывалась карточка рейса», как у
 * привлечённого транспорта).
 *
 * Директивы реестра (пакет правок):
 *  — ПОЛНЫЙ ПОРЯДОК СТАТУСОВ: каждая строка несёт хронологию (когда и какой
 *    статус был принят, единые коды 10–97) — компактный трек чипов-гиперссылок;
 *    клик по чипу И по статусу строки открывает карточку, где та же
 *    хронология целиком (данные /api/registry-logs);
 *  — КЛИК ПО ЗАКАЗУ ВСЕГДА ОТКРЫВАЕТ КАРТОЧКУ: строка рейса — карточку рейса
 *    (мини-карта, водитель с фото, тягач, прицеп, плечи, документы, логи),
 *    чип заказа в строке — карточку его рейса, строка заявки без рейса —
 *    карточку заявки (OrderView: тот же каркас, состав «не назначен»);
 *  — УДАЛЕНИЕ В АРХИВ: рейс или заявку можно удалить (мягкое удаление,
 *    deletedAt) — строка уходит во вкладку «Архив», откуда восстанавливается.
 *    Рейс архивируется вместе со своими заказами.
 *
 * Данные — /api/state (как у всех панелей раздела) + /api/registry-logs
 * (хронологии) + /api/registry-archive (архив); живое автообновление —
 * пульс платформы + шина WS через KonturWorkspace.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Archive, ArchiveRestore, Camera, CameraOff, Eye, Inbox, MapPin, Package, RotateCcw, Search, Trash2, Truck, UserX,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { IoButtons } from '@/components/platform/io-buttons'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/kontur/ui/table'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import {
  ACK_LABELS, TRIP_STATUS_LABELS, STATUS_LABELS,
} from '@/lib/kontur/constants'
import type { Leg, Order, StateResponse, TrailItem, Trip } from '@/lib/kontur/client-types'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { UNIFIED_STATUSES, unifiedCodeOfOwnOrder, unifiedBackhaulPhase } from '@/lib/unified-codes'
import { DotWord, Pill } from './bits'
import { StatusTrail } from './status-trail'
import { TripView } from './TripView'
import { OrderView } from './OrderView'
import { apiFetch as fetch } from '@/lib/kontur/base-path'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

// Фильтр единого списка: стадия работы (заявки без рейса считаются работой);
// «Архив» — удалённые из реестра строки (мягкое удаление, deletedAt)
type RowFilter = 'all' | 'active' | 'done' | 'cancelled' | 'archive'

const ROW_FILTERS: { value: RowFilter; label: string; hint: string }[] = [
  { value: 'all', label: 'Все', hint: 'Все рейсы и заявки собственного транспорта в одном списке' },
  { value: 'active', label: 'В работе', hint: 'Заявки без состава (ждут «Планирования») и рейсы в работе (активные и черновики)' },
  { value: 'done', label: 'Завершён', hint: 'Завершённые рейсы — их заказы выполнены, документы закрываются в бухгалтерии' },
  { value: 'cancelled', label: 'Отменён', hint: 'Отменённые рейсы' },
  { value: 'archive', label: 'Архив', hint: 'Удалённые из реестра рейсы и заявки: здесь их можно посмотреть и восстановить' },
]

// Точка-и-слово статуса рейса и подтверждения водителя (цвет несёт точка)
const TRIP_STATUS_META: Record<string, string> = {
  draft: 'bg-slate-400',
  active: 'bg-sky-500',
  completed: 'bg-emerald-600',
  cancelled: 'bg-red-500',
}
const ACK_META: Record<string, { dot: string; tone?: 'warning' | 'danger' }> = {
  pending: { dot: 'bg-amber-500', tone: 'warning' },
  acknowledged: { dot: 'bg-emerald-500' },
  problem: { dot: 'bg-red-500', tone: 'danger' },
}

/** Порядок единого реестра: заказы без рейса (требуют работы) → активные рейсы →
 *  черновики → завершённые → отменённые; внутри группы — новые выше старых */
const TRIP_RANK: Record<string, number> = { active: 1, draft: 2, completed: 3, cancelled: 4 }

const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Маршрут рейса: от погрузки первого плеча до выгрузки последнего */
function tripRoute(t: Trip): { from: string; to: string; legs: number } {
  const legs = [...t.legs].sort((a, b) => a.seq - b.seq)
  return { from: legs[0]?.loadPoint ?? '—', to: legs[legs.length - 1]?.unloadPoint ?? '—', legs: legs.length }
}

/** цель подтверждения удаления в архив */
type DeleteTarget = { kind: 'trip' | 'order'; id: string; title: string; warning?: string }

export function RegistryPanel({ state, onChanged, onOpenPlanning, initialQuery }: {
  state: StateResponse
  /** обновление состояния после действий в карточке (drill-down) */
  onChanged: () => void
  /** переход в раздел «Планирование» (кнопка карточки заявки): поиск по номеру */
  onOpenPlanning: (number: string) => void
  /** поиск от нейросети (ai-links → filters): применяется по ts */
  initialQuery?: { q: string; ts: number } | null
}) {
  const { toast } = useToast()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RowFilter>('all')
  const [tripViewId, setTripViewId] = useState<string | null>(null)
  const [orderViewId, setOrderViewId] = useState<string | null>(null)
  // хронологии статусов: /api/registry-logs (trips + orders)
  const [logs, setLogs] = useState<{ trips: Record<string, TrailItem[]>; orders: Record<string, TrailItem[]> }>({ trips: {}, orders: {} })
  // архив: удалённые строки (рейсы с составом + заявки)
  const [archive, setArchive] = useState<{ trips: Trip[]; orders: Order[] }>({ trips: [], orders: [] })
  const [confirmDelete, setConfirmDelete] = useState<DeleteTarget | null>(null)
  const [busy, setBusy] = useState(false)

  // поиск от нейросети: применяется при каждом переходе с фильтром (ts растёт)
  useEffect(() => {
    if (!initialQuery?.q || initialQuery.q === query) return
    setQuery(initialQuery.q)
  }, [initialQuery?.ts])

  // хронологии статусов — тянутся тем же пульсом, что /api/state
  const loadLogs = useCallback(async () => {
    try {
      const res = await fetch('/api/registry-logs')
      if (res.ok) setLogs(await res.json())
    } catch { /* хронологии не критичны для списка — покажем без треков */ }
  }, [])
  useEffect(() => { void loadLogs() }, [loadLogs, state.trips, state.orders])

  // архив — читается при открытой вкладке «Архив» и после каждого действия
  const loadArchive = useCallback(async () => {
    try {
      const res = await fetch('/api/registry-archive')
      if (res.ok) setArchive(await res.json())
    } catch { /* архив недоступен — вкладка покажет пусто */ }
  }, [])
  useEffect(() => { if (filter === 'archive') void loadArchive() }, [filter, loadArchive, state.trips, state.orders])

  // карта заказ → связанный рейс (плечо несёт orderId): заказы со статусом
  // «Новый» рейса не имеют — они и есть строки-заказы единого реестра
  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])
  const q = query.trim().toLowerCase()
  const orderNumberById = useMemo(() => new Map(state.orders.map((o) => [o.id, o.number])), [state.orders])
  const orderNumberOf = (id: string): string => orderNumberById.get(id) ?? ''
  const orderByLeg = (leg: Leg): Order | undefined => (leg.orderId ? state.orders.find((o) => o.id === leg.orderId) : undefined)

  /** архивные заявки: у тех, что ехали в архивном рейсе, клик открывает карточку рейса */
  const archivedTripIdByOrder = useMemo(() => {
    const map = new Map<string, string>()
    for (const t of archive.trips) {
      for (const leg of t.legs) {
        if (leg.orderId && !map.has(leg.orderId)) map.set(leg.orderId, t.id)
      }
    }
    return map
  }, [archive.trips])

  /** заказы без рейса — строки-заявки (сверху, требуют работы) */
  const freeOrders = useMemo(() => {
    const list = state.orders.filter((o) => orderDisplayStatus(o, tripByOrder.get(o.id)) === 'new')
    return list
      .filter((o) => {
        if (!q) return true
        return orderHay(o, tripByOrder.get(o.id)).includes(q)
      })
      .sort((a, b) => (a.loadDatePlan ?? '').localeCompare(b.loadDatePlan ?? '') || a.number.localeCompare(b.number))
  }, [state.orders, tripByOrder, q])

  /** рейсы со своими заказами (каждое плечо с orderId — чип в строке) */
  const trips = useMemo(() => {
    const list = state.trips.filter((t) => {
      if (filter !== 'all') {
        if (filter === 'active' && t.status !== 'active' && t.status !== 'draft') return false
        if (filter === 'done' && t.status !== 'completed') return false
        if (filter === 'cancelled' && t.status !== 'cancelled') return false
      }
      if (!q) return true
      const route = tripRoute(t)
      const hay = [
        t.driver?.fullName, t.vehicle?.plate, t.vehicle?.brand, t.trailer?.plate,
        route.from, route.to, ...t.legs.flatMap((l) => [l.loadPoint, l.unloadPoint]),
        ...t.legs.flatMap((l) => (l.orderId ? [orderNumberOf(l.orderId)] : [])),
        TRIP_STATUS_LABELS[t.status],
      ].filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
    return list.sort((a, b) =>
      (TRIP_RANK[a.status] ?? 9) - (TRIP_RANK[b.status] ?? 9) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [state.trips, filter, q, orderNumberById])

  // счётчики фильтров: заказы без рейса считаются «в работе»
  const counts = useMemo(() => {
    const c = new Map<RowFilter, number>()
    for (const t of state.trips) {
      const f: RowFilter = t.status === 'active' || t.status === 'draft' ? 'active'
        : t.status === 'completed' ? 'done'
          : t.status === 'cancelled' ? 'cancelled' : 'all'
      c.set('all', (c.get('all') ?? 0) + 1)
      if (f !== 'all') c.set(f, (c.get(f) ?? 0) + 1)
    }
    for (const o of state.orders) {
      if (orderDisplayStatus(o, tripByOrder.get(o.id)) !== 'new') continue
      c.set('all', (c.get('all') ?? 0) + 1)
      c.set('active', (c.get('active') ?? 0) + 1)
    }
    c.set('archive', archive.trips.length + archive.orders.length)
    return c
  }, [state.trips, state.orders, tripByOrder, archive])

  const showOrders = filter === 'all' || filter === 'active'

  // ——— карточка рейса / карточка заявки: drill-down внутри реестра ———
  if (tripViewId) {
    return <TripView tripId={tripViewId} state={state} onChanged={() => { onChanged(); void loadLogs() }} onBack={() => setTripViewId(null)} backLabel="К реестру" />
  }
  const orderView = orderViewId ? state.orders.find((o) => o.id === orderViewId) : null
  if (orderView) {
    return (
      <OrderView
        order={orderView}
        state={state}
        trail={logs.orders[orderView.id]}
        onBack={() => setOrderViewId(null)}
        onOpenPlanning={() => onOpenPlanning(orderView.number)}
        backLabel="К реестру"
      />
    )
  }

  // ——— удаление в архив / восстановление ———
  async function archiveDelete() {
    if (!confirmDelete) return
    setBusy(true)
    try {
      const res = await fetch('/api/registry-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', kind: confirmDelete.kind, id: confirmDelete.id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
      toast({
        title: confirmDelete.kind === 'trip' ? 'Рейс удалён в архив' : 'Заявка удалена в архив',
        description: data?.archivedOrders ? `Вместе с рейсом заархивировано заказов: ${data.archivedOrders}. Восстановить — вкладка «Архив»` : 'Восстановить можно во вкладке «Архив»',
      })
      setConfirmDelete(null)
      onChanged()
      void loadArchive()
    } catch (e) {
      toast({ title: 'Удаление не выполнено', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  async function archiveRestore(kind: 'trip' | 'order', id: string, title: string) {
    setBusy(true)
    try {
      const res = await fetch('/api/registry-archive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', kind, id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Восстановлено', description: `${title} вернулся из архива в реестр` })
      onChanged()
      void loadArchive()
    } catch (e) {
      toast({ title: 'Восстановление не выполнено', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  /** спросить подтверждение удаления рейса в архив */
  function askDeleteTrip(t: Trip) {
    const route = tripRoute(t)
    const warning = t.status === 'active'
      ? 'Рейс ещё в работе: водитель и техника продолжат числиться занятыми. Обычно в архив удаляют завершённые и отменённые рейсы.'
      : undefined
    setConfirmDelete({
      kind: 'trip',
      id: t.id,
      title: `Рейс ${route.from} → ${route.to} · ${t.driver?.fullName ?? 'состав не назначен'}`,
      warning,
    })
  }

  /** спросить подтверждение удаления заявки в архив */
  function askDeleteOrder(o: Order) {
    setConfirmDelete({
      kind: 'order',
      id: o.id,
      title: `Заявка №${o.number} · ${o.customer}`,
      warning: 'Заявка ещё без состава (в «Планировании»); после удаления она исчезнет из рабочих разделов.',
    })
  }

  const filtered = filter !== 'all' || query.trim()

  return (
    <div className="space-y-4">
      {/* Поиск и выгрузка единого реестра: рейсы и заказы выгружаются по отдельности */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск: номер заказа, водитель, ТС, маршрут…"
              aria-label="Поиск по реестру"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          {filtered && (
            <Button size="sm" variant="ghost" className="h-9" onClick={() => { setFilter('all'); setQuery('') }}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" />Сбросить
            </Button>
          )}
          <IoButtons dataset="own-registry-orders" label="Выгрузить заказы" size="sm" />
          <IoButtons dataset="own-registry-trips" label="Выгрузить рейсы" size="sm" />
        </div>
      </div>

      {/* Фильтры единого списка: стадия работы, а не тип объекта */}
      <Tabs value={filter} onValueChange={(v) => setFilter(v as RowFilter)}>
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          {ROW_FILTERS.map((f) => (
            <TabsTrigger key={f.value} value={f.value} title={f.hint} className="gap-1.5 data-[state=active]:bg-white">
              {f.value === 'archive' && <Archive className="h-3.5 w-3.5" aria-hidden />}
              {f.value !== 'all' && f.value !== 'archive' && (
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${f.value === 'active' ? 'bg-sky-500' : f.value === 'done' ? 'bg-emerald-600' : 'bg-red-500'}`}
                  aria-hidden
                />
              )}
              {f.label}
              <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">
                {counts.get(f.value) ?? 0}
              </Badge>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="p-0">
          <div className={`max-h-[62vh] overflow-auto ${THIN_SCROLL}`}>
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-white shadow-[0_1px_0_0_#e2e8f0]">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[110px]">Дата</TableHead>
                  <TableHead className="w-[130px]">Объект</TableHead>
                  <TableHead>Маршрут</TableHead>
                  <TableHead className="whitespace-nowrap">Состав</TableHead>
                  <TableHead>Заказы · грузы</TableHead>
                  <TableHead className="whitespace-nowrap">Пробег · документы</TableHead>
                  <TableHead>Статус</TableHead>
                  <TableHead className="min-w-[220px]">Статусы · логи</TableHead>
                  <TableHead className="w-[90px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* ——— ВКЛАДКА «АРХИВ»: удалённые строки — посмотреть и восстановить ——— */}
                {filter === 'archive' && (
                  <>
                    {archive.trips
                      .filter((t) => !q || [
                        t.driver?.fullName, t.vehicle?.plate, tripRoute(t).from, tripRoute(t).to,
                        ...t.legs.flatMap((l) => [l.loadPoint, l.unloadPoint]),
                      ].filter(Boolean).join(' ').toLowerCase().includes(q))
                      .map((t) => (
                        <TableRow key={`at-${t.id}`} className="bg-amber-50/30">
                          <TableCell className="whitespace-nowrap font-mono text-xs text-slate-500">{fmtDate(t.deletedAt)}</TableCell>
                          <TableCell>
                            <Pill className="bg-slate-100 text-slate-600" title="Рейс в архиве реестра — клик открывает карточку">
                              <Archive className="h-3 w-3" aria-hidden />Рейс
                            </Pill>
                          </TableCell>
                          <TableCell>
                            <div className="text-xs text-slate-700" title={`${tripRoute(t).from} → ${tripRoute(t).to}`}>
                              <span className="block max-w-[170px] truncate">{tripRoute(t).from}</span>
                              <span className="block max-w-[170px] truncate">{tripRoute(t).to}</span>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div className="text-sm text-slate-800">{t.driver?.fullName ?? <span className="text-slate-400">—</span>}</div>
                            <div className="font-mono text-xs text-slate-600">{t.vehicle?.plate ?? '—'}{t.trailer ? ` · ${t.trailer.plate}` : ''}</div>
                          </TableCell>
                          <TableCell className="text-xs text-slate-500">{TRIP_STATUS_LABELS[t.status] ?? t.status}</TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-slate-400">—</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <UnifiedCodeBadge code={t.status === 'completed' ? 95 : t.status === 'cancelled' ? 97 : 70} />
                              <DotWord dot={TRIP_STATUS_META[t.status] ?? 'bg-slate-400'}>{TRIP_STATUS_LABELS[t.status] ?? t.status}</DotWord>
                            </span>
                          </TableCell>
                          <TableCell>
                            <StatusTrail items={logs.trips[t.id] ?? []} compact onOpen={() => setTripViewId(t.id)} />
                          </TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="icon" variant="ghost"
                                className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                onClick={() => setTripViewId(t.id)}
                                aria-label="Карточка рейса в архиве"
                                title="Карточка рейса"
                              >
                                <Eye className="h-4 w-4" aria-hidden />
                              </Button>
                              <Button
                                size="icon" variant="ghost"
                                className="h-8 w-8 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
                                onClick={() => void archiveRestore('trip', t.id, `Рейс ${tripRoute(t).from} → ${tripRoute(t).to}`)}
                                disabled={busy}
                                aria-label="Восстановить рейс из архива"
                                title="Вернуть рейс из архива в реестр"
                              >
                                <ArchiveRestore className="h-4 w-4" aria-hidden />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    {archive.orders
                      .filter((o) => !q || [o.number, o.customer, o.loadPoint, o.unloadPoint].filter(Boolean).join(' ').toLowerCase().includes(q))
                      .map((o) => {
                        const archivedTrip = archivedTripIdByOrder.get(o.id)
                        return (
                          <TableRow key={`ao-${o.id}`} className="bg-amber-50/30">
                            <TableCell className="whitespace-nowrap font-mono text-xs text-slate-500">{fmtDate(o.updatedAt)}</TableCell>
                            <TableCell>
                              <Pill className="bg-slate-100 text-slate-600" title="Заявка в архиве реестра">
                                <Archive className="h-3 w-3" aria-hidden />Заявка
                              </Pill>
                              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900">{o.number}</div>
                            </TableCell>
                            <TableCell>
                              <div className="text-xs text-slate-700">
                                <span className="block max-w-[170px] truncate" title={o.loadPoint}>{o.loadPoint}</span>
                                <span className="block max-w-[170px] truncate" title={o.unloadPoint}>{o.unloadPoint}</span>
                              </div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs text-slate-400">— не назначен</TableCell>
                            <TableCell>
                              <div className="truncate text-sm text-slate-700" title={`${o.customer} · ${o.product}`}>{o.customer}</div>
                              <div className="truncate text-xs text-slate-500" title={o.product}>{o.product}</div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-slate-800">{o.tariff ? `${o.tariff.toLocaleString('ru-RU')} ₽` : '—'}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                <UnifiedCodeBadge code={30} />
                                <DotWord dot={UNIFIED_STATUSES[30].dot}>{UNIFIED_STATUSES[30].label}</DotWord>
                              </span>
                            </TableCell>
                            <TableCell>
                              <StatusTrail
                                items={logs.orders[o.id] ?? []}
                                compact
                                onOpen={() => (archivedTrip ? setTripViewId(archivedTrip) : undefined)}
                              />
                            </TableCell>
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1">
                                {archivedTrip ? (
                                  <Button
                                    size="icon" variant="ghost"
                                    className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                    onClick={() => setTripViewId(archivedTrip)}
                                    aria-label="Карточка рейса заявки в архиве"
                                    title="Карточка рейса (заявка ехала этим рейсом)"
                                  >
                                    <Eye className="h-4 w-4" aria-hidden />
                                  </Button>
                                ) : (
                                  <Button
                                    size="icon" variant="ghost"
                                    className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                    onClick={() => {
                                      const live = state.orders.find((x) => x.id === o.id)
                                      if (live) setOrderViewId(o.id)
                                      else toast({ title: 'Заявка в архиве', description: 'Карточка доступна для заявок реестра' })
                                    }}
                                    aria-label="Карточка заявки"
                                    title="Карточка заявки"
                                  >
                                    <Eye className="h-4 w-4" aria-hidden />
                                  </Button>
                                )}
                                <Button
                                  size="icon" variant="ghost"
                                  className="h-8 w-8 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
                                  onClick={() => void archiveRestore('order', o.id, `Заявка №${o.number}`)}
                                  disabled={busy}
                                  aria-label="Восстановить заявку из архива"
                                  title="Вернуть заявку из архива в реестр"
                                >
                                  <ArchiveRestore className="h-4 w-4" aria-hidden />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    {archive.trips.length === 0 && archive.orders.length === 0 && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={9} className="py-10 text-center text-sm font-medium text-slate-600">
                          Архив пуст — удалённые из реестра рейсы и заявки появятся здесь
                        </TableCell>
                      </TableRow>
                    )}
                  </>
                )}

                {/* ——— заказы без рейса: строки-заявки, ждут состава —
                    (клик — карточка заявки; состав назначается в «Планировании») ——— */}
                {filter !== 'archive' && showOrders && freeOrders.map((o) => (
                  <TableRow
                    key={`order-${o.id}`}
                    tabIndex={0}
                    aria-label={`Открыть карточку заявки ${o.number}`}
                    title="Клик открывает карточку заявки: мини-карта, полная информация, статусы и логи. Назначить состав — кнопкой в карточке"
                    className="cursor-pointer transition-colors hover:bg-slate-50 focus-visible:bg-slate-100 focus-visible:outline-none"
                    onClick={() => setOrderViewId(o.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOrderViewId(o.id) } }}
                  >
                    <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{fmtDate(o.loadDatePlan)}</TableCell>
                    <TableCell>
                      <Pill className="bg-sky-50 text-sky-700" title="Заявка ещё без рейса — ждёт водителя, тягач и прицеп; назначается в разделе «Планирование»">
                        <Package className="h-3 w-3" aria-hidden />Заявка
                      </Pill>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900">{o.number}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-xs text-slate-700" title={o.loadPoint}>
                        <Truck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                        <span className="max-w-[170px] truncate">{o.loadPoint}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-slate-700" title={o.unloadPoint}>
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                        <span className="max-w-[170px] truncate">{o.unloadPoint}</span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-400">— не назначен</TableCell>
                    <TableCell className="max-w-[220px]">
                      <div className="truncate text-sm text-slate-700" title={`${o.customer} · ${o.product}`}>{o.customer}</div>
                      <div className="truncate text-xs text-slate-500" title={o.product}>{o.product}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-slate-800">
                      {o.tariff ? `${o.tariff.toLocaleString('ru-RU')} ₽` : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setOrderViewId(o.id) }}
                        title="Открыть карточку заявки — статусы и логи, полная информация"
                        className="inline-flex items-center gap-1 rounded-sm underline decoration-dotted decoration-slate-300 underline-offset-4 hover:decoration-slate-500 focus-visible:outline-2 focus-visible:outline-blue-400"
                      >
                        {/* единая система статусов: 30 — подбор экипажа (заказ без рейса) */}
                        <UnifiedCodeBadge code={30} />
                        <DotWord dot={UNIFIED_STATUSES[30].dot}>{UNIFIED_STATUSES[30].label}</DotWord>
                      </button>
                    </TableCell>
                    <TableCell>
                      <StatusTrail items={logs.orders[o.id] ?? []} compact onOpen={() => setOrderViewId(o.id)} />
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon" variant="ghost"
                          className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                          onClick={() => setOrderViewId(o.id)}
                          aria-label={`Карточка заявки ${o.number}`}
                          title="Карточка заявки"
                        >
                          <Eye className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          size="icon" variant="ghost"
                          className="h-8 w-8 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          onClick={() => askDeleteOrder(o)}
                          aria-label={`Удалить заявку ${o.number} в архив`}
                          title="Удалить в архив — восстановление во вкладке «Архив»"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}

                {/* ——— рейсы: заказы едут плечами внутри своего рейса ——— */}
                {filter !== 'archive' && trips.map((t) => {
                  const route = tripRoute(t)
                  const km = t.legs.reduce((n, l) => n + (l.kmFact ?? l.kmPlan ?? 0), 0)
                  const docsPending = t.legs.filter((l) => l.docsPending).length
                  const docsLost = t.legs.filter((l) => l.docsLost).length
                  const ack = ACK_META[t.ackStatus] ?? ACK_META.acknowledged
                  const tripCode = unifiedCodeOfOwnOrder(
                    'planned', t.status, t.ackStatus,
                    t.legs.find((l) => l.type === 'main')?.status ?? 'assigned',
                    t.status === 'completed',
                    unifiedBackhaulPhase(
                      t.status,
                      t.legs.find((l) => l.type === 'main')?.status,
                      t.waitingReturn,
                      t.legs.filter((l) => l.type === 'return').map((l) => l.status),
                    ),
                  )
                  return (
                    <TableRow
                      key={t.id}
                      tabIndex={0}
                      aria-label={`Открыть карточку рейса: ${t.driver?.fullName ?? 'состав не назначен'}`}
                      className="cursor-pointer transition-colors hover:bg-slate-50 focus-visible:bg-slate-100 focus-visible:outline-none"
                      onClick={() => setTripViewId(t.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTripViewId(t.id) } }}
                    >
                      <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{fmtDate(t.createdAt)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Pill className="bg-slate-100 text-slate-700" title="Рейс собственного парка — клик открывает карточку">
                            <Truck className="h-3 w-3" aria-hidden />Рейс
                          </Pill>
                          {route.legs > 1 && (
                            <span className="text-[10px] text-slate-400" title="Число плеч рейса">{route.legs} плеча</span>
                          )}
                          {t.waitingReturn && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" title="Ожидает возврата на базу" aria-hidden />}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 text-xs text-slate-700" title={`${route.from} → ${route.to}`}>
                          <Truck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                          <span className="max-w-[150px] truncate">{route.from}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-slate-700" title={`${route.from} → ${route.to}`}>
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                          <span className="max-w-[150px] truncate">{route.to}</span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="text-sm text-slate-800">{t.driver?.fullName ?? <span className="text-slate-400">—</span>}</div>
                        <div className="font-mono text-xs text-slate-600" title={`${t.vehicle?.brand ?? ''} ${t.vehicle?.plate ?? ''}${t.trailer ? ` · прицеп ${t.trailer.plate}` : ''}`}>
                          {t.vehicle?.plate ?? '—'}
                          {t.trailer ? ` · ${t.trailer.plate}` : ''}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-[240px] flex-wrap gap-1">
                          {[...t.legs].sort((a, b) => a.seq - b.seq).map((leg) => {
                            const o = orderByLeg(leg)
                            return o ? (
                              <button
                                key={leg.id}
                                type="button"
                                className="rounded-full bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-800 transition-colors hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                                title={`${o.customer} · ${o.product}${leg.status !== 'completed' && leg.status !== 'cancelled' ? ` · ${STATUS_LABELS[leg.status] ?? leg.status}` : ''} — откроется карточка рейса`}
                                onClick={(e) => { e.stopPropagation(); setTripViewId(t.id) }}
                              >
                                №&thinsp;{o.number}
                              </button>
                            ) : leg.cargoSource === 'ati' || leg.dealId ? (
                              <Pill key={leg.id} className="bg-violet-100 text-violet-700" title="Плечо груза с биржи ATI.SU — сделка в разделе ATI.SU">ATI.SU</Pill>
                            ) : null
                          })}
                          {t.legs.every((l) => !l.orderId && l.cargoSource !== 'ati' && !l.dealId) && (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="tabular-nums text-slate-700">{km ? `${km.toLocaleString('ru-RU')} км` : '—'}</div>
                        {docsPending + docsLost > 0 && (
                          <div className="mt-0.5 flex items-center gap-1.5">
                            {docsPending > 0 && (
                              <Pill className="bg-amber-50 text-amber-700" title="Фото документов ожидается от водителя">
                                <Camera className="h-3 w-3" />{docsPending}
                              </Pill>
                            )}
                            {docsLost > 0 && (
                              <Pill className="bg-red-50 text-red-700" title="Документы утрачены — нужен разбор">
                                <CameraOff className="h-3 w-3" />{docsLost}
                              </Pill>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-col items-start gap-0.5">
                          {/* статус — гиперссылка: клик открывает карточку рейса */}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setTripViewId(t.id) }}
                            title="Открыть карточку рейса — хронология статусов, плечи, документы"
                            className="inline-flex items-center gap-1 rounded-sm underline decoration-dotted decoration-slate-300 underline-offset-4 hover:decoration-slate-500 focus-visible:outline-2 focus-visible:outline-blue-400"
                          >
                            {/* код единой системы статусов: 3x-я серия собственного парка */}
                            <UnifiedCodeBadge code={tripCode} />
                            <DotWord dot={TRIP_STATUS_META[t.status] ?? 'bg-slate-400'} tone={t.status === 'cancelled' ? 'danger' : undefined}>
                              {TRIP_STATUS_LABELS[t.status] ?? t.status}
                            </DotWord>
                          </button>
                          {t.status === 'active' && t.ackStatus === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-xs leading-tight text-slate-500">
                              <UserX className="h-3 w-3" aria-hidden />{ACK_LABELS[t.ackStatus]}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusTrail items={logs.trips[t.id] ?? []} compact onOpen={() => setTripViewId(t.id)} />
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="icon" variant="ghost"
                            className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                            onClick={() => setTripViewId(t.id)}
                            aria-label={`Карточка рейса: ${t.driver?.fullName ?? t.vehicle?.plate ?? ''}`}
                            title="Карточка рейса"
                          >
                            <Eye className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            size="icon" variant="ghost"
                            className="h-8 w-8 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            onClick={() => askDeleteTrip(t)}
                            aria-label="Удалить рейс в архив"
                            title="Удалить в архив — восстановление во вкладке «Архив»"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}

                {filter !== 'archive' && showOrders && freeOrders.length === 0 && trips.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={9} className="py-10 text-center text-sm font-medium text-slate-600">
                      Рейсов и заказов по фильтру нет
                    </TableCell>
                  </TableRow>
                )}
                {filter !== 'archive' && !showOrders && trips.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={9} className="py-10 text-center text-sm font-medium text-slate-600">
                      Рейсов по фильтру нет
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Подтверждение удаления в архив */}
      <Dialog open={confirmDelete !== null} onOpenChange={(open) => { if (!open) setConfirmDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Удалить в архив реестра?</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm text-slate-700">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-medium">{confirmDelete?.title}</div>
            <p>
              Строка исчезнет из рабочих разделов (Планирование, Доставка готовой продукции, Исполнение рейсов,
              мониторинг) и появится во вкладке «Архив» — там её можно посмотреть и восстановить.
            </p>
            {confirmDelete?.warning && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800">
                <Inbox className="mr-1 inline h-4 w-4" aria-hidden />
                {confirmDelete.warning}
              </div>
            )}
            {confirmDelete?.kind === 'trip' && (
              <p className="text-xs text-slate-500">Вместе с рейсом архивируются его заказы (если их не везёт другой рейс).</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>Отмена</Button>
            <Button variant="destructive" onClick={() => void archiveDelete()} disabled={busy}>
              <Trash2 className="mr-1 h-4 w-4" aria-hidden />Удалить в архив
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Поисковое «сено» строки заказа: номера, контрагенты, маршрут, состав */
function orderHay(o: Order, link?: { trip: Trip }): string {
  return [
    o.number, o.externalId, o.customer, o.product, o.loadPoint, o.unloadPoint,
    link?.trip.driver?.fullName, link?.trip.vehicle?.plate,
  ].filter(Boolean).join(' ').toLowerCase()
}
