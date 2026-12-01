'use client'

/**
 * «АЭМЗ поток» — входящие заявки до распределения между контурами платформы.
 *
 * В будущем заявки сюда присылает 1С (кнопка «Передать заявку на АЭМЗ поток»);
 * интеграция отложена, поэтому пока заявки заводятся вручную и демо-приёмом
 * («Демо из 1С»). Логист распределяет заявку:
 *  — «В привлечённый транспорт» → черновик заявки в «Черновиках заявок»
 *    (дальше публикация на площадку и торги);
 *  — «В собственный транспорт» → заказ в «Заказах» собственного парка:
 *    сразу составом (подсказка планирования — кто скоро вернётся на АЭМЗ)
 *    или без назначения (состав подберут в «Заказах»).
 *
 * Подсказки планирования считает общий движок контура (lib/kontur/planner.ts):
 * свободные составы на базе и рейсы, возвращающиеся к окну погрузки, — те же
 * кандидаты, что и в «Планировании» / ATI.SU, чтобы все разделы сходились.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, Building2, CalendarDays, Factory, FilePen, Inbox, Loader2, Plus, RefreshCw,
  Route, Sparkles, Truck, Users,
} from 'lucide-react'
import {
  AttentionChip, EmptyState, ErrorBlock, InfoTip, LoadingBlock, Pill, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { useCan } from '@/components/platform/perms'
import { PointSelect } from '@/components/platform/point-autocomplete'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { buildPlan, dealCandidates, fmtWhen } from '@/lib/kontur/planner'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import type { PermKey } from '@/lib/perm-catalog'
import type { CargoTypeDTO, IntakeDTO } from '@/lib/types'

const TRUCK_TYPES = ['Тент', 'Борт'] as const

const STATUS_META: Record<string, { dot: string; label: string; tone?: 'warning' | 'danger' }> = {
  pending: { dot: 'bg-amber-500', label: 'ждёт распределения', tone: 'warning' },
  attracted: { dot: 'bg-blue-500', label: 'в черновиках привлечённого' },
  own: { dot: 'bg-emerald-600', label: 'в заказах собственного парка' },
}

const SOURCE_LABEL: Record<string, string> = { manual: 'вручную', demo: 'демо из 1С', api: 'API' }

const fmtCreated = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const fmtRouted = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

/** Заявка потока как «сделка» — кандидатoв считает общий движок планирования */
function pseudoDealOf(r: IntakeDTO): AtiDealDto {
  return {
    id: `intake-${r.id}`, loadId: r.number, atiId: null,
    from: r.fromPoint, fromRegion: null, to: r.toPoint, toRegion: null,
    km: null, bodies: null, cargo: r.cargo, weightT: r.tonnage > 0 ? r.tonnage : null, volumeM3: null,
    loadDateFrom: r.loadDate || null, loadDateTo: null, rate: r.rate, perKm: null, payment: null, ndsPct: null,
    carrierFirm: r.customer, carrierRating: null, contactName: null, contactPhone: null,
    stage: 'full', status: 'active', source: 'manual', comment: r.comment || null, cancelReason: null,
    agreedAt: r.createdAt, docsAt: null, createdByName: null, createdAt: r.createdAt, updatedAt: r.updatedAt,
  }
}

