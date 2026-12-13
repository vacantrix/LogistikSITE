'use client'

/**
 * «Статусы заказов» — единая лента ВСЕХ заказов платформы ПО ДАТАМ (Task).
 *
 * 1) ЛЕНТА ПО ДАТАМ: все заказы — очереди «АЭМЗ потока», собственного парка,
 *    площадки заявок и биржи ATI.SU — одной хронологией по дате погрузки; дни —
 *    широкими полосами на всю ширину (иконка в цветном квадрате, дата и счётчик
 *    заказов; на широких экранах полоса дня прилипает под шапку платформы):
 *    «Сегодня · пт 05.12» — синяя, «Завтра» — изумрудная, будущие — нейтральные,
 *    прошедшие — красная с ЗНАЧКОМ ВНИМАНИЯ: только ⚠ и дата, без слова.
 *
 * 2) РОМБОВАЯ СХЕМА у каждой карточки: от «Заявки» линии РАСХОДЯТСЯ двумя
 *    диагоналями (верхняя стрелка ↑ — собственный транспорт: Новый заказ →
 *    Состав назначен → Водитель подтвердил → В рейсе → Рейс выполнен → Поиск
 *    заявки обратного маршрута → Обратная заявка выполнена; нижняя ↓ —
 *    привлечённый: Торги → Перевозчик выбран → Документы → Подтверждено →
 *    Рейс) и сходятся ромбом в общий финал — Выполнено → Архив. Схему можно
 *    свернуть в один компактный статус-чип с точкой текущего узла.
 *
 * 3) ПЛИТКИ-СЛОИ контуров (очередь / свой / площадка / ATI.SU / всего) — значками
 *    и числами; клик по плитке ВЫКЛЮЧАЕТ слой ленты (погашенная плитка — слой
 *    скрыт) и возвращает его снова, «Всего» — включает все слои разом.
 *
 * 4) ЖИВОЕ ОБНОВЛЕНИЕ: без кнопки и индикаторов — события платформы догружают
 *    ленту мгновенно, плюс страховочный опрос каждые 15 секунд.
 *
 * 5) БЫСТРЫЕ ДЕЙСТВИЯ НА КАРТОЧКЕ: рабочий комментарий (пузырь, хранится по
 *    заказу в браузере), копирование номера, переход в рабочий раздел заказа.
 *
 * 6) ГРУЗ — СТРУКТУРНО: имя груза и габариты раздельно («труба профильная» +
 *    чип «80×80×5»), тоннаж — свой чип, ставки торгов — свой чип.
 *
 * 7) ФИЛЬТРЫ ПО СТАТУСАМ (чипы со счётчиками) и БЫСТРЫЙ ПОИСК — по номеру
 *    заявки, клиенту, грузу, городам и комментариям.
 *
 * Данные: /api/intake (очередь потока), /api/requests (площадка), /kontur/api/atisu/deals (биржа),
 * /api/state (контур собственного парка). Раздел только читает: рабочие
 * действия остаются в профильных разделах (сделки биржи — в «ATI.SU»).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, Archive, ArrowUpRight, Calendar, CalendarClock, CalendarDays, ChevronDown, ChevronRight,
  Clock, Copy, Gavel, Inbox, Layers, Megaphone, MessageSquareQuote, NotebookPen, Package, Search, Truck, X,
  type LucideIcon,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { UnifiedTrack } from '@/components/platform/unified-track'
import {
  UNIFIED_ATTRACTED, UNIFIED_OWN,
  unifiedPositionOfIntake,
  unifiedPositionOfOwnOrder,
  unifiedPositionOfRequest,
  type UnifiedPosition,
} from '@/lib/unified-status'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { orderDisplayStatus, tripLinksByOrder, type OrderTrip } from '@/lib/kontur/order-display'
import type { IntakeDTO, RequestDTO } from '@/lib/types'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import { useCan } from '@/components/platform/perms'

// ——— строка ленты: один заказ любого контура ———
interface Row {
  key: string
  contour: 'queue' | 'own' | 'attracted' | 'atisu'
  /** позиция на схеме-развилке (у сделок ATI.SU ромба нет — стадия чипом) */
  position?: UnifiedPosition
  /** сделка ATI.SU: стадия согласования на бирже (контур atisu) */
  ati?: { stage: 'preliminary' | 'full' | 'planned'; driverName: string | null }
  /** ставка по сделке ATI.SU (₽) */
  rate?: number | null
  /** ключ фильтра статуса */
  filter: FilterKey
  /** дата погрузки (или создания, если погрузка не указана) */
  dateMs: number
  /** окно погрузки, если известно */
  window: string
  number: string
  /** шапка карточки: клиент — для очереди и своего парка, победитель/автор — для площадки */
  head: string
  headTitle: string
  route: string
  /** имя груза без габаритов («труба профильная») */
  cargo: string
  /** габариты/диаметры отдельными чипами («80×80×5», «⌀530×8», «12 м») */
  specs: string[]
  /** тоннаж чипом («12 т») */
  tonnage: string
  /** число ставок на торгах (только площадка) */
  bids: number | null
  /** комментарий из заявки/заказа (показываем на карточке) */
  srcComment: string
  haystack: string
}

type FilterKey =
  | 'queue' | 'draft' | 'market' | 'selected' | 'docs' | 'quarantine'
  | 'own_new' | 'own_crew' | 'in_trip' | 'own_trip_done' | 'own_backhaul_search' | 'own_backhaul_done' | 'done'
  | 'ati_pre' | 'ati_live' | 'ati_plan'

