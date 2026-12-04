'use client'

/**
 * «Трек» единой системы статусов: статусы В РЯД, подсвечивается пройденное
 * и текущий этап (пульс). Устроен как линия агента в «Моих заявках»
 * (status-pipeline.tsx), но без привязки к одному контуру: один и тот же
 * компонент рисует и заявки привлечённого транспорта, и заказы
 * собственного парка — система обозначений едина (Task: единый трек).
 *
 * Использование:
 *   <UnifiedTrack stage={2} />                       — трек на этапе 2
 *   <UnifiedTrack stage={6} finished />              — Выполнено (дальше Архив)
 *   <UnifiedTrack stage={3} stuck="QUARANTINE" />    — застряла: янтарная подсветка
 */

import { Fragment } from 'react'
import { Archive, CheckCircle2, ClipboardCheck, FileSignature, Handshake, Inbox, Megaphone, Truck, UserCog } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { UNIFIED_STAGES } from '@/lib/unified-status'

const STAGE_ICON: Record<string, typeof Inbox> = {
  intake: Inbox,
  market: Megaphone,
  selected: Handshake,
  docs: FileSignature,
  confirmed: CheckCircle2,
  trip: Truck,
  done: ClipboardCheck,
  archive: Archive,
}

const STAGE_TIP: Record<string, string> = {
  intake: 'Заявка поступила в «АЭМЗ поток» (из 1С, файла или вручную) и ждёт распределения в контур',
  market: 'Привлечённый транспорт: заявка на площадке, торги на понижение. Собственный: заказ назначается составу парка',
  selected: 'Победитель торгов выбран / состав собственного парка назначен на заказ',
  docs: 'Документы: комплект экипажа загружается и проверяется (нейросеть + сверка)',
  confirmed: 'Заявка подтверждена: пропуск оформлен, рейс готов к выполнению',
  trip: 'Рейс выполняется: водитель на маршруте, события рейса пишутся в журнал',
  done: 'Рейс выполнен: документы закрыты, заявка завершена',
  archive: 'Заявка в архиве платформы: история сохранена, доступ — по правам',
}

export function UnifiedTrack({
  stage,
  finished = false,
  stuck = null,
  compact = false,
}: {
  /** текущий индекс этапа 0..7 (UNIFIED_STAGES) */
  stage: number
  /** финал «Выполнено»: следующий этап «Архив» — серым, как доступный далее */
  finished?: boolean
  /** застряла: 'QUARANTINE' | 'DRAFT' | null — текущий этап янтарным/серым пульсом */
  stuck?: string | null
  /** компактный режим для карточек (маленькие точки без колец) */
  compact?: boolean
}) {
  const idx = Math.max(0, Math.min(stage, UNIFIED_STAGES.length - 1))
  return (
    <div className="flex items-start overflow-x-auto pb-1" aria-label="Статусы заявки единым треком">
      {UNIFIED_STAGES.map((st, i) => {
        const Icon = STAGE_ICON[st.key] ?? Inbox
        const passed = i < idx
        const current = i === idx
        const isDone = finished && (st.key === 'done' || st.key === 'archive')
        const colored = i <= idx || (finished && i <= 7)
        const stateWord = current ? ' — текущий этап' : passed ? ' — пройден' : ''
        return (
          <Fragment key={st.key}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  role="status"
                  aria-label={`${st.label}${stateWord}`}
                  className={`flex shrink-0 flex-col items-center gap-1 rounded-lg px-1 py-1 text-center sm:w-auto sm:flex-1 ${compact ? 'w-12' : 'w-24'}`}
                >
                  <span
                    className={`relative flex ${compact ? 'h-6 w-6' : 'h-9 w-9'} items-center justify-center rounded-full text-white shadow-sm ${colored ? st.dot : 'bg-slate-200'} ${current ? 'ring-4 ring-slate-200 animate-pulse' : ''} ${stuck && current ? '!bg-amber-500' : ''}`}
                    aria-hidden
                  >
                    <Icon className={compact ? 'h-3.5 w-3.5' : 'h-4.5 w-4.5'} aria-hidden />
                  </span>
                  {!compact && (
                    <span className={`whitespace-nowrap text-[10px] leading-tight font-medium ${colored ? 'text-slate-700' : 'text-slate-400'}`}>
                      {st.label}
                    </span>
                  )}
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-56">
                <p className="font-semibold">{st.label}{stateWord}</p>
                <p className="mt-0.5 text-xs text-slate-500">{STAGE_TIP[st.key]}</p>
                {stuck && current && (
                  <p className="mt-0.5 text-xs text-amber-600">
                    {stuck === 'QUARANTINE' ? 'Карантин: заявка приостановлена и вернётся в работу' : 'Черновик: заявка ещё не опубликована'}
                  </p>
                )}
              </TooltipContent>
            </Tooltip>
            {i < UNIFIED_STAGES.length - 1 && (
              <span
                className={`mt-4 h-0.5 w-3 shrink-0 sm:w-4 ${i < idx ? 'bg-slate-400' : 'bg-slate-200'} ${current ? 'bg-amber-400' : ''}`}
                aria-hidden
              />
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
