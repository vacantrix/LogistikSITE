'use client'

/**
 * Рабочее пространство собственного транспорта — РАЗДЕЛЬНЫЕ разделы
 * (директива пользователя: «не смешивать собственный транспорт и перевозки»):
 *
 *  — «СОБСТВЕННЫЙ ТРАНСПОРТ» (own-requests): карта и карточки заказов АЭМЗ —
 *    в основном от завода до клиента; заказы ДЛЯ завода заводим в этом же
 *    блоке (мастер «Добавить заявку», кнопки в «АЭМЗ потоке»). Подвкладки:
 *    «Карта» | «Список» (единый реестр источников с очередью «к плану»,
 *    карточки заказов) | «Мониторинг» (машины сейчас).
 *  — «ОБРАТНЫЕ РЕЙСЫ» (own-backhaul): карта с фиолетовыми точками биржи
 *    (грузы-обратки вокруг выгрузок + парк) и карточная версия — карточки
 *    заказов сеткой 2×2. Лента «Водителям нужна обратка», поиск грузов в
 *    радиусе +100 км, «Обраткой к рейсу» — суть бывшего «Планирования парка».
 *  — «ATI.SU» (own-atisu): карта биржи (фиолетовые точки заявок и грузов
 *    площадок) с переключением на карточки заказов, в которых информация —
 *    пайплайн согласования, встречное предложение, журнал дозвонов.
 *  — «ИСПОЛНЕНИЕ РЕЙСОВ» (own-planning): лента рейсов парка по датам.
 *  — «РЕЕСТР РЕЙСОВ И ЗАКАЗОВ» (own-registry): единый список.
 *
 * Данные для всех разделов — один источник /kontur/api/state. Справочники
 * парка живут в единых «Справочниках» платформы (контур «Собственный парк»),
 * «Память контактов» — контур контактов там же.
 *
 * Видимость и действия ограничены правами section:* и own:*: панели не
 * показывают чужие разделы, а API диспетчерской дублирует проверку на сервере.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Camera, CameraOff, Inbox, RotateCcw, Search, UserX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useCan } from '@/components/platform/perms'
import { IoButtons } from '@/components/platform/io-buttons'
import { AttentionChip, SectionHeader, type TabKey, type TabProps } from '@/components/platform/common'
import type { StateResponse, Trip } from '@/lib/kontur/client-types'
import { authFetch } from '@/lib/kontur/session-token'
import { DistributionPanel } from '@/components/kontur/proto/DistributionPanel'
import { MonitoringPanel } from '@/components/kontur/proto/MonitoringPanel'
import { TripExecutionPanel } from '@/components/kontur/proto/TripExecutionPanel'
import { RegistryPanel } from '@/components/kontur/proto/RegistryPanel'
import { AtiSuPanel } from '@/components/kontur/proto/AtiSuPanel'
import { BackhaulPanel } from '@/components/kontur/proto/BackhaulPanel'
import { OrdersMapMode } from '@/components/kontur/proto/OrdersMapMode'

/**
 * Сквозной журнал действий платформы и собственного транспорта — единый
 * «Журнал платформы» в «Функциях» (журнал всей платформы с пометкой источника).
 * Отдельный раздел аудита не нужен и убран.
 */

const TITLES: Partial<Record<TabKey, string>> = {
  'own-requests': 'Собственный транспорт',
  'own-backhaul': 'Обратные рейсы',
  'own-atisu': 'ATI.SU',
  'own-planning': 'Исполнение рейсов',
  'own-registry': 'Реестр рейсов и заказов',
}

