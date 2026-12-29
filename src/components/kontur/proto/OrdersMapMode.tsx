'use client'

/**
 * «Распределение и поиск обратных рейсов» — вид «Карта» (раздел собственного транспорта).
 *
 * ОДНА карта (без колонки карточек). Сотни точек по всей стране — соседи
 * на далёком зуме сливаются в ОДИН КРУЖОК, поделённый на СЕКТОРЫ по цветам
 * с числами (как «АЭМЗ поток»); КЛИК ПО КЛАСТЕРУ — ПОПАП С КНОПКАМИ
 * ЗАЯВОК: кнопка выбирает сущность СРАЗУ, БЕЗ ПРИБЛИЖЕНИЯ; «Раскрыть
 * точки» — кружки-выборы с ЛЮБОГО зума; «Приблизить» — разделяет зумом.
 *
 *  — ВЫБОР ПО ТОЧКЕ: в городе 2+ сущностей — клик по точке раскрывает
 *    «паутинку» маленьких кружков-выборов НА САМОЙ КАРТЕ (номер + подсказка
 *    груза/заказа/фирмы): клик по кружку выбирает именно нужную сущность —
 *    текстовый список в попапе больше не нужен. Одна сущность в точке —
 *    прямой выбор кликом (как раньше).
 *  — ВЫБРАННАЯ сущность (заказ/заявка/груз/контакт) — мигающие точки её
 *    маршрута, ВСЕ ОСТАЛЬНЫЕ ТОЧКИ КАРТЫ «ТУХНУТ» до минимума (яркость
 *    15%): выбор виден сразу, карта не спорит с карточкой.
 *
 *  — ЕДИНАЯ КАТЕГОРИЯ «ATI.su»: заявки биржи и грузы площадок — ОДИН слой
 *    (один чип, один календарь), точки — ФИОЛЕТОВЫЕ: единый цвет категории
 *    (директива «обнови цвета точек ати су на фиолетовый»); способ добавления
 *    читается В КАРТОЧКЕ — бейдж категории («добавлена по API автоматически» /
 *    «добавлена пользователем» / «груз площадки — ещё не в заявках»), а не
 *    цветом точки на карте.
 *    заказы АЭМЗ — бирюзовые кружки выгрузки + зелёный значок завода «АЭ»;
 *    составы парка (выкл по умолчанию): янтарные в рейсе, изумрудный «Ф».
 *  — точки-фильтры над картой включают/выключают слои; обводка кругом/
 *    контуром фильтрует точки области; ползунок — яркость.
 *  — КАРТА СВОБОДНАЯ (Task 172, директива «карта прикручена к 1 точке —
 *    не требуется; восток не открывается и обрезан»): рамки-привязи НЕТ,
 *    панорамирование свободное, ВОСТОК ОТКРЫВАЕТСЯ (Сибирь, Дальний
 *    Восток до 180°); минимальный зум 4 — страна целиком; точки и
 *    маршруты принимаются по ВСЕЙ России (широкая рамка rf-bounds.ts);
 *    начальный вид — по точкам.
 *
 *  — ДУГИ НАПРАВЛЕНИЯ — ТОЛЬКО У ВЫБРАННЫХ ПОЛЬЗОВАТЕЛЕМ сущностей (не
 *    «все сразу»): клик по точке запоминает сущность ВВЕРХУ карты, как
 *    ЗАКЛАДКУ (чип с крестиком — открепить по желанию, «снять все» —
 *    разом); у закладки с началом и концом маршрута рисуется дуга со
 *    СТРЕЛКОЙ у конца — КУДА едет груз (активная сущность — яркая дуга с
 *    большой стрелкой), а КОНЕЦ МАРШРУТА — ТОЧКА ВЫГРУЗКИ «В»: отдельный
 *    маркер на конце дуги, виден С ЛЮБОГО зума (не кластеризуется), клик —
 *    карточка сущности (2+ дуги в одном городе — «паутинка» выбора).
 *    Выключить ВСЕ дуги — тумблер «Дуги направления»
 *    в тулбаре; закладки живут в localStorage и переживают перезагрузку.
 *    Цвет сущности закладки ВЫЧИСЛЯЕТСЯ по её роду (фикс «красная дуга»:
 *    старые закладки хранили устаревший цвет — после смены палитры дуга
 *    и «В» красились старым цветом).
 *  — ВЗЯТЫЕ С ATI.SU ЗАЯВКИ НЕ ПРОПАДАЮТ (директива «взятая заявка меняет
 *    цвет, а не исчезает»): груз площадки, взятый в заявки, ОСТАЁТСЯ на
 *    карте — точка и сущности подсвечиваются ИЗУМРУДНЫМ (C_TAKEN), в
 *    попапе/паутинке/карточке — бейдж «взята в заявки · ведёт …»; заявка
 *    биржи со source=board — та же изумрудная подсветка (мигающие точки
 *    карточки, дуга закладки, чип).
 *  — КНОПКИ «ОТКРЫТЬ В ЯНДЕКС.КАРТАХ» (как реестр заявок): точки А и Б
 *    (и промежуточные, если есть) подставляются в rtext автоматически —
 *    в плашке выбранного заказа, в карточках заявки и груза, в сделках
 *    контакта.
 *
 *  — КАРТОЧКИ-ОВЕРЛЕИ: НЕСКОЛЬКО ОТКРЫТЫХ КАРТОЧЕК ОДНОВРЕМЕННО + РАЗМЕР
 *    (директивы «можно открывать несколько карточек», «уменьшать или
 *    увеличивать размер карточки», «сворачивать мышкой и разворачивать
 *    в ширину и высоту»): клик по сущностям открывает СТОЛЬКО карточек,
 *    сколько нужно — каждая плавает независимо, перетаскивается за
 *    ручку «⋮⋮⋮» (мышь/палец) или шапку (мышь) В ПРЕДЕЛАХ рамки карты;
 *    КРАЯ И НИЖНИЕ УГЛЫ ТЯНУТСЯ МЫШЬЮ — карточка меняет ШИРИНУ и ВЫСОТУ
 *    (за левый край — правая граница на месте), содержимое АДАПТИРУЕТСЯ
 *    под размер (@container: списки и сделки встают в 2 колонки на широком
 *    развороте, при сжатии — внутренняя прокрутка); кнопка «⌃» СВОРАЧИВАЕТ
 *    карточку в строку управления (имя остаётся), повторный клик —
 *    разворачивает прежний размер; кнопки «−/+» у ручки уменьшают/увеличивают
 *    масштаб (75–150%), двойной клик по ручке возвращает её в правый
 *    верхний угол; клик по карточке поднимает её наверх стопки; фирма и
 *    история работы — у каждой карточки свои (компонент карточки тянет
 *    фирму из API самостоятельно); свернутость и ручной размер ПОМНЯТСЯ
 *    по типу карточки (в рамках вкладки — закрыли/открыли: настройки на месте).
 *
 * Назначение водителя с тягачом и прицепом на точку заказа — кнопкой
 * «Назначить состав» в реестре (режим «Список» раздела).
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction } from 'react'
import {
  Bookmark, CalendarDays, ChevronDown, ChevronUp, Circle, Expand, ExternalLink, Gavel, GripHorizontal, HandCoins, Info, Lasso, ListFilter, Loader2, Mail, MapPin, Maximize2, MoveUpRight, Phone, Pin, PinOff, RotateCcw, Route, Shrink, Sun, SunDim, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { ru } from 'react-day-picker/locale'
import { Button } from '@/components/kontur/ui/button'
import { Slider } from '@/components/ui/slider'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { PlanDealDialog } from '@/components/kontur/proto/PlanDealDialog'
import { SuRouteMiniMap } from '@/components/kontur/proto/route-mini-map'
import { useToast } from '@/hooks/use-toast'
import { resolveGeoPoint } from '@/lib/geo-point'
import { withBasePath } from '@/lib/kontur/base-path'
import { authFetch } from '@/lib/kontur/session-token'
import { BASE_CITY } from '@/lib/zone-map-data'
import { pinSize } from '@/lib/pin-scale'
import { pointInArea } from '@/lib/map-area'
import { RF_WIDE_MIN_ZOOM, inRfWide } from '@/lib/rf-bounds'
import { openAtiBackhaulSearch, openAtiLoadCardSync, atiLoadCardUrl, atiEntityCode, cityOfPoint, copyTextToClipboard } from '@/lib/kontur/atisu/ati-link'
import { OrgContactHint, fetchOrgContacts, orgKey, type OrgContactDTO } from './org-contact-hint'
import { vehicleTypeOf } from './BackhaulPanel'
import {
  AtiFilterState, atiFilterActiveCount, atiFilterActiveLabel, atiFilterPassDeal, atiFilterPassLoad,
  AtiFilterControl, AtiFilterFields, buildAtiFilterOptions,
  loadAtiFilterState, loadAtiFilterPinned, saveAtiFilterState,
} from './ati-filter-panel'
import { PIPELINE_META, PIPELINE_ORDER, dealPipelineStep, type AtiPipelineStep } from '@/lib/kontur/atisu/pipeline'
import { kmBetween } from '@/lib/kontur/planner'
import type { AtiBoardLoadDto, AtiDealDto, StateResponse } from '@/lib/kontur/client-types'

/** контакт тетради для слоя «Контакты» (поля — как в /api/contacts) */
interface ContactPointDTO {
  id: string
  name: string
  company: string
  kind: string
  phone: string
  email: string
  atiRef: string | null
  rating: number
  notes: string
  deals: { id: string; direction: string; route: string; cargo: string; amount: number | null; status: string; dealDate: string | null }[]
  dealsTotal: number
  dealsDone: number
}
import type { AtiFirmContact, AtiFirmSummary } from '@/lib/kontur/atisu/types'
import type { MapArea, ZoneMarker, ZoneMarkerItem, ZoneFlow } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const C_LOAD = '#2563eb' // погрузка (не завод) — синий
const C_BASE = '#059669' // база АЭМЗ — зелёный
const C_UNLOAD = '#0d9488' // выгрузка заказов АЭМЗ — бирюзовый (слой «Заказы»)
export const C_INTAKE = '#dc2626' // заказ из «Создать заявку» / АЭМЗ потока (добавил логист) — КРАСНЫЙ
export const C_ATI = '#8b5cf6' // ЕДИНЫЙ фиолетовый цвет категории «ATI.su»: заявки
// биржи (любыми способами — по API или руками) и грузы площадок — точки
// ОДНОГО цвета (директива «обнови цвета точек ати су на фиолетовый»);
// способ добавления читается бейджем В КАРТОЧКЕ, а не цветом точки
export const C_TAKEN = '#10b981' // ВЗЯТА в заявки (груз площадки → заявка): НЕ пропадает — изумрудная подсветка
const C_TRIP = '#f59e0b' // состав в рейсе — янтарь: занятость видна ярко
const C_FREE = '#10b981' // свободный состав на базе — изумрудный (светлее базы)
/** яркость «остальные точки» при выбранной сущности: минимум, до которого
 *  «тухнут» все обычные точки карты (выбранное — мигающие точки маршрута) */
const FOCUS_DIM = 0.15

const plural = (n: number, f: [string, string, string]): string => {
  const abs = Math.abs(n) % 100
  const d = abs % 10
  if (abs > 10 && abs < 20) return f[2]
  if (d > 1 && d < 5) return f[1]
  if (d === 1) return f[0]
  return f[2]
}

/** Заявка биржи «от людей»? (встречное/вебхук/вручную/демо; board — по API) */
const isHumanSource = (source?: string | null): boolean => source !== 'board'

/** форма оплаты заявки (коды ATI.SU → по-русски, для карточки заявки).
 *  Заявки канала заказов — cashless_vat и др.; грузы площадок — типы
 *  модели cargoes.on_boards (payment.type): with-bargaining, rate-request, auction… */
const PAYMENT_LABEL: Record<string, string> = {
  cashless_vat: 'безнал. с НДС',
  cashless: 'безнал.',
  cash: 'нал.',
  combi: 'комбинир.',
  'with-bargaining': 'с торгом',
  'without-bargaining': 'без торга',
  'rate-request': 'ставка по запросу',
  auction: 'торги',
}

/** источник заявки биржи — подпись для карточки (кто принёс заявку) */
const DEAL_SOURCE_LABEL: Record<string, string> = {
  board: 'автоматически · с закрытой площадки по API',
  webhook: 'автоматически · вебхук биржи',
  auto: 'автоматически · автоприём по расписанию',
  demo: 'демо-канал (проверка)',
  manual: 'добавил человек (встречное/вручную)',
}

/** дата «2026-12-05» → «05.12.2026» (окна погрузки и даты в карточке) */
const fmtDay = (iso?: string | null): string => {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return d && m && y ? `${d}.${m}.${y}` : iso
}

/** дата-время ISO → «05.12.2026 14:20» (кто и когда вёл заявку) */
const fmtWhen = (iso?: string | null): string =>
  iso
    ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'

/** «Открыть в Яндекс.Картах» — маршрут по точкам (как реестр заявок):
 *  точка А и точка Б (и промежуточные, если есть) подставляются в rtext
 *  автоматически; Яндекс строит автомобильный маршрут по своим дорогам */
function yandexRouteUrl(points: (string | null | undefined)[]): string {
  const clean = (s?: string | null) => (s ?? '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()
  const list = points.map(clean).filter(Boolean)
  if (list.length < 2) return ''
  return `https://yandex.ru/maps/?rtext=${list.map(encodeURIComponent).join('~')}&rtt=auto`
}

/** рейтинг-звёзды 0–5 с дробной заливкой (карточка фирмы) */
function Stars({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(100, (score / 5) * 100))
  return (
    <span className="relative inline-flex items-baseline font-mono text-xs leading-none" title={`рейтинг ${score.toFixed(1)} из 5`}>
      <span className="text-slate-300" aria-hidden>★★★★★</span>
      <span className="absolute inset-0 overflow-hidden text-amber-500" style={{ width: `${pct}%` }} aria-hidden>★★★★★</span>
    </span>
  )
}

/** «+7(906)5404888» → «+7 906 540-48-88» — телефон менеджера в читаемом виде
 *  (нормализация как на сервере; локально — карточка не тянет серверный модуль) */
function prettyPhone(raw?: string | null): string | null {
  if (!raw) return null
  const d = raw.replace(/\D/g, '')
  if (d.length === 11 && (d.startsWith('7') || d.startsWith('8'))) {
    return `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`
  }
  return raw
}

/** память вида плавающих карточек по их типу (label): свернутость и ручной
 *  размер переживают закрытие/открытие той же карточки — в рамках вкладки,
 *  без localStorage (каждый заход на платформу начинается с аккуратного
 *  угла и авто-размера) */
const CARD_UI = new Map<string, { collapsed: boolean; w: number; h: number }>()

/** пределы ручного размера карточки (px раскладки): уже — нечитаемо,
 *  шире/выше — карточка заняла бы всю карту */
const CARD_MIN_W = 240
const CARD_MIN_H = 140

/** ПЛАВАЮЩАЯ КАРТОЧКА НАД КАРТОЙ (Task 173 + развитие: НЕСКОЛЬКО карточек,
 *  РАЗМЕР МЫШЬЮ и СВЁРТКА): карточку можно ПЕРЕТАСКИВАТЬ — за ручку «⋮⋮⋮»
 *  над шапкой (мышь и палец) или прямо за шапку с кодом и бейджами (мышью;
 *  кнопки и ссылки внутри шапки перетаскивание не начинают). Двигается
 *  ТОЛЬКО В ПРЕДЕЛАХ рамки карты (кламп по родителю-контейнеру); двойной
 *  клик по ручке возвращает карточку в правый верхний угол.
 *  ТЯНУТЬ МЫШЬЮ ЗА КРАЯ И УГЛЫ — карточка меняет ШИРИНУ и ВЫСОТУ (левый
 *  край и нижние углы; за левый край ПРАВЫЯ граница остаётся на месте),
 *  размер клампится в читаемые пределы и в рамку карты; содержимое
 *  АДАПТИРУЕТСЯ под размер — карточка стала @container, дети перестраиваются
 *  (@min-[...] — списки в 2 колонки на широком развороте), при сжатии
 *  лишнее уходит во внутреннюю прокрутку. КНОПКА «⌃» СВОРАЧИВАЕТ карточку
 *  в строку управления (рядом остаётся имя карточки), повторный клик —
 *  разворачивает ПРЕЖНИЙ размер; свернутость и размер ПОМНЯТСЯ по типу
 *  карточки (в рамках вкладки). КНОПКИ «−/+» у ручки УМЕНЬШАЮТ/УВЕЛИЧИВАЮТ
 *  масштаб карточки (75–150% шагом 12.5% — растёт всё: текст, поля, кнопки;
 *  при смене масштаба карточка не выезжает за рамку — позиция переклампится).
 *  Клик по карточке (любой) поднимает её НАВЕРХ СТОПКИ — onFocus.
 *  Содержимое при перетаскивании не перерисовывается: дети — стабильные
 *  элементы, state позиции/масштаба/размера живёт внутри обёртки.
 */
function FloatingCard({ cardClass, label, name, children, onFocus }: {
  cardClass: string
  label: string
  /** короткое имя карточки в свёрнутой строке управления («ATI.su», «Контакт») */
  name?: string
  children: ReactNode
  onFocus?: () => void
}) {
  /** позиция карточки ВНУТРИ рамки карты: null — правый верхний угол */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  /** масштаб карточки (размер «−/+»): 1 — обычный, шаг 0.125, коридор 0.75–1.5 */
  const [scale, setScale] = useState(1)
  /** РУЧНОЙ РАЗМЕР (px раскладки, БЕЗ масштаба): null — авто (класс cardClass);
   *  появляется после первой тяги за край/угол, переживает свёртку */
  const [size, setSize] = useState<{ w: number; h: number } | null>(() => {
    const m = CARD_UI.get(label)
    return m && m.w >= CARD_MIN_W && m.h >= CARD_MIN_H ? { w: m.w, h: m.h } : null
  })
  /** карточка СВЁРНУТА в строку управления: содержимое скрыто, размер помнится */
  const [collapsed, setCollapsed] = useState(() => CARD_UI.get(label)?.collapsed ?? false)
  // свернутость и ручной размер помнятся по ТИПУ карточки — переживают
  // закрытие и новое открытие той же карточки в рамках вкладки
  useEffect(() => {
    CARD_UI.set(label, { collapsed, w: size?.w ?? 0, h: size?.h ?? 0 })
  }, [label, collapsed, size])
  const ref = useRef<HTMLElement | null>(null)
  /** параметры активного перетаскивания (в ref — без лишних рендеров) */
  const drag = useRef<{ dx: number; dy: number; w: number; h: number; grip: boolean } | null>(null)
  /** параметры активного изменения РАЗМЕРА мышью (в ref — без лишних рендеров):
   *  mode — за какой край/угол тянут; w0/h0/l0 — раскладочные (без масштаба)
   *  ширина/высота/левый край на старте тяги */
  const rz = useRef<{ mode: 'w' | 'e' | 's' | 'sw' | 'se'; sx: number; sy: number; w0: number; h0: number; l0: number } | null>(null)
  /** предыдущий тап по ручке: двойной тап/клик — вернуть карточку в угол
   *  (нативный dblclick не ловим: preventDefault на pointerdown гасит
   *  генерируемые браузером mouse-события — считаем два тапа сами, мышь и палец) */
  const lastTap = useRef<{ x: number; y: number; t: number } | null>(null)

  // смена масштаба: карточка не должна «уехать» за рамку карты — текущая
  // позиция переклампится под НОВЫЙ (уже отмасштабированный) размер
  useEffect(() => {
    const card = ref.current
    const wrap = card?.parentElement
    if (!card || !wrap || pos == null) return
    const r = card.getBoundingClientRect()
    const wr = wrap.getBoundingClientRect()
    setPos({
      x: Math.min(Math.max(pos.x, 0), Math.max(0, wr.width - r.width)),
      y: Math.min(Math.max(pos.y, 0), Math.max(0, wr.height - r.height)),
    })
  }, [scale])

  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    const t = e.target as HTMLElement
    // тащим за ручку «⋮⋮⋮» (мышь и палец) или за шапку — только мышью:
    // на таче шапка остаётся свободной для прокрутки карточки
    const gripHit = t.closest('[data-fc-grip]') != null
    const head = t.closest('[data-fc-drag]') != null
    if (!gripHit && !(head && e.pointerType === 'mouse')) return
    // кнопки/ссылки/поля внутри зоны захвата перетаскивание не начинают
    if (t.closest('button, a, input, textarea, select')) return
    const card = ref.current
    const wrap = card?.parentElement
    if (!card || !wrap) return
    const r = card.getBoundingClientRect()
    const wr = wrap.getBoundingClientRect()
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, grip: gripHit }
    // стартовая позиция фиксируется в state: карточка «снимается» с угла
    // и встаёт на те же экранные координаты — без визуального скачка
    setPos({ x: Math.max(0, r.left - wr.left), y: Math.max(0, r.top - wr.top) })
    e.currentTarget.setPointerCapture(e.pointerId)
    e.preventDefault()
  }

  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const card = ref.current
    const wrap = card?.parentElement
    if (!d || !card || !wrap) return
    // кнопка уже отпущена «мимо» (захват потерян) — перетаскивание закончено
    if (e.buttons === 0) { drag.current = null; return }
    const wr = wrap.getBoundingClientRect()
    // КЛАМП «В ПРЕДЕЛАХ КАРТЫ»: карточка не выезжает за рамку карты
    const x = Math.min(Math.max(e.clientX - d.dx - wr.left, 0), Math.max(0, wr.width - d.w))
    const y = Math.min(Math.max(e.clientY - d.dy - wr.top, 0), Math.max(0, wr.height - d.h))
    setPos({ x, y })
  }

  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || !d.grip) return
    // двойной тап/клик по РУЧКЕ (≤ 500 мс, ≤ 9 px) — вернуть карточку в угол
    const tap = { x: e.clientX, y: e.clientY, t: Date.now() }
    const prev = lastTap.current
    if (prev && Math.abs(tap.x - prev.x) < 9 && Math.abs(tap.y - prev.y) < 9 && tap.t - prev.t < 500) {
      lastTap.current = null
      setPos(null)
    } else {
      lastTap.current = tap
    }
  }

  // ——— ИЗМЕНЕНИЕ РАЗМЕРА МЫШЬЮ (директива «сворачивать мышкой и
  //  разворачивать в ширину и высоту»): тяга за левый/правый край, низ и
  //  оба нижних угла; за ЛЕВЫЙ край ПРАВАЯ граница остаётся на месте —
  //  двигается левая. Координаты пересчитываются в раскладочные (масштаб —
  //  только визуальный), размер клампится в читаемые пределы и в рамку
  //  карты. Ручки не начинают перетаскивание — stopPropagation на старте ———
  const rzDown = (e: ReactPointerEvent<HTMLElement>) => {
    const mode = (e.currentTarget.dataset.rz ?? '') as 'w' | 'e' | 's' | 'sw' | 'se'
    if (!mode) return
    const card = ref.current
    const wrap = card?.parentElement
    if (!card || !wrap) return
    e.stopPropagation()
    e.preventDefault()
    const r = card.getBoundingClientRect()
    const wr = wrap.getBoundingClientRect()
    // карточка «снимается» с угла на текущие координаты (как при
    // перетаскивании) — без визуального скачка, тянем от того, что видно
    const l0 = pos != null ? pos.x : (r.left - wr.left) / scale
    const t0 = pos != null ? pos.y : (r.top - wr.top) / scale
    setPos({ x: l0, y: t0 })
    rz.current = { mode, sx: e.clientX, sy: e.clientY, w0: r.width / scale, h0: r.height / scale, l0 }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const rzMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = rz.current
    const card = ref.current
    const wrap = card?.parentElement
    if (!d || !card || !wrap) return
    // кнопка уже отпущена «мимо» (захват потерян) — изменение размера закончено
    if (e.buttons === 0) { rz.current = null; return }
    const wr = wrap.getBoundingClientRect()
    // сдвиг курсора в раскладочных пикселях (масштаб — визуальный)
    const dx = (e.clientX - d.sx) / scale
    const dy = (e.clientY - d.sy) / scale
    const maxW = Math.max(CARD_MIN_W, wr.width - 10)
    const maxH = Math.max(CARD_MIN_H, wr.height - 10)
    let w = d.w0
    let h = d.h0
    // правый край (e / se): меняется только ширина
    if (d.mode === 'e' || d.mode === 'se') w = Math.min(Math.max(d.w0 + dx, CARD_MIN_W), maxW)
    // низ (s / se / sw): меняется только высота
    if (d.mode === 's' || d.mode === 'se' || d.mode === 'sw') h = Math.min(Math.max(d.h0 + dy, CARD_MIN_H), maxH)
    // левый край (w / sw): ПРАВЫЙ край на месте — двигается левая граница
    if (d.mode === 'w' || d.mode === 'sw') {
      let left = Math.min(Math.max(d.l0 + dx, 0), d.l0 + d.w0 - CARD_MIN_W)
      left = Math.max(left, d.l0 + d.w0 - maxW)
      w = d.l0 + d.w0 - left
      setPos((p) => (p ? { ...p, x: left } : p))
    }
    setSize({ w, h })
  }

  const rzUp = () => { rz.current = null }

  return (
    <aside
      ref={ref}
      className={`@container absolute z-[900] flex max-h-[calc(100%-1.25rem)] max-w-[calc(100%-1.25rem)] flex-col rounded-xl shadow-lg backdrop-blur ${pos == null ? 'right-2.5 top-2.5' : ''} ${cardClass}`}
      style={{
        ...(pos != null ? { left: pos.x, top: pos.y } : undefined),
        // РУЧНОЙ РАЗМЕР (px раскладки): в свёрнутом виде — только ширина
        // (высота карточки = строка управления), в развёрнутом — ширина+высота
        ...(size != null ? (collapsed ? { width: size.w } : { width: size.w, height: size.h }) : undefined),
        // масштаб карточки: растёт от ВЕРХНЕГО ЛЕВОГО угла — позиция (left/top)
        // и кламп согласованы: getBoundingClientRect уже возвращает размеры
        // с учётом масштаба, границы карты соблюдаются автоматически.
        // maxHeight ДЕЛЯТСЯ на масштаб: отмасштабированная карточка не должна
        // стать ВЫШЕ карты (иначе вылезет за нижнюю границу) — лишнее уходит
        // во внутреннюю прокрутку карточки
        ...(scale !== 1
          ? { transform: `scale(${scale})`, transformOrigin: 'top left', maxHeight: `calc((100% - 1.25rem) / ${scale})`, maxWidth: `calc((100% - 1.25rem) / ${scale})` }
          : undefined),
      }}
      onPointerDown={onDown}
      onPointerDownCapture={() => onFocus?.()}
      onPointerMove={onMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      aria-label={label}
    >
      {/* строка управления: СВЁРТКА «⌃» + имя карточки (в свёрнутом виде)
          слева, ручка «⋮⋮⋮» (перетащить) в центре, «−»/«+» (масштаб) справа —
          кнопки не начинают перетаскивание; строка ЗАКРЕПЛЕНА над
          содержимым и не прокручивается вместе с ним */}
      <div
        data-fc-grip
        className="mb-1 flex h-5 shrink-0 cursor-grab touch-none select-none items-center justify-between gap-1 text-slate-300 hover:text-slate-500 active:cursor-grabbing"
        title="Перетащить карточку — она двигается в пределах карты; двойной клик — вернуть в правый верхний угол"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Развернуть карточку' : 'Свернуть карточку в строку управления'}
            title={collapsed ? 'Развернуть карточку — размер вернётся прежний' : 'Свернуть карточку — останется строка управления'}
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronUp className="h-3.5 w-3.5" aria-hidden />}
          </button>
          {collapsed && name && <span className="max-w-52 truncate text-[10px] font-semibold text-slate-400">{name}</span>}
        </span>
        <GripHorizontal className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="flex h-4 w-4 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800"
            onClick={() => setScale((s) => Math.max(0.75, +(s - 0.125).toFixed(3)))}
            aria-label="Уменьшить карточку"
            title="Уменьшить карточку (минимум 75%)"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            className="flex h-4 w-4 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800"
            onClick={() => setScale((s) => Math.min(1.5, +(s + 0.125).toFixed(3)))}
            aria-label="Увеличить карточку"
            title="Увеличить карточку (максимум 150%)"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      </div>
      {/* содержимое: прокрутка — ВНУТРИ карточки, строка управления над ней;
          в свёрнутом виде скрыто. Карточка — @container: дети адаптируют
          раскладку под ширину (@min-[...] — списки в 2 колонки и т. д.) */}
      <div className={`min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin] ${collapsed ? 'hidden' : ''}`}>
        {children}
      </div>
      {/* РУЧКИ ИЗМЕНЕНИЯ РАЗМЕРА мышью — карточка разворачивается и
          сворачивается по ширине и высоте: левый край (правая граница на
          месте), правый край, низ и оба нижних угла; тяга не начинает
          перетаскивание (stopPropagation), при наведении край подсвечивается */}
      <span data-rz="w" onPointerDown={rzDown} onPointerMove={rzMove} onPointerUp={rzUp} onPointerCancel={rzUp} className="absolute inset-y-2 -left-1 z-20 w-2 cursor-ew-resize touch-none rounded-full transition-colors hover:bg-slate-400/30" title="Потянуть — ширина карточки (правый край на месте)" aria-hidden />
      <span data-rz="e" onPointerDown={rzDown} onPointerMove={rzMove} onPointerUp={rzUp} onPointerCancel={rzUp} className="absolute inset-y-2 -right-1 z-20 w-2 cursor-ew-resize touch-none rounded-full transition-colors hover:bg-slate-400/30" title="Потянуть — ширина карточки" aria-hidden />
      <span data-rz="s" onPointerDown={rzDown} onPointerMove={rzMove} onPointerUp={rzUp} onPointerCancel={rzUp} className="absolute inset-x-2 -bottom-1 z-20 h-2 cursor-ns-resize touch-none rounded-full transition-colors hover:bg-slate-400/30" title="Потянуть — высота карточки" aria-hidden />
      <span data-rz="sw" onPointerDown={rzDown} onPointerMove={rzMove} onPointerUp={rzUp} onPointerCancel={rzUp} className="absolute -bottom-1.5 -left-1.5 z-20 h-3.5 w-3.5 cursor-nesw-resize touch-none rounded-sm transition-colors hover:bg-slate-400/30" title="Потянуть — ширина и высота карточки" aria-hidden />
      <span data-rz="se" onPointerDown={rzDown} onPointerMove={rzMove} onPointerUp={rzUp} onPointerCancel={rzUp} className="absolute -bottom-1.5 -right-1.5 z-20 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-sm transition-colors hover:bg-slate-400/30" title="Потянуть — ширина и высота карточки" aria-hidden />
    </aside>
  )
}