const FILTER_META: Record<FilterKey, { label: string; dot: string }> = {
  queue: { label: 'Очередь', dot: 'bg-violet-500' },
  draft: { label: 'Черновик', dot: 'bg-slate-400' },
  market: { label: 'Торги', dot: 'bg-sky-500' },
  selected: { label: 'Выбран', dot: 'bg-violet-500' },
  docs: { label: 'Документы', dot: 'bg-amber-500' },
  quarantine: { label: 'Карантин', dot: 'bg-orange-500' },
  own_new: { label: 'Новый заказ', dot: 'bg-sky-500' },
  own_crew: { label: 'Состав', dot: 'bg-blue-600' },
  in_trip: { label: 'В рейсе', dot: 'bg-emerald-500' },
  own_trip_done: { label: 'Рейс выполнен', dot: 'bg-teal-500' },
  own_backhaul_search: { label: 'Поиск заявки обратного маршрута', dot: 'bg-violet-500' },
  own_backhaul_done: { label: 'Обратная заявка выполнена', dot: 'bg-violet-600' },
  done: { label: 'Выполнено', dot: 'bg-teal-600' },
  ati_pre: { label: 'Предварительное', dot: 'bg-amber-500' },
  ati_live: { label: 'В силе', dot: 'bg-emerald-500' },
  ati_plan: { label: 'Назначен', dot: 'bg-blue-600' },
}

/** пузырь контура заказа: сплошная цветная пилюля с иконкой */
const CONTOUR_META: Record<Row['contour'], { label: string; icon: LucideIcon; bubble: string; title: string }> = {
  queue: {
    label: 'поток', icon: Inbox, bubble: 'bg-violet-100 text-violet-700',
    title: 'Очередь «АЭМЗ потока» — ждёт распределения в контур',
  },
  own: {
    label: 'собственный', icon: Truck, bubble: 'bg-emerald-100 text-emerald-700',
    title: 'Собственный транспорт — парк АЭМЗ',
  },
  attracted: {
    label: 'привлечённый', icon: Megaphone, bubble: 'bg-sky-100 text-sky-700',
    title: 'Привлечённый транспорт — площадка заявок',
  },
  atisu: {
    label: 'ATI.SU', icon: Gavel, bubble: 'bg-slate-100 text-slate-700',
    title: 'Заказ с биржи ATI.SU — грузовладелец принял встречное предложение; водитель из парка назначается в разделе «ATI.SU»',
  },
}

/** тона плиток-счётчиков контуров */
const TILE_TONE: Record<string, { chip: string; active: string }> = {
  violet: { chip: 'bg-violet-100 text-violet-600', active: 'border-violet-300 bg-violet-50/70 ring-1 ring-violet-200' },
  emerald: { chip: 'bg-emerald-100 text-emerald-600', active: 'border-emerald-300 bg-emerald-50/70 ring-1 ring-emerald-200' },
  sky: { chip: 'bg-sky-100 text-sky-600', active: 'border-sky-300 bg-sky-50/70 ring-1 ring-sky-200' },
  slate: { chip: 'bg-slate-100 text-slate-500', active: 'border-slate-300 bg-slate-50/70 ring-1 ring-slate-200' },
}

type DayTone = 'overdue' | 'today' | 'tomorrow' | 'future'

/** полоса дня ленты — на всю ширину: иконка в цветном квадрате, дата, счётчик;
 *  прошедший день — красный ЗНАЧОК ВНИМАНИЯ и дата, без слова «Просрочено» */
const DAY_TONE: Record<DayTone, { band: string; chip: string; Icon: LucideIcon }> = {
  overdue: {
    band: 'border-red-200 bg-red-50 text-red-700',
    chip: 'bg-red-100 text-red-600',
    Icon: AlertTriangle,
  },
  today: {
    band: 'border-blue-200 bg-blue-50 text-blue-700',
    chip: 'bg-blue-100 text-blue-600',
    Icon: CalendarDays,
  },
  tomorrow: {
    band: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    chip: 'bg-emerald-100 text-emerald-600',
    Icon: CalendarClock,
  },
  future: {
    band: 'border-slate-200 bg-slate-100 text-slate-600',
    chip: 'bg-slate-200 text-slate-500',
    Icon: Calendar,
  },
}

