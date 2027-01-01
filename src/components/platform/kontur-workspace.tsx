'use client'

/**
 * Рабочее пространство собственного транспорта — РАЗДЕЛЬНЫЕ разделы
 * (директива пользователя: «не смешивать собственный транспорт и перевозки»):
 *
 *  — «ПЛАНИРОВАНИЕ» (own-plan): очередь заявок «к плану». Заявки из
 *    «АЭМЗ ПОТОКА», распределённые в собственный транспорт (а также из
 *    файла и созданные вручную), падают СНАЧАЛА сюда; логист ставит к
 *    заявке водителя, тягач и прицеп — состав подставляется из последнего
 *    рейса водителя (если он уже катался), сменить можно. После назначения
 *    заявка переходит в «Доставку готовой продукции».
 *  — «СОБСТВЕННЫЙ ТРАНСПОРТ» → «ДОСТАВКА ГОТОВОЙ ПРОДУКЦИИ» (own-requests):
 *    перевозки ОТ ЗАВОДА АЭМЗ ДО КЛИЕНТА (вывоз готовой продукции) — карта
 *    и карточки заказов (широкие, в 2 колонки); заказы ДЛЯ завода заводим в
 *    этом же блоке (мастер «Добавить заявку», кнопки в «АЭМЗ потоке»).
 *    Подвкладки: «Карта» | «Список» | «Мониторинг» (машины сейчас).
 *    На карте — ТОЛЬКО заказы этого раздела, без грузов ATI.SU.
 *  — «ОБРАТНЫЕ РЕЙСЫ ATI.SU» (own-backhaul) — ЕДИНЫЙ раздел (бывшие
 *    «Обратные рейсы» и «ATI.SU» были дубликатами по смыслу и объединены):
 *    карта с фиолетовыми точками биржи (грузы-обратки вокруг выгрузок +
 *    парк) и списочная версия — квадратные карточки с описанием, при
 *    клике чуть расширяются и открывают мини-карту: лента «Водителям нужна
 *    обратка», план плеч по дням, заявки ATI.SU с пайплайном согласования,
 *    встречным предложением и журналом дозвонов.
 *  — «ИСПОЛНЕНИЕ РЕЙСОВ» (own-planning) — ОБЪЕДИНЁННЫЙ раздел (бывшие
 *    «Исполнение рейсов» и «Реестр рейсов и заказов»): лента рейсов парка
 *    по датам с единой системой статусов (как «Статусы заказов») + вид
 *    «Реестр» (таблица со статусами); клик по рейсу — в обоих видах —
 *    открывает карточку рейса (как у привлечённого транспорта).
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
  Camera, CameraOff, Gavel, Inbox, RotateCcw, Search, UserX,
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
import { PlanningQueuePanel } from '@/components/kontur/proto/PlanningQueuePanel'

/**
 * Сквозной журнал действий платформы и собственного транспорта — единый
 * «Журнал платформы» в «Функциях» (журнал всей платформы с пометкой источника).
 * Отдельный раздел аудита не нужен и убран.
 */

const TITLES: Partial<Record<TabKey, string>> = {
  'own-plan': 'Планирование',
  'own-requests': 'Доставка готовой продукции',
  'own-backhaul': 'Обратные рейсы ATI.SU',
  'own-planning': 'Исполнение рейсов',
}

// Описания разделов — под значком «i» заголовка (постоянных надписей в интерфейсе нет).
// Стиль — обращение к пользователю («здесь вы можете…»): разделы читают и
// логисты собственного транспорта, и перевозчики, попавшие в контур АЭМЗ.
const TITLES_DESC: Partial<Record<TabKey, string>> = {
  'own-plan': 'В данном разделе вы можете назначить на заявку водителя, тягач и прицеп. Заявки из «АЭМЗ ПОТОКА» (а также загруженные файлом и созданные вручную) попадают сюда, пока состав не назначен. Если водитель уже хотя бы раз катался — вы увидите автоматически подставленные тягач и прицеп из его последнего рейса, их можно сменить. Как только состав назначен, заявка переходит в «Доставку готовой продукции»: создаётся рейс, а водителю в приложение уходит задание.',
  'own-requests': 'Здесь вы можете посмотреть и отследить перевозки от завода АЭМЗ до клиентов (вывоз готовой продукции): карту с точками погрузки и выгрузки, широкие карточки заказов, а на подвкладке «Мониторинг» — где машины сейчас. Заявки попадают сюда после планирования, когда назначен состав; заявки «Подбор экипажа» ждут в разделе «Планирование». Вы можете завести заказ для завода (мастер «Добавить заявку», загрузка файлом по шаблону), а кнопкой «Провести поездку» — провести рейс в пути вручную. На карте показываются только заказы этого раздела, без грузов ATI.SU.',
  'own-backhaul': 'В данном разделе вы можете подобрать составу обратный груз с биржи ATI.SU — после выгрузки основного груза машина не должна ехать порожняком. На карте вы увидите фиолетовые точки грузов вокруг точек выгрузки и парк; кнопка «Найти обратку» ищет грузы в радиусе +100 км от выгрузки, найденный груз вы можете закрепить «Обраткой к рейсу». В виде «Список» вы можете просмотреть квадратные карточки с описанием (клик чуть расширяет карточку и открывает мини-карту), ленту «Водителям нужна обратка», план плеч по дням и заявки ATI.SU с пайплайном согласования, встречным предложением и журналом дозвонов. На подвкладке «Мониторинг» — где машины сейчас.',
  'own-planning': 'Здесь вы можете посмотреть исполнение рейсов собственного парка — от назначения до закрытия. В виде «Лента» вы видите рейсы по датам погрузки: у каждой карточки позвоночник единой системы статусов в одном стиле, плечи, документы, груз и связанный заказ. В виде «Реестр» вы можете работать с единой таблицей рейсов и заказов: полный порядок статусов с логами, удаление строк в архив и восстановление из него. Клик по рейсу или заказу в обоих видах всегда открывает карточку: слева водитель с фото, тягач и прицеп (фото из базы), справа квадратная карта маршрута, статусы и окно логов со всеми изменениями.',
}

