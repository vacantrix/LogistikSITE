/**
 * Скоринг обраток ATI.SU (библиотека экономики обраток).
 *
 * Этап 2 отмечал кандидатов-обраток вручную и сортировал их по порожняку —
 * «ближе подъехать». Деньги не учитывались: обратка с нулевым порожняком,
 * но ставкой ниже себестоимости тихо съедала доход рейса. Этот модуль —
 * общий расчёт для списка кандидатов в инспекторе консоли «Планирование»
 * (scoreBackhaul) и матрицы «машина × груз» (proposeBackhauls — библиотечная
 * функция, из UI автоподбор снят: грузы для обраток ищутся на бирже ATI.SU
 * переходом, см. ati-link.ts): каждая пара «машина, ждущая обратку ×
 * груз ATI.SU в силе» получает экономику полного цикла.
 *
 * Модель (оценка — та же география, что весь расчёт консоли, км по центрам
 * городов; км самого плеча — из сделки, если биржа его знает):
 *
 *   БЕЗ ОБРАТКИ:  выгрузка ──порожняком──▶ база АЭМЗ                homeKm
 *   С ОБРАТКОЙ:   выгрузка ──порожняк──▶ погрузка ──гружёный──▶ выгрузка ──порожняк──▶ база
 *                       deadheadKm            dealKm                     returnKm
 *
 *   доп. пробег   extraKm = deadhead + deal + return − home
 *   чистый доход  netRub  = ставка − СЕБЕСТОИМОСТЬ_КМ × extraKm
 *   удельная      rubPerKm = ставка / (deadhead + deal + return)
 *
 * Предлагаются только пары, которые ОКУПАЮТСЯ (netRub > 0) и успевают к окну
 * погрузки; жадное назначение берёт самые доходные пары первыми — одна
 * обратка на машину (как черновик), одна сделка — одному составу.
 *
 * Чистый модуль без БД: работает и на сервере, и на клиенте — как planner.ts.
 */
import { BASE_POINT, kmBetween, PLAN, type DealPlanInfo, type PlanResult } from '@/lib/kontur/planner'

/** Себестоимость километра собственного тягача, ₽/км — порог окупаемости
 *  обратки: топливо ~12 ₽/км + ТО, резина, амортизация, доля водителя.
 *  Норматив редактируется здесь же, как PLAN в planner.ts. */
export const BACKHAUL_COST_RUB_KM = 45

/** Допуск на окно погрузки, ч: машина может приехать чуть позже начала
 *  окна (грузы на бирже обычно грузят весь день) — раньше этого не предлагаем */
const LATE_TOLERANCE_H = 2

const H = 3600000

/** Экономика пары «место освобождения × груз» — числа для ранжирования */
export type BackhaulScore = {
  /** порожняк от выгрузки до погрузки обратки, км */
  deadheadKm: number | null
  /** само плечо с грузом, км (из сделки; иначе по городам) */
  dealKm: number | null
  /** от выгрузки обратки до базы АЭМЗ, км */
  returnKm: number | null
  /** прямой порожняк до базы БЕЗ обратки (альтернатива), км */
  homeKm: number | null
  /** доп. пробег против возврата порожняком, км */
  extraKm: number | null
  /** «+₽ против порожняка»: ставка − себестоимость × доп. пробег */
  netRub: number | null
  /** удельная ставка полного цикла с обраткой, ₽/км */
  rubPerKm: number | null
  /** когда машина прибудет на погрузку обратки (null — не считается) */
  arriveAt: number | null
  /** успевает ли к окну погрузки */
  feasible: boolean
  /** почему расчёт не получился/не предложен */
  note: string | null
}

/** Пара «машина, ждущая обратку × груз ATI.SU» с экономикой — строка
 *  предложений (библиотечная функция; в UI автоподбор заменён переходом
 *  на биржу ATI.SU — ati-link.ts) */
export type BackhaulProposal = BackhaulScore & {
  vehicleId: string
  plate: string
  driverName: string | null
  tripId: string
  /** пункт, где состав освобождается (последняя выгрузка) */
  freesPoint: string | null
  /** момент освобождения */
  freesAt: number | null
  dealId: string
  from: string
  to: string
  cargo: string
  rate: number | null
  /** окно погрузки обратки (parseDealDate) */
  loadAt: number | null
}

type DealBrief = { from: string; to: string; km: number | null; rate: number | null }

/** Экономика одной пары: место/время освобождения × груз.
 *  null в полях — город не опознан или ставки нет; note объясняет. */
