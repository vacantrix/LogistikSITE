// Грузы с закрытых площадок ATI.SU — бесплатный канал платформы.
//
// Фирма состоит в закрытых группах (персональных площадках) других грузовла-
// дельцев; ATI.SU разрешает по ним доступ по API: GET /gw/search_loads/
// integration/v1/loads/search/by-boards возвращает грузы этих площадок.
// Общая биржа в поиск не входит. Проверено живым токеном: чтение всех страниц
// (сотни грузов) НЕ списывает денег — баланс до и после не меняется.
//
// Поэтому канал платформы «грузы с площадок»:
//   — съём по расписанию runBoardsSync() (по умолчанию раз в 3 мин): выдача
//     запоминается ATI на 15 минут (skip=0 читает заново, skip>0 листает
//     запомненное), чаще дёргать смысла нет;
//   — страховка кошелька: перед съёмом и после него читается баланс
//     GET /v1.0/balance; если после съёма баланс УМЕНЬШИЛСЯ — ATI начал
//     списывать за канал, съём отключается сам и пишет ошибку (пользователь
//     не платит из кармана молча);
//   — каждый груз хранится снимком (AtiBoardLoad): исчез из выдачи — помечает-
//     ся «снят с площадки» (removedAt), история не пропадает;
//   — «Взять в заявки» (claimBoardLoad) — логист видит груз и создаёт заявку
//     AtiDeal с source='board' (значок «с площадки»): дальнейший путь заявки
//     обычный — документы → в силу → назначить водителя.
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { atiGet, atisuConfiguredAsync } from './client'
import { walletGuard } from './charge-guard'
import { searchLoadsByBoards, getCarTypesMap, getGwDictionary } from './free'
import { matchBodyToCatalog, staticLoadTypeMap } from './filter-taxonomy'
import { resolveCityGeos } from './orders'
import type { AtiBoardLoad } from './types'

// ---------- состояние канала площадок ----------

export type BoardsState = {
  enabled: boolean
  /** интервал съёма, с (минимум 60: выдача ATI запоминается на 15 минут) */
  intervalSec: number
  lastSyncAt: Date | null
  lastOk: boolean
  lastError: string | null
  /** грузов в последнем съёме */
  seen: number
  /** снято с площадок за последний съём */
  removed: number
  /** всего заведено грузов с площадок с начала работы канала */
  totalImported: number
  /** баланс ATI.SU после последнего съёма — доказательство бесплатности */
  balanceRub: number | null
  /** ATI списал деньги — канал отключён автоматически (страховка кошелька) */
  charged: boolean
}

const DEFAULTS: BoardsState = {
  enabled: false,
  intervalSec: 180,
  lastSyncAt: null,
  lastOk: false,
  lastError: null,
  seen: 0,
  removed: 0,
  totalImported: 0,
  balanceRub: null,
  charged: false,
}

export async function getBoardsState(): Promise<BoardsState> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  if (!row) return { ...DEFAULTS }
  return {
    enabled: row.boardsEnabled,
    intervalSec: row.boardsIntervalSec,
    lastSyncAt: row.boardsLastSyncAt,
    lastOk: row.boardsLastOk,
    lastError: row.boardsLastError,
    seen: row.boardsSeen,
    removed: row.boardsRemoved,
    totalImported: row.boardsTotalImported,
    balanceRub: row.boardsBalanceRub,
    charged: row.boardsCharged,
  }
}

/** Настройки канала площадок: вкл/выкл и интервал съёма */
export async function setBoardsSettings(patch: { enabled?: boolean; intervalSec?: number }): Promise<BoardsState> {
  const data: Record<string, unknown> = {}
  if (typeof patch.enabled === 'boolean') {
    data.boardsEnabled = patch.enabled
    if (patch.enabled) data.boardsCharged = false // включение вручную снимает блок-ошибку списания
  }
  if (typeof patch.intervalSec === 'number' && Number.isFinite(patch.intervalSec)) {
    data.boardsIntervalSec = Math.min(3600, Math.max(60, Math.round(patch.intervalSec)))
  }
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    create: { id: 'main', ...data },
    update: data,
  })
  return getBoardsState()
}

// ---------- справочник площадок ----------

export type BoardInfo = { id: string; name: string; contentCount: number }

let boardsCache: { at: number; boards: BoardInfo[] } | null = null
const BOARDS_TTL_MS = 10 * 60 * 1000

