// Автоприём заявок ATI.SU: заказы биржи, по которым АЭМЗ заключился как перевозчик,
// попадают на платформу без ручного внесения.
//
// Два канала (по требованию «чтобы руками не вносить»):
//   1) опрос по расписанию — runOrdersSync() тянет заказы из ATI.SU API
//      (GET /v1.0/orders), фоновый таймер instrumentation-nodejs вызывает autoTick()
//      каждые ATI_ORDERS_SYNC_SEC секунд (по умолчанию 60 с), сам съём — не чаще
//      intervalMin из настроек;
//   2) вебхук биржи — POST /kontur/api/atisu/orders-webhook: ATI.SU присылает
//      заказ сразу, заявка появляется мгновенно (applyWebhookOrder).
//
// Каждая пришедшая заявка становится записью AtiDeal (те же «Мои заявки»
// раздела ATI.SU: предварительное согласование → документы → в плане) с
// source = 'auto' | 'webhook' | 'demo'. Демо-приём (demoIncomingOrder) имитирует
// входящий заказ на стенде без ключа биржи — канал видно целиком, руками вносить
// ничего не нужно.
//
// Настройки и журнал последних съёмов — DispatchAtiOrderSync (строка 'main'):
// вкл/выкл, интервал, время и итог последнего съёма, всего принято заявок.
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { atiGet, atisuConfigured } from './client'

// ---------- нормализованное состояние канала ----------

export type SyncState = {
  enabled: boolean
  intervalMin: number
  lastSyncAt: Date | null
  lastOk: boolean
  lastTrigger: string
  lastCreated: number
  lastUpdated: number
  totalImported: number
  lastError: string | null
}

/** Текущие настройки/состояние (строка создаётся при первом обращении) */
export async function getSyncState(): Promise<SyncState> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  return {
    enabled: row?.enabled ?? true,
    intervalMin: row?.intervalMin ?? 10,
    lastSyncAt: row?.lastSyncAt ?? null,
    lastOk: row?.lastOk ?? false,
    lastTrigger: row?.lastTrigger ?? 'manual',
    lastCreated: row?.lastCreated ?? 0,
    lastUpdated: row?.lastUpdated ?? 0,
    totalImported: row?.totalImported ?? 0,
    lastError: row?.lastError ?? null,
  }
}

/** Изменить настройки автоприёма (вкл/выкл, интервал опроса в минутах) */
export async function setSyncSettings(patch: { enabled?: boolean; intervalMin?: number }): Promise<SyncState> {
  const data: Record<string, unknown> = {}
  if (typeof patch.enabled === 'boolean') data.enabled = patch.enabled
  if (typeof patch.intervalMin === 'number' && Number.isFinite(patch.intervalMin)) {
    data.intervalMin = Math.min(720, Math.max(1, Math.round(patch.intervalMin)))
  }
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    create: { id: 'main', ...data },
    update: data,
  })
  return getSyncState()
}

type StatePatch = {
  lastSyncAt?: Date
  lastOk?: boolean
  lastTrigger?: string
  lastCreated?: number
  lastUpdated?: number
  totalImportedIncrement?: number
  lastError?: string | null
}

async function saveState(patch: StatePatch): Promise<void> {
  const update: Record<string, unknown> = { ...patch }
  const inc = patch.totalImportedIncrement ?? 0
  delete update.totalImportedIncrement
  if (inc > 0) update.totalImported = { increment: inc }
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    create: {
      id: 'main',
      lastSyncAt: patch.lastSyncAt ?? null,
      lastOk: patch.lastOk ?? false,
      lastTrigger: patch.lastTrigger ?? 'manual',
      lastCreated: patch.lastCreated ?? 0,
      lastUpdated: patch.lastUpdated ?? 0,
      totalImported: inc,
      lastError: patch.lastError ?? null,
    },
    update,
  })
}

// ---------- снимок заказа биржи ----------

