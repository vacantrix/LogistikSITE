'use client'

/**
 * «Заказы» — единый раздел работы логиста с заказами (v1.13, единая система
 * статусов): клик по строке реестра открывает модальную карточку (маршрут +
 * карта, плитки полей документа, строки рейса, блок рейса и действия по статусу).
 * Статусы — ЕДИНЫЙ СПРАВОЧНИК 10–97 (unified-codes.ts): табы-шапка и чипы строк
 * суть просто фильтры главных статусов — те же названия и цвета, что в ленте
 * «Статусы заказов» и позвоночнике; 81/82 — фазы обратного маршрута.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { authFetch } from '@/lib/kontur/session-token'
import { useCan } from '@/components/platform/perms'
import {
  CalendarDays, Check, ClipboardList, Eye, Map as MapIcon, MapPin, PenLine, Pin, Route,
  Search, Smartphone, Sparkles, TriangleAlert, Truck, UserX, Warehouse,
} from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/kontur/ui/select'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useToast } from '@/hooks/use-toast'
import {
  MONITOR_STATUSES, STATUS_LABELS,
} from '@/lib/kontur/constants'
import type { MatchCandidate, MatchResponse, Order, StateResponse } from '@/lib/kontur/client-types'
import { orderDisplayStatus, tripLinksByOrder, ORDER_RANK, type OrderTrip } from '@/lib/kontur/order-display'
import {
  UNIFIED_STATUSES, unifiedCodeOfOwnOrder, unifiedBackhaulPhase,
} from '@/lib/unified-codes'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { InfoTip, Pill, StatusChip, TripStatusIcon, AckStatusIcon } from './bits'
import { TripView } from './TripView'
import { OrdersMapMode, C_ATI, C_TAKEN } from './OrdersMapMode'
import { PIPELINE_META, dealPipelineStep, type AtiPipelineStep } from '@/lib/kontur/atisu/pipeline'
import { atiEntityCode } from '@/lib/kontur/atisu/ati-link'
import { EditOrderDialog } from './EditOrderDialog'
import { CallButton } from './CallButton'
import { PlanQueueBlock, TripsFeedBlock } from './ListRegistry'
import { DriverPhoto } from '@/components/platform/driver-photo'
import { SpreadBody, SpreadMain, SpreadSection, DriverPanel } from './card-spread'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { resolveGeoPoint } from '@/lib/geo-point'
import { BASE_CITY } from '@/lib/zone-map-data'
import type { AtiBoardLoadDto } from '@/lib/kontur/client-types'
import { isHumanSource } from './AtiSuPanel'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

// Система статусов заказа — ЕДИНАЯ (unified-codes.ts, коды 10–97): табы шапки,
// чипы строк и карточка говорят словами и красками главного справочника.
// Фильтр-таб — просто фильтр главного статуса (код), порядок табов — по коду.
type StatusFilter = 'all' | number

/** Единый код заказа собственного парка: фазы диспетчерской + фаза
 *  обратного маршрута по плечам рейса (81/82) */
function unifiedCodeOfOrder(o: Order, link?: OrderTrip): number {
  const backhaul = link
    ? unifiedBackhaulPhase(
        link.trip.status, link.leg.status, link.trip.waitingReturn,
        (link.trip.legs ?? []).filter((l) => l.type === 'return').map((l) => l.status),
      )
    : null
  return unifiedCodeOfOwnOrder(
    o.status, link?.trip?.status, link?.trip?.ackStatus, link?.leg?.status,
    link?.trip?.status === 'completed', backhaul,
  )
}

const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const fmtCreated = (iso?: string | null): string =>
  iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const fmtT = (v?: number): string =>
  v ? v.toLocaleString('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : ''

/** Строки продукции из extra загруженного документа; purpose=internal —
 *  хозяйственная перевозка (создана мастером «Добавить заявку»: груз для предприятия, без выручки) */
interface ExtraLines {
  lines?: { product?: string; qty?: number; point?: string; spec?: string; customer?: string }[]
  loadWindow?: string
  customers?: string[]
  purpose?: 'commercial' | 'internal'
}

function parseExtra(raw?: string | null): ExtraLines | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

// Регион в начале адреса («Краснодарский край, Динской р-н, Динск») — не город
const REGION_RE = /(край|область|республика|автономн|а\.о\.)/i

/** Точка маршрута для карточки: главный населённый пункт + остальной адрес */
function splitPoint(p: string): { main: string; rest?: string } {
  const parts = p.split(',').map((s) => s.trim()).filter(Boolean)
  if (parts.length <= 1) return { main: p }
  if (REGION_RE.test(parts[0])) return { main: parts[parts.length - 1], rest: parts.slice(0, -1).join(', ') }
  return { main: parts[0], rest: parts.slice(1).join(', ') }
}

/** «Построить маршрут» — Яндекс.Карты по адресам погрузки/выгрузки */
function routeUrl(from?: string | null, to?: string | null): string {
  const clean = (s?: string | null) => (s ?? '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()
  const a = clean(from)
  const b = clean(to)
  if (!a || !b) return ''
  return `https://yandex.ru/maps/?rtext=${encodeURIComponent(a)}~${encodeURIComponent(b)}&rtt=auto`
}

/** Источник заказа для плашки: заказы из потока и ATI.SU подписываются честно
 *  (раньше всё не-ручное называлось «загружен файлом») */
function orderSourceLabel(source: string): string {
  switch (source) {
    case 'manual': return 'ручной ввод'
    case 'csv': return 'загружен файлом'
    case 'intake': return 'АЭМЗ поток'
    case 'api': return 'ATI.SU (API)'
    default: return source
  }
}

/** Плитка-поле карточки заявки (стиль LogistikSITE: подпись сверху, значение снизу) */
function FieldCard({ label, children }: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 min-w-0 text-sm font-semibold leading-snug text-slate-900">{children}</div>
    </div>
  )
}

// ——— Умный подбор: карточка кандидата (рейс или свободный состав) ———

// Грейд кандидата — в языке статусов платформы (LogistikSITE): цвет несёт точка
const GRADE_META: Record<string, { dot: string; label: string }> = {
  ideal: { dot: 'bg-emerald-500', label: 'идеально' },
  good: { dot: 'bg-sky-500', label: 'хорошо' },
  risky: { dot: 'bg-amber-500', label: 'с риском' },
}

/** Чип причины «почему подходит / на что обратить внимание» */
function MatchReasonChip({ kind, text }: { kind: string; text: string }) {
  const plus = kind === 'plus'
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
      {plus ? <Check className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden /> : <TriangleAlert className="h-3 w-3 shrink-0 text-amber-600" aria-hidden />}
      {text}
    </span>
  )
}

/** Карточка кандидата: скор + состав + когда/где освобождается + почему + действия */
function MatchCandidateCard({ cand, orderId, actionLabel, onAction, onPin, disabled = false, busy, pinBusy }: {
  cand: MatchCandidate
  orderId: string
  actionLabel: string
  onAction: (c: MatchCandidate) => void
  onPin?: (c: MatchCandidate) => void
  disabled?: boolean
  busy: boolean
  pinBusy?: boolean
}) {
  const gm = GRADE_META[cand.grade] ?? GRADE_META.good
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <DriverPhoto driverId={cand.driver.id} fullName={cand.driver.fullName} size="sm" />
          <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Pill className="bg-slate-100 text-slate-700">
              <span className={`h-2 w-2 rounded-full ${gm.dot}`} aria-hidden />
              <b>{cand.score}</b>&nbsp;· {gm.label}
            </Pill>
            {/* ЗАНЯТОСТЬ — ярко: в рейсе (янтарь) или свободен (зелёный): назначая состав
                на точку, сразу видно, кто уже в работе, а кто поедет сейчас */}
            {cand.kind === 'trip' ? (
              <Pill className="bg-amber-100 text-amber-800" title="Состав в рейсе — заказ добавится плечом к этому рейсу">
                <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />в рейсе
              </Pill>
            ) : (
              <Pill className="bg-emerald-100 text-emerald-800" title="Состав свободен — на его базе создастся новый рейс на точку заказа">
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />свободен
              </Pill>
            )}
            <span className="text-sm font-semibold text-slate-900">{cand.driver.fullName}</span>
            {cand.pinned ? (
              <Pill className="bg-slate-100 text-slate-700" title="Состав закреплён за водителем — сохранено в БД">
                <Pin className="h-3 w-3" />закреплён
              </Pill>
            ) : null}
            <CallButton phone={cand.driver.phone} name={cand.driver.fullName} driverId={cand.driver.id} orderId={orderId} />
          </div>
          <div className="mt-1 font-mono text-xs text-slate-600">
            {cand.vehicle.brand} ({cand.vehicle.plate}){cand.trailer ? ` · прицеп ${cand.trailer.plate} (${cand.trailer.type})` : ''}
          </div>
          {cand.usual && (
            <div className="mt-1 text-[11px] text-slate-500">
              Обычно работает на {cand.usual.vehicleBrand} ({cand.usual.vehiclePlate})
              {cand.usual.trailerPlate ? ` · прицеп ${cand.usual.trailerPlate}` : ''}
            </div>
          )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onPin && (
            <Button
              size="sm"
              variant="outline"
              disabled={pinBusy}
              title={cand.pinned
                ? 'Состав закреплён за водителем — нажмите, чтобы открепить'
                : 'Закрепить за водителем этот тягач и прицеп — подбор и планирование будут предлагать их в первую очередь'}
              className={cand.pinned ? 'h-8 bg-slate-100' : 'h-8'}
              onClick={() => onPin(cand)}
            >
              {pinBusy ? '…' : <Pin className={cand.pinned ? 'h-3.5 w-3.5 fill-slate-700 text-slate-900' : 'h-3.5 w-3.5'} aria-hidden />}
              {cand.pinned ? 'Закреплено' : 'Закрепить'}
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => onAction(cand)} className="shrink-0">
            {actionLabel}
          </Button>
        </div>
      </div>
      <div className="mt-1.5 space-y-0.5 text-xs text-slate-600">
        {cand.nowRoute && (
          <div className="truncate" title={cand.nowRoute}>
            Сейчас: {cand.nowRoute}
            {cand.nowStatus ? ` · ${MONITOR_STATUSES[cand.nowStatus] ?? cand.nowStatus}` : ''}
          </div>
        )}
        {cand.freesAt && (
          <div>Освобождается: {fmtCreated(cand.freesAt)}{cand.freesAtPoint ? ` · ${cand.freesAtPoint}` : ''}</div>
        )}
        {!cand.freesAt && cand.kind === 'composition' && <div>Свободен сейчас — состав на базе</div>}
        {cand.deadheadKm != null && <div>{cand.deadheadKm} км порожнего пробега до пункта погрузки</div>}
      </div>
      {cand.reasons.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {cand.reasons.map((r, i) => (
            <MatchReasonChip key={i} kind={r.kind} text={r.text} />
          ))}
        </div>
      )}
    </div>
  )
}