/** Площадки контакта (GET /v2/boards/public/boards/list): закрытые группы,
 *  где состоит фирма. Кэш на 10 минут. */
export async function listBoards(): Promise<BoardInfo[]> {
  if (boardsCache && Date.now() - boardsCache.at < BOARDS_TTL_MS) return boardsCache.boards
  const raw = await atiGet<{ content?: unknown[] } | unknown[]>('/v2/boards/public/boards/list')
  const list = Array.isArray(raw) ? raw : (raw?.content ?? [])
  const boards: BoardInfo[] = []
  for (const b of list) {
    if (!b || typeof b !== 'object') continue
    const o = b as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id : null
    if (!id) continue
    boards.push({
      id,
      name: typeof o.name === 'string' ? o.name.trim() : 'Площадка',
      contentCount: typeof o.content_count === 'number' ? o.content_count : 0,
    })
  }
  boardsCache = { at: Date.now(), boards }
  return boards
}

// ---------- нормализация груза выдачи ----------

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

function digits(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const d = Number(s.replace(/\D/g, ''))
  return Number.isFinite(d) && d > 0 ? d : null
}

function boolOf(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v
  if (v === 1) return true
  if (v === 0) return false
  return null
}

// Словари по ИНСТРУКЦИИ метода by-boards (ссылки dict: в документации):
//   truck.body_types           → GET /gw/dictionaries/v1/cartypes
//   body_loading/unloading.types → GET /gw/dictionaries/v1/load_type
//   cargos[].name_id           → GET /gw/dictionaries/v1/cargo_typ
//   cargos[].packaging.type    → GET /gw/dictionaries/v1/pack_types
// Кэш 24 часа; при недоступности живого словаря срабатывает статический
// официальный набор из filter-taxonomy (те же коды и имена).
let cartypesMap: Map<number, string> | null = null
let cartypesAt = 0

async function getCartypesMap(): Promise<Map<number, string>> {
  if (cartypesMap && Date.now() - cartypesAt < 24 * 3600 * 1000) return cartypesMap
  try {
    const m = await getCarTypesMap()
    if (m.size > 0) {
      cartypesMap = m
      cartypesAt = Date.now()
    }
  } catch {
    // недоступен — фильтры работают по кодам bodyIds
  }
  return cartypesMap ?? new Map()
}

let loadTypeMap: Map<number, string> | null = null
let loadTypeAt = 0

async function getLoadTypeMap(): Promise<Map<number, string>> {
  if (loadTypeMap && Date.now() - loadTypeAt < 24 * 3600 * 1000) return loadTypeMap
  const m = new Map<number, string>()
  try {
    for (const it of await getGwDictionary('load_type')) m.set(it.id, it.name)
  } catch {
    // недоступен — ниже статический официальный набор
  }
  if (m.size > 0) {
    loadTypeMap = m
    loadTypeAt = Date.now()
    return m
  }
  return staticLoadTypeMap()
}

let cargoTypMap: Map<number, string> | null = null
let cargoTypAt = 0

async function getCargoTypMap(): Promise<Map<number, string>> {
  if (cargoTypMap && Date.now() - cargoTypAt < 24 * 3600 * 1000) return cargoTypMap
  const m = new Map<number, string>()
  try {
    for (const it of await getGwDictionary('cargo_typ')) m.set(it.id, it.name)
  } catch {
    // недоступен — сырая строка грузовладельца
  }
  if (m.size > 0) {
    cargoTypMap = m
    cargoTypAt = Date.now()
  }
  return m
}

/** Код способа «гидроборт» в словаре load_type (+ типы гидроборта:
 *  электрический/гидравлический/пневматический/дизельный компрессор) */
const HYDROLIFT_CODES = new Set([256, 16384, 32768, 131072, 262144])

/** Снимок груза площадки → поля строки AtiBoardLoad. Все пути — по
 *  официальной модели cargoes.on_boards (документация by-boards). */
