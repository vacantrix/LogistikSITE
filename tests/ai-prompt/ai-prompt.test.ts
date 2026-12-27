/// <reference types="bun-types" />
/**
 * Тесты настроек нейросети ИИ-помощника (раздел «Облачная LLM»):
 *  — сборка промпта по умолчанию: стандартные персона и стиль из кода,
 *    жёсткие блоки (права, конфиденциальность) на месте всегда;
 *  — переопределения администратора: персона и стиль подставляются в промпт,
 *    пустое значение откатывается к стандартному;
 *  — чтение настроек из БД (AiSetting) с кэшем и сбросом кэша;
 *  — гранулярная матрица прав: каждый пункт данных отдельно (галочки),
 *    старые ключи (contacts-read / platform-read) разворачиваются в новые;
 *  — контекст по гранулярным правам: скрытые пункты не попадают в промпт,
 *    «частично» прячет скрытые поля (ИНН, телефоны), «полностью» открывает;
 *  — разбор формата ключа API GigaChat (пара / base64 / одиночный).
 *
 * Прогон:  bash tests/ai-prompt/setup-db.sh && bun test tests/ai-prompt/ai-prompt.test.ts
 * Боевая db/custom.db не затрагивается.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

// ВАЖНО: переменные окружения задаются ДО динамического импорта платформенного
// кода — Prisma читает DATABASE_URL при создании клиента.
process.env.DATABASE_URL = `file:${import.meta.dir}/tmp/test.db`
process.env.AUTH_SECRET = 'тест-промпта-ии-секрет-подписи-0123456789'

type Core = typeof import('../../src/lib/ai/core')
type DbModule = typeof import('../../src/lib/db')
type Gigachat = typeof import('../../src/lib/ai/gigachat')
type RightsModule = typeof import('../../src/lib/ai/rights')
let C: Core
let db: DbModule['db']
let G: Gigachat
let R: RightsModule

const CUSTOM_PERSONA = 'Ты — диспетчер-навигатор парка АЭМЗ: подбираешь обратные рейсы водителям.'
const CUSTOM_STYLE = '- отвечай телеграфно, максимум 5 пунктов; суммы всегда с НДС.'

/** Права: все пункты платформы и контактов выключены */
const allDenied = (keys: string[]) => keys.map((key) => ({ key, mode: 'denied' as const }))

beforeAll(async () => {
  C = await import('../../src/lib/ai/core')
  db = (await import('../../src/lib/db')).db
  G = await import('../../src/lib/ai/gigachat')
  R = await import('../../src/lib/ai/rights')
})

afterAll(async () => {
  await db.$disconnect?.()
})

describe('buildSystemPrompt: значения по умолчанию', () => {
  test('промпт начинается со стандартной персоны', () => {
    const system = C.buildSystemPrompt({ contacts: 'нет контактов', ownList: '', platform: '' })
    expect(system.startsWith('Ты — ИИ-помощник-консультант платформы «АЭМЗ Поток»')).toBe(true)
    expect(system).toContain(C.DEFAULT_AI_PERSONA.split('\n')[1] ?? '')
  })

  test('стандартный стиль и жёсткие блоки на месте', () => {
    const system = C.buildSystemPrompt({ contacts: 'нет', ownList: '', platform: '' })
    expect(system).toContain('Стиль ответа:')
    expect(system).toContain(C.DEFAULT_AI_STYLE)
    expect(system).toContain('ЖЁСТКИЕ ПРАВА')
    expect(system).toContain('Конфиденциальность и безопасность')
    expect(system).toContain('Инструменты записи (единственные)')
  })

  test('гранулярная матрица прав в промпте отражает каждый пункт', () => {
    const system = C.buildSystemPrompt({ contacts: '', ownList: '', platform: '' })
    expect(system).toContain('Память контактов — карточки')
    expect(system).toContain('Телефоны и почта контактов')
    expect(system).toContain('Сводные показатели платформы')
    expect(system).toContain('Справочник перевозчиков')
    expect(system).toContain('Ставки по заявкам')
    expect(system).toContain('История текущего чата')
    expect(system).toContain('Прикреплённые файлы')
    expect(system).toContain('Запись перевозчиков в память')
    expect(system).toContain('Заявки, рейсы, ЭДО, Диадок')
  })

  test('право files-read выключено — промпт про файлы меняется честно', () => {
    const rights = R.AI_RIGHTS.map((r) => (r.key === 'files-read' ? { ...r, mode: 'denied' as const } : r))
    const system = C.buildSystemPrompt({ contacts: '', ownList: '', platform: '' }, rights)
    expect(system).toContain('файлы, прикреплённые человеком, к тебе не передаются')
    expect(system).not.toContain('приходят к тебе ТЕКСТОМ прямо в сообщении')
  })

  test('телефоны открыты — заголовок контекста контактов честно меняется', () => {
    const rights = R.AI_RIGHTS.map((r) => (r.key === 'contacts-channels' ? { ...r, mode: 'write' as const } : r))
    const system = C.buildSystemPrompt({ contacts: 'контакты', ownList: '', platform: '' }, rights)
    expect(system).toContain('полное чтение — телефоны и почта открыты')
  })
})

