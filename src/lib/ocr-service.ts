/**
 * Клиент OCR-сервиса (шлюз mini-services/ocr-service на порту 3020
 * или напрямую движок paddle-ocr на 3031 — контракт POST /ocr у них общий).
 *
 * Как устроено: фото и файлы загружаются на серверы АЭМЗ (БД платформы),
 * распознавание работает на серверах АЭМЗ — сейчас показательно на отдельном
 * GPU-ПК (временный стенд; при переносе на основной стенд меняется только адрес).
 * Если сервис не отвечает — документ остаётся «на проверке» и проверку
 * повторяют (облачного резерва нет, см. verify.ts).
 *
 * Пропуск документов управляется настройками нейросети (админ-раздел «Нейросеть»,
 * src/lib/nn.ts, таблица Setting):
 *   parallel   — «максимум фото в обработке»: сколько фото машина нейросети берёт одновременно
 *                (подбирается под VRAM). Общая очередь на ВСЕХ пользователей: несколько
 *                перевозчиков могут загружать одновременно — лишние фото честно ждут;
 *   timeoutSec — таймаут считается с момента отправки, а не с постановки в очередь,
 *                поэтому пачка документов не «отваливается» по таймауту на середине;
 *   cacheMin   — повторный тот же скан (хэш содержимого + вид документа) отдаётся из кэша
 *                мгновенно, без повторного прогона нейросети;
 *   maxSide    — перед отправкой фото сжимается (sharp): меньше трафика до нейросети
 *                и быстрее распознавание.
 *
 * Ожидаемые данные заявки сервису не передаются: он только читает фото.
 * Отключить интеграцию: OCR_SERVICE_URL='' (пустая строка).
 */
import type { DocType, OcrOutput } from '@/lib/verify'
import { nnSettings, scanKey, shrinkImage } from '@/lib/nn'
import { templateFor } from '@/lib/ocr-templates'
import { tracedFetch } from '@/lib/tech-outgoing'
import { ocrQueueAls } from '@/lib/ocr-jobs'

/** Виды документов, которые проверяет платформа */
const KNOWN_TYPES = new Set<DocType>(['PASSPORT_PHOTO', 'PASSPORT_REG', 'STS', 'REQUEST_DOC', 'POA'])

const BASE = process.env.OCR_SERVICE_URL ?? 'http://127.0.0.1:3020'
const TOKEN = process.env.OCR_SERVICE_TOKEN

export function ocrServiceEnabled(): boolean {
  return BASE !== ''
}

const headers = (): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(TOKEN ? { 'X-OCR-Token': TOKEN } : {}),
})

export interface OcrServiceStatus {
  running: boolean
  version?: string
  description?: string
  activeEngine?: string | null
  processed?: number
  uptimeSec?: number
  paddleConfigured?: boolean
  time?: string
}

/** Статус сервиса для UI (короткий таймаут — статус не должен тормозить интерфейс) */
export async function ocrServiceStatus(): Promise<OcrServiceStatus> {
  if (!ocrServiceEnabled()) return { running: false }
  try {
    const res = await tracedFetch('Платформа → OCR-сервис', `${BASE}/health`, {
      headers: headers(),
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    })
    if (!res.ok) return { running: false }
    const j = (await res.json()) as {
      version?: string
      description?: string
      activeEngine?: string | null
      processed?: number
      uptimeSec?: number
      engines?: { paddle?: { configured?: boolean } }
      time?: string
    }
    return {
      running: true,
      version: j.version,
      description: j.description,
      activeEngine: j.activeEngine ?? null,
      processed: j.processed ?? 0,
      uptimeSec: j.uptimeSec,
      paddleConfigured: Boolean(j.engines?.paddle?.configured),
      time: j.time,
    }
  } catch {
    return { running: false }
  }
}

/** Результат распознавания: прочитано; вид документа без шаблона (проверка вручную); сервис не ответил */
export type OcrServiceResult = { kind: 'ok'; ocr: OcrOutput } | { kind: 'unsupported' } | { kind: 'unavailable' }

// ---------------- общая очередь фото (максимум в обработке — настройка parallel) ----------------

