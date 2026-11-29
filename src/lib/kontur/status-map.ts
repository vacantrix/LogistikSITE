/**
 * Единый словарь статусов контура логистики (сторона диспетчерской).
 * Должен совпадать с LogistikSITE/src/lib/status-map.ts.
 */

export type PlatformStatus =
  | 'DRAFT' | 'PUBLISHED' | 'AWARDED' | 'DOCS_REVIEW' | 'AT_LOGIST'
  | 'QUARANTINE' | 'CONFIRMED' | 'CLOSED' | 'DELETED'

export type DispatcherOrderStatus = 'new' | 'ready_to_plan' | 'planned'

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

export const DISPATCHER_TO_PLATFORM: Record<DispatcherOrderStatus, PlatformStatus> = {
  new: 'PUBLISHED',
  ready_to_plan: 'AWARDED',
  planned: 'CONFIRMED',
}

export function toDispatcherStatus(status: string): DispatcherOrderStatus | null {
  return PLATFORM_TO_DISPATCHER[status as PlatformStatus] ?? null
}

export function toPlatformStatus(status: string): PlatformStatus {
  return DISPATCHER_TO_PLATFORM[status as DispatcherOrderStatus] ?? 'PUBLISHED'
}

export function statusLabel(status: string): string {
  return CONTOUR_STATUS_LABELS[status as PlatformStatus] ?? status
}
