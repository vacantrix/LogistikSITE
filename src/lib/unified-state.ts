/**
 * ЕДИНАЯ СИСТЕМА СТАТУСОВ — серверный слой (поверх числового справочника
 * src/lib/unified-codes.ts и таблицы UnifiedOrderState).
 *
 * Что делает слой:
 *   1. РЕСОЛВ КОДА: платформенный статус раздела → код 10–97. Живой заказ
 *      вычисляется из статуса; терминальный (96/97) — хранится в слое,
 *      потому что платформенные DELETED/снятый рейс не различают срыв и отмену.
 *   2. ПОКОЛЕНИЯ: срыв (96) и отмена с классом «проблема исполнения» (97)
 *      возвращают заявку «АЭМЗ потока» в очередь; следующее распределение
 *      создаёт заказ-поколение N+1 со ссылкой parent на предыдущее.
 *   3. ИТЕРАЦИИ ТЕНДЕРА: каждый провал 40→15 наращивает счётчик, с 3-го
 *      круга — алерт диспетчеру (рекомендация прогона модели).
 *   4. ПРЕТЕНЗИОННЫЙ СЛОЙ R1–R4 — только на терминальных 95/96/97.
 *
 * Принцип модели (согласован и проверен прогонами): до 50 — заказ
 * реанимируется через черновик; после 50 — только терминальный статус
 * и новое поколение заказа.
 */
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { plog, plogError } from '@/lib/platform-log'
import { notifyLive } from '@/lib/notify'
import { notifyLogists } from '@/lib/notify-users'
import {
  CANCEL_REASONS, DRAFT_REASONS, TEAR_REASONS, CLAIM_META, CLAIM_NEXT, TENDER_ALERT_AT,
  UNIFIED_STATUSES, UNIFIED_TERMINAL,
  unifiedCodeOfRequest, unifiedCodeOfOwnOrder, unifiedBackhaulPhase,
  unifiedCanTransition,
  type ClaimState,
} from '@/lib/unified-codes'

export type EntityType = 'request' | 'dispatch_order'
export type { ClaimState }

export interface UnifiedRow {
  entityType: EntityType
  entityId: string
  /** эффективный код 10–97 */
  code: number
  label: string
  zone: number
  /** поколение заказа (1 = первое исполнение заявки) */
  generation: number
  /** родительское поколение (при срыве/отмене) */
  parent: { entityType: EntityType; entityId: string } | null
  /** заявка потока (P-N) */
  intakeNumber: string | null
  tenderAttempts: number
  draftReason: string | null
  draftReasonLabel: string | null
  cancelReason: string | null
  cancelReasonLabel: string | null
  claimState: ClaimState | null
  claimLabel: string | null
  /** алерт: итерации тендера достигли порога */
  tenderAlert: boolean
  /** терминальный код слоя (96/97), если выставлен */
  terminalCode: number | null
  /** карантин: заказ заморожен для всех (проводить нельзя); снять может
   *  только поставивший логист и администраторы; удалить — только из карантина */
  quarantine: { at: number; by: string; byName: string; reason: string } | null
}

// ─────────────────────────────────────────────────────────────────────────
// Ресолв состояния
// ─────────────────────────────────────────────────────────────────────────

/** Строка слоя (создаётся при первом обращении) */
export async function unifiedStateOf(entityType: EntityType, entityId: string) {
  const state = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType, entityId } },
  })
  return state
}

/**
 * Эффективный код заказа. Живые заказы вычисляются из платформенного
 * статуса; терминальные 96/97 берутся из слоя (платформа их не различает).
 */
export async function resolveUnified(
  entityType: EntityType,
  entityId: string,
): Promise<UnifiedRow | null> {
  const state = await unifiedStateOf(entityType, entityId)
  let code: number
  if (state?.terminalCode != null) {
    code = state.terminalCode
  } else if (entityType === 'request') {
    const r = await db.request.findUnique({ where: { id: entityId }, select: { status: true, statusBeforeQuarantine: true } })
    if (!r) return null
    // заявка в карантине ЕДИНОГО слоя: код остаётся на реальном этапе
    // (зеркало Request.status=QUARANTINE — только пауза для перевозчиков)
    code = r.status === 'QUARANTINE' && state?.quarantinedAt
      ? unifiedCodeOfRequest(r.statusBeforeQuarantine ?? 'PUBLISHED')
      : unifiedCodeOfRequest(r.status)
  } else {
    const o = await kdb.order.findUnique({ where: { id: entityId }, select: { status: true } })
    if (!o) return null
    const link = await ownTripLink(entityId)
    code = unifiedCodeOfOwnOrder(o.status, link?.trip.status, link?.trip.ackStatus, link?.leg.status, !!link?.done, link?.backhaul ?? null)
  }
  return toRow(entityType, entityId, code, state)
}

