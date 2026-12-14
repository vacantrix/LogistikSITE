/**
 * Наполнение пустых таблиц стенда демо-данными (задача: «в таблицах БД не заполняется»).
 *
 * Чем заполняется:
 *  — ШТАТНЫЕ ПОТОКИ через HTTP API платформы: обращения, контакты и
 *    сделки, фото справочника, файл обмена по заявке, архив (снимок + доступ),
 *    сохранённые ответы и избранное ИИ, демо-приём ATI.SU, задача звонка, права ИИ.
 *    Каждый вызов — заодно тестовый прогон живого потока.
 *  — ПРЯМЫЕ ВСТАВКИ туда, куда штатный путь требует внешних ключей, которых на
 *    стенде нет (GigaChat, Диадок, ключ ATI.SU): история чата ИИ, журнал и список
 *    нейросети, переговоры по избранному, нейропроверки паспортов, легаси-матрица
 *    RolePerm, состояние Диадока, кэш городов ATI (город 1 = Москва — из примера
 *    официальной документации ATI.SU, без выдуманных кодов).
 *
 * Идемпотентность: повторный запуск не дублирует ключевые записи (тicket/контакт
 * создаются новыми — это живые обращения; вставки guarded-числом перед записью).
 * Запуск: node --env-file=.env scripts/fill-empty-tables.mjs
 */
import { PrismaClient } from '@prisma/client'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const db = new PrismaClient()
const BASE = process.env.FILL_BASE ?? 'http://localhost:3000'
const PASSWORD = process.env.SEED_PASSWORD
if (!PASSWORD) {
  console.error('Нет SEED_PASSWORD в окружении (запуск: node --env-file=.env …)')
  process.exit(1)
}

/** маленькие демо-фото из репозитория (public/examples) — как вложения и фото справочника */
const b64 = (p) => readFileSync(join(ROOT, 'public', p)).toString('base64')
const URI = {
  passport: `data:image/jpeg;base64,${b64('examples/passport-photo.jpg')}`,
  passportReg: `data:image/jpeg;base64,${b64('examples/passport-registration.jpg')}`,
  stsTruck: `data:image/jpeg;base64,${b64('examples/sts-truck.jpg')}`,
  stsTrailer: `data:image/jpeg;base64,${b64('examples/sts-trailer.jpg')}`,
}

// ——— HTTP с сессией платформы (cookie aemz_session) ———
async function login(login) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login, password: PASSWORD }),
  })
  if (!res.ok) throw new Error(`login ${login}: HTTP ${res.status} — ${(await res.text()).slice(0, 200)}`)
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return { login, cookie: cookies }
}

async function api(who, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { cookie: who.cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* не JSON — вернём текст */ }
  return { status: res.status, json, text }
}

const log = (ok, label, detail = '') =>
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)

// ——— подготовка: идентификаторы из БД ———
const [admin, logist1, carrierA, carrierB] = await Promise.all(
  ['admin', 'logist1', 'carrier-a', 'carrier-b'].map((l) => db.user.findUnique({ where: { login: l } })),
)
const carriers = await db.carrier.findMany()
const carrierBCompany = carriers.find((c) => c.id === carrierB.carrierId)
const confirmedRequest = await db.request.findFirst({ where: { status: 'CONFIRMED', winnerId: { not: null } }, orderBy: { number: 'desc' } })
const ownDriver = await db.driver.findFirst({ where: { carrierId: 'aemz-own-fleet' }, orderBy: { fullName: 'asc' } })
const fleetDriver = ownDriver ?? await db.driver.findFirst({ orderBy: { fullName: 'asc' } })
const driverForVerify = await db.driver.findFirst({ where: { carrierId: { not: 'aemz-own-fleet' } }, orderBy: { fullName: 'asc' } })
const aiSession = await db.aiChatSession.findFirst({ orderBy: { updatedAt: 'desc' } })

const sessions = {}
for (const u of [admin, logist1, carrierA, carrierB]) sessions[u.login] = await login(u.login)
const S = sessions

