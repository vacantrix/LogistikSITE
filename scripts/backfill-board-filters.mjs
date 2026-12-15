// Разовая досъёмка: заполнить новые поля фильтров у существующих грузов
// площадок (bodyIds, loadingTypes, koniki, adr, габариты, догруз, палеты,
// предоплата, экипаж) живым запросом к ATI.SU. Запуск:
//   DATABASE_URL="file:$(pwd)/db/custom.db" node --env-file=.env scripts/backfill-board-filters.mjs
import { PrismaClient } from '../src/generated/kontur-client/index.js'

const db = new PrismaClient()
const BASE = process.env.ATISU_API_BASE ?? 'https://api.ati.su'
const TOKEN = process.env.ATISU_TOKEN ?? ''
const UA = process.env.ATISU_USER_AGENT ?? 'ati_integrator_api-panda-portal'

if (!TOKEN) {
  console.error('ATISU_TOKEN не задан')
  process.exit(1)
}

let lastSend = 0
async function atiGet(path) {
  const wait = lastSend + 150 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastSend = Date.now()
  let backoff = 100
  for (let i = 0; i < 6; i++) {
    const res = await fetch(BASE + path, {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/json',
        'User-Agent': UA,
      },
    })
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, backoff))
      backoff *= 2
      continue
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return await res.json()
  }
  throw new Error('429: слишком много запросов')
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v) => (typeof v === 'boolean' ? v : v === 1 ? true : v === 0 ? false : null)
const norm = (s) => {
  const a = {
    тент: 'тентованный', бортовая: 'бортовой', изотерм: 'изотермический',
    цельнометалл: 'цельнометалл.', контейнерная: 'контейнер',
    бетоносмеситель: 'бетоновоз', металловоз: 'ломовоз',
  }
  return a[(s ?? '').toLowerCase()] ?? s
}

async function main() {
  // словари: кузова грузов (marshak) + типы загрузки + наименования грузов
  const [marshakRaw, ltRaw, cargoRaw] = await Promise.all([
    atiGet('/gw/marshak/v1/dictionaries/cartypes'),
    atiGet('/v1.0/dictionaries/loadingTypes'),
    atiGet('/v1.0/dictionaries/cargoTypes'),
  ])
  const marshak = new Map()
  for (const it of marshakRaw ?? []) marshak.set(it.dictionary_item_id, it.attributes?.car_type)
  const loadingTypes = new Map()
  for (const it of ltRaw ?? []) loadingTypes.set(it.Id, String(it.Name ?? '').trim())
  const cargoTypes = new Map()
  for (const it of cargoRaw ?? []) cargoTypes.set(it.Id, String(it.Name ?? '').trim())
  console.log(`словари: marshak=${marshak.size}, loadingTypes=${loadingTypes.size}, cargoTypes=${cargoTypes.size}`)

  // все живые страницы выдачи
  const seen = new Map()
  for (let skip = 0; skip < 9900; skip += 100) {
    const page = await atiGet(`/gw/search_loads/integration/v1/loads/search/by-boards?skip=${skip}&take=100`)
    for (const c of page?.cargos ?? []) seen.set(c.cargo_id, c)
    if (!page?.cargos?.length || seen.size >= (page?.total ?? 0)) break
  }
  console.log(`живой съём: ${seen.size} грузов`)

  let updated = 0
  let withBodies = 0
  let withLoadings = 0
  let withCargoType = 0
  for (const c of seen.values()) {
    const truck = c.truck ?? {}
    // кузова: marshak dictionary_item_id → имя каталога фильтров
    const bodyIds = Array.isArray(truck.body_types) ? truck.body_types : []
    const bodyNames = bodyIds.map((id) => norm(marshak.get(id) ?? null)).filter(Boolean)
    // типы загрузки/разгрузки: битовые коды loadingTypes
    const loadIds = [
      ...(Array.isArray(truck.body_loading?.types) ? truck.body_loading.types : []),
      ...(Array.isArray(truck.body_unloading?.types) ? truck.body_unloading.types : []),
    ]
    const loadNames = [...new Set(loadIds.map((id) => loadingTypes.get(id)).filter(Boolean))]
    // наименование груза: каноничный тип по name_id
    const cargos = c.route?.loading?.cargos ?? []
    const cargoNames = [...new Set(cargos.map((x) => {
      if (typeof x?.name_id === 'number' && cargoTypes.has(x.name_id)) return cargoTypes.get(x.name_id)
      return typeof x?.name === 'string' && x.name.trim() ? x.name.trim() : null
    }).filter(Boolean))]

    const km = num(c.distance)
    const rate = num(c.payment?.rate_with_vat) ?? num(c.payment?.rates_with_vat?.[0]?.rate_with_vat) ?? null
    const bodies = bodyNames.length > 0
      ? bodyNames.join(', ')
      : truck.load_type === 'ftl' || truck.load_type === 'ltl'
        ? (truck.load_type === 'ftl' ? 'полная загрузка (FTL)' : 'сборный груз (LTL)')
        : null
    await db.atiBoardLoad.update({
      where: { loadId: c.cargo_id },
      data: {
        bodies,
        bodyIds: bodyIds.length ? bodyIds.join(',') : null,
        loadingTypes: loadNames.length ? loadNames.join(', ') : null,
        koniki: bool(truck.koniki),
        roundTrip: bool(c.route?.is_round_trip),
        partialLoad: bool(truck.partial_load),
        adr: num(truck.adr_types),
        hydrolift: bool(truck.hydrolift),
        pallets: num(truck.pallets),
        lengthM: num(truck.length),
        widthM: num(truck.width),
        heightM: num(truck.height),
        prepayPct: num(c.payment?.prepayment?.percent),
        loadType: truck.load_type ?? null,
        trucksCount: num(truck.trucks_count),
        teamDriving: bool(truck.requirements?.team_driving),
        cargo: cargoNames.slice(0, 2).join(', ') || 'Груз с площадки',
        km,
        perKm: rate != null && km != null && km > 0 ? Math.round(rate / km) : null,
        seenAt: new Date(),
        removedAt: null,
      },
    }).catch(() => null) // груз мог исчезнуть между съёмами
    updated++
    if (bodyNames.length) withBodies++
    if (loadNames.length) withLoadings++
    if (cargos.some((x) => typeof x?.name_id === 'number' && cargoTypes.has(x.name_id))) withCargoType++
  }
  console.log(`обновлено: ${updated} | с кузовами: ${withBodies} | с типами загрузки: ${withLoadings} | с каноничным грузом: ${withCargoType}`)

  const samples = await db.atiBoardLoad.findMany({ orderBy: { seenAt: 'desc' }, take: 6 })
  for (const s of samples) {
    console.log(`  ${s.from} → ${s.to} | ${s.cargo} | кузов: ${s.bodies} [${s.bodyIds}] | загрузка: ${s.loadingTypes} | ставка: ${s.rate} ₽ (${s.perKm} ₽/км)`)
  }
  await db.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
