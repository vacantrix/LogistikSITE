// Клиент GigaChat (Сбер) — ТОЛЬКО серверный модуль; единственный ИИ-движок
// платформы (GLM отключена по требованию владельца). Подключение:
//   1) ключ, вставленный администратором в разделе «Облачная LLM»
//      (AiSetting 'gigachat.authkey') — действует сразу, без перезапуска:
//      «поле для ключа → Подтвердить → нейросеть работает в чате»;
//   2) если ключа в базе нет — пара GIGACHAT_CLIENT_ID / GIGACHAT_CLIENT_SECRET
//      из .env.local (как раньше).
// Формат ключа: строка «ClientID:ClientSecret» (OAuth ngw), одиночный API-ключ
// (Bearer прямо в API, без OAuth) или base64(ClientID:ClientSecret) — парсер
// распознаёт сам. Модель — GIGACHAT_MODEL, по умолчанию GigaChat-2-Max.
// Особенности:
//  • авторизация парой — POST https://ngw.devices.sberbank.ru:9443/api/v2/oauth
//    (заголовки Authorization: Bearer <base64(ClientID:ClientSecret)> и RqUID);
//    одиночный API-ключ — Bearer <ключ> сразу на API, без обмена на токен;
//  • токен кэшируется до истечения (не дольше 30 минут), при 401 — разовое
//    перевыпускание и повтор запроса;
//  • сертификат Сбера выпущен «Минцифры России» и не входит в стандартный
//    trust store Node.js, поэтому запросы идут с rejectUnauthorized:false —
//    ровно как в официальных SDK (gigachat-js, gigachat-node);
//  • таймауты на каждый вызов — модель не может «подвесить» платформу.
import https from 'node:https'
import crypto from 'node:crypto'
import { apiCallLine, logTech } from '@/lib/tech-log'
import { db } from '@/lib/db'
import { DEFAULT_GIGA_MODEL } from './models'

const SCOPE = process.env.GIGACHAT_SCOPE ?? 'GIGACHAT_API_PERS'
const MODEL = process.env.GIGACHAT_MODEL ?? DEFAULT_GIGA_MODEL
const AUTH_URL = process.env.GIGACHAT_AUTH_URL ?? 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'
const BASE_URL = process.env.GIGACHAT_BASE_URL ?? 'https://gigachat.devices.sberbank.ru/api/v1'

/** Ключ в AiSetting — «поле для ключа → Подтвердить» в разделе «Облачная LLM» */
const AUTHKEY_SETTING = 'gigachat.authkey'

export interface GigaMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface GigaResult {
  content: string
  model: string
  latencyMs: number
}

// ——— разбор вставленного ключа: пара, одиночный API-ключ или base64-пара ———

export type GigaAuth =
  | { kind: 'pair'; clientId: string; clientSecret: string }
  | { kind: 'apikey'; apiKey: string }

/** Распознать формат ключа: «ClientID:ClientSecret», base64(ClientID:ClientSecret)
 *  или одиночный API-ключ (Bearer без OAuth). null — ключ не распознан. */
export function parseGigaAuthKey(raw: string): GigaAuth | null {
  const v = raw.trim()
  if (v.length < 8) return null
  if (v.includes(':')) {
    const idx = v.indexOf(':')
    const clientId = v.slice(0, idx)
    const clientSecret = v.slice(idx + 1)
    if (!clientId || !clientSecret) return null
    return { kind: 'pair', clientId, clientSecret }
  }
  // токен без двоеточия — возможно, base64(ClientID:ClientSecret)
  if (v.length >= 16 && /^[A-Za-z0-9+/=_-]+$/.test(v)) {
    try {
      const decoded = Buffer.from(v, 'base64').toString('utf8')
      const m = /^([\w-]+):([\w-]+)$/.exec(decoded)
      if (m) return { kind: 'pair', clientId: m[1], clientSecret: m[2] }
    } catch {
      /* не base64 — обычный API-ключ */
    }
  }
  return { kind: 'apikey', apiKey: v }
}