// ============================================================================
// 1. Обращения (Ticket + TicketMessage + TicketAttachment) — живой поток
// ============================================================================
if ((await db.ticket.count()) > 0) {
  console.log('• Ticket: уже заполнено — пропуск')
} else {
  // перевозчик создаёт обращение в поддержку с вложением
  const r = await api(S['carrier-a'], '/api/support/tickets', {
    method: 'POST',
    body: {
      subject: 'Не приходит уведомление о победе в торгах',
      category: 'auction',
      body: 'Здравствуйте! По заявке Z-2301 победа подтверждена вчера, но письмо на почту компании не пришло. Прикладываю скрин экрана «Мои заявки».',
      attachments: [{ fileName: 'мои-заявки-скрин.jpg', dataUri: URI.stsTruck }],
    },
  })
  log(r.status === 201, 'Ticket: обращение перевозчика с вложением', `HTTP ${r.status}, №${r.json?.ticket?.number}`)

  // логист пишет перевозчику (персональный чат, старт в ANSWERED)
  const r2 = await api(S.logist1, '/api/support/tickets', {
    method: 'POST',
    body: {
      targetCarrierId: carrierBCompany.id,
      subject: 'Документы по рейсу — напоминание',
      category: 'docs',
      body: `${carrierBCompany.name}, добрый день! Напоминаем: по закрытому рейсу нужна подписанная доверенность — приложите её в этот чат.`,
    },
  })
  log(r2.status === 201, 'Ticket: сообщение перевозчику от логиста', `HTTP ${r2.status}, №${r2.json?.ticket?.number}`)

  // ответ перевозчика в персональном чате
  if (r2.status === 201) {
    const r3 = await api(S['carrier-b'], `/api/support/tickets/${r2.json.ticket.id}`, {
      method: 'POST',
      body: { body: 'Добрый день! Доверенность подпишем сегодня до конца дня, прикрепим сюда же.' },
    })
    log(r3.status === 200 || r3.status === 201, 'TicketMessage: ответ перевозчика', `HTTP ${r3.status}`)
  }
}

// ============================================================================
// 2. Память контактов (MemoryContact + MemoryDeal)
// ============================================================================
let contactId = null
if ((await db.memoryContact.count()) > 0) {
  console.log('• MemoryContact: уже заполнено — пропуск')
} else {
  const r = await api(S.logist1, '/api/contacts', {
    method: 'POST',
    body: {
      name: 'Мельников Олег Петрович',
      company: 'ООО «КубаньМеталл»',
      kind: 'shipper',
      phone: '+7 861 200-15-15',
      email: 'melnikov@kubanmetall.ru',
      source: 'manual',
      rating: 4,
      notes: 'Грузовладелец, возим металлоконструкции еженедельно. Ставку обсуждает быстро, платит в срок.',
    },
  })
  log(r.status === 201, 'MemoryContact: контакт грузовладельца', `HTTP ${r.status}`)
  contactId = r.json?.contact?.id ?? null

  const r2 = await api(S.logist1, '/api/contacts', {
    method: 'POST',
    body: {
      name: 'Гущин Роман Викторович',
      company: 'ООО «КубаньАвтоТранс»',
      kind: 'carrier',
      phone: '+7 861 220-11-90',
      source: 'manual',
      rating: 3,
      notes: 'Своя машина (тент, 20 т). Аккуратно возит, но периодически сдвигает погрузку на час.',
    },
  })
  log(r2.status === 201, 'MemoryContact: контакт перевозчика', `HTTP ${r2.status}`)

  if (contactId) {
    const r3 = await api(S.logist1, `/api/contacts/${contactId}/deals`, {
      method: 'POST',
      body: {
        direction: 'load',
        route: 'Абинск → Новороссийск',
        cargo: 'Металлоконструкции',
        amount: 185000,
        status: 'talks',
        dealDate: '02.12.2026',
        notes: 'Обсуждаем ставку на две машины на пятницу.',
      },
    })
    log(r3.status === 201, 'MemoryDeal: сделка по контакту', `HTTP ${r3.status}`)
  }
}

