/// <reference types="bun-types" />
/**
 * Тесты денежной логики привлечённого транспорта: торги, ставки,
 * автоподведение итогов (закрытие пункта P1 аудита от 2026-12-02).
 *
 * Прогон:  bash tests/money/setup-db.sh && bun test tests/money/auction.test.ts
 * (или npm run test:money)
 *
 * Проверяется реальный серверный код src/lib/requests.ts на временной базе
 * tests/money/tmp/test.db (платформенная схема Prisma); боевая db/custom.db
 * не трогается. Рассылка в ws-шину отключена (WS_NOTIFY_URL → закрытый порт).
 */
import { beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { PrismaClient } from '@prisma/client'

// ВАЖНО: переменные окружения задаются ДО динамического импорта платформенного
// кода — Prisma читает DATABASE_URL при создании клиента (статические импорты
// bun поднимает раньше, поэтому платформенные модули импортируются ниже).
process.env.DATABASE_URL = `file:${import.meta.dir}/tmp/test.db`
process.env.AUTH_SECRET = 'тест-денежной-логики-секрет-подписи-0123456789'
process.env.WS_NOTIFY_URL = 'http://127.0.0.1:9/notify' // живая шина не нужна

type RequestsLib = typeof import('../../src/lib/requests')
let R: RequestsLib
let db: PrismaClient

const HOUR = 3600_000
/** «Сейчас» для всех тестов — фиксированная точка времени */
const NOW = new Date('2026-12-24T12:00:00')

beforeAll(async () => {
  R = await import('../../src/lib/requests')
  db = (await import('../../src/lib/db')).db
})

beforeEach(async () => {
  // чистим в порядке внешних ключей
  await db.notification.deleteMany()
  await db.event.deleteMany()
  await db.unifiedOrderState.deleteMany()
  await db.bid.deleteMany()
  await db.request.deleteMany()
  await db.carrier.deleteMany()
  await db.carrier.createMany({
    data: [
      { id: 'cA', name: 'Перевозчик А', inn: '111', contractNo: '—', contractDate: '—', access: true },
      { id: 'cB', name: 'Перевозчик Б', inn: '222', contractNo: '—', contractDate: '—', access: true },
      { id: 'cC', name: 'Заблокированный В', inn: '333', contractNo: '—', contractDate: '—', access: false },
    ],
  })
})

let seq = 0
/** Заявка на торгах с истёкшим приёмом ставок (все поля переопределяемы) */
async function mkRequest(over: Record<string, unknown> = {}) {
  return db.request.create({
    data: {
      number: `T-${++seq}`,
      fromPoint: 'Абинск',
      toPoint: 'Новороссийск',
      cargo: 'Арматура',
      createdBy: 'тест',
      tonnage: 20,
      truckType: 'Борт',
      mode: 'AUCTION',
      startRate: 3000,
      loadDate: '25.12.2026',
      loadWindow: '08:00–12:00',
      deadline: new Date(NOW.getTime() - HOUR),
      status: 'PUBLISHED',
      ...over,
    } as Parameters<typeof db.request.create>[0]['data'],
  })
}

const mkBid = (requestId: string, carrierId: string, amount: number, over: Record<string, unknown> = {}) =>
  db.bid.create({ data: { requestId, carrierId, amount, ...over } as Parameters<typeof db.bid.create>[0]['data'] })

// ———————————————— чистые функции ————————————————

describe('money(): формат денежной строки', () => {
  test('округление дробных до целых ₽/т', () => {
    expect(R.money(3630)).toMatch(/3[\u00A0\u202F\s]?630/)
    expect(R.money(0.4)).toBe('0 ₽/т')
    expect(R.money(1234.5)).toMatch(/1[\u00A0\u202F\s]?235/)
    expect(R.money(2900)).toContain('₽/т')
  })
})

describe('parseRuDate(): разбор ДД.ММ.ГГГГ', () => {
  test('корректная дата', () => {
    const d = R.parseRuDate('26.12.2026')!
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 26])
  })
  test('пустая/мусорная — null', () => {
    expect(R.parseRuDate('')).toBeNull()
    expect(R.parseRuDate(null)).toBeNull()
    expect(R.parseRuDate('26.12.26')).toBeNull()
    expect(R.parseRuDate('26122026')).toBeNull()
    expect(R.parseRuDate('2026-12-26')).toBeNull()
  })
})

describe('minActiveBid(): минимум активных ставок', () => {
  test('отозванные ставки не учитываются', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 3000)
    await mkBid(r.id, 'cB', 2900)
    await mkBid(r.id, 'cA', 1000, { withdrawn: true }) // отозванная — не считается
    expect(await R.minActiveBid(db, r.id)).toBe(2900)
  })
  test('без активных ставок — null', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 500, { withdrawn: true })
    expect(await R.minActiveBid(db, r.id)).toBeNull()
  })
})

describe('lostNotice(): уведомление проигравшему', () => {
  test('своя ставка названа, победителя — нет (коммерческая тайна торгов)', () => {
    const n = R.lostNotice('Z-100', 3000, 2500, 'r1')
    expect(n.title).toContain('Z-100')
    expect(n.body).toMatch(/3[\u00A0\u202F\s]?000/)
    expect(n.body).not.toContain('Перевозчик')
    expect(n.requestId).toBe('r1')
  })
})

// ———————————————— автоподведение итогов ————————————————

