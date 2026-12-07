import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless } from '@/lib/kontur/access'
import { audit } from '@/lib/kontur/audit'
import { atisuTokenInfo } from '@/lib/kontur/atisu/client'
import { getSyncState, runOrdersSync, setApiToken } from '@/lib/kontur/atisu/orders'

export const dynamic = 'force-dynamic'

// Токен ATI.SU — раздел «Функции» платформы (администрация): ключ доступа к
// официальному API биржи, по которому платформа сама забирает заказы, где АЭМЗ
// заключилась как перевозчик. Приоритет: переменная окружения ATISU_TOKEN;
// сохранённый здесь токен действует, когда переменная не задана.
//
// Доступ — по праву section:atiToken (видимость вкладки «Токен ATI.SU»),
// как и раздел: раньше проверялось own:atisu (сделки собственного парка),
// и ведущий логист без вкладки мог читать и стирать токен.
//
//   GET  /api/atisu/token                       → состояние токена: маска,
//                                                 источник (ENV/платформа),
//                                                 срок действия, автоприём
//   POST /api/atisu/token { action:'save', token, expiresAt? }
//                                             → сохранить токен (YYYY-MM-DD
//                                               срока действия — необязательно)
//   POST /api/atisu/token { action:'clear' }  → убрать сохранённый токен
//                                               (ENV-токен остаётся нетронутым)

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'section:atiToken')
  if (denied) return denied
  const [token, state] = await Promise.all([atisuTokenInfo(), getSyncState()])
  return NextResponse.json({ token, state })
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
    try {
      await setApiToken(token, expiresAt, actor)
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
      became: expiresAt ? `до ${expiresAt.toLocaleDateString('ru-RU')}` : 'без срока',
      comment: 'Токен ATI.SU сохранён в разделе «Функции»',
    })
    // живой пробный съём сразу после сохранения: реальный вызов ATI.SU API
    // показывает, работает ли токен, и подтягивает фактические грузы сразу,
    // не дожидаясь первого тика автоприёма (5 с)
    const probe = await runOrdersSync('manual')
    const [tokenInfo, state] = await Promise.all([atisuTokenInfo(), getSyncState()])
    return NextResponse.json({
      ok: true,
      token: tokenInfo,
      state,
      message: !probe.ok
        ? `Токен сохранён, но пробный съём не прошёл: ${probe.error ?? 'неизвестная ошибка'} — проверьте токен`
        : probe.created + probe.updated > 0
          ? `Токен работает: снято заказов ${probe.created} (обновлено ${probe.updated}) — реальные грузы уже в «Заявках»`
          : 'Токен работает: ATI.SU ответил, заказов с вашей фирмой пока нет — автоприём будет забирать их сам',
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

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
