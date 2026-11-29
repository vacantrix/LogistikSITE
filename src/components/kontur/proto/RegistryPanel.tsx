'use client'

/**
 * «Реестр рейсов и заказов» — сводный реестр собственного транспорта (зеркало
 * реестров привлечённого транспорта): два вида внутри раздела — «Рейсы» (все
 * рейсы парка; клик по строке — карточка рейса) и «Заказы» (все заказы 1С;
 * клик — рабочий раздел «Заказы» с поиском по номеру). Один поиск, статусы
 * с счётчиками, без рабочих действий: реестр отвечает на вопрос «что было и
 * что есть», работа — в «Заказах» и «Планировании».
 *
 * Данные — тот же /api/state, что у всех панелей контура: живое автообновление
 * приходит само (пульс платформы + шина WS через KonturWorkspace).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  Camera, CameraOff, Eye, Inbox, MapPin, RotateCcw, Search, Truck, UserX,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { IoButtons } from '@/components/platform/io-buttons'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/kontur/ui/table'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  ACK_LABELS, ORDER_STATUS_META, TRIP_STATUS_LABELS, STATUS_LABELS,
  type OrderDisplayStatus,
} from '@/lib/kontur/constants'
import { fmtDateTime } from '@/lib/kontur/client-types'
import type { StateResponse, Trip } from '@/lib/kontur/client-types'
import { orderDisplayStatus, tripLinksByOrder, ORDER_RANK } from '@/lib/kontur/order-display'
import { DotWord, InfoTip, Pill } from './bits'
import { TripView } from './TripView'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

// Вид реестра: запоминается, как вид «Планирования» — вернулись и там же
const VIEW_KEY = 'aemz.ownregistry.view'
type View = 'trips' | 'orders'

type TripFilter = 'all' | 'active' | 'completed' | 'cancelled' | 'draft'
type OrderFilter = 'all' | OrderDisplayStatus

// Подсказки табов статусов (по наведению — вместо постоянных надписей)
const TRIP_FILTERS: { value: TripFilter; label: string; hint: string }[] = [
  { value: 'all', label: 'Все рейсы', hint: 'Все рейсы собственного парка' },
  { value: 'active', label: 'Активен', hint: 'Рейсы в работе — состав назначен и выполняет план' },
  { value: 'completed', label: 'Завершён', hint: 'Рейсы закрыты — документы закрываются в 1С' },
  { value: 'cancelled', label: 'Отменён', hint: 'Отменённые рейсы' },
  { value: 'draft', label: 'Черновик', hint: 'Рейсы, ещё не отправленные водителю' },
]

const ORDER_FILTERS: { value: OrderFilter; label: string; hint: string }[] = [
  { value: 'all', label: 'Все заказы', hint: 'Все заказы собственного транспорта' },
  { value: 'new', label: ORDER_STATUS_META.new.label, hint: 'Пришли из 1С и ждут проверки логиста' },
  { value: 'ready_to_plan', label: ORDER_STATUS_META.ready_to_plan.label, hint: 'Проверены — можно назначать состав' },
  { value: 'planned', label: ORDER_STATUS_META.planned.label, hint: 'Состав назначен — ожидает подтверждения водителя и выезда' },
  { value: 'in_trip', label: ORDER_STATUS_META.in_trip.label, hint: 'Рейсы выполняются — детали на карточках рейсов' },
  { value: 'done', label: ORDER_STATUS_META.done.label, hint: 'Рейсы завершены — документы закрываются' },
  { value: 'quarantine', label: ORDER_STATUS_META.quarantine.label, hint: 'Пришли с ошибкой — требуют исправления в 1С' },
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

/** Порядок реестра рейсов: активные сверху, затем завершённые и отменённые;
 *  внутри группы — новые выше старых */
const TRIP_RANK: Record<string, number> = { active: 0, draft: 1, completed: 2, cancelled: 3 }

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