/** дата из «dd.mm.yyyy» или ISO; null — не разобрана */
function dateMsOf(raw: string | null | undefined): number | null {
  if (!raw) return null
  const s = raw.trim()
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime()
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** календарный день (локальная полночь) */
const dayKeyOf = (ms: number): number => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** подпись дня ленты: «Сегодня · пт 05.12»; прошедший день — без слова,
 * только дата (внимание несёт значок в полосе дня) */
function dayLabel(dayKey: number, todayKey: number): { text: string; tone: DayTone } {
  const d = new Date(dayKey)
  const dm = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' })
  if (dayKey < todayKey) return { text: `${wd} ${dm}`, tone: 'overdue' }
  if (dayKey === todayKey) return { text: `Сегодня · ${wd} ${dm}`, tone: 'today' }
  if (dayKey === todayKey + 86_400_000) return { text: `Завтра · ${wd} ${dm}`, tone: 'tomorrow' }
  return { text: `${wd} ${dm}`, tone: 'future' }
}

/**
 * Груз — структурно: «труба профильная 80×80×5» → имя «труба профильная» +
 * чип «80×80×5». Вытаскиваем габариты (×/х/x/*), диаметры (⌀530) и явные
 * размеры в мм/м; остальное — именем груза.
 */
function parseCargo(raw: string | null | undefined): { name: string; specs: string[] } {
  const src = (raw ?? '').toString().trim()
  if (!src) return { name: '', specs: [] }
  const specs: string[] = []
  const SPEC_RE = new RegExp(
    '(\\d+(?:[.,]\\d+)?\\s*[×хxX*]\\s*\\d+(?:[.,]\\d+)?(?:\\s*[×хxX*]\\s*\\d+(?:[.,]\\d+)?)?)' // 80×80×5, 219х8
    + '|([⌀Øø]\\s*\\d+(?:[.,]\\d+)?(?:\\s*[×хxX*]\\s*\\d+(?:[.,]\\d+)?)?)'                      // ⌀530, ⌀530х8
    + '|(\\d+(?:[.,]\\d+)?\\s*(?:мм|мп|м)(?![а-яёa-z]))',                                          // 6000 мм, 12 м
    'g',
  )
  const name = src.replace(SPEC_RE, (m) => {
    const chip = m.replace(/\s+/g, '').replace(/,/g, '.').replace(/[хxX*]/g, '×')
    if (chip) specs.push(chip)
    return ' '
  })
  const clean = name.replace(/[()[\]{}]/g, ' ').replace(/\s{2,}/g, ' ').trim()
    .replace(/^[·,;:\-—\s]+/, '').replace(/[·,;:\-—\s]+$/, '')
  if (!clean && specs.length > 0) return { name: specs.shift() as string, specs: [] }
  return { name: clean, specs: specs.slice(0, 4) }
}

/** 1 ставка / 2 ставки / 5 ставок */
const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

const norm = (s: string | null | undefined): string => (s ?? '').toString().toLowerCase().trim()

// ——— рабочий комментарий по заказу: живёт в браузере пользователя ———
const NOTES_KEY = 'aemz-order-notes-v1'
type Note = { text: string; at: number }
type NotesMap = Record<string, Note>

function loadNotes(): NotesMap {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(NOTES_KEY)
    return raw ? (JSON.parse(raw) as NotesMap) : {}
  } catch {
    return {}
  }
}

function persistNotes(map: NotesMap) {
  try {
    window.localStorage.setItem(NOTES_KEY, JSON.stringify(map))
  } catch { /* приватный режим: заметка живёт до перезагрузки */ }
}

const fmtNoteTime = (at: number): string =>
  new Date(at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** компактный статус для свёрнутой карточки: точка текущего узла ромба + подпись */
function CompactStatus({ r }: { r: Row }) {
  const p = r.position
  if (!p) return null
  let label: string
  let dot: string
  if (p.stuck === 'QUARANTINE') {
    label = 'Карантин'; dot = 'bg-orange-500'
  } else if (p.stuck === 'DRAFT') {
    label = 'Черновик — не опубликована'; dot = 'bg-slate-400'
  } else if (p.rail === 'pending') {
    label = 'Очередь «АЭМЗ потока» — ждёт распределения'; dot = 'animate-pulse bg-violet-500'
  } else if (p.endStage === 1) {
    label = 'Архив'; dot = 'bg-slate-500'
  } else if (p.endStage === 0) {
    label = 'Выполнено'; dot = 'bg-teal-600'
  } else {
    const nodes = p.rail === 'own' ? UNIFIED_OWN : UNIFIED_ATTRACTED
    const n = nodes[Math.max(p.railStage, 0)]
    label = n.label
    dot = n.dot
  }
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
      title="Текущий узел ромбовой схемы (разверните — увидите весь ромб)"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  )
}

/** стадия сделки ATI.SU вместо ромба: точка стадии + подпись («предварительное /
 *  в силе — ждёт водителя / назначен состав»); рабочие действия — в «ATI.SU» */
function AtiStageChip({ r }: { r: Row }) {
  const a = r.ati
  if (!a) return null
  const meta = a.stage === 'planned'
    ? { dot: 'bg-blue-600', text: `Назначен состав — ${a.driverName ?? 'водитель'}` }
    : a.stage === 'full'
      ? { dot: 'bg-emerald-500', text: 'В силе — ждёт назначения водителя' }
      : { dot: 'bg-amber-500', text: 'Предварительное — документы не обменяны' }
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
      title="Стадия сделки на бирже ATI.SU — рабочие действия в разделе «ATI.SU»"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
      {meta.text}
    </span>
  )
}

