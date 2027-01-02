'use client'

/**
 * КНОПКА «ПРОВЕСТИ ПОЕЗДКУ» — ручное проведение плеча рейса по лестнице
 * статусов (директива пользователя): пока приложение водителя не подключено,
 * заказы «в пути» стопорятся — логист проводит поездку сам, одним нажатием
 * переводя плечо на следующий этап (В пути → На выгрузке → Выгружен → Завершён).
 *
 * Механика — штатная корректировка логиста (B5.7, POST /api/logist/correction
 * с mode:'apply'): статус применяется через движок, пишется в журнал аудита,
 * поэтому «проведённая» поездка ничем не отличается от отмеченной водителем.
 * Комментарий проставляется автоматически.
 *
 * Кнопка появляется на карточках, где у плеча есть следующий этап
 * (не показывается на завершённых и отменённых). Подсказка всегда говорит,
 * КАКОЙ статус будет установлен, — логист видит, что произойдёт.
 */
import { useState } from 'react'
import { PlayCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { authFetch } from '@/lib/kontur/session-token'
import { STATUS_LABELS, TRANSITIONS } from '@/lib/kontur/constants'

/** следующий статус лестницы для плеча (null — лестница пройдена) */
export function nextLegStatus(status: string): string | null {
  const t = TRANSITIONS[status] ?? []
  return t[0] ?? null
}

export function ConductTripButton({ legId, status, onChanged, className }: {
  legId: string
  /** текущий статус плеча — по нему считается следующий этап */
  status: string
  /** перечитать состояние раздела после проведения */
  onChanged?: () => void
  className?: string
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const next = nextLegStatus(status)
  if (!next || status === 'completed' || status === 'cancelled') return null
  const nextLabel = STATUS_LABELS[next] ?? next
  // «В пути» — главная точка стопора: кнопку подсвечиваем сильнее
  const inTransit = status === 'en_route'
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      className={`h-8 shrink-0 ${inTransit
        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900'
        : 'border-slate-200 text-slate-700 hover:bg-slate-50'} ${className ?? ''}`}
      aria-label={`Провести поездку: перевести на этап «${nextLabel}»`}
      title={`Провести поездку вручную — плечо перейдёт на «${nextLabel}». Приложение водителя ещё не подключено: логист отмечает этапы сам, заказ не стопорится (фиксируется как корректировка логиста)`}
      onClick={async (e) => {
        e.stopPropagation()
        setBusy(true)
        try {
          const res = await authFetch('/api/logist/correction', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'apply',
              legId,
              status: next,
              comment: 'Проведено логистом вручную (приложение водителя ещё не подключено)',
            }),
          })
          const data = await res.json().catch(() => null)
          if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
          toast({ title: 'Поездка проведена', description: `Плечо переведено на этап «${nextLabel}»` })
          onChanged?.()
        } catch (err) {
          toast({ title: 'Не удалось провести поездку', description: err instanceof Error ? err.message : String(err), variant: 'destructive' })
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy
        ? <span className="mr-1 h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-300 border-t-emerald-700" aria-hidden />
        : <PlayCircle className="mr-1 h-3.5 w-3.5" aria-hidden />}
      Провести поездку
      <span className="ml-1 hidden text-[10px] font-normal opacity-70 sm:inline">→ {nextLabel}</span>
    </Button>
  )
}