export function scoreBackhaul(
  freesPoint: string | null,
  freesAt: number | null,
  deal: DealBrief,
  loadAt: number | null,
  now: number,
  basePoint: string = BASE_POINT,
): BackhaulScore {
  const deadheadKm = freesPoint ? kmBetween(freesPoint, deal.from) : null
  const dealKm = deal.km ?? kmBetween(deal.from, deal.to)
  const returnKm = kmBetween(deal.to, basePoint)
  const homeKm = freesPoint ? kmBetween(freesPoint, basePoint) : null

  // прибытие на погрузку обратки: освобождение + ход порожняком
  const driveMs = deadheadKm != null ? Math.max(PLAN.MIN_DRIVE_H, deadheadKm / PLAN.AVG_SPEED_KMH) * H : null
  const arriveAt = freesAt != null && driveMs != null ? freesAt + driveMs : null
  const feasible =
    loadAt == null || arriveAt == null || loadAt >= arriveAt - LATE_TOLERANCE_H * H

  const kmAll = deadheadKm != null && dealKm != null && returnKm != null
    ? deadheadKm + dealKm + returnKm
    : null
  const extraKm = kmAll != null && homeKm != null ? kmAll - homeKm : null
  const netRub = deal.rate != null && extraKm != null ? deal.rate - BACKHAUL_COST_RUB_KM * extraKm : null
  const rubPerKm = deal.rate != null && kmAll != null && kmAll > 0 ? deal.rate / kmAll : null

  let note: string | null = null
  if (!freesPoint) note = 'пункт освобождения не опознан'
  else if (deadheadKm == null) note = 'погрузка обратки вне гео-справочника'
  else if (dealKm == null) note = 'плечо груза не известно'
  else if (!feasible) note = 'не успевает к окну погрузки'
  else if (deal.rate == null) note = 'ставка не указана'
  else if (netRub != null && netRub <= 0) note = 'не окупает доп. порожняк'

  return { deadheadKm, dealKm, returnKm, homeKm, extraKm, netRub, rubPerKm, arriveAt, feasible, note }
}

/** Пункт освобождения состава: последняя выгрузка цепочки рейса (план плеча
 *  уже известен консоли) — тот же источник, что подпись в пуле «после выгрузки в …» */
function rowFreesPoint(row: PlanResult['rows'][number]): string | null {
  const unload = row.events.filter((e) => e.kind === 'unload').slice(-1)[0]
  return unload?.toPoint ?? null
}

/** Матрица «ждущая машина × груз в силе», ранжированная по чистому доходу —
 *  библиотечная функция (из UI больше не вызывается: грузы для обраток ищутся
 *  на бирже ATI.SU переходом; экономика пар используется в инспекторе).
 *
 *  Жадное назначение: все окупающиеся и успевающие пары сортируются по
 *  netRub ↓ (при равенстве — порожняк ↑), каждая машина получает одну лучшую
 *  доступную обратку, каждая сделка уходит одному составу. Сколько машин
 *  ждут — столько и предложений (минус неокупающиеся).
 *
 *  takenVehicleIds/takenDealIds — уже в черновике: такие машины и сделки
 *  в новый матчинг не идут (у машины уже есть отмеченная обратка). */
export function proposeBackhauls(
  plan: PlanResult,
  vehicles: { id: string; plate: string }[],
  now: number,
  taken: { vehicleIds?: Set<string>; dealIds?: Set<string> } = {},
  basePoint: string = BASE_POINT,
): BackhaulProposal[] {
  const plateById = new Map(vehicles.map((v) => [v.id, v.plate]))
  const waitingRows = plan.rows.filter((r) => r.awaitingBackhaul && r.tripId)
  const eligible = plan.waitingDeals.filter((w) => w.deal.stage === 'full' && !taken.dealIds?.has(w.deal.id))

  type Pair = { row: PlanResult['rows'][number]; w: DealPlanInfo; score: BackhaulScore }
  const pairs: Pair[] = []
  for (const row of waitingRows) {
    if (taken.vehicleIds?.has(row.vehicleId)) continue
    const freesPoint = rowFreesPoint(row)
    const freesAt = row.freesAt
    for (const w of eligible) {
      const score = scoreBackhaul(freesPoint, freesAt, w.deal, w.loadAt, now, basePoint)
      if (!score.feasible) continue
      if (score.netRub == null || score.netRub <= 0) continue
      pairs.push({ row, w, score })
    }
  }

  // деньги первыми; при равных — короче порожняк, раньше погрузка
  pairs.sort(
    (a, b) =>
      (b.score.netRub ?? -Infinity) - (a.score.netRub ?? -Infinity) ||
      (a.score.deadheadKm ?? 9e9) - (b.score.deadheadKm ?? 9e9) ||
      (a.w.loadAt ?? Infinity) - (b.w.loadAt ?? Infinity),
  )

  const usedVehicles = new Set<string>()
  const usedDeals = new Set<string>()
  const proposals: BackhaulProposal[] = []
  for (const p of pairs) {
    if (usedVehicles.has(p.row.vehicleId) || usedDeals.has(p.w.deal.id)) continue
    usedVehicles.add(p.row.vehicleId)
    usedDeals.add(p.w.deal.id)
    proposals.push({
      vehicleId: p.row.vehicleId,
      plate: plateById.get(p.row.vehicleId) ?? (p.row.vehicleLabel.split(' · ')[1] ?? p.row.vehicleLabel),
      driverName: p.row.driverName,
      tripId: p.row.tripId!,
      freesPoint: rowFreesPoint(p.row),
      freesAt: p.row.freesAt,
      dealId: p.w.deal.id,
      from: p.w.deal.from,
      to: p.w.deal.to,
      cargo: p.w.deal.cargo,
      rate: p.w.deal.rate ?? null,
      loadAt: p.w.loadAt,
      ...p.score,
    })
  }
  return proposals
}
