'use client'

// ---------------------------------------------------------------------------
// Панель фильтров категории «ATI.su» слоя карты «Распределение и поиск
// обратных рейсов» — переработка по директиве пользователя:
//
//  • Погрузка/Выгрузка — КРАСИВЫЕ выпадающие списки (комбобоксы с поиском)
//    по фактической географии грузов: города, регионы, деревни, пгт — всё,
//    что есть в данных ATI.SU (заявки биржи + грузы закрытых площадок);
//  • Груз — выпадающий список из грузов ATI.SU, которые есть (плюс живой
//    поиск свободным текстом, если пункта нет в списке);
//  • Транспортное средство — типы кузовов ATI.SU (справочник биржи),
//    выбираются ГАЛОЧКАМИ (несколько сразу — «ИЛИ»);
//  • Фирма — УБРАНА (не параметр поиска в работе логиста);
//  • Плечо — УБРАНО (не параметр: расстояние — свойство маршрута);
//  • Вес / Объём / Ставка — поля «от–до» со СТРЕЛКАМИ вверх и вниз
//    (клик ▲▼ — шаг значения; можно и ввести вручную);
//  • панель разделена на РАЗДЕЛЫ: География · Груз · Транспортное
//    средство · Оплата и ставка · Прочее;
//  • фильтр даты погрузки живёт в календаре слоя на тулбаре карты.
//
// Значения фильтра и закрепление панели — localStorage (v2, с миграцией v1).
// ---------------------------------------------------------------------------
import { useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/kontur/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Check, ChevronDown, ChevronUp, ListFilter, MapPin, Package, Pin, PinOff, RotateCcw, Search, SlidersHorizontal, Truck, Wallet, X } from 'lucide-react'
import { C_ATI } from '@/components/kontur/proto/OrdersMapMode'
import { MARKET_CITIES, CARGO_NAMES } from '@/lib/kontur/atisu/market-stubs'
import type { AtiBoardLoadDto, AtiDealDto } from '@/lib/kontur/client-types'

// ——— состояние фильтра (v2: без фирмы и плеча, кузова — массив) ———
export interface AtiFilterState {
  from: string        // пункт погрузки — из списка географии (или подстрока)
  to: string          // пункт выгрузки
  cargo: string       // груз — из списка грузов ATI.SU (или подстрока)
  bodies: string[]    // типы кузова ATI.SU — галочки, «ИЛИ»
  weightFrom: string  // вес, т — от (строки; пусто = без ограничения)
  weightTo: string    // вес, т — до
  volumeFrom: string  // объём, м³ — от
  volumeTo: string    // объём, м³ — до
  rateFrom: string    // ставка, ₽ — от
  rateTo: string      // ставка, ₽ — до
  payment: string     // форма оплаты ATI: '' = любая
  notTaken: boolean   // скрыть взятые в заявки
}

/** официальные формы оплаты ATI.SU, встречающиеся в грузах */
const ATI_PAYMENT_LABELS: Record<string, string> = {
  'with-bargaining': 'торг возможен',
  'rate-request': 'ставка по запросу',
  'without-bargaining': 'без торга',
  cashless_vat: 'б/н с НДС',
  cashless: 'б/н без НДС',
  cash: 'наличные',
  card: 'на карту',
}

