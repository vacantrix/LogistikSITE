'use client'

/**
 * «Реестр заявок» (Task 66) — единый экран со всеми заявками платформы.
 * Быстрая навигация: верхние табы — ЕДИНЫЕ СТАТУСЫ 10–97 (unified-codes.ts):
 * таб = просто фильтр главного статуса заявки (код), названия и цвета — из
 * справочника, точная стадия площадки — подписью под статусом. Поиск по
 * ID/грузу, сортировка по дате создания (по умолчанию — свежие сверху).
 * Действия по правам: Просмотр — всем, Редактировать и Удалить — логисту,
 * причём удаление доступно только для текущих (не завершённых) заявок.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Copy,
  Eye,
  Pencil,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, StatusDot, type TabProps,
} from '@/components/platform/common'
import { IoButtons } from '@/components/platform/io-buttons'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { useCan } from '@/components/platform/perms'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { UNIFIED_STATUSES, unifiedCodeOfRequest } from '@/lib/unified-codes'
import { api } from '@/lib/api'
import { prefillFromRequest, setIntakeWizardPrefill } from '@/lib/intake-wizard'
import { pointInfo } from '@/lib/points'
import { RequestFormDialog } from '@/components/platform/request-form'
import { RequestTnCard } from '@/components/platform/request-tn-card'
import {
  DELETABLE_STATUSES, REQUEST_STATUS_META,
  fmtDateTime, num,
} from '@/lib/status'
import {
  type DriverDTO, type RequestDTO, type TrailerDTO, type TruckDTO,
} from '@/lib/types'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300'

type GroupFilter = 'ALL' | number // таб = ЕДИНЫЙ КОД статуса (10–97)
type SortOrder = 'desc' | 'asc'

export default function RequestsRegistryTab({ activeCarrierId: _activeCarrierId, onNavigate, liveTick, navFilters }: TabProps) {
  const { toast } = useToast()
  const can = useCan()
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  // справочники перевозчиков: для карточки заявки — фото и данные состава
  const [drivers, setDrivers] = useState<Map<string, DriverDTO>>(new Map())
  const [trucks, setTrucks] = useState<Map<string, TruckDTO>>(new Map())
  const [trailers, setTrailers] = useState<Map<string, TrailerDTO>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // фильтры реестра (Task 68: табы — статусы; Task 69 — категории удалены)
  const [group, setGroup] = useState<GroupFilter>('ALL') // таб статуса
  const [q, setQ] = useState('')
  const [order, setOrder] = useState<SortOrder>('desc')

  // диалоги: держим id, свежие данные — из списка
  const [detailId, setDetailId] = useState<string | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [quarantineId, setQuarantineId] = useState<string | null>(null)
  const [quarantineReason, setQuarantineReason] = useState('')

  const load = useCallback(async () => {
    try {
      // реестр — единственный раздел, который видит и удалённые заявки (Task 65);
      // справочники — для экипажа в карточке (фото водителя/тягача/прицепа из базы)
      const [d, dir] = await Promise.all([
        api.listRequests({ includeDeleted: true }),
        api.directory(),
      ])
      setRequests(d.requests)
      const dm = new Map<string, DriverDTO>()
      const tm = new Map<string, TruckDTO>()
      const zm = new Map<string, TrailerDTO>()
      for (const c of dir.carriers) {
        for (const dr of c.drivers) dm.set(dr.id, dr)
        for (const t of c.trucks) tm.set(t.id, t)
        for (const z of c.trailers) zm.set(z.id, z)
      }
      setDrivers(dm)
      setTrucks(tm)
      setTrailers(zm)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // переход от нейросети с фильтрами: поиск реестра выставляется сам (filters.q)
  useEffect(() => {
    if (navFilters?.tab !== 'requests') return
    const nextQ = navFilters.filters.q?.trim()
    if (nextQ && nextQ !== q) setQ(nextQ)
  }, [navFilters])

  // real-time (Task 49): событие из шины WS мгновенно догружает реестр
  useEffect(() => {
    if (liveTick > 0) void load()
  }, [liveTick, load])

  // ——— фильтрация и сортировка: таб — ЕДИНЫЙ КОД статуса ———
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = (requests ?? []).filter((r) => {
      if (group !== 'ALL' && unifiedCodeOfRequest(r.status) !== group) return false
      if (!needle) return true
      // поиск по номеру заявки или названию груза (+ маршрут для удобства)
      return [r.number, r.cargo, r.fromPoint, r.toPoint]
        .some((v) => v.toLowerCase().includes(needle))
    })
    return list.sort((a, b) => (order === 'desc'
      ? b.createdAt.localeCompare(a.createdAt) || b.number.localeCompare(a.number)
      : a.createdAt.localeCompare(b.createdAt) || a.number.localeCompare(b.number)))
  }, [requests, group, q, order])

  // счётчики — по ЕДИНЫМ КОДАМ (вся база, не текущий поиск)
  const groupCounts = useMemo(() => {
    const by = new Map<number, number>()
    for (const r of requests ?? []) {
      const c = unifiedCodeOfRequest(r.status)
      by.set(c, (by.get(c) ?? 0) + 1)
    }
    return by
  }, [requests])

  const detail = (requests ?? []).find((r) => r.id === detailId) ?? null
  const deleteTarget = (requests ?? []).find((r) => r.id === deleteId) ?? null
  const editTarget = (requests ?? []).find((r) => r.id === editId) ?? null
  const quarantineTarget = (requests ?? []).find((r) => r.id === quarantineId) ?? null

  // ——— удаление (Task 65): только текущие заявки, с подтверждением ———
  const doDelete = async () => {
    if (!deleteTarget) return
    setBusy(deleteTarget.id)
    try {
      await api.action(deleteTarget.id, 'delete')
      toast({ title: 'Заявка удалена', description: `№${deleteTarget.number}: снята с площадки, в реестре помечена «Удалена»` })
      setDeleteId(null)
      await load()
    } catch (e) {
      toast({ title: 'Не удалось удалить заявку', description: e instanceof Error ? e.message : 'Попробуйте ещё раз', variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  // ——— карантин: приостановка заявки с причиной, возврат в прежний статус ———
  const doQuarantine = async () => {
    if (!quarantineTarget) return
    const reason = quarantineReason.trim()
    if (reason.length < 3) {
      toast({ title: 'Укажите причину карантина', description: 'Причина попадёт в журнал и уведомление перевозчику', variant: 'destructive' })
      return
    }
    setBusy(quarantineTarget.id)
    try {
      await api.action(quarantineTarget.id, 'quarantine', { reason })
      toast({ title: 'Заявка в карантине', description: `№${quarantineTarget.number}: работа приостановлена. Причина: ${reason}` })
      setQuarantineId(null)
      setQuarantineReason('')
      await load()
    } catch (e) {
      toast({ title: 'Не удалось поместить заявку в карантин', description: e instanceof Error ? e.message : 'Попробуйте ещё раз', variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  const doUnquarantine = async (id: string) => {
    const target = (requests ?? []).find((r) => r.id === id)
    setBusy(id)
    try {
      await api.action(id, 'unquarantine')
      toast({ title: 'Карантин снят', description: `№${target?.number ?? ''}: заявка возвращена в работу` })
      await load()
    } catch (e) {
      toast({ title: 'Не удалось вернуть заявку из карантина', description: e instanceof Error ? e.message : 'Попробуйте ещё раз', variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SectionHeader
        eyebrow="Привлечённый транспорт"
        tone="blue"
        title="Реестр заявок"
        desc={<>Все заявки площадки — от публикации до закрытия, в одном списке.
          <br />Табы статусов фильтруют мгновенно, счётчики считаются по всей базе, а не по поиску.
          <br />Поиск — по номеру Z-…, грузу и маршруту; выгрузка в Excel — кнопка справа вверху.
          <br />Удалённые заявки видит только персонал платформы.</>}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="border-slate-200 bg-white text-slate-600">
            Заявок: {filtered.length}{filtered.length !== (requests?.length ?? 0) ? ` из ${requests?.length ?? 0}` : ''}
          </Badge>
          {/* выгрузка реестра: колонки раздела вживую, без загрузки обратно (Task: загрузка/выгрузка) */}
          <IoButtons dataset="requests-registry" />
        </div>
      </SectionHeader>

      {requests === null && !error && <LoadingBlock label="Загрузка реестра заявок…" />}
      {error && <ErrorBlock message={error} onRetry={() => { setError(null); void load() }} />}

      {requests !== null && !error && (
        <div className="space-y-4">
          {/* Табы статусов — ЕДИНАЯ СИСТЕМА (коды 10–97): таб = фильтр главного
              статуса заявки, названия и цвета — из справочника unified-codes.ts
              (как в «Статусах заказов»); точная стадия площадки — подписью в строке.
              Переключение мгновенно фильтрует список, счётчики — по всей базе */}
          <Tabs
            value={group === 'ALL' ? 'ALL' : `c${group}`}
            onValueChange={(v) => setGroup(v === 'ALL' ? 'ALL' : Number(v.slice(1)))}
          >
            <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
              <TabsTrigger value="ALL" className="gap-1.5 data-[state=active]:bg-white">
                Все заявки
                <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{requests.length}</Badge>
              </TabsTrigger>
              {[...groupCounts.entries()]
                .filter(([code, n]) => n > 0 || code === group)
                .sort(([a], [b]) => a - b)
                .map(([code, n]) => {
                  const meta = UNIFIED_STATUSES[code]
                  if (!meta) return null
                  return (
                    <TabsTrigger key={code} value={`c${code}`} className="gap-1.5 data-[state=active]:bg-white">
                      <span className="flex items-center gap-1.5" title={`${code} · ${meta.label} — единый статус. ${meta.tip}`}>
                        <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
                        {meta.label}
                        <span className="font-mono text-[10px] text-slate-300">{code}</span>
                      </span>
                      <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{n}</Badge>
                    </TabsTrigger>
                  )
                })}
            </TabsList>
          </Tabs>

          {/* Инструменты: поиск, статус, сортировка */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <div className="relative min-w-[220px] flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Поиск по номеру заявки или названию груза…"
                  className="pl-9"
                  aria-label="Поиск по номеру заявки или названию груза"
                />
              </div>
              <Select value={order} onValueChange={(v) => setOrder(v as SortOrder)}>
                <SelectTrigger className="w-[190px]" aria-label="Сортировка по дате создания">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="desc">Сначала новые</SelectItem>
                  <SelectItem value="asc">Сначала старые</SelectItem>
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {/* Таблица реестра */}
          {filtered.length === 0 ? (
            <EmptyState
              icon={<ScrollText className="h-10 w-10" aria-hidden />}
              title={requests.length === 0 ? 'Заявок пока нет' : 'Ничего не найдено'}
              hint={requests.length === 0
                ? 'Создайте первую заявку на «Площадке заявок» — она появится здесь'
                : 'Измените статус или условия поиска'}
            />
          ) : (
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-0">
                {/* Task 73: список без внутреннего скролл-окна — уходит вниз вместе со страницей;
                    шапка таблицы прилипает под шапкой сайта (md:top = высота хедера),
                    перехват скролла контейнером отключён через .registry-sticky-table (globals.css) */}
                <div className="registry-sticky-table">
                  <Table>
                    <TableHeader className="z-10 bg-slate-50 shadow-[0_2px_6px_-2px_rgba(15,23,42,0.12)] md:sticky md:top-[var(--header-h,105px)]">
                      <TableRow className="bg-slate-50">
                        <TableHead className="whitespace-nowrap">№ заявки</TableHead>
                        <TableHead className="whitespace-nowrap">Дата создания</TableHead>
                        <TableHead className="whitespace-nowrap">Статус</TableHead>
                        <TableHead className="whitespace-nowrap">Маршрут</TableHead>
                        <TableHead className="whitespace-nowrap">Логист / Создатель</TableHead>
                        <TableHead className="whitespace-nowrap">Груз</TableHead>
                        <TableHead className="text-right">Действия</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((r) => {
                        // ЕДИНЫЙ СТАТУС: код 10–97 + подпись/цвет справочника;
                        // точная стадия площадки — подписью под ним
                        const uc = unifiedCodeOfRequest(r.status)
                        const um = UNIFIED_STATUSES[uc]
                        const sub = REQUEST_STATUS_META[r.status as RequestDTO['status']]?.label ?? r.status
                        // права (Task 111): кнопки скрыты, если действия нет у учётной записи —
                        // те же права, что сервер проверяет в action 'delete' и 'edit'
                        const deletable = DELETABLE_STATUSES.includes(r.status)
                          && can(r.status === 'DRAFT' ? 'draft:delete' : 'request:delete')
                        const editable = (r.status === 'PUBLISHED' || r.status === 'DRAFT') && can('draft:edit')
                        return (
                          <TableRow key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDetailId(r.id)}>
                            <TableCell className="whitespace-nowrap font-bold text-slate-900">№{r.number}</TableCell>
                            <TableCell className="whitespace-nowrap text-slate-600">{fmtDateTime(r.createdAt)}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              {/* ЕДИНАЯ СИСТЕМА (коды 10–97): код-чип + слово и цвет
                                  справочника; точная стадия площадки — подписью под ним */}
                              <div className="flex flex-col items-start gap-0.5">
                                <span className="flex items-center gap-1">
                                  <UnifiedCodeBadge code={uc} title={`${uc} · ${um?.label ?? ''} — единый статус заявки. ${um?.tip ?? ''}`} />
                                  <StatusDot
                                    dot={um?.dot ?? 'bg-slate-400'}
                                    tone={uc === 96 || uc === 97 ? 'danger' : undefined}
                                    className="text-xs"
                                  >
                                    {um?.label ?? r.status}
                                  </StatusDot>
                                </span>
                                {sub !== (um?.label ?? '') && (
                                  <span className="text-xs leading-tight text-slate-500">{sub}</span>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-slate-700">
                              {/* ограничение ширины — на внутреннем блоке (max-width на td не сдерживает текст) */}
                              <div className="max-w-[260px]">
                                {/* whitespace-normal: у TableCell базово nowrap — без сброса длинный маршрут не переносится */}
                                <span className="block whitespace-normal break-words">
                                  {pointInfo(r.fromPoint).short} → {pointInfo(r.toPoint).short}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-slate-600">{r.createdBy || '—'}</TableCell>
                            <TableCell className="text-slate-600">
                              <div className="max-w-[200px]">
                                <span className="line-clamp-2 whitespace-normal" title={`${r.cargo}, ${num(r.tonnage)} т`}>{r.cargo}, {num(r.tonnage)} т</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                  onClick={() => setDetailId(r.id)}
                                  aria-label={`Просмотреть заявку ${r.number}`}
                                  title="Просмотр"
                                >
                                  <Eye className="h-4 w-4" aria-hidden />
                                </Button>
                                {editable && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                                    onClick={() => setEditId(r.id)}
                                    aria-label={`Редактировать заявку ${r.number}`}
                                    title={r.status === 'DRAFT' ? 'Редактировать черновик' : 'Редактировать (пока заявка на площадке)'}
                                  >
                                    <Pencil className="h-4 w-4" aria-hidden />
                                  </Button>
                                )}
                                {can('request:quarantine') && r.status !== 'QUARANTINE' && r.status !== 'CLOSED' && r.status !== 'DELETED' && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-slate-400 hover:bg-orange-50 hover:text-orange-600"
                                    onClick={() => { setQuarantineReason(''); setQuarantineId(r.id) }}
                                    aria-label={`Поместить заявку ${r.number} в карантин`}
                                    title="Карантин — приостановить работу"
                                  >
                                    <ShieldAlert className="h-4 w-4" aria-hidden />
                                  </Button>
                                )}
                                {can('request:quarantine') && r.status === 'QUARANTINE' && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-orange-600 hover:bg-emerald-50 hover:text-emerald-700"
                                    disabled={busy === r.id}
                                    onClick={() => void doUnquarantine(r.id)}
                                    aria-label={`Вернуть заявку ${r.number} из карантина`}
                                    title="Снять карантин и вернуть в работу"
                                  >
                                    <ShieldCheck className="h-4 w-4" aria-hidden />
                                  </Button>
                                )}
                                {deletable && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-8 w-8 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                    onClick={() => setDeleteId(r.id)}
                                    aria-label={`Удалить заявку ${r.number}`}
                                    title="Удалить"
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Карточка заявки */}
      <Dialog open={!!detail} onOpenChange={(o) => { if (!o) setDetailId(null) }}>
        <DialogContent fullscreen>
          {detail && (
            <>
              <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
                <DialogTitle className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  Заявка <span className="font-bold text-slate-900">№{detail.number}</span>
                  {(() => {
                    const uc = unifiedCodeOfRequest(detail.status)
                    const um = UNIFIED_STATUSES[uc]
                    const sub = REQUEST_STATUS_META[detail.status]?.label ?? detail.status
                    return (
                      <>
                        <UnifiedCodeBadge code={uc} title={`${uc} · ${um?.label ?? ''} — единый статус заявки`} />
                        <StatusDot dot={um?.dot ?? 'bg-slate-400'} className="font-normal">{um?.label ?? detail.status}</StatusDot>
                        {sub !== (um?.label ?? '') && <span className="text-sm font-normal text-slate-500">· {sub}</span>}
                      </>
                    )
                  })()}
                  {can('draft:create') && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="ml-auto gap-1.5"
                      onClick={() => {
                        setIntakeWizardPrefill(prefillFromRequest(detail, `Дублирование заявки ${detail.number}`))
                        onNavigate('intake', { filters: { wizard: '1' } })
                      }}
                      aria-label={`Дублировать заявку ${detail.number}`}
                      title="Дублировать: мастер «Добавить заявку» откроется с полями этой заявки"
                    >
                      <Copy className="h-4 w-4" aria-hidden />
                      Дублировать
                    </Button>
                  )}
                </DialogTitle>
                <DialogDescription>
                  Создана {fmtDateTime(detail.createdAt)} · {detail.createdBy}
                </DialogDescription>
              </DialogHeader>

              <div className={`flex-1 overflow-y-auto p-5 ${THIN_SCROLL}`}>
              {/* Карточка заявки — та же трёхзонная раскладка, что у заказов,
                  рейсов и записей «Реестра рейсов»: слева фото состава
                  (водитель/тягач/прицеп из базы), в центре ПОЛНАЯ информация
                  о перевозке по ТН и заявке, справа квадратная карта; ниже —
                  статусы позвоночником единой системы и окно логов
                  (новые записи сверху) */}
              <RequestTnCard
                detail={detail}
                kind="request"
                drivers={drivers}
                trucks={trucks}
                trailers={trailers}
              />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Карантин заявки: причина обязательна, статус сохраняется для возврата */}
      <Dialog open={!!quarantineTarget} onOpenChange={(o) => { if (!o) { setQuarantineId(null); setQuarantineReason('') } }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-orange-600" aria-hidden />
              Поместить заявку в карантин
            </DialogTitle>
            <DialogDescription>
              {quarantineTarget && (
                <>Заявка <span className="font-semibold text-slate-900">№{quarantineTarget.number}</span> будет приостановлена.
                  Работа по ней остановится, перевозчик получит уведомление. Вернуть заявку можно в прежний статус.</>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-md space-y-2">
            <label htmlFor="quarantine-reason" className="text-sm font-medium text-slate-700">
              Причина карантина <span className="text-red-600">*</span>
            </label>
            <Textarea
              id="quarantine-reason"
              value={quarantineReason}
              onChange={(e) => setQuarantineReason(e.target.value)}
              placeholder="Например: перевозчик не подтвердил экипаж, нужна проверка документов"
              maxLength={500}
              rows={4}
              className="resize-none"
            />
            <p className="text-[11px] text-muted-foreground">
              Причина сохраняется в журнале платформы и в карточке заявки. {quarantineReason.length}/500
            </p>
          </div>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" onClick={() => { setQuarantineId(null); setQuarantineReason('') }}>Отмена</Button>
            <Button
              className="bg-orange-600 text-white hover:bg-orange-700 focus-visible:ring-orange-600"
              disabled={busy !== null || quarantineReason.trim().length < 3}
              onClick={() => void doQuarantine()}
            >
              {busy === quarantineTarget?.id ? 'Приостанавливаем…' : 'В карантин'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Подтверждение удаления (Task 65) */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteId(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить заявку?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                {deleteTarget && (
                  <>
                    Вы уверены, что хотите удалить текущую заявку{' '}
                    <span className="font-semibold text-slate-900">№{deleteTarget.number}</span>
                    {' '}({pointInfo(deleteTarget.fromPoint).short} → {pointInfo(deleteTarget.toPoint).short})?{' '}
                    Это действие нельзя отменить. Заявка будет снята с площадки; в реестре она останется со статусом «Удалена».
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null}
              onClick={(e) => { e.preventDefault(); void doDelete() }}
              className="bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600"
            >
              {busy === deleteTarget?.id ? 'Удаляем…' : 'Да, удалить'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Редактирование — черновика или заявки, пока она на площадке (общая форма заявки) */}
      {editTarget && (
        <RequestFormDialog
          key={editTarget.id}
          open
          onOpenChange={(o) => { if (!o) setEditId(null) }}
          request={editTarget}
          onDone={(request) => {
            toast({
              title: 'Заявка обновлена',
              description: request.status === 'DRAFT'
                ? `№${request.number}: черновик сохранён`
                : `№${request.number}: изменения сохранены и уже видны перевозчикам`,
            })
            void load()
          }}
        />
      )}
    </div>
  )
}
