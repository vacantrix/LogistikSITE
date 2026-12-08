'use client'

/**
 * «АЭМЗ поток» — панель ИСТОРИИ заказов ATI.SU (под рабочим местом потока).
 *
 * Заказы биржи ATI.SU, попавшие на платформу ПО API (закрытые площадки,
 * автоприём, вебхук) или ДОБАВЛЕННЫЕ ПОЛЬЗОВАТЕЛЯМИ (встречное/вручную),
 * после выполнения остаются в потоке как история — наравне с собственными
 * распределёнными заявками. Логисту видно: что возили по бирже, кем заявка
 * добавлена, выполнена она или ещё в работе.
 *
 * Данные — из состояния контура (state.deals + state.trips): сделка
 * «выполнена», когда связанное плечо рейса (leg.dealId) завершено;
 * панель сворачивается (по умолчанию — закрыта, чтобы не загромождать
 * рабочее место), счётчик чипа — сколько заказов в истории.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, History, Gavel } from 'lucide-react'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import {
  DEAL_SOURCE_SHORT, dealExecution, dealSourceGroup, fmtDay, legsByDealIdFrom,
} from '@/lib/kontur/atisu/history'

const plural = (n: number): string => (n % 10 === 1 && n % 100 !== 11 ? 'заказ' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'заказа' : 'заказов')

export function IntakeAtiHistory({ deals, trips }: { deals: AtiDealDto[]; trips: StateResponse['trips'] }) {
  const [open, setOpen] = useState(false)
  // плечи рейсов по сделкам — «выполнена», когда плечо со сделкой завершено
  const legByDealId = useMemo(() => legsByDealIdFrom(trips), [trips])
  // история: только заявки биржи — по API или добавленные людьми (свои заявки
  // потока 1С здесь не считаются), свежие сверху
  const rows = useMemo(
    () => deals
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 12),
    [deals],
  )
  const done = useMemo(() => deals.filter((d) => dealExecution(d, legByDealId).kind === 'done').length, [deals, legByDealId])

  if (deals.length === 0) return null

  return (
    <div className="rounded-xl border border-violet-200 bg-white shadow-sm">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Заказы биржи ATI.SU (по API и добавленные вручную) после выполнения остаются в потоке как история"
      >
        <History className="h-4 w-4 shrink-0 text-violet-600" aria-hidden />
        <span className="text-xs font-semibold text-slate-800">
          История заказов ATI.SU и добавленных вручную
        </span>
        <span className="rounded-full bg-violet-50 px-1.5 py-px text-[10px] font-bold text-violet-700">
          {deals.length} {plural(deals.length)} · выполнено {done}
        </span>
        <ChevronDown className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-1 border-t border-slate-100 px-3 py-2.5">
          {rows.map((d) => {
            const ex = dealExecution(d, legByDealId)
            const group = dealSourceGroup(d.source)
            return (
              <div key={d.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-[11px]">
                <span className="flex items-center gap-1 font-mono font-semibold text-slate-800">
                  <Gavel className="h-3 w-3 shrink-0 text-violet-500" aria-hidden />
                  {d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)}
                </span>
                <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${ex.cls}`}>{ex.label}</span>
                <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${group === 'api' ? 'bg-violet-50 text-violet-700' : 'bg-sky-50 text-sky-700'}`}>
                  {DEAL_SOURCE_SHORT[d.source ?? 'manual'] ?? d.source}
                </span>
                <span className="text-slate-600">
                  {d.from} → {d.to} · {d.cargo}
                  {d.rate != null && <span className="font-mono"> · {d.rate.toLocaleString('ru-RU')} ₽</span>}
                </span>
                <span className="ml-auto font-mono text-[10px] text-slate-400" title="окно погрузки">
                  {fmtDay(d.loadDateFrom ?? d.agreedAt.slice(0, 10))}
                </span>
              </div>
            )
          })}
          <div className="pt-1 text-[10px] text-slate-400">
            вся история заказов — раздел «Функции → История заказов»
          </div>
        </div>
      )}
    </div>
  )
}
