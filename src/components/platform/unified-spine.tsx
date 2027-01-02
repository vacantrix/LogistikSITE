'use client'

/**
 * ПОЗВОНОЧНИК ЕДИНОЙ СИСТЕМЫ СТАТУСОВ (числовые коды 10–97).
 *
 * Согласованная схема: 10 НОВЫЙ → 15 ЧЕРНОВИК (парковка) → 20 РАСПРЕДЕЛЁН →
 * ветка (30–33 собственный / 40–42 привлечённый) → 50 ИСПОЛНИТЕЛЬ НАЗНАЧЕН
 * (точка невозврата) → 55…90 исполнение → 95 ЗАКРЫТ.
 * Терминальные 96 СОРВАН / 97 ОТМЕНЁН рисуются красным концом пути вместо
 * хвоста: путь заказа закончен навсегда.
 *
 * До старта исполнения (до 50) заказ реанимируется через черновик; после 50 —
 * только терминальный статус и новое поколение заказа. Зона 21–29 — резерв
 * под планирование (модуль вернётся без перенумерации).
 *
 * Использование:
 *   <UnifiedSpine code={96} track="own" />
 */

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  SPINE_HEAD, SPINE_OWN, SPINE_ATTRACTED, SPINE_TAIL,
  UNIFIED_STATUSES, UNIFIED_TERMINAL, UNIFIED_PLANNING_RESERVE,
  type SpineNode,
} from '@/lib/unified-codes'

export type SpineTrack = 'queue' | 'own' | 'attracted'

interface SpineProps {
  /** эффективный код заказа (10–97) */
  code: number
  /** путь карточки: очередь / собственный / привлечённый */
  track: SpineTrack
  /** КЛИК ПО ЭТАПУ (директива: «платформа переводит логиста на этап, который
   *  он кликнул по статусу»): текущий этап — актуальный заказ в рабочем
   *  разделе, пройденный — реестр, где этап отражён и зафиксирован.
   *  БУДУЩИЙ этап не кликается — заявка ещё не дошла до него, записи нет */
  onNodeClick?: (code: number, state: 'passed' | 'current') => void
  /** РЕЖИМ ПРАВКИ СТАТУСА («Изменить данные» в карточке рейса): этапы
   *  исполнения становятся выбираемыми — клик по любому этапу 50–95/97
   *  делает его выбранным, путь подсвечивается ДО НЕГО, дальнейшие
   *  гаснут (превью корректировки). Этапы до старта исполнения (10–33)
   *  не выбираются — они правятся назначением состава и планированием */
  editMode?: boolean
  /** выбранный в правке код: подсветка «до выбранного — горит» */
  pendingCode?: number | null
  /** выбор этапа в режиме правки */
  onNodePick?: (code: number) => void
}

const NODE_W = 62 // ширина слота узла позвоночника

type NodeState = 'passed' | 'current' | 'future' | 'parked' | 'reserved'

/** этапы, выбираемые в режиме правки: исполнение 50–95 и терминальный 97 */
const EDIT_PICKABLE = new Set<number>([50, 55, 60, 65, 70, 75, 80, 81, 82, 90, 95, 97])

