'use client'

/**
 * «РОМБОВАЯ СХЕМА» единой системы статусов (Task: ромб, как на эскизе).
 *
 *              СОБСТВЕННЫЙ ↑
 *   Заявка ─╦─ Подбор экипажа → Экипаж назначен → Задание принято → В пути ─╫─
 *           ║   → Выгружен → Поиск обратной загрузки → Обратная загрузка ─╫─ Закрыт ─ Архив
 *           ║     выполнена                                                    ┃
 *           ╚─ На тендере → Перевозчик выбран → Договор оформляется ─────────┘
 *           ║   → Исполнитель назначен → В пути
 *              ПРИВЛЁЧЁННЫЙ ↓
 *
 * Хребет от «Заявки» расходится ДВУМЯ ДИАГОНАЛЯМИ (верхняя стрелка ↑ —
 * собственный транспорт парка АЭМЗ, изумруд; нижняя ↓ — привлечённый,
 * sky), ветки идут двумя параллельными рядами узлов и сходятся ромбом
 * в общий финал «Закрыт → Архив» — как развилка на эскизе. Каждый узел ромба
 * несёт код единого справочника 10–97 (уголком круга) — ромб и числовой
 * справочник читаются как один словарь (unified-codes.ts). Светится
 * грань, в которую ушла заявка; вторая стоит серой линией (неактивная
 * ветка). У заявки из очереди «АЭМЗ потока» обе диагонали пульсируют
 * фиолетовым — развилка впереди, маршрут ещё не выбран.
 *
 * Вся геометрия посчитана из констант ниже (слот узла 74px, зона развилки 64px
 * + пробег диагонали, зона схождения зеркально, ряды веток по 70px с зазором
 * 16px, круги узлов 32px) и расставлена инлайн-стилями — наложенный SVG
 * (absolute, за узлами) рисует хребет, диагонали со стрелками,
 * перемычки и хвосты точно в центры кругов: ромб сходится пиксель
 * в пиксель, при нехватке места — горизонтальный скролл.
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
  Search,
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

// ——— геометрия ромба (px; ширины зон — инлайн-стилями, чтобы совпадать
//     с координатами SVG в точности) ———
const SLOT = 74        // ширина слота узла
const FORK = 64       // зона развилки: диагонали вверх/вниз
const RAIL_H = 70     // высота ряда ветки: круг 32 + подпись до 3 строк
                        // (длинные подписи фаз обратного маршрута — в 3 строки)
const GAP = 16        // вертикальный зазор между ветками ромба
const CAP_H = 14      // строка подписи ветки («СОБСТВЕННЫЙ ↑» / «ПРИВЛЕЧЁННЫЙ ↓»)
const R = 16          // радиус круга узла (h-8 w-8)

const TOP_Y = CAP_H + R                    // ось верхнего ряда ветки
const BOT_Y = CAP_H + RAIL_H + GAP + R     // ось нижнего ряда
const MID_Y = (TOP_Y + BOT_Y) / 2          // ось хребта: Заявка → финал
const H = CAP_H * 2 + RAIL_H * 2 + GAP    // высота схемы

const RX = SLOT + FORK                     // левый край зоны веток
const RAIL_W = Math.max(UNIFIED_OWN.length, UNIFIED_ATTRACTED.length) * SLOT
const MX = RX + RAIL_W                     // правый край зоны веток

/** центр узла i на оси ветки (слоты идут вплотную) */
const nx = (i: number): number => RX + i * SLOT + SLOT / 2

/** точки развилки и схождения — на осях своих зон: развилка в середине зоны
 *  развилки, схождение — зеркально, с тем же горизонтальным пробегом
 *  диагонали, что и у развилки (ромб симметричен, как на эскизе) */
const J1 = SLOT + FORK / 2
const DIAG = nx(0) - J1
const MERGE = DIAG * 2
const J2 = MX + MERGE / 2

const W = MX + MERGE + SLOT * 2            // полная ширина схемы
/** центры узлов хребта */
const START_X = SLOT / 2
const DONE_X = MX + MERGE + SLOT / 2
const ARCH_X = DONE_X + SLOT

