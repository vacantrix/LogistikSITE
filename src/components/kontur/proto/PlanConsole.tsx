'use client'

/**
 * Консоль планирования — боковые панели единого экрана «Планирование».
 *
 * ПУЛ (левая колонка) — весь парк одним списком: на линии / назначены /
 * свободны / недоступны / ремонт, ниже «Ждут обратную загрузку» и общая
 * колонка «Ждёт планирования» (сделки ATI.SU + заказы). Клик по строке —
 * ВЫБОР: машина подсвечивается в пуле, мигает синим на карте (инвариант
 * выбора доктрины палитры), карточка открывается в инспекторе, строка
 * подсвечивается в ленте занятости.
 *
 * ИНСПЕКТОР (правая колонка) — карточка выбранного с СВЯЗЯМИ: у машины —
 * текущее плечо с переходами «к заказу»/«сделка ATI», момент освобождения
 * и возврата на базу, ПЛЕЧО ВОЗВРАТА (этап 2): кандидаты-обратки с кнопкой
 * «В черновик» и панель черновика с «Применить» (право own:plan, журнал
 * «было → стало»); у заказа/груза ATI — маршрут, деньги и действия
 * «В план»/«Снять». Машина ↔ заказ ↔ обратка — один клик в любом
 * направлении, без смены раздела.
 *
 * ЭТАП 3 — СКОРИНГ ВОЗВРАТОВ ATI (src/lib/kontur/backhaul.ts): кандидаты
 * ранжируются по ДЕНЬГАМ (чистый доход против возврата порожняком),
 * а не только по порожняку. Кнопка «Предложить возвраты» в пуле
 * просчитывает матрицу «ждущие машины × грузы в силе» и жадно назначает
 * лучшие пары — по одному предложению на машину, с экономикой полного
 * цикла (+₽ против порожняка, ₽/км) и переносом в черновик одним кликом.
 *
 * ЭТАП 4 — ПЕРЕНАЗНАЧЕНИЕ РЕЙСОВ НА ГАНТЕ: полосу рейса можно ПЕРЕТАЩИТЬ
 * на дорожку другого состава — рейс отмечается в том же черновике
 * (kind: 'reassign_trip'), на графике появляется пунктирная рамка-призрак,
 * база не меняется до «Применить». Панель черновика показывает ОБА вида
 * операций: обратки и переназначения.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { CalendarClock, FileCheck2, Hourglass, Inbox, Link2, MapPin, PenLine, Route as RouteIcon, Sparkles, Truck, Undo2, UserCheck, UserX, Wand2 } from 'lucide-react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { InfoTip, Pill, StatusChip } from '@/components/kontur/proto/bits'
import { CallButton } from '@/components/kontur/proto/CallButton'
import { fmtFrees, OFF_META, type BusyRow } from '@/components/kontur/proto/OccupancyPanel'
import { fmtWhen, type PlanResult, type PlanRow } from '@/lib/kontur/planner'
import { proposeBackhauls, scoreBackhaul, BACKHAUL_COST_RUB_KM, type BackhaulProposal } from '@/lib/kontur/backhaul'
import { HEX_SELECT, HEX_UNLOAD, HEX_POTENTIAL, HEX_EMPTY } from '@/lib/palette'
import { cityGeo } from '@/lib/kontur/geo'
import type { ZoneFlow, ZoneMarker } from '@/components/platform/zone-map-view'
import type { AtiDealDto, Driver, Order, StateResponse, Vehicle } from '@/lib/kontur/client-types'

// ——— выделение консоли: одна сущность, подсвеченная во всех панелях ———

export type PlanSel =
  | { kind: 'vehicle'; id: string }
  | { kind: 'driver'; id: string }
  | { kind: 'order'; id: string }
  | { kind: 'deal'; id: string }
  | null

// ——— черновик консоли (этапы 2/4): незакрытые операции до «Применить» ———

/** Обратка ATI.SU плечом к рейсу машины (этап 2). Не меняет базу — до
 *  нажатия «Применить»; на карте — пунктиром (потенциал). */
export type ReturnDraftOp = {
  key: string
  kind: 'return_deal'
  tripId: string
  vehicleId: string
  plate: string
  dealId: string
  label: string // «Краснодар → Москва» — для списка черновика
}

/** Переназначение рейса на ДРУГОЙ состав (этап 4, драг на Ганте):
 *  рейс тот же, водитель/тягач/прицеп меняются; подтверждение водителя
 *  сбрасывается. На графике — пунктирная рамка-призрак в дорожке цели. */
export type ReassignDraftOp = {
  key: string
  kind: 'reassign_trip'
  tripId: string
  label: string // маршрут рейса «Краснодар → Москва» — для списка черновика
  fromDriverId: string
  fromPlate: string
  toDriverId: string
  toDriverName: string
  toVehicleId: string
  toPlate: string
  warn: string | null // «рейс в работе — подтверждение сбросится»
}

export type DraftOp = ReturnDraftOp | ReassignDraftOp

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

function shortName(full: string): string {
  const [fam, im, ot] = full.split(' ')
  return ot ? `${fam} ${im?.[0] ?? ''}.${ot[0]}.` : im ? `${fam} ${im[0]}.` : fam
}

/** Кандидаты плеча возврата для машины, ждущей обратку (этап 3: ранжирование
 *  ПО ДЕНЬГАМ — чистый доход против возврата порожняком, не только порожняк).
 *  Списка всегда ≤ 4: это выбор логисту в инспекторе, матрицу всех пар
 *  считает кнопка «Предложить возвраты». */
function backhaulCandidates(
  freesPoint: string | null,
  freesAt: number | null,
  waitingDeals: PlanResult['waitingDeals'],
  nowTick: number,
): {
  dealId: string; from: string; to: string; cargo: string; rate: number | null; km: number | null; loadAt: number | null
  deadheadKm: number | null; netRub: number | null; rubPerKm: number | null; note: string | null
}[] {
  return waitingDeals
    .filter((w) => w.deal.stage === 'full')
    .map((w) => {
      const s = scoreBackhaul(freesPoint, freesAt, w.deal, w.loadAt, nowTick)
      return {
        dealId: w.deal.id, from: w.deal.from, to: w.deal.to, cargo: w.deal.cargo,
        rate: w.deal.rate ?? null, km: w.deal.km ?? null, loadAt: w.loadAt,
        deadheadKm: s.deadheadKm, netRub: s.netRub, rubPerKm: s.rubPerKm, note: s.note,
      }
    })
    // деньги первыми: окупающиеся — по чистому доходу ↓; прочие — в конец по порожняку
    .sort((a, b) => {
      const an = a.netRub ?? -Infinity
      const bn = b.netRub ?? -Infinity
      if (an > 0 !== bn > 0) return an > 0 ? -1 : 1 // окупающиеся — выше неокупающихся
      if (an !== bn) return bn - an
      return (a.deadheadKm ?? 999) - (b.deadheadKm ?? 999) || (a.loadAt ?? Infinity) - (b.loadAt ?? Infinity)
    })
    .slice(0, 4)
}

/** статус машины в пуле/инспекторе: те же слова, что на доске и в графике */
const ROW_STATUS: Record<string, { dot: string; label: string }> = {
  on_trip: { dot: 'bg-emerald-500', label: 'на линии' },
  assigned: { dot: 'bg-blue-600', label: 'по плану' },
  free: { dot: 'bg-slate-300', label: 'на базе' },
}

/** класс строки пула: клик = выбор, выбранное — синее кольцо (доктрина выбора) */
const rowCls = (selected: boolean) =>
  `w-full rounded-lg px-2 py-1.5 text-left transition-colors ${
    selected ? 'bg-blue-50/80 ring-2 ring-inset ring-blue-400' : 'hover:bg-slate-50'
  }`

// ——————————————————————————————————————————————————————————————— ПУЛ ———

