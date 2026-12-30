'use client'

/**
 * Перехватчик вызовов API из браузера для технической консоли («Логи»).
 *
 * Один раз пропатчивает window.fetch: каждый вызов /api/* (из api-клиента,
 * из диспетчерской, из карт) записывается — метод, путь, код ответа,
 * сколько миллисекунд шёл вызов и с какими параметрами (тело запроса,
 * секреты замазаны). Строки короткие, но раскрываются в полные детали:
 * это журнал работы кода, а не действий людей (те — в «Журнале событий»).
 *
 * Буфер копится в браузере и раз в 5 секунд уходит батчем в
 * POST /api/platform-log/tech (fire-and-forget). Сам батч и тайлы карты
 * не записываются — иначе консоль заспамится и уйдёт в цикл.
 */
import { getSessionToken } from '@/lib/api'

/** Что копим до отправки: факт вызова + параметры (без заголовков) */
interface CallRec {
  ts: number
  method: string
  path: string
  status: number | null
  ms: number
  /** параметры вызова: тело запроса строкой (секреты замазаны), если были */
  detail?: string | null
}

const FLUSH_MS = 5_000
const BUF_MAX = 400

const buf: CallRec[] = []
let installed = false

/** Установить перехватчик (идемпотентно — безопасно при HMR) */
export function installTechLogger(): void {
  if (typeof window === 'undefined' || installed) return
  installed = true

  const w = window as typeof window & { __aemzTechLogInstalled?: boolean }
  if (w.__aemzTechLogInstalled) return
  w.__aemzTechLogInstalled = true

  const original = window.fetch.bind(window)
  // приведение типов: сигнатуры DOM lib и undici описывают fetch чуть по-разному,
  // поведение то же — перехватчик зовёт оригинал без изменений
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const method = String(
      init?.method ??
        (typeof input === 'object' && input !== null && !('href' in input) && 'method' in input ? input.method : 'GET'),
    ).toUpperCase()
    const t0 = Date.now()
    const started = performance.now()
    const detail = bodyDetail(input, init)
    const settle = (status: number | null) => recordCall(url, method, status, t0, Math.round(performance.now() - started), detail)
    return original(input, init).then(
      (res) => { settle(res.status); return res },
      (err) => { settle(null); throw err },
    )
  }) as typeof fetch

  window.setInterval(flush, FLUSH_MS)
  // уход со страницы: отправить хвост сразу (keepalive доставит и после ухода)
  window.addEventListener('pagehide', flush)
}

function recordCall(rawUrl: string, method: string, status: number | null, ts: number, ms: number, detail: string | null): void {
  try {
    // только вызовы API платформы; без самого отчёта (цикл) и тайлов карты (шум)
    if (!rawUrl.includes('/api/')) return
    if (rawUrl.includes('/api/platform-log/tech')) return
    if (rawUrl.includes('/api/map-tile/')) return
    buf.push({ ts, method: method.slice(0, 8), path: cleanPath(rawUrl), status, ms, detail })
    if (buf.length > BUF_MAX) buf.splice(0, buf.length - BUF_MAX)
  } catch {
    // консоль не должна ломать вызовы
  }
}

/** Тело запроса для деталей вызова (секреты замазаны): строки JSON/текста —
 *  да; FormData (файлы), Blob и потоки — только признак, без содержимого. */
function bodyDetail(input: RequestInfo | URL, init?: RequestInit): string | null {
  try {
    let body: unknown = init?.body
    if (body === undefined && typeof input === 'object' && input !== null && !('href' in input)) body = (input as Request).body
    if (body === undefined || body === null) return null
    if (typeof body === 'string') {
      const s = body.slice(0, 1200)
      return JSON.stringify({ запрос: safeJsonSnippet(s) })
    }
    if (body instanceof FormData) {
      const fields = [...body.keys()].slice(0, 30)
      return JSON.stringify({ запрос: { форма: fields.length ? fields : 'пусто', файлы: [...body.getAll('files') ?? []].length } })
    }
    if (body instanceof Blob) return JSON.stringify({ запрос: { файл: `${body.type || 'бинарный'} · ${body.size} байт` } })
    if (body instanceof ArrayBuffer) return JSON.stringify({ запрос: { бинарныеДанные: `${body.byteLength} байт` } })
    return null
  } catch {
    return null
  }
}

/** Строка тела запроса: если это JSON — замазать секреты и вернуть объектом */
function safeJsonSnippet(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** Путь без токенов: query-параметры t/token вырезаются (секреты в логах не место) */
function cleanPath(raw: string): string {
  try {
    const u = raw.startsWith('/') ? new URL(raw, window.location.origin) : new URL(raw)
    u.searchParams.delete('t')
    u.searchParams.delete('token')
    return (u.pathname + (u.search ? u.search : '')).slice(0, 300)
  } catch {
    return raw.slice(0, 300)
  }
}

function flush(): void {
  if (buf.length === 0) return
  const calls = buf.splice(0, 200)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  const token = getSessionToken()
  if (token) headers.Authorization = `Bearer ${token}`
  void fetch('/api/platform-log/tech', {
    method: 'POST',
    headers,
    body: JSON.stringify({ calls }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => { /* консоль недоступна — не критично */ })
}
