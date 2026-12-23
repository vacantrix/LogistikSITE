'use client'

/**
 * «Функции» → «История заказов» — реестр заказов ATI.SU, попавших на платформу
 * ПО API (закрытые площадки claim, автоприём по расписанию, вебхук биржи) или
 * ДОБАВЛЕННЫХ ПОЛЬЗОВАТЕЛЯМИ (встречное предложение/вручную).
 *
 * Заказ остаётся в истории на каждом шаге: активная заявка → «в рейсе»
 * (назначенное плечо рейса, leg.dealId) → «выполнена» (плечо завершено) —
 * и отменённые тоже (с причиной). Так логист видит всё, что возили по бирже:
 * маршруты, грузы, ставки, фирмы, контакты и кто вёл заявку.
 *
 * Данные: GET /kontur/api/atisu/deals (заявки с изоляцией профилей логистов)
 * + /kontur/api/state (плечи рейсов — статус исполнения). Фильтры: источник
 * (по API / вручную), статус исполнения, поиск по маршруту/грузу/фирме/№ ATI.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, FileSpreadsheet, Gavel, History, Loader2, Phone, Search, Truck } from 'lucide-react'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { saveBlob } from '@/components/platform/io-buttons'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import { authFetch } from '@/lib/kontur/session-token'
import { getSessionToken } from '@/lib/api'
import {
  DEAL_SOURCE_SHORT, PAYMENT_LABEL, dealExecution, dealSourceGroup, fmtDay, fmtWhen, legsByDealIdFrom,
} from '@/lib/kontur/atisu/history'

type SourceFilter = 'all' | 'api' | 'manual'
type ExecFilter = 'all' | 'done' | 'riding' | 'active' | 'cancelled'

const plural = (n: number, f: [string, string, string]): string => {
  const abs = Math.abs(n) % 100
  const d = abs % 10
  if (abs > 10 && abs < 20) return f[2]
  if (d > 1 && d < 5) return f[1]
  if (d === 1) return f[0]
  return f[2]
}

export default function AtiHistoryTab({ liveTick }: TabProps) {
  // заявки биржи (изоляция — как в рабочем разделе) и плечи рейсов для статуса исполнения
  const [deals, setDeals] = useState<AtiDealDto[] | null>(null)
  const [trips, setTrips] = useState<StateResponse['trips'] | null>(null)
  const [error, setError] = useState<string | null>(null)

  // фильтры реестра: источник, статус исполнения, поиск
  const [srcFilter, setSrcFilter] = useState<SourceFilter>('all')
  const [execFilter, setExecFilter] = useState<ExecFilter>('all')
  const [q, setQ] = useState('')
  // раскрытая карточка заказа (история — реестр со всеми данными, раскрывается кликом)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const { toast } = useToast()

  // ——— Excel «История заказов по дням»: платформа формирует книгу сама ———
  // по календарю (день × транспорт × состояния, включая пустые дни), листы —
  // состояния грузов в цветах статусов платформы; наполняется всеми потоками:
  // биржа ATI.SU (этот раздел), привлечённый транспорт и собственный парк
  const [exporting, setExporting] = useState(false)
  const exportHistory = useCallback(async () => {
    if (exporting) return
    setExporting(true)
    try {
      const token = getSessionToken()
      const res = await fetch('/api/io/orders-history', {
        method: 'POST',
        // токен вкладки платформы заголовком: маршрут платформенный, без
        // basePath диспетчерской (authFetch добавил бы /kontur и словил 404)
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({}),
      })
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error('Выгрузка не найдена (404): платформа работает прежней сборкой. Перезапустите стенд: git pull → bun install → bun run build → start (или перезапустите dev-сервер)')
        }
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data?.error || `HTTP ${res.status}`)
      }
      const name = await saveBlob(res, 'История_заказов_по_дням.xlsx')
      toast({ title: 'Excel готов', description: name })
    } catch (e) {
      toast({ title: 'Не удалось выгрузить', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }, [exporting, toast])

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setError(null)
    try {
      const r = await authFetch('/kontur/api/atisu/deals')
      if (!r.ok) {
        const j = await r.json().catch(() => null)
        throw new Error(j?.error?.message ?? `HTTP ${r.status}`)
      }
      const j = await r.json()
      setDeals(j.deals as AtiDealDto[])
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // плечи рейсов — необязательная догрузка (статус исполнения): без права на
  // состояние раздела история работает, чипы статусов просто без «в рейсе/выполнена»
  const loadTrips = useCallback(async () => {
    try {
      const r = await authFetch('/api/state')
      if (!r.ok) return
      const j = (await r.json()) as StateResponse
      setTrips(j.trips ?? [])
    } catch { /* состояние недоступно — история без статусов исполнения */ }
  }, [])

  // микрозадача: первичная загрузка без каскада синхронных рендеров (как intake.tsx)
  useEffect(() => { void Promise.resolve().then(() => { void load(); void loadTrips() }) }, [load, loadTrips])
  useLiveTab(() => { void load({ silent: true }); void loadTrips() }, liveTick, 30_000)

  const legByDealId = useMemo(() => (trips ? legsByDealIdFrom(trips) : new Map<string, never>()), [trips])

  // счётчики — для плиток фильтров (видно сразу, сколько чего в истории)
  const counts = useMemo(() => {
    const c = { total: 0, api: 0, manual: 0, done: 0, riding: 0, active: 0, cancelled: 0 }
    for (const d of deals ?? []) {
      c.total += 1
      c[dealSourceGroup(d.source)] += 1
      c[dealExecution(d, legByDealId).kind] += 1
    }
    return c
  }, [deals, legByDealId])

  // фильтрация: источник + статус исполнения + поиск (маршрут/груз/фирма/№ ATI)
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (deals ?? [])
      .filter((d) => (srcFilter === 'all' ? true : dealSourceGroup(d.source) === srcFilter))
      .filter((d) => (execFilter === 'all' ? true : dealExecution(d, legByDealId).kind === execFilter))
      .filter((d) => {
        if (!needle) return true
        return `${d.from} ${d.to} ${d.cargo} ${d.carrierFirm} ${d.atiId ?? ''} ${d.loadId}`.toLowerCase().includes(needle)
      })
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
  }, [deals, legByDealId, srcFilter, execFilter, q])

  return (
    <div>
      <SectionHeader
        eyebrow="Функции платформы"
        tone="amber"
        title="История заказов"
        desc={(
          <div className="space-y-2 text-sm font-normal">
            <p>Все заказы ATI.SU, попадавшие на платформу: по API (закрытые площадки, автоприём, вебхук биржи) и добавленные пользователями — встречное предложение или вручную. Заказ остаётся в истории на каждом шаге: активная заявка → «в рейсе» → «выполнена»; отменённые — с причиной.</p>
            <p>История показывает, что уже возили по бирже: маршруты, грузы, ставки, фирмы и контакты. Те же заказы видны в «АЭМЗ потоке» — панель истории под рабочим местом потока.</p>
          </div>
        )}
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => void exportHistory()}
          disabled={exporting}
          className="h-9 shrink-0 gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900"
          title="Excel по дням: платформа сама формирует книгу по календарю — лист «Календарь по дням» и листы-состояния (в пути, погрузка, завершено, ремонт, стоит, отмены) в цветах статусов платформы; наполняется заказами биржи ATI.SU, привлечённого транспорта и собственного парка"
        >
          {exporting
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            : <FileSpreadsheet className="h-4 w-4" aria-hidden />}
          Excel по дням
        </Button>
      </SectionHeader>

      {/* фильтры: источник + статус исполнения + поиск */}
      <div className="mb-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Маршрут, груз, фирма, № ATI…"
              className="h-9 pl-8"
              aria-label="Поиск по истории заказов"
            />
          </div>
          {([
            { key: 'all', label: `все · ${counts.total}` },
            { key: 'api', label: `по API · ${counts.api}` },
            { key: 'manual', label: `вручную · ${counts.manual}` },
          ] as { key: SourceFilter; label: string }[]).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setSrcFilter(f.key)}
              aria-pressed={srcFilter === f.key}
              className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                srcFilter === f.key ? 'border-violet-300 bg-violet-50 text-violet-800' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {([
            { key: 'all', label: 'любой статус' },
            { key: 'done', label: `выполнено · ${counts.done}` },
            { key: 'riding', label: `в рейсе · ${counts.riding}` },
            { key: 'active', label: `активных · ${counts.active}` },
            { key: 'cancelled', label: `отменённых · ${counts.cancelled}` },
          ] as { key: ExecFilter; label: string }[]).map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setExecFilter(f.key)}
              aria-pressed={execFilter === f.key}
              className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                execFilter === f.key ? 'border-slate-300 bg-slate-100 text-slate-800' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-slate-500">
            {trips ? 'статусы исполнения — по рейсам парка' : 'рейсы недоступны — статусы без «в рейсе/выполнена»'}
          </span>
        </div>
      </div>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}
      {deals === null && !error && <LoadingBlock label="Загружаем историю заказов…" />}

      {deals !== null && rows.length === 0 && !error && (
        <EmptyState
          icon={<History className="h-8 w-8" aria-hidden />}
          title={deals.length === 0 ? 'История пуста — заказов с ATI.SU ещё не было' : 'Под фильтры ничего не подошло'}
          hint="Заказы попадают в историю автоматически: по API с площадок и автоприёмом, либо добавленные вручную в «Распределении и поиске обратных рейсов»"
        />
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((d) => {
            const ex = dealExecution(d, legByDealId)
            const group = dealSourceGroup(d.source)
            const expanded = expandedId === d.id
            return (
              <div key={d.id} className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <button
                  type="button"
                  className="w-full px-3 py-2.5 text-left"
                  onClick={() => setExpandedId(expanded ? null : d.id)}
                  aria-expanded={expanded}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="flex items-center gap-1 font-mono text-xs font-bold text-slate-900">
                      <Gavel className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden />
                      {d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 10)}
                    </span>
                    <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${ex.cls}`}>{ex.label}</span>
                    <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${group === 'api' ? 'bg-violet-50 text-violet-700' : 'bg-sky-50 text-sky-700'}`}>
                      {DEAL_SOURCE_SHORT[d.source ?? 'manual'] ?? d.source}
                    </span>
                    {d.stage === 'full' && <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700">в силе</span>}
                    <span className="ml-auto font-mono text-[10px] text-slate-400" title="обновлена">{fmtWhen(d.updatedAt)}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    {d.from} → {d.to}
                    <span className="ml-2 text-xs font-normal text-slate-500">{d.cargo}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                    <span>{d.fromRegion ?? ''}{d.fromRegion && d.toRegion ? ' → ' : ''}{d.toRegion ?? ''}{d.km != null && ` · ${d.km} км`}</span>
                    <span className="font-mono">{d.weightT ?? '—'} т · {d.volumeM3 ?? '—'} м³</span>
                    {d.rate != null && <span className="font-mono font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽{d.perKm != null && ` · ${d.perKm} ₽/км`}</span>}
                    <span className="font-mono">погрузка {fmtDay(d.loadDateFrom)}{d.loadDateTo ? `–${fmtDay(d.loadDateTo)}` : ''}</span>
                    <span className="truncate" title={d.carrierFirm}>{d.carrierFirm}</span>
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-slate-100 px-3 py-2.5">
                    <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[11px]">
                      <span className="text-slate-500">фирма</span>
                      <span className="font-medium text-slate-800" title={d.carrierFirm}>{d.carrierFirm}{d.carrierRating != null && <span className="ml-1 font-mono text-amber-700">{d.carrierRating.toFixed(1)} ★</span>}</span>
                      <span className="text-slate-500" title="Требования к машине: типы кузова из заявки">требования</span>
                      <span className="text-slate-800">{d.bodies ?? '—'}</span>
                      <span className="text-slate-500">оплата</span>
                      <span className="text-slate-800">{PAYMENT_LABEL[d.payment ?? ''] ?? d.payment ?? '—'}{d.ndsPct != null && <span className="text-slate-500"> · НДС {d.ndsPct}%</span>}</span>
                      <span className="text-slate-500">стадия</span>
                      <span className="text-slate-800">{d.stage === 'full' ? 'полное согласование (документы обменяны)' : 'предварительное (по телефону)'}</span>
                      {d.contactName && (
                        <>
                          <span className="text-slate-500">контакт</span>
                          <span className="flex flex-wrap items-baseline gap-x-1.5">
                            {d.contactName}
                            {d.contactPhone && (
                              <a className="inline-flex items-center gap-0.5 font-mono text-sky-700 hover:underline" href={`tel:${d.contactPhone.replace(/[^\d+]/g, '')}`} title="Позвонить">
                                <Phone className="h-3 w-3" aria-hidden />{d.contactPhone}
                              </a>
                            )}
                          </span>
                        </>
                      )}
                      {d.comment && (
                        <>
                          <span className="text-slate-500">условия</span>
                          <span className="text-slate-700">{d.comment}</span>
                        </>
                      )}
                      {d.status === 'cancelled' && d.cancelReason && (
                        <>
                          <span className="text-slate-500">причина отмены</span>
                          <span className="text-slate-700">{d.cancelReason}</span>
                        </>
                      )}
                      <span className="text-slate-500">кто вёл</span>
                      <span className="text-slate-800">{d.createdByName ?? d.ownerName ?? '—'}{d.ownerName && d.createdByName && d.ownerName !== d.createdByName ? ` · ведёт ${d.ownerName}` : ''}</span>
                      <span className="text-slate-500">согласовано</span>
                      <span className="font-mono">{fmtWhen(d.agreedAt)}{d.docsAt != null && <span className="text-slate-500"> · документы {fmtWhen(d.docsAt)}</span>}</span>
                    </div>
                    {/* у назначенных в рейс заказов — сам рейс (состав едет по плечу сделки) */}
                    {(() => {
                      const leg = legByDealId.get(d.id)
                      if (!leg) return null
                      return (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-blue-100 bg-blue-50/60 px-2 py-1 text-[11px] text-blue-800">
                          <Truck className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          назначено плечо рейса{leg.status === 'completed' ? ' — выполнено' : leg.status === 'in_progress' ? ' — в движении' : ''}
                        </div>
                      )
                    })()}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {rows.length > 0 && deals !== null && rows.length < deals.length && (
        <div className="mt-3 text-center text-[11px] text-slate-500">
          показано {rows.length} из {deals.length} {plural(deals.length, ['заказа', 'заказа', 'заказов'])} — фильтры выше
        </div>
      )}
    </div>
  )
}
