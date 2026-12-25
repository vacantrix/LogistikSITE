'use client'

// ---------------------------------------------------------------------------
// ПАНЕЛЬ ФИЛЬТРОВ ATI.SU (v3 — ПОЛНЫЙ набор, как в поиске грузов биржи).
// Слои карты «Распределение и поиск обратных рейсов» + витрина «Биржа».
//
// Разделы — как у ATI.SU:
//   ГЕОГРАФИЯ: погрузка/выгрузка — АВТОКОМПЛИТ официального справочника
//     городов ATI.SU (метод бесплатного раздела «Словари адресов»): при
//     печатании город подсказывается сразу, с регионом и кодом; ниже —
//     география фактических грузов среза + «точно по погрузке/выгрузке»
//     (точное совпадение вместо подстроки);
//   ДАТА ПОГРУЗКИ: «только сегодня» и точные даты (от–до);
//   ГРУЗ: полное справочное наименование (весь каталог ATI.SU ~120 позиций
//     + контейнеры), вес и объём «от–до» со стрелками;
//   ТРАНСПОРТНОЕ СРЕДСТВО: ВСЕ типы кузовов биржи (~75) — группами
//     (закрытые/открытые/специализированные/контейнеры) + быстрые группы
//     «все закр.+изотерм» / «все открытые»;
//   ТИП ЗАГРУЗКИ: верхняя, боковая, задняя, с полной растентовкой… —
//     галочками (справочник loadingTypes из выдачи биржи);
//   ОПЛАТА И СТАВКА: форма оплаты, с предоплатой, без ставки, мин. ставка ₽
//     и ₽/км — как фильтры «Оплата» биржи;
//   ДОП. ПАРАМЕТРЫ: показать только — с кониками / кругорейсы / опасные
//     (ADR); скрыть из поиска — опасные (ADR);
//   УПАКОВКА И ТЕМПЕРАТУРА: температура от–до (рефрузы, truck.temperature)
//     и палеты до (упаковка «палеты», pack_types код 4). Живая проверка
//     канала by-boards 17.12.2026 (все 430 грузов): габариты cargos[].sizes
//     и «догруз» (load_type ≠ ftl) не заполнены НИ В ОДНОМ грузе — фильтры
//     по ним всегда давали пустую выдачу и убраны (вес/объём — в «Грузе»);
//   ПЛОЩАДКИ: галочки по фактическим площадкам среза.
//
// Данные для фильтров берутся из снимка биржи (mapBoardLoad): truck.body_types
// → carTypes (имена+коды), truck.loading_types → loadingTypes, koniki,
// adr, палеты, температура, предоплата, кругорейс.
// Значения фильтра и закрепление панели — localStorage (v3, миграция v2/v1).
// ---------------------------------------------------------------------------
import {
  useCallback, useEffect, useRef, useState,
  type Dispatch, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction,
} from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/kontur/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Check, ChevronDown, ChevronUp, Calendar, ListFilter, MapPin, Package, Pin, PinOff, RotateCcw, Search, SlidersHorizontal, Store, Thermometer, Truck, Wallet, X } from 'lucide-react'
import { C_ATI } from '@/components/kontur/proto/OrdersMapMode'
import {
  ATI_BODY_GROUPS, ATI_BODY_QUICK, ATI_CARGO_TYPES,
  ATI_LOADING_TYPES, ATI_PAYMENT_FILTERS, bodyNamesOf,
} from '@/lib/kontur/atisu/filter-taxonomy'
import type { AtiBoardLoadDto, AtiDealDto } from '@/lib/kontur/client-types'
import { AtiCityCombo } from '@/components/kontur/proto/ati-city-combo'

// ——— состояние фильтра (v3: полный набор фильтров ATI.SU) ———
export interface AtiFilterState {
  // География
  from: string        // пункт погрузки — из списка географии (или подстрока)
  to: string          // пункт выгрузки
  exactFrom: boolean  // «точно по Загрузке» — точное совпадение, не подстрока
  exactTo: boolean    // «точно по Разгрузке»
  // Дата погрузки (доп. условие к календарю слоя на тулбаре)
  todayOnly: boolean  // «Только сегодня»
  dateFrom: string    // точные даты: от (YYYY-MM-DD; пусто = без ограничения)
  dateTo: string      // точные даты: до
  // Груз
  cargo: string       // груз — из каталога ATI.SU (или подстрока)
  weightFrom: string  // вес, т — от
  weightTo: string    // вес, т — до
  volumeFrom: string  // объём, м³ — от
  volumeTo: string    // объём, м³ — до
  // Транспортное средство
  bodies: string[]    // типы кузова — галочки (весь справочник биржи), «ИЛИ»
  // Тип загрузки
  loadings: string[]  // верхняя/боковая/задняя… — галочки, «ИЛИ»
  // Оплата и ставка
  payment: string     // форма оплаты ATI: '' = любая
  prepayOnly: boolean // только с предоплатой
  noRate: boolean     // без ставки (ставка не указана)
  rateFrom: string    // ставка, ₽ — от
  rateTo: string      // ставка, ₽ — до
  perKmFrom: string   // мин. ставка, ₽/км — от
  // Доп. параметры — показать только:
  konikiOnly: boolean   // с кониками (requirements.logging_truck)
  roadTrainOnly: boolean // сцепка (requirements.road_train)
  airSuspOnly: boolean  // пневмоход (requirements.air_suspension)
  roundTripOnly: boolean // кругорейсы (route.is_round_trip)
  adrShow: boolean      // опасные грузы (ADR)
  adrHide: boolean      // скрыть опасные (ADR)
  teamHide: boolean     // скрыть экипаж (2 водителя)
  tirNeed: boolean      // нужна книжка TIR (documents.tir)
  cmrNeed: boolean      // нужна накладная CMR (documents.cmr)
  t1Need: boolean       // нужна декларация T1 (documents.t1)
  medCardNeed: boolean  // нужна медкнижка (documents.medical_card)
  // Упаковка и температура (живая проверка канала by-boards 17.12.2026:
  // габариты cargos[].sizes и «догруз» load_type ≠ ftl не заполнены ни в
  // одном из 430 грузов — фильтры по ним убраны как всегда пустые)
  tempFrom: string   // температура от, °C (truck.temperature.from)
  tempTo: string     // температура до, °C (truck.temperature.to)
  palletsTo: string  // палеты — до, шт. (упаковка «палеты», pack_types код 4)
  // Оплата — доп. условия
  auctionOnly: boolean // только торги (payment.type=auction)
  delayTo: string       // отсрочка не более, банковских дней
  // Площадки
  boards: string[]   // галочки по площадкам среза
  // Прочее
  notTaken: boolean  // скрыть взятые в заявки
}

export const ATI_FILTER_EMPTY: AtiFilterState = {
  from: '', to: '', exactFrom: false, exactTo: false,
  todayOnly: false, dateFrom: '', dateTo: '',
  cargo: '', weightFrom: '', weightTo: '', volumeFrom: '', volumeTo: '',
  bodies: [], loadings: [],
  payment: '', prepayOnly: false, noRate: false,
  rateFrom: '', rateTo: '', perKmFrom: '',
  konikiOnly: false, roadTrainOnly: false, airSuspOnly: false, roundTripOnly: false,
  adrShow: false, adrHide: false, teamHide: false,
  tirNeed: false, cmrNeed: false, t1Need: false, medCardNeed: false,
  tempFrom: '', tempTo: '', palletsTo: '',
  auctionOnly: false, delayTo: '',
  boards: [],
  notTaken: false,
}
export const ATI_FILTER_STORE_KEY = 'kontur.ordersmap.ati-filter.v3'
/** прежние ключи (v1/v2) — из них мигрируем значения один раз */
const ATI_FILTER_STORE_KEY_V2 = 'kontur.ordersmap.ati-filter.v2'
const ATI_FILTER_STORE_KEY_V1 = 'kontur.ordersmap.ati-filter.v1'

function plural(n: number, forms: [string, string, string]): string {
  const d = n % 10
  const h = n % 100
  if (d === 1 && h !== 11) return forms[0]
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return forms[1]
  return forms[2]
}

