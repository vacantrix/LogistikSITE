/**
 * Статусы заявки платформы — подписи для интерфейса, журнала и выгрузок.
 *
 * Раньше здесь же жил кросс-контурный словарь соответствий «платформа ↔
 * диспетчерская» (toDispatcherStatus/toPlatformStatus): он не вызывался нигде —
 * контур «Собственный транспорт» планирует рейсы по собственным заказам (Order)
 * и не отражает статусы заявок, обмен между контурами идёт на уровне событий
 * (распределение потока, аудит, live-шина). Мёртвый маппинг удалён.
 */

/** Статусы заявки платформы */
export type PlatformStatus =
  | 'DRAFT' | 'PUBLISHED' | 'AWARDED' | 'DOCS_REVIEW' | 'AT_LOGIST'
  | 'QUARANTINE' | 'CONFIRMED' | 'CLOSED' | 'DELETED'

/** Подписи статусов заявки (для интерфейса и журнала) */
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

/** Человеческая подпись статуса (для выгрузок, писем, уведомлений, журнала) */
export function statusLabel(status: string): string {
  return CONTOUR_STATUS_LABELS[status as PlatformStatus] ?? status
}
