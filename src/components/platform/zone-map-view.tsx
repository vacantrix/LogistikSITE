'use client'

/**
 * Карта зон заказов (Leaflet + OpenStreetMap) — вид «Карта заказов» раздела
 * собственного транспорта и рабочее место «АЭМЗ поток».
 *
 * На карте — ТОЧКИ погрузок (маршруты пока не строим): база АЭМЗ в Абинске,
 * текущие заказы парка и заявки АЭМЗ потока (из 1С). Модуль подключается
 * через next/dynamic с ssr:false — Leaflet работает только в браузере;
 * тайлы идут через прокси /api/map-tile (см. delivery-map.tsx).
 *
 * Скорость и обзор:
 *  — тайлы не перезапрашиваются при щелчке зума (updateWhenZooming: false),
 *    держится запас уже показанных тайлов (keepBuffer), мир не клонируется в
 *    стороны (noWrap), тайлы появляются без анимации прозрачности — панорама
 *    и отдаление не «дёргаются»;
 *  — ВИДИМЫЙ ЭКРАН: рисуются только маркеры в текущей рамке (плюс запас 20%)
 *    — при панорамировании DOM содержит десятки маркеров, а не сотни;
 *  — РАЗМЕР КРУЖКА — по счётчику (больше рейсов — больше кружок,
 *    меньше — меньше): корневая шкала в lib/pin-scale.ts, кластеры
 *    далёких зумов масштабируются суммой; мигающая точка заявки и значок
 *    базы/завода — фиксированного размера;
 *  — КЛАСТЕРИЗАЦИЯ (проп cluster, «АЭМЗ поток»): на далёких зумах (<= 8)
 *    соседние точки сливаются в ОДИН кружок; ролей несколько — кружок делится
 *    на СЕКТОРЫ по цветам со своими числами. КЛИК ПО КЛАСТЕРУ — ПОПАП
 *    С КНОПКАМИ ЗАЯВОК: кнопка выбирает сущность СРАЗУ, БЕЗ ПРИБЛИЖЕНИЯ
 *    («чтобы не приближать»); «Раскрыть точки» — кружки-выборы («паутинка»)
 *    на ЛЮБОМ зуме — точки раскрываются с любого расстояния; «Приблизить» —
 *    прежний сценарий разделения зумом. На близких зумах кружки разделяются
 *    сами. Мигающие точки выбранной заявки никогда не сливаются;
 *  — вид подгоняется по маркерам только при первой отрисовке (fitOnce):
 *    фильтры, календарь и выбор заявки не сбрасывают панораму пользователя;
 *  — затемнение слоя «прошлых заказов» идёт CSS-переменной на контейнере:
 *    ползунок яркости не перестраивает маркеры вообще.
 *
 * ВЫБОР ПО ТОЧКЕ (маркеры с items: 2+ сущностей в одной точке): клик по
 * такому маркеру раскрывает вокруг него «паутинку» — маленькие кружки-точки
 * с номерами и подсказками на САМОЙ карте (не текстом в попапе и не справа):
 * клик по кружку выбирает ИМЕННО эту сущность (заказ/заявку/груз/контакт),
 * её id и payload уходят родителю в onMarkerClick. До 8 кружков — кольцо
 * вокруг точки, больше — спираль наружу; при панораме/зуме паутинка
 * пересчитывается, клик по фону карты или Esc — закрыть.
 *
 * Область на карте («АЭМЗ поток»): круг или произвольный контур рисуется
 * прямо по карте (drawMode: 'circle' | 'polygon') — родитель фильтрует маркеры
 * точкой-в-области (pointInArea), здесь остаётся только нарисованная рамка.
 * Esc во время рисования снимает область.
 *
 * Рамка карты (maxBounds + minZoom) — ОПЦИОНАЛЬНАЯ: «АЭМЗ поток» и карта
 * грузов ATI.SU ограничивают обзор рабочим поясом перевозок (Кубань и
 * Кавказ — юг, Москва и Петербург — север, Урал — восток); «Распределение
 * и поиск обратных рейсов» рамку НЕ передаёт — карта СВОБОДНАЯ: панорамирование не
 * упирается, восток открывается (Task 172).
 */

import { useCallback, useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MapCredit } from '@/components/platform/delivery-map'
import { pointInArea, type MapArea } from '@/lib/map-area'
import { pinFont, pinSize } from '@/lib/pin-scale'

export type { MapArea } from '@/lib/map-area'
export { pointInArea } from '@/lib/map-area'

/** ВЫБОР ПО ТОЧКЕ: сущность внутри маркера-города (заказ / заявка / груз /
 *  контакт). Когда в точке таких 2 и больше, клик по маркеру раскрывает
 *  ВОКРУГ точки маленькие кружки-точки («паутинка» на самой карте): клик
 *  по кружку выбирает именно эту сущность — id и payload уходят родителю
 *  в onMarkerClick (как у клика по самому маркеру) */
export interface ZoneMarkerItem {
  id: string
  /** подпись кружка (номер заказа «Z-1042», код «ATI 511907», ФИО контакта) */
  label: string
  /** расшифровка в подсказке кружка (груз, маршрут, фирма) */
  sub?: string
  /** цвет кружка (по умолчанию — цвет родительского маркера) */
  color?: string
  /** строка-паспорт сущности для родителя (уходит в onMarkerClick) */
  payload?: string
}

export interface ZoneMarker {
  id: string
  lat: number
  lng: number
  /** подпись маркера («Челябинск», «База АЭМЗ») */
  label: string
  color: string
  /** число в кружке маркера (погрузки/заказы) */
  count: number
  /** значок вместо числа (база — «» */
  icon?: string
  /** горизонтальный сдвиг кружка в пикселях: в городе несколько ролей —
   * маркеры раскладываются рядом, чтобы цвета читались без смешивания */
  dx?: number
  /** мигающий маркер (точки выбранной заявки): кружок пульсирует */
  blink?: boolean
  /** маркер слоя «прошлых заказов»: яркость регулируется ползунком —
   * прозрачность берётся из CSS-переменной контейнера (dim-проп вида),
   * сам маркер не перестраивается */
  dim?: boolean
  /** кружок из двух половин (раздел «ATI.SU»): заказы «от людей» и «по API» в
   *  одном городе не смешиваются — каждая половина своего цвета со своим числом;
   *  поля color/count — доминанта (для кластеров и совместимости) */
  halves?: { color: string; count: number }[]
  /** КЛАСТЕР СЕКТОРАМИ («АЭМЗ поток»): соседние точки — ОДИН кружок, а если
   *  ролей несколько, кружок делится на СЕКТОРЫ — каждый своего цвета со
   *  своим числом (доля сектора пропорциональна его числу); клик —
   *  приблизить и разделить. Половинки городов считаются по своим цветам */
  sectors?: { color: string; count: number }[]
  /** клик по кластеру открывает попап с КНОПКАМИ заявок (выбор без
   *  приближения) и действием «Раскрыть точки» — кружки-выборы на любом зуме */
  spread?: boolean
  /** ТОЧКА ВЫГРУЗКИ дуги закладки (маркер «В»): видна С ЛЮБОГО зума —
   *  НЕ кластеризуется и не режется рамкой видимости (как мигающие точки
   *  выбора), рисуется поверх городских кружков; клик — карточка сущности */
  pinned?: boolean
  /** заголовок карточки маркера */
  title: string
  /** подпись под заголовком («Юг · 4 погрузки») */
  subtitle?: string
  /** строки карточки: даты погрузок, номера заказов и т.п. */
  rows?: string[]
  /** строка-подводка в конце карточки (примечание) */
  note?: string
  /** строка-паспорт для родителя (карта «Распределения и поиска обратных рейсов»): код фирмы
   *  АТИ и подсказки сделки для догрузки карточки — приходит в onMarkerClick */
  payload?: string
  /** ВЫБОР ПО ТОЧКЕ: сущности точки (заказы/заявки/грузы/контакты города).
   *  2 и больше — клик по маркеру раскрывает «паутинку» кружков-выборов
   *  прямо на карте (текстовый список в попапе больше не нужен); клик по
   *  кружку — onMarkerClick с id и payload конкретной сущности */
  items?: ZoneMarkerItem[]
}

/** Грузовой поток между городами: дуга от погрузки к выгрузке. Толщина дуги —
 *  по числу рейсов (больше рейсов — толще), пунктир — потенциальный поток
 *  (заявки из 1С, ждущие распределения; обратные плечи ATI.SU) */
export interface ZoneFlow {
  id: string
  from: [number, number]
  to: [number, number]
  color: string
  /** число рейсов по потоку — толщина дуги */
  count: number
  /** пунктирная дуга — потенциальный поток, ещё не работа парка */
  dashed?: boolean
  /** множитель размера стрелки направления у конца дуги (1 — обычная).
     Карта парка просит БОЛЬШИЕ стрелки: 1.8–2 */
  arrowScale?: number
  title: string
  subtitle?: string
  rows?: string[]
  note?: string
}

/** Маркер движения водителя — позиция из мобильного приложения (телеметрия):
 *  значок-машина цвета статуса, курс — стрелка по направлению движения,
 *  трек — пунктирная линия пройденного пути */
export interface DriverPin {
  id: string
  lat: number
  lng: number
  /** ФИО водителя (в тултипе значка) */
  label: string
  /** цвет значка по статусу (едет / погрузка / поломка…) */
  color: string
  /** курс движения, градусы по компасу — поворачивает стрелку */
  headingDeg?: number | null
  /** БОЛЬШАЯ стрелка курса (карта парка): заметнее обычной,
     вынесена дальше от значка и подсвечена сиянием цвета состояния */
  bigArrow?: boolean
  /** ВЫБРАННАЯ машина консоли планирования: инвариант доктрины — пульсирующее
     *  синее кольцо + сияние 15–25% (blue #2563eb = выбор), сверх цвета задания */
  blink?: boolean
  /** пройденный трек — линия движения позади машины */
  track?: [number, number][]
  title: string
  subtitle?: string
  rows?: string[]
  note?: string
}

