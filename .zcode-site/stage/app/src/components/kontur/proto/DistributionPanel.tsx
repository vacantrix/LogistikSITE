'use client'

/**
 * «Распределение и поиск» — рабочий раздел собственного транспорта с ДВУМЯ
 * режимами по выбору пользователя:
 *
 *  — «КАРТА» (изначальный): вся работа одним взглядом — заказы АЭМЗ
 *    (бирюзовые точки выгрузки + зелёный завод) и заявки ATI.SU (фиолетовые
 *    точки) сразу, кластеризации нет — каждая точка на виду; КЛИК по
 *    фиолетовой точке — боковая карточка: заявка (приходит автоматически с
 *    закрытых площадок) + фирма по официальному API ATI.SU (рейтинг,
 *    «Светофор», ИНН) + история работы с фирмой.
 *  — «СПИСОК» (по выбору): реестр заказов — обработка и назначение
 *    состава, вспышка строк при фокус-целях (чипы «Требует внимания»).
 *
 * Режим — один переключатель в шапке раздела (кнопки «Карта»/«Список»);
 * фильтры (табы-статусы, поиск, дата) общие и живут внутри RequestsPanel —
 * на экране всегда ОДИН экземпляр панели, дублей нет.
 *
 * «ATI.SU» (карта грузов и сделки) и «Память контактов» — отдельные пункты
 * меню «Собственного транспорта» (own-atisu / own-contacts).
 */
import { useState } from 'react'
import { ClipboardList, Map as MapIcon } from 'lucide-react'
import type { StateResponse } from '@/lib/kontur/client-types'
import { RequestsPanel } from '@/components/kontur/proto/RequestsPanel'

type View = 'map' | 'list'

export function DistributionPanel({
  state, onChanged, query, focusTrip, onFocusTripConsumed, focusOrders, onFocusOrdersConsumed,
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
}) {
  // карта — изначальный режим (вся работа видна сразу); «Список» — по выбору
  const [view, setView] = useState<View>('map')

  return (
    <div className="space-y-3">
      {/* переключатель режима: значки-кнопки, активная залита — место в шапке
          раздела, фильтры реестра (табы-статусы, поиск, дата) ниже, в панели */}
      <div className="flex w-fit items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm" role="tablist" aria-label="Режим раздела">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'map'}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${view === 'map' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
          onClick={() => setView('map')}
          title="Карта: заказы АЭМЗ и заявки ATI.SU точками по цветам слоёв; клик по фиолетовой точке — карточка заявки и фирмы"
        >
          <MapIcon className="h-3.5 w-3.5" aria-hidden />
          Карта
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'list'}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${view === 'list' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
          onClick={() => setView('list')}
          title="Реестр заказов: обработка, назначение состава, документы"
        >
          <ClipboardList className="h-3.5 w-3.5" aria-hidden />
          Список
        </button>
      </div>

      {/* один RequestsPanel в выбранном виде: тот же state, поиск и
          фокус-цели; переключение вида не дублирует фильтры */}
      <RequestsPanel
        state={state}
        onChanged={onChanged}
        query={query}
        view={view}
        focusTrip={focusTrip}
        onFocusTripConsumed={onFocusTripConsumed}
        focusOrders={focusOrders}
        onFocusOrdersConsumed={onFocusOrdersConsumed}
      />
    </div>
  )
}