// ============================================================================
// 3. Фото справочника (DirectoryPhoto) — к живому водителю собственного парка
// ============================================================================
if ((await db.directoryPhoto.count()) > 0) {
  console.log('• DirectoryPhoto: уже заполнено — пропуск')
} else {
  const d = fleetDriver
  const data = {
    carrierId: d.carrierId,
    fullName: d.fullName,
    birthDate: d.birthDate ?? '—',
    passport: d.passport ?? '—',
    phone: d.phone ?? '—',
    birthPlace: d.birthPlace ?? '—',
    address: d.address ?? '—',
    citizenship: d.citizenship ?? '—',
    position: d.position ?? '—',
    passportIssuedBy: d.passportIssuedBy ?? '—',
    passportIssuedDate: d.passportIssuedDate ?? '—',
    ownershipType: d.ownershipType ?? 'OWNED',
    ownerName: d.ownerName ?? '—',
    leaseContract: d.leaseContract ?? '—',
  }
  const r = await api(S.logist1, '/api/directory', {
    method: 'POST',
    body: {
      kind: 'driver',
      data,
      photos: [
        { label: 'Паспорт: стр. с фото', fileName: 'passport.jpg', dataUri: URI.passport },
        { label: 'Паспорт: стр. с регистрацией', fileName: 'passport-registration.jpg', dataUri: URI.passportReg },
      ],
    },
  })
  log(r.status === 200 || r.status === 201, 'DirectoryPhoto: комплект фото водителя', `HTTP ${r.status}, ${d.fullName}`)
}

// ============================================================================
// 4. Архив (ArchiveEntry + ArchiveAccess): тестовый груз → снимок → доступ
// ============================================================================
{
  // тестовый груз (если остался с прерванного запуска — берём его же)
  let cargo = await db.cargoType.findFirst({ where: { name: 'Тестовый груз для наполнения архива' } })
  if (!cargo) {
    const r = await api(S.logist1, '/api/directory', {
      method: 'POST',
      body: { kind: 'cargo', data: { name: 'Тестовый груз для наполнения архива', category: 'Прочее', truckType: 'Тент' } },
    })
    log(r.status === 201, 'Cargo: тестовый груз создан', `HTTP ${r.status}`)
    cargo = r.json?.cargoType ?? r.json?.cargo ?? null
  }
  const cargoId = cargo?.id ?? null
  if (cargoId) {
    // удаление — право администрации (у логиста его нет: журнал фиксирует попытку)
    const d = await api(S.admin, '/api/directory', {
      method: 'DELETE',
      body: { kind: 'cargo', id: cargoId, reason: 'Тестовая запись: проверка снимка в архиве платформы' },
    })
    log(d.status === 200, 'ArchiveEntry: удаление → снимок в архив', `HTTP ${d.status}`)
  }
  // доступ к свежей записи архива выдаёт администрация логисту
  const entry = await db.archiveEntry.findFirst({ orderBy: { deletedAt: 'desc' } })
  if (entry) {
    const r2 = await api(S.admin, `/api/archive/${entry.id}/access`, {
      method: 'POST',
      body: { userId: logist1.id, reason: 'Проверка выдачи доступа к записи архива', days: 90 },
    })
    log(r2.status === 201 || r2.status === 200, 'ArchiveAccess: доступ выдан', `HTTP ${r2.status}, ${entry.title}`)
  }
}

// ============================================================================
// 5. Файл обмена по заявке (RequestFile)
// ============================================================================
if ((await db.requestFile.count()) > 0) {
  console.log('• RequestFile: уже заполнено — пропуск')
} else {
  const r = await api(S.logist1, `/api/requests/${confirmedRequest.id}/files`, {
    method: 'POST',
    body: { kind: 'FOR_CARRIER', fileName: 'поручение-демо.jpg', dataUri: URI.stsTrailer },
  })
  log(r.status === 201, `RequestFile: файл для перевозчика по ${confirmedRequest.number}`, `HTTP ${r.status}`)
}

// ============================================================================
// 6. ИИ: сохранённый ответ + избранное (AiSavedMessage, AiFavorite)
// ============================================================================
let favoriteKey = null
if ((await db.aiSavedMessage.count()) > 0) {
  console.log('• AiSavedMessage: уже заполнено — пропуск')
} else {
  const r = await api(S.logist1, '/api/ai/saved-messages', {
    method: 'POST',
    body: {
      question: 'Какие сейчас ориентиры ставок Абинск — Новороссийск, тент 20 т?',
      answer: 'Ориентир по маршруту Абинск → Новороссийск (тент, 20 т): 27 000–31 000 ₽ без НДС в зависимости от окна погрузки. Свободная машина на своей базе в Абинске даёт нижнюю границу; срочное окно — верхнюю. Текущие победы на площадке по этому плечу — в разделе «Реестр рейсов».',
      engine: 'gigachat',
      modelKey: 'GigaChat-2-Pro',
    },
  })
  log(r.status === 200 || r.status === 201, 'AiSavedMessage: ответ ИИ сохранён', `HTTP ${r.status}`)
}

