'use client'

// ————————————————————————————————————————————————
// Витрина направлений стрелки мастера «Добавить заявку».
// ВРЕМЕННАЯ страница: пользователь выбирает направление,
// выбранное переносим в мастер, эту страницу убираем.
// ————————————————————————————————————————————————

import { useState } from 'react'
import { Truck, Undo2, Factory, ArrowRight } from 'lucide-react'

type RouteId = 'attracted' | 'atisu' | 'own'

const ROUTES: {
  id: RouteId
  title: string
  short: string
  desc: string
  chip: string
  icon: typeof Truck
  color: string
  soft: string
  ring: string
  border: string
  text: string
}[] = [
  {
    id: 'attracted', title: 'Наемный транспорт', short: 'Наемный',
    desc: 'Привлечём перевозчика: торги на площадке — ставки снижаются, экономия остаётся вам.',
    chip: 'Черновики заявок',
    icon: Truck, color: '#2563eb', soft: 'bg-blue-50', ring: 'ring-blue-100', border: 'border-blue-200', text: 'text-blue-700',
  },
  {
    id: 'atisu', title: 'ATI.SU', short: 'возврат машин',
    desc: 'Обратный груз с биржи: точка на карте и карточка в разделе, сразу выбор водителя по планированию.',
    chip: 'ATI.SU · возврат машины',
    icon: Undo2, color: '#7c3aed', soft: 'bg-violet-50', ring: 'ring-violet-100', border: 'border-violet-200', text: 'text-violet-700',
  },
  {
    id: 'own', title: 'Собственный транспорт', short: 'от завода',
    desc: 'Коммерческий рейс или хозяйственная перевозка для предприятия — груз для себя, без выручки.',
    chip: 'Заказы собственного парка',
    icon: Factory, color: '#059669', soft: 'bg-emerald-50', ring: 'ring-emerald-100', border: 'border-emerald-200', text: 'text-emerald-700',
  },
]

const colorOf = (id: RouteId) => ROUTES.find((r) => r.id === id)!.color

/** Центры колонок карточек в сетке grid-cols-3 (viewBox шириной 780) */
const CENTERS: Record<RouteId, number> = { attracted: 130, atisu: 390, own: 650 }

// ————————————————————————————————————————————————
// Общие кирпичи моков
// ————————————————————————————————————————————————

/** Медальон-узел «Заявка» — как в мастере (конверт в круге) */
function HubMedal({ id }: { id: string }) {
  return (
    <g>
      <circle cx={390} cy={46} r={39} fill="#f5f3ff" />
      <circle cx={390} cy={46} r={39} fill="none" stroke={id} strokeWidth={1.5} />
      <circle cx={390} cy={46} r={29} fill={`url(#${id})`} />
      <circle cx={390} cy={46} r={29} fill="none" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={2} />
      <g stroke="#ffffff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <rect x={377.5} y={31} width={25} height={18} rx={3} />
        <path d="M 380.5 34 L 390 42 L 399.5 34" />
      </g>
      <text x={390} y={63} textAnchor="middle" fontSize={11} fontWeight={600} fill="#ffffff">Заявка</text>
    </g>
  )
}

