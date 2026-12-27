'use client'

/**
 * «Обратный груз из точки» — модал поиска обратки ПОД ВОДИТЕЛЯ вокруг точки
 * маршрута (гиперссылка на точке погрузки/выгрузки в разделе «Планирование»).
 *
 * Логист видит, что состав скоро освободится на выгрузке → кликает точку →
 * платформа ищет грузы закрытых площадок ATI.SU (бесплатный кэш), у которых
 * ПОГРУЗКА в радиусе (по умолчанию +100 км — как в реальной работе диспетчера:
 * подъезд порожняком до 100 км ещё выгоден). Дальше пути:
 *  — «Обраткой к рейсу» — ГЛАВНАЯ КНОПКА (сценарий «под водителя», а не
 *    «под заявку»): найденный груз сразу становится обратным плечом рейса
 *    этого водителя — заявка берётся с площадки автоматически и продолжает
 *    согласование параллельно; водитель получает уведомление;
 *  — «Взять в заявки» — груз площадки уходит в заявку биржи (AtiDeal) со всеми
 *    данными: фирма, контакты, груз — платформа подтянет их сама;
 *  — «Создать заявку в поток» — черновик заявки «АЭМЗ потока» с автозаполнением;
 *  — «Искать на ATI.SU» — переход на открытую биржу: город уже в буфере обмена.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, ExternalLink, Loader2, MapPin, PackageSearch, Plus, Radar, Repeat2, Search, Truck,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Input } from '@/components/ui/input'
import { Pill } from '@/components/kontur/proto/bits'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'
import { openAtiBackhaulSearch } from '@/lib/kontur/atisu/ati-link'
import { authFetch } from '@/lib/kontur/session-token'
import { useToast } from '@/hooks/use-toast'
import type { PlanningRadiusResponse, PlanningRadiusLoad } from '@/lib/kontur/client-types'

const RADIUS_OPTIONS = [50, 100, 150, 200, 300] as const

const plural = (n: number, forms: [string, string, string]): string => {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return forms[2]
  if (b > 1 && b < 5) return forms[1]
  if (b === 1) return forms[0]
  return forms[2]
}

export function RadiusLoadDialog({ point, kind, tripId, trip, onClose, onChanged, onCreateIntake }: {
  /** точка маршрута, вокруг которой ищем грузы */
  point: string | null
  /** откуда открыли: выгрузка — поиск обратки, погрузка — «кто едет туда же» */
  kind: 'unload' | 'load'
  /** рейс, для которого ищем обратку (подсказка в шапке) */
  tripId?: string | null
  /** водитель рейса — для кнопки «Обраткой к рейсу» (главный сценарий «под водителя») */
  trip?: { driverName: string; vehicleLabel: string } | null
  onClose: () => void
  /** перечитать общий state после «Взять в заявки» / «Обраткой к рейсу» */
  onChanged: () => void
  /** создать заявку «АЭМЗ потока» с автозаполнением из найденного груза */
  onCreateIntake: (load: PlanningRadiusLoad, searchPoint: string, radiusKm: number) => void
}) {
  const { toast } = useToast()
  const atiCities = useAtiCities()
  const [radiusKm, setRadiusKm] = useState<number>(100)
  const [data, setData] = useState<PlanningRadiusResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyLoadId, setBusyLoadId] = useState<string | null>(null)
  const [busyAttachId, setBusyAttachId] = useState<string | null>(null)
  const [q, setQ] = useState('')

  const open = !!point

  // координаты точки: локальный справочник → словарь ATI (тот же порядок, что
  // в мини-картах) — передаём на сервер, чтобы радиус считался точно
  const geo = useMemo(() => (point ? resolvePointWithAti(point, atiCities) : null), [point, atiCities])

  const search = useCallback(async (r: number) => {
    if (!point) return
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ near: point, radiusKm: String(r), limit: '30' })
      if (geo) {
        params.set('lat', String(geo.lat))
        params.set('lng', String(geo.lng))
      }
      const res = await authFetch(`/api/planning?${params.toString()}`)
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setData(json as PlanningRadiusResponse)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [point, geo])

  useEffect(() => {
    if (open) void search(radiusKm)
  }, [open, radiusKm, search]) // eslint-disable-line react-hooks/exhaustive-deps

  const loads = useMemo(() => {
    const rows = data?.loads ?? []
    const needle = q.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((l) =>
      [l.cargo, l.from, l.to, l.boardName, l.cargoNumber].some((x) => (x ?? '').toLowerCase().includes(needle)))
  }, [data, q])

  async function claim(l: PlanningRadiusLoad) {
    setBusyLoadId(l.loadId)
    try {
      const res = await authFetch('/api/atisu/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', loadId: l.loadId }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Груз взят в заявки', description: 'Заявка со всеми данными — в разделе ATI.SU; назначьте состав' })
      await search(radiusKm)
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось взять груз', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusyLoadId(null)
    }
  }

  // ——— главный сценарий «под водителя»: груз сразу обратным плечом к рейсу ———
  // заявка берётся с площадки автоматически и продолжает согласование
  // параллельно; рейс снимается с «ждёт обратку», водитель получает уведомление
  async function attachToTrip(l: PlanningRadiusLoad) {
    if (!tripId) return
    setBusyAttachId(l.loadId)
    try {
      const res = await authFetch('/api/planning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'backhaul', loadId: l.loadId, tripId }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({ title: 'Обратка закреплена за рейсом', description: json?.message })
      await search(radiusKm)
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось закрепить обратку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusyAttachId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <Radar className="h-4 w-4 text-violet-600" aria-hidden />
            {kind === 'unload' ? 'Обратный груз из точки' : 'Грузы вокруг точки'}
            <span className="flex min-w-0 items-center gap-1 font-bold text-slate-900">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
              {point}
            </span>
            {trip && (
              <span
                className="inline-flex min-w-0 items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800"
                title={`Груз закрепится обратным плечом за текущим рейсом водителя ${trip.driverName} · ${trip.vehicleLabel}`}
              >
                <Truck className="h-3 w-3 shrink-0" aria-hidden />
                обратка для {trip.driverName}
              </span>
            )}
            {data?.center?.lat != null && (
              <span className="font-mono text-[10px] font-normal text-slate-400">
                {data.center.lat.toFixed(2)}, {data.center.lng?.toFixed(2)}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5">
          {/* фильтры: радиус-чипы + поиск по выдаче + переход на биржу */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Радиус от точки:</span>
            {RADIUS_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRadiusKm(r)}
                className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${
                  radiusKm === r ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                }`}
                title={`Грузы, у которых погрузка в ${r} км от «${point}»`}
              >
                {r === 100 ? '+100 км' : `${r} км`}
              </button>
            ))}
            <div className="relative ml-auto w-56">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по грузам…" className="h-8 pl-7 text-xs" />
            </div>
            <Button
              size="sm" variant="outline" className="h-8 text-[11px]"
              onClick={() => {
                if (!point) return
                void openAtiBackhaulSearch(point.split(',')[0].replace(/\s*\(.*\)\s*$/, '').trim()).then(({ copied }) => {
                  if (copied) toast({ title: 'Город в буфере обмена', description: 'Вставьте его в поле «Загрузка» на открытой бирже ATI.SU (Ctrl+V)' })
                })
              }}
              title="Открыть биржу грузов ATI.SU в новой вкладке: город скопируется в буфер — вставьте в поле «Загрузка» (Ctrl+V)"
            >
              <ExternalLink className="mr-1 h-3 w-3" aria-hidden />Искать на ATI.SU
            </Button>
          </div>

          {loading && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-6 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Ищем грузы в радиусе {radiusKm} км…
            </div>
          )}

          {error && !loading && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
          )}

          {!loading && !error && data && (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>
                  Найдено <b className="text-slate-800">{data.total}</b> {plural(data.total, ['груз', 'груза', 'грузов'])} площадок ATI.SU
                  · свободных <b className="text-emerald-700">{data.freeCount}</b>
                </span>
                {data.center?.lat == null && (
                  <Pill className="bg-amber-50 text-amber-700">точка не опознана по координатам — поиск по точному городу</Pill>
                )}
                {data.center?.resolvedBy === 'platform' && (
                  <Pill className="bg-sky-50 text-sky-700">координаты — из справочника платформы</Pill>
                )}
              </div>

              {loads.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
                  <PackageSearch className="mx-auto mb-2 h-8 w-8 text-slate-300" aria-hidden />
                  <p className="font-medium text-slate-700">В радиусе {radiusKm} км свободных грузов нет</p>
                  <p className="mt-1 text-xs text-slate-400">
                    Увеличьте радиус, поищите на открытой бирже ATI.SU или создайте заявку вручную — данные подтянутся из реестров
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {loads.map((l) => (
                    <LoadCard
                      key={l.loadId}
                      load={l}
                      busy={busyLoadId === l.loadId}
                      busyOther={(busyLoadId != null && busyLoadId !== l.loadId) || busyAttachId != null}
                      onClaim={() => void claim(l)}
                      onCreateIntake={() => onCreateIntake(l, point ?? '', radiusKm)}
                      onAttach={tripId ? { driverName: trip?.driverName ?? null, busy: busyAttachId === l.loadId, onAttach: () => void attachToTrip(l) } : null}
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {/* ручной путь: заявка в поток с автозаполнением из реестров */}
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-800">Нашли груз на открытой бирже ATI.SU?</div>
              <div className="mt-0.5 text-xs leading-snug text-slate-500">
                Заведите заявку в «АЭМЗ поток»: если фирма уже есть в наших реестрах (тетрадь контактов, история заказов, заявки
                ATI.SU) — статичные данные подставятся автоматически.
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => {
                if (!point) return
                onCreateIntake({
                  id: '', loadId: '', cargoNumber: null, boardName: null,
                  from: point, fromRegion: null, to: '', toRegion: null,
                  km: null, bodies: null, cargo: '', weightT: null, volumeM3: null,
                  loadDateFrom: null, loadDateTo: null, rate: null, perKm: null,
                  payment: null, note: null, offerCount: null,
                  distanceKm: null, claimed: false, claimedBy: null,
                }, point, radiusKm)
              }}
              title="Создать заявку в «АЭМЗ поток» с автозаполнением из реестров"
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />Создать заявку в поток
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** карточка найденного груза: маршрут, груз, ставка + расстояние от точки.
 *  onAttach — контекст водителя: груз можно сразу закрепить обратным плечом
 *  за его рейсом (главная кнопка сценария «под водителя») */
function LoadCard({ load, busy, busyOther, onClaim, onCreateIntake, onAttach }: {
  load: PlanningRadiusLoad
  busy: boolean
  busyOther: boolean
  onClaim: () => void
  onCreateIntake: () => void
  onAttach: { driverName: string | null; busy: boolean; onAttach: () => void } | null
}) {
  return (
    <div className={`rounded-lg border px-3 py-2.5 transition-colors ${load.claimed ? 'border-slate-200 bg-slate-50/70' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-2">
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${load.claimed ? 'bg-slate-100 text-slate-400' : 'bg-violet-50 text-violet-600'}`}>
            {load.claimed ? <Truck className="h-4 w-4" aria-hidden /> : <Repeat2 className="h-4 w-4" aria-hidden />}
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5 truncate text-sm font-semibold text-slate-900" title={`${load.from} → ${load.to}`}>
              {load.from}
              <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
              {load.to}
            </div>
            <div className="truncate text-xs text-slate-500">
              {load.cargo || '—'}
              {load.weightT != null ? ` · ${load.weightT} т` : ''}
              {load.volumeM3 != null ? ` · ${load.volumeM3} м³` : ''}
              {load.loadDateFrom ? ` · погрузка ${load.loadDateFrom}${load.loadDateTo && load.loadDateTo !== load.loadDateFrom ? `–${load.loadDateTo}` : ''}` : ''}
            </div>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-1">
          {load.distanceKm != null && (
            <Pill className="bg-sky-50 font-mono font-semibold text-sky-700" >{load.distanceKm} км от точки</Pill>
          )}
          {load.rate != null ? (
            <Pill className="bg-emerald-50 font-semibold text-emerald-700">{load.rate.toLocaleString('ru-RU')} ₽</Pill>
          ) : (
            <Pill className="bg-slate-50 text-slate-500">ставка по запросу</Pill>
          )}
          {load.km != null && <Pill className="bg-slate-50 text-slate-500">~{load.km} км</Pill>}
          {load.boardName && <Pill className="bg-slate-50 text-slate-600">{load.boardName}</Pill>}
          {load.cargoNumber && (
            <span className="font-mono text-[10px] text-slate-400" title="№ груза на ATI.SU (копируется кнопкой на карточке карты)">{load.cargoNumber}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {load.claimed ? (
            <span className="inline-flex h-8 items-center rounded-md bg-slate-100 px-2.5 text-[11px] font-medium text-slate-500" title={load.claimedBy ? `Уже взята в заявки (${load.claimedBy})` : 'Уже взята в заявки'}>
              в заявках{load.claimedBy ? ` · ${load.claimedBy}` : ''}
            </span>
          ) : (
            <>
              {onAttach && (
                <Button
                  size="sm" className="h-8 text-[11px]" disabled={busy || busyOther}
                  onClick={onAttach.onAttach}
                  title={`Груз станет обратным плечом рейса водителя${onAttach.driverName ? ` ${onAttach.driverName}` : ''}: заявка возьмётся с площадки и продолжит согласование, водитель получит уведомление`}
                >
                  {onAttach.busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden /> : <Repeat2 className="mr-1 h-3 w-3" aria-hidden />}
                  Обраткой к рейсу
                </Button>
              )}
              <Button size="sm" variant="outline" className="h-8 text-[11px]" disabled={busy || busyOther} onClick={onClaim} title="Взять груз в заявки: платформа создаст заявку со всеми данными грузовладельца">
                Взять в заявки
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-[11px]" disabled={busy || busyOther} onClick={onCreateIntake} title="Завести заявку в «АЭМЗ поток» с автозаполнением из этого груза">
                <Plus className="mr-1 h-3 w-3" aria-hidden />В поток
              </Button>
            </>
          )}
        </div>
      </div>
      {load.note && (
        <div className="mt-1.5 line-clamp-2 rounded-md bg-slate-50 px-2 py-1 text-[11px] leading-snug text-slate-500" title={load.note}>
          {load.note}
        </div>
      )}
    </div>
  )
}

function P({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] ${className ?? 'text-slate-600'}`}>{children}</span>
}
