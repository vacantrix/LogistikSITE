// Отображаемый статус заказа — общий словарь разделов «Заказы» и «Реестр
// рейсов и заказов»: стадия из БД + уточнение по состоянию связанного рейса.
// Один источник правды, чтобы рабочий реестр и сводный реестр показывали
// заказу один и тот же жизненный цикл.
import type { Order, Leg, Trip } from '@/lib/kontur/client-types'
import type { OrderDisplayStatus } from '@/lib/kontur/constants'
import { unifiedBackhaulPhase, unifiedCodeOfOwnOrder } from '@/lib/unified-codes'

/** Данные рейса, привязанного к заказу (плечо с orderId) */
export interface OrderTrip {
  trip: Trip
  leg: Leg
}

// Стадии лестницы B5.1, на которых рейс уже выполняется
const MOVING_LEG = new Set(['en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading', 'unloaded'])

/** Плечо закрыто (выполнено или отменено) */
const isLegClosed = (l: Leg): boolean => l.status === 'completed' || l.status === 'cancelled'

/** Основной груз заказа доставлен: плечо выгружено/закрыто или рейс закрыт */
function isMainRunDone(trip: Trip, leg: Leg): boolean {
  return leg.status === 'unloaded' || isLegClosed(leg) || trip.status === 'completed'
}

/** Отображаемый статус заказа: стадия из БД + уточнение по состоянию рейса.
 *  «Новый» и «К планированию» объединены — любая неподтверждённая работа читается
 *  как «Новый» (старые строки ready_to_plan в БД показываются тем же статусом).
 *
 *  Обратные рейсы (фазы после «В рейсе», читаются по плечам рейса):
 *   trip_done       «Рейс выполнен» — основной груз выгружен (плечо unloaded
 *                   с догоняющими документами) либо состав уже возвращается
 *                   порожняком (плечо empty_return открыто);
 *   backhaul_search «Поиск заявки обратного маршрута» — машина ждёт обратную
 *                   загрузку (waitingReturn: обратка ищется на бирже ATI.SU)
 *                   или плечо обратки с грузом уже назначено и выполняется;
 *   backhaul_done   «Обратная заявка выполнена» — плечо обратного груза
 *                   закрыто, состав добирается до базы;
 *   done            «Выполнен» — рейс закрыт целиком (как раньше). */
export function orderDisplayStatus(o: Order, link?: OrderTrip): OrderDisplayStatus {
  if (o.status === 'new' || o.status === 'ready_to_plan') return 'new'
  if (!link) return 'planned'
  const trip = link.trip
  const legs = trip.legs ?? []
  // обратные плечи с грузом (обратки ATI.SU, тип return): порожний возврат
  // на базу (empty_return) — не заявка, он читается фазой trip_done
  const returns = legs.filter((l) => l.type === 'return')
  const returnDone = returns.some((l) => l.status === 'completed')
  const returnOpen = returns.some((l) => !isLegClosed(l))
  // плечо обратного груза закрыто, а рейс ещё жив (возврат на базу в пути) —
  // заказ стоит на «Обратная заявка выполнена» до закрытия рейса
  if (returnDone && trip.status !== 'completed') return 'backhaul_done'
  if (trip.status === 'completed') return 'done'
  // основной груз заказчика ещё везут — машина на маршруте
  if (!isMainRunDone(trip, link.leg) && MOVING_LEG.has(link.leg.status)) return 'in_trip'
  // основной рейс завершён — фаза обратного маршрута: плечо обратки назначено
  // и в работе, либо машина освободилась и ждёт заявку (waitingReturn)
  if (isMainRunDone(trip, link.leg) && (returnOpen || trip.waitingReturn)) return 'backhaul_search'
  if (isMainRunDone(trip, link.leg)) return 'trip_done'
  return 'planned'
}

/** Карта заказ → связанный рейс (плечо несёт orderId); строится по state.trips */
export function tripLinksByOrder(trips: Trip[]): Map<string, OrderTrip> {
  const map = new Map<string, OrderTrip>()
  for (const trip of trips) {
    for (const leg of trip.legs) {
      if (leg.orderId && !map.has(leg.orderId)) map.set(leg.orderId, { trip, leg })
    }
  }
  return map
}

/**
 * ЕДИНЫЙ КОД заказа собственного парка (10–97) — общий расчёт для реестра
 * «Доставки готовой продукции», «Планирования» и сводного реестра: фазы
 * диспетчерской + фаза обратного маршрута по плечам рейса (81/82).
 * 30 «Подбор экипажа» = заказ ждёт назначения состава (без рейса, рейс
 * снят или водитель отклонил задание) — такие заявки живут в «Планировании».
 */
export function unifiedCodeOfOrder(o: Order, link?: OrderTrip): number {
  const backhaul = link
    ? unifiedBackhaulPhase(
        link.trip.status, link.leg.status, link.trip.waitingReturn,
        (link.trip.legs ?? []).filter((l) => l.type === 'return').map((l) => l.status),
      )
    : null
  return unifiedCodeOfOwnOrder(
    o.status, link?.trip?.status, link?.trip?.ackStatus, link?.leg?.status,
    link?.trip?.status === 'completed', backhaul,
  )
}

/** Порядок сводного реестра заказов: сначала то, что требует действия,
 *  затем по ходу исполнения (как рабочий реестр «Заказы»); фазы обратного
 *  маршрута идут по ходу цикла — до финального «Выполнен» */
export const ORDER_RANK: Record<OrderDisplayStatus, number> = {
  new: 1,
  planned: 2,
  in_trip: 3,
  trip_done: 4,
  backhaul_search: 5,
  backhaul_done: 6,
  done: 7,
}
