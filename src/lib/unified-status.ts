/**
 * ЕДИНАЯ СИСТЕМА СТАТУСОВ — РОМБОВАЯ СХЕМА (Task: статусы заказов по датам).
 *
 * Трек перестал быть прямой линией из восьми «общих» этапов: от «Заявки» линии
 * РАСХОДЯТСЯ ДВУМЯ ДИАГОНАЛЯМИ РОМБОМ, и у каждой грани — свои узлы:
 *
 *            верхняя грань, стрелка ↑ — СОБСТВЕННЫЙ транспорт парка АЭМЗ
 *   Заявка ─╦─► Новый заказ → Состав назначен → Водитель подтвердил → В рейсе ─╫─►
 *           ║   → Рейс выполнен → Поиск заявки обратного маршрута → Обратная ──┤
 *           ║     заявка выполнена                                               │
 *           ╚─► Торги → Перевозчик выбран → Документы → Подтверждено → Рейс ───┤
 *            нижняя грань, стрелка ↓ — ПРИВЛЁЧННЫЙ транспорт (площадка заявок)
 *
 *   … обе грани сходятся ромбом в общий финал: Выполнено → Архив.
 *
 * Узлов стало больше (15 вместо 8), названия — из реальных словарей статусов
 * (REQUEST_STATUS_META / ORDER_STATUS_META / ack водителя), без «косвенной»
 * подмены одного этапа другим: каждая грань читается своим языком.
 *
 * Цвета граней — по доктрине платформы: собственный транспорт — изумрудный,
 * привлечённый — sky, очередь «АЭМЗ потока» — фиолетовая.
 */

/** Узел ромбовой схемы */
export interface UnifiedNode {
  /** ключ узла (иконки/подсказки) */
  key: string
  /** подпись узла */
  label: string
  /** цвет круга узла (tailwind bg-*) */
  dot: string
  /** подсказка при наведении */
  tip: string
}

/** Общий старт: заявка пришла в «АЭМЗ поток» и ждёт распределения */
export const UNIFIED_START: UnifiedNode = {
  key: 'intake',
  label: 'Заявка',
  dot: 'bg-violet-500',
  tip: 'Заявка поступила в «АЭМЗ поток» (из 1С, файла или вручную) и ждёт распределения логистом',
}

/** Верхняя ветка — СОБСТВЕННЫЙ транспорт (стрелка вверх): 7 узлов.
 *  После «В рейсе» — фазы обратного маршрута (директива обратных рейсов):
 *  «Рейс выполнен» → «Поиск заявки обратного маршрута» → «Обратная заявка
 *  выполнена» — и лишь затем общий финал «Выполнено». */
export const UNIFIED_OWN: UnifiedNode[] = [
  {
    key: 'own_new',
    label: 'Новый заказ',
    dot: 'bg-sky-500',
    tip: 'Заказ создан в разделе «Собственный транспорт» и ждёт назначения состава',
  },
  {
    key: 'own_crew',
    label: 'Состав назначен',
    dot: 'bg-blue-600',
    tip: 'Логист назначил водителя и технику на заказ; водитель ещё не подтвердил рейс в приложении',
  },
  {
    key: 'own_ack',
    label: 'Водитель подтвердил',
    dot: 'bg-teal-500',
    tip: 'Водитель принял рейс в приложении (подтверждение ACK) — можно выезжать',
  },
  {
    key: 'own_trip',
    label: 'В рейсе',
    dot: 'bg-emerald-500',
    tip: 'Рейс выполняется: машина на маршруте, события рейса пишутся в журнал',
  },
  {
    key: 'own_trip_done',
    label: 'Рейс выполнен',
    dot: 'bg-teal-500',
    tip: 'Основной груз выгружен у грузополучателя: машина освободилась в пункте выгрузки, документы догоняют; состав ещё не вернулся на базу',
  },
  {
    key: 'own_backhaul_search',
    label: 'Поиск заявки обратного маршрута',
    dot: 'bg-violet-500',
    tip: 'Обратный маршрут в работе: логист ищет заявку с грузом на бирже ATI.SU (машина ждёт обратную загрузку) либо плечо обратки уже назначено и выполняется',
  },
  {
    key: 'own_backhaul_done',
    label: 'Обратная заявка выполнена',
    dot: 'bg-violet-600',
    tip: 'Обратное плечо с грузом закрыто: заявка с биржи выполнена, состав добирается до базы АЭМЗ',
  },
]

