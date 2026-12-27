/// <reference types="bun-types" />
/**
 * Тесты поиска контрагентов РФ (ЮЛ/ИП) через DaData «Подсказки»:
 *  — контрольная сумма ИНН/ОГРН по алгоритму ФНС (до похода в DaData);
 *  — маппинг ответа DaData в карточку платформы (включая ИП без КПП и адрес по полям);
 *  — кэш 30 дней во временной базе: свежий не зовёт DaData, просроченный
 *    обновляется, при сбое DaData отдаётся кэш; локальный поиск и слияние.
 *
 * Прогон:  bash tests/parties/setup-db.sh && bun test tests/parties/parties.test.ts
 * (или npm run test:parties). Боевая db/custom.db не затрагивается.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { PrismaClient } from '@prisma/client'

// ВАЖНО: переменные окружения задаются ДО динамического импорта платформенного
// кода — Prisma читает DATABASE_URL при создании клиента. DaData в тестах
// подменяется моком fetch (реальный сервис не вызывается, квота не тратится).
process.env.DATABASE_URL = `file:${import.meta.dir}/tmp/test.db`
process.env.AUTH_SECRET = 'тест-контрагентов-секрет-подписи-0123456789'
process.env.DADATA_API_KEY = 'тестовый-ключ-dadata'

type InnLib = typeof import('../../src/lib/parties/inn')
type PartiesLib = typeof import('../../src/lib/parties/dadata-party')
let inn: InnLib
let P: PartiesLib
let db: PrismaClient
let dbModule: typeof import('../../src/lib/db')

// ——— мок DaData: ответ findById/suggest как JSON настоящего API ———

const DA_ULL = {
  value: 'ООО "РОМАШКА"',
  data: {
    inn: '2311000007',
    kpp: '231101001',
    ogrn: '1022301159430',
    type: 'LEGAL',
    name: { short_with_opf: 'ООО «Ромашка»', full_with_opf: 'Общество с ограниченной ответственностью «Ромашка»' },
    address: {
      unrestricted_value: '353320, Краснодарский край, г. Абинск, ул. Промышленная, д. 4',
      data: {
        postal_code: '353320',
        region_kladr_id: '2300000000000',
        city: 'Абинск',
        city_with_type: 'г. Абинск',
        street: 'Промышленная',
        street_with_type: 'ул. Промышленная',
        house: '4',
      },
    },
    state: { status: 'ACTIVE' },
  },
}

const DA_IP = {
  value: 'ИП ИВАНОВ ИВАН ИВАНОВИЧ',
  data: {
    inn: '500100732259',
    kpp: undefined, // у ИП КПП нет — карточка должна получить пустую строку
    ogrn: undefined,
    ogrnip: '304500116900125',
    type: 'INDIVIDUAL',
    name: { short_with_opf: 'ИП Иванов И.И.', full_with_opf: 'Индивидуальный предприниматель Иванов Иван Иванович' },
    address: {
      unrestricted_value: '140050, Московская обл., Люберецкий р-н, г. Люберцы',
      data: { postal_code: '140050', region_kladr_id: '5000000000000', settlement_with_type: 'г. Люберцы' },
    },
    state: { status: 'ACTIVE' },
  },
}

/** Ответ DaData: { suggestions: [...] } */
const dadataResponse = (suggestions: unknown[]): Response =>
  new Response(JSON.stringify({ suggestions }), { status: 200, headers: { 'Content-Type': 'application/json' } })

const DAY = 24 * 3600_000
/** «Сейчас» для проверок свежести — точка относительно реальных часов */
const nowMs = Date.now()

let fetchCalls: { url: string; body: string }[] = []
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null
const realFetch = globalThis.fetch

beforeAll(async () => {
  inn = await import('../../src/lib/parties/inn')
  P = await import('../../src/lib/parties/dadata-party')
  dbModule = await import('../../src/lib/db')
  db = dbModule.db
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url)
    if (u.includes('dadata.ru')) {
      fetchCalls.push({ url: u, body: String(init?.body ?? '') })
      if (!fetchImpl) throw new Error('мок DaData не настроен')
      return fetchImpl(u, init)
    }
    return realFetch(url, init)
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = realFetch
})

