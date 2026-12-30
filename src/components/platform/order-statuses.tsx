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
 *    диагоналями (верхняя стрелка ↑ — собственный транспорт: Подбор экипажа →
 *    Экипаж назначен → Задание принято → В пути → Выгружен → Поиск обратной
 *    загрузки → Обратная загрузка выполнена; нижняя ↓ — привлечённый: На
 *    тендере → Перевозчик выбран → Договор оформляется → Исполнитель назначен →
 *    В пути) и сходятся ромбом в общий финал — Закрыт → Архив. Схему можно
 *    свернуть в один компактный статус-чип с точкой текущего узла.
 *
 * 3) ПЛИТКИ-СЛОИ ленты (очередь / свой / площадка / ATI.SU / всего) — значками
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
 * /api/state (раздел собственного парка). Раздел только читает: рабочие
 * действия остаются в профильных разделах (сделки биржи — в «ATI.SU»).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, Archive, ArrowUpRight, Calendar, CalendarClock, CalendarDays, ChevronDown, ChevronRight,
  Clock, Copy, FileSpreadsheet, Gavel, Inbox, Layers, Loader2, Megaphone, MessageSquareQuote, NotebookPen, Package, Search, Truck, X,
  type LucideIcon,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import {
  EmptyState, ErrorBlock, InfoTip, LoadingBlock, SectionHeader, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { UnifiedTrack } from '@/components/platform/unified-track'
import { UnifiedSpine } from '@/components/platform/unified-spine'
import {
  UNIFIED_STATUSES, CLAIM_META, CLAIM_NEXT, CANCEL_REASONS, TEAR_REASONS, TENDER_ALERT_AT,
  unifiedCodeOfIntake, unifiedCodeOfRequest, unifiedCodeOfOwnOrder, unifiedBackhaulPhase,
  UNIFIED_AFTER_50, UNIFIED_TERMINAL,
  type ClaimState,
} from '@/lib/unified-codes'
import type { UnifiedRow, TerminalDisplay } from '@/lib/unified-state'
import {
  UNIFIED_ATTRACTED, UNIFIED_OWN,
  unifiedPositionOfIntake,
  unifiedPositionOfOwnOrder,
  unifiedPositionOfRequest,
  type UnifiedPosition,
} from '@/lib/unified-status'
import { api, getSessionToken } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { saveBlob } from '@/components/platform/io-buttons'
import { orderDisplayStatus, tripLinksByOrder, type OrderTrip } from '@/lib/kontur/order-display'
import type { IntakeDTO, RequestDTO } from '@/lib/types'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import { useCan } from '@/components/platform/perms'

// ——— строка ленты: один заказ любого направления ———
interface Row {
  key: string
  contour: 'queue' | 'own' | 'attracted' | 'atisu'
  /** позиция на схеме-развилке (у сделок ATI.SU ромба нет — стадия чипом) */
  position?: UnifiedPosition
  /** слой единой системы статусов: код 10–97 + бейджи (поколение, итерации тендера, претензия) */
  u?: UnifiedRow
  /** тип/ид сущности для действий единой системы статусов */
  entityType?: 'request' | 'dispatch_order'
  entityId?: string
  /** сделка ATI.SU: стадия согласования на бирже (слой atisu) */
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

/** Ключ фильтра-статуса: чипы шапки — это ЕДИНЫЕ КОДЫ 10–97 (`c${code}`),
 * то есть просто фильтры главных статусов; исключение — стадии сделки биржи
 * ATI.SU (это не статусы заказа, а ход согласования на бирже) */
type FilterKey = `c${number}` | 'ati_pre' | 'ati_live' | 'ati_plan'

/** Стадии сделки на бирже ATI.SU (слой ленты, не единые статусы) */
const ATI_FILTER_META: Record<'ati_pre' | 'ati_live' | 'ati_plan', { label: string; dot: string }> = {
  ati_pre: { label: 'Биржа: предварительное', dot: 'bg-amber-500' },
  ati_live: { label: 'Биржа: в силе', dot: 'bg-emerald-500' },
  ati_plan: { label: 'Биржа: назначен', dot: 'bg-blue-600' },
}

/** Чипы шапки — единые статусы: подпись из справочника + код */
function filterLabel(key: FilterKey): string {
  if (key.startsWith('c')) {
    const code = Number(key.slice(1))
    return UNIFIED_STATUSES[code]?.label ?? key
  }
  return ATI_FILTER_META[key].label
}
function filterDot(key: FilterKey): string {
  if (key.startsWith('c')) {
    const code = Number(key.slice(1))
    return UNIFIED_STATUSES[code]?.dot ?? 'bg-slate-400'
  }
  return ATI_FILTER_META[key].dot
}
function filterCode(key: FilterKey): number | null {
  return key.startsWith('c') ? Number(key.slice(1)) : null
}

/** пузырь направления заказа: сплошная цветная пилюля с иконкой */
const CONTOUR_META: Record<Row['contour'], { label: string; icon: LucideIcon; bubble: string; title: string }> = {
  queue: {
    label: 'поток', icon: Inbox, bubble: 'bg-violet-100 text-violet-700',
    title: 'Очередь «АЭМЗ потока» — ждёт распределения логистом',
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

/** тона плиток-счётчиков слоёв */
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
    label = 'Закрыт'; dot = 'bg-slate-600'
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

/** БЕЙДЖИ ЕДИНОЙ СИСТЕМЫ СТАТУСОВ на карточке: поколение, итерации тендера
 *  (с алертом с 3-го круга), метка черновика, претензионный слой */
function UnifiedBadges({ u }: { u: UnifiedRow }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {u.generation > 1 && (
        <span
          className="inline-flex h-5 items-center gap-1 rounded-full bg-indigo-50 px-2 text-[11px] font-semibold text-indigo-700"
          title={`Поколение ${u.generation}: заявку уже возили (срыв/отмена с возвратом в очередь), это новая попытка; история — по ссылке на родительское поколение`}
        >
          поколение {u.generation}
        </span>
      )}
      {u.tenderAttempts > 0 && (
        <span
          className={`inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${u.tenderAlert ? 'bg-red-100 text-red-700' : 'bg-amber-50 text-amber-700'}`}
          title={`Итерации тендера: ${u.tenderAttempts}${u.tenderAlert ? ` — достигнут порог алерта (${TENDER_ALERT_AT}+)` : ''}`}
        >
          тендер: {u.tenderAttempts}-й круг
        </span>
      )}
      {u.draftReasonLabel && u.code === 15 && (
        <span
          className="inline-flex h-5 items-center rounded-full bg-slate-100 px-2 text-[11px] font-medium text-slate-600"
          title="Метка причины черновика: почему заказ стоит"
        >
          {u.draftReasonLabel}
        </span>
      )}
      {u.claimState && (
        <span
          className={`inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold ${CLAIM_META[u.claimState].badge}`}
          title="Претензионный слой (не двигает основной статус): R1 выставлена → R2 в работе → R3 удовлетворена | R4 отклонена"
        >
          {u.claimState} · {CLAIM_META[u.claimState].label.replace(/^Претензия /, '')}
        </span>
      )}
    </span>
  )
}

/** чип текущего кода: «96 · Сорван» — мгновенная ориентация в справочнике */
function UnifiedCodeChip({ code }: { code: number }) {
  const meta = UNIFIED_STATUSES[code]
  if (!meta) return null
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-1.5 font-mono text-[11px] font-bold ${meta.badge}`}
      title={`${code} · ${meta.label} — ${meta.tip}`}
    >
      {code} · {meta.short}
    </span>
  )
}

/** ДЕЙСТВИЯ ЕДИНОЙ СИСТЕМЫ СТАТУСОВ на карточке: срыв (96), отмена (97),
 *  петли до старта (на подбор / в черновик), шаги претензионного слоя.
 *  Машина переходов на сервере — здесь только разрешённые кнопки. */
interface ActionPanelProps {
  r: Row
  busy: boolean
  onAction: (r: Row, action: string, payload?: Record<string, unknown>) => void
}

function UnifiedActions({ r, busy, onAction }: ActionPanelProps) {
  const u = r.u
  if (!u || !r.entityType || !r.entityId) return null
  const code = u.code
  const terminal = UNIFIED_TERMINAL.has(code)

  // терминальный заказ: претензионный слой (R1→R2→R3|R4)
  if (terminal) {
    const current = (u.claimState ?? 'none') as ClaimState | 'none'
    const next = CLAIM_NEXT[current]
    if (!next.length) return null
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-slate-500">Претензия:</span>
        {next.map((t) => (
          <Button
            key={t}
            size="sm" disabled={busy}
            className="h-7 border-slate-200 bg-white px-2 text-xs text-slate-700 hover:bg-slate-50"
            variant="outline"
            onClick={() => onAction(r, 'claim', { claimTarget: t })}
          >
            {t === 'R1' ? 'выставить' : t === 'R2' ? 'в работу' : t === 'R3' ? 'удовлетворена' : 'отклонена'}
          </Button>
        ))}
      </div>
    )
  }

  // живой заказ: срыв (только после 50), отмена, петли до старта
  const canTear = UNIFIED_AFTER_50.has(code)
  const canLoopCrew = r.entityType === 'dispatch_order' && [31, 32, 33].includes(code)
  const canLoopDraft = r.entityType === 'request' && [41, 42].includes(code)
  if (!canTear && !canLoopCrew && !canLoopDraft) {
    // отмена доступна из любой живой точки — но до 50 её делает сам раздел
    // (delete заявки / снятие рейса); кнопка нужна после 50, когда разделами
    // заказ уже не закрыть
    return null
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {canTear && (
        <Button
          size="sm" disabled={busy}
          className="h-7 border-red-200 bg-red-50 px-2 text-xs text-red-700 hover:bg-red-100"
          variant="outline"
          title="Срыв (код 96): исполнитель не выполнил обязательства — откат действий, заявка 1С вернётся в очередь, будет создано новое поколение заказа"
          onClick={() => {
            const reason = window.prompt(
              `СРЫВ заказа (код 96).\nПричина:\n${Object.entries(TEAR_REASONS).map(([k, v]) => `${k} — ${v}`).join('\n')}\n\nВведите ключ причины:`,
              'no_show',
            )
            if (reason && TEAR_REASONS[reason.trim()]) onAction(r, 'tear_off', { reason: reason.trim() })
            else if (reason != null) window.alert('Причина должна быть одним из ключей: ' + Object.keys(TEAR_REASONS).join(', '))
          }}
        >
          Сорвать (96)
        </Button>
      )}
      {canLoopCrew && (
        <Button
          size="sm" disabled={busy}
          className="h-7 border-sky-200 bg-sky-50 px-2 text-xs text-sky-700 hover:bg-sky-100"
          variant="outline"
          title="Петля на подбор экипажа (→30): рейс снимается, задание водителю аннулируется — можно назначить другой состав"
          onClick={() => {
            if (window.confirm('Вернуть заказ на подбор экипажа? Рейс будет снят, задание водителю аннулируется.')) {
              onAction(r, 'loop_crew', { reason: 'Экипаж недоступен — возврат на подбор' })
            }
          }}
        >
          На подбор (→30)
        </Button>
      )}
      {canLoopDraft && (
        <Button
          size="sm" disabled={busy}
          className="h-7 border-slate-300 bg-slate-50 px-2 text-xs text-slate-700 hover:bg-slate-100"
          variant="outline"
          title="Вернуть в черновик (→15): перевозчик не подписывает договор — исполнение не началось, можно перераспределить"
          onClick={() => {
            if (window.confirm('Вернуть заявку в черновики? Победитель торгов будет снят, заявку можно будет перераспределить.')) {
              onAction(r, 'carrier_back_draft')
            }
          }}
        >
          В черновик (→15)
        </Button>
      )}
    </div>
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
  /** слой единой системы статусов: карта «request:id / dispatch_order:id» → строка слоя */
  const [unifiedMap, setUnifiedMap] = useState<Map<string, UnifiedRow> | null>(null)
  const [terminalDisplay, setTerminalDisplay] = useState<Record<string, TerminalDisplay>>({})
  /** сделки биржи ATI.SU (null — права/канал недоступны, слоя нет) */
  const [atiDeals, setAtiDeals] = useState<AtiDealDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** активные фильтры статусов (пусто — показываем всё) */
  const [active, setActive] = useState<Set<FilterKey>>(() => new Set())
  /** включённые СЛОИ ленты; погашенный слой прячет его карточки */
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
  /** действие единой системы статусов в полёте (блокирует кнопки карточки) */
  const [actionBusy, setActionBusy] = useState<string | null>(null)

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
      // слой ЕДИНОЙ СИСТЕМЫ СТАТУСОВ: коды 10–97, поколения, претензии
      try {
        const res = await authFetch('/api/unified')
        if (res.ok) {
          const json = await res.json() as { rows: UnifiedRow[]; terminalDisplay: Record<string, TerminalDisplay> }
          setUnifiedMap(new Map(json.rows.map((row) => [`${row.entityType}:${row.entityId}`, row])))
          setTerminalDisplay(json.terminalDisplay ?? {})
        }
      } catch {
        // слой не критичен для ленты: карточки живут и без него
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [hasOwn, hasAti])

  useEffect(() => { void load() }, [load])
  useLiveTab(() => { void load({ silent: true }) }, liveTick, 15_000)

  /** действие единой системы статусов: POST /api/unified/action + перезагрузка ленты */
  const runUnifiedAction = useCallback(async (r: Row, action: string, payload?: Record<string, unknown>) => {
    if (!r.entityType || !r.entityId) return
    setActionBusy(r.key)
    try {
      const res = await authFetch('/api/unified/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: r.entityType, entityId: r.entityId, action, ...(payload ?? {}) }),
      })
      const json = await res.json() as { ok?: boolean; error?: string; reasonLabel?: string; claimState?: string; requeued?: boolean }
      if (!res.ok || !json.ok) {
        toast({ title: 'Действие отклонено', description: json.error ?? `HTTP ${res.status}`, variant: 'destructive' })
      } else {
        const what = action === 'tear_off' ? `Срыв: ${json.reasonLabel ?? ''}`
          : action === 'cancel' ? `Отмена: ${json.reasonLabel ?? ''}`
          : action === 'claim' ? `Претензия: ${json.claimState ?? ''}`
          : action === 'loop_crew' ? 'Возврат на подбор (код 30)'
          : 'Возврат в черновик (код 15)'
        toast({
          title: what,
          description: json.requeued
            ? 'Заявка 1С вернулась в очередь — при следующем распределении будет создано новое поколение заказа'
            : undefined,
        })
        await load({ silent: true })
      }
    } catch (e) {
      toast({ title: 'Сеть недоступна', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setActionBusy(null)
    }
  }, [load, toast])

  // ——— строки ленты: все направления одним списком ———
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
        filter: 'c10',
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

    // привлечённый транспорт — площадка заявок
    for (const r of requests ?? []) {
      if (r.status === 'DELETED') continue
      const pos = unifiedPositionOfRequest(r.status)
      const u = unifiedMap?.get(`request:${r.id}`)
        // фолбэк: код вычисляется из статуса платформы, пока слой не создан
        ?? { entityType: 'request' as const, entityId: r.id, code: unifiedCodeOfRequest(r.status),
             label: '', zone: 1, generation: 1, parent: null, intakeNumber: null,
             tenderAttempts: 0, draftReason: null, draftReasonLabel: null, cancelReason: null,
             cancelReasonLabel: null, claimState: null, claimLabel: null, tenderAlert: false, terminalCode: null }
      // фильтр — ЕДИНЫЙ КОД статуса: чипы шапки и есть главные статусы
      const filter: FilterKey = `c${u.code}`
      const dateMs = dateMsOf(r.loadDate) ?? new Date(r.createdAt).getTime()
      const cargo = parseCargo(r.cargo)
      out.push({
        key: `r-${r.id}`,
        contour: 'attracted',
        position: pos,
        u,
        entityType: 'request',
        entityId: r.id,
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

    // собственный парк АЭМЗ
    if (ownState && hasOwn) {
      const links = tripLinksByOrder(ownState.trips)
      for (const o of ownState.orders) {
        const link: OrderTrip | undefined = links.get(o.id)
        const display = orderDisplayStatus(o, link)
        const pos = unifiedPositionOfOwnOrder(display, link?.trip.ackStatus)
        // фаза обратного маршрута (81/82) — по плечам рейса и waitingReturn
        const backhaul = link
          ? unifiedBackhaulPhase(
              link.trip.status, link.leg.status, link.trip.waitingReturn,
              (link.trip.legs ?? []).filter((l) => l.type === 'return').map((l) => l.status),
            )
          : null
        const u = unifiedMap?.get(`dispatch_order:${o.id}`)
          // фолбэк: код вычисляется из фаз диспетчерской, пока слой не создан
          ?? { entityType: 'dispatch_order' as const, entityId: o.id,
               code: unifiedCodeOfOwnOrder(o.status, link?.trip?.status, link?.trip?.ackStatus,
                 link?.leg?.status ?? 'assigned', display === 'done', backhaul),
               label: '', zone: 1, generation: 1, parent: null, intakeNumber: null,
               tenderAttempts: 0, draftReason: null, draftReasonLabel: null, cancelReason: null,
               cancelReasonLabel: null, claimState: null, claimLabel: null, tenderAlert: false, terminalCode: null }
        // фильтр — ЕДИНЫЙ КОД статуса (слой или вычисленный из фаз диспетчерской)
        const filter: FilterKey = `c${u.code}`
        const dateMs = dateMsOf(o.loadDatePlan) ?? dateMsOf(o.createdAt) ?? Date.now()
        const cargo = parseCargo(o.product)
        out.push({
          key: `o-${o.id}`,
          contour: 'own',
          position: pos,
          u,
          entityType: 'dispatch_order',
          entityId: o.id,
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

      // ТЕРМИНАЛЬНЫЕ заказы (96 СОРВАН / 97 ОТМЕНЁН): их нет в лентах разделов
      // (DELETED скрыт, рейс снят) — карточки строим из слоя единой системы
      // статусов: история поколений видна целиком
      if (unifiedMap) {
        const inFeeds = new Set(out.map((row) => (row.entityType && row.entityId ? `${row.entityType}:${row.entityId}` : null)).filter(Boolean))
        for (const u of unifiedMap.values()) {
          if (!u.terminalCode) continue
          if (inFeeds.has(`${u.entityType}:${u.entityId}`)) continue
          const disp = terminalDisplay[u.entityId]
          if (!disp) continue
          const cargo = parseCargo(disp.cargo)
          out.push({
            key: `t-${u.entityType}-${u.entityId}`,
            contour: u.entityType === 'request' ? 'attracted' : 'own',
            u,
            entityType: u.entityType,
            entityId: u.entityId,
            filter: `c${u.terminalCode}`,
            dateMs: disp.dateMs,
            window: '',
            number: disp.number,
            head: disp.head,
            headTitle: disp.head,
            route: disp.route,
            cargo: cargo.name,
            specs: cargo.specs,
            tonnage: '',
            bids: null,
            srcComment: '',
            haystack: norm([disp.number, disp.head, disp.cargo, disp.route].join(' ')),
          })
        }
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
    if (r.contour === 'atisu') { onNavigate('own-backhaul'); return }
    onNavigate('own-requests', { filters: { q: r.number } })
  }
  const OPEN_TITLES: Record<Row['contour'], string> = {
    queue: 'Открыть в «АЭМЗ потоке»',
    attracted: 'Открыть в «Реестре заявок»',
    atisu: 'Открыть раздел «ATI.SU» — карточки сделок биржи',
    own: 'Открыть в «Собственном транспорте» — реестр заказов парка',
  }

  // ——— КЛИК ПО ЭТАПУ ПОЗВОНОЧНИКА (директива: «платформа помогает логисту
  // и переводит его на этап, который он кликнул по статусу»):
  //  — ТЕКУЩИЙ этап → актуальный заказ в рабочем разделе контура;
  //  — ПРОЙДЕННЫЙ этап → реестр, где этот этап отражён и зафиксирован;
  //  — БУДУЩИЙ этап не кликается (узел не кнопка): заявка ещё не дошла до
  //    этапа, записи об этом нет — переключиться нельзя
  const openStage = (r: Row, _code: number, nodeState: 'passed' | 'current') => {
    if (nodeState === 'current') { openInSection(r); return }
    // пройденный этап — реестр с фиксацией
    if (r.contour === 'own') { onNavigate('own-planning', { filters: { q: r.number, view: 'registry' } }); return }
    if (r.contour === 'attracted') { onNavigate('registry', { filters: { q: r.number } }); return }
    openInSection(r)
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

  // ——— Excel «Рейсы по дням»: привлечённый + собственный, состояния подсвечены ———
  const [tripsExporting, setTripsExporting] = useState(false)
  const exportTripsDays = useCallback(async () => {
    if (tripsExporting) return
    setTripsExporting(true)
    try {
      const token = getSessionToken()
      const res = await fetch('/api/io/trips-days', {
        method: 'POST',
        // токен вкладки платформы заголовком: маршрут платформенный, без basePath
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({}),
      })
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error('Выгрузка не найдена (404): платформа работает прежней сборкой. Перезапустите стенд: git pull → bun install → bun run build → start (или перезапустите dev-сервер)')
        }
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data?.error || `HTTP ${res.status}`)
      }
      const name = await saveBlob(res, 'Рейсы_по_дням.xlsx')
      toast({ title: 'Excel готов', description: name })
    } catch (e) {
      toast({ title: 'Не удалось выгрузить', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setTripsExporting(false)
    }
  }, [tripsExporting, toast])

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Статусы заказов"
        desc={
          <>
            Единая лента всех заказов по датам погрузки: очередь «АЭМЗ потока», собственный парк, площадка заявок
            и биржа ATI.SU — один экран, слои включаются и выключаются плитками-счётчиками. Схема у карточек — ромб:
            от «Заявки» линии расходятся на два маршрута, верхняя грань (стрелка вверх) — собственный транспорт
            с фазами обратных рейсов (Выгружен → Поиск обратной загрузки → Обратная загрузка выполнена),
            нижняя (стрелка вниз) — привлечённый, и сходятся в общий финал «Закрыт → Архив»; карточки ATI.SU —
            чипом стадии сделки. У карточек — быстрый комментарий, копирование номера и переход в рабочий раздел.
            Лента обновляется сама.
          </>
        }
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => void exportTripsDays()}
          disabled={tripsExporting}
          className="h-9 shrink-0 gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900"
          title="Excel по дням: рейсы привлечённого и собственного транспорта с состояниями (в пути, ремонт, завершён, стоит) — листы «Рейсы по дням», «Сводка по дням», «Парк сегодня»"
        >
          {tripsExporting
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
          Excel по дням
        </Button>
      </SectionHeader>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {intake === null || requests === null ? (
        <LoadingBlock label="Загружаем статусы заказов" />
      ) : (
        <>
          {/* ——— плитки-СЛОИ ленты: клик — вкл/выкл слой ——— */}
          <div className="flex items-center gap-1.5 px-1">
            <span className="text-[11px] text-slate-400">Плитки — слои ленты: клик включает и выключает</span>
            <InfoTip label="Как работают слои">
              <span className="block">Клик по плитке выключает слой ленты (погасшая плитка — слой скрыт) и возвращает его обратно.</span>
              <span className="block">«Всего» — включает все слои разом. Счётчики на плитках показывают, сколько заказов в каждом слое сейчас.</span>
            </InfoTip>
          </div>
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
                {/* чипы шапки — ЕДИНЫЕ СТАТУСЫ 10–97: просто фильтры главных
                    статусов (порядок — по коду, как в справочнике); в конце —
                    стадии сделок биржи ATI.SU (ход согласования, не статус заказа) */}
                {([...counts.entries()].filter(([, n]) => n > 0).map(([k]) => k) as FilterKey[])
                  .sort((a, b) => {
                    const ca = filterCode(a) ?? 1000
                    const cb = filterCode(b) ?? 1001
                    return ca - cb
                  })
                  .map((k) => {
                    const on = active.has(k)
                    const code = filterCode(k)
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => toggleFilter(k)}
                        aria-pressed={on}
                        title={`Фильтр по статусу «${filterLabel(k)}»${code != null ? ` (код ${code})` : ''} — ${counts.get(k)}`}
                        className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                          on
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full ${filterDot(k)} ${on ? 'ring-2 ring-white/30' : ''}`} aria-hidden />
                        {filterLabel(k)}
                        {code != null && (
                          <span className={`text-[10px] font-semibold ${on ? 'text-white/50' : 'text-slate-300'}`}>{code}</span>
                        )}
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
                        {/* строка-заголовок: номер, пузырь направления, шапка, быстрые действия */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-mono text-xs font-semibold text-slate-900">№{r.number}</span>
                          <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ${CM.bubble}`} title={CM.title}>
                            <CM.icon className="h-3 w-3" aria-hidden />
                            {CM.label}
                          </span>
                          {(() => {
                            // чип кода единой системы статусов (10–97)
                            const code = r.u?.code
                              ?? (r.contour === 'queue'
                                ? unifiedCodeOfIntake('pending') // в ленте очередь = заявка ждёт распределения (код 10)
                                : undefined)
                            return code != null ? <UnifiedCodeChip code={code} /> : null
                          })()}
                          {r.u && <UnifiedBadges u={r.u} />}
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

                        {/* сделка ATI.SU — стадия чипом (позвоночник её не
                            описывает); остальным — ПОЗВОНОЧНИК единой системы
                            статусов с кодами 10–97 (или компактный чип свёрнутой
                            карточки) */}
                        {r.contour === 'atisu' ? (
                          <div className="mt-2">
                            <AtiStageChip r={r} />
                          </div>
                        ) : isCollapsed ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <CompactStatus r={r} />
                            {r.u && <UnifiedCodeChip code={r.u.code} />}
                          </div>
                        ) : (
                          <div className="mt-2">
                            <UnifiedSpine
                              code={r.u?.code ?? (r.contour === 'queue' ? 10 : r.contour === 'own' ? 30 : 40)}
                              track={r.contour === 'queue' ? 'queue' : r.contour === 'own' ? 'own' : 'attracted'}
                              onNodeClick={(nodeCode, nodeState) => openStage(r, nodeCode, nodeState)}
                            />
                          </div>
                        )}

                        {/* действия единой системы статусов: срыв/отмена/петли/претензия */}
                        <UnifiedActions r={r} busy={actionBusy === r.key} onAction={(row, action, payload) => void runUnifiedAction(row, action, payload)} />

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

/** плитка-слой ленты: значок + число + подпись; клик ВКЛ/ВЫКЛ слой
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
