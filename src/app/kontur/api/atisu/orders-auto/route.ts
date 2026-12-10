import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import { atisuConfiguredAsync } from '@/lib/kontur/atisu/client'
import {
  demoIncomingOrder, getSyncState, getWebhookInfo, recentAutoDeals, registerOrdersWebhook,
  refreshWebhookStatus, runOrdersSync, setSyncSettings, testWebhookMessage,
} from '@/lib/kontur/atisu/orders'

export const dynamic = 'force-dynamic'

// Автоприём заявок ATI.SU — заказы биржи, по которым АЭМЗ заключилась как
// перевозчик, попадают на платформу без ручного внесения.
//
//   GET  /api/atisu/orders-auto                → состояние канала: настройки,
//                                                 последний съём, вебхук,
//                                                 последние авто-заявки
//   POST /api/atisu/orders-auto { action:'toggle', enabled }
//                                             → включить/выключить автоприём
//   POST /api/atisu/orders-auto { action:'interval', seconds }
//                                             → интервал съёма из ATI.SU API (от 5 с)
//   POST /api/atisu/orders-auto { action:'run' }
//                                             → снять заказы сейчас
//   POST /api/atisu/orders-auto { action:'demo' }
//                                             → демо-приём: имитация входящего
//                                               заказа (стенд без ключа биржи)
//   POST /api/atisu/orders-auto { action:'webhook-register', callbackUrl }
//                                             → зарегистрировать вебхук «orders»
//                                               в ATI.SU (POST /webhooks/v1/create):
//                                               биржа начнёт присылать события
//                                               мгновенно, ключ сохраняется
//   POST /api/atisu/orders-auto { action:'webhook-refresh' }
//                                             → обновить состояние вебхука
//   POST /api/atisu/orders-auto { action:'webhook-test' }
//                                             → тест: сообщение той же формы,
//                                               что присылает биржа, — по всему
//                                               пути приёма (без ключа биржи)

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
  const [state, recent, webhook] = await Promise.all([getSyncState(), recentAutoDeals(5), getWebhookInfo()])
  const configured = await atisuConfiguredAsync()
  return NextResponse.json({ configured, state, recent, webhook })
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
        ? 'Автоприём включён: заказы, по которым вы заключились на бирже как перевозчик, приходят в реестр заказов ATI.SU сами'
        : 'Автоприём выключен — заявки с биржи придётся вносить руками',
    })
  }

  if (body.action === 'interval') {
    // интервал съёма — секунды: от 5 (заказы появляются почти сразу после
    // принятия встречного) до часа; вебхук доставляет быстрее — мгновенно
    const seconds = Number(body.seconds)
    if (!Number.isFinite(seconds) || seconds < 5 || seconds > 3600) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Интервал — от 5 секунд до часа' } }, { status: 400 })
    }
    const state = await setSyncSettings({ intervalSec: Math.round(seconds) })
    const human =
      state.intervalSec < 60
        ? `каждые ${state.intervalSec} с`
        : state.intervalSec < 3600
          ? `каждые ${Math.round(state.intervalSec / 60)} мин`
          : 'раз в час'
    return NextResponse.json({
      ok: true,
      state,
      message: `Интервал съёма заказов: ${human}. Платформа сама забирает заказы из ATI.SU API; вебхук доставляет их мгновенно`,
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

  if (body.action === 'webhook-register') {
    const callbackUrl = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : ''
    if (!/^https:\/\//i.test(callbackUrl)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: 'Укажите публичный HTTPS-адрес вебхука (требование ATI.SU)' } },
        { status: 400 },
      )
    }
    try {
      const webhook = await registerOrdersWebhook(callbackUrl)
      return NextResponse.json({
        ok: true,
        webhook,
        message: `Вебхук зарегистрирован в ATI.SU (${callbackUrl}). Биржа проверит адрес GET-запросом с challenge — платформа отвечает сама; после проверки заказы будут приходить мгновенно`,
      })
    } catch (e) {
      return NextResponse.json(
        { error: { code: 'ATI', message: e instanceof Error ? e.message : 'Не удалось зарегистрировать вебхук' } },
        { status: 502 },
      )
    }
  }

  if (body.action === 'webhook-refresh') {
    try {
      const webhook = await refreshWebhookStatus()
      return NextResponse.json({
        ok: true,
        webhook,
        message: webhook.registered
          ? `Состояние вебхука обновлено: ${webhook.status ?? 'без статуса'}`
          : 'Подписка «orders» в ATI.SU не найдена — зарегистрируйте вебхук',
      })
    } catch (e) {
      return NextResponse.json(
        { error: { code: 'ATI', message: e instanceof Error ? e.message : 'Не удалось обновить состояние вебхука' } },
        { status: 502 },
      )
    }
  }

  if (body.action === 'webhook-test') {
    const r = await testWebhookMessage()
    return NextResponse.json({
      ok: true,
      state: await getSyncState(),
      deal: r.deal,
      message: `Тест вебхука пройден: сообщение формы биржи обработано, заявка ${r.deal.from} → ${r.deal.to} принята автоматически`,
    })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
