#!/usr/bin/env bun
/**
 * ПРОГОН 3 — единая система статусов платформы (ромбовая схема).
 *
 * ЧАСТЬ A (unit): все мапперы src/lib/unified-status.ts прогоняются по полному
 * перечню статусов трёх миров (очередь потока / площадка заявок / собственный
 * парк) — каждый статус обязан давать КОРРЕКТНУЮ позицию на ромбе.
 *
 * ЧАСТЬ B (live): стенд поднимается целиком — через шлюз :3000 входит
 * быстрым входом (admin), забирает живые данные всех слоёв ленты
 * «Статусы заказов» (/api/intake, /api/requests, /api/state, /api/atisu/deals)
 * и прогоняет КАЖДЫЙ живой заказ через ромб: позиция обязана быть валидной.
 *
 * Запуск: bun scripts/test-unified-status.mts
 */
import {
  UNIFIED_START, UNIFIED_OWN, UNIFIED_ATTRACTED, UNIFIED_END,
  unifiedPositionOfIntake, unifiedPositionOfRequest, unifiedPositionOfOwnOrder, unifiedPositionOfTrip,
  type UnifiedPosition,
} from '../src/lib/unified-status'
import { orderDisplayStatus, tripLinksByOrder } from '../src/lib/kontur/order-display'

const GW = process.env.STAND_URL ?? 'http://127.0.0.1:3000'

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) { pass++ } else { fail++; failures.push(`${name}${extra ? ` — ${extra}` : ''}`) }
}
function eq(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b) }

// ─────────────────────────────────────────────────────────────────────────────
// ЧАСТЬ A. UNIT — мапперы ромба по полному перечню статусов
// ─────────────────────────────────────────────────────────────────────────────
console.log('══ ЧАСТЬ A. Unit-прогон мапперов ромба ══')

// A0. структура схемы
check('A0 ветка own = 7 узлов', UNIFIED_OWN.length === 7, `факт ${UNIFIED_OWN.length}`)
check('A0 ветка attracted = 5 узлов', UNIFIED_ATTRACTED.length === 5, `факт ${UNIFIED_ATTRACTED.length}`)
check('A0 финал = 2 узла', UNIFIED_END.length === 2, `факт ${UNIFIED_END.length}`)
check('A0 старт = 1 узел', UNIFIED_START.key === 'intake')
const allNodes = [UNIFIED_START, ...UNIFIED_OWN, ...UNIFIED_ATTRACTED, ...UNIFIED_END]
check('A0 у всех узлов есть подпись/точка/подсказка',
  allNodes.every((n) => n.label && n.dot && n.tip))

// A1. очередь «АЭМЗ потока» (IntakeDTO.status)
check('A1 intake pending', eq(unifiedPositionOfIntake('pending'), { rail: 'pending', railStage: -1, endStage: -1 }))
check('A1 intake own', eq(unifiedPositionOfIntake('own'), { rail: 'own', railStage: -1, endStage: -1 }))
check('A1 intake attracted', eq(unifiedPositionOfIntake('attracted'), { rail: 'attracted', railStage: -1, endStage: -1 }))
check('A1 intake неизвестный → pending', unifiedPositionOfIntake('что-угодно').rail === 'pending')

// A2. площадка заявок (RequestStatus) — все 9 статусов
const REQ: Record<string, UnifiedPosition> = {
  DRAFT:       { rail: 'attracted', railStage: -1, endStage: -1, stuck: 'DRAFT' },
  PUBLISHED:   { rail: 'attracted', railStage: 0, endStage: -1 },
  AWARDED:     { rail: 'attracted', railStage: 1, endStage: -1 },
  DOCS_REVIEW: { rail: 'attracted', railStage: 2, endStage: -1 },
  AT_LOGIST:   { rail: 'attracted', railStage: 2, endStage: -1 },
  QUARANTINE:  { rail: 'attracted', railStage: 2, endStage: -1, stuck: 'QUARANTINE' },
  CONFIRMED:   { rail: 'attracted', railStage: 4, endStage: -1 },
  CLOSED:      { rail: 'attracted', railStage: 4, endStage: 0 },
  DELETED:     { rail: 'attracted', railStage: 4, endStage: 1 },
}
for (const [st, want] of Object.entries(REQ)) {
  const got = unifiedPositionOfRequest(st)
  check(`A2 ${st}`, eq(got, want), `получено ${JSON.stringify(got)}`)
}

