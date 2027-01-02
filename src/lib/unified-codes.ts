/**
 * ЕДИНАЯ СИСТЕМА СТАТУСОВ АЭМЗ ПОТОК — ЧИСЛОВОЙ СПРАВОЧНИК (согласованная модель).
 *
 * Позвоночник + две ветки + черновик + поколения заказов + претензионный слой
 * + резерв планирования. Код = позиция в общем справочнике: по нему любой
 * участник платформы (логист, диспетчер, перевозчик, 1С) понимает, где заказ,
 * без расшифровки внутренних статусов разделов.
 *
 * ЗОНЫ КОДОВ (устойчивы, не перенумеровываются):
 *   1x — приём и парковка: 10 НОВЫЙ (заявка в очереди потока), 15 ЧЕРНОВИК;
 *   2x — распределение и поиск: 20 РАСПРЕДЕЛЁН + резерв 21–29 под планирование
 *        (модуль вернётся — встанет между 20 и ветками без перенумерации);
 *   3x — ветка СОБСТВЕННЫЙ транспорт: 30–33;
 *   4x — ветка ПРИВЛЕЧЁННЫЙ транспорт: 40–42;
 *   5x–9x — исполнение и закрытие (общие для обеих веток): 50–95;
 *        81/82 — фазы обратного маршрута собственного парка (обратка
 *        ищется на бирже → доставлена, состав возвращается на базу);
 *   96/97 — терминальные: путь заказа закончен навсегда.
 *
 * ПРИНЦИП (согласован, зафиксирован прогонами модели):
 *   пока исполнение не началось (до 50) — заказ можно реанимировать
 *   (черновик → перераспределение, способ можно сменить);
 *   после 50 — только терминальный статус и НОВОЕ ПОКОЛЕНИЕ заказа
 *   (parent_id, generation+1), заявка 1С возвращается в очередь.
 */

// ─────────────────────────────────────────────────────────────────────────
// 1. СПРАВОЧНИК КОДОВ
// ─────────────────────────────────────────────────────────────────────────

export type UnifiedTrackKind = 'own' | 'attracted'

export interface UnifiedStatusMeta {
  /** код справочника */
  code: number
  /** подпись в интерфейсе */
  label: string
  /** короткая подпись для чипа */
  short: string
  /** зона справочника: 1 | 2 | 3 | 4 | 5 | 9 */
  zone: 1 | 2 | 3 | 4 | 5 | 9
  /** ветка, если статус принадлежит одной ветке исполнения */
  track: UnifiedTrackKind | null
  /** цвет точки/чипа (tailwind bg-*) */
  dot: string
  /** бейдж чипа (tailwind) */
  badge: string
  /** подсказка */
  tip: string
}

export const U10: UnifiedStatusMeta = {
  code: 10, label: 'Новый', short: 'Новый', zone: 1, track: null,
  dot: 'bg-violet-500', badge: 'bg-violet-100 text-violet-800 border-violet-200',
  tip: 'Заявка принята в «АЭМЗ поток» и ждёт распределения логистом',
}
export const U15: UnifiedStatusMeta = {
  code: 15, label: 'Черновик', short: 'Черновик', zone: 1, track: null,
  dot: 'bg-slate-400', badge: 'bg-slate-100 text-slate-600 border-dashed border-slate-300',
  tip: 'Заказ припаркован в черновике: способ исполнения можно сменить, заказ жив',
}
export const U20: UnifiedStatusMeta = {
  code: 20, label: 'Распределён', short: 'Распределён', zone: 2, track: null,
  dot: 'bg-indigo-500', badge: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  tip: 'Способ исполнения выбран (собственный или привлечённый транспорт)',
}