async function mapBoardLoad(c: AtiBoardLoad, boardNameById: Map<string, string>): Promise<{
  loadId: string
  atiId: number | null
  cargoNumber: string | null
  boardId: string | null
  boardName: string | null
  boardIds: string | null
  from: string
  fromRegion: string | null
  fromLat: number | null
  fromLng: number | null
  to: string
  toRegion: string | null
  toLat: number | null
  toLng: number | null
  km: number | null
  bodies: string | null
  bodyIds: string | null
  loadingTypes: string | null
  loadingAll: boolean | null
  koniki: boolean | null
  roadTrain: boolean | null
  airSuspension: boolean | null
  roundTrip: boolean | null
  partialLoad: boolean | null
  adr: number | null
  tempFrom: number | null
  tempTo: number | null
  tir: boolean | null
  cmr: boolean | null
  t1: boolean | null
  medicalCard: boolean | null
  hydrolift: boolean | null
  pallets: number | null
  lengthM: number | null
  widthM: number | null
  heightM: number | null
  prepayPct: number | null
  prepayFuel: boolean | null
  loadType: string | null
  trucksCount: number | null
  teamDriving: boolean | null
  cargo: string
  weightT: number | null
  volumeM3: number | null
  loadDateFrom: string | null
  loadDateTo: string | null
  rate: number | null
  rateNoVat: number | null
  cashRate: number | null
  onCard: boolean | null
  payMode: string | null
  payDelayDays: number | null
  auctionId: string | null
  reservation: boolean | null
  perKm: number | null
  payment: string | null
  note: string | null
  offerCount: number | null
} | null> {
  const loading = c.route?.loading
  const unloading = c.route?.unloading
  const loadCity = loading?.city_id
  const unloadCity = unloading?.city_id
  if (typeof loadCity !== 'number' || typeof unloadCity !== 'number') return null
  const [geos, cartypes, loadTypes, cargoTyp] = await Promise.all([
    resolveCityGeos([loadCity, unloadCity]),
    getCartypesMap(),
    getLoadTypeMap(),
    getCargoTypMap(),
  ])

  const cargos = loading?.cargos ?? []
  // наименование груза: каноничный тип из официального словаря cargo_typ
  // по name_id (dict-ссылка документации) — фильтр «Наименование груза»
  // говорит на языке каталога биржи; без кода — сырая строка грузовладельца
  const cargoNames = [...new Set(cargos.map((x) => {
    if (typeof x?.name_id === 'number' && cargoTyp.has(x.name_id)) return cargoTyp.get(x.name_id)!
    return typeof x?.name === 'string' && x.name.trim() ? x.name.trim() : null
  }).filter((n): n is string => !!n))]
  let weightT: number | null = null
  let volumeM3: number | null = null
  let pallets: number | null = null
  let lengthM: number | null = null
  let widthM: number | null = null
  let heightM: number | null = null
  for (const g of cargos) {
    // вес: type «kilos» — килограммы (переводим в тонны), иначе тонны
    let w = num(g?.weight?.quantity)
    if (w != null && g?.weight?.type === 'kilos') w = w / 1000
    if (w != null) weightT = (weightT ?? 0) + w
    const v = num(g?.volume?.quantity)
    if (v != null) volumeM3 = (volumeM3 ?? 0) + v
    // палеты — упаковка «палетты» (pack_types, код 4) с количеством
    if (g?.packaging?.type === 4) {
      const q = num(g.packaging.quantity)
      if (q != null) pallets = (pallets ?? 0) + q
    }
    // габариты груза — cargos[].sizes (как в поиске биржи), берём максимум
    const l = num(g?.sizes?.length?.value)
    if (l != null) lengthM = Math.max(lengthM ?? 0, l)
    const wd = num(g?.sizes?.width?.value)
    if (wd != null) widthM = Math.max(widthM ?? 0, wd)
    const h = num(g?.sizes?.height?.value)
    if (h != null) heightM = Math.max(heightM ?? 0, h)
  }

  // ——— ТИПЫ КУЗОВА: truck.body_types — коды официального словаря
  // /gw/dictionaries/v1/cartypes (100=контейнер, 200=тентованный,
  // 300=рефрижератор, 400=изотермический…) ———
  const bodyTypeIds = Array.isArray(c.truck?.body_types) ? c.truck.body_types : []
  const bodyNames = bodyTypeIds
    .map((id) => cartypes.get(id) ?? null)
    .filter((x): x is string => !!x)
  const bodies = bodyNames.length > 0
    ? bodyNames.join(', ')
    : null

  // ——— СПОСОБЫ ПОГРУЗКИ/РАЗГРУЗКИ: truck.body_loading.types +
  // truck.body_unloading.types — коды официального словаря load_type
  // (1=верхняя, 2=боковая, 4=задняя, 8=с полной растентовкой, 256=гидроборт…) ———
  const loadingTypeIds = [
    ...(Array.isArray(c.truck?.body_loading?.types) ? c.truck.body_loading.types : []),
    ...(Array.isArray(c.truck?.body_unloading?.types) ? c.truck.body_unloading.types : []),
  ]
  const loadingTypeNames = [...new Set(loadingTypeIds
    .map((id) => loadTypes.get(id) ?? null)
    .filter((x): x is string => !!x))]

  // гидроборт — код 256 в способах погрузки/разгрузки (+ типы гидроборта)
  const hydrolift = loadingTypeIds.some((id) => HYDROLIFT_CODES.has(id))

  // догруз: load_type «ftl» — груз отдельной машиной (догруз невозможен),
  // «dont-care» — не важно (готовы к догрузу) — по описанию модели
  const partialLoad = c.truck?.load_type != null ? c.truck.load_type !== 'ftl' : null

  // ставка: заголовок биржи — безнал с НДС; есть и без НДС, и наличные
  const rate = num(c.payment?.rate_with_vat) ?? num(c.payment?.rate_without_vat) ?? null
  const km = num(c.distance)

  const boardIdsAll = (c.boards ?? []).map((b) => b.id).filter((x): x is string => !!x)
  const firstBoard = boardIdsAll[0] ?? null

  return {
    loadId: c.cargo_id,
    atiId: num(c.ati_id) ?? digits(c.cargo_number),
    cargoNumber: c.cargo_number ?? null,
    boardId: firstBoard,
    boardName: firstBoard ? boardNameById.get(firstBoard) ?? null : null,
    boardIds: boardIdsAll.length > 0 ? boardIdsAll.join(',') : null,
    from: geos.get(loadCity)?.name ?? `Город ${loadCity}`,
    fromRegion: null,
    fromLat: geos.get(loadCity)?.lat ?? null,
    fromLng: geos.get(loadCity)?.lng ?? null,
    to: geos.get(unloadCity)?.name ?? `Город ${unloadCity}`,
    toRegion: null,
    toLat: geos.get(unloadCity)?.lat ?? null,
    toLng: geos.get(unloadCity)?.lng ?? null,
    km,
    bodies,
    bodyIds: bodyTypeIds.length > 0 ? bodyTypeIds.join(',') : null,
    loadingTypes: loadingTypeNames.length > 0 ? loadingTypeNames.join(', ') : null,
    loadingAll: boolOf(c.truck?.body_loading?.is_all_required),
    // требования к машине — truck.requirements (модель cargoes.on_boards)
    koniki: boolOf(c.truck?.requirements?.logging_truck),
    roadTrain: boolOf(c.truck?.requirements?.road_train),
    airSuspension: boolOf(c.truck?.requirements?.air_suspension),
    teamDriving: boolOf(c.truck?.requirements?.team_driving),
    roundTrip: boolOf(c.route?.is_round_trip),
    partialLoad,
    // класс опасности — truck.adr (НЕ adr_types: того поля в модели нет)
    adr: num(c.truck?.adr),
    tempFrom: num(c.truck?.temperature?.from),
    tempTo: num(c.truck?.temperature?.to),
    // разрешения — truck.documents
    tir: boolOf(c.truck?.documents?.tir),
    cmr: boolOf(c.truck?.documents?.cmr),
    t1: boolOf(c.truck?.documents?.t1),
    medicalCard: boolOf(c.truck?.documents?.medical_card),
    hydrolift,
    pallets,
    lengthM,
    widthM,
    heightM,
    prepayPct: num(c.payment?.prepayment?.percent),
    prepayFuel: boolOf(c.payment?.prepayment?.using_fuel),
    loadType: c.truck?.load_type ?? null,
    trucksCount: num(c.truck?.trucks_count),
    cargo: cargoNames.slice(0, 2).join(', ') || 'Груз с площадки',
    weightT,
    volumeM3,
    loadDateFrom: loading?.dates?.first_date ?? null,
    loadDateTo: loading?.dates?.last_date ?? unloading?.dates?.first_date ?? null,
    rate,
    rateNoVat: num(c.payment?.rate_without_vat),
    cashRate: num(c.payment?.cash),
    onCard: boolOf(c.payment?.on_card),
    payMode: c.payment?.payment_mode?.type ?? null,
    payDelayDays: num(c.payment?.payment_mode?.payment_delay_days),
    auctionId: c.payment?.type === 'auction' ? c.payment?.auction_id ?? null : null,
    reservation: (c.boards ?? []).some((b) => b.reservation_enabled === true) ? true : null,
    perKm: rate != null && km != null && km > 0 ? Math.round(rate / km) : null,
    payment: c.payment?.type ?? null,
    note: c.note ?? null,
    offerCount: num(c.offer_count),
  }
}

