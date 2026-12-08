import { db } from '@/lib/kontur/db'
import { tracedFetch } from '@/lib/tech-outgoing'
// HTTP-клиент ATI.SU (api.ati.su): Bearer-токен из .env (ATISU_TOKEN) или из
// раздела «Функции» → «Токен ATI.SU» (таблица DispatchAtiOrderSync.apiToken —
// переменная окружения имеет приоритет), обязательные заголовки, троттлинг 10 rps,
// retry на 429 с удвоением паузы и на обрывы сокета. Токен никогда не попадает
// в логи и ответы.

const BASE = process.env.ATISU_API_BASE ?? 'https://api.ati.su'
const ENV_TOKEN = process.env.ATISU_TOKEN ?? ''
const USER_AGENT = process.env.ATISU_USER_AGENT ?? 'ati_integrator_api-panda-portal'
const TIMEOUT_MS = Number(process.env.ATISU_TIMEOUT_MS ?? 12000)
const MIN_INTERVAL_MS = 110 // троттлинг ≤10 rps на контакт (правила ATI.SU)
const MAX_429_RETRIES = 5 // 100→200→400→800→1600 мс (правила ATI.SU)
const MAX_NET_RETRIES = 3 // retry на ECONNRESET/ENOTCONN (правила ATI.SU)

// ---- токен: ENV → БД (кэш процесса, перечитывается раз в 5 с и при сохранении) ----

type DbToken = { token: string; expiresAt: Date | null }

let dbTokenCache: DbToken | null = null
let dbTokenAt = 0

async function loadDbToken(force = false): Promise<DbToken | null> {
  if (!force && dbTokenCache && Date.now() - dbTokenAt < 5000) return dbTokenCache
  try {
    const row = await db.atiOrderSync.findUnique({
      where: { id: 'main' },
      select: { apiToken: true, apiTokenExpiresAt: true },
    })
    dbTokenCache = row?.apiToken ? { token: row.apiToken, expiresAt: row.apiTokenExpiresAt } : null
  } catch {
    dbTokenCache = null
  }
  dbTokenAt = Date.now()
  return dbTokenCache
}

/** токен из БД поменялся (сохранён/убран) — перечитать при следующем вызове */
export function forgetDbToken(): void {
  dbTokenCache = null
  dbTokenAt = 0
}

export type ActiveToken = { token: string; source: 'env' | 'db' | null; expiresAt: Date | null }

/** Действующий токен: ENV-ATISU_TOKEN, иначе сохранённый в «Функциях» → «Токен ATI.SU» */
export async function atiActiveToken(): Promise<ActiveToken> {
  if (ENV_TOKEN) return { token: ENV_TOKEN, source: 'env', expiresAt: null }
  const t = await loadDbToken()
  if (t) return { token: t.token, source: 'db', expiresAt: t.expiresAt }
  return { token: '', source: null, expiresAt: null }
}

/** Быстрая проверка без БД: задан ли токен в окружении (для частых тиков) */
export function atisuConfigured(): boolean {
  return ENV_TOKEN.length > 0
}

/** Полная проверка: токен есть в окружении или сохранён в разделе «Токен ATI.SU» */
export async function atisuConfiguredAsync(): Promise<boolean> {
  return (await atiActiveToken()).token.length > 0
}

export type AtiTokenInfo = {
  configured: boolean
  /** откуда действует токен: окружение, раздел платформы или не задан */
  source: 'env' | 'db' | null
  /** маска вида «eyJh…9x2Q» — сам секрет наружу не отдаётся */
  masked: string | null
  expiresAt: string | null
  daysLeft: number | null
  clientId: string | null
}

/** Метаданные токена для UI (маска + срок), без самого токена */
export async function atisuTokenInfo(): Promise<AtiTokenInfo> {
  const active = await atiActiveToken()
  const envExpires = process.env.ATISU_TOKEN_EXPIRES ?? null
  const expiresAt =
    active.source === 'env' ? envExpires : active.expiresAt ? active.expiresAt.toISOString() : null
  const days = expiresAt ? Math.ceil((new Date(`${expiresAt.slice(0, 10)}T23:59:59+03:00`).getTime() - Date.now()) / 86400000) : null
  const clientId = process.env.ATISU_CLIENT_ID ?? null
  return {
    configured: active.token.length > 0,
    source: active.source,
    masked: active.token ? active.token.slice(0, 6) + '…' + active.token.slice(-4) : null,
    expiresAt,
    daysLeft: days,
    clientId: clientId ? clientId.slice(0, 8) + '…' : null,
  }
}