export default function IntakeTab({ onNavigate, liveTick }: TabProps) {
  const { toast } = useToast()
  const can = useCan()

  // ——— реестр заявок потока ———
  const [rows, setRows] = useState<IntakeDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // ——— состояние собственного парка для подсказок планирования ———
  const [state, setState] = useState<StateResponse | null>(null)
  const [stateDenied, setStateDenied] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  const hasOwnAccess = (['section:ownRequests', 'section:ownPlanning', 'section:ownOccupancy', 'section:ownRegistry', 'section:ownAtisu', 'section:ownBackhaul', 'section:ownMonitor'] as PermKey[])
    .some((k) => can(k))

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setError(null)
    try {
      const d = await api.listIntake()
      setRows(d.intake)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  const loadPark = useCallback(async () => {
    if (!hasOwnAccess) return
    try {
      const res = await authFetch('/api/state')
      if (res.status === 403) {
        setStateDenied(true)
        return
      }
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setState(json as StateResponse)
      setStateDenied(false)
    } catch {
      // подсказки необязательны — реестр работает и без них
      setState(null)
    }
  }, [hasOwnAccess])

  // микрозадача: первичная загрузка (как в page.tsx — без каскада синхронных рендеров)
  useEffect(() => { void Promise.resolve().then(() => { void load(); void loadPark() }) }, [load, loadPark])
  // живое окно: события WS (пришла заявка из 1С / распределение) и «пульс» платформы
  useLiveTab(() => { void load({ silent: true }); void loadPark() }, liveTick)

  // ——— подсказки планирования: кто скоро вернётся на АЭМЗ ———
  const plan = useMemo(() => (state ? buildPlan(state, nowTick) : null), [state, nowTick])
  const returningSoon = useMemo(
    () => (plan?.rows ?? [])
      .filter((r) => r.status !== 'free' && r.returnAt != null && r.returnAt > nowTick)
      .sort((a, b) => (a.returnAt ?? 0) - (b.returnAt ?? 0)),
    [plan, nowTick],
  )
  const freeAtBase = useMemo(
    () => (plan?.rows ?? []).filter((r) => r.status === 'free' && r.vehicleId),
    [plan],
  )
  const candidatesFor = useCallback(
    (r: IntakeDTO) => (state ? dealCandidates(pseudoDealOf(r), state, nowTick) : []),
    [state, nowTick],
  )

  const pending = rows?.filter((r) => r.status === 'pending') ?? []
  const routed = rows?.filter((r) => r.status !== 'pending') ?? []

  // ——— создание заявки (вручную) ———
  const [createOpen, setCreateOpen] = useState(false)

  // ——— диалоги распределения ———
  const [attractedTarget, setAttractedTarget] = useState<IntakeDTO | null>(null)
  const [ownTarget, setOwnTarget] = useState<IntakeDTO | null>(null)
  // подводка после распределения: куда ушла заявка и что делать дальше
  const [routedHint, setRoutedHint] = useState<{ text: string; go: 'drafts' | 'own-requests' } | null>(null)

  const createDemo = useCallback(async () => {
    setBusy('demo')
    try {
      const d = await api.createIntake({ demo: true })
      toast({ title: 'Заявка принята «из 1С» (демо)', description: `№${d.intake.number}: ${d.intake.fromPoint} → ${d.intake.toPoint} · ${d.intake.cargo}. Ждёт распределения.` })
      await load({ silent: true })
    } catch (e) {
      toast({ title: 'Не получилось принять демо-заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }, [load, toast])

  async function routeOwn(r: IntakeDTO, body: Record<string, unknown>) {
    setBusy(`own-${r.id}`)
    try {
      const d = await api.routeIntake(r.id, { target: 'own', ...body })
      setOwnTarget(null)
      await load({ silent: true })
      setRoutedHint({
        text: d.tripId
          ? `Заказ №${d.order?.number ?? r.number} создан и назначен составу — водитель получил уведомление в приложении.`
          : `Заказ №${d.order?.number ?? r.number} создан в «Заказах» собственного транспорта — назначьте состав в разделе «Заказы».`,
        go: 'own-requests',
      })
      toast({ title: 'Заявка распределена в собственный транспорт', description: `Заказ №${d.order?.number ?? r.number}${d.tripId ? ' — рейс назначен' : ' — без назначения состава'}` })
    } catch (e) {
      toast({ title: 'Не удалось распределить заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  async function routeAttracted(r: IntakeDTO, fields: Record<string, unknown>) {
    setBusy(`att-${r.id}`)
    try {
      const d = await api.routeIntake(r.id, { target: 'attracted', ...fields })
      setAttractedTarget(null)
      await load({ silent: true })
      setRoutedHint({
        text: `Черновик №${d.request?.number ?? ''} сохранён в «Черновики заявок» — опубликуйте его на площадку, когда будете готовы.`,
        go: 'drafts',
      })
      toast({ title: 'Заявка распределена в привлечённый транспорт', description: `Черновик №${d.request?.number ?? ''} ждёт публикации` })
    } catch (e) {
      toast({ title: 'Не удалось распределить заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Входящие заявки"
        tone="blue"
        title="АЭМЗ поток"
        desc="Заявки попадают сюда из 1С (кнопка «Передать заявку на АЭМЗ поток» — интеграция в плане; пока работают ручной ввод и демо-приём). Дальше логист распределяет заявку между контурами платформы: «В привлечённый транспорт» — черновик заявки для площадки и торгов; «В собственный транспорт» — заказ собственного парка. Подсказки планирования показывают, кто из водителей скоро вернётся на АЭМЗ, чтобы назначить его на новый рейс по заявке."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className="h-9" onClick={() => void createDemo()} disabled={busy === 'demo'}>
            {busy === 'demo' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Factory className="mr-1 h-3.5 w-3.5" />}
            Демо из 1С
          </Button>
          <Button size="sm" className="h-9" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" />Добавить заявку
          </Button>
          <Button variant="outline" size="sm" className="h-9" onClick={() => { void load(); void loadPark() }}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />Обновить
          </Button>
        </div>
      </SectionHeader>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5" role="status" aria-label="Требует распределения">
          <span className="mr-1 text-xs font-medium text-amber-700">Требует распределения:</span>
          <AttentionChip
            icon={<Inbox className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            label="заявки"
            count={pending.length}
            title="Заявки, которые ждут распределения между привлечённым и собственным транспортом"
            onClick={() => document.getElementById('intake-pending-first')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          />
        </div>
      )}

      {/* Подсказки планирования: кто скоро вернётся на АЭМЗ — чтобы назначить на новый рейс */}
      {hasOwnAccess && (
        <Card className="rounded-xl border-slate-200 shadow-sm">
          <CardContent className="p-3.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Sparkles className="h-4 w-4 text-violet-600" aria-hidden />
                Подсказки планирования
                <InfoTip>
                  Единый движок «Планирования»: свободные составы на базе АЭМЗ и рейсы, которые
                  вот-вот вернутся, — чтобы назначать новые заявки без порожняка и простоя.
                </InfoTip>
              </div>
              {plan && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                    свободно на базе: <b className="text-slate-900">{freeAtBase.length}</b>
                  </span>
                  {returningSoon.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Route className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                      возвращаются: <b className="text-slate-900">{returningSoon.length}</b>
                    </span>
                  )}
                </div>
              )}
            </div>
            {plan ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {returningSoon.slice(0, 6).map((r) => (
                  <Pill key={r.driverId} className="bg-violet-50 text-violet-700" title={`Вернётся на базу АЭМЗ: ${fmtWhen(r.returnAt, nowTick)} · ${r.vehicleLabel}`}>
                    {r.driverName} · вернётся {fmtWhen(r.returnAt, nowTick)}
                  </Pill>
                ))}
                {freeAtBase.slice(0, 4).map((r) => (
                  <Pill key={`f-${r.driverId}`} className="bg-emerald-50 text-emerald-700" title={`Свободен на базе АЭМЗ · ${r.vehicleLabel}`}>
                    {r.driverName} · на базе
                  </Pill>
                ))}
                {returningSoon.length === 0 && freeAtBase.length === 0 && (
                  <span className="text-xs text-slate-500">Парк занят: составы в рейсах, возвратов пока нет</span>
                )}
              </div>
            ) : stateDenied ? (
              <div className="mt-2 text-xs leading-relaxed text-slate-500">
                Подсказки недоступны: нет доступа к разделам собственного транспорта.
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Загружаем план парка…
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {routedHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-2 text-sm text-blue-900">
          <span>{routedHint.text}</span>
          <Button size="sm" variant="outline" className="h-8" onClick={() => { onNavigate(routedHint.go); setRoutedHint(null) }}>
            {routedHint.go === 'drafts' ? 'Открыть «Черновики заявок»' : 'Открыть «Заказы»'}
            <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      )}

      {/* Реестр заявок потока */}
      {rows === null ? (
        <LoadingBlock label="Загружаем заявки потока…" />
      ) : pending.length === 0 && routed.length === 0 ? (
        <EmptyState
          icon={<Inbox className="h-10 w-10 text-slate-300" aria-hidden />}
          title="Заявок в потоке пока нет"
          hint="Нажмите «Демо из 1С» — заявка появится здесь, как будто грузовладелец передал её из 1С (кнопка «Передать заявку на АЭМЗ поток»). Когда интеграция с 1С заработает, заявки будут приходить сами."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2 font-medium">Заявка</th>
                <th className="px-3 py-2 font-medium">Маршрут и груз</th>
                <th className="px-3 py-2 font-medium">Заказчик</th>
                <th className="px-3 py-2 font-medium">Погрузка</th>
                <th className="px-3 py-2 font-medium">Подсказка парка</th>
                <th className="px-3 py-2 font-medium">Состояние</th>
                <th className="px-3 py-2 text-right font-medium">Действия</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((r, i) => {
                const cands = candidatesFor(r)
                const best = cands[0]
                const second = cands[1]
                return (
                  <tr key={r.id} id={i === 0 ? 'intake-pending-first' : undefined} className="border-b border-slate-100 transition-colors hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-3 py-2.5 align-top">
                      <div className="font-mono text-xs font-semibold text-slate-700">{r.number}</div>
                      <div className="text-[11px] text-slate-400">{fmtCreated(r.createdAt)}</div>
                      <span className="mt-1 inline-block rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-600" title="Источник заявки">
                        {SOURCE_LABEL[r.source] ?? r.source}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <div className="font-semibold text-slate-900">{r.fromPoint} → {r.toPoint}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span className="max-w-56 truncate">{r.cargo}</span>
                        {r.tonnage > 0 && <span>{r.tonnage} т</span>}
                        <span>{r.truckType}</span>
                        {r.rate != null && <span className="font-semibold text-slate-700">{r.rate.toLocaleString('ru-RU')} ₽/т</span>}
                      </div>
                    </td>
                    <td className="max-w-44 px-3 py-2.5 align-top text-xs">
                      <div className="truncate font-medium text-slate-800" title={r.customer}>
                        <Building2 className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden />{r.customer}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-600">
                      <div>{r.loadDate || '—'}</div>
                      {r.loadWindow && <div className="text-slate-400">{r.loadWindow}</div>}
                    </td>
                    <td className="px-3 py-2.5 align-top text-xs">
                      {best ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
                            <Truck className="h-3 w-3 shrink-0" aria-hidden />
                            {best.driverName}
                            {best.kind === 'composition' ? ' · на базе' : ` · вернётся ${fmtWhen(best.freesAt, nowTick)}`}
                          </span>
                          {second && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                              {second.driverName}
                              {second.kind === 'composition' ? ' · на базе' : ` · вернётся ${fmtWhen(second.freesAt, nowTick)}`}
                            </span>
                          )}
                        </div>
                      ) : hasOwnAccess ? (
                        <span className="text-slate-400">под груз парка нет</span>
                      ) : (
                        <span className="text-slate-300" title="Нет доступа к собственному транспорту">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <StatusDot dot={STATUS_META.pending.dot} tone="warning">ждёт распределения</StatusDot>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => setAttractedTarget(r)}
                          title="Создать черновик заявки в «Черновиках заявок» привлечённого транспорта"
                        >
                          <FilePen className="mr-1 h-3 w-3" aria-hidden />В привлечённый
                        </Button>
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => setOwnTarget(r)}
                          title="Создать заказ в «Заказах» собственного парка — можно сразу назначить состав из подсказки"
                        >
                          <Truck className="mr-1 h-3 w-3" aria-hidden />В собственный
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {routed.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 last:border-0 text-slate-500">
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="font-mono text-xs text-slate-500">{r.number}</div>
                    <div className="text-[11px] text-slate-400">{fmtCreated(r.createdAt)}</div>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="font-medium text-slate-700">{r.fromPoint} → {r.toPoint}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-400">
                      <span className="max-w-56 truncate">{r.cargo}</span>
                      {r.tonnage > 0 && <span>{r.tonnage} т</span>}
                    </div>
                  </td>
                  <td className="max-w-44 px-3 py-2.5 align-top text-xs">
                    <div className="truncate" title={r.customer}>{r.customer}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-400">{r.loadDate || '—'}</td>
                  <td className="px-3 py-2.5 align-top text-xs text-slate-300">—</td>
                  <td className="px-3 py-2.5 align-top">
                    <StatusDot dot={STATUS_META[r.status]?.dot ?? 'bg-slate-400'}>
                      {STATUS_META[r.status]?.label ?? r.status}
                    </StatusDot>
                    {r.targetNumber && (
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">№{r.targetNumber}</div>
                    )}
                    {r.routedBy && <div className="text-[11px] text-slate-400">{r.routedBy}{r.routedAt ? ` · ${fmtRouted(r.routedAt)}` : ''}</div>}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex justify-end">
                      {r.status === 'attracted' ? (
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900" onClick={() => onNavigate('drafts')}>
                          Черновики<ArrowRight className="ml-1 h-3 w-3" aria-hidden />
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900" onClick={() => onNavigate('own-requests')}>
                          Заказы<ArrowRight className="ml-1 h-3 w-3" aria-hidden />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {rows !== null && (pending.length > 0 || routed.length > 0) && (
        <p className="px-1 text-[11px] leading-relaxed text-slate-400">
          Заявки приходят из 1С (интеграция в плане — пока «Демо из 1С» и ручной ввод) и ждут распределения:
          «В привлечённый транспорт» — черновик заявки для площадки, «В собственный» — заказ собственного парка.
          Подсказка парка считает кандидатов тем же движком, что «Планирование»: свободные составы на базе
          и водители, которые скоро вернутся на АЭМЗ к окну погрузки.
        </p>
      )}

      {/* ——— создание заявки вручную ——— */}
      <CreateIntakeDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        busy={busy === 'create'}
        onDone={() => { setCreateOpen(false); void load({ silent: true }) }}
      />

      {/* ——— распределение в привлечённый транспорт ——— */}
      <RouteAttractedDialog
        target={attractedTarget}
        onOpenChange={(open) => { if (!open) setAttractedTarget(null) }}
        busy={busy === `att-${attractedTarget?.id ?? ''}`}
        onConfirm={(r, fields) => void routeAttracted(r, fields)}
      />

      {/* ——— распределение в собственный транспорт ——— */}
      <RouteOwnDialog
        target={ownTarget}
        hasOwnAccess={hasOwnAccess}
        state={state}
        stateDenied={stateDenied}
        nowTick={nowTick}
        busy={busy === `own-${ownTarget?.id ?? ''}`}
        onOpenChange={(open) => { if (!open) setOwnTarget(null) }}
        onConfirm={(r, body) => void routeOwn(r, body)}
      />
    </div>
  )
}

// ——— диалог создания заявки потока (поля — отдельным компонентом внутри
// DialogContent: Radix монтирует контент только при открытии, поля сбрасываются сами) ———

function CreateIntakeDialog({ open, onOpenChange, busy, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  onDone: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Plus className="h-4 w-4 text-blue-600" aria-hidden />
            Заявка в «АЭМЗ поток»
          </DialogTitle>
          <DialogDescription>
            Завести заявку в поток вручную. Когда интеграция с 1С заработает, заявки будут приходить сами —
            из 1С по кнопке «Передать заявку на АЭМЗ поток».
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-xl">
        <CreateIntakeFields busy={busy} onClose={() => onOpenChange(false)} onDone={onDone} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function CreateIntakeFields({ busy, onClose, onDone }: { busy: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [number, setNumber] = useState('')
  const [customer, setCustomer] = useState('')
  const [cargo, setCargo] = useState('')
  const [tonnage, setTonnage] = useState('')
  const [truckType, setTruckType] = useState<string>('Тент')
  const [fromPoint, setFromPoint] = useState('')
  const [toPoint, setToPoint] = useState('')
  const [loadDate, setLoadDate] = useState('')
  const [loadWindow, setLoadWindow] = useState('')
  const [rate, setRate] = useState('')
  const [comment, setComment] = useState('')

  async function submit() {
    try {
      await api.createIntake({
        number: number || undefined,
        customer, cargo,
        tonnage: tonnage ? Number(tonnage.replace(',', '.')) : 0,
        truckType, fromPoint, toPoint,
        loadDate, loadWindow,
        rate: rate || undefined,
        comment,
      })
      toast({ title: 'Заявка заведена в поток', description: `${fromPoint} → ${toPoint} · ${cargo}` })
      onDone()
    } catch (e) {
      toast({ title: 'Не удалось завести заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }

  const valid = customer.trim() && cargo.trim() && fromPoint.trim() && toPoint.trim()

  return (
    <>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-number">Номер (пусто — автоматический)</Label>
              <Input id="intake-number" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="P-…" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-customer">Заказчик *</Label>
              <Input id="intake-customer" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Абинский ЭМЗ" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-cargo">Груз *</Label>
              <Input id="intake-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Металлоконструкции" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-tonnage">Тоннаж, т</Label>
              <Input id="intake-tonnage" value={tonnage} onChange={(e) => setTonnage(e.target.value)} inputMode="decimal" placeholder="20" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Точка погрузки *</Label>
              <PointSelect id="intake-from" value={fromPoint} onChange={setFromPoint} placeholder="Абинск" ariaLabel="Точка погрузки" />
            </div>
            <div className="space-y-1.5">
              <Label>Точка выгрузки *</Label>
              <PointSelect id="intake-to" value={toPoint} onChange={setToPoint} placeholder="Краснодар" ariaLabel="Точка выгрузки" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-date">Дата погрузки</Label>
              <Input id="intake-date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} placeholder="ДД.ММ.ГГГГ" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-window">Окно погрузки</Label>
              <Input id="intake-window" value={loadWindow} onChange={(e) => setLoadWindow(e.target.value)} placeholder="08:00–12:00" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-truck">Тип ТС</Label>
              <Select value={truckType} onValueChange={setTruckType}>
                <SelectTrigger id="intake-truck" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-rate">Ставка, ₽/т</Label>
              <Input id="intake-rate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="не задана" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="intake-comment">Комментарий</Label>
            <Textarea id="intake-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Особенности погрузки, контакт на месте…" />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={() => void submit()} disabled={busy || !valid}>Завести в поток</Button>
        </div>
    </>
  )
}

// ——— распределение в привлечённый транспорт: черновик заявки (поля — отдельным
// компонентом внутри DialogContent: монтируется при открытии и предзаполняется заявкой) ———

function RouteAttractedDialog({ target, onOpenChange, busy, onConfirm }: {
  target: IntakeDTO | null
  onOpenChange: (open: boolean) => void
  busy: boolean
  onConfirm: (r: IntakeDTO, fields: Record<string, unknown>) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        {target && <AttractedFields target={target} busy={busy} onOpenChange={onOpenChange} onConfirm={onConfirm} />}
      </DialogContent>
    </Dialog>
  )
}

function AttractedFields({ target, busy, onOpenChange, onConfirm }: {
  target: IntakeDTO
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (r: IntakeDTO, fields: Record<string, unknown>) => void
}) {
  const { toast } = useToast()
  // предзаполнение из заявки — поля живут в этом компоненте (монтируется при открытии диалога)
  const [cargoTypes, setCargoTypes] = useState<CargoTypeDTO[] | null>(null)
  const [cargoTypeId, setCargoTypeId] = useState(() => '')
  const [tonnage, setTonnage] = useState(() => String(target.tonnage || ''))
  const [truckType, setTruckType] = useState<string>(() => target.truckType || 'Тент')
  const [loadDate, setLoadDate] = useState(() => target.loadDate || '')
  const [rate, setRate] = useState(() => (target.rate != null ? String(target.rate) : ''))
  const [comment, setComment] = useState(() => target.comment || '')
  const [preselect, setPreselect] = useState<string | null>(null)

  // груз — только из справочника (единое имя во всех разделах); подставляем
  // точное совпадение по имени или ближайший совет — одним запросом при открытии
  useEffect(() => {
    let cancelled = false
    void api.directory().then((d) => {
      if (cancelled) return
      const list = d.cargoTypes ?? []
      setCargoTypes(list)
      const exact = list.find((c) => c.name.toLowerCase() === target.cargo.trim().toLowerCase())
      const guess = list.find((c) => target.cargo && (c.name.toLowerCase().includes(target.cargo.toLowerCase()) || target.cargo.toLowerCase().includes(c.name.toLowerCase())))
      setPreselect((exact ?? guess)?.id ?? '')
    }).catch(() => { if (!cancelled) setCargoTypes([]) })
    return () => { cancelled = true }
  }, [target])

  const effectiveCargoTypeId = cargoTypeId || preselect || ''

  const submit = () => {
    if (!effectiveCargoTypeId) {
      toast({ title: 'Выберите груз из справочника', description: 'Черновик заявки работает со справочными грузами — при необходимости добавьте новый в «Справочниках».' })
      return
    }
    onConfirm(target, {
      cargoTypeId: effectiveCargoTypeId,
      tonnage: tonnage ? Number(tonnage.replace(',', '.')) : 0,
      truckType,
      loadDate,
      rate: rate || undefined,
      comment,
    })
  }

  return (
    <>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <FilePen className="h-4 w-4 text-blue-600" aria-hidden />
            В привлечённый транспорт
            <span className="font-mono text-xs font-normal text-slate-400">заявка №{target.number}</span>
          </DialogTitle>
          <DialogDescription>
            Создаётся черновик заявки в «Черновиках заявок»: {target.fromPoint} → {target.toPoint} · {target.cargo}.
            Дальше опубликуйте его на площадку — пойдут торги перевозчиков.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
        <div className="w-full max-w-xl">
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Груз из справочника *</Label>
              <Select value={effectiveCargoTypeId || undefined} onValueChange={(v) => { setCargoTypeId(v); setPreselect(null) }}>
                <SelectTrigger className="h-9"><SelectValue placeholder={cargoTypes === null ? 'Загружаем…' : 'Выберите груз'} /></SelectTrigger>
                <SelectContent className="max-h-64">
                  {(cargoTypes ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}<span className="ml-1 text-xs text-slate-400">{c.category}</span></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="att-tonnage">Тоннаж, т *</Label>
              <Input id="att-tonnage" value={tonnage} onChange={(e) => setTonnage(e.target.value)} inputMode="decimal" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="att-truck">Тип ТС *</Label>
              <Select value={truckType} onValueChange={setTruckType}>
                <SelectTrigger id="att-truck" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="att-date">Дата погрузки</Label>
              <Input id="att-date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} placeholder="ДД.ММ.ГГГГ" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-rate">Ставка, ₽/т (необязательно — задаётся при публикации)</Label>
            <Input id="att-rate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-comment">Комментарий</Label>
            <Textarea id="att-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} />
          </div>
        </div>
        </div>
        </div>

        <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            Сохранить в черновики
          </Button>
        </DialogFooter>
    </>
  )
}

// ——— распределение в собственный транспорт: заказ + подсказки планирования ———

function RouteOwnDialog({ target, hasOwnAccess, state, stateDenied, nowTick, busy, onOpenChange, onConfirm }: {
  target: IntakeDTO | null
  hasOwnAccess: boolean
  state: StateResponse | null
  stateDenied: boolean
  nowTick: number
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (r: IntakeDTO, body: Record<string, unknown>) => void
}) {
  const candidates = useMemo(() => {
    if (!target || !state) return []
    return dealCandidates(pseudoDealOf(target), state, nowTick)
  }, [target, state, nowTick])

  if (!target) return null

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <Truck className="h-4 w-4 text-emerald-600" aria-hidden />
            В собственный транспорт
            <span className="font-mono text-xs font-normal text-slate-400">заявка №{target.number}</span>
          </DialogTitle>
          <DialogDescription>
            Создаётся заказ в «Заказах» собственного парка: {target.fromPoint} → {target.toPoint} · {target.cargo}.
            Можно сразу назначить состав — платформа подсказывает, кто скоро вернётся на АЭМЗ.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-2xl">
        {!hasOwnAccess ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Нет доступа к разделам собственного транспорта — распределить заявку в собственный парк
            может только сотрудник с правами контура.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-violet-500" aria-hidden />
                Подсказки планирования — состав к окну погрузки
              </div>
              {state === null && !stateDenied && (
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Загружаем план парка…
                </div>
              )}
              {stateDenied && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Подсказки недоступны: нет доступа к данным собственного транспорта.
                </div>
              )}
              {candidates.length === 0 && state !== null && (
                <div className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-sm text-slate-500">
                  Подходящего состава нет: свободных водителей под тоннаж груза не осталось,
                  а рейсы в работе не успевают к окну погрузки. Создайте заказ без назначения —
                  состав подберут в «Заказах», когда парк освободится.
                </div>
              )}
              {candidates.map((c) => (
                <div key={`${c.kind}-${c.driverId}`} className="rounded-lg border border-slate-200 px-3 py-2 transition-colors hover:border-slate-300">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <div className="min-w-0 flex-1 basis-64">
                      <div className="truncate text-sm font-semibold text-slate-900">{c.driverName}</div>
                      <div className="truncate text-xs text-slate-500">
                        {c.vehicleLabel}{c.trailerPlate ? ` + ${c.trailerPlate}` : ''}
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 basis-56 text-xs text-slate-600">
                      {c.kind === 'trip' ? (
                        <>
                          <div className="truncate">
                            <CalendarDays className="mr-1 inline h-3 w-3 text-emerald-600" aria-hidden />
                            освободится {fmtWhen(c.freesAt, nowTick)}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {c.freesPoint ?? '—'} → погрузка заявки{c.deadheadKm != null ? ` · ${c.deadheadKm} км порожняка` : ''}
                          </div>
                        </>
                      ) : (
                        <div className="truncate text-[11px] text-slate-500">
                          {c.deadheadKm != null ? `с базы АЭМЗ · ${c.deadheadKm} км до погрузки` : 'выезд с базы АЭМЗ'}
                        </div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => onConfirm(target, {
                        driverId: c.driverId,
                        vehicleId: c.vehicleId,
                        ...(c.kind === 'trip' ? { tripId: c.tripId ?? undefined } : {}),
                      })}
                      title={c.kind === 'composition' ? 'Создать заказ и назначить рейс — водитель получит уведомление в приложении' : 'Добавить заказ плечом к текущему рейсу этого состава'}
                    >
                      {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />}
                      {c.kind === 'composition' ? 'Назначить' : 'Плечом к рейсу'}
                    </Button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {c.reasons.map((reason, i) => (
                      <Pill key={i} className={reason.kind === 'plus' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}>
                        {reason.text}
                      </Pill>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="text-sm font-medium text-slate-800">Без назначения</div>
              <div className="mt-0.5 text-xs leading-relaxed text-slate-500">
                Заказ появится в «Заказах» со статусом «новый» — состав назначите там,
                когда решите, кого из парка отправить по заявке.
              </div>
              <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => onConfirm(target, {})}>
                Создать заказ без назначения
              </Button>
            </div>
          </div>
        )}
        </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
