'use client'

/**
 * «Распределение и поиск» — объединённый раздел собственного транспорта:
 * прежде «Заказы», «ATI.SU» и «Память контактов» жили тремя пунктами меню —
 * теперь это один экран.
 *
 *  — Изначальный экран — КАРТА: заказы АЭМЗ точками (клик по карточке —
 *    точки мигают, назначение состава — прямо из карточки). Биржа ATI.SU и
 *    составы парка (в рейсе / свободны) — слои, включаемые значками над
 *    картой, как роли точек в «АЭМЗ потоке»: подсказки — наведением.
 *  — Режим «Список» — по выбору пользователя, для удобства и привычки:
 *    реестр заказов (RequestsPanel), панель ATI.SU (карта грузов и сделки)
 *    и «Память контактов» (рабочая тетрадь).
 *
 * Видимость ATI.SU и контактов — по правам section:ownAtisu / section:contacts:
 * без права кнопка вида не показывается, остаётся карта и реестр заказов.
 *
 * Цели подсветки (чипы «Требует внимания», гиперссылки на заказы и рейсы)
 * живут в реестре заказов: с ними раздел сам возвращается в «Список заказов».
 */
import { useEffect, useState } from 'react'
import { BookUser, Gavel, Map as MapIcon, ClipboardList, Truck } from 'lucide-react'
import { useCan } from '@/components/platform/perms'
import type { TabProps } from '@/components/platform/common'
import type { StateResponse } from '@/lib/kontur/client-types'
import { RequestsPanel } from '@/components/kontur/proto/RequestsPanel'
import { AtiSuPanel } from '@/components/kontur/proto/AtiSuPanel'
import ContactsMemoryTab from '@/components/platform/contacts-memory'

type View = 'map' | 'list'
type Sub = 'orders' | 'atisu' | 'contacts'

