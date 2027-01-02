// Живая проверка слоя мониторинга: логин → /kontur/api/monitor → /kontur/api/monitor/track
// (демо-сиид с плановыми маршрутами, контрольными точками, простоями, отклонениями)
const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:3100'
const PASSWORD = process.env.SMOKE_PASSWORD ?? 'aemz2024'

async function login(login) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`login ${login}: HTTP ${res.status}`)
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

const cookie = await login('admin')

// 1) мониторинг — триггерит демо-сиид
const mon = await (await fetch(`${BASE}/kontur/api/monitor`, { headers: { cookie } })).json()
console.log('мониторинг: объектов =', mon.rows.length, '· на карте =', mon.summary.onMap)

// 2) найти водителя в активном рейсе с приложением (трек должен быть длинным)
const target = mon.rows.find((r) => r.tripStatus === 'active' && r.appInstalled && r.leg)
  ?? mon.rows.find((r) => r.appInstalled)
console.log('водитель для слоя:', target?.fullName, '· статус:', target?.status, '· точек в хвосте:', target?.track?.length)

// 3) слой мониторинга за текущий рейс
const qs = new URLSearchParams({ driverId: target.driverId, from: target.tripStartedAt ?? new Date(Date.now() - 24 * 3600e3).toISOString() })
const tr = await (await fetch(`${BASE}/kontur/api/monitor/track?${qs}`, { headers: { cookie } })).json()
console.log('слой: точек =', tr.points.length,
  '· маршрут =', tr.route ? `${tr.route.source} · ${tr.route.distanceKm} км · ${tr.route.points.length} вершин` : 'нет',
  '· контрольных точек =', tr.controlPoints.length,
  '· пройдено =', tr.controlPoints.filter((c) => c.passedAt).length)
console.log('журнал:', tr.events.map((e) => e.kind).join(', '))
console.log('статистика: км =', tr.stats.distanceKm, '· движение =', tr.stats.movingMin, 'мин · простой =', tr.stats.idleMin, 'мин · макс. отклонение =', tr.stats.maxDeviationKm)
for (const e of tr.events.slice(0, 8)) {
  const d = e.kind === 'stop' ? `${e.minutes} мин` : e.kind === 'deviation' ? `${e.maxKm} км` : e.kind === 'control_point' ? e.label : `${e.minutes} мин`
  console.log('  •', e.kind, '→', d, `@ ${e.at?.slice(11, 16)}`)
}

// 4) слой за 3 дня (включая прошлые периоды) — точки за TTL всё равно в одни сутки
const qs3 = new URLSearchParams({ driverId: target.driverId, from: new Date(Date.now() - 72 * 3600e3).toISOString() })
const tr3 = await (await fetch(`${BASE}/kontur/api/monitor/track?${qs3}`, { headers: { cookie } })).json()
console.log('слой 3 дня: точек =', tr3.points.length, '· событий =', tr3.events.length)

// 5) отрицательный случай: несуществующий водитель
const bad = await fetch(`${BASE}/kontur/api/monitor/track?driverId=нет-такого`, { headers: { cookie } })
console.log('несуществующий водитель: HTTP', bad.status)

// 6) все ли активные плечи получили плановые маршруты
const { PrismaClient } = await import('../src/generated/kontur-client/index.js')
const db = new PrismaClient({ datasources: { db: { url: 'file:../db/custom.db' } } })
const trips = await db.trip.findMany({ where: { status: 'active' }, select: { id: true, driverId: true } })
const driverById = new Map((await db.driver.findMany({ select: { id: true, fullName: true } })).map((d) => [d.id, d.fullName]))
const legs = await db.leg.findMany({ where: { tripId: { in: trips.map((t) => t.id) } }, select: { id: true, tripId: true, seq: true, status: true, routeWaypoints: true, routeGeometry: true } })
const driverOf = Object.fromEntries(trips.map((t) => [t.id, driverById.get(t.driverId) ?? '—']))
for (const l of legs) {
  console.log(`плечо ${l.seq} (${l.status}) · ${String(driverOf[l.tripId]).slice(0, 18)}: маршрут ${l.routeWaypoints ? 'есть' : 'НЕТ'}${l.routeGeometry ? ' + линия' : ''}`)
}
await db.$disconnect()