/** число из поля фильтра (запятая допустима); пусто/не число — null */
function atiNum(v: string): number | null {
  const s = String(v).trim()
  if (!s) return null
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** география проходит? exact — точное совпадение (вместе с регионом), иначе подстрока */
function placePass(place: string | null | undefined, region: string | null | undefined, what: string, exact: boolean): boolean {
  const w = what.trim()
  if (!w) return true
  const wl = w.toLowerCase()
  if (exact) {
    const p = String(place ?? '').trim().toLowerCase()
    const r = String(region ?? '').trim().toLowerCase()
    return p === wl || r === wl
  }
  return String(place ?? '').toLowerCase().includes(wl) || String(region ?? '').toLowerCase().includes(wl)
}

/** числовой диапазон «от–до»; null у сущности = не подходит под диапазон */
function atiRangePass(from: string, to: string, v: number | null): boolean {
  const f = atiNum(from)
  const t = atiNum(to)
  if (f == null && t == null) return true
  if (v == null) return false
  if (f != null && v < f) return false
  if (t != null && v > t) return false
  return true
}
/** кузовы сущности — нормализованный список */
function bodyListOf(bodies: string | null | undefined): string[] {
  return bodyNamesOf(bodies)
}
/** список значений поля «через запятую» */
function csvList(v: string | null | undefined): string[] {
  return String(v ?? '')
    .split(/[,;/]/)
    .map((s) => s.trim())
    .filter(Boolean)
}
/** выбранные кузова проходят? — любой выбранный совпадает с любым кузовом сущности (ИЛИ) */
function bodiesPass(entityBodies: string | null | undefined, selected: string[]): boolean {
  if (selected.length === 0) return true
  const list = bodyListOf(entityBodies)
  return selected.some((sel) => {
    const s = sel.toLowerCase()
    return list.some((b) => {
      const a = b.toLowerCase()
      return a === s || a.includes(s) || s.includes(a)
    })
  })
}
/** выбранные типы загрузки проходят? (пересечение списков) */
function loadingsPass(entityLoadings: string | null | undefined, selected: string[]): boolean {
  if (selected.length === 0) return true
  const list = csvList(entityLoadings)
  return selected.some((sel) => {
    const s = sel.toLowerCase()
    return list.some((b) => {
      const a = b.toLowerCase()
      return a === s || a.includes(s) || s.includes(a)
    })
  })
}
/** дата погрузки сущности → время: ISO (YYYY-MM-DD), «ДД.ММ» (заявки биржи), «ДД.ММ.ГГГГ» */
function parseLoadDate(s: string | null | undefined): number | null {
  if (!s) return null
  const str = s.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(str)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime()
  const ru = /^(\d{2})\.(\d{2})(?:\.(\d{4}))?/.exec(str)
  if (ru) {
    const year = ru[3] ? Number(ru[3]) : new Date().getFullYear()
    return new Date(year, Number(ru[2]) - 1, Number(ru[1])).getTime()
  }
  const t = new Date(str).getTime()
  return Number.isFinite(t) ? t : null
}
/** дата-фильтр (сегодня/точные даты) по окну погрузки (ISO или ДД.ММ) */
function datePass(f: AtiFilterState, loadDateFrom: string | null | undefined, loadDateTo: string | null | undefined): boolean {
  const dayMs = 86400000
  if (f.todayOnly) {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const todayEnd = todayStart + dayMs
    const from = parseLoadDate(loadDateFrom)
    if (from == null) return false
    const to = parseLoadDate(loadDateTo) ?? from
    return from < todayEnd && to + dayMs > todayStart
  }
  const df = f.dateFrom.trim() ? new Date(f.dateFrom).getTime() : null
  const dt = f.dateTo.trim() ? new Date(f.dateTo).getTime() + dayMs : null
  if (df == null && dt == null) return true
  const from = parseLoadDate(loadDateFrom)
  if (from == null) return true // без даты — не прячем работу
  const to = parseLoadDate(loadDateTo) ?? from
  return from < (dt ?? Infinity) && to + dayMs > (df ?? -Infinity)
}
/** общие фильтры заявки и груза (всё, кроме географии и notTaken) */
function commonPass(
  x: {
    cargo: string
    bodies: string | null
    loadingTypes?: string | null
    weightT: number | null
    volumeM3: number | null
    rate: number | null
    perKm: number | null
    payment: string | null
    prepayPct?: number | null
    koniki?: boolean | null
    roadTrain?: boolean | null
    airSuspension?: boolean | null
    roundTrip?: boolean | null
    adr?: number | null
    teamDriving?: boolean | null
    tir?: boolean | null
    cmr?: boolean | null
    t1?: boolean | null
    medicalCard?: boolean | null
    pallets?: number | null
    tempFrom?: number | null
    tempTo?: number | null
    payMode?: string | null
    payDelayDays?: number | null
    auctionId?: string | null
  },
  f: AtiFilterState,
): boolean {
  if (!ciIncludes(x.cargo, f.cargo)) return false
  if (!bodiesPass(x.bodies, f.bodies)) return false
  if (!loadingsPass(x.loadingTypes, f.loadings)) return false
  if (!atiRangePass(f.weightFrom, f.weightTo, x.weightT)) return false
  if (!atiRangePass(f.volumeFrom, f.volumeTo, x.volumeM3)) return false
  // оплата и ставка
  if (f.payment && x.payment !== f.payment) return false
  if (f.auctionOnly && x.auctionId == null && x.payment !== 'auction') return false
  if (f.prepayOnly && !(x.prepayPct != null && x.prepayPct > 0)) return false
  if (f.noRate && x.rate != null) return false
  if (!atiRangePass(f.rateFrom, f.rateTo, x.rate)) return false
  if (atiNum(f.perKmFrom) != null && !(x.perKm != null && x.perKm >= (atiNum(f.perKmFrom) as number))) return false
  // отсрочка: не более N банковских дней (payment_mode.payment_delay_days)
  const delayTo = atiNum(f.delayTo)
  if (delayTo != null) {
    if (x.payMode != null && x.payMode !== 'delayed-payment') return false
    if (x.payDelayDays == null || x.payDelayDays > delayTo) return false
  }
  // доп. параметры (требования к машине — truck.requirements)
  if (f.konikiOnly && x.koniki !== true) return false
  if (f.roadTrainOnly && x.roadTrain !== true) return false
  if (f.airSuspOnly && x.airSuspension !== true) return false
  if (f.roundTripOnly && x.roundTrip !== true) return false
  if (f.adrShow && !(x.adr != null && x.adr > 0)) return false
  if (f.adrHide && x.adr != null && x.adr > 0) return false
  if (f.teamHide && x.teamDriving === true) return false
  // разрешения — truck.documents
  if (f.tirNeed && x.tir !== true) return false
  if (f.cmrNeed && x.cmr !== true) return false
  if (f.t1Need && x.t1 !== true) return false
  if (f.medCardNeed && x.medicalCard !== true) return false
  // температурный режим (truck.temperature): пересечение диапазонов
  const tf = atiNum(f.tempFrom)
  const tt = atiNum(f.tempTo)
  if (tf != null || tt != null) {
    if (x.tempFrom == null && x.tempTo == null) return false
    const lo = x.tempFrom ?? -100
    const hi = x.tempTo ?? 100
    if (tf != null && hi < tf) return false
    if (tt != null && lo > tt) return false
  }
  // палеты — упаковка «палеты» (pack_types, код 4) с количеством
  if (atiNum(f.palletsTo) != null && !(x.pallets != null && x.pallets <= (atiNum(f.palletsTo) as number))) return false
  return true
}
/** подстрока (регистр не важен); пустой фильтр — всё проходит */
function ciIncludes(where: string | null | undefined, what: string): boolean {
  const w = what.trim()
  if (!w) return true
  return String(where ?? '').toLowerCase().includes(w.toLowerCase())
}
/** сколько условий фильтра задано (для бейджа на кнопке) */
export function atiFilterActiveCount(f: AtiFilterState): number {
  let n = 0
  if (f.from.trim()) n++
  if (f.to.trim()) n++
  if (f.exactFrom || f.exactTo) n++
  if (f.todayOnly || f.dateFrom.trim() || f.dateTo.trim()) n++
  if (f.cargo.trim()) n++
  if (f.bodies.length > 0) n++
  if (f.loadings.length > 0) n++
  if (atiNum(f.weightFrom) != null || atiNum(f.weightTo) != null) n++
  if (atiNum(f.volumeFrom) != null || atiNum(f.volumeTo) != null) n++
  if (f.payment) n++
  if (f.prepayOnly || f.noRate) n++
  if (atiNum(f.rateFrom) != null || atiNum(f.rateTo) != null || atiNum(f.perKmFrom) != null) n++
  if (f.konikiOnly || f.roadTrainOnly || f.airSuspOnly || f.roundTripOnly || f.adrShow || f.adrHide || f.teamHide) n++
  if (f.tirNeed || f.cmrNeed || f.t1Need || f.medCardNeed) n++
  if (atiNum(f.tempFrom) != null || atiNum(f.tempTo) != null) n++
  if (atiNum(f.palletsTo) != null) n++
  if (f.auctionOnly || atiNum(f.delayTo) != null) n++
  if (f.boards.length > 0) n++
  if (f.notTaken) n++
  return n
}
/** фильтр заявки биржи */
export function atiFilterPassDeal(d: AtiDealDto, f: AtiFilterState): boolean {
  if (!placePass(d.from, d.fromRegion, f.from, f.exactFrom)) return false
  if (!placePass(d.to, d.toRegion, f.to, f.exactTo)) return false
  if (!datePass(f, d.loadDateFrom, d.loadDateTo)) return false
  if (!commonPass(d, f)) return false
  // фильтр площадок — про ИНВЕНТАРЬ площадок (грузы): заявки не отфильтровываем,
  // это наша работа, а не витрина площадки
  if (f.notTaken && d.source === 'board') return false
  return true
}
/** фильтр груза площадки (notTaken — груз, у которого уже есть заявка с тем же loadId) */
export function atiFilterPassLoad(
  l: AtiBoardLoadDto,
  f: AtiFilterState,
  claimedLoadIds: { has: (id: string) => boolean },
): boolean {
  if (!placePass(l.from, l.fromRegion, f.from, f.exactFrom)) return false
  if (!placePass(l.to, l.toRegion, f.to, f.exactTo)) return false
  if (!datePass(f, l.loadDateFrom, l.loadDateTo)) return false
  if (!commonPass(l, f)) return false
  if (f.boards.length > 0 && !f.boards.some((b) => b === l.boardName || b === l.boardId)) return false
  if (f.notTaken && claimedLoadIds.has(l.loadId)) return false
  return true
}
/** подпись числа фильтров для кнопки и панели */
export function atiFilterActiveLabel(n: number): string {
  return n > 0 ? `задано ${n} ${plural(n, ['условие', 'условия', 'условий'])}` : 'условий нет — показано всё'
}

// ——— ОПЦИИ СПИСКОВ: весь каталог ATI.SU + фактическая география и грузы
// из данных среза (заявки + грузы площадок) ———

/** пункт географии: город/деревня/пгт (без пометки) или регион (tag) */
export interface FilterOption { value: string; tag?: string }

export interface AtiFilterOptions {
  fromPlaces: FilterOption[]
  toPlaces: FilterOption[]
  cargos: FilterOption[]
  bodies: string[]
  loadings: string[]
  boards: string[]
}

/** собрать опции фильтров: каталоги биржи + фактические данные среза */
export function buildAtiFilterOptions(deals: AtiDealDto[], loads: AtiBoardLoadDto[]): AtiFilterOptions {
  const places = new Map<string, FilterOption>()
  const pushPlace = (name: string | null | undefined, tag?: string) => {
    const v = String(name ?? '').trim()
    if (!v || v.length < 2) return
    const key = v.toLowerCase()
    // город важнее региона при одинаковом имени — не дублируем
    if (!places.has(key) || (!places.get(key)!.tag && tag)) places.set(key, { value: v, tag })
  }
  const cargos = new Map<string, FilterOption>()
  const pushCargo = (name: string | null | undefined) => {
    const v = String(name ?? '').trim()
    if (!v) return
    cargos.set(v.toLowerCase(), { value: v })
  }
  const bodies = new Map<string, string>()
  const pushBody = (b: string) => {
    const v = String(b ?? '').trim()
    if (v) bodies.set(v.toLowerCase(), v)
  }
  const boards = new Map<string, string>()
  const pushBoard = (name: string | null | undefined) => {
    const v = String(name ?? '').trim()
    if (v && v !== 'ATI.SU') boards.set(v.toLowerCase(), v)
  }

  for (const d of deals) {
    pushPlace(d.from); pushPlace(d.fromRegion, 'регион')
    pushPlace(d.to); pushPlace(d.toRegion, 'регион')
    pushCargo(d.cargo)
    for (const b of bodyListOf(d.bodies)) pushBody(b)
  }
  for (const l of loads) {
    pushPlace(l.from); pushPlace(l.fromRegion, 'регион')
    pushPlace(l.to); pushPlace(l.toRegion, 'регион')
    pushCargo(l.cargo)
    pushBoard(l.boardName)
    for (const b of bodyListOf(l.bodies)) pushBody(b)
  }
  // ПОЛНЫЙ официальный каталог грузов биржи (справочник cargo_typ, 122 позиции:
  // наименования и контейнеры) — виден весь справочник даже без съёма площадок
  for (const c of ATI_CARGO_TYPES) pushCargo(c)
  // весь справочник кузовов биржи — группами
  for (const g of ATI_BODY_GROUPS) for (const b of g.items) pushBody(b)
  // все типы загрузки биржи
  const loadings = [...ATI_LOADING_TYPES]
  // площадки, которые есть в срезе
  const boardList = [...boards.values()].sort((a, b) => a.localeCompare(b, 'ru'))

  const byRu = (a: FilterOption, b: FilterOption) => a.value.localeCompare(b.value, 'ru')
  return {
    fromPlaces: [...places.values()].sort(byRu),
    toPlaces: [...places.values()].sort(byRu),
    cargos: [...cargos.values()].sort(byRu),
    bodies: [...bodies.values()],
    loadings,
    boards: boardList,
  }
}

// ---------------------------------------------------------------------------
// UI-атомы: красивый комбобокс с поиском, чекбокс-список, поле со стрелками
// ---------------------------------------------------------------------------

/** Раздел фильтров — СВОРАЧИВАЕМЫЙ (директива 2026-12-17: «в высоту слишком
 *  много открывается, в стандартном зуме фильтры не открыть»). Свернутая
 *  секция — одна строка с бейджем активных условий; клик по заголовку —
 *  развернуть. defaultOpen — секции с активными условиями разворачиваются. */
function Section({ icon: Icon, title, hint, active, defaultOpen = false, children }: {
  icon: typeof MapPin
  title: string
  hint?: string
  active?: number
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full select-none items-center gap-1.5 py-0.5 text-left"
        title={hint ? `${title} — ${hint}` : `${open ? 'Свернуть' : 'Развернуть'} раздел «${title}»`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-violet-500" aria-hidden />
        <span className="min-w-0 truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">{title}</span>
        {!!active && active > 0 && (
          // бейдж активных условий: авто-ширина + nowrap + tabular-nums —
          // ЛЮБОЕ число (хоть 6 знаков) помещается в свой «пузырь» и не
          // наезжает на заголовок (shrink-0), заголовок при этом
          // обрезается многоточием, а не бейджем
          <span className="shrink-0 whitespace-nowrap rounded-full bg-violet-100 px-1.5 py-px text-[9px] font-bold tabular-nums text-violet-700">{active}</span>
        )}
        {hint && <span className="ml-1 shrink-0 text-[9px] text-slate-300 hover:text-slate-500" title={hint}>?</span>}
        <ChevronDown
          className={`ml-auto h-3 w-3 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {open && <div className="mt-1.5">{children}</div>}
    </section>
  )
}

/** КРАСИВЫЙ выпадающий список (комбобокс): поиск, пометки, счётчик, свой текст */
function Combo({ label, value, options, onChange, placeholder, ariaLabel, title }: {
  label: string
  value: string
  options: FilterOption[]
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const openChange = (v: boolean) => {
    setOpen(v)
    if (v) {
      setQ('')
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  const ql = q.trim().toLowerCase()
  const filtered = ql
    ? options.filter((o) => o.value.toLowerCase().includes(ql) || o.tag?.toLowerCase().includes(ql))
    : options
  const regions = filtered.filter((o) => o.tag === 'регион')
  const citiesList = filtered.filter((o) => o.tag !== 'регион')

  const pick = (v: string) => {
    onChange(v === value ? '' : v)
    setOpen(false)
  }

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <Popover open={open} onOpenChange={openChange}>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={ariaLabel}
            title={title ?? ariaLabel}
            className={`flex h-8 w-full items-center gap-1.5 rounded-lg border px-2.5 text-left text-[12px] transition-colors ${value ? 'border-violet-300 bg-violet-50/60 text-slate-800' : 'border-slate-300 bg-white text-slate-500 hover:border-violet-300'} focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-200`}
          >
            <span className={`min-w-0 flex-1 truncate ${value ? 'font-medium text-slate-800' : ''}`}>{value || placeholder}</span>
            {value && (
              <span
                role="button" tabIndex={-1} aria-label="Очистить"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                onClick={(e) => { e.stopPropagation(); onChange('') }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onChange('') } }}
              >
                <X className="h-3 w-3" aria-hidden />
              </span>
            )}
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[290px] p-0" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
          <div className="flex items-center gap-1.5 border-b border-slate-100 px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (filtered.length > 0) pick(filtered[0].value)
                  else if (q.trim()) pick(q.trim())
                }
              }}
              placeholder="начните печатать…"
              className="h-7 w-full bg-transparent text-[12px] outline-none placeholder:text-slate-400"
              aria-label={`Поиск в списке: ${ariaLabel}`}
            />
            {q && (
              <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setQ('')} aria-label="Очистить поиск">
                <X className="h-3 w-3" aria-hidden />
              </button>
            )}
          </div>
          <div ref={listRef} className="max-h-56 overflow-y-auto py-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {citiesList.length === 0 && regions.length === 0 && q.trim() && (
              <button
                type="button"
                onClick={() => pick(q.trim())}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-slate-700 hover:bg-violet-50"
              >
                <Search className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                Искать «{q.trim()}» как подстроку
              </button>
            )}
            {citiesList.map((o) => (
              <ComboRow key={`c-${o.value}`} option={o} selected={value === o.value} onClick={() => pick(o.value)} />
            ))}
            {regions.length > 0 && citiesList.length > 0 && <div className="my-1 border-t border-dashed border-slate-200" />}
            {regions.map((o) => (
              <ComboRow key={`r-${o.value}`} option={o} selected={value === o.value} onClick={() => pick(o.value)} />
            ))}
          </div>
          <div className="border-t border-slate-100 px-2.5 py-1 text-[10px] text-slate-400">
            {filtered.length > 0 ? `${filtered.length} ${plural(filtered.length, ['пункт', 'пункта', 'пунктов'])} в списке` : 'список пуст — введите текст вручную'}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function ComboRow({ option, selected, onClick }: { option: FilterOption; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors ${selected ? 'bg-violet-100/80 font-semibold text-violet-900' : 'text-slate-700 hover:bg-violet-50'}`}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
        {selected && <Check className="h-3.5 w-3.5 text-violet-600" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1 truncate">{option.value}</span>
      {option.tag && (
        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-px text-[9px] font-semibold uppercase text-slate-500">{option.tag}</span>
      )}
    </button>
  )
}

/** ЧЕКБОКС-СПИСОК В ПОПОВЕРЕ (несколько значений из большого списка) */
function CheckCombo({ label, options, selected, onChange, ariaLabel, title, placeholder, searchPlaceholder, groups }: {
  label: string
  options: string[]
  selected: string[]
  onChange: (v: string[]) => void
  ariaLabel: string
  title?: string
  placeholder?: string
  searchPlaceholder?: string
  /** заголовки групп, вставляемые перед диапазами опций (для кузовов биржи) */
  groups?: { title: string; count: number }[]
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ql = q.trim().toLowerCase()
  const filtered = ql ? options.filter((o) => o.toLowerCase().includes(ql)) : options
  const toggle = (o: string) => onChange(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o])

  // группы применяются только к несведённому списку (без поиска)
  let groupStarts: Map<number, string> = new Map()
  if (groups && groups.length > 0 && !ql) {
    let i = 0
    for (const g of groups) {
      groupStarts.set(i, g.title)
      i += g.count
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) setQ('') }}>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={ariaLabel}
            title={title ?? ariaLabel}
            className={`flex h-8 w-full items-center gap-1.5 rounded-lg border px-2.5 text-left text-[12px] transition-colors ${selected.length > 0 ? 'border-violet-300 bg-violet-50/60' : 'border-slate-300 bg-white hover:border-violet-300'} focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-200`}
          >
            <Truck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-slate-700">
              {selected.length === 0 ? (placeholder ?? 'любой') : selected.length === 1 ? selected[0] : `${selected[0]} +${selected.length - 1}`}
            </span>
            {selected.length > 0 && (
              <span className="shrink-0 whitespace-nowrap rounded-full bg-violet-600 px-1.5 text-[9px] font-bold tabular-nums text-white">{selected.length}</span>
            )}
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[260px] p-0" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
          <div className="flex items-center gap-1.5 border-b border-slate-100 px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={searchPlaceholder ?? 'найти…'}
              className="h-7 w-full bg-transparent text-[12px] outline-none placeholder:text-slate-400"
              aria-label={ariaLabel}
            />
          </div>
          <div className="max-h-52 overflow-y-auto py-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {filtered.map((o, i) => (
              <div key={o}>
                {groupStarts.get(i) && (
                  <div className="mt-1 border-t border-dashed border-slate-200 px-2.5 pt-1 pb-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-400 first:border-t-0 first:mt-0">
                    {groupStarts.get(i)}
                  </div>
                )}
                <label
                  className="flex cursor-pointer select-none items-center gap-2 px-2.5 py-1.5 text-[12px] text-slate-700 hover:bg-violet-50"
                >
                  <Checkbox checked={selected.includes(o)} onCheckedChange={() => toggle(o)} aria-label={`${label}: ${o}`} />
                  <span className="min-w-0 flex-1 truncate">{o}</span>
                </label>
              </div>
            ))}
            {filtered.length === 0 && <div className="px-2.5 py-2 text-[11px] text-slate-400">не найдено</div>}
          </div>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="w-full border-t border-slate-100 px-2.5 py-1.5 text-left text-[11px] text-slate-500 hover:bg-slate-50 hover:text-slate-800"
            >
              Снять все галочки ({selected.length})
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** ЗАЖАТИЕ СТРЕЛКИ — автоповтор шага с разгоном (директива 18.12.2026:
 *  «зажатие стрелки быстро увеличивало и уменьшало»): pointerdown — первый
 *  шаг сразу, пауза 300 мс → серия шагов каждые 120 мс, ещё через 1.2 с —
 *  разгон до 50 мс. Отпустили кнопку / снялся pointer capture / компонент
 *  размонтировался — стоп. Тики всегда дёргают СВЕЖИЙ колбэк (ref), поэтому
 *  серия корректно НАКАПЛИВАЕТ значение, а не топчется на старом. Клавиатура
 *  не задета: Enter/Space на кнопке — прежний одиночный шаг (клик detail=0). */
