import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { plogError } from '@/lib/platform-log'
import {
  tearOffOrder, cancelOrder, loopOwnToCrew, loopRequestToDraft,
  unifiedQuarantineSet, unifiedQuarantineClear, unifiedQuarantineGuard, unifiedQuarantineDelete,
} from '@/lib/unified-state'
import { CANCEL_REASONS, TEAR_REASONS } from '@/lib/unified-codes'
import type { EntityType } from '@/lib/unified-state'

export const dynamic = 'force-dynamic'

/**
 * POST /api/unified/action — действия единой системы статусов.
 *
 *   action=quarantine          — КАРАНТИН: заморозка заказа для всех (провести
 *                                нельзя); снять — только поставивший и админы
 *   action=unquarantine        — снять карантин (логист-инициатор или админ)
 *   action=delete              — УДАЛИТЬ заказ — только из карантина (откат,
 *                                терминальный 96, заявка 1С в очередь)
 *   action=tear_off            — СРЫВ (96) после 50 (в карантине запрещён —
 *                                удаление только кнопкой delete)
 *   action=cancel              — ОТМЕНА (97): класс причины решает судьбу заявки
 *   action=loop_crew           — петля 31→30 / 32→30 / 33→30 (экипаж отвалился)
 *   action=carrier_back_draft  — петля 41→15 / 42→15 (перевозчик не подписал договор)
 *
 * Претензионный слой (R1–R4) убран с платформы: претензиями занимается
 * только администрация напрямую в ATI.SU.
 *
 * Тело: { entityType: 'request' | 'dispatch_order', entityId, action, reason? }
 */
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function POST(req: Request) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })

  const entityType = str(body.entityType, 20)
  const entityId = str(body.entityId, 64)
  const action = str(body.action, 40)
  if (entityType !== 'request' && entityType !== 'dispatch_order') {
    return NextResponse.json({ error: 'entityType — request или dispatch_order' }, { status: 400 })
  }
  if (!entityId) return NextResponse.json({ error: 'Не указан заказ' }, { status: 400 })
  const actor = { login: auth.login, name: auth.name, isAdmin: auth.role === 'admin' }

  try {
    // карантин управляется отдельными действиями; остальное — только вне карантина
    if (action !== 'quarantine' && action !== 'unquarantine' && action !== 'delete') {
      await unifiedQuarantineGuard(entityType as EntityType, entityId)
    }
    switch (action) {
      case 'quarantine': {
        const reason = str(body.reason, 500)
        if (!reason) return NextResponse.json({ error: 'Укажите причину карантина — она попадёт в журнал и на карточку заказа' }, { status: 400 })
        await unifiedQuarantineSet(entityType as EntityType, entityId, reason, actor)
        return NextResponse.json({ ok: true, quarantined: true })
      }
      case 'unquarantine': {
        await unifiedQuarantineClear(entityType as EntityType, entityId, actor)
        return NextResponse.json({ ok: true, quarantined: false })
      }
      case 'delete': {
        const reason = str(body.reason, 200)
        if (!reason) return NextResponse.json({ error: 'Укажите причину удаления — она попадёт в журнал' }, { status: 400 })
        const res = await unifiedQuarantineDelete(entityType as EntityType, entityId, reason, actor)
        return NextResponse.json({ ok: true, ...res, deleted: true })
      }
      case 'tear_off': {
        const reason = str(body.reason, 64) || 'no_show'
        if (!TEAR_REASONS[reason]) return NextResponse.json({ error: 'Неизвестная причина срыва' }, { status: 400 })
        const res = await tearOffOrder(entityType as EntityType, entityId, reason, actor)
        return NextResponse.json({ ok: true, ...res })
      }
      case 'cancel': {
        const reason = str(body.reason, 64) || 'need_gone'
        if (!CANCEL_REASONS[reason]) return NextResponse.json({ error: 'Неизвестная причина отмены' }, { status: 400 })
        const res = await cancelOrder(entityType as EntityType, entityId, reason, actor)
        return NextResponse.json({ ok: true, ...res })
      }
      case 'loop_crew': {
        if (entityType !== 'dispatch_order') {
          return NextResponse.json({ error: 'Петля подбора — только для собственного транспорта' }, { status: 400 })
        }
        const reason = str(body.reason, 200) || 'Экипаж недоступен'
        await loopOwnToCrew(entityId, reason, actor)
        return NextResponse.json({ ok: true, code: 30 })
      }
      case 'carrier_back_draft': {
        if (entityType !== 'request') {
          return NextResponse.json({ error: 'Возврат в черновик — только для привлечённого транспорта' }, { status: 400 })
        }
        await loopRequestToDraft(entityId, actor)
        return NextResponse.json({ ok: true, code: 15 })
      }
      default:
        return NextResponse.json({ error: `Неизвестное действие «${action}»` }, { status: 400 })
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await plogError('api/unified/action', e, {
      type: 'UNIFIED_ACTION_FAILED', source: 'api/unified/action',
      message: `Действие ${action} по ${entityType} отклонено: ${msg}`,
    })
    return NextResponse.json({ error: msg }, { status: 409 })
  }
}
