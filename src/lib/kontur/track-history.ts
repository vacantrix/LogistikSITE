// Слой мониторинга водителя: история движения за период — где машина, пройденный
// трек, плановый маршрут плеча, контрольные точки, долгие простои и отклонения.
// Данные: телеметрия приложения водителя (DispatchDriverGeoPoint) + плановая
// геометрия плеча (routeGeometry из ссылки Яндекс.Карт / OSRM, опорные точки —
// контрольные точки). Анализ выполняется на сервере: клиент получает готовые
// события журнала движения и точки для карты и воспроизведения.
//
// Экспорт GPX/KML строится клиентом из тех же точек: трек открывается в
// OSM-навигаторах (OsmAnd, Organic Maps), маршрут переносится опорными точками —
// навигатор строит свою нитку по дорожному графу OSM.
import { db } from '@/lib/kontur/db'
import { CONSTANTS } from '@/lib/kontur/constants'
import {
  cityGeo, distanceToPolylineKm, haversineKm, nearestCityLabel, polylineLengthKm,
  positionAlongPolylineKm, type LatLng,
} from '@/lib/kontur/geo'
import { coordsFromGeoJson, waypointsFromJson } from '@/lib/kontur/yandex-route'

// ---------------------------------------------------------------------------
// Типы ответа
// ---------------------------------------------------------------------------

export type TrackPointDto = {
  at: string
  lat: number
  lng: number
  speedKmh: number | null
  devKm: number | null // отклонение от плановой линии в этой точке (если маршрут есть)
}

export type TrackEventDto =
  | { kind: 'control_point'; at: string; lat: number; lng: number; label: string; index: number }
  | { kind: 'stop'; at: string; to: string; minutes: number; lat: number; lng: number; place: string | null }
  | { kind: 'deviation'; at: string; to: string; minutes: number; maxKm: number; lat: number; lng: number; place: string | null }
  | { kind: 'gap'; at: string; to: string; minutes: number }

export type ControlPointDto = {
  lat: number
  lng: number
  label: string
  km: number // позиция на плановой линии от старта
  passedAt: string | null
}

export type TrackHistoryDto = {
  driver: { id: string; fullName: string; phone: string }
  vehicle: { brand: string; plate: string } | null
  trip: { id: string; status: string; startedAt: string | null; waitingReturn: boolean } | null
  leg: { id: string; seq: number; type: string; loadPoint: string; unloadPoint: string; status: string; orderNumber: string | null } | null
  route: { points: LatLng[]; source: 'yandex' | 'osrm' | 'cities'; distanceKm: number } | null
  controlPoints: ControlPointDto[]
  points: TrackPointDto[]
  events: TrackEventDto[] // хронология журнала движения
  stats: {
    distanceKm: number
    movingMin: number
    idleMin: number
    maxDeviationKm: number | null
    stops: number
    points: number
    firstAt: string | null
    lastAt: string | null
  }
  online: {
    status: string
    speedKmh: number | null
    point: LatLng | null
    pointAt: string | null
    lastSeenAt: string | null
    appInstalled: boolean
    comment: string | null
  }
  range: { from: string; to: string }
}

// ---------------------------------------------------------------------------
// Разбор планового маршрута плеча
// ---------------------------------------------------------------------------

type PlannedRoute = {
  points: LatLng[]
  source: 'yandex' | 'osrm' | 'cities'
}

/** Геометрия плеча → плановая линия мониторинга: точная линия из ссылки
 *  Яндекс.Карт (routeGeometry), опорные точки маршрута или города адресов. */
function plannedRouteOf(leg: {
  routeGeometry: string | null
  routeWaypoints: string | null
  routeSource: string | null
  loadPoint: string
  unloadPoint: string
} | null): PlannedRoute | null {
  if (!leg) return null
  const geo = coordsFromGeoJson(leg.routeGeometry).map(([lng, lat]) => [lat, lng] as LatLng)
  if (geo.length >= 2) return { points: geo, source: leg.routeSource === 'yandex' ? 'yandex' : 'osrm' }
  const wps = waypointsFromJson(leg.routeWaypoints).map((w) => [w.lat, w.lng] as LatLng)
  if (wps.length >= 2) return { points: wps, source: 'osrm' }
  const load = cityGeo(leg.loadPoint)
  const unload = cityGeo(leg.unloadPoint)
  if (load && unload) return { points: [load, unload], source: 'cities' }
  return null
}

