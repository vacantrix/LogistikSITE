#!/usr/bin/env bun
/**
 * ПРОГОН 3b — E2E единой системы статусов на живом стенде.
 *
 * Полный жизненный цикл через шлюз :3000 быстрым входом (admin):
 *   «Добавить из 1С» (POST /api/intake)
 *   → очередь потока (pending — рельс pending ромба)
 *   → распределение в «Привлечённый» (POST /api/intake/{id} → черновик заявки)
 *   → публикация на площадку (publish → PUBLISHED, узел «Торги»)
 *   → прямое предложение перевозчику (direct-offer → AWARDED, узел «Перевозчик выбран»)
 *   → удаление тестовой заявки (delete → DELETED, уходит из ленты в архив)
 * На каждом шаге позиция ромба (unifiedPositionOf*) сверяется с ожидаемой.
 *
 * Запуск: DATABASE_URL=file:…/db/custom.db bun scripts/test-e2e-flow.mts
 */
import { PrismaClient } from '@prisma/client'
import { unifiedPositionOfIntake, unifiedPositionOfRequest } from '../src/lib/unified-status'

const GW = process.env.STAND_URL ?? 'http://127.0.0.1:3000'
const db = new PrismaClient()

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`) } else { fail++; failures.push(`${name}${extra ? ` — ${extra}` : ''}`); console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`) }
}