export const ATI_FILTER_EMPTY: AtiFilterState = {
  from: '', to: '', cargo: '', bodies: [],
  weightFrom: '', weightTo: '', volumeFrom: '', volumeTo: '',
  rateFrom: '', rateTo: '', payment: '', notTaken: false,
}
export const ATI_FILTER_STORE_KEY = 'kontur.ordersmap.ati-filter.v2'
/** прежний ключ (v1) — из него мигрируем значения один раз */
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
/** подстрока (регистр не важен); пустой фильтр — всё проходит */
function ciIncludes(where: string | null | undefined, what: string): boolean {
  const w = what.trim()
  if (!w) return true
  return String(where ?? '').toLowerCase().includes(w.toLowerCase())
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
/** кузовы сущности — список строк (у заявки/груза строка через запятую) */
function bodyListOf(bodies: string | null | undefined): string[] {
  return String(bodies ?? '')
    .split(/[,;/]/)
    .map((s) => s.trim())
    .filter(Boolean)
}
/** выбранные кузова проходят? — любой выбранный совпадает с любым кузовом сущности (ИЛИ) */
function bodiesPass(entityBodies: string | null | undefined, selected: string[]): boolean {
  if (selected.length === 0) return true
  const list = bodyListOf(entityBodies)
  return selected.some((sel) => list.some((b) => {
    const a = b.toLowerCase()
    const s = sel.toLowerCase()
    return a === s || a.includes(s) || s.includes(a)
  }))
}
/** сколько условий фильтра задано (для бейджа на кнопке) */
export function atiFilterActiveCount(f: AtiFilterState): number {
  let n = 0
  if (f.from.trim()) n++
  if (f.to.trim()) n++
  if (f.cargo.trim()) n++
  if (f.bodies.length > 0) n++
  if (atiNum(f.weightFrom) != null || atiNum(f.weightTo) != null) n++
  if (atiNum(f.volumeFrom) != null || atiNum(f.volumeTo) != null) n++
  if (atiNum(f.rateFrom) != null || atiNum(f.rateTo) != null) n++
  if (f.payment) n++
  if (f.notTaken) n++
  return n
}
/** фильтр заявки биржи */
export function atiFilterPassDeal(d: AtiDealDto, f: AtiFilterState): boolean {
  if (!ciIncludes(d.from, f.from) && !ciIncludes(d.fromRegion, f.from)) return false
  if (!ciIncludes(d.to, f.to) && !ciIncludes(d.toRegion, f.to)) return false
  if (!ciIncludes(d.cargo, f.cargo)) return false
  if (!bodiesPass(d.bodies, f.bodies)) return false
  if (!atiRangePass(f.weightFrom, f.weightTo, d.weightT)) return false
  if (!atiRangePass(f.volumeFrom, f.volumeTo, d.volumeM3)) return false
  if (!atiRangePass(f.rateFrom, f.rateTo, d.rate)) return false
  if (f.payment && d.payment !== f.payment) return false
  if (f.notTaken && d.source === 'board') return false
  return true
}
/** фильтр груза площадки (notTaken — груз, у которого уже есть заявка с тем же loadId) */
export function atiFilterPassLoad(
  l: AtiBoardLoadDto,
  f: AtiFilterState,
  claimedLoadIds: { has: (id: string) => boolean },
): boolean {
  if (!ciIncludes(l.from, f.from) && !ciIncludes(l.fromRegion, f.from)) return false
  if (!ciIncludes(l.to, f.to) && !ciIncludes(l.toRegion, f.to)) return false
  if (!ciIncludes(l.cargo, f.cargo)) return false
  if (!bodiesPass(l.bodies, f.bodies)) return false
  if (!atiRangePass(f.weightFrom, f.weightTo, l.weightT)) return false
  if (!atiRangePass(f.volumeFrom, f.volumeTo, l.volumeM3)) return false
  if (!atiRangePass(f.rateFrom, f.rateTo, l.rate)) return false
  if (f.payment && l.payment !== f.payment) return false
  if (f.notTaken && claimedLoadIds.has(l.loadId)) return false
  return true
}
/** подпись числа фильтров для кнопки и панели */
export function atiFilterActiveLabel(n: number): string {
  return n > 0 ? `задано ${n} ${plural(n, ['условие', 'условия', 'условий'])}` : 'условий нет — показано всё'
}

// ——— ОПЦИИ СПИСКОВ: всё, что есть в ATI.SU-данных слоя (заявки + грузы
//  площадок), плюс базовые справочники биржи — города выдачи, грузы и
//  официальные типы кузовов ATI.SU ———

/** пункт географии: город/деревня/пгт (без пометки) или регион (tag) */
export interface FilterOption { value: string; tag?: string }

export interface AtiFilterOptions {
  fromPlaces: FilterOption[]
  toPlaces: FilterOption[]
  cargos: FilterOption[]
  bodies: string[]
}

/** официальные типы кузовов ATI.SU (справочник биржи, carTypes) */
export const ATI_BODY_TYPES = [
  'тент', 'бортовая', 'рефрижератор', 'изотерм', 'цельномет.', 'контейнерная',
  'автоцистерна', 'самосвал', 'лесовоз', 'панелевоз', 'зерновоз',
  'бетоносмеситель', 'металловоз', 'площадка', 'фургон',
]

/** собрать опции фильтров из фактических данных слоя */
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
    for (const b of bodyListOf(l.bodies)) pushBody(b)
  }
  // базовая география выдачи (демо-набор биржи) и грузы биржи — чтобы списки
  // были содержательны и без съёма площадок
  for (const c of MARKET_CITIES) { pushPlace(c) }
  for (const c of CARGO_NAMES) pushCargo(c)
  // официальные типы кузовов ATI.SU — всегда доступны галочками
  for (const b of ATI_BODY_TYPES) pushBody(b)

  const byRu = (a: FilterOption, b: FilterOption) => a.value.localeCompare(b.value, 'ru')
  return {
    fromPlaces: [...places.values()].sort(byRu),
    toPlaces: [...places.values()].sort(byRu),
    cargos: [...cargos.values()].sort(byRu),
    bodies: [...bodies.values()],
  }
}

