'use client'

// Слой мониторинга водителя — «где машина, как едет, что происходило»:
//   • плановый маршрут плеча (линия из ссылки Яндекс.Карт / OSRM) + опорные
//     точки — КОНТРОЛЬНЫЕ ТОЧКИ: старт, узлы по пути, финиш;
//   • фактический трек за нужный промежуток времени (раскраска: движение /
//     отклонение от плановой линии);
//   • журнал движения: «контрольная точка преодолена», «долгий простой»,
//     «отклонение от маршрута», «нет данных GPS» — клик показывает место;
//   • воспроизведение движения за период (плей/пауза, скорость, шкала);
//   • экспорт GPX/KML: трек и маршрут открываются в OSM-навигаторах (OsmAnd,
//     Organic Maps) — навигатор строит свою нитку по дорожному графу OSM.
// Карта — Leaflet + наш быстрый прокси тайлов /api/map-tile, как весь раздел.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Map as LMap, LayerGroup, Marker as LMarker, Polyline as LPolyline } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Button } from '@/components/kontur/ui/button'
import { Input } from '@/components/kontur/ui/input'
import { CONSTANTS } from '@/lib/kontur/constants'
import type { MonitorRow } from './MonitoringPanel'
import { InfoTip, Pill } from './bits'
import {
  AlertTriangle, Coffee, Download, Flag, Loader2, MapPinned, Pause, Play, RefreshCw, Route,
  Timer, Truck, WifiOff,
} from 'lucide-react'
import { apiFetch as fetch } from '@/lib/kontur/base-path'

// ---------------------------------------------------------------------------
// Типы (зеркало GET /api/monitor/track)
// ---------------------------------------------------------------------------

type TrackPoint = { at: string; lat: number; lng: number; speedKmh: number | null; devKm: number | null }

type TrackEvent =
  | { kind: 'control_point'; at: string; lat: number; lng: number; label: string; index: number }
  | { kind: 'stop'; at: string; to: string; minutes: number; lat: number; lng: number; place: string | null }
  | { kind: 'deviation'; at: string; to: string; minutes: number; maxKm: number; lat: number; lng: number; place: string | null }
  | { kind: 'gap'; at: string; to: string; minutes: number }

type TrackData = {
  driver: { id: string; fullName: string; phone: string }
  vehicle: { brand: string; plate: string } | null
  trip: { id: string; status: string; startedAt: string | null; waitingReturn: boolean } | null
  leg: { id: string; seq: number; type: string; loadPoint: string; unloadPoint: string; status: string; orderNumber: string | null } | null
  route: { points: [number, number][]; source: 'yandex' | 'osrm' | 'cities'; distanceKm: number } | null
  controlPoints: { lat: number; lng: number; label: string; km: number; passedAt: string | null }[]
  points: TrackPoint[]
  events: TrackEvent[]
  stats: {
    distanceKm: number; movingMin: number; idleMin: number; maxDeviationKm: number | null
    stops: number; points: number; firstAt: string | null; lastAt: string | null
  }
  online: {
    status: string; speedKmh: number | null; point: [number, number] | null
    pointAt: string | null; lastSeenAt: string | null; appInstalled: boolean; comment: string | null
  }
  range: { from: string; to: string }
}

// ---------------------------------------------------------------------------
// Формат времени (часовой пояс платформы)
// ---------------------------------------------------------------------------

const TZ = CONSTANTS.TZ_DISPLAY

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
}

function fmtDateT(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: TZ })
}

function fmtMin(min: number): string {
  if (min < 60) return `${Math.round(min)} мин`
  return `${Math.floor(min / 60)} ч ${Math.round(min % 60)} мин`
}

