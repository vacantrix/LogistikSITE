'use client'

// ГЕО-СЛОВАРЬ ГОРОДОВ ATI.SU для мини-карт (карточка рейса, диалог «В план»):
// локальный справочник платформы знает ~60 городов погрузок АЭМЗ, а сделки
// биржи ходят по всей России (Тахтамукай, Домодедово…) — этот хук подтягивает
// словарь DispatchAtiCity (вся страна) ОДНИМ запросом на вкладку (кэш на
// уровне модуля: все карточки и диалоги делят один словарь) и даёт
// resolveGeoPoint + ATI-запаску. Словарь приходил только на большую карту
// «Распределения и поиска обратных рейсов» — мини-карты показывали «без координат».
import { useEffect, useState } from 'react'
import { resolveGeoPoint, type GeoPoint } from '@/lib/geo-point'
import { authFetch } from '@/lib/kontur/session-token'

export type AtiCitiesMap = Map<string, { lat: number; lng: number }>

let cache: AtiCitiesMap | null = null
let inflight: Promise<AtiCitiesMap | null> | null = null

function loadCities(): Promise<AtiCitiesMap | null> {
  if (cache) return Promise.resolve(cache)
  if (!inflight) {
    inflight = authFetch('/kontur/api/atisu/cities')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: { cities?: { name: string; lat: number; lng: number }[] }) => {
        const m: AtiCitiesMap = new Map()
        for (const c of j.cities ?? []) m.set(c.name.trim().toLowerCase(), { lat: c.lat, lng: c.lng })
        cache = m
        return m
      })
      .catch(() => null)
      .finally(() => { inflight = null })
  }
  return inflight
}

/** словарь городов ATI.SU: кэш на вкладку — все мини-карты делят один запрос */
export function useAtiCities(): AtiCitiesMap {
  const [m, setM] = useState<AtiCitiesMap>(() => cache ?? new Map())
  useEffect(() => {
    if (cache) return
    let alive = true
    void loadCities().then((res) => { if (alive && res) setM(res) })
    return () => { alive = false }
  }, [])
  return m
}

/** резолв города с запаской ATI: локальный справочник → словарь биржи (вся
 *  страна); не нашлось — null (точки не будет, карточка честно скажет «без
 *  координат») */
export function resolvePointWithAti(point: string | null | undefined, cities: AtiCitiesMap): GeoPoint | null {
  const g = resolveGeoPoint(point)
  if (g) return g
  if (!point || !point.trim()) return null
  const a = cities.get(point.trim().toLowerCase())
  if (a) return { label: point.trim(), lat: a.lat, lng: a.lng }
  return null
}