export const U30: UnifiedStatusMeta = {
  code: 30, label: 'Подбор экипажа', short: 'Подбор', zone: 3, track: 'own',
  dot: 'bg-sky-500', badge: 'bg-sky-100 text-sky-800 border-sky-200',
  tip: 'Собственный транспорт: заказ ждёт назначения водителя и техники',
}
export const U31: UnifiedStatusMeta = {
  code: 31, label: 'Экипаж назначен', short: 'Экипаж', zone: 3, track: 'own',
  dot: 'bg-sky-600', badge: 'bg-sky-100 text-sky-800 border-sky-200',
  tip: 'Водитель и техника закреплены за заказом',
}
export const U32: UnifiedStatusMeta = {
  code: 32, label: 'Задание отправлено', short: 'Отправлено', zone: 3, track: 'own',
  dot: 'bg-blue-600', badge: 'bg-blue-100 text-blue-800 border-blue-200',
  tip: 'Задание ушло в приложение водителя, ждём подтверждения',
}
export const U33: UnifiedStatusMeta = {
  code: 33, label: 'Задание принято', short: 'Принято', zone: 3, track: 'own',
  dot: 'bg-teal-500', badge: 'bg-teal-100 text-teal-800 border-teal-200',
  tip: 'Водитель подтвердил рейс в приложении',
}

export const U40: UnifiedStatusMeta = {
  code: 40, label: 'На тендере', short: 'Тендер', zone: 4, track: 'attracted',
  dot: 'bg-amber-500', badge: 'bg-amber-100 text-amber-800 border-amber-200',
  tip: 'Привлечённый транспорт: заявка на торгах площадки',
}
export const U41: UnifiedStatusMeta = {
  code: 41, label: 'Перевозчик выбран', short: 'Выбран', zone: 4, track: 'attracted',
  dot: 'bg-orange-500', badge: 'bg-orange-100 text-orange-800 border-orange-200',
  tip: 'Победитель торгов определён (или прямое предложение принято)',
}
export const U42: UnifiedStatusMeta = {
  code: 42, label: 'Договор оформляется', short: 'Договор', zone: 4, track: 'attracted',
  dot: 'bg-violet-500', badge: 'bg-violet-100 text-violet-800 border-violet-200',
  tip: 'Документы оформляются: заявка-договор, сверка экипажа',
}

export const U50: UnifiedStatusMeta = {
  code: 50, label: 'Исполнитель назначен', short: 'Назначен', zone: 5, track: null,
  dot: 'bg-emerald-600', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Точка схождения веток: исполнитель обязался выполнить заказ. Назад — только срыв/отмена с новым поколением',
}
export const U55: UnifiedStatusMeta = {
  code: 55, label: 'Подача ТС', short: 'Подача', zone: 5, track: null,
  dot: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Машина подаётся под погрузку',
}
export const U60: UnifiedStatusMeta = {
  code: 60, label: 'Погрузка', short: 'Погрузка', zone: 5, track: null,
  dot: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Машина на погрузке',
}
export const U65: UnifiedStatusMeta = {
  code: 65, label: 'Погружен', short: 'Погружен', zone: 5, track: null,
  dot: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Груз погружен, документы погрузки оформляются',
}
export const U70: UnifiedStatusMeta = {
  code: 70, label: 'В пути', short: 'В пути', zone: 5, track: null,
  dot: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Рейс выполняется: машина на маршруте',
}
export const U75: UnifiedStatusMeta = {
  code: 75, label: 'Выгрузка', short: 'Выгрузка', zone: 5, track: null,
  dot: 'bg-emerald-500', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  tip: 'Машина на выгрузке',
}
export const U80: UnifiedStatusMeta = {
  code: 80, label: 'Выгружен', short: 'Выгружен', zone: 5, track: null,
  dot: 'bg-teal-600', badge: 'bg-teal-100 text-teal-800 border-teal-200',
  tip: 'Груз выгружен, машина освободилась',
}
export const U81: UnifiedStatusMeta = {
  code: 81, label: 'Поиск обратной загрузки', short: 'Обратка: поиск', zone: 5, track: 'own',
  dot: 'bg-violet-500', badge: 'bg-violet-100 text-violet-800 border-violet-200',
  tip: 'Основной груз выгружен: логист ищет обратную загрузку на бирже ATI.SU (машина ждёт) либо плечо обратки уже назначено и выполняется',
}
export const U82: UnifiedStatusMeta = {
  code: 82, label: 'Обратная загрузка выполнена', short: 'Обратка: доставлена', zone: 5, track: 'own',
  dot: 'bg-violet-600', badge: 'bg-violet-200 text-violet-800 border-violet-300',
  tip: 'Плечо обратного груза закрыто: заявка с биржи выполнена, состав добирается до базы АЭМЗ',
}
export const U90: UnifiedStatusMeta = {
  code: 90, label: 'Документы и сверка', short: 'Документы', zone: 5, track: null,
  dot: 'bg-teal-600', badge: 'bg-teal-100 text-teal-800 border-teal-200',
  tip: 'Закрывающие документы собираются, сверка с исполнителем',
}
export const U95: UnifiedStatusMeta = {
  code: 95, label: 'Закрыт', short: 'Закрыт', zone: 5, track: null,
  dot: 'bg-slate-600', badge: 'bg-slate-200 text-slate-700 border-slate-300',
  tip: 'Заказ выполнен и закрыт. Терминальный статус',
}