/** Контрольные точки маршрута: опорные точки из ссылки (старт → промежуточные →
 *  финиш). Если офис задал только геометрию — режем линию на равные доли. */
function controlPointsOf(route: PlannedRoute, wpsJson: string | null): ControlPointDto[] {
  const fromWaypoints = waypointsFromJson(wpsJson).map((w) => [w.lat, w.lng] as LatLng)
  const raw = fromWaypoints.length >= 2
    ? fromWaypoints
    : [0.25, 0.5, 0.75].map((f) => {
        const km = polylineLengthKm(route.points) * f
        const total = polylineLengthKm(route.points)
        const acc: number[] = [0]
        for (let i = 1; i < route.points.length; i++) acc.push(acc[i - 1]! + haversineKm(route.points[i - 1]!, route.points[i]!))
        let idx = acc.findIndex((a) => a >= km)
        if (idx < 0) idx = route.points.length - 1
        return route.points[idx]!
      })
  const seen = new Set<string>()
  const out: ControlPointDto[] = []
  raw.forEach((p, i) => {
    const key = p[0].toFixed(3) + ',' + p[1].toFixed(3)
    if (seen.has(key)) return
    seen.add(key)
    const km = positionAlongPolylineKm(p, route.points) ?? 0
    const city = nearestCityLabel(p, 20)
    out.push({
      lat: p[0],
      lng: p[1],
      label: i === 0 ? `Старт${city ? ` · ${city}` : ''}` : i === raw.length - 1 ? `Финиш${city ? ` · ${city}` : ''}` : city ?? `Точка ${i + 1}`,
      km: Math.round(km * 10) / 10,
      passedAt: null,
    })
  })
  return out
}

// ---------------------------------------------------------------------------
// Анализ трека: контрольные точки, простои, отклонения, разрывы
// ---------------------------------------------------------------------------

type RawPoint = { at: Date; lat: number; lng: number; speedKmh: number | null }