beforeEach(() => {
  fetchCalls = []
  fetchImpl = null
})

// ——— контрольная сумма ИНН (ФНС) ———

describe('ИНН: контрольная сумма', () => {
  test('действующие ИНН организаций проходят (10 цифр)', () => {
    expect(inn.isValidInn('7707083893')).toBe(true) // ПАО Сбербанк
    expect(inn.isValidInn('7710140679')).toBe(true)
    expect(inn.isValidInn('2311000007')).toBe(true)
  })
  test('действующий ИНН ИП проходит (12 цифр)', () => {
    expect(inn.isValidInn('500100732259')).toBe(true)
  })
  test('ошибка в одной цифре ломает контрольную сумму', () => {
    expect(inn.isValidInn('7707083894')).toBe(false)
    expect(inn.isValidInn('500100732250')).toBe(false)
    expect(inn.isValidInn('2311000000')).toBe(false) // красивые нули — не ИНН
  })
  test('длина не 10/12 и не-цифры не проходят', () => {
    expect(inn.isValidInn('770708389')).toBe(false)
    expect(inn.isValidInn('77070838933')).toBe(false)
    expect(inn.isValidInn('')).toBe(false)
    expect(inn.isValidInn('770708389a')).toBe(false)
  })
  test('пробелы вокруг реквизита не мешают', () => {
    expect(inn.isValidInn(' 7707083893 ')).toBe(true)
  })
})

// ——— ОГРН / ОГРНИП ———

describe('ОГРН: контрольная цифра', () => {
  test('13 цифр (юр. лицо) и 15 (ОГРНИП ИП) проходят', () => {
    expect(inn.isValidOgrn('1027700132195')).toBe(true)
    expect(inn.isValidOgrn('304500116900125')).toBe(true)
  })
  test('испорченная контрольная цифра не проходит', () => {
    expect(inn.isValidOgrn('1027700132196')).toBe(false)
    expect(inn.isValidOgrn('30450011690013')).toBe(false)
  })
  test('длина не 13/15 не проходит', () => {
    expect(inn.isValidOgrn('102770013219')).toBe(false)
    expect(inn.isValidOgrn('')).toBe(false)
  })
})

// ——— маппинг ответа DaData в карточку ———

describe('DaData → карточка платформы', () => {
  test('юр. лицо: реквизиты, наименования, адрес и статус по местам', () => {
    const card = P.toPartyCard(DA_ULL)
    expect(card.inn).toBe('2311000007')
    expect(card.kpp).toBe('231101001')
    expect(card.ogrn).toBe('1022301159430')
    expect(card.type).toBe('LEGAL')
    expect(card.shortName).toBe('ООО «Ромашка»')
    expect(card.fullName).toContain('Общество с ограниченной ответственностью')
    expect(card.address).toContain('г. Абинск')
    expect(card.status).toBe('ACTIVE')
    // адрес доставки разложен по полям титула ЭТрН: индекс, код региона, город, улица, дом
    expect(card.delivery).toEqual({ zip: '353320', region: '23', city: 'г. Абинск', street: 'ул. Промышленная', building: '4' })
  })

  test('ИП без КПП: КПП — пустая строка, ОГРН берётся из ogrnip', () => {
    const card = P.toPartyCard(DA_IP)
    expect(card.kpp).toBe('')
    expect(card.type).toBe('INDIVIDUAL')
    expect(card.ogrn).toBe('304500116900125')
    expect(card.delivery.zip).toBe('140050')
    expect(card.delivery.region).toBe('50')
    expect(card.delivery.city).toBe('г. Люберцы') // city нет — берётся settlement
  })

  test('незнакомый статус не попадает в карточку (пустая строка)', () => {
    const card = P.toPartyCard({ ...DA_ULL, data: { ...DA_ULL.data, state: { status: 'REORGANIZING' } } })
    expect(card.status).toBe('')
  })

  test('suggest отдаёт карточки только с ИНН', async () => {
    fetchImpl = async () => dadataResponse([DA_ULL, { value: 'мусор', data: {} }])
    const items = await P.suggestParties('ромашка', 10)
    expect(items).toHaveLength(1)
    expect(items[0].inn).toBe('2311000007')
    // текст короче 3 символов не зовёт DaData вообще
    fetchImpl = async () => { throw new Error('не должен вызываться') }
    expect(await P.suggestParties('ро')).toEqual([])
  })
})