function useHoldNudge(onNudge: (shift: boolean) => void) {
  const cb = useRef(onNudge)
  // свежий колбэк для тиков автоповтора — обновляется ПОСЛЕ каждого рендера
  useEffect(() => { cb.current = onNudge })
  const delay = useRef<ReturnType<typeof setTimeout> | null>(null)
  const boost = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tick = useRef<ReturnType<typeof setInterval> | null>(null)
  const stop = useCallback(() => {
    if (delay.current) { clearTimeout(delay.current); delay.current = null }
    if (boost.current) { clearTimeout(boost.current); boost.current = null }
    if (tick.current) { clearInterval(tick.current); tick.current = null }
  }, [])
  useEffect(() => stop, [stop])
  const start = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    stop()
    const shift = e.shiftKey
    cb.current(shift) // первый шаг — мгновенно, без паузы
    // pointer capture: pointerup придёт на кнопку даже с уведённым курсором —
    // без него серия не остановилась бы при отпускании вне кнопки
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    delay.current = setTimeout(() => {
      tick.current = setInterval(() => cb.current(shift), 120)
      boost.current = setTimeout(() => {
        if (tick.current) clearInterval(tick.current)
        tick.current = setInterval(() => cb.current(shift), 50)
      }, 1200)
    }, 300)
  }, [stop])
  return { start, stop }
}