// ---- троттлинг: одна очередь, минимум MIN_INTERVAL_MS между отправками ----
let queueTail: Promise<void> = Promise.resolve()
let lastSendAt = 0

function schedule<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(async () => {
    const wait = lastSendAt + MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastSendAt = Date.now()
  })
  queueTail = run.catch(() => {})
  return run.then(task)
}

export class AtiError extends Error {
  status: number
  body: unknown
  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.status = status
    this.body = body
  }
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate, br',
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
  }
}

async function rawCall(
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown; text: string; location: string | null }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await tracedFetch('Платформа → ATI.SU', BASE + path, {
      method,
      headers: headers(token),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'follow',
      signal: ctrl.signal,
    })
    const text = await res.text()
    let json: unknown = undefined
    try {
      json = JSON.parse(text)
    } catch {
      json = undefined
    }
    return { status: res.status, json, text, location: res.headers.get('location') }
  } finally {
    clearTimeout(timer)
  }
}

/** GET к api.ati.su с троттлингом, таймаутом и retry по правилам ATI.SU */
export async function atiGet<T>(path: string): Promise<T> {
  return atiCall('GET', path)
}

/** POST к api.ati.su (тело — JSON) */
export async function atiPost<T>(path: string, body: unknown): Promise<T> {
  return atiCall('POST', path, body)
}

/**
 * POST, возвращающий и заголовки ответа: создание вебхука ATI.SU отвечает
 * пустым телом с Location — адресом GET-метода проверки состояния вебхука
 * (из него берётся id созданной подписки). Аутентификация и повторы — те же.
 */
export async function atiPostWithHeaders<T>(path: string, body: unknown): Promise<{ json: T; location: string | null }> {
  const r = await atiCallRaw('POST', path, body)
  return { json: r.json as T, location: r.location }
}

/** GET с заголовками ответа — для читающих методов, где важны метаданные */
export async function atiGetWithHeaders<T>(path: string): Promise<{ json: T; location: string | null }> {
  const r = await atiCallRaw('GET', path)
  return { json: r.json as T, location: r.location }
}

async function atiCallRaw(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ json: unknown; location: string | null }> {
  const { token } = await atiActiveToken()
  if (!token) throw new AtiError(0, 'Токен ATI.SU не задан: ATISU_TOKEN в .env или раздел «Функции» → «Токен ATI.SU»')
  let backoff = 100
  let lastError: unknown = null

  for (let attempt = 0; attempt <= MAX_NET_RETRIES; attempt++) {
    let res: { status: number; json: unknown; text: string; location: string | null }
    try {
      res = await schedule(() => rawCall(token, method, path, body))
    } catch (e) {
      // обрыв сокета / таймаут — ретрай (правила ATI.SU)
      lastError = e
      await new Promise((r) => setTimeout(r, backoff))
      backoff *= 2
      continue
    }
    if (res.status === 429) {
      if (attempt >= MAX_429_RETRIES) break
      await new Promise((r) => setTimeout(r, backoff))
      backoff *= 2
      continue
    }
    if (res.status >= 200 && res.status < 300) {
      return { json: res.json ?? res.text, location: res.location }
    }
    const reason =
      (res.json && typeof res.json === 'object' && 'reason' in (res.json as Record<string, unknown>)
        ? String((res.json as Record<string, unknown>).reason)
        : res.text.slice(0, 200)) || `HTTP ${res.status}`
    throw new AtiError(res.status, reason, res.json)
  }
  throw new AtiError(0, lastError instanceof Error ? lastError.message : 'Сеть недоступна', lastError)
}

async function atiCall<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const r = await atiCallRaw(method, path, body)
  return (r.json ?? '') as T
}