function analyseTrack(points: RawPoint[], route: PlannedRoute | null, controlPoints: ControlPointDto[]) {
  const events: TrackEventDto[] = []
  const cps = controlPoints.map((c) => ({ ...c }))

  // Отклонения: дистанция каждой точки до плановой линии
  const devKm: (number | null)[] = route
    ? points.map((p) => {
        const d = distanceToPolylineKm([p.lat, p.lng], route.points)
        return Number.isFinite(d) ? Math.round(d * 10) / 10 : null
      })
    : points.map(() => null)

  // ——— Контрольные точки: первая точка трека в радиусе, по порядку маршрута ———
  let cpCursor = 0
  for (const p of points) {
    while (cpCursor < cps.length) {
      const cp = cps[cpCursor]!
      if (haversineKm([p.lat, p.lng], [cp.lat, cp.lng]) <= CONSTANTS.TRACK_CP_RADIUS_KM) {
        cp.passedAt = p.at.toISOString()
        events.push({
          kind: 'control_point', at: p.at.toISOString(), lat: cp.lat, lng: cp.lng,
          label: cp.label, index: cpCursor,
        })
        cpCursor++
      } else break
    }
  }

  // ——— Простои: скорость ниже порога ИЛИ машина не двигается ———
  let stopStart: number | null = null
  let stopPos: LatLng | null = null
  const closeStop = (endIdx: number) => {
    if (stopStart == null) return
    const minutes = (points[endIdx]!.at.getTime() - points[stopStart]!.at.getTime()) / 60000
    if (minutes >= CONSTANTS.TRACK_STOP_MIN) {
      const pos = stopPos ?? [points[stopStart]!.lat, points[stopStart]!.lng]
      events.push({
        kind: 'stop', at: points[stopStart]!.at.toISOString(), to: points[endIdx]!.at.toISOString(),
        minutes: Math.round(minutes), lat: pos[0], lng: pos[1],
        place: nearestCityLabel(pos, 20),
      })
    }
    stopStart = null
    stopPos = null
  }
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    const stands = (p.speedKmh != null && p.speedKmh < CONSTANTS.TRACK_STOP_SPEED_KMH)
      || (i > 0 && haversineKm([p.lat, p.lng], [points[i - 1]!.lat, points[i - 1]!.lng]) < 0.03)
    if (stands) {
      if (stopStart == null) {
        stopStart = i
        stopPos = [p.lat, p.lng]
      }
    } else closeStop(i - 1)
  }
  if (points.length > 0) closeStop(points.length - 1)

  // ——— Отклонения от планового маршрута: подряд идущие точки за порогом ———
  if (route) {
    let devStart: number | null = null
    let devMax = 0
    const closeDev = (endIdx: number) => {
      if (devStart == null) return
      const minutes = (points[endIdx]!.at.getTime() - points[devStart]!.at.getTime()) / 60000
      // не меньше двух точек подряд за порогом — короткий «шаг в сторону» на
      // одной точке это шум GPS, а не съезд с маршрута
      if (devStart < endIdx) {
        let worst = devStart
        for (let k = devStart; k <= endIdx; k++) if ((devKm[k] ?? 0) > (devKm[worst] ?? 0)) worst = k
        const pos: LatLng = [points[worst]!.lat, points[worst]!.lng]
        events.push({
          kind: 'deviation', at: points[devStart]!.at.toISOString(), to: points[endIdx]!.at.toISOString(),
          minutes: Math.round(minutes), maxKm: Math.round(devMax * 10) / 10,
          lat: pos[0], lng: pos[1], place: nearestCityLabel(pos, 20),
        })
      }
      devStart = null
      devMax = 0
    }
    for (let i = 0; i < points.length; i++) {
      const d = devKm[i] ?? 0
      if (d > CONSTANTS.TRACK_DEVIATION_KM) {
        if (devStart == null) devStart = i
        devMax = Math.max(devMax, d)
      } else closeDev(Math.max(0, i - 1))
    }
    if (points.length > 0) closeDev(points.length - 1)
  }

  // ——— Разрывы данных: соседние точки дальше порога по времени ———
  for (let i = 1; i < points.length; i++) {
    const minutes = (points[i]!.at.getTime() - points[i - 1]!.at.getTime()) / 60000
    if (minutes >= CONSTANTS.TRACK_GAP_MIN) {
      events.push({
        kind: 'gap', at: points[i - 1]!.at.toISOString(), to: points[i]!.at.toISOString(),
        minutes: Math.round(minutes),
      })
    }
  }

  // ——— Статистика ———
  let distanceKm = 0
  for (let i = 1; i < points.length; i++) {
    const step = haversineKm([points[i]!.lat, points[i]!.lng], [points[i - 1]!.lat, points[i - 1]!.lng])
    if (step <= 30) distanceKm += step // гигантские скачки за секунды — шум GPS
  }
  let movingMin = 0
  let idleMin = 0
  for (let i = 1; i < points.length; i++) {
    const dtMin = (points[i]!.at.getTime() - points[i - 1]!.at.getTime()) / 60000
    if (dtMin <= 0 || dtMin > 60) continue
    const moving = (points[i]!.speedKmh ?? 0) >= CONSTANTS.TRACK_STOP_SPEED_KMH
      || haversineKm([points[i]!.lat, points[i]!.lng], [points[i - 1]!.lat, points[i - 1]!.lng]) >= 0.03
    if (moving) movingMin += dtMin
    else idleMin += dtMin
  }
  const maxDeviationKm = devKm.length > 0 ? Math.max(0, ...devKm.map((d) => d ?? 0)) : null

  // Хронология журнала: сначала ранние события
  events.sort((a, b) => a.at.localeCompare(b.at))

  return {
    events,
    devKm,
    controlPoints: cps,
    stats: {
      distanceKm: Math.round(distanceKm * 10) / 10,
      movingMin: Math.round(movingMin),
      idleMin: Math.round(idleMin),
      maxDeviationKm: maxDeviationKm != null && maxDeviationKm > 0 ? Math.round(maxDeviationKm * 10) / 10 : null,
      stops: events.filter((e) => e.kind === 'stop').length,
      points: points.length,
      firstAt: points[0]?.at.toISOString() ?? null,
      lastAt: points[points.length - 1]?.at.toISOString() ?? null,
    },
  }
}

// ---------------------------------------------------------------------------
// Публичное API слоя мониторинга
// ---------------------------------------------------------------------------