/** Карточки маршрутов — те же, что в мастере, с живым наведением */
function CardsRow({ hovered, setHovered }: { hovered: RouteId | null; setHovered: (r: RouteId | null) => void }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {ROUTES.map((r) => {
        const Icon = r.icon
        const hot = hovered === r.id
        return (
          <button
            key={r.id}
            type="button"
            onMouseEnter={() => setHovered(r.id)}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered(r.id)}
            onBlur={() => setHovered(null)}
            className={`flex h-full flex-col rounded-xl border bg-white p-4 text-left transition-all duration-200
              ${hot ? `${r.border} ring-2 ${r.ring} -translate-y-0.5` : 'border-slate-200'}`}
            style={{ boxShadow: hot ? `0 10px 26px -10px ${r.color}66` : undefined }}
          >
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 items-center justify-center rounded-full ${r.soft} ${r.text} transition-transform duration-200 ${hot ? 'scale-105' : ''}`}>
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">{r.title}</div>
                <div className={`text-[11px] font-medium ${r.text}`}>{r.short}</div>
              </div>
            </div>
            <p className="mt-2.5 flex-1 text-xs leading-relaxed text-slate-600">{r.desc}</p>
            <span className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
              <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />
              {r.chip}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function VariantSection({ n, name, tagline, children }: {
  n: number | string
  name: string
  tagline: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <header className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600 text-sm font-bold text-white">{n}</span>
        <h2 className="text-lg font-semibold text-slate-900">{name}</h2>
        <p className="text-sm text-slate-500">{tagline}</p>
      </header>
      <div className="overflow-x-auto">
        <div className="min-w-[920px]">{children}</div>
      </div>
    </section>
  )
}

// ————————————————————————————————————————————————
// Вариант 1 — «Ленты»: плотные градиентные ленты
// из узла в карточки, без пунктира и наконечников
// ————————————————————————————————————————————————

const ribbonPath = (cx: number): string =>
  `M 384 86 C 384 116, ${cx - 15} 112, ${cx - 15} 160 L ${cx + 15} 160 C ${cx + 15} 112, 396 116, 396 86 Z`

function RibbonSvg({ hovered }: { hovered: RouteId | null }) {
  return (
    <svg viewBox="0 0 780 160" className="h-auto w-full" role="img"
      aria-label="Схема: плотные ленты от узла заявка вниз к трём контурам">
      <defs>
        <radialGradient id="v1-hub" cx="36%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#6d28d9" />
        </radialGradient>
        {ROUTES.map((r) => (
          <linearGradient key={r.id} id={`v1-rb-${r.id}`} gradientUnits="userSpaceOnUse" x1="0" y1="86" x2="0" y2="160">
            <stop offset="0%" stopColor="#7c3aed" />
            <stop offset="100%" stopColor={r.color} />
          </linearGradient>
        ))}
      </defs>
      {ROUTES.map((r) => {
        const active = hovered === r.id
        return (
          <path
            key={r.id}
            d={ribbonPath(CENTERS[r.id])}
            fill={`url(#v1-rb-${r.id})`}
            style={{
              opacity: active ? 1 : 0.5,
              filter: active ? `drop-shadow(0 4px 9px ${r.color}55)` : undefined,
              transition: 'opacity .3s ease-out, filter .3s ease-out',
            }}
          />
        )
      })}
      <HubMedal id="v1-hub" />
      <circle cx={390} cy={90} r={4.5} fill="#7c3aed" stroke="#ffffff" strokeWidth={2} />
    </svg>
  )
}

// ————————————————————————————————————————————————
// Вариант 2 — «Метро»: ортогональная схема со станциями
// ————————————————————————————————————————————————

function MetroSvg({ hovered }: { hovered: RouteId | null }) {
  return (
    <svg viewBox="0 0 780 128" className="h-auto w-full" role="img"
      aria-label="Метро-схема: линия от станции заявка вниз к трём станциям контуров">
      {ROUTES.map((r) => {
        const active = hovered === r.id
        const cx = CENTERS[r.id]
        return (
          <g key={r.id}>
            <path
              d={`M ${cx} 92 V 103`} fill="none" stroke={r.color} strokeLinecap="round"
              strokeWidth={active ? 7 : 5}
              style={{ transition: 'stroke-width .25s ease-out' }}
            />
            <g
              style={{
                filter: active ? `drop-shadow(0 0 7px ${r.color}66)` : undefined,
                transition: 'filter .3s ease-out',
              }}
            >
              <circle
                cx={cx} cy={114} r={8} fill="#ffffff" stroke={r.color}
                strokeWidth={active ? 4 : 3}
                style={{
                  transformBox: 'fill-box',
                  transformOrigin: 'center',
                  transform: active ? 'scale(1.12)' : 'scale(1)',
                  transition: 'transform .25s ease-out, stroke-width .25s ease-out',
                }}
              />
              <circle cx={cx} cy={114} r={3} fill={r.color} />
            </g>
          </g>
        )
      })}
      {/* станция-источник «Заявка» и магистраль */}
      <g fill="none" strokeLinecap="round">
        <path d="M 390 57 L 390 68 Q 390 78 380 78 L 140 78 Q 130 78 130 88 L 130 90" stroke="#7c3aed" strokeWidth={5} />
        <path d="M 390 57 L 390 68 Q 390 78 400 78 L 640 78 Q 650 78 650 88 L 650 90" stroke="#7c3aed" strokeWidth={5} />
        <path d="M 390 57 L 390 90" stroke="#7c3aed" strokeWidth={5} />
      </g>
      <circle cx={390} cy={30} r={27} fill="#ffffff" stroke="#7c3aed" strokeWidth={3} />
      <g stroke="#7c3aed" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <rect x={381} y={19} width={18} height={13} rx={2} />
        <path d="M 383 21.5 L 390 26.5 L 397 21.5" />
      </g>
      <text x={390} y={41} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#7c3aed">Заявка</text>
    </svg>
  )
}

// ————————————————————————————————————————————————
// Вариант 3 — «Шевроны»: жирный шеврон над каждой
// карточкой, узел-таблетка сверху; никаких линий между
// ————————————————————————————————————————————————

