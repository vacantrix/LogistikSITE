'use client'

/**
 * Выбор контрагента РФ (ЮЛ или ИП) для полей «грузополучатель», «заказчик»,
 * «контрагент», «фирма на бирже» (Task 200): ввод названия, ИНН или ОГРН —
 * под полем выпадают карточки из /api/parties/lookup (DaData «Подсказки» +
 * кэш платформы), клик подставляет значение и отдаёт карточку родителю
 * (onPick) — тот заполняет соседние поля (наименование, ИНН, адрес ЭТрН).
 *
 *  — debounce 400 мс: квоту DaData не тратим на быстрый набор;
 *  — цифры спрашиваем сервер только на полных длинах: ИНН 10/12, ОГРН 13/15;
 *  — текст — от 3 символов (локальный кэш + подсказки DaData);
 *  — ИНН с неверной контрольной суммой: честная подсказка про опечатку;
 *  — неактивные организации помечены («Ликвидируется», «Ликвидирована»),
 *    ИП — своей меткой; свободный текст остаётся в поле как есть.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Building2, Loader2, User } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { isDigits, isFullInn, isFullOgrn } from '@/lib/parties/inn'
import type { PartyDTO } from '@/lib/types'

/** Пауза перед запросом, мс — каждая буква не должна звать DaData */
const DEBOUNCE_MS = 400

/** Метка статуса организации: неактивные — цветом, активная — без метки */
const STATUS_BADGE: Partial<Record<PartyDTO['status'], { label: string; cls: string }>> = {
  LIQUIDATING: { label: 'Ликвидируется', cls: 'bg-amber-100 text-amber-800' },
  LIQUIDATED: { label: 'Ликвидирована', cls: 'bg-red-100 text-red-700' },
}

export function PartySelect({ id, value, onChange, onPick, placeholder, ariaLabel, className, inputClassName, invalid, disabled }: {
  id: string
  value: string
  onChange: (v: string) => void
  /** выбрана карточка из подсказок — родитель заполняет соседние поля */
  onPick: (party: PartyDTO) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
  /** классы самого поля ввода — подстроить высоту/подсветку под место использования */
  inputClassName?: string
  /** поле обязательно, но пустое — подсветка как у обязательных полей вокруг */
  invalid?: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<PartyDTO[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'badinn'>('idle')
  /** DaData не отвечала (нет ключа/квоты) — поиск по названию работает только по кэшу */
  const [noDadata, setNoDadata] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // порядковый номер запроса: ответ устаревшего запроса не перезаписывает свежий
  const reqSeq = useRef(0)

  // клик вне панели закрывает; blur ничего не меняет — введённый текст остаётся
  useEffect(() => {
    if (!open) return
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [open])

  useEffect(() => {
    const q = value.trim()
    const seq = ++reqSeq.current
    // когда искать: полный реквизит (10/12/13/15 цифр) или текст от 3 символов;
    // недобор длины — панель ещё не тревожит ни сервер, ни человека
    const ask = (isDigits(q) && (isFullInn(q) || isFullOgrn(q))) || (!isDigits(q) && q.length >= 3)
    const timer = setTimeout(async () => {
      if (!ask) {
        setItems([])
        setState('idle')
        return
      }
      setState('loading')
      try {
        const d = await api.partyLookup(q)
        if (seq !== reqSeq.current) return
        setItems(d.items ?? [])
        setNoDadata(d.dadata === false)
        setState('ready')
      } catch (e) {
        if (seq !== reqSeq.current) return
        setItems([])
        // 400 «контрольная сумма не сходится» — это опечатка, объясняем честно;
        // остальное (сеть, ключ) — просто пустой список, поле остаётся рабочим
        setState(e instanceof Error && /контрольная/i.test(e.message) ? 'badinn' : 'ready')
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [value])

  const pick = useCallback((party: PartyDTO) => {
    onChange(party.shortName)
    onPick(party)
    setOpen(false)
    inputRef.current?.blur()
    // выбранная карточка сохраняется в справочник платформы (upsert), чтобы
    // следующий поиск находил её мгновенно из локального кэша
    void api.partySelect({ party }).catch(() => { /* справочник недоступен — выбор уже сделан */ })
  }, [onChange, onPick])

  return (
    <div ref={rootRef} className={`relative ${className ?? ''}`}>
      <Input
        id={id}
        ref={inputRef}
        value={value}
        disabled={disabled}
        onChange={(e) => { onChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // закрыть только панель, а не диалог формы вокруг
            e.stopPropagation()
            setOpen(false)
          }
          if (e.key === 'Enter' && items.length > 0 && document.activeElement === inputRef.current) {
            e.preventDefault()
            pick(items[0])
          }
        }}
        placeholder={placeholder ?? 'Название, ИНН или ОГРН'}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        autoComplete="off"
        className={inputClassName}
      />

      {open && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <div role="listbox" aria-label={ariaLabel ? `${ariaLabel}: организации` : 'Организации'} className="max-h-80 overflow-y-auto p-1">
            {state === 'loading' && items.length === 0 && (
              <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Ищем организацию…
              </div>
            )}
            {items.length > 0 && (
              <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-slate-400">
                Организации РФ · выберите, чтобы подставить реквизиты
              </div>
            )}
            {items.map((p) => (
              <button
                key={`${p.inn}-${p.kpp}`}
                type="button"
                role="option"
                aria-selected={p.shortName === value}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
                className="flex min-h-9 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-slate-100"
              >
                {p.type === 'INDIVIDUAL'
                  ? <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden />
                  : <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-800">{p.shortName}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    ИНН {p.inn}{p.kpp ? ` · КПП ${p.kpp}` : ''}{p.ogrn ? ` · ОГРН ${p.ogrn}` : ''}
                  </span>
                  {p.address && <span className="block truncate text-xs text-slate-500">{p.address}</span>}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {p.type === 'INDIVIDUAL' && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">ИП</span>
                  )}
                  {STATUS_BADGE[p.status] && (
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_BADGE[p.status]!.cls}`}>
                      {STATUS_BADGE[p.status]!.label}
                    </span>
                  )}
                </span>
              </button>
            ))}

            {state === 'badinn' && (
              <div className="px-3 py-2.5 text-xs text-red-700">
                Контрольная сумма {isFullInn(value.trim()) ? 'ИНН' : 'ОГРН'} не сходится — проверьте цифры
              </div>
            )}
            {state === 'ready' && items.length === 0 && !isDigits(value.trim()) && (
              <div className="px-3 py-2.5 text-sm text-slate-500">Ничего не нашлось — можно вписать название руками</div>
            )}
            {state === 'ready' && noDadata && !isDigits(value.trim()) && (
              <div className="border-t border-slate-100 px-3 py-2 text-[11px] leading-relaxed text-amber-700">
                DaData не подключена — по названию ищем только по кэшу платформы.
                Ключ подключается в «Функциях» → «Токены и ключи» или переменной DADATA_API_KEY.
              </div>
            )}
            {isDigits(value.trim()) && !isFullInn(value.trim()) && !isFullOgrn(value.trim()) && state !== 'loading' && (
              <div className="px-3 py-2.5 text-xs text-slate-500">
                {value.trim().length < 10
                  ? `Введите ИНН полностью (10 или 12 цифр) — осталось ${10 - value.trim().length}`
                  : 'Проверьте длину: ИНН — 10/12 цифр, ОГРН — 13/15'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