export function DistributionPanel({
  state, onChanged, query, focusTrip, onFocusTripConsumed, focusOrders, onFocusOrdersConsumed,
  focusView, tabProps, onOpenTrip,
}: {
  state: StateResponse
  onChanged: () => void
  /** общий поиск контура (из шапки раздела) — фильтрует заказы в обоих видах */
  query: string
  focusTrip?: { id: string; ts: number } | null
  onFocusTripConsumed?: () => void
  /** цель чипа «Требует внимания»: подсветить строки заказов в реестре */
  focusOrders?: { ids: string[]; ts: number } | null
  onFocusOrdersConsumed?: () => void
  /** гиперссылка из тетради/нейросети: открыть «Списком» на ATI.SU или контактах */
  focusView?: { view: 'atisu' | 'contacts'; ts: number } | null
  /** общие пропсы вкладок платформы (для «Памяти контактов») */
  tabProps: TabProps
  /** переход к карточке рейса (цель живёт в реестре заказов) */
  onOpenTrip: (tripId: string) => void
}) {
  const can = useCan()
  // карта — изначальный экран раздела; «Список» — по выбору пользователя
  const [view, setView] = useState<View>('map')
  const [sub, setSub] = useState<Sub>('orders')
  const canAtisu = can('section:ownAtisu')
  const canContacts = can('section:contacts')

  // цели подсветки (чипы «Требует внимания», гиперссылки на заказы/рейсы)
  // живут в реестре: возвращаемся в «Список заказов» — там вспышка строк
  // и карточки рейсов
  useEffect(() => {
    if (!focusTrip && !focusOrders) return
    setView('list')
    setSub('orders')
  }, [focusTrip, focusOrders])

  // гиперссылки из тетради и нейросети: «Списком» сразу на ATI.SU или контакты
  useEffect(() => {
    if (!focusView) return
    setView('list')
    setSub(focusView.view)
  }, [focusView])

  const tabBtn = (active: boolean): string =>
    `inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors ${
      active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
    }`

  return (
    <div className="space-y-4">
      {/* режимы: Карта (изначально) | Список (по выбору) + виды «Списка» */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-slate-300 bg-slate-100 p-0.5" role="tablist" aria-label="Режим раздела">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'map'}
              onClick={() => { setView('map'); setSub('orders') }}
              className={tabBtn(view === 'map')}
              title="Изначальный экран раздела — карта: заказы АЭМЗ точками, ATI.SU и составы парка — включаемые слои (значки над картой), клик по карточке мигает точками, назначение состава — прямо из карточки"
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden />Карта
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'list'}
              onClick={() => setView('list')}
              className={tabBtn(view === 'list')}
              title="Список — по выбору и для удобства: реестр заказов, ATI.SU и память контактов (карта — по кнопке «Карта»)"
            >
              <ClipboardList className="h-3.5 w-3.5" aria-hidden />Список
            </button>
          </div>

          <span className="h-6 w-px bg-slate-200" aria-hidden />

          {/* виды «Списка»: заказы / ATI.SU / контакты — по правам раздела */}
          <div className="flex overflow-hidden rounded-lg border border-slate-300 bg-slate-100 p-0.5" role="tablist" aria-label="Что открыть списком">
            <button
              type="button"
              role="tab"
              aria-selected={sub === 'orders'}
              onClick={() => setSub('orders')}
              className={tabBtn(sub === 'orders')}
              title="Реестр заказов — обработка и назначение состава (как «Площадка заявок» привлечённого транспорта)"
            >
              <Truck className="h-3.5 w-3.5" aria-hidden />Заказы
            </button>
            {canAtisu && (
              <button
                type="button"
                role="tab"
                aria-selected={sub === 'atisu'}
                onClick={() => { setSub('atisu'); setView('list') }}
                className={tabBtn(sub === 'atisu')}
                title="Карта грузов и заявки биржи: сделки приходят сами (вебхук — мгновенно, съём API — каждые 5 с), грузы закрытых площадок — бесплатным каналом"
              >
                <Gavel className="h-3.5 w-3.5" aria-hidden />ATI.SU
              </button>
            )}
            {canContacts && (
              <button
                type="button"
                role="tab"
                aria-selected={sub === 'contacts'}
                onClick={() => { setSub('contacts'); setView('list') }}
                className={tabBtn(sub === 'contacts')}
                title="Рабочая тетрадь: с кем работали на бирже и катались ли — контакты, сделки, рейтинг"
              >
                <BookUser className="h-3.5 w-3.5" aria-hidden />Контакты
              </button>
            )}
          </div>
        </div>
      </div>

      {/* вид «Карта»: карта заказов АЭМЗ (слои — на панели над картой) */}
      {view === 'map' && (
        <RequestsPanel
          state={state}
          onChanged={onChanged}
          query={query}
          view="map"
          focusTrip={focusTrip}
          onFocusTripConsumed={onFocusTripConsumed}
          focusOrders={focusOrders}
          onFocusOrdersConsumed={onFocusOrdersConsumed}
        />
      )}

      {/* вид «Список»: заказы / ATI.SU / память контактов */}
      {view === 'list' && sub === 'orders' && (
        <RequestsPanel
          state={state}
          onChanged={onChanged}
          query={query}
          view="list"
          focusTrip={focusTrip}
          onFocusTripConsumed={onFocusTripConsumed}
          focusOrders={focusOrders}
          onFocusOrdersConsumed={onFocusOrdersConsumed}
        />
      )}
      {view === 'list' && sub === 'atisu' && (
        <AtiSuPanel
          state={state}
          onChanged={onChanged}
          onOpenTrip={onOpenTrip}
          onOpenPlanning={() => tabProps.onNavigate('own-planning')}
          liveTick={tabProps.liveTick}
        />
      )}
      {view === 'list' && sub === 'contacts' && <ContactsMemoryTab {...tabProps} />}
    </div>
  )
}
