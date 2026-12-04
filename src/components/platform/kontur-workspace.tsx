'use client'

/**
 * Рабочее пространство собственного транспорта внутри единой оболочки «АЭМЗ Поток».
 *
 * Раньше диспетчерская была отдельным кабинетом /kontur со своей шапкой и входом.
 * Теперь её разделы — нижний уровень навигации платформы: «Заказы», ATI.SU,
 * «Планирование» (доска «Сейчас» + график «Гант»), «Мониторинг» и сводный
 * «Реестр рейсов и заказов» (единый список: рейсы со своими заказами + заказы
 * без рейса). Прежний раздел «Аудит контура» убран — сквозной журнал действий
 * обоих контуров полностью даёт единый «Журнал платформы» в «Функциях».
 * Данные по-прежнему отдаёт /kontur/api/state: один источник для всех панелей.
 * Справочники парка живут в единых «Справочниках» платформы (контур «Собственный
 * парк»), занятость — вид «Сейчас» раздела «Планирование».
 *
 * Видимость и действия ограничены правами section:* и own:*: панели не показывают
 * чужие разделы, а API диспетчерской дублирует проверку на сервере.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight, BookUser, Camera, CameraOff, CircleAlert, Inbox, MapPin, RefreshCw, RotateCcw, Search, Smartphone, Timer, UserX,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useCan } from '@/components/platform/perms'
import { IoButtons } from '@/components/platform/io-buttons'
import { AttentionChip, SectionHeader, type TabKey } from '@/components/platform/common'
import type { Alert, StateResponse, Trip } from '@/lib/kontur/client-types'
import { authFetch } from '@/lib/kontur/session-token'
import { RequestsPanel } from '@/components/kontur/proto/RequestsPanel'
import { AtiSuPanel } from '@/components/kontur/proto/AtiSuPanel'
import { MonitoringPanel } from '@/components/kontur/proto/MonitoringPanel'
import { PlanningPanel } from '@/components/kontur/proto/PlanningPanel'
import { RegistryPanel } from '@/components/kontur/proto/RegistryPanel'

/**
 * Сквозной журнал действий платформы и собственного транспорта — единый
 * «Журнал платформы» в «Функциях» (журнал обоих контуров с пометкой источника).
 * Отдельный раздел «Аудит контура» в контуре не нужен и убран.
 */

const TITLES: Partial<Record<TabKey, string>> = {
  'own-requests': 'Заказы',
  'own-atisu': 'ATI.SU',
  'own-planning': 'Планирование',
  'own-monitor': 'Мониторинг',
  'own-registry': 'Реестр рейсов и заказов',
}

// Описания разделов — под значком «i» заголовка (постоянных надписей в интерфейсе нет)
const TITLES_DESC: Partial<Record<TabKey, string>> = {
  'own-requests': 'Заказы загружаются файлом по шаблону Excel (или вводятся вручную). Логист ведёт заказ до рейса: проверка → состав из собственного парка → карточка рейса.',
  'own-atisu': 'Карта грузов и заявок ATI.SU: заказы, по которым грузовладелец принял встречное предложение, приходят сами (вебхук — мгновенно, съём API — каждые 5 с), грузы закрытых площадок — бесплатным каналом по API. Карта ограничена рамкой России; заказы «от людей» и «по API» — два цвета, в одном городе кружок делится пополам с числами каждого рода.',
  'own-planning': 'Единая доска работы парка в двух видах: «Сейчас» — кто чем занят в моменте, «График» — план во времени. Один поиск, одни фильтры и одна очередь планирования на оба вида.',
  'own-registry': 'Единый список: заказы без рейса сверху, ниже — рейсы со своими заказами (чипы с номерами). Клик по строке рейса открывает карточку, по заказу — рабочий раздел «Заказы». Рабочие действия — в «Заказах» и «Планировании».',
}

// Значки алертов — цвет и форма по смыслу (доктрина палитры): ожидание
// подтверждения — amber, документы — orange, утрата фото — красный, часы
// устройства — rose, старое приложение — серый, новые заказы — sky,
// возврат на базу — emerald. Фигурка белая, слово — в подсказке значка
const ALERT_META: Record<Alert['kind'], { dot: string; icon: LucideIcon; shape: 'circle' | 'square' }> = {
  trip_ack: { dot: 'bg-amber-500', icon: UserX, shape: 'circle' },
  leg_docs: { dot: 'bg-orange-500', icon: Camera, shape: 'square' },
  leg_docs_lost: { dot: 'bg-red-500', icon: CameraOff, shape: 'circle' },
  device_skew: { dot: 'bg-rose-500', icon: Timer, shape: 'circle' },
  device_legacy: { dot: 'bg-slate-400', icon: Smartphone, shape: 'circle' },
  new_orders: { dot: 'bg-sky-500', icon: Inbox, shape: 'square' },
  return_needed: { dot: 'bg-emerald-600', icon: MapPin, shape: 'circle' },
}

