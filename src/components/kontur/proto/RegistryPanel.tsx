'use client'

/**
 * «Реестр» — таблица объединённого раздела «Исполнение рейсов» (бывший
 * отдельный раздел «Реестр рейсов и заказов» — объединён по директиве
 * «показывались статусы и при клике открывалась карточка рейса», как у
 * привлечённого транспорта).
 *
 * Рейсы и заказы объединены в один список: строка = рейс (в ней видны его заказы
 * плечами — чипы с номерами) или заказ без рейса (заявка ждёт водителя,
 * тягач и прицеп в разделе «Планирование» — сверху списка как требующий
 * работы). Клик по строке рейса открывает карточку рейса (drill-down),
 * по строке заказа без рейса — раздел «Планирование» (там назначается
 * состав), по чипу заказа рейса — «Доставка готовой продукции» (строка
 * подсвечивается). Реестр отвечает на вопрос «что было и что есть»;
 * рабочие действия — в карточке рейса и «Планировании».
 *
 * Данные — тот же /api/state, что у всех панелей раздела: живое автообновление
 * приходит само (пульс платформы + шина WS через KonturWorkspace).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  Camera, CameraOff, Eye, Inbox, MapPin, Package, RotateCcw, Search, Truck, UserX,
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
  ACK_LABELS, TRIP_STATUS_LABELS, STATUS_LABELS,
} from '@/lib/kontur/constants'
import type { Leg, Order, StateResponse, Trip } from '@/lib/kontur/client-types'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { UNIFIED_STATUSES, unifiedCodeOfOwnOrder, unifiedBackhaulPhase } from '@/lib/unified-codes'
import { DotWord, Pill } from './bits'
import { TripView } from './TripView'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

// Фильтр единого списка: стадия работы (заявки без рейса считаются работой)
type RowFilter = 'all' | 'active' | 'done' | 'cancelled'

const ROW_FILTERS: { value: RowFilter; label: string; hint: string }[] = [
  { value: 'all', label: 'Все', hint: 'Все рейсы и заявки собственного транспорта в одном списке' },
  { value: 'active', label: 'В работе', hint: 'Заявки без состава (ждут «Планирования») и рейсы в работе (активные и черновики)' },
  { value: 'done', label: 'Завершён', hint: 'Завершённые рейсы — их заказы выполнены, документы закрываются в бухгалтерии' },
  { value: 'cancelled', label: 'Отменён', hint: 'Отменённые рейсы' },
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

export function RegistryPanel({ state, onChanged, onOpenOrder, onOpenQueueOrder, initialQuery }: {
  state: StateResponse
  /** обновление состояния после действий в карточке рейса (drill-down) */
  onChanged: () => void
  /** открыть заказ с рейсом в «Доставке готовой продукции»: поиск по номеру */
  onOpenOrder: (number: string) => void
  /** открыть заявку без рейса в разделе «Планирование»: поиск по номеру */
  onOpenQueueOrder?: (number: string) => void
  /** поиск от нейросети (ai-links → filters): применяется по ts */
  initialQuery?: { q: string; ts: number } | null
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RowFilter>('all')
  const [tripViewId, setTripViewId] = useState<string | null>(null)

  // поиск от нейросети: применяется при каждом переходе с фильтром (ts растёт)
  useEffect(() => {
    if (!initialQuery?.q || initialQuery.q === query) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- разовый переход нейросети с фильтром, состояние — поиск строки
    setQuery(initialQuery.q)
  }, [initialQuery?.ts])

  // карта заказ → связанный рейс (плечо несёт orderId): заказы со статусом
  // «Новый» рейса не имеют — они и есть строки-заказы единого реестра
  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])
  const q = query.trim().toLowerCase()
  const orderNumberById = useMemo(() => new Map(state.orders.map((o) => [o.id, o.number])), [state.orders])
  const orderNumberOf = (id: string): string => orderNumberById.get(id) ?? ''
  const orderByLeg = (leg: Leg): Order | undefined => (leg.orderId ? state.orders.find((o) => o.id === leg.orderId) : undefined)

  /** заказы без рейса — строки-заказы (сверху, требуют работы) */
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
    return c
  }, [state.trips, state.orders, tripByOrder])

  const showOrders = filter === 'all' || filter === 'active'

  // ——— карточка рейса: drill-down внутри реестра (как в «Заказах») ———
  if (tripViewId) {
    return <TripView tripId={tripViewId} state={state} onChanged={onChanged} onBack={() => setTripViewId(null)} backLabel="К реестру" />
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
              {f.value !== 'all' && (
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
                  <TableHead className="w-[90px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* ——— заказы без рейса: строки-заявки, ждут состава —
                    (клик — раздел «Планирование», там назначается состав) ——— */}
                {showOrders && freeOrders.map((o) => (
                  <TableRow
                    key={`order-${o.id}`}
                    tabIndex={0}
                    aria-label={`Открыть заявку ${o.number} в разделе «Планирование»`}
                    title="Откроется раздел «Планирование» — назначьте водителя, тягач и прицеп, заявка перейдёт в «Доставку готовой продукции»"
                    className="cursor-pointer transition-colors hover:bg-slate-50 focus-visible:bg-slate-100 focus-visible:outline-none"
                    onClick={() => (onOpenQueueOrder ?? onOpenOrder)(o.number)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (onOpenQueueOrder ?? onOpenOrder)(o.number) } }}
                  >
                    <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{fmtDate(o.loadDatePlan)}</TableCell>
                    <TableCell>
                      <Pill className="bg-sky-50 text-sky-700" title="Заявка ещё без рейса — ждёт водителя, тягач и прицеп в разделе «Планирование»">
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
                      <span className="flex items-center gap-1">
                        {/* единая система статусов: 30 — подбор экипажа (заказ без рейса) */}
                        <UnifiedCodeBadge code={30} />
                        <DotWord dot={UNIFIED_STATUSES[30].dot}>{UNIFIED_STATUSES[30].label}</DotWord>
                      </span>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="icon" variant="ghost"
                          className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                          onClick={() => (onOpenQueueOrder ?? onOpenOrder)(o.number)}
                          aria-label={`Открыть заявку ${o.number} в разделе «Планирование»`}
                          title="Открыть в «Планировании» — назначьте водителя, тягач и прицеп"
                        >
                          <Inbox className="h-4 w-4" aria-hidden />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}

                {/* ——— рейсы: заказы едут плечами внутри своего рейса ——— */}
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
                                title={`${o.customer} · ${o.product}${leg.status !== 'completed' && leg.status !== 'cancelled' ? ` · ${STATUS_LABELS[leg.status] ?? leg.status}` : ''} — откроется в «Доставке готовой продукции», строка подсветится`}
                                onClick={(e) => { e.stopPropagation(); onOpenOrder(o.number) }}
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
                          <span className="flex items-center gap-1">
                            {/* код единой системы статусов: 3x-я серия собственного парка
                                (30 подбор → 32 задание отправлено → 33 принято → 50+ исполнение,
                                81/82 — фазы обратного маршрута по плечам обратки) */}
                            <UnifiedCodeBadge
                              code={unifiedCodeOfOwnOrder(
                                'planned', t.status, t.ackStatus,
                                t.legs.find((l) => l.type === 'main')?.status ?? 'assigned',
                                t.status === 'completed',
                                unifiedBackhaulPhase(
                                  t.status,
                                  t.legs.find((l) => l.type === 'main')?.status,
                                  t.waitingReturn,
                                  t.legs.filter((l) => l.type === 'return').map((l) => l.status),
                                ),
                              )}
                            />
                            <DotWord dot={TRIP_STATUS_META[t.status] ?? 'bg-slate-400'} tone={t.status === 'cancelled' ? 'danger' : undefined}>
                              {TRIP_STATUS_LABELS[t.status] ?? t.status}
                            </DotWord>
                          </span>
                          {t.status === 'active' && t.ackStatus === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-xs leading-tight text-slate-500">
                              <UserX className="h-3 w-3" aria-hidden />{ACK_LABELS[t.ackStatus]}
                            </span>
                          )}
                        </div>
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

                {showOrders && freeOrders.length === 0 && trips.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={8} className="py-10 text-center text-sm font-medium text-slate-600">
                      Рейсов и заказов по фильтру нет
                    </TableCell>
                  </TableRow>
                )}
                {!showOrders && trips.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={8} className="py-10 text-center text-sm font-medium text-slate-600">
                      Рейсов по фильтру нет
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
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
