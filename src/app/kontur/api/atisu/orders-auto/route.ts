import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import { atisuConfigured } from '@/lib/kontur/atisu/client'
import {
  demoIncomingOrder, getSyncState, recentAutoDeals, runOrdersSync, setSyncSettings,
} from '@/lib/kontur/atisu/orders'

export const dynamic = 'force-dynamic'

// Автоприём заявок ATI.SU — заказы биржи, по которым АЭМЗ заключился как
// перевозчик, попадают на платформу без ручного внесения.
//
//   GET  /api/atisu/orders-auto                → состояние канала: настройки,
//                                                 последний съём, последние авто-заявки
//   POST /api/atisu/orders-auto { action:'toggle', enabled }
//                                             → включить/выключить автоприём
//   POST /api/atisu/orders-auto { action:'interval', minutes }
//                                             → интервал съёма из ATI.SU API
//   POST /api/atisu/orders-auto { action:'run' }
//                                             → снять заказы сейчас
//   POST /api/atisu/orders-auto { action:'demo' }
//                                             → демо-приём: имитация входящего
//                                               заказа (стенд без ключа биржи)

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy']))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к автоприёму ATI.SU. Его выдаёт администрация в «Профилях и доступах»' } },
      { status: 403 },
    )
  }
  const [state, recent] = await Promise.all([getSyncState(), recentAutoDeals(5)])
  return NextResponse.json({ configured: atisuConfigured(), state, recent })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'own:atisu')
  if (denied) return denied

  if (body.action === 'toggle') {
    if (typeof body.enabled !== 'boolean') {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите enabled (true/false)' } }, { status: 400 })
    }
    const state = await setSyncSettings({ enabled: body.enabled })
    return NextResponse.json({
      ok: true,
      state,
      message: body.enabled
        ? 'Автоприём включён: заказы, по которым вы заключились на бирже как перевозчик, будут приходить в «Мои заявки» сами'
        : 'Автоприём выключен — заявки с биржи придётся вносить руками',
    })
  }

  if (body.action === 'interval') {
    const minutes = Number(body.minutes)
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Интервал — от 1 до 720 минут' } }, { status: 400 })
    }
    const state = await setSyncSettings({ intervalMin: Math.round(minutes) })
    return NextResponse.json({
      ok: true,
      state,
      message: `Интервал съёма заказов: каждые ${Math.round(minutes)} мин. Платформа сама забирает заказы из ATI.SU API`,
    })
  }

  if (body.action === 'run') {
    const res = await runOrdersSync('manual')
    return NextResponse.json({
      ok: res.ok,
      result: res,
      state: await getSyncState(),
      message: res.ok
        ? `Съём завершён: новых заявок ${res.created}, обновлено ${res.updated}. Список — в «Моих заявках»`
        : res.error ?? 'Съём не удался',
    })
  }

  if (body.action === 'demo') {
    const r = await demoIncomingOrder()
    return NextResponse.json({
      ok: true,
      state: await getSyncState(),
      deal: r.deal,
      message: `Демо-заявка принята автоматически: ${r.deal.from} → ${r.deal.to} (${r.deal.cargo}) — руками ничего не вносилось, заявка уже в «Моих заявках»`,
    })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
