'use client'

/**
 * «Статусы заказов» — единая лента ВСЕХ заказов платформы ПО ДАТАМ (Task).
 *
 * Было: три колонки-карточки (очередь / собственный / привлечённый), внутри —
 * прямой трек из восьми общих этапов. Стало:
 *
 * 1) ЛЕНТА ПО ДАТАМ: все заказы — очереди «АЭМЗ потока», собственного парка и
 *    площадки заявок — одной хронологией по дате погрузки; даты — тонкими
 *    разделительными строками, как в «Планировании» («Сегодня · пт 05.12»);
 *    просроченные дни помечаются красным.
 *
 * 2) РОМБОВАЯ СХЕМА у каждой карточки: от «Заявки» линии РАСХОДЯТСЯ двумя
 *    диагоналями (верхняя стрелка ↑ — собственный транспорт: Новый заказ →
 *    Состав назначен → Водитель подтвердил → В рейсе; нижняя ↓ — привлечённый:
 *    Торги → Перевозчик выбран → Документы → Подтверждено → Рейс) и сходятся
 *    ромбом в общий финал — Выполнено → Архив. Светится грань, в которую ушла
 *    заявка; в очереди обе диагонали пульсируют фиолетовым.
 *
 * 3) ФИЛЬТРЫ ПО СТАТУСАМ (чипы со счётчиками) и БЫСТРЫЙ ПОИСК — по номеру
 *    заявки, клиенту, грузу, городам и комментариям.
 *
 * Данные: /api/intake (очередь потока), /api/requests (площадка),
 * /api/state (контур собственного парка). Раздел только читает: рабочие
 * действия остаются в профильных разделах.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Archive, Inbox, Megaphone, RefreshCw, Search, Truck, X } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { UnifiedTrack } from '@/components/platform/unified-track'
import {
  unifiedPositionOfIntake,
  unifiedPositionOfOwnOrder,
  unifiedPositionOfRequest,
  type UnifiedPosition,
} from '@/lib/unified-status'
import { api } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { orderDisplayStatus, tripLinksByOrder, type OrderTrip } from '@/lib/kontur/order-display'
import type { IntakeDTO, RequestDTO } from '@/lib/types'
import type { StateResponse } from '@/lib/kontur/client-types'
import { useCan } from '@/components/platform/perms'

// ——— строка ленты: один заказ любого контура ———
interface Row {
  key: string
  contour: 'queue' | 'own' | 'attracted'
  /** позиция на схеме-развилке */
  position: UnifiedPosition
  /** ключ фильтра статуса */
  filter: FilterKey
  /** дата погрузки (или создания, если погрузка не указана) */
  dateMs: number
  /** окно погрузки, если известно */
  window: string
  number: string
  head: string
  route: string
  extra: string
  haystack: string
}

type FilterKey =
  | 'queue' | 'draft' | 'market' | 'selected' | 'docs' | 'quarantine'
  | 'own_new' | 'own_crew' | 'in_trip' | 'done'

const FILTER_META: Record<FilterKey, { label: string; dot: string }> = {
  queue: { label: 'Очередь', dot: 'bg-violet-500' },
  draft: { label: 'Черновик', dot: 'bg-slate-400' },
  market: { label: 'Торги', dot: 'bg-sky-500' },
  selected: { label: 'Выбран', dot: 'bg-violet-500' },
  docs: { label: 'Документы', dot: 'bg-amber-500' },
  quarantine: { label: 'Карантин', dot: 'bg-orange-500' },
  own_new: { label: 'Новый заказ', dot: 'bg-sky-500' },
  own_crew: { label: 'Состав', dot: 'bg-blue-600' },
  in_trip: { label: 'В рейсе', dot: 'bg-emerald-500' },
  done: { label: 'Выполнено', dot: 'bg-teal-600' },
}

