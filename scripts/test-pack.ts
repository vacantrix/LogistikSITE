/**
 * Тест геометрии офлайн-пака: сколько тайлов покрывает коридор А-146
 * и сколько это весит (выборочно качаем реальные тайлы OSM для оценки).
 * Запуск: bun scripts/test-pack.ts
 */
import { packTileUrls } from '../src/lib/offline-map'
import { ROUTE_LNGLAT } from '../src/lib/demo/route-geometry'

const urls = packTileUrls()
console.log('Кандидатов коридора (демо А-146):', urls.length)

const byZoom = new Map<string, number>()
for (const u of urls) {
  const p = u.split('/')
  const key = `${p[p.length - 4] === 'osm' ? 'osm z' : 'esri z'}${p[p.length - 3]}`
  byZoom.set(key, (byZoom.get(key) ?? 0) + 1)
}
console.log([...byZoom.entries()].sort((a, b) => a[0].localeCompare(b[0])).join('\n'))

// выборочная оценка веса: 3 тайла на каждый зум
const samples = urls.filter((_, i) => i % Math.max(1, Math.floor(urls.length / 30)) === 0).slice(0, 30)
let bytes = 0
let ok = 0
for (const u of samples) {
  const upstream = u.replace('/api/maptiles/osm/', '').replace('/api/maptiles/esri/', '')
  const host = u.includes('/osm/') ? `https://tile.openstreetmap.org/${upstream}` : `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${upstream.split('/').slice(1).reverse().join('/')}`
  try {
    const res = await fetch(host, { headers: { 'user-agent': 'AZMZ-Logistics-PWA/0.6 (pack size test)' }, signal: AbortSignal.timeout(10_000) })
    if (res.ok) {
      bytes += (await res.arrayBuffer()).byteLength
      ok++
    }
  } catch {}
}
const avg = ok ? bytes / ok : 0
console.log(`Выборка: ${ok}/${samples.length} тайлов, средний вес ${(avg / 1024).toFixed(1)} КБ`)
console.log(`Оценка пака: ${(avg * urls.length / 1_048_576).toFixed(1)} МБ`)
