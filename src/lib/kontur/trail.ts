/**
 * ХРОНОЛОГИЯ СТАТУСОВ (трейл) — общий построитель для реестра и карточек.
 *
 * Директива: реестры по рейсам и заказам показывают полный порядок —
 * визуализацию статусов и логи, КОГДА и КАКОЙ статус был принят. Логика
 * одна для строки реестра (/api/registry-logs) и карточки рейса
 * (/api/trip/[id]): события рейса + события статусов плеч → единые коды 10–97.
 */
import type { TrailItem } from '@/lib/kontur/client-types'
import { unifiedCodeOfLeg, UNIFIED_STATUSES } from '@/lib/unified-codes'

/** строки БД, нужные построителю (приходят из любого клиента Prisma) */
export type TrailTripRow = { id: string; createdAt: Date; status: string; endedAt: Date | null }
export type TrailLegRow = { id: string; tripId: string; seq: number; type: string; status: string; statusSetAt: Date }
export type TrailTripEventRow = { tripId: string; type: string; actorId: string | null; payload: string | null; at: Date }
export type TrailStatusEventRow = {
  legId: string; status: string; actorRole: string; actorId: string | null
  serverTs: Date; comment: string | null; superseded: boolean; result: string | null
}

// События рейса (TripEvent.type) → единый код справочника; null — заметка
export const TRIP_EVENT_META: Record<string, { code: number | null; label: string }> = {
  assigned: { code: 31, label: 'Экипаж назначен' },
  ack: { code: 33, label: 'Задание принято' },
  problem: { code: 30, label: 'Водитель отклонил задание — заявка на подборе' },
  cancelled: { code: 97, label: 'Рейс отменён' },
  waiting_return: { code: 81, label: 'Поиск обратной загрузки' },
  confirmed: { code: 33, label: 'Задание подтверждено' },
  composition_change: { code: null, label: 'Замена состава' },
  incident_opened: { code: null, label: 'Открыт инцидент' },
  incident_closed: { code: null, label: 'Инцидент закрыт' },
}

const ROLE_LABELS: Record<string, string> = { driver: 'водитель', logist: 'логист', admin: 'админ', system: 'система' }

/** «водитель · Иванов» / «логист» / «система» */
export function trailActorLabel(role: string, actorId: string | null | undefined, names?: Map<string, string>): string {
  const name = actorId && names ? names.get(actorId) : undefined
  return name ? `${ROLE_LABELS[role] ?? role} · ${name}` : (ROLE_LABELS[role] ?? role)
}

