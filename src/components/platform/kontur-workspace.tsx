'use client'

/**
 * Рабочее пространство собственного транспорта внутри единой оболочки «АЭМЗ Поток».
 *
 * Разделы парка — нижний уровень навигации платформы: «Распределение и поиск
 * обратных рейсов» (главный экран — карта заказов АЭМЗ; подвкладки: «Список» —
 * единый реестр источников с очередью «к плану», «Обратки» — лента «Водителям
 * нужна обратка» и поиск грузов вокруг выгрузки (бывший раздел «Планирование
 * парка»), «ATI.SU» — пайплайн согласования (бывшая «Биржа»), «Мониторинг» —
 * машины сейчас), «Исполнение рейсов» (лента рейсов по датам со статусами
 * исполнения, как «Статусы заказов») и сводный «Реестр рейсов и заказов».
 * Данные по-прежнему отдаёт /kontur/api/state: один источник для всех панелей.
 * Справочники парка живут в единых «Справочниках» платформы (раздел «Собственный
 * парк»), исполнение — лента раздела «Исполнение рейсов».
 *
 * Мониторинг (карта машин сейчас, треки за период, контрольные точки,
 * простои и устройства) — ПОДВКЛАДКА раздела «Распределение и поиск
 * обратных рейсов»: рядом с картой заказов, списком и обратками — отдельного
 * пункта меню больше нет (прошлые ссылки ?tab=own-monitor открывают её).
 * «Память контактов» переехала в «Справочники» (контур «Память контактов»):
 * ?tab=own-contacts уводит туда.
 *
 * Лента «Требует внимания» (чипы со счётчиками) живёт только в разделе
 * «Распределение и поиск обратных рейсов»: клик подсвечивает ВСЕ проблемные заказы реестра
 * и с любого вида (карта, обратки, ATI.SU, мониторинг) сам переводит раздел в «Список» — вспышка строк видна.
 * Прежняя нижняя строка алертов-значков убрана — подробности по каждому рейсу
 * дают карточки рейсов, а чипы верхней строки никуда не ведут мимо цели.
 *
 * Видимость и действия ограничены правами section:* и own:*: панели не показывают
 * чужие разделы, а API диспетчерской дублирует проверку на сервере.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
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

/**
 * Сквозной журнал действий платформы и собственного транспорта — единый
 * «Журнал платформы» в «Функциях» (журнал всей платформы с пометкой источника).
 * Отдельный раздел аудита не нужен и убран.
 */

const TITLES: Partial<Record<TabKey, string>> = {
  'own-requests': 'Распределение и поиск обратных рейсов',
  'own-planning': 'Исполнение рейсов',
  'own-registry': 'Реестр рейсов и заказов',
}

// прежние прямые разделы (own-schedule «Планирование парка», own-contacts
// «Память контактов», own-atisu, own-monitor) открывают ЭТОТ раздел с нужной
// подвкладкой — шапка носит название раздела-хозяина подвкладок
const LEGACY_TO_OWN: Partial<Record<TabKey, 'own-requests'>> = {
  'own-schedule': 'own-requests',
  'own-contacts': 'own-requests',
  'own-atisu': 'own-requests',
  'own-monitor': 'own-requests',
}

// Описания разделов — под значком «i» заголовка (постоянных надписей в интерфейсе нет)
const TITLES_DESC: Partial<Record<TabKey, string>> = {
  'own-requests': 'Главный экран — «Карта»: заказы АЭМЗ из потока (с метками, добавленные вручную с ATI.SU — красные), заявки и грузы биржи, парк; горизонты планирования (просрочка/сегодня/завтра/будущее) и типы машин — фильтры карты, статусы «Заказы»/«Парк» — слоями. Подвкладка «Список» — единый реестр источников (заказы, рейсы, заявки ATI.SU — у каждой строки метка) с очередью «к плану». Подвкладка «Обратки» — суть планирования парка: лента «Водителям нужна обратка», поиск грузов вокруг точки выгрузки, «Обраткой к рейсу». Подвкладка «ATI.SU» — пайплайн согласования и встречные предложения по API биржи. Подвкладка «Мониторинг» — машины сейчас: карта парка, трек за период с отклонениями и контрольными точками, простои и устройства водителей. Память контактов — в «Справочниках» (контур «Память контактов»).',
  'own-planning': 'Лента исполнения рейсов собственного транспорта по датам погрузки — как «Статусы заказов», но для рейсов парка: у каждой карточки ромбовая схема исполнения (Подбор экипажа → Экипаж назначен → Задание принято → В пути → Выгружен → Поиск обратной загрузки → Обратная загрузка выполнена → Закрыт — единые коды 30–82 → 95), плечи с лестницей статусов, документы, груз и связанный заказ. Плитки-счётчики и фильтры по стадиям, быстрый поиск, живое обновление. Рабочие действия — в «Распределении и поиске обратных рейсов» и на подвкладке «Мониторинг».',
  'own-registry': 'Единый список: заказы без рейса сверху, ниже — рейсы со своими заказами (чипы с номерами). Клик по строке рейса открывает карточку, по заказу — рабочий раздел «Заказы». Рабочие действия — в «Заказах» и «Исполнении рейсов».',
}

