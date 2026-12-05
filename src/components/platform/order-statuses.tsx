'use client'

/**
 * «Статусы заказов» — единая лента ВСЕХ заказов платформы ПО ДАТАМ (Task).
 *
 * 1) ЛЕНТА ПО ДАТАМ: все заказы — очереди «АЭМЗ потока», собственного парка и
 *    площадки заявок — одной хронологией по дате погрузки; дни — тонкими
 *    разделительными строками-плашками с иконкой: «Просрочено · вс 29.11» —
 *    красная, «Сегодня»/«Завтра» — календарные, будущие — нейтральные.
 *
 * 2) РОМБОВАЯ СХЕМА у каждой карточки: от «Заявки» линии РАСХОДЯТСЯ двумя
 *    диагоналями (верхняя стрелка ↑ — собственный транспорт: Новый заказ →
 *    Состав назначен → Водитель подтвердил → В рейсе; нижняя ↓ — привлечённый:
 *    Торги → Перевозчик выбран → Документы → Подтверждено → Рейс) и сходятся
 *    ромбом в общий финал — Выполнено → Архив. Схему можно свернуть в один
 *    компактный статус-чип с точкой текущего узла.
 *
 * 3) ПЛИТКИ-СЧЁТЧИКИ контуров (очередь / свой / площадка / всего) — значками
 *    и числами; клик по плитке фильтрует ленту по контуру, «Всего» — все.
 *
 * 4) ЖИВОЕ АВТООБНОВЛЕНИЕ: кнопки «Обновить» нет — события платформы догружают
 *    ленту мгновенно, плюс страховочный опрос каждые 15 секунд; в шапке —
 *    живой индикатор «автообновление · обновлено 14:32».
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
 * Данные: /api/intake (очередь потока), /api/requests (площадка),
 * /api/state (контур собственного парка). Раздел только читает: рабочие
 * действия остаются в профильных разделах.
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
import type { StateResponse } from '@/lib/kontur/client-types'
import { useCan } from '@/components/platform/perms'

// ——— строка ленты: один заказ любого контура ———
interface Row {
  key: string
  contour: 'queue' | 'own' | 'attracted'
  /** позиция на схеме-развилке */
  position: UnifiedPosition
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
  | 'own_new' | 'own_crew' | 'in_trip' | 'done'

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
  done: { label: 'Выполнено', dot: 'bg-teal-600' },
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
}

/** тона плиток-счётчиков контуров */
const TILE_TONE: Record<string, { chip: string; active: string }> = {
  violet: { chip: 'bg-violet-100 text-violet-600', active: 'border-violet-300 bg-violet-50/70 ring-1 ring-violet-200' },
  emerald: { chip: 'bg-emerald-100 text-emerald-600', active: 'border-emerald-300 bg-emerald-50/70 ring-1 ring-emerald-200' },
  sky: { chip: 'bg-sky-100 text-sky-600', active: 'border-sky-300 bg-sky-50/70 ring-1 ring-sky-200' },
  slate: { chip: 'bg-slate-100 text-slate-500', active: 'border-slate-300 bg-slate-50/70 ring-1 ring-slate-200' },
}

type DayTone = 'overdue' | 'today' | 'tomorrow' | 'future'