function ChevronSvg({ hovered }: { hovered: RouteId | null }) {
  return (
    <svg viewBox="0 0 780 96" className="h-auto w-full" role="img"
      aria-label="Узел заявка сверху, над каждой карточкой — шеврон вниз">
      <defs>
        <linearGradient id="v3-hub" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#6d28d9" />
        </linearGradient>
        {ROUTES.map((r) => (
          <linearGradient key={r.id} id={`v3-ch-${r.id}`} gradientUnits="userSpaceOnUse" x1="0" y1="64" x2="0" y2="86">
            <stop offset="0%" stopColor="#7c3aed" />
            <stop offset="100%" stopColor={r.color} />
          </linearGradient>
        ))}
      </defs>
      {/* тихая подложка-веер: связывает таблетку с шевронами, не споря с ними */}
      {ROUTES.map((r) => {
        const cx = CENTERS[r.id]
        return (
          <path
            key={`u-${r.id}`}
            d={`M 390 46 C 390 58, ${cx} 52, ${cx} 64`}
            fill="none" stroke="#e2e8f0" strokeWidth={7} strokeLinecap="round"
          />
        )
      })}
      {/* узел-таблетка «Заявка» */}
      <rect x={326} y={7} width={128} height={38} rx={19} fill="url(#v3-hub)" />
      <g stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <rect x={347} y={19} width={15} height={11} rx={2} />
        <path d="M 349 21.5 L 354.5 25.5 L 360 21.5" />
      </g>
      <text x={398} y={30.5} textAnchor="middle" fontSize={13} fontWeight={600} fill="#ffffff">Заявка</text>
      {/* шевроны над карточками */}
      {ROUTES.map((r) => {
        const active = hovered === r.id
        const cx = CENTERS[r.id]
        return (
          <path
            key={r.id}
            d={`M ${cx - 22} 66 L ${cx} 88 L ${cx + 22} 66`}
            fill="none" stroke={`url(#v3-ch-${r.id})`} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round"
            style={{
              opacity: active ? 1 : 0.5,
              transform: active ? 'translateY(4px)' : 'translateY(0)',
              filter: active ? `drop-shadow(0 4px 8px ${r.color}55)` : undefined,
              transition: 'opacity .25s ease-out, transform .25s ease-out, filter .25s ease-out',
            }}
          />
        )
      })}
    </svg>
  )
}

// ————————————————————————————————————————————————
// Вариант 4 — «Лучи»: мягкие световые конусы из узла
// на карточки, совсем без линий
// ————————————————————————————————————————————————

