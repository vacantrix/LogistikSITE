'use client'

// АВТОКОМПЛИТ ГОРОДА — поле фильтров «Погрузка»/«Выгрузка» панели ATI.SU.
//
// При печатании (≥2 символов, debounce 300 мс) — подсказки официального
// справочника биржи: GET /kontur/api/atisu/cities/suggest → бесплатный
// POST /gw/gis-dict/v1/autocomplete/suggestions (раздел «Словари адресов»,
// белый список гварда платформы). Каждая строка — город с регионом и city_id.
//
// Ниже — локальная география среза (города/регионы из фактических грузов,
// прежнее поведение): она же — офлайн-фолбэк, если справочник недоступен.
// Значение фильтра — имя города (placePass фильтра матчит по имени, как и
// раньше), выбранная подсказка дополнительно кэшируется в AtiCity сервером.
import { useEffect, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Check, ChevronDown, Loader2, MapPin, Search, X } from 'lucide-react'

function plural(n: number, forms: [string, string, string]): string {
  const d = n % 10
  const h = n % 100
  if (d === 1 && h !== 11) return forms[0]
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return forms[1]
  return forms[2]
}

export interface CityFilterOption { value: string; tag?: string }

export type AtiCitySuggestionDto = {
  cityId: number
  name: string
  shortType: string
  region: string | null
  regionId: number | null
  country: string | null
  address: string | null
  lat: number | null
  lng: number | null
  altName: string | null
}

export function AtiCityCombo({ label, value, options, onChange, placeholder, ariaLabel, title }: {
  label: string
  value: string
  options: CityFilterOption[]
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [remote, setRemote] = useState<AtiCitySuggestionDto[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fetchSeq = useRef(0)

  const openChange = (v: boolean) => {
    setOpen(v)
    if (v) {
      setQ('')
      setRemote([])
      setFailed(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  // подсказки официального справочника: debounce 300 мс, ≥2 символов,
  // ответы устаревших запросов игнорируем (fetchSeq). Короткий запрос —
  // просто без запроса: видимость подсказок определяется при рендере
  // (showRemote), состояние в эффекте не трогаем (react-hooks/set-state-in-effect)
  useEffect(() => {
    const seq = ++fetchSeq.current
    const query = q.trim()
    if (timerRef.current) clearTimeout(timerRef.current)
    if (query.length < 2) return
    timerRef.current = setTimeout(async () => {
      setLoading(true)
      try {
        const res = await fetch(`/kontur/api/atisu/cities/suggest?q=${encodeURIComponent(query)}`)
        if (seq !== fetchSeq.current) return
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { suggestions?: AtiCitySuggestionDto[] }
        setRemote((data.suggestions ?? []).slice(0, 10))
        setFailed(false)
      } catch {
        if (seq !== fetchSeq.current) return
        setRemote([])
        setFailed(true)
      } finally {
        if (seq === fetchSeq.current) setLoading(false)
      }
    }, 300)
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [q])

  const ql = q.trim().toLowerCase()
  // подсказки справочника показываем только для запроса ≥2 символов
  const showRemote = ql.length >= 2
  const local = ql
    ? options.filter((o) => o.value.toLowerCase().includes(ql) || o.tag?.toLowerCase().includes(ql))
    : options
  // официальные города, которых нет в локальном списке (дубли не рисуем)
  const remoteList = showRemote ? remote : []
  const remoteNames = new Set(remoteList.map((r) => r.name.toLowerCase()))
  const remoteUnique = remoteList.filter((r) => !local.some((o) => o.value.toLowerCase() === r.name.toLowerCase()))

  const pick = (v: string) => {
    onChange(v === value ? '' : v)
    setOpen(false)
  }
  const pickByEnter = () => {
    if (remoteUnique.length > 0) pick(remoteUnique[0].name)
    else if (local.length > 0) pick(local[0].value)
    else if (q.trim()) pick(q.trim())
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
            <MapPin className={`h-3.5 w-3.5 shrink-0 ${value ? 'text-violet-500' : 'text-slate-400'}`} aria-hidden />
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
        <PopoverContent className="w-[300px] p-0" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
          <div className="flex items-center gap-1.5 border-b border-slate-100 px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pickByEnter() } }}
              placeholder="печатайте город — подскажет справочник ATI.SU…"
              className="h-7 w-full bg-transparent text-[12px] outline-none placeholder:text-slate-400"
              aria-label={`Поиск города: ${ariaLabel}`}
            />
            {loading && showRemote ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-400" aria-label="Идёт поиск в справочнике" />
            ) : q ? (
              <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setQ('')} aria-label="Очистить поиск">
                <X className="h-3 w-3" aria-hidden />
              </button>
            ) : null}
          </div>
          <div className="max-h-64 overflow-y-auto py-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {showRemote && !loading && remoteUnique.length === 0 && !failed && local.length === 0 && (
              <div className="px-2.5 py-1.5 text-[11px] text-slate-400">в справочнике ничего не нашлось</div>
            )}
            {remoteUnique.map((r) => {
              const selected = value.toLowerCase() === r.name.toLowerCase()
              return (
                <button
                  key={`ati-${r.cityId}`}
                  type="button"
                  onClick={() => pick(r.name)}
                  title={`Город справочника ATI.SU · city_id ${r.cityId}${r.address ? ` · ${r.address}` : ''}`}
                  className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors ${selected ? 'bg-violet-100/80 font-semibold text-violet-900' : 'text-slate-700 hover:bg-violet-50'}`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {selected && <Check className="h-3.5 w-3.5 text-violet-600" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="text-slate-400">{r.shortType} </span>
                    {r.name}
                    {r.region && <span className="text-slate-400"> · {r.region}</span>}
                  </span>
                  <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-px text-[9px] font-semibold text-amber-700" title={`Код города в справочнике ATI.SU: ${r.cityId}`}>АТИ {r.cityId}</span>
                </button>
              )
            })}
            {remoteUnique.length > 0 && local.length > 0 && <div className="my-1 border-t border-dashed border-slate-200" />}
            {local.map((o) => {
              const selected = value === o.value
              const alsoOfficial = remoteNames.has(o.value.toLowerCase())
              return (
                <button
                  key={`loc-${o.value}`}
                  type="button"
                  onClick={() => pick(o.value)}
                  className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors ${selected ? 'bg-violet-100/80 font-semibold text-violet-900' : 'text-slate-700 hover:bg-violet-50'}`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                    {selected && <Check className="h-3.5 w-3.5 text-violet-600" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{o.value}</span>
                  {alsoOfficial && (
                    <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-px text-[9px] font-semibold text-amber-700" title="Есть в официальном справочнике ATI.SU">АТИ</span>
                  )}
                  {o.tag && (
                    <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-px text-[9px] font-semibold uppercase text-slate-500">{o.tag}</span>
                  )}
                </button>
              )
            })}
            {!loading && q.trim() && local.length === 0 && remoteUnique.length === 0 && (
              <button
                type="button"
                onClick={() => pick(q.trim())}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-slate-700 hover:bg-violet-50"
              >
                <Search className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                Искать «{q.trim()}» как подстроку
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 border-t border-slate-100 px-2.5 py-1 text-[10px] text-slate-400">
            {failed && showRemote
              ? 'справочник ATI.SU недоступен — показана география среза'
              : loading && showRemote
                ? 'ищем в официальном справочнике…'
                : `${remoteList.length > 0 ? `${remoteList.length} ${plural(remoteList.length, ['город', 'города', 'городов'])} справочника · ` : ''}${local.length} ${plural(local.length, ['пункт', 'пункта', 'пунктов'])} среза`}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
