/**
 * Юнит-тесты ядра отслеживания nav-tracking.ts (запуск — scripts/test-nav-tracking.sh:
 * tsc компилирует модуль в /tmp/navtest, здесь он подключается через require).
 * Проверяем ровно то, что ломается в поле: параллельные дороги, телепорты GPS,
 * шум, дрейф на месте, гистерезис схода и возврата.
 */

import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const {
  snapToRoute,
  fixAcceptable,
  updateOffRoute,
  initialOffRouteState,
  offRouteThresholdM,
  NAV_LIMITS,
  haversineM,
  bearingDeg,
} = require('/tmp/navtest/nav-tracking.js')

let passed = 0
let failed = 0
const failures = []

function check(name, cond, extra = '') {
  if (cond) {
    passed++
  } else {
    failed++
    failures.push(`${name}${extra ? ` — ${extra}` : ''}`)
  }
}

// --- геопостроения -----------------------------------------------------------

const M_PER_DEG_LAT = 110574
function latM(m) { return m / M_PER_DEG_LAT }
function lngM(m, lat = 45.0) { return m / (111320 * Math.cos((lat * Math.PI) / 180)) }

/** Ломаная на восток от (0,0) локальных метров: n сегментов по stepM. */
function lineEast(n, stepM, lat0 = 45.0) {
  const pts = []
  for (let i = 0; i <= n; i++) pts.push([lngM(i * stepM, lat0), lat0])
  return pts
}

/** U-маршрут: 1000 м на восток, 60 м на юг, 1000 м на запад (обратно параллельно). */
function uRoute() {
  const pts = []
  for (let i = 0; i <= 10; i++) pts.push([lngM(i * 100), 45.0]) // ветка 1 (туда)
  for (let j = 1; j <= 6; j++) pts.push([lngM(1000), 45.0 - latM(j * 10)]) // юг
  for (let i = 10; i >= 0; i--) pts.push([lngM(i * 100), 45.0 - latM(60)]) // ветка 2 (обратно)
  return pts
}

// --- 1. базовая привязка: точка на прямой -------------------------------------

{
  const coords = lineEast(10, 100) // 1000 м
  const len = 1000
  const snap = snapToRoute(coords, len, { lng: lngM(350), lat: 45.0 + latM(10) })
  check('1a первый фикс: глобальный поиск (relocked)', snap.relocked === true)
  check('1b пройдено ~350 м', Math.abs(snap.distAlongM - 350) < 5, `got ${snap.distAlongM}`)
  check('1c отклонение ~10 м', Math.abs(snap.offRouteM - 10) < 3, `got ${snap.offRouteM}`)
  check('1d f ~0.35', Math.abs(snap.f - 0.35) < 0.01, `got ${snap.f}`)
  check('1e курс сегмента ~90° (восток)', Math.abs(snap.bearing - 90) < 3, `got ${snap.bearing}`)

  const snap2 = snapToRoute(coords, len, { lng: lngM(450), lat: 45.0 + latM(12) }, { lastAlongM: snap.distAlongM, heading: 90 })
  check('1f второй фикс: коридор, без relock', snap2.relocked === false)
  check('1g пройдено ~450 м', Math.abs(snap2.distAlongM - 450) < 5, `got ${snap2.distAlongM}`)
}

// --- 2. параллельная ветка: наивный «ближайший сегмент» ошибся бы -------------

{
  const coords = uRoute()
  const len = 2260 // 1000 + 60-метровая перемычка + 1000
  // водитель на обратной ветке (южной), ~1600 м вдоль маршрута, в 45 м СЕВЕР
  // от неё — то есть всего в 15 м от «туда»-ветки. Наивный поиск прилипнет к ветке 1.
  const fixLat = 45.0 - latM(60) + latM(45)
  const fixLng = lngM(400)
  const naive = snapToRoute(coords, len, { lng: fixLng, lat: fixLat })
  const smart = snapToRoute(coords, len, { lng: fixLng, lat: fixLat }, { lastAlongM: 1600, heading: 270 })
  check('2a без якоря наивно прилип к «туда»-ветке (само по себе не ошибка)', naive.distAlongM < 1000, `got ${naive.distAlongM}`)
  check('2b с коридором — на обратной ветке (~1660 м)', Math.abs(smart.distAlongM - 1660) < 30, `got ${smart.distAlongM}`)
  check('2c курс обратной ветки ~270° (запад)', Math.abs(smart.bearing - 270) < 3, `got ${smart.bearing}`)
  check('2d курс помог: штраф развернул выбор', smart.distAlongM > 1500, `got ${smart.distAlongM}`)
  void naive
}

// --- 3. монотонность при боковом шуме -----------------------------------------

