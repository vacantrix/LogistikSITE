/**
 * ТЕСТ-КРЮК (не участвует в проде): ?mockgps=1 — симулирует GPS-трек
 * водителя вдоль МАРШРУТА НАВИГАТОРА, чтобы проверять живую навигацию
 * (баннеры манёвров, скорость, сход с маршрута, перемаршрутизацию)
 * на стенде/десктопе, не выезжая на линию. Включается ТОЛЬКО параметром URL:
 *   ?mockgps=1            — едем по активному маршруту ~50 км/ч;
 *   &deviate=<сек>        — через N секунд уводим точку на 500 м в сторону
 *                           (проверка красной плашки «сошли с маршрута»
 *                           и перемаршрутизации); после пересчёта маршрута
 *                           мок-водитель постепенно возвращается на новый путь;
 *   &acc=<м>              — точность приёмника, м (по умолчанию 18;
 *                           acc=200 — проверка отбраковки плохих фиксов).
 *
 * Ключевое: мок едет ПО АКТИВНОМУ МАРШРУТУ (getActiveRoute), а не по демо-линии —
 * как водитель, который слушает подсказки. При смене маршрута (пересчёт после
 * схода) позиция переносится на ближайшую точку нового маршрута и отклонение
 * плавно гасится — эпизод «съехал → вернулся на новый путь» отрабатывает целиком.
 *
 * Данные идут через тот же конвейер фильтрации, что и реальный приёмник:
 * фиксы несут accuracyM и at, поэтому фильтры движка работают как в поле.
 */

import { LOADING_POINT, haversineM, ROUTE_LNGLAT } from './route-data'
import { snapToRoute } from '../nav-tracking'

export interface MockGpsFix {
  lng: number
  lat: number
  heading: number | null
  speedMps: number | null
  /** «Точность приёмника», м — как coords.accuracy у настоящего GPS. */
  accuracyM: number
  /** Время фикса, epoch ms. */
  at: number
}

const SPEED_MS = 13.9 // ~50 км/ч
const TICK_MS = 1000
/** Шаг нарастания отклонения и шаг возврата на новый маршрут, м/тик. */
const DEVIATE_STEP_M = 25
const DEVIATE_MAX_M = 500
const RETURN_STEP_M = 50

function bearingDeg(a: [number, number], b: [number, number]): number {
  const dLon = ((b[0] - a[0]) * Math.PI) / 180
  const la1 = (a[1] * Math.PI) / 180
  const la2 = (b[1] * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos(la2)
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

function buildCum(route: [number, number][]): number[] {
  const cum: number[] = [0]
  for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + haversineM(route[i - 1], route[i]))
  return cum
}

export interface MockGpsOptions {
  /** Через сколько секунд начать уводить точку в сторону (0 — не уводить). */
  deviateAfterSec?: number
  /** «Точность приёмника», м. */
  accuracyM?: number
}

/** Запустить мок-трек; возвращает функцию остановки (cleanup эффекта). */
export function startMockGps(
  opts: MockGpsOptions,
  onFix: (fix: MockGpsFix) => void,
  /** Активный маршрут навигатора (меняется после перемаршрутизации). */
  getActiveRoute?: () => [number, number][] | null,
): () => void {
  const deviateAfterSec = opts.deviateAfterSec ?? 0
  const accuracyM = opts.accuracyM ?? 18
  const fallback: [number, number][] = ROUTE_LNGLAT
  if (!fallback || fallback.length < 2) return () => {}

  let activeRoute: [number, number][] = fallback
  let cum = buildCum(activeRoute)
  let distM = 0
  let devOffsetM = 0
  /** Эпизод отклонения завершён (вернулись на пересчитанный путь) — больше не уводим. */
  let devDone = false
  /** Возврат на новый маршрут после пересчёта: отклонение гасим. */
  let devReturn = false
  let lastPos: { lng: number; lat: number } = { lng: LOADING_POINT.lon, lat: LOADING_POINT.lat }

  /** Смена активного маршрута: продолжаем с ближайшей точки нового пути. */
  const switchRoute = (next: [number, number][]) => {
    const nextCum = buildCum(next)
    const total = nextCum[nextCum.length - 1]
    if (!(total > 0)) return
    const snap = snapToRoute(next, total, lastPos)
    activeRoute = next
    cum = nextCum
    distM = snap.distAlongM
    // пересчёт случился пока «ехали не туда» — изображаем послушного водителя:
    // плавно возвращаемся на новый маршрут
    if (devOffsetM > 0) devReturn = true
  }

  const pointAt = (d: number) => {
    const total = cum[cum.length - 1]
    const target = Math.max(0, Math.min(total - 1, d))
    let i = 1
    while (i < cum.length - 1 && cum[i] < target) i++
    const segLen = cum[i] - cum[i - 1] || 1
    const t = (target - cum[i - 1]) / segLen
    const a = activeRoute[i - 1]
    const b = activeRoute[i]
    return {
      lng: a[0] + (b[0] - a[0]) * t,
      lat: a[1] + (b[1] - a[1]) * t,
      heading: bearingDeg(a, b),
    }
  }

  const tick = setInterval(() => {
    // навигатор перестроил маршрут? едем по нему
    const want = getActiveRoute?.() ?? null
    if (want && want.length > 1 && want !== activeRoute) switchRoute(want)

    distM += SPEED_MS * (TICK_MS / 1000)
    if (distM >= cum[cum.length - 1]) distM = 0 // по кругу — удобно для стенда
    const p = pointAt(distM)
    let lng = p.lng
    let lat = p.lat
    let heading: number | null = p.heading

    // возврат на пересчитанный маршрут: отклонение плавно гасим
    if (devReturn) {
      devOffsetM = Math.max(0, devOffsetM - RETURN_STEP_M)
      if (devOffsetM === 0) {
        devReturn = false
        devDone = true
      }
    }

    const elapsedSec = distM / SPEED_MS
    if (
      deviateAfterSec > 0 &&
      !devDone &&
      !devReturn &&
      elapsedSec >= deviateAfterSec &&
      devOffsetM < DEVIATE_MAX_M
    ) {
      // уводим перпендикулярно курсу — проверка схода с маршрута
      devOffsetM = Math.min(DEVIATE_MAX_M, devOffsetM + DEVIATE_STEP_M)
      heading = null // курс теряем — как реально при съезде с трассы
    }

    if (devOffsetM > 0) {
      const perp = (p.heading + 90) * (Math.PI / 180)
      lat += (Math.cos(perp) * devOffsetM) / 110_574
      lng += (Math.sin(perp) * devOffsetM) / (111_320 * Math.cos((lat * Math.PI) / 180))
    }

    lastPos = { lng, lat }
    onFix({
      lng,
      lat,
      heading,
      speedMps: devOffsetM > 0 && !devReturn ? 0 : SPEED_MS,
      accuracyM,
      at: Date.now(),
    })
  }, TICK_MS)

  // первый фикс сразу — не ждать секунду
  onFix({
    lng: LOADING_POINT.lon,
    lat: LOADING_POINT.lat,
    heading: 90,
    speedMps: SPEED_MS,
    accuracyM,
    at: Date.now(),
  })

  return () => clearInterval(tick)
}