/** datetime-local (минуты) ↔ ISO */
function isoToLocal(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function localToIso(local: string): string {
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString()
}

// ---------------------------------------------------------------------------
// Экспорт GPX / KML — трек и маршрут для OSM-навигаторов (OsmAnd, Organic Maps)
// ---------------------------------------------------------------------------

function download(name: string, mime: string, text: string) {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function gpxTrack(d: TrackData): string {
  const pts = d.points.map((p) =>
    `    <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"><time>${p.at}</time></trkpt>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="АЭМЗ Поток" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Трек: ${d.driver.fullName}${d.route ? ` · ${d.leg?.loadPoint} → ${d.leg?.unloadPoint}` : ''}</name>
  <trkseg>
${pts}
  </trkseg>
  </trk>
</gpx>`
}

function gpxRoute(d: TrackData): string {
  const wpts = d.route
    ? d.controlPoints.map((c, i) =>
        `    <rtept lat="${c.lat.toFixed(6)}" lon="${c.lng.toFixed(6)}"><name>${i + 1}. ${c.label}</name></rtept>`).join('\n')
    : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="АЭМЗ Поток" xmlns="http://www.topografix.com/GPX/1/1">
  <rte>
    <name>Маршрут: ${d.leg?.loadPoint} → ${d.leg?.unloadPoint}</name>
${wpts}
  </rte>
</gpx>`
}

function kml(doc: TrackData, mode: 'track' | 'route'): string {
  const line = mode === 'track'
    ? doc.points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)},0`).join(' ')
    : doc.route?.points.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)},0`).join(' ') ?? ''
  const placemarks = doc.controlPoints
    .map((c, i) => `  <Placemark><name>${mode === 'track' ? '' : `${i + 1}. `}${c.label}</name>
    <Point><coordinates>${c.lng.toFixed(6)},${c.lat.toFixed(6)},0</coordinates></Point>
  </Placemark>`)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${mode === 'track' ? 'Трек' : 'Маршрут'}: ${doc.driver.fullName} (${doc.leg?.loadPoint} → ${doc.leg?.unloadPoint})</name>
  <Style id="line"><LineStyle><color>ff${mode === 'track' ? '0d9488' : '475569'}</color><width>4</width></LineStyle></Style>
  <Placemark><name>${mode === 'track' ? 'Движение' : 'Плановая линия'}</name><styleUrl>#line</styleUrl>
    <LineString><tessellate>1</tessellate><coordinates>${line}</coordinates></LineString>
  </Placemark>
${mode === 'route' ? placemarks : ''}
</Document>
</kml>`
}

// ---------------------------------------------------------------------------
// Диалог «Слой мониторинга» (монтируется открытым — ключ = водитель)
// ---------------------------------------------------------------------------

type Preset = 'trip' | '12h' | '24h' | '3d'