// A3. собственный парк (OrderDisplayStatus × подтверждение водителя)
const OWN: [string, string | null | undefined, UnifiedPosition][] = [
  ['new', undefined, { rail: 'own', railStage: 0, endStage: -1 }],
  ['planned', undefined, { rail: 'own', railStage: 1, endStage: -1 }],
  ['planned', 'acknowledged', { rail: 'own', railStage: 2, endStage: -1 }],
  ['planned', 'pending', { rail: 'own', railStage: 1, endStage: -1 }],
  ['in_trip', undefined, { rail: 'own', railStage: 3, endStage: -1 }],
  ['trip_done', undefined, { rail: 'own', railStage: 4, endStage: -1 }],
  ['backhaul_search', undefined, { rail: 'own', railStage: 5, endStage: -1 }],
  ['backhaul_done', undefined, { rail: 'own', railStage: 6, endStage: -1 }],
  ['done', undefined, { rail: 'own', railStage: 6, endStage: 0 }],
]
for (const [display, ack, want] of OWN) {
  const got = unifiedPositionOfOwnOrder(display, ack)
  check(`A3 ${display}${ack ? ` + ${ack}` : ''}`, eq(got, want), `получено ${JSON.stringify(got)}`)
}

// A4. рейс по плечам (unifiedPositionOfTrip)
const mk = (status: string, legs: { type?: string; status: string }[] = [], ackStatus?: string, waitingReturn?: boolean) =>
  unifiedPositionOfTrip({ status, ackStatus: ackStatus ?? null, waitingReturn: waitingReturn ?? false, legs })
check('A4 рейс completed → финал Выполнено', eq(mk('completed'), { rail: 'own', railStage: 6, endStage: 0 }))
check('A4 рейс cancelled → финал Архив', eq(mk('cancelled'), { rail: 'own', railStage: 6, endStage: 1 }))
check('A4 обратное плечо закрыто, рейс жив', eq(
  mk('active', [{ type: 'main', status: 'completed' }, { type: 'return', status: 'completed' }]),
  { rail: 'own', railStage: 6, endStage: -1 }))
check('A4 машина в пути (en_route)', eq(
  mk('active', [{ type: 'main', status: 'en_route' }]),
  { rail: 'own', railStage: 3, endStage: -1 }))
check('A4 под погрузкой (at_loading)', eq(
  mk('active', [{ type: 'main', status: 'at_loading' }]),
  { rail: 'own', railStage: 3, endStage: -1 }))
check('A4 основное выгружено, ищем обратку', eq(
  mk('active', [{ type: 'main', status: 'unloaded' }, { type: 'return', status: 'planned' }]),
  { rail: 'own', railStage: 5, endStage: -1 }))
check('A4 основное выгружено, ждём возврата (waitingReturn)', eq(
  mk('active', [{ type: 'main', status: 'unloaded' }], 'acknowledged', true),
  { rail: 'own', railStage: 5, endStage: -1 }))
check('A4 основное выгружено, обратки нет', eq(
  mk('active', [{ type: 'main', status: 'unloaded' }]),
  { rail: 'own', railStage: 4, endStage: -1 }))
check('A4 до выезда, водитель подтвердил', eq(
  mk('active', [], 'acknowledged'),
  { rail: 'own', railStage: 2, endStage: -1 }))
check('A4 до выезда, подтверждения нет', eq(
  mk('active', [], 'pending'),
  { rail: 'own', railStage: 1, endStage: -1 }))

// A5. недопустимых позиций не бывает: любые входы дают rail из трёх значений
const sanity = [unifiedPositionOfRequest('CLOSED'), unifiedPositionOfOwnOrder('done'), unifiedPositionOfIntake('own')]
check('A5 все sanity-позиции на валидных рельсах',
  sanity.every((p) => ['own', 'attracted', 'pending'].includes(p.rail)))

console.log(`A: пройдено ${pass}, провалов ${fail}`)
if (failures.length) { console.log('Провалы:'); for (const f of failures) console.log('  ✗ ' + f) }

// ─────────────────────────────────────────────────────────────────────────────
// ЧАСТЬ B. LIVE — все живые заказы стенда через ромб
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n══ ЧАСТЬ B. Живые данные стенда (быстрый вход admin) ══')

const loginRes = await fetch(`${GW}/api/auth/demo-login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin' }),
})
if (!loginRes.ok) { console.error(`Быстрый вход не удался: HTTP ${loginRes.status}`); process.exit(1) }
const { token } = (await loginRes.json()) as { token: string }
const auth = { Authorization: `Bearer ${token}` }
console.log('быстрый вход: ок (admin)')

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(`${GW}${url}`, { headers: auth })
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`)
  return (await res.json()) as T
}