/** Связка заказ → рейс/плечо собственного транспорта */
async function ownTripLink(orderId: string) {
  const leg = await kdb.leg.findFirst({
    where: { orderId, type: 'main' },
    orderBy: { createdAt: 'desc' as const },
  })
  if (!leg) return null
  const trip = await kdb.trip.findUnique({ where: { id: leg.tripId } })
  if (!trip) return null
  const returns = await kdb.leg.findMany({ where: { tripId: leg.tripId, type: 'return' }, select: { status: true } })
  const done = trip.status === 'completed'
  // фаза обратного маршрута (81/82) — как orderDisplayStatus, но в кодах справочника
  const backhaul = unifiedBackhaulPhase(trip.status, leg.status, trip.waitingReturn, returns.map((r) => r.status))
  return { trip, leg, done, returns, backhaul }
}

function toRow(entityType: EntityType, entityId: string, code: number, state: Awaited<ReturnType<typeof unifiedStateOf>>): UnifiedRow {
  const meta = UNIFIED_STATUSES[code] ?? UNIFIED_STATUSES[10]
  return {
    entityType,
    entityId,
    code,
    label: meta.label,
    zone: meta.zone,
    generation: state?.generation ?? 1,
    parent: state?.parentEntityType && state?.parentEntityId
      ? { entityType: state.parentEntityType as EntityType, entityId: state.parentEntityId }
      : null,
    intakeNumber: null, // заполняется отдельным запросом при сборке ленты
    tenderAttempts: state?.tenderAttempts ?? 0,
    draftReason: state?.draftReason ?? null,
    draftReasonLabel: state?.draftReason ? DRAFT_REASONS[state.draftReason] ?? state.draftReason : null,
    cancelReason: state?.cancelReason ?? null,
    cancelReasonLabel: state?.cancelReason
      ? CANCEL_REASONS[state.cancelReason]?.label ?? TEAR_REASONS[state.cancelReason] ?? state.cancelReason
      : null,
    claimState: (state?.claimState as ClaimState | null) ?? null,
    claimLabel: state?.claimState ? CLAIM_META[state.claimState as ClaimState]?.label ?? null : null,
    tenderAlert: (state?.tenderAttempts ?? 0) >= TENDER_ALERT_AT,
    terminalCode: state?.terminalCode ?? null,
    quarantine: state?.quarantinedAt
      ? {
          at: new Date(state.quarantinedAt).getTime(),
          by: state.quarantinedBy ?? '',
          byName: state.quarantinedByName ?? '',
          reason: state.quarantineReason ?? '',
        }
      : null,
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Создание строки слоя при распределении заявки потока
// ─────────────────────────────────────────────────────────────────────────

/**
 * Заявка распределена → создан заказ. Если заявку уже возили (срыв/отмена
 * с возвратом в очередь) — новый заказ становится ПОКОЛЕНИЕМ N+1 со ссылкой
 * на предыдущее поколение (parent_id).
 */
export async function bindOrderToIntake(
  entityType: EntityType,
  entityId: string,
  intakeId: string,
  extra?: { draftReason?: string | null },
): Promise<{ generation: number; alert: boolean }> {
  // предыдущие поколения этой заявки
  const prevStates = await db.unifiedOrderState.findMany({
    where: { intakeId, NOT: { entityType, entityId } },
    orderBy: { generation: 'desc' },
  })
  const prev = prevStates[0] ?? null
  const generation = (prev?.generation ?? 0) + 1
  await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType, entityId, intakeId,
      generation,
      parentEntityType: prev?.entityType ?? null,
      parentEntityId: prev?.entityId ?? null,
      // новое поколение — счётчик тендера с нуля (проверка модели S7)
      tenderAttempts: 0,
      draftReason: generation > 1 ? 'requeued' : (extra?.draftReason ?? null),
    },
    update: { intakeId, generation, parentEntityType: prev?.entityType ?? null, parentEntityId: prev?.entityId ?? null },
  })
  return { generation, alert: false }
}

// ─────────────────────────────────────────────────────────────────────────
// Итерации тендера (40→15 при провале)
// ─────────────────────────────────────────────────────────────────────────