describe('finalizeExpired(): автоподведение по сроку', () => {
  test('побеждает минимальная активная ставка', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 3000)
    await mkBid(r.id, 'cB', 2900)
    await R.finalizeExpired(NOW)

    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('AWARDED')
    expect(after?.winnerId).toBe('cB')
    expect(after?.bestRate).toBe(2900)

    const winner = await db.bid.findFirst({ where: { requestId: r.id, isWinner: true } })
    expect(winner?.carrierId).toBe('cB')
    expect(winner?.amount).toBe(2900)
    const losers = await db.bid.findMany({ where: { requestId: r.id, isWinner: false } })
    expect(losers.length).toBe(1)

    const events = await db.event.findMany({ where: { requestId: r.id } })
    expect(events.some((e) => e.type === 'AUCTION_FINISHED')).toBe(true)
    expect(events.some((e) => e.type === 'WINNER_AWARDED' && e.carrierId === 'cB')).toBe(true)
  })

  test('равные ставки: побеждает поставивший раньше', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 2900, { createdAt: new Date(NOW.getTime() - 10 * 60_000) })
    await mkBid(r.id, 'cB', 2900, { createdAt: NOW })
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.winnerId).toBe('cA')
  })

  test('отозванная минимальная ставка не выигрывает', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cB', 2000, { withdrawn: true })
    await mkBid(r.id, 'cA', 3000)
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('AWARDED')
    expect(after?.winnerId).toBe('cA')
    expect(after?.bestRate).toBe(3000)
  })

  test('торги без ставок уходят в черновики', async () => {
    const r = await mkRequest()
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('DRAFT')
    expect(after?.bestRate).toBeNull()
    const moved = await db.event.findMany({ where: { requestId: r.id, type: 'MOVED_TO_DRAFT' } })
    expect(moved.length).toBe(1)
  })

  test('все ставки отозваны — заявка в черновики', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 2000, { withdrawn: true })
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('DRAFT')
    expect(after?.winnerId).toBeNull()
  })

  test('единственный участник без доступа к площадке — награда не выдаётся, заявка в черновики', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cC', 2000) // access=false
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('DRAFT')
    expect(after?.winnerId).toBeNull()
  })

  test('дедлайн ещё не истёк — автоподведения нет', async () => {
    const r = await mkRequest({ deadline: new Date(NOW.getTime() + HOUR) })
    await mkBid(r.id, 'cA', 3000)
    await R.finalizeExpired(NOW)
    expect((await db.request.findUnique({ where: { id: r.id } }))?.status).toBe('PUBLISHED')
  })

  test('повторные прогоны не выдают награду дважды (идемпотентность)', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 3000)
    await R.finalizeExpired(NOW)
    await R.finalizeExpired(NOW)
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('AWARDED')
    const finished = await db.event.findMany({ where: { requestId: r.id, type: 'AUCTION_FINISHED' } })
    expect(finished.length).toBe(1)
  })

  test('дата погрузки прошла — заявка снята с торгов, ставки отозваны', async () => {
    const r = await mkRequest({ loadDate: '20.12.2026' }) // вчера относительно NOW
    await mkBid(r.id, 'cA', 3000)
    await R.finalizeExpired(NOW)
    const after = await db.request.findUnique({ where: { id: r.id } })
    expect(after?.status).toBe('DRAFT')
    expect(after?.bestRate).toBeNull()
    const bids = await db.bid.findMany({ where: { requestId: r.id } })
    expect(bids.length).toBe(1)
    expect(bids[0]?.withdrawn).toBe(true)
    expect(bids[0]?.isWinner).toBe(false)
  })
})

describe('losingBidders(): итоги проигравшим', () => {
  test('лучшая активная ставка каждого участника, кроме победителя', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 3000)
    await mkBid(r.id, 'cA', 2800, { withdrawn: true }) // отозванная не считается
    await mkBid(r.id, 'cB', 2500)
    const losers = await R.losingBidders(db, r.id, 'cB')
    expect(losers).toEqual([{ carrierId: 'cA', amount: 3000 }])
  })
  test('у победителя строки нет', async () => {
    const r = await mkRequest()
    await mkBid(r.id, 'cA', 3000)
    await mkBid(r.id, 'cB', 2500)
    const losers = await R.losingBidders(db, r.id, 'cA')
    expect(losers).toEqual([{ carrierId: 'cB', amount: 2500 }])
  })
})

describe('requestWhereFor(): кто что видит на площадке', () => {
  test('перевозчик — открытые, свои выигранные и свои ставки; черновики скрыты', async () => {
    const pub = await mkRequest() // PUBLISHED, чужая
    const mine = await mkRequest({ status: 'AWARDED', winnerId: 'cA', bestRate: 3000 })
    const myBid = await mkRequest({ deadline: new Date(NOW.getTime() + HOUR) })
    await mkBid(myBid.id, 'cA', 3000)
    const other = await mkRequest({ status: 'AWARDED', winnerId: 'cB', bestRate: 2900 })
    await mkRequest({ status: 'DRAFT', deadline: null }) // черновик — скрыт

    const viewer = { role: 'carrier', carrierId: 'cA' } as never
    const visible = await db.request.findMany({ where: R.requestWhereFor(viewer), select: { id: true } })
    const ids = visible.map((v) => v.id)
    expect(ids).toContain(pub.id) // открытая
    expect(ids).toContain(mine.id) // выигранная мной
    expect(ids).toContain(myBid.id) // моя ставка
    expect(ids).not.toContain(other.id) // чужая выигранная — скрыта
    expect(ids.filter((x) => x === other.id).length).toBe(0)
  })
})