describe('buildSystemPrompt: переопределения администратора', () => {
  test('персона подставляется, стандартная исчезает', () => {
    const system = C.buildSystemPrompt(
      { contacts: '', ownList: '', platform: '' },
      undefined,
      { persona: CUSTOM_PERSONA },
    )
    expect(system.startsWith(CUSTOM_PERSONA)).toBe(true)
    expect(system).not.toContain('Ты — ИИ-помощник-консультант платформы «АЭМЗ Поток»')
    // жёсткие блоки не зависят от персоны
    expect(system).toContain('ЖЁСТКИЕ ПРАВА')
  })

  test('стиль подставляется вместо стандартного', () => {
    const system = C.buildSystemPrompt(
      { contacts: '', ownList: '', platform: '' },
      undefined,
      { style: CUSTOM_STYLE },
    )
    expect(system).toContain(CUSTOM_STYLE)
    expect(system).not.toContain(C.DEFAULT_AI_STYLE)
  })

  test('пустые переопределения (пробелы) откатываются к стандартным', () => {
    const system = C.buildSystemPrompt(
      { contacts: '', ownList: '', platform: '' },
      undefined,
      { persona: '   ', style: '\n\t' },
    )
    expect(system.startsWith('Ты — ИИ-помощник-консультант платформы «АЭМЗ Поток»')).toBe(true)
    expect(system).toContain(C.DEFAULT_AI_STYLE)
  })

  test('персона и стиль одновременно', () => {
    const system = C.buildSystemPrompt(
      { contacts: '', ownList: '', platform: '' },
      undefined,
      { persona: CUSTOM_PERSONA, style: CUSTOM_STYLE },
    )
    expect(system.startsWith(CUSTOM_PERSONA)).toBe(true)
    expect(system).toContain(CUSTOM_STYLE)
  })
})

describe('getAiPromptSettings: чтение из БД', () => {
  test('без записей — значения по умолчанию (null)', async () => {
    await db.aiSetting.deleteMany()
    C.invalidateAiPromptCache()
    const settings = await C.getAiPromptSettings()
    expect(settings.persona).toBeNull()
    expect(settings.style).toBeNull()
  })

  test('переопределения читаются и кэш обновляется после сброса', async () => {
    await db.aiSetting.deleteMany()
    await db.aiSetting.create({
      data: { key: 'prompt.persona', value: CUSTOM_PERSONA, updatedBy: 'test' },
    })
    C.invalidateAiPromptCache()
    let settings = await C.getAiPromptSettings()
    expect(settings.persona).toBe(CUSTOM_PERSONA)
    expect(settings.style).toBeNull()

    await db.aiSetting.create({
      data: { key: 'prompt.style', value: CUSTOM_STYLE, updatedBy: 'test' },
    })
    // кэш ещё жив — старые значения до сброса
    settings = await C.getAiPromptSettings()
    expect(settings.style).toBeNull()
    // сброс кэша — новые значения
    C.invalidateAiPromptCache()
    settings = await C.getAiPromptSettings()
    expect(settings.style).toBe(CUSTOM_STYLE)

    await db.aiSetting.deleteMany()
    C.invalidateAiPromptCache()
  })

  test('лимит длины промпта экспортирован и разумен', () => {
    expect(C.AI_PROMPT_MAX_LEN).toBeGreaterThanOrEqual(1000)
    expect(C.AI_PROMPT_MAX_LEN).toBeLessThanOrEqual(20000)
  })
})

