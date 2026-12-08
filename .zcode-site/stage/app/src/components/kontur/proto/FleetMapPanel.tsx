'use client'

/**
 * «Планирование» → вид «Карта» — ТОЛЬКО КАРТА, без карточек слева и справа:
 * машины парка — цветные индикаторы с БОЛЬШИМИ стрелками курса, дуги с большими
 * стрелками ведут машину к её точке (погрузка / выгрузка / новая погрузка).
 *
 * Цвет машины = заданию (индикатор):
 *   синий    — едет на погрузку / загружается;
 *   зелёный  — с грузом — к точке выгрузки / выгружается;
 *   серый    — порожний — к точке новой загрузки / на базу (обратка):
 *             дуга к цели ПУНКТИРНАЯ — «ещё не груз» (доктрина палитры);
 *   серый    — свободен (на базе); красный — ремонт.
 *   (порожний и свободный — один серый: различает дуга-задание)
 *
 * Позиции — из телеметрии «Мониторинга» (если есть право/связь); без телеметрии
 * машина ставится по плану плеча (город погрузки→выгрузки, доля по плановым
 * датам) или на базу АЭМЗ. Курс — телеметрия в движении, иначе азимут на цель.
 *
 * ПАПКИ ВИДОВ ТС (плавающая панель над картой): виды выводятся из парка
 * (прицеп рейса/закрепления: «Шторный», «Бортовой», без прицепа — «Тягач
 * соло»), папки пользователь создаёт сам; выбранная папка ПОДСВЕЧИВАЕТ машины
 * своих видов (остальные — серые), выбор конкретного вида сужает дальше.
 * Папки хранятся в этом браузере (localStorage).
 */
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FolderPlus, Layers, PenLine, Trash2,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Input } from '@/components/kontur/ui/input'
import { authFetch } from '@/lib/kontur/session-token'
import { bearingDeg, cityGeo, cityLabel, interpolate, type LatLng } from '@/lib/kontur/geo'
import { CONSTANTS, MONITOR_STATUSES, STATUS_LABELS } from '@/lib/kontur/constants'
import { BASE_CITY } from '@/lib/zone-map-data'
import type { Driver, StateResponse, Trailer, Vehicle } from '@/lib/kontur/client-types'
import type { MonitorRow } from './MonitoringPanel'
import type { DriverPin, ZoneFlow, ZoneMarker } from '@/components/platform/zone-map-view'

/** Карта Leaflet работает только в браузере — без SSR (как «Карта заказов») */
const ZoneMapView = dynamic(() => import('@/components/platform/zone-map-view'), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-slate-500">Загружаем карту…</div>,
})

// ——— цвет-индикатор = заданию машины ———

type Mission = 'to_load' | 'to_unload' | 'to_new_load' | 'free' | 'repair'

const MISSION_META: Record<Mission, { color: string; label: string; arrow: string }> = {
  to_load: { color: '#2563eb', label: 'едет на погрузку / загружается', arrow: 'к точке погрузки' },
  to_unload: { color: '#059669', label: 'с грузом — к точке выгрузки', arrow: 'к точке выгрузки' },
  to_new_load: { color: '#64748b', label: 'порожний — к точке новой загрузки / на базу (дуга пунктиром)', arrow: 'к новой погрузке' },
  free: { color: '#64748b', label: 'свободен — на базе', arrow: '' },
  repair: { color: '#dc2626', label: 'в ремонте', arrow: '' },
}
const GREY = '#94a3b8'

// ——— модель машины на карте ———

type FleetV = {
  vehicle: Vehicle
  driver: Driver | null
  trailer: Trailer | null
  /** вид ТС (для папок): тип прицепа или «Тягач без прицепа» */
  typeLabel: string
  mission: Mission
  /** текущая позиция [lat, lng] */
  position: LatLng
  /** курс, град (телеметрия в движении, иначе азимут на цель) */
  heading: number | null
  /** цель машины: точка погрузки/выгрузки/новой погрузки/базы */
  target: { geo: LatLng; label: string; kind: 'load' | 'unload' | 'new_load' | 'base' } | null
  track: [number, number][] | null
  statusLabel: string
  /** строки всплывающей карточки машины */
  rows: string[]
  /** совпала ли с выбранной папкой/видом (подсветка) */
  match: boolean
}