/** квадратная иконочная кнопка быстрого действия на карточке */
function IconBtn({ icon: Icon, title, onClick, active = false, dot = false }: {
  icon: LucideIcon; title: string; onClick: () => void; active?: boolean; dot?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className={`relative grid h-7 w-7 place-items-center rounded-md transition-colors ${
        active ? 'bg-violet-100 text-violet-600' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {dot && <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-violet-500" aria-hidden />}
    </button>
  )
}

export default function OrderStatusesTab({ onNavigate, liveTick }: TabProps) {
  const can = useCan()
  const { toast } = useToast()
  const hasOwn = (['section:ownRequests', 'section:ownPlanning', 'section:ownRegistry'] as const)
    .some((k) => can(k))
  /** слой ATI.SU доступен (те же права, что пускают к /api/atisu/deals на сервере) */
  const hasAti = (['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy'] as const)
    .some((k) => can(k))

  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  const [ownState, setOwnState] = useState<StateResponse | null>(null)
  /** сделки биржи ATI.SU (null — права/канал недоступны, слоя нет) */
  const [atiDeals, setAtiDeals] = useState<AtiDealDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** активные фильтры статусов (пусто — показываем всё) */
  const [active, setActive] = useState<Set<FilterKey>>(() => new Set())
  /** включённые СЛОИ ленты (контуры); погашенный слой прячет его карточки */
  const [layers, setLayers] = useState<Set<Row['contour']>>(() => new Set(['queue', 'own', 'attracted', 'atisu']))
  /** быстрый поиск: номер, клиент, груз, города, комментарий */
  const [q, setQ] = useState('')
  const [todayKey] = useState(() => dayKeyOf(Date.now()))
  /** свёрнутые карточки (ромб → компактный статус) */
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  /** рабочие комментарии по заказам (пузыри на карточках) */
  const [notes, setNotes] = useState<NotesMap>({})
  const [noteEditKey, setNoteEditKey] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')

  useEffect(() => { setNotes(loadNotes()) }, [])

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setError(null)
    try {
      const d = await api.listIntake()
      setIntake(d.intake)
      const r = await api.listRequests({ includeDeleted: false })
      setRequests(r.requests)
      if (hasOwn) {
        const res = await authFetch('/api/state')
        if (res.ok) setOwnState(await res.json() as StateResponse)
      }
      if (hasAti) {
        // слой ATI.SU: отказ канала/прав тихо гасит слой (плитка не показывается)
        try {
          const res = await authFetch('/api/atisu/deals')
          const json = res.ok ? await res.json() as { deals?: AtiDealDto[] } : null
          setAtiDeals(json?.deals ?? [])
        } catch {
          setAtiDeals([])
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [hasOwn, hasAti])

  useEffect(() => { void load() }, [load])
  useLiveTab(() => { void load({ silent: true }) }, liveTick, 15_000)

  // ——— строки ленты: все контуры одним списком ———
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []

    // очередь «АЭМЗ потока»
    for (const r of intake ?? []) {
      if (r.status !== 'pending') continue
      const dateMs = dateMsOf(r.loadDate) ?? new Date(r.createdAt).getTime()
      const cargo = parseCargo(r.cargo)
      out.push({
        key: `i-${r.id}`,
        contour: 'queue',
        position: unifiedPositionOfIntake(r.status),
        filter: 'queue',
        dateMs,
        window: norm(r.loadWindow),
        number: r.number,
        head: r.customer,
        headTitle: r.customer,
        route: `${r.fromPoint} → ${r.toPoint}`,
        cargo: cargo.name,
        specs: cargo.specs,
        tonnage: r.tonnage ? `${r.tonnage} т` : '',
        bids: null,
        srcComment: (r.comment ?? '').trim(),
        haystack: norm([r.number, r.customer, r.cargo, r.fromPoint, r.toPoint, r.comment, r.source, r.truckType].join(' ')),
      })
    }

    // привлечённый контур — площадка заявок
    for (const r of requests ?? []) {
      if (r.status === 'DELETED') continue
      const pos = unifiedPositionOfRequest(r.status)
      const filter: FilterKey =
        r.status === 'DRAFT' ? 'draft'
        : r.status === 'PUBLISHED' ? 'market'
        : r.status === 'AWARDED' ? 'selected'
        : r.status === 'QUARANTINE' ? 'quarantine'
        : r.status === 'DOCS_REVIEW' || r.status === 'AT_LOGIST' ? 'docs'
        : r.status === 'CONFIRMED' ? 'in_trip'
        : r.status === 'CLOSED' ? 'done'
        : 'market'
      const dateMs = dateMsOf(r.loadDate) ?? new Date(r.createdAt).getTime()
      const cargo = parseCargo(r.cargo)
      out.push({
        key: `r-${r.id}`,
        contour: 'attracted',
        position: pos,
        filter,
        dateMs,
        window: norm(r.loadWindow),
        number: r.number,
        head: r.winnerName || r.createdBy || '',
        headTitle: r.winnerName ? 'Перевозчик — победитель торгов' : (r.createdBy ? 'Логист, ведущий заявку' : ''),
        route: `${r.fromPoint} → ${r.toPoint}`,
        cargo: cargo.name,
        specs: cargo.specs,
        tonnage: r.tonnage ? `${r.tonnage} т` : '',
        bids: r.bidsCount || null,
        srcComment: (r.comment ?? '').trim(),
        haystack: norm([r.number, r.cargo, r.fromPoint, r.toPoint, r.comment, r.createdBy, r.winnerName, r.mode].join(' ')),
      })
    }

    // собственный контур — парк АЭМЗ
    if (ownState && hasOwn) {
      const links = tripLinksByOrder(ownState.trips)
      for (const o of ownState.orders) {
        const link: OrderTrip | undefined = links.get(o.id)
        const display = orderDisplayStatus(o, link)
        const pos = unifiedPositionOfOwnOrder(display, link?.trip.ackStatus)
        const filter: FilterKey =
          display === 'new' ? 'own_new'
          : display === 'planned' ? 'own_crew'
          : display === 'in_trip' ? 'in_trip'
          : display === 'trip_done' ? 'own_trip_done'
          : display === 'backhaul_search' ? 'own_backhaul_search'
          : display === 'backhaul_done' ? 'own_backhaul_done'
          : 'done'
        const dateMs = dateMsOf(o.loadDatePlan) ?? dateMsOf(o.createdAt) ?? Date.now()
        const cargo = parseCargo(o.product)
        out.push({
          key: `o-${o.id}`,
          contour: 'own',
          position: pos,
          filter,
          dateMs,
          window: '',
          number: o.number,
          head: o.customer,
          headTitle: o.customer,
          route: `${o.loadPoint} → ${o.unloadPoint}`,
          cargo: cargo.name,
          specs: cargo.specs,
          tonnage: '',
          bids: null,
          srcComment: (o.extra ?? '').trim(),
          haystack: norm([o.number, o.customer, o.product, o.loadPoint, o.unloadPoint, o.source, o.extra].join(' ')),
        })
      }
    }

    // биржа ATI.SU — согласованные заказы грузовладельцев (действующие сделки)
    if (atiDeals) {
      const legByDeal = new Map<string, { driverName: string | null }>()
      if (ownState) {
        for (const t of ownState.trips) {
          for (const l of t.legs) {
            if (l.dealId && l.status !== 'cancelled' && !legByDeal.has(l.dealId)) {
              legByDeal.set(l.dealId, { driverName: t.driver?.fullName ?? null })
            }
          }
        }
      }
      for (const d of atiDeals) {
        if (d.status !== 'active') continue // отмена — история, в ленте её нет
        const planned = legByDeal.get(d.id) ?? null
        const filter: FilterKey = planned ? 'ati_plan' : d.stage === 'full' ? 'ati_live' : 'ati_pre'
        const dateMs = dateMsOf(d.loadDateFrom) ?? dateMsOf(d.agreedAt) ?? new Date(d.createdAt).getTime()
        const cargo = parseCargo(d.cargo)
        out.push({
          key: `a-${d.id}`,
          contour: 'atisu',
          ati: planned
            ? { stage: 'planned', driverName: planned.driverName }
            : { stage: d.stage, driverName: null },
          filter,
          dateMs,
          window: '',
          number: d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8),
          head: d.carrierFirm,
          headTitle: 'Грузовладелец по сделке ATI.SU',
          route: `${d.from} → ${d.to}`,
          cargo: cargo.name,
          specs: cargo.specs,
          tonnage: d.weightT != null ? `${d.weightT} т` : '',
          rate: d.rate,
          bids: null,
          srcComment: (d.comment ?? '').trim(),
          haystack: norm([
            d.atiId != null ? `ATI ${d.atiId}` : d.loadId, d.from, d.to, d.cargo, d.carrierFirm,
            d.contactName, d.ownerName, d.comment, d.fromRegion, d.toRegion,
          ].join(' ')),
        })
      }
    }

    return out.sort((a, b) => a.dateMs - b.dateMs)
  }, [intake, requests, ownState, hasOwn, atiDeals])

  // ——— счётчики фильтров: показываем только существующие статусы ———
  const counts = useMemo(() => {
    const m = new Map<FilterKey, number>()
    for (const r of rows) m.set(r.filter, (m.get(r.filter) ?? 0) + 1)
    return m
  }, [rows])

  // ——— применённые фильтры + слои + поиск ———
  const shown = useMemo(() => {
    const query = norm(q)
    return rows.filter((r) => {
      if (!layers.has(r.contour)) return false
      if (active.size > 0 && !active.has(r.filter)) return false
      if (query && !r.haystack.includes(query)) return false
      return true
    })
  }, [rows, active, q, layers])

  // ——— группировка по датам: каждый день — полоса с датой и счётчиком ———
  const groups = useMemo(() => {
    const gs: { key: string; dayKey: number; tone: DayTone; text: string; rows: Row[] }[] = []
    for (const r of shown) {
      const dk = dayKeyOf(r.dateMs)
      const last = gs[gs.length - 1]
      if (last && last.dayKey === dk) {
        last.rows.push(r)
      } else {
        const { text, tone } = dayLabel(dk, todayKey)
        gs.push({ key: `d-${dk}`, dayKey: dk, tone, text, rows: [r] })
      }
    }
    return gs
  }, [shown, todayKey])

  const total = rows.length
  const byContour = useMemo(() => ({
    queue: rows.filter((r) => r.contour === 'queue').length,
    own: rows.filter((r) => r.contour === 'own').length,
    attracted: rows.filter((r) => r.contour === 'attracted').length,
    atisu: rows.filter((r) => r.contour === 'atisu').length,
  }), [rows])

  /** слои, существующие у пользователя (ATI.SU — только с правом биржи) */
  const allContours: Row['contour'][] = hasAti
    ? ['queue', 'own', 'attracted', 'atisu']
    : ['queue', 'own', 'attracted']
  const allOn = allContours.every((c) => layers.has(c))
  const enableAllLayers = () => setLayers(new Set(allContours))
  const toggleLayer = (c: Row['contour']) => {
    setLayers((prev) => {
      const next = new Set(prev)
      if (next.has(c)) next.delete(c)
      else next.add(c)
      return next
    })
  }

  const toggleFilter = (k: FilterKey) => {
    setActive((prev) => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }
  const resetAll = () => {
    setActive(new Set())
    setQ('')
    enableAllLayers()
  }

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const copyNumber = async (n: string) => {
    try {
      await navigator.clipboard.writeText(n)
      toast({ title: 'Номер скопирован', description: `№${n}` })
    } catch {
      toast({ title: 'Не удалось скопировать', description: 'Буфер обмена недоступен браузером', variant: 'destructive' })
    }
  }

  const openInSection = (r: Row) => {
    if (r.contour === 'queue') { onNavigate('intake'); return }
    if (r.contour === 'attracted') { onNavigate('requests', { filters: { q: r.number } }); return }
    if (r.contour === 'atisu') { onNavigate('own-requests', { filters: { view: 'atisu' } }); return }
    onNavigate('own-requests', { filters: { q: r.number } })
  }
  const OPEN_TITLES: Record<Row['contour'], string> = {
    queue: 'Открыть в «АЭМЗ потоке»',
    attracted: 'Открыть в «Реестре заявок»',
    atisu: 'Открыть «Распределение и поиск обратных рейсов» — список сделок биржи',
    own: 'Открыть в «Распределении и поиске обратных рейсов» — реестр заказов парка',
  }

  // ——— рабочий комментарий: сохранить/удалить (пузырь на карточке) ———
  const saveNote = (key: string) => {
    const text = noteDraft.trim()
    setNotes((prev) => {
      const next = { ...prev }
      if (text) next[key] = { text, at: Date.now() }
      else delete next[key]
      persistNotes(next)
      return next
    })
    setNoteEditKey(null)
    toast({ title: text ? 'Комментарий сохранён' : 'Комментарий снят' })
  }
  const removeNote = (key: string) => {
    setNotes((prev) => {
      const next = { ...prev }
      delete next[key]
      persistNotes(next)
      return next
    })
    setNoteEditKey(null)
    toast({ title: 'Комментарий удалён' })
  }
  const openNoteEditor = (key: string) => {
    setNoteEditKey(key)
    setNoteDraft(notes[key]?.text ?? '')
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Статусы заказов"
        desc={
          <>
            Единая лента всех заказов по датам погрузки: очередь «АЭМЗ потока», собственный парк, площадка заявок
            и биржа ATI.SU — один экран, слои включаются и выключаются плитками-счётчиками. Схема у карточек — ромб:
            от «Заявки» линии расходятся на два маршрута, верхняя грань (стрелка вверх) — собственный транспорт
            с фазами обратных рейсов (Рейс выполнен → Поиск заявки обратного маршрута → Обратная заявка выполнена),
            нижняя (стрелка вниз) — привлечённый, и сходятся в общий финал «Выполнено → Архив»; карточки ATI.SU —
            чипом стадии сделки. У карточек — быстрый комментарий, копирование номера и переход в рабочий раздел.
            Лента обновляется сама.
          </>
        }
      />

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {intake === null || requests === null ? (
        <LoadingBlock label="Загружаем статусы заказов" />
      ) : (
        <>
          {/* ——— плитки-СЛОИ контуров: клик — вкл/выкл слой ленты ——— */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <StatTile icon={Inbox} tone="violet" value={byContour.queue} label="Очередь"
              on={layers.has('queue')} onClick={() => toggleLayer('queue')}
              title={`Слой очереди «АЭМЗ потока»: ${byContour.queue} заявок, ждущих распределения. Клик — ${layers.has('queue') ? 'выключить слой' : 'включить слой'}`} />
            <StatTile icon={Truck} tone="emerald" value={byContour.own} label="Свой транспорт"
              on={layers.has('own')} onClick={() => toggleLayer('own')}
              title={`Слой заказов собственного парка: ${byContour.own}. Клик — ${layers.has('own') ? 'выключить слой' : 'включить слой'}`} />
            <StatTile icon={Megaphone} tone="sky" value={byContour.attracted} label="Площадка"
              on={layers.has('attracted')} onClick={() => toggleLayer('attracted')}
              title={`Слой площадки заявок: торги, документы, рейсы — ${byContour.attracted}. Клик — ${layers.has('attracted') ? 'выключить слой' : 'включить слой'}`} />
            {hasAti && (
              <StatTile icon={Gavel} tone="slate" value={byContour.atisu} label="ATI.SU"
                on={layers.has('atisu')} onClick={() => toggleLayer('atisu')}
                title={`Слой биржи ATI.SU: согласованные заказы грузовладельцев — ${byContour.atisu}. Клик — ${layers.has('atisu') ? 'выключить слой' : 'включить слой'}`} />
            )}
            <StatTile icon={Layers} tone="slate" value={total} label="Всего"
              on active={allOn} onClick={enableAllLayers}
              title="Все заказы всех слоёв. Клик — включить все слои ленты" />
          </div>
          <p className="px-1 text-[11px] leading-relaxed text-slate-400">
            Плитки — слои ленты: клик выключает контур и возвращает его снова (погашенная плитка — слой скрыт),
            «Всего» — включает все слои разом.
          </p>

          {/* ——— быстрый поиск + фильтры по статусам ——— */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="space-y-2.5 p-3.5">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Быстрый поиск: № заявки, клиент, груз, город, комментарий…"
                    className="h-9 pr-8 pl-8 text-sm"
                    aria-label="Быстрый поиск по заявкам"
                  />
                  {q && (
                    <button
                      type="button"
                      onClick={() => setQ('')}
                      className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      aria-label="Очистить поиск"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </div>
                {(active.size > 0 || q || !allOn) && (
                  <Button size="sm" variant="ghost" className="h-9 text-xs text-slate-500" onClick={resetAll}>
                    Сбросить всё
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(FILTER_META) as FilterKey[])
                  .filter((k) => (counts.get(k) ?? 0) > 0)
                  .map((k) => {
                    const on = active.has(k)
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => toggleFilter(k)}
                        aria-pressed={on}
                        title={`Фильтр по статусу «${FILTER_META[k].label}» — ${counts.get(k)}`}
                        className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                          on
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full ${FILTER_META[k].dot} ${on ? 'ring-2 ring-white/30' : ''}`} aria-hidden />
                        {FILTER_META[k].label}
                        <span className={`text-[10px] ${on ? 'text-white/70' : 'text-slate-400'}`}>{counts.get(k)}</span>
                      </button>
                    )
                  })}
              </div>
            </CardContent>
          </Card>

          {/* ——— лента по датам: день — полоса на всю ширину, карточки под ней ——— */}
          {groups.length === 0 ? (
            total === 0 ? (
              <EmptyState title="Заказов нет" hint="Создайте заявку в «АЭМЗ потоке» или загрузите заказы в «Заказах»" />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
                <p className="font-medium text-slate-700">Под фильтры и слои ничего не подошло</p>
                <p className="text-xs text-slate-400">в ленте {total} заказ(ов) — сбросьте фильтры, включите слои или измените поиск</p>
                <Button size="sm" variant="outline" onClick={resetAll}>Сбросить фильтры</Button>
              </div>
            )
          ) : (
            <div className="space-y-2">
              {groups.map((g) => {
                const T = DAY_TONE[g.tone]
                const DayIcon = T.Icon
                return (
                <div key={g.key} className="space-y-1.5">
                  {/* полоса дня — на всю ширину: иконка-квадрат, дата, счётчик; на
                      широких экранах прилипает под шапку — день следует за прокруткой */}
                  <div
                    className={`z-20 flex items-center gap-2.5 rounded-lg border px-3 py-2 shadow-sm md:sticky md:top-[var(--header-h,105px)] ${T.band}`}
                  >
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${T.chip}`} aria-hidden>
                      <DayIcon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 truncate text-sm font-bold tracking-tight">
                      {g.text}
                    </span>
                    <span
                      className="ml-auto shrink-0 rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums opacity-80"
                      title="Заказов в этот день"
                    >
                      {g.rows.length} {plural(g.rows.length, ['заказ', 'заказа', 'заказов'])}
                    </span>
                  </div>
                  {g.rows.map((r) => {
                    const note = notes[r.key]
                    const editing = noteEditKey === r.key
                    const isCollapsed = collapsed.has(r.key)
                    const CM = CONTOUR_META[r.contour]
                    return (
                      <div key={r.key} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                        {/* строка-заголовок: номер, пузырь контура, шапка, быстрые действия */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-mono text-xs font-semibold text-slate-900">№{r.number}</span>
                          <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${CM.bubble}`} title={CM.title}>
                            <CM.icon className="h-3 w-3" aria-hidden />
                            {CM.label}
                          </span>
                          {r.head && (
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700" title={r.headTitle || r.head}>{r.head}</span>
                          )}
                          <span className="ml-auto flex items-center gap-0.5">
                            <IconBtn icon={NotebookPen} dot={!!note && !editing} active={editing}
                              title={note ? 'Комментарий к заказу (есть — изменить)' : 'Добавить комментарий к заказу'}
                              onClick={() => (editing ? setNoteEditKey(null) : openNoteEditor(r.key))} />
                            <IconBtn icon={Copy} title="Скопировать номер заявки" onClick={() => void copyNumber(r.number)} />
                            <IconBtn icon={ArrowUpRight} title={OPEN_TITLES[r.contour]} onClick={() => openInSection(r)} />
                            {r.contour !== 'atisu' && (
                              <IconBtn icon={isCollapsed ? ChevronRight : ChevronDown}
                                title={isCollapsed ? 'Развернуть ромбовую схему' : 'Свернуть схему в компактный статус'}
                                onClick={() => toggleCollapse(r.key)} />
                            )}
                          </span>
                        </div>

                        {/* строка деталей: маршрут, окно, груз — именем и чипами */}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <span className="font-medium text-slate-600" title="Маршрут">{r.route}</span>
                          {r.window && (
                            <span className="inline-flex h-5 items-center gap-1 rounded-full bg-slate-100 px-2 text-[11px] text-slate-500" title="Окно погрузки">
                              <Clock className="h-3 w-3 text-slate-400" aria-hidden />
                              {r.window}
                            </span>
                          )}
                          {r.cargo && (
                            <span className="inline-flex h-5 min-w-0 items-center gap-1 text-slate-700" title={`Груз: ${r.cargo}${r.specs.length ? ` (${r.specs.join(', ')})` : ''}`}>
                              <Package className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                              <span className="max-w-56 truncate font-medium">{r.cargo}</span>
                            </span>
                          )}
                          {r.specs.map((s) => (
                            <span key={s} className="inline-flex h-5 items-center rounded-md bg-slate-100 px-1.5 font-mono text-[11px] font-semibold text-slate-600" title="Габариты груза">
                              {s}
                            </span>
                          ))}
                          {r.tonnage && (
                            <span className="inline-flex h-5 items-center rounded-full bg-amber-50 px-2 text-[11px] font-semibold text-amber-700" title="Тоннаж">
                              {r.tonnage}
                            </span>
                          )}
                          {r.rate != null && (
                            <span className="inline-flex h-5 items-center rounded-full bg-slate-100 px-2 font-mono text-[11px] font-semibold text-slate-700" title="Ставка по сделке ATI.SU">
                              {r.rate.toLocaleString('ru-RU')} ₽
                            </span>
                          )}
                          {r.bids != null && r.bids > 0 && (
                            <span className="inline-flex h-5 items-center gap-1 rounded-full bg-sky-50 px-2 text-[11px] font-medium text-sky-700" title="Ставки на торгах">
                              <Gavel className="h-3 w-3" aria-hidden />
                              {r.bids} {plural(r.bids, ['ставка', 'ставки', 'ставок'])}
                            </span>
                          )}
                        </div>

                        {/* комментарий из заявки (если заявка принесла его с собой) */}
                        {r.srcComment && !editing && (
                          <p className="mt-1.5 flex items-start gap-1.5 text-xs text-slate-500">
                            <MessageSquareQuote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                            <span className="min-w-0">{r.srcComment}</span>
                          </p>
                        )}

                        {/* сделка ATI.SU — стадия чипом (ромб контуров её не описывает);
                            остальным — ромбовая схема или компактный статус свёрнутой карточки */}
                        {r.contour === 'atisu' ? (
                          <div className="mt-2">
                            <AtiStageChip r={r} />
                          </div>
                        ) : isCollapsed ? (
                          <div className="mt-2">
                            <CompactStatus r={r} />
                          </div>
                        ) : (
                          <div className="mt-2">
                            {r.position && <UnifiedTrack position={r.position} />}
                          </div>
                        )}

                        {/* рабочий комментарий: редактор или пузырь */}
                        {editing ? (
                          <div className="mt-2 rounded-lg border border-violet-200 bg-violet-50/60 p-2.5">
                            {r.srcComment && (
                              <p className="mb-1.5 text-[11px] text-slate-500">
                                <span className="font-medium">Из заявки:</span> {r.srcComment.length > 160 ? `${r.srcComment.slice(0, 160)}…` : r.srcComment}
                              </p>
                            )}
                            <Textarea
                              value={noteDraft}
                              onChange={(e) => setNoteDraft(e.target.value)}
                              rows={2}
                              placeholder="Рабочий комментарий к заказу — виден только вам…"
                              className="resize-none border-slate-200 bg-white text-xs"
                              aria-label="Комментарий к заказу"
                            />
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <Button size="sm" className="h-7 text-xs" onClick={() => saveNote(r.key)}>Сохранить</Button>
                              {note && (
                                <Button size="sm" variant="ghost" className="h-7 text-xs text-red-600 hover:text-red-700" onClick={() => removeNote(r.key)}>
                                  Удалить
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" className="h-7 text-xs text-slate-500" onClick={() => setNoteEditKey(null)}>Отмена</Button>
                            </div>
                          </div>
                        ) : note ? (
                          <button
                            type="button"
                            onClick={() => openNoteEditor(r.key)}
                            title="Изменить комментарий"
                            className="mt-2 flex w-full items-start gap-1.5 rounded-lg border border-violet-200/70 bg-violet-50/70 px-2.5 py-1.5 text-left transition-colors hover:bg-violet-100/70"
                          >
                            <NotebookPen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-500" aria-hidden />
                            <span className="min-w-0 flex-1 text-xs break-words whitespace-pre-wrap text-violet-900">{note.text}</span>
                            <span className="shrink-0 text-[10px] text-violet-400">{fmtNoteTime(note.at)}</span>
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
                )
              })}
            </div>
          )}

          {/* как читать ромбовую схему */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">Как читать ромб:</span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" aria-hidden />пройденный узел
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-violet-500" aria-hidden />текущий узел
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-200" aria-hidden />впереди
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <span className="font-bold">↑</span>верхняя грань ромба — собственный транспорт
            </span>
            <span className="inline-flex items-center gap-1 text-sky-700">
              <span className="font-bold">↓</span>нижняя грань ромба — привлечённый
            </span>
            <span className="inline-flex items-center gap-1">
              <Archive className="h-3 w-3 text-slate-400" aria-hidden />сходятся ромбом в «Выполнено → Архив»
            </span>
          </div>
        </>
      )}
    </div>
  )
}

/** плитка-слой контура: значок + число + подпись; клик ВКЛ/ВЫКЛ слой ленты
 *  (погашенная пунктирная плитка — слой скрыт), «Всего» — включает все слои */
function StatTile({ icon: Icon, value, label, tone, on, active = false, onClick, title }: {
  icon: LucideIcon; value: number; label: string; tone: keyof typeof TILE_TONE
  on: boolean; active?: boolean; onClick: () => void; title: string
}) {
  const t = TILE_TONE[tone]
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors hover:border-slate-300 ${
        active ? t.active : on ? 'border-slate-200 bg-white' : 'border-dashed border-slate-300 bg-slate-50/70 opacity-75'
      }`}
    >
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${on ? t.chip : 'bg-slate-100 text-slate-400'}`}
        aria-hidden
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-lg leading-none font-bold text-slate-900 tabular-nums">{value}</span>
        <span className="mt-1 block truncate text-[11px] text-slate-500">{label}</span>
      </span>
    </button>
  )
}