// ---------- съём ----------

export type BoardsSyncResult = {
  ok: boolean
  skipped: boolean
  created: number
  updated: number
  seen: number
  removed: number
  balanceBefore: number | null
  balanceAfter: number | null
  charged: boolean
  error: string | null
}

async function readBalance(): Promise<number | null> {
  try {
    return await atiGet<number>('/v1.0/balance')
  } catch {
    return null // баланс недоступен — съём не блокируем, проверку пропускаем
  }
}

/** Съём грузов с закрытых площадок. Бесплатность — со страховкой: баланс
 *  читается до и после; уменьшился — канал отключается сам.
 *
 * ПАРАЛЛЕЛЬНЫЕ ЗАПУСКИ НЕ ГОНЯЮТСЯ ЗА ОДНИ СТРОКИ: кнопку «Подключить и
 * запустить», серверный таймер (тик 60 с) и скрипт ati:connect никто не
 * запрещает запустить одновременно — вызовы в одном процессе объединяются
 * в один съём (каждый ждёт и получает один и тот же итог), а createMany со
 * skipDuplicates терпит и параллельный процесс (скрипт из консоли). */
let boardsSyncInFlight: Promise<BoardsSyncResult> | null = null

export async function runBoardsSync(trigger: 'manual' | 'auto'): Promise<BoardsSyncResult> {
  if (boardsSyncInFlight) return boardsSyncInFlight
  const run = runBoardsSyncInner(trigger).finally(() => {
    boardsSyncInFlight = null
  })
  boardsSyncInFlight = run
  return run
}

