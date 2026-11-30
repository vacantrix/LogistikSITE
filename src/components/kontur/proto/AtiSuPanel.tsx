'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { DotWord, InfoTip, Pill } from './bits'
import { CallButton } from './CallButton'
import { PlanDealDialog } from './PlanDealDialog'
import { useLiveTab } from '@/components/platform/common'
import { fmtDateTime, type AtiDealDto, type StateResponse, type Trip } from '@/lib/kontur/client-types'
import { useToast } from '@/hooks/use-toast'
import {
  ArrowRight, FileCheck2, FileSignature, KeyRound, Loader2, RefreshCw, Truck, UserRoundCheck,
} from 'lucide-react'
import { authFetch } from '@/lib/kontur/session-token'
import { apiFetch as fetch } from '@/lib/kontur/base-path'

// ---------------------------------------------------------------------------
// Раздел «ATI.SU» — реестр заказов биржи. Заказы, по которым грузовладелец
// принял встречное предложение АЭМЗ, приходят сюда сами: мгновенно вебхуком
// биржи и фоновым съёмом из ATI.SU API (по умолчанию каждые 5 с). Дальше
// логист назначает водителя — заказ уезжает в раздел «Обратные рейсы»,
// чтобы синхронизировать работу логиста и водителя.
//
// Поиска и фильтров здесь нет намеренно: это не витрина грузов, а входящий
// поток уже заключённых сделок. Токен и канал приёма настраиваются в «Функциях»
// платформы — раздел «Токен ATI.SU».
// ---------------------------------------------------------------------------

type AtiStatus = {
  configured: boolean
  token: { configured?: boolean; source?: string | null; masked?: string | null; expiresAt: string | null; daysLeft: number | null }
  balance: number | null
  live: { ok: boolean; error: string | null }
}

const STAGE_META: Record<string, { dot: string; label: string }> = {
  preliminary: { dot: 'bg-amber-500', label: 'Предварительное' },
  full: { dot: 'bg-emerald-500', label: 'В силе' },
}
const SOURCE_LABEL: Record<string, string> = {
  webhook: 'вебхук',
  auto: 'съём API',
  demo: 'демо',
  manual: 'вручную',
}

/** «21.11» из ISO-даты; null, если даты нет */
function fmtDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}

