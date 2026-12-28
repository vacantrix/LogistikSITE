/**
 * DaData «Подсказки» — поиск организаций и ИП России (party):
 *  — findById/party — точечно по полному ИНН или ОГРН (одна актуальная карточка);
 *  — suggest/party — подсказки по началу названия или ИНН (до 10 вариантов).
 *
 * Карточки, найденные по ИНН/ОГРН, кэшируются в таблицу Party платформы:
 * свежий кэш (30 дней) не тратит суточную квоту DaData, просроченный —
 * обновляется и сохраняется обратно. Результаты suggest НЕ сохраняются
 * списком: без выбора человека справочник не засоряется «филиалами
 * Сбербанка» из мимолётных запросов.
 *
 * Ключ — DADATA_API_KEY в окружении сервера (тот же, что для адресов);
 * наружу не отдаётся. Без ключа сервис честно отвечает ошибкой конфигурации,
 * платформа при этом продолжает работать: у полей остаётся ручной ввод.
 */
import { db } from '@/lib/db'
import { getDaDataKey } from '@/lib/dadata'
import { tracedFetch } from '@/lib/tech-outgoing'
import { isValidInn, isValidOgrn } from '@/lib/parties/inn'
import type { PartyDTO } from '@/lib/types'

const DADATA_BASE = (process.env.DADATA_API_URL || 'https://suggestions.dadata.ru').replace(/\/$/, '')

/** Свежесть кэша карточки, дней — как договорились при проектировании */
const CACHE_TTL_DAYS = 30
const CACHE_TTL_MS = CACHE_TTL_DAYS * 24 * 3600_000
/** Таймаут внешнего вызова: подвисший DaData не держит запрос логиста */
const FETCH_TIMEOUT_MS = 5000

// ——— типы ответа DaData (используемая часть) ———

interface DaPartyData {
  inn?: string
  kpp?: string
  ogrn?: string
  ogrnip?: string
  type?: string
  name?: { short_with_opf?: string | null; full_with_opf?: string | null } | null
  address?: {
    unrestricted_value?: string | null
    data?: {
      postal_code?: string | null
      region_kladr_id?: string | null
      city?: string | null
      city_with_type?: string | null
      settlement?: string | null
      settlement_with_type?: string | null
      street?: string | null
      street_with_type?: string | null
      house?: string | null
    } | null
  } | null
  state?: { status?: string | null } | null
}

export interface DaPartySuggestion {
  value: string
  data: DaPartyData
}

// ——— карточка платформы ———

/** Карточка контрагента, которую платформа показывает и сохраняет (общий тип с клиентом) */
export type PartyCard = PartyDTO
/** Адрес для титула ЭТрН, разложенный по полям формата ФНС */
export type PartyDelivery = PartyDTO['delivery']

const normStatus = (s: string | null | undefined): PartyCard['status'] =>
  s === 'ACTIVE' || s === 'LIQUIDATING' || s === 'LIQUIDATED' ? s : ''

const normType = (t: string | null | undefined): PartyCard['type'] =>
  t === 'LEGAL' || t === 'INDIVIDUAL' ? t : ''

/** Адрес DaData → поля доставки ЭТрН: индекс, код региона, город, улица, дом */
function toDelivery(d: DaPartyData): PartyDelivery {
  const a = d.address?.data ?? null
  const city = a?.city_with_type || a?.city || a?.settlement_with_type || a?.settlement || ''
  const street = a?.street_with_type || a?.street || ''
  // первые две цифры КЛАДР-кода региона — код субъекта РФ для титула (23 — Кубань)
  const region = (a?.region_kladr_id ?? '').slice(0, 2)
  return {
    zip: a?.postal_code ?? '',
    region,
    city,
    street,
    building: a?.house ?? '',
  }
}

/** Ответ DaData → карточка платформы (пустое — «не сообщили», а не null) */
export function toPartyCard(s: DaPartySuggestion): PartyCard {
  const d = s.data
  return {
    inn: d.inn ?? '',
    kpp: d.kpp ?? '',
    ogrn: d.ogrn ?? d.ogrnip ?? '',
    type: normType(d.type),
    shortName: d.name?.short_with_opf || s.value || '',
    fullName: d.name?.full_with_opf || s.value || '',
    address: d.address?.unrestricted_value ?? '',
    status: normStatus(d.state?.status),
    delivery: toDelivery(d),
  }
}

