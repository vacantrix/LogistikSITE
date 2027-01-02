'use client'

/**
 * Мастер «Добавить заявку» — направленное создание заявки в один из контуров.
 *
 * Шаг 1 — ДВЕ стрелки из узла «Заявка» (геймифицированная схема, как круг
 * по правам). Станция «Заявка» сверху, магистраль разделяется на 2 стрелки:
 *   Привлечённый транспорт (синяя стрелка, слева) — торги на площадке:
 *     заявка уходит черновиком в раздел привлечённого транспорта (маршрут
 *     с датами погрузки и выгрузки, заказчик, грузополучатель — адресат:
 *     ФИО/организация, ИНН, контакты), публикация — оттуда; под блоком —
 *     шаблонный вид статусов: 10 «Новый» сверху светится и мигает (его
 *     заявка получает сразу), остальные — серые, путь засветится по мере
 *     исполнения;
 *   Собственный транспорт (зелёная стрелка, справа) — делится на 2 части:
 *     «Планирование — Готовая продукция» (авто уходит с завода: коммерческий
 *     рейс или хозяйственная перевозка для предприятия — груз для себя,
 *     без выручки) и «Обратные рейсы ATI.SU» (обратный груз с биржи: точка
 *     на карте и карточка в разделе ATI.SU, сразу выбор водителя из списка
 *     по планированию — первыми тех, кого нужно раньше загрузить).
 *   В точках разделения стрелок — градиентные переходы между цветами ветвей.
 *
 * Анимация статичная, в духе круга прав: постоянных бегущих линий нет; в покое
 * линии спокойные сплошные, под курсором ветка «загорается» — линия толще,
 * станция наливается и появляется мягкое свечение.
 *
 * Шаг 2 — экран выбранного контура со всеми важными полями заявки. Форма —
 * логическими блоками-карточками с иконками: «Отправитель — завод АЭМЗ»
 * (позиции завода подставляются сами, на фоне — фото производственной
 * площадки), «Груз и маршрут», «Грузополучатель», «Транспорт и ставка»,
 * «Состав к окну погрузки». Мастер открывается предзаполненным при
 * дублировании: из «Черновиков заявок», с «Площадки заявок» (активные),
 * из «Реестра заявок» и из «Архива» (снимок удалённой заявки) — поля
 * переносятся целиком, остаётся поправить и сохранить.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Banknote, Building2, CalendarDays, CircleCheck, Copy, Factory, Inbox, Loader2,
  PackageSearch, Route, Search, SlidersHorizontal, Truck, Undo2, X,
} from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { InfoTip, Pill, type TabKey, type TabProps } from '@/components/platform/common'
import { PartySelect } from '@/components/platform/party-select'
import { PhoneInput, isPhoneComplete } from '@/components/platform/phone-input'
import { useCan } from '@/components/platform/perms'
import { isValidInn } from '@/lib/parties/inn'
import { PointSelect } from '@/components/platform/point-autocomplete'
import { SearchSelect } from '@/components/platform/search-select'
import { DriverPhoto } from '@/components/platform/driver-photo'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { dealCandidates, fmtWhen, type DealCandidate } from '@/lib/kontur/planner'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import type { CargoTypeDTO } from '@/lib/types'
import type { IntakeWizardPrefill } from '@/lib/intake-wizard'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'

const TRUCK_TYPES = ['Тент', 'Борт'] as const

type WizardRoute = 'attracted' | 'atisu' | 'own'

/** Куда уходит заявка после создания — для экранов «Готово» и подводки
 *  (filters — подвкладка раздела, например view=atisu биржи) */
export type WizardDoneHint = { text: string; go: TabKey; filters?: Record<string, string> } | null