export function DriverTrackLayer({ row, onClose }: {
  row: MonitorRow
  onClose: () => void
}) {
  const [preset, setPreset] = useState<Preset>('trip')
  const [span, setSpan] = useState<{ from: string; to: string }>(() => ({
    // «Текущий рейс»: от фактического выезда, иначе — последние сутки
    from: row.tripStartedAt ?? new Date(Date.now() - 24 * 3600_000).toISOString(),
    to: new Date().toISOString(),
  }))
  const [fromLocal, setFromLocal] = useState('')
  const [toLocal, setToLocal] = useState('')
  const [data, setData] = useState<TrackData | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [flying, setFlying] = useState<{ lat: number; lng: number; ts: number } | null>(null)

  // воспроизведение
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(2)
  const [idx, setIdx] = useState(0)

  // Загрузка истории за период: все setState — после первого await (правило
  // эффектов): пересчёт при смене периода/водителя — span меняют только обработчики
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const q = new URLSearchParams({ driverId: row.driverId, from: span.from, to: span.to })
        const res = await fetch(`/api/monitor/track?${q.toString()}`)
        if (cancelled) return
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const dto = (await res.json()) as TrackData
        if (cancelled) return
        setData(dto)
        setIdx(dto.points.length > 0 ? dto.points.length - 1 : 0)
        setFromLocal(isoToLocal(dto.range.from))
        setToLocal(isoToLocal(dto.range.to))
        setErr(null)
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : 'Ошибка загрузки')
          setData(null)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [row.driverId, row.tripStartedAt, span])

  // плеер: тик по таймеру, скорость ×N
  useEffect(() => {
    if (!playing || !data || data.points.length < 2) return
    const id = window.setInterval(() => {
      setIdx((v) => {
        if (!data || v >= data.points.length - 1) {
          setPlaying(false)
          return v
        }
        return v + 1
      })
    }, Math.max(40, 360 / speed))
    return () => window.clearInterval(id)
  }, [playing, speed, data])

  // применить пресет периода (клик — обычный обработчик, не эффект)
  const applyPreset = (p: Preset) => {
    const now = new Date()
    let fromIso: string
    if (p === 'trip') fromIso = row.tripStartedAt ?? new Date(now.getTime() - 24 * 3600_000).toISOString()
    else if (p === '12h') fromIso = new Date(now.getTime() - 12 * 3600_000).toISOString()
    else if (p === '24h') fromIso = new Date(now.getTime() - 24 * 3600_000).toISOString()
    else fromIso = new Date(now.getTime() - 72 * 3600_000).toISOString()
    setPreset(p)
    setPlaying(false)
    setLoading(true)
    setSpan({ from: fromIso, to: now.toISOString() })
  }

  const showEvent = useCallback((lat: number, lng: number) => {
    setFlying({ lat, lng, ts: Date.now() })
  }, [])

  const devKmLimit = CONSTANTS.TRACK_DEVIATION_KM
  const curPoint = data && idx >= 0 && idx < data.points.length ? data.points[idx]! : null

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      {/* fullscreen-вариант кита: во весь экран, шапка сверху, без прокрутки тела */}
      <DialogContent fullscreen>
        <DialogHeader className="border-b border-slate-100 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base">
                <MapPinned className="h-4 w-4 text-slate-400" aria-hidden />
                Слой мониторинга — {row.fullName}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs">
                {row.vehicle ? `${row.vehicle.plate} · ${row.vehicle.brand}` : 'ТС не назначено'}
                {data?.leg ? ` · ${data.leg.loadPoint} → ${data.leg.unloadPoint} (плечо ${data.leg.seq})` : ' · без активного плеча'}
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill className="bg-slate-100 text-slate-600">
                <Truck className="h-3 w-3" aria-hidden />
                {data?.online.point ? 'на связи' : 'нет точки'}
                {data?.online.speedKmh != null && data.online.speedKmh > 0 ? ` · ${Math.round(data.online.speedKmh)} км/ч` : ''}
              </Pill>
              <Pill className="bg-slate-100 text-slate-600">
                точка {fmtTime(data?.online.pointAt)}
              </Pill>
            </div>
          </div>

          {/* Период + экспорт */}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="inline-flex overflow-hidden rounded-lg border border-slate-200">
              {([['trip', 'Текущий рейс'], ['12h', '12 ч'], ['24h', 'Сутки'], ['3d', '3 дня']] as [Preset, string][]).map(([p, label]) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`px-2.5 py-1 text-xs transition-colors ${preset === p ? 'bg-slate-800 font-semibold text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400">с</span>
              <Input type="datetime-local" step={60} value={fromLocal} onChange={(e) => setFromLocal(e.target.value)}
                className="h-7 w-[190px] text-xs" aria-label="Начало периода" />
              <span className="text-[11px] text-slate-400">по</span>
              <Input type="datetime-local" step={60} value={toLocal} onChange={(e) => setToLocal(e.target.value)}
                className="h-7 w-[190px] text-xs" aria-label="Конец периода" />
              <Button size="sm" variant="outline" className="h-7 text-xs" title="Показать движение за выбранный период"
                onClick={() => { setPreset('trip'); setPlaying(false); setLoading(true); setSpan({ from: localToIso(fromLocal), to: localToIso(toLocal) }) }}>
                <RefreshCw className="mr-1 h-3.5 w-3.5" />Показать
              </Button>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <InfoTip label="Экспорт">
                Трек и маршрут — в GPX/KML: файлы открываются в навигаторах на базе OSM (OsmAnd, Organic Maps).
                Навигатор построит свою нитку по дорожному графу OSM; маршрут переносится опорными точками —
                старт, узлы, финиш.
              </InfoTip>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!data || data.points.length < 2}
                onClick={() => data && download(`track-${row.fullName.replace(/\s+/g, '_')}.gpx`, 'application/gpx+xml', gpxTrack(data))}>
                <Download className="mr-1 h-3.5 w-3.5" />GPX трек
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!data || !data.route}
                onClick={() => data && download(`route-${row.fullName.replace(/\s+/g, '_')}.gpx`, 'application/gpx+xml', gpxRoute(data))}>
                <Download className="mr-1 h-3.5 w-3.5" />GPX маршрут
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!data || data.points.length < 2}
                onClick={() => data && download(`track-${row.fullName.replace(/\s+/g, '_')}.kml`, 'application/vnd.google-earth.kml+xml', kml(data, 'track'))}>
                <Download className="mr-1 h-3.5 w-3.5" />KML трек
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={!data || !data.route}
                onClick={() => data && download(`route-${row.fullName.replace(/\s+/g, '_')}.kml`, 'application/vnd.google-earth.kml+xml', kml(data, 'route'))}>
                <Download className="mr-1 h-3.5 w-3.5" />KML маршрут
              </Button>
            </div>
          </div>
        </DialogHeader>

        {loading && (
          <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Загружаем историю движения…
          </div>
        )}
        {err && (
          <div className="border-b border-red-100 bg-red-50 px-5 py-2 text-xs text-red-700">Не удалось загрузить историю: {err}</div>
        )}
        {data && data.points.length === 0 && !loading && (
          <div className="border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">
            За выбранный период точек телеметрии нет — приложение водителя не присылало координаты.
          </div>
        )}

        {/* Тело: карта + журнал */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="relative min-h-[320px] flex-1">
            <TrackMap
              data={data}
              devKmLimit={devKmLimit}
              idx={idx}
              playing={playing}
              flying={flying}
            />
            {/* Плеер поверх карты */}
            <div className="absolute inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="h-8 w-8 p-0" disabled={!data || data.points.length < 2}
                  onClick={() => {
                    if (!data || data.points.length < 2) return
                    if (!playing && idx >= data.points.length - 1) setIdx(0)
                    setPlaying((v) => !v)
                  }}
                  title={playing ? 'Пауза' : 'Воспроизвести движение за период'}>
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </Button>
                <div className="inline-flex overflow-hidden rounded-lg border border-slate-200">
                  {[1, 2, 4, 8].map((s) => (
                    <button key={s} type="button" onClick={() => setSpeed(s)}
                      className={`px-2 py-1 text-xs ${speed === s ? 'bg-slate-800 font-semibold text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                      aria-label={`Скорость воспроизведения ×${s}`}>
                      ×{s}
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, (data?.points.length ?? 1) - 1)}
                  value={idx}
                  onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)) }}
                  className="h-1.5 min-w-32 flex-1 accent-slate-800"
                  aria-label="Позиция на шкале движения"
                />
                <div className="min-w-44 text-xs tabular-nums text-slate-600">
                  {fmtDateT(curPoint?.at)} {fmtTime(curPoint?.at)}
                  {curPoint?.speedKmh != null && <span className="ml-1 text-slate-400">· {Math.round(curPoint.speedKmh)} км/ч</span>}
                  {curPoint?.devKm != null && curPoint.devKm > devKmLimit && <span className="ml-1 font-semibold text-red-600">· откл. {curPoint.devKm} км</span>}
                </div>
                {data && (
                  <div className="text-[11px] text-slate-400">
                    {fmtTime(data.stats.firstAt)} — {fmtTime(data.stats.lastAt)} · {data.points.length} точек
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Правая колонка: статистика + журнал движения */}
          <div className="flex w-full min-h-0 flex-col gap-3 border-t border-slate-100 lg:w-[420px] lg:border-l lg:border-t-0">
            <div className="grid grid-cols-2 gap-2 p-3 pb-0">
              <Stat label="Пройдено" value={`${data?.stats.distanceKm ?? 0} км`} hint="Пробег по треку за период" />
              <Stat label="В движении" value={data ? fmtMin(data.stats.movingMin) : '—'} hint="Время в пути (скорость выше порога простоя)" />
              <Stat label="В простое" value={data ? fmtMin(data.stats.idleMin) : '—'} hint={`Стоянки дольше ${CONSTANTS.TRACK_STOP_MIN} мин фиксируются в журнале`} />
              <Stat label="Макс. отклонение" value={data?.stats.maxDeviationKm ? `${data.stats.maxDeviationKm} км` : '—'}
                hint={`Дальше ${devKmLimit} км от плановой линии — «отклонение от маршрута»`} danger={!!data?.stats.maxDeviationKm} />
            </div>
            <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
              <div className="mb-1.5 flex items-center gap-2">
                <Timer className="h-4 w-4 text-slate-400" aria-hidden />
                <span className="text-sm font-bold text-slate-900">Журнал движения</span>
                <span className="text-xs text-slate-400">({data?.events.length ?? 0})</span>
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                {(data?.events ?? []).length === 0 && !loading && (
                  <div className="py-6 text-center text-xs text-slate-400">
                    {data && data.points.length > 0 ? 'Событий нет: движение равномерное' : 'Нет данных за период'}
                  </div>
                )}
                {(data?.events ?? []).map((ev, i) => <EventRow key={i} ev={ev} onClick={showEvent} />)}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Stat({ label, value, hint, danger }: { label: string; value: string; hint: string; danger?: boolean }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" title={hint}>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className={`text-sm font-bold tabular-nums ${danger ? 'text-red-600' : 'text-slate-800'}`}>{value}</div>
    </div>
  )
}