async function runBoardsSyncInner(trigger: 'manual' | 'auto'): Promise<BoardsSyncResult> {
  const res: BoardsSyncResult = {
    ok: false, skipped: false, created: 0, updated: 0, seen: 0, removed: 0,
    balanceBefore: null, balanceAfter: null, charged: false, error: null,
  }
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  if (trigger === 'auto' && !row?.boardsEnabled) {
    res.skipped = true
    return res
  }
  if (!(await atisuConfiguredAsync())) {
    res.error = 'Токен ATI.SU не задан — канал площадок не работает (раздел «Функции» → «Токен ATI.SU»)'
    await saveBoardsSync(res, trigger)
    return res
  }

  // сторож кошелька (второй рубеж после белого списка): замер не чаще
  // раза в минуту, уменьшился — канал отключается сам
  const chargedMsg = await walletGuard()
  if (chargedMsg) {
    res.error = chargedMsg
    await saveBoardsSync(res, trigger)
    return res
  }

  const balanceBefore = await readBalance()
  res.balanceBefore = balanceBefore

  try {
    // выдача: страницы по 100 до полной выборки (skip+take ≤ 10000)
    const seenRaw = new Map<string, AtiBoardLoad>()
    let total = 0
    for (let skip = 0; skip < 9_900; skip += 100) {
      const page = await searchLoadsByBoards({ skip, take: 100 })
      total = page.total
      for (const c of page.cargos ?? []) seenRaw.set(c.cargo_id, c)
      if (seenRaw.size >= total || (page.cargos ?? []).length === 0) break
    }

    // названия площадок (для карточек: «груз с площадки такой-то»)
    const boards = await listBoards().catch(() => [] as BoardInfo[])
    const boardNameById = new Map(boards.map((b) => [b.id, b.name]))

    // записываем/обновляем снимки: новые — сразу пачкой, существующие —
    // ПОЛНЫМИ данными каждого съёма (mapBoardLoad читает богатую модель
    // cargoes.on_boards; писать «только изменённое» нельзя — при расширении
    // mapping'а старые строки остались бы с полями прошлой версии)
    const now = new Date()
    const existing = await db.atiBoardLoad.findMany({ select: { loadId: true } })
    const existingIds = new Set(existing.map((e) => e.loadId))
    const toCreate: Parameters<typeof db.atiBoardLoad.createMany>[0]['data'] = []
    const toUpdate: { loadId: string; data: NonNullable<Awaited<ReturnType<typeof mapBoardLoad>>> }[] = []
    for (const c of seenRaw.values()) {
      const data = await mapBoardLoad(c, boardNameById)
      if (!data) continue
      if (!existingIds.has(data.loadId)) {
        toCreate.push({ ...data, seenAt: now })
      } else {
        toUpdate.push({ loadId: data.loadId, data })
      }
    }
    // съём не терпит параллельного процесса (скрипт ati:connect из консоли
    // против таймера сервера): пачка вставок может упереться в чужие строки.
    // Пробуем createMany, при конфликте вставляем построчно — чужие строки
    // пропускаются молча, «новыми» считаем только реально вставленные,
    // счётчик грузов не завышается гонкой
    if (toCreate.length > 0) {
      try {
        const inserted = await db.atiBoardLoad.createMany({ data: toCreate })
        res.created += inserted.count
      } catch {
        for (const row of toCreate) {
          const okRow = await db.atiBoardLoad.create({ data: row }).then(() => true).catch(() => false)
          if (okRow) res.created++
        }
      }
    }
    for (const u of toUpdate) {
      await db.atiBoardLoad.update({ where: { loadId: u.loadId }, data: { ...u.data, seenAt: now, removedAt: null } })
      res.updated++
    }
    res.seen = seenRaw.size

    // грузы, исчезнувшие из выдачи — «сняты с площадки»
    const live = await db.atiBoardLoad.findMany({ where: { removedAt: null }, select: { loadId: true } })
    const seenIds = new Set(seenRaw.keys())
    for (const l of live) {
      if (!seenIds.has(l.loadId)) {
        await db.atiBoardLoad.update({ where: { loadId: l.loadId }, data: { removedAt: now } })
        res.removed++
      }
    }

    // страховка кошелька: списаний быть не должно; если баланс уменьшился —
    // канал выключаем сами и честно пишем ошибку (пользователь не платит молча)
    const balanceAfter = await readBalance()
    res.balanceAfter = balanceAfter
    if (balanceBefore != null && balanceAfter != null && balanceAfter < balanceBefore - 0.005) {
      res.charged = true
      res.error = `ATI.SU списал ${ (balanceBefore - balanceAfter).toFixed(2) } ₽ за канал площадок — съём автоматически отключён. Проверьте тарификацию в ATI.SU, прежде чем включать снова`
      await db.atiOrderSync.update({
        where: { id: 'main' },
        data: { boardsEnabled: false, boardsCharged: true },
      })
    } else {
      res.ok = true
    }
  } catch (e) {
    res.error = e instanceof Error ? e.message : String(e)
  }

  await saveBoardsSync(res, trigger)
  return res
}

