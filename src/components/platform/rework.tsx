'use client'

/**
 * «Возвраты СТС и паспортов» (Функции) — ДОП. СТАТУС агента «документы на
 * доработке»: заявки, по которым логист вернул агенту СТС и паспорта.
 *
 * Раздел связан со статусами заявок: сюда попадают заявки со статусом
 * DOCS_REVIEW («Возвращено агенту на доработку») — логист видит всех агентов,
 * у которых СТС/паспорта вернулись на доработку, с причинами возврата,
 * датами и списком проблемных документов. Заявка приходит из «Проверки
 * документов» (кнопка «На доработку агенту») и уходит обратно туда же, когда
 * агент исправляет пакет — кнопка «К проверке» открывает заявку в очереди
 * сверки.
 *
 * Группировка по агентам-перевозчикам: карточка агента = доп. статус
 * «Документы на доработке — N заявок»; внутри — заявки с маршрутом, причиной
 * (verifyComment), датой возврата (событие RETURNED_TO_AGENT) и чипами
 * документов «Перезагрузить/Отказ». Наверху — плитки: агенты, заявки,
 * документы с замечаниями, самый долгой возврат.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, Building2, FileWarning, MessagesSquare, ScanSearch,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, KpiTile, LoadingBlock, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { DOC_STATUS_META, DOC_TYPE_LABEL, fmtDateTime } from '@/lib/status'
import type { DocStatus, RequestDTO } from '@/lib/types'

/** строка реестра: заявка на доработке + расчётные поля раздела */
interface ReworkRow {
  req: RequestDTO
  /** последний возврат агенту (событие RETURNED_TO_AGENT) */
  returnedAt: string | null
  /** причина возврата (verifyComment — reason + комментарий логиста) */
  reason: string | null
  /** документы с замечаниями: перезагрузить / отказ */
  docsIssues: { label: string; status: DocStatus }[]
}

/** карточка агента: перевозчик со своими заявками на доработке */
interface ReworkAgent {
  id: string
  name: string
  rows: ReworkRow[]
  /** сколько дней дольше всех висит возврат — «кто тормозит» */
  oldestDays: number | null
}

