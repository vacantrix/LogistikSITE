/**
 * Бэкфилл полей транспортной накладной в заказах собственного парка.
 *
 * В Order (DispatchOrder) добавлены ТН-поля (truckType, weightT, loadWindow,
 * driverComment, consignee…). Старые заказы заполняются, чтобы карточка сразу
 * показывала полную информацию:
 *   — extra-JSON (мастер «Добавить заявку» писал туда purpose/loadWindow/
 *     comment/tonnage до появления отдельных колонок);
 *   — заявка потока IntakeRequest (order.externalId = INTAKE-P-N или
 *     intake.targetId = order.id): truckType, tonnage, comment, loadWindow;
 *   — грузоотправитель: погрузка на Абинске (завод АЭМЗ) → «Абинский ЭМЗ»;
 *   — демо-карта src/lib/kontur/order-tn-demo.ts (та же, что в сидах):
 *     вес/окна/упаковка/грузополучатель/комментарий водителю для демо-заказов.
 * Поля, которых нет ни в одном источнике, остаются NULL: карточка честно
 * покажет «—», реквизиты не выдумываем.
 *
 * Запуск: bun scripts/backfill-order-tn.ts
 */
import { db as kdb } from '../src/lib/kontur/db'
import { db as pdb } from '../src/lib/db'
import { ORDER_TN_DEMO } from '../src/lib/kontur/order-tn-demo'

type ExtraFields = {
  purpose?: string
  loadWindow?: string
  comment?: string
  tonnage?: number
  from?: string
}

async function main() {
  const orders = await kdb.order.findMany()
  const intakes = await pdb.intakeRequest.findMany()
  const intakeByNumber = new Map(intakes.map((i) => [i.number, i]))
  const intakeByTarget = new Map(intakes.filter((i) => i.targetId).map((i) => [i.targetId as string, i]))

  let filled = 0
  const touched: string[] = []
  for (const o of orders) {
    // 1) extra-JSON (мастер «Добавить заявку» до отдельной колонки)
    let extra: ExtraFields = {}
    if (o.extra) {
      try {
        extra = JSON.parse(o.extra) as ExtraFields
      } catch {
        extra = {}
      }
    }
    // 2) заявка потока: INTAKE-P-N по externalId или targetId = order.id
    const intakeNumber = o.externalId.startsWith('INTAKE-') ? o.externalId.slice('INTAKE-'.length) : null
    const intake = (intakeNumber ? intakeByNumber.get(intakeNumber) : null) ?? intakeByTarget.get(o.id) ?? null
    // 3) демо-карта (вес, окна, упаковка, грузополучатель, комментарий водителю)
    const demo = ORDER_TN_DEMO[o.number] ?? {}

    const patch: Record<string, string | number | null> = {}
    if (o.truckType == null && (demo.truckType ?? intake?.truckType)) patch.truckType = demo.truckType ?? intake?.truckType
    if (o.weightT == null) {
      const t = demo.weightT ?? intake?.tonnage ?? extra.tonnage
      if (t != null && t > 0) patch.weightT = t
    }
    if (o.volumeM3 == null && demo.volumeM3 != null) patch.volumeM3 = demo.volumeM3
    if (o.packages == null && demo.packages) patch.packages = demo.packages
    if (o.loadWindow == null) {
      const w = extra.loadWindow ?? intake?.loadWindow ?? demo.loadWindow
      if (w) patch.loadWindow = w
    }
    if (o.unloadWindow == null && demo.unloadWindow) patch.unloadWindow = demo.unloadWindow
    if (o.purpose == null && (extra.purpose ?? demo.purpose)) patch.purpose = extra.purpose ?? demo.purpose
    if (o.driverComment == null) {
      // || а не ??: пустой комментарий заявки не должен перекрывать демо-карту
      const c = extra.comment || intake?.comment || demo.driverComment
      if (c) patch.driverComment = c
    }
    if (o.consignorPhone == null && demo.consignorPhone) patch.consignorPhone = demo.consignorPhone
    if (o.consigneeName == null && demo.consigneeName) patch.consigneeName = demo.consigneeName
    if (o.consigneeContact == null && demo.consigneeContact) patch.consigneeContact = demo.consigneeContact
    if (o.consigneePhone == null && demo.consigneePhone) patch.consigneePhone = demo.consigneePhone
    if (o.consigneeEmail == null && demo.consigneeEmail) patch.consigneeEmail = demo.consigneeEmail
    // ставка ₽/т: только где стоимость — цена за рейс (демо мастера: тариф = ставка × вес)
    if (o.rate == null && o.tariff != null && (o.weightT ?? patch.weightT) != null && (o.weightT ?? patch.weightT)! > 0) {
      const w = (o.weightT ?? patch.weightT) as number
      if (o.source === 'intake' && o.number.startsWith('INTAKE-')) {
        patch.rate = Math.round((o.tariff / w) * 100) / 100
      }
    }
    // грузоотправитель: погрузка на заводе АЭМЗ (Абинск) — отправитель завод
    if (o.consignorName == null && o.loadPoint && o.loadPoint.toLowerCase().includes('абинск')) {
      patch.consignorName = 'Абинский ЭМЗ (завод)'
    }

    if (Object.keys(patch).length > 0) {
      await kdb.order.update({ where: { id: o.id }, data: patch })
      filled++
      touched.push(`${o.number}: ${Object.keys(patch).join(', ')}`)
    }
  }
  console.log(`BACKFILL: заказов обновлено ${filled} из ${orders.length}`)
  for (const line of touched) console.log('  ·', line)
  await kdb.$disconnect()
  await pdb.$disconnect()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
