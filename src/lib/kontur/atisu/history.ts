/**
 * История заказов ATI.SU — общая логика для панели «АЭМЗ поток» и раздела
 * «Функции → История заказов».
 *
 * История охватывает заявки биржи ATI.SU, попавшие на платформу ДВУМЯ путями:
 *  — ПО API: закрытые площадки (claim, source=board), автоприём по расписанию
 *    (source=auto), вебхук биржи (source=webhook);
 *  — ДОБАВЛЕННЫЕ ПОЛЬЗОВАТЕЛЯМИ: встречное предложение или вручную
 *    (source=manual).
 *
 * ВЫПОЛНЕНИЕ заявки считается по связи с рейсом (leg.dealId): плечо со сделкой
 * завершено (status=completed) — заявка ВЫПОЛНЕНА и остаётся в истории;
 * назначенное плечо в работе — «в рейсе»; без плеча — «активна» (ждёт
 * распределения). Отменённые заявки тоже остаются в истории — с причиной.
 * Так логист всегда видит в «АЭМЗ потоке» и разделе «История заказов», что
 * уже возили по бирже и с кем.
 */
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'

/** группа источника: «по API» (площадка/автоприём/вебхук) или «вручную» */
export function dealSourceGroup(source?: string | null): 'api' | 'manual' {
  return source === 'manual' ? 'manual' : 'api'
}

/** короткая подпись источника заявки (чипы в истории) */
export const DEAL_SOURCE_SHORT: Record<string, string> = {
  board: 'по API · с площадки',
  auto: 'по API · автоприём',
  webhook: 'по API · вебхук',
  demo: 'демо-канал',
  manual: 'вручную',
}

/** форма оплаты заявки (коды ATI.SU → по-русски) */
export const PAYMENT_LABEL: Record<string, string> = {
  cashless_vat: 'безнал. с НДС',
  cashless: 'безнал.',
  cash: 'нал.',
  combi: 'комбинир.',
}

/** дата «2026-12-05» → «05.12.2026» */
export function fmtDay(iso?: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return d && m && y ? `${d}.${m}.${y}` : iso
}

/** дата-время ISO → «05.12.2026 14:20» */
export function fmtWhen(iso?: string | null): string {
  return iso
    ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'
}

/** статусы исполнения заявки в истории (чип) */
export type DealExecutionKind = 'done' | 'riding' | 'active' | 'cancelled'
export interface DealExecution {
  kind: DealExecutionKind
  label: string
  cls: string
}

/** статус исполнения заявки: выполнена / в рейсе / активна / отменена */
export function dealExecution(
  deal: Pick<AtiDealDto, 'id' | 'status'>,
  legByDealId: ReadonlyMap<string, { tripId: string; status: string }>,
): DealExecution {
  if (deal.status === 'cancelled') return { kind: 'cancelled', label: 'отменена', cls: 'bg-slate-100 text-slate-500' }
  const leg = legByDealId.get(deal.id)
  if (leg?.status === 'completed') return { kind: 'done', label: 'выполнена', cls: 'bg-emerald-50 text-emerald-700' }
  if (leg) return { kind: 'riding', label: 'в рейсе', cls: 'bg-blue-50 text-blue-700' }
  return { kind: 'active', label: 'активна', cls: 'bg-sky-50 text-sky-700' }
}

/** карта сделок → плечи рейсов из состояния контура (leg.dealId) */
export function legsByDealIdFrom(
  trips: StateResponse['trips'],
): Map<string, { tripId: string; status: string }> {
  const m = new Map<string, { tripId: string; status: string }>()
  for (const t of trips) {
    for (const l of t.legs) {
      if (l.dealId && l.status !== 'cancelled') m.set(l.dealId, { tripId: t.id, status: l.status })
    }
  }
  return m
}
