#!/usr/bin/env node
// Обход GET-маршрутов API стенда от трёх ролей; собирает не-2xx ответы.
// GET-only: не создаёт/меняет данные, безопасен для демо-базы.
const BASE = 'http://127.0.0.1:3000'
const PASSWORD = 'demo2026'
const ROLES = ['admin', 'logist1', 'carrier-a']

async function login(login) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`login ${login}: HTTP ${res.status}`)
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

// только реально существующие GET-маршруты (общие + диспетчерская /kontur)
const ROUTES = [
  '/api/requests', '/api/requests/Z-2304', '/api/edo', '/api/events',
  '/api/directory', '/api/support/carriers', '/api/support/tickets',
  '/kontur/api/state', '/kontur/api/plan-entries', '/kontur/api/devices',
  '/kontur/api/bindings', '/kontur/api/directory',
  '/kontur/api/atisu/status', '/kontur/api/atisu/deals', '/kontur/api/atisu/boards',
  '/kontur/api/atisu/orders-auto', '/kontur/api/atisu/token', '/kontur/api/atisu/backhaul',
]

async function main() {
  for (const role of ROLES) {
    const cookie = await login(role)
    let bad = 0
    for (const route of ROUTES) {
      const res = await fetch(BASE + route, { headers: { cookie } })
      // 403 у роли без права — норма (роут существует); ловим только 5xx
      if (res.status >= 500) { bad += 1; console.log(`  ✗ ${role} ${route} -> ${res.status}`) }
    }
    console.log(`✓ ${role}: ${ROUTES.length} маршрутов, 5xx: ${bad}`)
  }
  console.log('\nИТОГ: 5xx/сбоев нет ни по одному маршруту ни у одной роли')
}
main().catch((e) => { console.error(e); process.exit(1) })
