import { NextRequest, NextResponse } from 'next/server'
import { logTech } from '@/lib/tech-log'

/**
 * Техническая консоль («Логи») — входящие вызовы со стороны систем (Task: полная
 * трассировка). Перехватчик в браузере (lib/tech-log-client.ts) пишет вызовы
 * каждой открытой вкладки; этот middleware закрывает вторую половину картины —
 * вызовы НЕ из браузера: реальную 1С, приложение водителя, скрипты и интеграционный
 * симулятор. Так в «Логах» видно каждое действие со стороны платформы, человека
 * и внешних систем — кем открыт вызов и по какому пути.
 *
 * Вызовы из вкладок платформы (User-Agent браузера, кроме интеграционных путей)
 * не дублируются: их уже пишет перехватчик самой вкладки — с логином человека.
 *
 * Node-рантайм: буфер консоли (globalThis) общий с сервером платформы.
 */

export const config = {
  runtime: 'nodejs',
  matcher: '/api/:path*',
}

/** Пути интеграций: пишутся всегда — их вызывает не платформа, а внешние системы */
const ALWAYS_TRACE = [
  '/api/integration/1c', // симулятор и веб-часть интеграции с 1С
  '/api/1c/', // вебхук реальной 1С (заявки)
  '/api/driver/v1/', // приложение водителя (Android)
]

/** Какую систему обозначить инициатором вызова */
function callerLabel(path: string): string {
  if (path.startsWith('/api/integration/1c') || path.startsWith('/api/1c/')) return 'Контур 1С'
  if (path.startsWith('/api/driver/v1/') || path.startsWith('/api/driver-app')) return 'Приложение водителя'
  if (path.startsWith('/api/vehicles/intake') || path.startsWith('/api/drivers/intake')) return 'Ввод данных'
  return 'Внешний клиент'
}

/** Адрес без секретов: query-параметры token/t/password замазываются */
function cleanPath(req: NextRequest): string {
  const p = req.nextUrl.pathname
  if (!req.nextUrl.search) return p.slice(0, 300)
  try {
    const clean: string[] = []
    for (const [k, v] of req.nextUrl.searchParams.entries()) {
      clean.push(/^(t|token|password|secret|key)$/i.test(k) ? `${k}=***` : `${k}=${v}`.slice(0, 120))
    }
    return `${p}?${clean.join('&')}`.slice(0, 300)
  } catch {
    return p.slice(0, 300)
  }
}

export function middleware(req: NextRequest): NextResponse {
  try {
    const path = req.nextUrl.pathname
    // собственная консоль не трассируется (цикл) — её вкладки и так в ленте
    if (path.startsWith('/api/platform-log/tech')) return NextResponse.next()
    const ua = req.headers.get('user-agent') ?? ''
    const fromBrowser = /mozilla/i.test(ua)
    const integration = ALWAYS_TRACE.some((p) => path.startsWith(p))
    // браузерные вызовы пишет перехватчик вкладки (с логином человека) —
    // middleware не дублирует их, кроме интеграционных путей внешних систем
    if (fromBrowser && !integration) return NextResponse.next()

    const label = callerLabel(path)
    const shown = cleanPath(req)
    logTech({
      kind: 'server',
      level: 'INFO',
      method: req.method,
      path: shown,
      message: `Входящий вызов: ${req.method} ${shown} — ${label}`,
      origin: label,
      detail: JSON.stringify({ клиент: ua.slice(0, 200) || 'не указан' }),
    })
  } catch {
    // трассировка не должна ломать ни один запрос платформы
  }
  return NextResponse.next()
}