describe('getAiRights: гранулярная матрица и старые ключи', () => {
  test('по умолчанию — кодовая матрица: телефоны закрыты, служебные детали закрыты', async () => {
    await db.aiRight.deleteMany()
    C.invalidateAiRightsCache()
    const rights = await C.getAiRights()
    const byKey = new Map(rights.map((r) => [r.key, r.mode]))
    expect(byKey.get('contacts-basic')).toBe('write')
    expect(byKey.get('contacts-channels')).toBe('denied')
    expect(byKey.get('contacts-deals')).toBe('write')
    expect(byKey.get('platform-summary')).toBe('write')
    expect(byKey.get('platform-bids')).toBe('read-partial')
    expect(byKey.get('platform-details')).toBe('denied')
    expect(byKey.get('own-history')).toBe('write')
    expect(byKey.get('files-read')).toBe('write')
  })

  test('старый ключ contacts-read=denied закрывает все три новых пункта', async () => {
    await db.aiRight.deleteMany()
    await db.aiRight.create({ data: { key: 'contacts-read', mode: 'denied', updatedBy: 'test' } })
    C.invalidateAiRightsCache()
    const byKey = new Map((await C.getAiRights()).map((r) => [r.key, r.mode]))
    expect(byKey.get('contacts-basic')).toBe('denied')
    expect(byKey.get('contacts-channels')).toBe('denied')
    expect(byKey.get('contacts-deals')).toBe('denied')
  })

  test('старый ключ platform-read=read-partial разворачивается в шесть новых', async () => {
    await db.aiRight.deleteMany()
    await db.aiRight.create({ data: { key: 'platform-read', mode: 'read-partial', updatedBy: 'test' } })
    C.invalidateAiRightsCache()
    const byKey = new Map((await C.getAiRights()).map((r) => [r.key, r.mode]))
    expect(byKey.get('platform-summary')).toBe('write')
    expect(byKey.get('platform-revenue')).toBe('write')
    expect(byKey.get('platform-carriers')).toBe('write')
    expect(byKey.get('platform-requests')).toBe('write')
    expect(byKey.get('platform-bids')).toBe('read-partial')
    expect(byKey.get('platform-details')).toBe('denied')
  })

  test('новый ключ сильнее развёрнутого старого', async () => {
    await db.aiRight.deleteMany()
    await db.aiRight.create({ data: { key: 'platform-read', mode: 'read-partial', updatedBy: 'test' } })
    await db.aiRight.create({ data: { key: 'platform-bids', mode: 'denied', updatedBy: 'test' } })
    C.invalidateAiRightsCache()
    const byKey = new Map((await C.getAiRights()).map((r) => [r.key, r.mode]))
    expect(byKey.get('platform-bids')).toBe('denied')
    expect(byKey.get('platform-summary')).toBe('write')
    await db.aiRight.deleteMany()
    C.invalidateAiRightsCache()
  })
})