/** Область на карте: круг или произвольный контур — фильтр «что отрисовывать»
 * (реализация в lib/map-area.ts — без Leaflet, доступна и на сервере) */

/** Публичные пропсы вида карты */
export interface ZoneMapViewProps {
  markers: ZoneMarker[]
  /** грузовые потоки между городами (город → город, толщина — по числу рейсов) */
  flows?: ZoneFlow[]
  /** движение водителей из мобильного приложения: позиции, курс, треки */
  drivers?: DriverPin[]
  /** яркость dim-маркеров (0.15–1): CSS-переменная контейнера, маркеры не перестраиваются */
  dim?: number
  /** рамка карты [[юг, запад], [север, восток]] — жёсткий предел панорамирования (РФ) */
  maxBounds?: [[number, number], [number, number]]
  /** минимальный зум: вместе с рамкой не даёт уйти «в целый мир» */
  minZoom?: number
  /** подгонять вид по маркерам только при первой отрисовке — панорама
   * пользователя не сбрасывается фильтрами, календарём и выбором заявки */
  fitOnce?: boolean
  /** кластеризация соседних маркеров на далёких зумах (<= 8): «АЭМЗ поток» —
   * страна без сотни кружков; мигающие точки выбранной заявки не сливаются */
  cluster?: boolean
  /** позиция кнопок зума Leaflet (по умолчанию topleft — как всегда; карта парка
   *  парка несёт свою плавающую панель слева сверху — зум уходит вниз) */
  zoomPosition?: 'topleft' | 'topright' | 'bottomleft' | 'bottomright'
  /** активный инструмент рисования области: 'circle' | 'polygon' | null */
  drawMode?: 'circle' | 'polygon' | null
  /** клик по значку машины (консоль планирования: выбор машины связывает
   *  пул ↔ карту ↔ инспектор ↔ ленту); id — DriverPin.id родителя */
  onDriverClick?: (id: string) => void
  /** клик по кружку-точке слоя (карта «Распределения и поиска обратных рейсов»: точка ATI.SU
   *  догружает карточку фирмы в открытый попап); id — ZoneMarker.id.
   *  Маркер должен нести marker.payload — строка с данными для родителя */
  onMarkerClick?: (id: string, payload?: string) => void
  /** нарисованная область — показывается рамкой на карте (маркеры фильтрует родитель) */
  area?: MapArea | null
  /** область готова (или снята Esc'ом) — родитель сохраняет и фильтрует слой */
  onAreaChange?: (area: MapArea | null) => void
  /** НАВЕДЕНИЕ ВИДА: родитель просит показать координату в центре (кнопка
   *  «показать на карте» в списке сущностей — директива «список отражает
   *  карту»); зум НЕ сбрасывается вниз (только не меньше 6); ts растёт при
   *  каждом наведении — эффект срабатывает заново */
  focusView?: { lat: number; lng: number; ts: number } | null
}

/** Экранирование HTML в подписях маркеров */
function esc(v: string): string {
  return v.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  )
}

/** данные попапа — общие для точек, потоков и водителей */
type PopupItem = Pick<ZoneMarker, 'title' | 'subtitle' | 'rows' | 'note'>

/** Карточка маркера: заголовок, подпись, строки (до 12) и примечание */
function popupHtml(m: PopupItem): string {
  const shown = m.rows?.slice(0, 12) ?? []
  const rest = (m.rows?.length ?? 0) - shown.length
  const rows = shown
    .map((r) => `<li style="font-size:12px;color:#0f172a">${esc(r)}</li>`)
    .join('')
  const more = rest > 0 ? `<li style="font-size:11px;color:#64748b">и ещё ${rest}…</li>` : ''
  return (
    `<div style="min-width:210px">` +
    `<div style="font-size:14px;font-weight:700;color:#0f172a">${esc(m.title)}</div>` +
    (m.subtitle ? `<div style="font-size:11px;color:#475569;margin-top:2px">${esc(m.subtitle)}</div>` : '') +
    (shown.length > 0
      ? `<ul style="list-style:none;display:flex;flex-direction:column;gap:3px;margin:6px 0 0;padding:6px 0 0;border-top:1px solid #e2e8f0">${rows}${more}</ul>`
      : '') +
    (m.note ? `<div style="margin-top:5px;font-size:11px;color:#94a3b8">${esc(m.note)}</div>` : '') +
    `</div>`
  )
}

/** в маркере 2+ сущностей — клик раскрывает паутинку выбора (1 — прямой выбор) */
const multi = (m: ZoneMarker): boolean => !!m.items && m.items.length >= 2

/** сущности КЛАСТЕРА для кнопок попапа и «паутинки»: заявки/грузы/заказы
 *  каждого члена (его items); член без сущностей (состав парка и т.п.) —
 *  сам как кнопка: клик — как по его маркеру, если у него есть payload */
function clusterEntities(cell: ZoneMarker[]): ZoneMarkerItem[] {
  const out: ZoneMarkerItem[] = []
  for (const m of cell) {
    if (m.items && m.items.length > 0) out.push(...m.items)
    else out.push({ id: m.id, label: m.title, sub: m.subtitle, color: m.color, payload: m.payload })
  }
  return out
}

/** ПОПАП КЛАСТЕРА — КНОПКИ С ЗАЯВКАМИ + ПОИСК: каждый ряд — кнопка (цветная
 *  точка роли, номер, подпись) — клик выбирает сущность СРАЗУ, БЕЗ ПРИБЛИЖЕНИЯ
 *  (карточка заявки/груза/заказа открывается, попап закрывается). Сверху —
 *  строка ПОИСКА: в крупном объединении (50+ точек, 70+ рейсов) нужный заказ
 *  находят по номеру/городу/грузу, Enter — первый найденный. Ниже —
 *  «Раскрыть точки»: кружки-выборы на карте с ЛЮБОГО зума; «Приблизить» —
 *  прежний сценарий разделения зумом. Сущность без payload (не выбирается
 *  родителем) показывается строкой без кнопки */
function clusterPopupHtml(m: ZoneMarker): string {
  const items = m.items ?? []
  const shown = items.slice(0, 120)
  const rest = items.length - shown.length
  const chip = (c: string): string =>
    `<span style="flex:0 0 auto;width:10px;height:10px;border-radius:9999px;background:${c};margin-top:3px;box-shadow:0 0 0 1px rgba(15,23,42,.25)"></span>`
  const texts = (it: ZoneMarkerItem): string =>
    `<span style="min-width:0;flex:1">` +
    `<span style="display:block;font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.label)}</span>` +
    (it.sub ? `<span style="display:block;font-size:11px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.sub)}</span>` : '') +
    `</span>`
  const rows = shown
    .map((it) =>
      it.payload
        ? `<button data-zpick data-zid="${esc(it.id)}" data-zpayload="${esc(it.payload)}" data-ztext="${esc(`${it.label} ${it.sub ?? ''}`.toLowerCase())}" title="кнопка — карточка заявки без приближения" style="display:flex;gap:7px;align-items:flex-start;width:100%;text-align:left;padding:4px 6px;border-radius:6px;border:1px solid #e2e8f0;background:#fff;cursor:pointer">${chip(it.color ?? m.color)}${texts(it)}</button>`
        : `<div data-ztext="${esc(`${it.label} ${it.sub ?? ''}`.toLowerCase())}" style="display:flex;gap:7px;align-items:flex-start;padding:4px 6px">${chip(it.color ?? m.color)}${texts(it)}</div>`,
    )
    .join('')
  const search =
    `<input data-zsearch type="text" autocomplete="off" placeholder="поиск: номер, город, груз…" title="фильтр списка заявок — по подстроке; Enter открывает первый найденный" style="box-sizing:border-box;width:100%;margin:4px 0 2px;padding:5px 8px;border:1px solid #e2e8f0;border-radius:6px;font-size:12px;color:#0f172a;outline-color:#0891b2" />` +
    `<div data-zcount style="min-height:13px;font-size:10.5px;color:#0891b2"></div>`
  const actions =
    `<div style="display:flex;gap:6px;margin-top:7px;padding-top:6px;border-top:1px solid #e2e8f0">` +
    `<button data-zspread="${esc(m.id)}" title="кружки-выборы точек прямо здесь — зум не нужен" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #0891b2;background:#ecfeff;color:#0e7490;font-size:12px;font-weight:600;cursor:pointer">Раскрыть точки</button>` +
    `<button data-zzoom="${esc(m.id)}" title="приблизить — точки разделятся на карте" style="padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc;color:#475569;font-size:12px;cursor:pointer">Приблизить</button>` +
    `</div>`
  const restNote = rest > 0 ? `<div style="font-size:11px;color:#94a3b8;margin-top:4px">и ещё ${rest} — уточните поиск или приблизьте</div>` : ''
  return (
    `<div style="min-width:250px;max-height:min(46vh,400px);overflow:auto;padding-right:2px">` +
    `<div style="font-size:14px;font-weight:700;color:#0f172a">${esc(m.title)}</div>` +
    (m.subtitle ? `<div style="font-size:11px;color:#475569;margin:2px 0 6px">${esc(m.subtitle)}</div>` : '') +
    search +
    `<div style="display:flex;flex-direction:column;gap:3px">${rows}</div>` +
    restNote +
    actions +
    (m.note ? `<div style="margin-top:5px;font-size:11px;color:#94a3b8">${esc(m.note)}</div>` : '') +
    `<div style="margin-top:5px;font-size:10.5px;color:#94a3b8">кнопка — карточка без приближения; поиск фильтрует список; «Раскрыть» — кружки-выборы с любого зума</div>` +
    `</div>`
  )
}