// Описания разделов — под значком «i» заголовка (постоянных надписей в интерфейсе нет)
const TITLES_DESC: Partial<Record<TabKey, string>> = {
  'own-requests': 'Карта и карточки заказов собственного транспорта: в основном от завода АЭМЗ до клиента; заказы для завода заводим в этом же блоке (мастер «Добавить заявку», кнопки в «АЭМЗ потоке», загрузка файлом по шаблону). Подвкладка «Список» — единый реестр источников (заказы, рейсы, заявки ATI.SU — у каждой строки метка) с очередью «к плану» и карточками заказов. Подвкладка «Мониторинг» — машины сейчас: карта парка, трек за период, простои и устройства. Горизонты планирования (просрочка/сегодня/завтра/будущее) и типы машин — фильтры карты.',
  'own-backhaul': 'Обратные рейсы под водителей: после выгрузки основного груза состав остаётся без обратного плеча — здесь логист ищет ему груз с биржи. Карта — фиолетовые точки грузов ATI.SU вокруг точек выгрузки и парк; карточная версия — карточки заказов сеткой 2×2 (лента «Водителям нужна обратка», план плеч по дням). «Найти обратку» — грузы в радиусе +100 км от выгрузки, найденный груз сразу закрепляется «Обраткой к рейсу».',
  'own-atisu': 'Работа с биржей ATI.SU: карта заявок и грузов площадок (фиолетовые точки; взятые — изумрудные) с переключением на карточки заказов, в которых вся информация — пайплайн согласования (взята → не дозвонились → связались → договорились → документы → состав), встречное предложение по API, журнал дозвонов и договорённостей, последние заявки фирмы.',
  'own-planning': 'Лента исполнения рейсов собственного транспорта по датам погрузки — как «Статусы заказов», но для рейсов парка: у каждой карточки ромбовая схема исполнения (Подбор экипажа → Экипаж назначен → Задание принято → В пути → Выгружен → Поиск обратной загрузки → Обратная загрузка выполнена → Закрыт — единые коды 30–82 → 95), плечи с лестницей статусов, документы, груз и связанный заказ. Плитки-счётчики и фильтры по стадиям, быстрый поиск, живое обновление.',
  'own-registry': 'Единый список: заказы без рейса сверху, ниже — рейсы со своими заказами (чипы с номерами). Клик по строке рейса открывает карточку, по заказу — рабочий раздел «Собственный транспорт». Рабочие действия — в «Собственном транспорте» и «Исполнении рейсов».',
}

/** подвкладка «Собственного транспорта» */
type OwnSub = 'map' | 'list' | 'monitor'
/** вид раздела «Обратные рейсы»: карта или карточки */
type BackhaulView = 'map' | 'cards'
/** вид раздела «ATI.SU»: карта или карточки */
type AtiView = 'map' | 'cards'