const NODE_ICON: Record<string, LucideIcon> = {
  intake: Inbox,
  own_new: FilePlus2,
  own_crew: UserCog,
  own_ack: BadgeCheck,
  own_trip: Truck,
  own_trip_done: CheckCircle2,
  own_backhaul_search: Search,
  own_backhaul_done: Handshake,
  at_market: Gavel,
  at_selected: Handshake,
  at_docs: FileSignature,
  at_confirmed: CheckCircle2,
  at_trip: Truck,
  done: ClipboardCheck,
  archive: Archive,
}

/** тона линий ромба */
const C = {
  own: 'text-emerald-500',
  ownLight: 'text-emerald-300',
  ownCap: 'text-emerald-600',
  at: 'text-sky-500',
  atLight: 'text-sky-300',
  atCap: 'text-sky-600',
  idle: 'text-slate-200',
  muted: 'text-slate-100',
  spine: 'text-slate-400',
  capIdle: 'text-slate-500',
  pending: 'animate-pulse text-violet-400',
}

type NodeState = 'passed' | 'current' | 'future' | 'muted'
type Stuck = 'QUARANTINE' | 'DRAFT' | null

/** Один узел схемы: круг с иконкой и КОДОМ справочника + подпись снизу.
 *  Код (10–97) — в уголке круга: ромб и числовой справочник читаются
 *  как один словарь, без расшифровки. */
