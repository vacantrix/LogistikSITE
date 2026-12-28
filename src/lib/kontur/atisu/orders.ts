// Автоприём заявок ATI.SU: заказы биржи, по которым АЭМЗ заключилась как перевозчик,
// попадают на платформу без ручного внесения.
//
// Два канала (по требованию «чтобы руками не вносить»), оба — официальные
// методы публичного API ATI.SU (документация: ati.su/developers):
//
//   1) опрос по расписанию — runOrdersSync() тянет заказы из ATI.SU API
//      POST /v1.2/orders/search {role: 1} («Перевозчик»: все свои заказы),
//      фоновый таймер instrumentation вызывает autoTick() каждые
//      ATI_ORDERS_SYNC_SEC секунд, сам съём — не чаще intervalMin из настроек;
//
//   2) вебхук биржи — ATI.SU присылает сообщение сразу, как по заказу
//      произошло событие (принято встречное предложение, сменён статус,
//      обменяны документы): POST /kontur/api/atisu/orders-webhook с телом
//      {topic: 'orders', entities: [{entity_id, action_date, entity}], is_retry}
//      (см. applyWebhookMessage). Подпись проверяется HMAC-SHA-256 ключом
//      hook.key, получаемым при регистрации подписки POST /webhooks/v1/create
//      (registerOrdersWebhook). Регистрацию выполняет платформа — по кнопке
//      «Зарегистрировать» в карточке автоприёма.
//
// Сущность заказа в API — {load_copy: {…груз…}, deal: {…сделка…}}: маршрут
// приходит кодами городов ATI (city_id), названия подтягиваются словарём
// POST /gw/gis-dict/v1/cities/by-ids и кэшируются (AtiCity). Каждая заявка
// становится записью AtiDeal («Мои заявки» раздела ATI.SU: предварительное
// согласование → документы → в плане) с source = 'auto' | 'webhook' | 'demo'.
// Демо-приём (demoIncomingOrder / testWebhookMessage) имитирует входящий
// заказ на стенде без ключа биржи — канал видно целиком.
//
// Настройки и журнал последних съёмов — AtiOrderSync (строка 'main'):
// вкл/выкл, интервал, время и итог последнего съёма, всего принято заявок,
// состояние зарегистрированного вебхука.
import { createHmac } from 'node:crypto'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { notifyLive } from '@/lib/notify'
import { atiGet, atiPost, atiPostWithHeaders, atisuConfiguredAsync, forgetDbToken } from './client'
import { walletGuard } from './charge-guard'

// ---------- нормализованное состояние канала ----------

export type SyncState = {
  enabled: boolean
  /** интервал съёма заказов из ATI.SU API — секунды (минимум 5) */
  intervalSec: number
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
    intervalSec: row?.intervalSec ?? 5,
    lastSyncAt: row?.lastSyncAt ?? null,
    lastOk: row?.lastOk ?? false,
    lastTrigger: row?.lastTrigger ?? 'manual',
    lastCreated: row?.lastCreated ?? 0,
    lastUpdated: row?.lastUpdated ?? 0,
    totalImported: row?.totalImported ?? 0,
    lastError: row?.lastError ?? null,
  }
}

/** Изменить настройки автоприёма (вкл/выкл, интервал опроса в секундах) */
export async function setSyncSettings(patch: { enabled?: boolean; intervalSec?: number }): Promise<SyncState> {
  const data: Record<string, unknown> = {}
  if (typeof patch.enabled === 'boolean') data.enabled = patch.enabled
  if (typeof patch.intervalSec === 'number' && Number.isFinite(patch.intervalSec)) {
    data.intervalSec = Math.min(3600, Math.max(5, Math.round(patch.intervalSec)))
  }
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    create: { id: 'main', ...data },
    update: data,
  })
  return getSyncState()
}

/** Данные приложения ATI.SU из кабинета («Мои токены»): имя (api-panda-portal),
 *  app_id и фирма по живой проверке токена — не секреты, для отображения. */
export type AtiAppInfo = { appName?: string; appId?: string; firmName?: string }

/**
 * Токен API ATI.SU из раздела «Функции» → «Токен ATI.SU»: сохранение/очистка.
 * Вместе с токеном запоминаются данные приложения из кабинета ATI.SU (имя,
 * app_id, фирма) — пользователь вставляет их сам при подключении/смене ключа.
 * Переменная окружения ATISU_TOKEN имеет приоритет — сохранённый токен
 * действует только когда переменная не задана. Кэш клиента сбрасывается.
 */
export async function setApiToken(
  token: string | null,
  expiresAt: Date | null,
  setBy: string,
  app: AtiAppInfo = {},
): Promise<void> {
  const trimmed = token?.trim() ?? ''
  if (trimmed && trimmed.length < 16) {
    throw new Error('Токен ATI.SU выглядит слишком коротким — проверьте значение')
  }
  const data = {
    apiToken: trimmed || null,
    apiTokenExpiresAt: expiresAt,
    apiTokenSetAt: trimmed ? new Date() : null,
    apiTokenSetBy: trimmed ? setBy : null,
    // приложение из кабинета: при очистке токена — очищаем и его
    apiAppName: trimmed ? app.appName?.trim() || null : null,
    apiAppId: trimmed ? app.appId?.trim() || null : null,
    apiFirmName: trimmed ? app.firmName?.trim() || null : null,
  }
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    create: { id: 'main', ...data },
    update: data,
  })
  forgetDbToken()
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