/** Нижняя ветка — ПРИВЛЁЧЁННЫЙ транспорт (стрелка вниз): 5 узлов */
export const UNIFIED_ATTRACTED: UnifiedNode[] = [
  {
    key: 'at_market',
    label: 'Торги',
    dot: 'bg-sky-500',
    tip: 'Заявка опубликована на площадке: торги на понижение ставки',
  },
  {
    key: 'at_selected',
    label: 'Перевозчик выбран',
    dot: 'bg-violet-500',
    tip: 'Победитель торгов определён — по лучшей ставке на понижение',
  },
  {
    key: 'at_docs',
    label: 'Документы',
    dot: 'bg-amber-500',
    tip: 'Документы экипажа загружаются и проверяются: нейросеть + сверка логиста',
  },
  {
    key: 'at_confirmed',
    label: 'Подтверждено',
    dot: 'bg-emerald-500',
    tip: 'Заявка подтверждена: пропуск оформлен, рейс готов к выполнению',
  },
  {
    key: 'at_trip',
    label: 'Рейс',
    dot: 'bg-emerald-600',
    tip: 'Рейс выполняется: исполнитель на маршруте, статус «Рейс выполняется»',
  },
]

/** Общий финал обеих веток */
export const UNIFIED_END: UnifiedNode[] = [
  {
    key: 'done',
    label: 'Выполнено',
    dot: 'bg-teal-600',
    tip: 'Рейс выполнен: документы закрыты, заявка завершена',
  },
  {
    key: 'archive',
    label: 'Архив',
    dot: 'bg-slate-500',
    tip: 'Заявка в архиве платформы: история сохранена, доступ — по правам',
  },
]

/** Где заказ на ромбовой схеме */
export interface UnifiedPosition {
  /** грань ромба, в которую ушла заявка: own — верхняя, attracted — нижняя;
   *  pending — ещё в очереди «АЭМЗ потока», развилка впереди */
  rail: 'own' | 'attracted' | 'pending'
  /** индекс ТЕКУЩЕГО узла своей ветки (0..n-1); -1 — до ветки ещё не дошла (черновик) */
  railStage: number
  /** финал: 0 — «Выполнено» текущий, 1 — «Архив» текущий; -1 — финал не достигнут */
  endStage: number
  /** застряла: карантин (янтарный пульс) или черновик (серый) — текущий узел подсвечивается */
  stuck?: 'QUARANTINE' | 'DRAFT' | null
}

/** Заявка «АЭМЗ потока» (IntakeDTO.status): pending — ждёт распределения (развилка впереди);
 *  attracted/own — уже ушла в работу (в списке статусов такие не показываются: живут там). */
export function unifiedPositionOfIntake(status: string): UnifiedPosition {
  const rail = status === 'own' ? 'own' : status === 'attracted' ? 'attracted' : 'pending'
  return { rail, railStage: -1, endStage: -1 }
}