export function PlanConsolePool({
  state, busy, free, off, plan, backhaulRows, waitingColumn, nowTick, sel, onSelect, onOpenAtiDeals, draft, onAddDraft,
}: {
  state: StateResponse
  busy: BusyRow[]
  free: Driver[]
  off: Driver[]
  plan: PlanResult
  /** составы после выгрузки без обратного груза (plan.rows) */
  backhaulRows: PlanResult['rows']
  /** общая колонка «Ждёт планирования» — рендерит PlanningPanel */
  waitingColumn: ReactNode
  nowTick: number
  sel: PlanSel
  onSelect: (sel: PlanSel) => void
  onOpenAtiDeals: () => void
  /** черновик плеча возврата — уже отмеченные машины/сделки исключаются из предложений (этап 3) */
  draft: DraftOp[]
  /** отметка обратки в черновик для ЛЮБОЙ машины из предложений (этап 3): (vehicleId, dealId, label) */
  onAddDraft: (vehicleId: string, dealId: string, label: string) => void
}) {
  const bindingByDriver = useMemo(() => new Map(state.bindings.map((b) => [b.driverId, b])), [state.bindings])
  const repairVehicles = useMemo(() => state.vehicles.filter((v) => v.isRepair), [state.vehicles])

  // ЭТАП 3: предложения «Предложить возвраты» — считаются по нажатию (не на каждый тик),
  // потом прячутся/пересчитываются; null — ещё не считали
  const [proposals, setProposals] = useState<BackhaulProposal[] | null>(null)
  const [computedAt, setComputedAt] = useState<number | null>(null)
  const taken = useMemo(
    () => ({
      vehicleIds: new Set(draft.filter((op) => op.kind === 'return_deal').map((op) => op.vehicleId)),
      dealIds: new Set(draft.filter((op) => op.kind === 'return_deal').map((op) => op.dealId)),
    }),
    [draft],
  )
  const liveProposals = useMemo(
    () => proposals?.filter((p) => !taken.vehicleIds.has(p.vehicleId) && !taken.dealIds.has(p.dealId)) ?? null,
    [proposals, taken],
  )

  function computeProposals() {
    setProposals(proposeBackhauls(plan, state.vehicles, nowTick, taken))
    setComputedAt(nowTick)
  }

  const onTrip = busy.filter((r) => r.kind === 'on_trip')
  const assigned = busy.filter((r) => r.kind === 'assigned')

  /** строка машины: госномер, водитель, куда едет / когда освободится */
  function VehicleRow({ vehicleId, plate, driverId, driverName, sub, right, rightCls, dot }: {
    vehicleId: string; plate: string; driverId?: string; driverName?: string; sub?: string; right?: string; rightCls?: string; dot: string
  }) {
    const selected = sel?.kind === 'vehicle' && sel.id === vehicleId
      || sel?.kind === 'driver' && !!driverId && sel.id === driverId
    return (
      <button type="button" className={rowCls(selected)} onClick={() => onSelect({ kind: 'vehicle', id: vehicleId })}
        title={`${plate}${driverName ? ` · ${driverName}` : ''}${sub ? ` · ${sub}` : ''} — клик выбирает машину: карта мигает синим, инспектор открывает карточку`}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
          <span className="min-w-0 truncate text-xs font-semibold tabular-nums text-slate-800">{plate}</span>
          {right && <span className={`ml-auto shrink-0 text-[10px] tabular-nums ${rightCls ?? 'text-slate-400'}`}>{right}</span>}
        </div>
        <div className="min-w-0 truncate pl-3.5 text-[11px] text-slate-500">
          {driverName ? shortName(driverName) : '— водитель не закреплён'}{sub ? ` · ${sub}` : ''}
        </div>
      </button>
    )
  }

  /** компактная группа пула: заголовок с точкой и счётчиком, прокручиваемый список */
  function PoolGroup({ dot, title, count, hint, maxH, children }: {
    dot: string; title: string; count: number; hint: string; maxH: string; children: ReactNode
  }) {
    return (
      <section aria-label={title} className="space-y-1">
        <div className="flex items-center gap-1.5 px-1">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
          <span className="text-[11px] font-bold text-slate-700">{title}</span>
          <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-bold tabular-nums text-slate-600">{count}</span>
          <InfoTip label={title}>{hint}</InfoTip>
        </div>
        <div className={`space-y-0.5 overflow-y-auto pr-0.5 ${maxH} ${THIN_SCROLL}`}>{children}</div>
      </section>
    )
  }

  return (
    <Card className="flex flex-col rounded-xl border-slate-200 shadow-sm">
      <CardContent className="space-y-3 p-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Truck className="h-4 w-4 text-slate-400" aria-hidden />
          Пул
          <Pill className="bg-slate-100 text-slate-600" title="Машины парка по занятости">{state.vehicles.length} ТС</Pill>
          <InfoTip label="Пул консоли">
            Весь парк одним списком: на линии, назначены, свободны, недоступны, ремонт. Клик
            по строке выбирает машину — синее кольцо выбора здесь, мигание на карте, карточка
            в инспекторе и подсветка строки в ленте. Ниже — «Ждут обратную загрузку» и
            «Ждёт планирования» (грузы ATI.SU и заказы без состава).
          </InfoTip>
        </div>

        {onTrip.length > 0 && (
          <PoolGroup dot="bg-emerald-500" title="На линии" count={onTrip.length}
            hint="Активные рейсы: клик по машине — карточка в инспекторе со связями заказа/сделки" maxH="max-h-56">
            {onTrip.map((r) => (
              <VehicleRow key={r.trip.id} vehicleId={r.trip.vehicleId} plate={r.trip.vehicle?.plate ?? '—'}
                driverId={r.trip.driverId} driverName={r.trip.driver?.fullName}
                sub={`→ ${r.curLeg ? cityShort(r.curLeg.unloadPoint) : 'плечи закрыты'}`}
                right={r.freesAt ? `~${fmtFrees(r.freesAt, nowTick).replace('сегодня ', '')}` : undefined} dot="bg-emerald-500" />
            ))}
          </PoolGroup>
        )}

        {assigned.length > 0 && (
          <PoolGroup dot="bg-blue-600" title="Назначены" count={assigned.length}
            hint="Рейс составлен, выезд по плану — состав занят под заказ/груз ATI.SU" maxH="max-h-56">
            {assigned.map((r) => (
              <VehicleRow key={r.trip.id} vehicleId={r.trip.vehicleId} plate={r.trip.vehicle?.plate ?? '—'}
                driverId={r.trip.driverId} driverName={r.trip.driver?.fullName}
                sub={r.curLeg ? `погрузка ${cityShort(r.curLeg.loadPoint)}` : 'плечи закрыты'}
                right={r.curLeg?.loadDatePlan ? fmtWhen(new Date(r.curLeg.loadDatePlan).getTime(), nowTick) : undefined} dot="bg-blue-600" />
            ))}
          </PoolGroup>
        )}

        {free.length > 0 && (
          <PoolGroup dot="bg-slate-400" title="Свободны" count={free.length}
            hint="Активные водители без рейса — резерв планирования; клик по строке выбирает их состав" maxH="max-h-56">
            {free.map((d) => {
              const b = bindingByDriver.get(d.id)
              return b?.vehicleId ? (
                <VehicleRow key={d.id} vehicleId={b.vehicleId} plate={b.vehicle?.plate ?? '—'}
                  driverId={d.id} driverName={d.fullName} sub="на базе" dot="bg-slate-400" />
              ) : (
                <button type="button" key={d.id} className={rowCls(sel?.kind === 'driver' && sel.id === d.id)}
                  onClick={() => onSelect({ kind: 'driver', id: d.id })}
                  title={`${d.fullName} — состав не закреплён; клик показывает карточку водителя`}>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-slate-400" aria-hidden />
                    <span className="min-w-0 truncate text-xs font-semibold text-slate-800">{shortName(d.fullName)}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-slate-400">без состава</span>
                  </div>
                  <div className="min-w-0 truncate pl-3.5 text-[11px] text-slate-500">резерв — техника не закреплена</div>
                </button>
              )
            })}
          </PoolGroup>
        )}

        {off.length > 0 && (
          <PoolGroup dot="bg-amber-500" title="Недоступны" count={off.length}
            hint="Отметки справочника (больничный/отпуск/отгул) и водители на технике в ремонте" maxH="max-h-48">
            {off.map((d) => {
              const meta = OFF_META[d.status] ?? { label: d.status, dot: 'bg-slate-300' }
              const rr = d.status === 'active'
                ? repairReasonFor(state, d.id)
                : null
              return (
                <button type="button" key={d.id} className={rowCls(sel?.kind === 'driver' && sel.id === d.id)}
                  onClick={() => onSelect({ kind: 'driver', id: d.id })} title={`${d.fullName}${d.status !== 'active' ? ` · ${meta.label}` : rr ? ` · ${rr}` : ''}`}>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${d.status === 'active' ? 'bg-red-400' : meta.dot}`} aria-hidden />
                    <span className="min-w-0 truncate text-xs font-semibold text-slate-800">{shortName(d.fullName)}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-slate-400">{d.status !== 'active' ? meta.label : 'ремонт'}</span>
                  </div>
                  {d.statusComment && d.statusComment.trim().toLowerCase() !== meta.label.toLowerCase() && (
                    <div className="min-w-0 truncate pl-3.5 text-[11px] text-slate-500">{d.statusComment}</div>
                  )}
                </button>
              )
            })}
          </PoolGroup>
        )}

        {repairVehicles.length > 0 && (
          <PoolGroup dot="bg-red-500" title="Ремонт" count={repairVehicles.length}
            hint="Тягачи с флагом ремонта в «Справочниках» — в назначение не попадают, пока флаг не снят" maxH="max-h-32">
            {repairVehicles.map((v) => (
              <VehicleRow key={v.id} vehicleId={v.id} plate={v.plate} sub="техника в ремонте" dot="bg-red-500" />
            ))}
          </PoolGroup>
        )}

        {/* Ждут обратную загрузку — просят обратку до возврата порожняком.
            ЭТАП 3: «Предложить возвраты» — скоринг по деньгам + жадное назначение */}
        {backhaulRows.length > 0 && (
          <section className="space-y-1 rounded-lg border border-amber-100 bg-amber-50/40 p-1.5" aria-label="Ждут обратную загрузку">
            <div className="flex items-center gap-1.5 px-1">
              <Hourglass className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden />
              <span className="text-[11px] font-bold text-slate-700">Ждут обратную загрузку</span>
              <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-bold tabular-nums text-amber-700">{backhaulRows.length}</span>
              <Button size="sm" variant="ghost"
                className="ml-auto h-6 gap-1 rounded-md border border-amber-200 bg-white px-1.5 text-[10px] font-bold text-amber-700 hover:bg-amber-50"
                onClick={computeProposals}
                title="Просчитать матрицу «ждущие машины × грузы ATI.SU в силе»: ранжирование по чистому доходу против возврата порожняком (ставка − себестоимость км × доп. пробег), жадное назначение — одна обратка на машину, одна сделка — одному составу. Предлагаются только окупающиеся и успевающие к окну погрузки">
                <Wand2 className="h-3 w-3" aria-hidden />
                {computedAt != null ? 'Пересчитать' : 'Предложить возвраты'}
              </Button>
              <InfoTip label="Что здесь">
                Составы, которые после выгрузки остаются в пункте разгрузки без обратного груза.
                Клик — машина в инспекторе с кнопкой «Найти обратку»; грузы с биржи ATI.SU —
                в колонке «Ждёт планирования» ниже. «Предложить возвраты» — скоринг
                обраток по деньгам (этап 3).
              </InfoTip>
            </div>
            <div className={`space-y-0.5 overflow-y-auto ${THIN_SCROLL} max-h-40`}>
              {backhaulRows.map((r) => (
                <VehicleRow key={r.driverId} vehicleId={r.vehicleId} plate={r.vehicleLabel.split(' · ')[1] ?? r.vehicleLabel}
                  driverId={r.driverId} driverName={r.driverName}
                  sub={`после выгрузки в ${cityShort(lastUnloadPoint(plan, r.driverId))}`} dot="bg-amber-500" />
              ))}
            </div>

            {/* ЭТАП 3: предложения по деньгам — результат кнопки, живёт до пересчёта */}
            {liveProposals != null && (
              <BackhaulProposals
                proposals={liveProposals}
                computedAt={computedAt}
                awaitingCount={backhaulRows.length}
                nowTick={nowTick}
                onSelect={(sel) => onSelect(sel)}
                onAddDraft={onAddDraft}
              />
            )}
          </section>
        )}

        {/* Общая колонка «Ждёт планирования» (сделки ATI.SU + заказы + в плане) */}
        {waitingColumn}
      </CardContent>
    </Card>
  )
}

/** город из точки «Город, улица…» — первое слово до запятой, обрезанное */
function cityShort(point: string): string {
  return point.split(',')[0]
}

// ——— ЭТАП 3: панель «Возвраты по деньгам» — результат кнопки «Предложить возвраты» ———

/** Строка предложения: машина → обратка с экономикой полного цикла */
function BackhaulProposals({ proposals, computedAt, awaitingCount, nowTick, onSelect, onAddDraft }: {
  proposals: BackhaulProposal[]
  /** момент пересчёта (для подписи «посчитано в …») */
  computedAt: number | null
  /** сколько машин ждут обратку — контекст пустого списка */
  awaitingCount: number
  nowTick: number
  onSelect: (sel: PlanSel) => void
  onAddDraft: (vehicleId: string, dealId: string, label: string) => void
}) {
  const totalNet = proposals.reduce((acc, p) => acc + (p.netRub ?? 0), 0)
  return (
    <div className="space-y-1.5 rounded-md border border-amber-200 bg-white px-2 py-2" aria-label="Возвраты по деньгам">
      <div className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
        <span className="text-[11px] font-bold text-slate-700">Возвраты по деньгам</span>
        <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-bold tabular-nums text-amber-700">{proposals.length}</span>
        {totalNet > 0 && (
          <span className="ml-auto shrink-0 text-[10px] font-bold tabular-nums text-emerald-600">
            +{Math.round(totalNet).toLocaleString('ru-RU')} ₽ парку
          </span>
        )}
        <InfoTip label="Возвраты по деньгам">
          Каждая пара «ждущая машина × груз ATI.SU в силе» просчитана по экономике
          полного цикла: порожняк до погрузки обратки + плечо с грузом + возврат
          на базу АЭМЗ, против прямой дороги порожняком до базы. Ранжирование по
          ЧИСТОМУ ДОХОДУ: ставка − {BACKHAUL_COST_RUB_KM} ₽/км себестоимости ×
          доп. пробег. Жадное назначение: самые доходные пары первые, одна
          обратка на машину, одна сделка — одному составу. Не окупающиеся
          (ставка ниже себестоимости доп. пробега) и не успевающие к окну
          погрузки — не предлагаются. «→ черновик» отмечает пару: применится
          панелью черновика в инспекторе.
        </InfoTip>
      </div>

      {proposals.length === 0 ? (
        <div className="text-[11px] leading-relaxed text-slate-500">
          {awaitingCount > 0 ? (
            <>
              Окупающихся обраток нет: согласованные грузы ATI.SU дешевле порожняка
              (ставка не покрывает {BACKHAUL_COST_RUB_KM} ₽/км доп. пробега) или машина не успевает
              к погрузке. Искать груз — «Найти обратку» на бирже ATI.SU.
            </>
          ) : (
            <>Составов без обратного груза нет — предлагать нечего</>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-1">
            {proposals.map((p) => {
              return (
                <div key={`${p.vehicleId}:${p.dealId}`} className="rounded-md border border-slate-100 px-2 py-1.5 transition-colors hover:border-amber-200">
                  <div className="flex min-w-0 items-center gap-x-2 gap-y-0.5">
                    <button type="button"
                      className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                      onClick={() => onSelect({ kind: 'vehicle', id: p.vehicleId })}
                      title={`${p.plate}${p.driverName ? ` · ${shortName(p.driverName)}` : ''} — карточка машины в инспекторе: кандидаты-обратки, «В черновик», «Применить»`}>
                      {p.plate}
                    </button>
                    <button type="button"
                      className="cursor-pointer text-xs font-semibold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 transition-colors hover:text-blue-700"
                      onClick={() => onSelect({ kind: 'deal', id: p.dealId })}
                      title={`${p.from} → ${p.to} — карточка сделки в инспекторе`}>
                      {p.from} → {p.to}
                    </button>
                    {p.netRub != null && p.netRub > 0 && (
                      <Pill className="bg-emerald-50 text-emerald-700" title={`Чистый доход против возврата порожняком: ставка ${p.rate?.toLocaleString('ru-RU') ?? '—'} ₽ − ${BACKHAUL_COST_RUB_KM} ₽/км × ${p.extraKm} км доп. пробега`}>
                        +{Math.round(p.netRub).toLocaleString('ru-RU')} ₽
                      </Pill>
                    )}
                  </div>
                  <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-slate-500">
                    {p.rubPerKm != null && (
                      <span className="shrink-0" title="Удельная ставка полного цикла с обраткой: ставка ÷ весь пробег (порожняк + плечо + возврат на базу)">
                        {p.rubPerKm.toFixed(0)} ₽/км
                      </span>
                    )}
                    {p.deadheadKm != null && (
                      <span className="shrink-0" title="Порожний пробег от выгрузки до погрузки обратки">{p.deadheadKm} км порожняк</span>
                    )}
                    {p.rate != null && (
                      <span className="shrink-0 font-medium text-slate-700" title="Ставка сделки">
                        {p.rate.toLocaleString('ru-RU')} ₽{p.dealKm != null ? ` · ${p.dealKm} км` : ''}
                      </span>
                    )}
                    <span className="shrink-0" title="Окно погрузки обратки">погрузка {fmtWhen(p.loadAt, nowTick)}</span>
                    <button type="button"
                      className="ml-auto shrink-0 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 transition-colors hover:bg-amber-100"
                      onClick={() => onAddDraft(p.vehicleId, p.dealId, `${p.from} → ${p.to}`)}
                      title="Отметить пару в черновик: на карте — пунктиром; применит панель черновика в инспекторе (право «Планирование собственного парка»)">
                      → черновик
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {proposals.length > 1 && (
            <Button size="sm" variant="outline"
              className="h-6 w-full gap-1 border-amber-200 bg-amber-50 text-[10px] font-bold text-amber-700 hover:bg-amber-100"
              onClick={() => proposals.forEach((p) => onAddDraft(p.vehicleId, p.dealId, `${p.from} → ${p.to}`))}
              title="Отметить все предложенные пары в черновик одним нажатием; применит панель черновика в инспекторе">
              <Undo2 className="h-3 w-3" aria-hidden />
              Все в черновик ({proposals.length})
            </Button>
          )}
          {computedAt != null && (
            <div className="text-[10px] text-slate-400">
              посчитано {new Date(computedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} ·
              оценка по прямым расстояниям, км плеча — из сделки · себестоимость {BACKHAUL_COST_RUB_KM} ₽/км
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** причина недоступности из техники: тягач/прицеп в ремонте (по закреплению) */
function repairReasonFor(state: StateResponse, driverId: string): string | null {
  const b = state.bindings.find((x) => x.driverId === driverId)
  if (!b) return null
  if (state.vehicles.find((v) => v.id === b.vehicleId)?.isRepair) return 'тягач в ремонте'
  if (b.trailerId && state.trailers.find((t) => t.id === b.trailerId)?.isRepair) return 'прицеп в ремонте'
  return null
}

function lastUnloadPoint(plan: PlanResult, driverId: string): string {
  const row = plan.rows.find((r) => r.driverId === driverId)
  const unload = row?.events.filter((e) => e.kind === 'unload').slice(-1)[0]
  return unload?.toPoint ?? '—'
}

// —————————————————————————————————————————————————————— ИНСПЕКТОР ———

export function PlanInspector({
  state, plan, busy, nowTick, sel, onSelect, onOpenTrip, onOpenAtiDeals, onFindOrder, onPlanDeal, onUnplan, unplanBusy,
  draft, canPlan, applyBusy, onApplyDraft, onAddDraft, onRemoveDraft, onResetDraft,
}: {
  state: StateResponse
  plan: PlanResult
  busy: BusyRow[]
  nowTick: number
  sel: PlanSel
  onSelect: (sel: PlanSel) => void
  onOpenTrip: (tripId: string) => void
  onOpenAtiDeals: () => void
  onFindOrder: (number: string) => void
  /** открыть диалог «В план» (назначение состава на груз ATI.SU) */
  onPlanDeal: (deal: AtiDealDto) => void
  /** снять груз ATI.SU с плана (плечо отменится, состав освободится) */
  onUnplan: (dealId: string, label: string) => void
  unplanBusy: string | null
  // ——— черновик плеча возврата (этап 2) ———
  draft: DraftOp[]
  /** право own:plan — «Применить» доступно только с ним */
  canPlan: boolean
  applyBusy: boolean
  onApplyDraft: () => void
  onAddDraft: (vehicleId: string, dealId: string, label: string) => void
  onRemoveDraft: (key: string) => void
  onResetDraft: () => void
}) {
  const vehicleById = useMemo(() => new Map(state.vehicles.map((v) => [v.id, v])), [state.vehicles])
  const ordersById = useMemo(() => new Map(state.orders.map((o) => [o.id, o])), [state.orders])
  const dealsById = useMemo(() => new Map(state.deals.map((d) => [d.id, d])), [state.deals])

  return (
    <Card className="flex flex-col rounded-xl border-slate-200 shadow-sm">
      <CardContent className="space-y-3 p-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <MapPin className="h-4 w-4 text-slate-400" aria-hidden />
          Инспектор
          <InfoTip label="Инспектор консоли">
            Карточка выбранного — машина, заказ, груз ATI.SU или водитель. Связи работают
            в обе стороны: у машины — переходы к её заказу и сделке, у груза — «В план»
            и «Снять». Выбранное мигает синим на карте и подсвечено в пуле и ленте.
          </InfoTip>
          {sel && (
            <Button size="sm" variant="ghost" className="ml-auto h-7 w-7 p-0 text-slate-400 hover:text-slate-700"
              onClick={() => onSelect(null)} title="Снять выделение (карточка закроется)">
              ×
            </Button>
          )}
        </div>

        {!sel && (
          <div className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-xs leading-relaxed text-slate-400">
            Кликните по машине в пуле или на карте — карточка появится здесь.
            <br />
            Выбор связывает пул ↔ карту ↔ ленту: машина, её заказ и обратка
            подсвечиваются везде синим кольцом выбора.
          </div>
        )}

        {sel?.kind === 'vehicle' && <VehicleCard state={state} plan={plan} busy={busy} nowTick={nowTick} vehicleId={sel.id}
          vehicleById={vehicleById} ordersById={ordersById} dealsById={dealsById}
          onSelect={onSelect} onOpenTrip={onOpenTrip} onOpenAtiDeals={onOpenAtiDeals}
          draft={draft} canPlan={canPlan} onAddDraft={onAddDraft} onRemoveDraft={onRemoveDraft} />}
        {sel?.kind === 'driver' && <DriverCard state={state} driverId={sel.id} onSelect={onSelect} />}
        {sel?.kind === 'order' && <OrderCard state={state} order={ordersById.get(sel.id) ?? null} plan={plan} nowTick={nowTick}
          onSelect={onSelect} onOpenTrip={onOpenTrip} onFindOrder={onFindOrder} />}
        {sel?.kind === 'deal' && <DealCard deal={dealsById.get(sel.id) ?? null} plan={plan} state={state} nowTick={nowTick}
          onOpenAtiDeals={onOpenAtiDeals} onPlanDeal={onPlanDeal} onUnplan={onUnplan} unplanBusy={unplanBusy} />}

        {/* ЧЕРНОВИК КОНСОЛИ (этапы 2/4): операции всех машин — обратки + переназначения */}
        {draft.length > 0 && (
          <DraftBar draft={draft} canPlan={canPlan} applyBusy={applyBusy}
            onApply={onApplyDraft} onRemove={onRemoveDraft} onReset={onResetDraft}
            onSelect={(vehicleId) => onSelect({ kind: 'vehicle', id: vehicleId })} />
        )}
      </CardContent>
    </Card>
  )
}

// ——— панель ЧЕРНОВИКА консоли (этапы 2/4): обратки + переназначения рейсов ———

function DraftBar({ draft, canPlan, applyBusy, onApply, onRemove, onReset, onSelect }: {
  draft: DraftOp[]
  canPlan: boolean
  applyBusy: boolean
  onApply: () => void
  onRemove: (key: string) => void
  onReset: () => void
  onSelect: (vehicleId: string) => void
}) {
  const returns = draft.filter((op): op is ReturnDraftOp => op.kind === 'return_deal')
  const moves = draft.filter((op): op is ReassignDraftOp => op.kind === 'reassign_trip')
  return (
    <section className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50/50 px-2.5 py-2" aria-label="Черновик консоли">
      <div className="flex items-center gap-1.5">
        <PenLine className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden />
        <span className="text-[11px] font-bold text-slate-700">Черновик консоли</span>
        <span className="rounded-full bg-sky-100 px-1.5 text-[10px] font-bold tabular-nums text-sky-700">{draft.length}</span>
        <InfoTip label="Черновик консоли">
          Незакрытые операции планирования: обратки ATI.SU, отмеченные в карточках
          машин и кнопкой «Предложить возвраты» (этапы 2–3), и переназначения
          рейсов на другой состав — полосу рейса перетаскивают на дорожку
          другого состава в графике (этап 4). Пока не применены — обратки видны
          на карте ПУНКТИРОМ, переназначения — пунктирной рамкой в графике,
          база не меняется. «Применить» создаёт плечи возврата, переносит
          рейсы на новые составы и пишет в журнал «было → стало» — право
          «Планирование собственного парка».
        </InfoTip>
      </div>
      <div className={`space-y-0.5 overflow-y-auto ${THIN_SCROLL} max-h-32`}>
        {/* обратки (этапы 2–3) */}
        {returns.map((op) => (
          <div key={op.key} className="flex min-w-0 items-center gap-1.5 rounded-md border border-sky-100 bg-white px-2 py-1">
            <button type="button" className="min-w-0 flex-1 truncate text-left text-[11px] font-semibold text-slate-700 hover:text-blue-700"
              onClick={() => onSelect(op.vehicleId)}
              title={`${op.plate} · ${op.label} — карточка машины в инспекторе`}
            >
              {op.plate} · <span className="text-slate-900">{op.label}</span>
            </button>
            <button type="button" className="h-5 w-5 shrink-0 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              onClick={() => onRemove(op.key)} title="Убрать из черновика">
              ×
            </button>
          </div>
        ))}
        {/* переназначения рейсов (этап 4 — драг на Ганте) */}
        {moves.map((op) => (
          <div key={op.key} className="flex min-w-0 items-center gap-1.5 rounded-md border border-sky-100 bg-white px-2 py-1">
            <button type="button" className="min-w-0 flex-1 truncate text-left text-[11px] font-semibold text-slate-700 hover:text-blue-700"
              onClick={() => onSelect(op.toVehicleId)}
              title={`${op.label}: ${op.fromPlate} → ${op.toPlate} · ${op.toDriverName} — рейс переносится на этот состав; карточка машины в инспекторе`}>
              {op.fromPlate} <span className="text-slate-400">→</span> <span className="text-slate-900">{op.toPlate}</span>
              <span className="text-slate-400"> · </span><span className="text-slate-900">{op.label}</span>
              {op.warn && <span className="ml-1 shrink-0 text-[10px] font-medium text-amber-600" title="У рейса есть факт погрузки — подтверждение нового водителя начнётся заново">⚠ {op.warn}</span>}
            </button>
            <button type="button" className="h-5 w-5 shrink-0 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              onClick={() => onRemove(op.key)} title="Убрать переназначение из черновика">
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          className="h-7 bg-slate-900 px-2.5 text-xs text-white hover:bg-slate-700"
          disabled={!canPlan || applyBusy}
          onClick={onApply}
          title={canPlan ? 'Применить все операции черновика: обратки становятся плечами, рейсы — переназначаются на новые составы; журнал пишет «было → стало»' : 'Нет права «Планирование собственного парка» — его выдаёт администрация в «Профилях и доступах»'}
        >
          <Undo2 className="mr-1 h-3 w-3" aria-hidden />
          {applyBusy ? 'Применяю…' : `Применить ${draft.length}`}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-400 hover:text-slate-700" onClick={onReset}
          title="Очистить черновик без применения">
          Сбросить
        </Button>
      </div>
    </section>
  )
}

// ——— карточка машины: состав, задание, связи, освобождение/возврат ———

function VehicleCard({ state, plan, busy, nowTick, vehicleId, vehicleById, ordersById, dealsById, onSelect, onOpenTrip, onOpenAtiDeals, draft, canPlan, onAddDraft, onRemoveDraft }: {
  state: StateResponse
  plan: PlanResult
  busy: BusyRow[]
  nowTick: number
  vehicleId: string
  vehicleById: Map<string, Vehicle>
  ordersById: Map<string, Order>
  dealsById: Map<string, AtiDealDto>
  onSelect: (sel: PlanSel) => void
  onOpenTrip: (tripId: string) => void
  onOpenAtiDeals: () => void
  draft: DraftOp[]
  canPlan: boolean
  onAddDraft: (vehicleId: string, dealId: string, label: string) => void
  onRemoveDraft: (key: string) => void
}) {
  const vehicle = vehicleById.get(vehicleId)
  if (!vehicle) {
    return <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">Машина не найдена</div>
  }
  const binding = state.bindings.find((b) => b.vehicleId === vehicleId) ?? null
  const busyRow = busy.find((r) => r.trip.vehicleId === vehicleId) ?? null
  const trip = busyRow?.trip ?? null
  const driver = trip?.driver ?? binding?.driver ?? null
  const trailer = trip?.trailer ?? binding?.trailer ?? null
  const planRow = plan.rows.find((r) => r.vehicleId === vehicleId) ?? null
  const curLeg = busyRow?.curLeg ?? null
  const legOrder = curLeg?.orderId ? ordersById.get(curLeg.orderId) ?? null : null
  const legDeal = curLeg?.dealId ? dealsById.get(curLeg.dealId) ?? null : null
  const st = ROW_STATUS[planRow?.status ?? 'free'] ?? ROW_STATUS.free

  return (
    <div className="space-y-3">
      {/* шапка: госномер, марка, прицеп, статус */}
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-slate-900 px-2 py-0.5 text-sm font-bold tabular-nums text-white">{vehicle.plate}</span>
          <span className="truncate text-xs text-slate-500" title={`${vehicle.brand}${vehicle.capacityT != null ? ` · ${vehicle.capacityT} т` : ''}`}>
            {vehicle.brand}{vehicle.capacityT != null ? ` · ${vehicle.capacityT} т` : ''}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
            <span className={`h-2 w-2 rounded-full ${vehicle.isRepair ? 'bg-red-500' : st.dot}`} aria-hidden />
            {vehicle.isRepair ? 'в ремонте' : st.label}
          </span>
          {trailer && <Pill className="bg-slate-100 text-slate-600" title="Прицеп состава">прицеп {trailer.plate}</Pill>}
          {planRow?.awaitingBackhaul && <Pill className="bg-amber-100 text-amber-700" title="После выгрузки остаётся без обратного груза — возврат порожняком">ждёт обратку</Pill>}
        </div>
      </div>

      {/* водитель */}
      {driver && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5">
          <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-slate-800" title={driver.fullName}>{driver.fullName}</div>
            <div className="text-[11px] text-slate-400">водитель{driver.phone ? ` · ${driver.phone}` : ''}</div>
          </div>
          <CallButton phone={driver.phone} name={driver.fullName} driverId={driver.id} withLabel={false} className="h-7 w-7 p-0" />
        </div>
      )}

      {/* текущее плечо + СВЯЗИ: заказ ↔ машина ↔ сделка */}
      {curLeg && (
        <div className="space-y-1.5 rounded-lg border border-slate-100 px-2.5 py-2">
          <div className="flex items-center gap-1.5">
            <RouteIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <span className="text-[11px] font-bold text-slate-700">Текущее плечо</span>
            <StatusChip status={curLeg.status} />
          </div>
          <div className="text-xs font-medium text-slate-700">{curLeg.loadPoint.split(',')[0]} → {curLeg.unloadPoint.split(',')[0]}</div>
          {curLeg.cargoDesc && <div className="truncate text-[11px] text-slate-500" title={curLeg.cargoDesc}>груз: {curLeg.cargoDesc}</div>}
          {/* связь: заказ платформы */}
          {legOrder && (
            <button type="button"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              onClick={() => onSelect({ kind: 'order', id: legOrder.id })}
              title={`Заказ ${legOrder.number} · ${legOrder.customer} — карточка в инспекторе, точки мигают на карте`}>
              <Inbox className="h-3 w-3" aria-hidden />заказ {legOrder.number}
            </button>
          )}
          {/* связь: сделка ATI.SU */}
          {legDeal && (
            <button type="button"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-violet-300 hover:bg-violet-50 hover:text-violet-700"
              onClick={() => onSelect({ kind: 'deal', id: legDeal.id })}
              title={`Сделка ATI.SU ${legDeal.from} → ${legDeal.to} — карточка в инспекторе, точки мигают на карте`}>
              <FileCheck2 className="h-3 w-3" aria-hidden />сделка ATI.SU
            </button>
          )}
        </div>
      )}
      {!curLeg && !vehicle.isRepair && (
        <div className="rounded-lg border border-dashed border-slate-200 px-2.5 py-2 text-[11px] text-slate-400">
          {planRow && planRow.status !== 'free'
            ? 'Плечи закрыты — машина завершает рейс'
            : 'Свободна — резер для нового планирования'}
        </div>
      )}

      {/* моменты: освободится / вернётся на базу */}
      {planRow && (
        <div className="grid grid-cols-2 gap-1.5 text-center">
          <div className="rounded-lg bg-slate-50 px-2 py-1.5">
            <div className="text-[10px] font-medium text-slate-400">Освободится</div>
            <div className="text-xs font-semibold tabular-nums text-slate-800">
              {planRow.freesAt ? fmtWhen(planRow.freesAt, nowTick) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-emerald-50/60 px-2 py-1.5" title="Возврат на базу АЭМЗ (или поиск обратки)">
            <div className="text-[10px] font-medium text-emerald-600">Вернётся на базу</div>
            <div className="text-xs font-semibold tabular-nums text-emerald-700">
              {planRow.awaitingBackhaul ? 'ждёт обратку' : planRow.returnAt ? fmtWhen(planRow.returnAt, nowTick) : 'на базе'}
            </div>
          </div>
        </div>
      )}

      {/* ПЛЕЧО ВОЗВРАТА (этапы 2–3): текущий возврат + кандидаты-обратки в черновик */}
      {trip && (
        <ReturnLegBlock
          planRow={planRow}
          vehicleId={vehicleId}
          freesAt={busyRow?.freesAt ?? null}
          freesPoint={busyRow?.freesPoint ?? null}
          nowTick={nowTick}
          candidates={backhaulCandidates(busyRow?.freesPoint ?? null, busyRow?.freesAt?.getTime() ?? null, plan.waitingDeals, nowTick)}
          draftOps={draft.filter((op): op is ReturnDraftOp => op.kind === 'return_deal' && op.vehicleId === vehicleId)}
          canPlan={canPlan}
          onAddDraft={onAddDraft}
          onRemoveDraft={onRemoveDraft}
          onSelectDeal={(dealId) => onSelect({ kind: 'deal', id: dealId })}
        />
      )}

      {/* действия */}
      <div className="flex flex-wrap gap-1.5">
        {trip && (
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenTrip(trip.id)} title="Карточка рейса в «Заказах»">
            Рейс
          </Button>
        )}
        {planRow?.awaitingBackhaul && (
          <Button size="sm" className="h-7 bg-slate-900 px-2.5 text-xs text-white hover:bg-slate-700" onClick={onOpenAtiDeals}
            title="Искать обратный груз на бирже ATI.SU — раздел ATI.SU · Мои заявки">
            <Link2 className="mr-1 h-3 w-3" aria-hidden />Найти обратку
          </Button>
        )}
      </div>
    </div>
  )
}

// ——— ПЛЕЧО ВОЗВРАТА (этап 2): текущий план возврата + кандидаты в черновик ———

function ReturnLegBlock({ planRow, vehicleId, freesAt, freesPoint, nowTick, candidates, draftOps, canPlan, onAddDraft, onRemoveDraft, onSelectDeal }: {
  planRow: PlanRow | null
  vehicleId: string
  freesAt: number | Date | null
  freesPoint: string | null
  nowTick: number
  candidates: ReturnType<typeof backhaulCandidates>
  draftOps: ReturnDraftOp[]
  canPlan: boolean
  onAddDraft: (vehicleId: string, dealId: string, label: string) => void
  onRemoveDraft: (key: string) => void
  onSelectDeal: (dealId: string) => void
}) {
  const freesMs = freesAt ? (freesAt instanceof Date ? freesAt.getTime() : freesAt) : null
  const waiting = planRow?.awaitingBackhaul ?? false
  const hasReturn = draftOps.length > 0 // в черновике уже есть обратка для этой машины
  const city = freesPoint?.split(',')[0] ?? null

  return (
    <div className="space-y-1.5 rounded-lg border border-slate-100 px-2.5 py-2">
      <div className="flex items-center gap-1.5">
        <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
        <span className="text-[11px] font-bold text-slate-700">Плечо возврата</span>
        <InfoTip label="Плечо возврата">
          {waiting
            ? 'Машина после выгрузки остаётся без обратного груза. Кандидаты — сделки ATI.SU в силе без состава, ранжируются ПО ДЕНЬГАМ: «+₽ к доходу» — чистый доход обратки против возврата порожняком (ставка − себестоимость км × доп. пробег), «не окупает» — ставка ниже себестоимости. «В черновик» отмечает обратку: на карте она появится пунктиром, база не меняется. «Применить» (в панели черновика) создаст плечо и запишет в журнал «было → стало». Матрицу по всему парку считает кнопка «Предложить возвраты» в пуле слева.'
            : 'План возврата уже есть: машина вернётся на базу АЭМЗ порожняком по расчёту консоли (нормативы движения и запас на документы). Сменить его можно, только сняв существующее обратное плечо.'}
        </InfoTip>
      </div>

      {waiting ? (
        <>
          <div className="text-[11px] text-slate-500">
            {city ? (
              <>после выгрузки в <span className="font-semibold text-slate-700">{city}</span>{freesMs ? ` · ${fmtWhen(freesMs, nowTick)}` : ''} — ждёт обратку</>
            ) : (
              'состав ждёт обратную загрузку'
            )}
          </div>
          {candidates.length === 0 ? (
            <div className="text-[11px] text-slate-400">Согласованных грузов ATI.SU без состава нет — искать обратку на бирже</div>
          ) : (
            <div className="space-y-1">
              {candidates.map((c) => {
                const inDraft = draftOps.some((op) => op.dealId === c.dealId)
                const noDead = c.deadheadKm != null && c.deadheadKm <= 1
                return (
                  <div key={c.dealId} className="rounded-md border border-slate-100 px-2 py-1.5 transition-colors hover:border-sky-200">
                    <div className="flex min-w-0 items-center gap-x-2 gap-y-0.5">
                      <button type="button"
                        className="cursor-pointer text-xs font-semibold text-slate-900 underline decoration-dotted decoration-slate-300 underline-offset-2 transition-colors hover:text-blue-700"
                        onClick={() => onSelectDeal(c.dealId)}
                        title={`${c.from} → ${c.to} — карточка сделки в инспекторе, точки маршрута мигают на карте`}>
                        {c.from} → {c.to}
                      </button>
                      {c.netRub != null && c.netRub > 0 && (
                        <Pill className="bg-emerald-50 text-emerald-700" title={`Чистый доход против возврата порожняком: ставка − ${BACKHAUL_COST_RUB_KM} ₽/км × доп. пробег (порожняк + плечо + возврат на базу — прямой порожняк до базы)`}>
                          +{Math.round(c.netRub).toLocaleString('ru-RU')} ₽ к доходу
                        </Pill>
                      )}
                      {c.netRub != null && c.netRub <= 0 && (
                        <Pill className="bg-red-50 text-red-600" title={`Ставка не покрывает доп. пробег: чистый убыток ${Math.abs(Math.round(c.netRub)).toLocaleString('ru-RU')} ₽ против порожняка`}>
                          {Math.round(c.netRub).toLocaleString('ru-RU')} ₽ — не окупает
                        </Pill>
                      )}
                      {noDead ? (
                        <Pill className="bg-emerald-50 text-emerald-700" title="Выгружается там же, где погрузка обратки">без порожняка</Pill>
                      ) : c.deadheadKm != null ? (
                        <Pill className="bg-slate-100 text-slate-500" title="Порожний пробег до погрузки обратки">{c.deadheadKm} км порожняком</Pill>
                      ) : null}
                      <span className="ml-auto shrink-0 text-[10px] tabular-nums text-slate-400">{fmtWhen(c.loadAt, nowTick)}</span>
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="min-w-0 truncate">{c.cargo}{c.km != null ? ` · ${c.km} км` : ''}</span>
                      {c.rate != null && <span className="shrink-0 font-medium text-slate-700">{c.rate.toLocaleString('ru-RU')} ₽</span>}
                      {inDraft ? (
                        <button type="button" className="ml-auto shrink-0 rounded text-[11px] font-semibold text-sky-700 hover:text-sky-900"
                          onClick={() => onRemoveDraft(draftOps.find((op) => op.dealId === c.dealId)!.key)}
                          title="Убрать обратку из черновика">
                          в черновике ×
                        </button>
                      ) : (
                        <button type="button"
                          className="ml-auto shrink-0 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 transition-colors hover:bg-sky-100"
                          onClick={() => onAddDraft(vehicleId, c.dealId, `${c.from} → ${c.to}`)}
                          title={canPlan
                            ? 'Отметить обратку черновиком: на карте — пунктиром, база не меняется; «Применить» — в панели черновика'
                            : 'Черновик собирается без права, но «Применить» потребует права «Планирование собственного парка»'}>
                          В черновик
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
              <div className="text-[10px] text-slate-400">Кандидаты — сделки ATI.SU «в силе» без состава: окупающие порожняк — по чистому доходу, выше всех — самые денежные</div>
            </div>
          )}
        </>
      ) : (
        <div className="text-[11px] text-slate-500">
          {planRow?.returnAt ? (
            <>возврат на базу АЭМЗ порожняком · ~{fmtWhen(planRow.returnAt, nowTick)}</>
          ) : hasReturn ? (
            'обратка в черновике — примените панелью ниже'
          ) : (
            'возврат по плану закрывающегося рейса'
          )}
        </div>
      )}
    </div>
  )
}

// ——— карточка водителя (пул без закреплённой техники) ———

function DriverCard({ state, driverId, onSelect }: {
  state: StateResponse
  driverId: string
  onSelect: (sel: PlanSel) => void
}) {
  const driver = state.drivers.find((d) => d.id === driverId) ?? null
  if (!driver) {
    return <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">Водитель не найден</div>
  }
  const meta = OFF_META[driver.status] ?? null
  const binding = state.bindings.find((b) => b.driverId === driverId) ?? null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-2">
        <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-slate-800" title={driver.fullName}>{driver.fullName}</div>
          <div className="text-[11px] text-slate-400">{binding ? `${binding.vehicle?.brand ?? ''} · ${binding.vehicle?.plate ?? ''}` : 'состав не закреплён'}</div>
        </div>
        <CallButton phone={driver.phone} name={driver.fullName} driverId={driver.id} withLabel={false} className="h-7 w-7 p-0" />
      </div>
      {meta ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-100 bg-amber-50/50 px-2.5 py-2 text-[11px] text-amber-700">
          <UserX className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {meta.label}{driver.statusComment ? ` · ${driver.statusComment}` : ''}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/50 px-2.5 py-2 text-[11px] text-emerald-700">
          <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
          в строю — резер планирования
        </div>
      )}
      {binding?.vehicleId && (
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onSelect({ kind: 'vehicle', id: binding.vehicleId! })}
          title="Перейти к карточке закреплённой машины">
          Машина {binding.vehicle?.plate}
        </Button>
      )}
    </div>
  )
}

// ——— карточка заказа платформы ———

function OrderCard({ state, order, plan, nowTick, onSelect, onOpenTrip, onFindOrder }: {
  state: StateResponse
  order: Order | null
  plan: PlanResult
  nowTick: number
  onSelect: (sel: PlanSel) => void
  onOpenTrip: (tripId: string) => void
  onFindOrder: (number: string) => void
}) {
  if (!order) {
    return <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">Заказ не найден</div>
  }
  // рейс, который везёт/повезёт этот заказ
  const trip = state.trips.find((t) => (t.status === 'active' || t.status === 'draft') && t.legs.some((l) => l.orderId === order.id)) ?? null
  const waiting = plan.waitingOrders.find((w) => w.order.id === order.id) ?? null
  const veh = trip ? state.vehicles.find((v) => v.id === trip.vehicleId) : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Pill className="bg-slate-100 text-slate-600">заказ {order.number}</Pill>
        {waiting ? <Pill className="bg-violet-50 text-violet-700" title="Состав ещё не назначен">ждёт планирования</Pill>
          : trip ? <Pill className="bg-emerald-50 text-emerald-700" title="Рейс с этим заказом уже существует">в рейсе</Pill> : null}
      </div>
      <div className="space-y-1 rounded-lg border border-slate-100 px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <RouteIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          <span className="text-xs font-semibold text-slate-800">
            {order.loadPoint.split(',')[0]} → {order.unloadPoint.split(',')[0]}
          </span>
        </div>
        <div className="text-[11px] text-slate-500">{order.customer} · {order.product}</div>
        <div className="flex flex-wrap gap-x-3 text-[11px] tabular-nums text-slate-500">
          {order.loadDatePlan && <span title="Плановая погрузка">погрузка: {fmtWhen(new Date(order.loadDatePlan).getTime(), nowTick)}</span>}
          {order.tariff != null && <span className="font-medium text-slate-700">{order.tariff.toLocaleString('ru-RU')} ₽</span>}
        </div>
      </div>
      {/* связь: машина, назначенная на заказ */}
      {trip && veh && (
        <button type="button"
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
          onClick={() => onSelect({ kind: 'vehicle', id: veh.id })}
          title={`${veh.plate} везёт этот заказ — карточка машины в инспекторе`}>
          <Truck className="h-3 w-3" aria-hidden />машина {veh.plate}
        </button>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onFindOrder(order.number)}
          title="Открыть заказ в разделе «Заказы»: строка подсветится; проверка и назначение состава">
          К заказу
        </Button>
        {trip && (
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenTrip(trip.id)} title="Карточка рейса с этим заказом">
            Рейс
          </Button>
        )}
      </div>
    </div>
  )
}

// ——— карточка груза/сделки ATI.SU (обратки) ———

function DealCard({ deal, plan, state, nowTick, onOpenAtiDeals, onPlanDeal, onUnplan, unplanBusy }: {
  deal: AtiDealDto | null
  plan: PlanResult
  state: StateResponse
  nowTick: number
  onOpenAtiDeals: () => void
  onPlanDeal: (deal: AtiDealDto) => void
  onUnplan: (dealId: string, label: string) => void
  unplanBusy: string | null
}) {
  if (!deal) {
    return <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-400">Сделка не найдена</div>
  }
  const planned = plan.plannedDeals.find((w) => w.deal.id === deal.id) ?? null
  const waiting = plan.waitingDeals.find((w) => w.deal.id === deal.id) ?? null
  const full = deal.stage === 'full'
  const loadAt = planned?.loadAt ?? waiting?.loadAt ?? null
  const trip = planned?.tripId ? state.trips.find((t) => t.id === planned.tripId) : null
  const veh = trip ? state.vehicles.find((v) => v.id === trip.vehicleId) : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Pill className={full ? 'bg-violet-100 text-violet-700' : 'bg-amber-100 text-amber-700'}
          title={full ? 'Документы обменяны — заявка в силе' : 'Предварительное согласование — дождитесь обмена документами'}>
          {full ? 'ATI.SU · в силе' : 'ATI.SU · док-ты не обменяны'}
        </Pill>
        {planned && <Pill className="bg-emerald-50 text-emerald-700" title="Состав назначен">в плане</Pill>}
        {waiting && <Pill className="bg-violet-50 text-violet-700" title="Состав ещё не назначен">ждёт состава</Pill>}
      </div>
      <div className="space-y-1 rounded-lg border border-slate-100 px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <RouteIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          <span className="text-xs font-semibold text-slate-800">{deal.from} → {deal.to}</span>
        </div>
        <div className="text-[11px] text-slate-500">
          {deal.cargo}{deal.weightT != null ? ` · ${deal.weightT} т` : ''}{deal.km != null ? ` · ${deal.km} км` : ''}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-slate-500">
          {deal.rate != null && <span className="font-medium text-slate-700">{deal.rate.toLocaleString('ru-RU')} ₽{deal.perKm != null ? ` · ${deal.perKm} ₽/км` : ''}</span>}
          {loadAt != null && <span title="Плановая погрузка">погрузка: {fmtWhen(loadAt, nowTick)}</span>}
        </div>
        <div className="truncate text-[11px] text-slate-400" title={`Перевозчик: ${deal.carrierFirm}`}>
          {deal.carrierFirm}
        </div>
      </div>
      {/* связь: машина, назначенная на груз */}
      {trip && veh && (
        <button type="button"
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
          title={`${veh.plate} везёт этот груз — карточка машины в инспекторе`}>
          <Truck className="h-3 w-3" aria-hidden />машина {veh.plate}
        </button>
      )}
      <div className="flex flex-wrap gap-1.5">
        {full && !planned && (
          <Button size="sm" className="h-7 bg-slate-900 px-2.5 text-xs text-white hover:bg-slate-700" onClick={() => onPlanDeal(deal)}
            title="Назначить состав: свободный или освобождающийся — общий подбор с «Заказами»">
            <CalendarClock className="mr-1 h-3 w-3" aria-hidden />В план
          </Button>
        )}
        {planned && (
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={unplanBusy === deal.id}
            onClick={() => onUnplan(deal.id, `${deal.from} → ${deal.to}`)}
            title="Снять груз с состава: плечо отменится, состав освободится">
            Снять с плана
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onOpenAtiDeals} title="Сделка в разделе ATI.SU · Мои заявки">
          Сделка
        </Button>
      </div>
    </div>
  )
}

// ——— маркеры выбора на карте: заказ и груз мигают точками П/В (доктрина, ось 3) ———

/** точки маршрута выбранного заказа/груза ATI: мигают синим цветом роли */
export function selectionMarkers(sel: PlanSel, state: StateResponse): ZoneMarker[] {
  if (!sel) return []
  const out: ZoneMarker[] = []
  if (sel.kind === 'order') {
    const o = state.orders.find((x) => x.id === sel.id)
    if (!o) return out
    pushPoint(out, `sel-o-${o.id}-l`, o.loadPoint, 'П', HEX_SELECT, `Погрузка заказа ${o.number}`, o.customer, o.product)
    pushPoint(out, `sel-o-${o.id}-u`, o.unloadPoint, 'В', HEX_UNLOAD, `Выгрузка заказа ${o.number}`, o.customer, o.product)
  }
  if (sel.kind === 'deal') {
    const d = state.deals.find((x) => x.id === sel.id)
    if (!d) return out
    // ось 3: погрузка коммерческих (обратки) — sky, выгрузка — teal
    pushPoint(out, `sel-d-${d.id}-f`, d.from, 'П', HEX_POTENTIAL, `Погрузка ATI.SU`, d.cargo, d.carrierFirm)
    pushPoint(out, `sel-d-${d.id}-t`, d.to, 'В', HEX_UNLOAD, `Выгрузка ATI.SU`, d.cargo, d.carrierFirm)
  }
  return out
}

function pushPoint(out: ZoneMarker[], id: string, point: string, icon: string, color: string, title: string, sub1?: string, sub2?: string) {
  const geo = cityGeo(point)
  if (!geo) return
  out.push({
    id, lat: geo[0], lng: geo[1], label: point.split(',')[0], color, count: 1, icon, blink: true,
    dx: icon === 'П' ? -16 : 16,
    title: `${title} · ${point.split(',')[0]}`,
    subtitle: 'выбрано в консоли — мигает синим/цветом роли',
    rows: [sub1, sub2].filter(Boolean) as string[],
    note: 'точка маршрута выбранного заказа/груза — клик по строке пула или инспектору',
  })
}

// ——— превью ЧЕРНОВИКА на карте (этап 2): пунктир = потенциал, база не меняется ———

/** Дуги и точки черновика плеч возврата: порожняк до погрузки обратки — серый
 *  пунктир, само плечо — пунктир sky (погрузка коммерческих), точки П/В.
 *  Всё НЕ мигает и рисуется только до «Применить» — после него плечо становится
 *  настоящим и его рисует карта парка как задание машины. */
export function draftPreview(draft: DraftOp[], busy: BusyRow[], state: StateResponse): { markers: ZoneMarker[]; flows: ZoneFlow[] } {
  const markers: ZoneMarker[] = []
  const flows: ZoneFlow[] = []
  const dealById = new Map(state.deals.map((d) => [d.id, d]))
  const rowByVehicle = new Map(busy.map((r) => [r.trip.vehicleId, r]))

  for (const op of draft) {
    if (op.kind !== 'return_deal') continue // этап 4: переназначения на карте не рисуются — их дом График
    const deal = dealById.get(op.dealId)
    if (!deal) continue
    const row = rowByVehicle.get(op.vehicleId)
    const freeGeo = row?.freesPoint ? cityGeo(row.freesPoint) : null
    const fromGeo = cityGeo(deal.from)
    const toGeo = cityGeo(deal.to)
    const dealTitle = `${op.plate} · черновик обратки ${deal.from} → ${deal.to}`

    // порожняк: место выгрузки машины → погрузка обратки (серый пунктир)
    if (freeGeo && fromGeo && row?.freesPoint && row.freesPoint.split(',')[0] !== deal.from.split(',')[0]) {
      flows.push({
        id: `draft-${op.key}-dh`,
        from: [freeGeo[0], freeGeo[1]],
        to: [fromGeo[0], fromGeo[1]],
        color: HEX_EMPTY,
        count: 1,
        dashed: true,
        title: `${op.plate} · порожняк к обратке: ${row.freesPoint.split(',')[0]} → ${deal.from.split(',')[0]}`,
        subtitle: 'черновик — не применено',
        rows: [`после выгрузки ~${row.freesAt ? fmtFrees(row.freesAt, Date.now()) : '—'}`],
        note: 'пунктир — потенциальный порожний пробег до погрузки обратки',
      })
    }
    // плечо обратки: погрузка → выгрузка (sky пунктир)
    if (fromGeo && toGeo) {
      flows.push({
        id: `draft-${op.key}-leg`,
        from: [fromGeo[0], fromGeo[1]],
        to: [toGeo[0], toGeo[1]],
        color: HEX_POTENTIAL,
        count: 2,
        dashed: true,
        title: dealTitle,
        subtitle: 'черновик — не применено',
        rows: [
          deal.cargo,
          ...(deal.weightT != null ? [`вес ${deal.weightT} т`] : []),
          ...(deal.rate != null ? [`${deal.rate.toLocaleString('ru-RU')} ₽`] : []),
        ],
        note: 'пунктир sky — обратка в черновике; после «Применить» дуга станет заданием машины',
      })
    }
    // точки П/В обратки (ось 3: погрузка коммерческих sky, выгрузка teal)
    if (fromGeo) {
      markers.push({
        id: `draft-${op.key}-f`, lat: fromGeo[0], lng: fromGeo[1], label: deal.from.split(',')[0],
        color: HEX_POTENTIAL, count: 1, icon: 'П', dx: -16,
        title: `Погрузка обратки (черновик) · ${deal.from.split(',')[0]}`,
        subtitle: `${op.plate} · ${deal.cargo}`,
        rows: ['не применено — точка станет плечом после «Применить»'],
        note: 'sky — погрузка коммерческих; пунктир-дуга = потенциал',
      })
    }
    if (toGeo) {
      markers.push({
        id: `draft-${op.key}-t`, lat: toGeo[0], lng: toGeo[1], label: deal.to.split(',')[0],
        color: HEX_UNLOAD, count: 1, icon: 'В', dx: 16,
        title: `Выгрузка обратки (черновик) · ${deal.to.split(',')[0]}`,
        subtitle: `${op.plate} · ${deal.cargo}`,
        rows: ['не применено — точка станет плечом после «Применить»'],
        note: 'teal — выгрузка; после неё возврат на АЭМЗ по расчёту консоли',
      })
    }
  }
  return { markers, flows }
}