/**
 * Провал тендера: заказ ушёл в черновик (40→15). Наращивает счётчик
 * итераций, ставит метку причины; с TENDER_ALERT_AT круга — алерт
 * диспетчеру (рекомендация прогона модели: не запрещать, но поднять руку).
 */
export async function bumpTenderAttempt(
  requestId: string,
  reasonKey: 'tender_no_carrier' | 'tender_overdue',
): Promise<{ attempts: number; alert: boolean }> {
  const state = await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType: 'request', entityId: requestId } },
    create: { entityType: 'request', entityId: requestId, tenderAttempts: 1, draftReason: reasonKey },
    update: { tenderAttempts: { increment: 1 }, draftReason: reasonKey },
  })
  const attempts = state.tenderAttempts
  const alert = attempts >= TENDER_ALERT_AT
  if (alert) {
    const r = await db.request.findUnique({ where: { id: requestId }, select: { number: true, fromPoint: true, toPoint: true } })
    await notifyLogists({
      type: 'TENDER_ITERATION_ALERT',
      title: `Тендер ${attempts}-й круг · №${r?.number ?? ''}`,
      body: `${r?.fromPoint ?? ''} → ${r?.toPoint ?? ''}: заявка снова без исполнителя (${DRAFT_REASONS[reasonKey]}). Проверьте ставку или смените способ исполнения`,
      requestId,
    }).catch((e) => console.error('notification error TENDER_ITERATION_ALERT', e))
  }
  return { attempts, alert }
}

// ─────────────────────────────────────────────────────────────────────────
// Терминальные события: срыв (96) и отмена (97)
// ─────────────────────────────────────────────────────────────────────────

export interface TerminalResult {
  code: 96 | 97
  reasonLabel: string
  requeued: boolean
  /** создано новое поколение (нет — распределение ещё не произошло) */
  generationHint: number
}

/**
 * СРЫВ (96): исполнитель не выполнил обязательства. Откат всех действий
 * внутри заказа, заявка 1С возвращается в очередь (класс — всегда
 * «проблема исполнения»), следующее распределение создаст поколение N+1.
 */
export async function tearOffOrder(entityType: EntityType, entityId: string, reasonKey: string, actor: { login: string; name: string }): Promise<TerminalResult> {
  const from = await resolveUnified(entityType, entityId)
  if (!from) throw new Error('Заказ не найден')
  // единая машина состояний даёт причину запрета и для терминальных кодов
  // («выходов нет»), и для ранних («до 50 исполнитель ещё не назначен»)
  const guard = unifiedCanTransition(from.code, 96)
  if (!guard.ok) throw new Error(guard.why)
  const reasonLabel = TEAR_REASONS[reasonKey] ?? reasonKey
  await applyTerminal(entityType, entityId, 96, reasonKey, 'execution_problem')
  await rollbackEntity(entityType, entityId, 'tear_off', reasonLabel, actor)
  const requeued = await requeueIntake(entityType, entityId, actor, `срыв: ${reasonLabel}`)
  await plog({
    level: 'WARN', type: 'ORDER_TORN_OFF', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Заказ (${entityType === 'request' ? 'заявка' : 'собственный'} ${shortId(entityId)}) СОРВАН: ${reasonLabel}. Код 96; заявка ${requeued ? 'возвращена в очередь' : 'осталась без возврата (ошибка возврата)'}`,
  })
  notifyLive({ type: 'UNIFIED_TERMINAL' })
  return { code: 96, reasonLabel, requeued, generationHint: from.generation + 1 }
}

/**
 * ОТМЕНА (97): решение на нашей стороне или у заказчика. До старта — заявка
 * не возвращается (потребность исчезла); в пути — тот же сценарий, что срыв
 * (откат + возврат заявки + новое поколение). Класс причины, а не этап,
 * решает судьбу заявки (правило из прогона модели).
 */
export async function cancelOrder(entityType: EntityType, entityId: string, reasonKey: string, actor: { login: string; name: string }): Promise<TerminalResult> {
  const from = await resolveUnified(entityType, entityId)
  if (!from) throw new Error('Заказ не найден')
  const meta = CANCEL_REASONS[reasonKey]
  if (!meta) throw new Error('Неизвестная причина отмены')
  const guard = unifiedCanTransition(from.code, 97)
  if (!guard.ok) throw new Error(guard.why)
  await applyTerminal(entityType, entityId, 97, reasonKey, meta.cls)
  await rollbackEntity(entityType, entityId, 'cancel', meta.label, actor)
  const requeued = meta.cls === 'execution_problem'
    ? await requeueIntake(entityType, entityId, actor, `отмена: ${meta.label}`)
    : false
  await plog({
    type: 'ORDER_CANCELLED', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Заказ (${entityType === 'request' ? 'заявка' : 'собственный'} ${shortId(entityId)}) ОТМЕНЁН: ${meta.label} (код 97). Заявка ${requeued ? 'возвращена в очередь — создастся новое поколение' : 'не возвращается в очередь'}`,
  })
  notifyLive({ type: 'UNIFIED_TERMINAL' })
  return { code: 97, reasonLabel: meta.label, requeued, generationHint: from.generation + 1 }
}

