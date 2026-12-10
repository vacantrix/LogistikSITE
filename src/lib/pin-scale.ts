/**
 * Масштаб кружков-маркеров карты по числу рейсов: «чем больше число —
 * тем больше кружок, чем меньше — тем меньше» (задача «АЭМЗ поток»).
 * Функция живёт в lib (а не в зоне карты), чтобы слои могли считать
 * раскладку кружков, не тянуть Leaflet в сборку страниц, где карта
 * подключается через next/dynamic.
 *
 * Шкала — корневая (sqrt): воспринимаемый «размер» кружка — это площадь,
 * поэтому пропорция «число → площадь» читается честно. 16 рейсов ≈ 32 px —
 * размер кружка до этих правок; счётчик длиннее 256 рейсов (суммы
 * кластеров далёких зумов) кружок дальше не растит.
 */

/** размер кружка (px) при 1 рейсе */
export const PIN_MIN = 24
/** размер кружка (px) при 256+ рейсах — потолок */
export const PIN_MAX = 56
/** счётчик, дальше которого кружок не растёт: 256 = 16² */
export const PIN_COUNT_CAP = 256

/** Размер кружка по числу рейсов: корневая шкала от PIN_MIN до PIN_MAX */
export function pinSize(count: number): number {
  const n = Number.isFinite(count) && count > 0 ? count : 1
  const k = Math.min(n, PIN_COUNT_CAP)
  const size = PIN_MIN + (PIN_MAX - PIN_MIN) * Math.sqrt(k / PIN_COUNT_CAP)
  return Math.round(Math.min(PIN_MAX, Math.max(PIN_MIN, size)))
}

/** Размер шрифта числа в кружке: растёт вместе с кружком, но число
 * обязано влезать — длинные счётчики (кластеры) ужимают шрифт */
export function pinFont(size: number, label: string): number {
  const digits = Math.max(1, String(label).length)
  const fit = (size - 6) / (0.58 * digits) // ширина цифры ≈ 0.58em
  return Math.round(Math.min(16, Math.max(11, Math.min(size * 0.45, fit))))
}