/** поле «от–до» СО СТРЕЛКАМИ вверх/вниз: клик ▲▼ — шаг значения (Shift — крупнее),
 *  ЗАЖАТИЕ стрелки — быстрый автоповтор с разгоном (useHoldNudge выше).
 *  Корень получает className (например, flex-1 в ряду «от–до»), поле ввода
 *  имеет минимальную ширину — цифры видны ВСЕГДА (17.12.2026: «у веса, длины
 *  и ширины не видно цифр при повышении») */
function NumStep({ unit, value, onChange, placeholder, step, ariaLabel, className = '' }: {
  unit: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  step: number
  ariaLabel: string
  /** класс корня: flex-1 в ряду «от–до», когда поле растягивается */
  className?: string
}) {
  const nudge = (dir: 1 | -1, shift: boolean) => {
    const mult = shift ? 10 : 1
    const cur = atiNum(value)
    const next = Math.max(0, Math.round(((cur ?? 0) + dir * step * mult) * 100) / 100)
    onChange(next === 0 ? '' : String(next))
  }
  const up = useHoldNudge((shift) => nudge(1, shift))
  const down = useHoldNudge((shift) => nudge(-1, shift))
  return (
    <span className={`flex min-w-0 items-stretch overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-violet-300 focus-within:ring-2 focus-within:ring-violet-200 ${className}`}>
      <input
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        title={ariaLabel}
        className="h-8 min-w-[4.5rem] flex-1 border-0 bg-transparent px-2 text-[12px] tabular-nums text-slate-800 outline-none placeholder:text-slate-400"
      />
      <span className="flex shrink-0 flex-col border-l border-slate-200" role="group" aria-label={`Шаг значения (${step} ${unit}, Shift — ×10, зажатие — автоповтор)`}>
        <button
          type="button"
          onPointerDown={(e) => { if (e.button === 0) up.start(e) }}
          onPointerUp={up.stop}
          onPointerCancel={up.stop}
          onLostPointerCapture={up.stop}
          onClick={(e) => { if (e.detail === 0) nudge(1, e.shiftKey) }}
          className="flex h-4 w-6 items-center justify-center text-slate-400 hover:bg-violet-50 hover:text-violet-700"
          aria-label={`Увеличить на ${step} ${unit}`}
          title={`Увеличить на ${step} ${unit} (Shift — ×10, зажать — автоповтор)`}
        >
          <ChevronUp className="h-3 w-3" aria-hidden />
        </button>
        <button
          type="button"
          onPointerDown={(e) => { if (e.button === 0) down.start(e) }}
          onPointerUp={down.stop}
          onPointerCancel={down.stop}
          onLostPointerCapture={down.stop}
          onClick={(e) => { if (e.detail === 0) nudge(-1, e.shiftKey) }}
          className="flex h-4 w-6 items-center justify-center border-t border-slate-200 text-slate-400 hover:bg-violet-50 hover:text-violet-700"
          aria-label={`Уменьшить на ${step} ${unit}`}
          title={`Уменьшить на ${step} ${unit} (Shift — ×10, зажать — автоповтор)`}
        >
          <ChevronDown className="h-3 w-3" aria-hidden />
        </button>
      </span>
    </span>
  )
}