export function RegistryPanel({ state, onChanged, onOpenOrder, initialQuery }: {
  state: StateResponse
  /** обновление состояния после действий в карточке рейса (drill-down) */
  onChanged: () => void
  /** открыть заказ в рабочем разделе «Заказы»: поиск по номеру */
  onOpenOrder: (number: string) => void
  /** поиск от нейросети (ai-links → filters): применяется по ts */
  initialQuery?: { q: string; ts: number } | null
}) {
  const [view, setView] = useState<View>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'orders' ? 'orders' : 'trips' } catch { return 'trips' }
  })
  const [query, setQuery] = useState('')
  const [tripFilter, setTripFilter] = useState<TripFilter>('all')
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all')
  const [tripViewId, setTripViewId] = useState<string | null>(null)

  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, view) } catch { /* приватный режим */ }
  }, [view])

  // поиск от нейросети: применяется при каждом переходе с фильтром (ts растёт)
  useEffect(() => {
    if (!initialQuery?.q || initialQuery.q === query) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- разовый переход нейросети с фильтром, состояние — поиск строки
    setQuery(initialQuery.q)
  }, [initialQuery?.ts])

  // карта заказ → рейс и общий поиск: один источник для обоих видов
  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])
  const q = query.trim().toLowerCase()

  // ——— Рейсы: фильтры и поиск ———
  const trips = useMemo(() => {
    const list = state.trips.filter((t) => {
      if (tripFilter !== 'all' && t.status !== tripFilter) return false
      if (!q) return true
      const route = tripRoute(t)
      const hay = [
        t.driver?.fullName, t.vehicle?.plate, t.vehicle?.brand, t.trailer?.plate,
        route.from, route.to, ...t.legs.flatMap((l) => [l.loadPoint, l.unloadPoint]),
        TRIP_STATUS_LABELS[t.status],
      ].filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
    return list.sort((a, b) =>
      (TRIP_RANK[a.status] ?? 9) - (TRIP_RANK[b.status] ?? 9) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [state.trips, tripFilter, q])

  // ——— Заказы: фильтры и поиск (тот же порядок, что рабочий реестр) ———
  const orders = useMemo(() => {
    const list = state.orders.filter((o) => {
      const link = tripByOrder.get(o.id)
      if (orderFilter !== 'all' && orderDisplayStatus(o, link) !== orderFilter) return false
      if (!q) return true
      const hay = [
        o.number, o.externalId, o.customer, o.product, o.loadPoint, o.unloadPoint,
        link?.trip.driver?.fullName, link?.trip.vehicle?.plate,
      ].filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
    return list.sort((a, b) =>
      ORDER_RANK[orderDisplayStatus(a, tripByOrder.get(a.id))] - ORDER_RANK[orderDisplayStatus(b, tripByOrder.get(b.id))])
  }, [state.orders, tripByOrder, orderFilter, q])

  const tripCounts = useMemo(() => {
    const c = new Map<string, number>()
    for (const t of state.trips) c.set(t.status, (c.get(t.status) ?? 0) + 1)
    return c
  }, [state.trips])
  const orderCounts = useMemo(() => {
    const c = new Map<OrderDisplayStatus, number>()
    for (const o of state.orders) {
      const d = orderDisplayStatus(o, tripByOrder.get(o.id))
      c.set(d, (c.get(d) ?? 0) + 1)
    }
    return c
  }, [state.orders, tripByOrder])

  // ——— карточка рейса: drill-down внутри реестра (как в «Заказах») ———
  if (tripViewId) {
    return <TripView tripId={tripViewId} state={state} onChanged={onChanged} onBack={() => setTripViewId(null)} backLabel="К реестру" />
  }

  const filtered = tripFilter !== 'all' || orderFilter !== 'all' || query.trim()

  return (
    <div className="space-y-4">
      {/* Вид реестра + поиск — единая строка, общий поиск на оба вида */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Вид реестра">
            {([['trips', 'Рейсы', state.trips.length], ['orders', 'Заказы', state.orders.length]] as const).map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => setView(value)}
                className={`rounded-md px-3 py-1.5 text-sm transition-colors ${view === value ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {label}
                {'\u2009'}<span className="tabular-nums text-xs text-slate-400">{count}</span>
              </button>
            ))}
          </div>
          <label className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск: водитель, ТС, маршрут, номер…"
              aria-label="Поиск по реестру"
              className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          {filtered && (
            <Button size="sm" variant="ghost" className="h-9" onClick={() => { setTripFilter('all'); setOrderFilter('all'); setQuery('') }}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" />Сбросить
            </Button>
          )}
          {/* выгрузка текущего вида реестра: рейсы или заказы (Task: загрузка/выгрузка) */}
          <IoButtons
            dataset={view === 'trips' ? 'own-registry-trips' : 'own-registry-orders'}
            label={view === 'trips' ? 'Выгрузить рейсы' : 'Выгрузить заказы'}
          />
        </div>
      </div>

      {/* ——— Вид «Рейсы»: один ряд = один рейс парка ——— */}
      {view === 'trips' && (
        <>
          <Tabs value={tripFilter} onValueChange={(v) => setTripFilter(v as TripFilter)}>
            <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
              {TRIP_FILTERS.map((f) => (
                <TabsTrigger
                  key={f.value}
                  value={f.value}
                  title={f.hint}
                  className="gap-1.5 data-[state=active]:bg-white"
                >
                  {f.value !== 'all' && (
                    <span className={`h-2 w-2 shrink-0 rounded-full ${TRIP_STATUS_META[f.value]}`} aria-hidden />
                  )}
                  {f.label}
                  <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">
                    {f.value === 'all' ? state.trips.length : tripCounts.get(f.value) ?? 0}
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
                      <TableHead className="w-[120px]">Создан</TableHead>
                      <TableHead>Водитель</TableHead>
                      <TableHead className="whitespace-nowrap">Состав</TableHead>
                      <TableHead>Маршрут</TableHead>
                      <TableHead className="whitespace-nowrap">Пробег</TableHead>
                      <TableHead>Подтверждение</TableHead>
                      <TableHead>Документы</TableHead>
                      <TableHead>Статус</TableHead>
                      <TableHead className="w-[90px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trips.map((t) => {
                      const route = tripRoute(t)
                      const km = t.legs.reduce((n, l) => n + (l.kmFact ?? l.kmPlan ?? 0), 0)
                      const docsPending = t.legs.filter((l) => l.docsPending).length
                      const docsLost = t.legs.filter((l) => l.docsLost).length
                      const ack = ACK_META[t.ackStatus] ?? ACK_META.acknowledged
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
                          <TableCell className="text-slate-800">
                            <div className="flex items-center gap-1.5">
                              {t.waitingReturn && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" title="Ожидает возврата на базу" aria-hidden />}
                              {t.driver?.fullName ?? <span className="text-slate-400">—</span>}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div className="font-mono text-xs text-slate-600" title={`${t.vehicle?.brand ?? ''} ${t.vehicle?.plate ?? ''}${t.trailer ? ` · прицеп ${t.trailer.plate}` : ''}`}>
                              {t.vehicle?.plate ?? '—'}
                              {t.trailer ? ` · ${t.trailer.plate}` : ''}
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
                          <TableCell className="whitespace-nowrap tabular-nums text-slate-700">
                            {km ? `${km.toLocaleString('ru-RU')} км` : '—'}
                            {route.legs > 1 && <div className="text-[10px] text-slate-400">плечей: {route.legs}</div>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {t.status === 'active'
                              ? <DotWord dot={ack.dot} tone={ack.tone}>{ACK_LABELS[t.ackStatus]}</DotWord>
                              : <span className="text-sm text-slate-400">—</span>}
                          </TableCell>
                          <TableCell>
                            {docsPending + docsLost === 0
                              ? <span className="text-sm text-slate-400">—</span>
                              : (
                                <div className="flex items-center gap-2">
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
                            <DotWord dot={TRIP_STATUS_META[t.status] ?? 'bg-slate-400'} tone={t.status === 'cancelled' ? 'danger' : undefined}>
                              {TRIP_STATUS_LABELS[t.status] ?? t.status}
                            </DotWord>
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
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {trips.length === 0 && (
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
        </>
      )}

      {/* ——— Вид «Заказы»: один ряд = один заказ 1С ——— */}
      {view === 'orders' && (
        <>
          <Tabs value={orderFilter} onValueChange={(v) => setOrderFilter(v as OrderFilter)}>
            <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
              {ORDER_FILTERS.map((f) => (
                <TabsTrigger
                  key={f.value}
                  value={f.value}
                  title={f.hint}
                  className="gap-1.5 data-[state=active]:bg-white"
                >
                  {f.value !== 'all' && (
                    <span className={`h-2 w-2 shrink-0 rounded-full ${ORDER_STATUS_META[f.value].dot}`} aria-hidden />
                  )}
                  {f.label}
                  <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">
                    {f.value === 'all' ? state.orders.length : orderCounts.get(f.value) ?? 0}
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
                      <TableHead className="w-[130px]">Заказ</TableHead>
                      <TableHead>Заказчик</TableHead>
                      <TableHead className="max-w-[220px]">Продукция</TableHead>
                      <TableHead>Маршрут</TableHead>
                      <TableHead className="whitespace-nowrap">Погрузка</TableHead>
                      <TableHead className="whitespace-nowrap">Ставка</TableHead>
                      <TableHead>Рейс (состав)</TableHead>
                      <TableHead>Статус</TableHead>
                      <TableHead className="w-[90px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.map((o) => {
                      const link = tripByOrder.get(o.id)
                      const d = orderDisplayStatus(o, link)
                      const meta = ORDER_STATUS_META[d]
                      return (
                        <TableRow
                          key={o.id}
                          tabIndex={0}
                          aria-label={`Открыть заказ ${o.number} в разделе «Заказы»`}
                          title="Откроется рабочий раздел «Заказы» с поиском по этому номеру"
                          className="cursor-pointer transition-colors hover:bg-slate-50 focus-visible:bg-slate-100 focus-visible:outline-none"
                          onClick={() => onOpenOrder(o.number)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenOrder(o.number) } }}
                        >
                          <TableCell>
                            <div className="font-mono text-xs font-semibold text-slate-900">{o.number}</div>
                            <div className="truncate font-mono text-[10px] text-slate-400" title={o.externalId}>{o.externalId}</div>
                            {o.status === 'quarantine' && o.quarantineReason && (
                              <div className="mt-0.5 max-w-[120px] text-[10px] leading-tight text-orange-600" title={o.quarantineReason}>
                                {o.quarantineReason}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-slate-800">{o.customer}</TableCell>
                          <TableCell className="max-w-[220px]">
                            <div className="truncate text-sm text-slate-700" title={o.product}>{o.product}</div>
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
                          <TableCell className="whitespace-nowrap text-slate-700">{fmtDate(o.loadDatePlan)}</TableCell>
                          <TableCell className="whitespace-nowrap text-slate-800">
                            {o.tariff ? `${o.tariff.toLocaleString('ru-RU')} ₽` : '—'}
                          </TableCell>
                          <TableCell>
                            {link ? (
                              <div className="space-y-0.5">
                                <div className="text-sm font-medium text-slate-800">{link.trip.driver?.fullName}</div>
                                <div className="font-mono text-xs text-slate-600">
                                  {link.trip.vehicle?.plate}
                                  {link.trip.trailer ? ` · ${link.trip.trailer.plate}` : ''}
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">— не назначен</span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div className="flex flex-col items-start gap-0.5">
                              <DotWord dot={meta.dot}>{meta.label}</DotWord>
                              {d === 'planned' && link && link.trip.ackStatus === 'pending' && (
                                <span className="inline-flex items-center gap-1 text-xs leading-tight text-slate-500">
                                  <UserX className="h-3 w-3" aria-hidden />ожидает подтверждения
                                </span>
                              )}
                              {d === 'in_trip' && link && (
                                <span className="text-xs leading-tight text-slate-500">{STATUS_LABELS[link.leg.status] ?? link.leg.status}</span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="icon" variant="ghost"
                                className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                onClick={() => onOpenOrder(o.number)}
                                aria-label={`Открыть заказ ${o.number} в разделе «Заказы»`}
                                title="Открыть в «Заказах»"
                              >
                                <Inbox className="h-4 w-4" aria-hidden />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                    {orders.length === 0 && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={9} className="py-10 text-center text-sm font-medium text-slate-600">
                          Заказов по фильтру нет
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
