/// <reference types="bun-types" />
/**
 * Тесты настроек системного промпта ИИ-помощника (раздел «Облачная LLM»):
 *  — сборка промпта по умолчанию: стандартные персона и стиль из кода,
 *    жёсткие блоки (права, конфиденциальность) на месте всегда;
 *  — переопределения администратора: персона и стиль подставляются в промпт,
 *    пустое значение откатывается к стандартному;
 *  — чтение настроек из БД (AiSetting) с кэшем и сбросом кэша.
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
let C: Core
let db: DbModule['db']

const CUSTOM_PERSONA = 'Ты — диспетчер-навигатор парка АЭМЗ: подбираешь обратные рейсы водителям.'
const CUSTOM_STYLE = '- отвечай телеграфно, максимум 5 пунктов; суммы всегда с НДС.'

beforeAll(async () => {
  C = await import('../../src/lib/ai/core')
  db = (await import('../../src/lib/db')).db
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

  test('матрица прав в промпте отражает действующие права', () => {
    const system = C.buildSystemPrompt({ contacts: '', ownList: '', platform: '' })
    expect(system).toContain('Память контактов')
    expect(system).toContain('Запись перевозчиков в память')
    expect(system).toContain('Заявки, рейсы, ЭДО, Диадок')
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
