/**
 * Единый словарь статусов контура логистики.
 *
 * Одна заявка живёт в двух системах:
 *  — платформа (заявка, торги, документы, рейс);
 *  — диспетчерская контура «Собственный транспорт» (планирование, рейсы, мониторинг).
 *
 * Здесь зафиксировано соответствие статусов, чтобы обе стороны говорили
 * об одном и том же состоянии. Менять словарь — только вместе с миграцией данных.
 */

/** Статусы заявки платформы */
export type PlatformStatus =
  | 'DRAFT' | 'PUBLISHED' | 'AWARDED' | 'DOCS_REVIEW' | 'AT_LOGIST'
  | 'QUARANTINE' | 'CONFIRMED' | 'CLOSED' | 'DELETED'

/** Статусы заказа диспетчерской (Order.status) */
export type DispatcherOrderStatus = 'new' | 'ready_to_plan' | 'planned'

/** Подписи для интерфейса и журнала */
export const CONTOUR_STATUS_LABELS: Record<PlatformStatus, string> = {
  DRAFT: 'Черновик',
  PUBLISHED: 'На площадке',
  AWARDED: 'Назначена перевозчику',
  DOCS_REVIEW: 'Документы на сверке',
  AT_LOGIST: 'У логиста',
  QUARANTINE: 'Карантин',
  CONFIRMED: 'Рейс выполняется',
  CLOSED: 'Рейс закрыт',
  DELETED: 'Удалена',
}

/**
 * Платформа → диспетчерская.
 * null — заявка ещё (или уже) не является объектом планирования:
 * черновик не передаём, удалённую — снимаем с планирования вручную.
 */
export const PLATFORM_TO_DISPATCHER: Record<PlatformStatus, DispatcherOrderStatus | null> = {
  DRAFT: null,
  PUBLISHED: 'new',
  AWARDED: 'ready_to_plan',
  DOCS_REVIEW: 'ready_to_plan',
  AT_LOGIST: 'ready_to_plan',
  QUARANTINE: null,
  CONFIRMED: 'planned',
  CLOSED: 'planned',
  DELETED: null,
}

/**
 * Диспетчерская → платформа.
 * В диспетчерской нет удаления и черновика: обратный поток всегда возвращает
 * заявку в рабочий статус платформы.
 */
export const DISPATCHER_TO_PLATFORM: Record<DispatcherOrderStatus, PlatformStatus> = {
  new: 'PUBLISHED',
  ready_to_plan: 'AWARDED',
  planned: 'CONFIRMED',
}

/** Статус диспетчерской для статуса платформы; null — не передаётся */
export function toDispatcherStatus(status: string): DispatcherOrderStatus | null {
  return PLATFORM_TO_DISPATCHER[status as PlatformStatus] ?? null
}

/** Статус платформы для статуса диспетчерской; неизвестный — «На площадке» */
export function toPlatformStatus(status: string): PlatformStatus {
  return DISPATCHER_TO_PLATFORM[status as DispatcherOrderStatus] ?? 'PUBLISHED'
}

/** Человеческая подпись статуса (для писем, уведомлений, журнала) */
export function statusLabel(status: string): string {
  return CONTOUR_STATUS_LABELS[status as PlatformStatus] ?? status
}
