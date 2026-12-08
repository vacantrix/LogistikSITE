/**
 * Оценка пака «Вся Россия»: тайлы OSM по bbox РФ (с учётом Чукотки за 180-м
 * меридианом), зумы 4–8. Считаем количество и выборочный вес.
 * Запуск: bun scripts/test-russia.ts
 */
const BOXES: [number, number, number, number][] = [
  [19, 180, 41, 82], // западная часть + Сибирь/Дальний Восток до 180
  [-180, -169, 41, 82], // Чукотка за антимеридианом
]

function lngToX(lng: number, z: number): number {
  return ((lng + 180) / 360) * (1 << z)
}
function latToY(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * (1 << z)
}

const urls: string[] = []
for (const z of [4, 5, 6, 7, 8]) {
  const n = 1 << z
  let count = 0
  for (const [lonMin, lonMax, latMin, latMax] of BOXES) {
    const x0 = Math.max(0, Math.floor(lngToX(lonMin, z)))
    const x1 = Math.min(n - 1, Math.ceil(lngToX(lonMax, z)) - 1)
    const y0 = Math.max(0, Math.floor(latToY(latMax, z)))
    const y1 = Math.min(n - 1, Math.ceil(latToY(latMin, z)) - 1)
    count += (x1 - x0 + 1) * (y1 - y0 + 1)
    if (z >= 6) {
      // выборка для замеса веса: каждый N-й тайл
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          if ((x * 31 + y * 17) % 53 === 0) urls.push(`osm/${z}/${x}/${y}.png`)
        }
      }
    }
  }
  console.log(`z${z}: ${count} тайлов`)
}
console.log('ИТОГО з4–8:', urls.length ? '' : '', (() => {
  let total = 0
  for (const z of [4, 5, 6, 7, 8]) {
    const n = 1 << z
    for (const [lonMin, lonMax, latMin, latMax] of BOXES) {
      const x0 = Math.max(0, Math.floor(lngToX(lonMin, z)))
      const x1 = Math.min(n - 1, Math.ceil(lngToX(lonMax, z)) - 1)
      const y0 = Math.max(0, Math.floor(latToY(latMax, z)))
      const y1 = Math.min(n - 1, Math.ceil(latToY(latMin, z)) - 1)
      total += (x1 - x0 + 1) * (y1 - y0 + 1)
    }
  }
  return total
})(), 'тайлов')

// замер веса выборки (только суша РФ — тайлы океанов легче; берём как есть)
let bytes = 0
let ok = 0
for (const u of urls.slice(0, 40)) {
  try {
    const res = await fetch(`https://tile.openstreetmap.org/${u}`, {
      headers: { 'user-agent': 'AZMZ-Logistics-PWA/0.6 (pack size test)' },
      signal: AbortSignal.timeout(10_000),
    })
    if (res.ok) {
      bytes += (await res.arrayBuffer()).byteLength
      ok++
    }
  } catch {}
}
const avg = ok ? bytes / ok : 9000
const totalTiles = (() => {
  let t = 0
  for (const z of [4, 5, 6, 7, 8]) {
    const n = 1 << z
    for (const [lonMin, lonMax, latMin, latMax] of BOXES) {
      const x0 = Math.max(0, Math.floor(lngToX(lonMin, z)))
      const x1 = Math.min(n - 1, Math.ceil(lngToX(lonMax, z)) - 1)
      const y0 = Math.max(0, Math.floor(latToY(latMax, z)))
      const y1 = Math.min(n - 1, Math.ceil(latToY(latMin, z)) - 1)
      t += (x1 - x0 + 1) * (y1 - y0 + 1)
    }
  }
  return t
})()
console.log(`Выборка ${ok} тайлов, средний ${(avg / 1024).toFixed(1)} КБ`)
console.log(`Оценка пака РФ (з4–8): ${(avg * totalTiles / 1_048_576).toFixed(0)} МБ на ${totalTiles} тайлов`)