const CONTOUR_META: Record<Row['contour'], { label: string; cls: string; title: string }> = {
  queue: { label: 'поток', cls: 'border-violet-200 bg-violet-50 text-violet-700', title: 'Очередь «АЭМЗ потока» — ждёт распределения в контур' },
  own: { label: 'собственный', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700', title: 'Собственный транспорт — парк АЭМЗ' },
  attracted: { label: 'привлечённый', cls: 'border-sky-200 bg-sky-50 text-sky-700', title: 'Привлечённый транспорт — площадка заявок' },
}

/** дата из «dd.mm.yyyy» или ISO; null — не разобрана */
function dateMsOf(raw: string | null | undefined): number | null {
  if (!raw) return null
  const s = raw.trim()
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime()
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** календарный день (локальная полночь) */
const dayKeyOf = (ms: number): number => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** подпись дня ленты: «Сегодня · пт 05.12» (как шапка дней в «Планировании») */
function dayLabel(dayKey: number, todayKey: number): { text: string; tone: 'overdue' | 'today' | 'future' } {
  const d = new Date(dayKey)
  const dm = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  const wd = d.toLocaleDateString('ru-RU', { weekday: 'short' })
  if (dayKey < todayKey) return { text: `Просрочено · ${wd} ${dm}`, tone: 'overdue' }
  if (dayKey === todayKey) return { text: `Сегодня · ${wd} ${dm}`, tone: 'today' }
  if (dayKey === todayKey + 86_400_000) return { text: `Завтра · ${wd} ${dm}`, tone: 'future' }
  return { text: `${wd} ${dm}`, tone: 'future' }
}

const fmtWhen = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

const norm = (s: string | null | undefined): string => (s ?? '').toString().toLowerCase().trim()

export default function OrderStatusesTab({ onNavigate, liveTick }: TabProps) {
  const can = useCan()
  const hasOwn = (['section:ownRequests', 'section:ownPlanning', 'section:ownRegistry'] as const)
    .some((k) => can(k))

  const [intake, setIntake] = useState<IntakeDTO[] | null>(null)
  const [requests, setRequests] = useState<RequestDTO[] | null>(null)
  const [ownState, setOwnState] = useState<StateResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** активные фильтры статусов (пусто — показываем всё) */
  const [active, setActive] = useState<Set<FilterKey>>(() => new Set())
  /** быстрый поиск: номер, клиент, груз, города, комментарий */
  const [q, setQ] = useState('')
  const [todayKey] = useState(() => dayKeyOf(Date.now()))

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

  // ——— строки ленты: все контуры одним списком ———
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []

    // очередь «АЭМЗ потока»
    for (const r of intake ?? []) {
      if (r.status !== 'pending') continue
      const dateMs = dateMsOf(r.loadDate) ?? new Date(r.createdAt).getTime()
      out.push({
        key: `i-${r.id}`,
        contour: 'queue',
        position: unifiedPositionOfIntake(r.status),
        filter: 'queue',
        dateMs,
        window: norm(r.loadWindow),
        number: r.number,
        head: r.customer,
        route: `${r.fromPoint} → ${r.toPoint}`,
        extra: [r.cargo, r.tonnage ? `${r.tonnage} т` : null].filter(Boolean).join(' · '),
        haystack: norm([r.number, r.customer, r.cargo, r.fromPoint, r.toPoint, r.comment, r.source, r.truckType].join(' ')),
      })
    }

    // привлечённый контур — площадка заявок
    for (const r of requests ?? []) {
      if (r.status === 'DELETED') continue
      const pos = unifiedPositionOfRequest(r.status)
      const filter: FilterKey =
        r.status === 'DRAFT' ? 'draft'
        : r.status === 'PUBLISHED' ? 'market'
        : r.status === 'AWARDED' ? 'selected'
        : r.status === 'QUARANTINE' ? 'quarantine'
        : r.status === 'DOCS_REVIEW' || r.status === 'AT_LOGIST' ? 'docs'
        : r.status === 'CONFIRMED' ? 'in_trip'
        : r.status === 'CLOSED' ? 'done'
        : 'market'
      const dateMs = dateMsOf(r.loadDate) ?? new Date(r.createdAt).getTime()
      out.push({
        key: `r-${r.id}`,
        contour: 'attracted',
        position: pos,
        filter,
        dateMs,
        window: norm(r.loadWindow),
        number: r.number,
        head: r.cargo,
        route: `${r.fromPoint} → ${r.toPoint}`,
        extra: [r.tonnage ? `${r.tonnage} т` : null, r.bidsCount ? `ставок: ${r.bidsCount}` : null].filter(Boolean).join(' · '),
        haystack: norm([r.number, r.cargo, r.fromPoint, r.toPoint, r.comment, r.createdBy, r.winnerName, r.mode].join(' ')),
      })
    }

    // собственный контур — парк АЭМЗ
    if (ownState && hasOwn) {
      const links = tripLinksByOrder(ownState.trips)
      for (const o of ownState.orders) {
        const link: OrderTrip | undefined = links.get(o.id)
        const display = orderDisplayStatus(o, link)
        const pos = unifiedPositionOfOwnOrder(display, link?.trip.ackStatus)
        const filter: FilterKey = display === 'new' ? 'own_new' : display === 'planned' ? 'own_crew' : display === 'in_trip' ? 'in_trip' : 'done'
        const dateMs = dateMsOf(o.loadDatePlan) ?? dateMsOf(o.createdAt) ?? Date.now()
        out.push({
          key: `o-${o.id}`,
          contour: 'own',
          position: pos,
          filter,
          dateMs,
          window: '',
          number: o.number,
          head: o.customer,
          route: `${o.loadPoint} → ${o.unloadPoint}`,
          extra: norm(o.product),
          haystack: norm([o.number, o.customer, o.product, o.loadPoint, o.unloadPoint, o.source, o.extra].join(' ')),
        })
      }
    }

    return out.sort((a, b) => a.dateMs - b.dateMs)
  }, [intake, requests, ownState, hasOwn])

  // ——— счётчики фильтров: показываем только существующие статусы ———
  const counts = useMemo(() => {
    const m = new Map<FilterKey, number>()
    for (const r of rows) m.set(r.filter, (m.get(r.filter) ?? 0) + 1)
    return m
  }, [rows])

  // ——— применённые фильтры + поиск ———
  const shown = useMemo(() => {
    const query = norm(q)
    return rows.filter((r) => {
      if (active.size > 0 && !active.has(r.filter)) return false
      if (query && !r.haystack.includes(query)) return false
      return true
    })
  }, [rows, active, q])

  // ——— группировка по датам (тонкая разделительная строка с датой) ———
  const groups = useMemo(() => {
    const gs: { key: string; dayKey: number; tone: 'overdue' | 'today' | 'future'; text: string; rows: Row[] }[] = []
    for (const r of shown) {
      const dk = dayKeyOf(r.dateMs)
      const last = gs[gs.length - 1]
      if (last && last.dayKey === dk) {
        last.rows.push(r)
      } else {
        const { text, tone } = dayLabel(dk, todayKey)
        gs.push({ key: `d-${dk}`, dayKey: dk, tone, text, rows: [r] })
      }
    }
    return gs
  }, [shown, todayKey])

  const total = rows.length
  const byContour = useMemo(() => ({
    queue: rows.filter((r) => r.contour === 'queue').length,
    own: rows.filter((r) => r.contour === 'own').length,
    attracted: rows.filter((r) => r.contour === 'attracted').length,
  }), [rows])

  const toggleFilter = (k: FilterKey) => {
    setActive((prev) => {
      const next = new Set(prev)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      return next
    })
  }
  const resetAll = () => {
    setActive(new Set())
    setQ('')
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Статусы заказов"
        desc={
          <>
            Единая лента всех заказов по датам погрузки: очередь «АЭМЗ потока», собственный парк и площадка заявок.
            Схема у каждой карточки — ромб: от «Заявки» линии расходятся на два маршрута, верхняя грань (стрелка
            вверх) — собственный транспорт, нижняя (стрелка вниз) — привлечённый, и сходятся в общий финал
            «Выполнено → Архив».
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="border-violet-200 bg-violet-50 font-normal text-violet-700" title="Перейти в раздел очереди">
            <Inbox className="mr-1 h-3 w-3" aria-hidden /> очередь: {byContour.queue}
          </Badge>
          <Badge variant="outline" className="border-emerald-200 bg-emerald-50 font-normal text-emerald-700" title="Перейти в «Заказы» собственного парка">
            <Truck className="mr-1 h-3 w-3" aria-hidden /> свой: {byContour.own}
          </Badge>
          <Badge variant="outline" className="border-sky-200 bg-sky-50 font-normal text-sky-700" title="Перейти в реестр заявок">
            <Megaphone className="mr-1 h-3 w-3" aria-hidden /> площадка: {byContour.attracted}
          </Badge>
          <Badge variant="outline" className="border-slate-300 font-normal text-slate-600">
            всего: {total}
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
          {/* ——— быстрый поиск + фильтры по статусам ——— */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="space-y-2.5 p-3.5">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Быстрый поиск: № заявки, клиент, груз, город, комментарий…"
                    className="h-9 pr-8 pl-8 text-sm"
                    aria-label="Быстрый поиск по заявкам"
                  />
                  {q && (
                    <button
                      type="button"
                      onClick={() => setQ('')}
                      className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      aria-label="Очистить поиск"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </div>
                {(active.size > 0 || q) && (
                  <Button size="sm" variant="ghost" className="h-9 text-xs text-slate-500" onClick={resetAll}>
                    Сбросить всё
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(FILTER_META) as FilterKey[])
                  .filter((k) => (counts.get(k) ?? 0) > 0)
                  .map((k) => {
                    const on = active.has(k)
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => toggleFilter(k)}
                        aria-pressed={on}
                        title={`Фильтр по статусу «${FILTER_META[k].label}» — ${counts.get(k)}`}
                        className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                          on
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full ${FILTER_META[k].dot} ${on ? 'ring-2 ring-white/30' : ''}`} aria-hidden />
                        {FILTER_META[k].label}
                        <span className={`text-[10px] ${on ? 'text-white/70' : 'text-slate-400'}`}>{counts.get(k)}</span>
                      </button>
                    )
                  })}
                {active.size === 0 && !q && (
                  <span className="text-[11px] text-slate-400">все заказы · включите нужные статусы или введите поиск</span>
                )}
              </div>
            </CardContent>
          </Card>

          {/* ——— лента по датам: тонкая разделительная строка с датой ——— */}
          {groups.length === 0 ? (
            total === 0 ? (
              <EmptyState title="Заказов нет" hint="Создайте заявку в «АЭМЗ потоке» или загрузите заказы в «Заказах»" />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white/60 px-6 py-10 text-center">
                <p className="font-medium text-slate-700">Под фильтры ничего не подошло</p>
                <p className="text-xs text-slate-400">в ленте {total} заказ(ов) — сбросьте фильтры или измените поиск</p>
                <Button size="sm" variant="outline" onClick={resetAll}>Сбросить фильтры</Button>
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              {groups.map((g) => (
                <div key={g.key} className="space-y-1.5">
                  {/* тонкая разделительная строка с датой (как в «Планировании») */}
                  <div className="flex items-center gap-2.5 pt-1">
                    <span
                      className={`text-[11px] font-bold tracking-wide uppercase ${
                        g.tone === 'overdue' ? 'text-red-600' : g.tone === 'today' ? 'text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      {g.text}
                    </span>
                    <span className="h-px flex-1 bg-slate-200" aria-hidden />
                    <span className="text-[10px] text-slate-400">{g.rows.length}</span>
                  </div>
                  {g.rows.map((r) => (
                    <div key={r.key} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span className="font-mono text-xs font-semibold text-slate-900">№{r.number}</span>
                        <span
                          className={`inline-flex h-4 items-center rounded-full border px-1.5 text-[10px] font-medium ${CONTOUR_META[r.contour].cls}`}
                          title={CONTOUR_META[r.contour].title}
                        >
                          {CONTOUR_META[r.contour].label}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-700" title={r.head}>{r.head}</span>
                        <span className="min-w-0 max-w-[40%] truncate text-xs text-slate-500" title={r.route}>{r.route}</span>
                        {r.window && <span className="text-xs text-slate-400">{r.window}</span>}
                        {r.extra && <span className="truncate text-xs text-slate-400" title={r.extra}>{r.extra}</span>}
                      </div>
                      <UnifiedTrack position={r.position} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* как читать ромбовую схему */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-500">
            <span className="font-medium text-slate-600">Как читать ромб:</span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" aria-hidden />пройденный узел
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-violet-500" aria-hidden />текущий узел
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-200" aria-hidden />впереди
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <span className="font-bold">↑</span>верхняя грань ромба — собственный транспорт
            </span>
            <span className="inline-flex items-center gap-1 text-sky-700">
              <span className="font-bold">↓</span>нижняя грань ромба — привлечённый
            </span>
            <span className="inline-flex items-center gap-1">
              <Archive className="h-3 w-3 text-slate-400" aria-hidden />сходятся ромбом в «Выполнено → Архив»
            </span>
          </div>
        </>
      )}
    </div>
  )
}
