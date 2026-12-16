// ЛОКАЛЬНАЯ КОПИЯ СЛОВАРЕЙ ATI.SU — реестр, синхронизация, состояние.
//
// Источник — официальный БЕСПЛАТНЫЙ раздел документации «Словари ATI.SU»:
// GET /gw/dictionaries/v1/{name} — единый формат [{dictionary_item_id,
// attributes:{…}}]. Реестр ниже — все 32 словаря из 6 групп документации
// (грузы, машины, автопарк, фирмы, документы фирмы, АТИ-Доки, претензии),
// названия — из заголовков официальных markdown-страниц раздела.
//
// Синхронизация: каждый словарь читается живым запросом (троттлинг ≤10 rps
// в клиенте) и ЗАМЕНЯЕТСЯ в таблице AtiDictionaryItem целиком — локальная
// копия всегда соответствует последней выдаче ATI. Фильтры биржи читают
// словари через free.ts → getGwDictionary: живой запрос → локальная копия
// (офлайн-фолбэк), поэтому платформа работает и без сети.
//
// Гео-словарь (города/регионы/страны, POST /gw/gis-dict/v1/*by-ids*) — отдельный
// API «Словари адресов»: города кэшируются в AtiCity (см. orders.ts/boards.ts),
// словарями не дублируются.
import { db } from '@/lib/kontur/db'
import { atiGet } from './client'

// ---------- реестр официальных словарей ----------

export type AtiDictionaryMeta = {
  /** slug — подставляется в GET /gw/dictionaries/v1/{name} */
  name: string
  /** русское название из документации ATI.SU */
  title: string
  /** группа раздела «Словари ATI.SU» */
  group: string
  /** платформа использует этот словарь прямо сейчас (фильтры биржи) */
  used: boolean
  note?: string
}

/** Все официальные словари ATI.SU (бесплатный раздел) — 6 групп, 32 словаря */
export const ATI_DICTIONARY_REGISTRY: AtiDictionaryMeta[] = [
  // ——— группа «Для работы с грузами» ———
  { name: 'cartypes', title: 'Типы кузова', group: 'Грузы', used: true, note: 'фильтры биржи: кузова грузов площадок (включая группы 20000/30000/50000)' },
  { name: 'load_type', title: 'Способы загрузки и разгрузки', group: 'Грузы', used: true, note: 'фильтры биржи: битовые коды способов погрузки/разгрузки' },
  { name: 'cargo_typ', title: 'Наименования грузов', group: 'Грузы', used: true, note: 'фильтры биржи: наименования грузов' },
  { name: 'pack_types', title: 'Типы упаковки', group: 'Грузы', used: true, note: 'фильтры биржи: упаковка грузов (палетты × количество)' },
  { name: 'money_type', title: 'Формы оплаты', group: 'Грузы', used: false },
  { name: 'periods', title: 'Периодичность загрузки', group: 'Грузы', used: false },
  { name: 'load_access_denied_reasons', title: 'Причины запрета операций с грузом', group: 'Грузы', used: false },
  // ——— группа «Для работы с машинами» (cartypes/load_type/money_type общие с «Грузами») ———
  { name: 'truck_access_denied_reasons', title: 'Причины отказа в доступе к машинам', group: 'Машины', used: false },
  // ——— группа «Для работы с автопарком» ———
  { name: 'truck_brands', title: 'Марки машин', group: 'Автопарк', used: false },
  { name: 'truck_models', title: 'Модели машин (по маркам)', group: 'Автопарк', used: false },
  { name: 'container_dimensions', title: 'Размеры контейнеров', group: 'Автопарк', used: false },
  { name: 'vehicle_ownership_types', title: 'Типы владения техникой', group: 'Автопарк', used: false },
  // ——— группа «Для работы с фирмами» ———
  { name: 'own_ships', title: 'Организационно-правовые формы (ОПФ)', group: 'Фирмы', used: false },
  { name: 'frm_types', title: 'Профили деятельности фирм', group: 'Фирмы', used: false },
  { name: 'taxation_types', title: 'Системы налогообложения', group: 'Фирмы', used: false },
  { name: 'user_rights', title: 'Права контакта', group: 'Фирмы', used: false },
  // ——— группа «Для работы с документами» ———
  { name: 'firm_documents_template', title: 'Типы документов фирмы', group: 'Документы фирмы', used: false },
  // ——— группа «Для работы с АТИ-Доками» ———
  { name: 'ati_docs_contract_types', title: 'Типы договоров', group: 'АТИ-Доки', used: false },
  { name: 'etrn_list_statuses', title: 'Статусы ЭТрН', group: 'АТИ-Доки', used: false },
  // ——— группа «Для работы с претензиями» ———
  { name: 'claim_types', title: 'Типы претензий', group: 'Претензии', used: false },
  { name: 'claim_for_types', title: 'Сторона, к которой выставлена претензия', group: 'Претензии', used: false },
  { name: 'claim_levels', title: 'Уровни претензии', group: 'Претензии', used: false },
  { name: 'claim_statuses', title: 'Статусы претензии', group: 'Претензии', used: false },
  { name: 'claim_moderator_statuses', title: 'Статусы модерации', group: 'Претензии', used: false },
  { name: 'claim_connection_statuses', title: 'Статусы связи ответчика', group: 'Претензии', used: false },
  { name: 'claim_challenge_statuses', title: 'Статусы оспоренности', group: 'Претензии', used: false },
  { name: 'claim_roles', title: 'Роли участника претензии', group: 'Претензии', used: false },
  { name: 'claim_sort_types', title: 'Поля сортировки списка претензий', group: 'Претензии', used: false },
  { name: 'claim_doc_types', title: 'Типы документов претензии', group: 'Претензии', used: false },
  { name: 'claim_doc_statuses', title: 'Статусы документа претензии', group: 'Претензии', used: false },
  { name: 'claim_digital_document_statuses', title: 'Состояния проверки электронного документа', group: 'Претензии', used: false },
  { name: 'claim_draft_statuses', title: 'Состояния черновика претензии', group: 'Претензии', used: false },
]