export const U96: UnifiedStatusMeta = {
  code: 96, label: 'Сорван', short: 'Сорван', zone: 9, track: null,
  dot: 'bg-red-600', badge: 'bg-red-100 text-red-800 border-red-200',
  tip: 'Исполнитель не выполнил обязательства. Все действия внутри заказа откатаны, заявка 1С вернулась в очередь — создастся новое поколение заказа',
}
export const U97: UnifiedStatusMeta = {
  code: 97, label: 'Отменён', short: 'Отменён', zone: 9, track: null,
  dot: 'bg-red-400', badge: 'bg-red-50 text-red-700 border-red-200',
  tip: 'Отмена по нашей стороне или у заказчика. Терминальный статус; заявка возвращается в очередь, если причина — проблема исполнения',
}

/** Полный справочник */
export const UNIFIED_STATUSES: Record<number, UnifiedStatusMeta> = Object.fromEntries(
  [U10, U15, U20, U30, U31, U32, U33, U40, U41, U42, U50, U55, U60, U65, U70, U75, U80, U81, U82, U90, U95, U96, U97]
    .map((s) => [s.code, s]),
) as Record<number, UnifiedStatusMeta>

/** Терминальные коды: путь заказа закончен, выходов нет */
export const UNIFIED_TERMINAL = new Set<number>([95, 96, 97])

/** Резерв зоны 2x под планирование (21–29): модуль вернётся без перенумерации */
export const UNIFIED_PLANNING_RESERVE = { from: 21, to: 29, suggestedCode: 25 }

/** Живые коды (не терминальные) */
export const UNIFIED_LIVE = new Set<number>(
  Object.keys(UNIFIED_STATUSES).map(Number).filter((c) => !UNIFIED_TERMINAL.has(c)),
)

/** Коды после точки невозврата 50: срыв возможен только отсюда
 *  (81/82 — фазы обратного маршрута собственного парка) */
export const UNIFIED_AFTER_50 = new Set<number>([50, 55, 60, 65, 70, 75, 80, 81, 82, 90])

// ─────────────────────────────────────────────────────────────────────────
// 2. ПЕРЕХОДЫ (машина состояний; включает четыре зазора из прогона модели)
// ─────────────────────────────────────────────────────────────────────────

/** Разрешённые переходы «from>to» */
export const UNIFIED_TRANSITIONS: ReadonlySet<string> = new Set([
  // приём и парковка
  '10>20', '10>15',
  // выход из черновика: перераспределение (способ можно сменить) или отмена
  '15>20', '15>97',
  // распределение
  '20>30', '20>40', '20>97',
  // ветка собственный: вперёд + петли отклонения (33→30 — водитель отклонил;
  // зазоры модели: 31→30, 32→30 — экипаж отвалился до принятия задания)
  '30>31', '31>32', '32>33', '33>50', '33>30', '31>30', '32>30',
  // ветка привлечённый: вперёд + провал тендера в черновик +
  // зазоры модели: 41→15, 42→15 — перевозчик выбран, но договор не подписал
  '40>41', '40>15', '41>42', '42>50', '41>15', '42>15',
  // исполнение; 81/82 — фазы обратного маршрута (обратка ищется/выполняется/
  // доставлена); без обратки — сразу 80>90; если обратку не нашли (порожний
  // возврат) — 81>90
  '50>55', '55>60', '60>65', '65>70', '70>75', '75>80',
  '80>81', '80>82', '80>90', '81>82', '81>90', '82>90', '90>95',
  // срыв — только после 50 (исполнитель назначен и не выполнил обязательства)
  ...[...UNIFIED_AFTER_50].map((s) => `${s}>96`),
  // отмена — из любой живой точки
  ...[...UNIFIED_LIVE].map((s) => `${s}>97`),
])