const isoToRuDate = (iso: string): string => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}
const ruToIsoDate = (s: string): string => {
  const m = (s ?? '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}

/** Заявка мастера как «сделка» — кандидатов состава считает общий движок планирования */
function pseudoDeal(p: { from: string; to: string; cargo: string; weightT: number | null; rate: number | null; loadDate: string | null }): AtiDealDto {
  return {
    id: 'wizard', loadId: 'wizard', atiId: null,
    from: p.from, fromRegion: null, to: p.to, toRegion: null,
    km: null, bodies: null, cargo: p.cargo, weightT: p.weightT, volumeM3: null,
    loadDateFrom: p.loadDate, loadDateTo: null, rate: p.rate, perKm: null, payment: null, ndsPct: null,
    carrierFirm: '—', carrierRating: null, contactName: null, contactPhone: null,
    stage: 'full', status: 'active', source: 'manual', comment: null, cancelReason: null,
    agreedAt: '', docsAt: null, createdByName: null, createdAt: '', updatedAt: '',
  }
}

/** Список по планированию: первыми — те, кого нужно раньше загрузить
 *  (машина раньше освобождается и раньше встаёт под погрузку) */
function planningSorted(candidates: DealCandidate[]): DealCandidate[] {
  return [...candidates].sort((a, b) => (a.freesAt ?? 0) - (b.freesAt ?? 0))
}

// ————————————————————————————————————————————————
// Шаг 1 — две стрелки из узла «Заявка»: слева — привлечённый транспорт
// (под блоком — шаблонный вид статусов), справа — собственный транспорт,
// делится на «Планирование — Готовая продукция» и «Обратные рейсы ATI.SU»
// ————————————————————————————————————————————————

const ROUTES: Record<WizardRoute, {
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
}> = {
  attracted: {
    title: 'Привлечённый транспорт', short: 'наём · торги на площадке',
    desc: 'Привлечём перевозчика: торги на площадке — ставки снижаются, экономия остаётся вам.',
    chip: 'Черновики заявок',
    icon: Truck, color: '#2563eb', soft: 'bg-blue-50', ring: 'ring-blue-100', border: 'border-blue-200', text: 'text-blue-700',
  },
  own: {
    title: 'Планирование — Готовая продукция', short: 'от завода, по плану',
    desc: 'Коммерческий рейс или хозяйственная перевозка для предприятия — груз для себя, без выручки.',
    chip: 'Заказы собственного парка',
    icon: CalendarDays, color: '#059669', soft: 'bg-emerald-50', ring: 'ring-emerald-100', border: 'border-emerald-200', text: 'text-emerald-700',
  },
  atisu: {
    title: 'Обратные рейсы ATI.SU', short: 'возврат машины с биржи',
    desc: 'Обратный груз с биржи: точка на карте и карточка в разделе, сразу выбор водителя по планированию.',
    chip: 'ATI.SU · возврат машины',
    icon: Undo2, color: '#7c3aed', soft: 'bg-violet-50', ring: 'ring-violet-100', border: 'border-violet-200', text: 'text-violet-700',
  },
}

/** Две стрелки из узла «Заявка». Слева — привлечённый транспорт (синяя),
 *  справа — собственный транспорт: магистраль делится на зелёное
 *  «Планирование — Готовая продукция» и фиолетовые «Обратные рейсы ATI.SU».
 *  В точках разделения — градиентные переходы между цветами ветвей.
 *  Геометрия — под сетку блоков: левая колонка — центр 1/4 ширины (195),
 *  части собственного транспорта — центры 490 и 680 при сетке 780. */
function ArrowFlowSvg({ hovered }: { hovered: WizardRoute | null }) {
  const hotLeft = hovered === 'attracted'
  const hotOwn = hovered === 'own'
  const hotAti = hovered === 'atisu'
  const hotRight = hotOwn || hotAti
  const width = (hot: boolean) => (hot ? 7 : 5)
  const stops: { id: WizardRoute; cx: number; color: string; hot: boolean }[] = [
    { id: 'attracted', cx: 195, color: ROUTES.attracted.color, hot: hotLeft },
    { id: 'own', cx: 490, color: ROUTES.own.color, hot: hotOwn },
    { id: 'atisu', cx: 680, color: ROUTES.atisu.color, hot: hotAti },
  ]
  return (
    <svg
      viewBox="0 0 780 138"
      className="hidden h-auto w-full lg:block"
      role="img"
      aria-label="Схема: заявка уходит в привлечённый транспорт или в собственный, который делится на планирование готовой продукции и обратные рейсы ATI.SU"
    >
      <defs>
        <linearGradient id="aemzArrowAttracted" gradientUnits="userSpaceOnUse" x1="390" y1="70" x2="195" y2="110">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#2563eb" />
        </linearGradient>
        <linearGradient id="aemzArrowOwn" gradientUnits="userSpaceOnUse" x1="390" y1="70" x2="585" y2="96">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="aemzArrowAti" gradientUnits="userSpaceOnUse" x1="585" y1="96" x2="680" y2="110">
          <stop offset="0" stopColor="#059669" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>

      {/* магистраль от станции «Заявка» до разделения на две стрелки */}
      <path d="M 390 57 V 70" fill="none" stroke="#7c3aed" strokeWidth={5} strokeLinecap="round" />

      {/* стрелка 1 — привлечённый транспорт: градиент фиолетовый → синий */}
      <path
        d="M 390 70 Q 390 82 376 82 L 215 82 Q 195 82 195 94 L 195 110"
        fill="none" stroke="url(#aemzArrowAttracted)" strokeWidth={width(hotLeft)} strokeLinecap="round"
        style={{ transition: 'stroke-width .25s ease-out' }}
      />

      {/* стрелка 2 — собственный транспорт: градиент фиолетовый → зелёный */}
      <path
        d="M 390 70 Q 390 82 404 82 L 566 82 Q 585 82 585 96"
        fill="none" stroke="url(#aemzArrowOwn)" strokeWidth={width(hotRight)} strokeLinecap="round"
        style={{ transition: 'stroke-width .25s ease-out' }}
      />

      {/* деление стрелки 2: планирование — зелёная; обратные рейсы — градиент зелёный → фиолетовый */}
      <path
        d="M 585 96 Q 585 105 571 105 L 506 105 Q 490 105 490 110"
        fill="none" stroke="#059669" strokeWidth={width(hotOwn)} strokeLinecap="round"
        style={{ transition: 'stroke-width .25s ease-out' }}
      />
      <path
        d="M 585 96 Q 585 105 599 105 L 666 105 Q 680 105 680 110"
        fill="none" stroke="url(#aemzArrowAti)" strokeWidth={width(hotAti)} strokeLinecap="round"
        style={{ transition: 'stroke-width .25s ease-out' }}
      />
      {/* узел деления стрелки собственного транспорта */}
      <circle cx={585} cy={96} r={4} fill="#059669" />

      {/* наконечники стрелок и станции у блоков */}
      {stops.map((s) => (
        <g key={s.id}>
          <path
            d={`M ${s.cx - 5} 110 L ${s.cx + 5} 110 L ${s.cx} 118 Z`} fill={s.color}
            style={{
              transformBox: 'fill-box',
              transformOrigin: 'center',
              transform: s.hot ? 'scale(1.18)' : 'scale(1)',
              transition: 'transform .25s ease-out',
            }}
          />
          <g style={{ filter: s.hot ? `drop-shadow(0 0 7px ${s.color}66)` : undefined, transition: 'filter .3s ease-out' }}>
            <circle
              cx={s.cx} cy={126} r={8} fill="#ffffff" stroke={s.color}
              strokeWidth={s.hot ? 4 : 3}
              style={{
                transformBox: 'fill-box',
                transformOrigin: 'center',
                transform: s.hot ? 'scale(1.12)' : 'scale(1)',
                transition: 'transform .25s ease-out, stroke-width .25s ease-out',
              }}
            />
            <circle cx={s.cx} cy={126} r={3} fill={s.color} />
          </g>
        </g>
      ))}

      {/* станция-источник «Заявка» */}
      <circle cx={390} cy={30} r={27} fill="#ffffff" stroke="#7c3aed" strokeWidth={3} />
      <g stroke="#7c3aed" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <rect x={381} y={19} width={18} height={13} rx={2} />
        <path d="M 383 21.5 L 390 26.5 L 397 21.5" />
      </g>
      <text x={390} y={41} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#7c3aed">Заявка</text>
    </svg>
  )
}

/** Ключевые кадры статуса 10 «Новый»: точка ГОРЯЩАЯ — ярче и плотнее
 *  свет, глаз логиста цепляется за неё сразу (директива «сделай ярче») */
const NEW_STATUS_CSS = `
@keyframes aemzNewGlow {
  0%, 100% { box-shadow: 0 0 0 0 rgba(139, 92, 246, .7), 0 0 10px 3px rgba(139, 92, 246, .75); }
  50% { box-shadow: 0 0 0 6px rgba(139, 92, 246, .14), 0 0 22px 8px rgba(167, 139, 250, .95); }
}
.aemz-new-dot { animation: aemzNewGlow 1.5s ease-in-out infinite; }
`

/** Шаблонный путь заявки привлечённого контура: 10 «Новый» заявка получает
 *  сразу — он ярко пульсирует; остальные серые — путь засветится
 *  по мере исполнения (тендер → договор → рейс → закрытие).
 *  ПОЛОСА РАСКРЫВАЕТСЯ ПРИ НАВЕДЕНИИ и сворачивается, когда курсор ушёл
 *  (директива: путь показываем по demand — в покое экран свободен).
 *  Клик по полосе «прикалывает» её открытой (для тача и долгого чтения).
 *  Собственный контур — тот же шаблон, но с его веткой пути: после 10 «Новый»
 *  подбор и назначение экипажа (30–33), а в исполнении — фазы обратного
 *  маршрута 81/82 (обратный груз с биржи, «Обратные рейсы ATI.SU»). */
const ATTRACTED_TEMPLATE_CODES = [10, 40, 41, 42, 50, 55, 60, 65, 70, 75, 80, 90, 95]
const OWN_TEMPLATE_CODES = [10, 30, 31, 32, 33, 50, 55, 60, 65, 70, 75, 80, 81, 82, 90, 95]

/** Вариант шаблона: цвета акцентов и набор кодов пути */
const TEMPLATE_VARIANTS = {
  attracted: {
    codes: ATTRACTED_TEMPLATE_CODES,
    ariaLabel: 'Шаблон статусов привлечённого транспорта',
    box: { open: 'border-blue-300 bg-blue-50/60', closed: 'border-blue-200/70 bg-blue-50/30' },
    head: 'text-blue-600/90',
    title: 'Путь заявки по платформе: 10 заявка получает сразу, дальше статусы засветятся по мере исполнения',
  },
  own: {
    codes: OWN_TEMPLATE_CODES,
    ariaLabel: 'Шаблон статусов собственного транспорта',
    box: { open: 'border-emerald-300 bg-emerald-50/60', closed: 'border-emerald-200/70 bg-emerald-50/30' },
    head: 'text-emerald-700/90',
    title: 'Путь заявки собственного парка: 10 заявка получает сразу, дальше статусы засветятся по мере исполнения',
  },
} as const

function StatusTemplatePanel({ variant = 'attracted', className }: { variant?: keyof typeof TEMPLATE_VARIANTS; className?: string }) {
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const open = hover || pinned
  const v = TEMPLATE_VARIANTS[variant]
  return (
    <div
      aria-label={v.ariaLabel}
      className={`rounded-xl border p-3 transition-colors ${open ? v.box.open : v.box.closed} ${className ?? ''}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      onClick={() => setPinned((v2) => !v2)}
      title={open
        ? v.title
        : 'Наведите — раскроется путь заявки по статусам платформы (клик — оставить открытым)'}
    >
      <div className={`flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider ${v.head}`}>
        <Route className="h-3 w-3 shrink-0" aria-hidden />
        Шаблон статусов
        {!open && (
          <span className="ml-auto font-normal normal-case tracking-normal text-slate-400">
            наведите — раскроется путь
          </span>
        )}
      </div>

      {/* свёрнутая полоса: ярко пульсирующая точка 10, градиентная линия
          пути и серый финал 95 — весь путь заявки одним взглядом */}
      <div className="mt-2 flex items-center gap-1.5">
        <span className="aemz-new-dot flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-violet-600 ring-2 ring-violet-300">
          <span className="h-[5px] w-[5px] rounded-full bg-white" aria-hidden />
        </span>
        <span className="shrink-0 font-mono text-[10px] font-bold leading-none text-violet-700">10</span>
        <span className="shrink-0 text-[10px] font-semibold leading-none text-violet-700">Новый</span>
        <span aria-hidden className="mx-1 h-[3px] flex-1 rounded-full bg-gradient-to-r from-violet-400/80 via-slate-300/70 to-slate-200" />
        <span className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px] border-slate-300 bg-white" aria-hidden />
        <span className="shrink-0 font-mono text-[10px] font-bold leading-none text-slate-400">95</span>
      </div>

      {open && (
        <ol className="relative mt-2.5 animate-in fade-in slide-in-from-top-1 duration-200">
          <span
            aria-hidden
            className="absolute bottom-2.5 left-2 top-2.5 w-[2px] rounded-full bg-gradient-to-b from-violet-400/80 via-slate-300/70 to-slate-200"
          />
          {v.codes.map((code) => {
            const meta = UNIFIED_STATUSES[code]
            const isNew = code === 10
            return (
              <li key={code} title={meta.tip} className="relative flex items-center gap-2.5 py-[3.5px]">
                {isNew ? (
                  <span className="aemz-new-dot relative z-[1] flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-violet-600 ring-2 ring-violet-300">
                    <span className="h-[5px] w-[5px] rounded-full bg-white" aria-hidden />
                  </span>
                ) : (
                  <span aria-hidden className="relative z-[1] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-[1.5px] border-slate-300 bg-white" />
                )}
                <span className={`w-6 shrink-0 font-mono text-[10px] font-bold leading-none ${isNew ? 'text-violet-700' : 'text-slate-400'}`}>
                  {code}
                </span>
                {isNew ? (
                  <span className="animate-pulse rounded-full border border-violet-200 bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-violet-700">
                    {meta.label}
                  </span>
                ) : (
                  <span className="text-[10.5px] font-medium leading-none text-slate-400">{meta.label}</span>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {!open && (
        <p className="mt-2 text-[10px] leading-snug text-slate-400">
          Полоса показывает путь заявки: сейчас создаётся 10 «Новый», дальше — по маршруту статусов
        </p>
      )}
    </div>
  )
}

/** Часть стрелки «Собственный транспорт»: планирование готовой продукции
 *  или обратные рейсы ATI.SU — отдельный кликабельный блок */
function OwnPartCard({ id, on, hot, onPick, setHovered }: {
  id: 'own' | 'atisu'
  on: boolean
  hot: boolean
  onPick: () => void
  setHovered: (h: WizardRoute | null) => void
}) {
  const r = ROUTES[id]
  const Icon = r.icon
  return (
    <button
      type="button"
      disabled={!on}
      onMouseEnter={() => setHovered(id)}
      onMouseLeave={() => setHovered(null)}
      onFocus={() => setHovered(id)}
      onBlur={() => setHovered(null)}
      onClick={() => on && onPick()}
      title={on ? `Создать: ${r.title}` : 'Нет доступа к этому контуру — обратитесь к администрации'}
      className={`group flex flex-col rounded-xl border bg-white p-3.5 text-left animate-in fade-in slide-in-from-bottom-2 fill-mode-both
        ${on
          ? `cursor-pointer hover:-translate-y-0.5 focus-visible:outline-none ${hot ? `${r.border} ring-2 ${r.ring} -translate-y-0.5` : 'border-slate-200'}`
          : 'cursor-not-allowed border-slate-200 opacity-50'}`}
      style={{ boxShadow: hot ? `0 10px 26px -10px ${r.color}66` : undefined, transition: 'all .2s ease-out, box-shadow .3s ease-out' }}
    >
      <div className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${r.soft} ${r.text}`}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <div className="text-[13px] font-semibold leading-snug text-slate-900">{r.title}</div>
      </div>
      <p className="mt-2 flex-1 text-xs leading-relaxed text-slate-600">{r.desc}</p>
      <span className="mt-3 inline-flex items-center gap-1.5 self-start rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
        <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />
        {r.chip}
      </span>
    </button>
  )
}

function ArrowScreen({ onPick, enabled }: {
  onPick: (r: WizardRoute) => void
  enabled: Record<WizardRoute, boolean>
}) {
  const [hovered, setHovered] = useState<WizardRoute | null>(null)
  const att = ROUTES.attracted
  const AttIcon = att.icon
  const hotAtt = enabled.attracted && hovered === 'attracted'
  const hotRight = (enabled.own && hovered === 'own') || (enabled.atisu && hovered === 'atisu')
  return (
    <div className="space-y-4">
      <style>{NEW_STATUS_CSS}</style>
      <div className="text-center">
        <h3 className="text-lg font-semibold text-slate-900">Куда отправляем заявку?</h3>
        <p className="mt-1 text-sm text-slate-500">Выберите контур — заявка сразу попадёт в нужный раздел платформы</p>
      </div>

      {/* десктоп: две стрелки — привлечённый транспорт слева, собственный справа
          (делится на планирование готовой продукции и обратные рейсы ATI.SU) */}
      <ArrowFlowSvg hovered={hovered} />

      {/* мобильная стрелка: развилка на два контура */}
      <div className="relative mx-auto w-fit py-1 lg:hidden" aria-hidden>
        <svg viewBox="0 0 120 92" className="h-24 w-32">
          <circle cx={60} cy={16} r={14} fill="#ffffff" stroke="#7c3aed" strokeWidth={2.5} />
          <g stroke="#7c3aed" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" fill="none">
            <rect x={55} y={11} width={10} height={7.5} rx={1.2} />
            <path d="M 56.2 12.6 L 60 15.3 L 63.8 12.6" />
          </g>
          <path d="M 60 30 V 42" fill="none" stroke="#7c3aed" strokeWidth={3.5} strokeLinecap="round" />
          <path d="M 60 42 Q 60 52 48 52 L 30 52 Q 22 52 22 60 L 22 64" fill="none" stroke="#2563eb" strokeWidth={3} strokeLinecap="round" />
          <path d="M 60 42 Q 60 52 72 52 L 90 52 Q 98 52 98 60 L 98 64" fill="none" stroke="#059669" strokeWidth={3} strokeLinecap="round" />
          <circle cx={22} cy={70} r={5.5} fill="#ffffff" stroke="#2563eb" strokeWidth={2.5} />
          <circle cx={22} cy={70} r={2} fill="#2563eb" />
          <circle cx={98} cy={70} r={5.5} fill="#ffffff" stroke="#059669" strokeWidth={2.5} />
          <circle cx={98} cy={70} r={2} fill="#059669" />
        </svg>
      </div>

      <div className="grid items-stretch gap-3 sm:grid-cols-2 lg:-mt-2">
        {/* стрелка 1 — привлечённый транспорт (шаблон статусов больше НЕ
            показывается на этом экране: рамка пути появляется на экране
            контура — сразу после клика по карточке) */}
        <div className="min-w-0">
          <button
            type="button"
            disabled={!enabled.attracted}
            onMouseEnter={() => setHovered('attracted')}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered('attracted')}
            onBlur={() => setHovered(null)}
            onClick={() => enabled.attracted && onPick('attracted')}
            title={enabled.attracted ? `Создать: ${att.title}` : 'Нет доступа к этому контуру — обратитесь к администрации'}
            className={`group relative flex h-full flex-col rounded-xl border bg-white p-4 text-left animate-in fade-in slide-in-from-bottom-2 fill-mode-both
              ${enabled.attracted
                ? `cursor-pointer hover:-translate-y-0.5 focus-visible:outline-none ${hotAtt ? `${att.border} ring-2 ${att.ring} -translate-y-0.5` : 'border-slate-200'}`
                : 'cursor-not-allowed border-slate-200 opacity-50'}`}
            style={{
              boxShadow: hotAtt ? `0 10px 26px -10px ${att.color}66` : undefined,
              transition: 'all .2s ease-out, box-shadow .3s ease-out',
            }}
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-10 w-10 items-center justify-center rounded-full ${att.soft} ${att.text} transition-transform duration-200 ${hotAtt ? 'scale-105' : ''}`}
              >
                <AttIcon className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">{att.title}</div>
                <div className={`text-[11px] font-medium ${att.text}`}>{att.short}</div>
              </div>
            </div>
            <p className="mt-2.5 flex-1 text-xs leading-relaxed text-slate-600">{att.desc}</p>
            <span className="mt-3 inline-flex items-center gap-1.5 self-start rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
              <ArrowRight className="h-3 w-3 text-slate-400" aria-hidden />
              {att.chip}
            </span>
          </button>
        </div>

        {/* стрелка 2 — собственный транспорт: делится на 2 части; карточки
            контуров ВЫРАВНЕНЫ по высоте — сетка ровная, без лишних рамок */}
        <div className="min-w-0">
          <div
            className={`flex h-full flex-col rounded-xl border bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.05)] animate-in fade-in slide-in-from-bottom-2 fill-mode-both
              ${hotRight ? 'border-emerald-300' : 'border-emerald-200/90'}`}
            style={{ animationDelay: '90ms', transition: 'border-color .2s ease-out' }}
          >
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 transition-transform duration-200 ${hotRight ? 'scale-105' : ''}`}>
                <Factory className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">Собственный транспорт</div>
                <div className="text-[11px] font-medium text-emerald-700">свой парк — от завода и обратно</div>
              </div>
            </div>
            <div className="relative mt-3 grid flex-1 gap-2.5 sm:grid-cols-2">
              {/* градиентный разделитель между частями: зелёный → фиолетовый */}
              <span aria-hidden className="pointer-events-none absolute inset-y-2 left-1/2 hidden w-[3px] -translate-x-1/2 rounded-full bg-gradient-to-b from-emerald-400 to-violet-500 sm:block" />
              <OwnPartCard id="own" on={enabled.own} hot={enabled.own && hovered === 'own'} onPick={() => onPick('own')} setHovered={setHovered} />
              <OwnPartCard id="atisu" on={enabled.atisu} hot={enabled.atisu && hovered === 'atisu'} onPick={() => onPick('atisu')} setHovered={setHovered} />
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-snug text-slate-400">
              <ArrowRight className="mt-px h-3 w-3 shrink-0 text-slate-300" aria-hidden />
              От завода — готовая продукция по плану, к базе — обратные грузы с биржи: парк не простаивает
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