// ---------- словарь городов ATI.SU (city_id → название) ----------

// кэш процесса: город → название (между съёмами не дёргаем ни БД, ни API)
const cityMemory = new Map<number, string>()
// город → координаты (geo_point словаря ATI) — для карты грузов площадок
const cityGeoMemory = new Map<number, { lat: number; lng: number }>()

/**
 * Города по кодам ATI: название + координаты. Порядок: память → кэш БД
 * (AtiCity) → словарь API POST /gw/gis-dict/v1/cities/by-ids (пачками до
 * 1000; city_id подтверждён OpenAPI-схемой, geo_point {lat,lon} — тоже).
 * Без ключа биржи (вебхук без API) неизвестных городов не будет — вернётся
 * «Город N», а при первом съёме с ключом названия подтянутся.
 * Координаты нужны карте грузов: города вне локального справочника платформы
 * без них не разрешаются в точки (resolveGeoPoint) и пропадают с карты.
 */
export type CityGeo = { name: string; lat: number | null; lng: number | null }

export async function resolveCityGeos(ids: number[]): Promise<Map<number, CityGeo>> {
  const out = new Map<number, CityGeo>()
  const missing = new Set<number>()
  for (const id of ids) {
    const mem = cityMemory.get(id)
    const geo = cityGeoMemory.get(id)
    // имя в кэше и координаты известны — отдаём сразу; имя без координат
    // НЕ считаем решённым (geo_point подтянется из словаря ATI ниже),
    // иначе город навсегда останется без lat/lng и выпадет с карты
    if (mem && geo) { out.set(id, { name: mem, lat: geo.lat, lng: geo.lng }); continue }
    missing.add(id)
  }
  if (missing.size > 0) {
    const rows = await db.atiCity.findMany({ where: { id: { in: [...missing] } } })
    for (const r of rows) {
      out.set(r.id, { name: r.name, lat: r.lat, lng: r.lng })
      cityMemory.set(r.id, r.name)
      if (r.lat != null && r.lng != null) cityGeoMemory.set(r.id, { lat: r.lat, lng: r.lng })
      // без координат строка не считается решённой: geo_point подтянется
      // из словаря ATI ниже, а пустые lat/lng здесь допишутся update'ом
      if (r.lat == null || r.lng == null) continue
      missing.delete(r.id)
    }
  }
  if (missing.size > 0 && (await atisuConfiguredAsync())) {
    const chunk = [...missing].slice(0, 1000)
    try {
      const res = await atiPost<{ cities?: { city_id?: number; name?: string; geo_point?: { lat?: number; lon?: number } }[] }>('/gw/gis-dict/v1/cities/by-ids', { ids: chunk })
      const found: { id: number; name: string; lat: number | null; lng: number | null }[] = []
      for (const c of res?.cities ?? []) {
        if (typeof c?.city_id !== 'number' || !c?.name) continue
        const lat = typeof c.geo_point?.lat === 'number' ? c.geo_point.lat : null
        const lng = typeof c.geo_point?.lon === 'number' ? c.geo_point.lon : null
        found.push({ id: c.city_id, name: c.name, lat, lng })
      }
      if (found.length > 0) {
        for (const f of found) {
          out.set(f.id, { name: f.name, lat: f.lat, lng: f.lng })
          cityMemory.set(f.id, f.name)
          if (f.lat != null && f.lng != null) cityGeoMemory.set(f.id, { lat: f.lat, lng: f.lng })
          missing.delete(f.id)
        }
        // новых нет (createMany упирается в существующие id) — в уже сохранённые
        // строки AtiCity дописываем ИМЯ и координаты из словаря: API — источник
        // истины, старые имена/координаты (напр., посаженные демо до этой
        // правки) затягиваются в правильные при первом съёме с ключом
        const upserts = [...new Map(found.map((f) => [f.id, f])).values()]
        for (const f of upserts) {
          await db.atiCity
            .update({ where: { id: f.id }, data: { name: f.name, lat: f.lat, lng: f.lng } })
            .catch(() => { /* строки может не быть — createMany ниже её создаст */ })
        }
        // параллельный съём (скрипт из консоли против таймера сервера) не должен
        // терять города: пачка упёрлась в чужие строки — вставляем построчно
        try {
          await db.atiCity.createMany({ data: upserts.filter((f) => f.lat != null && f.lng != null) })
        } catch {
          for (const f of upserts) {
            if (f.lat == null || f.lng == null) continue
            await db.atiCity.create({ data: f }).catch(() => { /* строку вставил параллельный съём — пропускаем */ })
          }
        }
      }
    } catch {
      // словарь недоступен — названия останутся «Город N», приём не останавливаем
    }
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { name: `Город ${id}`, lat: null, lng: null })
  return out
}