function BeamSvg({ hovered }: { hovered: RouteId | null }) {
  return (
    <svg viewBox="0 0 780 160" className="h-auto w-full" role="img"
      aria-label="Световые лучи из узла заявка на три карточки контуров">
      <defs>
        <radialGradient id="v4-hub-grad" cx="36%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#6d28d9" />
        </radialGradient>
        <radialGradient id="v4-halo">
          <stop offset="0%" stopColor="#7c3aed" stopOpacity={0.25} />
          <stop offset="100%" stopColor="#7c3aed" stopOpacity={0} />
        </radialGradient>
        {ROUTES.map((r) => (
          <linearGradient key={r.id} id={`v4-bm-${r.id}`} gradientUnits="userSpaceOnUse" x1="0" y1="90" x2="0" y2="160">
            <stop offset="0%" stopColor={r.color} stopOpacity={0.3} />
            <stop offset="100%" stopColor={r.color} stopOpacity={0.07} />
          </linearGradient>
        ))}
        <filter id="v4-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      <g filter="url(#v4-soft)">
        {ROUTES.map((r) => {
          const active = hovered === r.id
          const cx = CENTERS[r.id]
          return (
            <polygon
              key={r.id}
              points={`386,88 394,88 ${cx + 48},160 ${cx - 48},160`}
              fill={`url(#v4-bm-${r.id})`}
              style={{
                opacity: active ? 1 : 0.55,
                transition: 'opacity .3s ease-out',
              }}
            />
          )
        })}
      </g>
      <circle cx={390} cy={46} r={44} fill="url(#v4-halo)" />
      <HubMedal id="v4-hub-grad" />
    </svg>
  )
}

// ————————————————————————————————————————————————
// Текущий вид мастера (для сравнения) — веер пунктира
// ————————————————————————————————————————————————

const FAN_BRANCHES: { id: RouteId; d: string; tip: [number, number] }[] = [
  { id: 'attracted', d: 'M 390 90 C 390 128, 130 110, 130 158', tip: [130, 174] },
  { id: 'atisu', d: 'M 390 90 C 390 114, 390 134, 390 158', tip: [390, 174] },
  { id: 'own', d: 'M 390 90 C 390 128, 650 110, 650 158', tip: [650, 174] },
]

const fanArrow = (x: number, tipY: number): string =>
  `M ${x - 9} ${tipY - 18} L ${x} ${tipY} L ${x + 9} ${tipY - 18} Z`

function CurrentSvg({ hovered }: { hovered: RouteId | null }) {
  return (
    <svg viewBox="0 0 780 178" className="h-auto w-full" role="img"
      aria-label="Текущая схема мастера: пунктирный веер вниз">
      <defs>
        <radialGradient id="v0-hub" cx="36%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#6d28d9" />
        </radialGradient>
      </defs>
      {FAN_BRANCHES.map((b) => {
        const active = hovered === b.id
        const color = colorOf(b.id)
        return (
          <g key={b.id} style={{ filter: active ? `drop-shadow(0 0 8px ${color}59)` : undefined, transition: 'filter .3s ease-out' }}>
            <path d={b.d} fill="none" stroke="#e2e8f0" strokeWidth={8} strokeLinecap="round" />
            <path
              d={b.d} fill="none" stroke={color} strokeLinecap="round"
              strokeWidth={active ? 4.5 : 3}
              strokeDasharray="15 13"
              style={{ opacity: active ? 1 : 0.45, transition: 'opacity .3s ease-out, stroke-width .3s ease-out' }}
            />
            <path
              d={fanArrow(b.tip[0], b.tip[1])}
              fill={color} stroke={color} strokeWidth={3} strokeLinejoin="round"
              style={{
                opacity: active ? 1 : 0.5,
                transformBox: 'fill-box',
                transformOrigin: 'center',
                transform: active ? 'scale(1.06)' : 'scale(1)',
                transition: 'opacity .3s ease-out, transform .25s ease-out',
              }}
            />
          </g>
        )
      })}
      <HubMedal id="v0-hub" />
      <circle cx={390} cy={90} r={4} fill="#7c3aed" stroke="#ffffff" strokeWidth={2} />
    </svg>
  )
}

// ————————————————————————————————————————————————
// Секции-обёртки (соединитель + карточки)
// ————————————————————————————————————————————————

function WithHover({ connector, cardsClass }: {
  connector: (h: RouteId | null) => React.ReactNode
  cardsClass?: string
}) {
  const [hovered, setHovered] = useState<RouteId | null>(null)
  return (
    <div>
      {connector(hovered)}
      <div className={cardsClass}>
        <CardsRow hovered={hovered} setHovered={setHovered} />
      </div>
    </div>
  )
}

export default function StrelkaVariantsPage() {
  return (
    <main className="min-h-screen bg-slate-100 py-10">
      <div className="mx-auto max-w-5xl px-4">
        <div className="mb-8 rounded-2xl border border-violet-200 bg-gradient-to-b from-violet-50/70 to-white p-6 shadow-sm">
          <h1 className="text-2xl font-bold text-slate-900">Стрелка «Добавить заявку» — выбор направления</h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            Четыре проработанных направления вместо текущего вида. Все живые: наведите курсор на карточку —
            каждая ветка реагирует. Посмотрите, «пощупайте» и скажите в чате номер и название — перенесу выбранный в мастер.
          </p>
          <p className="mt-1.5 text-xs text-slate-400">На узких экранах секции листаются по горизонтали. Внизу страницы — текущий вид для сравнения.</p>
        </div>

        <div className="space-y-8">
          <VariantSection n={1} name="Ленты" tagline="Плотные градиентные ленты из узла прямо в карточки — без пунктира и наконечников, лента «вливается» в карточку">
            <WithHover connector={(h) => <RibbonSvg hovered={h} />} cardsClass="-mt-1" />
          </VariantSection>

          <VariantSection n={2} name="Метро" tagline="Схема метро: магистраль от станции «Заявка» и три станции над карточками — самая аккуратная и «картографическая»">
            <WithHover connector={(h) => <MetroSvg hovered={h} />} />
          </VariantSection>

          <VariantSection n={3} name="Шевроны" tagline="Узел-таблетка сверху и жирный шеврон над каждой карточкой — минимум графики, чисто и по-современному">
            <WithHover connector={(h) => <ChevronSvg hovered={h} />} cardsClass="-mt-2" />
          </VariantSection>

          <VariantSection n={4} name="Лучи" tagline="Мягкий свет из узла на карточки — совсем без линий и стрелок, самое лёгкое и воздушное">
            <WithHover connector={(h) => <BeamSvg hovered={h} />} />
          </VariantSection>

          <VariantSection n="✕" name="Сейчас в мастере (для сравнения)" tagline="Пунктирный веер с наконечниками — то, что стоит в платформе сейчас">
            <WithHover connector={(h) => <CurrentSvg hovered={h} />} cardsClass="-mt-5" />
          </VariantSection>
        </div>
      </div>
    </main>
  )
}