/** Маска ключа для интерфейса: первые и последние символы, середина скрыта. */
export function maskGigaKey(raw: string): string {
  const v = raw.trim()
  if (v.length <= 10) return '••••••'
  return `${v.slice(0, 4)}••••••${v.slice(-4)}`
}

// ——— действующие учётные данные: база → .env.local ———

let authCache: { at: number; auth: GigaAuth | null; source: 'db' | 'env' | null } | null = null
const AUTH_TTL_MS = 10_000

/** Действующие учётные данные GigaChat: сначала ключ администратора из базы
 *  (раздел «Облачная LLM»), при отсутствии — пара из .env.local. Кэш 10 с,
 *  чтобы не ходить в БД на каждый вопрос. */
export async function getGigaChatAuth(): Promise<{ auth: GigaAuth | null; source: 'db' | 'env' | null }> {
  if (authCache && Date.now() - authCache.at < AUTH_TTL_MS) {
    return { auth: authCache.auth, source: authCache.source }
  }
  let auth: GigaAuth | null = null
  let source: 'db' | 'env' | null = null
  try {
    const row = await db.aiSetting.findUnique({ where: { key: AUTHKEY_SETTING } })
    if (row?.value) {
      auth = parseGigaAuthKey(row.value)
      if (auth) source = 'db'
    }
  } catch {
    /* БД недоступна — пробуем .env.local */
  }
  if (!auth && process.env.GIGACHAT_CLIENT_ID && process.env.GIGACHAT_CLIENT_SECRET) {
    const parsed = parseGigaAuthKey(`${process.env.GIGACHAT_CLIENT_ID}:${process.env.GIGACHAT_CLIENT_SECRET}`)
    if (parsed) {
      auth = parsed
      source = 'env'
    }
  }
  authCache = { at: Date.now(), auth, source }
  return { auth, source }
}

/** Сброс кэша учётных данных — после «Подтвердить»/«Удалить» в разделе настроек. */
export function invalidateGigaChatAuthCache(): void {
  authCache = null
  tokenCache = null
}

/** Ключ задан (база или .env.local)? Если нет — ИИ-помощник отвечает ошибкой. */
export async function isGigaChatConfigured(): Promise<boolean> {
  const { auth } = await getGigaChatAuth()
  return auth !== null
}

/** Название модели из настроек (для отображения в интерфейсе). */
export function gigachatModelName(): string {
  return MODEL
}

/** Параметры подключения — для интерфейса раздела «Облачная LLM»:
 *  откуда взят ключ, как он замаскирован, какая модель и область доступа.
 *  Секрет не раскрывается никогда — только маска. */
export async function getGigachatConnectionInfo(): Promise<{
  configured: boolean
  model: string
  scope: string
  keySource: 'db' | 'env' | null
  keyMasked: string | null
}> {
  const { auth, source } = await getGigaChatAuth()
  let keyMasked: string | null = null
  if (auth?.kind === 'apikey') keyMasked = maskGigaKey(auth.apiKey)
  else if (auth?.kind === 'pair') keyMasked = maskGigaKey(`${auth.clientId}:${auth.clientSecret}`)
  return { configured: auth !== null, model: MODEL, scope: SCOPE, keySource: source, keyMasked }
}