/** Записать терминальный код в слой */
async function applyTerminal(entityType: EntityType, entityId: string, code: 96 | 97, reasonKey: string, cls: string) {
  await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType, entityId, terminalCode: code, terminalAt: new Date(),
      cancelReason: reasonKey, cancelClass: cls,
    },
    update: { terminalCode: code, terminalAt: new Date(), cancelReason: reasonKey, cancelClass: cls },
  })
}

/** Откат всех действий внутри заказа (механика платформы) */
async function rollbackEntity(entityType: EntityType, entityId: string, kind: 'tear_off' | 'cancel', reasonLabel: string, actor: { login: string; name: string }) {
  if (entityType === 'request') {
    // привлечённый: ставки отозваны, победитель снят, заявка — DELETED (архив)
    await db.bid.updateMany({ where: { requestId: entityId }, data: { withdrawn: true, isWinner: false } })
    await db.request.update({ where: { id: entityId }, data: { winnerId: null, bestRate: null, status: 'DELETED' } })
    await db.event.create({
      data: {
        requestId: entityId,
        type: kind === 'tear_off' ? 'ORDER_TORN_OFF' : 'ORDER_CANCELLED',
        message: `${kind === 'tear_off' ? 'Срыв заказа (код 96)' : 'Отмена заказа (код 97)'}: ${reasonLabel} — действия внутри заказа откатаны (${actor.name})`,
      },
    })
  } else {
    // собственный: рейс снимается, задание водителю аннулируется
    const legs = await kdb.leg.findMany({ where: { orderId: entityId }, select: { tripId: true, id: true } })
    const tripIds = [...new Set(legs.map((l) => l.tripId))]
    // плечи гасятся вместе с рейсом — ВСЕ, включая плечо обратки (обратка не
    // несёт orderId, только dealId): иначе «открытое» плечо мёртвого рейса
    // цепляет канал водителя (resolveOpenLeg) и резолвер слоя (ownTripLink),
    // а «Занятость» держит состав за отменённым рейсом
    const tripLegs = tripIds.length
      ? await kdb.leg.findMany({ where: { tripId: { in: tripIds } }, select: { id: true } })
      : []
    const legIds = [...new Set([...legs.map((l) => l.id), ...tripLegs.map((l) => l.id)])]
    await kdb.leg.updateMany({ where: { id: { in: legIds } }, data: { status: 'cancelled' } })
    for (const legId of legIds) {
      await kdb.statusEvent.create({ data: { legId, status: 'cancelled', actorRole: 'logist', result: 'applied' } })
    }
    for (const tripId of tripIds) {
      await kdb.trip.update({ where: { id: tripId }, data: { status: 'cancelled', ackStatus: 'pending', ackProblemReason: reasonLabel } })
      await kdb.tripEvent.create({ data: { tripId, type: 'cancelled', actorId: actor.name, payload: JSON.stringify({ reason: reasonLabel, unified: kind === 'tear_off' ? 96 : 97 }) } })
    }
    // собственный: терминальный статус заказа (аналог DELETED у привлечённого) —
    // путь поколения закончен, рабочие реестры его больше не предлагают; история
    // и карточка 96/97 живут в слое единой системы статусов
    await kdb.order.update({ where: { id: entityId }, data: { status: 'cancelled' } })
  }
}

/**
 * Возврат заявки «АЭМЗ потока» в очередь распределения. Заявка не умирает:
 * при следующем распределении из неё создастся заказ-поколение N+1.
 */
