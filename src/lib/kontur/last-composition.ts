import type { StateResponse, Trip } from '@/lib/kontur/client-types'

/**
 * Автоподстановка состава за водителем (директива «Планирование»):
 * если водитель ХОТЯ БЫ РАЗ катался, система запоминает его последний рейс
 * и при выборе водителя в планировании сама подставляет тягач и прицеп
 * из этого рейса — но логист может их сменить (подстановка — только дефолт).
 *
 * Источники по приоритету:
 *  1. ПОСЛЕДНИЙ рейс водителя (по дате создания) — его тягач/прицеп;
 *  2. закрепление состава (Binding) — если рейсов ещё не было.
 *
 * Занятость НЕ блокирует подстановку: занятая техника лишь помечается
 * в списке, а сервер при назначении (POST /api/orders action=plan)
 * всё равно проверит занятость и откажет в конфликтном назначении.
 */

/** Последний рейс водителя по дате создания (null — водитель ещё не катался) */
export function lastTripOfDriver(state: StateResponse, driverId: string): Trip | null {
  const trips = state.trips
    .filter((t) => t.driverId === driverId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  return trips[0] ?? null
}

/** Тягач и прицеп, которые система подставит за водителем: из последнего
 *  рейса (водитель катался) или из закрепления. null — подсказки нет. */
export function autoCompositionOfDriver(
  state: StateResponse,
  driverId: string,
): { vehicleId: string; trailerId: string } | null {
  if (!driverId) return null
  // 1) последний рейс: тягач и прицеп, с которыми водитель ездил в последний раз
  const last = lastTripOfDriver(state, driverId)
  if (last?.vehicleId) {
    return { vehicleId: last.vehicleId, trailerId: last.trailerId ?? '' }
  }
  // 2) ещё не катался — закреплённый состав (если есть)
  const b = state.bindings.find((x) => x.driverId === driverId)
  if (b?.vehicleId) {
    return { vehicleId: b.vehicleId, trailerId: b.trailerId ?? '' }
  }
  return null
}

/** Человекочитаемая подсказка, откуда подставлен состав (для тостов/тип-тайтлов) */
export function autoCompositionSourceLabel(state: StateResponse, driverId: string): string | null {
  const last = lastTripOfDriver(state, driverId)
  if (last?.vehicle) {
    return `последний рейс: ${last.vehicle.plate}${last.trailer ? ` + ${last.trailer.plate}` : ''} (${new Date(last.createdAt).toLocaleDateString('ru-RU')})`
  }
  const b = state.bindings.find((x) => x.driverId === driverId)
  if (b?.vehicle) return `закреплённый состав: ${b.vehicle.plate}${b.trailer ? ` + ${b.trailer.plate}` : ''}`
  return null
}
