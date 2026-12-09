'use client'

/**
 * «Распределение и поиск» — вид «Карта» (контур собственного транспорта).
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
 *    (один чип, один календарь). Способ добавления читается по цвету и в
 *    карточке: ФИОЛЕТОВЫЕ — через API (с закрытой площадки), НЕБЕСНЫЕ —
 *    добавил пользователь (встречное/вручную), РОЗОВЫЕ — грузы площадок,
 *    ещё не взятые в заявки (автоматический срез по API); в одном городе
 *    кружок делится половинками со своими числами.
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
 *  — КНОПКИ «ОТКРЫТЬ В ЯНДЕКС.КАРТАХ» (как реестр заявок): точки А и Б
 *    (и промежуточные, если есть) подставляются в rtext автоматически —
 *    в плашке выбранного заказа, в карточках заявки и груза, в сделках
 *    контакта.
 *
 *  — КАРТОЧКИ-ОВЕРЛЕИ ПЕРЕТАСКИВАЮТСЯ ПО КАРТЕ (Task 173, директива
 *    «карточку — двигать по экрану в пределах карты»): единая карточка
 *    «ATI.su» и карточка контакта — ПЛАВАЮЩИЕ: ручка «⋮⋮⋮» над шапкой
 *    (мышь и палец) или шапка с кодом/бейджами (мышью) двигает карточку
 *    В ПРЕДЕЛАХ рамки карты (за границы не выезжает); двойной клик по
 *    ручке — вернуть в правый верхний угол.
 *
 * Назначение водителя с тягачом и прицепом на точку заказа — кнопкой
 * «Назначить состав» в реестре (режим «Список» раздела).
 */
import dynamic from 'next/dynamic'
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  Bookmark, CalendarDays, Circle, Gavel, GripHorizontal, Info, Lasso, Loader2, MapPin, MoveUpRight, Route, Sun, SunDim, X,
} from 'lucide-react'
import { ru } from 'react-day-picker/locale'
import { Button } from '@/components/kontur/ui/button'
import { Slider } from '@/components/ui/slider'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { resolveGeoPoint } from '@/lib/geo-point'
import { withBasePath } from '@/lib/kontur/base-path'
import { authFetch } from '@/lib/kontur/session-token'
import { getSessionToken } from '@/lib/api'
import { BASE_CITY } from '@/lib/zone-map-data'
import { pinSize } from '@/lib/pin-scale'
import { pointInArea } from '@/lib/map-area'
import { RF_WIDE_MIN_ZOOM, inRfWide } from '@/lib/rf-bounds'
import { openAtiBackhaulSearch, cityOfPoint } from '@/lib/kontur/atisu/ati-link'
import type { AtiBoardLoadDto, StateResponse } from '@/lib/kontur/client-types'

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
import type { AtiFirmSummary } from '@/lib/kontur/atisu/types'
import type { MapArea, ZoneMarker, ZoneMarkerItem, ZoneFlow } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

const C_LOAD = '#2563eb' // погрузка (не завод) — синий
const C_BASE = '#059669' // база АЭМЗ — зелёный
const C_UNLOAD = '#0d9488' // выгрузка заказов АЭМЗ — бирюзовый (слой «Заказы»)
const C_ATI = '#8b5cf6' // заявки ATI.SU, пришедшие АВТОМАТИЧЕСКИ (с закрытой
// площадки по API: source=board) — фиолетовый; заявки, добавленные ЧЕЛОВЕКОМ
// (встречное/вручную: manual/auto/webhook) — небесный C_HUMAN. В одном городе
// роды не смешиваются: кружок делится половинками со своими числами (как «Биржа»)
const C_HUMAN = '#0ea5e9' // заявки биржи от людей — небесный (добавил человек)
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