/** Заявка ПРИВЛЁЧЁННОГО транспорта (RequestStatus) на нижней грани ромба */
export function unifiedPositionOfRequest(status: string): UnifiedPosition {
  switch (status) {
    case 'DRAFT':
      return { rail: 'attracted', railStage: -1, endStage: -1, stuck: 'DRAFT' }
    case 'PUBLISHED':
      return { rail: 'attracted', railStage: 0, endStage: -1 }
    case 'AWARDED':
      return { rail: 'attracted', railStage: 1, endStage: -1 }
    case 'DOCS_REVIEW':
    case 'AT_LOGIST':
      return { rail: 'attracted', railStage: 2, endStage: -1 }
    case 'QUARANTINE':
      return { rail: 'attracted', railStage: 2, endStage: -1, stuck: 'QUARANTINE' }
    case 'CONFIRMED':
      return { rail: 'attracted', railStage: 4, endStage: -1 }
    case 'CLOSED':
      return { rail: 'attracted', railStage: 4, endStage: 0 }
    case 'DELETED':
      return { rail: 'attracted', railStage: 4, endStage: 1 }
    default:
      return { rail: 'attracted', railStage: -1, endStage: -1 }
  }
}

/** Рейс собственного парка на верхней грани ромба — позиция по САМОМУ РЕЙСУ
 *  (раздел «Исполнение рейсов»): назначен состав → подтвердил → в рейсе →
 *  фазы обратного маршрута → финал. Без заказа: у рейса своя лестница плеч. */
export function unifiedPositionOfTrip(trip: {
  status: string
  ackStatus?: string | null
  waitingReturn?: boolean
  legs: { type: string; status: string }[]
}): UnifiedPosition {
  const closed = (l: { status: string }): boolean => l.status === 'completed' || l.status === 'cancelled'
  if (trip.status === 'completed') return { rail: 'own', railStage: 6, endStage: 0 }
  if (trip.status === 'cancelled') return { rail: 'own', railStage: 6, endStage: 1 }
  const legs = trip.legs ?? []
  const returns = legs.filter((l) => l.type === 'return')
  if (returns.some((l) => l.status === 'completed')) {
    // обратный груз закрыт, рейс ещё жив — состав добирается до базы
    return { rail: 'own', railStage: 6, endStage: -1 }
  }
  const moving = legs.some((l) =>
    ['en_route_to_loading', 'at_loading', 'loaded', 'en_route', 'at_unloading'].includes(l.status),
  )
  if (moving) return { rail: 'own', railStage: 3, endStage: -1 }
  const mainDone = legs.filter((l) => l.type !== 'return').some((l) => l.status === 'unloaded' || closed(l))
  const returnOpen = returns.some((l) => !closed(l))
  if (mainDone && (returnOpen || trip.waitingReturn)) return { rail: 'own', railStage: 5, endStage: -1 }
  if (mainDone) return { rail: 'own', railStage: 4, endStage: -1 }
  // до выезда: подтверждение водителя решает, пройден ли узел ACK
  return { rail: 'own', railStage: trip.ackStatus === 'acknowledged' ? 2 : 1, endStage: -1 }
}

/** Заказ СОБСТВЕННОГО парка (OrderDisplayStatus + подтверждение водителя рейса):
 *  фазы обратного маршрута (trip_done → backhaul_search → backhaul_done) —
 *  узлы 4–6 верхней ветки, финал «Выполнено» — как раньше */
export function unifiedPositionOfOwnOrder(
  display: string,
  ackStatus?: string | null,
): UnifiedPosition {
  switch (display) {
    case 'new':
      return { rail: 'own', railStage: 0, endStage: -1 }
    case 'planned':
      // подтверждение водителя (ACK): ожидается — стоим на «Состав назначен»,
      // получено — узел пройден, ждём начала рейса
      return { rail: 'own', railStage: ackStatus === 'acknowledged' ? 2 : 1, endStage: -1 }
    case 'in_trip':
      return { rail: 'own', railStage: 3, endStage: -1 }
    case 'trip_done':
      return { rail: 'own', railStage: 4, endStage: -1 }
    case 'backhaul_search':
      return { rail: 'own', railStage: 5, endStage: -1 }
    case 'backhaul_done':
      return { rail: 'own', railStage: 6, endStage: -1 }
    case 'done':
      return { rail: 'own', railStage: 6, endStage: 0 }
    default:
      return { rail: 'own', railStage: 0, endStage: -1 }
  }
}
