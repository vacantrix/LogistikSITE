'use client'

/**
 * «Статусы заказов» — новый раздел контура «АЭМЗ поток» (Task 9).
 *
 * Список заказов, визуально отражающий, что и на каком этапе: по каждой
 * заявке — единый трек статусов в ряд (единая система обозначений,
 * unified-track), где подсвечено пройденное и текущее. Разделение на
 * контуры: собственный транспорт (заказы парка АЭМЗ) и привлечённый
 * (заявки площадки) — две колонки-группы, как делает перевозчик в
 * «Моих заявках», но для всего потока сразу.
 *
 * Данные: /api/intake (заявки потока — очередь распределения),
 * /api/requests (привлечённый контур, статусы RequestStatus),
 * /api/state (контур собственного парка: заказы + рейсы → стадии).
 * Раздел только читает: рабочие действия остаются в профильных разделах.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, Inbox, Megaphone, RefreshCw, Truck } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { UnifiedTrack } from '@/components/platform/unified-track'
import { unifiedStageOfIntake, unifiedStageOfOwnOrder, unifiedStageOfRequest } from '@/lib/unified-status'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { orderDisplayStatus, tripLinksByOrder } from '@/lib/kontur/order-display'
import type { IntakeDTO, RequestDTO } from '@/lib/types'
import type { StateResponse } from '@/lib/kontur/client-types'
import { useCan } from '@/components/platform/perms'

const fmtWhen = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

export default function OrderStatusesTab({ onNavigate, liveTick }: TabProps) {
  const can = useCan()
  const hasOwn = (['section:ownRequests', 'section:ownPlanning', 'section:ownRegistry'] as const)
    .some((k) => can(k))

  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  const [ownState, setOwnState] = useState<StateResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setBusy(true)
    if (!opts?.silent) setError(null)
    try {
      const d = await api.listIntake()
      setIntake(d.intake)
      const r = await api.listRequests({ includeDeleted: false })
      setRequests(r.requests)
      if (hasOwn) {
        const res = await authFetch('/api/state')
        if (res.ok) setOwnState(await res.json() as StateResponse)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [hasOwn])

  useEffect(() => { void load() }, [load])
  useLiveTab(() => { void load({ silent: true }) }, liveTick, 15_000)

  // ——— очередь потока: заявки, ждущие распределения (первый этап трека) ———
  const pendingIntake = useMemo(() => (intake ?? []).filter((r) => r.status === 'pending'), [intake])

  // ——— привлечённый контур: живые заявки со статусами RequestStatus ———
  const attracted = useMemo(() => {
    const rows = (requests ?? []).filter((r) => r.status !== 'DELETED')
    const rank: Record<string, number> = { PUBLISHED: 0, AWARDED: 1, DOCS_REVIEW: 2, AT_LOGIST: 3, QUARANTINE: 4, CONFIRMED: 5, CLOSED: 6, DRAFT: 7 }
    return rows.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))
  }, [requests])

  // ——— собственный контур: заказы парка по стадии рейса ———
  const ownOrders = useMemo(() => {
    if (!ownState) return []
    const links = tripLinksByOrder(ownState.trips)
    const rank: Record<string, number> = { new: 0, planned: 1, in_trip: 2, done: 3 }
    return [...ownState.orders].sort(
      (a, b) => rank[orderDisplayStatus(a, links.get(a.id))] - rank[orderDisplayStatus(b, links.get(b.id))],
    )
  }, [ownState])

  const total = pendingIntake.length + attracted.length + ownOrders.length

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Статусы заказов"
        desc={
          <>
            Единая система обозначения: каждая заявка — трек статусов в ряд, подсвечено пройденное
            и текущий этап. Разделение — на собственный транспорт (парк АЭМЗ) и привлечённый
            (площадка заявок); очередь «АЭМЗ потока» — сверху.
          </>
        }
      >
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="border-slate-300 font-normal text-slate-600">
            заказов: {total}
          </Badge>
          <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden />
            Обновить
          </Button>
        </div>
      </SectionHeader>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {intake === null || requests === null ? (
        <LoadingBlock label="Загружаем статусы заказов" />
      ) : (
        <>
          {/* ——— очередь потока: ждёт распределения ——— */}
          <Card className="border-violet-200 shadow-sm">
            <CardContent className="space-y-2.5 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                <Inbox className="h-4 w-4 text-violet-500" aria-hidden />
                АЭМЗ поток — ждут распределения
                <Badge variant="outline" className="border-violet-200 bg-violet-50 font-normal text-violet-700">
                  {pendingIntake.length}
                </Badge>
              </div>
              {pendingIntake.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                  Очередь пуста — все заявки распределены в контуры
                </div>
              ) : (
                <div className="space-y-2">
                  {pendingIntake.map((r) => (
                    <div key={r.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono text-xs font-semibold text-slate-900">№{r.number}</span>
                        <span className="min-w-0 flex-1 truncate text-slate-700" title={`${r.fromPoint} → ${r.toPoint}`}>
                          {r.fromPoint} → {r.toPoint}
                        </span>
                        <span className="text-xs text-slate-400">{fmtWhen(r.createdAt)}</span>
                      </div>
                      <UnifiedTrack stage={unifiedStageOfIntake(r.status)} />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ——— собственный транспорт ——— */}
          {hasOwn && (
            <Card className="border-emerald-200 shadow-sm">
              <CardContent className="space-y-2.5 p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                  <Truck className="h-4 w-4 text-emerald-600" aria-hidden />
                  Собственный транспорт — парк АЭМЗ
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 font-normal text-emerald-700">
                    {ownOrders.length}
                  </Badge>
                  {ownOrders.length > 0 && (
                    <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs text-slate-500" onClick={() => onNavigate('own-requests')}>
                      Открыть «Заказы»
                    </Button>
                  )}
                </div>
                {ownState === null ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                    Заказы собственного парка недоступны: нет прав на раздел или контур не отвечает
                  </div>
                ) : ownOrders.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                    Заказов собственного парка нет — загрузите файлом в «Заказах»
                  </div>
                ) : (
                  <div className="space-y-2">
                    {ownOrders.map((o) => (
                      <div key={o.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-mono text-xs font-semibold text-slate-900">{o.number}</span>
                          <span className="min-w-0 flex-1 truncate text-slate-700" title={o.customer}>{o.customer}</span>
                          <span className="text-xs text-slate-400" title={`${o.loadPoint} → ${o.unloadPoint}`}>
                            {o.loadPoint} → {o.unloadPoint}
                          </span>
                        </div>
                        <UnifiedTrack stage={unifiedStageOfOwnOrder(orderDisplayStatus(o, tripLinksByOrder(ownState.trips).get(o.id)))} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* ——— привлечённый транспорт ——— */}
          <Card className="border-sky-200 shadow-sm">
            <CardContent className="space-y-2.5 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                <Megaphone className="h-4 w-4 text-sky-500" aria-hidden />
                Привлечённый транспорт — площадка заявок
                <Badge variant="outline" className="border-sky-200 bg-sky-50 font-normal text-sky-700">
                  {attracted.length}
                </Badge>
                {attracted.length > 0 && (
                  <Button size="sm" variant="ghost" className="ml-auto h-7 text-xs text-slate-500" onClick={() => onNavigate('requests')}>
                    Открыть реестр заявок
                  </Button>
                )}
              </div>
              {attracted.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                  Активных заявок на площадке нет
                </div>
              ) : (
                <div className="space-y-2">
                  {attracted.map((r) => (
                    <div key={r.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono text-xs font-semibold text-slate-900">{r.number}</span>
                        <span className="min-w-0 flex-1 truncate text-slate-700" title={`${r.fromPoint} → ${r.toPoint}`}>
                          {r.fromPoint} → {r.toPoint}
                        </span>
                        <span className="text-xs text-slate-400">{fmtWhen(r.createdAt)}</span>
                      </div>
                      <UnifiedTrack
                        stage={unifiedStageOfRequest(r.status)}
                        stuck={r.status === 'QUARANTINE' ? 'QUARANTINE' : r.status === 'DRAFT' ? 'DRAFT' : null}
                      />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* как читать трек: подсказка внизу — без неё этапы «В работе» и т.п. неочевидны */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">Как читать трек:</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-slate-400" aria-hidden />пройденный этап</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-violet-500" aria-hidden />текущий этап</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-slate-200" aria-hidden />впереди</span>
            <span className="inline-flex items-center gap-1"><Archive className="h-3 w-3 text-slate-400" aria-hidden />финал — архив платформы</span>
          </div>

          {total === 0 && !error && <EmptyState title="Заказов нет" hint="Создайте заявку в «АЭМЗ потоке» или загрузите заказы в «Заказах»" />}
        </>
      )}
    </div>
  )
}
