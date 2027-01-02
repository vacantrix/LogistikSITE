#!/usr/bin/env bun
/**
 * ПРОГОН «ПРИВЛЕЧЁННЫЙ ТРАНСПОРТ» — единая система статусов v2 на живом стенде АЭМЗ ПОТОК (:3100).
 *
 * Полный контур ветки привлечённого транспорта через реальные API стенда:
 *   А. Приём и распределение: заявка из 1С (10) → распределена (20) → черновик заявки (15)
 *   Б. Тендер: публикация (40) → петля провала 40→15 ×3 круга, счётчик итераций, алерт с 3-го
 *   В. Петля «перевозчик не подписал договор» 41→15
 *   Г. Негативы машины состояний (срыв до 50, претензия на живом, петли не из своих кодов…)
 *   Д. Полный цикл: 42 (документы) → 90 (сверка) → 70 (в пути) → 95 (закрыт) + срыв из 95 запрещён
 *   Е. Срыв (96) с откатом: заявка 1С в очередь → повторное распределение = поколение 2 (parent_id)
 *   Ж. Отмена (97): класс причины решает судьбу заявки («потребность исчезла» — без возврата;
 *      «проблема исполнения» — возврат в очередь + новое поколение)
 *   З. Претензионный слой R1→R2→R3 (перепрыгивания запрещены, на живых запрещён)
 *   И. Лента /api/unified: коды, поколения, терминальные карточки 96/97
 *
 * Подготовительные шаги (setup), не относящиеся к предмету прогона:
 *   - дедлайн торгов переносится в прошлое, чтобы сработал штатный sweep устаревших торгов;
 *   - статус «У логиста» (90) выставляется напрямую: автопроверка документов — это OCR-пайплайн,
 *     который вне рамок прогона модели статусов.
 *
 * Запуск: DATABASE_URL=file:$(pwd)/db/custom.db bun scripts/run-attracted-progon.ts
 * Тестовые данные создаются и удаляются в конце; демо-заявки стенда не затрагиваются.
 */
import { PrismaClient } from '@prisma/client'

const GW = process.env.STAND_URL ?? 'http://127.0.0.1:3100'
const db = new PrismaClient()

let pass = 0
let fail = 0
const failures: string[] = []
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; failures.push(`${name}${extra ? ` — ${extra}` : ''}`); console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`) }
}

type Auth = Record<string, string>
async function login(login: string): Promise<Auth> {
  const res = await fetch(`${GW}/api/auth/demo-login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login }),
  })
  if (!res.ok) throw new Error(`быстрый вход ${login}: HTTP ${res.status}`)
  const { token } = (await res.json()) as { token: string }
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
}

async function api(method: string, path: string, body: unknown, auth: Auth) {
  let last: { status: number; ok: boolean; body: Record<string, unknown> | null }
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${GW}${path}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    last = { status: res.status, ok: res.ok, body: json }
    // транзиентная 500 (гонка журналов SQLite при параллельном прямом доступе из скрипта) — повторяем
    if (res.status !== 500 || attempt >= 3) break
    await new Promise((r2) => setTimeout(r2, 400))
  }
  return last
}