/** форма оплаты заявки (коды ATI.SU → по-русски, для карточки заявки) */
const PAYMENT_LABEL: Record<string, string> = {
  cashless_vat: 'безнал. с НДС',
  cashless: 'безнал.',
  cash: 'нал.',
  combi: 'комбинир.',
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

/** ПЛАВАЮЩАЯ КАРТОЧКА НАД КАРТОЙ (Task 173, директива «карточку — двигать
 *  по экрану в пределах карты»): карточку можно ПЕРЕТАСКИВАТЬ — за ручку
 *  «⋮⋮⋮» над шапкой (мышь и палец) или прямо за шапку с кодом и бейджами
 *  (мышью; кнопки и ссылки внутри шапки перетаскивание не начинают). Двигается
 *  ТОЛЬКО В ПРЕДЕЛАХ рамки карты — за её границы не выезжает (кламп по
 *  родителю-контейнеру карты); двойной клик по ручке возвращает карточку
 *  в правый верхний угол. Содержимое при перетаскивании не перерисовывается:
 *  дети — стабильные элементы, state позиции живёт внутри обёртки.
 */
function FloatingCard({ cardClass, label, children }: { cardClass: string; label: string; children: ReactNode }) {
  /** позиция карточки ВНУТРИ рамки карты: null — правый верхний угол */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLElement | null>(null)
  /** параметры активного перетаскивания (в ref — без лишних рендеров) */
  const drag = useRef<{ dx: number; dy: number; w: number; h: number; grip: boolean } | null>(null)
  /** предыдущий тап по ручке: двойной тап/клик — вернуть карточку в угол
   *  (нативный dblclick не ловим: preventDefault на pointerdown гасит
   *  генерируемые браузером mouse-события — считаем два тапа сами, мышь и палец) */
  const lastTap = useRef<{ x: number; y: number; t: number } | null>(null)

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

  return (
    <aside
      ref={ref}
      className={`absolute z-[900] flex max-h-[calc(100%-1.25rem)] max-w-[calc(100%-1.25rem)] flex-col overflow-y-auto rounded-xl shadow-lg backdrop-blur [scrollbar-width:thin] ${pos == null ? 'right-2.5 top-2.5' : ''} ${cardClass}`}
      style={pos != null ? { left: pos.x, top: pos.y } : undefined}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      aria-label={label}
    >
      {/* ручка перетаскивания: полоска «⋮⋮⋮» — тащить карточку по карте */}
      <div
        data-fc-grip
        className="mb-1 flex h-5 shrink-0 cursor-grab touch-none select-none items-center justify-center text-slate-300 hover:text-slate-500 active:cursor-grabbing"
        title="Перетащить карточку — она двигается в пределах карты; двойной клик — вернуть в правый верхний угол"
      >
        <GripHorizontal className="h-4 w-4" aria-hidden />
      </div>
      {children}
    </aside>
  )
}

/** Слои карты — «выбрать, что отображается»: значки с точками цветов */
type LayerKey = 'aemz' | 'atisu' | 'fleet' | 'contacts'
const C_BOARD = '#e11d48' // грузы площадок внутри категории ATI.su: те же
// грузи биржи, что ЕЩЁ НЕ взяты в заявки (автоматический срез по API);
// после «Взять в заявки» точка становится фиолетовой (способ — «по API»)
const C_CONTACT = '#0891b2' // контакты тетради — сине-циановый
const LAYER_COLOR: Record<LayerKey, string> = { aemz: C_UNLOAD, atisu: C_ATI, fleet: C_TRIP, contacts: C_CONTACT }
const LAYER_LABEL: Record<LayerKey, string> = {
  aemz: 'заказы АЭМЗ',
  atisu: 'ATI.su — заявки и грузы биржи',
  fleet: 'составы парка',
  contacts: 'контакты',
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
 *  без перечитывания слоёв */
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
  /** цвет чипа и дуги — цвет точки сущности на карте */
  color: string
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
}: {
  state: StateResponse
  /** заказы после табов-статусов/поиска/даты — те же, что в реестре */
  orders: StateResponse['orders']
  /** общий «пульс» платформы + события WS-шины: грузы площадок и контакты
   *  на карте — живые (клик по точке — карточка с полезными функциями) */
  liveTick?: number
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // ——— ДУГИ НАПРАВЛЕНИЯ ДВИЖЕНИЯ (как «АЭМЗ поток»): стрелка у конца дуги
  // показывает, КУДА едет груз — от погрузки к конечной точке (выгрузке).
  // Дуги строятся У ВСЕХ ТОЧЕК с началом и концом (агрегат по парам городов);
  // тумблер в тулбаре прячет их, если они мешают обзору точек ———
  const [showDirs, setShowDirs] = useState(true)
  // что показывать на карте: заказы АЭМЗ и ЕДИНАЯ категория «ATI.su»
  // (заявки биржи + грузы площадок — один слой/чип/календарь) — ВКЛЮЧЕНЫ
  // СРАЗУ, составы парка — по желанию
  const [show, setShow] = useState<Record<LayerKey, boolean>>({ aemz: true, atisu: true, fleet: false, contacts: true })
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
    aemz: { from: null, to: null }, atisu: { from: null, to: null }, fleet: { from: null, to: null }, contacts: { from: null, to: null },
  })
  // ——— слой «Грузы площадок»: грузы закрытых площадок ATI.SU (не взятые в
  // заявки) + слой «Контакты»: города сделок из тетради — обе подвкладки
  // «Распределения и поиска» теперь на ОДНОЙ карте. Данные — те же API,
  // что кормят подвкладки «Биржа» и «Контакты»; координаты грузов — от
  // биржи (fromLat/toLat), координаты контактов — resolveGeoPoint
  const [boardLoads, setBoardLoads] = useState<AtiBoardLoadDto[]>([])
  const [contacts, setContacts] = useState<ContactPointDTO[]>([])
  useEffect(() => {
    let alive = true
    // ЗАПРОСЫ С ТОКЕНОМ ВКЛАДКИ (authFetch / Authorization: Bearer): карта
    // раньше ходила «голым» fetch и жила только на cookie-сессии — в iframe-превью
    // (сторонние cookie блокируются) и при просроченной куке слой грузов получал
    // 401 и «пропадал» — заказы ATI.SU не были видны. Теперь токен вкладки идёт
    // заголовком, как у остальных панелей Контура.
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
    // тетрадь — ПЛАТФОРМЕННЫЙ API (/api/contacts) БЕЗ префикса /kontur:
    // токен платформы вкладки — заголовком Authorization (cookie нет — не беда)
    fetchJson<{ contacts?: ContactPointDTO[] }>(async () => {
      const t = getSessionToken()
      return fetch('/api/contacts', t ? { headers: { Authorization: `Bearer ${t}` } } : undefined)
    })
      .then((j) => {
        if (alive && j?.contacts) setContacts(j.contacts)
      })
    return () => { alive = false }
  }, [liveTick])

  // ——— ЕДИНАЯ КАРТОЧКА «ATI.su» (клик по фиолетовой/небесной/розовой
  // точке или кружку «паутинки»): заявка биржи и груз площадки — ОДИН вид
  // карточки с ДВУМЯ КАТЕГОРИЯМИ добавления («добавлена по API
  // автоматически» — фиолетовая заявка / розовый груз площадки, или
  // «добавлена пользователем» — небесная заявка); lat/lng — город точки
  // (для мигающего маркера выбора и затухания остальных)
  const [suCard, setSuCard] = useState<{ kind: 'deal' | 'board'; id: string; markerId: string; lat: number | null; lng: number | null } | null>(null)
  const su = useMemo(() => {
    if (!suCard) return null
    if (suCard.kind === 'deal') {
      const dd = state.deals.find((x) => x.id === suCard.id)
      return dd ? { kind: 'deal' as const, deal: dd } : null
    }
    const ll = boardLoads.find((x) => x.loadId === suCard.id)
    return ll ? { kind: 'board' as const, load: ll } : null
  }, [suCard, state.deals, boardLoads])
  // заявка / груз выбранной точки (сущность исчезла из состояния после
  // обновления — карточка закроется сама, рендером)
  const atiDeal = su?.kind === 'deal' ? su.deal : null
  const boardDeal = su?.kind === 'board' ? su.load : null
  // карточка точки контакта (клик по сине-циановой или кружку «паутинки»):
  // контакт тетради + телефон (звонок) + его сделки + города; lat/lng —
  // город точки (для мигающего маркера выбора и затухания остальных)
  const [contactCard, setContactCard] = useState<{ markerId: string; contactId: string; lat: number | null; lng: number | null } | null>(null)
  const contactDeal = useMemo(
    () => (contactCard ? contacts.find((c) => c.id === contactCard.contactId) ?? null : null),
    [contactCard, contacts],
  )
  // «Взять в заявки» с карты — POST boards {action:'claim'}: заявка появится
  // в state.deals (слой фиолетовый), груз уйдёт с розового слоя
  const [claimBusy, setClaimBusy] = useState<string | null>(null)
  // город, скопированный в буфер кнопкой «Открыть на ATI.SU» (подсказка в карточке)
  const [atiCopiedCity, setAtiCopiedCity] = useState<string | null>(null)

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
  const addPin = useCallback((p: SuPin) => {
    setPins((st) => (st.some((x) => x.key === p.key) ? st : [...st, p]))
  }, [])
  const unpin = useCallback((key: string) => setPins((st) => st.filter((x) => x.key !== key)), [])

  // фирма выбранной сущности ATI.su (заявка ИЛИ груз площадки — у обоих есть
  // код АТИ грузовладельца) — официальный API ATI.SU (GET /api/atisu/firm),
  // грузится КЛИКОМ по точке или чипу-закладке (fetchFirm); null пока ответ
  // не пришёл, firmPending — индикатор догрузки; поздние ответы более
  // ранних кликов отбрасываются
  const [firm, setFirm] = useState<AtiFirmSummary | null>(null)
  const [firmPending, setFirmPending] = useState(false)
  const firmReqId = useRef<string | null>(null)
  const fetchFirm = useCallback((kind: 'deal' | 'board', id: string, atiId: number, firmName: string, city: string) => {
    const reqId = `${kind}-${id}#${Date.now()}`
    firmReqId.current = reqId
    setFirm(null)
    setFirmPending(true)
    // authFetch — с токеном вкладки: в iframe-превью cookie-сессии нет,
    // карточка фирмы не должна зависеть от cookie
    authFetch(`/kontur/api/atisu/firm?atiId=${atiId}${firmName ? `&firm=${encodeURIComponent(firmName)}` : ''}${city ? `&city=${encodeURIComponent(city)}` : ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((res: { firm: AtiFirmSummary | null; source: 'live' | 'stub' }) => {
        if (firmReqId.current !== reqId) return // пришёл позднее другого клика
        if (res.firm) setFirm(res.firm)
      })
      .catch(() => { /* сеть недоступна — блок фирмы покажет «нет данных» */ })
      .finally(() => { if (firmReqId.current === reqId) setFirmPending(false) })
  }, [])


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

  // ——— история работы с фирмой заявки: последние заявки ТОЙ ЖЕ фирмы ———
  // (активные и закрытые: «работали ли ранее» — по прошлым заявкам биржи;
  // назначенные в рейсы видны по связи leg.dealId; сверху — самые свежие)
  const firmHistory = useMemo(() => {
    // имя фирмы: у заявки — грузовладелец сделки; у груза площадки — из
    // карточки фирмы (официальный API), когда она догрузится
    const firmName = atiDeal?.carrierFirm ?? (boardDeal && firm ? firm.firmName : null)
    if (!firmName) return []
    return state.deals
      .filter((d) => d.carrierFirm === firmName && d.id !== (atiDeal?.id ?? ''))
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  }, [atiDeal, boardDeal, firm, state.deals])
  // рейсы с плечами по сделкам фирмы (назначенные — «работа с фирмой шла»)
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
    type CityOrders = { agg: CityAgg; n: number; samples: string[]; ids: string[]; orders: StateResponse['orders'] }
    const loadBy = new Map<string, CityOrders>()
    const unloadBy = new Map<string, CityOrders>()
    const miss: string[] = []
    for (const o of aemzOrders) {
      const l = geoOf.loads.get(o.id)
      if (l) {
        const cur = loadBy.get(l.key) ?? { agg: l, n: 0, samples: [] as string[], ids: [] as string[], orders: [] as StateResponse['orders'] }
        cur.n += 1
        if (cur.samples.length < 8) cur.samples.push(o.number)
        cur.ids.push(o.id)
        cur.orders.push(o)
        loadBy.set(l.key, cur)
      } else if (o.loadPoint) miss.push(`погрузка: ${o.loadPoint}`)
      const u = geoOf.unloads.get(o.id)
      if (u) {
        const cur = unloadBy.get(u.key) ?? { agg: u, n: 0, samples: [] as string[], ids: [] as string[], orders: [] as StateResponse['orders'] }
        cur.n += 1
        if (cur.samples.length < 8) cur.samples.push(o.number)
        cur.ids.push(o.id)
        cur.orders.push(o)
        unloadBy.set(u.key, cur)
      } else if (o.unloadPoint) miss.push(`выгрузка: ${o.unloadPoint}`)
    }
    return { loadBy, unloadBy, miss }
  }, [aemzOrders, geoOf])

  // ——— ЕДИНАЯ КАТЕГОРИЯ «ATI.su»: заявки биржи ПОСЛЕ КАЛЕНДАРЯ слоя ———
  // один список и для точек-агрегатов, и для дуг направления: календарь
  // (окно погрузки loadDateFrom..loadDateTo) не считается дважды
  const atiDeals = useMemo(() => {
    const r = dateBy.atisu
    if (!r.from && !r.to) return state.deals.filter((d) => d.status !== 'cancelled')
    const dayMs = 86400000
    return state.deals.filter((d) => {
      if (d.status === 'cancelled') return false
      // сделка видна, если её окно погрузки ПЕРЕСЕКАЕТСЯ с диапазоном от–до;
      // пустой край — без ограничения; без даты — остаётся (не прятать работу)
      if (!d.loadDateFrom) return true
      const from = new Date(d.loadDateFrom).getTime()
      const to = d.loadDateTo ? new Date(d.loadDateTo).getTime() : from
      const selFrom = r.from ? r.from.getTime() : -Infinity
      const selTo = r.to ? r.to.getTime() + dayMs : Infinity
      return from < selTo && to + dayMs > selFrom
    })
  }, [state.deals, dateBy.atisu])

  // ——— грузы площадок ПОСЛЕ КАЛЕНДАРЯ и БЕЗ взятых в заявки ———
  // (тот же список питает точки-агрегаты и дуги направления)
  const boardUnclaimed = useMemo(() => {
    // грузы, уже взятые в заявки, не предлагаем повторно (id сделок по loadId)
    const claimed = new Set(state.deals.filter((d) => d.status === 'active').map((d) => d.loadId))
    const r = dateBy.atisu
    const dayMs = 86400000
    return boardLoads.filter((l) => {
      if (l.removedAt || claimed.has(l.loadId)) return false
      if ((r.from || r.to) && l.loadDateFrom) {
        const from = new Date(l.loadDateFrom).getTime()
        const to = l.loadDateTo ? new Date(l.loadDateTo).getTime() : from
        const selFrom = r.from ? r.from.getTime() : -Infinity
        const selTo = r.to ? r.to.getTime() + dayMs : Infinity
        if (!(from < selTo && to + dayMs > selFrom)) return false
      }
      return true
    })
  }, [boardLoads, state.deals, dateBy.atisu])

  /** ——— слой «ATI.su» (заявки биржи): активные сделки точками погрузки/
   *  выгрузки (агрегат по городам). КЛИК ПО ТОЧКЕ с 2+ заявками — «паутинка»
   *  выбора НА КАРТЕ (кружок-сущность у каждой заявки, цвет — способ
   *  добавления: небесный «добавил пользователь» / фиолетовый «через API»);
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
      if (!g) { noGeo.add(point); return null }
      if (!inRfWide(g.lat, g.lng)) { outOfRf.add(g.label); return null }
      return g
    }
    const add = (role: 'from' | 'to', deal: { point: string; kind: 'human' | 'api'; sample: string; firm: string; dealId: string; atiId: number | null; shortId: string; cargo: string }) => {
      const g = geoOf(deal.point)
      if (!g) return
      const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, from: null as RoleAgg | null, to: null as RoleAgg | null }
      const agg = cur[role] ?? { human: { n: 0, samples: [] as string[] }, api: { n: 0, samples: [] as string[] }, firms: [] as string[], dealIds: [] as string[], dealAtiIds: [] as number[], items: [] as ZoneMarkerItem[] }
      agg[deal.kind].n += 1
      if (agg[deal.kind].samples.length < 6) agg[deal.kind].samples.push(deal.sample)
      if (!agg.firms.includes(deal.firm) && agg.firms.length < 6) agg.firms.push(deal.firm)
      if (!agg.dealIds.includes(deal.dealId)) agg.dealIds.push(deal.dealId)
      if (deal.atiId != null && !agg.dealAtiIds.includes(deal.atiId)) agg.dealAtiIds.push(deal.atiId)
      // сущность для «паутинки» выбора: клик по кружку — карточка именно
      // этой заявки; payload — как у маркера (dealId + код АТИ + фирма + город)
      if (deal.atiId != null && !agg.items.some((x) => x.id === deal.dealId)) {
        agg.items.push({
          id: deal.dealId,
          label: deal.shortId,
          sub: `${deal.cargo} · ${deal.kind === 'human' ? 'добавил пользователь' : 'через API'} · ${deal.firm}`,
          color: deal.kind === 'human' ? C_HUMAN : C_ATI,
          payload: JSON.stringify({ dealId: deal.dealId, atiId: deal.atiId, firm: deal.firm, city: g.label }),
        })
      }
      cur[role] = agg
      byCity.set(g.label, cur)
    }
    for (const d of atiDeals) {
      const kind: 'human' | 'api' = isHumanSource(d.source) ? 'human' : 'api'
      const shortId = d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)
      const sample = `${shortId} · ${kind === 'human' ? 'от людей' : 'по API'} · ${d.cargo}`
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
      }
      add('from', rec)
      add('to', { ...rec, point: String(d.to) })
    }
    return { byCity, noGeo: noGeo.size, outOfRf: outOfRf.size, total: atiDeals.length }
  }, [atiDeals])

  /** ——— слой «Грузы площадок» (внутри категории «ATI.su»): НЕ взятые в
   *  заявки грузы закрытых площадок по городам погрузки (розовые). В городе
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
    for (const l of boardUnclaimed) {
      // точка погрузки (розовая) — по fromLat; выгрузку груза в слой не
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
  }, [boardUnclaimed])

  /** ——— слой «Контакты»: города сделок тетради (подвкладка «Контакты» на
   *  той же карте) — точки сине-циановые; координаты — resolveGeoPoint по
   *  городу из route («Абинск → Новороссийск»); payload — id контакта:
   *  КЛИК — карточка контакта (телефон-звонок, фирмы, сделки) ——— */
  const contactAgg = useMemo(() => {
    const byCity = new Map<string, { lat: number; lng: number; label: string; contacts: ContactPointDTO[] }>()
    const noGeo = new Set<string>()
    for (const c of contacts) {
      // города из маршрутов сделок контакта (route «Абинск → Новороссийск»);
      // городов нет — контакт остаётся только в тетради (подвкладка «Контакты»)
      const routes = c.deals.map((d) => String(d.route || '')).filter(Boolean)
      const citiesOf = new Set<string>()
      for (const r of routes) for (const part of r.split(/[→–—-]/)) {
        const t = part.trim()
        if (t) citiesOf.add(t)
      }
      for (const city of citiesOf) {
        const g = resolveGeoPoint(city)
        if (!g) { noGeo.add(city); continue }
        if (!inRfWide(g.lat, g.lng)) continue
        const cur = byCity.get(g.label) ?? { lat: g.lat, lng: g.lng, label: g.label, contacts: [] as ContactPointDTO[] }
        cur.contacts.push(c)
        byCity.set(g.label, cur)
      }
    }
    return { byCity, noGeo: noGeo.size, total: contacts.length }
  }, [contacts])

  /** ——— слой «Составы парка»: в рейсе (текущее плечо → точка выгрузки) и
   *  свободные (на базе) — занятость парка видна ярко до назначения ——— */
  const fleet = useMemo(() => {
    // календарь слоя: рейс виден, если дата погрузки его текущего плеча
    // (leg.loadDatePlan, ISO) попадает в выбранный диапазон от–до
    // (пустой край — без ограничения); null/null — все даты
    const dayMs = 86400000
    const r = dateBy.fleet
    const activeTrips = state.trips.filter((t) => {
      if (t.status !== 'active') return false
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
  }, [state.trips, state.drivers, dateBy.fleet])


  /** маркеры слоёв: точки агрегируются по городам, кружки одного города
   *  раскладываются в ряд по своим размерам (крупный не наезжает на соседа) */
  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    const inArea = (lat: number, lng: number): boolean => !area || pointInArea(lat, lng, area)
    const ROW_GAP = 6

    // — заказы АЭМЗ: погрузка (завод — база) и выгрузка. В городе 2+
    // заказов — клик раскрывает «паутинку» выбора НА КАРТЕ (кружок-заказ) —
    if (show.aemz) {
      for (const { agg, n, samples, ids, orders } of cities.loadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const isBase = agg.lat === BASE_CITY.lat && agg.lng === BASE_CITY.lng
        out.push({
          id: `load-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: isBase ? C_BASE : C_LOAD,
          count: n,
          icon: isBase ? 'АЭ' : 'П',
          dim: true,
          payload: JSON.stringify({ kind: 'aemz', orderId: ids[0] ?? null }),
          items: orders.slice(0, 16).map((o) => ({
            id: o.id,
            label: o.number,
            sub: [o.customer, o.loadPoint].filter(Boolean).join(' · '),
            payload: JSON.stringify({ kind: 'aemz', orderId: o.id }),
          })),
          title: agg.label,
          subtitle: isBase
            ? `завод АЭМЗ — погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`
            : `погрузка · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
          rows: samples,
          note: 'клик — выбрать заказ города: 2+ заказов — кружки-выборы на карте, затем мигающие точки и дуга направления',
        })
      }
      for (const { agg, n, samples, ids, orders } of cities.unloadBy.values()) {
        if (!inArea(agg.lat, agg.lng)) continue
        out.push({
          id: `unload-${agg.key}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_UNLOAD,
          count: n,
          dim: true,
          payload: JSON.stringify({ kind: 'aemz', orderId: ids[0] ?? null }),
          items: orders.slice(0, 16).map((o) => ({
            id: o.id,
            label: o.number,
            sub: [o.customer, o.unloadPoint].filter(Boolean).join(' · '),
            payload: JSON.stringify({ kind: 'aemz', orderId: o.id }),
          })),
          title: agg.label,
          subtitle: `выгрузка у заказчика · ${n} ${plural(n, ['заказ', 'заказа', 'заказов'])}`,
          rows: samples,
          note: 'клик — выбрать заказ города: 2+ заказов — кружки-выборы на карте, затем мигающие точки, дуга и Яндекс.Карты',
        })
      }
    }

    // — ATI.su (ЕДИНАЯ категория — заявки биржи): города с ролями
    // погрузки/выгрузки. Способ добавления читается ЦВЕТОМ: небесная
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
          // обе половинки в одном городе: пользователь | по API
          const mixed = a.human.n > 0 && a.api.n > 0
          out.push({
            id: `ati-${role}-${label}`,
            lat: agg.lat, lng: agg.lng, label: agg.label,
            color: mixed ? C_ATI : (a.human.n > 0 ? C_HUMAN : C_ATI),
            count: total,
            halves: mixed ? [{ color: C_HUMAN, count: a.human.n }, { color: C_ATI, count: a.api.n }] : undefined,
            dx,
            dim: true,
            payload,
            items: a.items.slice(0, 16),
            title: agg.label,
            subtitle: `${role === 'from' ? 'погрузка' : 'выгрузка'} ATI.su · ${total} ${plural(total, ['заявка', 'заявки', 'заявок'])}${a.human.n > 0 ? ` (пользователь ${a.human.n} · по API ${a.api.n})` : ''}`,
            rows: [...a.human.samples, ...a.api.samples].slice(0, 8),
            note: 'категория ATI.su: небесная — добавил пользователь, фиолетовая — через API; клик — кружки-выборы заявок на карте, затем карточка заявки и фирмы',
          })
        })
      }
    }

    // — грузы площадок (розовые, ВНУТРИ категории «ATI.su»): НЕ взятые в
    // заявки грузы закрытых площадок по городам погрузки (автоматический
    // срез по API — способ добавления «через API»); в городе 2+ грузов —
    // КЛИК раскрывает «паутинку» выбора: кружок-груз, клик — карточка
    // груза с кнопкой «Взять в заявки» прямо с карты
    if (show.atisu) {
      for (const [label, agg] of boardAgg.byCity.entries()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const l = agg.loads[0]
        if (!l) continue
        const payload = JSON.stringify({ loadId: l.loadId, kind: 'board', lat: agg.lat, lng: agg.lng })
        out.push({
          id: `board-${label}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_BOARD,
          count: agg.loads.length,
          dim: true,
          payload,
          items: agg.loads.slice(0, 16).map((x) => ({
            id: x.loadId,
            label: x.atiId != null ? `ATI ${x.atiId}` : (x.cargoNumber ?? x.loadId.slice(0, 8)),
            sub: `${x.from} → ${x.to}${x.rate != null ? ` · ${x.rate.toLocaleString('ru-RU')} ₽` : ''} · через API (площадка)`,
            payload: JSON.stringify({ loadId: x.loadId, kind: 'board', lat: agg.lat, lng: agg.lng }),
          })),
          title: agg.label,
          subtitle: `площадка · ${agg.loads.length} ${plural(agg.loads.length, ['груз', 'груза', 'грузов'])} ждут заявки · срез по API`,
          rows: agg.loads.slice(0, 8).map((x) =>
            `${x.atiId != null ? `ATI ${x.atiId}` : (x.cargoNumber ?? x.loadId.slice(0, 8))} · ${x.from} → ${x.to}${x.rate != null ? ` · ${x.rate.toLocaleString('ru-RU')} ₽` : ''}`,
          ),
          note: 'розовая точка — грузы закрытых площадок (категория ATI.su): клик — кружки-выборы грузов, затем карточка груза и «Взять в заявки»',
        })
      }
    }

    // — контакты тетради (сине-циановые): города сделок из памяти контактов;
    // в городе 2+ контактов — «паутинка» выбора (кружок-контакт); payload —
    // id контакта: КЛИК — карточка контакта (телефон, компании, сделки)
    if (show.contacts) {
      for (const [label, agg] of contactAgg.byCity.entries()) {
        if (!inArea(agg.lat, agg.lng)) continue
        const c = agg.contacts[0]
        if (!c) continue
        const payload = JSON.stringify({ contactId: c.id, kind: 'contact', lat: agg.lat, lng: agg.lng })
        out.push({
          id: `contact-${label}`,
          lat: agg.lat, lng: agg.lng, label: agg.label,
          color: C_CONTACT,
          count: agg.contacts.length,
          icon: 'К',
          dim: true,
          payload,
          items: agg.contacts.slice(0, 16).map((x) => ({
            id: x.id,
            label: x.name,
            sub: `${x.company} · ${x.dealsTotal} ${plural(x.dealsTotal, ['сделка', 'сделки', 'сделок'])}`,
            payload: JSON.stringify({ contactId: x.id, kind: 'contact', lat: agg.lat, lng: agg.lng }),
          })),
          title: agg.label,
          subtitle: `тетрадь · ${agg.contacts.length} ${plural(agg.contacts.length, ['контакт', 'контакта', 'контактов'])} работали с городом`,
          rows: agg.contacts.slice(0, 8).map((x) => `${x.name} · ${x.company}`),
          note: 'сине-циановая точка — города сделок из тетради: клик — кружки-выборы контактов, затем карточка контакта и звонок',
        })
      }
    }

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
    // всегда СИНЯЯ, выгрузка — бирюзовая (яркость не приглушается ползунком)
    if (selected) {
      const l = geoOf.loads.get(selected.id)
      const u = geoOf.unloads.get(selected.id)
      if (l) {
        out.push({
          id: 'sel-load', lat: l.lat, lng: l.lng, label: l.label,
          color: C_LOAD, count: 1, blink: true,
          title: selected.loadPoint ?? l.label,
          subtitle: 'погрузка выбранного заказа',
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: 'синяя мигающая точка — «откуда отправляем»: погрузка этого заказа',
        })
      }
      if (u) {
        out.push({
          id: 'sel-unload', lat: u.lat, lng: u.lng, label: u.label,
          color: C_UNLOAD, count: 1, blink: true,
          title: selected.unloadPoint ?? u.label,
          subtitle: 'выгрузка выбранного заказа',
          rows: [`заказ ${selected.number}`, selected.customer ?? ''],
          note: 'мигающая точка — выгрузка этого заказа: состав поедет сюда',
        })
      }
    }

    // ——— ВЫБРАННАЯ ЗАЯВКА ATI.su — мигающие точки её маршрута (цвет —
    // способ добавления); остальные точки карты при выборе «тухнут»
    // до минимума (dim), выбранное — ярко и мигает ———
    if (atiDeal) {
      const gf = resolveGeoPoint(String(atiDeal.from))
      const gt = resolveGeoPoint(String(atiDeal.to))
      const human = isHumanSource(atiDeal.source)
      const c = human ? C_HUMAN : C_ATI
      const rows = [`заявка ${atiDeal.atiId != null ? `ATI ${atiDeal.atiId}` : atiDeal.loadId.slice(0, 8)}`, atiDeal.cargo]
      if (gf && inRfWide(gf.lat, gf.lng)) {
        out.push({
          id: 'ati-sel-from', lat: gf.lat, lng: gf.lng, label: gf.label,
          color: c, count: 1, blink: true,
          title: String(atiDeal.from),
          subtitle: 'погрузка выбранной заявки',
          rows,
          note: `мигающая точка — погрузка выбранной заявки (${human ? 'добавил пользователь' : 'через API'})`,
        })
      }
      if (gt && inRfWide(gt.lat, gt.lng)) {
        out.push({
          id: 'ati-sel-to', lat: gt.lat, lng: gt.lng, label: gt.label,
          color: c, count: 1, blink: true,
          title: String(atiDeal.to),
          subtitle: 'выгрузка выбранной заявки',
          rows,
          note: 'мигающая точка — выгрузка выбранной заявки: груз поедет сюда',
        })
      }
    }

    // выбранный груз площадки — мигающая розовая точка города погрузки
    if (suCard?.kind === 'board' && boardDeal && suCard.lat != null && suCard.lng != null) {
      out.push({
        id: 'board-sel', lat: suCard.lat, lng: suCard.lng, label: boardDeal.from,
        color: C_BOARD, count: 1, blink: true,
        title: boardDeal.from,
        subtitle: 'город выбранного груза площадки',
        rows: [`${boardDeal.atiId != null ? `ATI ${boardDeal.atiId}` : (boardDeal.cargoNumber ?? boardDeal.loadId.slice(0, 8))}`, boardDeal.to],
        note: 'мигающая розовая точка — выбранный груз площадки ждёт решения «Взять в заявки»',
      })
    }

    // выбранный контакт тетради — мигающая сине-циановая точка города
    if (contactCard && contactDeal && contactCard.lat != null && contactCard.lng != null) {
      out.push({
        id: 'contact-sel', lat: contactCard.lat, lng: contactCard.lng, label: contactCard.markerId.replace(/^contact-/, ''),
        color: C_CONTACT, count: 1, blink: true,
        title: contactDeal.name,
        subtitle: 'город выбранного контакта',
        rows: [contactDeal.name, contactDeal.company],
        note: 'мигающая сине-циановая точка — выбранный контакт тетради',
      })
    }
    return out
  }, [show.aemz, show.atisu, show.fleet, show.contacts, selected, cities, atiAgg, fleet, boardAgg, contactAgg, area, geoOf, atiDeal, suCard, boardDeal, contactCard, contactDeal])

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
        color: p.color,
        payload: entityPayload(p, e.label),
      }))
      const single = e.list.length === 1 ? e.list[0] : null
      out.push({
        id: `pinend-${k}`,
        lat: e.lat, lng: e.lng, label: `Выгрузка · ${e.label}`,
        color: single ? single.color : C_UNLOAD,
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
  }, [showDirs, pins, state.deals])

  /** маркеры карты: слои + мигающие точки выбранных карточек + точки
   *  выгрузки закладок «В» (конкатенация — единый массив для ZoneMapView) */
  const mapMarkers = useMemo<ZoneMarker[]>(() => [...markers, ...pinEnds], [markers, pinEnds])

  /** ——— ДУГИ НАПРАВЛЕНИЯ — ТОЛЬКО У ВЫБРАННЫХ ПОЛЬЗОВАТЕЛЕМ сущностей
   *  (ЗАКЛАДКИ вверху карты), не «все сразу»: клик по точке запоминает
   *  сущность закладкой — у неё и рисуется дуга со СТРЕЛКОЙ у конца —
   *  КУДА едет груз (от погрузки к КОНЕЧНОЙ точке, выгрузке); открепить
   *  закладку — крестик на чипе (или «снять все»), ВЫКЛЮЧИТЬ ВСЕ ДУГИ —
   *  тумблер «Дуги направления» в тулбаре. Цвет дуги — цвет точки:
   *  сплошная синяя — заказ АЭМЗ, пунктир фиолетовая/небесная — заявка
   *  биржи (категория добавления: через API / добавил пользователь),
   *  пунктир розовая — груз площадки (автоматический срез по API).
   *  Активная сущность (открытая карточка / выбранный заказ) — яркая
   *  дуга с БОЛЬШОЙ стрелкой поверх остальных ——— */
  const flows = useMemo<ZoneFlow[]>(() => {
    if (!showDirs) return []
    const out: ZoneFlow[] = []
    // активная сущность: выбранный заказ АЭМЗ / открытая карточка ATI.su /
    // открытая карточка контакта — её дуга делается яркой и большой
    const activeKey = selectedId != null
      ? `aemz-${selectedId}`
      : suCard != null
        ? `${suCard.kind}-${suCard.id}`
        : contactCard != null
          ? `contact-${contactCard.contactId}`
          : null
    // дуги — только у ЗАКЛАДОК (сущностей, выбранных кликом): у закладки
    // должен быть маршрут — начало и конец; контакты — без дуги
    for (const p of pins) {
      if (!p.from || !p.to) continue
      if (p.from.lat === p.to.lat && p.from.lng === p.to.lng) continue
      const active = p.key === activeKey
      const catNote = p.kind === 'aemz'
        ? 'заказ АЭМЗ'
        : p.kind === 'deal'
          ? (p.category === 'human' ? 'добавил пользователь' : 'через API')
          : p.kind === 'board'
            ? 'груз площадки · срез по API'
            : 'контакт тетради'
      out.push({
        id: `pin-${p.key}`,
        from: [p.from.lat, p.from.lng],
        to: [p.to.lat, p.to.lng],
        color: p.color,
        count: active ? 3 : 2,
        dashed: p.kind !== 'aemz',
        arrowScale: active ? 1.8 : 1.15,
        title: `${p.label} · ${p.from.label} → ${p.to.label}`,
        subtitle: `${active ? 'выбранная сущность · ' : 'закладка · '}${catNote}`,
        rows: [p.sub ?? ''].filter(Boolean),
        note: active
          ? 'яркая дуга с большой стрелкой — активная сущность: карточка открыта, остальные точки карты «тухнут»'
          : 'дуга закладки — сущность выбрана кликом; стрелка у конца показывает конечную точку; открепить — крестик на чипе вверху карты',
      })
    }
    return out
  }, [showDirs, pins, selectedId, suCard, contactCard])

  // область готова (или снята Esc'ом): сохраняем и гасим инструмент рисования
  const handleArea = useCallback((a: MapArea | null) => {
    setArea(a)
    setDrawMode(null)
  }, [])


  // ——— клик по точке/кружку «паутинки» — ЕДИНАЯ точка входа (по payload):
  // 1) {dealId, atiId, firm, city} — заявка биржи и 2) {kind:'board',
  //    loadId} — груз площадки: ЕДИНАЯ карточка «ATI.su» (категория —
  //    способ добавления: «по API автоматически» / «добавлена
  //    пользователем»); 3) {kind:'aemz', orderId} — заказ АЭМЗ: плашка,
  //    мигающие точки; 4) {kind:'contact', contactId} — контакт тетради.
  //    Каждый выбор ЗАПОМИНАЕТСЯ ЗАКЛАДКОЙ вверху карты (дуги строятся
  //    только у закладок); повторный клик по той же точке — карточку
  //    свернуть (закладка остаётся; открепить — крестик на чипе)
  const handleMarkerClick = useCallback((id: string, payload?: string) => {
    if (!payload) return
    let data: { dealId?: string; atiId?: number; firm?: string; city?: string; kind?: string; loadId?: string; contactId?: string; orderId?: string | null; lat?: number; lng?: number }
    try { data = JSON.parse(payload) } catch { return }

    // заказ АЭМЗ — выбор на карте + закладка маршрута (дуга — до открепления)
    if (data.kind === 'aemz') {
      if (!data.orderId) return
      if (selectedId === data.orderId) { setSelectedId(null); return }
      setSelectedId(data.orderId)
      setSuCard(null)
      setContactCard(null)
      const o = aemzOrders.find((x) => x.id === data.orderId)
      if (o) {
        const l = geoOf.loads.get(o.id) ?? null
        const u = geoOf.unloads.get(o.id) ?? null
        addPin({
          key: `aemz-${o.id}`, kind: 'aemz', refId: o.id, label: o.number, color: C_LOAD,
          sub: `${o.loadPoint ?? l?.label ?? ''} → ${o.unloadPoint ?? u?.label ?? ''}`,
          from: l ? { lat: l.lat, lng: l.lng, label: l.label } : null,
          to: u ? { lat: u.lat, lng: u.lng, label: u.label } : null,
        })
      }
      return
    }

    // груз площадки (категория «ATI.su», добавлена по API автоматически) —
    // единая карточка + закладка (координаты маршрута — в самой закладке)
    if (data.kind === 'board' && data.loadId) {
      if (suCard?.markerId === id) { setSuCard(null); return }
      setSuCard({ kind: 'board', id: data.loadId, markerId: id, lat: data.lat ?? null, lng: data.lng ?? null })
      setSelectedId(null)
      setContactCard(null)
      const ld = boardLoads.find((x) => x.loadId === data.loadId)
      if (ld) {
        const gf = typeof ld.fromLat === 'number' && typeof ld.fromLng === 'number'
          ? { lat: ld.fromLat, lng: ld.fromLng, label: ld.from }
          : resolveGeoPoint(ld.from)
        const gt = typeof ld.toLat === 'number' && typeof ld.toLng === 'number'
          ? { lat: ld.toLat, lng: ld.toLng, label: ld.to }
          : resolveGeoPoint(ld.to)
        addPin({
          key: `board-${ld.loadId}`, kind: 'board', refId: ld.loadId, color: C_BOARD, category: 'api',
          label: ld.atiId != null ? `ATI ${ld.atiId}` : (ld.cargoNumber ?? ld.loadId.slice(0, 8)),
          sub: `${ld.from} → ${ld.to}`,
          from: gf && inRfWide(gf.lat, gf.lng) ? { lat: gf.lat, lng: gf.lng, label: gf.label } : null,
          to: gt && inRfWide(gt.lat, gt.lng) ? { lat: gt.lat, lng: gt.lng, label: gt.label } : null,
        })
      }
      // фирма груза площадки — тоже грузится карточкой (у груза есть код АТИ)
      if (ld && ld.atiId != null) fetchFirm('board', ld.loadId, ld.atiId, '', ld.from)
      return
    }

    // контакт тетради — карточка + закладка (маршрута нет — дуги не будет)
    if (data.kind === 'contact' && data.contactId) {
      if (contactCard?.markerId === id) { setContactCard(null); return }
      setContactCard({ markerId: id, contactId: data.contactId, lat: data.lat ?? null, lng: data.lng ?? null })
      setSelectedId(null)
      setSuCard(null)
      const c = contacts.find((x) => x.id === data.contactId)
      if (c) addPin({ key: `contact-${c.id}`, kind: 'contact', refId: c.id, label: c.name, sub: c.company, color: C_CONTACT })
      return
    }

    // заявка биржи (категория — по способу добавления) — единая карточка
    if (!data.dealId || !data.atiId) return
    if (suCard?.markerId === id) { setSuCard(null); return }
    setSuCard({ kind: 'deal', id: data.dealId, markerId: id, lat: data.lat ?? null, lng: data.lng ?? null })
    setSelectedId(null)
    setContactCard(null)
    const d = state.deals.find((x) => x.id === data.dealId)
    if (d) {
      const gf = resolveGeoPoint(String(d.from))
      const gt = resolveGeoPoint(String(d.to))
      const human = isHumanSource(d.source)
      addPin({
        key: `deal-${d.id}`, kind: 'deal', refId: d.id, color: human ? C_HUMAN : C_ATI, category: human ? 'human' : 'api',
        label: d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8),
        sub: `${d.from} → ${d.to}`,
        from: gf && inRfWide(gf.lat, gf.lng) ? { lat: gf.lat, lng: gf.lng, label: gf.label } : null,
        to: gt && inRfWide(gt.lat, gt.lng) ? { lat: gt.lat, lng: gt.lng, label: gt.label } : null,
      })
    }
    // фирма грузовладельца — официальное API ATI.SU (загружается кликом;
    // поздние ответы более ранних кликов отбрасываются)
    if (d && d.atiId != null) fetchFirm('deal', d.id, d.atiId, d.carrierFirm ?? '', d.from)
  }, [suCard, contactCard, selectedId, aemzOrders, boardLoads, contacts, state.deals, geoOf, addPin, fetchFirm])

  // клик по чипу-закладке вверху карты — снова открыть карточку сущности
  // (и догрузить фирму, если код АТИ у сущности есть)
  const reopenPin = useCallback((p: SuPin) => {
    if (p.kind === 'aemz') { setSelectedId(p.refId); setSuCard(null); setContactCard(null); return }
    if (p.kind === 'contact') {
      setContactCard({ markerId: `pin-${p.refId}`, contactId: p.refId, lat: null, lng: null })
      setSelectedId(null); setSuCard(null); return
    }
    setSuCard({ kind: p.kind, id: p.refId, markerId: `pin-${p.refId}`, lat: p.from?.lat ?? null, lng: p.from?.lng ?? null })
    setSelectedId(null)
    setContactCard(null)
    if (p.kind === 'deal') {
      const d = state.deals.find((x) => x.id === p.refId)
      if (d?.atiId != null) fetchFirm('deal', d.id, d.atiId, d.carrierFirm ?? '', d.from)
    } else {
      const ld = boardLoads.find((x) => x.loadId === p.refId)
      if (ld?.atiId != null) fetchFirm('board', ld.loadId, ld.atiId, '', ld.from)
    }
  }, [state.deals, boardLoads, fetchFirm])

  // цвет «Светофора» фирмы — для чипа карточки
  const tfTone = (tf?: string): { label: string; cls: string } => {
    switch (tf) {
      case 'Green': return { label: 'зелёный', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' }
      case 'Yellow': return { label: 'жёлтый', cls: 'bg-amber-100 text-amber-700 border-amber-200' }
      case 'Red': return { label: 'красный', cls: 'bg-red-100 text-red-700 border-red-200' }
      default: return { label: 'нет данных', cls: 'bg-slate-100 text-slate-500 border-slate-200' }
    }
  }

  const unresolvable = aemzOrders.filter((o) => !geoOf.loads.get(o.id) || !geoOf.unloads.get(o.id)).length

  const toggle = (key: LayerKey) => setShow((s) => ({ ...s, [key]: !s[key] }))

  // подсказки значков слоёв — с счётчиками (наведение, как «АЭМЗ поток»)
  const layerTitle = (key: LayerKey): string => {
    const on = show[key]
    if (key === 'aemz') {
      return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.aemz} · ${aemzOrders.length} ${plural(aemzOrders.length, ['заказ', 'заказа', 'заказов'])} — бирюзовые точки выгрузки у заказчиков и зелёный завод`
    }
    if (key === 'atisu') {
      return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.atisu} · ${atiAgg.total} ${plural(atiAgg.total, ['заявка', 'заявки', 'заявок'])} + ${boardAgg.total} ${plural(boardAgg.total, ['груз', 'груза', 'грузов'])} площадок — единая категория: фиолетовые заявки пришли через API (с закрытой площадки), небесные добавил пользователь, розовые — грузы площадок, ещё не взятые в заявки (автоматический срез по API); клик по точке с 2+ сущностями — кружки-выборы на карте`
    }
    if (key === 'contacts') {
      return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.contacts} · ${contactAgg.total} ${plural(contactAgg.total, ['контакт', 'контакта', 'контактов'])} — сине-циановые точки городов сделок из тетради (клик — карточка контакта и звонок)`
    }
    return `${on ? 'Скрыть' : 'Показать'}: ${LAYER_LABEL.fleet} · ${fleet.activeTrips.length} ${plural(fleet.activeTrips.length, ['в рейсе', 'в рейсе', 'в рейсе'])} · ${fleet.freeDrivers.length} ${plural(fleet.freeDrivers.length, ['свободен', 'свободно', 'свободно'])} — занятость парка до назначения состава`
  }

  // счётчик точек на карте (после области)
  const pointCount = markers.filter((m) => !m.blink).length

  // ——— ВЫБОР ЗАТУХАЕТ ОСТАЛЬНЫЕ ТОЧКИ: выбрана ЛЮБАЯ сущность (заказ
  // АЭМЗ / заявка ATI.su / груз площадки / контакт) — все обычные точки
  // карты гаснут до минимума (15%), выбранное — мигающие точки маршрута.
  // Яркость берётся min(ползунок, 15%) — ниже ползунка не поднимаем
  const anyFocus = !!selected || !!atiDeal || !!boardDeal || !!contactDeal
  const dimNow = anyFocus ? Math.min(layerDim, FOCUS_DIM) : layerDim

  return (
    <div className="space-y-3">
      <div className="flex h-[76vh] min-h-[560px] flex-col gap-3">
        {/* ——— панель инструментов над картой + карта на всю ширину ——— */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          {/* панель управления слоями и инструментами: только значки и данные —
              подсказки в title (наведением), как у карты «АЭМЗ поток» */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm">
            {/* слои: что отображается на карте */}
            <div className="flex items-center gap-1" role="group" aria-label="Слои карты">
              {(Object.keys(LAYER_LABEL) as LayerKey[]).map((key) => {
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
                все три — в одном месте тулбара. КАЛЕНДАРИ ПОДДЕРЖИВАЮТ
                ДИАПАЗОН: первый клик — «от», второй — «до» (вспять — сброс и
                новая «от»); выбранный промежуток фильтрует точки слоя:
                АЭМЗ — дата погрузки заказа, ATI.SU — окно погрузки сделки,
                составы — дата погрузки текущего плеча. «Все даты» = пусто;
                кнопка показывает цвет слоя и промежуток ——— */}
            <div className="flex items-center gap-1" role="group" aria-label="Календари отображения точек">
              {(Object.keys(LAYER_LABEL) as LayerKey[]).map((key) => {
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
                title={`Дуги направления — ТОЛЬКО у сущностей, выбранных пользователем: клик по точке запоминает сущность ЗАКЛАДКОЙ вверху карты и рисует её дугу со стрелкой к конечной точке (цвет — цвет точки: сплошная синяя — заказ АЭМЗ, пунктир фиолетовая/небесная — заявка биржи, розовая — груз площадки). Открепить — крестик на чипе, «снять все» — разом; этот тумблер выключает ВСЕ дуги. Сейчас дуг: ${showDirs ? flows.length : 0}`}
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
                    || (suCard != null && p.key === `${suCard.kind}-${suCard.id}`)
                    || (contactCard != null && p.key === `contact-${contactCard.contactId}`)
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
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden />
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
            {legendOpen && !atiDeal && !boardDeal && !contactDeal && (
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
                      <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="3" fill="#0f172a" /><circle cx="12" cy="3" r="2.2" fill={C_ATI} /><circle cx="12" cy="11" r="2.2" fill={C_HUMAN} /><circle cx="2" cy="11" r="2.2" fill={C_UNLOAD} /><path d="M7 7 L12 3 M7 7 L12 11 M7 7 L2 11" stroke="#0f172a" strokeWidth="0.8" stroke-dasharray="1.5 1.5" fill="none" /></svg>
                    </span>
                    выбор по точке — клик по точке с 2+ сущностями раскрывает кружки-выборы на карте
                  </span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />заказы АЭМЗ — бирюзовые точки выгрузки (размер — по числу заказов)</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_BASE }} aria-hidden />завод АЭМЗ — зелёный значок «АЭ» (погрузка)</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />ATI.su — фиолетовые заявки «через API» (с закрытой площадки)</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_HUMAN }} aria-hidden />ATI.su — небесные заявки «добавил пользователь» (встречное/вручную)</span>
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_BOARD }} aria-hidden />ATI.su — розовые грузы площадок: срез по API, ещё не в заявках</span>
                  <span className="flex items-center gap-2" title="Соседние точки на далёком зуме — один кружок, поделённый на секторы цветов ролей с числами; клик — ПОПАП С КНОПКАМИ ЗАЯВОК: кнопка выбирает заявку СРАЗУ, без приближения; «Раскрыть точки» — кружки-выборы с любого зума">
                    <span className="shrink-0" aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6.5" fill={C_HUMAN} /><path d="M7 7 L7 0.5 A6.5 6.5 0 0 1 13.5 7 Z" fill={C_ATI} /><path d="M7 7 L13.5 7 A6.5 6.5 0 0 1 7 13.5 Z" fill={C_UNLOAD} /></svg>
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

            {/* ——— КАРТОЧКА КОНТАКТА ТЕТРАДИ (клик по сине-циановой точке):
                кто, фирма, телефон (звонок tel:), почта, сделки с городами.
                ПЛАВАЮЩАЯ: ручка «⋮⋮⋮» над шапкой — перетащить карточку
                в пределах карты (двойной клик — вернуть в угол) ——— */}
            {contactDeal && (
              <FloatingCard cardClass="w-[300px] border border-cyan-200 bg-white/97 p-3" label="Карточка контакта — перетащите за ручку-полоску сверху">
                <div data-fc-drag className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-600" aria-hidden />
                      <span className="text-xs font-bold text-slate-900">{contactDeal.name}</span>
                      <span className="rounded-full bg-cyan-50 px-1.5 py-px text-[10px] font-bold text-cyan-700">контакт тетради</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500" title={contactDeal.notes}>{contactDeal.company}</div>
                  </div>
                  <Button
                    variant="ghost" size="sm"
                    className="h-6 w-6 shrink-0 p-0 text-slate-400 hover:text-slate-800"
                    onClick={() => setContactCard(null)}
                    title="Скрыть карточку контакта"
                    aria-label="Скрыть карточку контакта"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>

                <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
                    <span className="text-slate-500">телефон</span>
                    <a className="font-mono font-semibold text-sky-700 hover:underline" href={`tel:${contactDeal.phone.replace(/[^\d+]/g, '')}`} title="Позвонить — телефон наберётся с устройства логиста">{contactDeal.phone}</a>
                    {contactDeal.email && (
                      <>
                        <span className="text-slate-500">почта</span>
                        <a className="truncate text-sky-700 hover:underline" href={`mailto:${contactDeal.email}`}>{contactDeal.email}</a>
                      </>
                    )}
                    <span className="text-slate-500">сделок</span>
                    <span className="font-mono text-slate-800">{contactDeal.dealsTotal} · закрыто {contactDeal.dealsDone}</span>
                    {contactDeal.atiRef && (
                      <>
                        <span className="text-slate-500">АТИ-код</span>
                        <span className="font-mono text-slate-800">{contactDeal.atiRef}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* сделки контакта — города и суммы */}
                {contactDeal.deals.length > 0 && (
                  <div className="mt-2.5 border-t border-slate-100 pt-2.5">
                    <div className="text-[11px] font-semibold text-slate-700">Сделки</div>
                    <div className="mt-1.5 space-y-1">
                      {contactDeal.deals.slice(0, 6).map((d) => (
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
            )}

            {/* ——— ЕДИНАЯ КАРТОЧКА «ATI.su» (правый верх, клик по любой
                    точке категории): заявка биржи и груз площадки — ОДИН вид
                    карточки с ДВУМЯ КАТЕГОРИЯМИ добавления — бейдж в шапке:
                    «добавлена по API автоматически» (фиолетовая заявка /
                    розовый груз площадки) или «добавлена пользователем»
                    (небесная заявка). Маршрут, груз, ставки — общий блок;
                    ниже — фирма по официальному API ATI.SU и история работы;
                    полезные функции: груз площадки — «Взять в заявки», обе
                    категории — «Открыть на ATI.SU» и Яндекс.Карты. Карточка
                    ПЛАВАЮЩАЯ: ручка «⋮⋮⋮» над шапкой — перетащить
                    в пределах карты, двойной клик — вернуть в угол ——— */}
            {(atiDeal || boardDeal) && (() => {
              const d = atiDeal // заявка биржи (уже в работе платформы)
              const l = boardDeal // груз площадки (ещё не взят в заявки)
              const x = d ?? l! // общие поля: маршрут, груз, даты, ставка
              const isDeal = d != null
              const human = d ? isHumanSource(d.source) : false
              const pointColor = isDeal ? (human ? C_HUMAN : C_ATI) : C_BOARD
              const code = isDeal
                ? (d!.atiId != null ? `ATI ${d!.atiId}` : d!.loadId.slice(0, 8))
                : (l!.atiId != null ? `ATI ${l!.atiId}` : (l!.cargoNumber ?? l!.loadId.slice(0, 8)))
              return (
              <FloatingCard cardClass="w-[340px] border border-violet-200 bg-white/97 p-3" label="Карточка ATI.su — перетащите за ручку-полоску сверху">
                {/* шапка: код + КАТЕГОРИЯ ДОБАВЛЕНИЯ (бейдж) + вид сущности */}
                <div data-fc-drag className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: pointColor }} aria-hidden />
                      <span className="font-mono text-xs font-bold text-slate-900">{code}</span>
                      {human ? (
                        <span className="rounded-full bg-sky-50 px-1.5 py-px text-[10px] font-bold text-sky-700" title="Категория 2 — сущность добавлена на платформу руками пользователя (встречное предложение или вручную)">категория: добавлена пользователем</span>
                      ) : (
                        <span className="rounded-full bg-violet-50 px-1.5 py-px text-[10px] font-bold text-violet-700" title="Категория 1 — сущность добавлена на платформу по API автоматически (срез с закрытой площадки биржи)">категория: добавлена по API</span>
                      )}
                      {isDeal ? (
                        <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Заявка биржи — груз уже взят в работу платформы">заявка биржи</span>
                      ) : (
                        <span className="rounded-full bg-rose-50 px-1.5 py-px text-[10px] font-bold text-rose-700" title="Груз снят с закрытой площадки по API, в заявки ещё не взят">груз площадки · ещё не в заявках</span>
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
                    <div className="mt-0.5 text-[10px] text-slate-500" title="Способ добавления на платформу: через API — автоматически (площадка/вебхук/расписание), руками — встречное предложение или вручную">
                      способ добавления: {d ? (DEAL_SOURCE_LABEL[d.source ?? 'manual'] ?? d.source) : 'автоматически · срез грузов с закрытой площадки по API'}
                    </div>
                  </div>
                  <Button
                    variant="ghost" size="sm"
                    className="h-6 w-6 shrink-0 p-0 text-slate-400 hover:text-slate-800"
                    onClick={() => { setSuCard(null); setFirm(null) }}
                    title="Скрыть карточку"
                    aria-label="Скрыть карточку"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>

                {/* 1. маршрут и груз — общий блок ОБОИХ категорий карточки */}
                <div className="mt-2 rounded-lg border border-slate-100 bg-slate-50/60 p-2.5">
                  <div className="text-xs font-semibold text-slate-900">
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
                    <span className="text-slate-500" title="Требования к машине: типы кузова">требования</span>
                    <span className="font-medium text-slate-800" title={x.bodies ?? undefined}>{x.bodies ?? '—'}</span>
                    <span className="text-slate-500">погрузка</span>
                    <span className="font-mono text-slate-800">{fmtDay(x.loadDateFrom)}{x.loadDateTo ? `–${fmtDay(x.loadDateTo)}` : ''}</span>
                    <span className="text-slate-500">ставка</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {x.rate != null ? `${x.rate.toLocaleString('ru-RU')} ₽` : '—'}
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
                  </div>
                  {yandexRouteUrl([x.from, x.to]) && (
                    <Button
                      size="sm" variant="outline" className="mt-1.5 h-7 w-full text-[11px]"
                      onClick={() => window.open(yandexRouteUrl([x.from, x.to]), '_blank', 'noopener')}
                      title="Построить маршрут в Яндекс.Картах (новая вкладка): точка А (погрузка) и точка Б (выгрузка) подставятся автоматически — как кнопка реестра заявок"
                    >
                      <Route className="h-3 w-3" aria-hidden />Открыть в Яндекс.Картах
                    </Button>
                  )}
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

                {/* стадия, контакт и «кто и когда вёл заявку» — только заявка */}
                {d && (
                <div className="mt-2 space-y-1 text-[11px] text-slate-600">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${d.stage === 'full' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                      {d.stage === 'full' ? 'вступила в силу' : 'предварительная'}
                    </span>
                    {d.status === 'cancelled' && (
                      <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-500">отменена</span>
                    )}
                  </div>
                  {d.status === 'cancelled' && d.cancelReason && (
                    <div className="text-[10px] text-slate-500" title={d.cancelReason}>причина: {d.cancelReason}</div>
                  )}
                  {d.contactName && (
                    <div className="flex flex-wrap items-baseline gap-x-1.5" title="Контакт по заявке (из данных биржи)">
                      <span className="text-slate-500">контакт:</span>
                      <span className="font-medium text-slate-800">{d.contactName}</span>
                      {d.contactPhone && (
                        <a
                          className="font-mono text-sky-700 hover:underline"
                          href={`tel:${d.contactPhone.replace(/[^\d+]/g, '')}`}
                          title="Позвонить — набор пойдёт с устройства логиста"
                        >
                          {d.contactPhone}
                        </a>
                      )}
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
                )}

                {/* полезные функции: груз площадки — «Взять в заявки» прямо
                    с карты; ОБЕ категории — «Открыть на ATI.SU» (биржа грузов
                    в новой вкладке + город погрузки в буфере обмена) */}
                <div className="mt-2.5 grid gap-1.5">
                  {!isDeal && (
                    <Button
                      size="sm" className="h-8 text-[11px]"
                      disabled={claimBusy === l!.loadId}
                      onClick={() => {
                        setClaimBusy(l!.loadId)
                        authFetch('/kontur/api/atisu/boards', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'claim', loadId: l!.loadId }),
                        })
                          .then((r) => (r.ok ? r.json() : r.json().then((e) => Promise.reject(new Error(e?.error?.message ?? `HTTP ${r.status}`)))))
                          .then(() => {
                            setSuCard(null)
                            // груз уйдёт с розового слоя, заявка появится среди
                            // фиолетовых: перечитываем площадку (state подтянется
                            // каналом самостоятельно)
                            authFetch('/kontur/api/atisu/boards').then((r) => (r.ok ? r.json() : null)).then((j) => {
                              if (j?.loads) setBoardLoads(j.loads.filter((ll: AtiBoardLoadDto) => !ll.removedAt))
                            }).catch(() => {})
                          })
                          .catch((e: unknown) => { alert(`Не удалось взять груз: ${e instanceof Error ? e.message : String(e)}`) })
                          .finally(() => setClaimBusy(null))
                      }}
                      title="Создать заявку со значком «с площадки» — заявка закрепится за вами и появится среди фиолетовых точек"
                    >
                      {claimBusy === l!.loadId && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}
                      Взять в заявки
                    </Button>
                  )}
                  <Button
                    size="sm" variant="outline" className="h-8 text-[11px]"
                    onClick={() => {
                      // Биржа ATI.SU — SPA: параметры адресной строки (?from=…&to=…)
                      // она не читает (исследовано в ati-link.ts). Рабочий путь —
                      // как у кнопок PlanConsole: открыть биржу грузов в новой
                      // вкладке и скопировать город погрузки в буфер обмена —
                      // логист вставит его в поле «Загрузка» одним Ctrl+V.
                      const fromCity = cityOfPoint(x.from)
                      void openAtiBackhaulSearch(fromCity).then(({ from, copied }) => {
                        setAtiCopiedCity(copied ? from : null)
                        if (copied) setTimeout(() => setAtiCopiedCity((st) => (st === from ? null : st)), 8000)
                      })
                    }}
                    title={`Открыть биржу грузов ATI.SU (loads.ati.su) в новой вкладке: город погрузки «${x.from}» скопируется в буфер обмена — вставьте его в поле «Загрузка» поиска на бирже (Ctrl+V)`}
                  >
                    Открыть на ATI.SU
                  </Button>
                  {atiCopiedCity && atiCopiedCity === cityOfPoint(x.from) && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] leading-snug text-amber-700">
                      Город «{atiCopiedCity}» — в буфере обмена. Вставьте его в поле «Загрузка» на открытой бирже (Ctrl+V)
                    </div>
                  )}
                </div>

                {/* 2. ФИРМА-грузовладелец — официальное API ATI.SU: реквизиты
                    (ИНН/КПП/ОГРН), рейтинг-звёзды, «Светофор», рекомендации
                    и претензии, адрес, ссылки на карточку и паспорт фирмы */}
                <div className="mt-3 border-t border-slate-100 pt-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                    <Gavel className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden />
                    Фирма-грузовладелец
                  </div>
                  {firmPending && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      данные ATI.SU…
                    </div>
                  )}
                  {!firmPending && !firm && (
                    <div className="mt-2 text-[11px] text-slate-400">карточка фирмы не загрузилась</div>
                  )}
                  {firm && (
                    <div className="mt-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-bold text-slate-900" title={firm.firmName}>{firm.firmName}</span>
                        <span className="shrink-0 text-[10px] text-slate-400" title="Тип и форма фирмы">{[firm.firmType, firm.ownership].filter(Boolean).join(' · ') || undefined}</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        ATI.SU · код {firm.atiId}
                        {firm.source === 'stub' && ' · демо-снимок (нет live-токена)'}
                      </div>
                      <div className="mt-2 grid grid-cols-[max-content_1fr] gap-x-2.5 gap-y-1 text-[11px]">
                        <span className="text-slate-500">рейтинг</span>
                        <span className="flex items-center gap-1.5">
                          {firm.score != null ? <Stars score={firm.score} /> : <span className="text-slate-400">—</span>}
                          {firm.score != null && <span className="font-mono font-semibold text-slate-700">{firm.score.toFixed(1)}/5</span>}
                        </span>
                        <span className="text-slate-500">«Светофор»</span>
                        <span className={`inline-flex w-fit rounded border px-1.5 font-medium ${tfTone(firm.tfFirmColor).cls}`} title="Светофор грузовладельца на бирже ATI.SU">
                          {tfTone(firm.tfFirmColor).label}
                          {firm.tfHasSignals ? ' · есть сигналы' : ''}
                        </span>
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
                        <span className="text-slate-500">рекомендации</span>
                        <span className="font-mono text-emerald-700">{firm.recommendationsCount ?? 0}</span>
                        <span className="text-slate-500">претензии</span>
                        <span className={`font-mono ${(firm.claimsCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-600'}`}>
                          {firm.claimsCount ?? 0}
                          {(firm.badPartnerMentions ?? 0) > 0 && <span className="text-red-600" title="Упоминаний плохого партнёра"> · плохих {firm.badPartnerMentions}</span>}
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
                            title="Карточка фирмы на ATI.SU (открывается на сайте биржи)"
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
                          ? 'живые данные официального API биржи (GET /v1.0/firms/summary)'
                          : 'демо-стенд: подключите токен ATI.SU — карточка станет живой'}
                      </div>
                    </div>
                  )}
                </div>
                {/* 3. ПОСЛЕДНИЕ 3 ЗАЯВКИ этой фирмы — работали ли ранее: свежие
                    сверху (история — те же заявки, что в «АЭМЗ потоке» и разделе
                    «История заказов»); статус — по связи leg.dealId с рейсами */}
                <div className="mt-3 border-t border-slate-100 pt-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                    Работали ли ранее
                    {firmHistory.length > 0 && (
                      <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-500">
                        {firmHistory.length} {plural(firmHistory.length, ['заявка', 'заявки', 'заявок'])} · последние 3
                      </span>
                    )}
                  </div>
                  {firmHistory.length === 0 ? (
                    <div className="mt-1.5 text-[11px] text-slate-400">первая заявка этой фирмы — истории нет</div>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {firmHistory.slice(0, 3).map((d) => {
                        const leg = legByDealId.get(d.id)
                        const chip =
                          d.status === 'cancelled'
                            ? { cls: 'bg-slate-100 text-slate-500', label: 'отменена' }
                            : leg?.status === 'completed'
                              ? { cls: 'bg-emerald-50 text-emerald-700', label: 'выполнена' }
                              : leg
                                ? { cls: 'bg-blue-50 text-blue-700', label: 'в рейсе' }
                                : { cls: 'bg-sky-50 text-sky-700', label: 'активна' }
                        return (
                          <div key={d.id} className="rounded-lg border border-slate-100 bg-white px-2 py-1.5 text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-slate-800">{d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8)}</span>
                              <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${chip.cls}`}>{chip.label}</span>
                              <span className="ml-auto font-mono text-[10px] text-slate-400">{fmtDay(d.loadDateFrom ?? d.agreedAt.slice(0, 10))}</span>
                            </div>
                            <div className="mt-0.5 text-slate-600">
                              {d.from} → {d.to} · {d.cargo}
                              {d.rate != null && <span className="font-mono"> · {d.rate.toLocaleString('ru-RU')} ₽</span>}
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

                {/* другие грузы этого же города — только груз площадки
                    (слой читается сразу) */}
                {l != null && (() => {
                  const others = boardAgg.byCity.get(l.from)?.loads.filter((o) => o.loadId !== l.loadId) ?? []
                  if (others.length === 0) return null
                  return (
                    <div className="mt-2.5 border-t border-slate-100 pt-2.5">
                      <div className="text-[11px] font-semibold text-slate-700">
                        Ещё грузы из {l.from} · {others.length}
                      </div>
                      <div className="mt-1.5 space-y-1">
                        {others.slice(0, 5).map((o) => (
                          <button
                            key={o.loadId}
                            type="button"
                            className="w-full rounded-lg border border-slate-100 bg-white px-2 py-1.5 text-left text-[11px] hover:border-rose-200"
                            onClick={() => {
                              // переключение внутри карточки: сеттеры состояния
                              // (без ref-доступа — как в старой карточке груза);
                              // фирма сбрасывается, чтобы не показать чужую
                              setSuCard({ kind: 'board', id: o.loadId, markerId: `pin-board-${o.loadId}`, lat: null, lng: null })
                              setFirm(null)
                              setFirmPending(false)
                            }}
                            title="Открыть карточку этого груза"
                          >
                            <span className="font-mono font-semibold text-slate-800">{o.atiId != null ? `ATI ${o.atiId}` : (o.cargoNumber ?? o.loadId.slice(0, 8))}</span>
                            <span className="text-slate-600"> · {o.to}{o.rate != null ? ` · ${o.rate.toLocaleString('ru-RU')} ₽` : ''}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </FloatingCard>
              )
            })()}

          </div>

          {/* строка счётчиков под картой */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1" title="Слой «Заказы АЭМЗ» включён сразу — бирюзовые точки выгрузки у заказчиков">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_UNLOAD }} aria-hidden />заказы АЭМЗ — выгрузка (бирюзовый)
            </span>
            <span className="inline-flex items-center gap-1" title="Завод — погрузка всех заказов АЭМЗ, зелёный значок «АЭ»">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_BASE }} aria-hidden />завод «АЭ» — погрузка
            </span>
            <span className="inline-flex items-center gap-1" title="ЕДИНАЯ категория ATI.su: заявки биржи, пришедшие через API (с закрытой площадки) — фиолетовые точки; клик — карточка заявки и фирмы (официальное API ATI.SU)">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_ATI }} aria-hidden />
              ATI.su — через API (фиолетовый)
            </span>
            <span className="inline-flex items-center gap-1" title="ЕДИНАЯ категория ATI.su: заявки, добавленные ПОЛЬЗОВАТЕЛЕМ (встречное предложение или вручную) — небесные точки; в одном городе с заявками «по API» кружок делится половинками">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_HUMAN }} aria-hidden />
              ATI.su — добавил пользователь (небесный)
            </span>
            <span className="inline-flex items-center gap-1" title="ЕДИНАЯ категория ATI.su: грузы закрытых площадок, ЕЩЁ не взятые в заявки (автоматический срез по API) — розовые точки; «Взять в заявки» — точка станет фиолетовой; клик — карточка груза">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_BOARD }} aria-hidden />
              ATI.su — грузы площадок, срез по API (розовый): клик — груз + «Взять в заявки»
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
            <span className="inline-flex items-center gap-1" title="Слой «Контакты» — сине-циановые точки городов сделок из тетради контактов; клик — карточка контакта, телефон и сделки">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: C_CONTACT }} aria-hidden />
              тетрадь — контакты (циановый): клик — контакт + звонок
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
              {show.contacts && contactAgg.noGeo > 0 && (
                <span className="text-slate-400" title="Города сделок тетради без координат — на карту не идут">города тетради без координат: {contactAgg.noGeo}</span>
              )}
              {show.fleet && fleet.noGeo.length > 0 && (
                <span className="text-slate-400" title={fleet.noGeo.join('; ')}>без маршрута: {fleet.noGeo.length}</span>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
