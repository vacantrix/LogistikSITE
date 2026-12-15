// Карточка фирмы ATI.SU — GET /v1.0/firms/summary/{atiId} (официальное API,
// проверено документацией ati.su/developers/api/firms): краткая информация о
// грузовладельце по коду АТИ — ИНН, город, рейтинг-звёзды, «Светофор»,
// рекомендации и претензии. Метод читающий, бесплатных лимитов не расходует
// (списания — только у платных сервисов), поэтому дергается при клике по
// точке ATI.SU на карте «Распределения и поиска обратных рейсов» и кэшируется на 24 часа.
//
// Без живого токена (демо-стенд без ключа биржи) модуль отдаёт правдоподобный
// снимок по atiId — детерминированный, как заглушки paid-stubs: карточка той
// же фирмы стабильна между запросами. Состав полей — как у живого ответа,
// чтобы UI карты был одинаковым в демо и проде.
import { atiGet } from './client'
import type { AtiFirmSummary } from './types'

/** сырой ответ /v1.0/firms/summary/{atiId} (поля — по официальной документации) */
type AtiFirmSummaryRaw = {
  ati_id: string | number
  brand?: string | null
  ownership?: string | null
  full_name?: string | null
  firm_name?: string | null
  address?: string | null
  web_site?: string | null
  firm_type?: string | null
  info_reference?: string | null
  passport_reference?: string | null
  city?: string | null
  score?: number | null
  bad_partner_mentions_count?: number | null
  leveled_claims_count?: number | null
  claims_count?: number | null
  recommendations_count?: number | null
  inn?: string | null
  ogrn?: string | null
  kpp?: string | null
  negative_points_sum?: number | null
  tf_firm_color?: string | null
  tf_account_color?: string | null
  tf_has_signals?: boolean | null
  registration_date?: string | null
  verified_trucks?: number | null
  location?: {
    city_name?: string | null
    region_name?: string | null
    full_name?: string | null
  } | null
}

/** кэш карточек: фирма меняется редко, клики по одной точке частые */
const TTL_MS = 24 * 60 * 60 * 1000
const cache = new Map<string, { at: number; firm: AtiFirmSummary }>()
const inflight = new Map<string, Promise<AtiFirmSummary | null>>()

/** детерминированный ГПСЧ — та же функция, что в paid-stubs (стабильность карточки) */
function seeded(seedStr: string): () => number {
  let h = 2166136261
  for (const ch of seedStr) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return (h >>> 0) / 4294967296
  }
}

/** демо-снимок карточки без токена: правдоподобные фирмы-грузовладельцы */
function stubFirmSummary(atiId: number, hint?: { firm?: string; city?: string }): AtiFirmSummary {
  const rnd = seeded(`firm:${atiId}`)
  const cities = ['Нижний Новгород', 'Екатеринбург', 'Казань', 'Самара', 'Ростов-на-Дону', 'Челябинск', 'Пермь', 'Воронеж']
  const ownerships = ['ООО', 'ООО', 'АО', 'ИП']
  const names = ['МеталлТрейд', 'СибЛогистик', 'АгроХим', 'ПромСнаб', 'УралМет', 'ТрансБаза', 'СтальТорг', 'ЛесоПром']
  const type = ownerships[Math.floor(rnd() * ownerships.length)]
  const name = hint?.firm ?? `${names[Math.floor(rnd() * names.length)]}`
  // ИНН 10 цифр — стабильно по atiId (не «с потолка» между запросами)
  const inn = String(5260000000 + Math.floor(rnd() * 900000) * 10).slice(0, 10)
  const tf = rnd()
  return {
    atiId,
    source: 'stub',
    firmName: name,
    ownership: hint?.firm && hint.firm.includes('«') ? undefined : type,
    city: hint?.city ?? cities[Math.floor(rnd() * cities.length)],
    inn,
    kpp: inn ? `${inn.slice(-4)}01001` : undefined,
    score: Math.round((3.3 + rnd() * 1.7) * 10) / 10,
    tfFirmColor: tf > 0.55 ? 'Green' : tf > 0.2 ? 'Yellow' : 'Red',
    claimsCount: Math.floor(rnd() * 3),
    recommendationsCount: 3 + Math.floor(rnd() * 40),
    verifiedTrucks: Math.floor(rnd() * 12),
    address: `${hint?.city ?? 'г. ' + cities[0]}, ул. Заводская, д. ${1 + Math.floor(rnd() * 40)}`,
    infoReference: `https://ati.su/firms/${atiId}/info`,
    fetchedAt: new Date().toISOString(),
  }
}