const cardKey = (c: { inn: string; kpp: string }): string => `${c.inn}|${c.kpp}`

// ——— вызовы DaData ———

async function dadataPost(path: string, body: Record<string, unknown>): Promise<DaPartySuggestion[]> {
  const { key } = await getDaDataKey()
  if (!key) throw new DaDataConfigError()
  let res: Response
  try {
    res = await tracedFetch('Платформа → Дадата', `${DADATA_BASE}/suggestions/api/4_1/rs/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Token ${key}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch (e) {
    // таймаут/сеть — это сбой вызова, а не «не нашли»: наружу отдаём именно его
    throw e instanceof DaDataConfigError ? e : new DaDataNetworkError()
  }
  if (res.status === 401 || res.status === 403) throw new DaDataAuthError()
  if (!res.ok) throw new DaDataNetworkError()
  const json = (await res.json()) as { suggestions?: DaPartySuggestion[] }
  return json.suggestions ?? []
}

/** Ошибка конфигурации: ключ не задан — платформа работает, поиск контрагентов нет */
export class DaDataConfigError extends Error {
  constructor() { super('Ключ DaData не задан: подтвердите его в разделе «Токены и ключи» или добавьте DADATA_API_KEY в .env сервера') }
}
/** DaData ответила отказом или не дождалась — можно повторить позже, кэш не трогаем */
export class DaDataNetworkError extends Error {
  constructor() { super('DaData не ответила — попробуйте ещё раз') }
}
/** Ключ не подходит (401/403) — видно в тех-консоли, кэш продолжает работать */
export class DaDataAuthError extends Error {
  constructor() { super('DaData отклонила ключ — проверьте DADATA_API_KEY') }
}

/**
 * Точный поиск по полному ИНН (10/12) или ОГРН (13/15): findById отдаёт
 * одну актуальную карточку организации/ИП. ИНН с неверной контрольной
 * суммой отсекается до вызова — квота не тратится на опечатки.
 */
export async function findPartyById(requisite: string): Promise<PartyCard | null> {
  const v = requisite.replace(/\s/g, '')
  if (v.length === 10 || v.length === 12) {
    if (!isValidInn(v)) throw new BadInnError()
  } else if (v.length === 13 || v.length === 15) {
    if (!isValidOgrn(v)) throw new BadInnError()
  } else {
    throw new BadInnError()
  }
  const items = await dadataPost('findById/party', { query: v })
  const first = items.find((s) => s.data.inn)
  return first ? toPartyCard(first) : null
}

/** Подсказки по названию (или началу ИНН): до 10 вариантов, НЕ сохраняются списком в кэш */
export async function suggestParties(q: string, count = 10): Promise<PartyCard[]> {
  if (q.trim().length < 3) return []
  const items = await dadataPost('suggest/party', { query: q.trim(), count })
  return items.filter((s) => s.data.inn).map(toPartyCard)
}

/** ИНН/ОГРН не проходит проверку ФНС — запрос к DaData не имеет смысла */
export class BadInnError extends Error {
  constructor() { super('Контрольная сумма реквизита не сходится — проверьте цифры') }
}

// ——— кэш в базе платформы ———

const toCard = (row: { id: string; inn: string; kpp: string; ogrn: string; type: string; shortName: string; fullName: string; address: string; status: string; rawPayload: string }): PartyCard => {
  let delivery: PartyDelivery = { zip: '', region: '', city: '', street: '', building: '' }
  try {
    const raw = JSON.parse(row.rawPayload) as { delivery?: PartyDelivery }
    if (raw.delivery) delivery = raw.delivery
  } catch { /* старая запись без адреса по полям — поля останутся пустыми */ }
  return {
    id: row.id,
    inn: row.inn, kpp: row.kpp, ogrn: row.ogrn,
    type: normType(row.type), shortName: row.shortName, fullName: row.fullName,
    address: row.address, status: normStatus(row.status),
    delivery, cached: true,
  }
}

/** Карточка свежая: с момента последнего обновления прошло меньше 30 дней */
export const isFresh = (fetchedAt: Date, now = new Date()): boolean => now.getTime() - fetchedAt.getTime() < CACHE_TTL_MS

/** Сохранить/обновить карточку в кэше (inn+kpp — ключ; ИП без КПП одним рядом) */
export async function upsertParty(card: PartyCard): Promise<PartyCard> {
  const row = await db.party.upsert({
    where: { inn_kpp: { inn: card.inn, kpp: card.kpp } },
    create: {
      inn: card.inn, kpp: card.kpp, ogrn: card.ogrn, type: card.type,
      shortName: card.shortName, fullName: card.fullName, address: card.address,
      status: card.status, rawPayload: JSON.stringify({ delivery: card.delivery }),
      fetchedAt: new Date(),
    },
    update: {
      ogrn: card.ogrn, type: card.type, shortName: card.shortName, fullName: card.fullName,
      address: card.address, status: card.status, rawPayload: JSON.stringify({ delivery: card.delivery }),
      fetchedAt: new Date(),
    },
  })
  return { ...card, id: row.id }
}

/**
 * Карточка по ИНН/ОГРН с кэшем 30 дней:
 *  — свежая в базе — отдаём сразу, DaData не спрашиваем (fresh: true);
 *  — просроченной или нет — findById, сохраняем и возвращаем (fresh: false);
 *  — DaData недоступна, но в кэше хоть что-то есть — отдаём кэш (лучше устаревшее, чем ничего).
 */
export async function partyFromCache(requisite: string): Promise<{ card: PartyCard; fresh: boolean } | null> {
  const v = requisite.replace(/\s/g, '')
  const byInn = v.length === 10 || v.length === 12
  const rows = byInn
    ? await db.party.findMany({ where: { inn: v }, orderBy: { fetchedAt: 'desc' } })
    : await db.party.findMany({ where: { ogrn: v }, orderBy: { fetchedAt: 'desc' } })
  if (rows.length > 0 && isFresh(rows[0].fetchedAt)) {
    return { card: toCard(rows[0]), fresh: true }
  }
  try {
    const fresh = await findPartyById(v)
    if (!fresh) {
      // DaData ничего не нашла — показываем кэш, если он есть (возможно, устаревший)
      return rows.length > 0 ? { card: toCard(rows[0]), fresh: false } : null
    }
    const saved = await upsertParty(fresh)
    return { card: saved, fresh: false }
  } catch (e) {
    // сеть/ключ/квота — но кэш есть: отдаём его, карточка остаётся рабочей
    if (e instanceof BadInnError) throw e
    if (rows.length > 0) return { card: toCard(rows[0]), fresh: false }
    throw e
  }
}

/** Локальный поиск по кэшу: подстрока в наименовании или ИНН/ОГРН с начала — свежие выше */
export async function searchCachedParties(q: string, take = 10): Promise<PartyCard[]> {
  const needle = q.trim().toLowerCase()
  if (needle.length < 3) return []
  const rows = await db.party.findMany({
    where: {
      OR: [
        { shortName: { contains: q.trim() } },
        { fullName: { contains: q.trim() } },
        { inn: { startsWith: q.trim() } },
        { ogrn: { startsWith: q.trim() } },
      ],
    },
    orderBy: { fetchedAt: 'desc' },
    take: take * 2, // могут быть дубли ИНН с разными КПП — оставляем по одной на ИНН
  })
  const seen = new Set<string>()
  const out: PartyCard[] = []
  for (const row of rows) {
    const key = cardKey(row)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(toCard(row))
    if (out.length >= take) break
  }
  return out
}

/** Слияние локального кэша и подсказок DaData: сперва свежие локальные, без дублей по ИНН+КПП */
export function mergeParties(local: PartyCard[], remote: PartyCard[], limit = 10): PartyCard[] {
  const seen = new Set<string>()
  const out: PartyCard[] = []
  for (const c of [...remote, ...local]) {
    const key = cardKey(c)
    if (seen.has(key) || !c.inn) continue
    seen.add(key)
    out.push(c)
    if (out.length >= limit) break
  }
  return out
}
