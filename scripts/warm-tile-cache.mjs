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
 *     город Абинск при приближении.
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

const tasks = []
for (let z = zMin; z <= zMax; z++) tasks.push(...tilesOf(RF_WIDE, z))
if (withSouth) {
  for (let z = zMin; z <= 8; z++) tasks.push(...tilesOf(SOUTH, z))
}

const unique = new Map()
for (const t of tasks) unique.set(`${t.z}/${t.x}/${t.y}`, t)
const all = [...unique.values()]
console.log(`Прогрев кэша тайлов: ${all.length} шт (РФ зумы ${zMin}–${zMax}${withSouth ? ' + юг 4–8' : ''}) → ${CACHE_DIR}`)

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
