#!/usr/bin/env bun
/**
 * Восстановление живого демо-состояния очереди «АЭМЗ поток» после сброса
 * базы песочницы (Task 215): как на живом стенде —
 *   P-1 — распределена в собственный парк Соколовым (заказ INTAKE-P-1
 *         привязан к заявке, карточка — в «Распределённых»);
 *   P-2 — ждёт распределения (очередь логиста).
 * Сид-наполнение (P-1..P-7) убирается: живой стенд показывает двух.
 * Запуск: bun scripts/restore-intake-demo.ts
 */
import { db as pdb } from '../src/lib/db'
import { db as kdb } from '../src/lib/kontur/db'
import { bindOrderToIntake } from '../src/lib/unified-state'
import { audit } from '../src/lib/kontur/audit'

async function main() {
  // демо-очередь сид-скрипта — убрать (живой стенд: P-1 own, P-2 pending)
  await pdb.intakeRequest.deleteMany({ where: { id: { startsWith: 'seedint-' } } })
  await pdb.intakeRequest.deleteMany({ where: { number: { in: ['P-1', 'P-2'] } } })

  // ——— P-1: распределена в собственный парк ———
  const p1 = await pdb.intakeRequest.create({
    data: {
      number: 'P-1', customer: 'Абинский ЭМЗ', cargo: 'Металлоконструкции',
      tonnage: 20, truckType: 'Тент', fromPoint: 'АЭМЗ (Абинск)', toPoint: 'Санкт-Петербург',
      loadDate: '12.01.2027', loadWindow: '08:00–14:00', rate: 3170,
      source: 'demo', comment: 'Демо-заявка потока (как из 1С)', status: 'pending',
    },
  })
  // заказ собственного парка — как создаёт распределение «В собственный»
  const order = await kdb.order.create({
    data: {
      externalId: 'INTAKE-P-1', number: 'P-1', customer: 'Абинский ЭМЗ',
      product: 'Металлоконструкции', loadPoint: 'АЭМЗ (Абинск)', unloadPoint: 'Санкт-Петербург',
      loadDatePlan: new Date('2027-01-12T00:00:00Z'), tariff: 63400,
      source: 'intake', status: 'new',
      extra: JSON.stringify({
        from: 'АЭМЗ поток', intakeId: p1.id, intakeNumber: 'P-1',
        loadWindow: '08:00–14:00', comment: 'Демо-заявка потока (как из 1С)', searchSource: 'demo',
      }),
    },
  })
  await bindOrderToIntake('dispatch_order', order.id, p1.id)
  await pdb.intakeRequest.update({
    where: { id: p1.id },
    data: { status: 'own', routedBy: 'Соколов Дмитрий Алексеевич', routedAt: new Date('2026-12-29T10:00:00Z'), targetId: order.id },
  })
  await audit({
    actorRole: 'logist', actorName: 'Соколов Д.А.', object: 'order', objectId: order.id,
    field: 'intake', was: 'P-1 в очереди потока', became: 'заказ собственного парка',
    comment: 'Распределение заявки №P-1 в собственный парк (восстановление демо-стенда)',
  })

  // ——— P-2: ждёт распределения ———
  await pdb.intakeRequest.create({
    data: {
      number: 'P-2', customer: 'Агрокомплекс Ростов', cargo: 'Арматура',
      tonnage: 11.5, truckType: 'Тент', fromPoint: 'АЭМЗ (Абинск)', toPoint: 'Ставрополь',
      loadDate: '13.01.2027', loadWindow: '08:00–14:00', rate: 2900,
      source: 'demo', comment: 'Демо-заявка потока (как из 1С)', status: 'pending',
    },
  })

  const rows = await pdb.intakeRequest.findMany({ orderBy: { number: 'asc' } })
  console.log('INTAKE_RESTORED', JSON.stringify(rows.map((r) => ({ n: r.number, s: r.status, target: r.targetId ? 'order' : null }))))
}

main().catch((e) => {
  console.error('INTAKE_RESTORE_FAIL', e)
  process.exit(1)
})
