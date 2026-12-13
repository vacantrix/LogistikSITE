// ЛИНЕЙНЫЙ ПАЙПЛАЙН заявки ATI.SU — единые стадии, подписи и цвета для
// «Биржи» (внутренние заявки), карты («Распределение и поиск обратных рейсов») и зеркала
// списка. Директива: «когда берём — статус идёт дальше и попадает в
// категорию; нужно место, где видно до кого дозвонился, с кем связался и
// на что договорился».
//
// Пайплайн ЛИНЕЕН и вычисляется по полям заявки (AtiDeal):
//   new      — ВЗЯТА: заявка заведена/взята с биржи, работа не начата;
//   noanswer — НЕ ДОЗВОНИЛИСЬ: попытка связи была, исхода нет (не теряем!);
//   reached  — СВЯЗАЛИСЬ: контакт установлен, обсуждаем условия;
//   agreed   — ДОГОВОРИЛИСЬ: условия согласованы (preliminary);
//   full     — В СИЛЕ: документы обменяны (stage=full);
//   planned  — НАЗНАЧЕН СОСТАВ: плечо рейса с dealId существует;
//   done     — ВЫПОЛНЕНО: плечо рейса завершено;
//   cancelled — ОТКАЗ: договорённость не состоялась (status=cancelled).
//
// «new/noanswer/reached/agreed» хранятся в поле AtiDeal.pipeline;
// «full/planned/done/cancelled» ВЫЧИСЛЯЮТСЯ по stage/status/плечам.

export type AtiPipelineStep =
  | 'new' | 'noanswer' | 'reached' | 'agreed'
  | 'full' | 'planned' | 'done' | 'cancelled'

/** подписи и цвета стадий (dot — цветной кружок класса bg-*) */
export const PIPELINE_META: Record<AtiPipelineStep, { dot: string; label: string; hint: string }> = {
  new: { dot: 'bg-sky-500', label: 'Взята', hint: 'Заявка взята с биржи/площадки — работа ещё не начата' },
  noanswer: { dot: 'bg-amber-500', label: 'Не дозвонились', hint: 'Звонили — не дозвонились; заявка НЕ теряется, вернёмся к ней' },
  reached: { dot: 'bg-cyan-500', label: 'Связались', hint: 'Связались с грузовладельцем — обсуждаем условия' },
  agreed: { dot: 'bg-violet-500', label: 'Договорились', hint: 'Условия согласованы (предварительная договорённость), документы не обменяны' },
  full: { dot: 'bg-emerald-600', label: 'В силе', hint: 'Документы обменяны — заявка в силе' },
  planned: { dot: 'bg-emerald-500', label: 'Назначен состав', hint: 'Груз в плане: назначен водитель с составом' },
  done: { dot: 'bg-teal-600', label: 'Выполнено', hint: 'Плечо рейса выполнено' },
  cancelled: { dot: 'bg-red-500', label: 'Отказ', hint: 'Договорённость не состоялась' },
}

/** линейный порядок стадий для степпера карточки заявки */
export const PIPELINE_ORDER: AtiPipelineStep[] = ['new', 'noanswer', 'reached', 'agreed', 'full', 'planned']

/** рабочая стадия заявки (хранимое значение поля pipeline) */
export type AtiPipelineStore = 'new' | 'noanswer' | 'reached' | 'agreed'

/**
 * Вычислить линейную стадию заявки по её полям. Планирование (planned/done)
 * определяется плечами рейсов: передайте planned/legCompleted, если они
 * известны вызывающей стороне (биржа и карта их уже считают).
 */
export function dealPipelineStep(
  d: { status: string; stage: string; pipeline?: string | null },
  opts?: { planned?: boolean; legCompleted?: boolean },
): AtiPipelineStep {
  if (d.status === 'cancelled') return 'cancelled'
  if (opts?.planned) return opts.legCompleted ? 'done' : 'planned'
  if (d.stage === 'full') return 'full'
  const p = d.pipeline ?? 'agreed'
  if (p === 'new' || p === 'noanswer' || p === 'reached') return p
  return 'agreed'
}