{
  const coords = lineEast(20, 100)
  const len = 2000
  let last = null
  let monotonic = true
  let prevAlong = -Infinity
  for (let i = 1; i <= 18; i++) {
    const noise = ((i * 37) % 5) * 5 - 10 // −10…+10 м
    const snap = snapToRoute(
      coords, len,
      { lng: lngM(i * 100), lat: 45.0 + latM(noise) },
      { lastAlongM: last, heading: 90 },
    )
    if (snap.distAlongM < prevAlong - 5) monotonic = false
    prevAlong = snap.distAlongM
    last = snap.distAlongM
  }
  check('3 пройденное не убывает при шуме ±10 м', monotonic, `along tail ${prevAlong}`)
  check('3b дошли до ~1800 м', Math.abs(prevAlong - 1800) < 15, `got ${prevAlong}`)
}

// --- 4. фильтрация фиксов ------------------------------------------------------

{
  const t = 1_000_000
  const base = { lng: lngM(0), lat: 45.0, heading: null, speedMps: null, accuracyM: 12, at: t }
  check('4a хороший фикс принят', fixAcceptable(null, base).ok === true)
  check(
    '4b точность 200 м — отбракован',
    fixAcceptable(null, { ...base, accuracyM: 200 }).reason === 'accuracy',
  )
  const jump = fixAcceptable(base, { ...base, lng: lngM(400), at: t + 1000 })
  check('4c телепорт 400 м/с — отбракован', jump.reason === 'teleport', JSON.stringify(jump))
  const fast = fixAcceptable(base, { ...base, lng: lngM(140), at: t + 5000 })
  check('4d законные 140 м за 5 с (100 км/ч) — принят', fast.ok === true, JSON.stringify(fast))
  const slowDrift = fixAcceptable(base, { ...base, lng: lngM(120), at: t + 60_000 })
  check('4e дрейф 120 м за минуту — принят (не телепорт)', slowDrift.ok === true)
}

// --- 5. порог схода зависит от точности ---------------------------------------

{
  check('5a acc 15 → ~47 м', Math.abs(offRouteThresholdM(15) - 47) < 2, `got ${offRouteThresholdM(15)}`)
  check('5b acc 100 → 115 м (35 + 0.8×100, внутри лимита)', offRouteThresholdM(100) === 115, `got ${offRouteThresholdM(100)}`)
  check('5bb acc 150 → упёрся в максимум 120', offRouteThresholdM(150) === NAV_LIMITS.offMaxM)
  check('5c acc null → как 15', Math.abs(offRouteThresholdM(null) - offRouteThresholdM(15)) < 0.01)
}

// --- 6. гистерезис схода -------------------------------------------------------

{
  const t0 = 2_000_000
  let st = initialOffRouteState()
  // первый фикс — на маршруте, ставит якорь
  st = updateOffRoute(st, { lng: 0, lat: 0 }, 10, 15, t0)
  check('6a старт: на маршруте', st.confirmed === false)

  // сместились на 100 м от якоря и 60 м от дороги (порог 47): подряд 3 фикса
  st = updateOffRoute(st, { lng: lngM(100), lat: latM(0) + 0 }, 60, 15, t0 + 1000)
  check('6b первый за порогом — ещё не сход', st.confirmed === false)
  st = updateOffRoute(st, { lng: lngM(100), lat: latM(0) + 0 }, 60, 15, t0 + 2000)
  check('6c второй — ещё не сход', st.confirmed === false)
  st = updateOffRoute(st, { lng: lngM(100), lat: latM(0) + 0 }, 60, 15, t0 + 3000)
  check('6d третий подряд — сход подтверждён', st.confirmed === true)

  // одиночный сильный выброс (2.5× порога = 117.5+) при движении — сразу сход
  let st2 = initialOffRouteState()
  st2 = updateOffRoute(st2, { lng: 0, lat: 0 }, 10, 15, t0)
  st2 = updateOffRoute(st2, { lng: lngM(80), lat: 0 }, 130, 15, t0 + 1000)
  check('6e сильный выброс при смещении — сразу сход', st2.confirmed === true)

  // дрейф на месте (в пределах 30 м от якоря) — схода нет, сколько ни жди
  let st3 = initialOffRouteState()
  st3 = updateOffRoute(st3, { lng: 0, lat: 0 }, 10, 15, t0)
  for (let i = 1; i <= 6; i++) {
    st3 = updateOffRoute(st3, { lng: lngM(20), lat: 0 }, 70, 15, t0 + i * 1000)
  }
  check('6f дрейф 20 м при пороге 47 — НЕ сход (пробка)', st3.confirmed === false)

  // выезд со двора/парковки: ещё НИ РАЗУ не были на маршруте — даже сильное
  // отклонение не подтверждает сход (маршрут строится рядом с водителем)
  let st5 = initialOffRouteState()
  for (let i = 1; i <= 5; i++) {
    st5 = updateOffRoute(st5, { lng: lngM(i * 15), lat: 0 }, 109, 15, t0 + i * 1000)
  }
  check('6j старт вне дороги (якоря нет): 109 м — НЕ сход', st5.confirmed === false, JSON.stringify(st5.confirmed))
  let st6 = initialOffRouteState()
  st6 = updateOffRoute(st6, { lng: lngM(50), lat: 0 }, 400, 15, t0)
  check('6jj старт вне дороги: даже 400 м — НЕ сход', st6.confirmed === false)

  // возврат на маршрут: 2 фикса внутри 0.6× порога
  let st4 = initialOffRouteState()
  st4 = updateOffRoute(st4, { lng: 0, lat: 0 }, 10, 15, t0)
  for (let i = 1; i <= 4; i++) st4 = updateOffRoute(st4, { lng: lngM(100), lat: 0 }, 60, 15, t0 + i * 1000)
  check('6g сошли после 4 фиксов', st4.confirmed === true)
  st4 = updateOffRoute(st4, { lng: lngM(100), lat: 0 }, 20, 15, t0 + 5000)
  check('6h первый фикс на маршруте — ещё «сошли»', st4.confirmed === true)
  st4 = updateOffRoute(st4, { lng: lngM(100), lat: 0 }, 20, 15, t0 + 6000)
  check('6i второй подряд — вернулись', st4.confirmed === false)
}