/** пара «от–до» со стрелками — МЕТКА СЛЕВА, поля растягиваются на всё
 *  свободное место: цифры при повышении всегда видны (раньше узкие
 *  колонки секции прятали значение) */
function RangeStep({ label, unit, from, to, onFrom, onTo, step, fromLabel, toLabel }: {
  label: string
  unit: string
  from: string
  to: string
  onFrom: (v: string) => void
  onTo: (v: string) => void
  step: number
  fromLabel: string
  toLabel: string
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {/* метка фиксированной ширины: колонка меток выровнена по рядам,
          длинные подписи переносятся на 2 строки (leading-tight), а поля
          «от–до» растягиваются flex-1 c min-w — стрелки-степперы никогда
          не наезжают на число, даже 6-значное */}
      <span className="w-[4.5rem] shrink-0 text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate-400">{label}</span>
      <NumStep className="min-w-0 flex-1" unit={unit} value={from} onChange={onFrom} placeholder="от" step={step} ariaLabel={fromLabel} />
      <span className="shrink-0 self-center text-slate-300" aria-hidden>–</span>
      <NumStep className="min-w-0 flex-1" unit={unit} value={to} onChange={onTo} placeholder="до" step={step} ariaLabel={toLabel} />
    </div>
  )
}

/** маленький чекбокс-ряд доп. параметра */
function Flag({ checked, onChange, label, title }: { checked: boolean; onChange: (v: boolean) => void; label: string; title?: string }) {
  return (
    <label className="flex select-none items-center gap-1.5 text-[11px] text-slate-700" title={title}>
      <Checkbox checked={checked} onCheckedChange={(c) => onChange(c === true)} aria-label={label} />
      {label}
    </label>
  )
}

/** дата «от/до» в одном ряду */
function DateRange({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <span className="flex items-center gap-1.5">
      <input
        type="date"
        value={from}
        onChange={(e) => onFrom(e.target.value)}
        aria-label="Фильтр: дата погрузки от"
        title="Точная дата погрузки — от"
        className="h-8 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-[12px] text-slate-800 outline-none focus:border-violet-300 focus:ring-2 focus:ring-violet-200"
      />
      <span className="shrink-0 text-slate-300" aria-hidden>–</span>
      <input
        type="date"
        value={to}
        onChange={(e) => onTo(e.target.value)}
        aria-label="Фильтр: дата погрузки до"
        title="Точная дата погрузки — до"
        className="h-8 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-[12px] text-slate-800 outline-none focus:border-violet-300 focus:ring-2 focus:ring-violet-200"
      />
    </span>
  )
}

// ---------------------------------------------------------------------------
// ПАНЕЛЬ ФИЛЬТРОВ — разделы как у биржи ATI.SU (компактно: секции свернуты)
// ---------------------------------------------------------------------------

/** ТЕЛО панели фильтров — свернутые секции + «Прочее». Без футера: в popover
 *  тело прокручивается, кнопки живут в закреплённом низу; в закреплённой
 *  панели — тот же компонент (высота панели падает до одной строки на раздел) */
