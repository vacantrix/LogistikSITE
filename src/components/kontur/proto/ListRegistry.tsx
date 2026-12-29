'use client'

/**
 * Блоки вида «Список» раздела «Распределение и поиск обратных рейсов» —
 * единый реестр источников (у каждой строки — метка, откуда она):
 *
 *  — ОЧЕРЕДЬ «К ПЛАНУ» (переехала из раздела «Планирование парка»):
 *    заказы АЭМЗ без рейса и заявки ATI.SU без состава. Действия:
 *    «Назначить состав» (диалог сделки ATI.SU — свободным составом или
 *    плечом к рейсу в работе) и «В план» (новый рейс в диалоге строки).
 *  — РЕЙСЫ В РАБОТЕ: компактная лента активных рейсов собственного парка —
 *    водитель, состав, маршрут текущего плеча, статус и метка источника
 *    (заказ АЭМЗ / груз ATI.SU); клик — карточка рейса (drill-down реестра).
 *
 * Зеркалит ленты подвкладки «Обратки» (плечи по дням) и раздела
 * «Исполнение рейсов»; рабочие действия — здесь же, без переходов.
 */
import { useMemo, useState } from 'react'
import {
  ArrowRight, ChevronDown, ChevronRight, ClipboardList, Inbox, Radar, Truck,
} from 'lucide-react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/ui/button'
import { STATUS_LABELS } from '@/lib/kontur/constants'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import { CallButton } from './CallButton'
import { PlanRowDialog } from './PlanRowDialog'
import { PlanDealDialog } from './PlanDealDialog'

const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

/** строка очереди: заказ без рейса либо сделка ATI.SU без состава */
interface QueueRow {
  key: string
  kind: 'order' | 'deal'
  title: string
  from: string
  to: string
  cargo: string
  weightT: number | null
  rate: number | null
  dateMs: number | null
  managerName: string | null
  managerPhone: string | null
  order?: StateResponse['orders'][number]
  deal?: AtiDealDto
}

/** очередь к плану: заказы без рейса + активные заявки ATI.SU без состава */
function buildQueue(state: StateResponse): QueueRow[] {
  const plannedOrderIds = new Set(state.trips.flatMap((t) => t.legs.map((l) => l.orderId).filter(Boolean)))
  const plannedDealIds = new Set(state.trips.flatMap((t) => t.legs.map((l) => l.dealId).filter(Boolean)))
  const out: QueueRow[] = []
  for (const o of state.orders) {
    if (plannedOrderIds.has(o.id)) continue
    out.push({
      key: `o-${o.id}`, kind: 'order', title: `заказ №${o.number}`,
      from: o.loadPoint, to: o.unloadPoint, cargo: o.product,
      weightT: null, rate: o.tariff ?? null,
      dateMs: o.loadDatePlan ? Date.parse(o.loadDatePlan) : null, managerName: null, managerPhone: null, order: o,
    })
  }
  for (const d of state.deals) {
    if (d.status !== 'active' || plannedDealIds.has(d.id)) continue
    out.push({
      key: `d-${d.id}`, kind: 'deal', title: `${d.cargoNumber ? `груз ${d.cargoNumber}` : 'заявка ATI.SU'} · ${d.carrierFirm}`,
      from: d.from, to: d.to, cargo: d.cargo,
      weightT: d.weightT, rate: d.rate,
      dateMs: null, managerName: d.contactName, managerPhone: d.contactPhone, deal: d,
    })
  }
  return out
}

/** ——— ОЧЕРЕДЬ «К ПЛАНУ» — заказы без рейса и заявки ATI.SU без состава ———
 *  единый реестр источников вида «Список»: у каждой строки метка (заказ /
 *  ATI.SU), действия — назначить состав или новый рейс в план */