// --- 7. re-lock после потери позиции -------------------------------------------

{
  const coords = lineEast(20, 100)
  const len = 2000
  // «перенесли» водителя к началу (многолетний аналог: туннель → выход ближе к старту)
  const snap = snapToRoute(coords, len, { lng: lngM(50), lat: 45.0 }, { lastAlongM: 1500, heading: 90 })
  check('7 коридор пуст → глобальный re-lock', snap.relocked === true)
  check('7b привязались к ~50 м', Math.abs(snap.distAlongM - 50) < 10, `got ${snap.distAlongM}`)
}

// --- 8. курс против направления сегмента ---------------------------------------

{
  const coords = lineEast(10, 100)
  const len = 1000
  // две параллельные линии: восточная (по курсу 90) в 5 м, западная в 5 м южнее;
  // курс должен разбирать такие близкие ветки, не уводя привязку далеко
  const mixed = []
  for (let i = 0; i <= 10; i++) mixed.push([lngM(i * 100), 45.0]) // восток, 5 м от точки
  for (let i = 0; i <= 10; i++) mixed.unshift([lngM(-1 * (10 - i) * 100) - 0.00001, 45.0 - latM(10)]) // запад в 5 м
  const lenM = 2000 + 1000
  const snapNoHead = snapToRoute(mixed, lenM, { lng: lngM(500), lat: 45.0 - latM(5) }, { lastAlongM: 1500 })
  const snapWithHead = snapToRoute(mixed, lenM, { lng: lngM(500), lat: 45.0 - latM(5) }, { lastAlongM: 1500, heading: 270 })
  check('8a без курса выбрал ближайшую (восточная линия)', snapNoHead.bearing < 180, `bearing ${snapNoHead.bearing}`)
  check('8b с курсом 270 — ближайшая остаётся ближней (окно 60 м)', snapWithHead.bearing < 180, `bearing ${snapWithHead.bearing}`)
  const snapWrongHead = snapToRoute(mixed, lenM, { lng: lngM(500), lat: 45.0 - latM(5) }, { lastAlongM: 1500, heading: 90 })
  check('8c с курсом 90 — восточная линия (по курсу)', Math.abs(snapWrongHead.bearing - 90) < 40, `bearing ${snapWrongHead.bearing}`)
  void coords
  void len
}

// --- 8d. РЕГРЕССИЯ СТАРТА СО ДВОРА (главный полевой баг) ----------------------
// Точка погрузки — во дворе, OSRM снапит начало маршрута на дорогу в ~109 м,
// ближний сегмент идёт «не по курсу», а в 300 м есть восточная трасса «по курсу».
// Раньше штраф курса (+250 м) перетаскивал привязку на далёкую трассу — off
// раздувался до 350 м и старт рейса мгновенно объявлялся «сходом».
{
  const lat0 = 45.0
  // маршрут: сегмент «на север» в 80 м от водителя + восточная трасса в 300 м
  const coords = [
    [lngM(0), lat0 + latM(80)],
    [lngM(0), lat0 + latM(200)],
    [lngM(300), lat0 + latM(200)],
    [lngM(300), lat0],
    [lngM(600), lat0],
  ]
  const polyLen = 120 + 300 + 200 + 300
  const snap = snapToRoute(coords, polyLen, { lng: 0, lat: lat0 }, { heading: 90 })
  check('8d курс НЕ уводит привязку на далёкую трассу', snap.offRouteM < 100, `off ${snap.offRouteM.toFixed(0)}`)
  check('8dd привязались к ближнему сегменту (старт маршрута)', snap.distAlongM < 10, `along ${snap.distAlongM.toFixed(0)}`)
}

// --- итог ----------------------------------------------------------------------

console.log(`пройдено: ${passed}, провалено: ${failed}`)
if (failed > 0) {
  console.log('ПРОВАЛЫ:')
  for (const f of failures) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log('OK: ядро отслеживания (привязка коридором, фильтры, гистерезис) работает')