/** одна открытая карточка над картой (директива «можно открывать несколько
 *  карточек»): стек открытых карточек — массив; key уникален по сущности */
type OpenCard =
  | { key: string; kind: 'deal' | 'board'; id: string; markerId: string; lat: number | null; lng: number | null }
  | { key: string; kind: 'contact'; id: string; markerId: string; lat: number | null; lng: number | null }

/** цвет «Светофора» фирмы — для чипа карточки (модульный уровень: нужен
 *  компоненту карточки, не только карте) */
function tfTone(tf?: string): { label: string; cls: string; dot: string } {
  switch (tf) {
    case 'Green': return { label: 'зелёный', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' }
    case 'Yellow': return { label: 'жёлтый', cls: 'bg-amber-100 text-amber-700 border-amber-200', dot: 'bg-amber-500' }
    case 'Red': return { label: 'красный', cls: 'bg-red-100 text-red-700 border-red-200', dot: 'bg-red-500' }
    default: return { label: 'нет данных', cls: 'bg-slate-100 text-slate-500 border-slate-200', dot: 'bg-slate-400' }
  }
}

/** КАРТОЧКА КОНТАКТА ТЕТРАДИ (клик по сине-циановой точке): кто, фирма,
 *  телефон (звонок tel:), почта, сделки с городами. ПЛАВАЮЩАЯ: ручка
 *  «⋮⋮⋮» над шапкой — перетащить в пределах карты (двойной клик —
 *  вернуть в угол); кнопки «−/+» у ручки меняют размер карточки.
 *  Одна из НЕСКОЛЬКИХ возможных одновременно открытых карточек. */
function ContactCardOverlay({ contact, onClose, onFocus }: { contact: ContactPointDTO; onClose: () => void; onFocus: () => void }) {
  return (
    <FloatingCard cardClass="w-[300px] border border-cyan-200 bg-white/97 p-3" label="Карточка контакта — перетащить за ручку сверху, потянуть за край — размер, стрелка — свернуть" name="Контакт" onFocus={onFocus}>
      <div data-fc-drag className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-600" aria-hidden />
            <span className="text-xs font-bold text-slate-900">{contact.name}</span>
            <span className="rounded-full bg-cyan-50 px-1.5 py-px text-[10px] font-bold text-cyan-700">контакт тетради</span>
          </div>
          <div className="mt-0.5 truncate text-[10px] text-slate-500" title={contact.notes}>{contact.company}</div>
        </div>
        <Button
          variant="ghost" size="sm"
          className="h-6 w-6 shrink-0 p-0 text-slate-400 hover:text-slate-800"
          onClick={onClose}
          title="Скрыть карточку контакта"
          aria-label="Скрыть карточку контакта"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>

      <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
          <span className="text-slate-500">телефон</span>
          <a className="font-mono font-semibold text-sky-700 hover:underline" href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`} title="Позвонить — телефон наберётся с устройства логиста">{contact.phone}</a>
          {contact.email && (
            <>
              <span className="text-slate-500">почта</span>
              <a className="truncate text-sky-700 hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a>
            </>
          )}
          <span className="text-slate-500">сделок</span>
          <span className="font-mono text-slate-800">{contact.dealsTotal} · закрыто {contact.dealsDone}</span>
          {contact.atiRef && (
            <>
              <span className="text-slate-500">АТИ-код</span>
              <span className="font-mono text-slate-800">{contact.atiRef}</span>
            </>
          )}
        </div>
      </div>

      {/* сделки контакта — города и суммы */}
      {contact.deals.length > 0 && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5">
          <div className="text-[11px] font-semibold text-slate-700">Сделки</div>
          {/* АДАПТИВ: на широком развороте карточки сделки встают в 2 колонки
              (@container-запрос по ширине карточки), на узкой — в 1 */}
          <div className="mt-1.5 grid grid-cols-1 gap-1 @min-[520px]:grid-cols-2">
            {contact.deals.slice(0, 6).map((d) => (
              <div key={d.id} className="rounded-lg border border-slate-100 bg-white px-2 py-1.5 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${d.status === 'done' ? 'bg-emerald-50 text-emerald-700' : d.status === 'refused' ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                    {d.status === 'done' ? 'заключена' : d.status === 'refused' ? 'отказ' : 'переговоры'}
                  </span>
                  {d.dealDate && <span className="text-slate-400">{d.dealDate}</span>}
                </div>
                <div className="mt-0.5 text-slate-600">
                  {d.route} · {d.cargo}
                  {d.amount != null && <span className="font-mono"> · {d.amount.toLocaleString('ru-RU')} ₽</span>}
                </div>
                {(() => {
                  // «и другие, если есть»: маршрут сделки может иметь
                  // несколько городов (А → Б → С) — все уйдут в rtext
                  const parts = String(d.route || '').split(/[→–—-]/).map((s) => s.trim()).filter(Boolean)
                  const u = yandexRouteUrl(parts)
                  return u ? (
                    <a
                      className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-sky-700 hover:underline"
                      href={u}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Маршрут этой сделки в Яндекс.Картах: все точки (А, Б и промежуточные) подставятся автоматически"
                    >
                      <Route className="h-3 w-3" aria-hidden />маршрут в Яндекс.Картах ↗
                    </a>
                  ) : null
                })()}
              </div>
            ))}
          </div>
        </div>
      )}
    </FloatingCard>
  )
}

/** КАРТОЧКА «ATI.su» (одна из НЕСКОЛЬКИХ одновременно открытых): заявка
 *  биржи и груз площадки — ОДИН вид карточки с КАТЕГОРИЕЙ добавления
 *  (бейдж в шапке; точки на карте у всех — ФИОЛЕТОВЫЕ). Фирма-грузовладелец
 *  (официальный API ATI.SU) и история работы — у КАЖДОЙ карточки СВОИ:
 *  состояние живёт в компоненте, догрузка идёт при открытии карточки,
 *  поздние ответы чужих карточек не мешают (reqId-страж на компонент).
 *
 *  Директива 2026-12-17 («проработать детальнее: важная информация для
 *  логиста, а не весь объём ненужного»):
 *   — СВОДКА ФИРМЫ СВЕРХУ: имя, рейтинг-звёзды и ЗНАЧКИ (тип — Грузовладелец,
 *     «ГосЛог», «Светофор», претензии, рекомендации) — до прокрутки;
 *   — ПОТОК-СЕТКА: при увеличении ШИРИНЫ карточки нижние блоки переносятся
 *     В БОК (@container: 1 → 2 → 3 колонки) — длинный скролл вниз исчезает;
 *   — КАРТА РЕЙСА — КВАДРАТ (дуга-стрелка П→В): клик по квадрату — на
 *     БОЛЬШУЮ карту раздела с подсветкой рейса (дуга-закладка + мигающие
 *     точки + наведение вида), шеврон разворачивает квадрат целиком;
 *   — КОНТАКТЫ МЕНЕДЖЕРОВ (официальный API firms/{id}/contacts/summary):
 *     имена, телефоны, почта — с контактом заявки и тетрадью в одном блоке;
 *   — ДЕЙСТВИЯ — все полезные кнопки РЯДОМ В ОДНОМ МЕСТЕ (тулбар с переносом).
 *  Прежние возможности: «Взять в заявки», встречное предложение, переговоры
 *  кликом по стадиям, «Открыть на ATI.SU». ПЛАВАЮЩАЯ: перетаскивание за
 *  ручку/шапку, размер за края и «−/+», двойной клик — вернуть в угол. */
function AtiCardOverlay(props: {
  /** заявка биржи (state.deals) — или null, если это груз площадки */
  deal: StateResponse['deals'][number] | null
  /** груз площадки (boards) — или null, если это заявка */
  load: AtiBoardLoadDto | null
  /** все заявки состояния — для блока «Работали ли ранее» этой же фирмы */
  deals: StateResponse['deals']
  /** связь «сделка → рейс» — чипы статуса в истории работы */
  legByDealId: Map<string, { tripId: string; status: string }>
  /** другие грузы того же города погрузки (только у груза площадки) */
  otherLoads: AtiBoardLoadDto[]
  onClose: () => void
  onFocus: () => void
  /** открыть/поднять карточку другого груза (список «Ещё грузы из …») */
  onOpenBoardLoad: (loadId: string) => void
  /** груз взят в заявки: закрыть карточку + перечитать площадку */
  onClaimed: (loadId: string) => void
  /** груз площадки УЖЕ ВЗЯТ в заявки (кем — в значении); кнопка
   *  «Взять в заявки» не нужна — бейдж «взята в заявки · ведёт …» (директива
   *  «взятая заявка не пропадает, а подсвечивается») */
  claimedBy: string | null
  /** заявка биржи ВЗЯТА с площадки (source=board): изумрудная подсветка и бейдж */
  takenDeal: boolean
  /** клик по КВАДРАТНОЙ карте рейса — показать этот рейс на БОЛЬШОЙ карте
   *  раздела: дуга-закладка + мигающие точки + наведение вида (директива
   *  «при клике по карте переносит на большую карту и делает подсветку
   *  рейса») */
  onShowOnMap: () => void
  /** город, скопированный «Открыть на ATI.SU» (подсказка в карточке) */
  atiCopiedCity: string | null
  setAtiCopiedCity: Dispatch<SetStateAction<string | null>>
  /** подсказка после «Открыть на ATI.SU» с № груза: страница груза на ATI
   *  видна только участникам площадки, аноним получает 404 «нет доступа» */
  atiLoadHint: string | null
  setAtiLoadHint: Dispatch<SetStateAction<string | null>>
  /** кто в кабинете (state.me): «Взять себе» и границы действий по закреплению */
  me: { id: string; role: 'logist' | 'admin' } | null
  /** закреплённая точка профиля — «до точки N км» в данных карточки */
  basePoint: string
  /** действие по заявке (POST /api/atisu/deals): клик по стадии = смена статуса */
  runDealAction: (what: string, body: Record<string, unknown>, okTitle: string) => Promise<{ ok: boolean; message?: string }>
  /** встречное предложение отправлено — перечитать состояние (шаг в ЖУРНАЛЕ
   *  заявки и стадии подтянутся сразу) */
  onCountered?: () => void
  /** «Назначить водителя» — диалог подбора состава поверх карты */
  onPlan: (d: StateResponse['deals'][number]) => void
  /** карточка рейса по назначенному плечу — переход в реестр раздела */
  onOpenTrip?: (tripId: string) => void
}) {
  const { deal: d, load: l, deals, legByDealId, otherLoads, onClose, onFocus, onOpenBoardLoad, onClaimed, claimedBy, takenDeal, onShowOnMap, atiCopiedCity, setAtiCopiedCity, atiLoadHint, setAtiLoadHint, me, basePoint, runDealAction, onCountered, onPlan, onOpenTrip } = props
  // ——— МИНИ-КАРТА МАРШРУТА ЭТОЙ сущности (директива «при открытии карточки
  // высвечивается рейс с карты — только именно этот — в небольшом размере»):
  // точки «П»/«В» + дуга, как на большой карте; цвет — цвет сущности
  // (взятая с площадки — изумруд, остальная категория — фиолет). Дуга —
  // ровно ЭТОТ рейс, никаких других слоёв; город без координат — подпись
  // под картой (карточка остаётся рабочей)
  const arcColor = takenDeal || claimedBy ? C_TAKEN : C_ATI
  const x = d ?? l!
  const isDeal = d != null
  const human = d ? isHumanSource(d.source) : false
  const code = atiEntityCode(x)

  // «Взять в заявки» с этой карточки — локальный флаг занятости (у каждой
  // карточки свой: несколько карточек могут брать грузы независимо)
  const [claiming, setClaiming] = useState(false)
  // занятость действий по заявке (клик по стадии/кнопки): одна за раз
  const [busy, setBusy] = useState<string | null>(null)

  // ——— ВСТРЕЧНОЕ ПРЕДЛОЖЕНИЕ (директива «можно ли встречные направлять по
  // API» — реализовано): предложить грузовладельцу СВОЮ цену по API биржи
  // (POST /api/atisu/counter-offer → cargo-counter-offers-api). Форма живёт
  // ПРЯМО В КАРТОЧКЕ: ставка (б/нал с НДС / без НДС), предоплата, дата
  // загрузки, примечание ≤512. Ставка предзаполнена ценой груза, дата —
  // окном погрузки. Груз без заявки — общая витрина (встречка доступна);
  // заявка — шаг переговоров «на что договорились» в ЖУРНАЛЕ ———
  const [counterOpen, setCounterOpen] = useState(false)
  const [counterPrice, setCounterPrice] = useState('')
  const [counterNds, setCounterNds] = useState(true)
  const [counterPrepay, setCounterPrepay] = useState('')
  const [counterNote, setCounterNote] = useState('')
  const [counterBusy, setCounterBusy] = useState(false)
  const [counterDone, setCounterDone] = useState<string | null>(null)
  const toggleCounterForm = () => {
    setCounterDone(null)
    if (counterOpen) { setCounterOpen(false); return }
    // предзаполнение: ставка груза/заявки, НДС — как в заявке (по умолчанию с НДС)
    setCounterPrice(x.rate != null ? String(Math.round(x.rate)) : '')
    setCounterNds((d?.ndsPct ?? 22) > 0)
    setCounterPrepay('')
    setCounterNote('')
    setCounterOpen(true)
  }
  const submitCounter = async () => {
    const price = Number(counterPrice.replace(/\s/g, '').replace(',', '.'))
    if (!Number.isFinite(price) || price <= 0) {
      alert('Укажите ставку встречного предложения (₽) — положительное число')
      return
    }
    setCounterBusy(true)
    try {
      const res = await authFetch('/kontur/api/atisu/counter-offer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isDeal ? { dealId: d!.id } : { loadId: l!.loadId }),
          price,
          nds: counterNds,
          ndsPercent: (d?.ndsPct ?? 22) || 22,
          ...(counterPrepay.trim() && Number.isFinite(Number(counterPrepay)) ? { prepayPercent: Number(counterPrepay) } : {}),
          ...(x.loadDateFrom ? { loadingDate: String(x.loadDateFrom).slice(0, 10) } : {}),
          ...(counterNote.trim() ? { note: counterNote.trim().slice(0, 512) } : {}),
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setCounterDone(json?.message ?? 'Встречное предложение отправлено')
      setCounterOpen(false)
      // журнал заявки и стадии обновятся немедленно (шаг «встречное предложение»)
      onCountered?.()
    } catch (e) {
      alert(`Встречное предложение не ушло: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setCounterBusy(false)
    }
  }

  // «до точки N км»: выгрузка → закреплённая точка профиля (как карточки
  // «Биржи»); для груза площадки — тоже (точка полезна заранее)
  const toBase = kmBetween(x.to, basePoint)

  // ——— линейная стадия заявки + ЧТО КЛИКАБЕЛЬНО (директива «на карточке
  // кликом можно поменять статус»): клик по чипу стадии = действие ———
  const step: AtiPipelineStep = d
    ? dealPipelineStep(d, { planned: !!legByDealId.get(d.id), legCompleted: legByDealId.get(d.id)?.status === 'completed' })
    : 'new'
  const mineOrFree = !d?.ownerId || d.ownerId === me?.id || me?.role === 'admin'
  // «Документы» — после «договорились» (preliminary); «Назначить водителя» —
  // в силе без назначенного плеча
  const docsEnabled = !!d && d.status === 'active' && d.stage === 'preliminary' && mineOrFree
  const planEnabled = !!d && d.status === 'active' && d.stage === 'full' && !legByDealId.get(d.id) && mineOrFree

  // ——— ФИРМА-грузовладелец этой карточки (официальный API ATI.SU):
  // догрузка при открытии карточки (и при смене сущности); reqId-страж
  // отбрасывает поздние ответы ПРЕДЫДУЩЕЙ догрузки ЭТОЙ же карточки.
  // Вместе с карточкой фирмы приходят МЕНЕДЖЕРЫ (contacts/summary) —
  // имена, телефоны и почта для блока «Контакты менеджеров» (директива
  // «контакты менеджеров с их номерами, почта»)
  const [firm, setFirm] = useState<AtiFirmSummary | null>(null)
  const [firmPending, setFirmPending] = useState(false)
  const [managers, setManagers] = useState<AtiFirmContact[]>([])
  const firmReqId = useRef<string | null>(null)
  const firmAtiId = d?.atiId ?? l?.atiId ?? null
  const firmNameQ = d?.carrierFirm ?? ''
  const firmCityQ = d?.from ?? l?.from ?? ''
  useEffect(() => {
    if (firmAtiId == null) return // у сущности нет кода АТИ — блок фирмы покажет «нет данных»
    const reqId = `firm-${firmAtiId}-${firmNameQ}#${Date.now()}`
    firmReqId.current = reqId
    // сброс прежних данных и индикатор догрузки — В КОЛБЭКЕ цепочки (не
    // синхронно в теле эффекта): карточка сразу показывает «данные ATI.SU…»;
    // поздние ответы предыдущей догрузки отбрасываются reqId-стражем
    Promise.resolve()
      .then(() => {
        if (firmReqId.current !== reqId) return
        setFirm(null)
        setManagers([])
        setFirmPending(true)
        // authFetch — с токеном вкладки: в iframe-превью cookie-сессии нет,
        // карточка фирмы не должна зависеть от cookie
        return authFetch(`/kontur/api/atisu/firm?atiId=${firmAtiId}${firmNameQ ? `&firm=${encodeURIComponent(firmNameQ)}` : ''}${firmCityQ ? `&city=${encodeURIComponent(firmCityQ)}` : ''}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((res: { firm: AtiFirmSummary | null; contacts?: AtiFirmContact[] }) => {
            if (firmReqId.current !== reqId) return // ответ предыдущей догрузки этой карточки
            if (res.firm) setFirm(res.firm)
            setManagers(Array.isArray(res.contacts) ? res.contacts.filter((m) => !!m?.name) : [])
          })
      })
      .catch(() => { /* сеть недоступна — блок фирмы покажет «нет данных» */ })
      .finally(() => { if (firmReqId.current === reqId) setFirmPending(false) })
  }, [firmAtiId, firmNameQ, firmCityQ])

  // ——— КВАДРАТНАЯ КАРТА РЕЙСА (директива «сделать в виде квадрата, который
  // стрелочку с рейсом открывает»): по умолчанию — квадрат с дугой-стрелкой
  // маршрута; шеврон разворачивает квадрат в широкий прямоугольник (маршрут
  // целиком); клик по квадрату — переход на БОЛЬШУЮ карту раздела с подсветкой
  const [mapWide, setMapWide] = useState(false)

  // значок «ГосЛог» — участник реестра нац. платформы: карточка фирмы
  // (демо-снимок) или груз с площадки «ГосЛог»
  const goslog = firm?.goslog === true || (l?.boardName ? /гослог/i.test(l.boardName) : false)

  // ——— история работы с фирмой ЭТОЙ карточки: последние заявки ТОЙ ЖЕ
  // организации (активные и закрытые; назначенные в рейсы видны по leg.dealId)
  // + тетрадь контактов для подсказки «Контакт организации» (категория за
  // организациями по ИНН/КПП — грузится один раз, модульный кэш общий)
  const [orgContacts, setOrgContacts] = useState<OrgContactDTO[]>([])
  useEffect(() => {
    let alive = true
    void fetchOrgContacts().then((list) => { if (alive) setOrgContacts(list) })
    return () => { alive = false }
  }, [])
  const firmHistory = useMemo(() => {
    // имя фирмы: у заявки — грузовладелец сделки; у груза площадки — из
    // карточки фирмы (официальный API), когда она догрузится
    const firmName = d?.carrierFirm ?? (l && firm ? firm.firmName : null)
    if (!firmName) return []
    const key = orgKey(firmName)
    return deals
      .filter((dd) => orgKey(dd.carrierFirm) === key && dd.id !== (d?.id ?? ''))
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  }, [d, l, firm, deals])

  return (
    <FloatingCard cardClass="w-[340px] border border-slate-200 bg-white p-3" label="Карточка ATI.su — перетащить за ручку сверху, потянуть за край — размер, стрелка — свернуть" name="ATI.su" onFocus={onFocus}>
      {/* шапка: код (№ груза биржи) + КАТЕГОРИЯ добавления (статус-точка
          + слово, как статусы реестра — без пёстрой плашки) + статус
          сущности одним чипом; внизу — разделитель, как у панелей платформы */}
      <div data-fc-drag className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
            <span className="font-mono text-xs font-bold text-slate-900">{code}</span>
            {human ? (
              <span
                className="inline-flex items-center gap-1 text-[10px] text-slate-500"
                title={`Способ добавления: ${DEAL_SOURCE_LABEL[d?.source ?? 'manual'] ?? 'вручную'} — руками пользователя (встречное предложение или вручную)`}
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" aria-hidden />добавлена пользователем
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 text-[10px] text-slate-500"
                title={`Способ добавления: ${d ? (DEAL_SOURCE_LABEL[d.source ?? 'manual'] ?? d.source) : 'автоматически · срез грузов с закрытой площадки по API'} — без участия пользователя`}
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" aria-hidden />добавлена по API
              </span>
            )}
            {isDeal ? (
              <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Заявка биржи — груз уже взят в работу платформы">заявка биржи</span>
            ) : claimedBy ? (
              <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Груз ВЗЯТ в заявки с этой площадки: не пропадает с карты — подсвечен изумрудным">
                взята в заявки · ведёт {claimedBy}
              </span>
            ) : (
              <span className="rounded-full bg-rose-50 px-1.5 py-px text-[10px] font-bold text-rose-700" title="Груз снят с закрытой площадки по API, в заявки ещё не взят">груз площадки · ещё не в заявках</span>
            )}
            {takenDeal && (
              <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Заявка создана ВЗЯТИЕМ груза с закрытой площадки ATI.SU — на карте подсвечена изумрудным и не пропадает">
                взята с площадки · не пропадает
              </span>
            )}
            {d && d.carrierRating != null && (
              <span
                className="rounded-full bg-amber-50 px-1.5 py-px text-[10px] font-bold text-amber-700"
                title="Рейтинг грузовладельца на бирже (из данных заявки)"
              >
                {d.carrierRating.toFixed(1)} ★
              </span>
            )}
          </div>
        </div>
        <Button
          variant="ghost" size="sm"
          className="h-6 w-6 shrink-0 p-0 text-slate-400 hover:text-slate-800"
          onClick={onClose}
          title="Скрыть карточку"
          aria-label="Скрыть карточку"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>

      {/* ——— СВОДКА ФИРМЫ-ГРУЗОВЛАДЕЛЬЦА для логиста (директива «отображалась
          ВАЖНАЯ информация, а не весь объём ненужной»): имя, рейтинг-звёзды и
          ЗНАЧКИ — тип (Грузовладелец), «ГосЛог», «Светофор», претензии,
          рекомендации — в самом верху, до прокрутки ——— */}
      <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2.5">
        {firmPending && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            фирма-грузовладелец: данные ATI.SU…
          </div>
        )}
        {!firmPending && !firm && (
          <div className="text-[11px] leading-snug text-slate-400">
            {d?.carrierFirm ? (
              <>
                <span className="font-semibold text-slate-600">{d.carrierFirm}</span>
                {d.carrierRating != null && <> · рейтинг из заявки <span className="font-mono font-semibold text-amber-700">{d.carrierRating.toFixed(1)} ★</span></>}
                <span className="block text-[10px]">карточка фирмы по официальному API не загрузилась</span>
              </>
            ) : (
              'карточка фирмы не загрузилась'
            )}
          </div>
        )}
        {firm && (
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-xs font-bold text-slate-900" title={firm.firmName}>{firm.firmName}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                {firm.score != null ? <Stars score={firm.score} /> : <span className="text-slate-400">—</span>}
                {firm.score != null && <span className="font-mono text-[11px] font-semibold text-slate-700">{firm.score.toFixed(1)}/5</span>}
              </span>
            </div>
            {/* ЗНАЧКИ по типу (директива «значки по типу грузовладелец, гослог,
                претензии, рекомендации»): профиль фирмы, реестр «ГосЛог»,
                «Светофор», претензии, рекомендации — чипами, как на бирже */}
            <div className="mt-1.5 flex flex-wrap gap-1">
              {firm.firmType && (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Профиль деятельности фирмы на бирже (справочник frm_types)">{firm.firmType}</span>
              )}
              {goslog && (
                <span className="rounded-full border border-blue-200 bg-blue-50 px-1.5 py-px text-[10px] font-bold text-blue-700" title="Участник реестра национальной цифровой платформы «ГосЛог»">ГосЛог</span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px text-[10px] font-bold text-slate-600" title="«Светофор» фирмы на бирже ATI.SU">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tfTone(firm.tfFirmColor).dot}`} aria-hidden />
                светофор: {tfTone(firm.tfFirmColor).label}{firm.tfHasSignals ? ' · сигналы' : ''}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Претензии фирм на бирже ATI.SU">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${(firm.claimsCount ?? 0) > 0 ? 'bg-amber-500' : 'bg-slate-300'}`} aria-hidden />
                претензии {firm.claimsCount ?? 0}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Рекомендации фирм на бирже ATI.SU">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
                рекомендации {firm.recommendationsCount ?? 0}
              </span>
              {(firm.badPartnerMentions ?? 0) > 0 && (
                <span className="rounded-full border border-red-200 bg-red-50 px-1.5 py-px text-[10px] font-bold text-red-600" title="Упоминания на форуме «Недобросовестные партнёры»">плохих {firm.badPartnerMentions}</span>
              )}
              {firm.city && (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Город фирмы">{firm.city}</span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ——— ПОТОК-СЕТКА (директива «если увеличиваю размер в ширину — элементы
          снизу переносятся В БОК, чтобы не скроллить вниз»): на узкой карточке
          блоки идут в 1 колонку (как раньше); на широком развороте — 2 колонки,
          на широком+ — 3: маршрут встаёт рядом с квадратной картой, контакты —
          рядом с реквизитами, высота прокрутки падает в разы ——— */}
      <div className="mt-2.5 grid grid-cols-1 items-start gap-x-3 gap-y-2.5 @min-[560px]:grid-cols-2 @min-[840px]:grid-cols-3">

        {/* БЛОК: маршрут и груз — общий блок ОБОИХ категорий карточки
            (мини-карта переехала в отдельный КВАДРАТ рядом, кнопки — в тулбар) */}
        <section className="min-w-0">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <Route className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          Маршрут и груз
        </div>
        <div className="mt-1 text-xs font-bold text-slate-900">
          {x.from} → {x.to}
        </div>
        <div className="text-[10px] text-slate-500">
          {x.fromRegion ?? ''}{x.fromRegion && x.toRegion ? ' → ' : ''}{x.toRegion ?? ''}
          {x.km != null && ` · ${x.km} км`}
          {` · груз № ${x.loadId.slice(0, 12)}`}
        </div>
        <div className="mt-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-1 text-[11px]">
          <span className="text-slate-500">груз</span>
          <span className="truncate font-medium text-slate-800" title={x.cargo}>{x.cargo}</span>
          <span className="text-slate-500">вес / объём</span>
          <span className="font-mono text-slate-800">{x.weightT ?? '—'} т · {x.volumeM3 ?? '—'} м³</span>
          <span className="text-slate-500" title="Требования к машине: типы кузова (справочник carTypes биржи)">требования</span>
          <span className="font-medium text-slate-800" title={x.bodies ?? undefined}>{x.bodies ?? '—'}</span>
          {(x.loadingTypes ?? undefined) && (
            <>
              <span className="text-slate-500" title="Тип загрузки (справочник loadingTypes биржи)">загрузка</span>
              <span className="text-slate-800" title={x.loadingTypes ?? undefined}>{x.loadingTypes}</span>
            </>
          )}
          {(x.lengthM != null || x.widthM != null || x.heightM != null) && (
            <>
              <span className="text-slate-500" title="Габариты груза (cargos[].sizes биржи: Д×Ш×В)">габариты</span>
              <span className="font-mono text-slate-800">{x.lengthM ?? '—'} × {x.widthM ?? '—'} × {x.heightM ?? '—'} м</span>
            </>
          )}
          {(x.koniki === true || x.roadTrain === true || x.airSuspension === true || x.teamDriving === true || x.partialLoad === true || x.roundTrip === true || (x.adr != null && x.adr > 0) || x.hydrolift === true || (x.pallets != null && x.pallets > 0) || x.tir === true || x.cmr === true || x.t1 === true || x.medicalCard === true || (x.tempFrom != null && x.tempTo != null)) && (
            <>
              <span className="text-slate-500" title="Особые условия груза из выдачи биржи (требования к машине, температура, разрешения)">условия</span>
              <span className="text-slate-800">
                {[
                  x.koniki === true ? 'коники' : null,
                  x.roadTrain === true ? 'сцепка' : null,
                  x.airSuspension === true ? 'пневмоход' : null,
                  x.teamDriving === true ? 'экипаж 2 вод.' : null,
                  x.partialLoad === true ? 'догруз' : null,
                  x.roundTrip === true ? 'кругорейс' : null,
                  x.hydrolift === true ? 'гидроборт' : null,
                  x.adr != null && x.adr > 0 ? `ADR ${x.adr}` : null,
                  x.pallets != null && x.pallets > 0 ? `${x.pallets} палет` : null,
                  x.tempFrom != null && x.tempTo != null ? `${x.tempFrom}…${x.tempTo} °C` : null,
                  x.tir === true ? 'TIR' : null,
                  x.cmr === true ? 'CMR' : null,
                  x.t1 === true ? 'T1' : null,
                  x.medicalCard === true ? 'медкнижка' : null,
                ].filter(Boolean).join(' · ')}
              </span>
            </>
          )}
          {x.payDelayDays != null && x.payDelayDays > 0 && (
            <>
              <span className="text-slate-500" title="Момент оплаты (payment_mode): отсрочка банковских дней / на выгрузке">оплата</span>
              <span className="text-slate-800">{x.payMode === 'delayed-payment' ? `отсрочка ${x.payDelayDays} б/д` : 'на выгрузке'}</span>
            </>
          )}
          {x.prepayPct != null && x.prepayPct > 0 && (
            <>
              <span className="text-slate-500">предоплата</span>
              <span className="font-mono text-slate-800">{x.prepayPct}%</span>
            </>
          )}
          <span className="text-slate-500">погрузка</span>
          <span className="font-mono text-slate-800">{fmtDay(x.loadDateFrom)}{x.loadDateTo ? `–${fmtDay(x.loadDateTo)}` : ''}</span>
          <span className="text-slate-500">ставка</span>
          <span className="font-mono font-semibold text-slate-900">
            {/* нет цены — «по запросу» (payment.type=rate-request), не пустое тире */}
            {x.rate != null
              ? `${x.rate.toLocaleString('ru-RU')} ₽`
              : x.payment === 'rate-request' ? <span className="font-normal text-slate-600">по запросу</span> : '—'}
            {x.perKm != null && <span className="font-normal text-slate-500"> · {x.perKm} ₽/км</span>}
          </span>
          <span className="text-slate-500">оплата</span>
          <span className="text-slate-800">
            {PAYMENT_LABEL[x.payment ?? ''] ?? x.payment ?? '—'}
            {d?.ndsPct != null && <span className="text-slate-500"> · НДС {d.ndsPct}%</span>}
          </span>
          {!isDeal && l!.offerCount != null && (
            <>
              <span className="text-slate-500">встречных</span>
              <span className="font-mono text-slate-800">{l!.offerCount}</span>
            </>
          )}
          {!isDeal && l!.boardName && (
            <>
              <span className="text-slate-500">площадка</span>
              <span className="truncate text-slate-800" title={l!.boardName}>{l!.boardName}</span>
            </>
          )}
          {toBase != null && (
            <>
              <span className="text-slate-500" title={`Расстояние выгрузки → закреплённая точка «${basePoint}»`}>до точки</span>
              <span className="font-mono text-slate-800">{toBase} км</span>
            </>
          )}
          {d?.ownerName && (
            <>
              <span className="text-slate-500" title="Логист, который ведёт заявку (закрепление)">ведёт</span>
              <span className="truncate font-medium text-slate-800" title={d.ownerName}>{d.ownerName}</span>
            </>
          )}
        </div>
        {/* комментарии/условия груза (директива «коментарии») */}
        {d?.comment && (
          <div className="mt-1.5 rounded-md bg-slate-50 px-2 py-1 text-[11px] leading-snug text-slate-600" title={d.comment}>
            <span className="font-semibold text-slate-500">условия: </span>{d.comment}
          </div>
        )}
        {!isDeal && l!.note && (
          <div className="mt-1.5 rounded-md bg-slate-50 px-2 py-1 text-[11px] leading-snug text-slate-600" title={l!.note}>
            <span className="font-semibold text-slate-500">примечание площадки: </span>{l!.note}
          </div>
        )}
        </div>
        </section>

        {/* БЛОК: КВАДРАТНАЯ КАРТА РЕЙСА (директива «карту переработать и сделать
            в виде квадрата, который стрелочку с рейсом открывает, и при клике
            по карте переносит на большую карту и делает подсветку рейса»):
            квадрат с дугой-стрелкой маршрута «П»→«В»; шеврон разворачивает
            квадрат в широкий прямоугольник; клик по квадрату — этот рейс на
            БОЛЬШОЙ карте раздела: дуга-закладка со стрелкой + мигающие точки
            + наведение вида (onShowOnMap) */}
        <section className="min-w-0">
          <div className={`relative overflow-hidden rounded-lg border border-slate-200 bg-white ${mapWide ? 'h-60' : 'aspect-square'}`}>
            {/* z-0 — изолирует слои Leaflet (его панели z-200…700) от
                кнопки-оверлея z-10: без этого канвас мини-карты ПЕРЕКРЫВАЕТ
                кнопку клика (клик по квадрату не доходил) */}
            <div className="absolute inset-0 z-0" title="Рейс этой карточки: погрузка «П» → выгрузка «В», дуга со стрелкой — как на большой карте раздела">
              <SuRouteMiniMap from={x.from} to={x.to} color={arcColor} height="fill" toTitle={`выгрузка: ${x.to}`} />
            </div>
            {/* клик по ВСЕМУ квадрату — переход на большую карту с подсветкой
                (мини-карта — превью: панорама и зум остаются большой карте) */}
            <button
              type="button"
              className="absolute inset-0 z-10 cursor-pointer"
              onClick={onShowOnMap}
              title="Клик — этот рейс на БОЛЬШОЙ карте раздела: дуга-стрелка закладки, мигающие точки и наведение вида"
              aria-label="Показать рейс на большой карте раздела с подсветкой"
            />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-2 bg-gradient-to-t from-white/95 via-white/70 to-transparent px-2 pb-1.5 pt-7">
              <span className="min-w-0 text-left text-[10px] font-semibold leading-tight text-slate-700">
                {x.from} → {x.to}{x.km != null ? ` · ${x.km} км` : ''}
                <span className="block text-[9px] font-normal text-slate-400">клик по квадрату — большая карта с подсветкой рейса</span>
              </span>
              <Maximize2 className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />
            </span>
            {/* стрелочка-шеврон: разворачивает квадрат в широкий прямоугольник
                (маршрут целиком) и обратно */}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setMapWide((w) => !w) }}
              className="absolute right-1.5 top-1.5 z-20 flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white/95 text-slate-500 shadow-sm hover:text-violet-700"
              title={mapWide ? 'Свернуть карту в квадрат' : 'Развернуть карту — маршрут целиком'}
              aria-label={mapWide ? 'Свернуть карту в квадрат' : 'Развернуть карту'}
            >
              {mapWide ? <Shrink className="h-3.5 w-3.5" aria-hidden /> : <Expand className="h-3.5 w-3.5" aria-hidden />}
            </button>
          </div>
        </section>

        {/* БЛОК: переговоры по заявке — стадия пайплайна и «кто и когда вёл
            заявку». КЛИК ПО ЧИПУ СТАДИИ = СМЕНА СТАТУСА (директива «на карточке
            кликом можно поменять статус»): взята → не дозвонились → связались →
            договорились → документы (в силе) → назначен состав; карточка
            РАБОЧАЯ — все шаги переговоров и передача дальше в системе, не
            выходя из карты. Контакт по заявке переехал в блок «Контакты» */}
        {d && (
        <section className="min-w-0">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          Переговоры по заявке
        </div>
        <div className="mt-1.5 space-y-1.5 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1" title="Линейный пайплайн заявки — клик по чипу меняет статус (шаг пишется в журнал)">
          {PIPELINE_ORDER.map((s, i) => {
            const meta = PIPELINE_META[s]
            const current = step === s
            const passed = PIPELINE_ORDER.indexOf(step) > i
            // клики: дозвон-стадии — шаг звонка; «в силе» — обмен документами;
            // «назначен состав» — диалог подбора; «взята»/пройденные — только показать
            const clickable =
              d.status === 'active' && mineOrFree && (
                (s === 'noanswer' || s === 'reached' || s === 'agreed') ||
                (s === 'full' && d.stage === 'preliminary')
              )
            return (
              <span key={s} className="inline-flex items-center gap-1">
                {i > 0 && <span className="text-slate-300" aria-hidden>→</span>}
                <button
                  type="button"
                  disabled={!clickable || busy != null}
                  className={`rounded-full px-1.5 py-px text-[10px] font-bold transition-colors ${
                    current ? 'bg-slate-900 text-white'
                      : passed ? 'bg-slate-100 text-slate-400'
                      : clickable ? 'bg-white text-slate-700 hover:bg-slate-800 hover:text-white border border-slate-300 cursor-pointer'
                      : 'bg-slate-100 text-slate-500'
                  } ${clickable ? '' : 'cursor-default'}`}
                  title={clickable
                    ? `Перевести заявку в «${meta.label}» — ${meta.hint} (клик)`
                    : `Стадия «${meta.label}» — ${meta.hint}`}
                  onClick={() => {
                    if (!clickable || !d) return
                    if (s === 'full') {
                      setBusy(`docs-${d.id}`)
                      void runDealAction(`docs-${d.id}`, { action: 'docs', dealId: d.id }, 'Заявка вступила в силу — документы обменяны')
                        .finally(() => setBusy(null))
                    } else {
                      setBusy(`call-${d.id}-${s}`)
                      void runDealAction(`call-${d.id}-${s}`, { action: 'call', dealId: d.id, result: s }, `Стадия: ${meta.label}`)
                        .finally(() => setBusy(null))
                    }
                  }}
                >
                  {busy === `call-${d.id}-${s}` || busy === `docs-${d.id}` ? <Loader2 className="mr-0.5 h-2.5 w-2.5 animate-spin" aria-hidden /> : null}
                  {meta.label}
                </button>
              </span>
            )
          })}
          {step === 'done' && (
            <span className="rounded-full bg-teal-600 px-1.5 py-px text-[10px] font-bold text-white" title={PIPELINE_META.done.hint}>
              {PIPELINE_META.done.label}
            </span>
          )}
          {step === 'cancelled' && (
            <span className="rounded-full bg-red-500 px-1.5 py-px text-[10px] font-bold text-white" title={PIPELINE_META.cancelled.hint}>
              {PIPELINE_META.cancelled.label}
            </span>
          )}
        </div>
        {d.status === 'cancelled' && d.cancelReason && (
          <div className="text-[10px] text-slate-500" title={d.cancelReason}>причина: {d.cancelReason}</div>
        )}
        {/* ЖУРНАЛ работы: «до кого дозвонился, с кем связался и на что
            договорился» — лента шагов в карточке на карте (те же события,
            что в «Бирже»; последние 4, свежие сверху) */}
        {d.events && d.events.length > 0 && (
          <div className="rounded-md border border-slate-100 bg-slate-50/40 px-2 py-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Журнал работы · {d.events.length}</div>
            <div className="mt-0.5 space-y-0.5">
              {d.events.slice(0, 4).map((e) => (
                <div key={e.id} className="flex gap-1.5 leading-snug">
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">{fmtWhen(e.createdAt)}</span>
                  <span className="text-[10px] text-slate-600">
                    {e.userName && <b className="text-slate-700">{e.userName} · </b>}
                    {e.kind === 'create' ? 'заявка заведена' :
                      e.kind === 'claim' ? 'взята логистом' :
                      e.kind === 'counter' ? 'встречное предложение на ATI.SU' :
                      e.kind === 'call' ? `звонок: ${e.result === 'noanswer' ? 'не дозвонился' : e.result === 'reached' ? 'связался' : 'договорился'}` :
                      e.kind === 'stage' ? `стадия → ${PIPELINE_META[(e.result ?? '') as AtiPipelineStep]?.label ?? e.result}` :
                      e.kind === 'docs' ? 'документы обменяны — в силе' :
                      e.kind === 'plan' ? 'состав назначен' :
                      e.kind === 'cancel' ? 'отказ' :
                      e.kind === 'restore' ? 'возвращена в работу' :
                      e.kind === 'note' ? 'условия' : e.kind}
                    {e.comment ? ` — ${e.comment}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500">
          <span>согласовано</span>
          <span className="font-mono">{fmtWhen(d.agreedAt)}</span>
          {d.docsAt != null && (
            <>
              <span>документы</span>
              <span className="font-mono">{fmtWhen(d.docsAt)}</span>
            </>
          )}
          <span>создал</span>
          <span>
            {d.createdByName ?? d.ownerName ?? '—'}
            {d.ownerName && d.createdByName && d.ownerName !== d.createdByName
              ? ` · ведёт ${d.ownerName}`
              : ''}
          </span>
        </div>
      </div>
      </div>
      </section>
      )}

        {/* БЛОК: ПОЛЕЗНЫЕ ДЕЙСТВИЯ — все кнопки РЯДОМ В ОДНОМ МЕСТЕ (директива
            «кнопки полезных действий поставить рядом примерно в одном месте»):
            компактный тулбар с переносом. Груз площадки (ЕЩЁ НЕ ВЗЯТ) —
            «Взять в заявки» прямо с карты; заявка — РАБОЧИЕ ШАГИ: «Взять себе»
            (закрепление), «Документы» (в силу), «Назначить водителя» (передать
            дальше — плечо рейса), «Карточка рейса»; ОБЕ категории — «Открыть
            на ATI.SU» (есть № груза → ПРЯМАЯ карточка груза на бирже
            ati.su/loads/{№ груза}, нет — биржа грузов + город погрузки в буфере) и
            «Яндекс.Карты» (маршрут по точкам) */}
        <section className="col-span-1 @min-[560px]:col-span-2 @min-[840px]:col-span-3">
        <div className="rounded-lg border border-slate-200 bg-white p-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <HandCoins className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          Полезные действия
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
        {!isDeal && !claimedBy && (
          <Button
            size="sm" className="h-8 text-[11px]"
            disabled={claiming}
            onClick={() => {
              setClaiming(true)
              authFetch('/kontur/api/atisu/boards', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'claim', loadId: l!.loadId }),
              })
                .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(new Error(e?.error?.message ?? `HTTP ${r.status}`)))))
                .then(() => {
                  // груз уйдёт с слоя площадок, заявка появится среди
                  // фиолетовых: карточка закрывается, площадка перечитывается
                  onClaimed(l!.loadId)
                })
                .catch((e: unknown) => { alert(`Не удалось взять груз: ${e instanceof Error ? e.message : String(e)}`) })
                .finally(() => setClaiming(false))
            }}
            title="Создать заявку со значком «с площадки» — заявка закрепится за вами и появится среди фиолетовых точек"
          >
            {claiming && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
            Взять в заявки
          </Button>
        )}
        {/* ВСТРЕЧНОЕ ПРЕДЛОЖЕНИЕ (директива «встречка прямо из карточки
            груза»): предложить грузовладельцу СВОЮ цену по API биржи —
            POST cargo-counter-offers. Груз площадки — общая витрина (доступно
            до взятия), заявка — шаг переговоров в журнале; для заявки без
            груза биржи (создана вручную) кнопки нет */}
        {(isDeal ? (d!.status === 'active' && mineOrFree && !!d!.loadId) : true) && (
          <Button
            size="sm" variant="outline" className="h-8 text-[11px]"
            disabled={counterBusy}
            onClick={toggleCounterForm}
            title="Предложить грузовладельцу свою цену по API ATI.SU (встречное предложение на биржу): если ставку примут — придёт приглашение на сделку"
          >
            <HandCoins className="mr-1 h-3 w-3" aria-hidden />
            {counterOpen ? 'Свернуть встречку' : 'Встречное предложение'}
          </Button>
        )}
        {/* заявка без владельца + логист — закрепить за собой (изоляция) */}
        {isDeal && me?.role === 'logist' && !d!.ownerId && d!.status === 'active' && (
          <Button
            size="sm" variant="outline" className="h-8 text-[11px]"
            disabled={busy != null}
            onClick={() => {
              setBusy(`claim-${d!.id}`)
              void runDealAction(`claim-${d!.id}`, { action: 'claim', dealId: d!.id }, 'Заявка закреплена за вами — чужим логистам она невидима')
                .finally(() => setBusy(null))
            }}
            title="Закрепление за логистом: заявка станет вашей — чужие профили её не видят"
          >
            {busy === `claim-${d!.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden /> : null}
            Взять себе
          </Button>
        )}
        {/* документы обменяны — заявка в силе (передать дальше в системе) */}
        {isDeal && docsEnabled && (
          <Button
            size="sm" variant="outline" className="h-8 text-[11px]"
            disabled={busy != null}
            onClick={() => {
              setBusy(`docs-${d!.id}`)
              void runDealAction(`docs-${d!.id}`, { action: 'docs', dealId: d!.id }, 'Заявка вступила в силу — документы обменяны')
                .finally(() => setBusy(null))
            }}
            title="Документы с грузовладельцем обменяны — заявка вступает в силу (можно назначать водителя)"
          >
            {busy === `docs-${d!.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden /> : null}
            Документы — в силу
          </Button>
        )}
        {/* заявка в силе без состава — назначить водителя: груз станет плечом рейса */}
        {isDeal && planEnabled && (
          <Button
            size="sm" className="h-8 text-[11px]"
            onClick={() => onPlan(d!)}
            title="Назначить водителя с составом — свободным составом (новый рейс) или плечом к рейсу в работе (обратка): груз передаётся дальше в систему"
          >
            Назначить водителя
          </Button>
        )}
        {/* назначенное плечо — карточка рейса в реестре раздела */}
        {isDeal && legByDealId.get(d!.id) && (
          <Button
            size="sm" variant="outline" className="h-8 text-[11px]"
            onClick={() => onOpenTrip?.(legByDealId.get(d!.id)!.tripId)}
            title="Карточка рейса в реестре раздела «Список» — поехали смотреть исполнение"
          >
            Карточка рейса — исполнение
          </Button>
        )}
        {/* Яндекс.Карты — маршрут этого рейса (переехал из блока маршрута:
            все полезные кнопки — в одном месте) */}
        {yandexRouteUrl([x.from, x.to]) && (
          <Button
            size="sm" variant="outline" className="h-8 text-[11px]"
            onClick={() => window.open(yandexRouteUrl([x.from, x.to]), '_blank', 'noopener')}
            title="Построить маршрут в Яндекс.Картах (новая вкладка): точка А (погрузка) и точка Б (выгрузка) подставятся автоматически — как кнопка реестра заявок"
          >
            <Route className="mr-1 h-3 w-3" aria-hidden />Яндекс.Карты
          </Button>
        )}
        <Button
          size="sm" variant="outline" className="h-8 text-[11px]"
          onClick={() => {
            // ПРЯМАЯ карточка груза в формате самой биржи:
            // loads.ati.su/loadinfo/{cargo_id} (UUID из выдачи API — тот же
            // формат в адресе живой страницы «подробнее о грузе»), фолбэк —
            // ati.su/loads/{№}. ВАЖНО (диагностика 25.12.2026): окно
            // открывается СИНХРОННО в стеке клика — window.open из .then()
            // после асинхронного буфера обмена попап-блокировщик молча
            // съедал, и кнопка «не работала». Буфер копируется после.
            const card = openAtiLoadCardSync(x)
            if (card.url) {
              const num = x.cargoNumber ?? x.loadId ?? ''
              const mark = `${num}|${card.opened ? 1 : 0}`
              void copyTextToClipboard(num).then((copied) => {
                setAtiLoadHint(`${mark}|${copied ? 1 : 0}`)
              })
              // буфер завис/недоступен — подсказка всё равно нужна (короткая)
              setTimeout(() => setAtiLoadHint((st) => st ?? `${mark}|0`), 700)
              setTimeout(() => setAtiLoadHint((st) => (st ?? '').startsWith(`${mark}|`) ? null : st), 15000)
              return
            }
            // Фолбэк (заявка создана вручную / груз площадки без ATI №):
            // биржа грузов — SPA, параметры адресной строки (?from=…&to=…)
            // она не читает (исследовано в ati-link.ts). Рабочий путь —
            // открыть биржу в новой вкладке и скопировать город погрузки
            // в буфер обмена — логист вставляет его в поле «Загрузка».
            const fromCity = cityOfPoint(x.from)
            void openAtiBackhaulSearch(fromCity).then(({ from, copied }) => {
              setAtiCopiedCity(copied ? from : null)
              if (copied) setTimeout(() => setAtiCopiedCity((st) => (st === from ? null : st)), 8000)
            })
          }}
          title={x.cargoNumber
            ? `Карточка груза № ${x.cargoNumber} на ATI.SU (loads.ati.su/loadinfo — прямой формат биржи) — откроется в новой вкладке, № груза скопируется в буфер. ВНИМАНИЕ: ATI.SU показывает груз только залогиненным участникам площадки — без входа будет 404 «нет доступа»`
            : `Открыть биржу грузов ATI.SU (loads.ati.su) в новой вкладке: город погрузки «${x.from}» скопируется в буфер обмена — вставьте его в поле «Загрузка» поиска на бирже (Ctrl+V)`}
        >
          <ExternalLink className="mr-1 h-3 w-3" aria-hidden />
          Открыть на ATI.SU
        </Button>
        </div>
        {atiCopiedCity && atiCopiedCity === cityOfPoint(x.from) && (
          <div className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] leading-snug text-amber-700">
            Город «{atiCopiedCity}» — в буфере обмена. Вставьте его в поле «Загрузка» на открытой бирже (Ctrl+V)
          </div>
        )}
        {(() => {
          if (!atiLoadHint || !x.cargoNumber) return null
          const parts = atiLoadHint.split('|')
          if (parts[0] !== x.cargoNumber) return null
          const opened = parts[1] === '1'
          const copied = parts[2] === '1'
          const url = atiLoadCardUrl(x)
          return (
            <div className="mt-1.5 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[10px] leading-snug text-sky-700">
              № {x.cargoNumber}{copied ? ' — в буфере обмена (вставьте в поиск на ATI.SU).' : '.'}
              {!opened && url ? (
                <>
                  {' '}Браузер заблокировал автоматическую вкладку —{' '}
                  <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-1">открыть карточку груза вручную</a>.
                </>
              ) : null}
              {' '}Если открылась ошибка «404 — нет доступа»: груз виден на ATI.SU только участникам площадки{l?.boardName ? ` «${l.boardName}»` : ''} — войдите на ATI.SU под аккаунтом фирмы-участника
            </div>
          )
        })()}
        {/* форма встречного предложения (кнопка — в тулбаре выше) */}
        {counterOpen && (
          <div className="mt-1.5 rounded-lg border border-violet-200 bg-white p-2.5">
            <div className="text-[11px] font-semibold text-slate-800">Встречное предложение на ATI.SU</div>
            <div className="mt-0.5 text-[10px] leading-snug text-slate-500" title="Встречка уходит от контакта фирмы-токена ATI.SU; если грузовладельца устроит ставка, он пришлёт приглашение на сделку">
              своя цена грузовладельцу по API биржи; устроит — придёт приглашение на сделку
            </div>
            <div className="mt-2 grid grid-cols-[max-content_1fr] items-center gap-x-2 gap-y-1.5 text-[11px]">
              <span className="text-slate-500">ставка, ₽</span>
              <input
                value={counterPrice}
                onChange={(e) => setCounterPrice(e.target.value)}
                inputMode="decimal"
                placeholder={x.rate != null ? String(Math.round(x.rate)) : 'например 95000'}
                className="h-7 w-full rounded-md border border-slate-300 bg-white px-2 font-mono text-[11px] outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
              <span className="text-slate-500">оплата</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setCounterNds(true)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${counterNds ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-100'}`}
                  title="Безналичная ставка с НДС (22%)"
                >
                  б/нал · с НДС 22%
                </button>
                <button
                  type="button"
                  onClick={() => setCounterNds(false)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${!counterNds ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-600 hover:bg-slate-100'}`}
                  title="Безналичная ставка без НДС"
                >
                  б/нал · без НДС
                </button>
              </div>
              <span className="text-slate-500" title="Процент предоплаты (0–100), необязательно">предоплата, %</span>
              <input
                value={counterPrepay}
                onChange={(e) => setCounterPrepay(e.target.value)}
                inputMode="numeric"
                placeholder="0"
                className="h-7 w-full rounded-md border border-slate-300 bg-white px-2 font-mono text-[11px] outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
              <span className="text-slate-500" title="Дата загрузки — окно погрузки груза">загрузка</span>
              <span className="font-mono text-slate-800">{x.loadDateFrom ? String(x.loadDateFrom).slice(0, 10) : '—'}{x.loadDateTo ? ` – ${String(x.loadDateTo).slice(0, 10)}` : ''}</span>
              <span className="text-slate-500">примечание</span>
              <input
                value={counterNote}
                onChange={(e) => setCounterNote(e.target.value)}
                maxLength={512}
                placeholder="необязательно · до 512 символов"
                className="h-7 w-full rounded-md border border-slate-300 bg-white px-2 text-[11px] outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <Button size="sm" className="h-7 text-[11px]" disabled={counterBusy} onClick={() => void submitCounter()}>
                {counterBusy && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
                Отправить на ATI.SU
              </Button>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-slate-500" disabled={counterBusy} onClick={() => setCounterOpen(false)}>
                отмена
              </Button>
            </div>
          </div>
        )}
        {counterDone && (
          <div className="mt-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] leading-snug text-emerald-800" title={counterDone}>
            {counterDone}
          </div>
        )}
        </div>
        </section>

        {/* БЛОК: КОНТАКТЫ МЕНЕДЖЕРОВ (директива «контакты менеджеров с их
            номерами, почта») — официальный API firms/{atiId}/contacts/summary:
            имена, рабочие/мобильные телефоны (клик — звонок) и почта (клик —
            письмо); рядом контакт по заявке и тетрадь контактов организации */}
        <section className="min-w-0">
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
              Контакты менеджеров
              {managers.length > 0 && (
                <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Менеджеры фирмы по официальному API ATI.SU (firms/contacts/summary)">
                  {managers.length} {plural(managers.length, ['менеджер', 'менеджера', 'менеджеров'])}
                </span>
              )}
            </div>
            {/* контакт по заявке — из данных биржи (у заявки) */}
            {d?.contactName && (
              <div className="mt-1.5 rounded-md border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-[11px]">
                <div className="font-semibold text-slate-800">
                  {d.contactName}
                  <span className="ml-1 font-normal text-slate-400" title="Контакт по этой заявке — из данных биржи">контакт по заявке</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  {d.contactPhone && (
                    <a className="inline-flex items-center gap-1 font-mono text-violet-700 hover:underline" href={`tel:${d.contactPhone.replace(/[^\d+]/g, '')}`} title="Позвонить — набор пойдёт с устройства логиста">
                      <Phone className="h-3 w-3" aria-hidden />{d.contactPhone}
                    </a>
                  )}
                  {d.contactEmail && (
                    <a className="inline-flex items-center gap-1 font-mono text-violet-700 hover:underline" href={`mailto:${d.contactEmail}`} title="Написать контакту по заявке">
                      <Mail className="h-3 w-3" aria-hidden />{d.contactEmail}
                    </a>
                  )}
                  {d.contactName && !d.contactPhone && !d.contactEmail && <span className="text-slate-400">телефон не указан в заявке</span>}
                </div>
              </div>
            )}
            {/* менеджеры фирмы — официальный API ATI.SU */}
            {managers.slice(0, 3).map((m) => {
              const work = prettyPhone(m.phone)
              const mob = prettyPhone(m.mobile)
              return (
                <div key={`${m.contactId}-${m.name}`} className="mt-1.5 rounded-md border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-[11px]">
                  <div className="font-semibold text-slate-800" title={m.source === 'live' ? 'Менеджер фирмы — официальный API ATI.SU' : 'демо-снимок (нет live-токена)'}>{m.name}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                    {work && (
                      <a className="inline-flex items-center gap-1 font-mono text-violet-700 hover:underline" href={`tel:${m.phone!.replace(/[^\d+]/g, '')}`} title="Позвонить — рабочий телефон менеджера">
                        <Phone className="h-3 w-3" aria-hidden />{work}
                      </a>
                    )}
                    {mob && (
                      <a className="inline-flex items-center gap-1 font-mono text-violet-700 hover:underline" href={`tel:${m.mobile!.replace(/[^\d+]/g, '')}`} title="Позвонить — мобильный менеджера">
                        <Phone className="h-3 w-3" aria-hidden />{mob}
                      </a>
                    )}
                    {m.email && (
                      <a className="inline-flex min-w-0 items-center gap-1 truncate text-violet-700 hover:underline" href={`mailto:${m.email}`} title={`Написать: ${m.email}`}>
                        <Mail className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{m.email}</span>
                      </a>
                    )}
                    {!work && !mob && !m.email && <span className="text-slate-400">контакты менеджера скрыты тарифом ATI.SU</span>}
                  </div>
                </div>
              )
            })}
            {managers.length > 3 && (
              <div className="mt-1 text-[10px] text-slate-400">и ещё {managers.length - 3} — все менеджеры: карточка фирмы на ATI.SU (ссылка в «Реквизитах»)</div>
            )}
            {/* менеджеров нет (тариф ATI.SU скрывает чужие контакты) — честная
                подпись: что делать логисту */}
            {managers.length === 0 && !d?.contactName && (
              <div className="mt-1.5 text-[11px] leading-snug text-slate-400">
                контакты фирмы закрыты тарифом ATI.SU — смотрите тетрадь контактов организации ниже и карточку фирмы на бирже
              </div>
            )}
          </div>
          {/* тетрадь контактов организации — внутренние отзывы и заказы */}
          <div className="mt-2">
            <OrgContactHint
              firmName={d?.carrierFirm ?? firm?.firmName ?? null}
              inn={firm?.inn}
              kpp={firm?.kpp}
              contacts={orgContacts}
            />
          </div>
        </section>

        {/* БЛОК: РЕКВИЗИТЫ ФИРМЫ — официальное API ATI.SU (рейтинг, «Светофор»,
            рекомендации и претензии — ЗНАЧКАМИ В СВОДКЕ вверху карточки);
            здесь — ИНН/КПП/ОГРН, город и адрес, код АТИ, ссылки */}
        <section className="min-w-0">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <Gavel className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          Реквизиты фирмы
        </div>
        {!firm && (
          <div className="mt-2 text-[11px] text-slate-400">карточка фирмы не загрузилась</div>
        )}
        {firm && (
          <div className="mt-2">
            <div className="text-[10px] text-slate-500">
              ATI.SU · код {firm.atiId} · {[firm.firmType, firm.ownership].filter(Boolean).join(' · ') || 'фирма'}
              {firm.source === 'stub' && ' · демо-снимок (нет live-токена)'}
            </div>
            <div className="mt-1.5 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-1 text-[11px]">
              <span className="text-slate-500">ИНН</span>
              <span className="font-mono text-slate-800">{firm.inn ?? '—'}</span>
              {firm.kpp && (
                <>
                  <span className="text-slate-500">КПП</span>
                  <span className="font-mono text-slate-800">{firm.kpp}</span>
                </>
              )}
              <span className="text-slate-500" title="ОГРН — государственный регистрационный номер фирмы">ОГРН</span>
              <span className="font-mono text-slate-800">{firm.ogrn ?? '—'}</span>
              <span className="text-slate-500">город</span>
              <span className="truncate text-slate-800" title={[firm.city, firm.region].filter(Boolean).join(', ')}>
                {firm.city ?? '—'}{firm.region ? `, ${firm.region}` : ''}
              </span>
              {firm.verifiedTrucks != null && (
                <>
                  <span className="text-slate-500">машин проверено</span>
                  <span className="font-mono text-slate-800">{firm.verifiedTrucks}</span>
                </>
              )}
              {firm.registrationDate && (
                <>
                  <span className="text-slate-500">на бирже с</span>
                  <span className="font-mono text-slate-800">{fmtDay(firm.registrationDate)}</span>
                </>
              )}
            </div>
            {firm.address && (
              <div className="mt-1.5 truncate text-[11px] text-slate-500" title={firm.address}>{firm.address}</div>
            )}
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {firm.infoReference && (
                <a
                  href={firm.infoReference}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:text-violet-900"
                  title="Карточка фирмы на ATI.SU (открывается на сайте биржи) — все менеджеры и отзывы"
                >
                  карточка на ATI.SU ↗
                </a>
              )}
              {firm.passportReference && (
                <a
                  href={firm.passportReference}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:text-violet-900"
                  title="Паспорт фирмы на ATI.SU (сводная карточка с отзывами)"
                >
                  паспорт фирмы ↗
                </a>
              )}
              {firm.webSite && (
                <a
                  href={firm.webSite.startsWith('http') ? firm.webSite : `https://${firm.webSite}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                  title="Сайт фирмы"
                >
                  сайт ↗
                </a>
              )}
            </div>
            <div className="mt-1 text-[10px] leading-snug text-slate-400">
              {firm.source === 'live'
                ? 'живые данные официального API биржи (GET /v1.0/firms/summary + contacts/summary)'
                : 'демо-стенд: подключите токен ATI.SU — карточка станет живой'}
            </div>
          </div>
        )}
        </div>
        </section>
        {/* БЛОК: ПОСЛЕДНИЕ 3 ЗАЯВКИ этой фирмы — работали ли ранее: свежие
            сверху (история — те же заявки, что в «АЭМЗ потоке» и разделе
            «История заказов»); статус — по связи leg.dealId с рейсами */}
        <section className="min-w-0">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Работали ли ранее
          {firmHistory.length > 0 && (
            <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-600">
              {firmHistory.length} {plural(firmHistory.length, ['заявка', 'заявки', 'заявок'])} · последние 3
            </span>
          )}
        </div>
        {firmHistory.length === 0 ? (
          <div className="mt-1.5 text-[11px] text-slate-400">первая заявка этой фирмы — истории нет</div>
        ) : (
          <div className="mt-1.5 space-y-1.5">
            {firmHistory.slice(0, 3).map((dd) => {
              const leg = legByDealId.get(dd.id)
              const chip =
                dd.status === 'cancelled'
                  ? { cls: 'bg-slate-100 text-slate-500', label: 'отменена' }
                  : leg?.status === 'completed'
                    ? { cls: 'bg-emerald-50 text-emerald-700', label: 'выполнена' }
                    : leg
                      ? { cls: 'bg-blue-50 text-blue-700', label: 'в рейсе' }
                      : { cls: 'bg-sky-50 text-sky-700', label: 'активна' }
              return (
                <div key={dd.id} className="rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-slate-800">{atiEntityCode(dd)}</span>
                    <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${chip.cls}`}>{chip.label}</span>
                    <span className="ml-auto font-mono text-[10px] text-slate-400">{fmtDay(dd.loadDateFrom ?? dd.agreedAt.slice(0, 10))}</span>
                  </div>
                  <div className="mt-0.5 text-slate-600">
                    {dd.from} → {dd.to} · {dd.cargo}
                    {dd.rate != null && <span className="font-mono"> · {dd.rate.toLocaleString('ru-RU')} ₽</span>}
                  </div>
                </div>
              )
            })}
            {firmHistory.length > 3 && (
              <div className="text-[10px] text-slate-400">и ещё {firmHistory.length - 3} — вся история: «АЭМЗ поток» и «Функции → История заказов»</div>
            )}
          </div>
        )}
        </div>
        </section>

        {/* другие грузы этого же города — только груз площадки
            (слой читается сразу); клик — ОТКРЫТЬ/ПОДНЯТЬ карточку груза
            (не заменять содержимое этой карточки — открыто несколько) */}
        {l != null && otherLoads.length > 0 && (
        <section className="min-w-0">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Ещё грузы из {l.from} · {otherLoads.length}
          </div>
          {/* АДАПТИВ: на широком развороте карточки список грузов —
              в 2 колонки (@container-запрос), на узкой — в 1 */}
          <div className="mt-1.5 grid grid-cols-1 gap-1 @min-[300px]:grid-cols-2">
            {otherLoads.slice(0, 5).map((o) => (
              <button
                key={o.loadId}
                type="button"
                className="w-full rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-left text-[11px] transition-colors hover:border-violet-300 hover:bg-violet-50/40"
                onClick={() => onOpenBoardLoad(o.loadId)}
                title="Открыть карточку этого груза (отдельной плавающей карточкой)"
              >
                <span className="font-mono font-semibold text-slate-800">{atiEntityCode(o)}</span>
                <span className="text-slate-600"> · {o.to}{o.rate != null ? ` · ${o.rate.toLocaleString('ru-RU')} ₽` : ''}</span>
              </button>
            ))}
          </div>
        </div>
        </section>
        )}
      </div>{/* конец ПОТОК-СЕТКИ — при ширине карточки блоки переносятся В БОК */}
    </FloatingCard>
  )
}

/** Слои карты — «выбрать, что отображается»: значки с точками цветов.
 *  Слоя «Контакты» (тетрадь) на карте больше НЕТ: контакт — не статус, а
 *  отдельная категория по ИНН/КПП — живёт в подвкладке «Контакты» рядом с
 *  кнопкой «Биржа», а на карточках заказов ATI.SU видна история работы с
 *  фирмой. Прежние закладки/карточки контактов закрываются безопасно
 *  (find по пустому списку → null) */
type LayerKey = 'aemz' | 'atisu' | 'fleet'
export const C_CONTACT = '#0891b2' // исторический цвет контактов тетради (закладки/карточки)
const LAYER_COLOR: Record<LayerKey, string> = { aemz: C_UNLOAD, atisu: C_ATI, fleet: C_TRIP }
// КРАТКИЕ понятные имена слоёв (бывшие: «заказы АЭМЗ», «ATI.su — заявки и
// грузы биржи», «составы парка») — подпись точки + счётчик в подсказке
const LAYER_LABEL: Record<LayerKey, string> = {
  aemz: 'Заказы',
  atisu: 'ATI.SU',
  fleet: 'Парк',
}

/** точка на карте с координатами города (агрегат) */
interface CityAgg {
  key: string
  lat: number
  lng: number
  label: string
}

/** ЗАКЛАДКА выбранной сущности (вверху карты, как ярлык браузера): клик по
 *  точке «запоминает» сущность закладкой; координаты маршрута хранятся в
 *  самой закладке — дуга направления живёт и после перезагрузки вкладки,
 *  без перечитывания слоёв. Цвет НЕ хранится — ВЫЧИСЛЯЕТСЯ по роду сущности
 *  (pinColor): старые сборки хранили в localStorage устаревшие цвета, и дуги
 *  красились ими после смены палитры (фикс «что за красная стрелка?») */
interface SuPin {
  /** уникальный ключ закладки: `<kind>-<id сущности>` */
  key: string
  kind: 'aemz' | 'deal' | 'board' | 'contact'
  /** id сущности: orderId / dealId / loadId / contactId */
  refId: string
  /** подпись чипа: номер заказа / «ATI 511907» / ФИО контакта */
  label: string
  /** маршрут в подсказке чипа («Гомель → Мозырь») */
  sub?: string
  /** категория добавления на платформу (только у сущностей ATI.su) */
  category?: 'api' | 'human'
  /** маршрут закладки: начало и конец (у контакта их нет — дуги не будет) */
  from?: { lat: number; lng: number; label: string } | null
  to?: { lat: number; lng: number; label: string } | null
}

/** закладки выбранных сущностей — localStorage (переживают перезагрузку) */
const PINS_STORE_KEY = 'kontur.ordersmap.pins.v1'

export function OrdersMapMode({
  state,
  orders,
  liveTick = 0,
  focusSu,
  onFocusSuConsumed,
  onChanged,
  onOpenTrip,
  onSuSelect,
  initialLayers,
  hiddenLayers,
}: {
  state: StateResponse
  /** заказы после табов-статусов/поиска/даты — те же, что в реестре */
  orders: StateResponse['orders']
  /** общий «пульс» платформы + события WS-шины: грузы площадок и контакты
   *  на карте — живые (клик по точке — карточка с полезными функциями) */
  liveTick?: number
  /** ЦЕЛЬ из вида «Список» (директива «список отражает карту»): строка сущности
   *  в списке — кнопка «показать на карте»: переключить вид на «Карта», открыть
   *  карточку сущности, поставить закладку (дуга) и навести вид карты на её
   *  город; ts растёт при каждом наведении (эффект ниже) */
  focusSu?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
  onFocusSuConsumed?: () => void
  /** перечитать состояние раздела (после «Взять в заявки»: заявка появится в
   *  state.deals — карточка груза сразу получит бейдж «взята», точки — изумруд) */
  onChanged?: () => void
  /** «Карточка рейса — исполнение» из карточки заявки на карте: открыть
   *  карточку назначенного рейса в реестре раздела (вид «Список») */
  onOpenTrip?: (tripId: string) => void
  /** СИНХРОНИЗАЦИЯ КАРТА ↔ СПИСОК (директива «синхронизируй их»): сущность,
   *  выбранная на карте (заказ АЭМЗ кликом по точке или верхняя открытая
   *  карточка ATI) — сообщается вверх рабочему разделу; вид «Список»
   *  подсвечивает ту же сущность строкой (кольцо + прокрутка). Выбор живёт
   *  в workspace — переживает переключение подвкладок Карты/Списка */
  onSuSelect?: (sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null) => void
  /** стартовое состояние слоёв раздела: каждый раздел теперь сам решает, что
   *  на его карте включено сразу — «Собственный транспорт» (заказы АЭМЗ),
   *  «Обратные рейсы ATI.SU» (фиолетовые точки биржи + парк). Пользователь
   *  переключает слои тумблерами как прежде — это лишь старт по умолчанию */
  initialLayers?: Partial<Record<LayerKey, boolean>>
  /** слои, НЕ относящиеся к разделу (директива «на карте отображаются
   *  элементы, которые относятся к данному разделу»): слой выключен
   *  принудительно и его тумблер/календарь скрыты — например, в «Доставке
   *  готовой продукции» нет грузов ATI.SU, а на карте обраток — заказов АЭМЗ */
  hiddenLayers?: LayerKey[]
}) {
  const { toast } = useToast()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // ——— ДУГИ НАПРАВЛЕНИЯ ДВИЖЕНИЯ (как «АЭМЗ поток»): стрелка у конца дуги
  // показывает, КУДА едет груз — от погрузки к конечной точке (выгрузке).
  // Дуги строятся У ВСЕХ ТОЧЕК с началом и концом (агрегат по парам городов);
  // тумблер в тулбаре прячет их, если они мешают обзору точек ———
  const [showDirs, setShowDirs] = useState(true)
  // что показывать на карте: заказы АЭМЗ и ЕДИНАЯ категория «ATI.su»
  // (заявки биржи + грузы площадок — один слой/чип/календарь) — ВКЛЮЧЕНЫ
  // СРАЗУ, составы парка — по желанию. Раздел задаёт свой старт слоёв
  // (initialLayers): «Собственный транспорт» — заказы, «Обратные рейсы» —
  // фиолетовые точки + парк, «ATI.SU» — только биржа
  const [show, setShow] = useState<Record<LayerKey, boolean>>({
    aemz: true, atisu: true, fleet: false, ...initialLayers,
    // скрытые слои раздела выключены принудительно и не включаются
    ...(Object.fromEntries((hiddenLayers ?? []).map((k) => [k, false])) as Partial<Record<LayerKey, boolean>>),
  })
  // список слоёв раздела: скрытые не показываются ни тумблером, ни календарём
  const layerKeys = useMemo(
    () => (Object.keys(LAYER_LABEL) as LayerKey[]).filter((k) => !(hiddenLayers ?? []).includes(k)),
    [hiddenLayers],
  )
  // инструменты карты (как «АЭМЗ поток»): обводка области и яркость слоёв
  const [drawMode, setDrawMode] = useState<'circle' | 'polygon' | null>(null)
  const [area, setArea] = useState<MapArea | null>(null)
  const [layerDim, setLayerDim] = useState(1)
  const [legendOpen, setLegendOpen] = useState(false)
  // ——— календари отображения точек: СВОЙ календарь на каждый слой, все три —
  // в ОДНОМ месте тулбара (поповер-кнопки с иконкой календаря и цветом слоя).
  // null = «все даты» (изначально — карта не пустеет); ДИАПАЗОН (от–до)
  // фильтрует точки слоя: АЭМЗ — по дате погрузки заказа, ATI.SU — по окну
  // погрузки сделки, составы — по дате погрузки текущего плеча рейса.
  // from без to — «от этого дня и дальше», to без from — «до этого дня»
  const [dateBy, setDateBy] = useState<Record<LayerKey, { from: Date | null; to: Date | null }>>({
    aemz: { from: null, to: null }, atisu: { from: null, to: null }, fleet: { from: null, to: null },
  })
  // ——— ГОРИЗОНТЫ ПЛАНИРОВАНИЯ (перенос из «Планирования парка»): быстрые
  // пресеты дат СРАЗУ ДЛЯ ВСЕХ ТРЁХ СЛОЁВ (просрочка / сегодня / завтра /
  // будущее) — пишут диапазон в календари слоёв (АЭМЗ — по дате погрузки
  // заказа, ATI.SU — по окну погрузки сделки, парк — по дате погрузки
  // текущего плеча). Точную дату или промежуток по-прежнему можно выбрать
  // календарём каждого слоя — активный горизонт вычисляется сравнением ———
  const [horizonPresets] = useState(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const tomorrow = new Date(today.getTime() + 86_400_000)
    const afterTomorrow = new Date(today.getTime() + 2 * 86_400_000)
    const yesterday = new Date(today.getTime() - 86_400_000)
    return {
      all: { from: null as Date | null, to: null as Date | null },
      overdue: { from: null as Date | null, to: yesterday },
      today: { from: today, to: today },
      tomorrow: { from: tomorrow, to: tomorrow },
      future: { from: afterTomorrow, to: null as Date | null },
    }
  })
  type HorizonKey = keyof typeof horizonPresets
  const horizonActive: HorizonKey | null = (() => {
    const eq = (r: { from: Date | null; to: Date | null }, p: { from: Date | null; to: Date | null }) =>
      (r.from?.getTime() ?? null) === (p.from?.getTime() ?? null) && (r.to?.getTime() ?? null) === (p.to?.getTime() ?? null)
    for (const key of Object.keys(horizonPresets) as HorizonKey[]) {
      const p = horizonPresets[key]
      if (eq(dateBy.aemz, p) && eq(dateBy.atisu, p) && eq(dateBy.fleet, p)) return key
    }
    return null
  })()
  const applyHorizon = (key: HorizonKey) => {
    const p = horizonPresets[key]
    setDateBy({ aemz: { ...p }, atisu: { ...p }, fleet: { ...p } })
  }
  // ——— ТИПЫ МАШИН слоя «Парк» (фильтр из «Планирования парка»): тент/реф/
  // борт/контейнеровоз… — чипы видны, когда слой «Парк» включён; пустой
  // выбор = все типы ———
  const [fleetTypes, setFleetTypes] = useState<Set<string>>(new Set())
  const toggleFleetType = (t: string) => {
    setFleetTypes((prev) => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t)
      else next.add(t)
      return next
    })
  }
  // ——— слой «Грузы площадок»: грузы закрытых площадок ATI.SU (не взятые в
  // заявки) — подвкладка «Биржа» теперь на ОДНОЙ карте. Данные — тот же API,
  // что кормит «Биржу»; координаты грузов — от биржи (fromLat/toLat).
  // Слой «Контакты» (тетрадь) с карты УБРАН: контакт — не статус, а
  // отдельная категория рядом с «Биржей»; состояние ниже — всегда пустое,
  // чтобы старые закладки/карточки контактов закрылись безопасно
  const [boardLoads, setBoardLoads] = useState<AtiBoardLoadDto[]>([])
  const [contacts, setContacts] = useState<ContactPointDTO[]>([])
  void setContacts
  // ——— ГЕО-СЛОВАРЬ ГОРОДОВ ATI.SU (DispatchAtiCity в БД, вся страна):
  // локальный справочник платформы знает ~60 городов погрузок АЭМЗ, а сделки
  // биржи ходят по всей России — города вне локального справочника (Липецк,
  // Луга…) резолвятся отсюда: точки слоя, дуги и наведение вида — как на
  // карте «Биржи». Приходит асинхронно — citiesLoaded стражит «словарь уже
  // здесь, дальше ждать нечего» ———
  const [atiCities, setAtiCities] = useState<Map<string, { lat: number; lng: number }>>(new Map())
  const [citiesLoaded, setCitiesLoaded] = useState(false)
  useEffect(() => {
    let alive = true
    // ЗАПРОСЫ С ТОКЕНОМ ВКЛАДКИ (authFetch / Authorization: Bearer): карта
    // раньше ходила «голым» fetch и жила только на cookie-сессии — в iframe-превью
    // (сторонние cookie блокируются) и при просроченной куке слой грузов получал
    // 401 и «пропадал» — заказы ATI.SU не были видны. Теперь токен вкладки идёт
    // заголовком, как у остальных панелей раздела.
    // Повтор неудачного запроса — только для сетевых сбоев/5xx (до 3 попыток):
    // холодный старт не должен опустошать слой; 401/403 повторять бессмысленно.
    const fetchJson = async <T,>(doFetch: () => Promise<Response>, tries = 3): Promise<T | null> => {
      for (let i = 0; i < tries; i++) {
        try {
          const r = await doFetch()
          if (r.ok) return (await r.json()) as T
          if (r.status === 401 || r.status === 403) return null // авторизацию повтором не починить
        } catch { /* сеть/сбой — ниже повтор */ }
        if (!alive) return null
        await new Promise((res) => setTimeout(res, 2500))
      }
      return null
    }
    // «лёгкий» запрос карты: только грузы из БД, без live-списка площадок
    // ATI и состояния канала — слой площадок приходит на карту быстрее.
    // authFetch шлёт Bearer-токен вкладки и сам ставит префикс /kontur
    fetchJson<{ loads?: AtiBoardLoadDto[] }>(() => authFetch('/kontur/api/atisu/boards?lite=1'))
      .then((j) => {
        if (alive && j?.loads) setBoardLoads(j.loads.filter((l) => !l.removedAt))
      })
    // тетрадь контактов больше НЕ запрашивается картой: слой «Контакт» убран
    // (категория живёт в подвкладке «Контакты» рядом с «Биржей»)
    // словарь городов ATI.SU — один раз с грузами: точки/дуги/наведение
    // для городов вне локального справочника (пустой ответ — деградация
    // до локальных справочников, citiesLoaded всё равно ставится — ждать нечего)
    fetchJson<{ cities?: { name: string; lat: number; lng: number }[] }>(() => authFetch('/kontur/api/atisu/cities'))
      .then((j) => {
        if (!alive) return
        if (j?.cities) {
          const m = new Map<string, { lat: number; lng: number }>()
          for (const c of j.cities) m.set(c.name.toLowerCase(), { lat: c.lat, lng: c.lng })
          setAtiCities(m)
        }
        setCitiesLoaded(true)
      })
    return () => { alive = false }
  }, [liveTick])

  /** резолв города сущности ATI.su: локальный справочник платформы → словарь
  *  городов ATI (вся страна); вне РФ или не нашлось — null (точки не будет,
  *  карточка останется рабочей). Используют слой заявок и «на карте» из списка */
  const suGeo = useCallback((point: string): { lat: number; lng: number; label: string } | null => {
    const g = resolveGeoPoint(point)
    if (g) return inRfWide(g.lat, g.lng) ? g : null
    const a = atiCities.get(point.trim().toLowerCase())
    if (a && inRfWide(a.lat, a.lng)) return { lat: a.lat, lng: a.lng, label: point }
    return null
  }, [atiCities])

  // ——— НЕСКОЛЬКО ОТКРЫТЫХ КАРТОЧЕК (директива «можно открывать несколько
  // карточек»): клик по фиолетовой точке/кружку «паутинки»/кнопке попапа
  // ОТКРЫВАЕТ карточку сущности — их может быть сколько угодно: заявка
  // биржи, груз площадки, контакт тетради — каждая карточка плавает
  // независимо (перетаскивание, размер «−/+»), своя фирма и своя история.
  // Порядок массива = СТОПКА: последний — наверху (клик по карточке
  // поднимает её наверх — onFocus). Повторный клик по той же точке —
  // закрыть её карточку (клик по чипу-закладке — снова открыть/поднять).
  // lat/lng — город точки (для мигающих маркеров выбранных сущностей
  // и затухания остальных)
  const [openCards, setOpenCards] = useState<OpenCard[]>([])
  /** открыть (или поднять наверх стопки, если уже открыта) карточку сущности */
  const openCard = useCallback((c: Omit<OpenCard, 'key'>) => {
    setOpenCards((st) => {
      const key = c.kind === 'contact' ? `contact-${c.id}` : `${c.kind}-${c.id}`
      const rest = st.filter((x) => x.key !== key)
      return [...rest, { ...c, key }]
    })
  }, [])
  /** клик по уже открытой сущности — закрыть её карточку (toggle), иначе — открыть */
  const toggleCard = useCallback((c: Omit<OpenCard, 'key'>) => {
    setOpenCards((st) => {
      const key = c.kind === 'contact' ? `contact-${c.id}` : `${c.kind}-${c.id}`
      return st.some((x) => x.key === key) ? st.filter((x) => x.key !== key) : [...st, { ...c, key }]
    })
  }, [])
  /** закрыть карточку (крестик, «Взять в заявки», исчезновение сущности) */
  const closeCard = useCallback((key: string) => setOpenCards((st) => st.filter((x) => x.key !== key)), [])
  /** поднять карточку наверх стопки (клик по карточке — она активная) */
  const focusCard = useCallback((key: string) => {
    setOpenCards((st) => {
      const i = st.findIndex((x) => x.key === key)
      if (i < 0 || i === st.length - 1) return st
      const c = st[i]
      return [...st.slice(0, i), ...st.slice(i + 1), c]
    })
  }, [])
  // ЖИВЫЕ карточки (производный фильтр, без эффекта): сущность исчезла из
  // данных — заявка закрыта, груз взят в заявки, контакт удалён из тетради —
  // её карточка не рендерится сама (в массиве может остаться, пока не
  // закрыта крестиком; сущность вернётся в данные — карточка снова видна)
  const visibleCards = useMemo(
    () => openCards.filter((c) => {
      if (c.kind === 'deal') return state.deals.some((x) => x.id === c.id)
      if (c.kind === 'board') return boardLoads.some((x) => x.loadId === c.id)
      return contacts.some((x) => x.id === c.id)
    }),
    [openCards, state.deals, boardLoads, contacts],
  )
  // активная сущность (верх стопки): её дуга — яркая с большой стрелкой,
  // её чип-закладка подсвечен; мигающие точки — у ВСЕХ открытых карточек
  const topCard = visibleCards.length > 0 ? visibleCards[visibleCards.length - 1] : null
  // ——— ВЫБОР НА КАРТЕ → В СПИСОК (директива «синхронизируй карту и список»):
  //  выбранный заказ АЭМЗ или верхняя открытая карточка ATI сообщается вверх
  //  рабочему разделу — вид «Список» подсвечивает ту же сущность строкой;
  //  ref-страж не даёт пульсам/перерендерам дёргать родителя без смены цели ———
  const suSelKey = useRef('')
  useEffect(() => {
    const sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null = topCard != null
      ? { kind: topCard.kind, id: topCard.id }
      : selectedId != null ? { kind: 'aemz', id: selectedId } : null
    const key = sel == null ? '' : `${sel.kind}:${sel.id}`
    if (key === suSelKey.current) return
    suSelKey.current = key
    onSuSelect?.(sel)
  }, [topCard, selectedId, onSuSelect])
  // город, скопированный в буфер кнопкой «Открыть на ATI.SU» (подсказка в карточке)
  const [atiCopiedCity, setAtiCopiedCity] = useState<string | null>(null)
  // подсказка «Открыть на ATI.SU»: № груза + вход на ATI — страница груза
  // видна только участникам площадки, аноним получает 404 «нет доступа»
  const [atiLoadHint, setAtiLoadHint] = useState<string | null>(null)

  // ——— РАБОЧИЕ ДЕЙСТВИЯ по заявке прямо с карты (директива «карточка берёт
  // данные ATI.su полностью, статус меняется кликом, заключили — передаём
  // дальше в системе»): действие = POST /api/atisu/deals, обновление = общий
  // onChanged (state перечитается — карточка и точки перекрасятся сами) ———
  const runDealAction = useCallback(async (what: string, body: Record<string, unknown>, okTitle: string): Promise<{ ok: boolean; message?: string }> => {
    try {
      const res = await authFetch('/kontur/api/atisu/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: okTitle, description: json?.message })
      onChanged?.()
      return { ok: true, message: json?.message as string | undefined }
    } catch (e) {
      toast({ title: 'Не получилось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }, [onChanged, toast])

  // «Назначить водителя» из карточки на карте: общий диалог подбора состава
  // (свободный состав → новый рейс; рейс в работе → груз плечом/обратка)
  const [planDeal, setPlanDeal] = useState<StateResponse['deals'][number] | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])


  // ——— ЗАКЛАДКИ ВЫБРАННЫХ СУЩНОСТЕЙ (вверху карты, как ярлыки браузера):
  // клик по точке «запоминает» сущность закладкой; закладку можно
  // открепить по желанию (крестик или «снять все»), дуги направления
  // строятся ТОЛЬКО у закладок. Хранение — localStorage: закладки
  // переживают перезагрузку вкладки ———
  const [pins, setPins] = useState<SuPin[]>(() => {
    if (typeof window === 'undefined') return []
    try {
      const raw = window.localStorage.getItem(PINS_STORE_KEY)
      const arr = raw ? JSON.parse(raw) : []
      return Array.isArray(arr)
        ? (arr as SuPin[]).filter((p) => p && typeof p.key === 'string' && typeof p.refId === 'string')
        : []
    } catch { return [] }
  })
  useEffect(() => {
    try { window.localStorage.setItem(PINS_STORE_KEY, JSON.stringify(pins)) } catch { /* приватный режим — без сохранения */ }
  }, [pins])

  // ——— ФИЛЬТРЫ «ATI.su» (кнопка рядом с календарём слоя): значения и
  // закрепление панели — localStorage («пока не открепишь» — переживает
  // перезагрузку вкладки); панель: popover при клике (раскрывается), а
  // «Закрепить» ставит её ПАНЕЛЬЮ ПОД ТУЛБАРОМ — не закрывается при клике
  // вне, пока не нажмёшь «Открепить» ———
  // ——— ФИЛЬТРЫ ATI.SU: состояние/закрепление — localStorage v3 (модуль
  //  ati-filter-panel: ПОЛНЫЙ набор биржи — география/даты/весь каталог
  //  грузов и кузовов/типы загрузки/оплата/доп. параметры/габариты/площадки) ———
  const [atiFilter, setAtiFilter] = useState<AtiFilterState>(loadAtiFilterState)
  const [atiFilterPinned, setAtiFilterPinned] = useState<boolean>(loadAtiFilterPinned)
  const [atiFilterOpen, setAtiFilterOpen] = useState(false)
  useEffect(() => {
    saveAtiFilterState(atiFilter, atiFilterPinned)
  }, [atiFilter, atiFilterPinned])
  const atiFilterN = atiFilterActiveCount(atiFilter)
  // опции списков фильтра: вся география/грузы/кузовы, которые есть в данных
  const atiFilterOptions = useMemo(
    () => buildAtiFilterOptions(state.deals, boardLoads),
    [state.deals, boardLoads],
  )
  const addPin = useCallback((p: SuPin) => {
    // закладка уже есть — ОБНОВЛЯЕМ её данные (гео мог подтянуться позже —
    // словарь городов ATI грузится асинхронно; раньше устаревший пин без
    // координат из localStorage не позволял дуге появиться при повторном
    // «на карте»), нет — добавляем в конец
    setPins((st) => {
      const i = st.findIndex((x) => x.key === p.key)
      if (i < 0) return [...st, p]
      const next = [...st]
      next[i] = p
      return next
    })
  }, [])
  const unpin = useCallback((key: string) => setPins((st) => st.filter((x) => x.key !== key)), [])

  // ФИРМА сущности ATI.su (заявка ИЛИ груз площадки — у обоих есть код АТИ
  // грузовладельца) — официальный API ATI.SU (GET /api/atisu/firm): с НЕСКОЛЬКИМИ
  // карточками состояние фирмы живёт В КОМПОНЕНТЕ каждой карточки (свой блок
  // фирмы, свой индикатор догрузки, свой страж поздних ответов) — см.
  // AtiCardOverlay ниже; здесь глобального состояния фирмы больше нет

  // заказы АЭМЗ — слой точек по умолчанию (ATI-заказы приходят через слой
  // биржи: их сделки остаются в state.deals); календарь слоя режет по
  // диапазону дат погрузки заказа (loadDatePlan, ISO)
  const aemzOrders = useMemo(() => {
    const r = dateBy.aemz
    if (!r.from && !r.to) return orders.filter((o) => o.source !== 'api')
    const dayMs = 86400000
    return orders.filter((o) => {
      if (o.source === 'api' || !o.loadDatePlan) return false
      const ts = new Date(o.loadDatePlan).getTime()
      if (Number.isNaN(ts)) return false
      return (!r.from || ts >= r.from.getTime()) && (!r.to || ts < r.to.getTime() + dayMs)
    })
  }, [orders, dateBy.aemz])
  const selected = aemzOrders.find((o) => o.id === selectedId) ?? null

  // рейсы с плечами по сделкам (назначенные — «работа с фирмой шла»):
  // передаётся в каждую карточку ATI.su для чипа «в рейсе/выполнена»
  const legByDealId = useMemo(() => {
    const m = new Map<string, { tripId: string; status: string }>()
    for (const t of state.trips) {
      for (const l of t.legs) {
        if (l.dealId && l.status !== 'cancelled') m.set(l.dealId, { tripId: t.id, status: l.status })
      }
    }
    return m
  }, [state.trips])

  /** привязка заказа: погрузка — координата города погрузки (для завода —
   *  база АЭМЗ: «погрузка всегда на заводе»), выгрузка — координата города */
  const geoOf = useMemo(() => {
    const loads = new Map<string, CityAgg | null>()
    const unloads = new Map<string, CityAgg | null>()
    for (const o of aemzOrders) {
      if (!loads.has(o.id)) {
        const g = o.loadPoint ? resolveGeoPoint(o.loadPoint) : null
        loads.set(o.id, g ? { key: `L${g.lat},${g.lng}`, lat: g.lat, lng: g.lng, label: g.label } : null)
      }
      if (!unloads.has(o.id)) {
        const g = resolveGeoPoint(o.unloadPoint)
        unloads.set(o.id, g ? { key: `U${g.lat},${g.lng}`, lat: g.lat, lng: g.lng, label: g.label } : null)
      }
    }
    return { loads, unloads }
  }, [aemzOrders])

  /** точки-агрегаты заказов АЭМЗ: погрузка (завод — база АЭМЗ) и выгрузка.
   *  ids/orders — заказы города: КЛИК по бирюзовой точке с 2+ заказами —
   *  «паутинка» выбора на карте (кружок у каждого заказа), один заказ —
   *  плашка выбранного заказа (мигающие точки, яркая дуга, Яндекс.Карты) */
  const cities = useMemo(() => {
    type CityOrders = { agg: CityAgg; n: number; samples: string[]; ids: string[]; orders: StateResponse['orders']; intakeN: number }
    const loadBy = new Map<string, CityOrders>()
    const unloadBy = new Map<string, CityOrders>()
    const miss: string[] = []
    for (const o of aemzOrders) {
      const fromIntake = o.source === 'intake'
      const l = geoOf.loads.get(o.id)
      if (l) {
        const cur = loadBy.get(l.key) ?? { agg: l, n: 0, samples: [] as string[], ids: [] as string[], orders: [] as StateResponse['orders'], intakeN: 0 }
        cur.n += 1
        cur.intakeN += fromIntake ? 1 : 0
        if (cur.samples.length < 8) cur.samples.push(fromIntake ? `${o.number} · из «Создать заявку»` : o.number)
        cur.ids.push(o.id)
        cur.orders.push(o)
        loadBy.set(l.key, cur)
      } else if (o.loadPoint) miss.push(`погрузка: ${o.loadPoint}`)
      const u = geoOf.unloads.get(o.id)
      if (u) {
        const cur = unloadBy.get(u.key) ?? { agg: u, n: 0, samples: [] as string[], ids: [] as string[], orders: [] as StateResponse['orders'], intakeN: 0 }
        cur.n += 1
        cur.intakeN += fromIntake ? 1 : 0
        if (cur.samples.length < 8) cur.samples.push(fromIntake ? `${o.number} · из «Создать заявку»` : o.number)
        cur.ids.push(o.id)
        cur.orders.push(o)
        unloadBy.set(u.key, cur)
      } else if (o.unloadPoint) miss.push(`выгрузка: ${o.unloadPoint}`)
    }
    return { loadBy, unloadBy, miss }
  }, [aemzOrders, geoOf])

  // ——— ЕДИНАЯ КАТЕГОРИЯ «ATI.su»: заявки биржи ПОСЛЕ КАЛЕНДАРЯ слоя и
  // ФИЛЬТРОВ (панель рядом с календарём) ———
  // один список и для точек-агрегатов, и для дуг направления: календарь
  // (окно погрузки loadDateFrom..loadDateTo) не считается дважды
  const atiDeals = useMemo(() => {
    const r = dateBy.atisu
    const byDate = r.from || r.to
      ? state.deals.filter((d) => {
        if (d.status === 'cancelled') return false
        // сделка видна, если её окно погрузки ПЕРЕСЕКАЕТСЯ с диапазоном от–до;
        // пустой край — без ограничения; без даты — остаётся (не прятать работу)
        if (!d.loadDateFrom) return true
        const from = new Date(d.loadDateFrom).getTime()
        const to = d.loadDateTo ? new Date(d.loadDateTo).getTime() : from
        const selFrom = r.from ? r.from.getTime() : -Infinity
        const selTo = r.to ? r.to.getTime() + 86400000 : Infinity
        return from < selTo && to + 86400000 > selFrom
      })
      : state.deals.filter((d) => d.status !== 'cancelled')
    // фильтры панели: пустые значения пропускают всё (как без фильтра)
    return byDate.filter((d) => atiFilterPassDeal(d, atiFilter))
  }, [state.deals, dateBy.atisu, atiFilter])

  // ——— ГРУЗЫ ПЛОЩАДОК, ВЗЯТЫЕ В ЗАЯВКИ (директива «взятая заявка меняет цвет,
  // а не исчезает»): активные сделки с loadId — груз ОСТАЁТСЯ на карте
  // (изумрудная подсветка), Maps<loadId → кто ведёт> — для бейджа в карточке —
  const claimedByLoad = useMemo(() => {
    const m = new Map<string, string>()
    for (const d of state.deals) {
      if (d.status === 'active' && d.loadId) m.set(d.loadId, d.ownerName ?? 'логистом')
    }
    return m
  }, [state.deals])
  /** заявки биржи, пришедшие ВЗЯТИЕМ груза с площадки (source=board): их
   *  подсветка на карте/в карточке — изумрудная C_TAKEN, как у груза */
  const boardDealIds = useMemo(
    () => new Set(state.deals.filter((d) => d.source === 'board' && d.status === 'active').map((d) => d.id)),
    [state.deals],
  )

  /** цвет сущности — ВЫЧИСЛЯЕТСЯ по её роду и состоянию (НЕ хранится в
   *  закладке: устаревшие цвета localStorage больше не красят дуги и «В»):
   *  заказ АЭМЗ — синий, заказ из «Создать заявку» — КРАСНЫЙ, контакт —
   *  циановый, биржа — фиолетовый, а ВЗЯТЫЕ с площадки сущности — ИЗУМРУДНЫЕ
   *  (подсветка вместо исчезновения) */
  const pinColor = useCallback((p: Pick<SuPin, 'kind' | 'refId'>): string => {
    if (p.kind === 'aemz') {
      // заказ из «Создать заявку» / АЭМЗ потока — красная дуга закладки
      const o = aemzOrders.find((row) => row.id === p.refId)
      return o?.source === 'intake' ? C_INTAKE : C_LOAD
    }
    if (p.kind === 'contact') return C_CONTACT
    if (p.kind === 'board') return claimedByLoad.has(p.refId) ? C_TAKEN : C_ATI
    return boardDealIds.has(p.refId) ? C_TAKEN : C_ATI
  }, [claimedByLoad, boardDealIds, aemzOrders])

  // ——— грузы площадок ПОСЛЕ КАЛЕНДАРЯ и ФИЛЬТРОВ — ВКЛЮЧАЯ ВЗЯТЫЕ
  // В ЗАЯВКИ (взятые НЕ пропадают: подсвечиваются изумрудным; фильтр
  // «только не взятые» скрывает их осознанно — в этом его смысл) ———
  // (тот же список питает точки-агрегаты и дуги направления)
  const boardLive = useMemo(() => {
    const r = dateBy.atisu
    const dayMs = 86400000
    return boardLoads.filter((l) => {
      if (l.removedAt) return false
      if ((r.from || r.to) && l.loadDateFrom) {
        const from = new Date(l.loadDateFrom).getTime()
        const to = l.loadDateTo ? new Date(l.loadDateTo).getTime() : from
        const selFrom = r.from ? r.from.getTime() : -Infinity
        const selTo = r.to ? r.to.getTime() + dayMs : Infinity
        if (!(from < selTo && to + dayMs > selFrom)) return false
      }
      // фильтры панели (в т.ч. «только не взятые» — по loadId активных заявок)
      if (!atiFilterPassLoad(l, atiFilter, claimedByLoad)) return false
      return true
    })
  }, [boardLoads, dateBy.atisu, atiFilter, claimedByLoad])

  /** ——— слой «ATI.su» (заявки биржи): активные сделки точками погрузки/
   *  выгрузки (агрегат по городам). КЛИК ПО ТОЧКЕ с 2+ заявками — «паутинка»
   *  выбора НА КАРТЕ (кружок-сущность у каждой заявки, цвет — способ
   *  добавления — бейджем в карточке, не цветом точки);
   *  выбор заявки — боковая карточка: заявка + фирма по официальному API
   *  (GET /api/atisu/firm → рейтинг, «Светофор», ИНН) + история работы */
  const atiAgg = useMemo(() => {
    type RoleAgg = {
      human: { n: number; samples: string[] }
      api: { n: number; samples: string[] }
      firms: string[] // имена грузовладельцев города (для попапа и демо-подсказки)
      dealIds: string[] // id сделок точки (клик — карточка заявки из state.deals)
      dealAtiIds: number[] // коды АТИ грузов (клик — карточка фирмы грузовладельца)
      items: ZoneMarkerItem[] // сущности точки для «паутинки» выбора (цвет — способ добавления)
    }
    const byCity = new Map<string, { lat: number; lng: number; label: string; from: RoleAgg | null; to: RoleAgg | null }>()
    const noGeo = new Set<string>()
    const outOfRf = new Set<string>()
    const geoOf = (point: string) => {
      const g = resolveGeoPoint(point)
      if (g) {
        if (!inRfWide(g.lat, g.lng)) { outOfRf.add(g.label); return null }
        return g
      }
      // города нет в локальном справочнике — словарь городов ATI (вся страна):
      // сделки биржи ходят по всей России, а не только по географии погрузок АЭМЗ
      const a = atiCities.get(point.trim().toLowerCase())
      if (!a) { noGeo.add(point); return null }
      if (!inRfWide(a.lat, a.lng)) { outOfRf.add(point); return null }
      return { lat: a.lat, lng: a.lng, label: point }
    }
    const add = (role: 'from' | 'to', deal: { point: string; kind: 'human' | 'api'; sample: string; firm: string; dealId: string; atiId: number | null; shortId: string; cargo: string; taken: boolean }) => {
      const g = geoOf(deal.point)
      if (!g) return
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, from: null as RoleAgg | null, to: null as RoleAgg | null }
      const agg = cur[role] ?? { human: { n: 0, samples: [] as string[] }, api: { n: 0, samples: [] as string[] }, firms: [] as string[], dealIds: [] as string[], dealAtiIds: [] as number[], items: [] as ZoneMarkerItem[] }
      agg[deal.kind].n += 1
      if (agg[deal.kind].samples.length < 6) agg[deal.kind].samples.push(deal.taken ? `${deal.sample} · ВЗЯТА с площадки` : deal.sample)
      if (!agg.firms.includes(deal.firm) && agg.firms.length < 6) agg.firms.push(deal.firm)
      if (!agg.dealIds.includes(deal.dealId)) agg.dealIds.push(deal.dealId)
      if (deal.atiId != null && !agg.dealAtiIds.includes(deal.atiId)) agg.dealAtiIds.push(deal.atiId)
      // сущность для «паутинки» выбора: клик по кружку — карточка именно
      // этой заявки; payload — как у маркера (dealId + код АТИ + фирма + город);
      // ВЗЯТАЯ с площадки — изумрудный кружок (подсветка вместо исчезновения)
      if (deal.atiId != null && !agg.items.some((x) => x.id === deal.dealId)) {
        agg.items.push({
          id: deal.dealId,
          label: deal.shortId,
          sub: `${deal.cargo} · ${deal.kind === 'human' ? 'добавил пользователь' : 'через API'} · ${deal.firm}${deal.taken ? ' · ВЗЯТА с площадки' : ''}`,
          color: deal.taken ? C_TAKEN : C_ATI,
          payload: JSON.stringify({ dealId: deal.dealId, atiId: deal.atiId, firm: deal.firm, city: g.label }),
        })
      }
      cur[role] = agg
      byCity.set(g.label, cur)
    }
    for (const d of atiDeals) {
      const kind: 'human' | 'api' = isHumanSource(d.source) ? 'human' : 'api'
      const shortId = atiEntityCode(d)
      const sample = `${shortId} · ${kind === 'human' ? 'от людей' : 'по API'} · ${d.cargo}`
      // заявка ВЗЯТА с площадки — изумрудная подсветка (не пропадает)
      const taken = d.source === 'board'
      // фирма сделки — для попапа и подсказки демо-карточке (atiId груза ≠ код
      // фирмы; в демо-снимке имя грузовладельца подставится с карты)
      const rec = {
        point: String(d.from),
        kind,
        sample,
        firm: String(d.carrierFirm || 'грузовладелец не указан'),
        dealId: d.id,
        atiId: d.atiId != null ? Number(d.atiId) : null,
        shortId,
        cargo: d.cargo,
        taken,
      }
      add('from', rec)
      add('to', { ...rec, point: String(d.to) })
    }
    return { byCity, noGeo: noGeo.size, outOfRf: outOfRf.size, total: atiDeals.length }
  }, [atiDeals, atiCities])

  /** ——— слой «Грузы площадок» (внутри категории «ATI.su»): все ЖИВЫЕ грузы
 *  закрытых площадок по городам погрузки — ВКЛЮЧАЯ ВЗЯТЫЕ в заявки («взятая заявка
 *  меняет цвет, а не исчезает»: взятые — ИЗУМРУДНАЯ подсветка + бейдж
 *  «взята в заявки», НЕ пропадают). В городе
   *  2+ грузов — КЛИК раскрывает «паутинку» выбора на карте: каждый кружок —
   *  свой груз, клик — карточка груза с «Взять в заявки» ——— */
  const boardAgg = useMemo(() => {
    const byCity = new Map<string, { lat: number; lng: number; label: string; loads: AtiBoardLoadDto[] }>()
    const noGeo = new Set<string>()
    const outOfRf = new Set<string>()
    const geoOf = (lat: number | null, lng: number | null, fallback: string): { lat: number; lng: number; label: string } | null => {
      if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
        if (!inRfWide(lat, lng)) { outOfRf.add(fallback); return null }
        return { lat, lng, label: fallback }
      }
      // запасной путь — старый справочник по названию города
      const g = resolveGeoPoint(fallback)
      if (!g) { noGeo.add(fallback); return null }
      if (!inRfWide(g.lat, g.lng)) { outOfRf.add(g.label); return null }
      return g
    }
    let total = 0
    for (const l of boardLive) {
      // точка погрузки (фиолетовая, как все ATI.su) — по fromLat; выгрузку груза в слой не
      // добавляем: карта читается по «откуда набираем грузы» (карточка груза
      // показывает и «куда»; дуга направления показывает «куда» на карте)
      const g = geoOf(l.fromLat, l.fromLng, l.from)
      if (!g) continue
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, loads: [] as AtiBoardLoadDto[] }
      cur.loads.push(l)
      byCity.set(g.label, cur)
      total += 1
    }
    return { byCity, noGeo: noGeo.size, outOfRf: outOfRf.size, total }
  }, [boardLive])

  /** ——— слой «Составы парка»: в рейсе (текущее плечо → точка выгрузки) и
   *  свободные (на базе) — занятость парка видна ярко до назначения ——— */
  const fleet = useMemo(() => {
    // календарь слоя: рейс виден, если дата погрузки его текущего плеча
    // (leg.loadDatePlan, ISO) попадает в выбранный диапазон от–до
    // (пустой край — без ограничения); null/null — все даты;
    // ТИП МАШИНЫ (фильтр из «Планирования парка»): выбраны типы прицепа —
    // показываем только составы этих типов
    const dayMs = 86400000
    const r = dateBy.fleet
    const activeTrips = state.trips.filter((t) => {
      if (t.status !== 'active') return false
      if (fleetTypes.size > 0 && !fleetTypes.has(vehicleTypeOf(t))) return false
      if (!r.from && !r.to) return true
      const legs = [...t.legs].sort((a, b) => a.seq - b.seq)
      const cur = legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? legs[legs.length - 1]
      if (!cur?.loadDatePlan) return false
      const ts = new Date(cur.loadDatePlan).getTime()
      if (Number.isNaN(ts)) return false
      return (!r.from || ts >= r.from.getTime()) && (!r.to || ts < r.to.getTime() + dayMs)
    })
    // текущее плечо рейса: первое незавершённое (иначе — последнее): его
    // выгрузка и есть «куда сейчас едет состав»
    const destOf = (t: StateResponse['trips'][number]): string | null => {
      const legs = [...t.legs].sort((a, b) => a.seq - b.seq)
      if (legs.length === 0) return null
      const cur = legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? legs[legs.length - 1]
      return cur.unloadPoint ?? cur.loadPoint ?? null
    }
    const byCity = new Map<string, { lat: number; lng: number; label: string; trips: StateResponse['trips'] }>()
    const noGeo: string[] = []
    for (const t of activeTrips) {
      const dest = destOf(t)
      if (!dest) continue
      const g = resolveGeoPoint(dest)
      if (!g) { noGeo.push(dest); continue }
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, trips: [] as StateResponse['trips'] }
      cur.trips.push(t)
      byCity.set(g.label, cur)
    }
    // свободные составы: активные водители без активного рейса — на базе
    const freeDrivers = state.drivers.filter(
      (d) => d.status === 'active' && !activeTrips.some((t) => t.driverId === d.id),
    )
    return { activeTrips, freeDrivers, byCity, noGeo }
  }, [state.trips, state.drivers, dateBy.fleet, fleetTypes])


  /** маркеры слоёв: точки агрегируются по городам, кружки одного города
   *  раскладываются в ряд по своим размерам (крупный не наезжает на соседа) */
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    const inArea = (lat: number, lng: number): boolean => !area || pointInArea(lat, lng, area)
    const ROW_GAP = 6

    // — заказы АЭМЗ: погрузка (завод — база) и выгрузка. В городе 2+
    // заказов — клик раскрывает «паутинку» выбора НА КАРТЕ (кружок-заказ) —
    if (show.aemz) {
      // заказы из «Создать заявку» (АЭМЗ поток) — КРАСНЫЕ (директива
      // «отличать цветом то, что добавил логист сам»): город только из
      // потока — сплошной красный, смешанный — кружок из половинок
      const intakeLook = (n: number, intakeN: number, regular: string): { color: string; halves?: { color: string; count: number }[] } => {
        if (intakeN === 0) return { color: regular }
        if (intakeN === n) return { color: C_INTAKE }
        return { color: intakeN >= n - intakeN ? C_INTAKE : regular, halves: [{ color: regular, count: n - intakeN }, { color: C_INTAKE, count: intakeN }] }
      }
      for (const { agg, n, samples, ids, orders, intakeN } of cities.loadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const isBase = agg.lat === BASE_CITY.lat && agg.lng === BASE_CITY.lng
        // завод (база АЭМЗ) остаётся зелёным: это точка предприятия, а не категория заказа
        const look = isBase ? { color: C_BASE as string } : intakeLook(n, intakeN, C_LOAD)
        out.push({
          id: `load-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: look.color,
          halves: look.halves,
          count: n,
          // кружок-половинки не рисуется вместе со значком: в смешанном городе
          // «П» уступает место числам половинок (бирюзовое + красное)
          icon: isBase ? 'АЭ' : look.halves ? undefined : 'П',
          dim: true,
          payload: JSON.stringify({ kind: 'aemz', orderId: ids[0] ?? null }),
          items: orders.slice(0, 16).map((o) => ({
            id: o.id,
            label: o.number,
            sub: [o.source === 'intake' ? 'из «Создать заявку»' : 'заказ завода', o.customer, o.loadPoint].filter(Boolean).join(' · '),
            color: o.source === 'intake' ? C_INTAKE : undefined,
            payload: JSON.stringify({ kind: 'aemz', orderId: o.id }),
          })),
          title: agg.label,
          subtitle: isBase
            ? `завод АЭМЗ — погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}${intakeN > 0 ? ` (из потока ${intakeN})` : ''}`
            : `погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}${intakeN > 0 ? ` (из потока ${intakeN})` : ''}`,
          rows: samples,
          note: 'клик — выбрать заказ города: 2+ заказов — кружки-выборы на карте, затем мигающие точки и дуга направления; КРАСНЫЙ — заказ из «Создать заявку» (АЭМЗ поток)',
        })
      }
      for (const { agg, n, samples, ids, orders, intakeN } of cities.unloadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const look = intakeLook(n, intakeN, C_UNLOAD)
        out.push({
          id: `unload-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: look.color,
          halves: look.halves,
          count: n,
          dim: true,
          payload: JSON.stringify({ kind: 'aemz', orderId: ids[0] ?? null }),
          items: orders.slice(0, 16).map((o) => ({
            id: o.id,
            label: o.number,
            sub: [o.source === 'intake' ? 'из «Создать заявку»' : 'заказ завода', o.customer, o.unloadPoint].filter(Boolean).join(' · '),
            color: o.source === 'intake' ? C_INTAKE : undefined,
            payload: JSON.stringify({ kind: 'aemz', orderId: o.id }),
          })),
          title: agg.label,
          subtitle: `выгрузка у заказчика · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}${intakeN > 0 ? ` (из потока ${intakeN})` : ''}`,
          rows: samples,
          note: 'клик — выбрать заказ города: 2+ заказов — кружки-выборы на карте, затем мигающие точки, дуга и Яндекс.Карты; КРАСНЫЙ — заказ из «Создать заявку» (АЭМЗ поток)',
        })
      }
    }

    // — ATI.su (ЕДИНАЯ категория — заявки биржи): города с ролями
    // погрузки/выгрузки. Точки — ЕДИНЫЕ ФИОЛЕТОВЫЕ; способ добавления
    // «добавил пользователь» (встречное/вручную), фиолетовая «через API»
    // (с закрытой площадки); в одном городе — кружок из ПОЛОВИНОК со
    // своими числами. В точке 2+ заявок — КЛИК раскрывает «паутинку»
    // выбора НА КАРТЕ: кружок-заявка (цвет — её способ добавления), клик —
    // боковая карточка (заявка из state.deals + фирма GET /v1.0/firms/summary)
    if (show.atisu) {
      for (const [label, agg] of atiAgg.byCity.entries()) {
        const roles: ('from' | 'to')[] = (['from', 'to'] as const).filter((r) => agg[r])
        const sizes = roles.map((r) => pinSize(agg[r]!.human.n + agg[r]!.api.n))
        let cursor = -(sizes.reduce((s, v) => s + v, 0) + ROW_GAP * Math.max(roles.length - 1, 0)) / 2
        roles.forEach((role, i) => {
          const a = agg[role]!
          const total = a.human.n + a.api.n
          const size = sizes[i]
          const dx = Math.round(cursor + size / 2)
          cursor += size + ROW_GAP
          if (!inArea(agg.lat, agg.lng)) return
          // первая сделка точки: её id — карточка заявки, код АТИ и имя
          // грузовладельца — карточка фирмы (GET /api/atisu/firm)
          const dealId = a.dealIds[0] ?? null
          const dealAtiId = a.dealAtiIds[0] ?? null
          const firmName = a.firms[0] ?? ''
          const payload = dealId != null && dealAtiId != null
            ? JSON.stringify({ dealId, atiId: dealAtiId, firm: firmName, city: label })
            : undefined
          // способ добавления не различается цветом (точки категории —
          // единые ФИОЛЕТОВЫЕ) — читается в карточке бейджем
          out.push({
            id: `ati-${role}-${label}`,
            lat: agg.lat, lng: agg.lng, label: agg.label,
            color: C_ATI,
            count: total,
            dx,
            dim: true,
            payload,
            items: a.items.slice(0, 16),
            title: agg.label,
            subtitle: `${role === 'from' ? 'погрузка' : 'выгрузка'} ATI.su · ${total} ${plural(total, ['заявка', 'заявки', 'заявок'])}${a.human.n > 0 ? ` (пользователь ${a.human.n} · по API ${a.api.n})` : ''}`,
            rows: [...a.human.samples, ...a.api.samples].slice(0, 8),
            note: 'категория ATI.su (точки фиолетовые): клик — кружки-выборы заявок на карте, затем карточка заявки и фирмы',
          })
        })
      }
    }

    // — грузы площадок (ВНУТРИ категории «ATI.su»): все ЖИВЫЕ грузы закрытых
    // площадок по городам погрузки — ВКЛЮЧАЯ ВЗЯТЫЕ в заявки (взятые НЕ
    // пропадают — изумрудная подсветка, директива «взятая заявка меняет
    // цвет, а не исчезает»); в городе 2+ грузов — КЛИК раскрывает
    // «паутинку» выбора: кружок-груз (взятый — изумрудный), клик — карточку
    // груза («Взять в заявки» — только у НЕ взятых)
    if (show.atisu) {
      for (const [label, agg] of boardAgg.byCity.entries()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const l = agg.loads[0]
        if (!l) continue
        const taken = agg.loads.filter((x) => claimedByLoad.has(x.loadId))
        const waiting = agg.loads.length - taken.length
        const payload = JSON.stringify({ loadId: l.loadId, kind: 'board', lat: agg.lat, lng: agg.lng })
        out.push({
          id: `board-${label}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: waiting === 0 && taken.length > 0 ? C_TAKEN : C_ATI,
          count: agg.loads.length,
          dim: true,
          payload,
          items: agg.loads.slice(0, 16).map((x) => {
            const who = claimedByLoad.get(x.loadId)
            return {
              id: x.loadId,
              label: atiEntityCode(x),
              sub: `${x.from} → ${x.to}${x.rate != null ? ` · ${x.rate.toLocaleString('ru-RU')} ₽` : ''} · через API (площадка)${who ? ` · ВЗЯТА в заявки (ведёт ${who})` : ''}`,
              color: who ? C_TAKEN : C_ATI,
              payload: JSON.stringify({ loadId: x.loadId, kind: 'board', lat: agg.lat, lng: agg.lng }),
            }
          }),
          title: agg.label,
          subtitle: `площадка · ${plural(agg.loads.length, ['груз', 'груза', 'грузов'])} на карте${waiting > 0 ? ` · ждут заявки: ${waiting}` : ''}${taken.length > 0 ? ` · взяты (изумрудные): ${taken.length}` : ''} · срез по API`,
          rows: agg.loads.slice(0, 8).map((x) => {
            const who = claimedByLoad.get(x.loadId)
            return `${atiEntityCode(x)} · ${x.from} → ${x.to}${x.rate != null ? ` · ${x.rate.toLocaleString('ru-RU')} ₽` : ''}${who ? ` · ВЗЯТА (ведёт ${who})` : ''}`
          }),
          note: 'фиолетовая точка — грузы закрытых площадок (категория ATI.su): взятые в заявки НЕ пропадают — их кружки ИЗУМРУДНЫЕ с пометкой «взята»; клик — кружки-выборы грузов, затем карточка груза и «Взять в заявки»',
        })
      }
    }

    // слой «Контакты» (тетрадь) с карты УБРАН — контакт не статус, а категория
    // рядом с «Биржей» (директива пользователя; прежний блок городов сделок)

    // — составы парка: В РЕЙСЕ — янтарные у точки выгрузки текущего плеча;
    // СВОБОДНЫЕ — изумрудный кружок на базе (кандидаты «Назначить состав») —
    if (show.fleet) {
      for (const [label, agg] of fleet.byCity.entries()) {
        if (!inArea(agg.lat, agg.lng)) continue
        out.push({
          id: `trip-${label}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_TRIP,
          count: agg.trips.length,
          dim: true,
          title: agg.label,
          subtitle: `в рейсе · ${agg.trips.length} ${plural(agg.trips.length, ['состав', 'состава', 'составов'])} едет в город`,
          rows: agg.trips.slice(0, 8).map((t) =>
            `${t.driver?.fullName ?? '—'} · ${t.vehicle?.plate ?? '—'}${t.trailer ? ` · ${t.trailer.plate}` : ''}`,
          ),
          note: 'янтарная точка — выгрузка текущего плеча: куда состав едет сейчас',
        })
      }
      if (fleet.freeDrivers.length > 0 && inArea(BASE_CITY.lat, BASE_CITY.lng)) {
        out.push({
          id: 'fleet-free',
          lat: BASE_CITY.lat, lng: BASE_CITY.lng, label: BASE_CITY.label,
          color: C_FREE,
          count: fleet.freeDrivers.length,
          icon: 'Ф',
          dim: true,
          title: `${BASE_CITY.label} — свободные составы`,
          subtitle: `на базе · ${fleet.freeDrivers.length} ${plural(fleet.freeDrivers.length, ['состав', 'состава', 'составов'])}`,
          rows: fleet.freeDrivers.slice(0, 8).map((d) => d.fullName),
          note: 'свободные составы — кандидаты «Назначить состав» в карточках заказов',
        })
      }
    }

    // мигающие точки выбранного заказа: погрузка («откуда отправляем») —
    // всегда СИНЯЯ, выгрузка — бирюзовая (заказ завода) или КРАСНАЯ
    // (заказ из «Создать заявку» / АЭМЗ потока)
    if (selected) {
      const selIntake = selected.source === 'intake'
      const l = geoOf.loads.get(selected.id)
      const u = geoOf.unloads.get(selected.id)
      if (l) {
        out.push({
          id: 'sel-load', lat: l.lat, lng: l.lng, label: l.label,
          color: C_LOAD, count: 1, blink: true,
          title: selected.loadPoint ?? l.label,
          subtitle: `погрузка выбранного заказа${selIntake ? ' · из «Создать заявку»' : ''}`,
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: 'синяя мигающая точка — «откуда отправляем»: погрузка этого заказа',
        })
      }
      if (u) {
        out.push({
          id: 'sel-unload', lat: u.lat, lng: u.lng, label: u.label,
          color: selIntake ? C_INTAKE : C_UNLOAD, count: 1, blink: true,
          title: selected.unloadPoint ?? u.label,
          subtitle: `выгрузка выбранного заказа${selIntake ? ' · из «Создать заявку»' : ''}`,
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: selIntake
            ? 'КРАСНАЯ мигающая точка — выгрузка заказа из «Создать заявку» (АЭМЗ поток): состав поедет сюда'
            : 'мигающая точка — выгрузка этого заказа: состав поедет сюда',
        })
      }
    }

    // ——— ОТКРЫТЫЕ КАРТОЧКИ — мигающие точки маршрута у КАЖДОЙ (несколько
    // карточек — несколько маршрутов мигают одновременно: видно, ЧТО открыто;
    // ATI.su — фиолетовые, ВЗЯТЫЕ с площадки — изумрудные, контакт — сине-циановый); остальные точки карты
    // при открытой карточке «тухнут» до минимума (dim), выбранное — ярко ———
    for (const c of visibleCards) {
      if (c.kind === 'deal') {
        const d = state.deals.find((x) => x.id === c.id)
        if (!d) continue
        const human = isHumanSource(d.source)
        const taken = d.source === 'board' && d.status === 'active'
        const rows = [`заявка ${atiEntityCode(d)}`, d.cargo]
        // гео заявки — локальный справочник + словарь городов ATI (вся страна):
        // города вне локального справочника тоже мигают (suGeo), а не теряются
        const gf = suGeo(String(d.from))
        const gt = suGeo(String(d.to))
        if (gf) {
          out.push({
            id: `sel-deal-${d.id}-from`, lat: gf.lat, lng: gf.lng, label: gf.label,
            color: taken ? C_TAKEN : C_ATI, count: 1, blink: true,
            title: String(d.from),
            subtitle: 'погрузка заявки из открытой карточки',
            rows,
            note: `мигающая ${taken ? 'изумрудная (ВЗЯТА с площадки)' : 'фиолетовая'} точка — погрузка заявки из открытой карточки (${human ? 'добавил пользователь' : 'через API'})`,
          })
        }
        if (gt) {
          out.push({
            id: `sel-deal-${d.id}-to`, lat: gt.lat, lng: gt.lng, label: gt.label,
            color: taken ? C_TAKEN : C_ATI, count: 1, blink: true,
            title: String(d.to),
            subtitle: 'выгрузка заявки из открытой карточки',
            rows,
            note: `мигающая ${taken ? 'изумрудная (ВЗЯТА с площадки — не пропадает, подсвечена цветом)' : 'фиолетовая'} точка — выгрузка заявки из открытой карточки: груз поедет сюда`,
          })
        }
      } else if (c.kind === 'board') {
        const l = boardLoads.find((x) => x.loadId === c.id)
        if (!l) continue
        // координаты груза — из самого груза (от биржи или словарь ATI),
        // а не из карточки: груз, открытый поиском/«на карте» (без клика по
        // точке), тоже получает свою мигающую точку
        const gf = typeof l.fromLat === 'number' && typeof l.fromLng === 'number'
          ? { lat: l.fromLat, lng: l.fromLng, label: l.from }
          : suGeo(l.from)
        const who = claimedByLoad.get(l.loadId) ?? null
        if (gf) {
          out.push({
            id: `sel-board-${l.loadId}`, lat: gf.lat, lng: gf.lng, label: gf.label,
            color: who ? C_TAKEN : C_ATI, count: 1, blink: true,
            title: l.from,
            subtitle: 'город груза площадки из открытой карточки',
            rows: [`${atiEntityCode(l)}`, l.to],
            note: who
              ? `мигающая изумрудная точка — груз ВЗЯТ в заявки (ведёт ${who}): не пропадает, подсвечен цветом`
              : 'мигающая фиолетовая точка — груз площадки из открытой карточки ждёт решения «Взять в заявки»',
          })
        }
      } else {
        const ct = contacts.find((x) => x.id === c.id)
        if (!ct || c.lat == null || c.lng == null) continue
        out.push({
          id: `sel-contact-${ct.id}`, lat: c.lat, lng: c.lng, label: c.markerId.replace(/^contact-/, ''),
          color: C_CONTACT, count: 1, blink: true,
          title: ct.name,
          subtitle: 'город контакта из открытой карточки',
          rows: [ct.name, ct.company],
          note: 'мигающая сине-циановая точка — контакт тетради из открытой карточки',
        })
      }
    }
    return out
  }, [show.aemz, show.atisu, show.fleet, selected, cities, atiAgg, fleet, boardAgg, area, geoOf, visibleCards, state.deals, boardLoads, contacts, claimedByLoad, suGeo])

  // ——— ТОЧКИ ВЫГРУЗКИ ЗАКЛАДОК (директива «точка выгрузки тоже должна
  //     быть видна, когда кликаешь на точку»): у каждой дуги закладки КОНЕЦ
  //     маршрута — ОТДЕЛЬНЫЙ МАРКЕР «В» — виден С ЛЮБОГО зума (не
  //     кластеризуется, как мигающие точки выбора), цвет — цвет дуги.
  //     Дуги в одном городе-конце — ОДИН маркер: 1 — клик открывает карточку
  //     сущности сразу, 2+ — «паутинка» выбора по сущностям (клик по кружку
  //     — карточка); попап — маршрут и список сущностей. Отдельный memo —
  //     помимо сохранения deps основного массива, точки обновляются при
  //     любом изменении закладок и тумблера «Дуги направления» ———
  const pinEnds = useMemo<ZoneMarker[]>(() => {
    if (!showDirs) return []
    const entityPayload = (p: SuPin, toLabel: string): string | undefined => {
      switch (p.kind) {
        case 'aemz': return JSON.stringify({ kind: 'aemz', orderId: p.refId })
        case 'board': return JSON.stringify({ kind: 'board', loadId: p.refId })
        case 'contact': return JSON.stringify({ kind: 'contact', contactId: p.refId })
        case 'deal': {
          const d = state.deals.find((x) => x.id === p.refId)
          return d && d.atiId != null
            ? JSON.stringify({ dealId: p.refId, atiId: d.atiId, firm: d.carrierFirm ?? '', city: toLabel })
            : undefined
        }
      }
    }
    // дуги в один город-конец — ОДИН маркер «В» (агрегат по координатам)
    const ends = new Map<string, { lat: number; lng: number; label: string; list: SuPin[] }>()
    for (const p of pins) {
      if (!p.from || !p.to) continue // контакты — без маршрута, дуги нет — и точки выгрузки нет
      if (p.from.lat === p.to.lat && p.from.lng === p.to.lng) continue // маршрут в тот же город — дуги нет
      const k = `${p.to.lat.toFixed(3)}:${p.to.lng.toFixed(3)}:${p.to.label}`
      const e = ends.get(k)
      if (e) e.list.push(p)
      else ends.set(k, { lat: p.to.lat, lng: p.to.lng, label: p.to.label, list: [p] })
    }
    const out: ZoneMarker[] = []
    for (const [k, e] of ends) {
      const items = e.list.slice(0, 16).map((p) => ({
        id: `pinend-${p.key}`,
        label: p.label,
        sub: p.sub,
        color: pinColor(p),
        payload: entityPayload(p, e.label),
      }))
      const single = e.list.length === 1 ? e.list[0] : null
      out.push({
        id: `pinend-${k}`,
        lat: e.lat, lng: e.lng, label: `Выгрузка · ${e.label}`,
        color: single ? pinColor(single) : C_UNLOAD,
        count: e.list.length,
        icon: 'В',
        pinned: true,
        payload: single ? entityPayload(single, e.label) : undefined,
        items: items.length >= 2 ? items : undefined,
        title: `Выгрузка · ${e.label}`,
        subtitle: single
          ? `конечная точка дуги ${single.label} · ${single.from!.label} → ${e.label}`
          : `конечная точка ${e.list.length} дуг закладок · города, куда едет груз`,
        rows: e.list.slice(0, 8).map((p) => `${p.label} — ${p.sub ?? (p.from && p.to ? `${p.from.label} → ${p.to.label}` : 'без маршрута')}`),
        note: 'точка выгрузки выбранной сущности (закладки): видна с любого зума, пока её дуга на карте; открепить — крестик на чипе вверху',
      })
    }
    return out
  }, [showDirs, pins, state.deals, pinColor])

  /** маркеры карты: слои + мигающие точки выбранных карточек + точки
   *  выгрузки закладок «В» (конкатенация — единый массив для ZoneMapView) */
  const mapMarkers = useMemo<ZoneMarker[]>(() => [...markers, ...pinEnds], [markers, pinEnds])

  /** ——— ДУГИ НАПРАВЛЕНИЯ — ТОЛЬКО У ВЫБРАННЫХ ПОЛЬЗОВАТЕЛЕМ сущностей
   *  (ЗАКЛАДКИ вверху карты), не «все сразу»: клик по точке запоминает
   *  сущность закладкой — у неё и рисуется дуга со СТРЕЛКОЙ у конца —
   *  КУДА едет груз (от погрузки к КОНЕЧНОЙ точке, выгрузке); открепить
   *  закладку — крестик на чипе (или «снять все»), ВЫКЛЮЧИТЬ ВСЕ ДУГИ —
   *  тумблер «Дуги направления» в тулбаре. Цвет дуги — ВЫЧИСЛЯННЫЙ цвет
   *  сущности (устаревшие цвета из localStorage не применяются): сплошная
   *  синяя — заказ АЭМЗ, пунктир фиолетовая — сущность ATI.su, пунктир
   *  ИЗУМРУДНАЯ — ВЗЯТАЯ с площадки заявка/груз (не пропадает — подсветка);
   *  активная сущность (верх стопки карточек / выбранный заказ) — яркая
   *  дуга с БОЛЬШОЙ стрелкой поверх остальных ——— */
  const flows = useMemo<ZoneFlow[]>(() => {
    if (!showDirs) return []
    const out: ZoneFlow[] = []
    // активная сущность: выбранный заказ АЭМЗ / ВЕРХНЯЯ карточка стопки —
    // её дуга делается яркой и большой
    const activeKey = selectedId != null
      ? `aemz-${selectedId}`
      : topCard != null
        ? `${topCard.kind}-${topCard.id}`
        : null
    // дуги — только у ЗАКЛАДОК (сущностей, выбранных кликом): у закладки
    // должен быть маршрут — начало и конец; контакты — без дуги
    for (const p of pins) {
      if (!p.from || !p.to) continue
      if (p.from.lat === p.to.lat && p.from.lng === p.to.lng) continue
      const active = p.key === activeKey
      const col = pinColor(p)
      const catNote = p.kind === 'aemz'
        ? 'заказ АЭМЗ'
        : p.kind === 'deal'
          ? (p.category === 'human' ? 'заявка биржи · добавил пользователь' : 'заявка биржи · через API')
          : p.kind === 'board'
            ? (claimedByLoad.has(p.refId) ? 'груз площадки · ВЗЯТ в заявки (ведёт логист)' : 'груз площадки · срез по API')
            : 'контакт тетради'
      out.push({
        id: `pin-${p.key}`,
        from: [p.from.lat, p.from.lng],
        to: [p.to.lat, p.to.lng],
        color: col,
        count: active ? 3 : 2,
        dashed: p.kind !== 'aemz',
        arrowScale: active ? 1.8 : 1.15,
        title: `${p.label} · ${p.from.label} → ${p.to.label}`,
        subtitle: `${active ? 'активная сущность · ' : 'закладка · '}${catNote}`,
        rows: [p.sub ?? ''].filter(Boolean),
        note: active
          ? 'яркая дуга с большой стрелкой — активная сущность: её карточка верхняя в стопке, остальные точки карты «тухнут»'
          : col === C_TAKEN
            ? 'изумрудная дуга — заявка ВЗЯТА с площадки ATI.SU: не пропадает, подсвечена цветом'
            : 'дуга закладки — сущность выбрана кликом; стрелка у конца показывает конечную точку; открепить — крестик на чипе вверху карты',
      })
    }
    return out
  }, [showDirs, pins, selectedId, topCard, pinColor, claimedByLoad])

  // область готова (или снята Esc'ом): сохраняем и гасим инструмент рисования
  const handleArea = useCallback((a: MapArea | null) => {
    setArea(a)
    setDrawMode(null)
  }, [])


  // ——— клик по точке/кружку «паутинки» — ЕДИНАЯ точка входа (по payload):
  // 1) {dealId, atiId, firm, city} — заявка биржи и 2) {kind:'board',
  //    loadId} — груз площадки: карточка «ATI.su» (категория — способ
  //    добавления); 3) {kind:'aemz', orderId} — заказ АЭМЗ: плашка,
  //    мигающие точки; 4) {kind:'contact', contactId} — контакт тетради.
  //    С НЕСКОЛЬКИМИ КАРТОЧКАМИ (директива «можно открывать несколько
  //    карточек»): клик по НОВОЙ сущности открывает ЕЩЁ ОДНУ карточку
  //    (сколько кликов — столько карточек), повторный клик по ТОЙ ЖЕ
  //    сущности — закрывает её карточку. Каждый выбор ЗАПОМИНАЕТСЯ
  //    ЗАКЛАДКОЙ вверху карты (дуги строятся только у закладок;
  //    открепить — крестик на чипе)
  const handleMarkerClick = useCallback((id: string, payload?: string) => {
    if (!payload) return
    let data: { dealId?: string; atiId?: number; firm?: string; city?: string; kind?: string; loadId?: string; contactId?: string; orderId?: string | null; lat?: number; lng?: number }
    try { data = JSON.parse(payload) } catch { return }

    // заказ АЭМЗ — выбор на карте + закладка маршрута (дуга — до открепления);
    // плавающие карточки сущностей НЕ закрываются — живут своей стопкой
    if (data.kind === 'aemz') {
      if (!data.orderId) return
      if (selectedId === data.orderId) { setSelectedId(null); return }
      setSelectedId(data.orderId)
      const o = aemzOrders.find((x) => x.id === data.orderId)
      if (o) {
        const l = geoOf.loads.get(o.id) ?? null
        const u = geoOf.unloads.get(o.id) ?? null
        addPin({
          key: `aemz-${o.id}`, kind: 'aemz', refId: o.id, label: o.number,
          sub: `${o.loadPoint ?? l?.label ?? ''} → ${o.unloadPoint ?? u?.label ?? ''}`,
          from: l ? { lat: l.lat, lng: l.lng, label: l.label } : null,
          to: u ? { lat: u.lat, lng: u.lng, label: u.label } : null,
        })
      }
      return
    }

    // груз площадки (категория «ATI.su», добавлена по API автоматически) —
    // карточка + закладка (координаты маршрута — в самой закладке);
    // фирма груза догрузится САМА карточкой при открытии
    if (data.kind === 'board' && data.loadId) {
      toggleCard({ kind: 'board', id: data.loadId, markerId: id, lat: data.lat ?? null, lng: data.lng ?? null })
      const ld = boardLoads.find((x) => x.loadId === data.loadId)
      if (ld) {
        const gf = typeof ld.fromLat === 'number' && typeof ld.fromLng === 'number'
          ? { lat: ld.fromLat, lng: ld.fromLng, label: ld.from }
          : resolveGeoPoint(ld.from)
        const gt = typeof ld.toLat === 'number' && typeof ld.toLng === 'number'
          ? { lat: ld.toLat, lng: ld.toLng, label: ld.to }
          : resolveGeoPoint(ld.to)
        addPin({
          key: `board-${ld.loadId}`, kind: 'board', refId: ld.loadId, category: 'api',
          label: atiEntityCode(ld),
          sub: `${ld.from} → ${ld.to}`,
          from: gf && inRfWide(gf.lat, gf.lng) ? { lat: gf.lat, lng: gf.lng, label: gf.label } : null,
          to: gt && inRfWide(gt.lat, gt.lng) ? { lat: gt.lat, lng: gt.lng, label: gt.label } : null,
        })
      }
      return
    }

    // контакт тетради — карточка + закладка (маршрута нет — дуги не будет)
    if (data.kind === 'contact' && data.contactId) {
      toggleCard({ kind: 'contact', id: data.contactId, markerId: id, lat: data.lat ?? null, lng: data.lng ?? null })
      const c = contacts.find((x) => x.id === data.contactId)
      if (c) addPin({ key: `contact-${c.id}`, kind: 'contact', refId: c.id, label: c.name, sub: c.company })
      return
    }

    // заявка биржи (категория — по способу добавления) — карточка;
    // фирма догрузится САМА карточкой при открытии
    if (!data.dealId || !data.atiId) return
    toggleCard({ kind: 'deal', id: data.dealId, markerId: id, lat: data.lat ?? null, lng: data.lng ?? null })
    const d = state.deals.find((x) => x.id === data.dealId)
    if (d) {
      const gf = resolveGeoPoint(String(d.from))
      const gt = resolveGeoPoint(String(d.to))
      const human = isHumanSource(d.source)
      addPin({
        key: `deal-${d.id}`, kind: 'deal', refId: d.id, category: human ? 'human' : 'api',
        label: atiEntityCode(d),
        sub: `${d.from} → ${d.to}`,
        from: gf && inRfWide(gf.lat, gf.lng) ? { lat: gf.lat, lng: gf.lng, label: gf.label } : null,
        to: gt && inRfWide(gt.lat, gt.lng) ? { lat: gt.lat, lng: gt.lng, label: gt.label } : null,
      })
    }
  }, [toggleCard, selectedId, aemzOrders, boardLoads, contacts, state.deals, geoOf, addPin])

  // клик по чипу-закладке вверху карты — снова открыть/поднять карточку
  // сущности (открыта — поднимается наверх стопки; фирма догрузится
  // карточкой при создании)
  const reopenPin = useCallback((p: SuPin) => {
    if (p.kind === 'aemz') { setSelectedId(p.refId); return }
    if (p.kind === 'contact') {
      openCard({ kind: 'contact', id: p.refId, markerId: `pin-${p.refId}`, lat: null, lng: null })
      return
    }
    openCard({ kind: p.kind, id: p.refId, markerId: `pin-${p.refId}`, lat: p.from?.lat ?? null, lng: p.from?.lng ?? null })
  }, [openCard])

  // ——— ЦЕЛЬ ИЗ ВИДА «СПИСОК» (директива «список отражает карту в списочной
  // форме»): кнопка «показать на карте» в строке сущности списка — открывает
  // сущность на карте: карточка + ЗАКЛАДКА (дуга) + вид карты наводится на
  // город сущности (focusView → ZoneMapView). Страж ts — повторные рендеры
  // данных (пульс/WS) не переоткрывают уже показанную цель. НЕ найдено
  // (грузы площадок/контакты грузятся АСИНХРОННО — при монтировании карты их
  // ещё нет): цель НЕ потребляем — эффект придёт снова с приходом данных ———
  const [focusView, setFocusView] = useState<{ lat: number; lng: number; ts: number } | null>(null)

  // ——— КВАДРАТНАЯ КАРТА В КАРТОЧКЕ → БОЛЬШАЯ КАРТА (директива «при клике
  // по карте переносит на большую карту в "Распределение и поиск обратных
  // рейсов" и делает подсветку рейса»): обновляет ЗАКЛАДКУ-ДУГУ маршрута
  // (яркая стрелка к выгрузке — подсветка рейса), поднимает карточку в
  // стопке (её точки уже мигают) и наводит вид большой карты на город
  // погрузки. Контакты тетради — без маршрута, сюда не приходят
  const showCardRouteOnMap = useCallback((c: { kind: 'deal' | 'board' | 'contact'; id: string; key: string }) => {
    focusCard(c.key)
    if (c.kind === 'deal') {
      const dd = state.deals.find((x) => x.id === c.id)
      if (!dd) return
      const gf = suGeo(String(dd.from))
      const gt = suGeo(String(dd.to))
      addPin({
        key: `deal-${dd.id}`, kind: 'deal', refId: dd.id, category: isHumanSource(dd.source) ? 'human' : 'api',
        label: atiEntityCode(dd),
        sub: `${dd.from} → ${dd.to}`,
        from: gf,
        to: gt,
      })
      if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: Date.now() })
      return
    }
    if (c.kind === 'board') {
      const ld = boardLoads.find((x) => x.loadId === c.id)
      if (!ld) return
      const gf = typeof ld.fromLat === 'number' && typeof ld.fromLng === 'number'
        ? { lat: ld.fromLat, lng: ld.fromLng, label: ld.from }
        : suGeo(ld.from)
      const gt = typeof ld.toLat === 'number' && typeof ld.toLng === 'number'
        ? { lat: ld.toLat, lng: ld.toLng, label: ld.to }
        : suGeo(ld.to)
      addPin({
        key: `board-${ld.loadId}`, kind: 'board', refId: ld.loadId, category: 'api',
        label: atiEntityCode(ld),
        sub: `${ld.from} → ${ld.to}`,
        from: gf,
        to: gt,
      })
      if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: Date.now() })
    }
  }, [focusCard, state.deals, boardLoads, suGeo, addPin])

  // ——— БЫСТРЫЙ ПОИСК по сущностям ATI.su на карте (директива «быстро
  // найти»): ATI № / город / фирма / груз — заявки, грузы площадок, тетрадь;
  // клик по строке — карточка + закладка-дуга + наведение вида ———
  const [quickQ, setQuickQ] = useState('')
  const quickResults = useMemo(() => {
    const q = quickQ.trim().toLowerCase()
    if (q.length < 2) return []
    const out: { kind: 'deal' | 'board' | 'contact'; id: string; title: string; subtitle: string; from: string }[] = []
    const match = (hay: (string | number | null | undefined)[]) => hay.filter((v): v is string => !!v).join(' ').toLowerCase().includes(q)
    for (const d of state.deals) {
      if (match([atiEntityCode(d), d.atiId != null ? `ATI ${d.atiId}` : null, d.cargoNumber, d.loadId, d.from, d.to, d.fromRegion, d.toRegion, d.cargo, d.carrierFirm, d.contactName, d.ownerName])) {
        out.push({
          kind: 'deal', id: d.id,
          title: atiEntityCode(d),
          subtitle: `${d.from} → ${d.to} · ${d.cargo}`,
          from: d.from,
        })
      }
    }
    for (const l of boardLoads) {
      if (match([atiEntityCode(l), l.atiId != null ? `ATI ${l.atiId}` : null, l.cargoNumber, l.loadId, l.from, l.to, l.cargo, l.boardName])) {
        out.push({
          kind: 'board', id: l.loadId,
          title: atiEntityCode(l),
          subtitle: `${l.from} → ${l.to} · ${l.cargo}`,
          from: l.from,
        })
      }
    }
    for (const c of contacts) {
      if (match([c.name, c.company, c.phone, c.atiRef])) {
        out.push({
          kind: 'contact', id: c.id,
          title: c.name,
          subtitle: `${c.company} · ${c.kind}`,
          from: '',
        })
      }
    }
    return out.slice(0, 8)
  }, [quickQ, state.deals, boardLoads, contacts]) // contacts всегда пуст — слой тетради с карты убран, ветка остаётся безопасной
  /** выбор из быстрого поиска: открыть карточку сущности, поставить
   *  закладку-дугу и навести вид карты на её город. Директива «выбранная
   *  точка подсвечивается»: заявка/груз получают ПОЛНЫЙ набор выбора, как
   *  клик по точке карты — мигающие точки маршрута открытой карточки,
   *  дуга-закладка с концом «В» и наведение вида (раньше открывалась
   *  только карточка — про какую точку речь, было не понятно) */
  const openQuick = useCallback((r: { kind: 'deal' | 'board' | 'contact'; id: string; title: string; from: string }) => {
    if (r.kind === 'deal') {
      const d = state.deals.find((x) => x.id === r.id)
      if (d) {
        const gf = suGeo(String(d.from))
        const gt = suGeo(String(d.to))
        openCard({ kind: 'deal', id: d.id, markerId: `pin-deal-${d.id}`, lat: gf?.lat ?? null, lng: gf?.lng ?? null })
        addPin({
          key: `deal-${d.id}`, kind: 'deal', refId: d.id, category: isHumanSource(d.source) ? 'human' : 'api',
          label: atiEntityCode(d),
          sub: `${d.from} → ${d.to}`,
          from: gf,
          to: gt,
        })
        if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: Date.now() })
      }
    } else if (r.kind === 'board') {
      const l = boardLoads.find((x) => x.loadId === r.id)
      if (l) {
        const gf = typeof l.fromLat === 'number' && typeof l.fromLng === 'number'
          ? { lat: l.fromLat, lng: l.fromLng, label: l.from }
          : suGeo(l.from)
        const gt = typeof l.toLat === 'number' && typeof l.toLng === 'number'
          ? { lat: l.toLat, lng: l.toLng, label: l.to }
          : suGeo(l.to)
        openCard({ kind: 'board', id: l.loadId, markerId: `pin-board-${l.loadId}`, lat: gf?.lat ?? null, lng: gf?.lng ?? null })
        addPin({
          key: `board-${l.loadId}`, kind: 'board', refId: l.loadId, category: 'api',
          label: atiEntityCode(l),
          sub: `${l.from} → ${l.to}`,
          from: gf && inRfWide(gf.lat, gf.lng) ? gf : null,
          to: gt && inRfWide(gt.lat, gt.lng) ? gt : null,
        })
        if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: Date.now() })
      }
    } else {
      openCard({ kind: 'contact', id: r.id, markerId: `pin-contact-${r.id}`, lat: null, lng: null })
      addPin({ key: `contact-${r.id}`, kind: 'contact', refId: r.id, label: r.title, sub: r.from })
    }
    setQuickQ('')
  }, [openCard, suGeo, addPin, state.deals, boardLoads])
  const focusSuTsRef = useRef(0)
  useEffect(() => {
    if (!focusSu || focusSu.ts === focusSuTsRef.current) return
    let found = false
    if (focusSu.kind === 'aemz') {
      const o = aemzOrders.find((x) => x.id === focusSu.id)
      if (o) {
        found = true
        setSelectedId(focusSu.id)
        const l = geoOf.loads.get(o.id) ?? null
        const u = geoOf.unloads.get(o.id) ?? null
        addPin({
          key: `aemz-${o.id}`, kind: 'aemz', refId: o.id, label: o.number,
          sub: `${o.loadPoint ?? l?.label ?? ''} → ${o.unloadPoint ?? u?.label ?? ''}`,
          from: l ? { lat: l.lat, lng: l.lng, label: l.label } : null,
          to: u ? { lat: u.lat, lng: u.lng, label: u.label } : null,
        })
        if (l) setFocusView({ lat: l.lat, lng: l.lng, ts: focusSu.ts })
      }
    } else if (focusSu.kind === 'deal') {
      const d = state.deals.find((x) => x.id === focusSu.id)
      if (d) {
        // гео заявки — локальный справочник + словарь городов ATI (вся страна);
        // словарь грузится асинхронно — города вне локального справочника
        // (Липецк, Луга…) ждут его прихода: цель не потребляется, дуга и
        // наведение не теряются (иначе «на карте» молча оставался без дуги)
        const gf = suGeo(String(d.from))
        const gt = suGeo(String(d.to))
        if (citiesLoaded || gf || gt) {
          found = true
          openCard({ kind: 'deal', id: d.id, markerId: `pin-deal-${d.id}`, lat: null, lng: null })
          addPin({
            key: `deal-${d.id}`, kind: 'deal', refId: d.id, category: isHumanSource(d.source) ? 'human' : 'api',
            label: atiEntityCode(d),
            sub: `${d.from} → ${d.to}`,
            from: gf,
            to: gt,
          })
          if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: focusSu.ts })
        }
      }
    } else if (focusSu.kind === 'board') {
      const l = boardLoads.find((x) => x.loadId === focusSu.id)
      if (l) {
        found = true
        openCard({ kind: 'board', id: l.loadId, markerId: `pin-board-${l.loadId}`, lat: null, lng: null })
        const gf = typeof l.fromLat === 'number' && typeof l.fromLng === 'number'
          ? { lat: l.fromLat, lng: l.fromLng, label: l.from }
          : suGeo(l.from)
        const gt = typeof l.toLat === 'number' && typeof l.toLng === 'number'
          ? { lat: l.toLat, lng: l.toLng, label: l.to }
          : suGeo(l.to)
        addPin({
          key: `board-${l.loadId}`, kind: 'board', refId: l.loadId, category: 'api',
          label: atiEntityCode(l),
          sub: `${l.from} → ${l.to}`,
          from: gf && inRfWide(gf.lat, gf.lng) ? { lat: gf.lat, lng: gf.lng, label: gf.label } : null,
          to: gt && inRfWide(gt.lat, gt.lng) ? { lat: gt.lat, lng: gt.lng, label: gt.label } : null,
        })
        if (gf) setFocusView({ lat: gf.lat, lng: gf.lng, ts: focusSu.ts })
      }
    } else {
      const c = contacts.find((x) => x.id === focusSu.id)
      if (c) {
        found = true
        openCard({ kind: 'contact', id: c.id, markerId: `pin-contact-${c.id}`, lat: null, lng: null })
        addPin({ key: `contact-${c.id}`, kind: 'contact', refId: c.id, label: c.name, sub: c.company })
      }
    }
    // цель потребляем ТОЛЬКО когда сущность нашлась и показалась; для ещё
    // незагруженных грузов/контактов (и городов вне локального справочника —
    // до прихода словаря ATI) цель остаётся — эффект повторится с приходом
    // данных (иначе «на карте» после переключения подвкладки молча не
    // срабатывал — гонка монтирования карты)
    if (found) {
      focusSuTsRef.current = focusSu.ts
      onFocusSuConsumed?.()
    }
  }, [focusSu, aemzOrders, state.deals, boardLoads, contacts, geoOf, openCard, addPin, suGeo, citiesLoaded, onFocusSuConsumed])

  const unresolvable = aemzOrders.filter((o) => !geoOf.loads.get(o.id) || !geoOf.unloads.get(o.id)).length

  const toggle = (key: LayerKey) => setShow((s) => ({ ...s, [key]: !s[key] }))

  // подсказки значков слоёв — КРАТКО: имя слоя, счётчик и одна фраза смысла
  // (директива пользователя: «статусы кратко и понятно, но покороче»)
  const layerTitle = (key: LayerKey): string => {
    const on = show[key]
    if (key === 'aemz') {
      return `${on ? 'Скрыть' : 'Показать'} «Заказы»: ${aemzOrders.length} ${plural(aemzOrders.length, ['заказ', 'заказа', 'заказов'])} — бирюзовые точки выгрузки`
    }
    if (key === 'atisu') {
      return `${on ? 'Скрыть' : 'Показать'} «Биржа»: ${atiAgg.total} ${plural(atiAgg.total, ['заявка', 'заявки', 'заявок'])} + ${boardAgg.total} ${plural(boardAgg.total, ['груз', 'груза', 'грузов'])} площадок — фиолетовые точки; взятые — изумрудные`
    }
    return `${on ? 'Скрыть' : 'Показать'} «Парк»: ${fleet.activeTrips.length} ${plural(fleet.activeTrips.length, ['в рейсе', 'в рейсе', 'в рейсе'])} · ${fleet.freeDrivers.length} ${plural(fleet.freeDrivers.length, ['свободен', 'свободно', 'свободно'])} — занятость составов`
  }

  // счётчик точек на карте (после области)
  const pointCount = markers.filter((m) => !m.blink).length

  // ——— ВЫБОР ЗАТУХАЕТ ОСТАЛЬНЫЕ ТОЧКИ: открыта ЛЮБАЯ карточка (одна или
  // несколько) или выбран заказ АЭМЗ — все обычные точки карты гаснут до
  // минимума (15%), выбранное — мигающие точки маршрутов (у КАЖДОЙ открытой
  // карточки свои мигающие точки). Яркость — min(ползунок, 15%), ниже
  // ползунка не поднимаем
  const anyFocus = !!selected || visibleCards.length > 0
  const dimNow = anyFocus ? Math.min(layerDim, FOCUS_DIM) : layerDim

  return (
    <div className="space-y-3">
      <div className="flex h-[76vh] min-h-[560px] flex-col gap-3">
        {/* ——— панель инструментов над картой + карта на всю ширину ——— */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {/* панель управления слоями и инструментами: только значки и данные —
              подсказки в title (наведением), как у карты «АЭМЗ поток» */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
            {/* ——— БЫСТРЫЙ ПОИСК ПО КАРТЕ (директива «быстро найти»): ATI № /
                город / фирма / груз — по всем сущностям ATI.su карты (заявки,
                грузы площадок, тетрадь); клик по строке — карточка + дуга +
                наведение вида. Результаты — под полем, до 8 строк.
                В разделах без слоя ATI.SU поиск не показывается: он ищет
                только сущности биржи ——— */}
            {!(hiddenLayers ?? []).includes('atisu') && (
            <div className="relative" role="search" aria-label="Быстрый поиск по карте">
              <input
                value={quickQ}
                onChange={(e) => setQuickQ(e.target.value)}
                placeholder="Найти: ATI №, город, фирма…"
                className="h-8 w-[200px] rounded-lg border border-slate-300 bg-white pl-7 pr-3 text-xs outline-none transition-colors placeholder:text-slate-400 focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
                title="Быстрый поиск по карте: заявки биржи, грузы площадок и контакты тетради — по номеру ATI, городу, фирме, грузу. Клик по результату открывает карточку и ставит дугу"
              />
              <span className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
              </span>
              {quickResults.length > 0 && (
                /* z-[1200]: результаты поиска — НАД КАРТОЙ (Leaflet: слои 400–700,
                   зум-контролы 1000 — в ТОМ ЖЕ стекинговом контексте, что и тулбар);
                   обычный z-30 уходил ПОД карту — директива «карточки с поиском
                   ушли под карту — исправить» */
                <div className="absolute left-0 top-9 z-[1200] w-[320px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                  {quickResults.map((r) => (
                    <button
                      key={`${r.kind}-${r.id}`}
                      type="button"
                      className="flex w-full items-baseline gap-2 border-b border-slate-100 px-2.5 py-1.5 text-left text-[11px] last:border-0 hover:bg-violet-50"
                      onClick={() => openQuick(r)}
                      title="Открыть карточку сущности: закладка-дуга + вид карты на её город"
                    >
                      <span className="shrink-0 rounded-full px-1.5 py-px text-[9px] font-bold bg-slate-100 text-slate-600">
                        {r.kind === 'deal' ? 'заявка' : r.kind === 'board' ? 'груз' : 'контакт'}
                      </span>
                      <span className="shrink-0 font-mono font-semibold text-slate-800">{r.title}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-500">{r.subtitle}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            )}

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* слои: что отображается на карте (скрытые слои раздела не
                показываются — на карте только то, что относится к разделу) */}
            <div className="flex items-center gap-1" role="group" aria-label="Слои карты">
              {layerKeys.map((key) => {
                const on = show[key]
                return (
                  <Button
                    key={key}
                    variant="ghost" size="sm"
                    className={`h-6 w-6 p-0 ${on ? '' : 'opacity-40'}`}
                    onClick={() => toggle(key)}
                    aria-pressed={on}
                    aria-label={`${on ? 'Скрыть' : 'Показать'} слой: ${LAYER_LABEL[key]}`}
                    title={layerTitle(key)}
                  >
                    <span className="mx-auto h-2.5 w-2.5 rounded-full" style={{ background: LAYER_COLOR[key] }} aria-hidden />
                  </Button>
                )
              })}
            </div>

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* ——— КАЛЕНДАРИ ОТОБРАЖЕНИЯ ТОЧЕК: свой календарь на каждый слой,
                ВСЕ ТРИ — ПОДРЯД В РЯД слева (директива «календарики левее,
                в ряд»; фильтры — правее, см. ниже). КАЛЕНДАРИ ПОДДЕРЖИВАЮТ
                ДИАПАЗОН: первый клик — «от», второй — «до» (вспять — сброс и
                новая «от»); выбранный промежуток фильтрует точки слоя:
                АЭМЗ — дата погрузки заказа, ATI.SU — окно погрузки сделки,
                составы — дата погрузки текущего плеча. «Все даты» = пусто;
                кнопка показывает цвет слоя и промежуток ——— */}
            <div className="flex items-center gap-1" role="group" aria-label="Календари отображения точек">
              {layerKeys.map((key) => {
                const r = dateBy[key]
                const hasRange = !!(r.from || r.to)
                const rangeLabel = r.from && r.to
                  ? `${r.from.toLocaleDateString('ru-RU')}–${r.to.toLocaleDateString('ru-RU')}`
                  : r.from
                    ? `от ${r.from.toLocaleDateString('ru-RU')}`
                    : r.to
                      ? `до ${r.to.toLocaleDateString('ru-RU')}`
                      : 'все'
                return (
                  <Popover key={key}>
                    <PopoverTrigger asChild>
                      <Button
                        variant={hasRange ? 'default' : 'ghost'} size="sm"
                        className="h-6 gap-1.5 px-1.5 font-mono text-[11px]"
                        aria-label={`Календарь слоя: ${LAYER_LABEL[key]}${hasRange ? ` · точки за ${rangeLabel}` : ' · все даты'}`}
                        title={`Календарь слоя «${LAYER_LABEL[key]}»: выберите день или промежуток от–до (сейчас ${hasRange ? rangeLabel : 'все даты'})`}
                      >
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: LAYER_COLOR[key] }} aria-hidden />
                        <CalendarDays className={`h-3 w-3 shrink-0 ${hasRange ? 'text-white' : 'text-slate-400'}`} aria-hidden />
                        <span className={hasRange ? 'text-white' : 'text-slate-400'}>
                          {rangeLabel}
                        </span>
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <div className="p-2">
                        <div className="flex items-center justify-between gap-2 px-1 pb-1 text-[11px] font-semibold text-slate-700">
                          {LAYER_LABEL[key]} · промежуток точек
                          {hasRange && (
                            <button
                              type="button"
                              className="text-[10px] font-medium text-slate-400 hover:text-slate-800"
                              onClick={() => setDateBy((s) => ({ ...s, [key]: { from: null, to: null } }))}
                              title="Все даты (снять фильтр слоя)"
                            >
                              все даты
                            </button>
                          )}
                        </div>
                        <Calendar
                          mode="range"
                          locale={ru}
                          selected={r.from || r.to ? { from: r.from ?? undefined, to: r.to ?? undefined } : undefined}
                          onSelect={(sel) => setDateBy((s) => ({
                            ...s,
                            [key]: { from: sel?.from ?? null, to: sel?.to ?? null },
                          }))}
                          numberOfMonths={2}
                          aria-label={`Календарь точек слоя ${LAYER_LABEL[key]}`}
                        />
                        <div className="px-1 pt-1 text-[10px] text-slate-400" title="Клик в календаре: первый — начало промежутка, второй — конец; клик по началу вспять — начать новый промежуток">
                          клик — «от», клик — «до»; один день — точная дата
                        </div>
                      </div>
                    </PopoverContent>
                  </Popover>
                )
              })}
            </div>

            {/* ——— ГОРИЗОНТЫ ПЛАНИРОВАНИЯ (перенос из «Планирования парка»):
                быстрые пресеты дат сразу для всех трёх слоёв — просрочка /
                сегодня / завтра / будущее; пишут диапазон в календари слоёв,
                точную дату по-прежнему можно выбрать календарём слоя ——— */}
            <div className="flex items-center gap-1" role="group" aria-label="Горизонт планирования">
              {([
                { key: 'all', label: 'Все', cls: 'border-slate-200 bg-white text-slate-600', on: 'border-slate-900 bg-slate-900 text-white', title: 'Все даты — снять горизонт планирования' },
                { key: 'overdue', label: 'Просрочка', cls: 'border-red-200 bg-red-50 text-red-700', on: 'border-red-600 bg-red-600 text-white', title: 'Просрочка: погрузка должна была состояться вчера и раньше — все слои по датам до вчера' },
                { key: 'today', label: 'Сегодня', cls: 'border-blue-200 bg-blue-50 text-blue-700', on: 'border-blue-600 bg-blue-600 text-white', title: 'Сегодня: погрузки этого дня — все слои по сегодняшней дате' },
                { key: 'tomorrow', label: 'Завтра', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', on: 'border-emerald-600 bg-emerald-600 text-white', title: 'Завтра: погрузки завтрашнего дня — все слои по завтрашней дате' },
                { key: 'future', label: 'Будущее', cls: 'border-slate-200 bg-slate-100 text-slate-600', on: 'border-slate-700 bg-slate-700 text-white', title: 'Будущее: погрузки послезавтра и дальше — все слои от послезавтра' },
              ] as { key: HorizonKey; label: string; cls: string; on: string; title: string }[]).map((h) => {
                const active = horizonActive === h.key
                return (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => applyHorizon(h.key)}
                    aria-pressed={active}
                    title={h.title}
                    className={`inline-flex h-6 items-center rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${active ? h.on : `${h.cls} hover:border-slate-400`}`}
                  >
                    {h.label}
                  </button>
                )
              })}
            </div>

            {/* ——— ТИПЫ МАШИН слоя «Парк» (фильтр из «Планирования парка»):
                тент/реф/борт/контейнеровоз — видны, когда слой включён;
                несколько типов — вместе, пустой выбор = все типы ——— */}
            {show.fleet && (
              <div className="flex items-center gap-1" role="group" aria-label="Типы машин слоя Парк">
                {['Тент', 'Реф', 'Борт', 'Контейнеровоз', 'Изотерм', 'Прочий'].map((t) => {
                  const active = fleetTypes.has(t)
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleFleetType(t)}
                      aria-pressed={active}
                      title={`Составы парка с прицепом «${t.toLowerCase()}»${active ? ' — клик снимает выбор' : ''}; пустой выбор — все типы (фильтр из «Планирования парка»)`}
                      className={`inline-flex h-6 items-center rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${active ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'}`}
                    >
                      {t}
                    </button>
                  )
                })}
                {fleetTypes.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setFleetTypes(new Set())}
                    className="text-[10px] font-medium text-slate-400 hover:text-slate-700"
                    title="Показать составы всех типов"
                  >
                    все типы
                  </button>
                )}
              </div>
            )}

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* ФИЛЬТРЫ «ATI.su» — ПРАВЕЕ КАЛЕНДАРЕЙ (директива «фильтры правее
                передвинь, а календарик левее, чтобы календарики шли в ряд»):
                три календаря слоёв идут подряд слева, кнопка фильтров — сразу
                за ними справа (панель — модуль ati-filter-panel: разделы
                География/Груз/Транспорт/Оплата, комбобоксы, кузова-галочки,
                стрелочки; «Закрепить» — панель под тулбаром, пока не
                открепишь) */}
            {/* фильтры ATI.SU — только в разделах со слоем биржи: в «Доставке
                готовой продукции» биржи нет, фильтры не показываем */}
            {!(hiddenLayers ?? []).includes('atisu') && (
              <AtiFilterControl
                value={atiFilter}
                onChange={setAtiFilter}
                open={atiFilterOpen}
                onOpenChange={setAtiFilterOpen}
                pinned={atiFilterPinned}
                onPinToggle={() => setAtiFilterPinned((p) => !p)}
                options={atiFilterOptions}
                dealsCount={atiAgg.total}
                loadsCount={boardAgg.total}
              />
            )}

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* область на карте */}
            <div className="flex items-center gap-1" role="group" aria-label="Область на карте">
              <Button
                variant={drawMode === 'circle' ? 'default' : 'ghost'} size="sm"
                className="h-6 w-6 p-0"
                onClick={() => { setDrawMode((m) => (m === 'circle' ? null : 'circle')) }}
                aria-pressed={drawMode === 'circle'}
                aria-label="Обвести область кругом"
                title="Круг: клик — центр, клик — радиус"
              >
                <Circle className="h-3.5 w-3.5" aria-hidden />
              </Button>
              <Button
                variant={drawMode === 'polygon' ? 'default' : 'ghost'} size="sm"
                className="h-6 w-6 p-0"
                onClick={() => { setDrawMode((m) => (m === 'polygon' ? null : 'polygon')) }}
                aria-pressed={drawMode === 'polygon'}
                aria-label="Обвести область контуром"
                title="Контур: клики — вершины, двойной клик — замкнуть"
              >
                <Lasso className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* дуги направления — ТОЛЬКО у выбранных сущностей (закладки
                вверху карты); тумблер ВЫКЛЮЧАЕТ все дуги разом */}
            <div className="flex items-center gap-1" role="group" aria-label="Направления движения">
              <Button
                variant={showDirs ? 'default' : 'ghost'} size="sm"
                className="h-6 w-6 p-0"
                onClick={() => { setShowDirs((v) => !v); if (drawMode) setDrawMode(null) }}
                aria-pressed={showDirs}
                aria-label="Дуги направления движения"
                title={`Дуги направления — ТОЛЬКО у сущностей, выбранных пользователем: клик по точке запоминает сущность ЗАКЛАДКОЙ вверху карты и рисует её дугу со стрелкой к конечной точке (цвет — цвет точки: сплошная синяя — заказ АЭМЗ, пунктир фиолетовая — любая сущность ATI.su). Открепить — крестик на чипе, «снять все» — разом; этот тумблер выключает ВСЕ дуги. Сейчас дуг: ${showDirs ? flows.length : 0}`}
              >
                <MoveUpRight className="h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>

            <span className="h-5 w-px bg-slate-200" aria-hidden />

            {/* яркость слоёв (мигающие точки выбранного заказа — всегда полные) */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Яркость слоёв">
              <SunDim className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
              <Slider
                className="w-24"
                value={[Math.round(layerDim * 100)]}
                min={15}
                max={100}
                step={5}
                onValueChange={(v) => setLayerDim(v[0] / 100)}
                aria-label="Яркость слоёв"
              />
              <span className="w-8 text-right font-mono text-[11px] text-slate-500">{Math.round(layerDim * 100)}%</span>
              {layerDim < 1 && (
                <Button
                  variant="ghost" size="sm"
                  className="h-6 w-6 p-0"
                  onClick={() => setLayerDim(1)}
                  title="Полная яркость"
                  aria-label="Полная яркость"
                >
                  <Sun className="h-3.5 w-3.5" aria-hidden />
                </Button>
              )}
            </div>

            {/* счётчик и легенда */}
            <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-slate-500" title="Заказы АЭМЗ и точки слоёв внутри обведённой области">
              {aemzOrders.length} {plural(aemzOrders.length, ['заказ', 'заказа', 'заказов'])} · {pointCount} {plural(pointCount, ['точка', 'точки', 'точек'])}
            </span>
            <Button
              variant="ghost" size="sm"
              className="h-6 w-6 p-0"
              onClick={() => setLegendOpen((v) => !v)}
              aria-pressed={legendOpen}
              aria-label="Легенда"
              title="Легенда"
            >
              <Info className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>

          {/* ——— ЗАКРЕПЛЁННАЯ ПАНЕЛЬ ФИЛЬТРОВ «ATI.su» (директива: фильтры
              «закрепляются, пока не открепишь»): панель стоит ПОД тулбаром
              и НЕ закрывается при клике вне — в отличие от popover;
              «Открепить» убирает панель, значения фильтров остаются ——— */}
          {atiFilterPinned && !(hiddenLayers ?? []).includes('atisu') && (
            <div className="rounded-xl border border-violet-200 bg-violet-50/60 px-3 py-2 shadow-sm" role="group" aria-label="Закреплённая панель фильтров ATI.su">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                  <span className="h-2 w-2 rounded-full" style={{ background: C_ATI }} aria-hidden />
                  ФИЛЬТРЫ ATI.SU · {atiFilterActiveLabel(atiFilterN)}
                  <span className="font-normal text-slate-400">— панель закреплена: не закрывается, пока не открепишь</span>
                </div>
                <Button
                  variant="ghost" size="sm"
                  className="h-6 gap-1 px-1.5 text-[11px]"
                  onClick={() => setAtiFilterPinned(false)}
                  aria-label="Открепить панель фильтров ATI.su"
                  title="Открепить панель (значения фильтров останутся действовать)"
                >
                  <PinOff className="h-3 w-3" aria-hidden /> Открепить
                </Button>
              </div>
              <AtiFilterFields
                value={atiFilter}
                onChange={setAtiFilter}
                options={atiFilterOptions}
                dealsCount={atiAgg.total}
                loadsCount={boardAgg.total}
              />
            </div>
          )}

          {/* карта СВОБОДНАЯ (Task 172): maxBounds НЕ передаём — карта не
              «прикручена» рамкой к одному поясу, панорамирование свободное,
              ВОСТОК ОТКРЫВАЕТСЯ (Сибирь и Дальний Восток); минимальный зум
              4 — вся страна в кадре; точки и маршруты принимаются по всей
              стране (inRfWide, широкая рамка rf-bounds.ts). Карточка заявки
              открывается ОВЕРЛЕЕМ НА КАРТЕ (правый верх, внутри рамки
              карты) — рядом с точкой и её попапом. ВЫБРАНА любая сущность
              (заказ/заявка/груз/контакт) — ВСЕ остальные точки «тухнут» до
              минимума (15%): выбранное — мигающие точки маршрута,
              остальное не спорит с выбором */}
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
            <ZoneMapView
              markers={mapMarkers}
              flows={flows}
              dim={dimNow}
              minZoom={RF_WIDE_MIN_ZOOM}
              fitOnce
              cluster
              drawMode={drawMode}
              area={area}
              onAreaChange={handleArea}
              onMarkerClick={handleMarkerClick}
              focusView={focusView}
            />


            {/* ——— ЗАКЛАДКИ ВЫБРАННЫХ СУЩНОСТЕЙ (вверху карты, как ярлыки
                браузера): клик по любой сущности «запоминает» её сюда;
                дуги направления строятся ТОЛЬКО у закладок; крестик —
                открепить по желанию, «снять все» — разом; клик по чипу —
                снова открыть карточку сущности ——— */}
            {pins.length > 0 && (
              <div className="absolute left-1/2 top-2.5 z-[840] flex max-w-[min(94%,680px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-1.5 py-1 shadow-md backdrop-blur">
                {pins.map((p) => {
                  const active = (selectedId != null && p.key === `aemz-${selectedId}`)
                    || (topCard != null && p.key === `${topCard.kind}-${topCard.id}`)
                  return (
                    <span
                      key={p.key}
                      className={`inline-flex max-w-[230px] items-center gap-0.5 rounded-full border pl-2 pr-0.5 ${active ? 'border-slate-400 bg-slate-100' : 'border-slate-200 bg-white'}`}
                      title={`Закладка выбранной сущности: ${p.label}${p.sub ? ` · ${p.sub}` : ''}${p.from && p.to ? ' · дуга на карте — направление к конечной точке' : ' · без маршрута — дуги нет'}. Клик — открыть карточку, крестик — открепить`}
                    >
                      <button
                        type="button"
                        className="flex min-w-0 items-center gap-1.5 py-0.5 text-left"
                        onClick={() => reopenPin(p)}
                        aria-label={`Закладка ${p.label} — открыть карточку`}
                      >
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: pinColor(p) }} aria-hidden />
                        <span className="truncate font-mono text-[11px] font-semibold text-slate-700">{p.label}</span>
                      </button>
                      <button
                        type="button"
                        className="shrink-0 rounded-full p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-800"
                        onClick={() => unpin(p.key)}
                        aria-label={`Открепить закладку ${p.label}`}
                        title="Открепить закладку — её дуга исчезнёт с карты"
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  )
                })}
                <button
                  type="button"
                  className="ml-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                  onClick={() => setPins([])}
                  title="Открепить все закладки — все дуги направления исчезнут"
                >
                  снять все
                </button>
              </div>
            )}

            {/* подсказка инструмента рисования области */}
            {drawMode && (
              <div className="absolute left-2.5 top-2.5 z-[800] rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-md backdrop-blur">
                {drawMode === 'circle'
                  ? 'круг: клик — центр · клик — радиус · Esc'
                  : 'контур: клики — вершины · двойной клик — замкнуть · Esc'}
              </div>
            )}

            {/* выбранная область — плашка поверх карты */}
            {area && !drawMode && (
              <div className="absolute left-2.5 top-2.5 z-[800] flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-md backdrop-blur">
                <span className="font-semibold text-slate-800">
                  {area.kind === 'circle'
                    ? `круг · R ${Math.round(area.radiusM / 1000)} км`
                    : `контур · ${area.points.length} ${plural(area.points.length, ['вершина', 'вершины', 'вершин'])}`}
                </span>
                <Button
                  variant="ghost" size="sm"
                  className="h-5 w-5 p-0 text-slate-400 hover:text-slate-800"
                  onClick={() => setArea(null)}
                  title="Снять область"
                  aria-label="Снять область"
                >
                  <X className="h-3 w-3" aria-hidden />
                </Button>
              </div>
            )}

            {/* выбранный заказ — плашка поверх карты */}
            {selected && (
              <div className={`absolute left-1/2 z-[800] flex max-w-[min(92%,560px)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-200 bg-white/95 px-3 py-1.5 shadow-md backdrop-blur ${pins.length > 0 ? 'top-[3.3rem]' : 'top-2.5'}`}>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                  Заказ {selected.number}
                </span>
                <span className="text-xs text-slate-600">
                  {selected.loadPoint ?? '—'} → {selected.unloadPoint ?? '—'} · {selected.customer}
                </span>
                {(() => {
                  // Яндекс.Карты по точкам заказа: погрузка не указана — стартуем
                  // от завода АЭМЗ («погрузка всегда на заводе»)
                  const u = yandexRouteUrl([selected.loadPoint ?? BASE_CITY.label, selected.unloadPoint])
                  return u ? (
                    <Button
                      variant="outline" size="sm" className="h-6 gap-1 px-2 text-[11px]"
                      onClick={() => window.open(u, '_blank', 'noopener')}
                      title="Построить маршрут в Яндекс.Картах (новая вкладка): точка А (погрузка) и точка Б (выгрузка) подставятся автоматически — как кнопка реестра заявок"
                    >
                      <Route className="h-3 w-3" aria-hidden />Яндекс.Карты
                    </Button>
                  ) : null
                })()}
                <Button
                  variant="ghost" size="sm"
                  className="h-6 w-6 p-0 text-slate-400 hover:text-slate-800"
                  onClick={() => setSelectedId(null)}
                  title="Снять заказ с карты"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            )}

            {/* легенда — компактный попап поверх карты (прячется, когда
                открыта любая карточка точки — они делят правый-верх карты) */}
            {legendOpen && visibleCards.length === 0 && (
              <div className="absolute right-2.5 top-2.5 z-[800] w-[248px] rounded-lg border border-slate-200 bg-white/95 p-2.5 shadow-md backdrop-blur">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                  Легенда
                  <button
                    type="button"
                    className="text-slate-400 hover:text-slate-800"
                    onClick={() => setLegendOpen(false)}
                    aria-label="Скрыть легенду"
                    title="Скрыть легенду"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
                <div className="mt-2 flex flex-col gap-1.5 text-[11px] text-slate-600">
                  <span className="flex items-center gap-2" title="Клик по точке с 2+ сущностями — вокруг неё раскрывается «паутинка» маленьких кружков: каждый — своя сущность, клик по кружку — выбрать её">
                    <span className="shrink-0" aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="3" fill="#0f172a" /><circle cx="12" cy="3" r="2.2" fill={C_ATI} /><circle cx="12" cy="11" r="2.2" fill={C_ATI} /><circle cx="2" cy="11" r="2.2" fill={C_UNLOAD} /><path d="M7 7 L12 3 M7 7 L12 11 M7 7 L2 11" stroke="#0f172a" strokeWidth="0.8" stroke-dasharray="1.5 1.5" fill="none" /></svg>
                    </span>
                    выбор по точке — клик по точке с 2+ сущностями раскрывает кружки-выборы на карте
                  </span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />заказы АЭМЗ — бирюзовые точки выгрузки (размер — по числу заказов)</span>
                  <span className="flex items-center gap-2" title="Заказы, которые логист добавил сам через «Создать заявку» и АЭМЗ поток — КРАСНЫЕ точки: виден источник работы. Город только с такими заказами — сплошной красный, смешанный — кружок из половинок бирюзового и красного со своими числами"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_INTAKE }} aria-hidden />заказ из «Создать заявку» (АЭМЗ поток) — КРАСНАЯ точка</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_BASE }} aria-hidden />завод АЭМЗ — зелёный значок «АЭ» (погрузка)</span>
                  <span className="flex items-center gap-2" title="ЕДИНАЯ категория ATI.su — точки ФИОЛЕТОВЫЕ: заявки биржи и грузы площадок одним цветом (способ добавления — бейдж в карточке), несколько карточек открываются одновременно"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />ATI.su — заявки биржи и грузы площадок — ФИОЛЕТОВЫЕ (категория — бейдж в карточке)</span>
                  <span className="flex items-center gap-2" title="ВЗЯТЫЕ с площадок ATI.SU заявки/грузы НЕ пропадают с карты (директива «взятая заявка меняет цвет, а не исчезает»): подсвечиваются ИЗУМРУДНЫМ — кружки-выборы у точки, мигающие точки открытой карточки, дуга закладки, бейдж «взята в заявки · ведёт…»"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_TAKEN }} aria-hidden />взята в заявки с площадки — ИЗУМРУДНАЯ подсветка, не пропадает</span>
                  <span className="flex items-center gap-2" title="Соседние точки на далёком зуме — один кружок, поделённый на секторы цветов ролей с числами; клик — ПОПАП С КНОПКАМИ ЗАЯВОК: кнопка выбирает заявку СРАЗУ, без приближения; «Раскрыть точки» — кружки-выборы с любого зума">
                    <span className="shrink-0" aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6.5" fill={C_ATI} /><path d="M7 7 L7 0.5 A6.5 6.5 0 0 1 13.5 7 Z" fill={C_ATI} /><path d="M7 7 L13.5 7 A6.5 6.5 0 0 1 7 13.5 Z" fill={C_UNLOAD} /></svg>
                    </span>
                    кластер точек — кнопки заявок без приближения; «Раскрыть» — с любого зума
                  </span>
                  <span className="flex items-center gap-2" title="Дуги со стрелками — ТОЛЬКО у ВЫБРАННЫХ пользователем сущностей (закладки вверху карты): клик по точке запоминает закладку и рисует её дугу к конечной точке; открепление — крестик на чипе, выключить все — тумблер «Дуги направления»">
                    <span className="shrink-0" aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 14 14"><path d="M1.5 11.5 Q6.5 2.5 12 5" fill="none" stroke="#0d9488" strokeWidth="1.8" /><path d="M12 5 L9 4.6 L11.7 7.6 Z" fill="#0d9488" /></svg>
                    </span>
                    дуги — только у выбранных сущностей (закладки): стрелка у конца — конечная точка
                  </span>
                  <span className="flex items-center gap-2" title="Точка выгрузки дуги закладки: маркер «В» на конце маршрута — виден С ЛЮБОГО зума, не сливаётся в кластер; 1 дуга — клик открывает карточку сущности, 2+ в одном городе — кружки-выборы; исчезает вместе с дугой (крестик на чипе или тумблер «Дуги направления»)">
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[8px] font-bold text-white" style={{ background: C_UNLOAD }} aria-hidden>В</span>
                    точка выгрузки «В» — конец дуги закладки, видна с любого зума
                  </span>
                  <span className="flex items-center gap-2" title="Закладки выбранных сущностей — вверху карты: клик по сущности запоминает её закладкой, крестик открепляет, «снять все» чистит разом; клик по чипу снова открывает карточку">
                    <Bookmark className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    закладки выбранных сущностей — вверху карты, крестик — открепить
                  </span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_TRIP }} aria-hidden />состав в рейсе — точка выгрузки текущего плеча</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_FREE }} aria-hidden />свободные составы — на базе, значок «Ф»</span>
                  <span className="flex items-center gap-2"><span className="intake-pin-blink h-3 w-3 shrink-0 rounded-full border-2 border-white" style={{ background: C_LOAD }} aria-hidden />выбранная сущность — точки мигают, остальные «тухнут» до 15%</span>
                  <span className="flex items-center gap-2" title="Клик по значку слоя — включить/выключить; обводка кругом или контуром фильтрует точки">
                    <Gavel className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    значки над картой — слои и инструменты
                  </span>
                </div>
              </div>
            )}

            {/* ——— ОТКРЫТЫЕ КАРТОЧКИ (НЕСКОЛЬКО, директива «можно открывать
                несколько карточек»): клик по сущностям (точка, кружок
                «паутинки», кнопка попапа, чип-закладка) открывает карточку
                — сколько кликов по разным сущностям, столько и карточек;
                каждая ПЛАВАЕТ независимо: перетаскивание за ручку/шапку,
                размер «−/+» у ручки, двойной клик по ручке — вернуть в угол,
                клик по карточке — поднять её наверх стопки; у каждой — своя
                фирма (догрузка официальным API ATI.SU) и своя история
                работы. Сущность исчезла из данных (груз взят в заявки,
                контакт удалён из тетради) — карточка закрывается сама ——— */}
            {visibleCards.map((c) => {
              if (c.kind === 'contact') {
                const ct = contacts.find((x) => x.id === c.id)
                if (!ct) return null
                return (
                  <ContactCardOverlay
                    key={c.key}
                    contact={ct}
                    onClose={() => closeCard(c.key)}
                    onFocus={() => focusCard(c.key)}
                  />
                )
              }
              const deal = c.kind === 'deal' ? state.deals.find((x) => x.id === c.id) ?? null : null
              const load = c.kind === 'board' ? boardLoads.find((x) => x.loadId === c.id) ?? null : null
              if (!deal && !load) return null
              return (
                <AtiCardOverlay
                  key={c.key}
                  deal={deal}
                  load={load}
                  deals={state.deals}
                  legByDealId={legByDealId}
                  otherLoads={load != null ? boardAgg.byCity.get(load.from)?.loads.filter((o) => o.loadId !== load.loadId) ?? [] : []}
                  onClose={() => closeCard(c.key)}
                  onFocus={() => focusCard(c.key)}
                  onOpenBoardLoad={(loadId) => openCard({ kind: 'board', id: loadId, markerId: `pin-board-${loadId}`, lat: null, lng: null })}
                  onClaimed={(loadId) => {
                    // груз взят в заявки — директива «взятая заявка НЕ пропадает,
                    // а подсвечивается»: карточка ОСТАЁТСЯ открытой (бейдж
                    // «взята в заявки · ведёт…», изумрудные точки появятся после
                    // обновления state), слой площадок и состояние перечитываются
                    authFetch('/kontur/api/atisu/boards').then((r) => (r.ok ? r.json() : null)).then((j) => {
                      if (j?.loads) setBoardLoads(j.loads.filter((ll: AtiBoardLoadDto) => !ll.removedAt))
                    }).catch(() => {})
                    onChanged?.()
                  }}
                  claimedBy={load != null ? claimedByLoad.get(load.loadId) ?? null : null}
                  takenDeal={deal != null && deal.source === 'board' && deal.status === 'active'}
                  onShowOnMap={() => showCardRouteOnMap(c)}
                  atiCopiedCity={atiCopiedCity}
                  setAtiCopiedCity={setAtiCopiedCity}
                  atiLoadHint={atiLoadHint}
                  setAtiLoadHint={setAtiLoadHint}
                  me={state.me ?? null}
                  basePoint={state.basePoint || 'Абинск (АЭМЗ)'}
                  runDealAction={runDealAction}
                  onCountered={() => onChanged?.()}
                  onPlan={(dd) => setPlanDeal(dd)}
                  onOpenTrip={onOpenTrip}
                />
              )
            })}

          </div>

          {/* строка счётчиков под картой */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1" title="Слой «Заказы АЭМЗ» включён сразу — бирюзовые точки выгрузки у заказчиков">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />заказы АЭМЗ — выгрузка (бирюзовый)
            </span>
            <span className="inline-flex items-center gap-1" title="Завод — погрузка всех заказов АЭМЗ, зелёный значок «АЭ»">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_BASE }} aria-hidden />завод «АЭ» — погрузка
            </span>
            <span className="inline-flex items-center gap-1" title="ЕДИНАЯ категория ATI.su — точки ФИОЛЕТОВЫЕ: заявки биржи (любыми способами) и грузы площадок одним цветом; способ добавления — бейдж в карточке; клик по точке — карточка (несколько карточек открываются одновременно)">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_ATI }} aria-hidden />
              ATI.su — заявки биржи и грузы площадок (фиолетовый)
            </span>
            <span className="inline-flex items-center gap-1" title="ВЗЯТЫЕ с площадок ATI.SU заявки/грузы НЕ пропадают с карты: подсвечиваются ИЗУМРУДНЫМ (кружки-выборы, мигающие точки карточки, дуга закладки, бейдж «взята в заявки»)">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_TAKEN }} aria-hidden />
              взята в заявки (изумрудная подсветка)
            </span>
            <span className="inline-flex items-center gap-1" title="Дуги направления — ТОЛЬКО у выбранных пользователем сущностей (закладки вверху карты): цвет дуги — цвет точки, стрелка у конца — конечная точка; открепить закладку — крестик на чипе, выключить ВСЕ дуги — тумблер в тулбаре">
              <MoveUpRight className="h-3.5 w-3.5" style={{ color: C_UNLOAD }} aria-hidden />
              {showDirs
                ? <>дуги — только у выбранных: {flows.length} {plural(flows.length, ['направление', 'направления', 'направлений'])} — стрелка — конечная точка</>
                : <span className="text-slate-400">дуги направления выключены</span>}
            </span>
            <span className="inline-flex items-center gap-1" title="Закладки выбранных сущностей — чипы вверху карты: клик по точке запоминает сущность, крестик открепляет, «снять все» чистит разом; дуги строятся только у закладок с маршрутом">
              <Bookmark className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              закладок: {pins.length}
            </span>
            <span className="inline-flex items-center gap-1" title="Клик по бирюзовой точке выгрузки (или синей погрузке) — заказ выбирается: точки мигают, рисуется яркая дуга направления и плашка с кнопкой Яндекс.Карт; в городе 2+ заказов — кружки-выборы; повторный клик — снять выбор">
              <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_LOAD }} aria-hidden />выбранная сущность — мигает, остальные тухнут
            </span>
            <span className="inline-flex items-center gap-1" title="ВЫБОР ПО ТОЧКЕ: клик по точке с 2+ сущностями раскрывает кружки-выборы на самой карте — без текстового списка; клик по кружку — карточка именно этой сущности">
              <span className="h-2.5 w-2.5 rounded-full opacity-30" style={{ background: C_ATI }} aria-hidden />выбор по точке — кружки у точки (клик по точке)
            </span>
            <span className="ml-auto flex items-center gap-2">
              {unresolvable > 0 && (
                <span className="text-slate-400" title={cities.miss.join('; ')}>без координат: {unresolvable}</span>
              )}
              {show.atisu && atiAgg.outOfRf > 0 && (
                <span className="text-slate-400" title="Заявки ATI.SU за широкой рамкой России (заграничные города) — на карту не идут">вне рамки РФ: {atiAgg.outOfRf}</span>
              )}
              {show.atisu && boardAgg.noGeo > 0 && (
                <span className="text-slate-400" title="Грузы площадок с городами без координат — на карту не идут">грузы без координат: {boardAgg.noGeo}</span>
              )}
              {show.atisu && boardAgg.outOfRf > 0 && (
                <span className="text-slate-400" title="Грузы с погрузкой за широкой рамкой России (заграничные города) — на карту не идут">грузов вне рамки РФ: {boardAgg.outOfRf}</span>
              )}
              {show.fleet && fleet.noGeo.length > 0 && (
                <span className="text-slate-400" title={fleet.noGeo.join('; ')}>без маршрута: {fleet.noGeo.length}</span>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* «Назначить водителя» из карточки на карте (директива «если
          заключаемся — передать дальше её в системе»): общий диалог подбора
          состава — свободным составом (новый рейс) или плечом к рейсу в
          работе (обратка); после назначения — перечитать состояние */}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(open) => { if (!open) setPlanDeal(null) }}
        onDone={(tripId) => {
          setPlanDeal(null)
          onChanged?.()
          if (tripId) onOpenTrip?.(tripId)
        }}
      />
    </div>
  )
}
