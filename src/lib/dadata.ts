import { tracedFetch } from '@/lib/tech-outgoing'
import { db } from '@/lib/db'
/**
 * DaData Suggest API — подсказки адресов России (ФИАС/ГАР) и поиск контрагентов.
 * Основной источник подсказок адреса в /api/suggest: точнее OSM на российских
 * адресах (дом, индекс, официальный формат). Ключ DaData хранится в двух местах:
 *   1) база платформы (AiSetting 'dadata.apikey') — раздел «Токены и ключи»,
 *      поле с кнопкой «Подтвердить»: платформа проверяет ключ живым запросом
 *      и подхватывает сразу, без перезапуска сервера;
 *   2) DADATA_API_KEY в .env сервера — приоритет у ENV (как у токена ATI.SU).
 * Ключ живёт только на сервере: браузер обращается к /api/suggest и
 * /api/parties/lookup, наружу ключ не отдаётся.
 *
 * Бесплатный тариф: 10 000 запросов в день (dadata.ru → профиль → «Интеграции» → API-ключ).
 */

const DADATA_URL = (process.env.DADATA_API_URL || 'https://suggestions.dadata.ru').replace(/\/$/, '')

/** Ключ DaData из окружения сервера (ENV приоритет; пусто — смотрим базу) */
export const dadataApiKey = (): string => (process.env.DADATA_API_KEY ?? '').trim()

/** AiSetting-ключ, под которым живёт подтверждённый ключ из интерфейса */
export const DADATA_SETTING_KEY = 'dadata.apikey'

// ——— действующий ключ: ENV → база (как GigaChat и токен ATI.SU) ———

let keyCache: { at: number; key: string | null; source: 'env' | 'db' | null } | null = null
const KEY_TTL_MS = 10_000

/** Сброс кэша ключа — после «Подтвердить»/«Отозвать» в разделе «Токены и ключи» */
export function invalidateDaDataKeyCache(): void {
  keyCache = null
}

/**
 * Действующий ключ DaData: сначала ENV, затем подтверждённый администратором
 * из базы (AiSetting 'dadata.apikey'). Кэш 10 с — не ходим в БД на каждую букву.
 */
export async function getDaDataKey(): Promise<{ key: string | null; source: 'env' | 'db' | null }> {
  const env = dadataApiKey()
  if (env) return { key: env, source: 'env' }
  if (keyCache && Date.now() - keyCache.at < KEY_TTL_MS) {
    return { key: keyCache.key, source: keyCache.source }
  }
  try {
    const row = await db.aiSetting.findUnique({ where: { key: DADATA_SETTING_KEY } })
    const key = row?.value?.trim() ?? null
    keyCache = { at: Date.now(), key, source: key ? 'db' : null }
    return { key, source: key ? 'db' : null }
  } catch {
    /* БД недоступна — ключа нет, подсказки адресов уйдут в OSM */
    keyCache = { at: Date.now(), key: null, source: null }
    return { key: null, source: null }
  }
}

/** Ключ настроен (ENV или база)? */
export async function isDaDataConfigured(): Promise<boolean> {
  const { key } = await getDaDataKey()
  return !!key
}

/** Маска ключа для интерфейса: первые и последние символы, середина скрыта */
export function maskDaDataKey(raw: string): string {
  const v = raw.trim()
  if (v.length <= 10) return '••••••'
  return `${v.slice(0, 4)}••••••${v.slice(-4)}`
}

/** Проверка ключа живым запросом к DaData (suggest/party): сохранять в базу
 *  можно только ключ, который DaData приняла — как у GigaChat и токена ATI.SU */
export async function testDaDataKey(key: string): Promise<{ ok: boolean; error?: string; ms: number; firm?: string }> {
  const t0 = Date.now()
  try {
    const res = await tracedFetch('Платформа → Дадата', `${DADATA_URL}/suggestions/api/4_1/rs/suggest/party`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Token ${key}`,
      },
      body: JSON.stringify({ query: 'Абинский', count: 1 }),
      signal: AbortSignal.timeout(8000),
    })
    const ms = Date.now() - t0
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'DaData отклонила ключ (401/403) — проверьте его в профиле dadata.ru', ms }
    if (!res.ok) return { ok: false, error: `DaData ответила ${res.status}`, ms }
    const body = (await res.json()) as { suggestions?: { value?: string }[] }
    const firm = body.suggestions?.[0]?.value ?? undefined
    return { ok: true, ms, firm }
  } catch {
    return { ok: false, error: 'DaData не ответила — проверьте сеть или адрес API', ms: Date.now() - t0 }
  }
}

/** Адрес из DaData, приведённый к общему виду подсказки платформы */
export interface DadataSuggestion {
  value: string
  unrestricted_value?: string
  postal_code?: string
  region_with_type?: string
  city_with_type?: string
  street_with_type?: string
  house?: string
  geo_lat?: number | string
  geo_lon?: number | string
}

/** DaData → формат подсказки платформы (lib/suggest.ts): label + подсказка + координаты */
export function toSuggestion(s: DadataSuggestion): {
  label: string; hint?: string; region?: string; lat?: number; lon?: number; source: 'dadata'
} {
  const lat = typeof s.geo_lat === 'string' ? Number(s.geo_lat) : s.geo_lat
  const lon = typeof s.geo_lon === 'string' ? Number(s.geo_lon) : s.geo_lon
  const hint = [s.postal_code, s.region_with_type].filter(Boolean).join(' · ')
  return {
    label: s.value,
    hint: hint || undefined,
    region: s.region_with_type || undefined,
    lat: Number.isFinite(lat) ? lat : undefined,
    lon: Number.isFinite(lon) ? lon : undefined,
    source: 'dadata',
  }
}

const ADDRESS_URL = `${DADATA_URL}/suggestions/api/4_1/rs/suggest/address`

/** Запрос к DaData Suggest. Ошибка сети/ключа → null (вызывающий код уходит в запасной источник) */
export async function dadataAddress(q: string, count = 8, timeoutMs = 5000): Promise<{
  items: ReturnType<typeof toSuggestion>[]
  /** DaData ответила отказом по ключу — можно показать подсказку про настройку */
  unauthorized?: boolean
} | null> {
  const { key } = await getDaDataKey()
  if (!key) return null
  try {
    const res = await tracedFetch('Платформа → Дадата', ADDRESS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Token ${key}`,
      },
      body: JSON.stringify({ query: q, count, language: 'ru' }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.status === 401 || res.status === 403) return { items: [], unauthorized: true }
    if (!res.ok) return null
    const body = (await res.json()) as { suggestions?: DadataSuggestion[] }
    return { items: (body.suggestions ?? []).map(toSuggestion) }
  } catch {
    return null
  }
}
