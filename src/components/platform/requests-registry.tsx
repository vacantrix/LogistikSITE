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
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Copy,
  Download,
  Eye,
  FileText,
  Files,
  Gavel,
  Image as ImageIcon,
  Pencil,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, InfoTip, LoadingBlock, SectionHeader, StatusDot, WithTip, type TabProps,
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
import { api, secureFileUrl } from '@/lib/api'
import { prefillFromRequest, setIntakeWizardPrefill } from '@/lib/intake-wizard'
import { formatKm, straightLineKm } from '@/lib/geo'
import { useRoadDistance } from '@/lib/use-road-distance'
import { pointInfo } from '@/lib/points'
import { RouteButton } from '@/components/platform/route-dialog'
import { RequestFormDialog } from '@/components/platform/request-form'
import {
  DELETABLE_STATUSES, MODE_META, REQUEST_STATUS_META,
  fmtDateTime, num, rate,
} from '@/lib/status'
import {
  REQUEST_FILE_META, TRANSPORT_OWNERSHIP_META,
  type ExecutorRole, type RequestDTO,
} from '@/lib/types'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300'

type GroupFilter = 'ALL' | number // таб = ЕДИНЫЙ КОД статуса (10–97)
type SortOrder = 'desc' | 'asc'

/** Размер файла в списках обмена: до 1 МБ — килобайты, крупнее — мегабайты */
const kb = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`)

/** Подписи исполнителя по заявке (Task 109): заказ-заявка перевозчику или поручение экспедитору */
const EXECUTOR_ROLE_LABEL: Record<ExecutorRole, string> = { CARRIER: 'Перевозчик', FORWARDER: 'Экспедитор' }

/** Адрес точки маршрута: из справочника либо «по данным заявки» с сырым значением */
const pointAddress = (raw: string): string => {
  const info = pointInfo(raw)
  return info.known ? info.address : `Адрес по данным заявки: ${raw}`
}

/**
 * Панель маршрута в карточке заявки (Task 110-c): полные названия и адреса точек
 * погрузки/выгрузки, расстояние по автомобильному маршруту (OSRM; пока не
 * посчитано — по прямой) и переход к автомобильному маршруту в Яндекс.Картах.
 * Точка, которой нет в справочнике, показывается «по данным заявки».
 */
function RoutePanel({ from, to, number }: { from: string; to: string; number: string }) {
  const { km: roadKm, road } = useRoadDistance(from, to)
  const km = roadKm ?? straightLineKm(from, to)
  const points = [
    { label: 'Погрузка', raw: from, info: pointInfo(from) },
    { label: 'Выгрузка', raw: to, info: pointInfo(to) },
  ]
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-slate-500">Маршрут</div>
        <div className="flex flex-wrap items-center gap-2">
          <WithTip tip={road ? 'Расстояние по автомобильным дорогам между точками погрузки и выгрузки (OSRM)' : 'Пока маршрут рассчитывается — расстояние по прямой; дорожное подставится автоматически'}>
            <span tabIndex={0} className="flex items-baseline gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
              <span className="text-[11px] text-slate-500">{road ? 'по маршруту' : 'по прямой'}</span>
              <span className="text-sm font-semibold text-slate-900">{km != null ? `${road ? '' : '≈ '}${formatKm(km)}` : '—'}</span>
            </span>
          </WithTip>
          <RouteButton from={from} to={to} number={number} />
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {points.map(({ label, raw, info }) => {
          const Icon = info.icon
          return (
            <div key={label} className="flex gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100" aria-hidden>
                <Icon className="h-3.5 w-3.5 text-slate-500" />
              </span>
              <div className="min-w-0">
                <div className="text-[11px] leading-tight text-slate-500">
                  {label}{info.known && ` · ${info.short}`}
                </div>
                <div className="text-sm font-semibold leading-snug text-slate-900">{info.known ? info.name : raw}</div>
                <div className={`mt-0.5 text-[13px] leading-snug ${info.known ? 'text-slate-600' : 'text-slate-500'}`}>
                  {pointAddress(raw)}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Ячейка «Параметров»: подпись сверху, значение полужирным, пояснение — по наведению */
function InfoCell({ label, value, sub, tip }: {
  label: string
  value: ReactNode
  sub?: ReactNode
  tip?: string
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
        {label}
        {tip && <InfoTip label={label}>{tip}</InfoTip>}
      </div>
      <div className="mt-0.5 text-sm font-semibold text-slate-900">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{sub}</div>}
    </div>
  )
}

/**
 * Ставки по заявке: активные — по возрастанию ставки, отозванные — внизу приглушённо
 * с пометкой «отозвана»; победитель — точкой и словом «Победитель».
 */
function BidsTable({ bids }: { bids: RequestDTO['bids'] }) {
  const sorted = [...bids].sort((a, b) =>
    (a.withdrawn ? 1 : 0) - (b.withdrawn ? 1 : 0) ||
    (a.withdrawn ? a.createdAt.localeCompare(b.createdAt) : a.amount - b.amount))
  return (
    <div className={`max-h-60 overflow-y-auto rounded-lg border border-slate-200 ${THIN_SCROLL}`}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Перевозчик</TableHead>
            <TableHead>Ставка</TableHead>
            <TableHead>Время</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((b) => (
            <TableRow key={b.id} className={b.withdrawn ? 'text-slate-400' : undefined}>
              <TableCell>
                <span className="flex flex-wrap items-center gap-2">
                  <span className={b.withdrawn ? undefined : 'font-medium text-slate-900'}>{b.carrierName}</span>
                  {b.withdrawn && <span className="text-xs">отозвана</span>}
                  {b.isWinner && !b.withdrawn && (
                    <StatusDot dot="bg-emerald-500" className="text-xs text-slate-500">Победитель</StatusDot>
                  )}
                </span>
              </TableCell>
              <TableCell className={b.withdrawn ? undefined : 'font-semibold text-slate-900'}>{rate(b.amount)}</TableCell>
              <TableCell className="whitespace-nowrap text-slate-500">{fmtDateTime(b.createdAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** Файлы обмена перевозчик ↔ логист по заявке (Task 109): вид, автор, дата, размер, «Скачать» */
function RequestFilesList({ files }: { files: RequestDTO['files'] }) {
  return (
    <ul className="space-y-1.5">
      {files.map((f) => {
        const FileIcon = f.isImage ? ImageIcon : FileText
        return (
          <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <FileIcon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-900">{f.fileName}</span>
              <span className="block text-[11px] text-slate-500">
                {REQUEST_FILE_META[f.kind].label} · {f.uploadedByName} · {fmtDateTime(f.createdAt)}
              </span>
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{kb(f.sizeBytes)}</span>
            <a
              href={secureFileUrl(f.url)}
              download={f.fileName}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline"
              aria-label={`Скачать ${f.fileName}`}
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              Скачать
            </a>
          </li>
        )
      })}
    </ul>
  )
}

export default function RequestsRegistryTab({ activeCarrierId: _activeCarrierId, onNavigate, liveTick, navFilters }: TabProps) {
  const { toast } = useToast()
  const can = useCan()
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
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
      // реестр — единственный раздел, который видит и удалённые заявки (Task 65)
      const d = await api.listRequests({ includeDeleted: true })
      setRequests(d.requests)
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
              <div className="mx-auto max-w-3xl space-y-4">
              {/* Маршрут (Task 110-c): полные адреса точек, расстояние, построение маршрута */}
              <RoutePanel from={detail.fromPoint} to={detail.toPoint} number={detail.number} />

              {/* Параметры заявки */}
              <section className="border-t border-slate-100 pt-3">
                <h4 className="text-xs font-medium text-slate-500">Параметры</h4>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  <InfoCell
                    label="Груз"
                    value={`${detail.cargo}, ${num(detail.tonnage)} т`}
                    sub={detail.cargoCategory ? `Категория: ${detail.cargoCategory}` : undefined}
                  />
                  <InfoCell label="Тип ТС" value={detail.truckType} />
                  <InfoCell label="Вид тендера" value={MODE_META[detail.mode].label} />
                  <InfoCell label="Погрузка" value={`${detail.loadDate} · ${detail.loadWindow}`} />
                  <InfoCell
                    label="Выгрузка"
                    value={detail.unloadDate && detail.unloadDate !== '—'
                      ? `${detail.unloadDate}${detail.unloadWindow ? ` · ${detail.unloadWindow}` : ''}`
                      : '—'}
                  />
                  <InfoCell label="Заказчик" value={detail.customer || '—'} />
                  <InfoCell
                    label="Грузополучатель"
                    value={detail.consigneeName || '—'}
                    sub={[
                      detail.consigneeInn && `ИНН ${detail.consigneeInn}`,
                      detail.consigneeContact,
                      detail.consigneePhone,
                    ].filter(Boolean).join(' · ') || undefined}
                  />
                  <InfoCell label="Приём ставок до" value={detail.deadline ? fmtDateTime(detail.deadline) : '—'} />
                  <InfoCell
                    label="Исполнитель по заявке"
                    value={detail.executorRole ? EXECUTOR_ROLE_LABEL[detail.executorRole] : 'По роли компании'}
                    tip={detail.executorRole === null
                      ? 'Перевозчик не выбирал исполнителя по этой заявке — работа ведётся по роли компании'
                      : undefined}
                  />
                  <InfoCell
                    label="Транспорт по заявке"
                    value={TRANSPORT_OWNERSHIP_META[detail.transportOwnership].label}
                  />
                  <InfoCell label="Перевозчик" value={detail.winnerName ?? '—'} />
                  <InfoCell label="Стартовая ставка" value={detail.startRate > 0 ? rate(detail.startRate) : 'не задана'} />
                  <InfoCell label="Лучшая ставка" value={detail.bestRate != null ? rate(detail.bestRate) : '—'} />
                </div>
              </section>

              {/* Ставки по заявке (логисту — все, перевозчику — только свои) */}
              <section className="border-t border-slate-100 pt-3">
                <h4 className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Gavel className="h-3.5 w-3.5" aria-hidden />
                  Ставки ({detail.bids.length})
                </h4>
                {detail.bids.length === 0
                  ? <p className="mt-2 text-sm text-slate-400">Ставок не было</p>
                  : <div className="mt-2"><BidsTable bids={detail.bids} /></div>}
              </section>

              {/* Обмен документами по заявке (Task 109) */}
              <section className="border-t border-slate-100 pt-3">
                <h4 className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <Files className="h-3.5 w-3.5" aria-hidden />
                  Обмен документами по заявке
                </h4>
                {detail.files.length === 0
                  ? <p className="mt-2 text-sm text-slate-400">Обмена документами не было</p>
                  : <div className="mt-2"><RequestFilesList files={detail.files} /></div>}
              </section>

              {detail.comment && (
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="text-[11px] text-muted-foreground">Комментарий для исполнителя</div>
                  <p className="mt-1 whitespace-pre-line text-sm text-slate-800">{detail.comment}</p>
                </div>
              )}
              {detail.verifyComment && (
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="text-[11px] text-muted-foreground">Комментарий сверки</div>
                  <p className="mt-1 whitespace-pre-line text-sm text-slate-800">{detail.verifyComment}</p>
                </div>
              )}
              {detail.status === 'QUARANTINE' && (
                <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-orange-700">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                    Карантин: работа приостановлена
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-orange-900">{detail.quarantineReason ?? 'Причина не указана'}</p>
                  <div className="mt-1 text-[11px] text-orange-700/80">
                    {detail.quarantinedBy ? `${detail.quarantinedBy} · ` : ''}
                    {detail.quarantinedAt ? fmtDateTime(detail.quarantinedAt) : ''}
                  </div>
                </div>
              )}

              {/* вложения (Task 64) */}
              {detail.documents.length > 0 && (
                <section className="border-t border-slate-100 pt-3">
                  <h4 className="text-xs font-medium text-slate-500">Вложения ({detail.documents.length})</h4>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {detail.documents.map((d) => (
                      <a
                        key={d.id}
                        href={d.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-200 hover:text-blue-700"
                      >
                        {d.fileName}
                      </a>
                    ))}
                  </div>
                </section>
              )}
              </div>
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
