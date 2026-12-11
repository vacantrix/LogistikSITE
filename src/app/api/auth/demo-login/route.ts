import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { createSessionToken, sessionCookieOptions, SESSION_COOKIE } from '@/lib/auth'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

/**
 * Быстрый вход демо-стенда: клик по плашке учётки на экране входа — вход без
 * набора пароля. Включается рантайм-флагом DEMO_LOGIN=1 (.env.local на стенде
 * или окружение сервиса) — пересборка не нужна, достаточно перезапуска.
 *
 *   GET  /api/auth/demo-login  → { enabled } — экран входа узнаёт, показывать ли
 *                                плашки быстрого входа;
 *   POST /api/auth/demo-login  → { login } — сессия для демо-учётки.
 *
 * Разрешены только логины демо-набора (админ, логисты, перевозчики стенда):
 * клиент не знает и не передаёт пароль. Для боевого контура флаг не задан —
 * маршрут отвечает enabled=false и 403, вход остаётся только по паролю.
 */
const DEMO_LOGINS: { login: string; name: string }[] = [
  { login: 'admin', name: 'Громова Елена Викторовна' },
  { login: 'logist1', name: 'Соколов Дмитрий Алексеевич' },
  { login: 'logist2', name: 'Морозова Анна Сергеевна' },
  { login: 'carrier-a', name: 'Ковалёв Игорь Петрович' },
  { login: 'carrier-b', name: 'Богданов Сергей Михайлович' },
  { login: 'carrier-v', name: 'Литвинов Артём Владимирович' },
  { login: 'carrier-g', name: 'Ткачёв Николай Андреевич' },
]
const DEMO_LOGIN_SET = new Set(DEMO_LOGINS.map((d) => d.login))

function demoEnabled(): boolean {
  return process.env.DEMO_LOGIN === '1' || process.env.DEMO_LOGIN === 'true'
}

export async function GET() {
  return NextResponse.json({ enabled: demoEnabled() })
}

export async function POST(req: NextRequest) {
  if (!demoEnabled()) {
    return NextResponse.json({ error: 'Быстрый вход отключён на этом стенде' }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  const login = typeof body?.login === 'string' ? body.login.trim().toLowerCase() : ''
  if (!DEMO_LOGIN_SET.has(login)) {
    return NextResponse.json({ error: 'Эта учётка не входит в демо-набор стенда' }, { status: 403 })
  }

  const user = await db.user.findUnique({ where: { login } })
  if (!user) {
    await plog({
      level: 'WARN', type: 'LOGIN_FAILED', source: 'auth/demo-login',
      actor: { login }, message: `Быстрый вход: демо-учётка «${login}» не найдена в базе`,
    })
    return NextResponse.json({ error: 'Демо-учётка не найдена в базе — заполните справочник пользователей' }, { status: 401 })
  }
  if (user.role === 'carrier' && user.carrierId) {
    const carrier = await db.carrier.findUnique({ where: { id: user.carrierId } })
    if (!carrier || !carrier.access) {
      await plog({
        level: 'WARN', type: 'LOGIN_DENIED', source: 'auth/demo-login',
        actor: { login, name: user.name, role: user.role },
        message: `Быстрый вход отклонён: доступ перевозчика «${carrier?.name ?? login}» закрыт`,
      })
      return NextResponse.json({ error: 'Доступ перевозчика к площадке закрыт' }, { status: 403 })
    }
  }

  const session = { id: user.id, login: user.login, name: user.name, role: user.role as 'admin' | 'logist' | 'carrier', carrierId: user.carrierId }
  // Токен отдаётся и в ответе — тот же контракт, что у /api/auth/login:
  // встроенное окно предпросмотра может не принимать куки (Task 74).
  const token = createSessionToken(session, user.sessionVersion)
  const res = NextResponse.json({ user: session, token })
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions)
  await plog({
    type: 'LOGIN', source: 'auth/demo-login',
    actor: { login: user.login, name: user.name, role: user.role },
    message: `Быстрый вход (демо-стенд): ${user.name} (${user.role === 'admin' ? 'администрация' : user.role === 'logist' ? 'логист АЭМЗ' : 'перевозчик'})`,
  })
  return res
}
