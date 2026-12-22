/**
 * ЕДИНАЯ СИСТЕМА СТАТУСОВ — РОМБОВАЯ СХЕМА (Task: статусы заказов по датам).
 *
 * Трек перестал быть прямой линией из восьми «общих» этапов: от «Заявки» линии
 * РАСХОДЯТСЯ ДВУМЯ ДИАГОНАЛЯМИ РОМБОМ, и у каждой грани — свои узлы:
 *
 *            верхняя грань, стрелка ↑ — СОБСТВЕННЫЙ транспорт парка АЭМЗ
 *   Заявка ─╦─► Подбор экипажа → Экипаж назначен → Задание принято → В пути ─╫─►
 *           ║   → Выгружен → Поиск обратной загрузки → Обратная загрузка ──┤
 *           ║     выполнена                                                    │
 *           ╚─► На тендере → Перевозчик выбран → Договор оформляется ─────┤
 *           ║   → Исполнитель назначен → В пути                               │
 *            нижняя грань, стрелка ↓ — ПРИВЛЁЧННЫЙ транспорт (площадка заявок)
 *
 *   … обе грани сходятся ромбом в общий финал: Закрыт → Архив.
 *
 * ЕДИНЫЙ ВИД СО СПРАВОЧНИКОМ 10–97 (unified-codes.ts): каждый узел несёт КОД
 * справочника, подпись и цвет — те же, что в шапках-фильтрах и чипах реестров;
 * ромб — процессная иллюстрация числового справочника, оба словаря говорят
 * одними словами и красками. Узлов у грани меньше, чем кодов у ветки
 * (30–31 подбор читается одним узлом, исполнение 55–75 — узлом «В пути»):
 * ромб показывает суть фазы, точный код — в подсказке узла.
 */

/** Узел ромбовой схемы */
export interface UnifiedNode {
  /** ключ узла (иконки/подсказки) */
  key: string
  /** код единого справочника (unified-codes.ts); null — служебный узел (Архив) */
  code: number | null
  /** подпись узла — единая, из справочника кодов */
  label: string
  /** цвет круга узла — единый, из справочника кодов (tailwind bg-*) */
  dot: string
  /** подсказка при наведении */
  tip: string
}

/** Общий старт: заявка пришла в «АЭМЗ поток» и ждёт распределения (код 10) */
export const UNIFIED_START: UnifiedNode = {
  key: 'intake',
  code: 10,
  label: 'Заявка',
  dot: 'bg-violet-500',
  tip: 'Заявка поступила в «АЭМЗ поток» (из 1С, файла или вручную) и ждёт распределения логистом',
}

/** Верхняя ветка — СОБСТВЕННЫЙ транспорт (стрелка вверх): 7 узлов,
 *  названия/цвета/коды — из справочника 10–97. После «В пути» — фазы
 *  обратного маршрута (коды 81/82): «Выгружен» (80) → «Поиск обратной
 *  загрузки» (81) → «Обратная загрузка выполнена» (82) — и лишь затем
 *  общий финал «Закрыт» (95). */
export const UNIFIED_OWN: UnifiedNode[] = [
  {
    key: 'own_new',
    code: 30,
    label: 'Подбор экипажа',
    dot: 'bg-sky-500',
    tip: 'Заказ ждёт назначения водителя и техники (код 30); состав назначается прямо из заказа',
  },
  {
    key: 'own_crew',
    code: 31,
    label: 'Экипаж назначен',
    dot: 'bg-sky-600',
    tip: 'Водитель и техника закреплены за заказом (код 31); задание уходит в приложение водителя',
  },
  {
    key: 'own_ack',
    code: 33,
    label: 'Задание принято',
    dot: 'bg-teal-500',
    tip: 'Водитель подтвердил рейс в приложении (код 33) — можно выезжать',
  },
  {
    key: 'own_trip',
    code: 70,
    label: 'В пути',
    dot: 'bg-emerald-500',
    tip: 'Рейс выполняется: машина на маршруте (код 70; фазы 55–75 — подача, погрузка, в пути, выгрузка)',
  },
  {
    key: 'own_trip_done',
    code: 80,
    label: 'Выгружен',
    dot: 'bg-teal-600',
    tip: 'Основной груз выгружен у грузополучателя (код 80): машина освободилась, документы догоняют; состав ещё не вернулся на базу',
  },
  {
    key: 'own_backhaul_search',
    code: 81,
    label: 'Поиск обратной загрузки',
    dot: 'bg-violet-500',
    tip: 'Обратный маршрут в работе (код 81): логист ищет заявку с грузом на бирже ATI.SU либо плечо обратки уже выполняется',
  },
  {
    key: 'own_backhaul_done',
    code: 82,
    label: 'Обратная загрузка выполнена',
    dot: 'bg-violet-600',
    tip: 'Обратное плечо с грузом закрыто (код 82): заявка с биржи выполнена, состав добирается до базы АЭМЗ',
  },
]

/** Нижняя ветка — ПРИВЛЁЧЁННЫЙ транспорт (стрелка вниз): 5 узлов,
 *  названия/цвета/коды — из справочника 10–97 (40-я серия + исполнение) */
export const UNIFIED_ATTRACTED: UnifiedNode[] = [
  {
    key: 'at_market',
    code: 40,
    label: 'На тендере',
    dot: 'bg-amber-500',
    tip: 'Заявка опубликована на площадке (код 40): торги на понижение ставки или закрытые ставки',
  },
  {
    key: 'at_selected',
    code: 41,
    label: 'Перевозчик выбран',
    dot: 'bg-orange-500',
    tip: 'Победитель торгов определён (код 41) — по лучшей ставке на понижение',
  },
  {
    key: 'at_docs',
    code: 42,
    label: 'Договор оформляется',
    dot: 'bg-violet-500',
    tip: 'Документы оформляются (код 42): заявка-договор, загрузка и проверка документов экипажа',
  },
  {
    key: 'at_confirmed',
    code: 50,
    label: 'Исполнитель назначен',
    dot: 'bg-emerald-600',
    tip: 'Точка схождения веток (код 50): исполнитель обязался выполнить заказ — назад только срыв/отмена с новым поколением',
  },
  {
    key: 'at_trip',
    code: 70,
    label: 'В пути',
    dot: 'bg-emerald-500',
    tip: 'Рейс выполняется (код 70): исполнитель на маршруте',
  },
]

/** Общий финал обеих веток: Закрыт (код 95) → Архив (история, не статус) */
export const UNIFIED_END: UnifiedNode[] = [
  {
    key: 'done',
    code: 95,
    label: 'Закрыт',
    dot: 'bg-slate-600',
    tip: 'Заказ выполнен и закрыт (код 95). Терминальный статус',
  },
  {
    key: 'archive',
    code: null,
    label: 'Архив',
    dot: 'bg-slate-500',
    tip: 'Заявка в архиве платформы: история сохранена, доступ — по правам (не статус, а хранение)',
  },
]

/** Где заказ на ромбовой схеме */
export interface UnifiedPosition {
  /** грань ромба, в которую ушла заявка: own — верхняя, attracted — нижняя;
   *  pending — ещё в очереди «АЭМЗ потока», развилка впереди */
  rail: 'own' | 'attracted' | 'pending'
  /** индекс ТЕКУЩЕГО узла своей ветки (0..n-1); -1 — до ветки ещё не дошла (черновик) */
  railStage: number
  /** финал: 0 — «Закрыт» текущий, 1 — «Архив» текущий; -1 — финал не достигнут */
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
      // подтверждение водителя (ACK): ожидается — стоим на «Экипаж назначен» (31),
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
