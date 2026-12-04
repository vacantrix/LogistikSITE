/**
 * ЕДИНАЯ СИСТЕМА ОБОЗНАЧЕНИЯ СТАТУСОВ ЗАЯВКИ (Task: единый трек до «Выполнено/Архив»).
 *
 * Один и тот же «трек» этапов читается сверху вниз по всей платформе —
 * от «АЭМЗ потока» до финала, для ОБОИХ контуров:
 *
 *   Привлечённый транспорт (Request):
 *     Заявка → Торги → Перевозчик выбран → Документы → Подтверждено →
 *     Рейс выполняется → Выполнено → Архив
 *
 *   Собственный транспорт (контур «Заказы», DispatchOrder):
 *     Заявка → Новый заказ → Состав назначен → Подтверждён водителем →
 *     В рейсе → Выполнено → Архив
 *
 * Этапы подсвечиваются по факту статуса: пройденные — цвет этапа,
 * текущий — пульс, будущие — серые. Слова и точки совпадают с уже
 * существующими словарями (REQUEST_STATUS_META, ORDER_STATUS_META),
 * чтобы интерфейс не «разъезжался» с реестрами.
 */

import type { RequestStatus } from '@/lib/types'

/** Универсальный этап единого трека */
export interface UnifiedStage {
  /** ключ этапа (для подсветки) */
  key: string
  /** подпись этапа в треке */
  label: string
  /** цвет точки этапа (tailwind bg-*) */
  dot: string
}

/** Единый трек: этапы заявки от поступления до финала */
export const UNIFIED_STAGES: UnifiedStage[] = [
  { key: 'intake', label: 'Заявка', dot: 'bg-violet-500' },
  { key: 'market', label: 'Торги / Назначение', dot: 'bg-sky-500' },
  { key: 'selected', label: 'Перевозчик / Состав', dot: 'bg-blue-600' },
  { key: 'docs', label: 'Документы', dot: 'bg-amber-500' },
  { key: 'confirmed', label: 'Подтверждено', dot: 'bg-emerald-500' },
  { key: 'trip', label: 'Рейс выполняется', dot: 'bg-emerald-600' },
  { key: 'done', label: 'Выполнено', dot: 'bg-teal-600' },
  { key: 'archive', label: 'Архив', dot: 'bg-slate-500' },
]

/** Индекс этапа единого трека по статусу заявки ПРИВЛЁЧЕННОГО контура.
 *  DRAFT/QUARANTINE — «застряли» на текущем этапе (карточка «застряла»
 *  в реестре статусов: карантин — подсветка янтарным, черновик — серым). */
export function unifiedStageOfRequest(status: RequestStatus | string): number {
  switch (status) {
    case 'DRAFT': return 0
    case 'PUBLISHED': return 1
    case 'AWARDED': return 2
    case 'DOCS_REVIEW': return 3
    case 'AT_LOGIST': return 3
    case 'QUARANTINE': return 3
    case 'CONFIRMED': return 5
    case 'CLOSED': return 6
    case 'DELETED': return 7
    default: return 0
  }
}

/** Индекс этапа единого трека по статусу заказа СОБСТВЕННОГО контура
 *  (OrderDisplayStatus: new | planned | in_trip | done). */
export function unifiedStageOfOwnOrder(display: string): number {
  switch (display) {
    case 'new': return 1
    case 'planned': return 2
    case 'in_trip': return 5
    case 'done': return 6
    default: return 1
  }
}

/** Стадия заявки «АЭМЗ потока» (IntakeDTO.status) на едином треке:
 *  pending — первый этап (ждёт распределения), attracted/own — ушли в контуры. */
export function unifiedStageOfIntake(status: string): number {
  switch (status) {
    case 'pending': return 0
    case 'attracted': return 1
    case 'own': return 1
    default: return 0
  }
}