// ——— папки видов ТС (хранятся в браузере) ———

type FleetFolder = { id: string; name: string; types: string[] }
const FOLDERS_KEY = 'aemz.fleet.folders.v1'

const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

/** Первичные папки при первом открытии вида: автопоезда по прицепам + соло.
 *  Виды — как их выводит парк (тип прицепа, «Тягач без прицепа»); пустая
 *  папка при выборе гасила бы все машины — поэтому сажаем сразу наполненные */
function seedFolders(): FleetFolder[] {
  return [
    { id: `f-${Date.now()}-1`, name: 'Автопоезда (с прицепом)', types: ['Шторный', 'Бортовой'] },
    { id: `f-${Date.now()}-2`, name: 'Тягачи соло', types: ['Тягач без прицепа'] },
  ]
}

function loadFolders(): FleetFolder[] | null {
  try {
    const raw = localStorage.getItem(FOLDERS_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    if (!Array.isArray(v)) return null
    return v.filter((f) => f && typeof f.name === 'string' && Array.isArray(f.types))
  } catch {
    return null
  }
}

function saveFolders(list: FleetFolder[]): void {
  try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(list)) } catch { /* приватный режим */ }
}

// ——— панель вида ———

export function FleetMapPanel({ state, query = '', highlightVehicleId = null, onSelectVehicle, extraMarkers = [], extraFlows = [], heightClass = 'h-[78vh] min-h-[560px]' }: {
  state: StateResponse
  query?: string
  /** выбранная в консоли машина: синее пульсирующее кольцо выбора на карте */
  highlightVehicleId?: string | null
  /** клик по машине на карте — выбор в консоли (пул ↔ карта ↔ инспектор) */
  onSelectVehicle?: (vehicleId: string) => void
  /** внешние маркеры консоли (мигающие точки выбранного заказа/груза ATI) */
  extraMarkers?: ZoneMarker[]
  /** внешние дуги консоли: превью черновика плеча возврата — ПУНКТИРОМ (потенциал) */
  extraFlows?: ZoneFlow[]
  /** высота контейнера карты — консоль уменьшает, соло-вид оставляет большим */
  heightClass?: string
}) {
  // телеметрия «Мониторинга» — позиции машин; без права/связи работает fallback
  const [monitorRows, setMonitorRows] = useState<MonitorRow[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const res = await authFetch('/api/monitor')
        if (!alive) return
        if (res.ok) {
          const d = await res.json()
          if (alive && d && Array.isArray(d.rows)) setMonitorRows(d.rows)
        }
      } catch { /* без мониторинга карта живёт на плане плеч */ }
    }
    void load()
    const t = setInterval(() => void load(), Math.max(15, CONSTANTS.MONITOR_POLL_SEC) * 1000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  // ——— виды ТС и папки ———
  const [folders, setFolders] = useState<FleetFolder[]>([])
  const [folderId, setFolderId] = useState<string | null>(null)
  const [typeSel, setTypeSel] = useState<string | null>(null)
  const [panelOpen, setPanelOpen] = useState(true)
  const [newName, setNewName] = useState('')
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')

  useEffect(() => {
    const loaded = loadFolders() ?? seedFolders()
    setFolders(loaded)
    saveFolders(loaded)
  }, [])

  const fleet = useMemo<FleetV[]>(() => buildFleet(state, monitorRows, query), [state, monitorRows, query])

  // все виды парка + счётчики
  const typeCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const v of fleet) m.set(v.typeLabel, (m.get(v.typeLabel) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ru'))
  }, [fleet])

  const folder = folders.find((f) => f.id === folderId) ?? null
  /** подсвечиваемые виды: папка (или её конкретный вид), либо один вид, либо все */
  const hiTypes = folder ? (typeSel ? [typeSel] : folder.types) : typeSel ? [typeSel] : null

  const shown = useMemo(() => fleet.map((v) => ({
    ...v,
    match: !hiTypes || hiTypes.includes(v.typeLabel),
  })), [fleet, hiTypes])

  // ——— слой карты: машины, дуги-цели, точки ———
  const drivers = useMemo<DriverPin[]>(() => shown.map((v) => ({
    id: v.vehicle.id,
    lat: v.position[0],
    lng: v.position[1],
    label: v.driver?.fullName ?? v.vehicle.plate,
    color: v.match ? MISSION_META[v.mission].color : GREY,
    headingDeg: v.match ? v.heading : null,
    bigArrow: v.match && !!v.target,
    blink: v.vehicle.id === highlightVehicleId,
    track: v.match ? (v.track ?? undefined) : undefined,
    title: `${v.vehicle.brand} (${v.vehicle.plate})`,
    subtitle: `${v.match ? MISSION_META[v.mission].label : 'вид вне выбранной папки'} · ${v.typeLabel}`,
    rows: v.rows,
    note: v.match ? (v.target ? `стрелка курса: ${MISSION_META[v.mission].arrow}` : 'свободна — на базе АЭМЗ') : 'серый значок: вид не в выбранной папке',
  })), [shown, highlightVehicleId])

  const flows = useMemo<ZoneFlow[]>(() => [
    // дуги черновика консоли — ПЕРВЫМИ: потенциал читается под заданиями машин
    ...extraFlows,
    ...shown.filter((v) => v.match && v.target && v.mission !== 'free' && v.mission !== 'repair').map((v): ZoneFlow => ({
      id: `goal-${v.vehicle.id}`,
      from: [v.position[0], v.position[1]] as [number, number],
      to: [v.target!.geo[0], v.target!.geo[1]] as [number, number],
      color: MISSION_META[v.mission].color,
      count: 2, // дуга заметная
      dashed: v.mission === 'to_new_load',
      arrowScale: 2, // БОЛЬШИЕ стрелки — курс машины к точке
      title: `${v.vehicle.plate} → ${v.target!.label}`,
      subtitle: MISSION_META[v.mission].label,
      rows: v.rows,
      note: `дуга с большой стрелкой: ${MISSION_META[v.mission].arrow}`,
    })),
  ], [shown, extraFlows])

  const markers = useMemo<ZoneMarker[]>(() => {
    const out: ZoneMarker[] = []
    // база АЭМЗ — значок «АЭ»
    out.push({
      id: 'base', lat: BASE_CITY.lat, lng: BASE_CITY.lng, label: BASE_CITY.label,
      color: '#059669', count: 1, icon: 'АЭ',
      title: `${BASE_CITY.label} — база АЭМЗ`, subtitle: 'парк стоит здесь между рейсами',
      rows: [`свободных машин на базе: ${shown.filter((v) => v.mission === 'free').length}`],
    })
    // точки-цели машин: погрузки / выгрузки / новой погрузки
    const byPoint = new Map<string, { lat: number; lng: number; label: string; kind: string; color: string; plates: string[] }>()
    for (const v of shown) {
      if (!v.match || !v.target || v.mission === 'free' || v.mission === 'repair') continue
      const key = `${v.target.kind}:${v.target.label}`
      const cur = byPoint.get(key) ?? { lat: v.target.geo[0], lng: v.target.geo[1], label: v.target.label, kind: v.target.kind, color: MISSION_META[v.mission].color, plates: [] }
      cur.plates.push(v.vehicle.plate)
      byPoint.set(key, cur)
    }
    const KIND_TITLE: Record<string, string> = {
      load: 'точка погрузки', unload: 'точка выгрузки', new_load: 'точка новой загрузки', base: 'база АЭМЗ',
    }
    let dx = 0
    for (const [key, p] of byPoint) {
      out.push({
        id: `pt-${key}`, lat: p.lat, lng: p.lng, label: p.label,
        color: p.color, count: p.plates.length,
        dx: (dx = (dx + 14) % 42) - 14, // в одном городе несколько целей — раскладываем рядом
        title: `${p.label} — ${KIND_TITLE[p.kind]}`,
        subtitle: `${p.plates.length} ${p.plates.length === 1 ? 'машина' : 'машины'} идут сюда · ${KIND_TITLE[p.kind]}`,
        rows: p.plates.map((x) => `${x} · ${KIND_TITLE[p.kind]}`),
        note: 'цвет точки — задание идущих к ней машин',
      })
    }
    return out
  }, [shown])

  // внешние маркеры консоли (черновик обраток П/В + выбранный заказ/груз ATI
  // мигают точками) — идут ПЕРВЫМИ: сияние выбора читается поверх собственных точек-целей
  const allMarkers = useMemo<ZoneMarker[]>(() => [...extraMarkers, ...markers], [extraMarkers, markers])

  const counts = useMemo(() => ({
    to_load: shown.filter((v) => v.match && v.mission === 'to_load').length,
    to_unload: shown.filter((v) => v.match && v.mission === 'to_unload').length,
    to_new_load: shown.filter((v) => v.match && v.mission === 'to_new_load').length,
    free: shown.filter((v) => v.match && v.mission === 'free').length,
    repair: shown.filter((v) => v.mission === 'repair').length,
  }), [shown])

  function mutateFolders(next: FleetFolder[]) {
    setFolders(next)
    saveFolders(next)
  }

  return (
    <div className={`relative ${heightClass} overflow-hidden rounded-lg border border-slate-200 bg-white`}>
      {/* зум — внизу слева: слева сверху живёт плавающая панель парка */}
      <ZoneMapView markers={allMarkers} flows={flows} drivers={drivers} minZoom={4} fitOnce zoomPosition="bottomleft" onDriverClick={onSelectVehicle} />

      {/* ——— плавающая панель: папки видов ТС (машины подсвечиваются выбором).
          Тело панели прокручивается — длинная легенда не вылезает за карту */}
      <div className="absolute left-2.5 top-2.5 z-[800] flex max-h-[calc(100%-20px)] w-[268px] flex-col rounded-lg border border-slate-200 bg-white/95 shadow-md backdrop-blur">
        <button type="button" className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-[11px] font-semibold text-slate-700"
          onClick={() => setPanelOpen((v) => !v)} aria-expanded={panelOpen}>
          <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          Парк · виды транспорта
          <span className="ml-auto shrink-0 text-[10px] font-normal text-slate-400">{fleet.length} машин</span>
        </button>

        {panelOpen && (
          <div className="space-y-2 overflow-y-auto border-t border-slate-100 px-2.5 py-2 text-[11px] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
            {/* выбор: «все» — подсвечены все */}
            <button type="button"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium transition-colors ${!folderId && !typeSel ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}
              onClick={() => { setFolderId(null); setTypeSel(null) }}
              title="Подсветить все машины парка">
              Все виды · {fleet.length}
            </button>

            {/* папки: клик — подсветить виды папки, ✎ — переименовать, ✕ — удалить */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Папки видов ТС</div>
              {folders.map((f) => {
                const active = folderId === f.id
                const cnt = fleet.filter((v) => f.types.includes(v.typeLabel)).length
                return (
                  <div key={f.id} className="flex items-center gap-1">
                    {renameId === f.id ? (
                      <input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)}
                        className="h-6 min-w-0 flex-1 rounded border border-slate-300 px-1.5 text-[11px] outline-none focus:border-blue-500"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            mutateFolders(folders.map((x) => x.id === f.id ? { ...x, name: renameText.trim() || x.name } : x))
                            setRenameId(null)
                          }
                          if (e.key === 'Escape') setRenameId(null)
                        }}
                        onBlur={() => setRenameId(null)} />
                    ) : (
                      <button type="button"
                        className={`min-w-0 flex-1 truncate rounded-md px-1.5 py-1 text-left transition-colors ${active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
                        onClick={() => { setFolderId(active ? null : f.id); setTypeSel(null) }}
                        title={`Подсветить виды папки: ${f.types.length ? f.types.join(', ') : 'папка пустая — отметьте виды внутри'}`}>
                        {f.name} · {cnt}
                      </button>
                    )}
                    <button type="button" aria-label="Переименовать папку" title="Переименовать"
                      className="shrink-0 text-slate-300 transition-colors hover:text-slate-600"
                      onClick={() => { setRenameId(f.id); setRenameText(f.name) }}>
                      <PenLine className="h-3 w-3" aria-hidden />
                    </button>
                    <button type="button" aria-label="Удалить папку" title="Удалить папку"
                      className="shrink-0 text-slate-300 transition-colors hover:text-red-500"
                      onClick={() => { mutateFolders(folders.filter((x) => x.id !== f.id)); if (folderId === f.id) setFolderId(null) }}>
                      <Trash2 className="h-3 w-3" aria-hidden />
                    </button>
                  </div>
                )
              })}
              <div className="flex items-center gap-1 pt-0.5">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Новая папка…"
                  className="h-7 min-w-0 flex-1 text-[11px]" onKeyDown={(e) => {
                    if (e.key === 'Enter' && newName.trim()) {
                      mutateFolders([...folders, { id: `f-${Date.now()}`, name: newName.trim(), types: [] }])
                      setNewName('')
                    }
                  }} />
                <Button size="sm" variant="outline" className="h-7 w-7 p-0" disabled={!newName.trim()}
                  title="Создать папку видов ТС"
                  onClick={() => {
                    if (!newName.trim()) return
                    mutateFolders([...folders, { id: `f-${Date.now()}`, name: newName.trim(), types: [] }])
                    setNewName('')
                  }}>
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            </div>

            {/* виды: конкретный вид внутри папки (или сразу, без папки) */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Виды {folder ? `папки «${folder.name}»` : 'парка'} — клик подсвечивает один вид
              </div>
              <div className="flex flex-wrap gap-1">
                {typeCounts.map(([t, n]) => {
                  const inFolder = !folder || folder.types.includes(t)
                  const active = typeSel === t
                  const mark = active ? 'border-slate-900 bg-slate-900 text-white' : inFolder ? 'border-slate-200 bg-white text-slate-700 hover:border-slate-400' : 'border-slate-100 bg-slate-50 text-slate-300'
                  return (
                    <button key={t} type="button"
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors ${mark}`}
                      title={inFolder ? 'Подсветить только этот вид' : 'Вида нет в папке — отметьте его внутри папки ниже'}
                      onClick={() => setTypeSel(active ? null : t)}>
                      {t} · {n}
                    </button>
                  )
                })}
              </div>
              {/* отметка видов в папку (только когда выбрана папка) */}
              {folder && (
                <div className="space-y-1 rounded-md border border-slate-100 bg-slate-50/60 p-1.5">
                  <div className="text-[10px] text-slate-400">Виды этой папки — отметьте галочками:</div>
                  {typeCounts.map(([t]) => (
                    <label key={t} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700">
                      <input type="checkbox" checked={folder.types.includes(t)}
                        onChange={(e) => mutateFolders(folders.map((x) => x.id === folder.id
                          ? { ...x, types: e.target.checked ? [...x.types, t] : x.types.filter((y) => y !== t) }
                          : x))}
                        className="h-3 w-3 accent-slate-700" />
                      {t}
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* легенда цветов-индикаторов */}
            <div className="space-y-1 border-t border-slate-100 pt-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Цвет машины — задание</div>
              {(['to_load', 'to_unload', 'to_new_load', 'free', 'repair'] as Mission[]).map((m) => (
                <div key={m} className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: MISSION_META[m].color }} aria-hidden />
                  {MISSION_META[m].label}{counts[m] ? ` · ${counts[m]}` : ''}
                </div>
              ))}
              <div className="text-[10px] leading-relaxed text-slate-400">
                Большая стрелка — курс машины, дуга с большой стрелкой — путь к точке
                (к новой загрузке — пунктиром: «ещё не груз»);
                вне выбранной папки/вида машины серые
              </div>
            </div>
          </div>
        )}
      </div>

      {/* конец плавающей панели — всё остальное — сама карта */}
    </div>
  )
}

