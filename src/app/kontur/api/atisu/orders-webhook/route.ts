import { NextResponse } from 'next/server'
import { applyWebhookOrder } from '@/lib/kontur/atisu/orders'

export const dynamic = 'force-dynamic'

// Вебхук ATI.SU — мгновенный канал автоприёма: биржа присылает заказ, как только
// по нему заключилась сделка с АЭМЗ (перевозчиком), и заявка сразу появляется
// в «Моих заявках» раздела ATI.SU — руками вносить ничего не нужно.
//
//   POST /api/atisu/orders-webhook
//   Тело: заказ ATI.SU (объектом или { order: {...} }).
//   Защита: если задан ATISU_WEBHOOK_SECRET — совпадение секрета обязательно
//   (заголовок x-ati-secret или поле secret в теле).
//
// Адрес для настройки в кабинете ATI.SU (вебхуки → добавить):
//   https://<домен>/kontur/api/atisu/orders-webhook

const SECRET = process.env.ATISU_WEBHOOK_SECRET ?? ''

export async function POST(req: Request) {
  if (SECRET) {
    const header = req.headers.get('x-ati-secret') ?? ''
    let body: Record<string, unknown> = {}
    try { body = await req.json() } catch { body = {} }
    const supplied = header || (typeof body.secret === 'string' ? body.secret : '')
    if (supplied !== SECRET) {
      return NextResponse.json({ error: { code: 'AUTH', message: 'Неверный секрет вебхука' } }, { status: 401 })
    }
    const order = body.order ?? body
    return handle(order)
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Пустое тело вебхука' } }, { status: 400 })
  }
  const b = body as Record<string, unknown>
  return handle(b.order ?? b)
}

async function handle(order: unknown): Promise<Response> {
  try {
    const r = await applyWebhookOrder(order)
    return NextResponse.json({
      ok: true,
      isNew: r.isNew,
      deal: r.deal,
      message: r.isNew
        ? `Заявка ${r.deal.from} → ${r.deal.to} заведена автоматически по вебхуку биржи`
        : `Заявка ${r.deal.from} → ${r.deal.to} обновлена по вебхуку биржи`,
    })
  } catch (e) {
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: e instanceof Error ? e.message : 'Не удалось разобрать заказ вебхука' } },
      { status: 400 },
    )
  }
}