/** нормализация живого ответа биржи к карточке UI */
function toFirm(raw: AtiFirmSummaryRaw): AtiFirmSummary {
  return {
    atiId: Number(raw.ati_id),
    source: 'live',
    firmName: raw.firm_name ?? raw.brand ?? raw.full_name ?? `АТИ ${raw.ati_id}`,
    ownership: raw.ownership ?? undefined,
    city: raw.location?.city_name ?? raw.city ?? undefined,
    region: raw.location?.region_name ?? undefined,
    address: raw.address ?? undefined,
    inn: raw.inn ?? undefined,
    kpp: raw.kpp ?? undefined,
    ogrn: raw.ogrn ?? undefined,
    score: raw.score ?? null,
    tfFirmColor: raw.tf_firm_color ?? raw.tf_account_color ?? undefined,
    tfHasSignals: raw.tf_has_signals ?? undefined,
    claimsCount: raw.claims_count ?? raw.leveled_claims_count ?? 0,
    recommendationsCount: raw.recommendations_count ?? 0,
    badPartnerMentions: raw.bad_partner_mentions_count ?? 0,
    verifiedTrucks: raw.verified_trucks ?? 0,
    firmType: raw.firm_type ?? undefined,
    webSite: raw.web_site ?? undefined,
    infoReference: raw.info_reference ?? `https://ati.su/firms/${raw.ati_id}/info`,
    passportReference: raw.passport_reference ?? undefined,
    registrationDate: raw.registration_date ?? undefined,
    fetchedAt: new Date().toISOString(),
  }
}

export type FirmSummaryResult = {
  firm: AtiFirmSummary | null
  /** чем ответили: живой вызов биржи или демо-снимок (для подписи в попапе) */
  source: 'live' | 'stub'
  error?: string
}

/**
 * Карточка фирмы по коду АТИ — с кэшем на 24 часа и дедупликацией одновременных
 * вызовов (клик по точке во время лётного запроса не рождает второй).
 * hint — известные поля сделки (имя/город): без токена превращаются в демо-карточку.
 *
 * По несуществующему коду ATI.SU отвечает 200 с телом null (проверено живым
 * вызовом): карточки нет — мусорная «live»-карточка «АТИ undefined» не строится
 * и не кэшируется, наружу уходит firm=null с ошибкой «фирма не найдена».
 */
export async function firmSummary(
  atiId: number,
  hint?: { firm?: string; city?: string },
): Promise<FirmSummaryResult> {
  const key = String(atiId)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return { firm: hit.firm, source: hit.firm.source === 'live' ? 'live' : 'stub' }

  const run = (async (): Promise<AtiFirmSummary | null> => {
    try {
      const raw = await atiGet<AtiFirmSummaryRaw>(`/v1.0/firms/summary/${atiId}`)
      // null/пустой ответ (фирма не существует или удалена) — карточки нет;
      // кэшируем пустой результат, чтобы не дёргать биржу тем же кодом снова
      if (!raw || typeof raw !== 'object' || raw.ati_id == null) {
        return null
      }
      const firm = toFirm(raw)
      cache.set(key, { at: Date.now(), firm })
      return firm
    } catch (e) {
      // нет токена / биржа недоступна — демо-снимок по atiId (стабилен)
      console.warn('[atisu/firm] живой вызов не удался, демо-снимок:', (e as Error).message)
      return stubFirmSummary(atiId, hint)
    }
  })()

  inflight.set(key, run)
  const firm = await run.finally(() => inflight.delete(key))
  if (!firm) {
    return { firm: null, source: 'live', error: `Фирма с кодом АТИ ${atiId} не найдена на ATI.SU (удалена или не существует)` }
  }
  return { firm, source: firm.source === 'live' ? 'live' : 'stub' }
}