// ————————————————————————————————————————————————
// Общие кирпичи экранов
// ————————————————————————————————————————————————

/** Акценты заголовков блоков: цветной квадратик с иконкой */
const SECTION_ACCENTS = {
  emerald: 'bg-emerald-100 text-emerald-600',
  sky: 'bg-sky-100 text-sky-600',
  violet: 'bg-violet-100 text-violet-600',
  amber: 'bg-amber-100 text-amber-600',
  slate: 'bg-slate-100 text-slate-500',
} as const

/** Заголовок логического блока: иконка в цветном квадратике + название */
function SectionTitle({ text, icon: Icon, accent = 'slate', note }: {
  text: string
  icon?: typeof Factory
  accent?: keyof typeof SECTION_ACCENTS
  note?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {Icon && (
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${SECTION_ACCENTS[accent]}`} aria-hidden>
          <Icon className="h-4 w-4" />
        </span>
      )}
      <h4 className="text-sm font-semibold text-slate-800">{text}</h4>
      {note && (
        <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium leading-tight text-slate-500 ring-1 ring-inset ring-slate-200/70">{note}</span>
      )}
    </div>
  )
}

/** Карточка логического блока формы: рамка, фон, мягкая тень */
function SectionCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.05)] sm:p-5">
      <div className="space-y-3.5">{children}</div>
    </section>
  )
}

/** Блок «Отправитель — завод АЭМЗ»: позиции завода (заказчик и точка погрузки)
 *  подставляются сами; на заднем фоне — фото производственной площадки завода
 *  (мягкий фокус, читается труба и цеха), в правом углу — чёткая мини-карточка */
function FactorySenderCard({ note, children }: { note?: string; children: React.ReactNode }) {
  return (
    <section aria-label="Отправитель — завод АЭМЗ" className="relative overflow-hidden rounded-2xl border border-emerald-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ backgroundImage: 'url(/aemz-plant-soft.jpg)', backgroundSize: 'cover', backgroundPosition: 'center 32%' }}
      />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-white via-white/85 to-white/25" />
      <div className="relative space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <SectionTitle text="Отправитель — завод АЭМЗ" icon={Factory} accent="emerald" note={note} />
          <figure className="hidden shrink-0 rounded-xl border border-emerald-100 bg-white/90 p-1 shadow-sm sm:block">
            <img src="/aemz-plant.jpg" alt="Завод АЭМЗ — производственная площадка в Абинске" className="h-[4.5rem] w-32 rounded-lg object-cover" />
            <figcaption className="pt-0.5 text-center text-[10px] font-semibold tracking-wide text-emerald-800/80">Завод АЭМЗ · Абинск</figcaption>
          </figure>
        </div>
        {/* поля — на матовой белой панели: подписи читаемы поверх фото */}
        <div className="rounded-xl bg-white/90 p-3 ring-1 ring-inset ring-white/70">
          {children}
        </div>
      </div>
    </section>
  )
}

/** Плашка предзаполнения при дублировании */
function PrefillBanner({ label, note }: { label?: string; note?: string }) {
  if (!label) return null
  return (
    <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
      <Copy className="mt-px h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden />
      <span>
        {label} — {note ?? 'поля заполнены, поправьте что нужно и сохраните'}
      </span>
    </div>
  )
}

/** Список водителей по планированию — СВОБОДНАЯ СЕТКА 2×2 (слева две карточки,
 *  справа две, дальше список продолжается прокруткой вниз), строка поиска
 *  сверху: ФИО, машина, госномер, точка освобождения. Карточка просторная:
 *  приоритет планирования, фото, машина, когда освободится, «Назначить». */
const pluralDrivers = (n: number): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return 'кандидатов'
  if (b > 1 && b < 5) return 'кандидата'
  if (b === 1) return 'кандидат'
  return 'кандидатов'
}

export function CandidatesList({ candidates, busyKey, onPick, note }: {
  candidates: DealCandidate[]
  busyKey: string | null
  onPick: (c: DealCandidate) => void
  note?: string
}) {
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()
  const visible = useMemo(() => {
    if (!query) return candidates
    const has = (s: string | null | undefined) => s != null && s.toLowerCase().includes(query)
    return candidates.filter((c) =>
      has(c.driverName) || has(c.vehicleLabel) || has(c.trailerPlate) || has(c.freesPoint))
  }, [candidates, query])

  if (candidates.length === 0) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-sm text-slate-500">
        <Truck className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        <span className="leading-relaxed">
          Подходящего состава нет: свободных водителей под вес груза не осталось, а рейсы в работе
          не успевают к окну погрузки. Создайте без назначения — состав подберут позже.
        </span>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {/* строка поиска по списку: имя, машина, госномер, точка освобождения */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск: ФИО, машина, госномер…"
            aria-label="Поиск кандидата: ФИО, машина, госномер, точка освобождения"
            className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-8 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-700"
              aria-label="Очистить поиск"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </label>
        <span className="whitespace-nowrap text-xs text-slate-400">
          {query
            ? `найдено ${visible.length} из ${candidates.length}`
            : `${candidates.length} ${pluralDrivers(candidates.length)} по планированию`}
        </span>
      </div>

      {note && <div className="text-[11px] leading-relaxed text-slate-400">{note}</div>}

      {/* сетка 2×2: слева две карточки, справа две — список продолжается
          вниз, дальше карточки появляются прокруткой этого блока */}
      <div className="max-h-[26rem] overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visible.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-sm text-slate-400">
              По запросу ничего не нашлось — проверьте написание или очистите поиск
            </div>
          ) : (
            visible.map((c, i) => (
              <DriverCandidateCard
                key={`${c.kind}-${c.driverId}`}
                c={c}
                n={i + 1}
                busy={busyKey !== null}
                mine={busyKey === `${c.kind}-${c.driverId}`}
                onPick={() => onPick(c)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  )
}

/** Одна карточка кандидата: свободная вертикальная раскладка — приоритет,
 *  фото, ФИО и машина сверху, когда освободится — плашкой, причины — чипами,
 *  «Назначить» — широкой кнопкой внизу */
function DriverCandidateCard({ c, n, busy, mine, onPick }: {
  c: DealCandidate
  n: number
  busy: boolean
  mine: boolean
  onPick: () => void
}) {
  return (
    <div
      className={`group flex h-full flex-col rounded-xl border bg-white p-4 shadow-sm transition-all hover:border-emerald-300 hover:shadow-md ${
        mine ? 'border-emerald-300 ring-2 ring-emerald-100' : 'border-slate-200'
      }`}
    >
      {/* шапка: приоритет планирования · фото · ФИО и машина */}
      <div className="flex items-start gap-3">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-bold text-white shadow-sm"
          title={n === 1 ? 'Первый по планированию — его нужно загрузить раньше всех' : `Приоритет по планированию: ${n}`}
          aria-label={`Кандидат ${n} по планированию`}
        >
          {n}
        </span>
        <DriverPhoto driverId={c.driverId} fullName={c.driverName} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold leading-tight text-slate-900">{c.driverName}</span>
            {c.kind === 'trip' ? (
              <span className="rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-semibold text-amber-700" title="Заказ добавится плечом к текущему рейсу этого состава — водитель повезёт его после выгрузки">
                плечом к рейсу
              </span>
            ) : (
              <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-semibold text-emerald-700" title="Создастся новый рейс с этим составом">
                новый рейс
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
            <Truck className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
            <span className="truncate" title={`${c.vehicleLabel}${c.trailerPlate ? ` + ${c.trailerPlate}` : ''}`}>
              {c.vehicleLabel}{c.trailerPlate ? <span className="text-slate-400"> + {c.trailerPlate}</span> : null}
            </span>
          </div>
        </div>
      </div>

      {/* когда готов к погрузке */}
      <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
        {c.kind === 'trip' ? (
          <>
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
              освободится {fmtWhen(c.freesAt, Date.now())}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-400" title={`${c.freesPoint ?? '—'} → погрузка груза${c.deadheadKm != null ? ` · ${c.deadheadKm} км порожняка` : ''}`}>
              {c.freesPoint ?? '—'} → погрузка груза{c.deadheadKm != null ? ` · ${c.deadheadKm} км порожняка` : ''}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />
              свободен сейчас
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {c.deadheadKm != null ? `с базы АЭМЗ · ${c.deadheadKm} км до погрузки` : 'выезд с базы АЭМЗ'}
            </div>
          </>
        )}
      </div>

      {/* почему этот кандидат: плюсы и предупреждения планирования */}
      {c.reasons.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1">
          {c.reasons.map((reason, j) => (
            <Pill key={j} className={reason.kind === 'plus' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}>
              {reason.kind === 'plus' ? '+' : '!'} {reason.text}
            </Pill>
          ))}
        </div>
      )}

      <Button
        size="sm"
        className="mt-3 h-9 w-full shrink-0 shadow-sm"
        disabled={busy}
        onClick={onPick}
        title={c.kind === 'composition' ? 'Создать заказ и назначить рейс — водитель получит уведомление в приложении' : 'Добавить заказ плечом к текущему рейсу этого состава'}
      >
        {mine ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden /> : <Truck className="mr-1 h-3.5 w-3.5" aria-hidden />}
        Назначить
      </Button>
    </div>
  )
}

function SuccessPanel({ title, text, wide, children }: { title: string; text: string; wide?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`${wide ? 'mx-auto max-w-4xl' : 'mx-auto max-w-xl'} space-y-4 py-6 text-center animate-in fade-in duration-300`}>
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 ring-4 ring-emerald-50/60">
        <CircleCheck className="h-7 w-7 text-emerald-600" aria-hidden />
      </div>
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="text-sm leading-relaxed text-slate-600">{text}</p>
      {children}
    </div>
  )
}

// ————————————————————————————————————————————————
// Экран «Привлечённый транспорт» — черновик привлечённого контура
// ————————————————————————————————————————————————

function AttractedScreen({ basePoint, prefill, onBack, onNavigate, onDone }: {
  basePoint: string | null
  prefill: IntakeWizardPrefill | null
  onBack: () => void
  onNavigate: TabProps['onNavigate']
  onDone: (hint: WizardDoneHint) => void
}) {
  const { toast } = useToast()
  const [cargoTypes, setCargoTypes] = useState<CargoTypeDTO[] | null>(null)
  const [customer, setCustomer] = useState(() => prefill?.customer ?? '')
  const [cargoTypeId, setCargoTypeId] = useState('')
  const [guessId, setGuessId] = useState<string | null>(null)
  const [tonnage, setTonnage] = useState(() => prefill?.tonnage ?? '20')
  const [truckType, setTruckType] = useState<string>(() => (prefill?.truckType && TRUCK_TYPES.includes(prefill.truckType as 'Тент' | 'Борт') ? prefill.truckType : 'Тент'))
  const [fromPoint, setFromPoint] = useState(() => prefill?.fromPoint || basePoint || '')
  const [toPoint, setToPoint] = useState(() => prefill?.toPoint ?? '')
  const [loadDate, setLoadDate] = useState(() => ruToIsoDate(prefill?.loadDate ?? ''))
  const [loadWindow, setLoadWindow] = useState(() => prefill?.loadWindow || '08:00–12:00')
  const [unloadDate, setUnloadDate] = useState(() => ruToIsoDate(prefill?.unloadDate ?? ''))
  const [unloadWindow, setUnloadWindow] = useState(() => prefill?.unloadWindow ?? '')
  const [consigneeName, setConsigneeName] = useState(() => prefill?.consigneeName ?? '')
  const [consigneeInn, setConsigneeInn] = useState(() => prefill?.consigneeInn ?? '')
  const [consigneeContact, setConsigneeContact] = useState(() => prefill?.consigneeContact ?? '')
  const [consigneePhone, setConsigneePhone] = useState(() => prefill?.consigneePhone ?? '')
  const [consigneeEmail, setConsigneeEmail] = useState(() => prefill?.consigneeEmail ?? '')
  const [rate, setRate] = useState(() => prefill?.rate ?? '')
  const [comment, setComment] = useState(() => prefill?.comment ?? '')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ number: string } | null>(null)

  // груз — только из справочника (единое имя по всем разделам); при дублировании
  // подставляем точное совпадение по имени или ближайший совет
  useEffect(() => {
    let cancelled = false
    void api.directory().then((d) => {
      if (cancelled) return
      const list = d.cargoTypes ?? []
      setCargoTypes(list)
      const name = (prefill?.cargo ?? '').trim().toLowerCase()
      if (name) {
        const exact = list.find((c) => c.name.toLowerCase() === name)
        const guess = exact ?? list.find((c) => c.name.toLowerCase().includes(name) || name.includes(c.name.toLowerCase()))
        if (exact) setCargoTypeId(exact.id)
        else if (guess) setGuessId(guess.id)
      }
    }).catch(() => { if (!cancelled) setCargoTypes([]) })
    return () => { cancelled = true }
  }, [prefill?.cargo])

  const effectiveCargoId = cargoTypeId || guessId || ''
  // ИНН адресата: если указан — 10 цифр (организация) или 12 (ИП) + контрольная сумма ФНС
  const innClean = consigneeInn.replace(/\s/g, '')
  const innLenOk = innClean === '' || /^\d{10}(\d{2})?$/.test(innClean)
  const innOk = innClean === '' || isValidInn(innClean)
  // телефон на выгрузке: фиксированная маска, обязательный параметр карточки компании
  const phoneNeeded = consigneeName.trim() !== ''
  const phoneOk = !phoneNeeded || isPhoneComplete(consigneePhone)
  const emailOk = consigneeEmail.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(consigneeEmail.trim())
  // выгрузка не раньше погрузки (сравнение ISO-дат — ГГГГ-ММ-ДД)
  const unloadOk = !unloadDate || !loadDate || unloadDate >= loadDate
  const valid = effectiveCargoId !== '' && fromPoint.trim() !== '' && toPoint.trim() !== '' && Number(tonnage) > 0 && innOk && phoneOk && emailOk && unloadOk

  async function submit() {
    setSaving(true)
    try {
      const d = await api.createIntakeRouted({
        route: 'attracted',
        customer: customer.trim() || '—',
        cargoTypeId: effectiveCargoId,
        tonnage: Number(String(tonnage).replace(',', '.')) || 20,
        truckType,
        fromPoint, toPoint,
        loadDate: loadDate ? isoToRuDate(loadDate) : '—',
        loadWindow: loadWindow.trim() || '08:00–12:00',
        unloadDate: unloadDate ? isoToRuDate(unloadDate) : '—',
        unloadWindow: unloadWindow.trim(),
        consigneeName: consigneeName.trim(),
        consigneeInn: innClean,
        consigneeContact: consigneeContact.trim(),
        consigneePhone: consigneePhone.trim(),
        consigneeEmail: consigneeEmail.trim(),
        rate: rate.trim() ? Number(String(rate).replace(',', '.')) : undefined,
        comment: comment.trim(),
      })
      setDone({ number: d.request?.number ?? d.intake.number })
    } catch (e) {
      toast({ title: 'Не удалось сохранить черновик', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  if (done) {
    return (
      <SuccessPanel
        title={`Черновик №${done.number} сохранён`}
        text="Заявка в «Черновиках заявок» раздела привлечённого транспорта. Опубликуйте её на площадку — пойдут торги перевозчиков."
      >
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={() => onNavigate('drafts')}>
            Открыть «Черновики заявок»<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
          <Button size="sm" variant="outline" onClick={() => onDone({ text: `Черновик №${done.number} ждёт публикации в «Черновиках заявок»`, go: 'drafts' })}>
            Готово
          </Button>
        </div>
      </SuccessPanel>
    )
  }

  const req = <span className="text-red-500" aria-hidden>*</span>
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PrefillBanner label={prefill?.sourceLabel} />

      {/* рамка «шаблон статусов» появляется ЗДЕСЬ — после клика по карточке
          «Привлечённый»: путь заявки этого контура (торги 40–42 → исполнение);
          в покое — свёрнутая полоса, наведение раскрывает */}
      <StatusTemplatePanel variant="attracted" />

      {/* ——— ОТПРАВИТЕЛЬ: завод АЭМЗ — заказчик и точка погрузки, на фоне —
          фото производственной площадки завода ——— */}
      <FactorySenderCard note="точка погрузки подставлена">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-customer">Заказчик</Label>
            <PartySelect
              id="iw-att-customer"
              value={customer}
              onChange={setCustomer}
              onPick={() => { /* название уже в поле — заказчику реквизиты не нужны */ }}
              placeholder="Абинский ЭМЗ — или ИНН, подставим название"
              ariaLabel="Заказчик перевозки"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Точка А — погрузка {req}</Label>
            <PointSelect id="iw-att-from" value={fromPoint} onChange={setFromPoint} placeholder="Абинск" ariaLabel="Точка погрузки" />
          </div>
        </div>
      </FactorySenderCard>

      <SectionCard label="Груз и маршрут">
        <SectionTitle icon={Route} accent="sky" text="Груз и маршрут" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Груз — из справочника {req}</Label>
            <SearchSelect
              value={effectiveCargoId}
              options={(cargoTypes ?? []).map((c) => ({ value: c.id, label: c.name, sub: c.category }))}
              onChange={setCargoTypeId}
              placeholder={cargoTypes ? 'Выберите груз' : 'Загружаем справочник…'}
              ariaLabel="Груз"
              disabled={!cargoTypes}
            />
            {prefill?.cargo && !cargoTypeId && (
              <p className="text-[11px] text-amber-700">
                Груз «{prefill.cargo}» в справочнике не найден точно{guessId ? ' — предложен ближайший, проверьте' : ' — выберите подходящий или добавьте в «Справочниках»'}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Точка Б — выгрузка {req}</Label>
            <PointSelect id="iw-att-to" value={toPoint} onChange={setToPoint} placeholder="Краснодар" ariaLabel="Точка выгрузки" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-date">Дата погрузки</Label>
            <Input id="iw-att-date" type="date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-udate" className="flex items-center gap-1.5">
              Дата выгрузки
              <InfoTip label="Когда груз должен быть в точке Б">Необязательно, но перевозчику важно знать срок: без даты карточка покажет «по согласованию».</InfoTip>
            </Label>
            <Input id="iw-att-udate" type="date" value={unloadDate} onChange={(e) => setUnloadDate(e.target.value)} />
            {!unloadOk && <p className="text-[11px] text-red-600">Дата выгрузки раньше даты погрузки</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-window">Окно погрузки</Label>
            <Input id="iw-att-window" value={loadWindow} onChange={(e) => setLoadWindow(e.target.value)} placeholder="08:00–12:00" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-uwindow">Окно выгрузки</Label>
            <Input id="iw-att-uwindow" value={unloadWindow} onChange={(e) => setUnloadWindow(e.target.value)} placeholder="09:00–18:00" />
          </div>
        </div>
      </SectionCard>
      <SectionCard label="Транспорт и ставка">
        <SectionTitle icon={SlidersHorizontal} accent="amber" text="Транспорт и ставка" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-tonnage">Тоннаж, т {req}</Label>
            <Input id="iw-att-tonnage" type="number" min={1} max={200} value={tonnage} onChange={(e) => setTonnage(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-truck">Тип ТС {req}</Label>
            <Select value={truckType} onValueChange={setTruckType}>
              <SelectTrigger id="iw-att-truck" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-rate" className="flex items-center gap-1.5">
              Ставка, ₽/т
              <InfoTip label="Стартовая ставка торгов">Можно не указывать — зададите при публикации черновика. Ставка отдела сбыта = максимум, перевозчики будут её снижать.</InfoTip>
            </Label>
            <Input id="iw-att-rate" type="number" min={1} step={100} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="не задана" />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="iw-att-comment">Комментарий для перевозчиков</Label>
          <Textarea id="iw-att-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Особенности погрузки, контакты на месте…" />
        </div>
      </SectionCard>

      <SectionCard label="Грузополучатель (адресат)">
        <SectionTitle icon={Building2} accent="violet" text="Грузополучатель (адресат)" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-cons" className="flex items-center gap-1.5">
              Адресат — кто примет груз
              <InfoTip label="Кто и что это">Организация или ФИО человека на выгрузке. Попадёт в карточку заявки — перевозчик увидит, кому сдаёт груз. Название или ИНН можно начать вводить — реквизиты организации подставим из справочника DaData.</InfoTip>
            </Label>
            <PartySelect
              id="iw-att-cons"
              value={consigneeName}
              onChange={setConsigneeName}
              onPick={(p) => setConsigneeInn(p.inn)}
              placeholder="ООО «СтройМеталл», Иванов И. И. — или ИНН"
              ariaLabel="Грузополучатель: организация или ФИО"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-inn" className="flex items-center gap-1.5">
              ИНН адресата
              <InfoTip label="Зачем ИНН">Для документов на выгрузке: 10 цифр — организация, 12 — ИП.</InfoTip>
            </Label>
            <Input id="iw-att-inn" value={consigneeInn} onChange={(e) => setConsigneeInn(e.target.value)} inputMode="numeric" placeholder="2311000007" />
            {!innLenOk && <p className="text-[11px] text-red-600">ИНН — 10 цифр для организации или 12 для ИП</p>}
            {innLenOk && !innOk && <p className="text-[11px] text-red-600">Контрольная сумма ИНН не сходится — проверьте цифры</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-contact">Контактное лицо на выгрузке</Label>
            <Input id="iw-att-contact" value={consigneeContact} onChange={(e) => setConsigneeContact(e.target.value)} placeholder="Кто встретит машину, должность" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-phone" className="flex items-center gap-1.5">
              Телефон на выгрузке
              <span className="text-red-500" aria-hidden>*</span>
              <InfoTip label="Обязательный телефон">Маска заполняется по мере набора: +7 (код) 000-00-00 — полный номер 11 цифр. Карточка компании сохраняется в «Память контактов».</InfoTip>
            </Label>
            <PhoneInput
              id="iw-att-phone"
              value={consigneePhone}
              onChange={setConsigneePhone}
              ariaLabel="Телефон на выгрузке"
              invalid={phoneNeeded && !phoneOk}
            />
            {phoneNeeded && !phoneOk && <p className="text-[11px] text-red-600">Введите номер полностью — маска сама подставит цифры</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-att-email">E-mail на выгрузке</Label>
            <Input id="iw-att-email" value={consigneeEmail} onChange={(e) => setConsigneeEmail(e.target.value)} inputMode="email" placeholder="sklad@company.ru" />
            {!emailOk && <p className="text-[11px] text-red-600">Проверьте адрес — кажется, есть опечатка</p>}
          </div>
        </div>
      </SectionCard>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={onBack}>Назад к выбору</Button>
        <Button onClick={() => void submit()} disabled={!valid || saving}>
          {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
          {saving ? 'Сохраняем…' : 'Сохранить в черновики'}
        </Button>
      </div>
    </div>
  )
}

// ————————————————————————————————————————————————
// Экран «ATI.SU · возврат машины» — сделка + выбор водителя по планированию
// ————————————————————————————————————————————————

function AtiSuScreen({ state, nowTick, onBack, onNavigate, onDone }: {
  state: StateResponse | null
  nowTick: number
  onBack: () => void
  onNavigate: TabProps['onNavigate']
  onDone: (hint: WizardDoneHint) => void
}) {
  const { toast } = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cargo, setCargo] = useState('')
  const [weightT, setWeightT] = useState('')
  const [rate, setRate] = useState('')
  const [loadDate, setLoadDate] = useState('')
  const [carrierFirm, setCarrierFirm] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [deal, setDeal] = useState<AtiDealDto | null>(null)
  const [driversOpen, setDriversOpen] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [planned, setPlanned] = useState<{ driverName: string; notified: boolean } | null>(null)

  const valid = from.trim() !== '' && to.trim() !== '' && cargo.trim() !== '' && carrierFirm.trim() !== ''

  const dealLike = useMemo(() => {
    if (deal) {
      return pseudoDeal({ from: deal.from, to: deal.to, cargo: deal.cargo, weightT: null, rate: deal.rate, loadDate: deal.loadDateFrom })
    }
    if (!valid) return null
    return pseudoDeal({
      from, to, cargo,
      weightT: weightT ? Number(String(weightT).replace(',', '.')) : null,
      rate: rate ? Number(String(rate).replace(',', '.')) : null,
      loadDate: loadDate ? isoToRuDate(loadDate) : null,
    })
  }, [deal, valid, from, to, cargo, weightT, rate, loadDate])

  const candidates = useMemo(
    () => (dealLike && state ? planningSorted(dealCandidates(dealLike, state, nowTick, state.basePoint ?? undefined)) : []),
    [dealLike, state, nowTick],
  )

  async function createDeal() {
    setSaving(true)
    try {
      const d = await api.createIntakeRouted({
        route: 'atisu',
        from, to, cargo,
        weightT: weightT ? Number(String(weightT).replace(',', '.')) : 0,
        rate: rate.trim() ? Number(String(rate).replace(',', '.')) : undefined,
        loadDate: loadDate ? isoToRuDate(loadDate) : '',
        carrierFirm, contactName, contactPhone, contactEmail, comment,
      })
      setDeal(d.deal ?? null)
      setDriversOpen(true)
      toast({ title: 'Обратный груз создан', description: `${from} → ${to} · ${cargo}: точка на карте и карточка в разделе ATI.SU` })
    } catch (e) {
      toast({ title: 'Не удалось создать заявку ATI.SU', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function plan(c: DealCandidate) {
    if (!deal) return
    setBusyKey(`${c.kind}-${c.driverId}`)
    try {
      const res = await authFetch('/api/atisu/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'plan',
          dealId: deal.id,
          mode: c.kind === 'composition' ? 'new' : 'append',
          driverId: c.driverId,
          vehicleId: c.vehicleId,
          tripId: c.tripId ?? undefined,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setPlanned({ driverName: c.driverName, notified: Boolean(json?.driverNotified) })
    } catch (e) {
      toast({ title: 'Не удалось назначить водителя', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusyKey(null)
    }
  }

  // ——— создана: карточка сделки + сразу выбор водителя (список по планированию) ———
  if (deal) {
    return (
      <SuccessPanel
        wide
        title="Обратный груз на карте ATI.SU"
        text={`Заявка «${deal.from} → ${deal.to} · ${deal.cargo}» создана: точка появилась на карте и карточка — в разделе ATI.SU. Осталось выбрать водителя — машина вернётся с грузом, а не порожняком.`}
      >
        {planned ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              Груз назначен: <span className="font-semibold text-slate-900">{planned.driverName}</span>.
              {planned.notified ? ' Водитель получил уведомление в приложении.' : ' Водитель увидит рейс в приложении.'}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="outline" onClick={() => onNavigate('own-backhaul')}>
                Открыть обратные рейсы ATI.SU<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
              </Button>
              <Button size="sm" onClick={() => onDone({ text: `Обратный груз ${deal.from} → ${deal.to} назначен ${planned.driverName} — видно в разделе «Обратные рейсы ATI.SU»`, go: 'own-backhaul' })}>
                Готово
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-left">
            <button
              type="button"
              onClick={() => setDriversOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50/60 px-4 py-3 text-left transition-colors hover:border-violet-300"
              aria-expanded={driversOpen}
            >
              <span className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-100 text-violet-700">
                  <Truck className="h-4 w-4" aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-slate-900">Выбрать водителя</span>
                  <span className="block text-xs text-slate-500">список по планированию — первыми те, кого нужно раньше загрузить</span>
                </span>
              </span>
              <ArrowRight className={`h-4 w-4 shrink-0 text-violet-500 transition-transform ${driversOpen ? 'rotate-90' : ''}`} aria-hidden />
            </button>
            {driversOpen && (
              <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-200">
                {state === null ? (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Загружаем план парка…
                  </div>
                ) : (
                  <CandidatesList
                    candidates={candidates}
                    busyKey={busyKey}
                    onPick={(c) => void plan(c)}
                    note="Порядок по планированию: первыми — те, кого нужно раньше загрузить. Машина освобождается раньше — она раньше встанет под погрузку обратного груза."
                  />
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => onDone({ text: `Обратный груз ${deal.from} → ${deal.to} создан: карточка и точка на карте — в разделе «Обратные рейсы ATI.SU». Водителя можно назначить позже`, go: 'own-backhaul' })}>
                Назначить позже
              </Button>
            </div>
          </div>
        )}
      </SuccessPanel>
    )
  }

  const req = <span className="text-red-500" aria-hidden>*</span>
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {/* рамка «шаблон статусов» появляется ЗДЕСЬ — после клика по подветке
          «Обратные рейсы ATI.SU» карточки «Собственный»: путь заказа с
          фазами обратки (81/82); в покое — свёрнутая полоса */}
      <StatusTemplatePanel variant="own" />

      <div className="flex items-center gap-1.5 rounded-lg border border-violet-100 bg-violet-50/50 px-3 py-2 text-xs text-violet-900">
        <Undo2 className="h-4 w-4 shrink-0 text-violet-500" aria-hidden />
        Обратный груз — машина не идёт домой пустой
        <InfoTip label="Зачем вводить обратный груз">
          <span className="block">Машина выгрузилась вдали от завода и должна вернуться? Введите согласованный обратный груз с биржи.</span>
          <span className="block">Он появится точкой на карте и карточкой в разделе ATI.SU, а водителя можно выбрать сразу — список отсортирован по планированию.</span>
        </InfoTip>
      </div>
      <SectionCard label="Груз с биржи">
        <SectionTitle icon={PackageSearch} accent="violet" text="Груз с биржи" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Откуда заберём {req}</Label>
            <PointSelect id="iw-ati-from" value={from} onChange={setFrom} placeholder="город выгрузки машины" ariaLabel="Точка погрузки обратного груза" />
          </div>
          <div className="space-y-1.5">
            <Label>Куда повезём {req}</Label>
            <PointSelect id="iw-ati-to" value={to} onChange={setTo} placeholder="город выгрузки обратного груза" ariaLabel="Точка выгрузки обратного груза" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-cargo">Груз {req}</Label>
            <Input id="iw-ati-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Металл, тара, оборудование…" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-weight">Вес, т</Label>
            <Input id="iw-ati-weight" value={weightT} onChange={(e) => setWeightT(e.target.value)} inputMode="decimal" placeholder="20" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-date">Дата погрузки</Label>
            <Input id="iw-ati-date" type="date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-rate">Ставка за рейс, ₽</Label>
            <Input id="iw-ati-rate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="не задана" />
          </div>
        </div>
      </SectionCard>
      <SectionCard label="Грузовладелец">
        <SectionTitle icon={Building2} accent="sky" text="Грузовладелец" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-firm">Фирма на бирже {req}</Label>
            <PartySelect
              id="iw-ati-firm"
              value={carrierFirm}
              onChange={setCarrierFirm}
              onPick={() => { /* название фирмы уже в поле — этого достаточно для сделки */ }}
              placeholder="ООО «Полимер Юг» — или ИНН"
              ariaLabel="Фирма грузовладельца на бирже"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-contact">Контакт</Label>
            <Input id="iw-ati-contact" value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Имя" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-phone">Телефон</Label>
            <PhoneInput
              id="iw-ati-phone"
              value={contactPhone}
              onChange={setContactPhone}
              ariaLabel="Телефон контакта грузовладельца"
              placeholder="+7 (900) 000-00-00"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-ati-email">Почта</Label>
            <Input
              id="iw-ati-email"
              type="email"
              inputMode="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="name@company.ru"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="iw-ati-comment">Комментарий (условия договорённости)</Label>
          <Textarea id="iw-ati-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Оплата, документы, нюансы погрузки…" />
        </div>
      </SectionCard>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={onBack}>Назад к выбору</Button>
        <Button onClick={() => void createDeal()} disabled={!valid || saving}>
          {saving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
          {saving ? 'Создаём…' : 'Создать на карте ATI.SU'}
        </Button>
      </div>
    </div>
  )
}

// ————————————————————————————————————————————————
// Экран «Собственный транспорт» — заказ от завода (коммерческий или хозяйственный)
// ————————————————————————————————————————————————

function OwnScreen({ basePoint, state, stateDenied, nowTick, prefill, onBack, onNavigate, onDone }: {
  basePoint: string | null
  state: StateResponse | null
  stateDenied: boolean
  nowTick: number
  prefill: IntakeWizardPrefill | null
  onBack: () => void
  onNavigate: TabProps['onNavigate']
  onDone: (hint: WizardDoneHint) => void
}) {
  const { toast } = useToast()
  // заказчик рейса собственного парка — сам завод АЭМЗ: подставляем заранее, логист поправит при необходимости
  const [customer, setCustomer] = useState(() => prefill?.customer ?? 'Абинский ЭМЗ')
  const [cargo, setCargo] = useState(() => prefill?.cargo ?? '')
  const [tonnage, setTonnage] = useState(() => prefill?.tonnage ?? '20')
  const [fromPoint, setFromPoint] = useState(() => prefill?.fromPoint || basePoint || '')
  const [toPoint, setToPoint] = useState(() => prefill?.toPoint ?? '')
  const [loadDate, setLoadDate] = useState(() => ruToIsoDate(prefill?.loadDate ?? ''))
  const [loadWindow, setLoadWindow] = useState(() => prefill?.loadWindow || '08:00–12:00')
  const [purpose, setPurpose] = useState<'commercial' | 'internal'>(() => (prefill?.purpose === 'internal' ? 'internal' : 'commercial'))
  const [rate, setRate] = useState(() => prefill?.rate ?? '')
  const [comment, setComment] = useState(() => prefill?.comment ?? '')
  // ——— ТН-поля (синхронизированы с карточкой заказа): тип ТС, выгрузка,
  // грузополучатель, объём — чтобы логист набирал руками как можно меньше ———
  const [truckType, setTruckType] = useState<string>(() => (prefill?.truckType && TRUCK_TYPES.includes(prefill.truckType as 'Тент' | 'Борт') ? prefill.truckType : 'Тент'))
  const [unloadDate, setUnloadDate] = useState(() => ruToIsoDate(prefill?.unloadDate ?? ''))
  const [unloadWindow, setUnloadWindow] = useState(() => prefill?.unloadWindow ?? '')
  const [volume, setVolume] = useState(() => prefill?.volumeM3 ?? '')
  const [consigneeName, setConsigneeName] = useState(() => prefill?.consigneeName ?? '')
  const [consigneeInn, setConsigneeInn] = useState(() => prefill?.consigneeInn ?? '')
  const [consigneeContact, setConsigneeContact] = useState(() => prefill?.consigneeContact ?? '')
  const [consigneePhone, setConsigneePhone] = useState(() => prefill?.consigneePhone ?? '')
  const [consigneeEmail, setConsigneeEmail] = useState(() => prefill?.consigneeEmail ?? '')
  const [saving, setSaving] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [done, setDone] = useState<{ number: string; assigned: string | null } | null>(null)

  // ИНН грузополучателя: 10 цифр (организация) или 12 (ИП) + контрольная сумма ФНС
  const innClean = consigneeInn.replace(/\s/g, '')
  const innOk = innClean === '' || (isValidInn(innClean) && /^\d{10}(\d{2})?$/.test(innClean))
  // телефон на выгрузке обязателен, если указан грузополучатель
  const phoneNeeded = consigneeName.trim() !== ''
  const phoneOk = !phoneNeeded || isPhoneComplete(consigneePhone)
  const emailOk = consigneeEmail.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(consigneeEmail.trim())
  // выгрузка не раньше погрузки (ISO-даты сравниваются лексикографически)
  const unloadOk = !unloadDate || !loadDate || unloadDate >= loadDate

  const valid = customer.trim() !== '' && cargo.trim() !== '' && fromPoint.trim() !== '' && toPoint.trim() !== ''
    && (purpose === 'internal' || Number(String(rate).replace(',', '.')) > 0)
    && innOk && phoneOk && emailOk && unloadOk

  const dealLike = useMemo(
    () => (valid ? pseudoDeal({
      from: fromPoint, to: toPoint, cargo,
      weightT: tonnage ? Number(String(tonnage).replace(',', '.')) : null,
      rate: rate ? Number(String(rate).replace(',', '.')) : null,
      loadDate: loadDate ? isoToRuDate(loadDate) : null,
    }) : null),
    [valid, fromPoint, toPoint, cargo, tonnage, rate, loadDate],
  )
  const candidates = useMemo(
    () => (dealLike && state ? planningSorted(dealCandidates(dealLike, state, nowTick, state.basePoint ?? undefined)) : []),
    [dealLike, state, nowTick],
  )

  async function submit(crew?: DealCandidate) {
    setSaving(true)
    if (crew) setBusyKey(`${crew.kind}-${crew.driverId}`)
    try {
      const d = await api.createIntakeRouted({
        route: 'own',
        customer, cargo,
        tonnage: Number(String(tonnage).replace(',', '.')) || 0,
        truckType,
        fromPoint, toPoint,
        loadDate: loadDate ? isoToRuDate(loadDate) : '',
        loadWindow: loadWindow.trim() || '08:00–12:00',
        unloadDate: unloadDate ? isoToRuDate(unloadDate) : '',
        unloadWindow: unloadWindow.trim(),
        purpose,
        rate: purpose === 'commercial' ? Number(String(rate).replace(',', '.')) : undefined,
        volumeM3: volume.trim() ? Number(String(volume).replace(',', '.')) : undefined,
        consigneeName: consigneeName.trim(),
        consigneeInn: innClean,
        consigneeContact: consigneeContact.trim(),
        consigneePhone: consigneePhone.trim(),
        consigneeEmail: consigneeEmail.trim(),
        comment: comment.trim(),
        ...(crew ? { driverId: crew.driverId, vehicleId: crew.vehicleId, tripId: crew.tripId ?? undefined } : {}),
      })
      setDone({ number: d.order?.number ?? d.intake.number, assigned: crew?.driverName ?? null })
    } catch (e) {
      toast({ title: 'Не удалось создать заказ', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSaving(false)
      setBusyKey(null)
    }
  }

  if (done) {
    return (
      <SuccessPanel
        title={`Заказ №${done.number} создан`}
        text={done.assigned
          ? `Заказ назначен: ${done.assigned}. Водитель получил уведомление в приложении — рейс виден в «Доставке готовой продукции» и «Исполнении рейсов».`
          : 'Заказ попал в раздел «Планирование» (статус 30 «Подбор экипажа») — назначьте водителя, тягач и прицеп, и он перейдёт в «Доставку готовой продукции».'}
      >
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={() => onNavigate(done.assigned ? 'own-requests' : 'own-plan')}>
            {done.assigned ? 'Открыть «Доставку готовой продукции»' : 'Открыть «Планирование»'}<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
          <Button size="sm" variant="outline" onClick={() => onDone({ text: done.assigned ? `Заказ №${done.number} назначен ${done.assigned} — рейс в работе` : `Заказ №${done.number} в «Планировании» — ждёт водителя, тягач и прицеп`, go: done.assigned ? 'own-requests' : 'own-plan' })}>
            Готово
          </Button>
        </div>
      </SuccessPanel>
    )
  }

  const req = <span className="text-red-500" aria-hidden>*</span>
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PrefillBanner
        label={prefill?.sourceLabel}
        note="заказчик, груз, адреса, грузополучатель и ставка перенесены — останется выбрать водителя и состав"
      />

      {/* рамка «шаблон статусов» появляется ЗДЕСЬ — после клика по карточке
          «Собственный» (подветка «Планирование — готовая продукция»): путь
          заказа этого контура; в покое — свёрнутая полоса */}
      <StatusTemplatePanel variant="own" />

      {/* ——— ОТПРАВИТЕЛЬ: завод АЭМЗ — заказчик и точка погрузки подставляются
          сами, на фоне блока — фото производственной площадки завода ——— */}
      <FactorySenderCard note="подставлено заранее">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-customer">Заказчик {req}</Label>
            <PartySelect
              id="iw-own-customer"
              value={customer}
              onChange={setCustomer}
              onPick={() => { /* название уже в поле — заказу собственного парка реквизиты не нужны */ }}
              placeholder="Абинский ЭМЗ — или ИНН, подставим название"
              ariaLabel="Заказчик перевозки от завода"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Погрузка — завод {req}</Label>
            <PointSelect id="iw-own-from" value={fromPoint} onChange={setFromPoint} placeholder="завод АЭМЗ" ariaLabel="Точка погрузки" />
          </div>
        </div>
      </FactorySenderCard>

      <SectionCard label="Груз и маршрут">
        <SectionTitle icon={Route} accent="sky" text="Груз и маршрут" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-cargo">Груз {req}</Label>
            <Input id="iw-own-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Металлоконструкции" />
          </div>
          <div className="space-y-1.5">
            <Label>Выгрузка {req}</Label>
            <PointSelect id="iw-own-to" value={toPoint} onChange={setToPoint} placeholder="город или адрес" ariaLabel="Точка выгрузки" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-date">Дата погрузки</Label>
            <Input id="iw-own-date" type="date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-udate" className="flex items-center gap-1.5">
              Дата выгрузки
              <InfoTip label="Когда груз должен быть у получателя">Необязательно, но водителю и логисту важно знать срок.</InfoTip>
            </Label>
            <Input id="iw-own-udate" type="date" value={unloadDate} onChange={(e) => setUnloadDate(e.target.value)} />
            {!unloadOk && <p className="text-[11px] text-red-600">Дата выгрузки раньше даты погрузки</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-window">Окно погрузки</Label>
            <Input id="iw-own-window" value={loadWindow} onChange={(e) => setLoadWindow(e.target.value)} placeholder="08:00–12:00" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-uwindow">Окно выгрузки</Label>
            <Input id="iw-own-uwindow" value={unloadWindow} onChange={(e) => setUnloadWindow(e.target.value)} placeholder="09:00–18:00" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-tonnage">Тоннаж, т</Label>
            <Input id="iw-own-tonnage" type="number" min={0} max={200} value={tonnage} onChange={(e) => setTonnage(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-volume">Объём, м³</Label>
            <Input id="iw-own-volume" type="number" min={0} step={0.1} value={volume} onChange={(e) => setVolume(e.target.value)} placeholder="по необходимости" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-truck">Тип ТС</Label>
            <Select value={truckType} onValueChange={setTruckType}>
              <SelectTrigger id="iw-own-truck" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </SectionCard>

      {/* ГРУЗОПОЛУЧАТЕЛЬ — как в ветке наёмного транспорта: карточка заказа
          покажет полную информацию о том, кто и как примет груз */}
      <SectionCard label="Грузополучатель (адресат)">
        <SectionTitle icon={Building2} accent="violet" text="Грузополучатель (адресат)" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-cons" className="flex items-center gap-1.5">
              Адресат — кто примет груз
              <InfoTip label="Кто и что это">Организация или ФИО человека на выгрузке. Попадёт в карточку заказа — водитель увидит, кому сдаёт груз. Начните вводить название или ИНН — реквизиты подставим из справочника.</InfoTip>
            </Label>
            <PartySelect
              id="iw-own-cons"
              value={consigneeName}
              onChange={setConsigneeName}
              onPick={(p) => setConsigneeInn(p.inn)}
              placeholder="ООО «СтройМеталл», Иванов И. И. — или ИНН"
              ariaLabel="Грузополучатель: организация или ФИО"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-inn">ИНН адресата</Label>
            <Input id="iw-own-inn" value={consigneeInn} onChange={(e) => setConsigneeInn(e.target.value)} inputMode="numeric" placeholder="2311000007" />
            {!innOk && <p className="text-[11px] text-red-600">ИНН — 10 цифр для организации или 12 для ИП, контрольная сумма не сходится</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-contact">Контактное лицо на выгрузке</Label>
            <Input id="iw-own-contact" value={consigneeContact} onChange={(e) => setConsigneeContact(e.target.value)} placeholder="Кто встретит машину, должность" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-phone" className="flex items-center gap-1.5">
              Телефон на выгрузке
              <InfoTip label="Обязательный телефон">Маска заполняется по мере набора: +7 (код) 000-00-00 — полный номер 11 цифр.</InfoTip>
            </Label>
            <PhoneInput
              id="iw-own-phone"
              value={consigneePhone}
              onChange={setConsigneePhone}
              ariaLabel="Телефон на выгрузке"
              invalid={phoneNeeded && !phoneOk}
            />
            {phoneNeeded && !phoneOk && <p className="text-[11px] text-red-600">Введите номер полностью — маска сама подставит цифры</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="iw-own-email">E-mail на выгрузке</Label>
            <Input id="iw-own-email" value={consigneeEmail} onChange={(e) => setConsigneeEmail(e.target.value)} inputMode="email" placeholder="sklad@company.ru" />
            {!emailOk && <p className="text-[11px] text-red-600">Проверьте адрес — кажется, есть опечатка</p>}
          </div>
        </div>
      </SectionCard>

      <SectionCard label="Назначение перевозки">
        <SectionTitle icon={Banknote} accent="amber" text="Назначение перевозки и комментарий" />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Тип перевозки">
          <button
            type="button"
            onClick={() => setPurpose('commercial')}
            aria-pressed={purpose === 'commercial'}
            className={`rounded-xl border px-4 py-3 text-left transition-all ${purpose === 'commercial' ? 'border-emerald-300 bg-emerald-50/70 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-slate-300'}`}
          >
            <div className="text-sm font-semibold text-slate-900">Коммерческий рейс</div>
            <div className="mt-0.5 text-xs leading-relaxed text-slate-500">Зарабатываем на перевозке — укажите ставку</div>
          </button>
          <button
            type="button"
            onClick={() => setPurpose('internal')}
            aria-pressed={purpose === 'internal'}
            title="Возим для своих площадок и нужд завода — заработка с рейса не будет, и это нормально: заказ просто помечается как внутренний"
            className={`rounded-xl border px-4 py-3 text-left transition-all ${purpose === 'internal' ? 'border-amber-300 bg-amber-50/70 ring-2 ring-amber-100' : 'border-slate-200 hover:border-slate-300'}`}
          >
            <div className="text-sm font-semibold text-slate-900">Хозяйственная перевозка</div>
            <div className="mt-0.5 text-xs leading-relaxed text-slate-500">Груз для предприятия, без выручки — ставка не нужна</div>
          </button>
        </div>
        {purpose === 'commercial' && (
          <div className="space-y-1.5 animate-in fade-in duration-200">
            <Label htmlFor="iw-own-rate">Ставка, ₽/т {req}</Label>
            <Input id="iw-own-rate" type="number" min={1} step={100} value={rate} onChange={(e) => setRate(e.target.value)} placeholder="8400" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="iw-own-comment" className="flex items-center gap-1.5">
            Комментарий водителю
            <InfoTip label="Что увидит водитель">Текст попадёт в карточку заказа и в приложение водителя вместе с назначением рейса: заезд на склад, пропуск, порядок погрузки…</InfoTip>
          </Label>
          <Textarea id="iw-own-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Заезд с заднего двора, пропуск оформлен на госномер…" />
        </div>
      </SectionCard>

      <SectionCard label="Состав к окну погрузки">
        <SectionTitle icon={Truck} accent="slate" text="Состав к окну погрузки" />
        {stateDenied ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Данные парка недоступны: нет доступа к разделам собственного транспорта.
            Заказ можно создать без назначения — состав подберут в «Заказах».
          </div>
        ) : state === null ? (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Загружаем план парка…
          </div>
        ) : (
          <CandidatesList candidates={candidates} busyKey={busyKey} onPick={(c) => void submit(c)} />
        )}
      </SectionCard>

      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={onBack}>Назад к выбору</Button>
        <Button variant="secondary" onClick={() => void submit()} disabled={!valid || saving}>
          {saving && busyKey === null && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
          Создать без назначения
        </Button>
        <Button onClick={() => void submit(candidates[0])} disabled={!valid || saving || candidates.length === 0} title={candidates.length > 0 ? `Назначить ${candidates[0].driverName} — первый по планированию` : 'Подходящего состава нет'}>
          {saving && busyKey !== null && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
          Создать и назначить
        </Button>
      </div>
    </div>
  )
}

// ————————————————————————————————————————————————
// Диалог мастера: рамка + шаги
// ————————————————————————————————————————————————

const STEP_META: Record<'arrow' | WizardRoute, { title: string; desc: string; icon: typeof Truck; iconClass: string }> = {
  arrow: {
    title: 'Добавить заявку',
    desc: '',
    icon: Inbox, iconClass: 'text-violet-600',
  },
  attracted: {
    title: 'Привлечённый транспорт',
    desc: 'Заявка сохранится черновиком в разделе привлечённого транспорта — публикация на площадку запустит торги',
    icon: Truck, iconClass: 'text-blue-600',
  },
  atisu: {
    title: 'Обратные рейсы ATI.SU',
    desc: 'Собственный транспорт: обратный груз с биржи — точка на карте, карточка в разделе и сразу выбор водителя',
    icon: Undo2, iconClass: 'text-violet-600',
  },
  own: {
    title: 'Планирование — Готовая продукция',
    desc: 'Собственный транспорт: авто уходит с завода — коммерческий рейс или хозяйственная перевозка, без выручки',
    icon: CalendarDays, iconClass: 'text-emerald-600',
  },
}

export function IntakeCreateWizard({ open, onOpenChange, basePoint, state, stateDenied, nowTick, prefill, onNavigate, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  basePoint: string | null
  state: StateResponse | null
  stateDenied: boolean
  nowTick: number
  /** предзаполнение при дублировании (черновик / активная / архив) */
  prefill: IntakeWizardPrefill | null
  onNavigate: TabProps['onNavigate']
  onDone: (hint: WizardDoneHint) => void
}) {
  const can = useCan()
  const enabled: Record<WizardRoute, boolean> = {
    attracted: can('draft:create'),
    atisu: can('section:ownAtisu') || can('own:atisu'),
    own: can('own:process'),
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        {/* содержимое монтируется при открытии: шаги и формы сбрасываются сами */}
        {open && (
          <WizardBody
            basePoint={basePoint}
            state={state}
            stateDenied={stateDenied}
            nowTick={nowTick}
            prefill={prefill}
            enabled={enabled}
            onNavigate={(t, opts) => { onOpenChange(false); onNavigate(t, opts) }}
            onClose={(hint) => { onOpenChange(false); onDone(hint) }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function WizardBody({ basePoint, state, stateDenied, nowTick, prefill, enabled, onNavigate, onClose }: {
  basePoint: string | null
  state: StateResponse | null
  stateDenied: boolean
  nowTick: number
  prefill: IntakeWizardPrefill | null
  enabled: Record<WizardRoute, boolean>
  onNavigate: TabProps['onNavigate']
  onClose: (hint: WizardDoneHint) => void
}) {
  // при дублировании мастер открывается СРАЗУ на экране нужного контура с
  // заполненными полями (заявки площадки — привлечённый, перевозки своего
  // парка — собственный: всё подставлено, менять нужно только водителя);
  // из «АЭМЗ потока» и по сделкам биржи (openAt: 'arrow') — с экрана выбора
  // контура: контура ещё нет, логист выбирает его при создании
  const [step, setStep] = useState<'arrow' | WizardRoute>(() => {
    if (!prefill) return 'arrow'
    if (prefill.openAt === 'own') return 'own'
    if (prefill.openAt === 'arrow') return 'arrow'
    return 'attracted' // предзаполнение заявки площадки — сразу её контур
  })
  const meta = STEP_META[step]
  const back = () => setStep('arrow')
  const StepIcon = meta.icon

  return (
    <>
      <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
        <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-bold">
          {step !== 'arrow' && (
            <button
              type="button"
              onClick={back}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              aria-label="Назад к выбору контура"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
          )}
          <span className="flex items-center gap-2">
            <StepIcon className={`h-4 w-4 ${meta.iconClass}`} aria-hidden />
            {meta.title}
          </span>
        </DialogTitle>
        {meta.desc && <DialogDescription>{meta.desc}</DialogDescription>}
      </DialogHeader>

      <div className="flex-1 overflow-y-auto p-5">
        <div key={step} className="animate-in fade-in slide-in-from-right-2 fill-mode-both duration-300">
          {step === 'arrow' && <ArrowScreen onPick={(r) => setStep(r)} enabled={enabled} />}
          {step === 'attracted' && (
            <AttractedScreen basePoint={basePoint} prefill={prefill} onBack={back} onNavigate={onNavigate} onDone={onClose} />
          )}
          {step === 'atisu' && (
            <AtiSuScreen state={state} nowTick={nowTick} onBack={back} onNavigate={onNavigate} onDone={onClose} />
          )}
          {step === 'own' && (
            <OwnScreen
              basePoint={basePoint} state={state} stateDenied={stateDenied} nowTick={nowTick}
              prefill={prefill} onBack={back} onNavigate={onNavigate} onDone={onClose}
            />
          )}
        </div>
      </div>
    </>
  )
}