/** плашка дня ленты: «Просрочено · вс 29.11» — красная, «Сегодня» — синяя и т.д. */
const DAY_TONE: Record<DayTone, { cls: string; Icon: LucideIcon }> = {
  overdue: { cls: 'border-red-200 bg-red-50 text-red-700', Icon: AlertTriangle },
  today: { cls: 'border-blue-200 bg-blue-50 text-blue-700', Icon: CalendarDays },
  tomorrow: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', Icon: CalendarClock },
  future: { cls: 'border-slate-200 bg-slate-50 text-slate-600', Icon: Calendar },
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

/** подпись дня ленты: «Сегодня · пт 05.12» (как шапка дней в «Планировании») */
function dayLabel(dayKey: number, todayKey: number): { text: string; tone: DayTone } {
  const d = new Date(dayKey)
  const dm = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' })
  if (dayKey < todayKey) return { text: `Просрочено · ${wd} ${dm}`, tone: 'overdue' }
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

  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  const [ownState, setOwnState] = useState<StateResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** время последней успешной синхронизации (живой индикатор в шапке) */
  const [lastSync, setLastSync] = useState<number | null>(null)
  /** активные фильтры статусов (пусто — показываем всё) */
  const [active, setActive] = useState<Set<FilterKey>>(() => new Set())
  /** выбранный контур плиткой-счётчиком (null — все) */
  const [contourSel, setContourSel] = useState<Row['contour'] | null>(null)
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
      setLastSync(Date.now())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [hasOwn])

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
        const filter: FilterKey = display === 'new' ? 'own_new' : display === 'planned' ? 'own_crew' : display === 'in_trip' ? 'in_trip' : 'done'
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

    return out.sort((a, b) => a.dateMs - b.dateMs)
  }, [intake, requests, ownState, hasOwn])

  // ——— счётчики фильтров: показываем только существующие статусы ———
  const counts = useMemo(() => {
    const m = new Map<FilterKey, number>()
    for (const r of rows) m.set(r.filter, (m.get(r.filter) ?? 0) + 1)
    return m
  }, [rows])

  // ——— применённые фильтры + контур + поиск ———
  const shown = useMemo(() => {
    const query = norm(q)
    return rows.filter((r) => {
      if (contourSel && r.contour !== contourSel) return false
      if (active.size > 0 && !active.has(r.filter)) return false
      if (query && !r.haystack.includes(query)) return false
      return true
    })
  }, [rows, active, q, contourSel])

  // ——— группировка по датам (разделительная строка-плашка с днём) ———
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
  }), [rows])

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
    setContourSel(null)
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
    onNavigate('own-requests', { filters: { q: r.number } })
  }
  const OPEN_TITLES: Record<Row['contour'], string> = {
    queue: 'Открыть в «АЭМЗ потоке»',
    attracted: 'Открыть в «Реестре заявок»',
    own: 'Открыть в «Заказах» собственного парка',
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
            Единая лента всех заказов по датам погрузки: очередь «АЭМЗ потока», собственный парк и площадка заявок.
            Схема у каждой карточки — ромб: от «Заявки» линии расходятся на два маршрута, верхняя грань (стрелка
            вверх) — собственный транспорт, нижняя (стрелка вниз) — привлечённый, и сходятся в общий финал
            «Выполнено → Архив». У карточек — быстрый комментарий, копирование номера и переход в рабочий раздел.
          </>
        }
      >
        {/* живой индикатор: лента обновляется сама, без кнопки «Обновить» */}
        <span
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-medium text-emerald-700"
          title="Лента обновляется сама: события платформы — мгновенно, плюс страховочный опрос каждые 15 секунд"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          автообновление{lastSync ? ` · ${new Date(lastSync).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}
        </span>
      </SectionHeader>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {intake === null || requests === null ? (
        <LoadingBlock label="Загружаем статусы заказов" />
      ) : (
        <>
          {/* ——— плитки-счётчики контуров: клик — фильтр по контуру ——— */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatTile icon={Inbox} tone="violet" value={byContour.queue} label="Очередь"
              active={contourSel === 'queue'} onClick={() => setContourSel((p) => (p === 'queue' ? null : 'queue'))}
              title="Очередь «АЭМЗ потока» — заявки, ждущие распределения. Клик — показать только очередь, повторный клик — все" />
            <StatTile icon={Truck} tone="emerald" value={byContour.own} label="Свой транспорт"
              active={contourSel === 'own'} onClick={() => setContourSel((p) => (p === 'own' ? null : 'own'))}
              title="Заказы собственного парка АЭМЗ. Клик — показать только свой транспорт, повторный — все" />
            <StatTile icon={Megaphone} tone="sky" value={byContour.attracted} label="Площадка"
              active={contourSel === 'attracted'} onClick={() => setContourSel((p) => (p === 'attracted' ? null : 'attracted'))}
              title="Заявки площадки: торги, документы, рейсы. Клик — показать только площадку, повторный — все" />
            <StatTile icon={Layers} tone="slate" value={total} label="Всего"
              active={contourSel === null} onClick={() => setContourSel(null)}
              title="Все заказы ленты во всех контурах. Клик — показать все" />
          </div>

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
                {(active.size > 0 || q || contourSel) && (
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

          {/* ——— лента по датам: разделительная строка-плашка с днём ——— */}
          {groups.length === 0 ? (
            total === 0 ? (
              <EmptyState title="Заказов нет" hint="Создайте заявку в «АЭМЗ потоке» или загрузите заказы в «Заказах»" />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
                <p className="font-medium text-slate-700">Под фильтры ничего не подошло</p>
                <p className="text-xs text-slate-400">в ленте {total} заказ(ов) — сбросьте фильтры или измените поиск</p>
                <Button size="sm" variant="outline" onClick={resetAll}>Сбросить фильтры</Button>
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              {groups.map((g) => {
                const DayIcon = DAY_TONE[g.tone].Icon
                return (
                <div key={g.key} className="space-y-1.5">
                  {/* тонкая разделительная строка с днём-плашкой */}
                  <div className="flex items-center gap-2.5 pt-1">
                    <span
                      className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold ${DAY_TONE[g.tone].cls}`}
                    >
                      <DayIcon className="h-3 w-3" aria-hidden />
                      {g.text}
                    </span>
                    <span className="h-px flex-1 bg-slate-200" aria-hidden />
                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 tabular-nums" title="Заказов в этот день">
                      {g.rows.length}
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
                            <IconBtn icon={isCollapsed ? ChevronRight : ChevronDown}
                              title={isCollapsed ? 'Развернуть ромбовую схему' : 'Свернуть схему в компактный статус'}
                              onClick={() => toggleCollapse(r.key)} />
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

                        {/* ромбовая схема или компактный статус свёрнутой карточки */}
                        {isCollapsed ? (
                          <div className="mt-2">
                            <CompactStatus r={r} />
                          </div>
                        ) : (
                          <div className="mt-2">
                            <UnifiedTrack position={r.position} />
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

/** плитка-счётчик контура: значок + число + подпись; клик фильтрует ленту */
function StatTile({ icon: Icon, value, label, tone, active, onClick, title }: {
  icon: LucideIcon; value: number; label: string; tone: keyof typeof TILE_TONE; active: boolean; onClick: () => void; title: string
}) {
  const t = TILE_TONE[tone]
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors hover:border-slate-300 ${
        active ? t.active : 'border-slate-200 bg-white'
      }`}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${t.chip}`} aria-hidden>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-lg leading-none font-bold text-slate-900 tabular-nums">{value}</span>
        <span className="mt-1 block truncate text-[11px] text-slate-500">{label}</span>
      </span>
    </button>
  )
}