/**
 * Названия городов по кодам ATI (обёртка над resolveCityGeos — только имена).
 * Старые вызовы (заказы/вебхук) не меняются.
 */
export async function resolveCityNames(ids: number[]): Promise<Map<number, string>> {
  const geos = await resolveCityGeos(ids)
  const out = new Map<number, string>()
  for (const [id, g] of geos) out.set(id, g.name)
  return out
}

// ---------- снимок заказа биржи ----------

/** Нормализованный заказ ATI.SU, из которого заводится заявка */
export type AtiOrderSnapshot = {
  loadId: string
  atiId: number | null
  /** № груза биржи (load_number «VYE…») — ПОЛНЫЙ номер: прямая ссылка
   *  ati.su/loads/{cargoNumber}. atiId — код контрагента/digits, НЕ страница груза */
  cargoNumber: string | null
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

/** Толерантное чтение полей: ATI.SU может менять форму выдачи. */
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

/** «2024-06-16T00:00:00Z» → «16.06» (окно погрузки в карточке заявки) */
function fmtDay(iso: unknown): string | null {
  const s = asText(iso)
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return null
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Сделки ATI.SU (deal.status) → стадия заявки. 0–2 — зарезервирован/заявка
 * не просмотрена/просмотрена (предварительное согласование); 3+ — документ-
 * заявка отправлена, 4 — в исполнении, 5/10 — завершена (полное согласование).
 */
function stageByStatus(status: number | null): 'preliminary' | 'full' {
  if (status == null) return 'preliminary'
  return status >= 3 ? 'full' : 'preliminary'
}

/**
 * Заказ ATI.SU ({load_copy, deal} из API или вебхука) → снимок заявки.
 * Чтение полей ведётся по официальной документации (orders/deals.md, вебхук
 * темы «orders») с толерантным запасом путей: при живом подключении достаточно
 * сверить один фактический ответ и оставить рабочие пути. Минимум для заявки —
 * направление и груз; без них заказ пропускается.
 */
export async function mapOrderToSnapshot(order: unknown): Promise<AtiOrderSnapshot | null> {
  if (!order || typeof order !== 'object') return null
  const o = order as Record<string, unknown>
  const load = (typeof o.load_copy === 'object' && o.load_copy ? o.load_copy : o) as Record<string, unknown>
  const deal = (typeof o.deal === 'object' && o.deal ? o.deal : (typeof o.order === 'object' && o.order ? o.order : o)) as Record<string, unknown>

  // идентификатор груза: deal.load_id (оригинал) → load_copy.parent_id → load_copy.id → load_number
  const loadId = asText(firstOf(deal, [['load_id']]))
    ?? asText(firstOf(load, [['parent_id'], ['id'], ['load_id'], ['order_number'], ['number']]))
  if (!loadId) return null

  // города маршрута: deal.points (point_type 1 — загрузка, 2 — разгрузка) →
  // load_copy.loading/unloading.city_id → толерантные текстовые пути
  type Pt = { point_type?: unknown; city_id?: unknown }
  const pts = Array.isArray(deal.points) ? (deal.points as Pt[]).filter((p) => p && typeof p === 'object') : []
  const loadCityId = asNum(pts.find((p) => p.point_type === 1)?.city_id ?? firstOf(load, [['loading', 'city_id']]))
  const unloadPts = pts.filter((p) => p.point_type === 2)
  const unloadCityId = asNum(unloadPts.length > 0 ? unloadPts[unloadPts.length - 1].city_id : firstOf(load, [['unloading', 'city_id']]))

  // грузы на точке загрузки: названия/вес/объём
  type Cargo = { name?: unknown; weight?: unknown; volume?: unknown }
  const cargos = (Array.isArray(pick(load, ['loading', 'loading_cargos'])) ? pick(load, ['loading', 'loading_cargos']) : []) as Cargo[]
  const cargoNames = [...new Set(cargos.map((c) => asText(c?.name)).filter((n): n is string => !!n))]
  const weightT = cargos.length > 0 ? cargos.reduce((s, c) => s + (asNum(c?.weight) ?? 0), 0) || null : null
  const volumeM3 = cargos.length > 0 ? cargos.reduce((s, c) => s + (asNum(c?.volume) ?? 0), 0) || null : null

  // названия городов (словарь/кэш) — не блокируют приём: подстановка «Город N»
  let from = asText(firstOf(o, [['from'], ['from_city'], ['route', 'loading', 'city'], ['loading', 'city']]))
  let to = asText(firstOf(o, [['to'], ['to_city'], ['route', 'unloading', 'city'], ['unloading', 'city']]))
  const cityIds: number[] = []
  if (loadCityId != null) cityIds.push(loadCityId)
  if (unloadCityId != null) cityIds.push(unloadCityId)
  if (cityIds.length > 0) {
    const names = await resolveCityNames(cityIds)
    // текстовое название из ответа приоритетно; иначе — словарь по коду
    if (loadCityId != null && (!from || /^Город \d+$/.test(from))) from = names.get(loadCityId) ?? from
    if (unloadCityId != null && (!to || /^Город \d+$/.test(to))) to = names.get(unloadCityId) ?? to
  }
  if (!from || !to) return null

  // статус сделки и ставка из платежей
  const statusNum = asNum(firstOf(deal, [['status'], ['state'], ['order_status']]))
  const rates = (Array.isArray(pick(deal, ['payment', 'rates'])) ? pick(deal, ['payment', 'rates']) : []) as { rate?: unknown; active?: unknown; vat_percent?: unknown }[]
  const activeRate = rates.find((r) => r?.active === true) ?? rates[0]
  const rate = asNum(activeRate?.rate) ?? asNum(firstOf(load, [['true_price'], ['rate']]))

  const customer = (typeof deal.customer === 'object' && deal.customer ? deal.customer : {}) as Record<string, unknown>
  const contact = (typeof customer.contact === 'object' && customer.contact ? customer.contact : {}) as Record<string, unknown>
  const contactName =
    asText(firstOf(contact, [['name']])) && asText(firstOf(contact, [['surname']]))
      ? `${asText(firstOf(contact, [['surname']]))} ${asText(firstOf(contact, [['name']]))}`
      : asText(firstOf(contact, [['name']]))
  const contactPhone = asText(firstOf(contact, [['phone'], ['number_phone'], ['selected_number', 'value']]))
    ?? asText(firstOf(customer, [['phone']]))

  // deal_kind 32 — сделка из встречного предложения (наш основной сценарий)
  const dealKind = asNum(firstOf(deal, [['deal_kind']]))
  const kindNote = dealKind === 32 ? ' · из встречного предложения' : ''

  const denial = asText(firstOf(deal, [['denial_reason']]))
  const note = asText(firstOf(load, [['note'], ['comment']])) ?? asText(firstOf(o, [['note'], ['comment'], ['description']]))

  const statusText = String(statusNum ?? firstOf(o, [['status'], ['state'], ['order_status']]) ?? '').toLowerCase()
  const cancelled = statusNum != null ? statusNum < 0 : statusText.includes('cancel') || statusText.includes('отмен')

  return {
    loadId,
    atiId: (() => {
      const num = asText(firstOf(load, [['load_number']]))
      if (num) {
        const digits = Number(num.replace(/\D/g, ''))
        if (Number.isFinite(digits) && digits > 0) return digits
      }
      return asNum(firstOf(o, [['ati_id'], ['cargo_number']]))
    })(),
    // полный № груза («VYE113850») — по нему строится прямая ссылка на
    // карточку груза ati.su/loads/VYE113850 (atiId для ссылки НЕ годится)
    cargoNumber: asText(firstOf(load, [['load_number'], ['cargo_number'], ['order_number']])),
    from,
    fromRegion: asText(firstOf(o, [['from_region'], ['route', 'loading', 'region']])),
    to,
    toRegion: asText(firstOf(o, [['to_region'], ['route', 'unloading', 'region']])),
    km: asNum(firstOf(load, [['distance'], ['km']]) ?? firstOf(o, [['km']])),
    cargo: cargoNames.length > 0 ? cargoNames.slice(0, 2).join(', ') : (asText(firstOf(o, [['cargo'], ['cargo_name']])) ?? 'Груз с биржи'),
    weightT,
    volumeM3,
    loadDateFrom: fmtDay(firstOf(load, [['first_date']]) ?? firstOf(o, [['first_date'], ['date_from'], ['loading', 'date']])),
    loadDateTo: fmtDay(firstOf(load, [['last_date']]) ?? firstOf(o, [['last_date'], ['date_to']])),
    rate,
    payment: asNum(activeRate?.vat_percent) != null && (asNum(activeRate?.vat_percent) ?? 0) > 0 ? 'cashless_vat' : 'cashless',
    carrierFirm: asText(firstOf(customer, [['name']])) ?? asText(firstOf(o, [['firm'], ['counterparty', 'firm'], ['client', 'firm']])) ?? 'Грузовладелец ATI.SU',
    contactName,
    contactPhone,
    stage: stageByStatus(statusNum),
    cancelled,
    comment: [note ? `${note}${kindNote}` : null, cancelled && denial ? `Отклонено: ${denial}` : null]
      .filter((x): x is string => !!x)
      .join(' · ') || null,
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
      (existing.status === 'active' && snap.cancelled) ||
      existing.rate !== snap.rate
    await db.atiDeal.update({
      where: { id: existing.id },
      data: {
        from: snap.from,
        to: snap.to,
        km: snap.km,
        cargo: snap.cargo,
        weightT: snap.weightT,
        // № груза биржи мог не сохраниться старым кодом — дописываем при
        // каждом съёме (прямая ссылка ati.su/loads/{cargoNumber})
        ...(snap.cargoNumber && existing.cargoNumber !== snap.cargoNumber ? { cargoNumber: snap.cargoNumber } : {}),
        loadDateFrom: snap.loadDateFrom,
        loadDateTo: snap.loadDateTo,
        rate: snap.rate,
        ...(snap.cancelled ? { status: 'cancelled', cancelReason: `Отменён на бирже: ${snap.comment ?? 'без причины'}` } : {}),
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
      cargoNumber: snap.cargoNumber,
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
      // заказ пришёл от людей (встречное принято/согласовано) — линейная
      // стадия сразу «договорились»; дозвон-шаги дальше — в журнале
      pipeline: 'agreed',
      source: trigger,
      comment: snap.comment ?? `Заказ с биржи ATI.SU, по которому АЭМЗ заключилась как перевозчик, — принят автоматически (${stamp})`,
      agreedAt: new Date(),
      ...(snap.stage === 'full' ? { docsAt: new Date() } : {}),
      createdByName: stamp,
    },
  })
  await db.atiDealEvent.create({
    data: {
      dealId: deal.id,
      kind: 'create',
      userName: stamp,
      comment: `Заказ заведён автоматически — стадия «договорились» (${snap.stage === 'full' ? 'документы обменяны, в силе' : 'предварительное'})`,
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

/** Список заказов из ATI.SU (выдача может быть массивом или объектом-обёрткой) */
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

/**
 * Заказы, где фирма — исполнитель (перевозчик): POST /v1.2/orders/search c
 * role=1. Статусы — «заявки» по смыслу раздела биржи: 0–4 (резерв → в
 * исполнении) и 5/10 (завершён). Приглашения (7) и торги (8/11) не берём —
 * это ещё не заключённые сделки; отклонённые приходят вебхуком.
 */
async function fetchAtiOrders(): Promise<Record<string, unknown>[]> {
  return normalizeOrders(
    await atiPost<unknown>('/v1.2/orders/search', {
      role: 1,
      statuses: [0, 1, 2, 3, 4, 5, 10],
      load_ids: [],
    }),
  )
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
  if (!(await atisuConfiguredAsync())) {
    const msg = 'Токен ATI.SU не задан (ATISU_TOKEN в .env или раздел «Функции» → «Токен ATI.SU») — автоприём ждёт подключения биржи; демо-канал показывает приём заявки целиком'
    await saveState({ lastSyncAt: new Date(), lastOk: false, lastTrigger: trigger, lastError: msg, lastCreated: 0, lastUpdated: 0 })
    return { ok: false, configured: false, trigger, created: 0, updated: 0, error: msg, deals: [] }
  }
  // сторож кошелька (второй рубеж после белого списка): баланс замеряется
  // не чаще раза в минуту; уменьшился — канал отключается сам (только бесплатные методы)
  const charged = await walletGuard()
  if (charged) {
    await saveState({ lastSyncAt: new Date(), lastOk: false, lastTrigger: trigger, lastError: charged, lastCreated: 0, lastUpdated: 0 })
    return { ok: false, configured: true, trigger, created: 0, updated: 0, error: charged, deals: [] }
  }
  try {
    const orders = await fetchAtiOrders()
    let created = 0
    let updated = 0
    const fresh: { id: string; from: string; to: string; cargo: string }[] = []
    for (const o of orders) {
      const snap = await mapOrderToSnapshot(o)
      if (!snap) continue
      const r = await upsertAutoDeal(snap, 'auto')
      if (r.isNew) { created += 1; fresh.push(r.deal) } else if (r.changed) updated += 1
    }
    await saveState({ lastSyncAt: new Date(), lastOk: true, lastTrigger: trigger, lastError: null, lastCreated: created, lastUpdated: updated, totalImportedIncrement: created })
    // новая заявка с биржи — мгновенно во все открытые окна платформы (WS-шина):
    // реестр заказов ATI.SU перерисовывается сам, без обновления страницы
    if (created > 0 || updated > 0) notifyLive({ type: 'ATI_DEAL_NEW' })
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
  if (!st.enabled) return
  if (!(await atisuConfiguredAsync())) return
  const periodMs = Math.max(5, st.intervalSec) * 1000
  if (st.lastSyncAt && Date.now() - st.lastSyncAt.getTime() < periodMs - 1000) return
  await runOrdersSync('auto')
}

// ---------- вебхук биржи (тема «orders») ----------

/** Структура POST-сообщения вебхука ATI.SU */
export type AtiWebhookMessage = {
  topic?: string
  is_retry?: boolean
  entities?: { entity_id?: string; action_date?: string; entity: unknown }[]
}

/**
 * Проверка подписи HMAC-SHA-256 из заголовка Authorization (аутентификация
 * вебхуков ATI.SU): строка подписания = метод + путь с параметрами + значения
 * подписанных заголовков (Date;Digest;Host) через «;», HMAC ключом hook.key,
 * результат в base64 сверяется с параметром Signature.
 */
export function verifyWebhookAuth(req: Request, key: string): boolean {
  const auth = req.headers.get('authorization') ?? ''
  // Authorization: HMAC-SHA-256 Credential=…&SignedHeaders=Date;Digest;Host&Signature=…
  const m = /^HMAC-SHA-256\s+(.+)$/.exec(auth)
  if (!m) return false
  const params = m[1]
  const signedHeaders = /SignedHeaders=([^&]+)/.exec(params)?.[1]
  const signature = /Signature=([^&\s]+)/.exec(params)?.[1]
  if (!signedHeaders || !signature) return false
  const u = new URL(req.url)
  const values = signedHeaders.split(';').map((h) => req.headers.get(h.trim().toLowerCase()) ?? '')
  const signingString = [req.method, u.pathname + u.search, values.join(';')].join('\n')
  const digest = createHmac('sha256', key).update(signingString).digest('base64')
  return digest === signature
}

/** Текущий ключ вебхука (зарегистрированная подписка) — для проверки подписи */
export async function getWebhookKey(): Promise<string | null> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  return row?.webhookKey ?? null
}

/**
 * Вебхук ATI.SU — сообщение темы «orders»: {topic, entities: [...], is_retry}
 * (или, для совместимости, одиночный заказ объектом). Сущности обрабатываются
 * по возрастанию action_date (порядок событий не гарантируется — свежие
 * состояния не должны затираться старыми), каждая сущность {load_copy, deal}
 * становится/обновляет заявку. Сообщение считается принятым ответом 2xx.
 */
export async function applyWebhookMessage(payload: unknown): Promise<{ created: number; updated: number; skipped: number; deals: UpsertResult[] }> {
  const body = (payload && typeof payload === 'object' ? payload : {}) as AtiWebhookMessage & Record<string, unknown>
  const entities = Array.isArray(body.entities) ? body.entities : null

  const results: UpsertResult[] = []
  let skipped = 0
  if (entities) {
    const sync = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
    const lastActionAt = sync?.webhookLastActionAt ? sync.webhookLastActionAt.getTime() : null
    // по возрастанию action_date: старые события применяются раньше свежих
    const rows = entities
      .filter((e) => e && typeof e === 'object')
      .map((e) => ({ e, at: e.action_date ? Date.parse(e.action_date) : Number.NaN }))
      .sort((a, b) => (Number.isNaN(a.at) ? 0 : a.at) - (Number.isNaN(b.at) ? 0 : b.at))
    let maxAt = lastActionAt
    for (const { e, at } of rows) {
      if (lastActionAt != null && Number.isFinite(at) && at < lastActionAt) {
        skipped += 1 // сообщение старше уже применённого состояния — порядок сохранён
        continue
      }
      const snap = await mapOrderToSnapshot(e.entity)
      if (!snap) { skipped += 1; continue }
      results.push(await upsertAutoDeal(snap, 'webhook'))
      if (Number.isFinite(at) && (maxAt == null || at > maxAt)) maxAt = at
    }
    if (maxAt != null && maxAt !== lastActionAt) {
      await db.atiOrderSync.upsert({
        where: { id: 'main' },
        create: { id: 'main', webhookLastActionAt: new Date(maxAt) },
        update: { webhookLastActionAt: new Date(maxAt) },
      })
    }
  } else {
    // одиночный заказ (совместимость со старым форматом и демо-отправкой)
    const single = (body.order ?? body) as unknown
    const snap = await mapOrderToSnapshot(single)
    if (!snap) throw new Error('Не удалось разобрать заказ в теле вебхука: нужны id груза, направление (from/to) и груз')
    results.push(await upsertAutoDeal(snap, 'webhook'))
  }

  const created = results.filter((r) => r.isNew).length
  const updated = results.filter((r) => !r.isNew && r.changed).length
  await saveState({
    lastSyncAt: new Date(),
    lastOk: true,
    lastTrigger: 'webhook',
    lastCreated: created,
    lastUpdated: updated,
    totalImportedIncrement: created,
    lastError: null,
  })
  // вебхук завёл заявку — платформа узнаёт мгновенно: реестр ATI.SU и «Обратные
  // рейсы» перерисовываются по событию WS-шины, без обновления страницы
  if (created > 0 || updated > 0) notifyLive({ type: 'ATI_DEAL_NEW' })
  return { created, updated, skipped, deals: results }
}

/** Одиночный заказ из вебхука → заявка (применяется к сущности или телу) */
export async function applyWebhookOrder(order: unknown): Promise<UpsertResult> {
  const r = await applyWebhookMessage(order && typeof order === 'object' && 'entities' in (order as Record<string, unknown>)
    ? order
    : { entities: [{ entity: order }] })
  const first = r.deals[0]
  return first ?? { deal: { id: '', from: '', to: '', cargo: '' }, isNew: false, changed: false }
}

// ---------- регистрация вебхука в ATI.SU ----------

export type WebhookState = {
  registered: boolean
  id: string | null
  callback: string | null
  status: string | null // created | active | verification | verification-failed | failed…
  error: string | null
  registeredAt: Date | null
  keyMasked: string | null
}

/** Состояние вебхука для UI (ключ замаскирован, сам секрет наружу не отдаётся) */
export async function getWebhookInfo(): Promise<WebhookState> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  const key = row?.webhookKey ?? null
  return {
    registered: !!row?.webhookId,
    id: row?.webhookId ?? null,
    callback: row?.webhookCallback ?? null,
    status: row?.webhookStatus ?? null,
    error: row?.webhookError ?? null,
    registeredAt: row?.webhookRegisteredAt ?? null,
    keyMasked: key ? key.slice(0, 4) + '…' + key.slice(-4) : null,
  }
}

type HookStatusResponse = {
  status?: string
  verification?: { status?: string }
  hook?: { id?: string; callback?: string; topic?: string; key?: string }
}

async function saveWebhook(patch: Record<string, unknown>): Promise<void> {
  await db.atiOrderSync.upsert({ where: { id: 'main' }, create: { id: 'main', ...patch }, update: patch })
}

/** id вебхука из заголовка Location ответа создания (…/webhooks/v1/status/<id>) */
function hookIdFromLocation(location: string | null): string | null {
  if (!location) return null
  const m = /([0-9a-f]{16,})\/?$/.exec(location)
  return m?.[1] ?? null
}

/**
 * Зарегистрировать вебхук темы «orders» в ATI.SU: POST /webhooks/v1/create
 * {subscription_type: 'normal', topic: 'orders', callback}. Биржа тут же
 * проверяет адрес GET-запросом с challenge — маршрут отвечает эхом challenge
 * (orders-webhook GET). Затем ключ подписи берётся из GET /webhooks/v1/status
 * (hook.key) и сохраняется: дальше сообщения проверяются HMAC-SHA-256.
 */
export async function registerOrdersWebhook(callbackUrl: string): Promise<WebhookState> {
  const url = (() => {
    try { return new URL(callbackUrl) } catch { return null }
  })()
  if (!url || url.protocol !== 'https:') {
    throw new Error('Адрес вебхука должен быть https:// и публично доступным (требование ATI.SU: HTTPS и публичный IPv4)')
  }
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url.hostname)) {
    throw new Error('Адрес вебхука не может быть localhost — биржа доставляет сообщения на публичный HTTPS-адрес')
  }
  const { location } = await atiPostWithHeaders<unknown>('/webhooks/v1/create', {
    subscription_type: 'normal',
    topic: 'orders',
    callback: callbackUrl,
  })
  const id = hookIdFromLocation(location)
  if (!id) {
    await saveWebhook({ webhookError: 'ATI.SU не вернул идентификатор подписки (Location)' })
    return getWebhookInfo()
  }
  // состояние + ключ подписи сообщений
  const st = await atiGet<HookStatusResponse>(`/webhooks/v1/status/${id}`)
  await saveWebhook({
    webhookId: id,
    webhookCallback: callbackUrl,
    webhookKey: st?.hook?.key ?? null,
    webhookStatus: st?.status ?? (st?.verification?.status === 'progress' ? 'verification' : 'created'),
    webhookError: st?.verification?.status === 'failed' ? 'Верификация вебхука не прошла (проверьте доступность адреса)' : null,
    webhookRegisteredAt: new Date(),
    webhookLastActionAt: null,
  })
  return getWebhookInfo()
}

/**
 * Обновить состояние вебхука из ATI.SU: без локального id — ищем среди
 * подписок контакта тему «orders» (вебхук мог быть создан в кабинете биржи
 * руками) и забираем его ключ. Удобно и после ручной регистрации.
 */
export async function refreshWebhookStatus(): Promise<WebhookState> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  if (row?.webhookId) {
    const st = await atiGet<HookStatusResponse>(`/webhooks/v1/status/${row.webhookId}`)
    await saveWebhook({
      webhookStatus: st?.status ?? row.webhookStatus,
      webhookKey: st?.hook?.key ?? row.webhookKey,
      webhookError: st?.verification?.status === 'failed' ? 'Верификация вебхука не прошла' : null,
    })
    return getWebhookInfo()
  }
  const list = await atiGet<HookStatusResponse[]>('/webhooks/v1/status')
  const own = Array.isArray(list) ? list.find((w) => w?.hook?.topic === 'orders') : null
  if (own?.hook?.id) {
    await saveWebhook({
      webhookId: own.hook.id,
      webhookCallback: own.hook.callback ?? null,
      webhookKey: own.hook.key ?? null,
      webhookStatus: own.status ?? null,
      webhookError: own.verification?.status === 'failed' ? 'Верификация вебхука не прошла' : null,
      webhookRegisteredAt: new Date(),
    })
    return getWebhookInfo()
  }
  await saveWebhook({ webhookError: 'Подписка «orders» в ATI.SU не найдена — зарегистрируйте вебхук' })
  return getWebhookInfo()
}

// ---------- демо-приём (стенд без ключа биржи) ----------

/** Демо-направления: [город погрузки, регион, город выгрузки, регион] */
const DEMO_DIRECTIONS: [string, string, string, string][] = [
  ['Москва', 'Московская обл.', 'Нижний Новгород', 'Нижегородская обл.'],
  ['Санкт-Петербург', 'Ленинградская обл.', 'Казань', 'Республика Татарстан'],
  ['Екатеринбург', 'Свердловская обл.', 'Челябинск', 'Челябинская обл.'],
  ['Самара', 'Самарская обл.', 'Волгоград', 'Волгоградская обл.'],
  ['Новосибирск', 'Новосибирская обл.', 'Омск', 'Омская обл.'],
]
/** Координаты демо-городов (центры): тест вебхука сеет их в кэш процесса
 *  вместе с именами, чтобы демо-сделка выглядела как настоящая и не ходила
 *  в словарь ATI за несуществующими кодами 900001/900002 */
const DEMO_CITY_GEO: Record<string, { lat: number; lng: number }> = {
  'Москва': { lat: 55.7558, lng: 37.6173 },
  'Нижний Новгород': { lat: 56.3269, lng: 44.0059 },
  'Санкт-Петербург': { lat: 59.9423, lng: 30.3064 },
  'Казань': { lat: 55.7963, lng: 49.1088 },
  'Екатеринбург': { lat: 56.8389, lng: 60.6057 },
  'Челябинск': { lat: 55.1602, lng: 61.4026 },
  'Самара': { lat: 53.1959, lng: 50.1002 },
  'Волгоград': { lat: 48.708, lng: 44.5153 },
  'Новосибирск': { lat: 55.0302, lng: 82.9204 },
  'Омск': { lat: 54.9885, lng: 73.3242 },
}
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
    // демо-заказ без биржи — № груза не существует, прямой ссылки нет
    cargoNumber: null,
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
  notifyLive({ type: 'ATI_DEAL_NEW' })
  return r
}

/**
 * Тест вебхука: сообщение ТЕХ ЖЕ формы, что присылает биржа
 * ({topic: 'orders', entities: [{entity: {load_copy, deal}}]}), прогоняется
 * через applyWebhookMessage — проверяется весь путь продакшн-канала
 * (разбор сущности, маппинг, заведение заявки) без ключа биржи.
 */
export async function testWebhookMessage(): Promise<{ created: number; updated: number; skipped: number; deal: UpsertResult['deal'] }> {
  const d = DEMO_DIRECTIONS[Math.floor(Math.random() * DEMO_DIRECTIONS.length)]
  const km = 280 + Math.floor(Math.random() * 1200)
  const rate = Math.round((km * (44 + Math.random() * 16)) / 100) * 100
  const tomorrow = new Date(Date.now() + 86400000)
  const iso = (dt: Date) => dt.toISOString().slice(0, 10) + 'T00:00:00Z'
  const id = `webhook-test-${Date.now()}`
  const entity = {
    load_copy: {
      id,
      load_number: `ATI000${50000 + Math.floor(Math.random() * 9999)}`,
      distance: km,
      true_price: rate,
      first_date: iso(tomorrow),
      last_date: iso(new Date(tomorrow.getTime() + 86400000)),
      note: 'Тент, задняя загрузка',
      loading: {
        city_id: 900001,
        loading_cargos: [{ name: DEMO_CARGO[Math.floor(Math.random() * DEMO_CARGO.length)], weight: 18, volume: 60 }],
      },
      unloading: { city_id: 900002 },
    },
    deal: {
      deal_id: id,
      load_id: id,
      status: 0,
      deal_kind: 32, // встречное предложение приняли — заказ ушёл в «Заявки» биржи
      payment: { rates: [{ rate, rate_type: 0, currency: 1, active: true, vat_percent: 22 }] },
      customer: {
        name: DEMO_FIRMS[Math.floor(Math.random() * DEMO_FIRMS.length)],
        contact: { name: 'Пётр', surname: 'Смирнов', phone: '+7 900 000-00-00' },
      },
      points: [
        { point_type: 1, city_id: 900001, address: 'ул. Заводская, 1', participant_name: d[0] },
        { point_type: 2, city_id: 900002, address: 'ул. Складская, 2', participant_name: d[2] },
      ],
    },
  }
  // названия городов для демо-точек не идут в словарь (нет ключа) — сеем их
  // в кэш процесса ВМЕСТЕ С КООРДИНАТАМИ (иначе resolveCityGeos считает город
  // нерешённым и ходит в словарь ATI). Коды 900001/900002 — ЗАВЕДОМО
  // НЕСУЩЕСТВУЮЩИЕ в словаре ATI: раньше демо занимало коды 1 и 2 (реальные
  // города ATI) и портило кэш процесса и БД неверными именами
  cityMemory.set(900001, d[0])
  cityMemory.set(900002, d[2])
  const g1 = DEMO_CITY_GEO[d[0]]
  const g2 = DEMO_CITY_GEO[d[2]]
  if (g1) cityGeoMemory.set(900001, g1)
  if (g2) cityGeoMemory.set(900002, g2)
  const msg: AtiWebhookMessage = {
    topic: 'orders',
    is_retry: false,
    entities: [{ entity_id: id, action_date: new Date().toISOString(), entity }],
  }
  const r = await applyWebhookMessage(msg)
  if (r.created > 0) notifyLive({ type: 'ATI_DEAL_NEW' })
  const deal = r.deals[0]?.deal ?? { id: '', from: d[0], to: d[2], cargo: String(entity.load_copy.loading.loading_cargos[0].name ?? '') }
  return { created: r.created, updated: r.updated, skipped: r.skipped, deal }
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