export function AtiSuPanel({ state, onChanged, onOpenTrip, onOpenBackhaul, liveTick }: {
  state: StateResponse
  /** обновление состояния после действий (назначение, документы) */
  onChanged?: () => void
  /** переход к карточке рейса в «Заказах» */
  onOpenTrip?: (tripId: string) => void
  /** переход в раздел «Обратные рейсы» — заказ после назначения уезжает туда */
  onOpenBackhaul?: () => void
  /** общий «пульс» платформы + мгновенные события WS-шины: реестр живой */
  liveTick: number
}) {
  const { toast } = useToast()
  const [deals, setDeals] = useState<AtiDealDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<AtiStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set())
  // «Назначить водителя»: диалог подбора состава для заявки в силе
  const [planDeal, setPlanDeal] = useState<AtiDealDto | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  // после назначения показываем строку-подводку в «Обратные рейсы»
  const [assignedHint, setAssignedHint] = useState<string | null>(null)

  const loadStatus = useCallback(async () => {
    setStatusLoading(true)
    try {
      const res = await fetch('/api/atisu/status')
      setStatus(await res.json())
    } catch {
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [])

  // ——— реестр: тихое обновление без спиннеров, новые заказы всплывают тостом ——
  const hasDataRef = useRef(false)
  const knownIdsRef = useRef<Set<string>>(new Set())
  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent
    if (!silent) setLoading(true)
    try {
      const res = await authFetch('/api/atisu/deals')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      const list = (json.deals ?? []) as AtiDealDto[]
      // новые заказы с биржи: появились без перезагрузки — сообщаем и подсвечиваем
      if (hasDataRef.current) {
        const fresh = list.filter((d) => !knownIdsRef.current.has(d.id) && d.status === 'active')
        if (fresh.length > 0) {
          const ids = new Set(fresh.map((d) => d.id))
          setFlashIds(ids)
          for (const d of fresh.slice(0, 3)) {
            toast({
              title: 'Новый заказ ATI.SU',
              description: `${d.from} → ${d.to} · ${d.cargo}${d.rate != null ? ` · ${d.rate.toLocaleString('ru-RU')} ₽` : ''}${d.source === 'webhook' ? ' · вебхук' : ''}`,
            })
          }
          window.setTimeout(() => setFlashIds(new Set()), 8000)
        }
      }
      knownIdsRef.current = new Set(list.map((d) => d.id))
      hasDataRef.current = true
      setDeals(list)
      setError(null)
    } catch (e) {
      if (!silent) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
    void loadStatus()
    // первичная загрузка выполняется один раз
  }, [load, loadStatus])

  // живой реестр: мгновенные события шины WS (вебхук завёл заявку — она
  // появляется сама) + свой тихий такт каждые 5 с — без обновления страницы
  useLiveTab(load, liveTick, 5000)

  const dealAction = useCallback(async (body: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> => {
    try {
      const res = await authFetch('/api/atisu/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      return { ok: true, message: json.message as string | undefined }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  }, [])

  const runDealAction = useCallback(
    async (what: string, body: Record<string, unknown>, okTitle: string) => {
      setBusy(what)
      const r = await dealAction(body)
      setBusy(null)
      toast({ title: r.ok ? okTitle : 'Не получилось', description: r.message })
      if (r.ok) {
        await load({ silent: true })
        onChanged?.()
      }
      return r
    },
    [dealAction, load, onChanged, toast],
  )

  // ——— связка заявок с плечами рейсов: по dealId видно назначение и статус ——
  const plannedByDealId = useMemo(() => {
    const m = new Map<string, { tripId: string; driverName: string | null; status: string; legType: string }>()
    for (const trip of state.trips) {
      for (const leg of trip.legs) {
        if (leg.dealId && leg.status !== 'cancelled' && !m.has(leg.dealId)) {
          m.set(leg.dealId, {
            tripId: trip.id,
            driverName: trip.driver?.fullName ?? null,
            status: leg.status,
            legType: leg.type,
          })
        }
      }
    }
    return m
  }, [state.trips])

  // порядок реестра: сначала рабочие незакреплённые (свежие выше), затем
  // назначенные, отменённые — в конце
  const visible = useMemo(() => {
    const rank = (d: AtiDealDto) => {
      if (d.status === 'cancelled') return 2
      const planned = plannedByDealId.get(d.id)
      if (planned && planned.status !== 'completed') return 1
      return 0
    }
    return [...deals].sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt))
  }, [deals, plannedByDealId])

  const active = deals.filter((d) => d.status === 'active')
  const awaitingDriver = active.filter((d) => d.stage === 'full' && !plannedByDealId.get(d.id))
  const connected = !!status?.configured && status.live.ok
  const lostLink = !!status?.configured && !status.live.ok

  const candidates = useMemo<Trip[]>(
    () => [...state.trips].filter((t) => t.status === 'active' || t.status === 'draft'),
    [state.trips],
  )

  return (
    <div className="space-y-4">
      {/* Состояние канала: одна компактная строка */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Truck className="h-4 w-4 text-slate-400" aria-hidden />
            Реестр заказов ATI.SU
            {connected ? (
              <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />Биржа подключена</Pill>
            ) : lostLink ? (
              <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />Нет связи</Pill>
            ) : (
              <Pill className="bg-slate-100 text-slate-600" title="Токен не задан — заказы приходят демо-каналом">Демо-канал</Pill>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1">
              <FileCheck2 className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              заказов: <b className="text-slate-900">{active.length}</b>
            </span>
            {awaitingDriver.length > 0 && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <UserRoundCheck className="h-3.5 w-3.5" aria-hidden />
                ждут водителя: {awaitingDriver.length}
              </span>
            )}
            {fmtDay(status?.token.expiresAt ?? null) && (
              <span className={(status?.token.daysLeft ?? 99) <= 3 ? 'font-semibold text-amber-700' : ''}>
                токен до {fmtDay(status?.token.expiresAt ?? null)}
              </span>
            )}
          </div>
          <InfoTip>
            Заказы биржи, по которым грузовладелец принял ваше встречное предложение, приходят сами:
            мгновенно вебхуком ATI.SU и съёмом из API (каждые 5 с). Дальше логист назначает водителя —
            заказ уезжает в «Обратные рейсы». Токен и канал приёма — «Функции» → «Токен ATI.SU».
          </InfoTip>
          <div className="ml-auto flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => { void load(); void loadStatus() }}
              disabled={loading}
              title="Перечитать реестр и состояние биржи"
            >
              {loading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Обновить
            </Button>
          </div>
          {!connected && (
            <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              <KeyRound className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden />
              {status?.configured
                ? 'Связь с ATI.SU не отвечает — заказы могли обновиться не полностью. Попробуйте «Обновить» ещё раз.'
                : 'Токен ATI.SU не задан: реальные заказы появятся после подключения биржи (раздел «Функции» → «Токен ATI.SU»). Пока канал можно проверить демо-приёмом в «Токене ATI.SU».'}
            </div>
          )}
          <div className="w-full text-[11px] leading-relaxed text-slate-400">
            Каналы приёма: вебхук биржи (мгновенно, как только встречное принято) и съём заказов перевозчика
            из ATI.SU API каждые 5 с — реестр обновляется сам, без обновления страницы.
          </div>
        </CardContent>
      </Card>

      {assignedHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm text-emerald-900">
          <span>{assignedHint}</span>
          <Button size="sm" variant="outline" className="h-8" onClick={() => onOpenBackhaul?.()}>
            Открыть «Обратные рейсы»<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {/* Реестр заказов биржи */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 font-medium">Заказ</th>
              <th className="px-3 py-2 font-medium">Направление и груз</th>
              <th className="px-3 py-2 font-medium">Грузовладелец</th>
              <th className="px-3 py-2 font-medium">Погрузка</th>
              <th className="px-3 py-2 font-medium">Состояние</th>
              <th className="px-3 py-2 font-medium">Водитель / рейс</th>
              <th className="px-3 py-2 text-right font-medium">Действия</th>
            </tr>
          </thead>
          <tbody className={loading && visible.length === 0 ? 'opacity-60' : undefined}>
            {visible.map((d) => {
              const planned = plannedByDealId.get(d.id) ?? null
              const stage = STAGE_META[d.stage] ?? STAGE_META.preliminary
              const flash = flashIds.has(d.id)
              return (
                <tr
                  key={d.id}
                  className={`border-b border-slate-100 last:border-0 transition-colors ${flash ? 'animate-in fade-in bg-emerald-50/70' : 'hover:bg-slate-50/60'}`}
                >
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="font-mono text-xs text-slate-500">
                      {d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 12)}
                    </div>
                    <div className="text-[11px] text-slate-400">{fmtDateTime(d.createdAt)}</div>
                    <span
                      className={`mt-1 inline-block rounded-full px-1.5 py-px text-[10px] font-bold ${
                        d.source === 'webhook'
                          ? 'bg-sky-100 text-sky-700'
                          : d.source === 'demo'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-slate-100 text-slate-600'
                      }`}
                      title={d.source === 'webhook' ? 'Прислано вебхуком биржи — мгновенно' : d.source === 'demo' ? 'Демо-приём канала' : d.source === 'auto' ? 'Снят из ATI.SU API по расписанию' : 'Согласовано вручную'}
                    >
                      {SOURCE_LABEL[d.source ?? ''] ?? d.source ?? ''}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="font-semibold text-slate-900">{d.from} → {d.to}</div>
                    <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="max-w-56 truncate">{d.cargo}</span>
                      {d.weightT != null && <span>{d.weightT} т</span>}
                      {d.km != null && <span>~{d.km} км</span>}
                      {d.rate != null && <span className="font-semibold text-slate-700">{d.rate.toLocaleString('ru-RU')} ₽</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top text-xs">
                    <div className="max-w-44 truncate font-medium text-slate-800" title={d.carrierFirm}>{d.carrierFirm}</div>
                    {d.contactName && <div className="text-slate-500">{d.contactName}</div>}
                    {d.contactPhone && (
                      <CallButton phone={d.contactPhone} name={d.contactName ?? d.carrierFirm} withLabel={false} className="h-6 w-6 p-0" />
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top text-xs text-slate-600">
                    {d.loadDateFrom ?? '—'}{d.loadDateTo ? `–${d.loadDateTo}` : ''}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    {d.status === 'cancelled' ? (
                      <DotWord dot="bg-red-500">Отменена</DotWord>
                    ) : (
                      <DotWord dot={stage.dot}>{stage.label}</DotWord>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top text-xs">
                    {planned ? (
                      <>
                        <div className="font-medium text-slate-800">{planned.driverName ?? '—'}</div>
                        <DotWord dot={planned.status === 'completed' ? 'bg-emerald-600' : 'bg-violet-500'}>
                          {planned.status === 'completed' ? 'обратка выполнена' : planned.legType === 'return' ? 'обратное плечо в работе' : 'рейс в работе'}
                        </DotWord>
                      </>
                    ) : (
                      <DotWord dot="bg-slate-400">{d.status === 'cancelled' ? '—' : 'ждёт назначения'}</DotWord>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {d.status === 'active' && d.stage === 'preliminary' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={busy === `docs-${d.id}`}
                          onClick={() => void runDealAction(`docs-${d.id}`, { action: 'docs', dealId: d.id }, 'Заявка вступила в силу')}
                          title="Документы с грузовладельцем обменяны — заявка вступает в силу"
                        >
                          {busy === `docs-${d.id}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <FileSignature className="mr-1 h-3 w-3" />}
                          Документы
                        </Button>
                      )}
                      {d.status === 'active' && d.stage === 'full' && !planned && (
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          disabled={candidates.length === 0}
                          onClick={() => setPlanDeal(d)}
                          title="Назначить водителя и состав — заказ уедет в «Обратные рейсы»"
                        >
                          <UserRoundCheck className="mr-1 h-3 w-3" aria-hidden />
                          Назначить водителя
                        </Button>
                      )}
                      {planned && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => onOpenTrip?.(planned.tripId)}
                            title="Карточка рейса в «Заказах»"
                          >
                            <Truck className="mr-1 h-3 w-3" aria-hidden />Рейс
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs text-slate-500"
                            disabled={busy === `unplan-${d.id}`}
                            onClick={() => void runDealAction(`unplan-${d.id}`, { action: 'unplan', dealId: d.id }, 'Груз снят с состава')}
                          >
                            Снять
                          </Button>
                        </>
                      )}
                      {d.status === 'active' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-slate-400 hover:text-red-600"
                          disabled={busy === `cancel-${d.id}`}
                          onClick={() => void runDealAction(`cancel-${d.id}`, { action: 'cancel', dealId: d.id, reason: 'Договорённость не состоялась' }, 'Заявка отменена')}
                          title="Отменить заявку (плечо снимается с плана)"
                        >
                          {busy === `cancel-${d.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Отменить'}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
            {!loading && visible.length === 0 && !error && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center">
                  <div className="mx-auto max-w-md space-y-1.5">
                    <div className="text-sm font-medium text-slate-700">Заказов с биржи пока нет</div>
                    <div className="text-xs leading-relaxed text-slate-500">
                      Отправьте встречное предложение на ATI.SU: когда грузовладелец его примет, заказ
                      уйдёт в «Заявки» на бирже — и здесь появится сам (вебхук — мгновенно, съём API —
                      каждые 5 с). Обновлять страницу не нужно.
                    </div>
                  </div>
                </td>
              </tr>
            )}
            {loading && visible.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-400">Загружаем реестр заказов…</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {visible.length > 0 && (
        <p className="px-1 text-[11px] leading-relaxed text-slate-400">
          Стадии: «Предварительное» — встречное принято, документы ещё не обменяны; после «Документов»
          заявка в силе — назначайте водителя. Назначенный заказ синхронизируется с «Планированием»,
          «Мониторингом» и разделом «Обратные рейсы», водитель получает уведомление в приложении.
        </p>
      )}

      {/* Назначение водителя: общий диалог подбора состава */}
      <PlanDealDialog
        deal={planDeal}
        state={state}
        nowTick={nowTick}
        onOpenChange={(open) => { if (!open) setPlanDeal(null) }}
        onDone={(tripId) => {
          setPlanDeal(null)
          onChanged?.()
          void load({ silent: true })
          if (tripId) {
            const d = planDeal
            setAssignedHint(
              `Назначено: ${d?.from} → ${d?.to}${d ? ` · ${d.cargo}` : ''}. Водитель получил уведомление — заказ синхронизируется в «Обратных рейсах».`,
            )
          }
        }}
      />
    </div>
  )
}