/** Проверка перехода; при запрете — человекочитаемая причина */
export function unifiedCanTransition(from: number, to: number): { ok: boolean; why: string } {
  if (!(from in UNIFIED_STATUSES)) return { ok: false, why: `неизвестный исходный код ${from}` }
  if (!(to in UNIFIED_STATUSES)) return { ok: false, why: `неизвестный целевой код ${to}` }
  if (UNIFIED_TERMINAL.has(from)) {
    return { ok: false, why: `код ${from} (${UNIFIED_STATUSES[from].label}) терминальный — выходов нет; заявка в очереди создаст новое поколение заказа` }
  }
  if (UNIFIED_TRANSITIONS.has(`${from}>${to}`)) return { ok: true, why: '' }
  if (to === 96 && from < 50) {
    return { ok: false, why: 'срыв невозможен до 50: исполнитель ещё не назначен (до старта — черновик или отмена)' }
  }
  return { ok: false, why: `переход ${from}>${to} не входит в справочник` }
}

// ─────────────────────────────────────────────────────────────────────────
// 3. ПРЕТЕНЗИОННЫЙ СЛОЙ (не двигает основной статус)
// ─────────────────────────────────────────────────────────────────────────

export type ClaimState = 'R1' | 'R2' | 'R3' | 'R4'