/** История движения водителя за период [from..to] с анализом маршрута.
 *  from/to по умолчанию — последние 24 часа (весь срок хранения точек). */
export async function getDriverTrackHistory(
  driverId: string,
  fromIso?: string | null,
  toIso?: string | null,
): Promise<TrackHistoryDto | null> {
  const driver = await db.driver.findUnique({ where: { id: driverId } })
  if (!driver) return null

  const to = toIso ? new Date(toIso) : new Date()
  const from = fromIso ? new Date(fromIso) : new Date(to.getTime() - 24 * 3600_000)
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) return null
  const fromClamped = from.getTime() < to.getTime() - 7 * 24 * 3600_000
    ? new Date(to.getTime() - 7 * 24 * 3600_000) // глубже недели истории нет (TTL точек)
    : from

  const trip = await db.trip.findFirst({ where: { driverId, status: 'active' } })
  const [raw, online, legs, vehicles, orders] = await Promise.all([
    db.driverGeoPoint.findMany({
      where: { driverId, at: { gte: fromClamped, lte: to } },
      orderBy: { at: 'asc' },
      take: CONSTANTS.TRACK_MAX_POINTS,
    }),
    db.driverOnline.findUnique({ where: { driverId } }),
    db.leg.findMany({ where: { tripId: trip?.id ?? 'не-существует' }, orderBy: { seq: 'asc' } }),
    db.vehicle.findMany({ select: { id: true, brand: true, plate: true } }),
    db.order.findMany({ select: { id: true, number: true } }),
  ])
  const leg = legs.find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? legs[legs.length - 1] ?? null
  const vehicle = trip ? vehicles.find((v) => v.id === trip.vehicleId) ?? null : null
  const order = leg?.orderId ? orders.find((o) => o.id === leg.orderId) ?? null : null

  const route = plannedRouteOf(leg ? {
    routeGeometry: leg.routeGeometry,
    routeWaypoints: leg.routeWaypoints,
    routeSource: leg.routeSource,
    loadPoint: leg.loadPoint,
    unloadPoint: leg.unloadPoint,
  } : null)
  const controlPoints = route ? controlPointsOf(route, leg?.routeWaypoints ?? null) : []

  const points: RawPoint[] = raw.map((p) => ({ at: p.at, lat: p.lat, lng: p.lng, speedKmh: p.speedKmh }))
  const { events, devKm, controlPoints: passedCps, stats } = analyseTrack(points, route, controlPoints)

  const pointDtos: TrackPointDto[] = points.map((p, i) => ({
    at: p.at.toISOString(),
    lat: p.lat,
    lng: p.lng,
    speedKmh: p.speedKmh,
    devKm: devKm[i] ?? null, // для раскраски трека: обычное движение / отклонение
  }))

  return {
    driver: { id: driver.id, fullName: driver.fullName, phone: driver.phone },
    vehicle: vehicle ? { brand: vehicle.brand, plate: vehicle.plate } : null,
    trip: trip ? { id: trip.id, status: trip.status, startedAt: trip.startedAt?.toISOString() ?? null, waitingReturn: trip.waitingReturn } : null,
    leg: leg ? {
      id: leg.id, seq: leg.seq, type: leg.type, loadPoint: leg.loadPoint, unloadPoint: leg.unloadPoint,
      status: leg.status, orderNumber: order?.number ?? null,
    } : null,
    route: route ? { points: route.points, source: route.source, distanceKm: Math.round(polylineLengthKm(route.points)) } : null,
    controlPoints: passedCps.map((c) => ({ lat: c.lat, lng: c.lng, label: c.label, km: c.km, passedAt: c.passedAt })),
    points: pointDtos,
    events,
    stats,
    online: {
      status: online?.status ?? 'offline',
      speedKmh: online?.speedKmh ?? null,
      point: online && online.lat != null && online.lng != null ? [online.lat, online.lng] : null,
      pointAt: online?.pointAt?.toISOString() ?? null,
      lastSeenAt: online?.lastSeenAt?.toISOString() ?? null,
      appInstalled: online?.appInstalled ?? false,
      comment: online?.comment ?? null,
    },
    range: { from: fromClamped.toISOString(), to: to.toISOString() },
  }
}
