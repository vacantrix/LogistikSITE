/**
 * Тестовый прогон стенда после наполнения БД: сверка «что в базе ↔ что отдаёт API»
 * от имени всех ролей. Каждая проверка — PASS/FAIL с числами, в конце итог.
 *
 * Запуск: node --env-file=.env scripts/db-smoke-check.mjs
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const BASE = process.env.FILL_BASE ?? 'http://localhost:3000'
const PASSWORD = process.env.SEED_PASSWORD
if (!PASSWORD) { console.error('Нет SEED_PASSWORD'); process.exit(1) }

async function login(login) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`login ${login}: HTTP ${res.status}`)
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}
async function api(cookie, path) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie } })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* текст */ }
  return { status: res.status, json, text }
}
const n = (v) => (typeof v === 'number' ? v : Array.isArray(v) ? v.length : Number(v ?? 0))
const one = async (table) => Number((await db.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${table}"`))[0]?.n ?? 0)

const [admin, logist1, carrierA] = await Promise.all(['admin', 'logist1', 'carrier-a'].map((l) => login(l)))
const results = []
const check = (ok, name, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`) }

// ——— 1. Обращения поддержки ———
{
  const [dbTickets, dbMsgs] = await Promise.all([one('Ticket'), one('TicketMessage')])
  const r = await api(logist1, '/api/support/tickets')
  const apiTickets = n(r.json?.tickets)
  check(r.status === 200 && apiTickets === dbTickets, 'Обращения: API == БД', `api=${apiTickets}, бд=${dbTickets}`)
  const first = r.json?.tickets?.[0]
  if (first?.id) {
    const d = await api(logist1, `/api/support/tickets/${first.id}`)
    const apiMsgs = n(d.json?.messages)
    const dbThis = await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM TicketMessage WHERE ticketId = ?', first.id)
    check(d.status === 200 && apiMsgs === Number(dbThis[0]?.n ?? 0), 'Сообщения обращения: API == БД', `api=${apiMsgs}, бд=${Number(dbThis[0]?.n ?? 0)}`)
  }
}

// ——— 2. Память контактов + сделки ———
{
  const dbContacts = await one('MemoryContact')
  const r = await api(logist1, '/api/contacts')
  const apiContacts = n(r.json?.contacts)
  check(r.status === 200 && apiContacts === dbContacts, 'Контакты: API == БД', `api=${apiContacts}, бд=${dbContacts}`)
  const withDeals = (r.json?.contacts ?? []).find((c) => Array.isArray(c.deals) && c.deals.length > 0)
  if (withDeals) {
    const dbDeals = Number((await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM MemoryDeal WHERE contactId = ?', withDeals.id))[0]?.n ?? 0)
    check(withDeals.deals.length === dbDeals, 'Сделки контакта: API == БД', `api=${withDeals.deals.length}, бд=${dbDeals}`)
  } else {
    check(false, 'Сделки контакта: ни у одного контакта нет сделок', '')
  }
}

// ——— 3. Архив ———
{
  const dbEntries = await one('ArchiveEntry')
  const r = await api(admin, '/api/archive?type=all&take=500')
  const apiEntries = n(r.json?.entries)
  check(r.status === 200 && apiEntries === dbEntries, 'Архив: записи API == БД', `api=${apiEntries}, бд=${dbEntries}`)
  const e = r.json?.entries?.[0]
  if (e) {
    check(e.accessCount === 1, 'Архив: администрации виден счётчик доступов', `accessCount=${e.accessCount}`)
    const lr = await api(logist1, '/api/archive?type=all&take=500')
    const mine = (lr.json?.entries ?? []).find((x) => x.id === e.id)
    check(!!mine && mine.myAccess !== null, 'Архив: выданный доступ виден его владельцу', `reason=${mine?.myAccess?.grantedByName ?? '—'}`)
  }
}

// ——— 4. ИИ: чат, избранное, сохранённое, список, журнал, права ———
{
  const dbMsgs = await one('AiChatMessage')
  const r = await api(admin, '/api/ai/messages')
  const apiMsgs = n(r.json?.messages)
  check(r.status === 200 && apiMsgs === dbMsgs, 'Чат ИИ: сообщения API == БД', `api=${apiMsgs}, бд=${dbMsgs}`)

  const dbFav = await one('AiFavorite')
  const rf = await api(logist1, '/api/ai/favorites')
  check(rf.status === 200 && n(rf.json?.favorites) === dbFav, 'Избранное ИИ: API == БД', `api=${n(rf.json?.favorites)}, бд=${dbFav}`)

  const dbSaved = await one('AiSavedMessage')
  const rs = await api(logist1, '/api/ai/saved-messages')
  check(rs.status === 200 && n(rs.json?.messages) === dbSaved, 'Сохранённые ответы ИИ: API == БД', `api=${n(rs.json?.messages)}, бд=${dbSaved}`)

  const dbList = await one('AiListItem')
  const rl = await api(logist1, '/api/ai/list')
  check(rl.status === 200 && n(rl.json?.items) === dbList, 'Список разборов ИИ: API == БД', `api=${n(rl.json?.items)}, бд=${dbList}`)

  const dbLog = await one('AiLog')
  const rg = await api(logist1, '/api/ai/logs')
  check(rg.status === 200 && n(rg.json?.logs) === dbLog, 'Журнал ИИ: API == БД', `api=${n(rg.json?.logs)}, бд=${dbLog}`)

  const rr = await api(admin, '/api/ai/rights')
  const ownLog = (rr.json?.rights ?? []).find((x) => x.key === 'own-log')
  check(rr.status === 200 && ownLog?.mode === 'write', 'Права ИИ: строка переопределения отдаётся', `own-log=${ownLog?.mode}`)
}

// ——— 5. Нейропроверки водителей ———
{
  const dbVer = await one('DriverVerification')
  const r = await api(logist1, '/api/drivers/verify')
  const drivers = r.json?.drivers ?? []
  const withCheck = drivers.filter((d) => d.lastCheck !== null && d.lastCheck !== undefined)
  check(r.status === 200 && withCheck.length > 0 && dbVer >= 2, 'Нейропроверки: история видна', `записей в БД=${dbVer}, водителей с проверкой=${withCheck.length}`)
}

// ——— 6. ЭДО: демо-ЭТрН ———
{
  const dbDocs = await one('EdoDocument')
  const r = await api(logist1, '/api/edo')
  const docs = (r.json?.packages ?? []).flatMap((p) => p.docs ?? [])
  const etrn = docs.filter((d) => d.kind === 'ETRN')
  check(r.status === 200 && dbDocs > 0 && etrn.length > 0, 'ЭДО: ЭТрН демо-рейса видна', `документов в БД=${dbDocs}, ETRN в API=${etrn.length}`)
}

// ——— 7. Диспетчерская: звонки, автоприём ATI, состояние ———
{
  const dbTasks = await one('DispatchCallTask')
  const r = await api(logist1, '/kontur/api/call')
  const apiTasks = n(r.json?.tasks)
  check(r.status === 200 && apiTasks === dbTasks, 'Задачи звонка: API == БД', `api=${apiTasks}, бд=${dbTasks}`)

  const s = await api(logist1, '/kontur/api/atisu/orders-auto')
  const st = s.json?.state
  check(s.status === 200 && !!st, 'Автоприём ATI: состояние отдаётся', `lastTrigger=${st?.lastTrigger}, totalImported=${st?.totalImported}`)

  const c = await api(logist1, '/kontur/api/state')
  check(c.status === 200, 'Диспетчерская: /api/state отвечает', `HTTP ${c.status}`)
}

// ——— 8. Фото справочника и файл обмена ———
{
  const driver = await db.driver.findFirst({ where: { carrierId: 'aemz-own-fleet' }, orderBy: { fullName: 'asc' } })
  const r = await api(logist1, `/api/directory/photos?kind=driver&id=${driver.id}`)
  const apiPhotos = n(r.json?.photos)
  check(r.status === 200 && apiPhotos >= 2, 'Фото справочника: отдаются', `api=${apiPhotos}`)

  const file = await db.requestFile.findFirst()
  if (file) {
    const req = await api(logist1, `/api/requests/${file.requestId}`)
    check(req.status === 200, 'Заявка с файлом обмена: отдаётся', `HTTP ${req.status}`)
  }
}

// ——— 9. Общая живучесть ———
{
  const home = await fetch(`${BASE}/`)
  check(home.status === 200, 'Главная страница', `HTTP ${home.status}`)
  const notif = await api(logist1, '/api/notifications')
  check(notif.status === 200, 'Уведомления', `HTTP ${notif.status}`)
}

const failed = results.filter((x) => !x).length
console.log(`\nИТОГ: ${results.length - failed}/${results.length} проверок пройдено${failed ? `, НЕ ПРОШЛО: ${failed}` : ' — различий нет'}`)
await db.$disconnect()
process.exit(failed ? 1 : 0)