async function requeueIntake(entityType: EntityType, entityId: string, actor: { login: string; name: string }, why: string): Promise<boolean> {
  const state = await unifiedStateOf(entityType, entityId)
  if (!state?.intakeId) return false
  const intake = await db.intakeRequest.findUnique({ where: { id: state.intakeId } })
  if (!intake) return false
  if (intake.status === 'pending') return true // уже в очереди
  await db.intakeRequest.update({
    where: { id: intake.id },
    data: { status: 'pending', routedBy: null, routedAt: null, targetId: null },
  })
  await plog({
    type: 'INTAKE_REQUEUED', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    message: `Заявка потока №${intake.number} возвращена в очередь распределения (${why}) — при следующем распределении будет создано новое поколение заказа`,
  })
  notifyLive({ type: 'INTAKE_REQUEUED' })
  return true
}

// ─────────────────────────────────────────────────────────────────────────
// Петли до старта (зазоры из прогона модели)
// ─────────────────────────────────────────────────────────────────────────

/**
 * Экипаж отвалился до принятия задания (31→30, 32→30) или водитель отклонил
 * после подтверждения (33→30): рейс снимается, заказ возвращается на подбор.
 * Тот же класс события, что отклонение водителем — просто раньше по времени.
 *
 * После 50 (исполнитель назначен) петли НЕТ — точка невозврата: только
 * срыв (96) или отмена (97) с возвратом заявки и новым поколением.
 */
export async function loopOwnToCrew(orderId: string, reasonLabel: string, actor: { login: string; name: string }): Promise<void> {
  const from = await resolveUnified('dispatch_order', orderId)
  if (!from) throw new Error('Заказ не найден')
  const allowedFrom = new Set([31, 32, 33])
  if (!allowedFrom.has(from.code)) {
    throw new Error(`Возврат на подбор невозможен: код ${from.code} «${from.label}». Петля действует до кода 33 включительно; с 50 — только срыв/отмена с новым поколением`)
  }
  const legs = await kdb.leg.findMany({ where: { orderId }, select: { tripId: true, id: true } })
  // плечи гасим вместе с рейсом: мёртвое плечо не должно ни попадаться
  // водителю (resolveOpenLeg), ни решать статус заказа в слое (ownTripLink)
  await kdb.leg.updateMany({ where: { id: { in: legs.map((l) => l.id) } }, data: { status: 'cancelled' } })
  for (const leg of legs) {
    await kdb.statusEvent.create({ data: { legId: leg.id, status: 'cancelled', actorRole: 'logist', result: 'applied' } })
  }
  const tripIds = [...new Set(legs.map((l) => l.tripId))]
  for (const tripId of tripIds) {
    await kdb.trip.update({ where: { id: tripId }, data: { status: 'cancelled', ackStatus: 'pending', ackProblemReason: reasonLabel } })
    await kdb.tripEvent.create({ data: { tripId, type: 'cancelled', actorId: actor.name, payload: JSON.stringify({ reason: reasonLabel, unifiedLoop: true }) } })
  }
  await kdb.order.update({ where: { id: orderId }, data: { status: 'new' } })
  await plog({
    type: 'OWN_LOOP_TO_CREW', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    message: `Заказ собственного парка ${shortId(orderId)} возвращён на подбор экипажа (петля ${from.code}→30): ${reasonLabel}`,
  })
  notifyLive({ type: 'OWN_LOOP_TO_CREW' })
}

/**
 * Перевозчик выбран, но не подписывает договор (41→15, 42→15): заказ уходит
 * в черновик с меткой «перевозчик не подписал договор». Исполнение не
 * началось — работает принцип реанимации через черновик, как при провале
 * тендера.
 */
export async function loopRequestToDraft(requestId: string, actor: { login: string; name: string }): Promise<void> {
  const from = await resolveUnified('request', requestId)
  if (!from) throw new Error('Заявка не найдена')
  const allowedFrom = new Set([41, 42])
  if (!allowedFrom.has(from.code)) {
    throw new Error(`Возврат в черновик невозможен: код ${from.code} «${from.label}». Разрешено с 41 (перевозчик выбран) и 42 (договор оформляется)`)
  }
  await db.bid.updateMany({ where: { requestId }, data: { withdrawn: true, isWinner: false } })
  await db.request.update({ where: { id: requestId }, data: { winnerId: null, bestRate: null, status: 'DRAFT' } })
  await db.event.create({
    data: {
      requestId,
      type: 'MOVED_TO_DRAFT',
      message: `Перевозчик не подписал договор — заявка возвращена в черновики (${from.code}→15), можно перераспределить (${actor.name})`,
    },
  })
  await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType: 'request', entityId: requestId } },
    create: { entityType: 'request', entityId: requestId, draftReason: 'carrier_no_docs' },
    update: { draftReason: 'carrier_no_docs' },
  })
  await plog({
    type: 'REQUEST_LOOP_TO_DRAFT', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId,
    message: `Заявка ${shortId(requestId)} возвращена в черновик (${from.code}→15): перевозчик не подписал договор`,
  })
  notifyLive({ type: 'REQUEST_LOOP_TO_DRAFT', requestId })
}