interface URow {
  entityId: string; code: number; label: string; generation: number
  tenderAttempts: number; draftReason: string | null; draftReasonLabel: string | null
  cancelReasonLabel: string | null; claimState: string | null; claimLabel: string | null
  tenderAlert: boolean; terminalCode: number | null; intakeNumber: string | null
}
async function feed(): Promise<{ rows: URow[]; terminalDisplay: Record<string, { number: string; route: string; cargo: string; head: string }> }> {
  const res = await fetch(`${GW}/api/unified`, { headers: admin })
  if (!res.ok) throw new Error(`GET /api/unified: HTTP ${res.status}`)
  return (await res.json()) as never
}
async function row(entityId: string): Promise<URow | undefined> {
  return (await feed()).rows.find((r) => r.entityId === entityId)
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

let admin!: Auth
let carrierAuth!: Auth
const createdRequests: string[] = []
const createdIntakes: string[] = []

async function newIntake(suffix: string) {
  const res = await api('POST', '/api/intake', {
    customer: 'Прогон статусов', cargo: 'проволока ГОСТ 6722', tonnage: 20,
    fromPoint: 'Абинск', toPoint: 'Краснодар', truckType: 'Тент', rate: 4800,
    loadDate: '22.12.2026', loadWindow: '08:00–12:00',
    comment: `Прогон единой системы статусов (${suffix})`,
  }, admin)
  const body = res.body as { intake: { id: string; number: string; status: string } } | null
  if (!res.ok || !body?.intake) throw new Error(`заявка из 1С: HTTP ${res.status} ${JSON.stringify(res.body)}`)
  createdIntakes.push(body.intake.id)
  return body.intake
}

async function distribute(intakeId: string, cargoTypeId: string) {
  const res = await api('POST', `/api/intake/${intakeId}`, { target: 'attracted', cargoTypeId }, admin)
  const body = res.body as { request: { id: string; number: string } } | null
  if (!res.ok || !body?.request) throw new Error(`распределение: HTTP ${res.status} ${JSON.stringify(res.body)}`)
  createdRequests.push(body.request.id)
  return body.request
}

async function publish(id: string, rate = 4800) {
  return api('POST', `/api/requests/${id}/action`, { action: 'publish', deadlineHours: 1, startRate: rate }, admin)
}

/** Петля провала тендера: [публикация, если ещё не опубликована,] дедлайн в прошлое, штатный sweep. */
async function failTender(id: string, republish = true): Promise<void> {
  if (republish) {
    const pub = await publish(id)
    if (!pub.ok) throw new Error(`publish: HTTP ${pub.status} ${JSON.stringify(pub.body)}`)
  }
  await db.request.update({ where: { id }, data: { deadline: new Date(Date.now() - 60_000) } })
  await new Promise((r2) => setTimeout(r2, 150)) // пауза: не гоняемся с журналом SQLite сервера
  const sweep = await api('GET', '/api/requests', undefined, admin) // GET списка подводит итоги устаревших торгов
  if (!sweep.ok) throw new Error(`sweep GET /api/requests: HTTP ${sweep.status}`)
}

async function main() {
  console.log(`ПРОГОН «ПРИВЛЕЧЁННЫЙ ТРАНСПОРТ» · единая система статусов v2 · ${new Date().toLocaleString('ru-RU')}`)
  console.log(`стенд: ${GW}\n`)
  admin = await login('admin')
  carrierAuth = await login('carrier-a')
  console.log('быстрый вход: admin (Громова Е.В.), carrier-a (КубаньТрансЛогистик) — ок')

  const cargoType = await db.cargoType.findFirst()
  const carrierUser = await db.user.findUnique({ where: { login: 'carrier-a' } })
  if (!cargoType || !carrierUser?.carrierId) throw new Error('нет справочников: груз / перевозчик carrier-a')
  const carrierId = carrierUser.carrierId

  const demoBefore = await db.request.findMany({
    where: { number: { in: ['Z-2302', 'Z-2303', 'Z-2304'] } },
    select: { number: true, status: true },
  })

  // ═══════════ А. ПРИЁМ И РАСПРЕДЕЛЕНИЕ (10 → 20 → 15) ═══════════
  console.log('\n── А. Заявка из 1С → очередь → распределение → черновик ──')
  const intake1 = await newIntake('А: приём')
  check('А1. заявка из 1С в очереди потока (позиция 10 НОВЫЙ): status=pending', intake1.status === 'pending', intake1.status)

  const dist = await api('POST', `/api/intake/${intake1.id}`, { target: 'attracted', cargoTypeId: cargoType.id }, admin)
  const distBody = dist.body as { intake: { status: string }; request: { id: string; number: string } } | null
  check('А2. распределение target=attracted → 200', dist.ok && !!distBody?.request?.id, `HTTP ${dist.status}`)
  const req1 = distBody!.request
  createdRequests.push(req1.id)
  check('А3. заявка потока распределена (позиция 20 РАСПРЕДЕЛЁН): status=attracted', distBody!.intake.status === 'attracted', distBody!.intake.status)
  const r1draft = await db.request.findUnique({ where: { id: req1.id }, select: { status: true } })
  check('А4. создан черновик заявки (позиция 15 ЧЕРНОВИК): status=DRAFT', r1draft?.status === 'DRAFT', r1draft?.status ?? '—')
  const rowA = await row(req1.id)
  check('А5. слой: код 15, поколение 1, счётчик тендера 0',
    rowA?.code === 15 && rowA?.generation === 1 && rowA?.tenderAttempts === 0,
    rowA ? `code=${rowA.code} gen=${rowA.generation} attempts=${rowA.tenderAttempts}` : 'строки слоя нет')

  // ═══════════ Б. ТЕНДЕР: ПЕТЛЯ ПРОВАЛА 40→15 ×3, ИТЕРАЦИИ, АЛЕРТ ═══════════
  console.log('\n── Б. Тендер: три круга «никто не взял» → черновик, счётчик, алерт ──')
  const pub1 = await publish(req1.id)
  check('Б1. публикация на площадку: PUBLISHED (позиция 40 НА ТЕНДЕРЕ)', pub1.ok && (pub1.body as { request?: { status: string } })?.request?.status === 'PUBLISHED', JSON.stringify(pub1.body).slice(0, 120))
  check('Б2. слой: код 40', (await row(req1.id))?.code === 40, `code=${(await row(req1.id))?.code}`)

  await failTender(req1.id, false) // Б1 уже опубликовал: только дедлайн в прошлое + sweep
  let r = await row(req1.id)
  check('Б3. круг 1: sweep уводит в черновик (петля 40→15), счётчик=1, метка «никто не взял»',
    r?.code === 15 && r?.tenderAttempts === 1 && r?.draftReason === 'tender_no_carrier' && !r.tenderAlert,
    r ? `code=${r.code} attempts=${r.tenderAttempts} draft=${r.draftReason} alert=${r.tenderAlert}` : '—')

  await failTender(req1.id)
  r = await row(req1.id)
  check('Б4. круг 2: счётчик=2, алерта ещё нет',
    r?.tenderAttempts === 2 && !r.tenderAlert, r ? `attempts=${r.tenderAttempts} alert=${r.tenderAlert}` : '—')

  await failTender(req1.id)
  r = await row(req1.id)
  check('Б5. круг 3: счётчик=3, алерт диспетчеру поднят (порог TENDER_ALERT_AT=3)',
    r?.tenderAttempts === 3 && r.tenderAlert === true, r ? `attempts=${r.tenderAttempts} alert=${r.tenderAlert}` : '—')
  const alertNote = await db.notification.findFirst({ where: { requestId: req1.id, type: 'TENDER_ITERATION_ALERT' } })
  check('Б6. уведомление диспетчеру создано (TENDER_ITERATION_ALERT)', !!alertNote, alertNote?.title ?? 'нет записи')

  // ═══════════ В. ПЕТЛЯ «ПЕРЕВОЗЧИК НЕ ПОДПИСАЛ ДОГОВОР» (41→15) ═══════════
  console.log('\n── В. Перевозчик выбран, но не подписал договор → черновик ──')
  const pub2 = await publish(req1.id)
  check('В1. повторная публикация после трёх кругов: PUBLISHED (40)', pub2.ok)
  const offer = await api('POST', `/api/requests/${req1.id}/action`, { action: 'direct-offer', carrierId }, admin)
  check('В2. прямое предложение перевозчику: AWARDED (позиция 41 ПЕРЕВОЗЧИК ВЫБРАН)',
    offer.ok && (offer.body as { request?: { status: string } })?.request?.status === 'AWARDED',
    `HTTP ${offer.status} ${JSON.stringify(offer.body).slice(0, 120)}`)
  check('В3. слой: код 41', (await row(req1.id))?.code === 41, `code=${(await row(req1.id))?.code}`)

  const back = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'carrier_back_draft' }, admin)
  check('В4. петля 41→15 «перевозчик не подписал договор»: 200', back.ok && back.body?.code === 15, JSON.stringify(back.body).slice(0, 120))
  const req1b = await db.request.findUnique({ where: { id: req1.id }, select: { status: true, winnerId: true } })
  check('В5. заявка снова черновик, победитель снят', req1b?.status === 'DRAFT' && req1b?.winnerId === null, JSON.stringify(req1b))
  r = await row(req1.id)
  check('В6. слой: код 15, метка «перевозчик не подписал договор»',
    r?.code === 15 && r?.draftReason === 'carrier_no_docs', r ? `code=${r.code} draft=${r.draftReason}` : '—')

  // ═══════════ Г. НЕГАТИВЫ МАШИНЫ СОСТОЯНИЙ ═══════════
  console.log('\n── Г. Негативы: запреты машины состояний ──')
  const pub3 = await publish(req1.id)
  check('Г-подготовка. заявка снова на торгах (40)', pub3.ok)
  const n1 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'tear_off', reason: 'no_show' }, admin)
  check('Г1. срыв до 50 запрещён (из 40): 4xx, причина человеку',
    !n1.ok && /Срыв невозможен|не назначен/i.test(String(n1.body?.error ?? '')), `HTTP ${n1.status}: ${String(n1.body?.error).slice(0, 90)}`)
  const n2 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'claim', claimTarget: 'R1' }, admin)
  check('Г2. претензия на живом статусе запрещена: 4xx «только на терминальных»',
    !n2.ok && /терминальн/i.test(String(n2.body?.error ?? '')), `HTTP ${n2.status}: ${String(n2.body?.error).slice(0, 90)}`)
  const n3 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'carrier_back_draft' }, admin)
  check('Г3. петля в черновик не из своих кодов (из 40): 4xx «разрешено с 41 и 42»',
    !n3.ok && /41|42/.test(String(n3.body?.error ?? '')), `HTTP ${n3.status}: ${String(n3.body?.error).slice(0, 90)}`)

  const offer2 = await api('POST', `/api/requests/${req1.id}/action`, { action: 'direct-offer', carrierId }, admin)
  check('Г-подготовка. прямое предложение: AWARDED (41)', offer2.ok)
  const n4 = await api('POST', `/api/requests/${req1.id}/action`, { action: 'confirm' }, admin)
  check('Г4. сверка из AWARDED запрещена платформой: 4xx «в статусе „У логиста“»',
    !n4.ok && /У логиста/i.test(String(n4.body?.error ?? '')), `HTTP ${n4.status}: ${String(n4.body?.error).slice(0, 90)}`)
  const n5 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'loop_crew' }, admin)
  check('Г5. петля подбора экипажа — только собственный транспорт: 4xx',
    !n5.ok && /собственн/i.test(String(n5.body?.error ?? '')), `HTTP ${n5.status}: ${String(n5.body?.error).slice(0, 90)}`)
  const n6 = await publish(req1.id)
  check('Г6. повторная публикация уже опубликованной заявки: 4xx платформы',
    !n6.ok, `HTTP ${n6.status}: ${String(n6.body?.error).slice(0, 90)}`)

  // ═══════════ Д. ПОЛНЫЙ ЦИКЛ ДО ЗАКРЫТИЯ (42 → 90 → 70 → 95) ═══════════
  console.log('\n── Д. Полный цикл: документы → сверка → в пути → закрыт ──')
  const DOC_TYPES = ['PASSPORT_PHOTO', 'PASSPORT_REG', 'STS', 'REQUEST_DOC', 'POA'] as const
  const up1 = await api('POST', `/api/requests/${req1.id}/documents`, { type: DOC_TYPES[0], fileName: 'passport.png', dataUri: PNG }, carrierAuth)
  check('Д1. перевозчик грузит первый документ: AWARDED→DOCS_REVIEW (позиция 42 ДОГОВОР ОФОРМЛЯЕТСЯ)',
    up1.status === 201 && (up1.body as { request?: { status: string } })?.request?.status === 'DOCS_REVIEW',
    `HTTP ${up1.status}`)
  check('Д2. слой: код 42', (await row(req1.id))?.code === 42, `code=${(await row(req1.id))?.code}`)
  for (const t of DOC_TYPES.slice(1)) {
    const res = await api('POST', `/api/requests/${req1.id}/documents`, { type: t, fileName: `${t.toLowerCase()}.png`, dataUri: PNG }, carrierAuth)
    if (res.status !== 201) throw new Error(`документ ${t}: HTTP ${res.status}`)
  }
  const docsCount = await db.document.count({ where: { requestId: req1.id } })
  check('Д3. полный комплект из 5 документов рейса загружен', docsCount === 5, `документов ${docsCount}`)

  // setup: автопроверка комплекта пройдена — заявка у логиста (OCR-пайплайн вне рамок прогона)
  await db.request.update({ where: { id: req1.id }, data: { status: 'AT_LOGIST' } })
  check('Д4. [setup] комплект прошёл автопроверку — заявка у логиста (90)', (await row(req1.id))?.code === 90, `code=${(await row(req1.id))?.code}`)

  const confirm = await api('POST', `/api/requests/${req1.id}/action`, { action: 'confirm' }, admin)
  check('Д5. сверка подтверждена: CONFIRMED — исполнитель в пути (позиция 70)',
    confirm.ok && (confirm.body as { request?: { status: string } })?.request?.status === 'CONFIRMED',
    `HTTP ${confirm.status}: ${JSON.stringify(confirm.body).slice(0, 100)}`)
  check('Д6. слой: код 70 (за 50 — точка невозврата пройдена)', (await row(req1.id))?.code === 70, `code=${(await row(req1.id))?.code}`)

  const close = await api('POST', `/api/requests/${req1.id}/action`, { action: 'close' }, admin)
  check('Д7. рейс закрыт: CLOSED (терминальная позиция 95 ЗАКРЫТ)',
    close.ok && (close.body as { request?: { status: string } })?.request?.status === 'CLOSED', `HTTP ${close.status}`)
  check('Д8. слой: код 95', (await row(req1.id))?.code === 95, `code=${(await row(req1.id))?.code}`)
  const n7 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req1.id, action: 'tear_off', reason: 'no_show' }, admin)
  check('Д9. срыв закрытого заказа запрещён: 4xx', !n7.ok, `HTTP ${n7.status}: ${String(n7.body?.error).slice(0, 90)}`)

  // ═══════════ Е. СРЫВ (96) С ОТКАТОМ И ПОКОЛЕНИЕМ 2 ═══════════
  console.log('\n── Е. Срыв после 50: откат, заявка 1С в очередь, поколение 2 ──')
  const intake2 = await newIntake('Е: срыв')
  check('Е1. вторая заявка из 1С в очереди (10)', intake2.status === 'pending')
  const req2 = await distribute(intake2.id, cargoType.id)
  await publish(req2.id)
  const offer3 = await api('POST', `/api/requests/${req2.id}/action`, { action: 'direct-offer', carrierId }, admin)
  check('Е2. поколение 1 заявки 2: 40 → 41 (прямое предложение)', offer3.ok, `HTTP ${offer3.status}`)
  await db.request.update({ where: { id: req2.id }, data: { status: 'AT_LOGIST' } }) // setup
  const confirm2 = await api('POST', `/api/requests/${req2.id}/action`, { action: 'confirm' }, admin)
  check('Е3. сверка подтверждена: 70 — исполнитель в пути', confirm2.ok && (await row(req2.id))?.code === 70, `code=${(await row(req2.id))?.code}`)

  const tear = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'tear_off', reason: 'no_show' }, admin)
  const tearBody = tear.body as { code?: number; requeued?: boolean; generationHint?: number } | null
  check('Е4. срыв из 70: код 96, заявка возвращена в очередь, подсказка поколения 2',
    tear.ok && tearBody?.code === 96 && tearBody?.requeued === true && tearBody?.generationHint === 2,
    JSON.stringify(tear.body).slice(0, 140))
  const req2db = await db.request.findUnique({ where: { id: req2.id }, select: { status: true, winnerId: true } })
  check('Е5. откат внутри заказа: заявка DELETED, победитель снят', req2db?.status === 'DELETED' && req2db?.winnerId === null, JSON.stringify(req2db))
  r = await row(req2.id)
  check('Е6. слой: код 96 (терминальный), причина «Не вышел на подачу»',
    r?.code === 96 && r?.terminalCode === 96 && r?.cancelReasonLabel === 'Не вышел на подачу',
    r ? `code=${r.code} terminal=${r.terminalCode} reason=${r.cancelReasonLabel}` : '—')
  const intake2db = await db.intakeRequest.findUnique({ where: { id: intake2.id }, select: { status: true } })
  check('Е7. заявка 1С снова в очереди распределения: pending', intake2db?.status === 'pending', intake2db?.status ?? '—')

  const req3 = await distribute(intake2.id, cargoType.id)
  const st3 = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType: 'request', entityId: req3.id } },
  })
  check('Е8. повторное распределение = ПОКОЛЕНИЕ 2: parent → сорванный заказ, счётчик тендера с нуля, метка «вернулся из сорванного»',
    st3?.generation === 2 && st3?.parentEntityId === req2.id && st3?.tenderAttempts === 0 && st3?.draftReason === 'requeued',
    st3 ? `gen=${st3.generation} parent=${st3.parentEntityId === req2.id ? 'тот же' : 'ЧУЖОЙ'} attempts=${st3.tenderAttempts} draft=${st3.draftReason}` : 'строки слоя нет')
  check('Е9. слой: поколение 2 в ленте', (await row(req3.id))?.generation === 2, `gen=${(await row(req3.id))?.generation}`)

  // ═══════════ Ж. ОТМЕНА (97): ДВА КЛАССА ПРИЧИН ═══════════
  console.log('\n── Ж. Отмена: класс причины решает судьбу заявки 1С ──')
  const cancel1 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req3.id, action: 'cancel', reason: 'client_cancelled' }, admin)
  const c1 = cancel1.body as { code?: number; requeued?: boolean } | null
  check('Ж1. отмена черновика «отменил заказчик»: код 97, БЕЗ возврата заявки',
    cancel1.ok && c1?.code === 97 && c1?.requeued === false, JSON.stringify(cancel1.body).slice(0, 140))
  const intake2c = await db.intakeRequest.findUnique({ where: { id: intake2.id }, select: { status: true } })
  check('Ж2. заявка 1С не в очереди (потребность исчезла): status=attracted', intake2c?.status === 'attracted', intake2c?.status ?? '—')
  r = await row(req3.id)
  check('Ж3. слой: код 97, причина «Отменил заказчик»',
    r?.code === 97 && r?.terminalCode === 97 && r?.cancelReasonLabel === 'Отменил заказчик',
    r ? `code=${r.code} reason=${r.cancelReasonLabel}` : '—')

  const intake3 = await newIntake('Ж: перенос')
  const req4 = await distribute(intake3.id, cargoType.id)
  const cancel2 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req4.id, action: 'cancel', reason: 'reschedule' }, admin)
  const c2 = cancel2.body as { code?: number; requeued?: boolean } | null
  check('Ж4. отмена «перенос срока рейса» (проблема исполнения): код 97, заявка ВОЗВРАЩЕНА',
    cancel2.ok && c2?.code === 97 && c2?.requeued === true, JSON.stringify(cancel2.body).slice(0, 140))
  const intake3c = await db.intakeRequest.findUnique({ where: { id: intake3.id }, select: { status: true } })
  check('Ж5. заявка 1С в очереди: pending', intake3c?.status === 'pending', intake3c?.status ?? '—')
  const req5 = await distribute(intake3.id, cargoType.id)
  const st5 = await db.unifiedOrderState.findUnique({
    where: { entityType_entityId: { entityType: 'request', entityId: req5.id } },
  })
  check('Ж6. новое поколение 2 заявки 3: parent → отменённый заказ, метка «вернулся»',
    st5?.generation === 2 && st5?.parentEntityId === req4.id && st5?.draftReason === 'requeued',
    st5 ? `gen=${st5.generation} parent=${st5.parentEntityId === req4.id ? 'тот же' : 'ЧУЖОЙ'} draft=${st5.draftReason}` : '—')

  // ═══════════ З. ПРЕТЕНЗИОННЫЙ СЛОЙ R1–R4 ═══════════
  console.log('\n── З. Претензионный слой (только на терминальных) ──')
  const cl1 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'claim', claimTarget: 'R1' }, admin)
  check('З1. на сорванном заказе претензия выставлена: R1',
    cl1.ok && cl1.body?.claimState === 'R1', JSON.stringify(cl1.body).slice(0, 100))
  const clSkip = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'claim', claimTarget: 'R3' }, admin)
  check('З2. перепрыгнуть R1→R3 нельзя: 4xx', !clSkip.ok, `HTTP ${clSkip.status}: ${String(clSkip.body?.error).slice(0, 90)}`)
  const cl2 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'claim', claimTarget: 'R2' }, admin)
  check('З3. претензия в работе: R2', cl2.ok && cl2.body?.claimState === 'R2', JSON.stringify(cl2.body).slice(0, 100))
  const cl3 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'claim', claimTarget: 'R3' }, admin)
  check('З4. претензия удовлетворена: R3 (терминальный шаг слоя)',
    cl3.ok && cl3.body?.claimState === 'R3', JSON.stringify(cl3.body).slice(0, 100))
  const cl4 = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req2.id, action: 'claim', claimTarget: 'R4' }, admin)
  check('З5. после R3 переходов нет: R4 отклонён', !cl4.ok, `HTTP ${cl4.status}`)
  r = await row(req2.id)
  check('З6. слой: claimState=R3, подпись «Претензия удовлетворена»',
    r?.claimState === 'R3' && r?.claimLabel === 'Претензия удовлетворена', r ? `${r.claimState} / ${r.claimLabel}` : '—')
  const clLive = await api('POST', '/api/unified/action', { entityType: 'request', entityId: req5.id, action: 'claim', claimTarget: 'R1' }, admin)
  check('З7. претензия на живом заказе (поколение 2, код 15) запрещена: 4xx', !clLive.ok, `HTTP ${clLive.status}`)

  // ═══════════ И. ЛЕНТА /api/unified ═══════════
  console.log('\n── И. Лента «Статусы заказов»: сводный слой ──')
  const f = await feed()
  const byId = new Map(f.rows.map((x) => [x.entityId, x]))
  check('И1. лента содержит все 5 заказов прогона с верными кодами (95, 96, 97, 97, 15)',
    byId.get(req1.id)?.code === 95 && byId.get(req2.id)?.code === 96
    && byId.get(req3.id)?.code === 97 && byId.get(req4.id)?.code === 97
    && byId.get(req5.id)?.code === 15,
    [req1, req2, req3, req4, req5].map((x) => byId.get(x.id)?.code ?? '—').join(', '))
  check('И2. терминальные карточки 96/97 в ленте: номер, маршрут, груз',
    !!f.terminalDisplay[req2.id] && !!f.terminalDisplay[req3.id] && !!f.terminalDisplay[req4.id]
    && f.terminalDisplay[req2.id]?.route === 'Абинск → Краснодар'
    && f.terminalDisplay[req2.id]?.cargo === cargoType.name,
    JSON.stringify(f.terminalDisplay[req2.id] ?? null).slice(0, 120))
  check('И3. поколения в ленте: сорванный 96 — 1, его наследник 97 — 2, вторая цепочка — 2',
    byId.get(req2.id)?.generation === 1 && byId.get(req3.id)?.generation === 2 && byId.get(req5.id)?.generation === 2,
    `gen: ${byId.get(req2.id)?.generation}/${byId.get(req3.id)?.generation}/${byId.get(req5.id)?.generation}`)
  check('И4. алерт итераций тендера уцелел в карточке закрытого заказа (3 круга истории)',
    byId.get(req1.id)?.tenderAttempts === 3 && byId.get(req1.id)?.tenderAlert === true,
    `attempts=${byId.get(req1.id)?.tenderAttempts} alert=${byId.get(req1.id)?.tenderAlert}`)
  const intakesLinked = (await row(req1.id))?.intakeNumber
  check('И5. заявка потока связана с заказом в ленте (номер заявки 1С)',
    typeof intakesLinked === 'string' && intakesLinked.length > 0, String(intakesLinked))

  // ═══════════ ОЧИСТКА ═══════════
  console.log('\n── Очистка стенда: тестовые данные удаляются ──')
  const { left, leftIntakes } = await cleanupTest()
  check('О1. тестовые заявки, заказы, слой, журнал и уведомления удалены', left === 0 && leftIntakes === 0, `осталось: ${left} заказов, ${leftIntakes} заявок`)

  const demoAfter = await db.request.findMany({
    where: { number: { in: ['Z-2302', 'Z-2303', 'Z-2304'] } },
    select: { number: true, status: true },
  })
  const same = demoBefore.length === demoAfter.length
    && demoBefore.every((b) => demoAfter.find((a) => a.number === b.number && a.status === b.status))
  check('О2. демо-заявки стенда не задеты (Z-2302/2303/2304 без изменений)', same,
    `${demoBefore.map((d) => `${d.number}:${d.status}`).join(' ')} → ${demoAfter.map((d) => `${d.number}:${d.status}`).join(' ')}`)

  console.log(`\n══ ИТОГ ПРОГОНА «ПРИВЛЕЧЁННЫЙ»: пройдено ${pass}, провалов ${fail} ══`)
  if (failures.length) {
    for (const x of failures) console.log(`  ✗ ${x}`)
    process.exitCode = 1
  }
}

/** Удаление всех тестовых сущностей прогона (создаются и убираются самим скриптом). */
async function cleanupTest(): Promise<{ left: number; leftIntakes: number }> {
  if (createdRequests.length) {
    await db.notification.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.event.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.bid.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.document.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.edoDocument.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.unifiedOrderState.deleteMany({ where: { entityType: 'request', entityId: { in: createdRequests } } })
    await db.platformLog.deleteMany({ where: { requestId: { in: createdRequests } } })
    await db.request.deleteMany({ where: { id: { in: createdRequests } } })
  }
  if (createdIntakes.length) await db.intakeRequest.deleteMany({ where: { id: { in: createdIntakes } } })
  const left = await db.request.count({ where: { id: { in: createdRequests } } })
  const leftIntakes = await db.intakeRequest.count({ where: { id: { in: createdIntakes } } })
  return { left, leftIntakes }
}

main()
  .catch(async (e) => {
    console.error('Прогон не отработал:', e)
    console.log('\n── Аварийная очистка тестовых данных ──')
    const c = await cleanupTest().catch(() => ({ left: -1, leftIntakes: -1 }))
    console.log(`очищено: осталось заказов ${c.left}, заявок ${c.leftIntakes}`)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