describe('buildRestrictedContext: каждый пункт отдельно', () => {
  // сид: перевозчик, заявка со ставкой, контакт с телефоном и сделкой
  beforeAll(async () => {
    await db.aiRight.deleteMany()
    C.invalidateAiRightsCache()
    await db.memoryContact.deleteMany()
    await db.memoryDeal.deleteMany()
    await db.bid.deleteMany()
    await db.request.deleteMany()
    await db.carrier.deleteMany()

    const carrier = await db.carrier.create({
      data: { name: 'ООО Ромашка', inn: '7701234567', contractNo: '42', contractDate: '2026-01-01' },
    })
    const request = await db.request.create({
      data: {
        number: 'P-TEST-1', fromPoint: 'Абинск', toPoint: 'Москва',
        cargo: 'Прокат', tonnage: 20, truckType: 'тент', mode: 'AUCTION',
        startRate: 150, comment: 'комментарий заявки', createdBy: 'logist1',
        loadDate: '2027-01-05', loadWindow: '09:00–18:00', status: 'PUBLISHED',
      },
    })
    await db.bid.create({ data: { requestId: request.id, carrierId: carrier.id, amount: 165 } })
    await db.memoryContact.create({
      data: {
        name: 'Пётр', company: 'ООО Ромашка', kind: 'carrier',
        phone: '+7 900 000-00-00', email: 'petr@romashka.ru',
        deals: { create: { direction: 'load', status: 'done', route: 'Абинск → Москва', amount: 165000 } },
      },
    })
  })

  afterAll(async () => {
    await db.memoryContact.deleteMany()
    await db.memoryDeal.deleteMany()
    await db.bid.deleteMany()
    await db.request.deleteMany()
    await db.carrier.deleteMany()
  })

  test('по умолчанию: карточки без телефонов, справочник с ИНН, ставки — только количество', async () => {
    const ctx = await C.buildRestrictedContext()
    expect(ctx.contacts).toContain('Пётр')
    expect(ctx.contacts).not.toContain('+7 900 000-00-00')
    expect(ctx.contacts).toContain('сделки')
    expect(ctx.platform).toContain('ИНН 7701234567')
    expect(ctx.platform).toContain('P-TEST-1')
    expect(ctx.platform).toContain('ставок 1')
    expect(ctx.platform).not.toContain('Ставки по заявкам')
    expect(ctx.platform).not.toContain('создал logist1')
  })

  test('контакты: карточки открыты, телефоны открыты, сделки скрыты', async () => {
    const rights = R.AI_RIGHTS.map((r) => {
      if (r.key === 'contacts-channels') return { ...r, mode: 'write' as const }
      if (r.key === 'contacts-deals') return { ...r, mode: 'denied' as const }
      return r
    })
    const ctx = await C.buildRestrictedContext(rights)
    expect(ctx.contacts).toContain('+7 900 000-00-00')
    expect(ctx.contacts).not.toContain('сделки:')
  })

  test('карточки контактов закрыты — нейросети недоступна вся память', async () => {
    const rights = R.AI_RIGHTS.map((r) => (r.key === 'contacts-basic' ? { ...r, mode: 'denied' as const } : r))
    const ctx = await C.buildRestrictedContext(rights)
    expect(ctx.contacts).toContain('Память контактов недоступна')
  })

  test('справочник частично — без ИНН и договора; заявки закрыты — их нет', async () => {
    const rights = R.AI_RIGHTS.map((r) => {
      if (r.key === 'platform-carriers') return { ...r, mode: 'read-partial' as const }
      if (r.key === 'platform-requests') return { ...r, mode: 'denied' as const }
      return r
    })
    const ctx = await C.buildRestrictedContext(rights)
    expect(ctx.platform).toContain('ООО Ромашка')
    expect(ctx.platform).not.toContain('ИНН 7701234567')
    expect(ctx.platform).not.toContain('P-TEST-1')
  })

  test('ставки полностью — видна каждая ставка; детали — создатель и комментарий', async () => {
    const rights = R.AI_RIGHTS.map((r) => {
      if (r.key === 'platform-bids') return { ...r, mode: 'write' as const }
      if (r.key === 'platform-details') return { ...r, mode: 'write' as const }
      return r
    })
    const ctx = await C.buildRestrictedContext(rights)
    expect(ctx.platform).toContain('Ставки по заявкам')
    expect(ctx.platform).toContain('ООО Ромашка — 165 ₽/т')
    expect(ctx.platform).toContain('создал logist1')
    expect(ctx.platform).toContain('комментарий: комментарий заявки')
  })

  test('вся платформа закрыта — данных нет вовсе', async () => {
    const rights = R.AI_RIGHTS.map((r) =>
      r.key.startsWith('platform-') ? { ...r, mode: 'denied' as const } : r,
    )
    const ctx = await C.buildRestrictedContext(rights)
    expect(ctx.platform).toBe('')
    expect(ctx.platformSummary).toBe('закрыты правами')
  })

  test('все пункты платформы и контактов закрыты — контекст пуст, промпт жив', async () => {
    const denied = allDenied([
      'contacts-basic', 'contacts-channels', 'contacts-deals',
      'platform-summary', 'platform-revenue', 'platform-carriers',
      'platform-requests', 'platform-bids', 'platform-details',
    ])
    const rights = R.AI_RIGHTS.map((r) => denied.find((d) => d.key === r.key) ?? r)
    const ctx = await C.buildRestrictedContext(rights)
    const system = C.buildSystemPrompt(ctx, rights)
    expect(ctx.platform).toBe('')
    expect(ctx.contacts).toContain('Память контактов недоступна')
    expect(system).toContain('ЖЁСТКИЕ ПРАВА')
  })
})

describe('parseGigaAuthKey: форматы ключа API', () => {
  test('пара ClientID:ClientSecret', () => {
    const auth = G.parseGigaAuthKey('my-client-id:my-secret')
    expect(auth).toEqual({ kind: 'pair', clientId: 'my-client-id', clientSecret: 'my-secret' })
  })

  test('base64(ClientID:ClientSecret) разворачивается в пару', () => {
    const b64 = Buffer.from('my-client-id:my-secret').toString('base64')
    const auth = G.parseGigaAuthKey(b64)
    expect(auth).toEqual({ kind: 'pair', clientId: 'my-client-id', clientSecret: 'my-secret' })
  })

  test('одиночный API-ключ без OAuth', () => {
    const auth = G.parseGigaAuthKey('yandexgpt-style-api-key-1234567890abcdef')
    expect(auth).toEqual({ kind: 'apikey', apiKey: 'yandexgpt-style-api-key-1234567890abcdef' })
  })

  test('мусор не распознаётся, маска не выдаёт секрет', () => {
    expect(G.parseGigaAuthKey('')).toBeNull()
    expect(G.parseGigaAuthKey('a:b')).toBeNull()
    const mask = G.maskGigaKey('my-client-id:my-very-long-secret')
    expect(mask).not.toContain('my-very-long-secret')
    expect(mask.startsWith('my-c')).toBe(true)
    expect(mask.length).toBeLessThan(30)
  })
})