/** дней с даты (ISO) — «сколько уже на доработке» */
function daysSince(iso: string | null): number | null {
  if (!iso) return null
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

export default function ReworkTab({ onNavigate, liveTick }: TabProps) {
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const d = await api.listRequests()
      setRequests(d.requests)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  useEffect(() => { void Promise.resolve().then(() => { void load() }) }, [load])
  useLiveTab(load, liveTick)

  // агенты с заявками на доработке: группа по исполнителю, внутри — от старого
  // возврата к свежему; сами агенты — от «дольше всех висит» к свежим
  const agents = useMemo<ReworkAgent[]>(() => {
    const byAgent = new Map<string, ReworkAgent>()
    for (const r of (requests ?? []).filter((x) => x.status === 'DOCS_REVIEW')) {
      const returned = r.events
        .filter((e) => e.type === 'RETURNED_TO_AGENT')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      const row: ReworkRow = {
        req: r,
        returnedAt: returned?.createdAt ?? r.updatedAt,
        reason: r.verifyComment ?? null,
        docsIssues: r.documents
          .filter((d) => d.status === 'REUPLOAD' || d.status === 'REJECTED')
          .map((d) => ({ label: DOC_TYPE_LABEL[d.type] ?? d.type, status: d.status })),
      }
      const key = r.winnerId ?? 'none'
      let agent = byAgent.get(key)
      if (!agent) {
        agent = { id: key, name: r.winnerName ?? 'Исполнитель не назначен', rows: [], oldestDays: null }
        byAgent.set(key, agent)
      }
      agent.rows.push(row)
    }
    const out = [...byAgent.values()]
    for (const a of out) {
      a.rows.sort((x, y) => (x.returnedAt ?? '').localeCompare(y.returnedAt ?? ''))
      a.oldestDays = a.rows.reduce<number | null>(
        (acc, row) => {
          const d = daysSince(row.returnedAt)
          return d != null && (acc == null || d > acc) ? d : acc
        },
        null,
      )
    }
    out.sort((a, b) => (b.oldestDays ?? -1) - (a.oldestDays ?? -1) || b.rows.length - a.rows.length)
    return out
  }, [requests])

  const allRows = useMemo(() => agents.flatMap((a) => a.rows), [agents])
  const docsIssuesCount = useMemo(
    () => allRows.reduce((s, row) => s + row.docsIssues.length, 0),
    [allRows],
  )
  const oldestDays = useMemo(
    () => agents.reduce<number | null>((acc, a) => (a.oldestDays != null && (acc == null || a.oldestDays > acc) ? a.oldestDays : acc), null),
    [agents],
  )

  return (
    <div>
      <SectionHeader
        eyebrow="Функции"
        tone="amber"
        title="Возвраты СТС и паспортов"
        desc={<>Все заявки, по которым логист вернул агенту документы — СТС и паспорта (статус «Возвращено агенту на доработку»), — сгруппированы по перевозчикам.
          <br />Заявка попадает сюда из «Проверки документов» кнопкой «На доработку агенту»; когда агент перезагружает документы, она возвращается в очередь сверки.
          <br />Кнопка «К проверке» открывает заявку в очереди; «Написать агенту» — ветка обращения перевозчика.</>}
      />

      {requests === null && !error && <LoadingBlock label="Загрузка заявок с возвратами…" />}
      {error && <ErrorBlock message={error} onRetry={() => { setError(null); void load() }} />}

      {requests !== null && !error && (
        agents.length === 0 ? (
          <EmptyState
            icon={<ScanSearch className="h-8 w-8" aria-hidden />}
            title="Возвратов нет"
            hint="Все агенты подали СТС и паспорта чисто — возвратов из «Проверки документов» сейчас нет"
          />
        ) : (
          <div className="space-y-4">
            {/* сводка раздела: агенты, заявки, замечания, самый долгой возврат */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <KpiTile value={agents.length} label="агентов с возвратами" dot="bg-amber-500" hint="Перевозчики, у которых хотя бы одна заявка вернулась на доработку" />
              <KpiTile value={allRows.length} label="заявок с возвратами" dot="bg-slate-400" hint="Заявки со статусом «Возвращено агенту на доработку»" />
              <KpiTile value={docsIssuesCount} label="документов с замечаниями" dot="bg-red-400" hint="СТС и паспорта с результатом «Перезагрузить» или «Отказ» в заявках с возвратами" />
              <KpiTile
                value={oldestDays != null ? `${oldestDays} дн.` : '—'}
                label="дольше всех возврат"
                dot="bg-orange-500"
                hint="Сколько дней висит самый старый возврат СТС/паспорта — если затягивается, напомните агенту"
              />
            </div>

            {/* карточки агентов: доп. статус «документы на доработке» + заявки */}
            <div className="space-y-4">
              {agents.map((a) => (
                <Card key={a.id} className="border-slate-200 shadow-sm">
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                          <Building2 className="h-4.5 w-4.5" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">{a.name}</div>
                          <div className="text-xs text-slate-500">
                            {a.rows.length} {a.rows.length === 1 ? 'заявка' : a.rows.length < 5 ? 'заявки' : 'заявок'} на доработке
                            {a.oldestDays != null ? ` · дольше всех ${a.oldestDays} ${a.oldestDays === 1 ? 'день' : a.oldestDays < 5 ? 'дня' : 'дн.'}` : ''}
                          </div>
                        </div>
                      </div>
                      {/* доп. статус агента: то, чего не было в статусах заявки */}
                      <StatusDot dot="bg-amber-500" tone="warning">
                        <span className="inline-flex items-center gap-1">
                          <FileWarning className="h-3.5 w-3.5" aria-hidden />
                          Документы на доработке
                        </span>
                      </StatusDot>
                    </div>

                    <div className="mt-3 divide-y divide-slate-100">
                      {a.rows.map(({ req, returnedAt, reason, docsIssues }) => {
                        const days = daysSince(returnedAt)
                        return (
                          <div key={req.id} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-sm font-semibold text-slate-900">№{req.number}</span>
                              <span className="text-sm text-slate-700">{req.fromPoint} → {req.toPoint}</span>
                              <span className="truncate text-xs text-slate-500">
                                {req.cargo}{req.tonnage > 0 ? ` · ${req.tonnage} т` : ''}
                              </span>
                              {returnedAt && (
                                <span className="ml-auto shrink-0 text-[11px] font-medium text-amber-700" title={`Возврат агенту: ${fmtDateTime(returnedAt)}`}>
                                  возврат {fmtDateTime(returnedAt)}{days != null ? ` · ${days} ${days === 1 ? 'день' : days < 5 ? 'дня' : 'дн.'}` : ''}
                                </span>
                              )}
                            </div>
                            {reason && (
                              <div className="mt-1 text-xs leading-relaxed text-slate-600">
                                <span className="font-medium text-slate-700">Причина:</span> {reason}
                              </div>
                            )}
                            {docsIssues.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {docsIssues.map((d, i) => (
                                  <span
                                    key={`${req.id}-${i}`}
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                      d.status === 'REJECTED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'
                                    }`}
                                    title={`${d.label}: ${DOC_STATUS_META[d.status].label}`}
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full ${DOC_STATUS_META[d.status].dot}`} aria-hidden />
                                    {d.label}: {DOC_STATUS_META[d.status].label}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <Button
                                size="sm" variant="outline" className="h-7 text-xs"
                                onClick={() => onNavigate('verify', { filters: { focus: req.id } })}
                                title="Открыть заявку в очереди проверки документов"
                              >
                                <ScanSearch className="mr-1 h-3 w-3" aria-hidden />
                                К проверке
                              </Button>
                              <Button
                                size="sm" variant="ghost" className="h-7 text-xs text-slate-500 hover:text-slate-900"
                                onClick={() => onNavigate('support')}
                                title="Написать перевозчику — ветка обращения в разделе «Обращения»"
                              >
                                <MessagesSquare className="mr-1 h-3 w-3" aria-hidden />
                                Написать агенту
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* переход в очередь проверки — раздел связан с ней двусторонне */}
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="text-slate-500 hover:text-slate-900" onClick={() => onNavigate('verify')}>
                Перейти к проверке документов
                <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
              </Button>
            </div>
          </div>
        )
      )}
    </div>
  )
}