async function main() {
  // ——— быстрый вход ———
  const loginRes = await fetch(`${GW}/api/auth/demo-login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin' }),
  })
  if (!loginRes.ok) throw new Error(`быстрый вход: HTTP ${loginRes.status}`)
  const { token } = (await loginRes.json()) as { token: string }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  console.log('быстрый вход admin: ок')

  const cargoType = await db.cargoType.findFirst()
  const carrier = await db.carrier.findFirst({ where: { access: true } })
  if (!cargoType || !carrier) throw new Error('нет справочников: груз/перевозчик')

  // ——— 1. «Добавить из 1С»: заявка в очередь потока ———
  console.log('\n── Шаг 1. Заявка из 1С → очередь «АЭМЗ потока» ──')
  const createRes = await fetch(`${GW}/api/intake`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({
      customer: 'Прогон статусов', cargo: 'труба профильная 80×80×5 (тест)', tonnage: 20,
      fromPoint: 'Абинск', toPoint: 'Краснодар', truckType: 'Тент', rate: 4800,
      loadDate: '22.12.2026', loadWindow: '08:00–12:00', comment: 'Тестовый прогон единой системы статусов',
    }),
  })
  check('POST /api/intake → 200', createRes.ok, `HTTP ${createRes.status}`)
  const { intake } = (await createRes.json()) as { intake: { id: string; number: string; status: string } }
  console.log(`  заявка №${intake.number}, статус ${intake.status}`)
  check('статус заявки — pending', intake.status === 'pending')
  const posQ = unifiedPositionOfIntake(intake.status)
  check('ромб: очередь → рельс pending', posQ.rail === 'pending' && posQ.railStage === -1, JSON.stringify(posQ))

  // ——— 2. Распределение: очередь → черновик «Привлечённого» ———
  console.log('\n── Шаг 2. Распределение в «Привлечённый» → черновик заявки ──')
  const distRes = await fetch(`${GW}/api/intake/${intake.id}`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ target: 'attracted', cargoTypeId: cargoType.id }),
  })
  check('POST /api/intake/{id} target=attracted → 200', distRes.ok, `HTTP ${distRes.status}: ${distRes.ok ? '' : await distRes.text()}`)
  const dist = (await distRes.json()) as { intake: { status: string }; request?: { id: string; number: string } }
  check('заявка потока → attracted', dist.intake.status === 'attracted')
  check('создан черновик заявки', !!dist.request?.id, JSON.stringify(dist))
  const reqId = dist.request!.id
  check('ромб: черновик — рельс attracted, до ветки', eqPos(unifiedPositionOfRequest('DRAFT'), { rail: 'attracted', railStage: -1, endStage: -1, stuck: 'DRAFT' }))

  // ——— 3. Публикация: черновик → торги ———
  console.log('\n── Шаг 3. publish → площадка (узел «Торги») ──')
  const pubRes = await fetch(`${GW}/api/requests/${reqId}/action`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ action: 'publish', deadlineHours: 2, startRate: 4800 }),
  })
  check('publish → 200', pubRes.ok, `HTTP ${pubRes.status}: ${pubRes.ok ? '' : await pubRes.text()}`)
  const pub = (await pubRes.json()) as { request: { status: string; number: string } }
  check('статус PUBLISHED', pub.request.status === 'PUBLISHED', pub.request.status)
  const posT = unifiedPositionOfRequest(pub.request.status)
  check('ромб: «Торги» (узел 0)', posT.rail === 'attracted' && posT.railStage === 0, JSON.stringify(posT))

  // ——— 4. Прямое предложение: торги → перевозчик выбран ———
  console.log('\n── Шаг 4. direct-offer → узел «Перевозчик выбран» ──')
  const offRes = await fetch(`${GW}/api/requests/${reqId}/action`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ action: 'direct-offer', carrierId: carrier.id }),
  })
  check('direct-offer → 200', offRes.ok, `HTTP ${offRes.status}: ${offRes.ok ? '' : await offRes.text()}`)
  const off = (await offRes.json()) as { request: { status: string } }
  check('статус AWARDED', off.request.status === 'AWARDED', off.request.status)
  const posA = unifiedPositionOfRequest(off.request.status)
  check('ромб: «Перевозчик выбран» (узел 1)', posA.rail === 'attracted' && posA.railStage === 1, JSON.stringify(posA))

  // ——— 5. Негатив: confirm нельзя (не тот статус) — машина переходов держит ———
  console.log('\n── Шаг 5. Негативная проверка: confirm из AWARDED запрещён ──')
  const negRes = await fetch(`${GW}/api/requests/${reqId}/action`, {
    method: 'POST', headers: auth, body: JSON.stringify({ action: 'confirm' }),
  })
  check('confirm из AWARDED → 4xx', !negRes.ok, `HTTP ${negRes.status}`)
  const negBody = (await negRes.json().catch(() => null)) as { error?: string } | null
  console.log(`  сервер: «${negBody?.error ?? '—'}»`)

  // ——— 6. Очистка: удаление тестовой заявки (DELETED → архив) ———
  console.log('\n── Шаг 6. Очистка стенда: delete → DELETED (архив) ──')
  const delRes = await fetch(`${GW}/api/requests/${reqId}/action`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ action: 'delete', reason: 'Тестовый прогон статусов — очистка' }),
  })
  check('delete → 200', delRes.ok, `HTTP ${delRes.status}`)
  const del = (await delRes.json()) as { request: { status: string } }
  check('статус DELETED', del.request.status === 'DELETED', del.request.status)
  const posD = unifiedPositionOfRequest(del.request.status)
  check('ромб: финал «Архив»', posD.rail === 'attracted' && posD.endStage === 1, JSON.stringify(posD))

  // заявка удалена — лента её больше не показывает
  const listRes = await fetch(`${GW}/api/requests?includeDeleted=false`, { headers: auth })
  const list = (await listRes.json()) as { requests: { id: string }[] }
  check('из ленты (includeDeleted=false) заявка исчезла', !list.requests.some((r) => r.id === reqId))

  console.log(`\n══ ИТОГ E2E: пройдено ${pass}, провалов ${fail} ══`)
  if (failures.length) {
    for (const f of failures) console.log('  ✗ ' + f)
    process.exitCode = 1
  }
}

function eqPos(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

main().catch((e) => { console.error('E2E не отработал:', e); process.exit(1) }).finally(() => db.$disconnect())