/** Хронология рейса: создание → события рейса → статусы плеч → закрытие */
export function buildTripTrail(
  trip: TrailTripRow,
  legs: TrailLegRow[],
  tripEvents: TrailTripEventRow[],
  statusEvents: TrailStatusEventRow[],
  driverNames?: Map<string, string>,
  statusLabels?: Record<string, string>,
): TrailItem[] {
  const own = tripEvents.filter((ev) => ev.tripId === trip.id)
  const items: TrailItem[] = []
  // «Рейс создан» — только если события «assigned» нет (обычно назначение
  // и создаёт рейс, дубль кода 31 не нужен; демо-даты могут расходиться
  // с createdAt строки, поэтому точкой отсчёта берём само событие)
  if (!own.some((ev) => ev.type === 'assigned')) {
    items.push({ at: trip.createdAt.toISOString(), code: 31, label: 'Рейс создан — экипаж назначен', actor: 'система', comment: null, legSeq: null, legType: null })
  }
  for (const ev of own) {
    const meta = TRIP_EVENT_META[ev.type] ?? { code: null, label: ev.type }
    let comment: string | null = null
    if (ev.payload) {
      try {
        const p = JSON.parse(ev.payload) as Record<string, unknown>
        comment = typeof p.comment === 'string' ? p.comment : typeof p.reason === 'string' ? p.reason : null
      } catch {
        comment = ev.payload
      }
    }
    items.push({
      at: ev.at.toISOString(), code: meta.code, label: meta.label,
      actor: ev.actorId ? trailActorLabel('logist', ev.actorId, driverNames) : 'система',
      comment, legSeq: null, legType: null,
    })
  }
  const legById = new Map(legs.map((l) => [l.id, l]))
  const seenLegStatus = new Set<string>()
  for (const ev of statusEvents) {
    const leg = legById.get(ev.legId)
    if (!leg || leg.tripId !== trip.id) continue
    seenLegStatus.add(`${ev.legId}:${ev.status}`)
    const code = unifiedCodeOfLeg(ev.status, false)
    items.push({
      at: ev.serverTs.toISOString(),
      code,
      label: UNIFIED_STATUSES[code]?.label ?? (statusLabels?.[ev.status] || ev.status),
      actor: trailActorLabel(ev.actorRole, ev.actorId, driverNames),
      comment: ev.comment ?? null,
      legSeq: leg.seq,
      legType: leg.type,
      superseded: ev.superseded || ev.result === 'superseded' || ev.result === 'rejected',
    })
  }
  // ТЕКУЩИЙ статус плеча без события в журнале (например, демо-данные):
  // момент берём из statusSetAt плеча — чтобы в хронологии не было «дыр»
  for (const leg of legs) {
    if (leg.tripId !== trip.id || seenLegStatus.has(`${leg.id}:${leg.status}`)) continue
    const code = unifiedCodeOfLeg(leg.status, false)
    items.push({
      at: leg.statusSetAt.toISOString(),
      code,
      label: UNIFIED_STATUSES[code]?.label ?? (statusLabels?.[leg.status] || leg.status),
      actor: 'система',
      comment: null,
      legSeq: leg.seq,
      legType: leg.type,
    })
  }
  if (trip.status === 'completed' && trip.endedAt) {
    items.push({ at: trip.endedAt.toISOString(), code: 95, label: 'Закрыт', actor: 'система', comment: null, legSeq: null, legType: null })
  }
  items.sort((a, b) => a.at.localeCompare(b.at))
  return items
}

/** Хронология заявки без рейса: создание (30) + записи единого журнала */
export function buildOrderTrail(
  order: { id: string; createdAt: Date; updatedAt: Date; source: string },
  logs: { createdAt: Date; type: string | null; actorRole: string | null; actorName: string | null; message: string | null; before?: string | null; after?: string | null }[],
  cancelledTripAt?: Date | null,
): TrailItem[] {
  const items: TrailItem[] = [{
    at: order.createdAt.toISOString(),
    code: 30,
    label: order.source === 'intake'
      ? 'Заявка принята из «АЭМЗ ПОТОКА» — ждёт назначения состава'
      : 'Заявка создана — ждёт назначения состава',
    actor: 'система',
    comment: null, legSeq: null, legType: null,
  }]
  for (const log of logs) {
    if (!log) continue
    // записи журнала: служебный вид (order.archive и др.) → человекочитаемо
    const rawType = log.type?.startsWith('order.') ? log.type.slice('order.'.length) : (log.type ?? 'запись журнала')
    let label = rawType
    if (rawType === 'archive') {
      label = log.after === 'в архиве' ? 'Удалена в архив реестра' : 'Восстановлена из архива'
    } else if (rawType === 'plan_row') {
      label = 'Строка плана добавлена'
    } else if (rawType === 'intake') {
      label = 'Принята из «АЭМЗ ПОТОКА»'
    }
    items.push({
      at: log.createdAt.toISOString(),
      code: null,
      label,
      actor: log.actorName
        ? `${ROLE_LABELS[log.actorRole ?? ''] ?? log.actorRole ?? ''} · ${log.actorName}`
        : (log.actorRole ?? 'система'),
      comment: log.message ?? null, legSeq: null, legType: null,
    })
  }
  if (cancelledTripAt) {
    items.push({
      at: cancelledTripAt.toISOString(), code: 30, label: 'Рейс снят — заявка вернулась на подбор',
      actor: 'система', comment: null, legSeq: null, legType: null,
    })
  }
  items.sort((a, b) => a.at.localeCompare(b.at))
  return items
}