async function saveBoardsSync(res: BoardsSyncResult, trigger: 'manual' | 'auto'): Promise<void> {
  const base: Record<string, unknown> = {
    boardsLastSyncAt: new Date(),
    boardsLastOk: res.ok,
    boardsLastError: res.error,
    boardsSeen: res.seen,
    boardsRemoved: res.removed,
    boardsBalanceRub: res.balanceAfter,
  }
  if (res.skipped) delete base.boardsLastSyncAt
  const inc = Math.max(0, res.created)
  await db.atiOrderSync.upsert({
    where: { id: 'main' },
    // create — литерал (инкремент в create недопустим), update — приращение
    create: { id: 'main', ...base, boardsTotalImported: inc },
    update: {
      ...base,
      ...(inc > 0 ? { boardsTotalImported: { increment: inc } } : {}),
    },
  })
}

/** Тик фонового таймера: съём работает только при включённом канале */
export async function boardsTick(): Promise<void> {
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  if (!row?.boardsEnabled) return
  const last = row.boardsLastSyncAt?.getTime() ?? 0
  const interval = (row.boardsIntervalSec || 180) * 1000
  if (Date.now() - last < interval - 5_000) return
  await runBoardsSync('auto')
}

// ---------- заявка из груза площадки ----------

/** «Взять груз с площадки в заявки»: создаёт AtiDeal с source='board'
 *  (значок «с площадки» в реестре). Линейная стадия — «ВЗЯТА» (pipeline='new'):
 *  взятие груза только начинает работу по заявке — дальше дозвон,
 *  «связались» и «договорились» (шаги в журнале AtiDealEvent); заявка
 *  сразу закрепляется за логистом (изоляция профилей). */