export const CLAIM_META: Record<ClaimState, { label: string; badge: string; dot: string; tip: string }> = {
  R1: { label: 'Претензия выставлена', badge: 'bg-rose-100 text-rose-800 border-rose-200', dot: 'bg-rose-500', tip: 'Претензия исполнителю выставлена' },
  R2: { label: 'Претензия в работе', badge: 'bg-amber-100 text-amber-800 border-amber-200', dot: 'bg-amber-500', tip: 'Претензия в работе у исполнителя' },
  R3: { label: 'Претензия удовлетворена', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500', tip: 'Претензия удовлетворена' },
  R4: { label: 'Претензия отклонена', badge: 'bg-slate-200 text-slate-600 border-slate-300', dot: 'bg-slate-400', tip: 'Претензия отклонена' },
}

/** Развитие слоя: выставлена → в работе → удовлетворена | отклонена */
export const CLAIM_NEXT: Record<ClaimState | 'none', ClaimState[]> = {
  none: ['R1'],
  R1: ['R2'],
  R2: ['R3', 'R4'],
  R3: [],
  R4: [],
}

/** Слой доступен только на терминальных статусах; пусто = норма */
export function claimAllowed(code: number): boolean {
  return UNIFIED_TERMINAL.has(code)
}

// ─────────────────────────────────────────────────────────────────────────
// 4. ПРИЧИНЫ: черновика, отмены (с классом возврата заявки), срыва
// ─────────────────────────────────────────────────────────────────────────

/** Класс причины отмены решает судьбу заявки 1С (правило из прогона модели:
 *  возврат привязан к ПРИЧИНЕ, а не к этапу) */
export type CancelClass = 'need_gone' | 'execution_problem'

export interface CancelReasonMeta {
  label: string
  /** need_gone — потребность исчезла (заявка НЕ возвращается в очередь);
   *  execution_problem — проблема исполнения (возврат в очередь + новое поколение) */
  cls: CancelClass
}

export const CANCEL_REASONS: Record<string, CancelReasonMeta> = {
  // класс «потребность исчезла» — заявка не возвращается
  need_gone: { label: 'Потребность исчезла', cls: 'need_gone' },
  client_cancelled: { label: 'Отменил заказчик', cls: 'need_gone' },
  duplicate: { label: 'Дубликат заявки', cls: 'need_gone' },
  wrong_data: { label: 'Ошибка в данных заявки', cls: 'need_gone' },
  // класс «проблема исполнения» — заявка возвращается в очередь
  in_transit: { label: 'Отмена в пути', cls: 'execution_problem' },
  reschedule: { label: 'Перенос срока рейса', cls: 'execution_problem' },
  crew_unavailable: { label: 'Экипаж недоступен', cls: 'execution_problem' },
  docs_failed: { label: 'Документы не сошлись', cls: 'execution_problem' },
}

export const CANCEL_REASON_KEYS = Object.keys(CANCEL_REASONS)

/** Причины срыва (96) — всегда класс «проблема исполнения»: заявка в очередь */
export const TEAR_REASONS: Record<string, string> = {
  no_show: 'Не вышел на подачу',
  refused_trip: 'Отказался от рейса',
  vehicle_broken: 'Поломка ТС',
  driver_sick: 'Водитель недоступен',
  docs_refused: 'Не оформил документы',
}

/** Метка причины черновика (почему заказ стоит) */
export const DRAFT_REASONS: Record<string, string> = {
  not_filled: 'Ещё не заполнен',
  tender_no_carrier: 'Тендер без результата: никто не взял',
  tender_overdue: 'Дата погрузки прошла',
  carrier_no_docs: 'Перевозчик не подписал договор',
  requeued: 'Вернулся из сорванного поколения',
}

/** Порог алерта диспетчеру по итерациям тендера (прогон модели: зазор 4) */
export const TENDER_ALERT_AT = 3

// ─────────────────────────────────────────────────────────────────────────
// 5. МАППИНГИ «платформенный статус → код справочника»
// ─────────────────────────────────────────────────────────────────────────

/** Очередь «АЭМЗ потока» (IntakeRequest.status) */
export function unifiedCodeOfIntake(status: string): number {
  // pending — заявка в очереди (код 10); attracted/own — распределена (20),
  // заказ живёт в своём разделе с кодом ветки
  if (status === 'pending') return 10
  return 20
}

/** Привлечённый транспорт (Request.status) */
export function unifiedCodeOfRequest(status: string): number {
  switch (status) {
    case 'DRAFT': return 15
    case 'PUBLISHED': return 40
    case 'AWARDED': return 41
    case 'DOCS_REVIEW': return 42
    case 'QUARANTINE': return 42 // договорный этап с приостановкой (бейдж карантина — из платформы)
    case 'AT_LOGIST': return 90
    case 'CONFIRMED': return 70
    case 'CLOSED': return 95
    case 'DELETED': return 97 // уточнение 96/97 — в слое UnifiedOrderState
    default: return 15
  }
}

/** Собственный транспорт: фаза плеча (Leg.status) → код исполнения */
export function unifiedCodeOfLeg(legStatus: string, tripDone: boolean): number {
  if (tripDone) return 95
  switch (legStatus) {
    case 'assigned': return 50
    case 'en_route_to_loading': return 55
    case 'at_loading': return 60
    case 'loaded': return 65
    case 'en_route': return 70
    case 'at_unloading': return 75
    case 'unloaded': return 80
    // закрытое плечо — груз доставлен и выгружен (не 50: фикс резолвера)
    case 'completed': return 80
    default: return 50
  }
}

/** Фаза обратного маршрута собственного парка (коды 81/82): вычисляется
 *  по плечам рейса — как orderDisplayStatus, но в терминах справочника.
 *    'search' — основной груз выгружен, обратка ищется (waitingReturn:
 *              машина ждёт на выгрузке) либо плечо обратки назначено
 *              и выполняется;
 *    'done'   — плечо обратного груза ЗАВЕРШЕНО (заявка с биржи
 *              выполнена), состав добирается до базы;
 *    null     — обратки нет (80 Выгружен) либо исполнение ещё не дошло до неё.
 *  Отменённая обратка — НЕ «выполнена»: плечо сняли → машина снова
 *  в поиске (waitingReturn, зеркалит orderDisplayStatus). */
export function unifiedBackhaulPhase(
  tripStatus: string | null | undefined,
  mainLegStatus: string | null | undefined,
  waitingReturn: boolean | null | undefined,
  returnLegStatuses: readonly string[],
): 'search' | 'done' | null {
  if (!tripStatus || tripStatus === 'completed' || tripStatus === 'cancelled') return null
  const mainDone = mainLegStatus === 'unloaded' || mainLegStatus === 'completed'
  if (!mainDone) return null
  const done = returnLegStatuses.some((s) => s === 'completed')
  const open = returnLegStatuses.some((s) => s !== 'completed' && s !== 'cancelled')
  if (done) return 'done'
  if (open || waitingReturn) return 'search'
  return null
}

/**
 * Собственный транспорт (DispatchOrder + Trip): код по фазам диспетчерской.
 *  30 — заказ без рейса (подбор экипажа);
 *  31 — переходный (назначение = мгновенная отправка в приложение);
 *  32 — рейс создан, задание в приложении, водитель ещё не подтвердил;
 *  33 — водитель подтвердил задание (ack);
 *  30 — ack=problem: водитель отклонил — петля на подбор (согласованный зазор);
 *  50–80 — по фазе плеча;
 *  81/82 — фазы обратного маршрута (плечи обратки / waitingReturn);
 *  95 — рейс закрыт целиком.
 */
export function unifiedCodeOfOwnOrder(
  orderStatus: string,
  tripStatus: string | null | undefined,
  ackStatus: string | null | undefined,
  legStatus: string | null | undefined,
  tripDone: boolean,
  backhaul: 'search' | 'done' | null = null,
): number {
  if (tripDone) return 95
  if (!tripStatus || tripStatus === 'draft') {
    return orderStatus === 'new' || orderStatus === 'ready_to_plan' ? 30 : 30
  }
  if (tripStatus === 'cancelled') return 30 // рейс снят — заказ вернулся на подбор
  if (ackStatus === 'problem') return 30 // петля: водитель отклонил задание
  // фазы обратного маршрута — после выгрузки основного груза (81/82)
  if (backhaul === 'done') return 82
  if (backhaul === 'search') return 81
  if (ackStatus === 'pending') return 32 // задание отправлено, ждём подтверждения
  // ackStatus === 'acknowledged' — задание принято
  if (legStatus) {
    const byLeg = unifiedCodeOfLeg(legStatus, false)
    if (byLeg > 50) return byLeg // 55+ — исполнение по факту плеча
    return 50 // плечо назначено = исполнитель назначен (точка схождения)
  }
  return 33
}

// ─────────────────────────────────────────────────────────────────────────
// 6. ПОЗВОНОЧНИК ДЛЯ UI (порядок узлов с кодами)
// ─────────────────────────────────────────────────────────────────────────

export interface SpineNode { code: number; label: string; dot: string }

/** Общий позвоночник до схождения (обе ветки) */
export const SPINE_HEAD: SpineNode[] = [
  { code: 10, label: U10.label, dot: U10.dot },
  { code: 20, label: U20.label, dot: U20.dot },
]

/** Ветка собственный транспорт (3x) */
export const SPINE_OWN: SpineNode[] = [U30, U31, U32, U33].map((s) => ({ code: s.code, label: s.label, dot: s.dot }))

/** Ветка привлечённый транспорт (4x) */
export const SPINE_ATTRACTED: SpineNode[] = [U40, U41, U42].map((s) => ({ code: s.code, label: s.label, dot: s.dot }))

/** Исполнение и закрытие (5x–9x); 81/82 — фазы обратного маршрута */
export const SPINE_TAIL: SpineNode[] = [U50, U55, U60, U65, U70, U75, U80, U81, U82, U90, U95].map((s) => ({ code: s.code, label: s.label, dot: s.dot }))

/** Терминальные (показываются вместо хвоста при 96/97) */
export const SPINE_TERMINAL: SpineNode[] = [U96, U97].map((s) => ({ code: s.code, label: s.label, dot: s.dot }))

/** Подпись кода (короткая) */
export function unifiedShortLabel(code: number): string {
  return UNIFIED_STATUSES[code]?.short ?? String(code)
}
