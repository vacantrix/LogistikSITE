/**
 * Ядро живого отслеживания по маршруту: фильтрация GPS-фиксов, привязка
 * к полилинии маршрута (упрощённый map-matching) и детектор схода с
 * гистерезисом. Всё, что нужно для «приложение точно знает, где водитель,
 * и вовремя перестраивает путь».
 *
 * Методы (почему именно так):
 *
 * 1. ФИЛЬТРАЦИЯ ФИКСОВ. Браузерный GPS в кабине грузовика шумит: точность
 *    плавает 5–50 м, после холодного старта бывают выбросы на сотни метров.
 *    Отбраковываем фиксы с accuracy хуже порога и «телепорты» (скачок,
 *    подразумевающий скорость выше физически возможной).
 *
 * 2. ПРИВЯЗКА КОРИДОРОМ (snap-to-route). Искать ближайший сегмент по всему
 *    маршруту нельзя: на параллельных проезжих частях и самопересечениях
 *    позиция прыгает между «ветками», пройденное расстояние ходит ходуном.
 *    Поэтому от прошлого положения ищем сегменты только в коридоре
 *    «назад ≤150 м, вперёд ≤ 500 м + скорость×3 с» и штрафуем сегменты,
 *    чей азимут не совпадает с курсом приёмника. Позиция потеряна (туннель,
 *    пропадание фикса) — коридор пуст, делаем повторный глобальный поиск
 *    (re-lock).
 *
 * 3. ГИСТЕРЕЗИС СХОДА. Порог отклонения зависит от реальной точности GPS
 *    (хуже приёмник — выше порог), сход подтверждается несколькими фиксами
 *    подряд (или одним сильным выбросом), дрейф на месте (пробка, стоянка)
 *    сходом не считается, возврат на маршрут — тоже с подтверждением.
 *
 * 4. ЕДИНАЯ МЕТРИКА. Все дистанции (пройдено, осталось, до манёвра) —
 *    в метрах ВДОЛЬ ОДНОЙ полилинии, чтобы баннеры и голос не врали.
 *
 * Модуль НАМЕРЕННО самодостаточен (никаких импортов): его гоняют
 * юнит-тестами (scripts/test-nav-tracking.sh) на чистом node, без сборки
 * приложения. В перспективе маршрут будет приходить из 1С — движку всё
 * равно, лишь бы была полилиния coords + длина polyLenM.
 */

// ---------------------------------------------------------------------------
// геометрия (локальные метры, equirectangular — для городских дистанций
// точности ~0,1% хватает с запасом)
// ---------------------------------------------------------------------------

const R_EARTH_M = 6_371_000
const M_PER_DEG_LAT = 110_574
const M_PER_DEG_LNG_EQ = 111_320

