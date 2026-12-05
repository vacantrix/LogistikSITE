'use client'

/**
 * «Схема-развилка» единой системы статусов (Task: детальные схемы двух маршрутов).
 *
 * Вместо прямой линии из восьми общих этапов схема РАЗВОДИТСЯ на два маршрута:
 *
 *   [Заявка] ↗ Собственный: Новый заказ → Состав → Водитель подтвердил → В рейсе ↘
 *   [Заявка] ↘ Привлечённый: Торги → Перевозчик → Документы → Подтверждено → Рейс ↗
 *
 *   … обе ветки сходятся в общий финал: [Выполнено] — [Архив].
 *
 * Верхняя стрелка (↗) — собственный транспорт: ветка подписана «Собственный ↑»
 * и подсвечивается изумрудным, узлы идут своими названиями контура. Нижняя
 * стрелка (↘) — привлечённый (площадка заявок), ветка sky. У каждой карточки
 * светится СВОЯ ветка, вторая стоит приглушённой — маршрут видно сразу.
 * Заявка из очереди «АЭМЗ потока»: обе стрелки пульсируют фиолетовым —
 * развилка впереди, контур ещё не выбран.
 *
 * Использование:
 *   <UnifiedTrack position={unifiedPositionOfRequest(r.status)} />
 */

import {
  Archive,
  BadgeCheck,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  FileSignature,
  Gavel,
  Handshake,
  Inbox,
  MoveDownRight,
  MoveUpRight,
  Truck,
  UserCog,
  type LucideIcon,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  UNIFIED_ATTRACTED,
  UNIFIED_END,
  UNIFIED_OWN,
  UNIFIED_START,
  type UnifiedNode,
  type UnifiedPosition,
} from '@/lib/unified-status'

const NODE_ICON: Record<string, LucideIcon> = {
  intake: Inbox,
  own_new: FilePlus2,
  own_crew: UserCog,
  own_ack: BadgeCheck,
  own_trip: Truck,
  at_market: Gavel,
  at_selected: Handshake,
  at_docs: FileSignature,
  at_confirmed: CheckCircle2,
  at_trip: Truck,
  done: ClipboardCheck,
  archive: Archive,
}

type NodeState = 'passed' | 'current' | 'future' | 'muted'
type Stuck = 'QUARANTINE' | 'DRAFT' | null