const EVENT_META: Record<TrackEvent['kind'], { title: string; cls: string; icon: React.ReactNode }> = {
  control_point: { title: 'Контрольная точка преодолена', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: <Flag className="h-3.5 w-3.5" aria-hidden /> },
  stop: { title: 'Долгий простой', cls: 'text-amber-700 bg-amber-50 border-amber-200', icon: <Coffee className="h-3.5 w-3.5" aria-hidden /> },
  deviation: { title: 'Отклонение от маршрута', cls: 'text-red-700 bg-red-50 border-red-200', icon: <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> },
  gap: { title: 'Нет данных GPS', cls: 'text-slate-600 bg-slate-100 border-slate-200', icon: <WifiOff className="h-3.5 w-3.5" aria-hidden /> },
}

function EventRow({ ev, onClick }: { ev: TrackEvent; onClick: (lat: number, lng: number) => void }) {
  const m = EVENT_META[ev.kind]
  const body = ev.kind === 'control_point'
    ? <span>{ev.label} — контрольная точка позади</span>
    : ev.kind === 'stop'
      ? <span>Стоянка {fmtMin(ev.minutes)}{ev.place ? ` · ${ev.place}` : ''}</span>
      : ev.kind === 'deviation'
        ? <span>Сошёл с плановой линии до {ev.maxKm} км{ev.place ? ` · ${ev.place}` : ''}</span>
        : <span>Разрыв телеметрии {fmtMin(ev.minutes)}</span>
  const clickable = ev.kind !== 'gap'
  return (
    <button
      type="button"
      disabled={!clickable}
      onClick={() => clickable && onClick(ev.lat, ev.lng)}
      className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${m.cls} ${clickable ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}
      title={clickable ? 'Показать на карте' : undefined}
    >
      <div className="flex items-center gap-1.5">
        {m.icon}
        <span className="text-xs font-semibold">{m.title}</span>
        <span className="ml-auto text-[10px] tabular-nums opacity-70">
          {ev.kind === 'gap' ? `${fmtTime(ev.at)}–${fmtTime(ev.to)}` : fmtTime(ev.at)}
        </span>
      </div>
      <div className="mt-0.5 pl-5 text-[11px] leading-snug opacity-90">{body}</div>
    </button>
  )
}