/** Ожидание в очереди: резолв при освобождении слота + талон (для позиции пользователя) */
interface QueueWaiter {
  resolve: () => void
  /** талон задачи ocr-jobs — undefined вне фоновой задачи (админская проверка) */
  ticket?: string
}

interface QueueState {
  active: number
  waiters: QueueWaiter[]
  /** талоны, чьи фото сейчас обрабатываются нейросетью */
  activeTickets: Set<string>
}

// Состояние — на globalThis: как и реестр задач ocr-jobs, очередь должна быть одна
// на процесс независимо от того, как Next.js собрал маршруты (dev-бандлы).
const GQ = globalThis as unknown as { __aemzNnQueue?: QueueState }
const QUEUE: QueueState = GQ.__aemzNnQueue ?? (GQ.__aemzNnQueue = { active: 0, waiters: [], activeTickets: new Set() })

/** Талон текущей фоновой задачи (ALS): ocr-jobs обёртывает run() контекстом с талоном */
function currentTicket(): string | undefined {
  return ocrQueueAls.getStore()?.ticket
}

/**
 * Взять слот машины с учётом текущего parallel (перечитывается на каждый документ).
 * Очередь общая для всех: если перевозчики загрузили одновременно больше фото,
 * чем берёт узел нейросети, остальные ждут освобождения слота — FIFO, без приоритетов.
 * Возвращает талон, по которому GET /api/ocr-jobs узнаёт позицию фото в очереди.
 */
async function acquireSlot(): Promise<string | undefined> {
  const { parallel } = await nnSettings()
  const ticket = currentTicket()
  if (QUEUE.active < parallel) {
    QUEUE.active += 1
    if (ticket) QUEUE.activeTickets.add(ticket)
    return ticket
  }
  await new Promise<void>((resolve) => QUEUE.waiters.push({ resolve, ticket }))
  QUEUE.active += 1
  if (ticket) QUEUE.activeTickets.add(ticket)
  return ticket
}

function releaseSlot(ticket?: string): void {
  if (ticket) QUEUE.activeTickets.delete(ticket)
  QUEUE.active = Math.max(0, QUEUE.active - 1)
  const next = QUEUE.waiters.shift()
  if (next) {
    if (next.ticket) QUEUE.activeTickets.add(next.ticket)
    next.resolve()
  }
}

/** Статистика очереди для админ-раздела: в обработке / ждут */
export function nnQueueStats(): { active: number; waiting: number } {
  return { active: QUEUE.active, waiting: QUEUE.waiters.length }
}

/** Состояние фото пользователя в очереди: ждёт (позиция с 1) или уже обрабатывается.
 *  null — талон вне очереди (слот был свободен и уже отработал / не задача ocr-jobs). */
export function nnTicketState(ticket: string): { state: 'waiting' | 'active'; position: number } | null {
  const idx = QUEUE.waiters.findIndex((w) => w.ticket === ticket)
  if (idx >= 0) return { state: 'waiting', position: idx + 1 }
  if (QUEUE.activeTickets.has(ticket)) return { state: 'active', position: 0 }
  return null
}

// ---------------- кэш повторных сканов (настройка cacheMin) ----------------

const CACHE_MAX = 200
const resultCache = new Map<string, { at: number; res: OcrServiceResult }>()
let cacheHits = 0
let cacheSavedMs = 0

export function nnCacheStats(): { size: number; hits: number; savedMs: number } {
  return { size: resultCache.size, hits: cacheHits, savedMs: cacheSavedMs }
}

function cacheGet(key: string, ttlMs: number): OcrServiceResult | null {
  if (ttlMs <= 0) return null
  const hit = resultCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > ttlMs) {
    resultCache.delete(key)
    return null
  }
  // перечитываем в конец — простое LRU по порядку вставки
  resultCache.delete(key)
  resultCache.set(key, hit)
  cacheHits += 1
  return hit.res
}

function cachePut(key: string, res: OcrServiceResult, startedAt: number): void {
  if (res.kind !== 'ok') return
  if (resultCache.size >= CACHE_MAX) {
    const oldest = resultCache.keys().next().value
    if (oldest !== undefined) resultCache.delete(oldest)
  }
  resultCache.set(key, { at: Date.now(), res })
  cacheSavedMs += Math.max(0, Date.now() - startedAt)
}