/** Нормализованный заказ ATI.SU, из которого заводится заявка */
export type AtiOrderSnapshot = {
  loadId: string
  atiId: number | null
  from: string
  fromRegion: string | null
  to: string
  toRegion: string | null
  km: number | null
  cargo: string
  weightT: number | null
  volumeM3: number | null
  loadDateFrom: string | null
  loadDateTo: string | null
  rate: number | null
  payment: string | null
  carrierFirm: string
  contactName: string | null
  contactPhone: string | null
  stage: 'preliminary' | 'full'
  cancelled: boolean
  comment: string | null
}

/** Толерантное чтение полей заказа: ATI.SU API может менять форму выдачи. */
function pick(o: Record<string, unknown>, path: string[]): unknown {
  let cur: unknown = o
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

function firstOf(o: Record<string, unknown>, paths: string[][]): unknown {
  for (const p of paths) {
    const v = pick(o, p)
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

const asText = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null
const asNum = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/**
 * Заказ ATI.SU → снимок заявки. Поля читаются толерантно из нескольких возможных
 * мест выдачи (load/route/payment/counterparty): при живом подключении достаточно
 * сверить один фактический ответ и оставить рабочие пути. Минимум для заявки —
 * направление и груз; без них заказ пропускается.
 */
export function mapOrderToSnapshot(order: unknown): AtiOrderSnapshot | null {
  if (!order || typeof order !== 'object') return null
  const o = order as Record<string, unknown>
  const id = firstOf(o, [['id'], ['order_id'], ['order_number'], ['number'], ['load_id']])
  const loadId = asText(id)
  const from = asText(firstOf(o, [['from'], ['loading', 'city'], ['route', 'loading', 'city'], ['load', 'from'], ['load', 'loading', 'city']]))
  const to = asText(firstOf(o, [['to'], ['unloading', 'city'], ['route', 'unloading', 'city'], ['load', 'to'], ['load', 'unloading', 'city']]))
  const cargo = asText(firstOf(o, [['cargo'], ['load', 'cargo'], ['load', 'cargo_name'], ['cargo_name']]))
  if (!loadId || !from || !to || !cargo) return null

  const statusText = String(firstOf(o, [['status'], ['state'], ['order_status']]) ?? '').toLowerCase()
  const docsExchanged = firstOf(o, [['documents_exchanged'], ['docs_exchanged'], ['is_docs_exchanged'], ['documents', 'exchanged']])
  const stage: 'preliminary' | 'full' =
    docsExchanged === true || /документ|document/.test(statusText) ? 'full' : 'preliminary'
  const cancelled = statusText.includes('cancel') || statusText.includes('отмен')

  return {
    loadId,
    atiId: asNum(firstOf(o, [['ati_id'], ['load_id'], ['cargo_number']])),
    from,
    fromRegion: asText(firstOf(o, [['from_region'], ['route', 'loading', 'region'], ['load', 'from_region']])),
    to,
    toRegion: asText(firstOf(o, [['to_region'], ['route', 'unloading', 'region'], ['load', 'to_region']])),
    km: asNum(firstOf(o, [['km'], ['distance'], ['route', 'distance'], ['load', 'km']])),
    cargo,
    weightT: asNum(firstOf(o, [['weight_t'], ['weight'], ['load', 'weight'], ['cargo', 'weight']])),
    volumeM3: asNum(firstOf(o, [['volume_m3'], ['volume'], ['load', 'volume']])),
    loadDateFrom: asText(firstOf(o, [['first_date'], ['date_from'], ['load', 'first_date'], ['loading', 'date']])),
    loadDateTo: asText(firstOf(o, [['last_date'], ['date_to'], ['load', 'last_date']])),
    rate: asNum(firstOf(o, [['rate'], ['rate_sum'], ['payment', 'rate_sum'], ['load', 'rate']])),
    payment: asText(firstOf(o, [['payment', 'id'], ['payment_id'], ['load', 'payment']])),
    carrierFirm: asText(firstOf(o, [['firm'], ['counterparty', 'firm'], ['client', 'firm'], ['load', 'firm']])) ?? 'Грузовладелец ATI.SU',
    contactName: asText(firstOf(o, [['contact_name'], ['contact', 'name'], ['counterparty', 'contact']])),
    contactPhone: asText(firstOf(o, [['contact_phone'], ['contact', 'phone'], ['phone']])),
    stage,
    cancelled,
    comment: asText(firstOf(o, [['note'], ['comment'], ['description']])) ?? null,
  }
}

// ---------- заявка из снимка (общее для съёма, вебхука и демо) ----------

export type UpsertResult = { deal: { id: string; from: string; to: string; cargo: string }; isNew: boolean; changed: boolean }

/**
 * Заявка из пришедшего заказа: новая — создаётся; существующая — обновляется
 * (стадия/условия), отменённая на бирже — гасится. Отменённые на платформе
 * заявки автоприём не поднимает (вручную отменённое остаётся отменённым).
 */
export async function upsertAutoDeal(snap: AtiOrderSnapshot, trigger: 'auto' | 'webhook' | 'demo'): Promise<UpsertResult> {
  const existing = await db.atiDeal.findUnique({ where: { loadId: snap.loadId } })
  const stamp = trigger === 'demo' ? 'ATI.SU · демо-приём' : trigger === 'webhook' ? 'ATI.SU · вебхук' : 'ATI.SU · автоприём'
  const brief = { id: existing?.id ?? '', from: snap.from, to: snap.to, cargo: snap.cargo }

  if (existing) {
    if (existing.status === 'cancelled') {
      return { deal: brief, isNew: false, changed: false } // руками отменённое — не трогаем
    }
    const changed =
      existing.stage !== snap.stage ||
      existing.status === 'active' && snap.cancelled ||
      existing.rate !== snap.rate
    await db.atiDeal.update({
      where: { id: existing.id },
      data: {
        from: snap.from,
        to: snap.to,
        km: snap.km,
        cargo: snap.cargo,
        weightT: snap.weightT,
        loadDateFrom: snap.loadDateFrom,
        loadDateTo: snap.loadDateTo,
        rate: snap.rate,
        ...(snap.cancelled ? { status: 'cancelled', cancelReason: 'Отменён на бирже (автоприём)' } : {}),
        ...(snap.stage === 'full' && existing.stage !== 'full' ? { docsAt: new Date() } : {}),
      },
    })
    if (changed) {
      await audit({
        actorRole: 'system',
        actorName: stamp,
        object: 'ati_deal',
        objectId: existing.id,
        field: `autoimport:${trigger}`,
        was: existing.stage,
        became: snap.cancelled ? 'cancelled' : snap.stage,
        comment: `Автоприём обновил заявку ${snap.from} → ${snap.to} (${stamp})`,
      })
    }
    return { deal: brief, isNew: false, changed }
  }

  const deal = await db.atiDeal.create({
    data: {
      loadId: snap.loadId,
      atiId: snap.atiId,
      from: snap.from,
      fromRegion: snap.fromRegion,
      to: snap.to,
      toRegion: snap.toRegion,
      km: snap.km,
      cargo: snap.cargo,
      weightT: snap.weightT,
      volumeM3: snap.volumeM3,
      loadDateFrom: snap.loadDateFrom,
      loadDateTo: snap.loadDateTo,
      rate: snap.rate,
      payment: snap.payment,
      carrierFirm: snap.carrierFirm,
      contactName: snap.contactName,
      contactPhone: snap.contactPhone,
      stage: snap.stage,
      status: snap.cancelled ? 'cancelled' : 'active',
      source: trigger,
      comment: snap.comment ?? `Заказ с биржи ATI.SU, по которому АЭМЗ заключился как перевозчик, — принят автоматически (${stamp})`,
      agreedAt: new Date(),
      ...(snap.stage === 'full' ? { docsAt: new Date() } : {}),
      createdByName: stamp,
    },
  })
  await audit({
    actorRole: 'system',
    actorName: stamp,
    object: 'ati_deal',
    objectId: deal.id,
    field: `autoimport:${trigger}`,
    became: `${snap.from} → ${snap.to} · ${snap.carrierFirm}`,
    comment: `Автоприём завёл заявку по заказу биржи: ${snap.from} → ${snap.to} (${stamp})`,
  })
  return { deal: { id: deal.id, from: snap.from, to: snap.to, cargo: snap.cargo }, isNew: true, changed: true }
}

// ---------- съём заказов из ATI.SU API ----------

/** Список заказов из ATI.SU (订单 выдачи может быть массивом или объектом-обёрткой) */
function normalizeOrders(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
  if (res && typeof res === 'object') {
    for (const key of ['orders', 'items', 'data', 'results']) {
      const v = (res as Record<string, unknown>)[key]
      if (Array.isArray(v)) return v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    }
  }
  return []
}

async function fetchAtiOrders(): Promise<Record<string, unknown>[]> {
  // Заказы, где фирма АЭМЗ — исполнитель (перевозчик). Форма выдачи нормализуется
  // в normalizeOrders; при живом подключении endpoint сверяется с api.ati.su (orders).
  return normalizeOrders(await atiGet<unknown>('/v1.0/orders'))
}

export type OrdersSyncResult = {
  ok: boolean
  configured: boolean
  trigger: 'manual' | 'auto' | 'webhook' | 'demo'
  created: number
  updated: number
  error: string | null
  deals: { id: string; from: string; to: string; cargo: string }[]
}

/** Съём заказов: разово забрать из ATI.SU API и завести/обновить заявки */
export async function runOrdersSync(trigger: 'manual' | 'auto'): Promise<OrdersSyncResult> {
  if (!atisuConfigured()) {
    const msg = 'Ключ ATI.SU не подключён (ATISU_TOKEN в .env) — автоприём ждёт подключения биржи; демо-канал показывает приём заявки целиком'
    await saveState({ lastSyncAt: new Date(), lastOk: false, lastTrigger: trigger, lastError: msg, lastCreated: 0, lastUpdated: 0 })
    return { ok: false, configured: false, trigger, created: 0, updated: 0, error: msg, deals: [] }
  }
  try {
    const orders = await fetchAtiOrders()
    let created = 0
    let updated = 0
    const fresh: { id: string; from: string; to: string; cargo: string }[] = []
    for (const o of orders) {
      const snap = mapOrderToSnapshot(o)
      if (!snap) continue
      const r = await upsertAutoDeal(snap, 'auto')
      if (r.isNew) { created += 1; fresh.push(r.deal) } else if (r.changed) updated += 1
    }
    await saveState({ lastSyncAt: new Date(), lastOk: true, lastTrigger: trigger, lastError: null, lastCreated: created, lastUpdated: updated, totalImportedIncrement: created })
    return { ok: true, configured: true, trigger, created, updated, error: null, deals: fresh }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await saveState({ lastSyncAt: new Date(), lastOk: false, lastTrigger: trigger, lastError: msg, lastCreated: 0, lastUpdated: 0 })
    return { ok: false, configured: true, trigger, created: 0, updated: 0, error: msg, deals: [] }
  }
}

/** Тик фонового таймера: сам решает, пора ли съём (интервал и выключатель в настройках) */
export async function autoTick(): Promise<void> {
  const st = await getSyncState()
  if (!st.enabled || !atisuConfigured()) return
  const periodMs = Math.max(1, st.intervalMin) * 60_000
  if (st.lastSyncAt && Date.now() - st.lastSyncAt.getTime() < periodMs - 5_000) return
  await runOrdersSync('auto')
}

// ---------- вебхук биржи ----------

/** Вебхук ATI.SU: заказ из тела запроса сразу становится заявкой (мгновенный канал) */
export async function applyWebhookOrder(order: unknown): Promise<UpsertResult> {
  const snap = mapOrderToSnapshot(order)
  if (!snap) throw new Error('Не удалось разобрать заказ в теле вебхука: нужны id, направление (from/to) и груз')
  const r = await upsertAutoDeal(snap, 'webhook')
  await saveState({
    lastSyncAt: new Date(),
    lastOk: true,
    lastTrigger: 'webhook',
    lastCreated: r.isNew ? 1 : 0,
    lastUpdated: r.isNew ? 0 : 1,
    totalImportedIncrement: r.isNew ? 1 : 0,
    lastError: null,
  })
  return r
}

// ---------- демо-приём (стенд без ключа биржи) ----------

const DEMO_DIRECTIONS: [string, string, string, string][] = [
  ['Москва', 'Московская обл.', 'Нижний Новгород', 'Нижегородская обл.'],
  ['Санкт-Петербург', 'Ленинградская обл.', 'Казань', 'Республика Татарстан'],
  ['Екатеринбург', 'Свердловская обл.', 'Челябинск', 'Челябинская обл.'],
  ['Самара', 'Самарская обл.', 'Волгоград', 'Волгоградская обл.'],
  ['Новосибирск', 'Новосибирская обл.', 'Омск', 'Омская обл.'],
]
const DEMO_CARGO = ['Металлоконструкции в упаковке', 'Оборудование на паллетах', 'Станки в деревянной упаковке', 'Автозапчасти в коробках']
const DEMO_FIRMS = ['ООО «Промтех»', 'АО «Металлобаза»', 'ООО «УралМашСервис»', 'ООО «Транзит-Л»']

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Демо-приём: имитация входящего заказа биржи — заявка появляется в «Моих
 * заявках» автоматически, руками ничего не вносится. Для стенда без ATISU_TOKEN:
 * канал автоприёма виден целиком (создание заявки, бейдж «авто», журнал).
 */
export async function demoIncomingOrder(): Promise<UpsertResult> {
  const d = DEMO_DIRECTIONS[Math.floor(Math.random() * DEMO_DIRECTIONS.length)]
  const km = 320 + Math.floor(Math.random() * 1300)
  const rate = Math.round((km * (44 + Math.random() * 16)) / 100) * 100
  const weight = Math.round((8 + Math.random() * 14) * 10) / 10
  const tomorrow = new Date(Date.now() + 86400000)
  const load = `${pad2(tomorrow.getDate())}.${pad2(tomorrow.getMonth() + 1)}`
  const snap: AtiOrderSnapshot = {
    loadId: `demo-${Date.now()}`,
    atiId: 500000 + Math.floor(Math.random() * 100000),
    from: d[0],
    fromRegion: d[1],
    to: d[2],
    toRegion: d[3],
    km,
    cargo: DEMO_CARGO[Math.floor(Math.random() * DEMO_CARGO.length)],
    weightT: weight,
    volumeM3: null,
    loadDateFrom: load,
    loadDateTo: load,
    rate,
    payment: 'cashless_vat',
    carrierFirm: DEMO_FIRMS[Math.floor(Math.random() * DEMO_FIRMS.length)],
    contactName: 'Менеджер грузовладельца',
    contactPhone: '+7 900 000-00-00',
    stage: 'preliminary',
    cancelled: false,
    comment: 'Демо-заявка: поступила автоматически по заказу биржи, где АЭМЗ — перевозчик (демо-режим стенда, ключ ATI.SU не подключён)',
  }
  const r = await upsertAutoDeal(snap, 'demo')
  await saveState({ lastSyncAt: new Date(), lastOk: true, lastTrigger: 'demo', lastCreated: 1, lastUpdated: 0, totalImportedIncrement: r.isNew ? 1 : 0, lastError: null })
  return r
}

// ---------- последние авто-заявки (для карточки автоприёма) ----------

export async function recentAutoDeals(limit = 5): Promise<
  { id: string; from: string; to: string; cargo: string; rate: number | null; source: string; createdAt: Date; stage: string }[]
> {
  const rows = await db.atiDeal.findMany({
    where: { source: { not: 'manual' } },
    orderBy: { createdAt: 'desc' },
    take: Math.min(10, Math.max(1, limit)),
  })
  return rows.map((r) => ({
    id: r.id, from: r.from, to: r.to, cargo: r.cargo, rate: r.rate, source: r.source, createdAt: r.createdAt, stage: r.stage,
  }))
}
