import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless } from '@/lib/kontur/access'
import { audit } from '@/lib/kontur/audit'
import { atisuTokenInfo, atiActiveToken } from '@/lib/kontur/atisu/client'
import { tracedFetch } from '@/lib/tech-outgoing'
import { getSyncState, runOrdersSync, setApiToken, setSyncSettings } from '@/lib/kontur/atisu/orders'
import { getBoardsState, runBoardsSync, setBoardsSettings } from '@/lib/kontur/atisu/boards'

export const dynamic = 'force-dynamic'

// Токен ATI.SU — раздел «Функции» платформы (администрация): ключ доступа к
// официальному API биржи, по которому платформа сама забирает заказы, где АЭМЗ
// заключилась как перевозчик, и грузы закрытых площадок. Приоритет: переменная
// окружения ATISU_TOKEN; сохранённый здесь токен действует, когда переменная
// не задана.
//
// Самостоятельное подключение (директива 2026-12-17: «при сбросе полномочий
// токена пользователь сам запускает ATI.SU API с платформы»): в форму
// вставляются ВСЕ данные приложения из кабинета ATI.SU («Мои токены»):
// имя приложения (api-panda-portal), app_id и сам токен (app_secret) со
// сроком действия. Кнопка «Подключить и запустить»:
//   1) проверяет токен живым запросом GET /v1.0/firms/contact — ATI.SU
//      отвечает фирмой подключения;
//   2) сохраняет токен + приложение;
//   3) включает оба канала автоприёма (заказы + грузы площадок);
//   4) сразу снимает заказы и грузы площадок — АЭМЗ Поток получает грузы сам.
//
// Доступ — по праву section:atiToken (видимость вкладки «Токен ATI.SU»),
// как и раздел: раньше проверялось own:atisu (сделки собственного парка),
// и ведущий логист без вкладки мог читать и стирать токен.
//
//   GET  /api/atisu/token                        → состояние токена: маска,
//                                                 источник (ENV/платформа),
//                                                 приложение, срок, автоприём
//   POST /api/atisu/token { action:'save', token, appName?, appId?,
//                           expiresAt?, launch? }
//                                             → подключить: проверить по API,
//                                               сохранить, включить каналы,
//                                               снять заказы и грузы сразу
//   POST /api/atisu/token { action:'clear' }  → убрать сохранённый токен
//                                               (ENV-токен остаётся нетронутым)

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'section:atiToken')
  if (denied) return denied
  const [token, state, boards] = await Promise.all([atisuTokenInfo(), getSyncState(), getBoardsState()])
  return NextResponse.json({ token, state, boards })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'section:atiToken')
  if (denied) return denied
  const actor = user.fullName || user.login

  if (body.action === 'save') {
    const token = typeof body.token === 'string' ? body.token.trim() : ''
    const appName = typeof body.appName === 'string' ? body.appName.trim() : ''
    const appId = typeof body.appId === 'string' ? body.appId.trim() : ''
    if (!token) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Введите токен ATI.SU' } }, { status: 400 })
    }
    if (token.length < 16) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Токен выглядит слишком коротким — проверьте значение' } }, { status: 400 })
    }
    let expiresAt: Date | null = null
    if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
      const d = new Date(body.expiresAt.trim())
      if (Number.isNaN(d.getTime())) {
        return NextResponse.json({ error: { code: 'VALIDATION', message: 'Дата срока действия — ГГГГ-ММ-ДД' } }, { status: 400 })
      }
      expiresAt = d
    }

    // ——— 1. живая проверка токена: ATI.SU отвечает фирмой подключения ——
    // (до сохранения: неверный ключ не попадает в базу, пользователь сразу
    // видит, что вставил не то; сбой сети не блокирует — проверит съём ниже)
    let firmName = ''
    let firmCheck = ''
    const base = process.env.ATISU_API_BASE ?? 'https://api.ati.su'
    try {
      const res = await tracedFetch('Платформа → ATI.SU (проверка токена)', `${base}/v1.0/firms/contact`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      })
      if (res.status === 401 || res.status === 403) {
        return NextResponse.json(
          { error: { code: 'VALIDATION', message: `ATI.SU отклонил токен (HTTP ${res.status}) — проверьте значение из кабинета «Мои токены»` } },
          { status: 400 },
        )
      }
      if (res.ok) {
        const j = (await res.json().catch(() => null)) as { firm_name?: string } | null
        firmName = j?.firm_name ?? ''
      } else {
        firmCheck = ` (биржа ответила HTTP ${res.status} — проверим первым съёмом)`
      }
    } catch {
      firmCheck = ' (сеть до ATI.SU не ответила — токен сохранён, проверим первым съёмом)'
    }

    // ——— 2. сохранение токена + приложения ———
    try {
      await setApiToken(token, expiresAt, actor, { appName, appId, firmName })
    } catch (e) {
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: e instanceof Error ? e.message : 'Не удалось сохранить токен' } },
        { status: 400 },
      )
    }
    await audit({
      actorRole: 'admin',
      actorName: actor,
      object: 'ati_token',
      objectId: 'main',
      field: 'saved',
      became: `${firmName || 'фирма не отвечена'}${expiresAt ? ` · до ${expiresAt.toLocaleDateString('ru-RU')}` : ' · без срока'}`,
      comment: 'Токен ATI.SU подключён в разделе «Функции»',
    })

    // ——— 3-4. запуск: включить каналы автоприёма и снять данные сразу ——
    // (launch=false — сохранить токен молча, без включения каналов)
    const launch = body.launch !== false
    let orders = null as Awaited<ReturnType<typeof runOrdersSync>> | null
    let boards = null as Awaited<ReturnType<typeof runBoardsSync>> | null
    if (launch) {
      await setSyncSettings({ enabled: true })
      await setBoardsSettings({ enabled: true })
      // orders-съём проверяет токен повторно и подтягивает заказы фирмы;
      // boards-съём наполняет «Карту»/«Список» грузами площадок
      ;[orders, boards] = await Promise.all([runOrdersSync('manual'), runBoardsSync('manual')])
    }

    const [tokenInfo, state, boardsState] = await Promise.all([atisuTokenInfo(), getSyncState(), getBoardsState()])

    // ——— итоговое сообщение: что подключилось и что уже пришло ——
    const parts: string[] = []
    if (firmName) parts.push(`фирма «${firmName}»`)
    if (launch) {
      parts.push('каналы включены')
      parts.push(orders?.ok
        ? `заказов снято ${orders.created} (обновлено ${orders.updated})`
        : `заказы: ${orders?.error ?? 'съём не прошёл'}`)
      parts.push(boards?.ok
        ? `грузов с площадок ${boards.seen}${boards.created ? `, новых ${boards.created}` : ''}`
        : `площадки: ${boards?.error ?? 'съём не прошёл'}`)
    }
    return NextResponse.json({
      ok: true,
      token: tokenInfo,
      state,
      boards: boardsState,
      message: (parts.length > 0 ? `Подключено: ${parts.join(' · ')}` : 'Токен сохранён') + firmCheck,
    })
  }

  if (body.action === 'clear') {
    await setApiToken(null, null, actor)
    await audit({
      actorRole: 'admin',
      actorName: actor,
      object: 'ati_token',
      objectId: 'main',
      field: 'cleared',
      was: 'saved',
      comment: 'Сохранённый токен ATI.SU убран',
    })
    const [tokenInfo, state] = await Promise.all([atisuTokenInfo(), getSyncState()])
    return NextResponse.json({ ok: true, token: tokenInfo, state, message: 'Сохранённый токен убран' })
  }

  // внутреннее: текущий активный токен (для отладки каналов, не отдаётся наружу)
  if (body.action === 'active') {
    const active = await atiActiveToken()
    return NextResponse.json({ source: active.source, masked: active.token ? active.token.slice(0, 4) + '…' : null })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