/** Короткие подсказки-призраки ключевых рабочих мест контура: всплывают под
 *  шапкой один раз за сессию и тают (полное описание раздела — у значка «i») */
const TAB_ACTION_HINTS: Partial<Record<TabKey, string>> = {
  'own-plan': 'Назначьте на заявку водителя, тягач и прицеп — заявка уйдёт в «Доставку готовой продукции», а водителю в приложение уйдёт задание',
  'own-backhaul': 'Найдите обратку — машина не поедет порожняком: грузы биржи ATI.SU вокруг точек выгрузки, «Найти обратку» ищет в радиусе +100 км',
}

/** подвкладка «Собственного транспорта» */
type OwnSub = 'map' | 'list' | 'monitor'
/** вид раздела «Обратные рейсы ATI.SU»: карта, список (квадратные карточки)
 *  или мониторинг (машины сейчас) — как в «Доставке готовой продукции» */
type BackhaulView = 'map' | 'cards' | 'monitor'
/** вид раздела «Исполнение рейсов»: лента по датам или таблица-реестр */
type ExecutionView = 'feed' | 'registry'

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
  // ——— вид «Обратных рейсов ATI.SU»: Карта (фиолетовые точки) | Список
  // (квадратные карточки: обратки + заявки биржи) ———
  const [backhaulView, setBackhaulView] = useState<BackhaulView>('map')
  // ——— вид «Исполнения рейсов» (объединённый раздел): Лента (по датам,
  // единые статусы — как «Статусы заказов») | Реестр (таблица со статусами).
  // Прежняя ссылка ?tab=own-registry оставила подсказку в localStorage —
  // сразу открываем «Реестр» ———
  const [executionView, setExecutionView] = useState<ExecutionView>(() => {
    try {
      const v = localStorage.getItem('aemz.own.execution')
      if (v === 'registry') { localStorage.removeItem('aemz.own.execution'); return v }
    } catch { /* приватный режим */ }
    return 'feed'
  })

  // переход от нейросети с фильтрами (ai-links → filters): own-requests — поиск q
  // в рабочем реестре (общий state), own-plan — поиск в очереди планирования,
  // own-planning/own-registry — поиск передаётся таблице реестра
  useEffect(() => {
    if (!navFilters || navFilters.tab !== 'own-requests') return
    const nextQ = navFilters.filters.q?.trim()
    if (nextQ && nextQ !== query) setQuery(nextQ)
  }, [navFilters])
  const registryQuery =
    navFilters && (navFilters.tab === 'own-planning' || navFilters.tab === 'own-registry')
      ? { q: navFilters.filters.q?.trim() ?? '', ts: navFilters.ts }
      : null
  const planQuery =
    navFilters && navFilters.tab === 'own-plan'
      ? { q: navFilters.filters.q?.trim() ?? '', ts: navFilters.ts }
      : null

  // гиперссылки с view= (мастер «Добавить заявку», нейросеть, прежние ссылки)
  // открывают нужный раздел и вид: view=atisu/view=backhaul → раздел
  // «Обратные рейсы ATI.SU» (список карточек), view=list/monitor/map —
  // подвкладка «Собственного транспорта», view=registry → вид «Реестр»
  // объединённого «Исполнения рейсов»
  useEffect(() => {
    if (!navFilters) return
    const v = navFilters.filters.view
    if (!v) return
    if (navFilters.tab === 'own-requests') {
      if (v === 'atisu' || v === 'backhaul') { onNavigate('own-backhaul'); return }
      if (v === 'list') setOwnSub('list')
      else if (v === 'monitor') setOwnSub('monitor')
      else if (v === 'map') setOwnSub('map')
    } else if (navFilters.tab === 'own-planning') {
      if (v === 'registry') setExecutionView('registry')
      else if (v === 'feed') setExecutionView('feed')
    }
  }, [navFilters, onNavigate])

  // страховка: прежние прямые заходы own-schedule / own-atisu / own-registry
  // сюда больше не приходят (перенаправлены в page.tsx), но если пришли —
  // открываем «Обратные рейсы ATI.SU» / вид «Реестр» / подвкладку «Мониторинг»
  useEffect(() => {
    if (tab === 'own-schedule' || tab === 'own-atisu') onNavigate('own-backhaul')
    else if (tab === 'own-registry') { setExecutionView('registry'); onNavigate('own-planning') }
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
  // «Исполнения рейсов»): заказ со статусом 30 «Подбор экипажа» живёт
  // в «Планировании» — ведём туда с поиском по номеру; остальные — подсветка
  // строки в «Списке» доставки (подсветка + прокрутка, гаснет сама).
  // Номер не разрешился в заказ (внешний номер 1С или данные ещё не
  // загружены) — прежний путь: раздел с поиском по номеру.
  function findOrder(number: string) {
    const o = state?.orders.find((row) => row.number === number)
    if (o) {
      const trip = state?.trips.find((t) => t.legs.some((l) => l.orderId === o.id))
      if (!trip || trip.status === 'cancelled' || trip.ackStatus === 'problem') {
        // заявка ждёт состава — её место в очереди планирования
        tabProps.onNavigate('own-plan', { filters: { q: number } })
        return
      }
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

  const title = TITLES[tab] ?? 'Доставка готовой продукции'

  // ——— пилюли подвкладок каждого раздела ———
  const ownSubItems: { key: OwnSub; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Здесь вы можете посмотреть карту доставки готовой продукции: точки погрузки и выгрузки заказов АЭМЗ (даты — календарями слоёв). Грузы ATI.SU — в разделе «Обратные рейсы ATI.SU»' },
    { key: 'list', label: 'Список', title: 'В данном разделе вы можете работать с заказами: широкие карточки в 2 колонки, кнопка «Провести поездку» для рейсов в пути. Заявки без состава ждут в разделе «Планирование»' },
    { key: 'monitor', label: 'Мониторинг', title: 'Здесь вы можете посмотреть, где машины сейчас: онлайн-статусы и карта парка, трек за любой период с отклонениями от плановой линии, контрольные точки, долгие простои, устройства водителей' },
  ]
  const backhaulItems: { key: BackhaulView; label: string; title: string }[] = [
    { key: 'map', label: 'Карта', title: 'Здесь вы можете искать обратные грузы на карте: фиолетовые точки грузов биржи ATI.SU вокруг точек выгрузки + парк; «Найти обратку» — грузы в радиусе +100 км от выгрузки' },
    { key: 'cards', label: 'Список', title: 'В данном разделе вы можете просмотреть обратки и заявки ATI.SU списком: квадратные карточки с описанием (клик чуть расширяет и открывает мини-карту), лента «Водителям нужна обратка», план плеч по дням и пайплайн согласования' },
    { key: 'monitor', label: 'Мониторинг', title: 'Здесь вы можете посмотреть, где машины сейчас: онлайн-статусы и карта парка, трек за любой период с отклонениями от плановой линии, контрольные точки, долгие простои, устройства водителей' },
  ]
  const executionItems: { key: ExecutionView; label: string; title: string }[] = [
    { key: 'feed', label: 'Лента', title: 'Здесь вы можете просмотреть исполнение рейсов лентой по датам погрузки: позвоночник единой системы статусов в одном стиле, плечи, документы, плитки-счётчики; клик по карточке открывает карточку рейса' },
    { key: 'registry', label: 'Реестр', title: 'В данном разделе вы можете работать с единым реестром: таблица рейсов и заказов, полный порядок статусов с логами изменений, удаление строк в архив; клик по рейсу или заказу открывает карточку' },
  ]

  return (
    // ключ перезапускает мягкое появление при смене раздела — в отличие
    // от корня платформы (page.tsx, key «own») здесь это НЕ перемонтирует сам
    // workspace: цели подсветки (focusOrder и др.) переживают переход
    <div key={tab} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out">
      {/* шапка — общий SectionHeader платформы: надзаголовок контура тем же
          словарём, что и привлечённый транспорт (синий) и ИИ (янтарный).
          hint — короткая подсказка-призрак ключевого места (всплывает и тает);
          у разделов без hint призраком становится само описание «Здесь вы можете…» */}
      <SectionHeader eyebrow="Собственный транспорт" tone="emerald" title={title} desc={TITLES_DESC[tab]} hint={TAB_ACTION_HINTS[tab]}>
        <div className="flex flex-wrap items-center gap-2">
          {/* «Планирование» и «Доставка готовой продукции»: шаблон + загрузка
              файла и выгрузка раздела (Task: загрузка/выгрузка). Загрузка —
              по праву обработки заказов */}
          {(tab === 'own-plan' || tab === 'own-requests') && (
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
              dot="bg-sky-500" icon={Inbox} shape="square" label="новые заявки" count={newOrders.length}
              title="Открыть «Планирование» — заявки без состава ждут водителя, тягач и прицеп"
              onClick={() => tabProps.onNavigate('own-plan')}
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
          {/* ——— «ПЛАНИРОВАНИЕ»: очередь заявок — водителя, тягач и прицеп
              ставим здесь; после назначения заявка уходит в «Доставку
              готовой продукции» ——— */}
          {tab === 'own-plan' && (
            <PlanningQueuePanel
              state={state}
              onChanged={onChanged}
              nowTick={nowTick}
              initialQuery={planQuery}
            />
          )}

          {/* ——— «СОБСТВЕННЫЙ ТРАНСПОРТ»: Доставка готовой продукции —
              Карта | Список | Мониторинг ——— */}
          {tab === 'own-requests' && (
            <>
              <SubPills value={ownSub} onChange={(v) => setOwnSub(v as OwnSub)} items={ownSubItems} ariaLabel="Подвкладки раздела «Доставка готовой продукции»" />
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
                  mapHiddenLayers={['atisu']}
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

          {/* ——— «ОБРАТНЫЕ РЕЙСЫ ATI.SU» (объединение бывших «Обратных
              рейсов» и «ATI.SU»): Карта (фиолетовые точки биржи, БЕЗ заказов
              АЭМЗ) | Список (квадратные карточки: обратки + заявки биржи)
              | Мониторинг (машины сейчас) ——— */}
          {tab === 'own-backhaul' && (
            <>
              <SubPills value={backhaulView} onChange={(v) => setBackhaulView(v as BackhaulView)} items={backhaulItems} ariaLabel="Виды раздела «Обратные рейсы ATI.SU»" />
              {backhaulView === 'map' ? (
                <OrdersMapMode
                  state={state}
                  orders={state.orders}
                  liveTick={liveTick}
                  onChanged={onChanged}
                  onOpenTrip={openTripAnywhere}
                  initialLayers={{ aemz: false, atisu: true, fleet: true }}
                  hiddenLayers={['aemz']}
                />
              ) : backhaulView === 'monitor' ? (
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
              ) : (
                <div className="space-y-5">
                  {/* блок 1: обратки — лента «Водителям нужна обратка» + план плеч
                      по дням (квадратные карточки: клик чуть расширяет и
                      открывает мини-карту) */}
                  <BackhaulPanel
                    state={state}
                    onChanged={onChanged}
                    nowTick={nowTick}
                    onOpenTrip={openTripAnywhere}
                    cardGrid
                  />
                  {/* блок 2: заявки ATI.SU — пайплайн согласования, встречное
                      предложение, журнал дозвонов (карточки с мини-картой) */}
                  <div className="border-t border-slate-200 pt-1">
                    <div className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-800">
                      <Gavel className="h-4 w-4 text-violet-600" aria-hidden />
                      Заявки ATI.SU
                      <span className="font-normal text-xs text-slate-400">согласование грузов биржи — от звонка до рейса</span>
                    </div>
                    <AtiSuPanel
                      state={state}
                      onChanged={onChanged}
                      onOpenTrip={openTripAnywhere}
                      onOpenPlanning={() => tabProps.onNavigate('own-planning')}
                      onOpenExternalBoards={() => setBackhaulView('map')}
                      liveTick={tabProps.liveTick}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {/* ——— «ИСПОЛНЕНИЕ РЕЙСОВ» — объединённый раздел (бывшие «Исполнение
              рейсов» и «Реестр рейсов и заказов»): Лента (единые статусы,
              как «Статусы заказов») | Реестр (таблица со статусами); клик
              по рейсу — карточка рейса ——— */}
          {tab === 'own-planning' && (
            <>
              <SubPills value={executionView} onChange={(v) => setExecutionView(v as ExecutionView)} items={executionItems} ariaLabel="Виды раздела «Исполнение рейсов»" />
              {executionView === 'feed' ? (
                <TripExecutionPanel
                  state={state}
                  onChanged={onChanged}
                  onOpenMonitor={openMonitorSub}
                  onFindOrder={findOrder}
                />
              ) : (
                <RegistryPanel
                  state={state}
                  onChanged={onChanged}
                  onOpenPlanning={(number) => tabProps.onNavigate('own-plan', { filters: { q: number } })}
                  initialQuery={registryQuery}
                />
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