// ——— сборка машин парка: задание, позиция, курс, цель ———

function buildFleet(state: StateResponse, monitorRows: MonitorRow[] | null, query: string): FleetV[] {
  const monitorByDriver = new Map((monitorRows ?? []).map((r) => [r.driverId, r]))
  const activeTrips = state.trips.filter((t) => t.status === 'active' || t.status === 'draft')
  const tripByVehicle = new Map(activeTrips.map((t) => [t.vehicleId, t]))
  const q = query.trim().toLowerCase()
  const base: LatLng = [BASE_CITY.lat, BASE_CITY.lng]

  const out: FleetV[] = []
  state.vehicles.forEach((vehicle, idx) => {
    const trip = tripByVehicle.get(vehicle.id) ?? null
    const binding = state.bindings.find((b) => b.vehicleId === vehicle.id) ?? null
    const trailer = trip?.trailer ?? binding?.trailer ?? null
    const driver = trip?.driver ?? binding?.driver ?? null
    const typeLabel = trailer ? cap(trailer.type) : 'Тягач без прицепа'

    // поиск раздела: водитель / госномер / маршрут / вид
    if (q) {
      const hay = [driver?.fullName, vehicle.plate, vehicle.brand, typeLabel, ...(trip?.legs ?? []).flatMap((l) => [l.loadPoint, l.unloadPoint])]
        .filter(Boolean).join(' ').toLowerCase()
      if (!hay.includes(q)) return
    }

    // ——— задание машины: по открытому плечу рейса ———
    const openLegs = (trip?.legs ?? []).filter((l) => l.status !== 'completed' && l.status !== 'cancelled').sort((a, b) => a.seq - b.seq)
    const leg = openLegs[0] ?? null
    const monitor = trip ? monitorByDriver.get(trip.driverId) ?? null : null

    let mission: Mission = 'free'
    let target: FleetV['target'] = null
    let statusLabel = 'свободен'
    const rows: string[] = [`${vehicle.brand} (${vehicle.plate})${trailer ? ` · прицеп ${trailer.plate} (${trailer.type})` : ''}`]
    if (driver) rows.push(`водитель: ${driver.fullName}${driver.phone ? ` · ${driver.phone}` : ''}`)
    rows.push(`вид: ${typeLabel}`)

    if (vehicle.isRepair) {
      mission = 'repair'
      statusLabel = 'в ремонте'
    } else if (leg) {
      const loadGeo = cityGeo(leg.loadPoint)
      const unloadGeo = cityGeo(leg.unloadPoint)
      const order = leg.orderId ? state.orders.find((o) => o.id === leg.orderId) : null
      const nextLeg = openLegs[1] ?? null
      if (leg.status === 'assigned' || leg.status === 'en_route_to_loading' || leg.status === 'at_loading') {
        mission = 'to_load'
        target = loadGeo ? { geo: loadGeo, label: cityLabel(leg.loadPoint), kind: 'load' } : null
        statusLabel = STATUS_LABELS[leg.status] ?? leg.status
      } else if (leg.status === 'loaded' || leg.status === 'en_route' || leg.status === 'at_unloading') {
        mission = 'to_unload'
        target = unloadGeo ? { geo: unloadGeo, label: cityLabel(leg.unloadPoint), kind: 'unload' } : null
        statusLabel = STATUS_LABELS[leg.status] ?? leg.status
      } else {
        // выгрузилась: порожний — к новой погрузке (следующее плечо) или на базу
        mission = 'to_new_load'
        const nextGeo = nextLeg ? cityGeo(nextLeg.loadPoint) : null
        target = nextGeo
          ? { geo: nextGeo, label: cityLabel(nextLeg!.loadPoint), kind: 'new_load' }
          : { geo: base, label: `${BASE_CITY.label} — база`, kind: 'base' }
        statusLabel = STATUS_LABELS[leg.status] ?? leg.status
      }
      rows.push(`плечо ${leg.seq}: ${leg.loadPoint} → ${leg.unloadPoint}`)
      if (leg.cargoDesc) rows.push(`груз: ${leg.cargoDesc}`)
      if (order) rows.push(`заказ ${order.number} · ${order.customer}`)
      if ((leg.cargoSource === 'ati' || !!leg.dealId) && trip) rows.push('груз с биржи ATI.SU')
      if (monitor?.kmLeft != null) rows.push(`до выгрузки ~${Math.round(monitor.kmLeft)} км`)
    } else if (trip?.waitingReturn) {
      mission = 'to_new_load'
      target = { geo: base, label: `${BASE_CITY.label} — база`, kind: 'base' }
      statusLabel = 'ждёт обратную загрузку'
    }
    if (monitor) rows.push(`связь: ${MONITOR_STATUSES[monitor.status] ?? monitor.status}${monitor.speedKmh ? ` · ${Math.round(monitor.speedKmh)} км/ч` : ''}`)
    if (trip) rows.push(`рейс: ${trip.driver?.fullName ?? '—'} · подтверждение ${trip.ackStatus === 'acknowledged' ? 'есть' : 'ожидается'}`)

    // ——— позиция: телеметрия → план плеча → база ———
    let position: LatLng
    let heading: number | null = null
    let track: [number, number][] | null = null
    if (monitor?.point) {
      position = [monitor.point[0], monitor.point[1]]
      if ((monitor.speedKmh ?? 0) > 1 && monitor.headingDeg != null) heading = monitor.headingDeg
      track = monitor.track?.length ? monitor.track : null
    } else if (leg && mission === 'to_unload') {
      const a = cityGeo(leg.loadPoint) ?? base
      const b = cityGeo(leg.unloadPoint) ?? base
      const t0 = leg.loadDatePlan ? new Date(leg.loadDatePlan).getTime() : null
      const t1 = leg.unloadDatePlan ? new Date(leg.unloadDatePlan).getTime() : null
      const now = Date.now()
      const t = t0 && t1 && t1 > t0 ? Math.min(0.9, Math.max(0.15, (now - t0) / (t1 - t0))) : 0.5
      position = interpolate(a, b, t)
    } else if (leg && mission === 'to_load') {
      const a = cityGeo(leg.loadPoint) ?? base
      position = [a[0] + (idx % 3) * 0.012, a[1] + ((idx % 2) * 0.02 - 0.01)]
    } else if (leg) {
      const a = cityGeo(leg.unloadPoint) ?? base
      position = [a[0] + (idx % 3) * 0.012, a[1] + ((idx % 2) * 0.02 - 0.01)]
    } else {
      // база: свободные раскладываются по стоянке вокруг завода, чтобы значки
      // не слипались в один кружок даже на дальнем зуме
      const ang = (idx * 137.5 * Math.PI) / 180
      position = [base[0] + Math.sin(ang) * 0.16, base[1] + Math.cos(ang) * 0.2]
    }
    if (heading == null && target && mission !== 'free' && mission !== 'repair') {
      heading = bearingDeg(position, target.geo)
    }

    out.push({
      vehicle, driver, trailer, typeLabel, mission, position, heading, target, track,
      statusLabel, rows, match: true,
    })
  })
  return out
}