export function AtiFilterBody(props: {
  value: AtiFilterState
  onChange: Dispatch<SetStateAction<AtiFilterState>>
  options: AtiFilterOptions
  dealsCount: number
  loadsCount: number
}) {
  const { value: v, onChange } = props
  const set = <K extends keyof AtiFilterState>(k: K, val: AtiFilterState[K]) => onChange((s) => ({ ...s, [k]: val }))
  // активных условий по разделам — бейдж в шапке каждого раздела
  const geoN = (v.from.trim() ? 1 : 0) + (v.to.trim() ? 1 : 0) + (v.exactFrom || v.exactTo ? 1 : 0)
  const dateN = (v.todayOnly || v.dateFrom.trim() || v.dateTo.trim()) ? 1 : 0
  const cargoN = (v.cargo.trim() ? 1 : 0)
    + (atiNum(v.weightFrom) != null || atiNum(v.weightTo) != null ? 1 : 0)
    + (atiNum(v.volumeFrom) != null || atiNum(v.volumeTo) != null ? 1 : 0)
  const bodyN = v.bodies.length > 0 ? 1 : 0
  const loadN = v.loadings.length > 0 ? 1 : 0
  const payN = (v.payment ? 1 : 0) + (v.prepayOnly || v.noRate || v.auctionOnly ? 1 : 0)
    + (atiNum(v.rateFrom) != null || atiNum(v.rateTo) != null || atiNum(v.perKmFrom) != null ? 1 : 0)
    + (atiNum(v.delayTo) != null ? 1 : 0)
  const extraN = (v.konikiOnly || v.roadTrainOnly || v.airSuspOnly || v.roundTripOnly || v.adrShow || v.adrHide || v.teamHide) ? 1 : 0
    + (v.tirNeed || v.cmrNeed || v.t1Need || v.medCardNeed ? 1 : 0)
  const packN = (atiNum(v.tempFrom) != null || atiNum(v.tempTo) != null ? 1 : 0)
    + (atiNum(v.palletsTo) != null ? 1 : 0)
  const boardN = v.boards.length > 0 ? 1 : 0
  const otherN = v.notTaken ? 1 : 0

  // быстрые группы кузовов биржи: «все закр.+изотерм» / «все открытые»
  const quickGroup = (key: 'closed' | 'open') => {
    const grp = ATI_BODY_GROUPS.find((g) => g.key === key)
    if (!grp) return
    const allOn = grp.items.every((b) => v.bodies.includes(b))
    set('bodies', allOn
      ? v.bodies.filter((b) => !grp.items.includes(b))
      : [...new Set([...v.bodies, ...grp.items])])
  }

  // группы для чек-комбобокса кузовов: только группы, целиком попавшие в опции
  const bodyGroups = props.options.bodies.length > 0
    ? ATI_BODY_GROUPS
        .map((g) => ({
          title: g.title,
          count: props.options.bodies.filter((b) => g.items.includes(b)).length,
        }))
        .filter((g) => g.count > 0)
    : []

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {/* —— РАЗДЕЛ: ГЕОГРАФИЯ —— */}
        <Section icon={MapPin} title="География" active={geoN} defaultOpen={geoN > 0} hint="Города, регионы, деревни и пгт — вся география грузов ATI.SU в данных. «Точно» — совпадение без подстрок (как «точно по Загрузке/Разгрузке» биржи)">
          <div className="grid grid-cols-1 gap-1.5">
            {/* города — автокомплит официального справочника ATI.SU (метод
                бесплатного раздела «Словари адресов»): при печатании сразу
                подсказывает город с регионом и city_id; ниже — география среза */}
            <AtiCityCombo
              label="Погрузка" value={v.from} options={props.options.fromPlaces}
              onChange={(x) => set('from', x)} placeholder="откуда — город/регион"
              ariaLabel="Фильтр: пункт погрузки"
              title="Откуда: печатайте город — официальный справочник ATI.SU подскажет сразу (с регионом и кодом); ниже — география грузов из данных среза"
            />
            <Flag checked={v.exactFrom} onChange={(x) => set('exactFrom', x)} label="точно по погрузке (без подстрок)" title="Искать точное совпадение пункта погрузки, а не подстроку — как флажок «точно по Загрузке» на ATI.SU" />
            <AtiCityCombo
              label="Выгрузка" value={v.to} options={props.options.toPlaces}
              onChange={(x) => set('to', x)} placeholder="куда — город/регион"
              ariaLabel="Фильтр: пункт выгрузки"
              title="Куда: печатайте город — официальный справочник ATI.SU подскажет сразу (с регионом и кодом); ниже — география грузов из данных среза"
            />
            <Flag checked={v.exactTo} onChange={(x) => set('exactTo', x)} label="точно по выгрузке (без подстрок)" title="Искать точное совпадение пункта выгрузки — как флажок «точно по Разгрузке» на ATI.SU" />
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ДАТА ПОГРУЗКИ —— */}
        <Section icon={Calendar} title="Дата погрузки" active={dateN} defaultOpen={dateN > 0} hint="«Только сегодня» и точные даты — дополнительное условие к календарю слоя на тулбаре карты (пересечение диапазонов)">
          <div className="grid grid-cols-1 gap-1.5">
            <div className="flex flex-wrap gap-3">
              <Flag checked={v.todayOnly} onChange={(x) => { set('todayOnly', x); if (x) { set('dateFrom', ''); set('dateTo', '') } }} label="только сегодня" title="Грузы с окном погрузки, пересекающим сегодняшний день" />
              {(v.dateFrom.trim() || v.dateTo.trim()) && (
                <Flag checked={false} onChange={() => { set('dateFrom', ''); set('dateTo', '') }} label="убрать точные даты" title="Сбросить точный диапазон дат погрузки" />
              )}
            </div>
            <DateRange from={v.dateFrom} to={v.dateTo} onFrom={(x) => { set('dateFrom', x); if (x) set('todayOnly', false) }} onTo={(x) => { set('dateTo', x); if (x) set('todayOnly', false) }} />
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ГРУЗ —— */}
        <Section icon={Package} title="Груз" active={cargoN} defaultOpen={cargoN > 0} hint="Полный справочник наименований грузов ATI.SU (все ~120 позиций + контейнеры) и грузы из фактического среза; вес и объём — от/до со стрелками">
          <div className="grid grid-cols-1 gap-1.5">
            <Combo
              label="Наименование груза" value={v.cargo} options={props.options.cargos}
              onChange={(x) => set('cargo', x)} placeholder="что везём — весь каталог ATI.SU"
              ariaLabel="Фильтр: наименование груза"
              title="Грузы из полного справочника ATI.SU + фактический срез; можно ввести свой текст — станет подстрокой"
            />
            {/* вес и объём — рядами: метка слева, поля «от–до» растягиваются
                (директива 17.12.2026: «у веса… нет цифр при повышении — не видно их») */}
            <div className="grid grid-cols-1 gap-1.5">
              <RangeStep label="Вес, т" unit="т" step={1}
                from={v.weightFrom} to={v.weightTo} onFrom={(x) => set('weightFrom', x)} onTo={(x) => set('weightTo', x)}
                fromLabel="Фильтр: вес от, тонн" toLabel="Фильтр: вес до, тонн"
              />
              <RangeStep label="Объём, м³" unit="м³" step={5}
                from={v.volumeFrom} to={v.volumeTo} onFrom={(x) => set('volumeFrom', x)} onTo={(x) => set('volumeTo', x)}
                fromLabel="Фильтр: объём от, м³" toLabel="Фильтр: объём до, м³"
              />
            </div>
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ТРАНСПОРТНОЕ СРЕДСТВО —— */}
        <Section icon={Truck} title="Транспортное средство" active={bodyN} defaultOpen={bodyN > 0} hint="ВСЕ типы кузовов справочника биржи (~75) группами: закрытые и изотермические, открытые, специализированные, контейнерные; выбирается галочками, работает «ИЛИ». Быстрые группы — как «все закр.+изотерм» на ATI.SU">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-1.5">
              {ATI_BODY_QUICK.map((q) => {
                const grp = ATI_BODY_GROUPS.find((g) => g.key === q.key)
                const allOn = grp ? grp.items.every((b) => v.bodies.includes(b)) : false
                const someOn = grp ? grp.items.some((b) => v.bodies.includes(b)) : false
                return (
                  <button
                    key={q.key} type="button"
                    onClick={() => quickGroup(q.key)}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${allOn ? 'border-violet-400 bg-violet-100 text-violet-800' : someOn ? 'border-violet-300 bg-white text-violet-700' : 'border-slate-300 bg-white text-slate-500 hover:border-violet-300'}`}
                    aria-label={`Быстрая группа кузовов: ${q.label}`}
                    title={`Включить/выключить всю группу «${q.label}» (как переключатель биржи)`}
                  >
                    {allOn ? '✓ ' : ''}{q.label}
                  </button>
                )
              })}
            </div>
            <CheckCombo
              label="Тип кузова (весь справочник)" options={props.options.bodies} selected={v.bodies}
              onChange={(x) => set('bodies', x)} groups={bodyGroups}
              ariaLabel="Фильтр: типы кузова — галочки"
              placeholder="любой кузов"
              searchPlaceholder="найти кузов…"
              title="Все типы кузовов справочника ATI.SU (carTypes): тент, фургон, реф, трал, цистерна, контейнеры… — из данных среза биржи"
            />
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ТИП ЗАГРУЗКИ —— */}
        <Section icon={Truck} title="Тип загрузки" active={loadN} defaultOpen={loadN > 0} hint="Как грузят: верхняя, боковая, задняя, с полной растентовкой, со снятием перекладин/стоек, без ворот, гидроборт, аппарели, с обрешеткой, с бортами, боковая с 2-х сторон, налив — справочник loadingTypes биржи; приходит в срезе с грузов площадок">
          <CheckCombo
            label="Способ загрузки" options={props.options.loadings} selected={v.loadings}
            onChange={(x) => set('loadings', x)}
            ariaLabel="Фильтр: типы загрузки — галочки"
            placeholder="любая загрузка"
            searchPlaceholder="найти тип загрузки…"
            title="Тип загрузки из справочника loadingTypes ATI.SU — несколько галочек работают как «ИЛИ»"
          />
        </Section>

        {/* —— РАЗДЕЛ: ОПЛАТА И СТАВКА —— */}
        <Section icon={Wallet} title="Оплата и ставка" active={payN} defaultOpen={payN > 0} hint="Условия оплаты — модель payment cargoes.on_boards: тип (с торгом / без торга / запрос ставки / торги), предоплата (prepayment.percent), ставки с НДС и без (rate_with_vat / rate_without_vat), отсрочка (payment_mode.payment_delay_days)">
          <div className="grid grid-cols-1 gap-1.5">
            <Combo
              label="Форма оплаты" value={v.payment}
              options={ATI_PAYMENT_FILTERS.map((p) => ({ value: p.label }))}
              onChange={(label) => {
                const found = ATI_PAYMENT_FILTERS.find((p) => p.label === label)
                set('payment', found?.key ?? '')
              }}
              placeholder="любая"
              ariaLabel="Фильтр: форма оплаты"
              title="Тип условий оплаты из модели биржи: ставка с торгом, без торга, запрос ставки, торги (payment.type)"
            />
            <div className="flex flex-wrap gap-3">
              <Flag checked={v.prepayOnly} onChange={(x) => set('prepayOnly', x)} label="с предоплатой" title="Только грузы с указанной предоплатой (payment.prepayment.percent > 0)" />
              <Flag checked={v.noRate} onChange={(x) => set('noRate', x)} label="без ставки" title="Грузы, где ставка не указана (фильтр «Без ставки» биржи)" />
              <Flag checked={v.auctionOnly} onChange={(x) => set('auctionOnly', x)} label="только торги" title="Только грузы с торгами (payment.type=auction, есть auction_id)" />
            </div>
            <RangeStep label="Ставка, ₽" unit="₽" step={1000}
              from={v.rateFrom} to={v.rateTo} onFrom={(x) => set('rateFrom', x)} onTo={(x) => set('rateTo', x)}
              fromLabel="Фильтр: ставка от, рублей" toLabel="Фильтр: ставка до, рублей"
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Мин. ставка, ₽/км</span>
              <NumStep unit="₽/км" value={v.perKmFrom} onChange={(x) => set('perKmFrom', x)} placeholder="от" step={1} ariaLabel="Фильтр: минимальная ставка, рублей за километр" />
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Отсрочка не более, банковских дней</span>
              <NumStep unit="дн" value={v.delayTo} onChange={(x) => set('delayTo', x)} placeholder="дней" step={1} ariaLabel="Фильтр: отсрочка платежа не более, банковских дней" />
            </div>
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ДОП. ПАРАМЕТРЫ —— */}
        <Section icon={SlidersHorizontal} title="Доп. параметры" active={extraN} defaultOpen={extraN > 0} hint="Требования к машине (truck.requirements): коники (logging_truck), сцепка (road_train), пневмоход (air_suspension), экипаж (team_driving); кругорейс (route.is_round_trip); опасный класс (truck.adr); разрешения (truck.documents: TIR, CMR, T1, медкнижка) — всё из модели cargoes.on_boards">
          <div className="grid grid-cols-1 gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Показать только:</span>
            <div className="flex flex-wrap gap-3">
              <Flag checked={v.konikiOnly} onChange={(x) => set('konikiOnly', x)} label="с кониками" title="Только грузы, где нужны коники (requirements.logging_truck — металл, лес)" />
              <Flag checked={v.roadTrainOnly} onChange={(x) => set('roadTrainOnly', x)} label="сцепка" title="Только грузы со сцепкой (requirements.road_train)" />
              <Flag checked={v.airSuspOnly} onChange={(x) => set('airSuspOnly', x)} label="пневмоход" title="Только грузы с пневмоподвеской (requirements.air_suspension)" />
              <Flag checked={v.roundTripOnly} onChange={(x) => set('roundTripOnly', x)} label="кругорейсы" title="Только кругорейсы (route.is_round_trip)" />
              <Flag checked={v.adrShow} onChange={(x) => { set('adrShow', x); if (x) set('adrHide', false) }} label="опасные грузы (ADR)" title="Показать только опасные грузы (truck.adr > 0)" />
            </div>
            <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Скрыть из поиска:</span>
            <div className="flex flex-wrap gap-3">
              <Flag checked={v.adrHide} onChange={(x) => { set('adrHide', x); if (x) set('adrShow', false) }} label="опасные грузы (ADR)" title="Скрыть опасные грузы (ADR) из выдачи" />
              <Flag checked={v.teamHide} onChange={(x) => set('teamHide', x)} label="экипаж (2 водителя)" title="Скрыть грузы, где требуется экипаж из двух водителей (requirements.team_driving)" />
            </div>
            <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Нужны документы (truck.documents):</span>
            <div className="flex flex-wrap gap-3">
              <Flag checked={v.tirNeed} onChange={(x) => set('tirNeed', x)} label="TIR" title="Грузы, где нужна книжка МДП TIR (documents.tir)" />
              <Flag checked={v.cmrNeed} onChange={(x) => set('cmrNeed', x)} label="CMR" title="Грузы, где нужна накладная CMR (documents.cmr)" />
              <Flag checked={v.t1Need} onChange={(x) => set('t1Need', x)} label="T1" title="Грузы, где нужна декларация T1 (documents.t1)" />
              <Flag checked={v.medCardNeed} onChange={(x) => set('medCardNeed', x)} label="медкнижка" title="Грузы, где нужна медкнижка (documents.medical_card)" />
            </div>
          </div>
        </Section>

        {/* —— РАЗДЕЛ: УПАКОВКА И ТЕМПЕРАТУРА —— */}
        {/* Прежние «Габариты и догруз» (директива 17.12.2026: «проверить, что
            фильтры совпадают с параметрами ATI.SU; в случае неправды или
            различия убрать»): живая проверка канала by-boards (все 430
            грузов, скрипт verify-ati-filters-live.mts) показала — блок
            габаритов cargos[].sizes не заполнен НИ В ОДНОМ грузе, «догруз»
            (load_type ≠ ftl) не встречается (100% грузов — ftl), палеты 4%,
            температура 1%. Поля существуют в официальной модели
            cargoes.on_boards, но пустые фильтры — обман: убраны; реальные
            и заполненные (температура, палеты) оставлены */}
        <Section icon={Thermometer} title="Упаковка и температура" active={packN} defaultOpen={packN > 0} hint="Температура — truck.temperature (рефрузы, заполняют редко); палеты — упаковка «палеты» (справочник pack_types, код 4) с количеством. Габариты груза (cargos[].sizes) и догруз (load_type ≠ «ftl») в канале площадок не заполняются (живая проверка 17.12.2026: 0 из 430 грузов) — фильтры по ним убраны как всегда пустые; сами габариты видны в карточке груза на карте">
          <div className="grid grid-cols-1 gap-1.5">
            <RangeStep label="Температура, °C" unit="°C" step={1}
              from={v.tempFrom} to={v.tempTo} onFrom={(x) => set('tempFrom', x)} onTo={(x) => set('tempTo', x)}
              fromLabel="Фильтр: температура от, градусов" toLabel="Фильтр: температура до, градусов"
            />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="w-[4.5rem] shrink-0 text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate-400">Палеты, до</span>
              <NumStep className="min-w-0 flex-1" unit="шт" value={v.palletsTo} onChange={(x) => set('palletsTo', x)} placeholder="шт." step={1} ariaLabel="Фильтр: палеты до, штук" />
            </div>
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ПЛОЩАДКИ —— */}
        <Section icon={Store} title="Площадки" active={boardN} defaultOpen={boardN > 0} hint="Закрытые площадки ATI.SU, где висят грузы среза (по ним фирма имеет доступ). Галочки — показывать грузы только выбранных площадок">
          <CheckCombo
            label="Площадки среза" options={props.options.boards} selected={v.boards}
            onChange={(x) => set('boards', x)}
            ariaLabel="Фильтр: площадки — галочки"
            placeholder="все площадки"
            searchPlaceholder="найти площадку…"
            title="Площадки закрытых групп, с которых сняты грузы (бесплатный канал by-boards)"
          />
        </Section>
      </div>

      {/* —— РАЗДЕЛ: ПРОЧЕЕ —— */}
      <Section icon={SlidersHorizontal} title="Прочее" active={otherN} defaultOpen={otherN > 0}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex select-none items-center gap-1.5 text-[11px] text-slate-700" title="Скрыть грузы и заявки, уже взятые с площадок в работу (изумрудная подсветка)">
            <Checkbox
              checked={v.notTaken}
              onCheckedChange={(checked) => set('notTaken', checked === true)}
              aria-label="Фильтр: только не взятые в заявки"
            />
            только не взятые в заявки
          </label>
          <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-500" title="Сколько сущностей слоя ATI.su проходит фильтр прямо сейчас">
            подходит: {props.dealsCount} {plural(props.dealsCount, ['заявка', 'заявки', 'заявок'])} · {props.loadsCount} {plural(props.loadsCount, ['груз', 'груза', 'грузов'])}
          </span>
        </div>
      </Section>
    </div>
  )
}

/** ПАНЕЛЬ ЦЕЛИКОМ (тело + футер «Сбросить» + footerExtra) — закреплённая
 *  панель под тулбаром карты; в popover кнопки рендерит сам AtiFilterControl */
export function AtiFilterFields(props: {
  value: AtiFilterState
  onChange: Dispatch<SetStateAction<AtiFilterState>>
  options: AtiFilterOptions
  dealsCount: number
  loadsCount: number
  footerExtra?: ReactNode
}) {
  const n = atiFilterActiveCount(props.value)
  return (
    <div className="flex flex-col gap-2">
      <AtiFilterBody
        value={props.value}
        onChange={props.onChange}
        options={props.options}
        dealsCount={props.dealsCount}
        loadsCount={props.loadsCount}
      />
      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-200/70 pt-1.5">
        {n > 0 && (
          <Button
            variant="ghost" size="sm"
            className="h-7 gap-1 px-2 text-[11px] text-slate-500 hover:text-slate-800"
            onClick={() => props.onChange({ ...ATI_FILTER_EMPTY })}
            title="Снять все условия фильтра"
          >
            <RotateCcw className="h-3 w-3" aria-hidden /> Сбросить
          </Button>
        )}
        {props.footerExtra}
      </div>
    </div>
  )
}

/** кнопка «фильтры» рядом с календарём слоя + popover (панель под тулбаром
 *  живёт в OrdersMapMode — она использует те же AtiFilterFields) */
export function AtiFilterControl(props: {
  value: AtiFilterState
  onChange: Dispatch<SetStateAction<AtiFilterState>>
  open: boolean
  onOpenChange: Dispatch<SetStateAction<boolean>>
  pinned: boolean
  onPinToggle: () => void
  options: AtiFilterOptions
  dealsCount: number
  loadsCount: number
}) {
  const n = atiFilterActiveCount(props.value)
  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant={n > 0 ? 'default' : 'ghost'} size="sm"
          className="h-6 gap-1.5 px-1.5 font-mono text-[11px]"
          aria-label={`Фильтры ATI.su · ${atiFilterActiveLabel(n)}`}
          title={`Фильтры ATI.su — полный набор, как в поиске грузов биржи: ${atiFilterActiveLabel(n)}. География (+точно), дата погрузки, груз (весь каталог), кузова (весь справочник, группами), тип загрузки, оплата и ставка (предоплата, без ставки, ₽/км), доп. параметры (коники, кругорейсы, ADR), упаковка и температура, площадки. «Закрепить» — панель остаётся открытой под тулбаром`}
        >
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
          <ListFilter className={`h-3 w-3 shrink-0 ${n > 0 ? 'text-white' : 'text-slate-400'}`} aria-hidden />
          <span className={`whitespace-nowrap ${n > 0 ? 'text-white' : 'text-slate-400'}`}>фильтры{n > 0 ? ` · ${n}` : ''}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        // ШИРИНА (директива 25.12.2026 «сделай ширину выше — элементы обрезаются»):
        // раньше было w-[min(94vw,740px)] — 740px НИЖЕ брейкпоинта md (768px),
        // поэтому сетка секций ВСЕГДА оставалась одной узкой колонкой и
        // подписи/поля/кнопки обрезались правым краем. Теперь панель широкая:
        // на десктопе две колонки секций (grid md:grid-cols-2 в AtiFilterBody
        // наконец срабатывает), у полей и чекбоксов хватает места; на узких
        // экранах — 96vw, как раньше (Radix сам двигает, чтобы не вылезла)
        className="flex max-h-[min(80vh,760px)] w-[min(96vw,1240px)] flex-col gap-0 overflow-hidden p-0"
        align="start"
      >
        {/* шапка — всегда видна */}
        <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-100 bg-white px-3 py-2 text-[11px] font-semibold text-slate-700">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
          <span className="min-w-0 truncate">ФИЛЬТРЫ ATI.SU — полный набор биржи</span>
          <span className="ml-auto shrink-0 whitespace-nowrap font-normal text-slate-400" title="Разделы свернуты: клик по заголовку разворачивает">
            {atiFilterActiveLabel(n)}
          </span>
        </div>
        {/* тело: прокручивается, секции свернуты — в стандартном зуме открывается целиком */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
          <AtiFilterBody
            value={props.value}
            onChange={props.onChange}
            options={props.options}
            dealsCount={props.dealsCount}
            loadsCount={props.loadsCount}
          />
        </div>
        {/* футер — закреплён внизу: кнопки доступны без прокрутки */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-slate-200/70 bg-white px-3 py-1.5">
          {n > 0 && (
            <Button
              variant="ghost" size="sm"
              className="h-7 gap-1 px-2 text-[11px] text-slate-500 hover:text-slate-800"
              onClick={() => props.onChange({ ...ATI_FILTER_EMPTY })}
              title="Снять все условия фильтра"
            >
              <RotateCcw className="h-3 w-3" aria-hidden /> Сбросить
            </Button>
          )}
          <Button
            variant={props.pinned ? 'outline' : 'default'} size="sm"
            className="h-7 gap-1 px-2 text-[11px]"
            onClick={() => { props.onPinToggle(); props.onOpenChange(false) }}
            title={props.pinned ? 'Открепить панель фильтров (значения останутся)' : 'Закрепить панель под тулбаром: не закрывается при клике вне, пока не открепишь; значения сохраняются'}
          >
            {props.pinned ? <PinOff className="h-3 w-3" aria-hidden /> : <Pin className="h-3 w-3" aria-hidden />}
            {props.pinned ? 'Открепить' : 'Закрепить'}
          </Button>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => props.onOpenChange(false)} title="Свернуть панель (значения фильтров продолжают действовать)">
            Готово
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ——— хранилище (v3 + миграция v2/v1) ———

function fromV2(old: Record<string, unknown>): AtiFilterState {
  return {
    ...ATI_FILTER_EMPTY,
    from: String(old.from ?? ''),
    to: String(old.to ?? ''),
    cargo: String(old.cargo ?? ''),
    bodies: Array.isArray(old.bodies) ? (old.bodies as string[]).map(String) : [],
    weightFrom: String(old.weightFrom ?? ''),
    weightTo: String(old.weightTo ?? ''),
    volumeFrom: String(old.volumeFrom ?? ''),
    volumeTo: String(old.volumeTo ?? ''),
    rateFrom: String(old.rateFrom ?? ''),
    rateTo: String(old.rateTo ?? ''),
    payment: String(old.payment ?? ''),
    notTaken: !!old.notTaken,
  }
}

export function loadAtiFilterState(): AtiFilterState {
  if (typeof window === 'undefined') return { ...ATI_FILTER_EMPTY }
  try {
    const raw3 = window.localStorage.getItem(ATI_FILTER_STORE_KEY)
    if (raw3) {
      const parsed = JSON.parse(raw3)?.filter
      if (parsed && Array.isArray(parsed.bodies)) {
        // копируем ТОЛЬКО известные ключи: убранные условия (габариты,
        // догруз) не должны воскресать из старого сохранённого состояния
        const clean: Record<string, unknown> = { ...ATI_FILTER_EMPTY }
        for (const key of Object.keys(ATI_FILTER_EMPTY)) {
          if (key in parsed) clean[key] = parsed[key]
        }
        return clean as unknown as AtiFilterState
      }
    }
    // миграция v2 (панель разделов: комбобоксы, кузова-галочки, стрелочки)
    const raw2 = window.localStorage.getItem(ATI_FILTER_STORE_KEY_V2)
    if (raw2) {
      const parsed = JSON.parse(raw2)?.filter
      if (parsed && Array.isArray(parsed.bodies)) return fromV2(parsed)
    }
    // миграция v1 (строковые поля, кузов — строка)
    const raw1 = window.localStorage.getItem(ATI_FILTER_STORE_KEY_V1)
    if (raw1) {
      const old = JSON.parse(raw1)?.filter
      if (old) {
        return fromV2({
          ...old,
          bodies: old.bodies ? [String(old.bodies)] : [],
        })
      }
    }
  } catch { /* приватный режим — без сохранения */ }
  return { ...ATI_FILTER_EMPTY }
}

export function loadAtiFilterPinned(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(ATI_FILTER_STORE_KEY)
      ?? window.localStorage.getItem(ATI_FILTER_STORE_KEY_V2)
      ?? window.localStorage.getItem(ATI_FILTER_STORE_KEY_V1)
    return !!JSON.parse(raw ?? '{}')?.pinned
  } catch { return false }
}

export function saveAtiFilterState(f: AtiFilterState, pinned: boolean): void {
  try {
    window.localStorage.setItem(ATI_FILTER_STORE_KEY, JSON.stringify({ filter: f, pinned }))
    // старые ключи убираем — миграция выполнена
    window.localStorage.removeItem(ATI_FILTER_STORE_KEY_V2)
    window.localStorage.removeItem(ATI_FILTER_STORE_KEY_V1)
  } catch { /* приватный режим — без сохранения */ }
}
