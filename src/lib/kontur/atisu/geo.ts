// ГЕО-АВТОКОМПЛИТ ГОРОДОВ ATI.SU — подсказки при печатании.
//
// Официальный БЕСПЛАТНЫЙ метод раздела «Словари адресов» документации:
// POST /gw/gis-dict/v1/autocomplete/suggestions {prefix} → {suggestions:[…]}
// (белый список client.ts — gis-dict разрешён целиком). Каждая подсказка —
// город/пгт/деревня с city_id, регионом, страной, типом НП и geo_point.
//
// Кэш: в памяти процесса по префиксу (TTL 1 час, ≤500 записей) — повторные
// наборы одного префикса не ходят в сеть; найденные города дописываются в
// кэш городов AtiCity (id, имя, координаты) — карта грузов от этого только
// выигрывает (больше городов разрешается в точки).
import { db } from '@/lib/kontur/db'
import { atiPost } from './client'

export type AtiCitySuggestion = {
  /** код города в справочнике ATI.SU (city_id) */
  cityId: number
  /** «Ростов-на-Дону» — имя, которое понимают фильтры биржи */
  name: string
  /** тип НП: «г.», «пгт», «п.»… */
  shortType: string
  /** «Ростовская область» */
  region: string | null
  regionId: number | null
  country: string | null
  /** полный адрес подсказки: «Ростов-на-Дону, Россия» */
  address: string | null
  lat: number | null
  lng: number | null
  /** альтернативное имя («РНД») */
  altName: string | null
}

// ——— ответ официального метода (поля подтверждены живой выдачей 16.12.2026) ———

type AtiSuggestionRaw = {
  type?: number
  country?: { id?: number; name?: string }
  region?: { id?: number; name?: string }
  city?: {
    id?: number
    name?: string
    alt_name?: string
    city_type?: { name?: string; short_name?: string }
  }
  address?: string
  geo_point?: { lat?: number; lon?: number }
}

/** кэш подсказок: префикс (lower) → { срок, список } */
const CACHE_TTL_MS = 3600_000
const CACHE_MAX = 500
const suggestCache = new Map<string, { at: number; items: AtiCitySuggestion[] }>()

function cachePut(key: string, items: AtiCitySuggestion[]): void {
  if (suggestCache.size >= CACHE_MAX) {
    // выталкиваем самый старый
    const oldest = [...suggestCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) suggestCache.delete(oldest[0])
  }
  suggestCache.set(key, { at: Date.now(), items })
}

/** дописать найденные города в кэш AtiCity (id, имя, координаты) — best effort */
async function persistCities(items: AtiCitySuggestion[]): Promise<void> {
  for (const it of items) {
    if (it.lat == null || it.lng == null) continue
    await db.atiCity
      .upsert({
        where: { id: it.cityId },
        create: { id: it.cityId, name: it.name, lat: it.lat, lng: it.lng },
        update: { name: it.name, lat: it.lat, lng: it.lng },
      })
      .catch(() => { /* кэш — не критично */ })
  }
}

/**
 * Подсказки городов официального справочника ATI.SU по началу названия.
 * Пустой префикс (<2 символов) → пустой список без запроса; ошибка сети/токена
 * пробрасывается наверх (маршрут вернёт 502, поле останется работать по
 * локальной географии среза).
 */
export async function suggestAtiCities(prefix: string): Promise<AtiCitySuggestion[]> {
  const q = prefix.trim()
  if (q.length < 2) return []
  const key = q.toLowerCase()
  const hit = suggestCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items

  const raw = await atiPost<{ suggestions?: AtiSuggestionRaw[] }>(
    '/gw/gis-dict/v1/autocomplete/suggestions',
    { prefix: q },
  )
  const items: AtiCitySuggestion[] = []
  for (const s of raw?.suggestions ?? []) {
    const cityId = typeof s?.city?.id === 'number' ? s.city.id : null
    const name = typeof s?.city?.name === 'string' ? s.city.name.trim() : ''
    if (cityId == null || !name) continue
    items.push({
      cityId,
      name,
      shortType: (s.city?.city_type?.short_name ?? '').trim() || 'нп',
      region: typeof s?.region?.name === 'string' && s.region.name.trim() ? s.region.name.trim() : null,
      regionId: typeof s?.region?.id === 'number' ? s.region.id : null,
      country: typeof s?.country?.name === 'string' && s.country.name.trim() ? s.country.name.trim() : null,
      address: typeof s?.address === 'string' && s.address.trim() ? s.address.trim() : null,
      lat: typeof s?.geo_point?.lat === 'number' ? s.geo_point.lat : null,
      lng: typeof s?.geo_point?.lon === 'number' ? s.geo_point.lon : null,
      altName: typeof s?.city?.alt_name === 'string' && s.city.alt_name.trim() ? s.city.alt_name.trim() : null,
    })
  }
  cachePut(key, items)
  // кэш городов — в фоне, ошибку не ждём
  void persistCities(items).catch(() => {})
  return items
}