const [intakeBody, reqBody, stateBody] = await Promise.all([
  getJson<{ intake: Record<string, unknown>[] }>('/api/intake'),
  getJson<{ requests: Record<string, unknown>[] }>('/api/requests?includeDeleted=false'),
  getJson<Record<string, unknown>>('/kontur/api/state'),
])

// очередь «АЭМЗ потока»
let queueRows = 0
const intakeItems: Record<string, unknown>[] = intakeBody.intake ?? []
for (const it of intakeItems) {
  const st = String(it.status ?? 'pending')
  const pos = unifiedPositionOfIntake(st)
  const ok = ['pending', 'own', 'attracted'].includes(pos.rail) && pos.railStage === -1 && pos.endStage === -1
  check(`B очередь ${it.number} (${st})`, ok, JSON.stringify(pos))
  if (st === 'pending') queueRows++
}
console.log(`очередь потока: ${intakeItems.length} заявок (в ленте — ${queueRows} pending)`)

// площадка заявок (привлечённый транспорт)
const reqItems: Record<string, unknown>[] = reqBody.requests ?? []
const reqDist: Record<string, number> = {}
for (const r of reqItems) {
  const st = String(r.status)
  const pos = unifiedPositionOfRequest(st)
  const ok = pos.rail === 'attracted' && pos.railStage >= -1 && pos.railStage <= 4 && pos.endStage >= -1 && pos.endStage <= 1
  check(`B площадка ${r.number} (${st})`, ok, JSON.stringify(pos))
  const nodeName = pos.railStage < 0 ? 'Черновик' : UNIFIED_ATTRACTED[pos.railStage]?.label ?? '?'
  reqDist[`${nodeName}${pos.endStage === 0 ? ' → Выполнено' : pos.endStage === 1 ? ' → Архив' : ''}`] =
    (reqDist[`${nodeName}${pos.endStage === 0 ? ' → Выполнено' : pos.endStage === 1 ? ' → Архив' : ''}`] ?? 0) + 1
}
console.log(`площадка заявок: ${reqItems.length} шт. — распределение: ${JSON.stringify(reqDist)}`)

// собственный парк
const orders = (stateBody.orders ?? []) as Record<string, unknown>[]
const trips = (stateBody.trips ?? []) as Record<string, unknown>[]
const links = tripLinksByOrder(trips as never)
const ownDist: Record<string, number> = {}
for (const o of orders) {
  const link = links.get(String(o.id))
  const display = orderDisplayStatus(o as never, link)
  const pos = unifiedPositionOfOwnOrder(display, link?.trip ? String((link.trip as Record<string, unknown>).ackStatus ?? '') : undefined)
  const ok = pos.rail === 'own' && pos.railStage >= 0 && pos.railStage <= 6
  check(`B свой парк ${o.number} (${display})`, ok, JSON.stringify(pos))
  const nodeName = UNIFIED_OWN[pos.railStage]?.label ?? '?'
  ownDist[`${nodeName}${pos.endStage === 0 ? ' → Выполнено' : pos.endStage === 1 ? ' → Архив' : ''}`] =
    (ownDist[`${nodeName}${pos.endStage === 0 ? ' → Выполнено' : pos.endStage === 1 ? ' → Архив' : ''}`] ?? 0) + 1
}
console.log(`собственный парк: ${orders.length} заказов, ${trips.length} рейсов — распределение: ${JSON.stringify(ownDist)}`)

// биржа ATI.SU — слой ленты (не на ромбе: свои сделки грузовладельцев)
let atiActive = 0
try {
  const atiBody = await getJson<{ deals?: Record<string, unknown>[] }>('/kontur/api/atisu/deals')
  atiActive = (atiBody.deals ?? []).filter((d) => String(d.status) === 'active').length
  console.log(`биржа ATI.SU: ${(atiBody.deals ?? []).length} сделок, активных (в ленту) — ${atiActive}`)
} catch (e) {
  console.log(`биржа ATI.SU: слой недоступен (${e instanceof Error ? e.message : String(e)})`)
}

console.log(`\n══ ИТОГ ПРОГОНА 3: пройдено ${pass}, провалов ${fail} ══`)
if (failures.length) {
  console.log('Провалы:')
  for (const f of failures) console.log('  ✗ ' + f)
  process.exit(1)
}
console.log('ЕДИНАЯ СИСТЕМА СТАТУСОВ: все мапперы чисты, все живые заказы легли на ромб без ошибок.')