function httpsRequest(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: string,
  timeoutMs = 20000,
): Promise<{ status: number; body: string }> {
  // техническая консоль («Логи»): каждый вызов нейросети фиксируется — метод,
  // адрес, параметры (без секретов), код ответа и длительность. Авторизация GigaChat
  // тоже проходит через эту функцию — виден весь цикл работы нейросети.
  const u = new URL(url)
  const t0 = Date.now()
  const trace = (status: number | null, respSnippet?: string) => {
    const ms = Date.now() - t0
    logTech({
      kind: 'api',
      level: status === null ? 'ERROR' : status >= 400 ? (status >= 500 ? 'ERROR' : 'WARN') : 'INFO',
      method,
      path: `gigachat${u.pathname}`,
      status,
      ms,
      origin: 'Нейросеть GigaChat',
      message: apiCallLine(method, `gigachat${u.pathname}`, status, ms),
      detail: JSON.stringify({
        модель: (body ? safeModelFromBody(body) : null) ?? MODEL,
        ...(body ? { параметры: bodySnippet(body) } : {}),
        ...(respSnippet ? { ответ: respSnippet } : {}),
      }),
    })
  }
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method,
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        headers,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          trace(res.statusCode ?? 0, res.statusCode === 200 ? text.slice(0, 400) : text.slice(0, 600))
          resolve({ status: res.statusCode ?? 0, body: text })
        })
      },
    )
    req.on('timeout', () => {
      trace(null)
      req.destroy(new Error(`GigaChat: таймаут запроса (${timeoutMs} мс)`))
    })
    req.on('error', (e) => { trace(null); reject(e) })
    if (body) req.write(body)
    req.end()
  })
}

/** Название модели из тела запроса — для строки трассировки */
function safeModelFromBody(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { model?: string }
    return typeof parsed.model === 'string' ? parsed.model : null
  } catch {
    return null
  }
}

/** Тело запроса без секретов: авторизационная строка не попадает в консоль */
function bodySnippet(body: string): string {
  if (body.includes('grant_type')) return 'авторизация (секрет замазан)'
  try {
    const parsed = JSON.parse(body) as { messages?: { role: string; content: string }[] }
    if (Array.isArray(parsed.messages)) {
      return `${parsed.messages.length} сообщений · ${body.length} символов`
    }
  } catch { /* не JSON — покажем как есть */ }
  return body.slice(0, 200)
}

// ——— токен доступа (кэш; для одиночного API-ключа обмена нет) ———

interface TokenCache {
  token: string
  expiresAt: number
}
let tokenCache: TokenCache | null = null

/** Токен для вызовов API: пара проходит OAuth ngw (токен живёт ≤ 30 минут),
 *  одиночный API-ключ сам является токеном. */
async function fetchAccessToken(auth: GigaAuth, force: boolean): Promise<string> {
  if (auth.kind === 'apikey') return auth.apiKey
  if (!force && tokenCache && tokenCache.expiresAt - 60_000 > Date.now()) return tokenCache.token
  const basic = Buffer.from(`${auth.clientId}:${auth.clientSecret}`).toString('base64')
  const body = new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPE }).toString()
  const r = await httpsRequest('POST', AUTH_URL, {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
    RqUID: crypto.randomUUID(),
    'Rq-Id': crypto.randomUUID(),
    Authorization: `Bearer ${basic}`,
  }, body, 20000)
  if (r.status !== 200) throw new Error(`GigaChat: авторизация не прошла (HTTP ${r.status})`)
  const json = JSON.parse(r.body) as { access_token?: string; expires_at?: number }
  if (!json.access_token) throw new Error('GigaChat: сервер не выдал токен')
  const expiresAt =
    typeof json.expires_at === 'number' && json.expires_at > Date.now()
      ? json.expires_at
      : Date.now() + 25 * 60_000
  // живём не дольше 30 минут — даже если сервер сообщил большее время жизни токена
  tokenCache = { token: json.access_token, expiresAt: Math.min(expiresAt, Date.now() + 30 * 60_000) }
  return tokenCache.token
}

/** Проверка ключа при «Подтвердить»: авторизация + лёгкий запрос списка моделей.
 *  Возвращает ok/ошибку и длительность — интерфейс показывает результат рядом
 *  с полем, ключ сохраняется только если проверка прошла. */