/** Один узел схемы: круг с иконкой + подпись снизу */
function TrackNode({ node, state, stuck = null }: { node: UnifiedNode; state: NodeState; stuck?: Stuck }) {
  const Icon = NODE_ICON[node.key] ?? Inbox
  const colored = state === 'passed' || state === 'current'
  const isCurrent = state === 'current'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-label={node.label + (isCurrent ? ' — текущий этап' : state === 'passed' ? ' — пройден' : '')}
          className={`flex w-[74px] shrink-0 flex-col items-center gap-0.5 rounded-lg py-0.5 text-center ${
            state === 'muted' ? 'opacity-40' : ''
          }`}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm ${
              colored ? node.dot : 'bg-slate-200'
            } ${isCurrent ? 'ring-4 ring-slate-200 animate-pulse' : ''} ${
              isCurrent && stuck === 'QUARANTINE' ? '!bg-orange-500' : ''
            } ${isCurrent && stuck === 'DRAFT' ? '!bg-slate-400' : ''}`}
            aria-hidden
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span
            className={`whitespace-nowrap text-[9px] leading-tight font-medium ${
              isCurrent ? 'font-semibold text-slate-900' : colored ? 'text-slate-600' : 'text-slate-400'
            }`}
          >
            {node.label}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-56">
        <p className="font-semibold">
          {node.label}
          {isCurrent ? ' — текущий этап' : state === 'passed' ? ' — пройден' : ''}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">{node.tip}</p>
        {isCurrent && stuck && (
          <p className="mt-0.5 text-xs text-amber-600">
            {stuck === 'QUARANTINE'
              ? 'Карантин: заявка приостановлена и вернётся в работу'
              : 'Черновик: заявка ещё не опубликована'}
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Перемычка между узлами: пройдена / впереди / ветка не задействована */
function TrackSeg({ passed, muted = false }: { passed: boolean; muted?: boolean }) {
  return (
    <span
      className={`h-0.5 w-3 shrink-0 ${muted ? 'bg-slate-100' : passed ? 'bg-slate-400' : 'bg-slate-200'}`}
      aria-hidden
    />
  )
}

/** Тон стрелки: emerald — верхний маршрут (собственный), sky — нижний
 *  (привлечённый), фиолетовый пульс — развилка впереди (очередь потока),
 *  slate — маршрут не задействован / стрелка впереди. */
type ArrowTone = 'own' | 'attracted' | 'pending' | 'idle'

/** Стрелка развилки/схождения: направление вверх (собственный) или вниз (привлечённый) */
function RailArrow({ dir, tone, title }: { dir: 'up' | 'down'; tone: ArrowTone; title: string }) {
  const Icon = dir === 'up' ? MoveUpRight : MoveDownRight
  const cls =
    tone === 'own'
      ? 'text-emerald-600'
      : tone === 'attracted'
        ? 'text-sky-600'
        : tone === 'pending'
          ? 'animate-pulse text-violet-400'
          : 'text-slate-300'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={`flex h-5 w-5 items-center justify-center ${cls}`} aria-label={title} role="img">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-56">
        <p className="text-xs">{title}</p>
      </TooltipContent>
    </Tooltip>
  )
}

/** Ветка: ряд узлов с перемычками и подписью маршрута слева */
function Rail({
  nodes,
  stage,
  muted,
  finished,
  stuck = null,
  caption,
  captionCls,
}: {
  nodes: UnifiedNode[]
  /** индекс текущего узла ветки (только для НЕприглушённой ветки) */
  stage: number
  muted: boolean
  finished: boolean
  stuck?: Stuck
  caption: string
  captionCls: string
}) {
  return (
    <div className="flex min-w-0 items-center overflow-x-auto pb-0.5" aria-label={`Маршрут: ${caption}`}>
      <span
        className={`mr-1.5 shrink-0 self-center text-[9px] font-bold tracking-wide uppercase ${captionCls} ${
          muted ? 'opacity-40' : ''
        }`}
      >
        {caption}
      </span>
      {nodes.map((n, i) => {
        const state: NodeState = muted ? 'muted' : i < stage ? 'passed' : i === stage ? 'current' : 'future'
        return (
          <span key={n.key} className="flex items-center">
            {i > 0 && <TrackSeg passed={!muted && i <= stage} muted={muted} />}
            <TrackNode node={n} state={state} stuck={state === 'current' ? stuck : null} />
          </span>
        )
      })}
      {/* хвостик ветки до стрелки схождения — «пройден», только когда финал достигнут */}
      <TrackSeg passed={finished} muted={muted} />
    </div>
  )
}

export function UnifiedTrack({ position }: { position: UnifiedPosition }) {
  const { rail, railStage, endStage, stuck } = position
  const pending = rail === 'pending'
  const onOwn = rail === 'own'
  const onAttracted = rail === 'attracted'
  const finished = endStage >= 0
  const archived = endStage >= 1

  // «Заявка»: текущая для очереди и черновика, пройдена — для всех ушедших в контур
  const startState: NodeState = pending || railStage < 0 ? 'current' : 'passed'

  // финал общий: Выполнено текущий → Архив будущий; в архиве — Выполнено пройден
  const doneState: NodeState = archived ? 'passed' : finished ? 'current' : 'future'
  const archiveState: NodeState = archived ? 'current' : 'future'

  // стрелки развилки: у заявки светится её маршрут; в очереди выбор впереди
  const ownArrow: ArrowTone = onOwn ? 'own' : pending ? 'pending' : 'idle'
  const atArrow: ArrowTone = onAttracted ? 'attracted' : pending ? 'pending' : 'idle'

  return (
    <div className="overflow-x-auto pb-1" aria-label="Схема статусов: развилка на два маршрута">
      <div
        className="grid min-w-[680px] items-center gap-y-1.5"
        style={{ gridTemplateColumns: 'auto auto minmax(0, 1fr) auto auto' }}
      >
        {/* строка 1 — верхняя ветка: собственный транспорт, стрелка вверх */}
        <div className="col-start-3 row-start-1 min-w-0">
          <Rail
            nodes={UNIFIED_OWN}
            stage={onOwn ? railStage : -1}
            muted={!onOwn}
            finished={onOwn && finished}
            stuck={onOwn ? stuck ?? null : null}
            caption="Собственный ↑"
            captionCls="text-emerald-600"
          />
        </div>

        {/* строка 2 — хребет: Заявка → развилка → схождение → Выполнено → Архив */}
        <div className="col-start-1 row-start-2">
          <TrackNode node={UNIFIED_START} state={startState} stuck={startState === 'current' ? stuck ?? null : null} />
        </div>
        <div className="col-start-2 row-start-1 row-span-3 flex h-full flex-col justify-between py-1">
          <RailArrow dir="up" tone={ownArrow} title="Верхний маршрут — собственственный транспорт (парк АЭМЗ)" />
          <RailArrow dir="down" tone={atArrow} title="Нижний маршрут — привлечённый транспорт (площадка заявок)" />
        </div>
        <div className="col-start-4 row-start-1 row-span-3 flex h-full flex-col justify-between py-1">
          <RailArrow dir="down" tone={onOwn ? 'own' : 'idle'} title="Из верхнего маршрута — вниз в общий финал «Выполнено»" />
          <RailArrow dir="up" tone={onAttracted ? 'attracted' : 'idle'} title="Из нижнего маршрута — вверх в общий финал «Выполнено»" />
        </div>
        <div className="col-start-5 row-start-2 flex items-center">
          <TrackNode node={UNIFIED_END[0]} state={doneState} />
          <TrackSeg passed={archived} />
          <TrackNode node={UNIFIED_END[1]} state={archiveState} />
        </div>

        {/* строка 3 — нижняя ветка: привлечённый транспорт, стрелка вниз */}
        <div className="col-start-3 row-start-3 min-w-0">
          <Rail
            nodes={UNIFIED_ATTRACTED}
            stage={onAttracted ? railStage : -1}
            muted={!onAttracted}
            finished={onAttracted && finished}
            stuck={onAttracted ? stuck ?? null : null}
            caption="Привлечённый ↓"
            captionCls="text-sky-600"
          />
        </div>
      </div>
    </div>
  )
}
