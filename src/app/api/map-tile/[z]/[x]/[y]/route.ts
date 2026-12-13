/**
 * Прокси тайлов OpenStreetMap для карт платформы.
 *
 * Проблема (директива пользователя): «карты прогружаются очень долго —
 * долгое время висят серые квадраты». Причины и решения:
 *
 *  1. Тайлы ходили за каждым запросом к tile.openstreetmap.org — теперь
 *     ЛЮБОЙ тайл сначала ищется на ДИСКЕ (.tile-cache рядом с БД — переживает
 *     перезапуск сервера), потом в памяти процесса, и только холодный тайл
 *     идёт наружу (и тут же пишется на диск).
 *  2. Параллельные запросы одного тайла дублировали поход наружу — теперь
 *     склейка в полёте (in-flight dedupe): одна загрузка на всех ждущих.
 *  3. Браузер кэшировал тайл сутки — тайлы статичны, отдаём
 *     Cache-Control: immutable на неделю: повторные открытия карты мгновенны.
 *  4. Рабочая область прогревается скриптом scripts/warm-tile-cache.mjs
 *     (вся Россия на зумах 4–6 + юг на 7–8) — первый экран берётся с диска.
 *
 * /api/map-tile/{z}/{x}/{y}  (расширение .png допускается и отбрасывается)
 */
import { NextRequest } from 'next/server'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const UPSTREAM = 'https://tile.openstreetmap.org'
const UA = 'AEMZ-Logistics-Demo/1.0 (internal logistics platform demo)'

/** Дисковый кэш: .tile-cache/<z>/<x>/<y>.png в корне приложения.
 *  Переживает перезапуск dev-сервера и пересборку — первый экран карты
 *  берётся с диска за миллисекунды, без похода в интернет. */
const CACHE_DIR = path.join(process.cwd(), '.tile-cache')

/** Памятный кэш тайлов: ограничен по числу записей, TTL неделя — тайлы
 *  меняются редко, а тёплый кэш (весь рабочий пояс РФ на малых зумах)
 *  делает повторные загрузки карты мгновенными */
const MAX_CACHE = 1500
const TTL_MS = 7 * 24 * 60 * 60 * 1000
const cache = new Map<string, { buf: ArrayBuffer; type: string }>()

/** склейка одновременных запросов одного тайла: пока грузится — все ждут
 *  один и тот же промис (Leaflet при панораме может спросить тайл дважды) */
const inflight = new Map<string, Promise<{ buf: ArrayBuffer; type: string } | null>>()

const PNG = 'image/png'
const IMMUTABLE = 'public, max-age=604800, immutable'

function parseParams(raw: { z: string; x: string; y: string }): { z: number; x: number; y: number } | null {
  const z = Number.parseInt(raw.z, 10)
  const x = Number.parseInt(raw.x, 10)
  const yRaw = raw.y.replace(/\.png$/i, '')
  const y = Number.parseInt(yRaw, 10)
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return null
  if (z < 0 || z > 19) return null
  const n = 2 ** z
  if (x < 0 || x >= n || y < 0 || y >= n) return null
  return { z, x, y }
}

function tilePath(key: string): string {
  return path.join(CACHE_DIR, `${key}.png`)
}

/** загрузка тайла: диск → память → OSM (с записью в оба кэша) */
async function loadTile(z: number, x: number, y: number): Promise<{ buf: ArrayBuffer; type: string } | null> {
  const key = `${z}/${x}/${y}`

  // 1) тёплый кэш памяти — без похода наружу
  const hit = cache.get(key)
  if (hit) {
    // поднимаем запись в конец (LRU через переустановку в Map)
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  // 2) дисковый кэш — переживает перезапуск (прогрев скриптом/прошлые сессии)
  try {
    const buf = await readFile(tilePath(key))
    const entry = { buf: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, type: PNG }
    cache.set(key, entry)
    while (cache.size > MAX_CACHE) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
    return entry
  } catch {
    /* нет на диссе — идём дальше */
  }

  // 3) склейка: если этот тайл уже грузится — ждём ту же загрузку
  const pending = inflight.get(key)
  if (pending) return pending

  // 4) холодный тайл — единственный поход к OSM; пишем в память и на диск
  const task = (async () => {
    try {
      const res = await fetch(`${UPSTREAM}/${z}/${x}/${y}.png`, {
        headers: { 'User-Agent': UA, Accept: 'image/png' },
        signal: AbortSignal.timeout(8000),
      })
      if (!res.ok) return null
      const buf = await res.arrayBuffer()
      const type = res.headers.get('content-type')?.split(';')[0] ?? PNG
      const entry = { buf, type }
      cache.set(key, entry)
      // чистим кэш, если разросся: выкидываем самые старые записи
      while (cache.size > MAX_CACHE) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
      // на диск — в фоне, без ожидания ответа (ошибки не важны)
      void mkdir(path.dirname(tilePath(key)), { recursive: true })
        .then(() => writeFile(tilePath(key), Buffer.from(buf)))
        .catch(() => { /* диск недоступен — работает кэш памяти */ })
      return entry
    } catch {
      return null
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, task)
  return task
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  const { z, x, y } = await ctx.params
  const ok = parseParams({ z, x, y })
  if (!ok) return new Response('Bad tile', { status: 400 })

  const entry = await loadTile(ok.z, ok.x, ok.y)
  if (!entry) return new Response('Tile fetch failed', { status: 502 })
  return new Response(entry.buf, {
    headers: { 'Content-Type': entry.type, 'Cache-Control': IMMUTABLE },
  })
}
