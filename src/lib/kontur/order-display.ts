// Отображаемый статус заказа — общий словарь разделов «Заказы» и «Реестр
// рейсов и заказов»: стадия из БД + уточнение по состоянию связанного рейса.
// Один источник правды, чтобы рабочий реестр и сводный реестр показывали
// заказу один и тот же жизненный цикл.
import type { Order, Leg, Trip } from '@/lib/kontur/client-types'
import type { OrderDisplayStatus } from '@/lib/kontur/constants'

/** Данные рейса, привязанного к заказу (плечо с orderId) */
export interface OrderTrip {
  trip: Trip
  leg: Leg
}

// Стадии лестницы B5.1, на которых рейс уже выполняется
const MOVING_LEG = new Set(['en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading', 'unloaded'])

/** Отображаемый статус заказа: стадия из БД + уточнение по состоянию рейса.
 *  «Новый» и «К планированию» объединены — любая неподтверждённая работа читается
 *  как «Новый» (старые строки ready_to_plan в БД показываются тем же статусом). */
export function orderDisplayStatus(o: Order, link?: OrderTrip): OrderDisplayStatus {
  if (o.status === 'new' || o.status === 'ready_to_plan') return 'new'
  if (link?.trip.status === 'completed') return 'done'
  if (link && MOVING_LEG.has(link.leg.status)) return 'in_trip'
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

/** Порядок сводного реестра заказов: сначала то, что требует действия,
 *  затем по ходу исполнения (как рабочий реестр «Заказы») */
export const ORDER_RANK: Record<OrderDisplayStatus, number> = { new: 1, planned: 2, in_trip: 3, done: 4 }