export async function gigachatTestConnection(rawKey: string): Promise<{ ok: boolean; error?: string; ms: number }> {
  const auth = parseGigaAuthKey(rawKey)
  if (!auth) return { ok: false, error: 'Ключ не распознан: ожидается «ClientID:ClientSecret» или API-ключ', ms: 0 }
  const t0 = Date.now()
  try {
    const token = await fetchAccessToken(auth, true)
    const r = await httpsRequest('GET', `${BASE_URL}/models`, {
      Accept: 'application/json',
      'Rq-Id': crypto.randomUUID(),
      Authorization: `Bearer ${token}`,
    }, undefined, 15_000)
    if (r.status !== 200) {
      return { ok: false, error: `GigaChat ответил HTTP ${r.status} — ${r.body.slice(0, 160)}`, ms: Date.now() - t0 }
    }
    return { ok: true, ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 }
  }
}

export interface GigaChatCallOptions {
  temperature?: number
  timeoutMs?: number
  /** уровень модели, выбранный человеком в чате (каталог — lib/ai/models.ts);
   *  не задан — уровень из GIGACHAT_MODEL (по умолчанию GigaChat-2-Max) */
  model?: string
}

/** Вызов модели. При 401 токен перевыпускается и запрос повторяется один раз. */
export async function gigachatComplete(messages: GigaMessage[], opts: GigaChatCallOptions = {}): Promise<GigaResult> {
  const t0 = Date.now()
  const call = async (token: string): Promise<GigaResult> => {
    const payload = JSON.stringify({
      model: opts.model ?? MODEL,
      messages,
      temperature: opts.temperature ?? 0.3,
      stream: false,
    })
    const r = await httpsRequest('POST', `${BASE_URL}/chat/completions`, {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Rq-Id': crypto.randomUUID(),
      Authorization: `Bearer ${token}`,
    }, payload, opts.timeoutMs ?? 100_000)
    if (r.status === 401) {
      const err = new Error('GigaChat: токен истёк') as Error & { code?: string }
      err.code = 'GIGA401'
      throw err
    }
    if (r.status !== 200) throw new Error(`GigaChat: HTTP ${r.status} — ${r.body.slice(0, 200)}`)
    const json = JSON.parse(r.body) as { model?: string; choices?: { message?: { content?: string } }[] }
    const content = json.choices?.[0]?.message?.content ?? ''
    if (!content.trim()) throw new Error('GigaChat: пустой ответ модели')
    return { content, model: json.model ?? MODEL, latencyMs: Date.now() - t0 }
  }
  const { auth } = await getGigaChatAuth()
  if (!auth) throw new Error('GigaChat не настроен: вставьте ключ API в разделе «Облачная LLM» или задайте GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET в .env.local')
  const token = await fetchAccessToken(auth, false)
  try {
    return await call(token)
  } catch (e) {
    if ((e as { code?: string }).code === 'GIGA401' && auth.kind === 'pair') {
      const fresh = await fetchAccessToken(auth, true)
      return await call(fresh)
    }
    throw e
  }
}

/** Вызов модели в потоковом режиме (SSE): текст приходит чанками — чат печатает
 *  ответ по мере генерации, как живой диалог. onDelta получает каждый кусок;
 *  результат — полный текст (совпадает с суммой кусков). При 401 — перевыпуск
 *  токена и один повтор. Пустой поток/сбой отдаётся ошибкой — роут имеет право
 *  переключиться на обычный (не потоковый) вызов: это тот же движок и уровень. */
