import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { requireKonturPerm } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

/**
 * «ИЗМЕНИТЬ ДАННЫЕ» карточки рейса — инлайн-редактор без отдельного окна
 * (директива: корректировка работает как редактор, каждый элемент блока
 * меняется прямо в карточке, изменённые поля — с подсветкой).
 *
 * Патчатся только поля, ЯВНО переданные в запросе (не передано — не трогаем):
 *   — orders: поля заказов завода (номер, внешний номер, заказчик, груз, пункты,
 *             даты и окна, вес/объём/упаковка, тип ТС, ставка и стоимость, КП,
 *             стороны перевозки, комментарий водителю);
 *   — legs:   поля плечей (пункты, даты, груз, вес, км) — в карточке плечо
 *             показывает свои адреса и груз, правка меняет то, что видно;
 *   — deals:  поля сделок ATI.SU обратки (маршрут, груз, ставка, контакты).
 *
 * Каждое изменение пишется в единый журнал платформы (было → стало),
 * чтобы окно «Логи» карточки показывало правки сразу.
 */
const ORDER_TEXT: Record<string, string> = {
  number: 'заказ завода', externalId: 'внешний номер', customer: 'заказчик',
  product: 'груз', loadPoint: 'погрузка', unloadPoint: 'выгрузка', truckType: 'тип ТС',
  packages: 'упаковка', loadWindow: 'окно погрузки', unloadWindow: 'окно выгрузки',
  kp: 'КП', consignorName: 'грузоотправитель', consignorPhone: 'телефон грузоотправителя',
  consigneeName: 'грузополучатель', consigneeContact: 'контакт на выгрузке',
  consigneePhone: 'телефон на выгрузке', driverComment: 'комментарий водителю',
}
const ORDER_NUM: Record<string, string> = {
  weightT: 'вес груза, т', volumeM3: 'объём, м³', rate: 'ставка, ₽/т', tariff: 'стоимость перевозки',
}
const ORDER_DATE: Record<string, string> = {
  loadDatePlan: 'дата погрузки', unloadDatePlan: 'дата выгрузки',
}
const LEG_TEXT: Record<string, string> = {
  loadPoint: 'погрузка', unloadPoint: 'выгрузка', cargoDesc: 'груз',
}
const LEG_NUM: Record<string, string> = {
  weightT: 'вес груза, т', kmPlan: 'плановые км', rate: 'ставка',
}
const LEG_DATE: Record<string, string> = {
  loadDatePlan: 'дата погрузки', unloadDatePlan: 'дата выгрузки',
}
const DEAL_TEXT: Record<string, string> = {
  from: 'погрузка (от)', fromRegion: 'регион погрузки', to: 'выгрузка (до)', toRegion: 'регион выгрузки',
  cargo: 'груз', payment: 'оплата', carrierFirm: 'грузовладелец', contactName: 'контакт грузовладельца',
  contactPhone: 'телефон грузовладельца', comment: 'условия договорённости',
  loadDateFrom: 'окно погрузки, с', loadDateTo: 'окно погрузки, до',
}
const DEAL_NUM: Record<string, string> = {
  km: 'км', weightT: 'вес груза, т', volumeM3: 'объём, м³', rate: 'ставка', perKm: '₽/км', ndsPct: 'НДС, %',
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v.trim() : null)
const num = (v: unknown): number | null | undefined => {
  if (v === null || v === '') return null
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = Number(v.replace(',', '.'))
    return Number.isNaN(n) ? undefined : n
  }
  return undefined
}
const date = (v: unknown): Date | null | undefined => {
  if (v === null || v === '') return null
  if (typeof v !== 'string') return undefined
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? undefined : d
}
const fmt = (v: unknown): string => (v === null || v === undefined ? '—' : String(v))

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireKonturPerm('own:orderEdit')
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Пустой запрос' } }, { status: 400 })
  }
  const trip = await db.trip.findUnique({ where: { id } })
  if (!trip) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Рейс не найден' } }, { status: 404 })
  const actorRole = auth.user.role === 'admin' ? 'admin' : 'logist'
  const actorName = auth.user.fullName
  let changed = 0

  // ——— заказы завода (ключ — id заказа из плечей рейса) ———
  const orderPatches: { id: string; data: Record<string, unknown> }[] = []
  for (const op of Array.isArray(body.orders) ? body.orders : []) {
    if (!op || typeof op !== 'object' || typeof op.id !== 'string') continue
    const order = await db.order.findUnique({ where: { id: op.id } })
    if (!order) continue
    const leg = await db.leg.findFirst({ where: { tripId: trip.id, orderId: order.id } })
    if (!leg) continue // заказ не из этого рейса — не трогаем
    const patch: Record<string, unknown> = {}
    const notes: { field: string; label: string; was: unknown; became: unknown }[] = []
    for (const [k, label] of Object.entries(ORDER_TEXT)) {
      if (!(k in op)) continue
      const became = str(op[k]) ?? ''
      const was = (order as unknown as Record<string, string | null>)[k] ?? ''
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    for (const [k, label] of Object.entries(ORDER_NUM)) {
      if (!(k in op)) continue
      const became = num(op[k])
      if (became === undefined) return NextResponse.json({ error: { code: 'VALIDATION', message: `Некорректное число: ${label}` } }, { status: 400 })
      const was = (order as unknown as Record<string, number | null>)[k] ?? null
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    for (const [k, label] of Object.entries(ORDER_DATE)) {
      if (!(k in op)) continue
      const became = date(op[k])
      if (became === undefined) return NextResponse.json({ error: { code: 'VALIDATION', message: `Некорректная дата: ${label}` } }, { status: 400 })
      const was = (order as unknown as Record<string, Date | null>)[k] ?? null
      if ((became?.getTime() ?? null) !== (was?.getTime() ?? null)) {
        patch[k] = became
        notes.push({ field: k, label, was: was?.toLocaleDateString('ru-RU') ?? '—', became: became?.toLocaleDateString('ru-RU') ?? '—' })
      }
    }
    if (Object.keys(patch).length > 0) {
      if (patch.number === '') return NextResponse.json({ error: { code: 'VALIDATION', message: 'Номер заказа не может быть пустым' } }, { status: 400 })
      if (patch.externalId === '') return NextResponse.json({ error: { code: 'VALIDATION', message: 'Внешний номер не может быть пустым' } }, { status: 400 })
      const ext = typeof patch.externalId === 'string' ? patch.externalId : null
      if (ext && await db.order.findFirst({ where: { externalId: ext, NOT: { id: order.id } } })) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: `Внешний номер «${ext}» уже занят другим заказом` } }, { status: 400 })
      }
      orderPatches.push({ id: order.id, data: patch })
      for (const n of notes) {
        await audit({
          actorRole, actorName, object: 'order', objectId: order.id, field: n.field,
          was: fmt(n.was), became: fmt(n.became), comment: `Изменить данные · рейс: ${n.label} (заказ ${order.number})`,
        })
      }
      changed += notes.length
    }
  }

  // ——— плечи рейса ———
  const legPatches: { id: string; data: Record<string, unknown> }[] = []
  for (const lp of Array.isArray(body.legs) ? body.legs : []) {
    if (!lp || typeof lp !== 'object' || typeof lp.id !== 'string') continue
    const leg = await db.leg.findUnique({ where: { id: lp.id } })
    if (!leg || leg.tripId !== trip.id) continue
    const patch: Record<string, unknown> = {}
    const notes: { field: string; label: string; was: unknown; became: unknown }[] = []
    for (const [k, label] of Object.entries(LEG_TEXT)) {
      if (!(k in lp)) continue
      const became = str(lp[k]) ?? ''
      const was = (leg as unknown as Record<string, string | null>)[k] ?? ''
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    for (const [k, label] of Object.entries(LEG_NUM)) {
      if (!(k in lp)) continue
      const became = num(lp[k])
      if (became === undefined) return NextResponse.json({ error: { code: 'VALIDATION', message: `Некорректное число: плечо · ${label}` } }, { status: 400 })
      const was = (leg as unknown as Record<string, number | null>)[k] ?? null
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    for (const [k, label] of Object.entries(LEG_DATE)) {
      if (!(k in lp)) continue
      const became = date(lp[k])
      if (became === undefined) return NextResponse.json({ error: { code: 'VALIDATION', message: `Некорректная дата: плечо · ${label}` } }, { status: 400 })
      const was = (leg as unknown as Record<string, Date | null>)[k] ?? null
      if ((became?.getTime() ?? null) !== (was?.getTime() ?? null)) {
        patch[k] = became
        notes.push({ field: k, label, was: was?.toLocaleDateString('ru-RU') ?? '—', became: became?.toLocaleDateString('ru-RU') ?? '—' })
      }
    }
    if (Object.keys(patch).length > 0) {
      legPatches.push({ id: leg.id, data: patch })
      for (const n of notes) {
        await audit({
          actorRole, actorName, object: 'leg', objectId: leg.id, field: n.field,
          was: fmt(n.was), became: fmt(n.became), comment: `Изменить данные · рейс: плечо ${leg.seq} · ${n.label}`,
        })
      }
      changed += notes.length
    }
  }

  // ——— сделки ATI.SU (плечи обратки) ———
  const dealPatches: { id: string; data: Record<string, unknown> }[] = []
  for (const dp of Array.isArray(body.deals) ? body.deals : []) {
    if (!dp || typeof dp !== 'object' || typeof dp.id !== 'string') continue
    const deal = await db.atiDeal.findUnique({ where: { id: dp.id } })
    if (!deal) continue
    const leg = await db.leg.findFirst({ where: { tripId: trip.id, dealId: deal.id } })
    if (!leg) continue // сделка не из этого рейса — не трогаем
    const patch: Record<string, unknown> = {}
    const notes: { field: string; label: string; was: unknown; became: unknown }[] = []
    for (const [k, label] of Object.entries(DEAL_TEXT)) {
      if (!(k in dp)) continue
      const became = str(dp[k]) ?? ''
      const was = (deal as unknown as Record<string, string | null>)[k] ?? ''
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    for (const [k, label] of Object.entries(DEAL_NUM)) {
      if (!(k in dp)) continue
      const became = num(dp[k])
      if (became === undefined) return NextResponse.json({ error: { code: 'VALIDATION', message: `Некорректное число: сделка · ${label}` } }, { status: 400 })
      const was = (deal as unknown as Record<string, number | null>)[k] ?? null
      if (became !== was) { patch[k] = became; notes.push({ field: k, label, was, became }) }
    }
    if (Object.keys(patch).length > 0) {
      if (patch.carrierFirm === '') return NextResponse.json({ error: { code: 'VALIDATION', message: 'Грузовладелец не может быть пустым' } }, { status: 400 })
      dealPatches.push({ id: deal.id, data: patch })
      for (const n of notes) {
        await audit({
          actorRole, actorName, object: 'ati_deal', objectId: deal.id, field: n.field,
          was: fmt(n.was), became: fmt(n.became), comment: `Изменить данные · рейс: обратка ATI.SU · ${n.label}`,
        })
      }
      changed += notes.length
    }
  }

  if (changed === 0) {
    return NextResponse.json({ ok: true, changed: 0, message: 'Нет изменений' })
  }
  for (const p of orderPatches) await db.order.update({ where: { id: p.id }, data: p.data })
  for (const p of legPatches) await db.leg.update({ where: { id: p.id }, data: p.data })
  for (const p of dealPatches) await db.atiDeal.update({ where: { id: p.id }, data: p.data })
  return NextResponse.json({ ok: true, changed })
}
