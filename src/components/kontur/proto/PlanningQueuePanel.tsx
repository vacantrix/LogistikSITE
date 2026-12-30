'use client'

/**
 * «ПЛАНИРОВАНИЕ» — отдельный раздел собственного транспорта: очередь заявок
 * «к плану» и назначение состава (директива пользователя).
 *
 * Поток работы:
 *  — заявки из «АЭМЗ ПОТОКА», распределённые логистом в собственный транспорт
 *    (а также заказы из файла и созданные вручную), падают СНАЧАЛА сюда —
 *    в очередь планирования (заказ без рейса, единый статус 30 «Подбор
 *    экипажа»);
 *  — к каждой заявке логист ставит ВОДИТЕЛЯ, ТЯГАЧ и ПРИЦЕП. Если водитель
 *    хотя бы один раз катался, система запоминает его последний рейс и
 *    автоматически подставляет тягач и прицеп из него (сменить можно —
 *    подстановка лишь значение по умолчанию; без рейсов — закрепление);
 *  — как только состав назначен, заявка покидает очередь и переходит
 *    в «Собственный транспорт» → «Доставка готовой продукции»: создаётся
 *    рейс с плечом, заказ — «Задание отправлено» (32), водителю в
 *    приложении уходит задание (подтверждение — SLA 30 минут).
 *
 * Карточки заявок — широкие, в 2 колонки; клик по карточке раскрывает
 * мини-карту маршрута. Действие назначения — прямо в карточке.
 * Данные — общий /api/state рабочего пространства (пульс 30 с + шина).
 */
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, CalendarDays, Inbox, Loader2, MapPin, Package, RotateCcw, Search,
  Truck, UserRound, X,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { EmptyState, KpiTile } from '@/components/platform/common'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { resolveGeoPoint } from '@/lib/geo-point'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import { autoCompositionOfDriver, autoCompositionSourceLabel, lastTripOfDriver } from '@/lib/kontur/last-composition'
import { authFetch } from '@/lib/kontur/session-token'
import { useToast } from '@/hooks/use-toast'
import type { Order, StateResponse } from '@/lib/kontur/client-types'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** откуда заявка пришла в очередь: метка источника на карточке */
function sourceMeta(o: Order): { label: string; chip: string } {
  if (o.source === 'intake' || o.source === 'api/intake') {
    return { label: 'АЭМЗ поток', chip: 'bg-violet-50 text-violet-700' }
  }
  if (o.source === 'manual') return { label: 'вручную', chip: 'bg-slate-100 text-slate-600' }
  return { label: o.source, chip: 'bg-slate-100 text-slate-600' }
}

