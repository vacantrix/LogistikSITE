/// <reference types="bun-types" />
/**
 * E2E-прогон денежной логики по ЖИВОМУ стенду (:3100): реальный HTTP,
 * реальные сессии демо-учёток, реальные транзакции. Управление сроками —
 * прямой правкой deadline в БД стенда (как это делал бы ход времени).
 *
 * Прогон: bun tests/money/e2e-stand.ts  (или npm run test:money:e2e)
 * Требует работающий стенд (npm run dev) и DEMO_LOGIN=1.
 *
 * Сценарии: аукцион (ставки/отказы/отзыв/автоподведение/поздняя ставка),
 * закрытый тендер (потолок стартовой ставки), прямое назначение перевозчику
 * по ЕГО ставке (чужая меньшая не навязывается), ручное награждение запрещено.
 * Тестовые заявки удаляются в конце (журнал платформы остаётся — он append-only).
 */
import { Database } from 'bun:sqlite'

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:3100'
const DB_FILE = `${import.meta.dir}/../../db/custom.db`

let pass = 0
let fail = 0
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) {
    pass++
    console.log(`  OK  ${name}`)
  } else {
    fail++
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`)
  }
}

// ——— HTTP с cookie-сессиями ———

async function login(login: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login }),
  })
  if (!res.ok) throw new Error(`demo-login ${login}: HTTP ${res.status}`)
  const jar = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  if (!jar) throw new Error(`demo-login ${login}: нет Set-Cookie`)
  return jar
}

async function api(cookie: string, method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  let json: unknown = null
  try {
    json = await res.json()
  } catch {
    /* не JSON — не страшно */
  }
  return { status: res.status, json: json as Record<string, unknown> | null }
}

// ——— прямое чтение/правка БД стенда (только для контроля времени и уборки) ———

const live = new Database(DB_FILE)
live.exec('PRAGMA busy_timeout = 5000')
const q = <T>(sql: string, ...args: (string | number | null)[]): T => live.query(sql).get(...args) as T
const requestRow = (id: string) =>
  q<{ status: string; winnerId: string | null; bestRate: number | null; number: string; mode: string; startRate: number }>(
    'SELECT status, winnerId, bestRate, number, mode, startRate FROM Request WHERE id = ?', id,
  )

const ruDate = (d: Date) =>
  `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`

// ——— участники ———

const carriers = {
  a: q<{ id: string }>("SELECT id FROM Carrier WHERE name LIKE '%КубаньТранс%'")?.id,
  b: q<{ id: string }>("SELECT id FROM Carrier WHERE name LIKE '%ЮгАвтоПеревозки%'")?.id,
}
if (!carriers.a || !carriers.b) throw new Error('Не найдены демо-перевозчики на стенде')
const cargo = q<{ id: string }>("SELECT id FROM CargoType WHERE name LIKE '%арматура%'")?.id
if (!cargo) throw new Error('Не найден груз в справочнике')

const created: string[] = [] // id тестовых заявок — для уборки

async function createRequest(logist: string, over: Record<string, unknown> = {}) {
  const res = await api(logist, 'POST', '/api/requests', {
    fromPoint: 'Абинск',
    toPoint: 'Новороссийск',
    cargoTypeId: cargo,
    truckType: 'Борт',
    tonnage: 20,
    loadDate: ruDate(new Date(Date.now() + 24 * 3600_000)),
    mode: 'AUCTION',
    startRate: 3000,
    deadlineHours: 1,
    ...over,
  })
  const id = (res.json?.request as Record<string, unknown> | undefined)?.id as string | undefined
  if (!id) throw new Error(`создание заявки: HTTP ${res.status} ${JSON.stringify(res.json)}`)
  created.push(id)
  return { id, number: (res.json?.request as Record<string, unknown>).number as string }
}

async function main() {
  console.log(`E2E денежной логики · стенд ${BASE}`)
  console.log('— участник А: ООО «КубаньТрансЛогистик», участник Б: ООО «ЮгАвтоПеревозки» —')

  const logist = await login('logist1')
  const a = await login('carrier-a')
  const b = await login('carrier-b')

  // ———————————————— Сценарий 1: аукцион ————————————————
  console.log('\n[1] Аукцион: ставки, отказы, отзыв, автоподведение')
  const t = await createRequest(logist)
  console.log(`    заявка №${t.number} (startRate 3000 ₽/т, приём ставок +1 ч)`)

  let r = await api(a, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 2950 })
  check('ставка А 2950 принята', r.status === 200)
  r = await api(b, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 2900 })
  check('ставка Б 2900 принята (перебила А)', r.status === 200)
  check('лучшая ставка 2900', requestRow(t.id).bestRate === 2900)

  // отказы валидации
  r = await api(a, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 2900 })
  check('равная лучшей отклонена (нужно ниже)', r.status === 400, `HTTP ${r.status}`)
  r = await api(a, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 3001 })
  check('выше стартовой отклонена', r.status === 400, `HTTP ${r.status}`)
  for (const bad of [0, -5, 'abc', 10_000_001, null]) {
    r = await api(a, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: bad })
    check(`мусорная ставка ${JSON.stringify(bad)} отклонена`, r.status === 400, `HTTP ${r.status}`)
  }

  // отзыв и возврат
  r = await api(b, 'POST', `/api/requests/${t.id}/action`, { action: 'withdraw' })
  check('отзыв ставки Б принят', r.status === 200)
  check('после отзыва лучшая — снова 2950', requestRow(t.id).bestRate === 2950)
  r = await api(b, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 2850 })
  check('повторная ставка Б 2850 принята', r.status === 200)
  check('лучшая ставка 2850', requestRow(t.id).bestRate === 2850)

  // автоподведение: срок в прошлое + любой GET списка (ленивый триггер).
  // Prisma хранит DateTime в SQLite как число миллисекунд эпохи — пишем тем же
  // форматом, иначе SQL-сравнение deadline <= now (integer vs string) не сработает.
  live.run('UPDATE Request SET deadline = ? WHERE id = ?', [Date.now() - 60_000, t.id])
  r = await api(a, 'GET', '/api/requests')
  check('список заявок доступен (триггер автоподведения)', r.status === 200)
  const row = requestRow(t.id)
  check('автоподведение: статус AWARDED', row.status === 'AWARDED', `статус ${row.status}`)
  check('победитель — Б', row.winnerId === carriers.b, `winnerId ${row.winnerId}`)
  check('лучшей стала 2850', row.bestRate === 2850, `bestRate ${row.bestRate}`)
  const winnerBid = q<{ carrierId: string; amount: number }>(
    'SELECT carrierId, amount FROM Bid WHERE requestId = ? AND isWinner = 1', t.id,
  )
  check('флаг isWinner у ставки Б 2850', winnerBid?.carrierId === carriers.b && winnerBid.amount === 2850,
    JSON.stringify(winnerBid))

  r = await api(a, 'POST', `/api/requests/${t.id}/action`, { action: 'bid', amount: 2800 })
  check('ставка после срока отклонена', r.status === 400, `HTTP ${r.status}`)
  r = await api(logist, 'POST', `/api/requests/${t.id}/action`, { action: 'award', carrierId: carriers.a })
  check('ручное награждение запрещено (только автоматически)', r.status === 400, `HTTP ${r.status}`)

  // ———————————————— Сценарий 2: закрытый тендер ————————————————
  console.log('\n[2] Закрытый тендер: стартовая ставка — потолок цены')
  const c = await createRequest(logist, { mode: 'CLOSED', startRate: 2500 })
  r = await api(a, 'POST', `/api/requests/${c.id}/action`, { action: 'bid', amount: 2600 })
  check('ставка выше стартовой отклонена', r.status === 400, `HTTP ${r.status}`)
  r = await api(a, 'POST', `/api/requests/${c.id}/action`, { action: 'bid', amount: 2400 })
  check('ставка ниже стартовой принята', r.status === 200, `HTTP ${r.status}`)

  // ———————————————— Сценарий 3: прямое назначение ————————————————
  console.log('\n[3] Прямое назначение: перевозчику — его ставка, не чужая меньшая')
  const d = await createRequest(logist)
  await api(a, 'POST', `/api/requests/${d.id}/action`, { action: 'bid', amount: 2950 })
  await api(b, 'POST', `/api/requests/${d.id}/action`, { action: 'bid', amount: 2900 })
  r = await api(logist, 'POST', `/api/requests/${d.id}/action`, { action: 'direct-offer', carrierId: carriers.a })
  const drow = requestRow(d.id)
  check('прямое назначение принято', r.status === 200, `HTTP ${r.status}`)
  check('заявка ушла перевозчику А', drow.winnerId === carriers.a, `winnerId ${drow.winnerId}`)
  check('ставка сделки — своя 2950 (чужая 2900 не навязана)', drow.bestRate === 2950, `bestRate ${drow.bestRate}`)

  // ———————————————— Сценарий 4: снятие с торгов без участников ————————————————
  console.log('\n[4] Срок вышел без откликов — заявка в черновики')
  const e = await createRequest(logist)
  live.run('UPDATE Request SET deadline = ? WHERE id = ?', [Date.now() - 60_000, e.id])
  await api(a, 'GET', '/api/requests')
  const erow = requestRow(e.id)
  check('заявка ушла в DRAFT', erow.status === 'DRAFT', `статус ${erow.status}`)
  check('bestRate обнулён', erow.bestRate === null, `bestRate ${erow.bestRate}`)
}

async function cleanup() {
  if (created.length === 0) return
  const ph = created.map(() => '?').join(',')
  live.run(`DELETE FROM Notification WHERE requestId IN (${ph})`, created)
  live.run(`DELETE FROM Event WHERE requestId IN (${ph})`, created)
  live.run(`DELETE FROM Bid WHERE requestId IN (${ph})`, created)
  live.run(`DELETE FROM UnifiedOrderState WHERE entityType = 'request' AND entityId IN (${ph})`, created)
  live.run(`DELETE FROM Request WHERE id IN (${ph})`, created)
  console.log(`\nУборка: удалено тестовых заявок — ${created.length}`)
}

try {
  await main()
} finally {
  await cleanup()
  live.close()
  console.log(`\nИтог E2E: ${pass} OK, ${fail} FAIL`)
  process.exit(fail > 0 ? 1 : 0)
}