// ─────────────────────────────────────────────────────────────────────────
// Претензионный слой
// ─────────────────────────────────────────────────────────────────────────

/**
 * Шаг претензии: none→R1 (выставлена)→R2 (в работе)→R3 (удовлетворена) |
 * R4 (отлонена). Слой доступен только на терминальных 95/96/97 и не двигает
 * основной статус: пусто = норма, претензия = исключение.
 */
export async function claimAdvance(entityType: EntityType, entityId: string, target: ClaimState, actor: { login: string; name: string }): Promise<ClaimState> {
  const row = await resolveUnified(entityType, entityId)
  if (!row) throw new Error('Заказ не найден')
  if (!UNIFIED_TERMINAL.has(row.code)) {
    throw new Error(`Претензионный слой доступен только на терминальных статусах (95/96/97) — текущий код ${row.code} «${row.label}»`)
  }
  const current = (row.claimState ?? 'none') as ClaimState | 'none'
  const allowed = CLAIM_NEXT[current]
  if (!allowed.includes(target)) {
    throw new Error(`Из «${current === 'none' ? 'нет претензии' : CLAIM_META[current as ClaimState].label}» нельзя перейти в ${target}; доступны: ${allowed.join(', ') || '—'}`)
  }
  await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: { entityType, entityId, claimState: target, claimUpdatedAt: new Date() },
    update: { claimState: target, claimUpdatedAt: new Date() },
  })
  await plog({
    type: 'CLAIM_ADVANCED', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Претензия по заказу ${shortId(entityId)}: ${CLAIM_META[target].label}`,
  })
  notifyLive({ type: 'CLAIM_ADVANCED' })
  return target
}

// ─────────────────────────────────────────────────────────────────────────
// КАРАНТИН (директива пользователя: «когда рейс хотят снять — сначала
// карантин»; заморожен для всех — проводить нельзя; снимает только
// поставивший логист и администраторы; удалить заказ можно только из карантина)
// ─────────────────────────────────────────────────────────────────────────

/** Кем и когда поставлен карантин */
export interface QuarantineActor {
  login: string
  name: string
  isAdmin?: boolean
}

/**
 * ПОСТАВИТЬ КАРАНТИН: заморозить заказ для всех. Дальнейшие переводы
 * статусов блокируются (корректировки, действия слоя); заявку нельзя
 * «случайно провести». Для привлечённого транспорта заявка на площадке
 * зеркалится в статус QUARANTINE (перевозчики видят паузу), код слоя
 * остаётся на реальном этапе.
 */
export async function unifiedQuarantineSet(
  entityType: EntityType,
  entityId: string,
  reason: string,
  actor: QuarantineActor,
): Promise<void> {
  const row = await resolveUnified(entityType, entityId)
  if (!row) throw new Error('Заказ не найден')
  if (row.quarantine) throw new Error('Заказ уже в карантине — сначала снимите его')
  if (UNIFIED_TERMINAL.has(row.code)) {
    throw new Error(`Заказ уже завершён (код ${row.code} «${row.label}») — карантин не нужен`)
  }
  const clean = reason.trim().slice(0, 500)
  if (!clean) throw new Error('Укажите причину карантина — она попадёт в журнал и на карточку заказа')

  // зеркало в статус площадки: перевозчики видят «заявка в карантине»
  if (entityType === 'request') {
    const r = await db.request.findUnique({ where: { id: entityId }, select: { status: true } })
    if (r && r.status !== 'QUARANTINE') {
      await db.request.update({
        where: { id: entityId },
        data: { status: 'QUARANTINE', statusBeforeQuarantine: r.status, quarantineReason: clean, quarantinedAt: new Date(), quarantinedBy: actor.name },
      })
    }
  }

  await db.unifiedOrderState.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType, entityId,
      quarantinedAt: new Date(), quarantinedBy: actor.login,
      quarantinedByName: actor.name, quarantineReason: clean,
    },
    update: {
      quarantinedAt: new Date(), quarantinedBy: actor.login,
      quarantinedByName: actor.name, quarantineReason: clean,
    },
  })
  await plog({
    level: 'WARN', type: 'ORDER_QUARANTINED', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Заказ (${entityType === 'request' ? 'заявка' : 'собственный'} ${shortId(entityId)}) ПОМЕЩЁН В КАРАНТИН: ${clean}. Проведение заказа остановлено для всех; снять карантин может ${actor.name} и администраторы`,
  })
  if (entityType === 'request') {
    await notifyLogists({
      type: 'REQUEST_QUARANTINED',
      title: `Заказ в карантине · ${row.label}`,
      body: `Карантин: ${clean} (поставил ${actor.name}). Заказ заморожен — провести дальше нельзя, удалить можно только из карантина`,
      requestId: entityId,
    }).catch((e) => console.error('notification error ORDER_QUARANTINED', e))
  }
  notifyLive({ type: 'ORDER_QUARANTINED' })
}