// ---------------------------------------------------------------------------
// UI-атомы: красивый комбобокс с поиском, чекбокс-список, поле со стрелками
// ---------------------------------------------------------------------------

/** маленькая подпись раздела фильтров */
function Section({ icon: Icon, title, hint, active, children }: {
  icon: typeof MapPin
  title: string
  hint?: string
  active?: number
  children: ReactNode
}) {
  return (
    <section className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-2">
      <header className="mb-1.5 flex items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 text-violet-500" aria-hidden />
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{title}</span>
        {!!active && active > 0 && (
          <span className="rounded-full bg-violet-100 px-1.5 py-px text-[9px] font-bold text-violet-700">{active}</span>
        )}
        {hint && <span className="ml-auto text-[9px] text-slate-400" title={hint}>?</span>}
      </header>
      {children}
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

  // открытие: чистый поиск + фокус в поле (в следующем кадре — поповер
  // монтируется); setState — в обработчике события, не в эффекте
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

/** ЧЕКБОКС-СПИСОК (транспортное средство из ATI.SU — галочками, несколько) */
function CheckCombo({ label, options, selected, onChange, ariaLabel, title }: {
  label: string
  options: string[]
  selected: string[]
  onChange: (v: string[]) => void
  ariaLabel: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ql = q.trim().toLowerCase()
  const filtered = ql ? options.filter((o) => o.toLowerCase().includes(ql)) : options
  const toggle = (o: string) => onChange(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o])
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
              {selected.length === 0 ? 'любой' : selected.length === 1 ? selected[0] : `${selected[0]} +${selected.length - 1}`}
            </span>
            {selected.length > 0 && (
              <span className="rounded-full bg-violet-600 px-1.5 text-[9px] font-bold text-white">{selected.length}</span>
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
              placeholder="найти кузов…"
              className="h-7 w-full bg-transparent text-[12px] outline-none placeholder:text-slate-400"
              aria-label={`Поиск типа кузова`}
            />
          </div>
          <div className="max-h-52 overflow-y-auto py-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {filtered.map((o) => (
              <label
                key={o}
                className="flex cursor-pointer select-none items-center gap-2 px-2.5 py-1.5 text-[12px] text-slate-700 hover:bg-violet-50"
              >
                <Checkbox checked={selected.includes(o)} onCheckedChange={() => toggle(o)} aria-label={`Кузов: ${o}`} />
                <span className="min-w-0 flex-1 truncate">{o}</span>
              </label>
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

/** поле «от–до» СО СТРЕЛКАМИ вверх/вниз: клик ▲▼ — шаг значения (Shift — крупнее) */
function NumStep({ unit, value, onChange, placeholder, step, ariaLabel }: {
  unit: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  step: number
  ariaLabel: string
}) {
  const nudge = (dir: 1 | -1, shift: boolean) => {
    const mult = shift ? 10 : 1
    const cur = atiNum(value)
    const next = Math.max(0, Math.round(((cur ?? 0) + dir * step * mult) * 100) / 100)
    onChange(next === 0 ? '' : String(next))
  }
  return (
    <span className="flex min-w-0 items-stretch overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-violet-300 focus-within:ring-2 focus-within:ring-violet-200">
      <input
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        title={ariaLabel}
        className="h-8 min-w-0 flex-1 border-0 bg-transparent px-2 text-[12px] tabular-nums text-slate-800 outline-none placeholder:text-slate-400"
      />
      <span className="flex shrink-0 flex-col border-l border-slate-200" role="group" aria-label={`Шаг значения (${step} ${unit}, с Shift — ×10)`}>
        <button
          type="button"
          onClick={(e) => nudge(1, e.shiftKey)}
          className="flex h-4 w-6 items-center justify-center text-slate-400 hover:bg-violet-50 hover:text-violet-700"
          aria-label={`Увеличить на ${step} ${unit}`}
          title={`Увеличить на ${step} ${unit} (Shift — ×10)`}
        >
          <ChevronUp className="h-3 w-3" aria-hidden />
        </button>
        <button
          type="button"
          onClick={(e) => nudge(-1, e.shiftKey)}
          className="flex h-4 w-6 items-center justify-center border-t border-slate-200 text-slate-400 hover:bg-violet-50 hover:text-violet-700"
          aria-label={`Уменьшить на ${step} ${unit}`}
          title={`Уменьшить на ${step} ${unit} (Shift — ×10)`}
        >
          <ChevronDown className="h-3 w-3" aria-hidden />
        </button>
      </span>
    </span>
  )
}

/** пара «от–до» со стрелками — подпись + два поля со спиннерами */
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
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</span>
      <span className="flex items-center gap-1.5">
        <NumStep unit={unit} value={from} onChange={onFrom} placeholder="от" step={step} ariaLabel={fromLabel} />
        <span className="shrink-0 text-slate-300" aria-hidden>–</span>
        <NumStep unit={unit} value={to} onChange={onTo} placeholder="до" step={step} ariaLabel={toLabel} />
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ПАНЕЛЬ ФИЛЬТРОВ — разделы: География · Груз · Транспорт · Оплата · Прочее
// ---------------------------------------------------------------------------

export function AtiFilterFields(props: {
  value: AtiFilterState
  onChange: Dispatch<SetStateAction<AtiFilterState>>
  options: AtiFilterOptions
  dealsCount: number
  loadsCount: number
  footerExtra?: ReactNode
}) {
  const { value: v, onChange } = props
  const set = <K extends keyof AtiFilterState>(k: K, val: AtiFilterState[K]) => onChange((s) => ({ ...s, [k]: val }))
  // активных условий по разделам — бейдж в шапке каждого раздела
  const geoN = (v.from.trim() ? 1 : 0) + (v.to.trim() ? 1 : 0)
  const cargoN = (v.cargo.trim() ? 1 : 0)
    + (atiNum(v.weightFrom) != null || atiNum(v.weightTo) != null ? 1 : 0)
    + (atiNum(v.volumeFrom) != null || atiNum(v.volumeTo) != null ? 1 : 0)
  const bodyN = v.bodies.length > 0 ? 1 : 0
  const payN = (v.payment ? 1 : 0) + (atiNum(v.rateFrom) != null || atiNum(v.rateTo) != null ? 1 : 0)
  const otherN = v.notTaken ? 1 : 0
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {/* —— РАЗДЕЛ: ГЕОГРАФИЯ —— */}
        <Section icon={MapPin} title="География" active={geoN} hint="Города, регионы, деревни и пгт — вся география грузов ATI.SU, которая есть в данных. Дата погрузки — в календаре слоя на тулбаре карты">
          <div className="grid grid-cols-1 gap-1.5">
            <Combo
              label="Погрузка" value={v.from} options={props.options.fromPlaces}
              onChange={(x) => set('from', x)} placeholder="откуда — город/регион"
              ariaLabel="Фильтр: пункт погрузки"
              title="Откуда: город, регион, деревня или пгт из фактической географии грузов ATI.SU"
            />
            <Combo
              label="Выгрузка" value={v.to} options={props.options.toPlaces}
              onChange={(x) => set('to', x)} placeholder="куда — город/регион"
              ariaLabel="Фильтр: пункт выгрузки"
              title="Куда: город, регион, деревня или пгт из фактической географии грузов ATI.SU"
            />
          </div>
        </Section>

        {/* —— РАЗДЕЛ: ГРУЗ —— */}
        <Section icon={Package} title="Груз" active={cargoN} hint="Грузы — из ATI.SU (что есть в выдаче). Вес и объём — от/до со стрелками">
          <div className="grid grid-cols-1 gap-1.5">
            <Combo
              label="Груз" value={v.cargo} options={props.options.cargos}
              onChange={(x) => set('cargo', x)} placeholder="что везём — из грузов ATI.SU"
              ariaLabel="Фильтр: груз"
              title="Грузы из выдачи ATI.SU, которые есть в данных; можно ввести свой текст — станет подстрокой"
            />
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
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
        <Section icon={Truck} title="Транспортное средство" active={bodyN} hint="Типы кузовов — справочник ATI.SU; выбираются галочками, работает «ИЛИ»">
          <CheckCombo
            label="Кузов (ATI.SU)" options={props.options.bodies} selected={v.bodies}
            onChange={(x) => set('bodies', x)}
            ariaLabel="Фильтр: типы кузова — галочки"
            title="Тип кузова из справочника ATI.SU — галочками; можно несколько (например, тент и бортовая)"
          />
        </Section>

        {/* —— РАЗДЕЛ: ОПЛАТА И СТАВКА —— */}
        <Section icon={Wallet} title="Оплата и ставка" active={payN} hint="Форма оплаты — как в грузах ATI.SU; ставка — от/до со стрелками">
          <div className="grid grid-cols-1 gap-1.5">
            <Combo
              label="Форма оплаты" value={v.payment}
              options={Object.entries(ATI_PAYMENT_LABELS).map(([value, label]) => ({ value: label }))}
              onChange={(label) => {
                const code = Object.entries(ATI_PAYMENT_LABELS).find(([, l]) => l === label)?.[0] ?? ''
                set('payment', code)
              }}
              placeholder="любая"
              ariaLabel="Фильтр: форма оплаты"
              title="Форма оплаты груза ATI.SU"
            />
            <RangeStep label="Ставка, ₽" unit="₽" step={1000}
              from={v.rateFrom} to={v.rateTo} onFrom={(x) => set('rateFrom', x)} onTo={(x) => set('rateTo', x)}
              fromLabel="Фильтр: ставка от, рублей" toLabel="Фильтр: ставка до, рублей"
            />
          </div>
        </Section>
      </div>

      {/* —— РАЗДЕЛ: ПРОЧЕЕ —— */}
      <Section icon={SlidersHorizontal} title="Прочее" active={otherN}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex select-none items-center gap-1.5 text-[11px] text-slate-700" title="Скрыть грузы и заявки, уже взятые с площадок в работу (изумрудная подсветка)">
            <Checkbox
              checked={v.notTaken}
              onCheckedChange={(checked) => set('notTaken', checked === true)}
              aria-label="Фильтр: только не взятые в заявки"
            />
            только не взятые в заявки
          </label>
          <span className="font-mono text-[11px] text-slate-500" title="Сколько сущностей слоя ATI.su проходит фильтр прямо сейчас">
            подходит: {props.dealsCount} {plural(props.dealsCount, ['заявка', 'заявки', 'заявок'])} · {props.loadsCount} {plural(props.loadsCount, ['груз', 'груза', 'грузов'])}
          </span>
        </div>
      </Section>

      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-200/70 pt-1.5">
        {atiFilterActiveCount(v) > 0 && (
          <Button
            variant="ghost" size="sm"
            className="h-7 gap-1 px-2 text-[11px] text-slate-500 hover:text-slate-800"
            onClick={() => onChange({ ...ATI_FILTER_EMPTY })}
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
          title={`Фильтры ATI.su (заявки и грузы биржи): ${atiFilterActiveLabel(n)}. Погрузка и выгрузка (города, регионы, деревни, пгт), груз, кузов — галочками, вес, объём, ставка со стрелками, форма оплаты, только не взятые. «Закрепить» — панель остаётся открытой под тулбаром, пока не открепишь`}
        >
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
          <ListFilter className={`h-3 w-3 shrink-0 ${n > 0 ? 'text-white' : 'text-slate-400'}`} aria-hidden />
          <span className={n > 0 ? 'text-white' : 'text-slate-400'}>фильтры{n > 0 ? ` · ${n}` : ''}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[520px] p-3" align="start">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
          <span className="h-2 w-2 rounded-full" style={{ background: C_ATI }} aria-hidden />
          ФИЛЬТРЫ ATI.SU — заявки и грузы биржи
        </div>
        <AtiFilterFields
          value={props.value}
          onChange={props.onChange}
          options={props.options}
          dealsCount={props.dealsCount}
          loadsCount={props.loadsCount}
          footerExtra={
            <>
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
            </>
          }
        />
      </PopoverContent>
    </Popover>
  )
}

// ——— хранилище (v2 + миграция v1: фирма и плечо выброшены, bodies → массив) ———

export function loadAtiFilterState(): AtiFilterState {
  if (typeof window === 'undefined') return { ...ATI_FILTER_EMPTY }
  try {
    const raw2 = window.localStorage.getItem(ATI_FILTER_STORE_KEY)
    if (raw2) {
      const parsed = JSON.parse(raw2)?.filter
      if (parsed && Array.isArray(parsed.bodies)) return { ...ATI_FILTER_EMPTY, ...parsed }
    }
    // миграция v1 (прежняя форма: строковые поля, кузов — строка, была фирма и плечо)
    const raw1 = window.localStorage.getItem(ATI_FILTER_STORE_KEY_V1)
    if (raw1) {
      const old = JSON.parse(raw1)?.filter
      if (old) {
        return {
          ...ATI_FILTER_EMPTY,
          from: String(old.from ?? ''),
          to: String(old.to ?? ''),
          cargo: String(old.cargo ?? ''),
          bodies: old.bodies ? [String(old.bodies)] : [],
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
    }
  } catch { /* приватный режим — без сохранения */ }
  return { ...ATI_FILTER_EMPTY }
}

export function loadAtiFilterPinned(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(ATI_FILTER_STORE_KEY) ?? window.localStorage.getItem(ATI_FILTER_STORE_KEY_V1)
    return !!JSON.parse(raw ?? '{}')?.pinned
  } catch { return false }
}

export function saveAtiFilterState(f: AtiFilterState, pinned: boolean): void {
  try {
    window.localStorage.setItem(ATI_FILTER_STORE_KEY, JSON.stringify({ filter: f, pinned }))
    // старый ключ убираем — миграция выполнена
    window.localStorage.removeItem(ATI_FILTER_STORE_KEY_V1)
  } catch { /* приватный режим — без сохранения */ }
}
