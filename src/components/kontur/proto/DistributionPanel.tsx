'use client'

/**
 * «Распределение и поиск» — рабочий раздел собственного транспорта: ОДНА
 * карта, где сразу и «Заказы» АЭМЗ, и заявки ATI.SU. Прежде здесь жили блоки
 * «Заказы» / «ATI.SU» / «Контакты» (под-вкладки) — убраны: вся работа видна
 * на одной карте по разным цветам точек.
 *
 *  — Карта — вся работа сразу: заказы АЭМЗ (бирюзовые точки выгрузки +
 *    зелёная база завода) и заявки ATI.SU (фиолетовые точки) — кластеризации
 *    нет, каждая точка на виду; клик по ATI-точке догружает карточку
 *    фирмы-грузовладельца (официальное API биржи).
 *  — Реестр заказов — под картой (тот же RequestsPanel видом «list»):
 *    табы-статусы, поиск и дата; клик по строке — мигание точек на карте.
 *
 * «ATI.SU» (карта грузов и сделки) и «Память контактов» — снова отдельные
 * пункты меню «Собственного транспорта» (own-atisu / own-contacts): панели
 * те же, место — в навигации.
 *
 * Цели подсветки (чипы «Требует внимания», гиперссылки на рейсы) живут в
 * реестре заказов — с ними раздел прокручивается к строкам.
 */
import type { StateResponse } from '@/lib/kontur/client-types'
import { RequestsPanel } from '@/components/kontur/proto/RequestsPanel'

export function DistributionPanel({
  state, onChanged, query, focusTrip, onFocusTripConsumed, focusOrders, onFocusOrdersConsumed,
}: {
  state: StateResponse
  onChanged: () => void
  /** общий поиск контура (из шапки раздела) — фильтрует заказы карты и реестра */
  query: string
  focusTrip?: { id: string; ts: number } | null
  onFocusTripConsumed?: () => void
  /** цель чипа «Требует внимания»: подсветить строки заказов в реестре */
  focusOrders?: { ids: string[]; ts: number } | null
  onFocusOrdersConsumed?: () => void
}) {
  return (
    <div className="space-y-4">
      {/* КАРТА — вся работа одним взглядом: заказы АЭМЗ + заявки ATI.SU
          сразу (слои и значки-фильтры — на панели над картой), клик по
          ATI-точке — карточка фирмы; под ней — реестр заказов */}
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

      {/* РЕЕСТР ЗАКАЗОВ — тот же набор данных и фильтров: обработка и
          назначение состава; вспышка строк при фокус-целях */}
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
    </div>
  )
}
