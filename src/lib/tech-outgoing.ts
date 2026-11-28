/**
 * Явная трассировка исходящих вызовов платформы для технической консоли
 * («Логи») — полная картина: что и как платформа вызывает вовне.
 *
 * Каждый клиент внешнего сервиса (ATI.SU, Дадата, Диадок, 2ГИС, геокодер,
 * OCR-сервис) зовёт tracedFetch вместо голого fetch: вызов фиксируется в
 * консоли — метод, адрес, параметры (секреты замазаны), код ответа и
 * длительность, с меткой инициатора («Платформа → ATI.SU»). Сам вызов не
 * меняется: ответ проходит насквозь, ошибки уходят наружу как есть.
 *
 * Почему не патч globalThis.fetch: сборщик (Turbopack) подставляет в код
 * роутов собственный fetch платформы Next — глобальная подмена его не
 * перехватывает. Поэтому исходящие вызовы трассируются явно, в клиенте
 * каждого сервиса.
 */
import { apiCallLine, logTech } from '@/lib/tech-log'

/** Позвать внешний сервис и записать вызов в техническую консоль */
export async function tracedFetch(label: string, url: string, init?: RequestInit): Promise<Response> {
  const t0 = Date.now()
  let detail: string | null = null
  try {
    if (typeof init?.body === 'string') detail = JSON.stringify({ запрос: init.body.slice(0, 1200) })
    else if (init?.body instanceof FormData) detail = JSON.stringify({ запрос: { форма: [...init.body.keys()].slice(0, 30) } })
    else if (init?.body instanceof Blob) detail = JSON.stringify({ запрос: { файл: `${init.body.type || 'бинарный'} · ${init.body.size} байт` } })
  } catch { /* детали не критичны */ }

  const method = (init?.method ?? 'GET').toUpperCase()
  const path = cleanUrl(url)

  try {
    const res = await fetch(url, init)
    const ms = Date.now() - t0
    logTech({
      kind: 'api',
      level: res.status >= 500 ? 'ERROR' : res.status >= 400 ? 'WARN' : 'INFO',
      method,
      path,
      status: res.status,
      ms,
      origin: label,
      message: apiCallLine(method, path, res.status, ms),
      detail,
    })
    return res
  } catch (e) {
    const ms = Date.now() - t0
    const why = e instanceof Error ? e.message : String(e)
    logTech({
      kind: 'api',
      level: 'ERROR',
      method,
      path,
      status: null,
      ms,
      origin: label,
      message: `${method} ${path} → сбой сети (${why})`,
      detail,
    })
    throw e
  }
}

/** Адрес без секретов: query-параметры token/t/password/api_key замазываются */
function cleanUrl(raw: string): string {
  try {
    const u = raw.startsWith('/') ? new URL(raw, 'http://local') : new URL(raw)
    for (const k of [...u.searchParams.keys()]) {
      if (/^(t|token|password|secret|api_key|apikey|key)$/i.test(k)) u.searchParams.set(k, '***')
    }
    return `${u.host}${u.pathname}${u.search}`.slice(0, 300)
  } catch {
    return raw.slice(0, 300)
  }
}