/** подвкладка «Распределения и поиска обратных рейсов» */
type OwnSub = 'map' | 'list' | 'backhaul' | 'atisu' | 'monitor'

/** Переключатель подвкладок раздела «Распределение и поиск обратных рейсов»: ДВЕ ОТДЕЛЬНЫЕ
 * ГРУППЫ. Слева — работа с заказами: «Карта» | «Список» (реестр источников).
 * Справа, за визуальным разделителем — «Обратки» (лента «Водителям нужна
 * обратка» и поиск грузов вокруг выгрузки — бывшее «Планирование парка»),
 * «ATI.SU» (пайплайн согласования, бывшая «Биржа») и «Мониторинг»
 * (карта машин сейчас). Контакты переехали в «Справочники» */
function OwnTabPills({ ownSub, onOwnSub, items }: {
  ownSub: OwnSub
  onOwnSub: (s: OwnSub) => void
  items: { key: OwnSub; label: string; title: string }[]
}) {
  return (
    <div
      className="flex w-fit flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
      role="tablist"
      aria-label="Подвкладки раздела"
    >
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="tab"
          aria-selected={ownSub === it.key}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${ownSub === it.key ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
          onClick={() => onOwnSub(it.key)}
          title={it.title}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

function OwnSubTabs({ ownSub, onOwnSub }: { ownSub: OwnSub; onOwnSub: (s: OwnSub) => void }) {
  // группа 1 — РАБОТА С ЗАКАЗАМИ (карта и её зеркальный реестр: заказы АЭМЗ,
  // заявки и грузы биржи); группа 2 — обратки, биржа и мониторинг —
  // смежные, но ОТДЕЛЬНЫЕ группы за разделителем «|»
  const viewItems: { key: OwnSub; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Главный экран: заказы АЭМЗ из потока (с метками, добавленные вручную с ATI.SU — красные), заявки и грузы площадок ATI.SU точками, парк; горизонты планирования (просрочка/сегодня/завтра/будущее) и типы машин — фильтры карты, статусы «Заказы»/«Парк» — слоями' },
    { key: 'list', label: 'Список', title: 'Единый реестр источников: заказы, рейсы в работе, заявки и грузы ATI.SU — у каждой строки метка источника; очередь «к плану» — заказы без рейса и заявки без состава; кнопка «на карте» — показать сущность на карте' },
  ]
  const sideItems: { key: OwnSub; label: string; title: string }[] = [
    { key: 'backhaul', label: 'Обратки', title: 'Обратные рейсы под водителей (бывшее «Планирование парка»): лента «Водителям нужна обратка» — составы, освобождающиеся на выгрузке без обратного плеча; «Найти обратку» — грузы вокруг точки выгрузки, найденный груз сразу закрепляется «Обраткой к рейсу»; ниже — лента плеч по дням с типами машин и статусами' },
    { key: 'atisu', label: 'ATI.SU', title: 'Внутренние заявки ATI.SU — линейный пайплайн (взята → не дозвонились → связались → договорились → документы → состав): журнал дозвонов и договорённостей, встречное предложение по API биржи (своя цена грузовладельцу), последние заявки фирмы. Карты здесь нет — внешние грузы на «Карте» и в «Списке»' },
    { key: 'monitor', label: 'Мониторинг', title: 'Где машины сейчас: онлайн-статусы и карта парка, трек за любой период с отклонениями от плановой линии, контрольные точки, долгие простои, устройства водителей' },
  ]
  return (
    <div className="flex w-fit flex-wrap items-center gap-2.5">
      <OwnTabPills ownSub={ownSub} onOwnSub={onOwnSub} items={viewItems} />
      {/* визуальный разделитель двух групп: карта/список ↔ обратки/ATI.SU/мониторинг */}
      <span className="h-6 w-px shrink-0 bg-slate-300" aria-hidden />
      <OwnTabPills ownSub={ownSub} onOwnSub={onOwnSub} items={sideItems} />
    </div>
  )
}

export function KonturWorkspace({ tab, onNavigate, liveTick, navFilters, tabProps }: {
  tab: TabKey
  onNavigate: (t: TabKey) => void
  liveTick: number
  /** цель навигации от нейросети: filters.q — поиск заявок 1С; view — вид «Списком» раздела */
  navFilters?: { tab: TabKey; filters: Record<string, string>; ts: number } | null
  /** общие пропсы вкладок платформы: «Памяти контактов» внутри раздела и навигация с фильтрами */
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
  // цель подсветки в реестре заказов — НЕ ОДНА строка, а все, что требует
  // внимания: чипы «Требует внимания» и гиперссылки подсвечивают каждый
  // подходящий заказ (например, все новые), прокручивая к первому
  const [focusOrders, setFocusOrders] = useState<{ ids: string[]; ts: number } | null>(null)
  // ——— цель «на карте» из зеркала списка (директива «список отражает карту»):
  // кнопка «на карте» в строке сущности — переключить подвкладку на «Карту» и
  // передать сущность карте (карточка + закладка-дуга + наведение вида); ts —
  // страж повторных наведений при пульсе данных ———
  const [focusSu, setFocusSu] = useState<{ kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null>(null)
  // ——— СИНХРОНИЗАЦИЯ КАРТА ↔ СПИСОК (директива «синхронизируй их»): сущность,
  //  выбранная на карте (заказ АЭМЗ кликом по точке или верхняя карточка ATI),
  //  запоминается здесь — переживает переключение подвкладок: вид «Список»
  //  подсвечивает ту же сущность строкой (кольцо + прокрутка) ———
  const [mapSu, setMapSu] = useState<{ kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null>(null)
  const handleMapSuSelect = useCallback((sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null) => {
    // снятие выбора на карте не стирает подсветку списка; повторный выбор той
    // же сущности не дёргает состояние (пульс/перерендеры не влияют)
    if (!sel) return
    setMapSu((prev) => (prev && prev.kind === sel.kind && prev.id === sel.id ? prev : { ...sel, ts: Date.now() }))
  }, [])
  const [error, setError] = useState('')
  // ——— подвкладки «Распределения и поиска обратных рейсов»: карта / список /
  // обратки (бывшее «Планирование парка») / ATI.SU / мониторинг. Изначально —
  // «карта»; старая гиперссылка (?tab=own-schedule / own-atisu / own-monitor)
  // оставила подсказку в localStorage — сразу открываем нужную подвкладку
  // (?tab=own-contacts уводит в «Справочники» — контур «Память контактов»)
  const [ownSub, setOwnSub] = useState<'map' | 'list' | 'backhaul' | 'atisu' | 'monitor'>(() => {
    try {
      const v = localStorage.getItem('aemz.own.sub')
      if (v === 'list' || v === 'backhaul' || v === 'atisu' || v === 'monitor') { localStorage.removeItem('aemz.own.sub'); return v }
    } catch { /* приватный режим */ }
    return 'map'
  })
  // переход от нейросети с фильтрами (ai-links → filters): own-requests — поиск q
  // в рабочем реестре (общий state), own-registry — поиск передаётся панели реестра
  useEffect(() => {
    if (!navFilters || navFilters.tab !== 'own-requests') return
    const nextQ = navFilters.filters.q?.trim()
    if (nextQ && nextQ !== query) setQuery(nextQ)
  }, [navFilters])
  // гиперссылки с view=atisu/backhaul/monitor/list (мастер «Добавить заявку»,
  // нейросеть, прежние ссылки) открывают СООТВЕТСТВУЮЩУЮ подвкладку
  // внутри «Распределения и поиска обратных рейсов»
  useEffect(() => {
    if (!navFilters || navFilters.tab !== 'own-requests') return
    const v = navFilters.filters.view
    if (v === 'atisu') setOwnSub('atisu')
    else if (v === 'backhaul') setOwnSub('backhaul')
    else if (v === 'monitor') setOwnSub('monitor')
    else if (v === 'list') setOwnSub('list')
  }, [navFilters])
  // прежние прямые пункты меню own-schedule / own-atisu / own-monitor (избранное,
  // старые ссылки, URL с tab=) внутри workspace показывают соответствующую
  // подвкладку «Распределения и поиска обратных рейсов»; own-contacts («Память
  // контактов») переехала в «Справочники» — уводим туда (контур контактов)
  useEffect(() => {
    if (tab === 'own-schedule') setOwnSub('backhaul')
    else if (tab === 'own-atisu') setOwnSub('atisu')
    else if (tab === 'own-monitor') setOwnSub('monitor')
    else if (tab === 'own-contacts') {
      try { localStorage.setItem('aemz.directory.contour', 'contacts') } catch { /* приватный режим */ }
      tabProps.onNavigate('directory')
    }
  }, [tab, tabProps])
  const registryQuery =
    navFilters && navFilters.tab === 'own-registry' ? { q: navFilters.filters.q?.trim() ?? '', ts: navFilters.ts } : null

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
  // перечитывают /api/state; интервальная страховка — каждые 30 секунд,
  // кнопка «Обновить» не нужна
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
    // подвкладка «Список»; без этого клик из «Биржи»/«Мониторинга» ставил
    // цель, но реестр не монтировался — «гиперссылка не работает»
    setOwnSub('list')
    setFocusTrip({ id: tripId, ts: Date.now() })
  }
  /** «Карточка рейса — исполнение» из карточки заявки НА КАРТЕ: вид — «Список»
   *  (там живёт drill-down карточки рейса) + цель фокуса рейса */
  function openTripFromMap(tripId: string) {
    setOwnSub('list')
    openTripAnywhere(tripId)
  }
  /** «на карте» из зеркала списка: подвкладка — «Карта», сущность — целиком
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
    // Без этого клик по чипу из вида «Карта» (и с подвкладок «Биржа»/
    // «Мониторинг») ставил цель focusOrders, но таблица не монтировалась —
    // подсветке не на чем сработать, ссылка «не работала»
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
  // «Исполнения рейсов»): подсветка — не привилегия чипов «Требует внимания», любой
  // переход по ссылке ведёт прямо к строке в «Заказах» (подсветка + прокрутка,
  // гаснет сама). Номер не разрешился в заказ (внешний номер 1С или данные ещё
  // не загружены) — прежний путь: раздел «Заказы» с поиском по номеру.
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

  // прежние прямые заходы (own-monitor и др.) открывают подвкладку раздела
  // «Распределение и поиск обратных рейсов» — шапка носит его название
  const title = TITLES[LEGACY_TO_OWN[tab] ?? tab] ?? 'Собственный транспорт'

  return (
    // ключ перезапускает мягкое появление при смене раздела — в отличие
    // от корня платформы (page.tsx, key «own») здесь это НЕ перемонтирует сам
    // workspace: цели подсветки (focusOrder и др.) переживают переход
    <div key={tab} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out">
      {/* шапка — общий SectionHeader платформы: надзаголовок раздела тем же
          словарём, что и привлечённый транспорт (синий) и ИИ (янтарный) */}
      <SectionHeader eyebrow="Собственный транспорт" tone="emerald" title={title} desc={TITLES_DESC[LEGACY_TO_OWN[tab] ?? tab]}>
        <div className="flex flex-wrap items-center gap-2">
          {/* «Распределение и поиск обратных рейсов»: шаблон + загрузка файла и выгрузка раздела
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

      {/* Лента «Требует внимания» — только в «Распределении и поиске обратных рейсов», только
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

      {/* Строка поиска реестра — ТОЛЬКО вид «Список»: у карты свои фильтры
          (календари слоёв и панель «Фильтры» в тулбаре карты), а биржа,
          контакты и мониторинг реестр не показывают */}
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
          {/* «Распределение и поиск обратных рейсов» — ОДИН раздел, ПЯТЬ подвкладок:
              карта и список (заказы АЭМЗ, реестр источников с очередью «к плану») +
              «Обратки» (лента «Водителям нужна обратка» и поиск вокруг выгрузки —
              бывший раздел «Планирование парка») + «ATI.SU» (пайплайн согласования,
              бывшая «Биржа») + «Мониторинг» (карта парка). Прежние прямые заходы
              own-schedule / own-atisu / own-monitor открывают соответствующую
              подвкладку; own-contacts уводит в «Справочники» (контур контактов) */}
          {(tab === 'own-requests' || tab === 'own-atisu' || tab === 'own-schedule' || tab === 'own-monitor') && (
            <>
              <OwnSubTabs ownSub={ownSub} onOwnSub={setOwnSub} />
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
              ) : ownSub === 'backhaul' ? (
                <BackhaulPanel
                  state={state}
                  onChanged={onChanged}
                  nowTick={nowTick}
                  onOpenTrip={openTripAnywhere}
                />
              ) : ownSub === 'atisu' ? (
                <AtiSuPanel
                  state={state}
                  onChanged={onChanged}
                  onOpenTrip={openTripAnywhere}
                  onOpenPlanning={() => tabProps.onNavigate('own-planning')}
                  onOpenExternalBoards={() => setOwnSub('map')}
                  liveTick={tabProps.liveTick}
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