/** имена всех официальных словарей (slug) */
export const ATI_DICTIONARY_NAMES: string[] = ATI_DICTIONARY_REGISTRY.map((d) => d.name)

// ---------- живое чтение словаря (raw, без кэша) ----------

export type AtiGwDictFull = {
  id: number
  name: string
  short?: string
  /** исходные attributes элемента — все поля официального словаря */
  raw?: Record<string, unknown>
}

type GwDictRaw = { dictionary_item_id?: number; attributes?: Record<string, unknown> }

/** Поле имени элемента у каждого словаря своё (официальная документация
 *  раздела + живая сверка выдачи 16.12.2026): cartypes → car_type,
 *  cargo_typ → cargo_name, own_ships → own_ship_name, frm_types → firm_type,
 *  taxation_types → taxation_type_name, truck_models → model,
 *  firm_documents_template → template_name, etrn_list_statuses → docflow_status,
 *  claim_types → claim_name, load_access_denied_reasons → text,
 *  остальные → name. Короткое имя: short / short_name / firm_type_abbreviation. */
const DICT_NAME_FIELD: Record<string, { name: string; short?: string }> = {
  cartypes: { name: 'car_type', short: 'short' },
  load_type: { name: 'name', short: 'short' },
  cargo_typ: { name: 'cargo_name' },
  pack_types: { name: 'name', short: 'short_name' },
  money_type: { name: 'name' },
  periods: { name: 'name' },
  load_access_denied_reasons: { name: 'text' },
  truck_access_denied_reasons: { name: 'name' },
  truck_brands: { name: 'name' },
  truck_models: { name: 'model' },
  container_dimensions: { name: 'name' },
  vehicle_ownership_types: { name: 'name' },
  own_ships: { name: 'own_ship_name' },
  frm_types: { name: 'firm_type', short: 'firm_type_abbreviation' },
  taxation_types: { name: 'taxation_type_name' },
  user_rights: { name: 'name' },
  firm_documents_template: { name: 'template_name' },
  ati_docs_contract_types: { name: 'name' },
  etrn_list_statuses: { name: 'docflow_status' },
  claim_types: { name: 'claim_name' },
}