function TrackNode({ node, state, stuck = null }: { node: UnifiedNode; state: NodeState; stuck?: Stuck }) {
  const Icon = NODE_ICON[node.key] ?? Inbox
  const colored = state === 'passed' || state === 'current'
  const isCurrent = state === 'current'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="status"
          aria-label={`${node.code != null ? `${node.code} · ` : ''}${node.label}${isCurrent ? ' — текущий этап' : state === 'passed' ? ' — пройден' : ''}`}
          className={`flex shrink-0 flex-col items-center gap-0.5 rounded-lg text-center`}
          style={{ width: SLOT }}
        >
          <span
            className={`relative flex items-center justify-center rounded-full text-white shadow-sm ${
              colored ? node.dot : 'bg-slate-200'
            } ${isCurrent ? 'animate-pulse ring-4 ring-slate-200' : ''} ${
              isCurrent && stuck === 'QUARANTINE' ? '!bg-orange-500' : ''
            } ${isCurrent && stuck === 'DRAFT' ? '!bg-slate-400' : ''}`}
            style={{ height: R * 2, width: R * 2 }}
            aria-hidden
          >
            <Icon className="h-4 w-4" aria-hidden />
            {node.code != null && (
              <span
                className="absolute -right-1.5 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white font-mono text-[8px] font-bold text-slate-600 ring-1 ring-slate-200"
                aria-hidden
              >
                {node.code}
              </span>
            )}
          </span>
          <span
            className={`text-center text-[9px] leading-tight font-medium ${
              isCurrent ? 'font-semibold text-slate-900' : colored ? 'text-slate-600' : 'text-slate-400'
            }`}
          >
            {node.label}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-56">
        <p className="font-semibold">
          {node.code != null && <span className="font-mono">{node.code} · </span>}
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

/** отрезок линии ромба */
function Ln({ x1, y1, x2, y2, cls }: { x1: number; y1: number; x2: number; y2: number; cls: string }) {
  return (
    <line
      x1={x1} y1={y1} x2={x2} y2={y2}
      stroke="currentColor" strokeWidth={2} strokeLinecap="round"
      className={cls}
    />
  )
}

/** точка соединения линий (развилка / схождение) */
function Dot({ cx, cy, cls, r = 2.5 }: { cx: number; cy: number; cls: string; r?: number }) {
  return <circle cx={cx} cy={cy} r={r} fill="currentColor" className={cls} />
}

/** стрелка на конце диагонали: остриё за 2px до края круга-узла */
function Arrow({ x1, y1, x2, y2, cls }: { x1: number; y1: number; x2: number; y2: number; cls: string }) {
  const dx = x2 - x1, dy = y2 - y1
  const L = Math.hypot(dx, dy) || 1
  const ux = dx / L, uy = dy / L      // направление к узлу
  const px = -uy, py = ux            // перпендикуляр
  const tipX = x2 - (R + 2) * ux, tipY = y2 - (R + 2) * uy
  const bx = tipX - 6 * ux, by = tipY - 6 * uy
  const p = `${bx + 3.5 * px},${by + 3.5 * py}`
  const q = `${bx - 3.5 * px},${by - 3.5 * py}`
  return <polygon points={`${tipX},${tipY} ${p} ${q}`} fill="currentColor" className={cls} />
}

export function UnifiedTrack({ position }: { position: UnifiedPosition }) {
  const { rail, railStage, endStage, stuck } = position
  const pending = rail === 'pending'
  const onOwn = rail === 'own'
  const onAttracted = rail === 'attracted'
  const finished = endStage >= 0
  const archived = endStage >= 1

  // «Заявка»: текущая для очереди и черновика, пройдена — для ушедших в работу
  const startState: NodeState = pending || railStage < 0 ? 'current' : 'passed'
  // финал общий: Выполнено текущий → Архив будущий; в архиве — Выполнено пройден
  const doneState: NodeState = archived ? 'passed' : finished ? 'current' : 'future'
  const archiveState: NodeState = archived ? 'current' : 'future'

  // ——— тона линий ромба ———
  const stubCls = pending ? C.pending : C.spine
  const upDiagCls = onOwn ? C.own : pending ? C.pending : C.idle
  const dnDiagCls = onAttracted ? C.at : pending ? C.pending : C.idle
  // перемычка ветки: своя — пройдена? тон ветки : светлая «нитка» маршрута;
  // чужая ветка — серый след (неактивная линия, как на референсе)
  const ownSeg = (i: number) => (onOwn ? (i + 1 <= railStage ? C.own : C.ownLight) : C.muted)
  const atSeg = (i: number) => (onAttracted ? (i + 1 <= railStage ? C.at : C.atLight) : C.muted)
  const ownTailCls = onOwn ? (finished ? C.own : C.ownLight) : C.muted
  const atTailCls = onAttracted ? (finished ? C.at : C.atLight) : C.muted
  const mergeUpCls = onOwn ? (finished ? C.own : C.ownLight) : C.muted
  const mergeDnCls = onAttracted ? (finished ? C.at : C.atLight) : C.muted
  const stub2Cls = finished ? C.spine : C.idle
  const endLineCls = archived ? C.spine : C.idle

  // состояние узла i ветки (только для НЕприглушённой)
  const stateOf = (muted: boolean, i: number): NodeState =>
    muted ? 'muted' : i < railStage ? 'passed' : i === railStage ? 'current' : 'future'

  // ——— рендер ———
  return (
    <div className="overflow-x-auto pb-1" aria-label="Ромбовая схема статусов: верхняя грань — собственный транспорт, нижняя — привлечённый, финал общий">
      <div className="relative" style={{ height: H, width: W }}>
        {/* ——— линии ромба (за узлами): хребет, диагонали, перемычки, финал ——— */}
        <svg
          className="pointer-events-none absolute inset-0 z-0"
          width={W} height={H} viewBox={`0 0 ${W} ${H}`} fill="none" aria-hidden
        >
          {/* хребет: Заявка → точка развилки */}
          <Ln x1={START_X + R} y1={MID_Y} x2={J1} y2={MID_Y} cls={stubCls} />
          <Dot cx={J1} cy={MID_Y} cls={stubCls} />
          {/* развилка: верхняя диагональ ↑ (собственный) со стрелкой */}
          <Ln x1={J1} y1={MID_Y} x2={nx(0)} y2={TOP_Y} cls={upDiagCls} />
          <Arrow x1={J1} y1={MID_Y} x2={nx(0)} y2={TOP_Y} cls={upDiagCls} />
          {/* нижняя диагональ ↓ (привлечённый) со стрелкой */}
          <Ln x1={J1} y1={MID_Y} x2={nx(0)} y2={BOT_Y} cls={dnDiagCls} />
          <Arrow x1={J1} y1={MID_Y} x2={nx(0)} y2={BOT_Y} cls={dnDiagCls} />

          {/* верхняя ветка: перемычки между узлами + хвост до схождения */}
          {UNIFIED_OWN.slice(0, -1).map((_, i) => (
            <Ln key={`own-seg-${i}`} x1={nx(i) + R} y1={TOP_Y} x2={nx(i + 1) - R} y2={TOP_Y} cls={ownSeg(i)} />
          ))}
          <Ln x1={nx(UNIFIED_OWN.length - 1) + R} y1={TOP_Y} x2={MX} y2={TOP_Y} cls={ownTailCls} />

          {/* нижняя ветка: перемычки + хвост */}
          {UNIFIED_ATTRACTED.slice(0, -1).map((_, i) => (
            <Ln key={`at-seg-${i}`} x1={nx(i) + R} y1={BOT_Y} x2={nx(i + 1) - R} y2={BOT_Y} cls={atSeg(i)} />
          ))}
          <Ln x1={nx(UNIFIED_ATTRACTED.length - 1) + R} y1={BOT_Y} x2={MX} y2={BOT_Y} cls={atTailCls} />

          {/* схождение ромбом в общий финал */}
          <Ln x1={MX} y1={TOP_Y} x2={J2} y2={MID_Y} cls={mergeUpCls} />
          <Ln x1={MX} y1={BOT_Y} x2={J2} y2={MID_Y} cls={mergeDnCls} />
          <Dot cx={J2} cy={MID_Y} cls={stub2Cls} />
          <Ln x1={J2} y1={MID_Y} x2={DONE_X - R} y2={MID_Y} cls={stub2Cls} />
          {/* финальная перемычка: Выполнено → Архив */}
          <Ln x1={DONE_X + R} y1={MID_Y} x2={ARCH_X - R} y2={MID_Y} cls={endLineCls} />
        </svg>

        {/* ——— узлы поверх линий ——— */}
        <div className="relative z-10 flex" style={{ height: H, width: W }}>
          {/* хребет: Заявка — круг точно на оси MID_Y */}
          <div className="flex flex-col" style={{ width: SLOT, paddingTop: MID_Y - R }}>
            <TrackNode node={UNIFIED_START} state={startState} stuck={startState === 'current' ? stuck ?? null : null} />
          </div>
          {/* зона развилки (только линии) */}
          <div style={{ width: FORK }} aria-hidden />

          {/* ветки ромба */}
          <div className="flex flex-col" style={{ width: RAIL_W }}>
            <div
              className={`flex items-center text-[9px] font-bold tracking-wide uppercase ${onOwn ? C.ownCap : C.capIdle}`}
              style={{ height: CAP_H }}
            >
              Собственный ↑
            </div>
            <div className="flex items-start" style={{ height: RAIL_H }}>
              {UNIFIED_OWN.map((n, i) => (
                <TrackNode
                  key={n.key}
                  node={n}
                  state={stateOf(!onOwn, i)}
                  stuck={onOwn && stateOf(false, i) === 'current' ? stuck ?? null : null}
                />
              ))}
            </div>
            <div style={{ height: GAP }} aria-hidden />
            <div className="flex items-start" style={{ height: RAIL_H }}>
              {UNIFIED_ATTRACTED.map((n, i) => (
                <TrackNode
                  key={n.key}
                  node={n}
                  state={stateOf(!onAttracted, i)}
                  stuck={onAttracted && stateOf(false, i) === 'current' ? stuck ?? null : null}
                />
              ))}
            </div>
            <div
              className={`flex items-center text-[9px] font-bold tracking-wide uppercase ${onAttracted ? C.atCap : C.capIdle}`}
              style={{ height: CAP_H }}
            >
              Привлечённый ↓
            </div>
          </div>

          {/* зона схождения (только линии) */}
          <div style={{ width: MERGE }} aria-hidden />
          {/* хребет: общий финал — круги на оси MID_Y */}
          <div className="flex" style={{ width: SLOT * 2 }}>
            <div className="flex flex-col" style={{ width: SLOT, paddingTop: MID_Y - R }}>
              <TrackNode node={UNIFIED_END[0]} state={doneState} />
            </div>
            <div className="flex flex-col" style={{ width: SLOT, paddingTop: MID_Y - R }}>
              <TrackNode node={UNIFIED_END[1]} state={archiveState} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