export async function gigachatStreamComplete(
  messages: GigaMessage[],
  opts: GigaChatCallOptions & { onDelta: (chunk: string) => void },
): Promise<GigaResult> {
  const t0 = Date.now()
  const call = async (token: string): Promise<GigaResult> => {
    const payload = JSON.stringify({
      model: opts.model ?? MODEL,
      messages,
      temperature: opts.temperature ?? 0.3,
      stream: true,
    })
    const timeoutMs = opts.timeoutMs ?? 110_000
    return await new Promise<GigaResult>((resolve, reject) => {
      const u = new URL(`${BASE_URL}/chat/completions`)
      const req = https.request(
        {
          method: 'POST',
          hostname: u.hostname,
          port: u.port || 443,
          path: u.pathname + u.search,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'Rq-Id': crypto.randomUUID(),
            Authorization: `Bearer ${token}`,
          },
          rejectUnauthorized: false,
          timeout: timeoutMs,
        },
        (res) => {
          if (res.statusCode !== 200) {
            const chunks: Buffer[] = []
            res.on('data', (c: Buffer) => chunks.push(c))
            res.on('end', () => {
              const err = new Error(`GigaChat: HTTP ${res.statusCode ?? 0} — ${Buffer.concat(chunks).toString('utf8').slice(0, 200)}`) as Error & { code?: string }
              if (res.statusCode === 401) err.code = 'GIGA401'
              reject(err)
            })
            return
          }
          res.setEncoding('utf8')
          let buf = ''
          let content = ''
          let modelName = opts.model ?? MODEL
          const feedLine = (raw: string) => {
            const line = raw.trim()
            if (!line.startsWith('data:')) return
            const data = line.slice(5).trim()
            if (!data || data === '[DONE]') return
            try {
              const ev = JSON.parse(data) as {
                model?: string
                choices?: { delta?: { content?: string }; message?: { content?: string } }[]
              }
              if (ev.model) modelName = ev.model
              const piece = ev.choices?.[0]?.delta?.content ?? ev.choices?.[0]?.message?.content ?? ''
              if (piece) {
                content += piece
                opts.onDelta(piece)
              }
            } catch {
              /* строка между SSE-чанками не распарсилась — пропускаем, поток не ломаем */
            }
          }
          res.on('data', (chunk: string) => {
            buf += chunk
            let nl = buf.indexOf('\n')
            while (nl !== -1) {
              feedLine(buf.slice(0, nl))
              buf = buf.slice(nl + 1)
              nl = buf.indexOf('\n')
            }
          })
          res.on('end', () => {
            if (buf) feedLine(buf)
            logTech({
              kind: 'api', level: 'INFO', method: 'POST', path: 'gigachat/chat/completions (поток)',
              status: 200, ms: Date.now() - t0, origin: 'Нейросеть GigaChat',
              message: `Нейросеть GigaChat: ответ модели получен (${content.length} символов)`,
              detail: JSON.stringify({ модель: modelName, символов: content.length, температура: opts.temperature ?? 0.3 }),
            })
            if (!content.trim()) reject(new Error('GigaChat: пустой поток ответа'))
            else resolve({ content, model: modelName, latencyMs: Date.now() - t0 })
          })
        },
      )
      req.on('timeout', () => {
        logTech({
          kind: 'api', level: 'ERROR', method: 'POST', path: 'gigachat/chat/completions (поток)',
          status: null, ms: Date.now() - t0, origin: 'Нейросеть GigaChat',
          message: 'Нейросеть GigaChat: таймаут потокового запроса',
          detail: JSON.stringify({ модель: opts.model ?? MODEL }),
        })
        req.destroy(new Error(`GigaChat: таймаут потокового запроса (${timeoutMs} мс)`))
      })
      req.on('error', (e) => {
        logTech({
          kind: 'api', level: 'ERROR', method: 'POST', path: 'gigachat/chat/completions (поток)',
          status: null, ms: Date.now() - t0, origin: 'Нейросеть GigaChat',
          message: `Нейросеть GigaChat: сбой потока (${e instanceof Error ? e.message : String(e)})`,
          detail: JSON.stringify({ модель: opts.model ?? MODEL }),
        })
        reject(e)
      })
      req.write(payload)
      req.end()
    })
  }
  const { auth } = await getGigaChatAuth()
  if (!auth) throw new Error('GigaChat не настроен: вставьте ключ API в разделе «Облачная LLM» или задайте GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET в .env.local')
  const token = await fetchAccessToken(auth, false)
  try {
    return await call(token)
  } catch (e) {
    if ((e as { code?: string }).code === 'GIGA401' && auth.kind === 'pair') {
      const fresh = await fetchAccessToken(auth, true)
      return await call(fresh)
    }
    throw e
  }
}