// ——— кэш 30 дней во временной базе ———

describe('кэш контрагентов в базе', () => {
  test('upsert сохраняет карточку, свежий кэш не зовёт DaData', async () => {
    const card = P.toPartyCard(DA_ULL)
    const saved = await P.upsertParty(card)
    expect(saved.id).toBeTruthy()

    fetchImpl = async () => { throw new Error('мок DaData не должен вызываться') }
    const hit = await P.partyFromCache('2311000007')
    expect(hit?.fresh).toBe(true)
    expect(hit?.card.inn).toBe('2311000007')
    expect(hit?.card.cached).toBe(true)
    expect(fetchCalls).toHaveLength(0)
  })

  test('просроченный кэш обновляется из DaData и сохраняется', async () => {
    await P.upsertParty(P.toPartyCard(DA_ULL))
    // кэш состарили на 40 дней относительно текущих часов
    await db.party.update({ where: { inn_kpp: { inn: '2311000007', kpp: '231101001' } }, data: { fetchedAt: new Date(nowMs - 40 * DAY) } })

    fetchImpl = async () => dadataResponse([{ ...DA_ULL, data: { ...DA_ULL.data, address: { ...DA_ULL.data.address, unrestricted_value: '353320, г. Абинск, ул. Новая, д. 10' } } }])
    const hit = await P.partyFromCache('2311000007')
    expect(fetchCalls).toHaveLength(1)
    expect(hit?.fresh).toBe(false) // обновили из DaData, а не отдали из кэша
    expect(hit?.card.address).toContain('ул. Новая')
    // обновлённая карточка снова в кэше и свежая
    const again = await P.partyFromCache('2311000007')
    expect(again?.fresh).toBe(true)
    expect(again?.card.address).toContain('ул. Новая')
  })

  test('DaData недоступна, кэш есть — отдаём кэш; кэша нет — ошибка', async () => {
    await P.upsertParty(P.toPartyCard(DA_ULL))
    await db.party.update({ where: { inn_kpp: { inn: '2311000007', kpp: '231101001' } }, data: { fetchedAt: new Date(nowMs - 40 * DAY) } })

    fetchImpl = async () => { throw new Error('сеть недоступна') }
    const hit = await P.partyFromCache('2311000007')
    expect(hit?.card.inn).toBe('2311000007')
    expect(hit?.fresh).toBe(false)

    // организации в кэше нет и DaData молчит — наружу уходит ошибка сети
    await expect(P.partyFromCache('7710140679')).rejects.toThrow()
  })

  test('без ключа DaData сервис отвечает ошибкой конфигурации', async () => {
    const prev = process.env.DADATA_API_KEY
    process.env.DADATA_API_KEY = ''
    try {
      // модуль читает ключ при каждом вызове — дергаем напрямую
      await expect(P.findPartyById('7707083893')).rejects.toThrow(/DADATA_API_KEY/)
    } finally {
      process.env.DADATA_API_KEY = prev
    }
  })

  test('локальный поиск: подстрока в названии и ИНН с начала, без дублей ИНН+КПП', async () => {
    await db.party.deleteMany()
    await P.upsertParty(P.toPartyCard(DA_ULL))
    await P.upsertParty(P.toPartyCard(DA_IP))

    const byName = await P.searchCachedParties('Ромашка')
    expect(byName.map((c) => c.inn)).toContain('2311000007')
    const byInn = await P.searchCachedParties('2311')
    expect(byInn.map((c) => c.inn)).toContain('2311000007')
    expect(await P.searchCachedParties('ро')).toEqual([])

    const local = await P.searchCachedParties('Ромашка')
    const remote = [P.toPartyCard(DA_ULL), P.toPartyCard(DA_IP)]
    const merged = P.mergeParties(local, remote)
    // одна организация (тот же ИНН+КПП) не дублируется в списке
    expect(merged.filter((c) => c.inn === '2311000007')).toHaveLength(1)
  })
})
