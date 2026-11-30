'use client'

import { useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { DotWord, InfoTip, Pill, StatusChip } from './bits'
import { PlanDealDialog } from './PlanDealDialog'
import { ACK_LABELS } from '@/lib/kontur/constants'
import type { AtiDealDto, Leg, StateResponse, Trip } from '@/lib/kontur/client-types'
import { useToast } from '@/hooks/use-toast'
import {
  ArrowRight, ExternalLink, MapPin, Phone, Repeat2, Truck, UserRoundCheck,
} from 'lucide-react'

// ---------------------------------------------------------------------------
// Раздел «Обратные рейсы» — синхронизация обратных маршрутов собственного
// транспорта с биржей ATI.SU. Бизнес-процесс в одном окне:
//
//   1) «Ждут обратного маршрута» — рейсы близки к завершению основного груза,
//      а обратного плеча ещё нет: платформа напоминает логисту искать обратку
//      на бирже и кидать встречное предложение на самой ATI.SU;
//   2) «Ждут назначения водителя» — заказы биржи, по которым грузовладелец
//      принял встречное (пришли вебхуком/съёмом API), водитель ещё не назначен;
//   3) «Обратные рейсы в работе» — назначенные обратные плечи: водитель
//      подтверждает заказ в приложении и проходит лестницу статусов
//      (на погрузке → погружен → в пути → на выгрузке → выгружен),
//      после выгрузки машина возвращается на АЭМЗ.
// ---------------------------------------------------------------------------

const RUB = (n: number) => n.toLocaleString('ru-RU')

/** Рейс, которому нужен обратный маршрут: основной груз завершается, обратки нет */
function backhaulCandidate(trip: Trip): Leg | null {
  if (trip.status !== 'active') return null
  const mainLegs = trip.legs.filter((l) => l.type !== 'return')
  if (mainLegs.length === 0) return null
  const hasOpenReturn = trip.legs.some((l) => l.type === 'return' && l.status !== 'completed' && l.status !== 'cancelled')
  if (hasOpenReturn) return null
  const open = mainLegs.find((l) => l.status !== 'completed' && l.status !== 'cancelled')
  if (trip.waitingReturn || (open && (open.status === 'at_unloading' || open.status === 'unloaded'))) return open ?? mainLegs[mainLegs.length - 1]
  return null
}

export function BackhaulPanel({ state, onChanged, onOpenTrip }: {
  state: StateResponse
  /** обновление после назначения водителя (реестр/планирование/занятость) */
  onChanged?: () => void
  /** переход к карточке рейса в «Заказах» */
  onOpenTrip?: (tripId: string) => void
}) {
  const { toast } = useToast()
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  // «Назначить водителя» на заказе биржи — тот же диалог подбора состава
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)

  // ——— 1. рейсы, ждущие обратного маршрута ———
  const waiting = useMemo(() => {
    const rows: { trip: Trip; leg: Leg }[] = []
    for (const trip of state.trips) {
      const leg = backhaulCandidate(trip)
      if (leg) rows.push({ trip, leg })
    }
    return rows
  }, [state.trips])

  // ——— 2. заказы биржи в силе без назначенного плеча ———
  const plannedDealIds = useMemo(() => {
    const ids = new Set<string>()
    for (const trip of state.trips) {
      for (const leg of trip.legs) {
        if (leg.dealId && leg.status !== 'cancelled' && leg.status !== 'completed') ids.add(leg.dealId)
        else if (leg.dealId && leg.status === 'completed') ids.add(leg.dealId) // исполненные — тоже «назечены»
      }
    }
    return ids
  }, [state.trips])
  const awaitingDriver = useMemo(
    () => state.deals.filter((d) => d.status === 'active' && d.stage === 'full' && !plannedDealIds.has(d.id)),
    [state.deals, plannedDealIds],
  )

  // ——— 3. обратные рейсы в работе ———
  // сюда попадают все заказы биржи, закреплённые за составами: и плечо к
  // текущему рейсу (type=return), и отдельный рейс под груз с биржи (mode=new)
  const returns = useMemo(() => {
    const rows: { trip: Trip; leg: Leg; deal: AtiDealDto | null }[] = []
    const dealById = new Map(state.deals.map((d) => [d.id, d]))
    for (const trip of state.trips) {
      for (const leg of trip.legs) {
        if (!leg.dealId) continue
        if (leg.status === 'cancelled') continue
        rows.push({ trip, leg, deal: dealById.get(leg.dealId) ?? null })
      }
    }
    const rank = (r: { leg: Leg }) => (r.leg.status === 'completed' ? 2 : r.leg.status === 'assigned' ? 0 : 1)
    return rows.sort((a, b) => rank(a) - rank(b))
  }, [state.trips, state.deals])

  return (
    <div className="space-y-5">
      {/* ================= 1. Ждут обратного маршрута ================= */}
      <section aria-label="Ждут обратного маршрута" className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <MapPin className="h-4 w-4 text-amber-500" aria-hidden />
            Ждут обратного маршрута
            {waiting.length > 0 && <Pill className="bg-amber-100 text-amber-700">{waiting.length}</Pill>}
          </h2>
          <InfoTip>
            Водитель скоро завершит основной рейс (на выгрузке / выгрузился) — самое время искать
            обратную загрузку на ATI.SU и отправлять встречное предложение. Принятый заказ придёт
            в реестр ATI.SU сам — вебхуком или съёмом каждые 5 с.
          </InfoTip>
        </div>
        {waiting.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-sm text-slate-500">
            Сейчас никто не ждёт обратку: у всех активных рейсов обратное плечо уже запланировано,
            либо основной груз ещё в пути.
          </div>
        ) : (
          <div className="grid gap-2.5 lg:grid-cols-2">
            {waiting.map(({ trip, leg }) => (
              <Card key={trip.id} className="rounded-xl border-amber-200/70 shadow-sm">
                <CardContent className="space-y-2 p-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-semibold text-slate-900">{trip.driver?.fullName ?? '—'}</span>
                    <span className="text-xs text-slate-500">
                      {trip.vehicle?.brand} · {trip.vehicle?.plate}
                      {trip.trailer?.plate ? ` + ${trip.trailer.plate}` : ''}
                    </span>
                    {trip.driver?.phone && (
                      <a
                        href={`tel:${trip.driver.phone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
                        title={`Позвонить: ${trip.driver.phone}`}
                      >
                        <Phone className="h-3 w-3" aria-hidden />{trip.driver.phone}
                      </a>
                    )}
                    <Pill className="ml-auto bg-amber-100 text-amber-700">нужна обратка</Pill>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span>основное плечо: <b className="text-slate-800">{leg.loadPoint} → {leg.unloadPoint}</b></span>
                    <StatusChip status={leg.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <a
                      href="https://ati.su/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50"
                      title="Открыть биржу ATI.SU в новой вкладке — искать обратную загрузку и отправить встречное предложение"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      Искать обратку на ATI.SU
                    </a>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => onOpenTrip?.(trip.id)}>
                      К рейсу<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
                    </Button>
                    <span className="text-[11px] text-slate-400">
                          встречное примут → заказ появится в реестре ATI.SU и здесь, «Ждут водителя»
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* ================= 2. Ждут назначения водителя ================= */}
      <section aria-label="Ждут назначения водителя" className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <UserRoundCheck className="h-4 w-4 text-emerald-600" aria-hidden />
            Ждут назначения водителя
            {awaitingDriver.length > 0 && <Pill className="bg-emerald-100 text-emerald-700">{awaitingDriver.length}</Pill>}
          </h2>
          <InfoTip>
            Заказы, по которым грузовладелец принял встречное предложение, уже пришли на платформу
            (вебхук/съём API). Документы обменяны — заявка в силе. Осталось назначить водителя:
            он получит уведомление в приложении и подтвердит обратный рейс.
          </InfoTip>
        </div>
        {awaitingDriver.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-sm text-slate-500">
            Заказов к назначению нет: все принятые на бирже сделки уже закреплены за составами.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">Заказ</th>
                  <th className="px-3 py-2 font-medium">Направление и груз</th>
                  <th className="px-3 py-2 font-medium">Грузовладелец</th>
                  <th className="px-3 py-2 font-medium">Погрузка</th>
                  <th className="px-3 py-2 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody>
                {awaitingDriver.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-500">
                      {d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 12)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{d.from} → {d.to}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-500">
                        <span className="max-w-56 truncate">{d.cargo}</span>
                        {d.weightT != null && <span>{d.weightT} т</span>}
                        {d.rate != null && <span className="font-semibold text-slate-700">{RUB(d.rate)} ₽</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600"><div className="max-w-44 truncate" title={d.carrierFirm}>{d.carrierFirm}</div></td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">{d.loadDateFrom ?? '—'}</td>
                    <td className="px-3 py-2.5 text-right">
                      <Button size="sm" className="h-7 text-xs" onClick={() => setPlanDeal(d)}>
                        <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />Назначить водителя
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ================= 3. Обратные рейсы в работе ================= */}
      <section aria-label="Обратные рейсы в работе" className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Repeat2 className="h-4 w-4 text-violet-600" aria-hidden />
            Обратные рейсы в работе
            {returns.length > 0 && <Pill className="bg-violet-100 text-violet-700">{returns.length}</Pill>}
          </h2>
          <InfoTip>
            Назначенные заказы биржи: и плечо к текущему рейсу (обратка без порожняка), и отдельный
            рейс под груз. Водитель подтверждает заказ в приложении и проходит маршрут по лестнице
            статусов — едет на погрузку, на погрузке, погружен, в пути, на выгрузке, выгружен.
            Подтверждение рейса и фото ТТН приходят от водителя в приложение логиста.
          </InfoTip>
        </div>
        {returns.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-sm text-slate-500">
            Заказов биржи за составами пока нет: назначьте водителя на заказ из блока выше — заказ
            появится здесь и синхронизируется с планированием.
          </div>
        ) : (
          <div className="grid gap-2.5 lg:grid-cols-2">
            {returns.map(({ trip, leg, deal }) => (
              <Card key={leg.id} className="rounded-xl border-slate-200 shadow-sm">
                <CardContent className="space-y-2 p-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-semibold text-slate-900">
                      {leg.loadPoint} → {leg.unloadPoint}
                    </span>
                    {deal?.rate != null && <span className="text-sm font-semibold text-slate-800">{RUB(deal.rate)} ₽</span>}
                    {leg.status === 'completed' ? (
                      <Pill className="bg-emerald-100 text-emerald-700">выполнено</Pill>
                    ) : (
                      <Pill className="bg-violet-100 text-violet-700">{leg.type === 'return' ? 'обратное плечо' : 'заказ биржи'}</Pill>
                    )}
                    <span className="ml-auto font-mono text-[11px] text-slate-400">плечо {leg.seq}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">{trip.driver?.fullName ?? '—'}</span>
                    <span className="text-slate-500">{trip.vehicle?.brand} · {trip.vehicle?.plate}</span>
                    {deal && <span className="max-w-48 truncate" title={deal.cargo}>{deal.cargo}</span>}
                    {deal?.weightT != null && <span>{deal.weightT} т</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <StatusChip status={leg.status} />
                    <DotWord dot={trip.ackStatus === 'acknowledged' ? 'bg-emerald-500' : trip.ackStatus === 'problem' ? 'bg-amber-500' : 'bg-slate-400'}>
                      {trip.ackStatus === 'pending' ? 'ждёт подтверждения водителя' : ACK_LABELS[trip.ackStatus] ?? trip.ackStatus}
                    </DotWord>
                    {leg.docsPending && <DotWord dot="bg-amber-500">фото ТТН ожидается</DotWord>}
                  </div>
                  <div className="flex items-center gap-2 pt-0.5">
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => onOpenTrip?.(trip.id)}>
                      <Truck className="mr-1 h-3.5 w-3.5" aria-hidden />К рейсу
                    </Button>
                    <span className="text-[11px] text-slate-400">
                      после выгрузки — возврат на АЭМЗ (видно в «Мониторинге»)
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <p className="px-1 text-[11px] leading-relaxed text-slate-400">
        Как ведёт себя процесс: логист ищет обратку на ATI.SU, пока водитель довыполняет основной
        рейс → встречное предложение принято — заказ приходит сам (вебхук/съём каждые 5 с) →
        логист назначает водителя → водитель получает уведомление и подтверждает заказ в
        приложении → едет на погрузку обратки, погружается, везёт груз, выгружается — статусы
        заявки продвигаются здесь и в «Мониторинге» → после выгрузки машина возвращается на АЭМЗ.
      </p>

      {/* Назначение водителя на заказ биржи — общий диалог подбора состава */}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(open) => { if (!open) setPlanDeal(null) }}
        onDone={() => {
          setPlanDeal(null)
          onChanged?.()
          toast({ title: 'Водитель назначен', description: 'Обратный рейс закреплён за составом — водитель получит уведомление в приложении' })
        }}
      />
    </div>
  )
}
