/**
 * Дамп машинного справочника платформы для автосверки со стендом модели
 * (scripts/test-model-crosscheck.py).
 *
 * Запуск: bun scripts/dump-unified-transitions.ts — печатает JSON:
 * переходы, статусы, терминальные коды, зону после 50, резерв планирования,
 * порог алерта тендера и классы причин отмены.
 */
import {
  UNIFIED_TRANSITIONS, UNIFIED_STATUSES, UNIFIED_TERMINAL, UNIFIED_AFTER_50,
  UNIFIED_PLANNING_RESERVE, TENDER_ALERT_AT, CANCEL_REASONS,
} from '../src/lib/unified-codes'

console.log(JSON.stringify({
  transitions: [...UNIFIED_TRANSITIONS],
  statuses: Object.keys(UNIFIED_STATUSES).map(Number).sort((a, b) => a - b),
  terminal: [...UNIFIED_TERMINAL].sort((a, b) => a - b),
  after50: [...UNIFIED_AFTER_50].sort((a, b) => a - b),
  planningReserve: UNIFIED_PLANNING_RESERVE,
  tenderAlertAt: TENDER_ALERT_AT,
  cancelClasses: Object.fromEntries(Object.entries(CANCEL_REASONS).map(([k, v]) => [k, v.cls])),
}))