// Контакт тетради с карты и зеркала убран: категория «Контакты» — отдельный
// раздел рядом с «Биржей» (подвкладка), а не слой карты

/** «21.11» из ISO-даты; null, если даты нет */
const suDay = (iso: string | null | undefined): string | null => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}

/** ——— ЗЕРКАЛО КАРТЫ В СПИСОЧНОЙ ФОРМЕ (директива «раздел список пусть
 *  отражает в списочной форме раздел карты»): заявки биржи ATI.SU + грузы
 *  площадок + контакты тетради — ТЕ ЖЕ сущности, что точками на карте
 *  раздела. Цвет строки — цвет точки на карте (фиолетовая категория / ВЗЯТАЯ
 *  — изумрудная подсветка / контакт — циановая); СТРОКА КЛИКАБЕЛЬНА — клик по
 *  строке открывает сущность на карте раздела (карточка + закладка-дуга +
 *  наведение вида), кнопка «на карте» — то же; СИНХРОНИЗАЦИЯ (директива
 *  «синхронизируй их»): сущность, выбранная на карте, подсвечивается здесь
 *  кольцом — список всегда знает, что выбрано на карте ——— */
function SuListMirror({ deals, boardLoads, legByDealId, onOpenOnMap, sel }: {
  deals: StateResponse['deals']
  boardLoads: AtiBoardLoadDto[]
  /** связь «заявка → плечо рейса»: линейная стадия «назначен состав» */
  legByDealId: Map<string, { status: string }>
  onOpenOnMap: (e: { kind: 'deal' | 'board' | 'contact'; id: string }) => void
  /** ВЫБРАННОЕ НА КАРТЕ (директива «синхронизируй карту и список»): кольцо
   *  вокруг строки + прокрутка к ней при смене выбора */
  sel?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
}) {
  const [q, setQ] = useState('')
  // ——— строки зеркала: подсветка синхронизации + прокрутка к выбранной
  //  на карте сущности (кольцо гаснет само, выбор помнится в workspace) ———
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const selKey = sel ? `${sel.kind}:${sel.id}` : ''
  useEffect(() => {
    if (!selKey) return
    const el = rowRefs.current.get(selKey)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [selKey, sel?.ts])
  const rowCls = (kind: 'deal' | 'board' | 'contact', id: string): string =>
    `${selKey === `${kind}:${id}` ? 'ring-2 ring-violet-300 bg-violet-50/60' : ''}`
  const ql = q.trim().toLowerCase()
  const inq = (...hay: (string | number | null | undefined)[]): boolean => {
    if (!ql) return true
    return hay.filter((x) => x != null && String(x).length > 0).some((x) => String(x).toLowerCase().includes(ql))
  }

  // заявки биржи (как на карте — активные); ВЗЯТЫЕ с площадки — изумрудные
  const suDeals = deals
    .filter((d) => d.status !== 'cancelled')
    .filter((d) => inq(d.atiId != null ? `ATI ${d.atiId}` : d.loadId.slice(0, 8), d.from, d.to, d.cargo, d.carrierFirm, d.ownerName))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 60)
  // грузы площадок (все живые — ВКЛЮЧАЯ ВЗЯТЫЕ: не пропадают, как на карте)
  const claimedByLoad = new Map<string, string>()
  for (const d of deals) {
    if (d.status === 'active' && d.loadId) claimedByLoad.set(d.loadId, d.ownerName ?? 'логистом')
  }
  const suLoads = boardLoads
    .filter((l) => inq(l.atiId != null ? `ATI ${l.atiId}` : l.cargoNumber, l.from, l.to, l.cargo, l.boardName))
    .slice(0, 60)
  const takenDeals = suDeals.filter((d) => d.source === 'board').length

  return (
    <Card className="rounded-xl border-slate-200 shadow-sm">
      <CardContent className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-semibold text-sm text-slate-800">Карта — в списочной форме</div>
          <label className="relative ml-auto min-w-52">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Поиск: код, город, фирма, ФИО…"
              className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 text-xs outline-none transition-colors placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>
        </div>
        <p className="mt-1 text-[11px] text-slate-500" title="Директива: «раздел список пусть отражает в списочной форме раздел карты» — те же сущности, что точками на карте; кнопка строки показывает сущность на карте">
          Те же сущности, что точками на карте раздела: заявки биржи и грузы площадок (взятые — НЕ пропадают, изумрудные). Кнопка «на карте» открывает карточку сущности, дугу-закладку и наводит вид карты на её город.
        </p>

        {/* ——— заявки биржи ATI.SU ——— */}
        <div className="mt-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
            Заявки биржи ATI.su
            <span className="font-mono text-slate-400">{suDeals.length}</span>
            {takenDeals > 0 && (
              <span className="ml-1 rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold normal-case text-emerald-700" title="Заявки, взятые с закрытых площадок: на карте подсвечены изумрудным и не пропадают">
                взяты с площадки: {takenDeals}
              </span>
            )}
          </div>
          <div className="mt-1.5 grid gap-1.5">
            {suDeals.map((d) => {
              const taken = d.source === 'board' && d.status === 'active'
              const code = atiEntityCode(d)
              // линейная стадия работы по заявке — как в «Бирже» (взята →
              // не дозвонились → … → назначен состав): бейдж в строке зеркала
              const leg = legByDealId.get(d.id)
              const step: AtiPipelineStep = dealPipelineStep(d, { planned: !!leg, legCompleted: leg?.status === 'completed' })
              const pMeta = PIPELINE_META[step]
              return (
                <div
                  key={d.id}
                  ref={(el) => { if (el) rowRefs.current.set(`deal:${d.id}`, el); else rowRefs.current.delete(`deal:${d.id}`) }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Показать заявку ${code} на карте раздела`}
                  className={`flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-white px-2.5 py-1.5 text-xs transition-colors hover:border-violet-200 hover:bg-violet-50/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300 cursor-pointer ${rowCls('deal', d.id)}`}
                  onClick={() => onOpenOnMap({ kind: 'deal', id: d.id })}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenOnMap({ kind: 'deal', id: d.id }) } }}
                  title="Клик по строке — показать заявку на карте раздела: карточка, дуга-закладка и наведение вида на город погрузки (зеркало списка ↔ карта)"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: taken ? C_TAKEN : C_ATI }} aria-hidden title={taken ? 'ВЗЯТА с площадки — на карте подсвечена изумрудным, не пропадает' : 'Заявка биржи — фиолетовая точка на карте'} />
                  <span className="w-[92px] shrink-0 font-mono font-semibold text-slate-800">{code}</span>
                  {taken && (
                    <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Заявка создана взятием груза с закрытой площадки — ведёт логист">взята{d.ownerName ? ` · ${d.ownerName}` : ''}</span>
                  )}
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ${d.status === 'cancelled' ? 'bg-slate-100 text-slate-500' : 'bg-slate-100 text-slate-600'}`}
                    title={`Линейная стадия заявки (как в «Бирже»): ${pMeta.label} — ${pMeta.hint}`}
                  >
                    {pMeta.label}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-slate-700" title={`${d.from} → ${d.to}${d.km ? ` · ${Math.round(d.km)} км` : ''}`}>
                    {d.from} → {d.to}
                  </span>
                  <span className="shrink-0 text-slate-500" title="Окно погрузки">{suDay(d.loadDateFrom) ?? '—'}</span>
                  <span className="w-[86px] shrink-0 text-right tabular-nums text-slate-800" title="Ставка">{d.rate != null ? `${d.rate.toLocaleString('ru-RU')} ₽` : '—'}</span>
                  <span className="hidden max-w-[180px] shrink-0 truncate text-slate-500 lg:block" title={`Грузовладелец: ${d.carrierFirm ?? '—'}`}>{d.carrierFirm ?? '—'}</span>
                  <Button
                    size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-[11px] text-slate-500 hover:bg-violet-50 hover:text-violet-700"
                    onClick={() => onOpenOnMap({ kind: 'deal', id: d.id })}
                    title="Показать на карте раздела: карточка заявки, дуга-закладка и вид карты наведётся на город погрузки"
                  >
                    <MapIcon className="h-3.5 w-3.5" aria-hidden />на карте
                  </Button>
                </div>
              )
            })}
            {suDeals.length === 0 && <div className="rounded-lg border border-dashed border-slate-200 px-2.5 py-2 text-xs text-slate-400">заявок по фильтру нет</div>}
          </div>
        </div>

        {/* ——— грузы площадок ——— */}
        <div className="mt-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: C_ATI }} aria-hidden />
            Грузы площадок ATI.su
            <span className="font-mono text-slate-400">{suLoads.length}</span>
            <span className="ml-1 font-mono text-[10px] normal-case text-emerald-600" title="Взятые в заявки грузы НЕ пропадают (директива): на карте и в списке — изумрудная подсветка и бейдж «взята»">
              из них взяты: {suLoads.filter((l) => claimedByLoad.has(l.loadId)).length}
            </span>
          </div>
          <div className="mt-1.5 grid gap-1.5">
            {suLoads.map((l) => {
              const who = claimedByLoad.get(l.loadId) ?? null
              const code = atiEntityCode(l)
              return (
                <div
                  key={l.loadId}
                  ref={(el) => { if (el) rowRefs.current.set(`board:${l.loadId}`, el); else rowRefs.current.delete(`board:${l.loadId}`) }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Показать груз ${code} на карте раздела`}
                  className={`flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-white px-2.5 py-1.5 text-xs transition-colors hover:border-violet-200 hover:bg-violet-50/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300 cursor-pointer ${rowCls('board', l.loadId)}`}
                  onClick={() => onOpenOnMap({ kind: 'board', id: l.loadId })}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenOnMap({ kind: 'board', id: l.loadId }) } }}
                  title="Клик по строке — показать груз на карте раздела: карточка, дуга-закладка и наведение вида на город погрузки (зеркало списка ↔ карта)"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: who ? C_TAKEN : C_ATI }} aria-hidden title={who ? `ВЗЯТ в заявки (ведёт ${who}) — не пропадает, изумрудная подсветка` : 'Груз площадки — фиолетовая точка на карте, ждёт «Взять в заявки»'} />
                  <span className="w-[92px] shrink-0 font-mono font-semibold text-slate-800">{code}</span>
                  {who ? (
                    <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-bold text-emerald-700" title="Груз ВЗЯТ в заявки: не пропадает — изумрудная подсветка на карте">взята · ведёт {who}</span>
                  ) : (
                    <span className="rounded-full bg-rose-50 px-1.5 py-px text-[10px] font-bold text-rose-700" title="Ещё не взят: на карте — кнопка «Взять в заявки» в карточке">ещё не в заявках</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-slate-700" title={`${l.from} → ${l.to}${l.km ? ` · ${Math.round(l.km)} км` : ''}`}>
                    {l.from} → {l.to}
                  </span>
                  <span className="shrink-0 text-slate-500" title="Окно погрузки">{suDay(l.loadDateFrom) ?? '—'}</span>
                  <span className="w-[86px] shrink-0 text-right tabular-nums text-slate-800" title="Ставка">{l.rate != null ? `${l.rate.toLocaleString('ru-RU')} ₽` : '—'}</span>
                  <Button
                    size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-[11px] text-slate-500 hover:bg-violet-50 hover:text-violet-700"
                    onClick={() => onOpenOnMap({ kind: 'board', id: l.loadId })}
                    title="Показать на карте раздела: карточка груза, дуга-закладка и вид карты наведётся на город погрузки"
                  >
                    <MapIcon className="h-3.5 w-3.5" aria-hidden />на карте
                  </Button>
                </div>
              )
            })}
            {suLoads.length === 0 && <div className="rounded-lg border border-dashed border-slate-200 px-2.5 py-2 text-xs text-slate-400">грузов площадок по фильтру нет</div>}
          </div>
        </div>

      </CardContent>
    </Card>
  )
}

export function RequestsPanel({ state, onChanged, query = '', view, liveTick = 0, focusTrip, onFocusTripConsumed, focusOrders, onFocusOrdersConsumed, focusSu, onFocusSuConsumed, onOpenOnMap, onOpenTrip, mapSel, onSuSelect }: {
  state: StateResponse
  onChanged: () => void
  query?: string
  /** вид раздела — карта или реестр: переключатель живёт в «Распределении и поиске обратных рейсов»,
   *  карта — изначальный экран (удобство «списка» — по выбору пользователя) */
  view?: 'list' | 'map'
  /** общий «пульс» платформы + события WS-шины: слои грузов площадок и
   *  контактов на карте — ЖИВЫЕ (без пульса они грузились только один раз
   *  при монтировании — находка аудита раздела) */
  liveTick?: number
  focusTrip?: { id: string; ts: number } | null
  onFocusTripConsumed?: () => void
  /** цель чипа «Требует внимания»: прокрутить реестр к первой строке и подсветить их ВСЕ */
  focusOrders?: { ids: string[]; ts: number } | null
  onFocusOrdersConsumed?: () => void
  /** ЦЕЛЬ ИЗ ЗЕРКАЛА КАРТЫ (вид «Список» — директива «список отражает карту»):
   *  сущность, выбранная в списке — открыть на карте (карточка + дуга + вид) */
  focusSu?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
  onFocusSuConsumed?: () => void
  /** кнопка «на карте» в строке сущности — переключить вид раздела на «Карту» */
  onOpenOnMap?: (e: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string }) => void
  /** «Карточка рейса — исполнение» из карточки заявки на карте: открыть
   *  карточку рейса в реестре раздела (вид «Список») */
  onOpenTrip?: (tripId: string) => void
  /** ВЫБРАННОЕ НА КАРТЕ (директива «синхронизируй карту и список»): заказ
   *  АЭМЗ или сущность ATI верхней карточки — реестр и зеркало подсвечивают
   *  ту же сущность (кольцо + прокрутка); живёт в workspace — переживает
   *  переключение подвкладок Карты/Списка */
  mapSel?: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string; ts: number } | null
  /** СИНХРОНИЗАЦИЯ СПИСОК → КАРТА: сущность, выбранная на карте, сообщается
   *  рабочему разделу (карта вызывает при выборе точки/карточки) */
  onSuSelect?: (sel: { kind: 'aemz' | 'deal' | 'board' | 'contact'; id: string } | null) => void
}) {
  const { toast } = useToast()
  const can = useCan()

  // ——— режим раздела (управляется «Распределением и поиском обратных рейсов»): реестр или карта —
  // табы-статусы, поиск и дата фильтруют заказы ОБОИХ режимов; подсветка целей
  // (чипы и алерты) возвращает в реестр — вспышку строк видно
  const mode: 'list' | 'map' = view ?? 'list'

  // «сейчас» для очереди «к плану» (кандидаты обратки сортируются по
  // освобождению составов) — обновляется на каждом рендере живого окна
  const nowMs = Date.now()

  // ——— ДАННЫЕ ЗЕРКАЛА КАРТЫ (вид «Список», директива «список отражает карту»):
  //  грузы площадок (lite-запрос карты) и тетрадь контактов — те же API, что
  //  кормят карту; заявки уже в state.deals. Живость — liveTick (пульс/WS) ———
  //  ГОНКА (фикс «нажал — не получилось»): пульс liveTick может прийти РАНЬШЕ
  //  ответа (~0,5 с на 400+ грузов), страж alive отменял УЖЕ ПРИШЕДШИЙ ответ —
  //  и список оставался пустым. Поэтому: (1) дёргаем API не чаще раза в 5 с,
  //  (2) ответ применяется ВСЕГДА — последний снимок просто выигрывает ———
  const [suLoads, setSuLoads] = useState<AtiBoardLoadDto[]>([])
  const suFetchedAt = useRef(0)
  useEffect(() => {
    if (mode !== 'list') return
    const now = Date.now()
    if (now - suFetchedAt.current < 5_000) return
    suFetchedAt.current = now
    authFetch('/kontur/api/atisu/boards?lite=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { loads?: AtiBoardLoadDto[] } | null) => {
        if (j?.loads) setSuLoads(j.loads.filter((l) => !l.removedAt))
      })
      .catch(() => {})
  }, [mode, liveTick])

  // ——— drill-down: карточка рейса внутри раздела ———
  const [tripViewId, setTripViewId] = useState<string | null>(null)

  // Навигация из алерта-кнопки шапки: открыть карточку проблемного рейса
  // (подсветка целей и карточка рейса живут в реестре — вид переключает «Распределение и поиск обратных рейсов»)
  useEffect(() => {
    if (!focusTrip) return
    setTripViewId(focusTrip.id)
    onFocusTripConsumed?.()
  }, [focusTrip, onFocusTripConsumed])

  // ——— чип «Требует внимания» → к строкам-проблемам (все сразу) ———
  const [hlOrderIds, setHlOrderIds] = useState<string[] | null>(null)
  const orderRowRefs = useRef<Map<string, HTMLElement>>(new Map())

  // ——— фильтры реестра ———
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  // ——— открытая карточка заявки и диалог планирования: оверлеи над реестром ———
  const [openCardId, setOpenCardId] = useState<string | null>(null)
  const [planOrder, setPlanOrder] = useState<Order | null>(null)
  // ——— редактирование заказа: поля и переназначение рейса/состава (право own:orderEdit) ———
  const canEditOrder = can('own:orderEdit')
  const [editOrder, setEditOrder] = useState<Order | null>(null)

  // корректировка при смене входа (паттерн «adjust state during render», как в
  // page.tsx): чип пришёл — снимаем фильтры и закрываем оверлеи реестра (карточку
  // рейса/заказа и диалог планирования — иначе строки не видно и подсветке не на
  // чем сработать), включаем подсветку ВСЕХ целевых строк. Прокрутка — эффектом
  // ниже (к первой строке); подсветка гаснет сама.
  const [focusSnap, setFocusSnap] = useState<{ ids: string[]; ts: number } | null>(null)
  if (focusSnap !== (focusOrders ?? null)) {
    setFocusSnap(focusOrders ?? null)
    if (focusOrders) {
      setStatusFilter('all')
      setHlOrderIds(focusOrders.ids)
      setTripViewId(null)
      setOpenCardId(null)
      setPlanOrder(null)
      // вспышка строк — в реестре: workspace уже перевёл подвкладку в «Список»
      // (клик по чипу из вида «Карта»/«Биржи»/«Мониторинга» сам переключает вид)
    }
  }
  // колбэк родителя пересоздаётся каждый его рендер (пульс /api/state) — держим
  // в ref, чтобы таймер подсветки не перезапускался от чужого рендера
  const consumedRef = useRef(onFocusOrdersConsumed)
  consumedRef.current = onFocusOrdersConsumed
  useEffect(() => {
    if (!focusOrders) return
    // строки могут отрисоваться позже монтажа (смена раздела) — прокрутка с ретраями к первой
    const first = focusOrders.ids[0]
    const tries = [80, 300, 700, 1200].map((ms) => window.setTimeout(() => {
      if (first) orderRowRefs.current.get(first)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, ms))
    const t2 = window.setTimeout(() => {
      setHlOrderIds(null)
      consumedRef.current?.()
    }, 3300)
    return () => { tries.forEach((t) => window.clearTimeout(t)); window.clearTimeout(t2) }
  }, [focusOrders])

  // ——— СИНХРОНИЗАЦИЯ С КАРТОЙ (директива «синхронизируй их»): заказ АЭМЗ,
  //  выбранный на карте (клик по точке/плашке), — в реестре подсвечивается
  //  бирюзовым и прокручивается к себе; выбранные заявки/грузы/контакты —
  //  кольцами в зеркале ниже (SuListMirror) ———
  useEffect(() => {
    if (!mapSel || mapSel.kind !== 'aemz') return
    const el = orderRowRefs.current.get(mapSel.id)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [mapSel])

  const openCard = openCardId ? state.orders.find((row) => row.id === openCardId) ?? null : null

  // ——— умный подбор: кто и какой рейс подойдёт под открытую заявку ———
  const [match, setMatch] = useState<MatchResponse | null>(null)
  const [matchLoading, setMatchLoading] = useState(false)
  const [appendBusy, setAppendBusy] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)

  // Подгрузка при открытии карточки и после каждого обновления состояния
  useEffect(() => {
    if (!openCardId) {
      setMatch(null)
      return
    }
    let cancelled = false
    setMatchLoading(true)
    setMatch(null)
    authFetch(`/api/match?orderId=${openCardId}`)
      .then((r) => (r.ok ? r.json() : Promise.resolve(null)))
      .then((d: MatchResponse | null) => {
        if (!cancelled) setMatch(d)
      })
      .catch(() => {
        /* подбор не критичен для карточки — просто не показываем */
      })
      .finally(() => {
        if (!cancelled) setMatchLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [openCardId, state])

  // ——— планирование состава из собственного парка ———
  const [planVehicle, setPlanVehicle] = useState('')
  const [planTrailer, setPlanTrailer] = useState('')
  const [planDriver, setPlanDriver] = useState('')
  const [busy, setBusy] = useState(false)

  // закрепление выбранного водителя (водитель ↔ тягач ↔ прицеп)
  const planBinding = useMemo(
    () => state.bindings.find((b) => b.driverId === planDriver) ?? null,
    [state.bindings, planDriver],
  )

  // карта заказ → рейс (плечо несёт orderId) — общий словарь с реестром
  const tripByOrder = useMemo(() => tripLinksByOrder(state.trips), [state.trips])
  // связь «заявка ATI.SU → плечо рейса» — линейная стадия зеркала списка
  // («назначен состав»/«выполнено» читается по назначенному плечу)
  const legByDealId = useMemo(() => {
    const m = new Map<string, { status: string }>()
    for (const t of state.trips) {
      for (const leg of t.legs) {
        if (leg.dealId && leg.status !== 'cancelled' && !m.has(leg.dealId)) {
          m.set(leg.dealId, { status: leg.status })
        }
      }
    }
    return m
  }, [state.trips])

  // ——— счётчики сводки — по ЕДИНЫМ КОДАМ статусов 10–97 ———
  const counts = useMemo(() => {
    const by = new Map<number, number>()
    for (const o of state.orders) {
      const c = unifiedCodeOfOrder(o, tripByOrder.get(o.id))
      by.set(c, (by.get(c) ?? 0) + 1)
    }
    return by
  }, [state.orders, tripByOrder])

  // ——— реестр: фильтрация и сортировка (статусы-табы — ЕДИНЫЕ КОДЫ + поиск) ———
  const orders = useMemo(() => {
    const q = query.trim().toLowerCase()
    return state.orders
      .filter((o) => {
        if (statusFilter !== 'all' && unifiedCodeOfOrder(o, tripByOrder.get(o.id)) !== statusFilter) return false
        if (!q) return true
        const hay = [
          o.number, o.externalId, o.customer, o.product, o.loadPoint, o.unloadPoint, o.kp,
          tripByOrder.get(o.id)?.trip.driver?.fullName,
          tripByOrder.get(o.id)?.trip.vehicle?.plate,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        return hay.includes(q)
      })
      .sort((a, b) => {
        const r = ORDER_RANK[orderDisplayStatus(a, tripByOrder.get(a.id))] - ORDER_RANK[orderDisplayStatus(b, tripByOrder.get(b.id))]
        if (r !== 0) return r
        return (a.loadDatePlan ?? '').localeCompare(b.loadDatePlan ?? '') || a.number.localeCompare(b.number)
      })
  }, [state.orders, query, statusFilter, tripByOrder])

  function openPlan(o: Order, pre?: { vehicleId?: string; trailerId?: string; driverId?: string }) {
    setPlanOrder(o)
    setPlanVehicle(pre?.vehicleId ?? '')
    setPlanTrailer(pre?.trailerId ?? '')
    setPlanDriver(pre?.driverId ?? '')
  }

  /** Добавить заказ плечом к активному рейсу (действие из умного подбора) */
  async function appendOrder(cand: MatchCandidate) {
    if (!openCard || !cand.tripId) return
    setAppendBusy(true)
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'append', orderId: openCard.id, tripId: cand.tripId, driverId: cand.driver.id }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast({ title: 'Не удалось добавить к рейсу', description: data?.error?.message, variant: 'destructive' })
        return
      }
      toast({
        title: 'Заказ добавлен плечом к рейсу',
        description: `${data?.driverName ?? cand.driver.fullName} получает плечо в приложении; заказ — «Задание отправлено» (32).`,
      })
      onChanged()
    } finally {
      setAppendBusy(false)
    }
  }

  /** Закрепить/открепить состав кандидата за водителем (сохраняется в БД) */
  async function togglePin(cand: MatchCandidate) {
    setPinBusy(true)
    try {
      const res = await authFetch('/api/bindings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          cand.pinned
            ? { action: 'unpin', driverId: cand.driver.id }
            : { action: 'pin', driverId: cand.driver.id, vehicleId: cand.vehicle.id, trailerId: cand.trailer?.id ?? null },
        ),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast({ title: 'Закрепление не сохранено', description: data?.error?.message, variant: 'destructive' })
        return
      }
      toast({
        title: cand.pinned ? 'Закрепление снято' : 'Состав закреплён за водителем',
        description: cand.pinned
          ? `${cand.driver.fullName} — подбор больше не отдаёт приоритет этому составу`
          : data?.message ?? `${cand.driver.fullName}: ${cand.vehicle.brand} (${cand.vehicle.plate})`,
      })
      onChanged() // состояние и подбор пересчитаются с учётом закрепления
    } finally {
      setPinBusy(false)
    }
  }

  async function applyPlan() {
    if (!planOrder || !planVehicle || !planDriver) {
      toast({ title: 'Выберите ТС и водителя', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const res = await authFetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'plan',
          orderId: planOrder.id,
          vehicleId: planVehicle,
          trailerId: planTrailer || undefined,
          driverId: planDriver,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast({ title: 'Назначение не выполнено', description: data?.error?.message, variant: 'destructive' })
        return
      }
      toast({
        title: 'Состав назначен из собственного парка',
        description: 'Рейс создан, заказ — «Задание отправлено» (32); водитель получит назначение в приложении (подтверждение — SLA 30 мин).',
      })
      setPlanOrder(null)
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  /** Выбор водителя в диалоге планирования: закреплённый состав подставляется сам */
  function pickPlanDriver(driverId: string) {
    setPlanDriver(driverId)
    const b = state.bindings.find((x) => x.driverId === driverId)
    if (b?.vehicle) {
      setPlanVehicle(b.vehicleId)
      setPlanTrailer(b.trailerId ?? '')
    }
  }

  /** Закрепить за выбранным водителем текущий выбор тягача/прицепа */
  async function pinPlanSelection() {
    if (!planDriver || !planVehicle) return
    setPinBusy(true)
    try {
      const res = await authFetch('/api/bindings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pin', driverId: planDriver, vehicleId: planVehicle, trailerId: planTrailer || null }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toast({ title: 'Закрепление не сохранено', description: data?.error?.message, variant: 'destructive' })
        return
      }
      toast({ title: 'Состав закреплён за водителем', description: data?.message })
      onChanged()
    } finally {
      setPinBusy(false)
    }
  }

  // ——— карточка рейса: drill-down внутри раздела ———
  if (tripViewId) {
    return <TripView tripId={tripViewId} state={state} onChanged={onChanged} onBack={() => setTripViewId(null)} />
  }

  return (
    <div className="space-y-4">
      {/* Статусы заказа — табы-чипы ЕДИНОЙ СИСТЕМЫ (коды 10–97): подпись, точка
          и порядок — из справочника unified-codes.ts, как в ленте «Статусы
          заказов». Таб = просто фильтр главного статуса; клик подсвечивает
          выбранный код, остальные «тухнут» до 40%; вернуть все — «Все заказы» */}
      <Tabs
        value={statusFilter === 'all' ? 'all' : `c${statusFilter}`}
        onValueChange={(v) => setStatusFilter(v === 'all' ? 'all' : Number(v.slice(1)))}
      >
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          <TabsTrigger value="all" className={`gap-1.5 data-[state=active]:bg-white data-[state=active]:shadow-sm transition-opacity ${statusFilter !== 'all' ? 'opacity-40 hover:opacity-100' : ''}`} title="Все заказы без фильтра статуса">
            Все заказы
            <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{state.orders.length}</Badge>
          </TabsTrigger>
          {[...counts.entries()]
            .filter(([code, n]) => n > 0 || code === statusFilter)
            .sort(([a], [b]) => a - b)
            .map(([code, n]) => {
              const meta = UNIFIED_STATUSES[code]
              if (!meta) return null
              return (
                <TabsTrigger
                  key={code} value={`c${code}`}
                  className={`gap-1.5 data-[state=active]:bg-white data-[state=active]:shadow-sm transition-opacity ${statusFilter !== 'all' && statusFilter !== code ? 'opacity-40 hover:opacity-100' : ''}`}
                  title={`${code} · ${meta.label} — единый статус. ${meta.tip}`}
                >
                  <span className="flex items-center gap-1.5">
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

      {/* Таблица (вид «Список») или карта (вид «Карта») — один набор заказов;
          фильтры раздела — статусы-табы выше и поиск шапки (строка с датами
          и счётчиком убрана по директиве) */}
      {mode === 'map' ? (
        <OrdersMapMode
          state={state}
          orders={orders}
          liveTick={liveTick}
          focusSu={focusSu}
          onFocusSuConsumed={onFocusSuConsumed}
          onChanged={onChanged}
          onOpenTrip={onOpenTrip}
          onSuSelect={onSuSelect}
        />
      ) : (
      <>
      {/* ——— ЕДИНЫЙ РЕЕСТР ИСТОЧНИКОВ (директива «реестр: заказы, рейсы,
          заявки ATI.SU — у каждой строки метка источника»): ОЧЕРЕДЬ «К ПЛАНУ»
          (заказы без рейса + заявки без состава, перенесена из «Планирования
          парка») и РЕЙСЫ В РАБОТЕ (клик — карточка рейса). Заказы — карточками
          ниже, заявки и грузы биржи — зеркалом в конце списка ——— */}
      <PlanQueueBlock
        state={state}
        onChanged={onChanged}
        nowTick={nowMs}
        onOpenTrip={(tripId) => setTripViewId(tripId)}
      />
      <TripsFeedBlock
        state={state}
        onOpenTrip={(tripId) => setTripViewId(tripId)}
      />

      {/* ——— СПИСОЧНАЯ ФОРМА — карточками, как черновики привлечённого
          транспорта: каждая карточка читается сверху вниз (номер → статус →
          маршрут → заказчик/груз → состав → действия), а не строкой таблицы */}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {orders.map((o) => {
          const link = tripByOrder.get(o.id)
          const d = orderDisplayStatus(o, link)
          const uc = unifiedCodeOfOrder(o, link)
          const umeta = UNIFIED_STATUSES[uc]
          const hl = hlOrderIds !== null && hlOrderIds.includes(o.id)
          // ——— СИНХРОНИЗАЦИЯ С КАРТОЙ (директива «синхронизируй их»):
          //  заказ выбран на карте — карточка подсвечена бирюзовым (цвет слоя
          //  заказов АЭМЗ) и прокручивается к себе ———
          const selHl = mapSel?.kind === 'aemz' && mapSel.id === o.id
          const internal = parseExtra(o.extra)?.purpose === 'internal'
          // заказ добавлен логистом через «Создать заявку» / АЭМЗ поток —
          // КРАСНАЯ кромка карточки (на карте такие же точки красные)
          const fromIntake = o.source === 'intake'
          return (
            <div
              key={o.id}
              data-order={o.number}
              tabIndex={0}
              aria-label={`Открыть карточку заказа ${o.number}`}
              ref={(el) => {
                if (el) orderRowRefs.current.set(o.id, el)
                else orderRowRefs.current.delete(o.id)
              }}
              className={`group cursor-pointer rounded-xl border bg-white p-4 shadow-sm outline-none transition-all hover:shadow-md focus-visible:ring-2 focus-visible:ring-blue-200 ${
                selHl
                  ? 'border-teal-400 ring-2 ring-teal-100'
                  : fromIntake
                    ? 'border-red-200 border-l-4 border-l-red-500 hover:border-red-400'
                    : 'border-slate-200 hover:border-slate-300'
              } ${hl ? 'attention-flash' : ''}`}
              onClick={() => setOpenCardId(o.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenCardId(o.id) } }}
            >
              {/* шапка карточки: номер · единый статус · дата погрузки */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm font-semibold text-slate-900" title={`Документ: ${o.externalId}`}>
                  {o.number}
                  <span className="ml-1.5 font-normal text-[10px] text-slate-400">{o.externalId}</span>
                </span>
                {fromIntake && (
                  <span
                    className="rounded-full bg-red-50 px-1.5 py-px text-[10px] font-semibold text-red-700"
                    title="Заказ добавлен логистом через «Создать заявку» / АЭМЗ поток — на карте такие точки красные"
                  >
                    АЭМЗ поток
                  </span>
                )}
                <UnifiedCodeBadge
                  code={uc}
                  title={`${uc} · ${umeta?.label ?? ''} — единый статус заказа. ${umeta?.tip ?? ''}`}
                />
                <span className="text-xs text-slate-700" title={umeta?.tip ?? ''}>
                  {umeta?.short ?? uc}
                </span>
                {d === 'planned' && link && link.trip.ackStatus === 'pending' && (
                  <span className="text-xs leading-tight text-amber-600" title="Водитель ещё не подтвердил назначение в приложении">подтв.</span>
                )}
                {d === 'in_trip' && link && (
                  <span className="truncate text-xs leading-tight text-slate-500" title={`Стадия плеча: ${STATUS_LABELS[link.leg.status] ?? link.leg.status}`}>
                    {STATUS_LABELS[link.leg.status] ?? link.leg.status}
                  </span>
                )}
                <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                  {fmtDate(o.loadDatePlan)}
                </span>
              </div>

              {/* маршрут — погрузка → выгрузка, крупно */}
              <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-sm text-slate-800">
                <Warehouse className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                <span className="min-w-0 truncate font-medium" title={`Погрузка: ${o.loadPoint}`}>{o.loadPoint}</span>
                <span className="shrink-0 text-slate-400" aria-hidden>→</span>
                <MapPin className="h-4 w-4 shrink-0 text-teal-600" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium" title={`Выгрузка: ${o.unloadPoint}`}>{o.unloadPoint}</span>
              </div>

              {/* заказчик · груз · состав · ставка */}
              <div className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
                <div className="truncate text-slate-700">
                  <span className="text-xs text-slate-400">Заказчик: </span>
                  <b className="font-semibold text-slate-800" title={o.customer}>{o.customer}</b>
                </div>
                <div className="flex items-start gap-1.5 text-slate-700">
                  <Truck className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  <span className="min-w-0 truncate" title={o.product}>{o.product}</span>
                </div>
                <div className="sm:col-span-2">
                  {link ? (
                    <div
                      className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-100 px-2 py-1.5"
                      title={`${link.trip.driver?.fullName ?? '—'} · ${link.trip.vehicle?.brand ?? ''} (${link.trip.vehicle?.plate ?? '—'})${link.trip.trailer ? ` · прицеп ${link.trip.trailer.plate}` : ''}`}
                    >
                      <DriverPhoto driverId={link.trip.driver?.id ?? null} fullName={link.trip.driver?.fullName ?? '—'} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-800">{link.trip.driver?.fullName ?? '—'}</span>
                        <span className="block truncate text-xs text-slate-500">
                          {link.trip.vehicle?.plate ?? '—'}{link.trip.trailer ? ` · ${link.trip.trailer.plate}` : ''}
                        </span>
                      </span>
                      <Button
                        size="sm" variant="outline" className="h-8 shrink-0"
                        onClick={(e) => { e.stopPropagation(); setTripViewId(link.trip.id) }}
                        aria-label={`Карточка рейса заказа ${o.number}`}
                        title="Карточка рейса — исполнение по плечам"
                      >
                        <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
                        Рейс
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 rounded-lg border border-dashed border-slate-200 px-2 py-1.5 text-xs text-slate-500">
                      <UserX className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                      состав не назначен — заказ ждёт в очереди «к плану»
                    </div>
                  )}
                </div>
                <div className="flex items-baseline gap-1.5 text-slate-800">
                  {internal ? (
                    <span className="text-xs text-amber-700" title="Груз для предприятия — перевозка без выручки">хозяйственная</span>
                  ) : (
                    <>
                      <span className="text-xs text-slate-400">Ставка:</span>
                      <b>{o.tariff ? `${o.tariff.toLocaleString('ru-RU')} ₽` : '—'}</b>
                      {o.kp && <span className="font-mono text-[10px] text-slate-400" title={`Спецификация/КП: ${o.kp}`}>{o.kp}</span>}
                    </>
                  )}
                </div>
              </div>

              {/* действия карточки */}
              <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-2.5">
                {onOpenOnMap && (
                  <Button
                    size="sm" variant="ghost"
                    className="h-8 text-slate-500 hover:bg-teal-50 hover:text-teal-700"
                    onClick={(e) => { e.stopPropagation(); onOpenOnMap({ kind: 'aemz', id: o.id }) }}
                    aria-label={`Показать заказ ${o.number} на карте`}
                    title="Показать на карте раздела: плашка заказа, дуга-закладка и наведение вида на город погрузки — синхронизация списка и карты"
                  >
                    <MapIcon className="mr-1 h-3.5 w-3.5" aria-hidden />
                    На карте
                  </Button>
                )}
                {d === 'new' && (
                  <Button
                    size="sm"
                    className="h-8"
                    onClick={(e) => { e.stopPropagation(); openPlan(o) }}
                    aria-label={`Назначить состав на заказ ${o.number}`}
                    title="Назначить состав из собственного парка"
                  >
                    <Truck className="mr-1 h-3.5 w-3.5" aria-hidden />
                    Назначить состав
                  </Button>
                )}
                <span className="ml-auto text-[11px] text-slate-300 group-hover:text-slate-400" aria-hidden>клик — карточка заказа</span>
              </div>
            </div>
          )
        })}
        {orders.length === 0 && (
          <div className="col-span-full rounded-xl border border-dashed border-slate-200 bg-white px-4 py-10 text-center text-sm font-medium text-slate-600">
            Заказов по фильтру нет
          </div>
        )}
      </div>

      {/* ——— ЗЕРКАЛО КАРТЫ (директива «раздел список пусть отражает в
          списочной форме раздел карты»): заявки биржи + грузы площадок
          (взятые НЕ пропадают — изумрудные) — те же сущности, что точками
          на карте; кнопка «на карте» открывает сущность на карте раздела
          (карточка + дуга + наведение вида) ——— */}
      {onOpenOnMap && (
        <SuListMirror
          deals={state.deals}
          boardLoads={suLoads}
          legByDealId={legByDealId}
          onOpenOnMap={(e) => onOpenOnMap(e)}
          sel={mapSel ?? null}
        />
      )}
      </>
      )}

      {/* Карточка заказа: модальное окно (стиль LogistikSITE: маршрут, поля, действия) */}
      <Dialog open={!!openCard} onOpenChange={(v) => !v && setOpenCardId(null)}>
        <DialogContent fullscreen data-order-card={openCard?.number ?? ''}>
          {openCard && (() => {
            const o = openCard
            const link = tripByOrder.get(o.id)
            const d = orderDisplayStatus(o, link)
            const uc = unifiedCodeOfOrder(o, link)
            const umeta = UNIFIED_STATUSES[uc]
            const extra = parseExtra(o.extra)
            const load = splitPoint(o.loadPoint)
            const unload = splitPoint(o.unloadPoint)
            const mapsUrl = routeUrl(o.loadPoint, o.unloadPoint)
            // — карта маршрута заказа: погрузка (завод — от базы АЭМЗ) → выгрузка —
            // точки + дуга; пункт без координат честно уходит в подпись под картой
            const loadGeo = resolveGeoPoint(o.loadPoint)
            const unloadGeo = resolveGeoPoint(o.unloadPoint)
            const basePoint: MiniPoint = {
              id: 'p-base', lat: BASE_CITY.lat, lng: BASE_CITY.lng, label: BASE_CITY.label,
              color: '#059669', icon: 'АЭ',
              title: `${BASE_CITY.label} — база АЭМЗ`,
              subtitle: 'погрузка на заводе — выезд с базы',
              rows: ['погрузка на заводе — выезд с базы'],
            }
            const orderMapPoints: MiniPoint[] = []
            const orderMapMissing: string[] = []
            if (loadGeo || unloadGeo) {
              if (loadGeo) {
                orderMapPoints.push({
                  id: 'p-load', lat: loadGeo.lat, lng: loadGeo.lng, label: loadGeo.label,
                  color: '#2563eb', icon: 'П',
                  title: loadGeo.label, subtitle: 'погрузка', rows: [`погрузка: ${o.loadPoint}`],
                })
              } else if (o.loadPoint) {
                orderMapPoints.push(basePoint)
                orderMapMissing.push(o.loadPoint)
              } else {
                orderMapPoints.push(basePoint)
              }
              if (unloadGeo) {
                orderMapPoints.push({
                  id: 'p-unload', lat: unloadGeo.lat, lng: unloadGeo.lng, label: unloadGeo.label,
                  color: '#0d9488', icon: 'В',
                  title: unloadGeo.label, subtitle: 'выгрузка', rows: [`выгрузка: ${o.unloadPoint}`],
                })
              } else if (o.unloadPoint) {
                orderMapMissing.push(o.unloadPoint)
              }
            }
            const fromId = orderMapPoints.length === 2 ? orderMapPoints[0].id : null
            const toId = orderMapPoints.length === 2 ? orderMapPoints[1].id : null
            return (
              <>
                {/* Заголовок: номер + статус-значок + источник */}
                <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
                  <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-lg font-bold">
                    Заказ {o.number}
                    <UnifiedCodeBadge code={uc} title={`${uc} · ${umeta?.label ?? ''} — единый статус заказа`} />
                    <span className="text-sm font-semibold text-slate-600">{umeta?.label ?? String(uc)}</span>
                    <Pill className="bg-slate-100 text-slate-600">{orderSourceLabel(o.source)}</Pill>
                    {extra?.purpose === 'internal' && (
                      <Pill
                        className="bg-amber-50 text-amber-700"
                        title="Груз для предприятия — заработка с рейса не будет"
                      >
                        хозяйственная перевозка
                      </Pill>
                    )}
                  </DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto p-5">
                {/* Информация — «по экрану», не в ряд: слева блок водителя с фото
                    паспорта (клик — приблизить), справа секции раскиданы сеткой */}
                <SpreadBody
                  aside={
                    <DriverPanel
                      driverId={link?.trip.driver?.id ?? null}
                      fullName={link?.trip.driver?.fullName ?? 'Состав не назначен'}
                      emptyTitle="Состав не назначен"
                      emptyNote="Клик по кандидату подбора или «Назначить состав» — фото водителя появится здесь"
                    >
                      {link?.trip.driver && (
                        <div className="space-y-1.5">
                          {link.trip.driver.phone && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                              <Smartphone className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                              <span className="tabular-nums">{link.trip.driver.phone}</span>
                              <CallButton phone={link.trip.driver.phone} name={link.trip.driver.fullName} driverId={link.trip.driver.id} orderId={o.id} withLabel={false} className="h-6 w-6 p-0" />
                            </div>
                          )}
                          <div className="font-mono text-xs text-slate-600">
                            {link.trip.vehicle?.brand} ({link.trip.vehicle?.plate})
                            {link.trip.trailer ? ` · прицеп ${link.trip.trailer.plate}` : ''}
                          </div>
                        </div>
                      )}
                    </DriverPanel>
                  }
                >
                <SpreadMain>
                <SpreadSection title="Маршрут" icon={Warehouse}>
                {/* Маршрут: погрузка → выгрузка, построение маршрута на карте */}
                <div className="space-y-1.5">
                  <div className="flex items-start gap-2 text-sm">
                    <Warehouse className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    <div className="min-w-0">
                      {o.loadPoint ? (
                        <>
                          <div className="font-semibold leading-snug text-slate-900">{load.main}</div>
                          {load.rest && <div className="text-xs leading-snug text-slate-500">{load.rest}</div>}
                        </>
                      ) : (
                        <div className="italic leading-snug text-slate-400">Пункт погрузки не указан — документ в карантине</div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-start gap-2 text-sm">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    <div className="min-w-0">
                      {o.unloadPoint ? (
                        <>
                          <div className="font-semibold leading-snug text-slate-900">{unload.main}</div>
                          {unload.rest && <div className="text-xs leading-snug text-slate-500">{unload.rest}</div>}
                        </>
                      ) : (
                        <div className="italic leading-snug text-slate-400">Пункт выгрузки не указан — документ в карантине</div>
                      )}
                    </div>
                  </div>
                  {mapsUrl && (
                    <Button size="sm" variant="outline" className="mt-1" onClick={() => window.open(mapsUrl, '_blank', 'noopener')} title="Построить автомобильный маршрут в Яндекс.Картах (новая вкладка)">
                      <Route className="h-3.5 w-3.5" />Открыть в Яндекс.Картах
                    </Button>
                  )}
                </div>

                </SpreadSection>
                {orderMapPoints.length > 0 && (
                <SpreadSection title="Маршрут на карте" icon={MapIcon} span={2}>
                    <PointsMiniMap
                      points={orderMapPoints}
                      flows={fromId && toId ? [{ id: 'f-order', fromId, toId, color: '#2563eb', count: 1, title: `${o.loadPoint || 'база АЭМЗ'} → ${o.unloadPoint}` }] : []}
                      height={240}
                      missing={orderMapMissing}
                    />
                </SpreadSection>
                )}

                {/* Поля заказа (загруженный документ) */}
                <SpreadSection title="Заказ — документ" icon={ClipboardList} span={2}>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <FieldCard label="Заказчик">
                    <div className="truncate" title={o.customer}>{o.customer}</div>
                    {extra?.customers?.length ? (
                      <div className="mt-0.5 truncate text-[11px] font-normal text-slate-500" title={extra.customers.join(', ')}>
                        грузополучатель: {extra.customers.join(', ')}
                      </div>
                    ) : null}
                  </FieldCard>
                  <FieldCard label="Груз">
                    <div className="line-clamp-2" title={o.product}>{o.product}</div>
                  </FieldCard>
                  <FieldCard label="Погрузка">
                    {fmtDate(o.loadDatePlan)}
                    {extra?.loadWindow && <div className="mt-0.5 text-[11px] font-normal text-slate-500">окно {extra.loadWindow}</div>}
                  </FieldCard>
                  <FieldCard label="Выгрузка">{fmtDate(o.unloadDatePlan)}</FieldCard>
                  <FieldCard label="Ставка">
                    {extra?.purpose === 'internal' ? (
                      <span className="text-slate-400" title="Груз для предприятия — перевозка без выручки">без выручки · для предприятия</span>
                    ) : (
                      <>{o.tariff ? `${o.tariff.toLocaleString('ru-RU')} ₽/т` : '—'}</>
                    )}
                    {o.kp && <div className="mt-0.5 font-mono text-[11px] font-normal text-slate-500" title={`Спецификация/КП: ${o.kp}`}>{o.kp}</div>}
                  </FieldCard>
                  <FieldCard label="Документ">
                    <div className="truncate font-mono text-xs" title={o.externalId}>{o.externalId}</div>
                    <div className="mt-0.5 text-[11px] font-normal text-slate-500">создан {fmtCreated(o.createdAt)}</div>
                  </FieldCard>
                </div>
                </SpreadSection>

                {/* Строки рейса (если переданы документом) */}
                {extra?.lines?.length ? (
                <SpreadSection title="Строки рейса (машина)" icon={CalendarDays}>
                    <ul className="space-y-1 text-xs text-slate-700">
                      {extra.lines.map((l, i) => (
                        <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-medium">{l.product}</span>
                          <span className="tabular-nums text-slate-500">{fmtT(l.qty)} т</span>
                          {l.point && <span className="text-slate-400">· {l.point}</span>}
                        </li>
                      ))}
                    </ul>
                </SpreadSection>
                ) : null}

                {/* Рейс: карточка связанного рейса (до назначения состава блока нет —
                    действие подскажет кнопка в подвале и умный подбор);
                    водитель с фото — в левой панели раскладки */}
                {link && (
                <SpreadSection title="Рейс" icon={Route} span={3}>
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <TripStatusIcon status={link.trip.status} />
                        <AckStatusIcon status={link.trip.ackStatus} />
                      </div>
                      <div className="space-y-1.5">
                        {link.trip.legs.map((leg) => (
                          <div key={leg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 px-2.5 py-1.5">
                            <div className="flex min-w-0 items-center gap-1.5" title={`${leg.loadPoint} → ${leg.unloadPoint}`}>
                              <span className="truncate text-xs text-slate-600">
                                Плечо {leg.seq}: {leg.loadPoint} → {leg.unloadPoint}
                              </span>
                              {(leg.cargoSource === 'ati' || !!leg.dealId) && (
                                <Pill className="shrink-0 bg-violet-100 text-violet-700" title="Плечо груза с биржи ATI.SU — сделка в разделе ATI.SU">ATI.SU</Pill>
                              )}
                            </div>
                            <StatusChip status={leg.status} />
                          </div>
                        ))}
                      </div>
                    </div>
                </SpreadSection>
                )}

                {/* Умный подбор: кто и какой рейс подойдёт под заказ */}
                {d === 'new' && (
                <SpreadSection title="Умный подбор — кто и какой рейс подойдёт" icon={Sparkles} span={3}>
                    <div className="flex flex-wrap items-center gap-2">
                      <InfoTip label="Как считается подбор">
                        Подбор по дате и времени погрузки (успевает ли к окну), географии (порожний пробег от точки
                        освобождения до пункта погрузки), весу груза из строк рейса против ёмкости тягача, срокам ВУ
                        и техосмотра на весь период рейса, онлайн-статусу водителя из «Мониторинга» и закреплению
                        состава (водитель ↔ тягач ↔ прицеп — «родная» машина в приоритете). Балл 100 — идеальное
                        совпадение.
                      </InfoTip>
                      {matchLoading && <span className="text-xs text-slate-400">считаем варианты…</span>}
                    </div>

                    {match && (
                      <div className="space-y-3">
                        <div className="text-xs text-slate-500">
                          Считаем под погрузку {fmtCreated(match.order.loadAt)} · груз {match.order.weightT.toLocaleString('ru-RU')} т{' '}
                          ({match.order.weightSource === 'lines' ? 'строки рейса' : 'оценка'})
                        </div>

                        {/* Рейсы в работе: добавить заказ плечом */}
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <Route className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                            Рейсы в работе — добавить заказ плечом
                          </div>
                          {match.trips.length === 0 ? (
                            <div className="text-xs text-slate-400">
                              Подходящих рейсов нет: машины не успевают к окну погрузки или далеко от пункта погрузки
                            </div>
                          ) : (
                            match.trips.map((c) => (
                              <MatchCandidateCard
                                key={c.tripId}
                                cand={c}
                                orderId={o.id}
                                actionLabel="Добавить к рейсу"
                                onAction={appendOrder}
                                onPin={togglePin}
                                busy={appendBusy}
                                pinBusy={pinBusy}
                              />
                            ))
                          )}
                        </div>

                        {/* Свободный состав: новый рейс */}
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <Truck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                            Свободный состав — новый рейс
                          </div>
                          {match.compositions.length === 0 ? (
                            <div className="text-xs text-slate-400">Свободного состава под вес заказа нет</div>
                          ) : (
                            match.compositions.map((c) => (
                              <MatchCandidateCard
                                key={c.driver.id}
                                cand={c}
                                orderId={o.id}
                                actionLabel="Назначить состав"
                                onAction={(cc) => openPlan(o, { vehicleId: cc.vehicle.id, trailerId: cc.trailer?.id, driverId: cc.driver.id })}
                                onPin={togglePin}
                                busy={false}
                                pinBusy={pinBusy}
                              />
                            ))
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                          <span>Рейсов в работе: <b className="text-slate-600">{match.meta.activeTrips}</b></span>
                          <span>свободных водителей: <b className="text-slate-600">{match.meta.freeDrivers}</b></span>
                          <span>свободных тягачей: <b className="text-slate-600">{match.meta.freeVehicles}</b></span>
                          {match.meta.notes.map((n, i) => (
                            <span key={i} className="text-slate-500">{n}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {!match && !matchLoading && <div className="text-xs text-slate-400">Подбор сейчас недоступен — обновите карточку</div>}
                </SpreadSection>
                )}

                </SpreadMain>
                </SpreadBody>
                </div>

                {/* Действия по статусу заказа: из «Нового» — сразу назначение состава;
                    правка полей и переназначение рейса/состава — по праву own:orderEdit
                    (доступна на любой стадии: переназначения нужны и в рейсе) */}
                <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4 gap-2">
                  {canEditOrder && (
                    <Button size="sm" variant="outline" onClick={() => { setEditOrder(o); setOpenCardId(null) }}
                      title="Правка полей заказа и переназначение рейса/состава: смена водителя, тягача или прицепа">
                      <PenLine className="h-3.5 w-3.5" />Редактировать
                    </Button>
                  )}
                  {d === 'new' && (
                    <Button size="sm" onClick={() => openPlan(o)}>
                      <Truck className="h-3.5 w-3.5" />Назначить состав
                    </Button>
                  )}
                  {d !== 'new' && link && (
                    <Button size="sm" onClick={() => { setOpenCardId(null); setTripViewId(link.trip.id) }}>
                      <ClipboardList className="h-3.5 w-3.5" />Карточка рейса
                    </Button>
                  )}
                </DialogFooter>
              </>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* Диалог назначения состава из собственного парка */}
      <Dialog open={!!planOrder} onOpenChange={(v) => !v && setPlanOrder(null)}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>Назначение состава</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-5">
          {/* Раскладка «по экрану»: слева — блок выбранного водителя с фото
              паспорта, справа — заказ и выбор техники */}
          <SpreadBody
            aside={
              <DriverPanel
                driverId={planDriver || null}
                fullName={state.drivers.find((d) => d.id === planDriver)?.fullName ?? 'Водитель не выбран'}
                emptyTitle="Водитель не выбран"
                emptyNote="Выберите водителя в секции «Водитель» — его фото появится здесь"
              >
                {planDriver && planVehicle && (() => {
                  const v = state.vehicles.find((x) => x.id === planVehicle)
                  return v ? <div className="font-mono text-xs text-slate-600">{v.brand} ({v.plate})</div> : null
                })()}
              </DriverPanel>
            }
          >
          <SpreadMain>
            <SpreadSection title="Заказ" icon={ClipboardList} span={3}>
            {planOrder && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                <span className="font-mono text-xs font-semibold">{planOrder.number}</span> · {planOrder.customer} · {planOrder.product}
                <div className="mt-1 text-xs text-slate-500">{planOrder.loadPoint} → {planOrder.unloadPoint}</div>
              </div>
            )}
            </SpreadSection>
            <SpreadSection title="Тягач" icon={Truck}>
              <Select value={planVehicle} onValueChange={setPlanVehicle}>
                <SelectTrigger><SelectValue placeholder="Выберите ТС" /></SelectTrigger>
                <SelectContent>
                  {state.vehicles.filter((v) => v.ownershipType !== 'HIRED').map((v) => {
                    const busyV = state.trips.some((t) => t.status === 'active' && t.vehicleId === v.id) || v.isRepair
                    return (
                      <SelectItem key={v.id} value={v.id} disabled={busyV}>
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${v.isRepair ? 'bg-red-500' : busyV ? 'bg-amber-500' : 'bg-emerald-500'}`} aria-hidden />
                          {v.brand} ({v.plate}){v.isRepair ? ' — в ремонте' : busyV ? ' — в рейсе' : ' — свободен'}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </SpreadSection>
            <SpreadSection title="Прицеп">
              <Select value={planTrailer} onValueChange={setPlanTrailer}>
                <SelectTrigger><SelectValue placeholder="Без прицепа" /></SelectTrigger>
                <SelectContent>
                  {state.trailers.map((t) => {
                    const busyT = state.trips.some((tr) => tr.status === 'active' && tr.trailerId === t.id)
                    return (
                      <SelectItem key={t.id} value={t.id} disabled={busyT}>
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${busyT ? 'bg-amber-500' : 'bg-emerald-500'}`} aria-hidden />
                          {t.brand} ({t.plate}) · {t.type}{busyT ? ' — в рейсе' : ' — свободен'}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </SpreadSection>
            <SpreadSection title="Водитель" icon={UserX}>
              <Select value={planDriver} onValueChange={pickPlanDriver}>
                <SelectTrigger><SelectValue placeholder="Выберите водителя" /></SelectTrigger>
                <SelectContent>
                  {state.drivers.filter((d) => d.status === 'active').map((d) => {
                    const busyD = state.trips.some((t) => t.status === 'active' && t.driverId === d.id)
                    return (
                      <SelectItem key={d.id} value={d.id} disabled={busyD}>
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${busyD ? 'bg-amber-500' : 'bg-emerald-500'}`} aria-hidden />
                          {d.fullName}{busyD ? ' — в рейсе' : ' — свободен'}
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </SpreadSection>

            <SpreadSection title="Закрепление состава за водителем" span={3}>
            {/* Закрепление состава за водителем: подстановка и управление */}
            {planDriver && (() => {
              const v = planBinding?.vehicle
              const selMatches = !!planBinding && planBinding.vehicleId === planVehicle
                && (planBinding.trailerId ?? null) === (planTrailer || null)
              if (!planBinding || !v) {
                return (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                    <Pin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    За водителем не закреплена машина — при желании закрепите выбранный состав, тогда подбор всегда будет предлагать его первым
                    <Button
                      size="sm" variant="outline" className="ml-auto h-7" disabled={!planVehicle || pinBusy}
                      onClick={() => void pinPlanSelection()}
                    >
                      <Pin className="mr-1 h-3 w-3" aria-hidden />Закрепить выбранный состав
                    </Button>
                  </div>
                )
              }
              if (selMatches) {
                return (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                    <Pin className="h-3.5 w-3.5 shrink-0 fill-slate-700 text-slate-900" aria-hidden />
                    <span>
                      Закреплённый состав подставлен: <b>{v.brand} ({v.plate})</b>
                      {planBinding?.trailer ? <> · прицеп <b>{planBinding.trailer.plate}</b></> : ' · без прицепа'}
                    </span>
                    <Button
                      size="sm" variant="outline" className="ml-auto h-7" disabled={pinBusy}
                      onClick={async () => {
                        setPinBusy(true)
                        try {
                          const res = await authFetch('/api/bindings', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'unpin', driverId: planDriver }),
                          })
                          if (res.ok) {
                            toast({ title: 'Закрепление снято', description: 'Подбор больше не отдаёт приоритет этому составу' })
                            onChanged()
                          }
                        } finally {
                          setPinBusy(false)
                        }
                      }}
                    >
                      Открепить
                    </Button>
                  </div>
                )
              }
              return (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                  <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                  <span>
                    Водитель закреплён за <b>{v.brand} ({v.plate})</b>
                    {planBinding?.trailer ? <> · прицеп <b>{planBinding.trailer.plate}</b></> : ''} — выбран другой состав
                  </span>
                  <div className="ml-auto flex gap-2">
                    <Button
                      size="sm" variant="outline" className="h-7" disabled={pinBusy}
                      onClick={() => {
                        setPlanVehicle(planBinding!.vehicleId)
                        setPlanTrailer(planBinding!.trailerId ?? '')
                      }}
                    >
                      Подставить закреплённые
                    </Button>
                    <Button
                      size="sm" variant="outline" className="h-7" disabled={!planVehicle || pinBusy}
                      onClick={() => void pinPlanSelection()}
                    >
                      Перекрепить на выбранный
                    </Button>
                  </div>
                </div>
              )
            })()}
            </SpreadSection>
          </SpreadMain>
          </SpreadBody>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" onClick={() => setPlanOrder(null)}>Отмена</Button>
            <Button onClick={applyPlan} disabled={busy}>Назначить и создать рейс</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Редактирование заказа: поля + переназначение рейса/состава (право own:orderEdit) */}
      <EditOrderDialog
        open={!!editOrder}
        order={editOrder}
        state={state}
        onOpenChange={(v) => { if (!v) setEditOrder(null) }}
        onDone={onChanged}
      />
    </div>
  )
}