export function PlanQueueBlock({ state, onChanged, nowTick, onOpenTrip, ordersOnly }: {
  state: StateResponse
  onChanged: () => void
  nowTick: number
  onOpenTrip?: (tripId: string) => void
  /** только заказы без рейса — без заявок ATI.SU (раздел «Доставка готовой
   *  продукции» показывает лишь своё; заявки биржи живут в «Обратных
   *  рейсах ATI.SU» — там стадия «ждут водителя») */
  ordersOnly?: boolean
}) {
  const [queueOpen, setQueueOpen] = useState(true)
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [rowDialog, setRowDialog] = useState<{ mode: 'create' } | null>(null)

  const queue = useMemo(
    () => (ordersOnly ? buildQueue(state).filter((r) => r.kind !== 'deal') : buildQueue(state)),
    [state, ordersOnly],
  )
  if (queue.length === 0 && !rowDialog && !planDeal) return null

  return (
    <>
      <Card>
        <CardContent className="p-3.5">
          <button
            type="button"
            onClick={() => setQueueOpen((v) => !v)}
            className="flex w-full items-center gap-2 text-left"
          >
            {queueOpen ? <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden /> : <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />}
            <Inbox className="h-4 w-4 text-amber-500" aria-hidden />
            <span className="text-sm font-bold text-slate-800">Очередь к плану</span>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
              {queue.length} {plural(queue.length, ['позиция', 'позиции', 'позиций'])}
            </span>
            <span className="ml-auto truncate text-xs text-slate-400">
              {ordersOnly ? 'заказы без рейса — назначьте состав, строка встанет в работу' : 'заказы без рейса и заявки ATI.SU без состава — назначьте состав, строка встанет в работу'}
            </span>
          </button>
          {queueOpen && (
            <div className="mt-2.5 space-y-1.5">
              {queue.map((r) => (
                <div key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 transition-colors hover:border-slate-300">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="flex items-baseline gap-1.5">
                      {/* метка источника строки реестра: заказ АЭМЗ или биржа */}
                      <span className={`inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[10px] font-semibold ${r.kind === 'deal' ? 'bg-violet-50 text-violet-700' : 'bg-blue-50 text-blue-700'}`}>
                        {r.kind === 'deal' ? 'ATI.SU' : 'заказ'}
                      </span>
                      <span className="truncate text-sm font-semibold text-slate-900" title={r.title}>{r.title}</span>
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {r.from} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {r.to}
                      {' · '}{r.cargo || '—'}{r.weightT != null ? ` · ${r.weightT} т` : ''}
                      {r.rate != null ? ` · ${r.rate.toLocaleString('ru-RU')} ₽` : ''}
                    </div>
                  </div>
                  {(r.managerName || r.managerPhone) && (
                    <div className="hidden min-w-0 basis-44 text-xs text-slate-500 md:block">
                      {r.managerName ?? '—'}{r.managerPhone ? ' · ' : ''}
                      {r.managerPhone && <span className="font-mono">{r.managerPhone}</span>}
                    </div>
                  )}
                  {r.kind === 'deal' ? (
                    <Button
                      size="sm" className="h-7 text-[11px]"
                      onClick={() => setPlanDeal(r.deal!)}
                      title="Назначить состав: свободным составом (новый рейс) или плечом к рейсу в работе (обратка)"
                    >
                      Назначить состав
                    </Button>
                  ) : (
                    <Button
                      size="sm" variant="outline" className="h-7 text-[11px]"
                      onClick={() => setRowDialog({ mode: 'create' })}
                      title="Создать рейс под заказ: выберите клиента/маршрут и состав в диалоге"
                    >
                      <Truck className="mr-1 h-3 w-3" aria-hidden />В план
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* модалы действий очереди: сделка ATI.SU (состав) и новый рейс */}
      {rowDialog && (
        <PlanRowDialog
          open
          mode={rowDialog.mode}
          initial={null}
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
    </>
  )
}

/** ——— РЕЙСЫ В РАБОТЕ — компактная лента активных рейсов парка ———
 *  строки реестра с меткой источника груза (заказ АЭМЗ / ATI.SU): клик —
 *  карточка рейса (исполнение, плечи, документы) */
export function TripsFeedBlock({ state, onOpenTrip }: {
  state: StateResponse
  onOpenTrip?: (tripId: string) => void
}) {
  const [open, setOpen] = useState(true)

  // активные рейсы: текущее плечо (первое незавершённое), статус и источник груза
  const trips = useMemo(() => {
    const out = state.trips
      .filter((t) => t.status === 'active')
      .map((t) => {
        const legs = [...t.legs].sort((a, b) => a.seq - b.seq)
        const cur = legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? legs[legs.length - 1] ?? null
        return { trip: t, leg: cur, legsCount: legs.length }
      })
      .sort((a, b) => (a.leg?.loadDatePlan ?? '').localeCompare(b.leg?.loadDatePlan ?? ''))
    return out
  }, [state.trips])
  if (trips.length === 0) return null

  return (
    <Card>
      <CardContent className="p-3.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 text-left"
        >
          {open ? <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden /> : <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />}
          <Radar className="h-4 w-4 text-emerald-600" aria-hidden />
          <span className="text-sm font-bold text-slate-800">Рейсы в работе</span>
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
            {trips.length} {plural(trips.length, ['рейс', 'рейса', 'рейсов'])}
          </span>
          <span className="ml-auto truncate text-xs text-slate-400">
            клик по строке — карточка рейса: плечи, статусы, документы
          </span>
        </button>
        {open && (
          <div className="mt-2.5 space-y-1.5">
            {trips.map(({ trip, leg, legsCount }) => {
              const driver = trip.driver
              const vehicle = trip.vehicle
              const source = leg?.dealId ? 'ATI.SU' : 'заказ АЭМЗ'
              return (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => onOpenTrip?.(trip.id)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/30"
                  title="Карточка рейса — исполнение по плечам, документы, статусы"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex items-baseline gap-1.5">
                      {/* метка источника груза рейса: заказ АЭМЗ или биржа */}
                      <span className={`inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[10px] font-semibold ${leg?.dealId ? 'bg-violet-50 text-violet-700' : 'bg-blue-50 text-blue-700'}`}>
                        {source}
                      </span>
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {driver?.fullName ?? 'водитель не назначен'}
                      </span>
                    </div>
                    <div className="truncate text-xs text-slate-500">
                      {leg
                        ? <>{leg.loadPoint} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {leg.unloadPoint}{' · '}{leg.cargoDesc || '—'}</>
                        : 'плечей нет'}
                      {legsCount > 1 ? ` · плеч: ${legsCount}` : ''}
                    </div>
                  </div>
                  <div className="hidden min-w-0 basis-44 text-xs text-slate-500 md:block" title={vehicle ? `${vehicle.brand} (${vehicle.plate})${trip.trailer ? ` · прицеп ${trip.trailer.plate}` : ''}` : '—'}>
                    {vehicle ? `${vehicle.brand} · ${vehicle.plate}` : '—'}
                    {trip.trailer ? ` · ${trip.trailer.plate}` : ''}
                  </div>
                  <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600" title={`Статус текущего плеча: ${leg ? STATUS_LABELS[leg.status] ?? leg.status : '—'}`}>
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
                    {leg ? STATUS_LABELS[leg.status] ?? leg.status : '—'}
                  </span>
                  {driver?.phone && (
                    <span onClick={(e) => e.stopPropagation()} className="flex items-center">
                      <CallButton phone={driver.phone} name={driver.fullName} driverId={trip.driverId} withLabel={false} className="h-5 w-5 p-0" />
                    </span>
                  )}
                  <ClipboardList className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                </button>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}