export async function claimBoardLoad(loadId: string, actor: { id: string; fullName: string }): Promise<{ dealId: string }> {
  const load = await db.atiBoardLoad.findUnique({ where: { loadId } })
  if (!load) throw new Error('Груз с площадки не найден — обновите список')

  const existing = await db.atiDeal.findUnique({ where: { loadId } })
  if (existing && existing.status === 'active') {
    throw new Error(existing.ownerId && existing.ownerId !== actor.id
      ? `Груз уже в заявках — их ведёт ${existing.ownerName ?? 'другой логист'}`
      : 'Груз уже в заявках')
  }

  const boardNote = load.boardName ? `с площадки «${load.boardName}»` : 'с закрытой площадки ATI.SU'
  const data = {
    loadId,
    atiId: load.atiId,
    // № груза площадки («OSX…») — прямая ссылка ati.su/loads/{cargoNumber}
    cargoNumber: load.cargoNumber,
    from: load.from,
    fromRegion: load.fromRegion,
    to: load.to,
    toRegion: load.toRegion,
    km: load.km,
    bodies: load.bodies,
    bodyIds: load.bodyIds,
    loadingTypes: load.loadingTypes,
    loadingAll: load.loadingAll,
    koniki: load.koniki,
    roadTrain: load.roadTrain,
    airSuspension: load.airSuspension,
    roundTrip: load.roundTrip,
    partialLoad: load.partialLoad,
    adr: load.adr,
    tempFrom: load.tempFrom,
    tempTo: load.tempTo,
    tir: load.tir,
    cmr: load.cmr,
    t1: load.t1,
    medicalCard: load.medicalCard,
    hydrolift: load.hydrolift,
    pallets: load.pallets,
    lengthM: load.lengthM,
    widthM: load.widthM,
    heightM: load.heightM,
    prepayPct: load.prepayPct,
    prepayFuel: load.prepayFuel,
    loadType: load.loadType,
    trucksCount: load.trucksCount,
    teamDriving: load.teamDriving,
    boardIds: load.boardIds,
    reservation: load.reservation,
    rateNoVat: load.rateNoVat,
    cashRate: load.cashRate,
    onCard: load.onCard,
    payMode: load.payMode,
    payDelayDays: load.payDelayDays,
    auctionId: load.auctionId,
    cargo: load.cargo,
    weightT: load.weightT,
    volumeM3: load.volumeM3,
    loadDateFrom: load.loadDateFrom,
    loadDateTo: load.loadDateTo,
    rate: load.rate,
    perKm: load.perKm,
    payment: load.payment,
    // грузовладелец по API не раскрывается (контакты — платные): заявка честно
    // подписана площадкой, на которой висит груз; имя фирмы уточнит логист
    carrierFirm: `Площадка «${load.boardName ?? 'ATI.SU'}»`,
    carrierRating: null,
    contactName: null,
    contactPhone: null,
    stage: 'preliminary',
    status: 'active',
    // ВЗЯТА: линейный пайплайн стартует с начала — до дозвона и
    // договорённости; стадия согласования поднимется шагом «договорились»
    pipeline: 'new',
    source: 'board',
    comment: load.note ? `${load.note} · груз ${boardNote}` : `Груз ${boardNote}`,
    cancelReason: null,
    docsAt: null,
    agreedAt: new Date(),
    ownerId: actor.id,
    ownerName: actor.fullName,
  }
  const deal = existing
    ? await db.atiDeal.update({ where: { loadId }, data })
    : await db.atiDeal.create({ data })

  // первый шаг журнала: груз взят с площадки — заявка «взята» (работа не начата)
  await db.atiDealEvent.create({
    data: {
      dealId: deal.id,
      kind: 'claim',
      userName: actor.fullName,
      comment: `Груз ${boardNote} взят в заявки — стадия «взята», работа не начата`,
    },
  })

  await audit({
    actorRole: 'logist',
    actorName: actor.fullName,
    object: 'ati_deal',
    objectId: deal.id,
    field: 'board_claim',
    became: `${load.from} → ${load.to} · ${boardNote}`,
    comment: `Груз с закрытой площадки взят в заявки (бесплатный канал ATI.SU)`,
  })
  return { dealId: deal.id }
}