/** Основное имя элемента: поле словаря из карты, иначе name (все прочие словари) */
export function gwNameOf(name: string, attrs: Record<string, unknown>): string | null {
  const field = DICT_NAME_FIELD[name]?.name ?? 'name'
  const v = attrs[field]
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** Короткое имя элемента для узких колонок (если у словаря есть) */
function gwShortOf(name: string, attrs: Record<string, unknown>): string | undefined {
  const field = DICT_NAME_FIELD[name]?.short
  if (!field) return undefined
  const v = attrs[field]
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** Живое чтение официального словаря ATI.SU: GET /gw/dictionaries/v1/{name}
 *  (бесплатный раздел; ответ [{dictionary_item_id, attributes}] или {items:[…]}). */
export async function fetchGwDictionaryFull(name: string): Promise<AtiGwDictFull[]> {
  const raw = await atiGet<GwDictRaw[] | { items?: GwDictRaw[] }>(`/gw/dictionaries/v1/${name}`)
  const list = Array.isArray(raw) ? raw : (raw?.items ?? [])
  const items: AtiGwDictFull[] = []
  for (const it of list) {
    const id = typeof it?.dictionary_item_id === 'number' ? it.dictionary_item_id : null
    const attrs = (it?.attributes ?? {}) as Record<string, unknown>
    const nm = id != null ? gwNameOf(name, attrs) : null
    if (id == null || !nm) continue
    items.push({ id, name: nm, short: gwShortOf(name, attrs), raw: attrs })
  }
  return items
}

// ---------- локальная копия (БД) ----------

/** Заменить локальную копию словаря: выдача ATI — источник истины */
export async function persistDictionaryItems(dict: string, items: AtiGwDictFull[]): Promise<void> {
  await db.$transaction([
    db.atiDictionaryItem.deleteMany({ where: { dict } }),
    ...(items.length > 0
      ? [db.atiDictionaryItem.createMany({
          data: items.map((it) => ({
            dict,
            itemId: it.id,
            name: it.name,
            short: it.short ?? null,
            raw: it.raw ? JSON.stringify(it.raw) : null,
          })),
        })]
      : []),
  ])
}

/** Локальная копия словаря из БД (офлайн-фолбэк фильтров) */
export async function readDictionaryFromDb(dict: string): Promise<{ id: number; name: string; short?: string }[]> {
  const rows = await db.atiDictionaryItem.findMany({ where: { dict }, orderBy: { itemId: 'asc' } })
  return rows.map((r) => ({ id: r.itemId, name: r.name, short: r.short ?? undefined }))
}

// ---------- синхронизация ----------

export type AtiDictSyncResult = {
  ok: boolean
  totalItems: number
  dictsOk: number
  dictsFailed: number
  durationMs: number
  errors: { name: string; error: string }[]
}

/** Синхронизировать ВСЕ официальные словари ATI.SU в локальную копию.
 *  Ошибка одного словаря не останавливает остальные; итог — в состояние
 *  AtiDictionarySync ('main'), как у каналов заказов и площадок. */
export async function syncAtiDictionaries(): Promise<AtiDictSyncResult> {
  const startedAt = Date.now()
  const errors: { name: string; error: string }[] = []
  let dictsOk = 0
  let totalItems = 0
  for (const meta of ATI_DICTIONARY_REGISTRY) {
    try {
      const items = await fetchGwDictionaryFull(meta.name)
      await persistDictionaryItems(meta.name, items)
      dictsOk += 1
      totalItems += items.length
    } catch (e) {
      errors.push({ name: meta.name, error: e instanceof Error ? e.message : String(e) })
    }
  }
  const res: AtiDictSyncResult = {
    ok: errors.length === 0,
    totalItems,
    dictsOk,
    dictsFailed: errors.length,
    durationMs: Date.now() - startedAt,
    errors,
  }
  await db.atiDictionarySync.upsert({
    where: { id: 'main' },
    create: {
      id: 'main',
      lastSyncAt: new Date(),
      lastOk: res.ok,
      lastDurationMs: res.durationMs,
      totalItems: res.totalItems,
      dictsOk: res.dictsOk,
      dictsFailed: res.dictsFailed,
      lastError: errors.length > 0 ? errors.map((e) => `${e.name}: ${e.error}`).join('; ').slice(0, 500) : null,
    },
    update: {
      lastSyncAt: new Date(),
      lastOk: res.ok,
      lastDurationMs: res.durationMs,
      totalItems: res.totalItems,
      dictsOk: res.dictsOk,
      dictsFailed: res.dictsFailed,
      lastError: errors.length > 0 ? errors.map((e) => `${e.name}: ${e.error}`).join('; ').slice(0, 500) : null,
    },
  })
  return res
}

// ---------- состояние для витрины ----------

export type AtiDictState = {
  registry: (AtiDictionaryMeta & { count: number })[]
  sync: {
    lastSyncAt: string | null
    lastOk: boolean
    lastDurationMs: number
    totalItems: number
    dictsOk: number
    dictsFailed: number
    lastError: string | null
  } | null
}

/** Состояние словарей для UI: реестр + счётчики локальной копии + последний прогон */
export async function getDictionariesState(): Promise<AtiDictState> {
  const [countsRaw, sync] = await Promise.all([
    db.atiDictionaryItem.groupBy({ by: ['dict'], _count: { _all: true } }),
    db.atiDictionarySync.findUnique({ where: { id: 'main' } }),
  ])
  const counts = new Map(countsRaw.map((c) => [c.dict, c._count._all]))
  return {
    registry: ATI_DICTIONARY_REGISTRY.map((meta) => ({ ...meta, count: counts.get(meta.name) ?? 0 })),
    sync: sync
      ? {
          lastSyncAt: sync.lastSyncAt?.toISOString() ?? null,
          lastOk: sync.lastOk,
          lastDurationMs: sync.lastDurationMs,
          totalItems: sync.totalItems,
          dictsOk: sync.dictsOk,
          dictsFailed: sync.dictsFailed,
          lastError: sync.lastError,
        }
      : null,
  }
}
