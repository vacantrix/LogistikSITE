'use client'

/**
 * «Распределение и поиск обратных рейсов» — содержимое подвкладок «Карта»/«Список» рабочего
 * раздела собственного транспорта:
 *
 *  — «КАРТА» (изначальная): вся работа одним взглядом — заказы АЭМЗ
 *    (бирюзовые точки выгрузки + зелёный завод) и заявки ATI.SU (фиолетовые
 *    точки) сразу, кластеризации нет — каждая точка на виду; КЛИК по
 *    фиолетовой точке — боковая карточка: заявка (приходит автоматически с
 *    закрытых площадок) + фирма по официальному API ATI.SU (рейтинг,
 *    «Светофор», ИНН) + история работы с фирмой.
 *  — «СПИСОК»: реестр заказов — обработка и назначение
 *    состава, вспышка строк при фокус-целях (чипы «Требует внимания»).
 *
 * Переключатель видов и подвкладки «Обратки»/«ATI.SU»/«Мониторинг» — ЕДИНЫЙ
 * в шапке раздела (kontur-workspace): Карта | Список | Обратки | ATI.SU |
 * Мониторинг (память контактов — контур в «Справочниках»). Фильтры (табы-
 * статусы, поиск, дата) живут внутри RequestsPanel — на экране всегда ОДИН
 * экземпляр панели, дублей нет.
 */
import type { StateResponse } from '@/lib/kontur/client-types'
import { RequestsPanel } from '@/components/kontur/proto/RequestsPanel'

export function DistributionPanel({
  state, onChanged, query, liveTick, view = 'map', focusTrip, onFocusTripConsumed, focusOrders, onFocusOrdersConsumed,
  focusSu, onFocusSuConsumed, onOpenOnMap, onOpenTrip, mapSel, onSuSelect, mapHiddenLayers,
}: {
  state: StateResponse
  onChanged: () => void
  /** общий поиск раздела (из его шапки) — фильтрует заказы в обоих видах */
  query: string
  /** общий «пульс» платформы + события WS-шины: доходит до карты — её слои
   *  грузов площадок и контактов живые (раньше не передавался — находка аудита) */
  liveTick?: number
  /** вид раздела управляется подвкладками «Распределения и поиска обратных рейсов» (workspace):
   *  Карта/Список там же, где «Обратки» и «ATI.SU» — переключатель НЕ дублируем */
  view?: 'map' | 'list'
  focusTrip?: { id: string; ts: number } | null
  onFocusTripConsumed?: () => void
  /** цель чипа «Требует внимания»: подсветить строки заказов в реестре */
  focusOrders?: { ids: string[]; ts: number } | null
  onFocusOrdersConsumed?: () => void
  /** ЦЕЛЬ ИЗ СПИСКА (директива «список отражает карту»): сущность из зеркала
   *  карты в списке — открыть на карте раздела */
  focusSu?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
  onFocusSuConsumed?: () => void
  /** кнопка «на карте» в списке: переключить вид раздела на «Карту» */
  onOpenOnMap?: (e: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string }) => void
  /** «Карточка рейса — исполнение» из карточки заявки на карте: открыть
   *  карточку рейса в реестре раздела (вид «Список») */
  onOpenTrip?: (tripId: string) => void
  /** ВЫБРАННОЕ НА КАРТЕ (директива «синхронизируй карту и список»): выбор
   *  живёт в workspace — переживает переключение подвкладок Карты/Списка */
  mapSel?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
  /** сущность выбрана на карте — сообщить рабочему разделу (карта → список) */
  onSuSelect?: (sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null) => void
  /** слои карты, скрытые в разделе: «Доставка готовой продукции» — без
   *  грузов ATI.SU (директива «на карте — элементы только данного раздела») */
  mapHiddenLayers?: ('aemz' | 'atisu' | 'fleet')[]
}) {
  // вид (карта/список) приходит сверху: подвкладки раздела — единый
  // переключатель «Карта | Список | Биржа | Контакты» в workspace

  return (
    <div className="space-y-3">
      {/* один RequestsPanel в выбранном виде: тот же state, поиск и
          фокус-цели; переключение вида не дублирует фильтры */}
      <RequestsPanel
        state={state}
        onChanged={onChanged}
        query={query}
        view={view}
        liveTick={liveTick}
        focusTrip={focusTrip}
        onFocusTripConsumed={onFocusTripConsumed}
        focusOrders={focusOrders}
        onFocusOrdersConsumed={onFocusOrdersConsumed}
        focusSu={focusSu}
        onFocusSuConsumed={onFocusSuConsumed}
        onOpenOnMap={onOpenOnMap}
        onOpenTrip={onOpenTrip}
        mapSel={mapSel}
        onSuSelect={onSuSelect}
        mapHiddenLayers={mapHiddenLayers}
      />
    </div>
  )
}