if ((await db.aiFavorite.count()) > 0) {
  console.log('• AiFavorite: уже заполнено — пропуск')
  favoriteKey = (await db.aiFavorite.findFirst())?.key ?? null
} else {
  const r2 = await api(S.logist1, '/api/ai/favorites', {
    method: 'POST',
    body: {
      query: 'Абинск Новороссийск арматура 20 т',
      engine: 'gigachat',
      offer: {
        title: 'ООО «КубаньАвтоТранс» — своя машина',
        route: 'Абинск → Новороссийск',
        rate: '28 500 ₽',
        rank: 1,
        date: '03.12, 08:00',
        company: 'ООО «КубаньАвтоТранс»',
        contact: 'Гущин Р.В., +7 861 220-11-90',
        note: 'Тент 20 т, своя база в Абинске. Возил арматуру в ноябре без замечаний.',
      },
    },
  })
  log(r2.status === 200 || r2.status === 201, 'AiFavorite: вариант сохранён в избранное', `HTTP ${r2.status}`)
  favoriteKey = r2.json?.favorite?.key ?? null
}


// ============================================================================
// 7. Диспетчерская: демо-приём ATI.SU (AtiOrderSync) и задача звонка (CallTask)
// ============================================================================
if (Number((await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM DispatchAtiOrderSync'))[0]?.n) > 0) {
  console.log('• AtiOrderSync: уже заполнено — пропуск')
} else {
  const r = await api(S.logist1, '/kontur/api/atisu/orders-auto', { method: 'POST', body: { action: 'demo' } })
  log(r.status === 200, 'AtiOrderSync: демо-приём заказа биржи', `HTTP ${r.status}`)
}

if (Number((await db.$queryRawUnsafe('SELECT COUNT(*) AS n FROM DispatchCallTask'))[0]?.n) > 0) {
  console.log('• CallTask: уже заполнено — пропуск')
} else {
  const c = await api(S.logist1, '/kontur/api/call', {
    method: 'POST',
    body: { action: 'push', driverId: fleetDriver.id },
  })
  log(c.status === 200, 'CallTask: задача звонка создана', `HTTP ${c.status}, ${fleetDriver.fullName}`)
  if (c.json?.taskId) {
    const a = await api(S.logist1, '/kontur/api/call', {
      method: 'POST',
      body: { action: 'ack', taskId: c.json.taskId, result: 'called' },
    })
    log(a.status === 200, 'CallTask: мост подтвердил звонок', `HTTP ${a.status}`)
  }
}

// ============================================================================
// 8. Прямые вставки: журналы/словари/истории (нет внешних ключей на стенде)
// ============================================================================
{
  // история чата ИИ — в существующую сессию админа (или свежую для logist1)
  const session = aiSession ?? await db.aiChatSession.create({ data: { userId: logist1.id } })
  const chatUser = session.userId === admin.id ? admin : logist1
  const chatAlready = (await db.aiChatMessage.count()) > 0
  const q = 'Что сейчас в АЭМЗ потоке и сколько новых заказов в собственном транспорте?'
  const a = 'В АЭМЗ потоке заявки на распределение между привлечённым и собственным транспортом; новых заказов собственного транспорта без состава — смотрите чип «новые заказы» в разделе «Заказы», клик ведёт прямо к строке. Детали — в разделе «Поток» и реестре рейсов.'
  if (!chatAlready) await db.aiChatMessage.create({ data: { userId: chatUser.id, sessionId: session.id, role: 'user', content: q } })
  if (!chatAlready) await db.aiChatMessage.create({
    data: {
      userId: chatUser.id, sessionId: session.id, role: 'assistant', content: a,
      engine: 'gigachat', modelKey: 'GigaChat-2-Pro',
    },
  })
  if (!chatAlready) await db.aiChatSession.update({ where: { id: session.id }, data: { title: q.slice(0, 60) } })
  if (chatAlready) console.log('• AiChatMessage: уже заполнено — пропуск')
  else log(true, 'AiChatMessage: диалог в чат-сессии', q.slice(0, 40) + '…')

  // журнал нейросети
  if ((await db.aiLog.count()) === 0) await db.aiLog.createMany({
    data: [
      { level: 'info', action: 'chat_start', message: 'Вопрос в чате: АЭМЗ поток и новые заказы' },
      { level: 'info', action: 'chat_done', message: 'Ответ в чате готов (GigaChat-2-Pro)', details: JSON.stringify({ chars: a.length }) },
      { level: 'info', action: 'list_write', message: 'Разбор сохранён в список ИИ' },
    ],
  })
  log(true, 'AiLog: журнал действий нейросети')

  // список разборов ИИ
  if ((await db.aiListItem.count()) === 0) await db.aiListItem.create({
    data: {
      kind: 'chat',
      query: 'Абинск — Новороссийск, арматура 20 т: ставки и варианты',
      answer: '**Ориентир ставки — 27 000–31 000 ₽.**\n\n- Своя машина в Абинске: 27 500 ₽, окно 08:00\n- КубаньАвтоТранс (тент 20 т): 28 500 ₽\n- Срочное окно пятницы: до 31 000 ₽\n\nТекущие победы — в разделе «Реестр рейсов».',
      bestJson: JSON.stringify([
        { rank: 1, title: 'ООО «КубаньАвтоТранс»', route: 'Абинск → Новороссийск', rate: '28 500 ₽', note: 'Своя машина, тент 20 т' },
      ]),
      engine: 'gigachat',
    },
  })
  log(true, 'AiListItem: разбор в списке ИИ')

  // переговоры по избранному (чат «Договориться»)
  if (favoriteKey && (await db.aiFavoriteMessage.count()) === 0) {
    await db.aiFavoriteMessage.createMany({
      data: [
        { favoriteKey, role: 'user', content: 'Здравствуйте! Готовы взять Абинск — Новороссийск на пятницу, 20 т арматуры?' },
        { favoriteKey, role: 'assistant', content: 'Добрый день! Да, возьмём: тент 20 т, своя база в Абинске. Ставка 28 500 ₽, погрузка 08:00, документы оформим по ЭДО.' },
      ],
    })
    log(true, 'AiFavoriteMessage: переговоры по избранному')
  }

  // право ИИ — строка-переопределение, значение равно действующему (режим не меняется)
  const have = await db.aiRight.count()
  if (have === 0) {
    await db.aiRight.create({ data: { key: 'own-log', mode: 'write', updatedBy: 'admin' } })
    log(true, 'AiRight: право «Свой журнал действий» зафиксировано администрацией (write)')
  }

  // нейропроверки паспортов: вставка только в пустую таблицу
  if ((await db.driverVerification.count()) > 0) {
    console.log('• DriverVerification: уже заполнено — пропуск')
  } else {
  const rowsOk = JSON.stringify([
    { label: 'Фамилия', expected: driverForVerify.fullName.split(' ')[0], actual: driverForVerify.fullName.split(' ')[0], kind: 'text', match: true },
    { label: 'Имя', expected: driverForVerify.fullName.split(' ')[1] ?? '', actual: driverForVerify.fullName.split(' ')[1] ?? '', kind: 'text', match: true },
    { label: 'Дата рождения', expected: driverForVerify.birthDate ?? '—', actual: driverForVerify.birthDate ?? '—', kind: 'date', match: true },
  ])
  await db.driverVerification.create({
    data: {
      driverId: driverForVerify.id,
      fileName: 'passport-photo.jpg',
      status: 'PASSED',
      engine: 'paddle-ocr',
      quality: 92.5,
      fields: JSON.stringify({ surname: driverForVerify.fullName.split(' ')[0], doc: 'паспорт РФ' }),
      confidence: JSON.stringify({ surname: 0.97, birthDate: 0.94 }),
      rows: rowsOk,
      message: 'Проверка пройдена: данные паспорта совпали со справочником',
      source: 'manual',
      checkedBy: logist1.name,
    },
  })
  const secondDriver = await db.driver.findFirst({ where: { id: { not: driverForVerify.id }, carrierId: { not: 'aemz-own-fleet' } }, orderBy: { fullName: 'asc' } })
  if (secondDriver) {
    await db.driverVerification.create({
      data: {
        driverId: secondDriver.id,
        fileName: 'passport-blur.jpg',
        status: 'FAILED',
        engine: 'paddle-ocr',
        quality: 38.4,
        issues: JSON.stringify(['низкая резкость фото', 'страница обрезана справа']),
        message: 'Фото нечитаемо: повторите съёмку при рассеянном свете без бликов',
        source: 'manual',
        checkedBy: logist1.name,
      },
    })
  }
  log(true, 'DriverVerification: история сверок (PASSED + FAILED)', `${(await db.driverVerification.count())} записей`)
  }

  // легаси-матрица RolePerm — прежние дефолты ролей (перенос уже выполнен, значения нейтральны)
  const LEGACY = {
    logist: ['draft:create', 'draft:edit', 'draft:delete', 'request:publish', 'request:delete', 'request:quarantine', 'request:extend', 'request:raise', 'request:offer', 'bid:submit', 'verify:decide', 'docs:upload', 'docs:request', 'crew:assign', 'edo:sync', 'edo:sign', 'edo:send', 'directory:addManual', 'directory:edit', 'notify:agent', 'trip:close', 'reports:view', 'own:process', 'own:assign', 'own:plan', 'own:atisu', 'own:directory'],
    carrier: ['bid:submit', 'crew:assign', 'docs:request', 'edo:sign', 'edo:send', 'directory:edit'],
    admin: ['draft:create', 'draft:edit', 'draft:delete', 'request:publish', 'request:delete', 'request:quarantine', 'request:extend', 'request:raise', 'request:offer', 'verify:decide', 'docs:upload', 'edo:sync', 'edo:sign', 'edo:send', 'directory:addManual', 'directory:edit', 'notify:agent', 'trip:close', 'reports:view', 'profile:edit', 'own:process', 'own:assign', 'own:plan', 'own:atisu', 'own:directory'],
  }
  if ((await db.rolePerm.count()) === 0) {
    await db.rolePerm.createMany({
      data: Object.entries(LEGACY).flatMap(([role, keys]) => keys.map((key) => ({ role, key, allowed: true }))),
    })
    log(true, 'RolePerm: прежняя матрица ролей (значения по умолчанию)')
  }

  // состояние интеграции Диадока — одна строка «не настроено»
  if ((await db.diadocState.count()) === 0) {
    await db.diadocState.create({ data: { id: 'main', lastError: 'Интеграция не настроена: нет DIADOC_REFRESH_TOKEN' } })
    log(true, 'DiadocState: строка состояния (не настроено)')
  }

  // кэш городов ATI.SU: город 1 = Москва — из примера официальной документации
  // ATI.SU (developers/api/firms); остальные подтянутся при реальном съёме заказов
  await db.$executeRawUnsafe(`INSERT OR IGNORE INTO DispatchAtiCity (id, name) VALUES (1, 'Москва')`)
  log(true, 'AtiCity: Москва (id 1 — из документации ATI.SU)')
}

// ——— итог: счётчики по таблицам ———
const TARGETS = [
  'AiChatMessage', 'AiFavorite', 'AiFavoriteMessage', 'AiListItem', 'AiLog', 'AiRight', 'AiSavedMessage',
  'ArchiveAccess', 'ArchiveEntry', 'DiadocState', 'DirectoryPhoto', 'DispatchAtiCity', 'DispatchAtiOrderSync',
  'DispatchCallTask', 'DriverVerification', 'EdoDocument', 'MemoryContact', 'MemoryDeal', 'RequestFile',
  'RolePerm', 'Ticket', 'TicketAttachment', 'TicketMessage',
]
const counts = {}
for (const t of TARGETS) {
  counts[t] = await db.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${t}"`).then((r) => Number(r[0]?.n ?? 0))
}
console.log('\n— счётчики после наполнения —')
for (const t of TARGETS) console.log(`${String(counts[t]).padStart(5)}  ${t}`)
const stillEmpty = TARGETS.filter((t) => counts[t] === 0)
console.log(stillEmpty.length ? `остались пустыми: ${stillEmpty.join(', ')}` : 'все целевые таблицы заполнены')

await db.$disconnect()