/** Сбросить кэш сканов (админ-раздел «Нейросеть») */
export function clearNnCache(): void {
  resultCache.clear()
  cacheHits = 0
  cacheSavedMs = 0
}

// ---------------- распознавание одного документа ----------------

/**
 * Распознавание через локальный сервис (изображение или PDF — сервис читает первую страницу).
 * Одна сильная модель (Task 86), параметр mode прежних кнопок убран.
 * opts.freshCache — игнорировать кэш (кнопка «Проверить нейросеть» в админке).
 * opts.minQuality — порог платформы: фото ниже порога сервис не распознаёт (сразу REUPLOAD).
 */
export async function ocrServiceOcr(
  dataUri: string,
  type: DocType,
  intake: boolean,
  opts: { freshCache?: boolean; minQuality?: number } = {},
): Promise<OcrServiceResult> {
  if (!ocrServiceEnabled()) return { kind: 'unavailable' }

  const settings = await nnSettings()
  const key = scanKey(dataUri, type)
  if (!opts.freshCache) {
    const cached = cacheGet(key, settings.cacheMin * 60_000)
    if (cached) return cached
  }

  const slotTicket = await acquireSlot()
  const startedAt = Date.now()
  try {
    // сжатие перед отправкой в нейросеть (настройка maxSide): меньше пикселей и мегабайт — быстрее движок
    const payload = await shrinkImage(dataUri, settings.maxSide)
    // шаблон документа (конструктор администратора): какие поля движку искать; null — вид отключён
    const template = await templateFor(type).catch(() => null)
    if (!template) return { kind: 'unsupported' }
    const res = await tracedFetch('Платформа → OCR-сервис', `${BASE}/ocr`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({
        type,
        dataUri: payload,
        intake,
        // поля шаблона: имя + как искать (kind/подсказка) — движок ищет ровно их
        fields: template.fields.map((f) => ({ label: f.label, kind: f.kind, optional: f.optional, hint: f.hint ?? undefined })),
        // параметры движка из конструктора: пороги/поворот/язык/модели — применяются к этому запросу
        engine: {
          detConf: settings.detConf,
          recConf: settings.recConf,
          autoRotate: settings.autoRotate,
          lang: settings.lang,
          modelSet: settings.modelSet,
        },
        ...(opts.minQuality && opts.minQuality > 0 ? { minQuality: opts.minQuality } : {}),
      }),
      signal: AbortSignal.timeout(settings.timeoutSec * 1000),
    })
    if (res.status === 422) return { kind: 'unsupported' }
    if (!res.ok) return { kind: 'unavailable' }
    const j = (await res.json()) as {
      ok?: boolean
      ocr?: {
        engine?: string
        quality?: number
        fields?: Record<string, string>
        confidences?: Record<string, number>
        detectedType?: DocType | 'UNKNOWN'
        side?: string
        confirmations?: Record<string, string[]>
      }
    }
    const ocr = j.ocr
    if (!j.ok || !ocr || typeof ocr.quality !== 'number' || !ocr.engine) return { kind: 'unavailable' }
    const result: OcrServiceResult = {
      kind: 'ok',
      ocr: {
        engine: ocr.engine,
        quality: Math.round(ocr.quality),
        fields: ocr.fields ?? {},
        confidences: ocr.confidences ?? {},
        // распознаватель умеет больше видов (например, ВУ), чем запрашивает платформа —
        // незнакомый ей вид = «не удалось распознать документ»
        ...(ocr.detectedType
          ? { detectedType: KNOWN_TYPES.has(ocr.detectedType as DocType) ? ocr.detectedType : 'UNKNOWN' }
          : {}),
        ...(ocr.side === 'front' || ocr.side === 'back' ? { side: ocr.side } : {}),
        ...(ocr.confirmations ? { confirmations: ocr.confirmations } : {}),
      },
    }
    // пустой результат раннего выхода зависит от порога: в кэш его не кладём, иначе
    // после снижения minQuality старый ответ «ниже порога» перекрывал бы распознавание
    if (!(opts.minQuality && result.ocr.quality < opts.minQuality)) cachePut(key, result, startedAt)
    return result
  } catch {
    return { kind: 'unavailable' }
  } finally {
    releaseSlot(slotTicket)
  }
}