function AlertButton({ a, onGo }: { a: Alert; onGo: (a: Alert) => void }) {
  // значок-кружок/квадрат с цветом и фигуркой — единый вид ленты внимания
  const meta = ALERT_META[a.kind] ?? { dot: 'bg-slate-400', icon: CircleAlert, shape: 'circle' as const }
  return (
    <AttentionChip
      dot={meta.dot} icon={meta.icon} shape={meta.shape}
      label={a.text}
      trailing={<ArrowRight className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />}
      onClick={() => onGo(a)}
      title={`Перейти к проблеме: ${a.text}`}
    />
  )
}

export function KonturWorkspace({ tab, onNavigate, liveTick, navFilters }: {
  tab: TabKey
  onNavigate: (t: TabKey) => void
  liveTick: number
  /** цель навигации от нейросети: filters.q — поиск заявок 1С; own-atisu — фильтры биржи */
  navFilters?: { tab: TabKey; filters: Record<string, string>; ts: number } | null
}) {
  const can = useCan()
  const { toast } = useToast()
  const [state, setState] = useState<StateResponse | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [query, setQuery] = useState('')
  const [focusTrip, setFocusTrip] = useState<{ id: string; ts: number } | null>(null)
  const [focusDevice, setFocusDevice] = useState<{ id: string; ts: number } | null>(null)
  // цель подсветки в реестре заказов — НЕ ОДНА строка, а все, что требует
  // внимания: чипы «Требует внимания» и гиперссылки подсвечивают каждый
  // подходящий заказ (например, все новые), прокручивая к первому
  const [focusOrders, setFocusOrders] = useState<{ ids: string[]; ts: number } | null>(null)
  const [error, setError] = useState('')
  // переход от нейросети с фильтрами (ai-links → filters): own-requests — поиск q
  // в рабочем реестре (общий state), own-registry — поиск передаётся панели реестра
  useEffect(() => {
    if (!navFilters || navFilters.tab !== 'own-requests') return
    const nextQ = navFilters.filters.q?.trim()
    if (nextQ && nextQ !== query) setQuery(nextQ)
  }, [navFilters])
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

  // общая картинка собственного транспорта постоянно живая: события шины WS и общий
  // «пульс» платформы (page.tsx, каждые 15 с) перечитывают /api/state — единый
  // источник данных для всех панелей. Свой интервал больше не нужен: один такт
  useEffect(() => { void refresh() }, [refresh, reloadKey, liveTick])

  const onChanged = useCallback(() => setReloadKey((k) => k + 1), [])

  function openAlert(a: Alert) {
    // Рейсовые алерты (нет подтверждения / документы): как чипы «Требует
    // внимания» — заказы рейса подсвечиваются в реестре жёлтой вспышкой со
    // прокруткой (карточка рейса — кнопка в строке, один клик дальше).
    // Рейс не нашёлся (данные сменились) — прежний путь: карточка рейса.
    if ((a.kind === 'trip_ack' || a.kind === 'leg_docs' || a.kind === 'leg_docs_lost') && a.tripId) {
      const trip = state?.trips.find((t) => t.id === a.tripId)
      if (trip) {
        openTripsProblem([trip])
        return
      }
      onNavigate('own-requests')
      setFocusTrip({ id: a.tripId, ts: Date.now() })
      return
    }
    if ((a.kind === 'device_skew' || a.kind === 'device_legacy') && a.deviceId) {
      onNavigate('own-monitor')
      setFocusDevice({ id: a.deviceId, ts: Date.now() })
      return
    }
    if (a.kind === 'return_needed') {
      // «Обратные рейсы» больше нет разделом: пул консоли «Планирования»
      // показывает «Ждут обратную загрузку», инспектор — плечо возврата
      onNavigate('own-planning')
      return
    }
    // «Новые заказы: N» — как чип «новые заказы»: все новые заказы подсвечиваются
    // строками в реестре (вспышка + прокрутка к первому), а не просто переход
    if (a.kind === 'new_orders') openOrderRows(newOrders.map((o) => o.id))
  }

  function openAtiDeals() {
    onNavigate('own-atisu')
  }
  function openTripAnywhere(tripId: string) {
    onNavigate('own-requests')
    setFocusTrip({ id: tripId, ts: Date.now() })
  }
  // ——— чипы «Требуют внимания»: подсвечивают ВСЕ проблемные строки ———
  function openOrderRows(orderIds: string[]) {
    onNavigate('own-requests')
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
  // Гиперссылка на заказ (№ в едином реестре, «К заказу» и элементы диаграммы
  // в планировании): подсветка — не привилегия чипов «Требует внимания», любой
  // переход по ссылке ведёт прямо к строке в «Заказах» (подсветка + прокрутка,
  // гаснет сама). Номер не разрешился в заказ (внешний номер 1С или данные ещё
  // не загружены) — прежний путь: раздел «Заказы» с поиском по номеру.
  function findOrder(number: string) {
    const o = state?.orders.find((row) => row.number === number)
    if (o) {
      openOrderRow(o.id)
      return
    }
    setQuery(number)
    onNavigate('own-requests')
  }

  // «Новый» и «К планированию» объединены: вся незапланированная работа — «новые заказы»
  const newOrders = state?.orders.filter((o) => o.status === 'new' || o.status === 'ready_to_plan') ?? []
  const ackPending = state?.trips.filter((t) => t.ackStatus === 'pending' && t.status === 'active') ?? []
  const docsPending = state?.trips.filter((t) => t.legs.some((l) => l.docsPending)) ?? []
  const docsLost = state?.trips.filter((t) => t.legs.some((l) => l.docsLost)) ?? []
  const attentionTotal = newOrders.length + ackPending.length + docsPending.length + docsLost.length
  const showRequestAttention = can('section:ownRequests')

  // Алерты фильтруются правами: мониторинг — только тем, кто видит мониторинг,
  // остальное — тем, кто работает с заявками.
  const alerts = (state?.alerts ?? []).filter((a) => {
    if (a.kind === 'device_skew' || a.kind === 'device_legacy') return can('section:ownMonitor')
    return can('section:ownRequests')
  })

  const title = TITLES[tab] ?? 'Собственный транспорт'

  return (
    // ключ перезапускает мягкое появление при смене раздела контура — в отличие
    // от корня платформы (page.tsx, key «own») здесь это НЕ перемонтирует сам
    // workspace: цели подсветки (focusOrder и др.) переживают переход
    <div key={tab} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out">
      {/* шапка — общий SectionHeader платформы: надзаголовок контура тем же
          словарём, что и привлечённый транспорт (синий) и ИИ (янтарный) */}
      <SectionHeader eyebrow="Собственный транспорт" tone="emerald" title={title} desc={TITLES_DESC[tab]}>
        <div className="flex flex-wrap items-center gap-2">
          {/* ATI.SU → «Память контактов»: гиперссылка на тетрадь, связанную с биржей, —
              проверка «катались ли» по сделкам и заказам контура */}
          {tab === 'own-atisu' && can('section:contacts') && (
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => onNavigate('contacts')}
              title="Память контактов: с кем работали на бирже — проверка «катались ли» по сделкам ATI.SU и заказам парка"
            >
              <BookUser className="mr-1 h-3.5 w-3.5" />
              Память контактов
            </Button>
          )}
          {/* «Заказы»: шаблон + загрузка файла и выгрузка раздела
              (Task: загрузка/выгрузка). Загрузка — по праву обработки заказов */}
          {tab === 'own-requests' && (
            <IoButtons dataset="own-orders" importable={can('own:process')} onDone={() => void refresh()} />
          )}
          <Button variant="outline" size="sm" className="h-9" onClick={() => void refresh()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />Обновить
          </Button>
        </div>
      </SectionHeader>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      {state && showRequestAttention && attentionTotal > 0 && (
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

      {state && alerts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {alerts.slice(0, 8).map((a, i) => (
            <AlertButton key={`${a.kind}-${i}-${a.tripId ?? a.deviceId ?? ''}`} a={a} onGo={openAlert} />
          ))}
        </div>
      )}

      {tab === 'own-requests' && (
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
          {tab === 'own-requests' && (
            <RequestsPanel
              state={state}
              onChanged={onChanged}
              query={query}
              focusTrip={focusTrip}
              onFocusTripConsumed={() => setFocusTrip(null)}
              focusOrders={focusOrders}
              onFocusOrdersConsumed={() => setFocusOrders(null)}
            />
          )}
          {tab === 'own-atisu' && (
            <AtiSuPanel
              state={state}
              onChanged={onChanged}
              onOpenTrip={openTripAnywhere}
              onOpenPlanning={() => onNavigate('own-planning')}
              liveTick={liveTick}
            />
          )}
          {tab === 'own-planning' && (
            <PlanningPanel state={state} onChanged={onChanged} onOpenTrip={openTripAnywhere} onOpenAtiDeals={openAtiDeals} onFindOrder={findOrder} />
          )}
          {tab === 'own-monitor' && (
            <MonitoringPanel
              state={state}
              onChanged={onChanged}
              focusDevice={focusDevice}
              onFocusDeviceConsumed={() => setFocusDevice(null)}
              onOpenTrip={openTripAnywhere}
              onOpenRequests={() => onNavigate('own-requests')}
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