export function PlanningQueuePanel({ state, onChanged, nowTick, initialQuery }: {
  state: StateResponse
  onChanged: () => void
  /** живое «сейчас» — для подсказок планирования */
  nowTick: number
  /** поиск от нейросети (ai-links → filters): применяется по ts */
  initialQuery?: { q: string; ts: number } | null
}) {
  const { toast } = useToast()
  const [q, setQ] = useState('')
  const [assignId, setAssignId] = useState<string | null>(null)
  /** раскрытые карточки: клик по карточке показывает мини-карту маршрута */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())

  // поиск от нейросети: применяется при каждом переходе с фильтром (ts растёт)
  useEffect(() => {
    if (!initialQuery?.q || initialQuery.q === q) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- разовый переход нейросети с фильтром, состояние — поиск строки
    setQ(initialQuery.q)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery?.ts])

  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])

  /** очередь: заказы без рейса — заявки, ждущие водителя, тягача и прицепа */
  const queue = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return state.orders
      .filter((o) => orderDisplayStatus(o, tripByOrder.get(o.id)) === 'new')
      .filter((o) => {
        if (!needle) return true
        return [o.number, o.customer, o.product, o.loadPoint, o.unloadPoint]
          .filter(Boolean).join(' ').toLowerCase().includes(needle)
      })
      .sort((a, b) =>
        (a.loadDatePlan ?? '').localeCompare(b.loadDatePlan ?? '') || a.number.localeCompare(b.number))
  }, [state.orders, tripByOrder, q])

  // свободный парк для счётчиков: занят = активный рейс или черновик
  const busy = useMemo(() => {
    const ids = { drivers: new Set<string>(), vehicles: new Set<string>() }
    for (const t of state.trips) {
      if (t.status !== 'active' && t.status !== 'draft') continue
      ids.drivers.add(t.driverId)
      ids.vehicles.add(t.vehicleId)
    }
    return ids
  }, [state.trips])
  const freeDrivers = state.drivers.filter((d) => d.status === 'active' && !busy.drivers.has(d.id))
  const freeVehicles = state.vehicles.filter((v) => !v.isRepair && v.ownershipType !== 'HIRED' && !busy.vehicles.has(v.id))

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const assignOrder = assignId ? state.orders.find((o) => o.id === assignId) ?? null : null

  return (
    <div className="space-y-4">
      {/* ——— плитки-счётчики: заявки в очереди и свободный парк ——— */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <KpiTile
          value={queue.length}
          label="заявки в очереди"
          dot="bg-amber-500"
          icon={<UnifiedCodeBadge code={30} title="30 · Подбор экипажа — заявка ждёт водителя, тягач и прицеп" />}
          hint="Заявки из «АЭМЗ ПОТОКА» и файла, которым ещё не назначен состав"
        />
        <KpiTile
          value={freeDrivers.length}
          label="свободных водителей"
          dot="bg-emerald-500"
          hint={plural(freeDrivers.length, ['водитель', 'водителя', 'водителей']) + ' без активного рейса — можно назначать'}
        />
        <KpiTile
          value={freeVehicles.length}
          label="свободных тягачей"
          dot="bg-sky-500"
          hint="Собственный парк АЭМЗ без активного рейса и не в ремонте"
        />
        <KpiTile
          value={state.trips.filter((t) => t.status === 'active').length}
          label="рейсов в доставке"
          dot="bg-teal-600"
          icon={<UnifiedCodeBadge code={32} title="32 · Задание отправлено — назначенные составы едут в «Доставке готовой продукции»" />}
          hint="Составы в работе — раздел «Доставка готовой продукции»"
        />
      </div>

      {/* ——— быстрый поиск по очереди ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-2.5 p-3.5">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Поиск: номер заявки, клиент, груз, город…"
                className="h-9 pr-8 pl-8 text-sm"
                aria-label="Быстрый поиск по очереди планирования"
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
            {q && (
              <Button size="sm" variant="ghost" className="h-9 text-xs text-slate-500" onClick={() => setQ('')}>
                <RotateCcw className="mr-1 h-3 w-3" aria-hidden />Сбросить
              </Button>
            )}
          </div>
          {/* как работает раздел: поток заявок → состав → доставка */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">Как работает:</span>
            <span className="inline-flex items-center gap-1">
              <Inbox className="h-3 w-3 text-violet-500" aria-hidden />заявки из «АЭМЗ ПОТОКА» падают в планирование
            </span>
            <span className="inline-flex items-center gap-1">
              <UserRound className="h-3 w-3 text-emerald-600" aria-hidden />логист ставит водителя, тягач и прицеп
            </span>
            <span className="inline-flex items-center gap-1">
              <Truck className="h-3 w-3 text-teal-600" aria-hidden />заявка переходит в «Доставку готовой продукции»
            </span>
          </div>
        </CardContent>
      </Card>

      {/* ——— очередь: широкие карточки заявок в 2 колонки ——— */}
      {queue.length === 0 ? (
        state.orders.filter((o) => orderDisplayStatus(o, tripByOrder.get(o.id)) === 'new').length === 0 ? (
          <EmptyState
            icon={<Inbox className="h-8 w-8 text-slate-300" aria-hidden />}
            title="Очередь планирования пуста"
            hint="Заявки из «АЭМЗ ПОТОКА» для собственного транспорта появятся здесь — назначьте им водителя, тягач и прицеп"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
            <p className="font-medium text-slate-700">По запросу ничего не нашлось</p>
            <p className="text-xs text-slate-400">сбросьте поиск, чтобы увидеть все заявки очереди</p>
            <Button size="sm" variant="outline" onClick={() => setQ('')}>Сбросить поиск</Button>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {queue.map((o) => {
            const src = sourceMeta(o)
            const isOpen = expanded.has(o.id)
            return (
              <QueueCard
                key={o.id}
                order={o}
                sourceChip={src}
                expanded={isOpen}
                nowTick={nowTick}
                onToggle={() => toggleExpand(o.id)}
                onAssign={() => setAssignId(o.id)}
              />
            )
          })}
        </div>
      )}

      {/* ——— назначение состава: водитель + тягач + прицеп ——— */}
      {assignOrder && (
        <AssignDialog
          order={assignOrder}
          state={state}
          onClose={() => setAssignId(null)}
          onChanged={() => { setAssignId(null); onChanged() }}
        />
      )}
    </div>
  )
}

/** мини-карта маршрута заявки: погрузка → выгрузка */
function OrderMiniMap({ order, height = 190 }: { order: Order; height?: number }) {
  const from = resolveGeoPoint(order.loadPoint)
  const to = resolveGeoPoint(order.unloadPoint)
  const points: MiniPoint[] = []
  const missing: string[] = []
  if (from) {
    points.push({
      id: 'q-from', lat: from.lat, lng: from.lng, label: from.label,
      color: '#2563eb', icon: 'П', title: from.label, subtitle: 'погрузка',
      rows: [`погрузка: ${order.loadPoint}`, ...(order.loadDatePlan ? [`дата: ${fmtDate(order.loadDatePlan)}`] : [])],
    })
  } else if (order.loadPoint) missing.push(order.loadPoint)
  if (to) {
    points.push({
      id: 'q-to', lat: to.lat, lng: to.lng, label: to.label,
      color: '#0d9488', icon: 'В', title: to.label, subtitle: 'выгрузка',
      rows: [`выгрузка: ${order.unloadPoint}`],
    })
  } else if (order.unloadPoint) missing.push(order.unloadPoint)
  return (
    <PointsMiniMap
      points={points}
      flows={points.length === 2 ? [{ id: 'q-arc', fromId: 'q-from', toId: 'q-to', color: '#64748b', count: 1, dashed: true, title: `${order.loadPoint} → ${order.unloadPoint}` }] : []}
      height={height}
      missing={missing}
    />
  )
}

/** карточка заявки в очереди планирования */
function QueueCard({ order: o, sourceChip, expanded, nowTick, onToggle, onAssign }: {
  order: Order
  sourceChip: { label: string; chip: string }
  expanded: boolean
  nowTick: number
  onToggle: () => void
  onAssign: () => void
}) {
  const overdue = o.loadDatePlan ? new Date(o.loadDatePlan).getTime() < nowTick - 86_400_000 : false
  return (
    <Card className={`rounded-xl border-slate-200 shadow-sm transition-colors ${overdue ? 'border-red-200' : ''}`}>
      <CardContent className="p-4">
        {/* строка-заголовок: метка источника, номер, статус очереди */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[10px] font-semibold ${sourceChip.chip}`} title={`Источник заявки: ${sourceChip.label}`}>
            {sourceChip.label}
          </span>
          <span className="font-mono text-sm font-bold text-slate-900" title="Номер заявки">{o.number}</span>
          <span className="inline-flex h-5 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600" title="30 · Подбор экипажа — единый статус: состав ещё не назначен">
            <UnifiedCodeBadge code={30} />
            {UNIFIED_STATUSES[30].label}
          </span>
          <button
            type="button"
            onClick={onToggle}
            title={expanded ? 'Свернуть мини-карту маршрута' : 'Показать маршрут на мини-карте'}
            aria-label={expanded ? 'Свернуть мини-карту' : 'Показать мини-карту'}
            className="ml-auto grid h-7 w-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
          >
            <MapPin className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {/* маршрут — крупно: глаз сразу видит направление */}
        <div className="mt-2 text-sm font-semibold leading-snug text-slate-900">
          <span className="block truncate" title={o.loadPoint}>{o.loadPoint}</span>
          <span className="my-0.5 flex items-center gap-1.5 text-slate-400" aria-hidden>
            <span className="h-px flex-1 bg-slate-200" />
            <ArrowRight className="h-3 w-3" />
          </span>
          <span className="block truncate" title={o.unloadPoint}>{o.unloadPoint}</span>
        </div>

        {/* заявка: клиент, груз, дата, ставка */}
        <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600">
          <div className="truncate" title={`${o.customer} · ${o.product}`}>
            {o.customer || '—'} · {o.product || '—'}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-500">
            {o.loadDatePlan && (
              <span className={`inline-flex items-center gap-1 ${overdue ? 'font-semibold text-red-600' : ''}`} title={overdue ? 'Плановая дата погрузки прошла — заявка просрочена' : 'Плановая дата погрузки'}>
                <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                погрузка {fmtDate(o.loadDatePlan)}{overdue ? ' · просрочка' : ''}
              </span>
            )}
            {o.tariff != null && (
              <span className="inline-flex items-center gap-1" title="Ставка по заявке">
                <Package className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {o.tariff.toLocaleString('ru-RU')} ₽
              </span>
            )}
          </div>
        </div>

        {/* мини-карта маршрута: клик по карточке раскрывает */}
        {expanded && (
          <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
            <OrderMiniMap order={o} />
          </div>
        )}

        {/* действие: назначить водителя, тягач и прицеп */}
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button size="sm" onClick={onAssign}>
            <Truck className="h-3.5 w-3.5" aria-hidden />
            Назначить водителя, тягач и прицеп
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** диалог назначения состава на заявку: водитель + тягач + прицеп.
 *  Автоподстановка: если водитель уже катался — его тягач и прицеп
 *  из последнего рейса (можно сменить); иначе — закреплённый состав. */
function AssignDialog({ order, state, onClose, onChanged }: {
  order: Order
  state: StateResponse
  onClose: () => void
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [driverId, setDriverId] = useState('')
  const [vehicleId, setVehicleId] = useState('')
  const [trailerId, setTrailerId] = useState('')
  const [busy, setBusy] = useState(false)
  /** откуда подставлен состав — подсказка под селектами */
  const [hintFrom, setHintFrom] = useState<string | null>(null)

  // занятость парка: активные рейсы и черновики
  const busyIds = useMemo(() => {
    const ids = { drivers: new Set<string>(), vehicles: new Set<string>(), trailers: new Set<string>() }
    for (const t of state.trips) {
      if (t.status !== 'active' && t.status !== 'draft') continue
      ids.drivers.add(t.driverId)
      ids.vehicles.add(t.vehicleId)
      if (t.trailerId) ids.trailers.add(t.trailerId)
    }
    return ids
  }, [state.trips])

  const freeDrivers = state.drivers.filter((d) => d.status === 'active' && !busyIds.drivers.has(d.id))
  const freeVehicles = state.vehicles.filter((v) => !v.isRepair && v.ownershipType !== 'HIRED' && !busyIds.vehicles.has(v.id))
  const freeTrailers = state.trailers.filter((t) => !t.isRepair && !busyIds.trailers.has(t.id))

  // ——— АВТОПОДСТАНОВКА: выбрали водителя → его тягач/прицеп из последнего
  // рейса (водитель уже катался — система помнит), иначе закрепление.
  // Значение по умолчанию: логист всегда может сменить селектом.
  // Подставляем только ДОСТУПНУЮ технику — не в рейсе и не в ремонте
  // (сервер такое назначение всё равно отклонит) ———
  function pickDriver(id: string) {
    setDriverId(id)
    if (!id) { setVehicleId(''); setTrailerId(''); setHintFrom(null); return }
    const auto = autoCompositionOfDriver(state, id)
    if (auto) {
      const vehicleOk = freeVehicles.some((v) => v.id === auto.vehicleId)
        && !busyIds.vehicles.has(auto.vehicleId)
      const trailerOk = auto.trailerId && freeTrailers.some((t) => t.id === auto.trailerId)
        && !busyIds.trailers.has(auto.trailerId)
      setVehicleId(vehicleOk ? auto.vehicleId : '')
      setTrailerId(trailerOk ? (auto.trailerId ?? '') : '')
      if (!vehicleOk && !trailerOk) {
        setHintFrom(null)
      } else {
        setHintFrom(autoCompositionSourceLabel(state, id))
      }
    } else {
      setVehicleId('')
      setTrailerId('')
      setHintFrom('водитель ещё не катался и состав не закреплён — выберите тягач и прицеп')
    }
  }

  const lastTrip = driverId ? lastTripOfDriver(state, driverId) : null

  async function submit() {
    if (!driverId || !vehicleId) {
      toast({ title: 'Выберите водителя и тягач', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'plan', orderId: order.id, vehicleId, trailerId: trailerId || undefined, driverId }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast({ title: 'Назначение не выполнено', description: data?.error?.message, variant: 'destructive' })
        return
      }
      toast({
        title: 'Состав назначен — заявка ушла в доставку',
        description: `Заявка №${order.number} перешла в «Доставку готовой продукции»: рейс создан, водителю в приложении ушло задание (подтверждение — SLA 30 минут).`,
      })
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось назначить состав', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <Truck className="h-4 w-4 text-emerald-600" aria-hidden />
            Планирование: заявка №{order.number}
          </DialogTitle>
          <DialogDescription>
            Поставьте к заявке водителя, тягач и прицеп — состав подставится из последнего рейса
            водителя (если он уже катался), но его можно сменить. После назначения заявка перейдёт
            в «Доставку готовой продукции».
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-2xl">
            {/* заявка — краткая сводка */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-sm font-semibold text-slate-900">
                {order.loadPoint} <ArrowRight className="inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden /> {order.unloadPoint}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {order.customer} · {order.product}
                {order.loadDatePlan ? ` · погрузка ${fmtDate(order.loadDatePlan)}` : ''}
                {order.tariff != null ? ` · ${order.tariff.toLocaleString('ru-RU')} ₽` : ''}
              </div>
            </div>

            {/* состав: водитель + тягач + прицеп */}
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Состав на заявку
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Водитель *</Label>
                  <select
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500"
                    value={driverId}
                    onChange={(e) => pickDriver(e.target.value)}
                    aria-label="Водитель состава"
                  >
                    <option value="">— выберите —</option>
                    {freeDrivers.map((d) => {
                      const rode = state.trips.some((t) => t.driverId === d.id)
                      return (
                        <option key={d.id} value={d.id}>
                          {d.fullName}{rode ? '' : ' — ещё не катался'}
                        </option>
                      )
                    })}
                  </select>
                  {freeDrivers.length === 0 && (
                    <div className="text-[10px] leading-snug text-amber-700">Свободных водителей нет — все в рейсах</div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>Тягач *</Label>
                  <select
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500 disabled:bg-slate-100"
                    value={vehicleId}
                    onChange={(e) => setVehicleId(e.target.value)}
                    disabled={!driverId}
                    aria-label="Тягач состава"
                  >
                    <option value="">—</option>
                    {freeVehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} · {v.plate}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label>Прицеп</Label>
                  <select
                    className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500 disabled:bg-slate-100"
                    value={trailerId}
                    onChange={(e) => setTrailerId(e.target.value)}
                    disabled={!driverId}
                    aria-label="Прицеп состава"
                  >
                    <option value="">— без прицепа —</option>
                    {freeTrailers.map((t) => <option key={t.id} value={t.id}>{t.type} · {t.plate}</option>)}
                  </select>
                </div>
              </div>
              {/* подсказка автоподстановки: откуда взялся тягач и прицеп */}
              {driverId && (
                <div className="mt-2 text-[10px] leading-snug text-emerald-700" title={hintFrom ?? ''}>
                  {hintFrom
                    ? `Состав подставлен автоматически — ${hintFrom}. Можно сменить: подстановка лишь значение по умолчанию.`
                    : 'Выберите тягач и прицеп — у водителя нет истории рейсов и закрепления'}
                </div>
              )}
              {driverId && !vehicleId && (
                <div className="mt-1.5 text-[10px] leading-snug text-amber-700">
                  Для перехода заявки в «Доставку готовой продукции» выберите и тягач
                </div>
              )}
              {lastTrip && (
                <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                  последний рейс водителя: {lastTrip.vehicle?.plate ?? '—'}{lastTrip.trailer ? ` + ${lastTrip.trailer.plate}` : ''} · {fmtDate(lastTrip.createdAt)}
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <Button variant="outline" onClick={onClose}>Отмена</Button>
              <Button onClick={() => void submit()} disabled={busy || !driverId || !vehicleId}>
                {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
                Назначить и отправить в доставку
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