/** Зум, начиная с которого кластеры распадаются на отдельные кружки */
const CLUSTER_MAX_ZOOM = 8
/** сторона ячейки сетки кластеризации в пикселях */
const CLUSTER_CELL_PX = 64
/** запас рамки видимости за края экрана (доля от размера экрана) */
const VIEWPORT_PAD = 0.2
/** минимальный радиус круга области (м) — случайный щелчок не срывает слой */
const AREA_MIN_RADIUS_M = 1000
/** стиль рамки области */
const AREA_STYLE = { color: '#0f172a', weight: 2, dashArray: '6 6', fillColor: '#0f172a', fillOpacity: 0.06 } as const

export default function ZoneMapView({
  markers, flows, drivers, dim = 1, maxBounds, minZoom, fitOnce = false, cluster = false,
  drawMode = null, area = null, onAreaChange, onDriverClick, onMarkerClick, zoomPosition = 'topleft',
  focusView = null,
}: ZoneMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  // слои потоков и водителей: дуги — под кружками городов, машины — поверх;
  // треки — под дугами. Порядок добавления = порядок отрисовки (ниже = глубже)
  const flowLayerRef = useRef<L.LayerGroup | null>(null)
  const trackLayerRef = useRef<L.LayerGroup | null>(null)
  const driverLayerRef = useRef<L.LayerGroup | null>(null)
  const areaLayerRef = useRef<L.LayerGroup | null>(null)
  // ВЫБОР ПО ТОЧКЕ («паутинка»): кружки-выборы сущностей вокруг маркера с 2+
  // сущностями — отдельный слой ПОВЕРХ точек; сам раскрытый маркер хранится в ref
  const spiderLayerRef = useRef<L.LayerGroup | null>(null)
  const spiderRef = useRef<{ id: string; lat: number; lng: number; color: string; items: ZoneMarkerItem[] } | null>(null)
  // вид уже подгонялся по маркерам: при fitOnce панораму пользователя не трогаем
  const fittedRef = useRef(false)
  // опции инициализации фиксируются при монтировании (эффект с [] читает их
  // один раз): рамка и минимальный зум в «АЭМЗ потоке» — константы модуля
  const initRef = useRef({ maxBounds, minZoom, zoomPosition })
  // последние маркеры и флаг кластеризации — рендер слоя читает их по требованию
  // (обновление в эффекте: lint запрещает писать ref во время рендера)
  const markersRef = useRef(markers)
  const clusterRef = useRef(cluster)
  // потоки и водители — так же по требованию: тексты попапов меняются без
  // перестройки геометрии, позиция/курс водителей — с перестройкой
  const flowsRef = useRef(flows)
  const driversRef = useRef(drivers)
  // колбэк области и клики по точкам/машинам тоже читаются по требованию —
  // эффекты рисования живут, пока активен инструмент/карта
  const onAreaChangeRef = useRef(onAreaChange)
  const onDriverClickRef = useRef(onDriverClick)
  const onMarkerClickRef = useRef(onMarkerClick)
  // ссылка на раскрытие — для кнопки «Раскрыть точки» попапа кластера (кластер
  // живёт в clustersRef — попап находит его по data-zspread); id открытого
  // попапа — чтобы попап ПЕРЕЖИВАЛ перестройку слоя (moveend/autoPan)
  const closeSpiderRef = useRef<(() => void) | null>(null)
  const openSpiderRef = useRef<((m: ZoneMarker) => void) | null>(null)
  const clustersRef = useRef<Map<string, ZoneMarker>>(new Map())
  const openPopupZidRef = useRef<string | null>(null)
  // координаты открытого попапа: id КЛАСТЕРА меняется при перестройке (состав
  // ячейки зависит от пиксельной сетки), поэтому для кластеров переоткрытие
  // ищет ближайший кластер-маркер у прежних координат
  const openPopupPosRef = useRef<{ lat: number; lng: number } | null>(null)
  // ЧТО УЖЕ НАРИСОВАНО: зум и рамка (с запасом VIEWPORT_PAD) последней
  // отрисовки слоя. Пока вид не выходит за эту рамку, слой корректен —
  // перестраивать нечего; так АВТО-ПАН открытого попапа (крошечный сдвиг
  // вида) не убивает попап вместе со слоем (fix «рамка с заказами фризит»)
  const lastCoverRef = useRef<{ zoom: number; bounds: L.LatLngBounds | null }>({ zoom: -1, bounds: null })
  // прокрутка списка закрытого попапа (zid + позиция) — переживает
  // перестройку слоя: переоткрытие ставит список на прежнее место
  const openPopupScrollRef = useRef<{ zid: string; top: number } | null>(null)
  useEffect(() => {
    markersRef.current = markers
    clusterRef.current = cluster
    flowsRef.current = flows
    driversRef.current = drivers
    onAreaChangeRef.current = onAreaChange
    onDriverClickRef.current = onDriverClick
    onMarkerClickRef.current = onMarkerClick
  })

  // стабильная подпись набора маркеров: без изменений маркеры не перерисовываются.
  // dim-проп намеренно НЕ входит в подпись — яркость меняется CSS-переменной
  // КООРДИНАТЫ обязаны входить: мигающие точки заявок имеют постоянные id
  // (req-from/req-to), и при переключении заявки с тем же счётчиком цвета
  // (Волгоград и Подольск — green 1; Москва, Курск, СПб — green 0) подпись
  // без координат не менялась бы — точка «залипала» в старом городе
  const signature = markers
    .map((m) => `${m.id}:${m.count}:${m.dx ?? 0}:${m.blink ? 1 : 0}:${m.dim ? 1 : 0}:${m.color}:${m.halves ? m.halves.map((h) => `${h.color}~${h.count}`).join(';') : '-'}:${m.sectors ? m.sectors.map((s) => `${s.color}~${s.count}`).join(';') : '-'}:${m.spread ? 1 : 0}:${m.items?.length ?? 0}:${m.lat.toFixed(5)}:${m.lng.toFixed(5)}`)
    .join('|')

  // подписи потоков и водителей: геометрия и цвет — в подписи, тексты попапов — нет
  const flowsSignature = (flows ?? [])
    .map((f) => `${f.id}:${f.count}:${f.color}:${f.dashed ? 1 : 0}:${f.from[0].toFixed(4)}:${f.from[1].toFixed(4)}:${f.to[0].toFixed(4)}:${f.to[1].toFixed(4)}`)
    .join('|')
  const driversSignature = (drivers ?? [])
    .map((d) => `${d.id}:${d.color}:${d.blink ? 1 : 0}:${Math.round(d.headingDeg ?? 0)}:${d.lat.toFixed(4)}:${d.lng.toFixed(4)}:${d.track?.length ?? 0}`)
    .join('|')

  // ——— потоки и водители —————————————————————————————————————————

  /** Точка квадратичной дуги Безье: P(t) = (1-t)²·A + 2t(1-t)·C + t²·B */
  const qPoint = useCallback((a: [number, number], c: [number, number], b: [number, number], t: number): [number, number] => {
    const u = 1 - t
    return [u * u * a[0] + 2 * t * u * c[0] + t * t * b[0], u * u * a[1] + 2 * t * u * c[1] + t * t * b[1]]
  }, [])

  /** Грузовой поток: дуга от погрузки к выгрузке + стрелка направления.
   *  Толщина — по числу рейсов, пунктир — потенциальный поток */
  const drawFlow = useCallback((f: ZoneFlow, layer: L.LayerGroup) => {
    const a = f.from
    const b = f.to
    // контрольная точка: середина + перпендикулярный сдвиг — дуга «дугой»
    const mLat = (a[0] + b[0]) / 2
    const mLng = (a[1] + b[1]) / 2
    const c: [number, number] = [mLat - (b[1] - a[1]) * 0.18, mLng + (b[0] - a[0]) * 0.18]
    const path: [number, number][] = []
    const N = 36
    for (let i = 0; i <= N; i++) path.push(qPoint(a, c, b, i / N))
    const weight = Math.min(9, 2 + Math.sqrt(f.count) * 1.3)
    const line = L.polyline(path, {
      color: f.color,
      weight,
      opacity: 0.65,
      ...(f.dashed ? { dashArray: '7 7' } : {}),
    })
    line.bindPopup(popupHtml(f), { maxWidth: 320 })
    line.addTo(layer)
    // стрелка направления у конца дуги — курс по касательной; размер — обычный,
    // карта парка просит большие (arrowScale)
    const t = 0.92
    const u = 1 - t
    const p = qPoint(a, c, b, t)
    const tanLat = 2 * u * (c[0] - a[0]) + 2 * t * (b[0] - c[0])
    const tanLng = 2 * u * (c[1] - a[1]) + 2 * t * (b[1] - c[1])
    const heading = (Math.atan2(tanLng, tanLat) * 180) / Math.PI
    const arrowSize = Math.round(16 * (f.arrowScale ?? 1))
    const icon = L.divIcon({
      className: 'zone-flow-arrow',
      html: `<span style="display:flex;align-items:center;justify-content:center;width:${arrowSize}px;height:${arrowSize}px;transform:rotate(${heading.toFixed(1)}deg)"><svg width="${arrowSize}" height="${arrowSize}" viewBox="0 0 16 16"><path d="M8 1.5 L12.5 13 L8 10.2 L3.5 13 Z" fill="${f.color}" stroke="#fff" stroke-width="1"/></svg></span>`,
      iconSize: [arrowSize, arrowSize],
      iconAnchor: [arrowSize / 2, arrowSize / 2],
    })
    L.marker([p[0], p[1]], { icon, interactive: false, keyboard: false }).addTo(layer)
  }, [qPoint])

  /** Машина водителя: значок цвета статуса + стрелка курса на ободе + трек позади.
   *  bigArrow — заметная большая стрелка (карта парка): вынесена за значок
   *  и «дышит» пульсом цвета состояния. blink — ВЫБРАННАЯ машина консоли
   *  планирования: инвариант доктрины — синее кольцо с пульсом и сияние
   *  15–25% (blue #2563eb = выбор) сверх цвета задания. */
  const drawDriver = useCallback((d: DriverPin, layer: L.LayerGroup) => {
    const size = 30
    const heading = d.headingDeg != null ? Math.round(d.headingDeg) : null
    const truck =
      `<svg width="18" height="18" viewBox="0 0 24 24" fill="#fff">` +
      `<rect x="2" y="7" width="12" height="9" rx="1"/><path d="M14 9.5h4.6l3.4 3.4V16a1 1 0 0 1-1 1H14z"/>` +
      `<circle cx="7" cy="18.5" r="2.1"/><circle cx="18" cy="18.5" r="2.1"/></svg>`
    const arrowHtml =
      heading == null ? '' : d.bigArrow
        ? `<span style="position:absolute;left:50%;top:50%;width:0;height:0;filter:drop-shadow(0 1px 2px rgba(15,23,42,.45));border-left:9px solid transparent;border-right:9px solid transparent;border-bottom:20px solid ${d.color};transform:translate(-50%,-50%) rotate(${heading}deg) translateY(-32px)"></span>`
        : `<span style="position:absolute;left:50%;top:50%;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:9px solid ${d.color};transform:translate(-50%,-50%) rotate(${heading}deg) translateY(-19px)"></span>`
    // синее кольцо выбора — ДО значка (под ним), сияние — ещё глубже
    const selectHtml = d.blink
      ? `<span class="intake-pin-glow" style="background:#2563eb"></span>` +
        `<span class="intake-pin-blink" style="position:absolute;inset:-7px;border-radius:9999px;border:3px solid #2563eb"></span>`
      : ''
    const html =
      `<div style="position:relative;display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px">` +
      arrowHtml + selectHtml +
      `<span class="${d.blink ? 'intake-pin-blink' : ''}" style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:9999px;background:${d.color};border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45)">${truck}</span>` +
      `</div>`
    const icon = L.divIcon({
      className: 'zone-driver-pin',
      html,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2 - 2],
    })
    const marker = L.marker([d.lat, d.lng], { icon, title: d.label, keyboard: false, zIndexOffset: d.blink ? 900 : 500 }).addTo(layer)
    marker.bindPopup(popupHtml(d), { maxWidth: 320 })
    // клик по машине — выбор в консоли планирования (пул ↔ карта ↔ инспектор)
    marker.on('click', () => onDriverClickRef.current?.(d.id))
  }, [])

  // перестроение потоков и водителей — по подписям (геометрия/цвет/позиция)
  const renderFlowsDrivers = useCallback(() => {
    const flowLayer = flowLayerRef.current
    const trackLayer = trackLayerRef.current
    const driverLayer = driverLayerRef.current
    if (!flowLayer || !trackLayer || !driverLayer) return
    flowLayer.clearLayers()
    trackLayer.clearLayers()
    driverLayer.clearLayers()
    for (const f of flowsRef.current ?? []) drawFlow(f, flowLayer)
    for (const d of driversRef.current ?? []) {
      if (d.track && d.track.length >= 2) {
        L.polyline(d.track, { color: d.color, weight: 2, opacity: 0.45, dashArray: '3 7' }).addTo(trackLayer)
      }
      drawDriver(d, driverLayer)
    }
  }, [drawFlow, drawDriver])

  // ——— ВЫБОР ПО ТОЧКЕ («паутинка»): сущности маркера — кружками на карте ———
  // Клик по маркеру с 2+ сущностями раскрывает вокруг него маленькие кружки:
  // каждый — своя сущность (заказ/заявка/груз/контакт) с номером и подсказкой.
  // Клик по кружку выбирает ИМЕННО её (onMarkerClick с её id и payload).
  // Раскладка: до 8 — кольцо вокруг точки, больше — спираль наружу (не слипаются);
  // при панораме/зуме паутинка пересчитывается, клик по карте или Esc — закрыть.

  /** снять паутинку (кружки выбора уходят с карты) */
  const closeSpider = useCallback(() => {
    spiderRef.current = null
    spiderLayerRef.current?.clearLayers()
  }, [])
  // ссылка на закрытие — для клика по фону карты (инициализация слушает его)
  useEffect(() => { closeSpiderRef.current = closeSpider }, [closeSpider])

  /** перерисовать паутинку по текущей геометрии экрана (moveend/zoomend) */
  const renderSpider = useCallback(() => {
    const layer = spiderLayerRef.current
    const map = mapRef.current
    if (!layer || !map) return
    layer.clearLayers()
    const s = spiderRef.current
    if (!s) return
    const center = map.latLngToLayerPoint([s.lat, s.lng])
    const n = s.items.length
    // позиция i-го кружка: кольцо при n<=8, дальше — спираль золотого угла
    const dotPos = (i: number): L.Point => {
      if (n <= 8) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
        const r = Math.max(40, 20 + n * 3)
        return L.point(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r)
      }
      const a = -Math.PI / 2 + i * 2.399963
      const r = 34 + Math.sqrt(i + 1) * 15
      return L.point(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r)
    }
    s.items.forEach((it, i) => {
      const p = dotPos(i)
      const pos = map.layerPointToLatLng(p)
      // «нить» от точки-города к кружку выбора — паутинка читается пучком
      L.polyline([[s.lat, s.lng], [pos.lat, pos.lng]], {
        color: '#0f172a', weight: 1.2, opacity: 0.4, dashArray: '2 4', interactive: false,
      }).addTo(layer)
      const size = 24
      const html =
        `<div style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;` +
        `border-radius:9999px;background:${it.color ?? s.color};color:#fff;font-size:11px;font-weight:700;` +
        `border:2px solid #fff;box-shadow:0 1px 5px rgba(15,23,42,.5);cursor:pointer">${i + 1}</div>`
      const icon = L.divIcon({
        className: 'zone-spider-dot',
        html,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      })
      const dot = L.marker([pos.lat, pos.lng], { icon, keyboard: false, zIndexOffset: 1200, title: it.label }).addTo(layer)
      dot.bindTooltip(`<b>${esc(it.label)}</b>${it.sub ? `<br>${esc(it.sub)}` : ''}`, {
        direction: 'top', offset: [0, -14],
      })
      dot.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev)
        if (it.payload) {
          closeSpider()
          onMarkerClickRef.current?.(it.id, it.payload)
        }
        // без payload (состав парка и т.п.) — своя мини-карточка прямо
        // здесь, паутинка остаётся: пользователь продолжает выбирать
      })
      if (!it.payload) {
        dot.bindPopup(
          `<div style="min-width:170px"><div style="font-size:13px;font-weight:700;color:#0f172a">${esc(it.label)}</div>` +
          (it.sub ? `<div style="font-size:11px;color:#475569;margin-top:2px">${esc(it.sub)}</div>` : '') +
          `</div>`,
          { maxWidth: 230 },
        )
      }
    })
  }, [closeSpider])

  /** раскрыть маркер паутинкой (клик по точке с 2+ сущностями) */
  const openSpider = useCallback((m: ZoneMarker) => {
    if (!m.items || m.items.length < 2) return
    // повторный клик по уже раскрытой точке — закрыть (переключение)
    if (spiderRef.current?.id === m.id) { closeSpider(); return }
    spiderRef.current = { id: m.id, lat: m.lat, lng: m.lng, color: m.color, items: m.items }
    renderSpider()
  }, [closeSpider, renderSpider])
  // ссылка на раскрытие — для кнопки «Раскрыть точки» в попапе кластера
  // (кластер живёт в clustersRef — попап находит его по data-zspread)
  useEffect(() => { openSpiderRef.current = openSpider }, [openSpider])

  // ——— отрисовка одного маркера (кружок роли, мигающая точка заявки) ———
  const renderPin = useCallback((m: ZoneMarker, map: L.Map, layer: L.LayerGroup) => {
    // маркер с кнопками-заявками (spread) — в реестре для «Раскрыть точки»
    // попапа: кнопка находит его по id в clustersRef (как кластеры)
    if (m.spread) clustersRef.current.set(m.id, m)
    // размер кружка — по числу рейсов (lib/pin-scale); мигающая точка
    // заявки и значок базы/завода — фиксированные, читаются поверх слоя
    const size = m.blink ? 32 : m.pinned ? 38 : m.icon ? Math.max(34, pinSize(m.count)) : pinSize(m.count)
    // ——— КЛАСТЕР СЕКТОРАМИ («АЭМЗ поток»): соседние точки — ОДИН кружок,
    // поделённый на секторы по цветам ролей со своими числами; клик —
    // приблизить и разделить (попап не нужен: секторы уже показывают числа) ———
    if (m.sectors && m.sectors.length >= 2 && !m.blink && !m.icon) {
      const total = m.sectors.reduce((s, x) => s + x.count, 0)
      if (total > 0) {
        const pSize = Math.max(40, pinSize(total))
        const r = pSize / 2 - 2
        const cx = pSize / 2
        const cy = pSize / 2
        const pt = (ang: number, rad: number): [number, number] => {
          const t = (ang * Math.PI) / 180
          return [+(cx + rad * Math.cos(t)).toFixed(2), +(cy + rad * Math.sin(t)).toFixed(2)]
        }
        let acc = 0
        const shapes: string[] = []
        for (let i = 0; i < m.sectors.length; i++) {
          const s = m.sectors[i]
          const a0 = -90 + (acc / total) * 360
          acc += s.count
          const a1 = i === m.sectors.length - 1 ? 270 : -90 + (acc / total) * 360
          const sweep = a1 - a0
          if (sweep >= 359.9) {
            shapes.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.color}"/>`)
          } else {
            const [x0, y0] = pt(a0, r)
            const [x1, y1] = pt(a1, r)
            shapes.push(`<path d="M${cx} ${cy} L${x0} ${y0} A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x1} ${y1} Z" fill="${s.color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>`)
          }
          // число — в середине сектора: шрифт подбирается под ширину дуги;
          // в узкий сектор число не влезает — оно остаётся в подсказке кружка
          const mid = (a0 + a1) / 2
          const [tx, ty] = pt(mid, r * 0.62)
          const digits = Math.max(1, String(s.count).length)
          const chord = 2 * r * 0.62 * Math.sin((Math.min(sweep, 180) / 2) * (Math.PI / 180))
          const font = Math.round(Math.min(r * 0.5, (chord - 6) / (0.58 * digits)))
          if (font >= 8) {
            shapes.push(`<text x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="central" font-family="ui-sans-serif,system-ui,'Segoe UI',Arial" font-size="${font}" font-weight="700" fill="#fff" stroke="rgba(15,23,42,.45)" stroke-width="1" paint-order="stroke">${s.count}</text>`)
          }
        }
        const pieHtml =
          `<div style="${m.dx ? `transform:translateX(${m.dx}px);` : ''}display:flex;width:${pSize}px;height:${pSize}px;` +
          `border-radius:9999px;overflow:hidden;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45);cursor:pointer` +
          (m.dim && !m.blink ? ';opacity:var(--zone-pin-dim,1)' : '') +
          `"><svg width="${pSize}" height="${pSize}" viewBox="0 0 ${pSize} ${pSize}">${shapes.join('')}</svg></div>`
        const pieIcon = L.divIcon({
          className: 'zone-map-pin',
          html: pieHtml,
          iconSize: [pSize, pSize],
          iconAnchor: [pSize / 2, pSize / 2],
          popupAnchor: [0, -pSize / 2 - 2],
        })
        const pieMarker = L.marker([m.lat, m.lng], { icon: pieIcon, title: m.label, keyboard: false, zIndexOffset: 400 }).addTo(layer)
        ;(pieMarker as L.Marker & { _zid?: string })._zid = m.id // попап переживёт перестройку слоя
        if (m.spread) {
          // КЛАСТЕР: клик — ПОПАП С КНОПКАМИ ЗАЯВОК (выбор без приближения);
          // внутри — «Раскрыть точки» (кружки-выборы с любого зума) и «Приблизить».
          // autoPan ВЫКЛЮЧЕН: высокий попап у края экрана автопанил карту →
          // moveend → перестройка слоя → попап переоткрывался → автопан снова —
          // карта «колбасилась» вверх-вниз; теперь открытие не двигает карту
          pieMarker.bindPopup(clusterPopupHtml(m), { maxWidth: 360, autoPan: false })
          return
        }
        if (multi(m)) {
          // ВЫБОР ПО ТОЧКЕ: 2+ сущностей — клик раскрывает паутинку кружков
          // выбора на карте (текстовый список попапа больше не нужен)
          pieMarker.on('click', () => openSpider(m))
        } else {
          pieMarker.bindPopup(popupHtml(m), { maxWidth: 320 })
          if (m.payload) pieMarker.on('click', () => onMarkerClickRef.current?.(m.id, m.payload))
        }
        return
      }
    }
    // кружок из двух половин: «от людей» и «по API» в одном городе НЕ
    // смешиваются — левая и правая половина своего цвета, число на каждой
    // половине — сколько каких заказов этого рода в городе
    if (m.halves && m.halves.length === 2 && !m.blink && !m.icon) {
      const [left, right] = m.halves
      const halfFont = (n: number): number => {
        const digits = Math.max(1, String(n).length)
        const fit = (size / 2 - 5) / (0.58 * digits)
        return Math.round(Math.min(15, Math.max(9, Math.min(size * 0.42, fit))))
      }
      const splitHtml =
        `<div style="display:flex;${m.dx ? `transform:translateX(${m.dx}px);` : ''}width:${size}px;height:${size}px;` +
        `border-radius:9999px;overflow:hidden;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45)">` +
        `<span style="flex:1;display:flex;align-items:center;justify-content:center;` +
        `background:${left.color};color:#fff;font-weight:700;font-size:${halfFont(left.count)}px;line-height:1">${left.count}</span>` +
        `<span style="flex:1;display:flex;align-items:center;justify-content:center;` +
        `background:${right.color};color:#fff;font-weight:700;font-size:${halfFont(right.count)}px;line-height:1">${right.count}</span>` +
        `</div>`
      const splitIcon = L.divIcon({
        className: 'zone-map-pin',
        html: splitHtml,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        popupAnchor: [0, -size / 2 - 2],
      })
      const splitPin = L.marker([m.lat, m.lng], { icon: splitIcon, title: m.label, keyboard: false }).addTo(layer)
      ;(splitPin as L.Marker & { _zid?: string })._zid = m.id // попап переживёт перестройку слоя
      if (multi(m)) {
        // ВЫБОР ПО ТОЧКЕ: паутинка кружков-выборов (каждая половина города —
        // свои заявки/грузы, клик по кружку — конкретная сущность)
        splitPin.on('click', () => openSpider(m))
      } else {
        splitPin.bindPopup(popupHtml(m), { maxWidth: 320 })
        // клик по точке слоя — наружу (карта «Распределения и поиска обратных рейсов» догружает
        // карточку фирмы ATI.SU в уже открытый попап)
        if (m.payload) splitPin.on('click', () => onMarkerClickRef.current?.(m.id, m.payload))
      }
      return
    }
    const label = m.icon ?? String(m.count)
    const fontSize = m.blink ? 13 : m.icon ? 16 : pinFont(size, label)
    const circleStyle =
      `display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;` +
      `border-radius:9999px;background:${m.color};color:#fff;font-size:${fontSize};` +
      `font-weight:700;line-height:1;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45)` +
      (m.dx ? `;transform:translateX(${m.dx}px)` : '') +
      // слой «прошлых заказов» затемняется ползунком яркости (CSS-переменная
      // контейнера) — маркеры при этом не перестраиваются; мигающие и точки
      // выгрузки закладок НЕ димятся — как дуги, к которым они принадлежат
      (m.dim && !m.blink && !m.pinned ? ';opacity:var(--zone-pin-dim,1)' : '')
    // мигающая точка заявки: мягкая подсветка-сияние (базовая яркость 15%) +
    // расходящееся кольцо того же цвета роли + пульсирующий кружок
    const html = m.blink
      ? `<div style="position:relative;display:flex;align-items:center;justify-content:center;` +
        `width:${size + 16}px;height:${size + 16}px">` +
        `<span class="intake-pin-glow" style="background:${m.color}"></span>` +
        `<span class="intake-pin-ring" style="position:absolute;inset:0;border-radius:9999px;` +
        `border:3px solid ${m.color}"></span>` +
        `<span class="intake-pin-blink" style="${circleStyle}">${esc(label)}</span>` +
        `</div>`
      : `<span style="${circleStyle}">${esc(label)}</span>`
    const box = m.blink ? size + 16 : size
    const icon = L.divIcon({
      className: 'zone-map-pin',
      html,
      iconSize: [box, box],
      iconAnchor: [box / 2, box / 2],
      popupAnchor: [0, -box / 2 - 2],
    })
    const marker = L.marker([m.lat, m.lng], { icon, title: m.label, keyboard: false, ...(m.pinned ? { zIndexOffset: 700 } : {}) }).addTo(layer)
    ;(marker as L.Marker & { _zid?: string })._zid = m.id // попап переживёт перестройку слоя
    if (m.spread) {
      // КЛАСТЕР (одноцветный): клик — ПОПАП С КНОПКАМИ ЗАЯВОК — выбор
      // сущности без приближения; «Раскрыть точки» — кружки с любого зума.
      // autoPan: false — открытие попапа не двигает карту (нет «дёргания»)
      marker.bindPopup(clusterPopupHtml(m), { maxWidth: 360, autoPan: false })
    } else if (multi(m)) {
      // ВЫБОР ПО ТОЧКЕ: 2+ сущностей в точке — паутинка кружков-выборов
      marker.on('click', () => openSpider(m))
    } else {
      // ТОЧКА ВЫГРУЗКИ с payload — БЕЗ попапа: клик сразу открывает карточку
      // сущности (двойного действия нет); остальные — попап карточки маркера
      if (!(m.pinned && m.payload)) marker.bindPopup(popupHtml(m), { maxWidth: 320 })
      // клик по точке слоя — наружу (payload несёт код фирмы ATI для догрузки)
      if (m.payload) marker.on('click', () => onMarkerClickRef.current?.(m.id, m.payload))
    }
  }, [openSpider])

  // ——— перестроение слоя: видимый экран + кластеризация ———
  const renderLayer = useCallback(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return
    // ЧТО НАРИСОВАЛИ: зум + рамка с запасом — пока вид не выходит за неё,
    // слой корректен; авто-пан попапа (малый сдвиг) перестройку не требует
    lastCoverRef.current = { zoom: map.getZoom(), bounds: map.getBounds().pad(VIEWPORT_PAD) }
    // открытый попап перестройка слоя убила бы вместе со старым маркером
    // (moveend/autoPan после открытия) — id и координаты запоминаем ДО
    // clearLayers и переоткрываем попап на новом маркере (см. ниже)
    const reopenZid = openPopupZidRef.current
    const reopenPos = openPopupPosRef.current
    layer.clearLayers()
    clustersRef.current.clear()
    const all = markersRef.current
    // рамка видимости с запасом: за экран рисовать незачем; мигающие точки
    // выбранной заявки показываем всегда
    const pad = map.getBounds().pad(VIEWPORT_PAD)
    const visible: ZoneMarker[] = []
    for (const m of all) {
      if (m.blink || m.pinned || pad.contains([m.lat, m.lng])) visible.push(m)
    }
    // кластеризация — только на далёких зумах: страна без «скрипа»,
    // при приближении кружки разделяются (в т.ч. по ролям одного города)
    const zoom = map.getZoom()
    const useCluster = clusterRef.current && zoom <= CLUSTER_MAX_ZOOM
    // ПЕРЕОТКРЫТИЕ ПОПАПА ПОСЛЕ ПЕРЕСТРОЙКИ — отложенным вызовом: открытие
    // попапа с autoPan само панорамирует карту, а panBy ВНУТРИ обработчика
    // moveend ломает внутреннее состояние Leaflet (иконки и цели кликов
    // «зависают»). setTimeout выносит открытие из обработчика — авто-пан
    // догоняет попап до видимой области без порчи состояния. Поиск маркера:
    // а) точный _zid (обычные точки — id стабильный); б) у кластеров id
    // меняется вместе с составом ячейки — ищем БЛИЖАЙШИЙ кластер у прежних
    // координат попапа
    const reopenPopup = () => {
      if (!reopenZid && !reopenPos) return
      window.setTimeout(() => {
        const curLayer = layerRef.current
        const curMap = mapRef.current
        if (!curMap || !curLayer) return
        // гонка перестроек: между setTimeout и срабатыванием слой мог
        // перечиститься ещё раз — маркер обязан быть НА КАРТЕ; открытие
        // попапа на снятом маркере роняет Leaflet (openPopup → openOn),
        // поэтому hasLayer-проверка + try — попап не важнее стабильности
        let opened = false
        curLayer.eachLayer((l) => {
          const mk = l as L.Marker & { _zid?: string }
          if (!opened && reopenZid && mk._zid === reopenZid && mk.getPopup() && curMap.hasLayer(mk)) {
            try {
              // переоткрытие без автопана: карта уже там, где её оставил человек,
              // лишний пан после перестройки — источник «дёргания» вида
              const pop = mk.getPopup()
              if (pop) (pop.options as { autoPan?: boolean }).autoPan = false
              mk.openPopup()
              opened = true
            } catch { /* снятый маркер — перестройка перегнала нас */ }
          }
        })
        if (opened || !reopenPos) return
        // кластеры: id меняется с составом ячейки — ищем ближайший кластер
        // у прежних координат. РАДИУС ЖЁСТКИЙ (0.08° ≈ 5–8 км, а НЕ 0.7°
        // ≈ 70 км как раньше): при крупном объединении рядом стоят РАЗНЫЕ
        // кластеры, и «ближайший в 70 км» открывал попап ЧУЖОГО объединения
        // (клик по «19 точек» — попап «4 точки»); теперь переоткрывается
        // только СВОЙ кластер, а не первый попавшийся в радиусе
        const candidates: { mk: L.Marker; d: number }[] = []
        curLayer.eachLayer((l) => {
          const mk = l as L.Marker & { _zid?: string }
          if (!mk.getPopup() || !mk._zid || !mk._zid.startsWith('cluster-')) return
          const p = mk.getLatLng()
          const d = Math.abs(p.lat - reopenPos.lat) + Math.abs(p.lng - reopenPos.lng)
          if (d < 0.08) candidates.push({ mk, d })
        })
        candidates.sort((a, b) => a.d - b.d)
        if (candidates.length > 0 && curMap.hasLayer(candidates[0].mk)) {
          try {
            // без автопана: попап кластера открывается на месте, вид не едет
            const pop = candidates[0].mk.getPopup()
            if (pop) (pop.options as { autoPan?: boolean }).autoPan = false
            candidates[0].mk.openPopup()
            opened = true
          } catch { /* снятый маркер — перестройка перегнала нас */ }
        }
        // ПРОКРУТКА СПИСКА ЖИВЁТ: после переоткрытия возвращаем позицию
        // прокрутки, которую застал popupclose (кластер тот же — список тот же)
        if (opened) {
          const saved = openPopupScrollRef.current
          const live = (curMap as unknown as { _popup?: L.Popup & { _source?: L.Marker & { _zid?: string } } })._popup
          if (saved && live && live._source?._zid === saved.zid) {
            const scroller = live.getElement()?.querySelector('div[style*="overflow"]') as HTMLElement | null
            if (scroller) scroller.scrollTop = saved.top
          }
        }
      }, 0)
    }
    if (!useCluster) {
      for (const m of visible) renderPin(m, map, layer)
      reopenPopup()
      return
    }
    // сетка в пикселях слоя: соседи по ячейке сливаются в один кружок
    const grid = new Map<string, ZoneMarker[]>()
    for (const m of visible) {
      if (m.blink || m.pinned) {
        // мигающие точки выбранной сущности и ТОЧКИ ВЫГРУЗКИ закладок — всегда
        // отдельными кружками (не сливаются в кластер, видны с любого зума)
        renderPin(m, map, layer)
        continue
      }
      const pt = map.latLngToLayerPoint([m.lat, m.lng])
      const key = `${Math.floor(pt.x / CLUSTER_CELL_PX)}:${Math.floor(pt.y / CLUSTER_CELL_PX)}`
      const cell = grid.get(key)
      if (cell) cell.push(m)
      else grid.set(key, [m])
    }
    for (const cell of grid.values()) {
      if (cell.length === 1) {
        renderPin(cell[0], map, layer)
        continue
      }
      // кластер: соседние точки — ОДИН кружок; ролей несколько — кружок
      // делится на СЕКТОРЫ по цветам со своими числами (как «АЭМЗ поток»),
      // половинки городов считаются по своим цветам. КЛИК — ПОПАП С КНОПКАМИ
      // ЗАЯВОК (выбор без приближения) + «Раскрыть точки» — кружки-выборы
      // с любого зума («паутинка» живёт в экранных координатах)
      const totals = new Map<string, { total: number; color: string }>()
      let all = 0
      let latSum = 0
      let lngSum = 0
      for (const m of cell) {
        all += m.count
        latSum += m.lat
        lngSum += m.lng
        const parts = m.halves ? m.halves : [{ color: m.color, count: m.count }]
        for (const h of parts) {
          const t = totals.get(h.color) ?? { total: 0, color: h.color }
          t.total += h.count
          totals.set(h.color, t)
        }
      }
      const ranked = [...totals.values()].sort((x, y) => y.total - x.total)
      const pointsWord = cell.length === 1 ? 'точка' : cell.length < 5 ? 'точки' : 'точек'
      // сущности кластера — КНОПКИ попапа и кружки «паутинки»: заявки/грузы/
      // заказы каждого члена; член без сущностей — сам собой (мини-карточка).
      // 120 (а не 40): в крупном объединении пользователь ищет КОНКРЕТНЫЙ
      // заказ — список прокручивается и фильтруется поиском прямо в попапе
      const entities = clusterEntities(cell).slice(0, 120)
      const clusterMarker: ZoneMarker = {
        id: `cluster-${(latSum / cell.length).toFixed(4)}-${(lngSum / cell.length).toFixed(4)}-${cell.length}-${all}`,
        lat: latSum / cell.length,
        lng: lngSum / cell.length,
        label: `${cell.length} ${pointsWord} рядом · ${all} всего · клик — кнопки заявок`,
        color: ranked[0]?.color ?? '#475569',
        count: all,
        sectors: ranked.length >= 2 ? ranked.slice(0, 8).map((t) => ({ color: t.color, count: t.total })) : undefined,
        spread: true,
        dim: cell.every((m) => m.dim),
        items: entities.length > 0 ? entities : undefined,
        title: `${cell.length} ${pointsWord} рядом`,
        subtitle: `${all} рейсов · кнопки заявок — без приближения`,
        note: 'кнопка — карточка заявки; «Раскрыть точки» — кружки-выборы с любого зума; «Приблизить» — разделяет зумом',
      }
      clustersRef.current.set(clusterMarker.id, clusterMarker)
      renderPin(clusterMarker, map, layer)
    }
    // попап кластера открыт ДО перестройки (например, autoPan) — переоткрыть
    // на новом маркере того же id: кнопки заявок не «пропадают» при панораме
    reopenPopup()
  }, [renderPin])

  // инициализация карты — один раз на монтирование (как в delivery-map)
  useEffect(() => {
    const el = containerRef.current
    if (!el || mapRef.current) return
    const { maxBounds: bounds, minZoom: zMin, zoomPosition: zoomPos } = initRef.current
    const map = L.map(el, {
      center: [47.5, 41.0],
      zoom: 5,
      attributionControl: false,
      // зум-кнопки: topleft — дефолт Leaflet в L.map; иначе добавляем сами позицией
      // zoomPosition (карта парка держит свою панель слева сверху — зум уходит вниз)
      zoomControl: zoomPos === 'topleft',
      // «за пределы РФ не катаемся»: панорамирование упирается в рамку
      ...(bounds ? { maxBounds: L.latLngBounds(bounds[0], bounds[1]), maxBoundsViscosity: 1.0 } : {}),
      ...(zMin != null ? { minZoom: zMin } : {}),
      // ускорение: векторные слои (рамка области) рисуются канвасом, маркеры
      // не анимируются при зуме — экран с сотнями кружков не «плывёт»
      preferCanvas: true,
      markerZoomAnimation: false,
      // ДИРЕКТИВА «приближение работает некорректно»: один щелчок колеса —
      // ОДИН уровень зума, как у привычных карт (2ГИС/Яндекс/Google).
      // Дефолт Leaflet (60px на уровень) прыгал по два уровня за щелчок —
      // точное место проскакивалось; 120px — стандартный «щелчок» колеса
      wheelPxPerZoomLevel: 120,
    })
    if (zoomPos !== 'topleft') L.control.zoom({ position: zoomPos }).addTo(map)
    // ускорение: при зуме тайлы не перезапрашиваются, вокруг держится запас,
    // мир не клонируется по горизонтали, тайлы появляются без затухания
    L.tileLayer('/api/map-tile/{z}/{x}/{y}.png', {
      maxZoom: 18,
      updateWhenZooming: false,
      // ускорение первой отрисовки: вокруг экрана держится небольшой запас
      // тайлов — при панораме не «серая кромка», но и не десятки лишних
      // запросов на первый кадр карты (5 — с запасом на быстрый дрейф)
      keepBuffer: 5,
      noWrap: true,
    }).addTo(map)
    new MapCredit({ position: 'bottomright' }).addTo(map)
    // порядок слоёв — глубина отрисовки: дуги потоков и треки — под кружками
    // городов, машины водителей — поверх, паутинка выбора — ещё поверх, рамка
    // области — сверху
    flowLayerRef.current = L.layerGroup().addTo(map)
    trackLayerRef.current = L.layerGroup().addTo(map)
    layerRef.current = L.layerGroup().addTo(map)
    driverLayerRef.current = L.layerGroup().addTo(map)
    spiderLayerRef.current = L.layerGroup().addTo(map)
    areaLayerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    // клик по «фону» карты — закрыть паутинку выбора (кружки живут, пока
    // пользователь выбирает; клики по маркерам не всплывают до карты)
    map.on('click', () => closeSpiderRef.current?.())
    // ПОПАПЫ КЛАСТЕРОВ — ЖИВЫЕ КНОПКИ: HTML попапа строится строкой, поэтому
    // клики вешаются после открытия (popupopen). Кнопка заявки (data-zpick) —
    // выбор сущности СРАЗУ, без приближения; «Раскрыть точки» (data-zspread) —
    // паутинка кружков-выборов на ЛЮБОМ зуме; «Приблизить» (data-zzoom) —
    // прежний сценарий разделения зумом. Повторное открытие того же попапа
    // не удваивает слушатели — кнопка помечается data-wired
    map.on('popupopen', (e: L.PopupEvent) => {
      // попап открыт на маркере с _zid — ПЕРЕЖИВЁТ перестройку слоя (ниже
      // renderLayer переоткрывает его на новом маркере того же id; для
      // кластеров — по координатам: их id меняется вместе с составом ячейки)
      const src = (e.popup as unknown as { _source?: L.Marker & { _zid?: string } })._source
      openPopupZidRef.current = src?._zid ?? null
      const anchor = e.popup.getLatLng()
      openPopupPosRef.current = anchor ? { lat: anchor.lat, lng: anchor.lng } : null
      const root = e.popup.getElement()
      if (!root) return
      root.querySelectorAll<HTMLElement>('button[data-zpick]').forEach((btn) => {
        if (btn.dataset.wired === '1') return
        btn.dataset.wired = '1'
        btn.addEventListener('click', (ev) => {
          L.DomEvent.stopPropagation(ev)
          map.closePopup()
          const id = btn.getAttribute('data-zid') ?? ''
          const payload = btn.getAttribute('data-zpayload') ?? undefined
          if (id) onMarkerClickRef.current?.(id, payload)
        })
      })
      root.querySelectorAll<HTMLElement>('button[data-zspread]').forEach((btn) => {
        if (btn.dataset.wired === '1') return
        btn.dataset.wired = '1'
        btn.addEventListener('click', (ev) => {
          L.DomEvent.stopPropagation(ev)
          map.closePopup()
          const target = clustersRef.current.get(btn.getAttribute('data-zspread') ?? '')
          if (target) openSpiderRef.current?.(target)
        })
      })
      root.querySelectorAll<HTMLElement>('button[data-zzoom]').forEach((btn) => {
        if (btn.dataset.wired === '1') return
        btn.dataset.wired = '1'
        btn.addEventListener('click', (ev) => {
          L.DomEvent.stopPropagation(ev)
          const target = clustersRef.current.get(btn.getAttribute('data-zzoom') ?? '')
          if (target) map.flyTo([target.lat, target.lng], Math.min(CLUSTER_MAX_ZOOM + 1, map.getZoom() + 2), { duration: 0.45 })
        })
      })
      // ПОИСК ПО ЗАЯВКАМ В ПОПАПЕ (крупное объединение — 50+ точек): строка
      // фильтрует список по подстроке (номер/город/груз — data-ztext), счётчик
      // показывает «N из M», Enter открывает первый найденный заказ
      const searchEl = root.querySelector<HTMLInputElement>('input[data-zsearch]')
      if (searchEl && searchEl.dataset.wired !== '1') {
        searchEl.dataset.wired = '1'
        const applyFilter = () => {
          const q = searchEl.value.trim().toLowerCase()
          let visible = 0
          const rows = root.querySelectorAll<HTMLElement>('[data-ztext]')
          rows.forEach((row) => {
            const hit = !q || (row.getAttribute('data-ztext') ?? '').includes(q)
            row.style.display = hit ? '' : 'none'
            if (hit) visible++
          })
          const counter = root.querySelector<HTMLElement>('[data-zcount]')
          if (counter) counter.textContent = q ? `${visible} из ${rows.length} — показано` : ''
        }
        searchEl.addEventListener('input', applyFilter)
        searchEl.addEventListener('keydown', (ev) => {
          L.DomEvent.stopPropagation(ev)
          if (ev.key === 'Enter') {
            const first = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-zpick]'))
              .find((b) => b.style.display !== 'none')
            first?.click()
          }
        })
        // фокус в строку сразу: открыл попап — пиши запрос без лишнего клика
        window.setTimeout(() => searchEl.focus(), 30)
      }
    })
    // попап закрыт (крестик/клик кнопки/перестройка) — идёт из реестра «живых»;
    // прокрутку списка запоминаем ДО удаления элемента: переоткрытие после
    // перестройки слоя вернёт пользователя туда, где он листал
    map.on('popupclose', (e: L.PopupEvent) => {
      try {
        const src2 = (e.popup as unknown as { _source?: L.Marker & { _zid?: string } })._source
        const scroller = e.popup.getElement()?.querySelector('div[style*="overflow"]') as HTMLElement | null
        if (src2?._zid && scroller) openPopupScrollRef.current = { zid: src2._zid, top: scroller.scrollTop }
      } catch { /* попап уже снят — прокрутки нет */ }
      openPopupZidRef.current = null
      openPopupPosRef.current = null
    })
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      layerRef.current = null
      flowLayerRef.current = null
      trackLayerRef.current = null
      driverLayerRef.current = null
      spiderLayerRef.current = null
      areaLayerRef.current = null
    }
  }, [])

  // потоки и водители перестраиваются по своим подписям — эффект стоит ПОСЛЕ
  // инициализации карты (при монтировании слои уже существуют). Порядок эффектов
  // в React — сверху вниз: раньше инициализации эффект не видел бы слоёв
  useEffect(() => {
    renderFlowsDrivers()
  }, [flowsSignature, driversSignature, renderFlowsDrivers])

  // маркеры точек — перестраиваются при смене состава слоёв (signature);
  // движение и зум карты пересобирают слой по новому видимому экрану.
  // Смена состава (выбор/фильтр/данные) — паутинку выбора закрыть: её маркер
  // уже отработал или ушёл из набора
  useEffect(() => {
    closeSpider()
    renderLayer()
    const map = mapRef.current
    if (!map) return
    // вид подгоняется по маркерам только пока его ни разу не подгоняли
    // (fitOnce): переключение фильтров, календарь и выбор заявки не сбрасывают
    // панораму — карта не дёргается и не грузит тайлы заново
    if (!fitOnce || !fittedRef.current) {
      const bounds = L.latLngBounds([])
      for (const m of markersRef.current) bounds.extend([m.lat, m.lng])
      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.25), { maxZoom: 8 })
        fittedRef.current = true
      }
    }
  }, [signature])

  // НАВЕДЕНИЕ ВИДА по требованию родителя (focusView.ts растёт при каждом
  // наведении): центр — координата цели, зум не опускается ниже 6 (город
  // виден целиком); панорама пользователя при этом спокойно меняется.
  // Наведение — ОТЛОЖЕННЫЙ старт и БЕЗ анимации: сразу после монтажа карты
  // её вид подгоняется по маркерам (fitBounds, анимация ~250 мс) и контейнер
  // «дышит» (ResizeObserver → invalidateSize) — мгновенное наведение в этот
  // момент перебивалось и вид возвращался к подгонке; отложенный кадр ставит
  // вид ПОСЛЕ укладки монтажа
  useEffect(() => {
    if (!focusView) return
    const map = mapRef.current
    if (!map) return
    const t = window.setTimeout(() => {
      // ГОНКА С АНИМАЦИЕЙ ПОДГОНКИ: вид только что смонтированной карты
      // подгоняется по маркерам (fitBounds, ~250 мс), а контейнер «дышит»
      // (ResizeObserver → invalidateSize) — наведение в этот момент
      // перетиралось продолжающейся анимацией, и карта возвращалась к
      // подгонке. Останавливаем всё, что движется, и ставим вид цели
      // БЕЗ анимации — мгновенно и окончательно
      map.stop()
      map.setView([focusView.lat, focusView.lng], Math.max(map.getZoom(), 6), { animate: false })
      // ГОНКА С ПОЗДНЕЙ ПОДГОНКОЙ: маркеры слоя могут догрузиться ПОСЛЕ
      // наведения (ATI-сделки, грузы площадок) — тогда подпись слоя меняется
      // позже и fitBounds по «ещё не подгонявшемуся» виду уводит карту с
      // цели на всю страну. Явное наведение — уже подгонка: авто-подгонку
      // закрываем, цель остаётся в кадре
      fittedRef.current = true
    }, 350)
    return () => window.clearTimeout(t)
  }, [focusView])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // при панораме/зуме паутинка выбора пересчитывается по новой геометрии
    // (кружки держат пиксельные расстояния от точки-города); СЛОЙ ТОЧЕК при
    // панораме — только если вид ВЫШЕЛ за рамку прошлой отрисовки: авто-пан
    // открытого попапа сдвигает вид чуть-чуть, и прежняя перестройка
    // (clearLayers!) убивала попап — список сбрасывался, кнопки «не нажимались»
    // («рамка с заказами фризит»). Вид внутри рамки с запасом — маркеры УЖЕ
    // нарисованы, перестройка не нужна: попап и его прокрутка живут
    const rerender = () => {
      const covered = lastCoverRef.current
      if (
        map.getZoom() === covered.zoom &&
        covered.bounds?.pad(-0.01).contains(map.getBounds())
      ) {
        renderSpider()
        return
      }
      renderLayer(); renderSpider()
    }
    map.on('moveend', rerender)
    map.on('zoomend', rerender)
    return () => {
      map.off('moveend', rerender)
      map.off('zoomend', rerender)
    }
  }, [renderLayer, renderSpider])

  // ——— МГНОВЕННОЕ ПРИБЛИЖЕНИЕ: прогрев кэша браузера соседними зумами ———
  // Директива пользователя: «карта уже полностью раскрыта и работает,
  // приближение мгновенное и не занимает времени на прогрузку». Тайлы
  // отдаются с Cache-Control: immutable на неделю — если они УЖЕ в кэше
  // браузера, следующий зум рисуется мгновенно, без серых квадратов.
  // После каждой остановки вида (moveend/zoomend, отложенно на 400 мс —
  // пусть сначала лягут тайлы самого вида) фоново подгружаются тайлы
  // СЛЕДУЮЩИХ зумов этой же области: z+1 — вся видимая рамка (основной
  // сценарий), z+2 — центральная половина (приближение к цели), z-1 —
  // вся рамка (отдаление). Прогрев — погонкой Image с decode:async:
  // низкий приоритет, интерфейс не тормозит; повторно один URL не качается.
  const prefetchRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const TILE_MAX = 18
    const PREFETCH_DELAY_MS = 400
    let timer = 0

    /** тайлы зума z для рамки (юг-запад, север-восток) */
    const urlsOf = (z: number, b: L.LatLngBounds): string[] => {
      const n = 2 ** z
      const size = 256
      const sw = map.project(b.getSouthWest(), z).divideBy(size).floor()
      const ne = map.project(b.getNorthEast(), z).divideBy(size).floor()
      const out: string[] = []
      for (let x = sw.x; x <= ne.x; x++) {
        for (let y = sw.y; y <= ne.y; y++) {
          if (x < 0 || x >= n || y < 0 || y >= n) continue
          out.push(`/api/map-tile/${z}/${x}/${y}.png`)
        }
      }
      return out
    }

    const prefetch = () => {
      const seen = prefetchRef.current
      const z = map.getZoom()
      const view = map.getBounds()
      const urls = [
        ...(z + 1 <= TILE_MAX ? urlsOf(z + 1, view.pad(0.08)) : []),
        ...(z + 2 <= TILE_MAX ? urlsOf(z + 2, view.pad(-0.32)) : []), // центральная половина
        ...(z - 1 >= 0 ? urlsOf(z - 1, view.pad(0.08)) : []),
      ]
      for (const src of urls) {
        if (seen.has(src)) continue
        seen.add(src)
        const img = new Image()
        img.decoding = 'async'
        img.src = src // кэш браузера (immutable) — следующий зум мгновенный
      }
    }

    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(prefetch, PREFETCH_DELAY_MS)
    }
    map.on('moveend', schedule)
    map.on('zoomend', schedule)
    return () => {
      window.clearTimeout(timer)
      map.off('moveend', schedule)
      map.off('zoomend', schedule)
    }
  }, [])

  // Esc — закрыть паутинку выбора (вместе с кликом по фону карты)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') closeSpiderRef.current?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // рамка выбранной области: круг или произвольный контур поверх карты
  useEffect(() => {
    const map = mapRef.current
    const areaLayer = areaLayerRef.current
    if (!map || !areaLayer) return
    areaLayer.clearLayers()
    if (!area) return
    if (area.kind === 'circle') {
      L.circle([area.center[0], area.center[1]], { radius: area.radiusM, ...AREA_STYLE }).addTo(areaLayer)
    } else if (area.points.length >= 3) {
      L.polygon(area.points.map(([lat, lng]) => [lat, lng]), AREA_STYLE).addTo(areaLayer)
    }
  }, [area])

  // рисование области: круг (клик — центр, клик — радиус) или произвольный
  // контур (клики — вершины, двойной клик или клик по первой вершине — замкнуть)
  useEffect(() => {
    const map = mapRef.current
    const el = containerRef.current
    if (!map || !el || !drawMode) return

    el.style.cursor = 'crosshair'
    let center: L.LatLng | null = null
    let previewCircle: L.Circle | null = null
    const verts: L.LatLng[] = []
    let previewLine: L.Polyline | null = null
    const vertexDots: L.CircleMarker[] = []

    const stop = () => {
      el.style.cursor = ''
      map.off('click', onClick)
      map.off('mousemove', onMouseMove)
      map.off('dblclick', onDblClick)
      previewCircle?.remove()
      previewLine?.remove()
      vertexDots.forEach((d) => d.remove())
    }

    const finish = (a: MapArea) => {
      stop()
      onAreaChangeRef.current?.(a)
    }

    const onClick = (e: L.LeafletMouseEvent) => {
      if (drawMode === 'circle') {
        if (!center) {
          center = e.latlng
          previewCircle = L.circle(center, { radius: AREA_MIN_RADIUS_M, ...AREA_STYLE }).addTo(map)
        } else {
          const radiusM = Math.max(center.distanceTo(e.latlng), AREA_MIN_RADIUS_M)
          finish({ kind: 'circle', center: [center.lat, center.lng], radiusM })
        }
        return
      }
      // полигон: клик рядом с первой вершиной замыкает контур
      if (verts.length >= 3) {
        const metersPerPixel =
          (156543.03392 * Math.cos((e.latlng.lat * Math.PI) / 180)) / 2 ** map.getZoom()
        if (e.latlng.distanceTo(verts[0]) < 15 * metersPerPixel) {
          finish({ kind: 'polygon', points: verts.map((v) => [v.lat, v.lng] as [number, number]) })
          return
        }
      }
      verts.push(e.latlng)
      vertexDots.push(
        L.circleMarker(e.latlng, { radius: 4, color: '#0f172a', fillColor: '#fff', fillOpacity: 1 }).addTo(map),
      )
      const path: [number, number][] = verts.map((v) => [v.lat, v.lng])
      if (previewLine) previewLine.setLatLngs(path)
      else previewLine = L.polyline(path, AREA_STYLE).addTo(map)
    }

    const onMouseMove = (e: L.LeafletMouseEvent) => {
      if (drawMode === 'circle' && center && previewCircle) {
        previewCircle.setRadius(Math.max(center.distanceTo(e.latlng), AREA_MIN_RADIUS_M))
      } else if (drawMode === 'polygon' && verts.length > 0 && previewLine) {
        const path: [number, number][] = [...verts.map((v) => [v.lat, v.lng] as [number, number]), [e.latlng.lat, e.latlng.lng] as [number, number]]
        previewLine.setLatLngs(path)
      }
    }

    const onDblClick = () => {
      if (drawMode !== 'polygon') return
      // двойной клик добавляет лишнюю вершину в точке второго щелчка — убираем её
      if (verts.length >= 2) {
        const last = verts[verts.length - 1]
        const prev = verts[verts.length - 2]
        if (last.equals(prev)) verts.pop()
      }
      if (verts.length >= 3) {
        finish({ kind: 'polygon', points: verts.map((v) => [v.lat, v.lng] as [number, number]) })
      }
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        stop()
        onAreaChangeRef.current?.(null)
      }
    }
    window.addEventListener('keydown', onKey)

    map.on('click', onClick)
    map.on('mousemove', onMouseMove)
    map.on('dblclick', onDblClick)
    map.doubleClickZoom?.disable()

    return () => {
      window.removeEventListener('keydown', onKey)
      map.doubleClickZoom?.enable()
      stop()
    }
  }, [drawMode])

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      role="application"
      aria-label="Карта зон заказов"
      style={{ '--zone-pin-dim': String(dim) } as CSSProperties}
    />
  )
}