// ---------------------------------------------------------------------------
// Карта слоя мониторинга
// ---------------------------------------------------------------------------

function TrackMap({ data, devKmLimit, idx, playing, flying }: {
  data: TrackData | null
  devKmLimit: number
  idx: number
  playing: boolean
  flying: { lat: number; lng: number; ts: number } | null
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LMap | null>(null)
  const leafletRef = useRef<typeof import('leaflet') | null>(null)
  const routeRef = useRef<LPolyline | null>(null)
  const trackLayerRef = useRef<LayerGroup | null>(null)
  const markLayerRef = useRef<LayerGroup | null>(null)
  const liveRef = useRef<LMarker | null>(null)
  const playRef = useRef<LMarker | null>(null)
  const fittedRef = useRef('')
  const flyTsRef = useRef(0)
  const [ready, setReady] = useState(false)

  // раскраска трека: пары точек → сегменты «движение» (teal) / «отклонение» (red)
  const segments = useMemo(() => {
    if (!data || data.points.length < 2) return []
    const segs: { pts: [number, number][]; dev: boolean }[] = []
    let cur: [number, number][] = [[data.points[0]!.lat, data.points[0]!.lng]]
    let curDev = (data.points[0]!.devKm ?? 0) > devKmLimit
    for (let i = 1; i < data.points.length; i++) {
      const p = data.points[i]!
      const dev = (p.devKm ?? 0) > devKmLimit
      if (dev !== curDev) {
        segs.push({ pts: cur, dev: curDev })
        cur = []
        curDev = dev
      }
      cur.push([p.lat, p.lng])
    }
    if (cur.length > 1) segs.push({ pts: cur, dev: curDev })
    return segs
  }, [data, devKmLimit])

  // отрисованная часть трека при воспроизведении
  const playedLine = useMemo(() => {
    if (!data || idx >= data.points.length - 1) return null
    return data.points.slice(0, idx + 1).map((p) => [p.lat, p.lng] as [number, number])
  }, [data, idx])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const L = (await import('leaflet')).default
      if (cancelled || !containerRef.current || mapRef.current) return
      leafletRef.current = L
      const map = L.map(containerRef.current, { wheelPxPerZoomLevel: 120 }).setView([45.0355, 38.9753], 8)
      L.tileLayer('/api/map-tile/{z}/{x}/{y}.png', { maxZoom: 18, updateWhenZooming: false, keepBuffer: 5, noWrap: true }).addTo(map)
      mapRef.current = map
      trackLayerRef.current = L.layerGroup().addTo(map)
      markLayerRef.current = L.layerGroup().addTo(map)
      setReady(true)
    })()
    return () => {
      cancelled = true
      mapRef.current?.remove()
      mapRef.current = null
      trackLayerRef.current = null
      markLayerRef.current = null
      liveRef.current = null
      playRef.current = null
      routeRef.current = null
      fittedRef.current = ''
    }
  }, [])

  // плановая линия + контрольные точки + маркеры событий
  useEffect(() => {
    const L = leafletRef.current
    const map = mapRef.current
    const trackLayer = trackLayerRef.current
    const markLayer = markLayerRef.current
    if (!L || !map || !ready || !trackLayer || !markLayer || !data) return

    // плановый маршрут
    if (routeRef.current) { routeRef.current.remove(); routeRef.current = null }
    if (data.route && data.route.points.length >= 2) {
      const line = data.route.points.map((p) => [p[0], p[1]] as [number, number])
      routeRef.current = L.polyline(line, {
        color: '#475569', weight: 3, opacity: 0.75,
        dashArray: data.route.source === 'cities' ? '8 8' : undefined,
      }).addTo(map)
        .bindTooltip(`Плановый маршрут · ${data.route.distanceKm} км`, { sticky: true })
    }

    // трек: сегменты по цвету
    trackLayer.clearLayers()
    for (const seg of segments) {
      if (seg.pts.length < 2) continue
      L.polyline(seg.pts, {
        color: seg.dev ? '#dc2626' : '#0d9488',
        weight: 3.5, opacity: 0.85,
        dashArray: seg.dev ? '2 6' : undefined,
      }).addTo(trackLayer)
    }

    // маркеры: контрольные точки, простои, отклонения
    markLayer.clearLayers()
    data.controlPoints.forEach((cp, i) => {
      const passed = !!cp.passedAt
      const icon = L.divIcon({
        className: '',
        html:
          `<div style="display:flex;align-items:center;gap:3px">` +
          `<div style="width:20px;height:20px;border-radius:9999px;display:flex;align-items:center;justify-content:center;` +
          `background:${passed ? '#059669' : '#fff'};border:2px solid ${passed ? '#059669' : '#64748b'};` +
          `box-shadow:0 1px 4px rgba(15,23,42,.35);font-size:11px;line-height:1">${passed ? '✓' : ''}</div>` +
          `</div>`,
        iconSize: [20, 20], iconAnchor: [10, 10],
      })
      L.marker([cp.lat, cp.lng], { icon }).addTo(markLayer)
        .bindPopup(
          `<div style="font-size:12px;line-height:1.5"><b>${i === 0 || i === data.controlPoints.length - 1 ? '' : 'Контрольная точка · '}${cp.label}</b><br/>` +
          `${passed ? `Преодолена: ${fmtTime(cp.passedAt)}` : 'Ещё не пройдена'}</div>`,
        )
    })
    for (const ev of data.events) {
      if (ev.kind === 'stop') {
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:26px;height:26px;border-radius:8px;background:#f59e0b;border:2px solid #fff;` +
            `box-shadow:0 1px 5px rgba(15,23,42,.4);display:flex;align-items:center;justify-content:center;font-size:14px">☕</div>`,
          iconSize: [26, 26], iconAnchor: [13, 13],
        })
        L.marker([ev.lat, ev.lng], { icon, zIndexOffset: 200 }).addTo(markLayer)
          .bindPopup(`<div style="font-size:12px;line-height:1.5"><b>Долгий простой</b><br/>${fmtMin(ev.minutes)} · ${fmtTime(ev.at)}–${fmtTime(ev.to)}${ev.place ? `<br/>${ev.place}` : ''}</div>`)
      } else if (ev.kind === 'deviation') {
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:26px;height:26px;border-radius:8px;background:#dc2626;border:2px solid #fff;` +
            `box-shadow:0 1px 5px rgba(15,23,42,.4);display:flex;align-items:center;justify-content:center;font-size:14px">⚠</div>`,
          iconSize: [26, 26], iconAnchor: [13, 13],
        })
        L.marker([ev.lat, ev.lng], { icon, zIndexOffset: 200 }).addTo(markLayer)
          .bindPopup(`<div style="font-size:12px;line-height:1.5"><b>Отклонение от маршрута</b><br/>до ${ev.maxKm} км · ${fmtTime(ev.at)}–${fmtTime(ev.to)}</div>`)
      }
    }

    // текущая позиция (живая телеметрия)
    if (liveRef.current) { liveRef.current.remove(); liveRef.current = null }
    if (data.online.point) {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:30px;height:30px;border-radius:9999px;background:#1d4ed8;border:2px solid #fff;` +
          `box-shadow:0 1px 6px rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-size:15px">🚚</div>`,
        iconSize: [30, 30], iconAnchor: [15, 15],
      })
      liveRef.current = L.marker(data.online.point, { icon, zIndexOffset: 500 }).addTo(map)
        .bindPopup(`<div style="font-size:12px;line-height:1.5"><b>Сейчас</b><br/>${fmtTime(data.online.pointAt)} · ${data.online.status}</div>`)
    }

    // первичный масштаб: весь трек + маршрут
    const fitKey = `${data.range.from}|${data.range.to}|${data.points.length}`
    if (fittedRef.current !== fitKey) {
      fittedRef.current = fitKey
      const all: [number, number][] = [
        ...data.route?.points.map((p) => [p[0], p[1]] as [number, number]) ?? [],
        ...data.points.map((p) => [p.lat, p.lng] as [number, number]),
      ]
      if (all.length === 1) map.setView(all[0]!, 11)
      else if (all.length > 1) map.fitBounds(L.latLngBounds(all).pad(0.15), { maxZoom: 12 })
    }
  }, [data, segments, ready])

  // проигранная часть трека при воспроизведении + маркер игрока
  useEffect(() => {
    const L = leafletRef.current
    const map = mapRef.current
    if (!L || !map || !ready || !data || data.points.length === 0) return
    const p = data.points[Math.min(Math.max(0, idx), data.points.length - 1)]!
    const icon = L.divIcon({
      className: '',
      html: `<div style="position:relative;width:22px;height:22px">` +
        `<span class="drv-pulse" style="--dot:#0f766e"></span>` +
        `<div style="position:absolute;inset:0;border-radius:9999px;background:#0f766e;border:2px solid #fff;` +
        `box-shadow:0 1px 5px rgba(15,23,42,.45)"></div></div>`,
      iconSize: [22, 22], iconAnchor: [11, 11],
    })
    if (playRef.current) {
      playRef.current.setLatLng([p.lat, p.lng])
    } else {
      playRef.current = L.marker([p.lat, p.lng], { icon, zIndexOffset: 600 }).addTo(map)
    }
  }, [data, idx, playing, ready])

  // наведение из журнала
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !flying) return
    if (flyTsRef.current === flying.ts) return
    flyTsRef.current = flying.ts
    map.flyTo([flying.lat, flying.lng], Math.max(map.getZoom(), 11), { duration: 0.7 })
  }, [flying, ready])

  return <div ref={containerRef} className="h-full w-full isolate" />
}