export function haversineM(a: [number, number], b: [number, number]): number {
  const dLat = ((b[1] - a[1]) * Math.PI) / 180
  const dLon = ((b[0] - a[0]) * Math.PI) / 180
  const la1 = (a[1] * Math.PI) / 180
  const la2 = (b[1] * Math.PI) / 180
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2
  return 2 * R_EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Азимут a→b, град [0..360). */
export function bearingDeg(a: [number, number], b: [number, number]): number {
  const dLon = ((b[0] - a[0]) * Math.PI) / 180
  const la1 = (a[1] * Math.PI) / 180
  const la2 = (b[1] * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos(la2)
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

/** Наименьшая разница углов, град [0..180]. */
export function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360
  return d > 180 ? 360 - d : d
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

// ---------------------------------------------------------------------------
// пороги — собраны в одном месте, чтобы подбирать на стенде
// ---------------------------------------------------------------------------

export const NAV_LIMITS = {
  /** Фиксы с точностью хуже — в навигации не участвуют (точка не дёргается). */
  accuracyRejectM: 75,
  /** Точность хуже этой — показываем водителю «слабый сигнал GPS». */
  accuracyWeakM: 50,
  /** «Телепорт»: скачок больше этого И подразумеваемая скорость выше — отбраковка. */
  teleportJumpM: 100,
  teleportSpeedMps: 50, // 180 км/ч — быстрее рейсового КАМАЗа не бывает
  /** Коридор поиска вдоль маршрута. */
  corridorBackM: 150,
  corridorAheadBaseM: 500,
  /** Дальше этого от лучшего кандидата коридора — позиция потеряна (re-lock). */
  relockOffM: 300,
  /** Окно разбора параллельных веток курсом: сегменты дальше best+ЭТОГО не рассматриваются. */
  headingDisambiguationM: 60,
  /** Максимальный вклад курса в оценку сегмента, м (ограничен, чтобы далёкий
   *  «правильный» по курсу сегмент никогда не выигрывал у близкого). */
  headingMaxPenaltyM: 60,
  /** Порог схода: база + поправка на точность приёмника, м. */
  offBaseM: 35,
  offPerAccuracyM: 0.8,
  offMinM: 45,
  offMaxM: 120,
  /** Подтверждение схода: фиксов подряд за порогом… */
  offStreak: 3,
  /** …либо одиночный выброс сильнее порога во столько раз. */
  offStrongFactor: 2.5,
  /** Дрейф на месте: смещение от якоря меньше — сход не подтверждаем (пробка). */
  anchorDriftM: 30,
  /** Возврат на маршрут: отклонение меньше порога × это, фиксов подряд. */
  returnFactor: 0.6,
  returnStreak: 2,
  /** Минимальная скорость, при которой курсу приёмника можно верить, м/с. */
  headingTrustMps: 2,
} as const

// ---------------------------------------------------------------------------
// 1. фильтрация фиксов
// ---------------------------------------------------------------------------

/** Сырой фикс от приёмника (после нормализации watchPosition/mock-конвейера). */
export interface GpsFixRaw {
  lng: number
  lat: number
  /** Курс приёмника, град [0..360); null — неизвестен (стояли на месте). */
  heading: number | null
  /** Скорость, м/с; null — неизвестна. */
  speedMps: number | null
  /** Точность (coords.accuracy), м; null — неизвестна. */
  accuracyM: number | null
  /** Время фикса, epoch ms. */
  at: number
}

export type FixRejectReason = 'accuracy' | 'teleport'

/**
 * Пропускать ли фикс в навигацию. prev — ПОСЛЕДНИЙ ПРИНЯТЫЙ фикс
 * (якорь телепорт-детектора).
 */
export function fixAcceptable(
  prev: GpsFixRaw | null,
  next: GpsFixRaw,
): { ok: boolean; reason: FixRejectReason | null } {
  if (next.accuracyM != null && next.accuracyM > NAV_LIMITS.accuracyRejectM) {
    return { ok: false, reason: 'accuracy' }
  }
  if (prev) {
    const jumpM = haversineM([prev.lng, prev.lat], [next.lng, next.lat])
    const dtS = Math.max(0.001, (next.at - prev.at) / 1000)
    if (jumpM > NAV_LIMITS.teleportJumpM && jumpM / dtS > NAV_LIMITS.teleportSpeedMps) {
      return { ok: false, reason: 'teleport' }
    }
  }
  return { ok: true, reason: null }
}

// ---------------------------------------------------------------------------
// 2. привязка к маршруту (коридор + курс + re-lock)
// ---------------------------------------------------------------------------

export interface SnapOptions {
  /** Где были на маршруте в прошлом фиксe, м; null — глобальный поиск (старт/потеря). */
  lastAlongM?: number | null
  /** Курс приёмника, град; учитывается, когда водитель едет (heading есть и скорость >2 м/с). */
  heading?: number | null
  /** Куда искать вперёд по маршруту, м (вызывающий добавляет скорость×интервал). */
  aheadM?: number
  /** Куда искать назад, м (объезд препятствия, разворот на развязке). */
  backM?: number
}

export interface SnapResult {
  /** Пройдено вдоль маршрута до проекции, м. */
  distAlongM: number
  /** Отклонение от маршрута (до проекции), м. */
  offRouteM: number
  /** Доля маршрута [0..1]. */
  f: number
  /** Азимут сегмента привязки, град. */
  bearing: number
  /** Точка на дороге (куда «прилип» водитель). */
  snapped: { lng: number; lat: number }
  /** Привязка глобальным поиском: первый фикс либо восстановление после потери. */
  relocked: boolean
}

interface Candidate {
  alongM: number
  offM: number
  bearing: number
  snapped: { lng: number; lat: number }
}

/**
 * Выбор кандидата ДВУХСТУПЕНЧАТО: сперва лучший по геометрии (расстояние до
 * линии), затем среди близких к нему (окно headingDisambiguationM) — курс
 * разбирает неоднозначность параллельных веток. Штраф за курс ограничен
 * сверху: выезд со двора (ближний сегмент «не по курсу») не должен
 * превращаться в привязку к далёкой «правильной» трассе — это ломало
 * старт рейса (off раздувался с 109 до 350 м и мгновенно «сошли»).
 */
function pickCandidate(
  list: Candidate[],
  heading: number | null,
): Candidate | null {
  let best: Candidate | null = null
  let bestOff = Number.POSITIVE_INFINITY
  for (const c of list) {
    if (c.offM < bestOff) {
      bestOff = c.offM
      best = c
    }
  }
  if (!best || heading == null || !Number.isFinite(heading)) return best
  let chosen = best
  let bestScore = Number.POSITIVE_INFINITY
  for (const c of list) {
    if (c.offM > bestOff + NAV_LIMITS.headingDisambiguationM) continue
    const diff = angleDiffDeg(c.bearing, heading)
    const score = c.offM + Math.min(NAV_LIMITS.headingMaxPenaltyM, diff)
    if (score < bestScore) {
      bestScore = score
      chosen = c
    }
  }
  return chosen
}

/**
 * Привязка точки к полилинии маршрута.
 *
 * Глобальный режим (lastAlongM=null): ближайший сегмент всей линии — так
 * стартуем и восстанавливаемся после туннеля/потери фикса.
 *
 * Коридорный режим: перебираем только сегменты, пересекающие окно
 * [lastAlong − back, lastAlong + ahead]; оценка сегмента = перпендикулярное
 * отклонение + штраф за курс. Если в коридоре ничего путного (пусто или
 * дальше relockOffM) — откат на глобальный поиск.
 */
export function snapToRoute(
  coords: [number, number][],
  polyLenM: number,
  p: { lng: number; lat: number },
  opts: SnapOptions = {},
): SnapResult {
  const empty: SnapResult = {
    distAlongM: 0,
    offRouteM: Number.POSITIVE_INFINITY,
    f: 0,
    bearing: 0,
    snapped: { lng: p.lng, lat: p.lat },
    relocked: true,
  }
  if (!coords || coords.length < 2 || !(polyLenM > 0)) return empty

  const cosLat = Math.cos((p.lat * Math.PI) / 180)
  const kLng = M_PER_DEG_LNG_EQ * cosLat // м на градус долготы
  const kLat = M_PER_DEG_LAT // м на градус широты
  const px = p.lng * kLng
  const py = p.lat * kLat

  const heading = opts.heading ?? null
  const useHeading = heading != null && Number.isFinite(heading)

  // кумулятивная длина + проекция на каждый сегмент — одним проходом
  const global: Candidate[] = []
  const corridor: Candidate[] = []
  const ahead = opts.aheadM ?? NAV_LIMITS.corridorAheadBaseM
  const back = opts.backM ?? NAV_LIMITS.corridorBackM
  const lo = (opts.lastAlongM ?? 0) - back
  const hi = (opts.lastAlongM ?? 0) + ahead
  const inCorridorMode = opts.lastAlongM != null

  let along = 0
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]
    const b = coords[i]
    const ax = a[0] * kLng
    const ay = a[1] * kLat
    const bx = b[0] * kLng
    const by = b[1] * kLat
    const segLen = Math.hypot(bx - ax, by - ay)
    if (segLen > 0) {
      const t = clamp(((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / (segLen * segLen), 0, 1)
      const offM = Math.hypot(px - (ax + (bx - ax) * t), py - (ay + (by - ay) * t))
      const cand: Candidate = {
        alongM: along + segLen * t,
        offM,
        bearing: bearingDeg(a, b),
        snapped: { lng: (ax + (bx - ax) * t) / kLng, lat: (ay + (by - ay) * t) / kLat },
      }
      global.push(cand)
      if (inCorridorMode && segLen + along >= lo && along <= hi) corridor.push(cand)
    }
    along += segLen
  }

  let best: Candidate | null = null
  let relocked = false
  if (inCorridorMode) {
    const c = pickCandidate(corridor, useHeading ? heading : null)
    if (c && c.offM <= NAV_LIMITS.relockOffM) best = c
  }
  if (!best) {
    best = pickCandidate(global, useHeading ? heading : null)
    relocked = true
  }
  if (!best) return empty

  return {
    distAlongM: Math.max(0, Math.min(polyLenM, best.alongM)),
    offRouteM: best.offM,
    f: clamp(best.alongM / polyLenM, 0, 1),
    bearing: best.bearing,
    snapped: best.snapped,
    relocked: relocked || !inCorridorMode,
  }
}

// ---------------------------------------------------------------------------
// 3. детектор схода с гистерезисом (чистое состояние — тестируется на node)
// ---------------------------------------------------------------------------

/** Порог отклонения «ещё на маршруте» с поправкой на точность приёмника, м. */
export function offRouteThresholdM(accuracyM: number | null): number {
  const a = accuracyM ?? 15
  return clamp(
    NAV_LIMITS.offBaseM + a * NAV_LIMITS.offPerAccuracyM,
    NAV_LIMITS.offMinM,
    NAV_LIMITS.offMaxM,
  )
}

export interface OffRouteState {
  /** Фиксов подряд за порогом (сбрасывается при возврате). */
  streak: number
  /** Фиксов подряд внутри порога возврата (сбрасывается при новом выбросе). */
  returnStreak: number
  /** Сход подтверждён: красная плашка + запуск перемаршрутизации. */
  confirmed: boolean
  /** Якорь «последняя точка на маршруте» — от него меряем дрейф на месте. */
  anchor: { lng: number; lat: number } | null
  /** Время подтверждения схода, epoch ms (для плашек/голоса). */
  confirmedAt: number | null
  /** Последнее отклонение, м. */
  offM: number
}

export function initialOffRouteState(): OffRouteState {
  return { streak: 0, returnStreak: 0, confirmed: false, anchor: null, confirmedAt: null, offM: 0 }
}

/**
 * Шаг автомата по каждому привязанному фиксу. Чистая функция: возвращает
 * НОВОЕ состояние (для тестов и предсказуемости в React).
 *
 * Правила:
 *  - за порогом: копим streak; подтверждаем сход на NAV_LIMITS.offStreak
 *    фикках подряд ИЛИ сразу при выбросе в offStrongFactor× порога —
 *    но только если машина реально сместилась от якоря (не дрейф в пробке);
 *  - в пределах порога: якорь обновляется; при подтверждённом сходе
 *    возвращаемся после returnStreak фиксов подряд внутри returnFactor× порога.
 */
export function updateOffRoute(
  st: OffRouteState,
  fix: { lng: number; lat: number },
  offRouteM: number,
  accuracyM: number | null,
  nowMs: number,
): OffRouteState {
  const thr = offRouteThresholdM(accuracyM)
  const off = offRouteM > thr

  if (!off) {
    if (st.confirmed) {
      const rs = st.returnStreak + 1
      if (rs >= NAV_LIMITS.returnStreak) {
        // вернулись на маршрут
        return { streak: 0, returnStreak: 0, confirmed: false, anchor: fix, confirmedAt: null, offM: offRouteM }
      }
      return { ...st, returnStreak: rs, streak: 0, anchor: fix, offM: offRouteM }
    }
    return { ...st, streak: 0, returnStreak: 0, anchor: fix, offM: offRouteM }
  }

  if (st.confirmed) return { ...st, offM: offRouteM }

  // ещё ни разу не были на маршруте (выезд со двора/парковки АБЗ, старт GPS
  // вне дороги) — сход не подтверждаем: маршрут по построению начинается
  // рядом с водителем, дождёмся когда он на него встанет
  if (st.anchor == null) return { ...st, offM: offRouteM }

  const driftM = st.anchor ? haversineM([st.anchor.lng, st.anchor.lat], [fix.lng, fix.lat]) : Number.POSITIVE_INFINITY
  const movedEnough = driftM > NAV_LIMITS.anchorDriftM
  const streak = st.streak + 1
  const strong = offRouteM > thr * NAV_LIMITS.offStrongFactor
  if (movedEnough && (streak >= NAV_LIMITS.offStreak || strong)) {
    return { streak, returnStreak: 0, confirmed: true, anchor: st.anchor, confirmedAt: nowMs, offM: offRouteM }
  }
  return { streak, returnStreak: 0, confirmed: false, anchor: st.anchor, confirmedAt: null, offM: offRouteM }
}
