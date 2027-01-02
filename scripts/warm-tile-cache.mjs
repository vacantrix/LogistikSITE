#!/usr/bin/env node
/**
 * Прогрев дискового кэша тайлов OpenStreetMap (директива пользователя:
 * «карты сразу обрабатывались и запускались со всеми элементами»).
 *
 * Скачивает рабочую область платформы и кладёт тайлы в .tile-cache/:
 *   — вся широкая рамка России (40.5°N..82°N, 19°E..180°E) на зумах 4–6:
 *     первый экран «Распределение и поиск обратных рейсов» (мин. зум 4)
 *     и панорамирование по стране — целиком с диска;
 *   — юг (Краснодарский край: 43–47.5°N, 36–44°E) на зумах 4–8: базовый
 *     город Абинск при приближении;
 *   — УЛИЧНЫЕ ЗУМЫ рабочих городов (директива «приближение мгновенное,
 *     без времени на прогрузку»): Абинск — база АЭМЗ (9–16), Краснодар
 *     (9–14), города рейсов юга (9–13) и дальние города демо-географии
 *     (Волгоград, СПб, Липецк, Воронеж, Балаково, Тула… — 9–11):
 *     приближение до ТОЧНОГО МЕСТА берётся с диска, без похода в сеть.
 *
 * Идемпотентен: существующие тайлы не трогает. Параллелизм 10 —
 * следующий прогрев доберёт пропущенное при сетевых сбоях.
 *
 *   node scripts/warm-tile-cache.mjs            # стандартный прогрев
 *   node scripts/warm-tile-cache.mjs 4 6 0      # только РФ, без юга
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = path.join(ROOT, '.tile-cache')
const UPSTREAM = 'https://tile.openstreetmap.org'
const UA = 'AEMZ-Logistics-Demo/1.0 (internal logistics platform demo)'

const [zMinArg, zMaxArg, southArg] = process.argv.slice(2)
const zMin = Number.parseInt(zMinArg ?? '4', 10)
const zMax = Number.parseInt(zMaxArg ?? '6', 10)
const withSouth = southArg !== '0'

// меркатор: широта/долгота → номера тайлов на данном зуме
const lngToX = (lng, z) => ((lng + 180) / 360) * 2 ** z
const latToY = (lat, z) => {
  const rad = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z
}

/** список тайлов рамки [юг, запад, север, восток] на зуме */
function tilesOf([s, w, n, e], z) {
  const n2 = 2 ** z
  const x0 = Math.max(0, Math.floor(lngToX(w, z)))
  const x1 = Math.min(n2 - 1, Math.floor(lngToX(e, z)))
  const y0 = Math.max(0, Math.floor(latToY(n, z)))
  const y1 = Math.min(n2 - 1, Math.floor(latToY(s, z)))
  const list = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push({ z, x, y })
  return list
}

const RF_WIDE = [40.5, 19, 82, 180] // широкая рамка России (rf-bounds.ts)
const SOUTH = [43, 36, 47.5, 44] // Краснодарский край и окрестности (Абинск)

// ——— Уличные зумы рабочих городов (мгновенное приближение до точного места) ———
// [широта, долгота, зумМин, зумМакс]; рамка — центр ± 0.07°
const CITY_SPOTS = [
  [44.878, 38.16, 9, 16], // Абинск — база АЭМЗ
  [45.035, 38.975, 9, 14], // Краснодар
  [45.855, 40.12, 9, 13], // Тихорецк
  [45.22, 39.98, 9, 13], // Усть-Лабинск
  [44.56, 38.08, 9, 13], // Геленджик
  [44.63, 40.74, 9, 13], // Лабинск
  [45.47, 39.01, 9, 13], // Кореновск
  [44.93, 37.99, 9, 13], // Крымск
  [45.26, 38.13, 9, 13], // Славянск-на-Кубани
  [44.89, 37.32, 9, 13], // Анапа
  [45.21, 39.23, 9, 13], // Динская
  [44.63, 39.13, 9, 13], // Горячий Ключ
  [45.61, 38.54, 9, 13], // Тимашёвск
  [45.43, 40.57, 9, 11], // Кропоткин
  [44.99, 41.12, 9, 11], // Армавир
  [46.71, 38.27, 9, 11], // Ейск
  [44.72, 37.77, 9, 11], // Новороссийск
  [43.6, 39.73, 9, 11], // Сочи
  [48.71, 44.51, 9, 11], // Волгоград
  [59.94, 30.31, 9, 11], // Санкт-Петербург
  [52.61, 39.6, 9, 11], // Липецк
  [51.66, 39.2, 9, 11], // Воронеж
  [52.03, 47.79, 9, 11], // Балаково
  [54.19, 37.62, 9, 11], // Тула
]

const tasks = []
for (let z = zMin; z <= zMax; z++) tasks.push(...tilesOf(RF_WIDE, z))
if (withSouth) {
  for (let z = zMin; z <= 8; z++) tasks.push(...tilesOf(SOUTH, z))
  // города: центр ± 0.07° на уличных зумах — приближение до точного места
  for (const [lat, lng, z0, z1] of CITY_SPOTS) {
    for (let z = z0; z <= z1; z++) {
      tasks.push(...tilesOf([lat - 0.07, lng - 0.07, lat + 0.07, lng + 0.07], z))
    }
  }
}

const unique = new Map()
for (const t of tasks) unique.set(`${t.z}/${t.x}/${t.y}`, t)
const all = [...unique.values()]
console.log(`Прогрев кэша тайлов: ${all.length} шт (РФ зумы ${zMin}–${zMax}${withSouth ? ' + юг 4–8 + уличные зумы городов' : ''}) → ${CACHE_DIR}`)

let done = 0
let saved = 0
let skipped = 0
let failed = 0
const started = Date.now()

async function fetchTile(t) {
  const file = path.join(CACHE_DIR, `${t.z}/${t.x}/${t.y}.png`)
  try {
    await readFile(file) // уже прогрет? — не трогаем
    skipped++
    return
  } catch {
    /* файла нет — качаем */
  }
  try {
    const res = await fetch(`${UPSTREAM}/${t.z}/${t.x}/${t.y}.png`, {
      headers: { 'User-Agent': UA, Accept: 'image/png' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, buf)
    saved++
  } catch {
    failed++
  }
}

async function report() {
  const sec = ((Date.now() - started) / 1000).toFixed(1)
  console.log(`  ${done}/${all.length} · сохранено ${saved}, уже было ${skipped}, ошибок ${failed} · ${sec} с`)
}

const PARALLEL = 10
const queue = all
done = 0
const workers = Array.from({ length: PARALLEL }, async () => {
  for (;;) {
    const idx = done
    const t = queue[idx]
    if (!t) return
    done++
    if (done % 100 === 0) void report()
    await fetchTile(t)
  }
})
await Promise.all(workers)
await report()
console.log(`Готово: +${saved} тайлов (${skipped} уже были, ${failed} ошибок) за ${((Date.now() - started) / 1000).toFixed(1)} с`)