function SpineNodeChip({ node, state, onClick, pickable }: {
  node: SpineNode
  state: NodeState
  onClick?: () => void
  /** выбираем в режиме правки: доступен клик даже по будущему этапу */
  pickable?: boolean
}) {
  const meta = UNIFIED_STATUSES[node.code]
  const isCurrent = state === 'current'
  const colored = state === 'passed' || isCurrent
  // кликаются пройденные и текущие этапы (переход в раздел), а в режиме
  // правки — ещё и все выбираемые (превью корректировки статуса)
  const clickable = !!onClick && (state === 'passed' || state === 'current') || (!!pickable && !!onClick)
  const inner = (
    <>
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold shadow-sm ${
          colored ? `${meta?.dot ?? 'bg-slate-300'} text-white`
            : state === 'parked' ? 'border-2 border-dashed border-slate-300 bg-white text-slate-400'
            : state === 'reserved' ? 'border-2 border-dotted border-slate-200 bg-white text-slate-300'
            : 'bg-slate-200 text-slate-400'
        } ${isCurrent ? 'animate-pulse ring-4 ring-slate-200' : ''}`}
        aria-hidden
      >
        {node.code}
      </span>
      <span
        className={`text-[9px] leading-tight font-medium ${
          isCurrent ? 'font-semibold text-slate-900' : colored ? 'text-slate-600' : 'text-slate-400'
        } ${clickable ? 'underline decoration-dotted underline-offset-2' : ''}`}
      >
        {node.label}
      </span>
    </>
  )
  const label = `${node.code} ${node.label}${isCurrent ? ' — текущий этап' : state === 'passed' ? ' — пройден' : ''}`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {clickable ? (
          <button
            type="button"
            onClick={onClick}
            aria-label={`${label} — выбрать текущим`}
            className={`flex shrink-0 flex-col items-center gap-0.5 rounded-lg text-center transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 ${pickable && state === 'future' ? 'cursor-pointer focus-visible:ring-amber-400 hover:opacity-100' : 'cursor-pointer focus-visible:ring-blue-300'}`}
            style={{ width: NODE_W }}
          >
            {inner}
          </button>
        ) : (
          <span
            role="status"
            aria-label={`${label}${state === 'future' ? ' — заявка ещё не дошла до этапа, записи нет' : ''}`}
            className="flex shrink-0 flex-col items-center gap-0.5 rounded-lg text-center"
            style={{ width: NODE_W }}
          >
            {inner}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-56">
        <p className="font-semibold">
          {node.code} · {meta?.label ?? node.label}
          {isCurrent ? ' — текущий этап' : state === 'passed' ? ' — пройден' : pickable ? '' : state === 'future' ? ' — впереди' : ''}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">{meta?.tip ?? ''}</p>
        {pickable && (
          <p className="mt-1 text-[11px] font-medium text-amber-700">
            {isCurrent ? 'Выбран текущим — клик по другому этапу сменит выбор' : 'Клик — сделать текущим: путь подсветится до этого этапа, дальнейшие погаснут'}
          </p>
        )}
        {!pickable && clickable && (
          <p className="mt-1 text-[11px] font-medium text-blue-700">
            {isCurrent ? 'Клик — открыть актуальный заказ' : 'Клик — открыть в реестре, где этап зафиксирован'}
          </p>
        )}
        {state === 'future' && !pickable && (
          <p className="mt-1 text-[11px] font-medium text-slate-400">
            Заявка ещё не дошла до этапа — записи об этом нет
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Пунктирная зона резерва планирования 21–29 (зарезервирована, не используется) */
function ReserveZone() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label="Резерв зоны 21–29 под планирование"
          className="flex shrink-0 items-center justify-center"
          style={{ width: NODE_W }}
        >
          <span className="rounded-md border-2 border-dotted border-slate-200 px-1.5 py-0.5 text-[9px] text-slate-300" aria-hidden>
            21–29
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-56">
        <p className="font-semibold">Резерв 21–29 · планирование</p>
        <p className="mt-0.5 text-xs text-zinc-400">
          Зона «Распределение и поиск» закреплена за модулем планирования: когда модуль вернётся,
          он встанет между 20 и ветками без перенумерации справочника
        </p>
      </TooltipContent>
    </Tooltip>
  )
}

export function UnifiedSpine({ code, track, onNodeClick, editMode, pendingCode, onNodePick }: SpineProps) {
  const terminal = UNIFIED_TERMINAL.has(code)
  const tearEnd = code === 96

  // РЕЖИМ ПРАВКИ: подсветка считается от выбранного кода — «горит всё, что
  // было до выбранного этапа, что дальше — гаснет» (превью корректировки).
  // Реальные терминальные подписи остаются от настоящего кода.
  const effCode = editMode && pendingCode != null ? pendingCode : code

  // ветка карточки: очередь видит обе ветки (развилка впереди), заказ — свою
  const branchNodes: SpineNode[] =
    track === 'own' ? SPINE_OWN
    : track === 'attracted' ? SPINE_ATTRACTED
    : [...SPINE_OWN.slice(0, 1), ...SPINE_ATTRACTED.slice(0, 1)] // очередь: по первому узлу каждой ветки как намёк развилки

  // порядок узлов пути (15 — парковка между 10 и 20; на терминале хвост скрыт)
  const head: Array<SpineNode | 'reserve' | 'park'> = [
    SPINE_HEAD[0], // 10
    'park',        // 15 — карман парковки
    SPINE_HEAD[1], // 20
    'reserve',     // зона 21–29
  ]
  const tail: SpineNode[] = terminal ? [] : SPINE_TAIL
  const nodes: Array<SpineNode | 'reserve' | 'park'> = [...head, ...branchNodes, ...tail]
  if (terminal) nodes.push({ code, label: UNIFIED_STATUSES[code]?.label ?? '', dot: '' })

  // индекс текущего узла (в режиме правки — выбранного)
  const codes = nodes.map((n, i) => (typeof n === 'string' ? null : { code: n.code, i }))
  let currentIdx = -1
  if (effCode === 15) {
    currentIdx = nodes.indexOf('park')
  } else {
    const hit = codes.find((c) => c && c.code === effCode)
    currentIdx = hit ? hit.i : -1
  }
  // терминал: весь путь пройден (в правке — только если сам терминал выбран)
  const allPassed = terminal || (editMode && pendingCode != null && UNIFIED_TERMINAL.has(pendingCode))

  const stateOf = (i: number, node: SpineNode | 'reserve' | 'park'): NodeState => {
    if (node === 'reserve') return 'reserved'
    if (node === 'park') {
      if (effCode === 15) return 'current'
      // парковка — необязательный этап: после неё рисуется приглушённой
      return allPassed || (currentIdx >= 0 && i < currentIdx) ? 'parked' : 'parked'
    }
    if (allPassed) return 'passed'
    if (i === currentIdx) return 'current'
    if (currentIdx >= 0 && i < currentIdx) {
      // ветка: узлы ЧУЖОЙ ветки не считаются пройденными — рисуем будущими
      const meta = UNIFIED_STATUSES[(node as SpineNode).code]
      if (meta?.track && track !== 'queue' && meta.track !== track) return 'future'
      return 'passed'
    }
    return 'future'
  }

  return (
    <div
      className="overflow-x-auto pb-1"
      aria-label="Позвоночник единой системы статусов: коды 10–95, ветки 30-я и 40-я серии, терминальные 96/97"
    >
      <div className="flex items-start">
        {nodes.map((node, i) => {
          const state = stateOf(i, node)
          // стрелка-соединитель между узлами
          const connector = i > 0 && state !== 'reserved' ? (
            <span
              className={`mt-3.5 h-0.5 w-2.5 shrink-0 rounded-full ${
                allPassed || (currentIdx >= 0 && i <= currentIdx) ? 'bg-slate-300' : 'bg-slate-200'
              }`}
              aria-hidden
            />
          ) : null
          const chip = node === 'reserve'
            ? <ReserveZone />
            : node === 'park'
              ? <SpineNodeChip node={{ code: 15, label: UNIFIED_STATUSES[15].label, dot: '' }} state={state} />
              : <SpineNodeChip
                  node={node}
                  state={state}
                  onClick={
                    editMode && onNodePick && EDIT_PICKABLE.has(node.code)
                      ? () => onNodePick(node.code)
                      : onNodeClick && (state === 'passed' || state === 'current')
                        ? () => onNodeClick(node.code, state === 'current' ? 'current' : 'passed')
                        : undefined
                  }
                  pickable={editMode && !!onNodePick && EDIT_PICKABLE.has(node.code)}
                />
          return (
            <div key={i} className="flex shrink-0 items-start">
              {connector}
              {chip}
            </div>
          )
        })}
      </div>
      {tearEnd && (
        <p className="mt-1 text-[10px] font-medium text-red-600">
          Заказ сорван: действия откатаны, заявка 1С вернулась в очередь — будет создано новое поколение
        </p>
      )}
      {code === 97 && (
        <p className="mt-1 text-[10px] font-medium text-red-500">
          Заказ отменён: путь завершён; заявка вернулась в очередь, если причина — проблема исполнения
        </p>
      )}
    </div>
  )
}

// резерв планирования используется в подсказке зоны 21–29
void UNIFIED_PLANNING_RESERVE

/** МИНИ-ЧИП КОДА для строк реестров: цветной кружок с числом (10–97).
 *  Единая система статусов видна из любого раздела, не заходя в ленту. */
export function UnifiedCodeBadge({ code, title }: { code: number; title?: string }) {
  const meta = UNIFIED_STATUSES[code]
  if (!meta) return null
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-bold text-white ${meta.dot}`}
      title={title ?? `${code} · ${meta.label} — единая система статусов`}
      aria-label={`Статус ${code} — ${meta.label}`}
    >
      {code}
    </span>
  )
}
