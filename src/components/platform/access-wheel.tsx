'use client'

/**
 * Круговая схема прав «по спецификациям» — игровое колесо выдачи доступа.
 *
 * Права контура раскладываются по четырём спецификациям платформы — тем же,
 * чем читаются колонки шапки: «АЭМЗ поток» (фиолетовый, первая слева —
 * входящие заявки), «Привлечённый транспорт» (синий), «Собственный
 * транспорт» (зелёный) и «Функции» (янтарный). Каждая спецификация — сектор
 * кольца, размер сектора — по числу прав в ней.
 *
 * Взаимодействие (как в игре):
 *  — наведение на сектор: сектор чуть увеличивается и «загорается» (подсветка
 *    цветом спецификации), подпись на секторе плавно увеличивается и светлеет,
 *    в центре круга появляется сводка сектора;
 *  — клик по сектору (или чипу легенды под кругом): спецификация выбирается —
 *    под кругом остаются только её права, администратор видит, что и откуда
 *    выдаётся; повторный клик снимает выбор;
 *  — центр круга — итог: сколько прав выдано из существующих в контуре.
 *
 * Схема показывает ИТОГОВОЕ состояние (должность + личные исключения), поэтому
 * администратор визуально понимает, в какую спецификацию «тыкать», чтобы
 * выдать или снять права человеку из конкретного раздела платформы.
 */
import { useState } from 'react'
import type { PermItem } from '@/lib/perm-catalog'

/** Спецификация прав — «контур» колесной схемы, цвета согласованы с колонками шапки */
export type WheelSpecId = 'intake' | 'attracted' | 'own' | 'funcs'

interface SpecMeta {
  id: WheelSpecId
  /** полное имя — в центре и в легенде */
  name: string
  /** короткая подпись на кольце */
  ring: string
  /** цвет-акцент (текст, свечение) */
  accent: string
  /** спокойная заливка сектора */
  rest: string
  /** заливка при наведении — «загорается» */
  hover: string
  /** заливка выбранного сектора */
  active: string
}

const SPECS: SpecMeta[] = [
  {
    id: 'intake', name: 'АЭМЗ поток', ring: 'Поток',
    accent: '#6d28d9', rest: '#ede9fe', hover: '#c4b5fd', active: '#8b5cf6',
  },
  {
    id: 'attracted', name: 'Привлечённый транспорт', ring: 'Привлечённый',
    accent: '#1d4ed8', rest: '#dbeafe', hover: '#93c5fd', active: '#3b82f6',
  },
  {
    id: 'own', name: 'Собственный транспорт', ring: 'Собственный',
    accent: '#047857', rest: '#d1fae5', hover: '#6ee7b7', active: '#10b981',
  },
  {
    id: 'funcs', name: 'Функции платформы', ring: 'Функции',
    accent: '#b45309', rest: '#fef3c7', hover: '#fcd34d', active: '#f59e0b',
  },
]

/** Группа прав → спецификация колеса. Не перечисленные группы — «Функции». */
const SPEC_OF_GROUP: Record<string, WheelSpecId> = {
  'Разделы: АЭМЗ поток': 'intake',
  'Заявки и торги': 'attracted',
  'Торги и экипажи': 'attracted',
  'Документы и рейсы': 'attracted',
  'Документы и подписи': 'attracted',
  'Документы рейса': 'attracted',
  'Разделы: привлечённый транспорт': 'attracted',
  'Разделы: кабинет перевозчика': 'attracted',
  'Разделы: общие': 'attracted',
  'Собственный транспорт': 'own',
  'Разделы: собственный транспорт': 'own',
}

export const specOfGroup = (title: string): WheelSpecId => SPEC_OF_GROUP[title] ?? 'funcs'

/** Состояние одного права для колеса */
export interface WheelPermState {
  on: boolean
  source: 'template' | 'exception'
}

/* ——— геометрия: углы по часовой стрелке от 12 часов ——— */

const R_OUT = 170 // внешний радиус кольца
const R_IN = 100 // внутренний радиус кольца
const R_LABEL = (R_OUT + R_IN) / 2 // радиус подписи на кольце
const SIZE = 400 // квадратный viewBox
const CX = SIZE / 2
const CY = SIZE / 2

const polar = (r: number, deg: number): { x: number; y: number } => {
  const a = ((deg - 90) * Math.PI) / 180
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) }
}

/** Сектор-«бублик» от угла a0 до a1 (по часовой) */
function arcPath(a0: number, a1: number): string {
  const large = a1 - a0 > 180 ? 1 : 0
  const p0 = polar(R_OUT, a0)
  const p1 = polar(R_OUT, a1)
  const p2 = polar(R_IN, a1)
  const p3 = polar(R_IN, a0)
  return [
    `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)}`,
    `A ${R_OUT} ${R_OUT} 0 ${large} 1 ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    `L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    `A ${R_IN} ${R_IN} 0 ${large} 0 ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`,
    'Z',
  ].join(' ')
}