/**
 * СНЯТЬ КАРАНТИН: только логист, который его поставил, или администратор.
 * Привлечённой заявке возвращается её статус до карантина.
 */
export async function unifiedQuarantineClear(
  entityType: EntityType,
  entityId: string,
  actor: QuarantineActor,
): Promise<void> {
  const state = await unifiedStateOf(entityType, entityId)
  if (!state?.quarantinedAt) throw new Error('Заказа нет в карантине')
  const isOwner = state.quarantinedBy === actor.login
  const isAdmin = actor.isAdmin === true
  if (!isOwner && !isAdmin) {
    throw new Error(`Снять карантин может только логист, который его поставил (${state.quarantinedByName ?? '—'}), или администратор`)
  }
  const reason = state.quarantineReason ?? ''

  if (entityType === 'request') {
    const r = await db.request.findUnique({ where: { id: entityId }, select: { status: true, statusBeforeQuarantine: true } })
    if (r && r.status === 'QUARANTINE') {
      const back = r.statusBeforeQuarantine
        && ['DRAFT', 'PUBLISHED', 'AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'CONFIRMED'].includes(r.statusBeforeQuarantine)
        ? r.statusBeforeQuarantine
        : 'PUBLISHED'
      await db.request.update({
        where: { id: entityId },
        data: { status: back, statusBeforeQuarantine: null, quarantineReason: null, quarantinedAt: null, quarantinedBy: null },
      })
    }
  }

  await db.unifiedOrderState.update({
    where: { entityType_entityId: { entityType, entityId } },
    data: { quarantinedAt: null, quarantinedBy: null, quarantinedByName: null, quarantineReason: null },
  })
  await plog({
    type: 'ORDER_RELEASED', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Карантин снят (${entityType === 'request' ? 'заявка' : 'собственный'} ${shortId(entityId)}${reason ? `: ${reason}` : ''}) — заказ снова в работе`,
  })
  notifyLive({ type: 'ORDER_RELEASED' })
}

/**
 * ПРОВЕРКА ЗАМОРОЗКИ: заказ в карантине — проведение запрещено.
 * Вызывается из путей перевода статусов (корректировки, действия слоя).
 */
export async function unifiedQuarantineGuard(entityType: EntityType, entityId: string): Promise<void> {
  const state = await unifiedStateOf(entityType, entityId)
  if (!state?.quarantinedAt) return
  throw new Error(
    `Заказ в карантине${state.quarantineReason ? `: ${state.quarantineReason}` : ''} (поставил ${state.quarantinedByName ?? 'логист'}). Проведение остановлено для всех — сначала снимите карантин или удалите заказ`,
  )
}

/**
 * УДАЛИТЬ ЗАКАЗ ИЗ КАРАНТИНА (директива: «когда заявка или рейс в карантине,
 * то можно только тогда удалить»): путь срыва открыт только из карантина —
 * карантин выступает шагом безопасности на любом этапе (не только после 50).
 * Откат действий внутри заказа + терминальный код 96 + заявка 1С в очередь
 * (новое поколение). Вне карантина удаление запрещено.
 */
export async function unifiedQuarantineDelete(
  entityType: EntityType,
  entityId: string,
  reason: string,
  actor: QuarantineActor,
): Promise<TerminalResult> {
  const state = await unifiedStateOf(entityType, entityId)
  if (!state?.quarantinedAt) {
    throw new Error('Удаление заказа доступно только из карантина: сначала поместите заказ в карантин')
  }
  const clean = reason.trim().slice(0, 200)
  if (!clean) throw new Error('Укажите причину удаления — она попадёт в журнал')
  const from = await resolveUnified(entityType, entityId)
  if (!from) throw new Error('Заказ не найден')
  const quarantineReason = state.quarantineReason ?? ''
  const reasonLabel = clean || quarantineReason

  await applyTerminal(entityType, entityId, 96, 'quarantine_delete', 'execution_problem')
  await rollbackEntity(entityType, entityId, 'tear_off', `удаление из карантина: ${reasonLabel}`, actor)
  const requeued = await requeueIntake(entityType, entityId, actor, `удаление из карантина: ${reasonLabel}`)
  // карантин снимается вместе с заказом
  await db.unifiedOrderState.updateMany({
    where: { entityType, entityId },
    data: { quarantinedAt: null, quarantinedBy: null, quarantinedByName: null, quarantineReason: null },
  })
  await plog({
    level: 'WARN', type: 'ORDER_TORN_OFF', source: 'lib/unified-state',
    actor: { login: actor.login, name: actor.name },
    requestId: entityType === 'request' ? entityId : undefined,
    message: `Заказ (${entityType === 'request' ? 'заявка' : 'собственный'} ${shortId(entityId)}) УДАЛЁН ИЗ КАРАНТИНА: ${reasonLabel}. Код 96; заявка ${requeued ? 'возвращена в очередь — будет новое поколение' : 'без возврата (ошибка возврата)'}`,
  })
  notifyLive({ type: 'UNIFIED_TERMINAL' })
  return { code: 96, reasonLabel, requeued, generationHint: from.generation + 1 }
}

// ─────────────────────────────────────────────────────────────────────────
// Лента слоя для «Статусов заказов»
// ─────────────────────────────────────────────────────────────────────────

/**
 * Слой всех заказов платформы: живые + терминальные. Для терминальных
 * (96/97) добавляются данные для отображения карточки — их нет в обычных
 * лентах разделов (DELETED скрыт, рейс снят).
 */
export async function unifiedFeed(): Promise<{ rows: UnifiedRow[]; terminalDisplay: Record<string, TerminalDisplay> }> {
  const states = await db.unifiedOrderState.findMany({ orderBy: { updatedAt: 'desc' } })
  const intakeNumbers = new Map<string, string>()
  const intakeIds = [...new Set(states.map((s) => s.intakeId).filter((x): x is string => !!x))]
  if (intakeIds.length) {
    const intakes = await db.intakeRequest.findMany({ where: { id: { in: intakeIds } }, select: { id: true, number: true } })
    for (const i of intakes) intakeNumbers.set(i.id, i.number)
  }
  const rows: UnifiedRow[] = []
  const terminalDisplay: Record<string, TerminalDisplay> = {}
  for (const s of states) {
    const et = s.entityType as EntityType
    const resolved = await resolveUnified(et, s.entityId)
    if (!resolved) continue
    resolved.intakeNumber = s.intakeId ? intakeNumbers.get(s.intakeId) ?? null : null
    rows.push(resolved)
    if (resolved.terminalCode) {
      const disp = et === 'request'
        ? await db.request.findUnique({ where: { id: s.entityId }, select: { number: true, fromPoint: true, toPoint: true, cargo: true, tonnage: true, loadDate: true, createdBy: true, updatedAt: true } })
        : await kdb.order.findUnique({ where: { id: s.entityId }, select: { number: true, loadPoint: true, unloadPoint: true, product: true, customer: true, loadDatePlan: true, createdAt: true } })
      if (disp) {
        terminalDisplay[s.entityId] = et === 'request'
          ? {
            number: (disp as { number: string }).number,
            route: `${(disp as { fromPoint: string }).fromPoint} → ${(disp as { toPoint: string }).toPoint}`,
            cargo: (disp as { cargo: string }).cargo,
            head: (disp as { createdBy: string }).createdBy,
            dateMs: new Date((disp as { updatedAt: Date }).updatedAt).getTime(),
          }
          : {
            number: (disp as { number: string }).number,
            route: `${(disp as { loadPoint: string }).loadPoint} → ${(disp as { unloadPoint: string }).unloadPoint}`,
            cargo: (disp as { product: string }).product,
            head: (disp as { customer: string }).customer,
            dateMs: new Date((disp as { createdAt: Date }).createdAt).getTime(),
          }
      }
    }
  }
  return { rows, terminalDisplay }
}

export interface TerminalDisplay {
  number: string
  route: string
  cargo: string
  head: string
  dateMs: number
}

function shortId(id: string): string {
  return id.length > 10 ? `…${id.slice(-6)}` : id
}

// страховка ошибок слоя не должна ломать платформу
export { plogError }