/** Переключатель подвкладок раздела: компактные «пилюли» */
function SubPills({ value, onChange, items, ariaLabel }: {
  value: string
  onChange: (v: string) => void
  items: { key: string; label: string; title: string }[]
  ariaLabel: string
}) {
  return (
    <div
      className="flex w-fit flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
      role="tablist"
      aria-label={ariaLabel}
    >
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={value === it.key}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${value === it.key ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
          onClick={() => onChange(it.key)}
          title={it.title}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

export function KonturWorkspace({ tab, onNavigate, liveTick, navFilters, tabProps }: {
  tab: TabKey
  onNavigate: (t: TabKey) => void
  liveTick: number
  /** цель навигации от нейросети: filters.q — поиск заявок 1С; view — вид раздела */
  navFilters?: { tab: TabKey; filters: Record<string, string>; ts: number } | null
  /** общие пропсы вкладок платформы: навигация с фильтрами */
  tabProps: TabProps
}) {
  const can = useCan()
  const { toast } = useToast()
  const [state, setState] = useState<StateResponse | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // живой «сейчас» для движка планирования (освобождения составов, просрочка)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  const [query, setQuery] = useState('')
  const [focusTrip, setFocusTrip] = useState<{ id: string; ts: number } | null>(null)
  const [focusDevice, setFocusDevice] = useState<{ id: string; ts: number } | null>(null)
  // ——— цель «на мониторинг» из ленты «Исполнения рейсов»: водитель рейса —
  // подвкладка «Мониторинг» + выбор и наведение карты на его машину ———
  const [focusDriver, setFocusDriver] = useState<{ id: string; ts: number } | null>(null)
  // цель подсветки в реестре заказов — все строки, что требуют внимания
  const [focusOrders, setFocusOrders] = useState<{ ids: string[]; ts: number } | null>(null)
  // ——— цель «на карте» из вида «Список» (кнопка «на карте» в строке) ———
  const [focusSu, setFocusSu] = useState<{ kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null>(null)
  // ——— СИНХРОНИЗАЦИЯ КАРТА ↔ СПИСОК: сущность, выбранная на карте «Собственного
  // транспорта», запоминается здесь — переживает переключение подвкладок;
  // вид «Список» подсвечивает ту же сущность строкой ———
  const [mapSu, setMapSu] = useState<{ kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null>(null)
  const handleMapSuSelect = useCallback((sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null) => {
    if (!sel) return
    setMapSu((prev) => (prev && prev.kind === sel.kind && prev.id === sel.id ? prev : { ...sel, ts: Date.now() }))
  }, [])
  const [error, setError] = useState('')

  // ——— подвкладки «Собственного транспорта»: Карта | Список | Мониторинг.
  // Изначально — «Карта»; прежняя ссылка (?tab=own-monitor) оставила подсказку
  // в localStorage — сразу открываем «Мониторинг» ———
  const [ownSub, setOwnSub] = useState<OwnSub>(() => {
    try {
      const v = localStorage.getItem('aemz.own.sub')
      if (v === 'list' || v === 'monitor') { localStorage.removeItem('aemz.own.sub'); return v }
    } catch { /* приватный режим */ }
    return 'map'
  })
  // ——— вид «Обратных рейсов»: Карта (фиолетовые точки) | Карточки (2×2) ———
  const [backhaulView, setBackhaulView] = useState<BackhaulView>('map')
  // ——— вид «ATI.SU»: Карта | Карточки ———
  const [atiView, setAtiView] = useState<AtiView>('map')

  // переход от нейросети с фильтрами (ai-links → filters): own-requests — поиск q
  // в рабочем реестре (общий state), own-registry — поиск передаётся панели реестра
  useEffect(() => {
    if (!navFilters || navFilters.tab !== 'own-requests') return
    const nextQ = navFilters.filters.q?.trim()
    if (nextQ && nextQ !== query) setQuery(nextQ)
  }, [navFilters])
  const registryQuery =
    navFilters && navFilters.tab === 'own-registry' ? { q: navFilters.filters.q?.trim() ?? '', ts: navFilters.ts } : null

  // гиперссылки с view= (мастер «Добавить заявку», нейросеть, прежние ссылки)
  // открывают нужный раздел и вид: view=atisu → раздел «ATI.SU» (карточки),
  // view=backhaul → «Обратные рейсы» (карточки), view=list/monitor/map —
  // подвкладка «Собственного транспорта»
  useEffect(() => {
    if (!navFilters) return
    const v = navFilters.filters.view
    if (!v) return
    if (navFilters.tab === 'own-requests') {
      if (v === 'atisu') { onNavigate('own-atisu'); return }
      if (v === 'backhaul') { onNavigate('own-backhaul'); return }
      if (v === 'list') setOwnSub('list')
      else if (v === 'monitor') setOwnSub('monitor')
      else if (v === 'map') setOwnSub('map')
    }
  }, [navFilters, onNavigate])

  // страховка: прежние прямые заходы own-schedule / own-monitor сюда больше
  // не приходят (перенаправлены в page.tsx), но если пришли — открываем
  // «Обратные рейсы» / подвкладку «Мониторинг»
  useEffect(() => {
    if (tab === 'own-schedule') onNavigate('own-backhaul')
    else if (tab === 'own-monitor') { setOwnSub('monitor'); onNavigate('own-requests') }
    else if (tab === 'own-contacts') {
      try { localStorage.setItem('aemz.directory.contour', 'contacts') } catch { /* приватный режим */ }
      tabProps.onNavigate('directory')
    }
  }, [tab, onNavigate, tabProps])

  const refresh = useCallback(async () => {
    try {
      const res = await authFetch('/api/state')
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      }
      setState(await res.json())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Данные диспетчерской недоступны')
    }
  }, [])

  // живое окно раздела: события шины WS, общий «пульс» платформы и смена ключа
  // перечитывают /api/state; интервальная страховка — каждые 30 секунд
  useEffect(() => { void refresh() }, [refresh, reloadKey, liveTick])
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, 30_000)
    return () => window.clearInterval(t)
  }, [refresh])

  const onChanged = useCallback(() => setReloadKey((k) => k + 1), [])

  function openTripAnywhere(tripId: string) {
    onNavigate('own-requests')
    // карточка рейса (drill-down TripView) открывается внутри реестра —
    // подвкладка «Список»; без этого клик из «Обратных рейсов»/«ATI.SU»/
    // «Мониторинга» ставил цель, но реестр не монтировался — «гиперссылка
    // не работает»
    setOwnSub('list')
    setFocusTrip({ id: tripId, ts: Date.now() })
  }
  /** «Карточка рейса — исполнение» из карточки заявки НА КАРТЕ: вид — «Список»
   *  (там живёт drill-down карточки рейса) + цель фокуса рейса */
  function openTripFromMap(tripId: string) {
    setOwnSub('list')
    openTripAnywhere(tripId)
  }
  /** «на карте» из вида «Список»: подвкладка — «Карта», сущность — целиком
   *  на карту: откроется карточка, поставится закладка-дуга и вид наведётся
   *  на город сущности (focusSu → OrdersMapMode) */
  function openSuOnMap(e: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string }) {
    setOwnSub('map')
    setFocusSu({ kind: e.kind, id: e.id, ts: Date.now() })
  }
  /** «На мониторинг» из ленты «Исполнения рейсов»: подвкладка «Мониторинг»
   *  раздела + наведение карты на машину водителя этого рейса */
  function openMonitorSub(driverId: string) {
    onNavigate('own-requests')
    setOwnSub('monitor')
    setFocusDriver({ id: driverId, ts: Date.now() })
  }
  // ——— чипы «Требуют внимания»: подсвечивают ВСЕ проблемные строки ———
  function openOrderRows(orderIds: string[]) {
    onNavigate('own-requests')
    // вспышка строк и прокрутка живут в РЕЕСТРЕ — подвкладка «Список».
    // Без этого клик по чипу из вида «Карта» ставил цель focusOrders,
    // но таблица не монтировалась — подсветке не на чем сработать
    setOwnSub('list')
    setQuery('')
    setFocusOrders({ ids: orderIds, ts: Date.now() })
  }
  function openOrderRow(orderId: string) {
    openOrderRows([orderId])
  }
  /** проблемные рейсы: их заказы подсвечиваются строками в реестре (все сразу);
  *  рейсов без связанного заказа нет (например, обратное плечо ATI.SU) —
  *  карточка первого такого рейса */
  function openTripsProblem(trips: Trip[]) {
    if (trips.length === 0) { onNavigate('own-requests'); return }
    const orderIds = [...new Set(trips.flatMap((t) => t.legs.filter((l) => l.orderId).map((l) => l.orderId!)))]
    if (orderIds.length > 0) openOrderRows(orderIds)
    else openTripAnywhere(trips[0].id)
  }
  // Гиперссылка на заказ (№ в едином реестре, «К заказу» и плечо в ленте
  // «Исполнения рейсов»): подсветка строки в «Списке» «Собственного
  // транспорта» (подсветка + прокрутка, гаснет сама). Номер не разрешился
  // в заказ (внешний номер 1С или данные ещё не загружены) — прежний путь:
  // раздел с поиском по номеру.
  function findOrder(number: string) {
    const o = state?.orders.find((row) => row.number === number)
    if (o) {
      openOrderRow(o.id)
      return
    }
    // фолбэк-поиск: строка поиска реестра видна только в виде «Список» —
    // переводим подвкладку, иначе запрос фильтровал бы карту без строки
    setQuery(number)
    setOwnSub('list')
    onNavigate('own-requests')
  }

  // «Новый» и «К исполнению» объединены: вся незапланированная работа — «новые заказы»
  const newOrders = state?.orders.filter((o) => o.status === 'new' || o.status === 'ready_to_plan') ?? []
  const ackPending = state?.trips.filter((t) => t.ackStatus === 'pending' && t.status === 'active') ?? []
  const docsPending = state?.trips.filter((t) => t.legs.some((l) => l.docsPending)) ?? []
  const docsLost = state?.trips.filter((t) => t.legs.some((l) => l.docsLost)) ?? []
  const attentionTotal = newOrders.length + ackPending.length + docsPending.length + docsLost.length
  const showRequestAttention = can('section:ownRequests')

  const title = TITLES[tab] ?? 'Собственный транспорт'

  // ——— пилюли подвкладок каждого раздела ———
  const ownSubItems: { key: OwnSub; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Карта заказов АЭМЗ: точки погрузки/выгрузки с горизонтами планирования и типами машин, статусы — слоями' },
    { key: 'list', label: 'Список', title: 'Единый реестр источников: заказы (карточки), рейсы в работе, заявки и грузы ATI.SU — у каждой строки метка источника; очередь «к плану» — заказы без рейса и заявки без состава' },
    { key: 'monitor', label: 'Мониторинг', title: 'Где машины сейчас: онлайн-статусы и карта парка, трек за любой период с отклонениями от плановой линии, контрольные точки, долгие простои, устройства водителей' },
  ]
  const backhaulItems: { key: BackhaulView; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Карта обратных рейсов: фиолетовые точки грузов ATI.SU вокруг выгрузок + парк; поиск грузов в радиусе +100 км от точки выгрузки' },
    { key: 'cards', label: 'Карточки', title: 'Карточная версия — карточки заказов сеткой 2×2: лента «Водителям нужна обратка» и план плеч по дням' },
  ]
  const atiItems: { key: AtiView; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Карта биржи ATI.SU: заявки и грузы площадок — фиолетовые точки (взятые — изумрудные), быстрый поиск по номеру ATI, городу, фирме' },
    { key: 'cards', label: 'Карточки', title: 'Карточки заказов биржи с полной информацией: пайплайн согласования, встречное предложение, журнал дозвонов, «Ранее с фирмой»' },
  ]

  return (
    // ключ перезапускает мягкое появление при смене раздела — в отличие
    // от корня платформы (page.tsx, key «own») здесь это НЕ перемонтирует сам
    // workspace: цели подсветки (focusOrder и др.) переживают переход
    <div key={tab} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out">
      {/* шапка — общий SectionHeader платформы: надзаголовок контура тем же
          словарём, что и привлечённый транспорт (синий) и ИИ (янтарный) */}
      <SectionHeader eyebrow="Собственный транспорт" tone="emerald" title={title} desc={TITLES_DESC[tab]}>
        <div className="flex flex-wrap items-center gap-2">
          {/* «Собственный транспорт»: шаблон + загрузка файла и выгрузка раздела
              (Task: загрузка/выгрузка). Загрузка — по праву обработки заказов */}
          {tab === 'own-requests' && (
            <IoButtons dataset="own-orders" importable={can('own:process')} onDone={() => void refresh()} />
          )}
        </div>
      </SectionHeader>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Лента «Требует внимания» — только в «Собственном транспорте», только
          верхняя строка чипов-счётчиков: клик подсвечивает все целевые заказы */}
      {state && tab === 'own-requests' && showRequestAttention && attentionTotal > 0 && (
        <div
          className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5"
          role="status"
          aria-label="Требует внимания"
        >
          <span className="mr-1 text-xs font-medium text-amber-700">Требует внимания:</span>
          {newOrders.length > 0 && (
            <AttentionChip
              dot="bg-sky-500" icon={Inbox} shape="square" label="новые заказы" count={newOrders.length}
              title="Подсветить ВСЕ новые заказы — каждая строка вспыхнет в реестре"
              onClick={() => openOrderRows(newOrders.map((o) => o.id))}
            />
          )}
          {ackPending.length > 0 && (
            <AttentionChip
              dot="bg-amber-500" icon={UserX} shape="circle" label="не подтверждено" count={ackPending.length}
              title="Подсветить заказы всех рейсов без подтверждения водителя"
              onClick={() => openTripsProblem(ackPending)}
            />
          )}
          {docsPending.length > 0 && (
            <AttentionChip
              dot="bg-orange-500" icon={Camera} shape="square" label="фото ожидается" count={docsPending.length}
              title="Подсветить заказы всех рейсов с недоставленными фото ТТН"
              onClick={() => openTripsProblem(docsPending)}
            />
          )}
          {docsLost.length > 0 && (
            <AttentionChip
              dot="bg-red-500" icon={CameraOff} shape="circle" label="фото утрачено" count={docsLost.length}
              title="Подсветить заказы всех рейсов с утраченным фото"
              onClick={() => openTripsProblem(docsLost)}
            />
          )}
        </div>
      )}

      {/* Строка поиска реестра — ТОЛЬКО вид «Список» «Собственного
          транспорта»: у карты свои фильтры (календари слоёв и панель
          «Фильтры» в тулбаре карты) */}
      {tab === 'own-requests' && ownSub === 'list' && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <label className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск водителя, ТС, маршрута…"
                className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
            </label>
            {can('admin:db') && (
              <Button variant="outline" size="sm" className="h-9" onClick={async () => {
                try {
                  const res = await authFetch('/api/demo/reset', { method: 'POST' })
                  if (!res.ok) throw new Error(`HTTP ${res.status}`)
                  toast({ title: 'Демо-данные пересозданы' })
                  onChanged()
                } catch (e) {
                  toast({ title: 'Не удалось пересоздать демо-данные', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
                }
              }}>
                <RotateCcw className="mr-1 h-3.5 w-3.5" />Пересоздать демо-данные
              </Button>
            )}
          </div>
        </div>
      )}

      {!state ? (
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-10 text-slate-500">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" aria-hidden />
          Загрузка данных собственного транспорта…
        </div>
      ) : (
        <>
          {/* ——— «СОБСТВЕННЫЙ ТРАНСПОРТ»: Карта | Список | Мониторинг ——— */}
          {tab === 'own-requests' && (
            <>
              <SubPills value={ownSub} onChange={(v) => setOwnSub(v as OwnSub)} items={ownSubItems} ariaLabel="Подвкладки раздела «Собственный транспорт»" />
              {ownSub === 'map' || ownSub === 'list' ? (
                <DistributionPanel
                  state={state}
                  onChanged={onChanged}
                  query={query}
                  liveTick={liveTick}
                  view={ownSub}
                  focusTrip={focusTrip}
                  onFocusTripConsumed={() => setFocusTrip(null)}
                  focusOrders={focusOrders}
                  onFocusOrdersConsumed={() => setFocusOrders(null)}
                  focusSu={focusSu}
                  onFocusSuConsumed={() => setFocusSu(null)}
                  onOpenOnMap={openSuOnMap}
                  onOpenTrip={openTripFromMap}
                  mapSel={mapSu}
                  onSuSelect={handleMapSuSelect}
                />
              ) : (
                <MonitoringPanel
                  state={state}
                  onChanged={onChanged}
                  focusDevice={focusDevice}
                  onFocusDeviceConsumed={() => setFocusDevice(null)}
                  focusDriver={focusDriver}
                  onFocusDriverConsumed={() => setFocusDriver(null)}
                  onOpenTrip={openTripAnywhere}
                  onOpenRequests={() => { setOwnSub('list'); onNavigate('own-requests') }}
                />
              )}
            </>
          )}

          {/* ——— «ОБРАТНЫЕ РЕЙСЫ»: Карта (фиолетовые точки) | Карточки (2×2) ——— */}
          {tab === 'own-backhaul' && (
            <>
              <SubPills value={backhaulView} onChange={(v) => setBackhaulView(v as BackhaulView)} items={backhaulItems} ariaLabel="Виды раздела «Обратные рейсы»" />
              {backhaulView === 'map' ? (
                <OrdersMapMode
                  state={state}
                  orders={state.orders}
                  liveTick={liveTick}
                  onChanged={onChanged}
                  onOpenTrip={openTripAnywhere}
                  initialLayers={{ aemz: false, atisu: true, fleet: true }}
                />
              ) : (
                <BackhaulPanel
                  state={state}
                  onChanged={onChanged}
                  nowTick={nowTick}
                  onOpenTrip={openTripAnywhere}
                  cardGrid
                />
              )}
            </>
          )}

          {/* ——— «ATI.SU»: Карта | Карточки ——— */}
          {tab === 'own-atisu' && (
            <>
              <SubPills value={atiView} onChange={(v) => setAtiView(v as AtiView)} items={atiItems} ariaLabel="Виды раздела «ATI.SU»" />
              {atiView === 'map' ? (
                <OrdersMapMode
                  state={state}
                  orders={state.orders}
                  liveTick={liveTick}
                  onChanged={onChanged}
                  onOpenTrip={openTripAnywhere}
                  initialLayers={{ aemz: false, atisu: true, fleet: false }}
                />
              ) : (
                <AtiSuPanel
                  state={state}
                  onChanged={onChanged}
                  onOpenTrip={openTripAnywhere}
                  onOpenPlanning={() => tabProps.onNavigate('own-planning')}
                  onOpenExternalBoards={() => setAtiView('map')}
                  liveTick={tabProps.liveTick}
                />
              )}
            </>
          )}

          {tab === 'own-planning' && (
            <TripExecutionPanel
              state={state}
              onOpenTrip={openTripAnywhere}
              onOpenMonitor={openMonitorSub}
              onFindOrder={findOrder}
            />
          )}
          {tab === 'own-registry' && (
            <RegistryPanel
              state={state}
              onChanged={onChanged}
              onOpenOrder={findOrder}
              initialQuery={registryQuery}
            />
          )}
        </>
      )}
    </div>
  )
}