/** Разложить total градусов по секторам пропорционально числу прав, но каждый
 *  сектор не уже min: спецификация с одним правом («АЭМЗ поток») всё равно
 *  занимает читаемую дугу — подпись и счётчик влезают; излишек снимается с
 *  широких секторов пропорционально, круг заполняется целиком, без пустоты. */
function layoutSpans(counts: number[], total: number, min: number): number[] {
  const n = counts.length
  if (n === 0) return []
  const sum = counts.reduce((a, b) => a + b, 0)
  if (sum <= 0) return counts.map(() => total / n)
  let spans = counts.map((c) => (c / sum) * total)
  for (let pass = 0; pass < n + 2; pass++) {
    const low: number[] = []
    for (let i = 0; i < n; i++) if (spans[i] < min) low.push(i)
    if (low.length === 0) break
    if (low.length === n) { spans = spans.map(() => total / n); break }
    const rest = total - min * low.length
    const restSum = counts.reduce((a, c, i) => (low.includes(i) ? a : a + c), 0)
    for (let i = 0; i < n; i++) {
      spans[i] = low.includes(i) ? min : restSum > 0 ? (counts[i] / restSum) * rest : rest / (n - low.length)
    }
  }
  return spans
}

export function AccessWheel({ groups, stateOf, selected, onSelect, contourLabel, maxW = 380 }: {
  /** группы прав контура (permGroupsFor) */
  groups: { title: string; items: PermItem[] }[]
  /** итоговое состояние права (должность + исключения) */
  stateOf: (key: string) => WheelPermState
  /** выбранная спецификация (фильтр списка под кругом) */
  selected: WheelSpecId | null
  onSelect: (id: WheelSpecId | null) => void
  /** подпись контура в центре круга */
  contourLabel: string
  /** размер колеса на экране, px (в диалоге выдачи прав — крупнее) */
  maxW?: number
}) {
  const [hover, setHover] = useState<WheelSpecId | null>(null)
  // распределение прав по спецификациям
  const bySpec = new Map<WheelSpecId, { items: PermItem[]; granted: number }>()
  for (const g of groups) {
    const id = specOfGroup(g.title)
    const cur = bySpec.get(id) ?? { items: [], granted: 0 }
    for (const p of g.items) {
      cur.items.push(p)
      if (stateOf(p.key).on) cur.granted += 1
    }
    bySpec.set(id, cur)
  }
  const activeSpecs = SPECS.filter((s) => (bySpec.get(s.id)?.items.length ?? 0) > 0)
  const total = activeSpecs.reduce((n, s) => n + (bySpec.get(s.id)?.items.length ?? 0), 0)
  const grantedTotal = activeSpecs.reduce((n, s) => n + (bySpec.get(s.id)?.granted ?? 0), 0)

  // углы секторов: пропорционально числу прав, зазор 3° между секторами;
  // сектор не уже MIN_SPAN — даже у одного права («АЭМЗ поток») дуга
  // вмещает подпись и счётчик
  const GAP = 3
  const MIN_SPAN = 40
  const usable = 360 - GAP * activeSpecs.length
  const counts = activeSpecs.map((s) => bySpec.get(s.id)?.items.length ?? 0)
  const spans = layoutSpans(counts, usable, MIN_SPAN)
  const sectors = activeSpecs.map((s, i) => ({ spec: s, count: counts[i], span: spans[i] }))
  const placed = sectors.reduce<{ spec: SpecMeta; count: number; span: number; a0: number; a1: number }[]>((acc, s) => {
    const prev = acc[acc.length - 1]
    const a0 = prev ? prev.a1 + GAP / 2 : GAP / 2
    const a1 = a0 + s.span
    acc.push({ ...s, a0, a1 })
    return acc
  }, [])

  const hoverSpec = hover ?? selected
  const focus = placed.find((p) => p.spec.id === hoverSpec) ?? null
  const focusGranted = focus ? bySpec.get(focus.spec.id)?.granted ?? 0 : grantedTotal
  const focusCount = focus ? focus.count : total
  const focusName = focus ? focus.spec.name : ''

  return (
    <div className="animate-in fade-in zoom-in-95 fill-mode-both duration-500 ease-out">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="mx-auto block w-full select-none"
        style={{ maxWidth: maxW }}
        role="group"
        aria-label={`Колесо прав: ${grantedTotal} из ${total} выдано`}
      >
        {/* сектора спецификаций */}
        {placed.map(({ spec, a0, a1, count }) => {
          const isSel = selected === spec.id
          const isHover = hover === spec.id
          const mid = (a0 + a1) / 2
          // подпись на кольце — касательно дуге; нижняя половина переворачивается,
          // чтобы текст не читался «вверх ногами»
          const lp = polar(R_LABEL, mid)
          const flip = mid > 90 && mid < 270
          const rot = flip ? mid + 180 : mid
          const fill = isSel ? spec.active : isHover ? spec.hover : spec.rest
          const granted = bySpec.get(spec.id)?.granted ?? 0
          const dim = isSel || isHover
          return (
            <g
              key={spec.id}
              className="cursor-pointer"
              style={{
                transformBox: 'fill-box',
                transformOrigin: 'center',
                transform: isHover ? 'scale(1.02)' : 'scale(1)',
                transition: 'transform .25s ease-out, filter .25s ease-out',
                filter: isHover || isSel ? `drop-shadow(0 0 10px ${spec.accent}59)` : undefined,
              }}
              onMouseEnter={() => setHover(spec.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect(selected === spec.id ? null : spec.id)}
              role="button"
              aria-pressed={isSel}
              aria-label={`${spec.name}: выдано ${granted} из ${count} прав`}
            >
              {/* сектор */}
              <path
                d={arcPath(a0, a1)}
                fill={fill}
                stroke={isSel ? spec.accent : isHover ? spec.accent : '#ffffff'}
                strokeWidth={isSel ? 3 : 2}
                style={{ transition: 'fill .25s ease-out, stroke .25s ease-out' }}
              />
              {/* подпись на кольце: чуть растёт и «загорается» при наведении.
                  Широкая дуга — по строке; узкая (MIN_SPAN) вмещает и подпись, и счётчик */}
              <text
                x={lp.x}
                y={lp.y}
                textAnchor="middle"
                dominantBaseline="middle"
                transform={`rotate(${rot} ${lp.x} ${lp.y})`}
                fill={isSel ? '#ffffff' : isHover ? spec.accent : '#334155'}
                style={{
                  fontSize: isHover || isSel ? 13.5 : 12,
                  fontWeight: 600,
                  transition: 'font-size .22s ease-out, fill .22s ease-out',
                }}
              >
                {spec.ring}
              </text>
              {/* счётчик сектора: выдано/всего */}
              <text
                x={lp.x}
                y={lp.y}
                dy={isSel || isHover ? 17 : 16}
                textAnchor="middle"
                dominantBaseline="middle"
                transform={`rotate(${rot} ${lp.x} ${lp.y})`}
                fill={isSel ? '#ffffff' : isHover ? spec.accent : '#64748b'}
                style={{
                  fontSize: isHover || isSel ? 11.5 : 10.5,
                  transition: 'font-size .22s ease-out, fill .22s ease-out',
                }}
              >
                {`${granted}/${count}`}
              </text>
            </g>
          )
        })}

        {/* центр: сводка контура или наведённой спецификации */}
        <circle cx={CX} cy={CY} r={R_IN - 6} fill="#ffffff" stroke="#e2e8f0" strokeWidth={2} />
        <text
          key={focusName || 'total'}
          x={CX} y={CY - 26} textAnchor="middle"
          fill="#0f172a" style={{ fontSize: 30, fontWeight: 700 }}
          className="animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-200"
        >
          {focus ? focusGranted : grantedTotal}
        </text>
        <text x={CX} y={CY - 4} textAnchor="middle" fill="#64748b" style={{ fontSize: 11.5 }}>
          из {focusCount} прав{focus ? '' : ' контура'}
        </text>
        <text
          key={`${focusName}-name`}
          x={CX} y={CY + 20} textAnchor="middle"
          fill="#0f172a" style={{ fontSize: 12.5, fontWeight: 600 }}
          className="animate-in fade-in fill-mode-both duration-200"
        >
          {focus ? focusName : 'выдано человеку'}
        </text>
        <text x={CX} y={CY + 40} textAnchor="middle" fill="#94a3b8" style={{ fontSize: 10.5 }}>
          {contourLabel}
        </text>
      </svg>

      {/* легенда-чипы под кругом: тот же выбор и то же «загорание» */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
        {placed.map(({ spec, count }) => {
          const granted = bySpec.get(spec.id)?.granted ?? 0
          const isSel = selected === spec.id
          return (
            <button
              key={spec.id}
              type="button"
              onMouseEnter={() => setHover(spec.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect(selected === spec.id ? null : spec.id)}
              aria-pressed={isSel}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-200 ${
                isSel
                  ? 'border-transparent text-white shadow-md'
                  : 'border-slate-200 bg-white text-slate-600 hover:-translate-y-px hover:shadow-md'
              }`}
              style={isSel ? { backgroundColor: spec.active } : undefined}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full transition-all duration-200"
                style={{ backgroundColor: spec.active }}
                aria-hidden
              />
              <span className={isSel ? 'text-white' : hover === spec.id ? 'text-slate-900' : undefined}>
                {spec.name}
              </span>
              <span className={`font-mono text-[11px] ${isSel ? 'text-white/80' : 'text-slate-400'}`}>
                {granted}/{count}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
