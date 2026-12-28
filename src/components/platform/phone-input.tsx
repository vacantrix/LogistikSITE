'use client'

/**
 * Поле телефона с ФИКСИРОВАННОЙ МАСКОЙ +7 (999) 123-45-67.
 *
 * Требование диспетчерской: номер телефона — обязательный параметр карточки
 * компании/контакта и заполняется по длине — маска ведёт за вводом: человек
 * набирает цифры, скобки, дефисы и «+7» подставляются сами, лишние цифры не
 * вводятся. Вставка из буфера тоже чистится до цифр (запомнилась копия
 * «8 (999) 123-45-67» — станет «+7 (999) 123-45-67»).
 *
 *  — ввод «8…» и «9…» переводится на «+7 …» (привычка с мобильных);
 *  — 11-я цифра не вводится — длина зафиксирована;
 *  — required: пустое/неполное поле подсвечивается и блокирует «Сохранить»
 *    (валидность спрашиваем свойством complete — 11 цифр);
 *  — визуально совпадает с обычным Input платформы (та же анатомия).
 */
import { forwardRef } from 'react'
import { Phone } from 'lucide-react'
import { Input } from '@/components/ui/input'

/** Цифры из строки: «+7 (999) 123-45-67» → «79991234567» */
export function phoneDigits(raw: string): string {
  return raw.replace(/\D/g, '')
}

/** Полный номер: 11 цифр, первая 7 (привычный сотовый формат РФ) */
export function isPhoneComplete(raw: string): boolean {
  const d = phoneDigits(raw)
  return d.length === 11 && (d.startsWith('7') || d.startsWith('8'))
}

/** Приводим к строке РФ-сотового формата: 8999… и 999… → 7999… */
function toRu(digits: string): string {
  let d = digits
  if (d.startsWith('8')) d = `7${d.slice(1)}`
  if (!d.startsWith('7') && d.length > 0) d = `7${d}` // начали с «9…» — это местный номер
  return d.slice(0, 11)
}

/** Цифры → маска «+7 (999) 123-45-67» (сколько набрали — столько и показываем) */
export function formatPhone(raw: string): string {
  const d = toRu(phoneDigits(raw))
  if (d.length === 0) return ''
  const rest = d.slice(1) // без ведущей 7 — её даёт маска
  let out = '+7'
  if (rest.length > 0) out += ` (${rest.slice(0, 3)}`
  if (rest.length >= 3) out += ')'
  if (rest.length > 3) out += ` ${rest.slice(3, 6)}`
  if (rest.length > 6) out += `-${rest.slice(6, 8)}`
  if (rest.length > 8) out += `-${rest.slice(8, 10)}`
  return out
}

/** Поле телефона с маской: props — как у Input + required-подсветка */
export const PhoneInput = forwardRef<HTMLInputElement, {
  id?: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel?: string
  invalid?: boolean
  disabled?: boolean
  className?: string
  autoComplete?: string
}>(function PhoneInput(
  { id, value, onChange, placeholder = '+7 (900) 000-00-00', ariaLabel, invalid, disabled, className, autoComplete = 'tel' },
  ref,
) {
  return (
    <div className="relative">
      <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <Input
        id={id}
        ref={ref}
        type="tel"
        inputMode="tel"
        value={formatPhone(value)}
        disabled={disabled}
        autoComplete={autoComplete}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(formatPhone(e.target.value))}
        className={`pl-9 ${className ?? ''}`}
      />
    </div>
  )
})
