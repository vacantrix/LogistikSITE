'use client'

/**
 * «Память контактов» (Task 5) — рабочая тетрадь логиста/экспедитора.
 *
 * С кем работали и какие сделки заключались: перевозчики, грузовладельцы, водители
 * и менеджеры биржи — включая «отказных», чтобы не звонить повторно в пустоту.
 * Контакты выводятся карточками, клик по карточке раскрывает её сделки; добавление
 * и правка — в диалогах, перечисления (тип, статус, рейтинг) — кнопками-чипами.
 *
 * Раздел живёт в «Справочниках» (контур «Память контактов»; переехал из контура
 * собственного транспорта, где был подвкладкой): тетрадь связана с биржей
 * и заказами парка. В каждой карточке — проверка «катались ли»:
 * по разделу собственного транспорта (/api/state) видно, сколько сделок ATI.SU,
 * заказов и рейсов совпадает с контактом, и ссылками можно уйти прямо в нужный
 * раздел — ATI.SU, «Список», «Исполнение рейсов», «Мониторинг».
 */
import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'
import {
  BookUser,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Gavel,
  Handshake,
  Loader2,
  Pencil,
  Phone,
  Plus,
  Radar,
  Search,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  EmptyState,
  ErrorBlock,
  KpiCard,
  LoadingBlock,
  useLiveTab,
  type TabKey,
  type TabProps,
} from '@/components/platform/common'
import { IoButtons } from '@/components/platform/io-buttons'
import { PartySelect } from '@/components/platform/party-select'
import { PhoneInput, isPhoneComplete } from '@/components/platform/phone-input'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { getSessionToken } from '@/lib/api'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { resolveGeoPoint } from '@/lib/geo-point'
import { useCan } from '@/components/platform/perms'
import { authFetch } from '@/lib/kontur/session-token'
import type { StateResponse } from '@/lib/kontur/client-types'
import type { PermKey } from '@/lib/perm-catalog'

/** Тонкий аккуратный скроллбар для длинных списков сделок */
const THIN_SCROLL =
  '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300'

// ——— типы ответа API ———

interface DealDTO {
  id: string
  contactId: string
  direction: string
  route: string
  cargo: string
  amount: number | null
  status: string
  dealDate: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

interface ContactDTO {
  id: string
  name: string
  company: string
  companyInn?: string
  kind: string
  phone: string
  email: string
  source: string
  atiRef: string | null
  rating: number
  notes: string
  createdAt: string
  updatedAt: string
  deals: DealDTO[]
  dealsTotal: number
  dealsDone: number
  lastDealAt: string | null
}

interface ContactsResponse {
  contacts: ContactDTO[]
  stats: { total: number; done: number; talks: number; refused: number }
}

// ——— собственный тонкий fetch к API (lib/api.ts не трогаем) ———

/** Запрос с токеном этой вкладки и JSON-заголовками; при 401 — обычная ошибка */
async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {}
  if (init?.body !== undefined && init?.body !== null) headers['Content-Type'] = 'application/json'
  const token = getSessionToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(url, { ...init, headers })
  const data: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(String((data as { error?: string }).error || `Ошибка запроса (${res.status})`))
  }
  return data as T
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'Неизвестная ошибка')

/** Сумма сделки: «125 000 ₽» или прочерк */
const fmtAmount = (amount: number | null): string =>
  amount === null || amount === undefined ? '—' : `${amount.toLocaleString('ru-RU')} ₽`

// ——— подписи и цвета ———

const KIND_META: Record<string, { label: string; badge: string }> = {
  carrier: { label: 'Перевозчик', badge: 'border-transparent bg-slate-100 text-slate-700' },
  shipper: { label: 'Грузовладелец', badge: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  driver: { label: 'Водитель', badge: 'border-amber-200 bg-amber-50 text-amber-700' },
  other: { label: 'Другое', badge: 'border-transparent bg-slate-100 text-slate-600' },
}

const STATUS_META: Record<string, { label: string; badge: string }> = {
  talks: { label: 'Переговоры', badge: 'border-amber-200 bg-amber-50 text-amber-700' },
  done: { label: 'Заключена', badge: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  refuse: { label: 'Отказ', badge: 'border-red-200 bg-red-50 text-red-700' },
  lost: { label: 'Не вышло', badge: 'border-transparent bg-slate-100 text-slate-600' },
}

const DIRECTION_LABEL: Record<string, string> = { load: 'Груз', truck: 'Машина' }

// ——— проверка «катались ли» (раздел собственного транспорта) ———

/** доступ к разделу собственного транспорта — тем же списком, что «Карта заказов» */
const OWN_PERMS: PermKey[] = [
  'section:ownRequests', 'section:ownAtisu', 'section:ownOccupancy',
  'section:ownPlanning', 'section:ownMonitor', 'section:ownRegistry', 'section:ownDirectory',
]

/** ключ сравнения: нижний регистр, без ё и знаков — «ООО "Ромашка-Юг"» = «ромашкаюг» */
function normKey(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]/g, '')
}

/** цифры телефона без Formatting — сравниваем хвосты в 10 знаков */
function phoneKey(s: string): string {
  return s.replace(/\D/g, '').slice(-10)
}

export interface RidingStat {
  /** сделок ATI.SU, совпавших с контактом (по имени/телефону менеджера) */
  atiDeals: number
  /** заказов парка с совпавшим заказчиком (грузовладелец) */
  orders: number
  /** водителей парка, совпавших по имени, и их активные рейсы */
  drivers: number
  /** строки для подробностей — что именно совпало */
  rows: string[]
  /** маршруты совпадений (откуда → куда) — карта «где катались» в карточке */
  routes: { from: string; to: string; label: string }[]
}

/** Нормализованные ключи контакта: имя, компания, телефон */
function contactKeys(c: ContactDTO): { names: Set<string>; phone: string } {
  const names = new Set<string>()
  for (const part of [c.name, c.company]) {
    const k = normKey(part)
    if (k.length >= 3) names.add(k)
  }
  return { names, phone: phoneKey(c.phone) }
}

/** Сверка контакта с разделом: сделки ATI.SU, заказы и водители/рейсы парка */
function ridingOf(c: ContactDTO, own: StateResponse | null): RidingStat {
  const empty: RidingStat = { atiDeals: 0, orders: 0, drivers: 0, rows: [], routes: [] }
  if (!own) return empty
  const { names, phone } = contactKeys(c)
  const hit = (s: string | null | undefined): boolean => {
    if (!s) return false
    const k = normKey(s)
    return k.length >= 3 && names.has(k)
  }
  const stat: RidingStat = { atiDeals: 0, orders: 0, drivers: 0, rows: [], routes: [] }
  // 1) сделки ATI.SU: контакт — менеджер грузовладельца, чьи грузы возил парк
  for (const d of own.deals ?? []) {
    if (d.status === 'cancelled') continue
    const byName = hit(d.contactName)
    const byPhone = !!phone && !!d.contactPhone && phoneKey(d.contactPhone) === phone
    if (byName || byPhone) {
      stat.atiDeals += 1
      stat.rows.push(`ATI.SU · ${d.from} → ${d.to} · ${d.cargo}`)
      stat.routes.push({ from: d.from, to: d.to, label: `ATI.SU · ${d.cargo}` })
    }
  }
  // 2) заказы парка (1С): заказчик совпал с контактом — по его грузам катались
  for (const o of own.orders ?? []) {
    if (hit(o.customer)) {
      stat.orders += 1
      stat.rows.push(`Заказ №${o.number} · ${o.customer} · ${o.product} → ${o.unloadPoint}`)
      stat.routes.push({ from: o.loadPoint || 'Абинск', to: o.unloadPoint, label: `Заказ №${o.number}` })
    }
  }
  // 3) водители парка: имя контакта-водителя совпало — сколько активных рейсов
  for (const d of own.drivers ?? []) {
    if (!hit(d.fullName)) continue
    stat.drivers += 1
    const trips = (own.trips ?? []).filter((t) => t.driverId === d.id && t.status === 'active')
    if (trips.length > 0) {
      stat.rows.push(`Водитель ${d.fullName} · в рейсе (${trips.length})`)
    }
  }
  return stat
}

/** Сколько всего совпадений — «катались» или нет */
function ridingTotal(s: RidingStat): number {
  return s.atiDeals + s.orders + s.drivers
}

const KIND_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'carrier', label: 'Перевозчики' },
  { value: 'shipper', label: 'Грузовладельцы' },
  { value: 'driver', label: 'Водители' },
  { value: 'other', label: 'Другое' },
]

// ——— формы диалогов ———

interface ContactForm {
  name: string
  company: string
  companyInn: string
  kind: string
  phone: string
  email: string
  atiRef: string
  rating: number
  notes: string
}

interface DealForm {
  direction: string
  route: string
  cargo: string
  amount: string
  status: string
  dealDate: string
  notes: string
}

const EMPTY_CONTACT: ContactForm = {
  name: '',
  company: '',
  companyInn: '',
  kind: 'carrier',
  phone: '',
  email: '',
  atiRef: '',
  rating: 0,
  notes: '',
}

const EMPTY_DEAL: DealForm = {
  direction: 'load',
  route: '',
  cargo: '',
  amount: '',
  status: 'talks',
  dealDate: '',
  notes: '',
}

/** Кнопка-чип для перечислений (тип, статус, рейтинг): min 44px под палец */
function Chip({ active, onClick, children, className = '' }: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
        active
          ? 'border-slate-900 bg-slate-900 text-white'
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900'
      } ${className}`}
    >
      {children}
    </button>
  )
}

/** Рейтинг 0..5 звёздами: заполненные — янтарные, пустые — серые */
function RatingStars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`Рейтинг: ${rating} из 5`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Star
          key={i}
          aria-hidden
          className={`h-4 w-4 ${i < rating ? 'fill-amber-400 text-amber-500' : 'text-slate-300'}`}
        />
      ))}
    </span>
  )
}

/** Строка сделки в раскрытой карточке контакта */
function DealRow({ deal, onEdit, onDelete }: {
  deal: DealDTO
  onEdit: () => void
  onDelete: () => void
}) {
  const status = STATUS_META[deal.status] ?? { label: deal.status, badge: 'border-transparent bg-slate-100 text-slate-600' }
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant="outline" className="border-slate-200 text-slate-600">
          {DIRECTION_LABEL[deal.direction] ?? deal.direction}
        </Badge>
        <span className="min-w-0 text-sm font-medium text-slate-800">{deal.route || '—'}</span>
        <span className="ml-auto whitespace-nowrap text-sm font-semibold text-slate-900">{fmtAmount(deal.amount)}</span>
      </div>
      {deal.cargo && <div className="mt-1 text-sm text-slate-500">{deal.cargo}</div>}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge className={status.badge}>{status.label}</Badge>
        {deal.dealDate && <span className="text-xs text-slate-500">{deal.dealDate}</span>}
        {deal.notes && <span className="min-w-0 basis-full truncate text-xs text-slate-400">{deal.notes}</span>}
      </div>
      <div className="mt-2 flex justify-end gap-1">
        <Button
          variant="ghost"
          className="h-11 px-3 text-slate-500 hover:text-slate-900"
          onClick={onEdit}
          aria-label={`Изменить сделку ${deal.route || 'без маршрута'}`}
        >
          <Pencil aria-hidden />
          Изменить
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" className="h-11 px-3 text-slate-500 hover:text-red-600" aria-label={`Удалить сделку ${deal.route || 'без маршрута'}`}>
              <Trash2 aria-hidden />
              Удалить
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Удалить сделку?</AlertDialogTitle>
              <AlertDialogDescription>
                {`«${deal.route || 'без маршрута'}» — запись о сделке будет удалена безвозвратно.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Отмена</AlertDialogCancel>
              <AlertDialogAction onClick={onDelete}>Удалить</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  )
}

/** Гиперссылка на нужный блок платформы: текстовая кнопка-ссылка с иконкой */
function BlockLink({ icon: Icon, label, title, onClick }: {
  icon: ComponentType<{ className?: string }>
  label: string
  title: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 transition-colors hover:bg-blue-50 hover:text-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-200"
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {label}
    </button>
  )
}

/** Куда ведёт проверка «катались ли»: гиперссылки на блоки собственного транспорта */
const RIDING_LABEL: Record<string, string> = {
  atiDeals: 'сделки ATI.SU',
  orders: 'заказы',
  drivers: 'водители',
}


/** Карточка контакта: шапка кликабельна и раскрывает блок сделок; ниже — сверка
 *  «катались ли» и гиперссылки в нужные блоки раздела собственного транспорта */
function ContactCard({ contact, expanded, onToggle, onEdit, onAddDeal, onEditDeal, onDeleteContact, onDeleteDeal, riding, canNavigate, onNavigate }: {
  contact: ContactDTO
  expanded: boolean
  onToggle: () => void
  onEdit: () => void
  onAddDeal: () => void
  onEditDeal: (deal: DealDTO) => void
  onDeleteContact: () => void
  onDeleteDeal: (deal: DealDTO) => void
  /** сверка с разделом собственного транспорта (null — раздел недоступен) */
  riding: RidingStat | null
  /** можно ли уходить гиперссылками в разделы платформы */
  canNavigate: boolean
  /** переход в нужный блок (ATI.SU, заказы, планирование, мониторинг) */
  onNavigate: (tab: TabKey, opts?: { filters?: Record<string, string> }) => void
}) {
  const kind = KIND_META[contact.kind] ?? KIND_META.other
  return (
    <Card className="border-slate-200 shadow-sm transition-shadow hover:shadow-md">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            aria-label={`Контакт ${contact.name}${contact.dealsTotal > 0 ? `, сделок ${contact.dealsTotal}` : ''}`}
            onClick={onToggle}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onToggle()
              }
            }}
            className="min-w-0 flex-1 cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold leading-snug text-slate-900">{contact.name}</span>
              <Badge className={kind.badge}>{kind.label}</Badge>
              <ChevronDown
                aria-hidden
                className={`ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
              />
            </div>
            {contact.company && (
              <div className="mt-0.5 truncate text-sm text-slate-500">
                {contact.company}
                {contact.companyInn ? <span className="ml-1 font-mono text-xs text-slate-400" title="ИНН организации — реквизит из DaData, сохранён в карточке компании">· ИНН {contact.companyInn}</span> : null}
              </div>
            )}
          </div>
          <div className="flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-11 text-slate-500 hover:text-slate-900"
              onClick={onEdit}
              aria-label={`Изменить контакт ${contact.name}`}
              title="Изменить"
            >
              <Pencil aria-hidden />
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 text-slate-500 hover:text-red-600"
                  aria-label={`Удалить контакт ${contact.name}`}
                  title="Удалить"
                >
                  <Trash2 aria-hidden />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Удалить контакт?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {`«${contact.name}» и все его сделки (${contact.dealsTotal}) будут удалены безвозвратно.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Отмена</AlertDialogCancel>
                  <AlertDialogAction onClick={onDeleteContact}>Удалить</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Phone aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
            {contact.phone ? <span className="truncate">{contact.phone}</span> : <span className="text-slate-400">телефон не указан</span>}
          </span>
          <RatingStars rating={contact.rating} />
        </div>

        {contact.notes && <p className="mt-2 line-clamp-2 text-sm text-slate-500">{contact.notes}</p>}

        <div className="mt-2 text-sm text-slate-600">{`Сделок: ${contact.dealsTotal} · заключено ${contact.dealsDone}`}</div>

        {riding && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="font-medium text-slate-500">Проверка: катались —</span>
            {ridingTotal(riding) > 0 ? (
              <Badge className="border-emerald-200 bg-emerald-50 text-emerald-700" title="Сверка с разделом собственного транспорта: сделки ATI.SU, заказы и рейсы, где фигурирует этот контакт">
                {[
                  riding.atiDeals > 0 ? `${riding.atiDeals} ${RIDING_LABEL.atiDeals}` : '',
                  riding.orders > 0 ? `${riding.orders} ${RIDING_LABEL.orders}` : '',
                  riding.drivers > 0 ? `${riding.drivers} ${RIDING_LABEL.drivers}` : '',
                ].filter(Boolean).join(' · ')}
              </Badge>
            ) : (
              <Badge className="border-slate-200 bg-slate-100 text-slate-500" title="В разделе собственного транспорта ни одной совпадающей сделки, заказа или рейса">не катались — записей нет</Badge>
            )}
          </div>
        )}

        {canNavigate && (
          <div className="mt-1.5 flex flex-wrap gap-0.5">
            <BlockLink
              icon={Gavel}
              label="ATI.SU"
              title="Открыть список сделок биржи в «Распределении и поиске обратных рейсов» — заказы, по которым грузовладелец принял встречное предложение"
              onClick={() => onNavigate('own-requests', { filters: { view: 'atisu' } })}
            />
            <BlockLink
              icon={ClipboardList}
              label="Заказы"
              title="Открыть рабочие заказы парка с поиском по этому контакту"
              onClick={() => onNavigate('own-requests', { filters: { q: [contact.name, contact.company].filter(Boolean).join(' ') } })}
            />
            <BlockLink
              icon={CalendarDays}
              label="Исполнение рейсов"
              title="Открыть ленту исполнения рейсов парка: стадии от назначения состава до закрытия"
              onClick={() => onNavigate('own-planning')}
            />
            <BlockLink
              icon={Radar}
              label="Мониторинг"
              title="Открыть мониторинг: где едут машины, треки и движение водителей с мобильного приложения — подвкладка «Распределения и поиска обратных рейсов»"
              onClick={() => onNavigate('own-requests', { filters: { view: 'monitor' } })}
            />
          </div>
        )}

        {expanded && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            {riding && riding.rows.length > 0 && (
              <div className="mb-3 rounded-lg border border-emerald-100 bg-emerald-50/60 p-2.5">
                <div className="text-xs font-semibold text-emerald-800">Катались — совпадения в разделе</div>
                <ul className="mt-1 space-y-0.5">
                  {riding.rows.slice(0, 6).map((r) => (
                    <li key={r} className="text-xs text-emerald-900/80">{r}</li>
                  ))}
                  {riding.rows.length > 6 && (
                    <li className="text-xs text-emerald-700">…и ещё {riding.rows.length - 6}</li>
                  )}
                </ul>
                {/* Где катались: карта маршрутов совпадений — точки и дуги,
                    в раскрывающейся карточке контакта там, где место карте */}
                {riding.routes.length > 0 && (() => {
                  const byLabel = new Map<string, MiniPoint>()
                  const missing = new Set<string>()
                  const addPt = (raw: string, icon: string, color: string, sub: string) => {
                    const geo = resolveGeoPoint(raw)
                    if (!geo) {
                      if (raw) missing.add(raw)
                      return null
                    }
                    if (byLabel.has(geo.label)) return `p-${geo.label}`
                    byLabel.set(geo.label, {
                      id: `p-${geo.label}`, lat: geo.lat, lng: geo.lng, label: geo.label,
                      color, icon, title: geo.label, subtitle: sub, rows: [sub],
                    })
                    return `p-${geo.label}`
                  }
                  const flows: { id: string; fromId: string; toId: string; color: string; count?: number; dashed?: boolean; title?: string }[] = []
                  for (const r of riding.routes) {
                    const fromId = addPt(r.from, 'П', '#2563eb', `откуда · ${r.label}`)
                    const toId = addPt(r.to, 'В', '#0d9488', `куда · ${r.label}`)
                    if (fromId && toId && fromId !== toId) {
                      flows.push({ id: `f-${r.from}-${r.to}`, fromId, toId, color: '#059669', count: 1, dashed: true, title: r.label })
                    }
                  }
                  const pts = [...byLabel.values()]
                  if (pts.length === 0) return null
                  return (
                    <div className="mt-2">
                      <PointsMiniMap points={pts} flows={flows} height={200} missing={[...missing]} />
                    </div>
                  )
                })()}
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-700">Сделки</span>
              <Button variant="outline" className="h-11 px-3" onClick={onAddDeal}>
                <Plus aria-hidden />
                Сделка
              </Button>
            </div>
            {contact.deals.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">Сделок пока нет — добавьте первую</p>
            ) : (
              <div className={`mt-2 max-h-96 space-y-2 overflow-y-auto pr-1 ${THIN_SCROLL}`}>
                {contact.deals.map((deal) => (
                  <DealRow key={deal.id} deal={deal} onEdit={() => onEditDeal(deal)} onDelete={() => onDeleteDeal(deal)} />
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ——— раздел ———

export default function ContactsMemoryTab({ liveTick, onNavigate }: TabProps) {
  const { toast } = useToast()
  const can = useCan()
  const canOwn = OWN_PERMS.some((k) => can(k))
  const [contacts, setContacts] = useState<ContactDTO[]>([])
  const [stats, setStats] = useState<ContactsResponse['stats']>({ total: 0, done: 0, talks: 0, refused: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // раздел собственного транспорта — для проверки «катались ли»: сделки ATI.SU,
  // заказы и водители парка; без права на раздел проверка просто не показывается
  const [own, setOwn] = useState<StateResponse | null>(null)

  const [contactDialog, setContactDialog] = useState<{ open: boolean; edit: ContactDTO | null }>({ open: false, edit: null })
  const [contactForm, setContactForm] = useState<ContactForm>(EMPTY_CONTACT)
  const [dealDialog, setDealDialog] = useState<{ open: boolean; contactId: string; edit: DealDTO | null }>({
    open: false,
    contactId: '',
    edit: null,
  })
  const [dealForm, setDealForm] = useState<DealForm>(EMPTY_DEAL)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<ContactsResponse>('/api/contacts')
      setContacts(data.contacts)
      setStats(data.stats)
      setError(null)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [])

  // раздел собственного транспорта для проверки «катались ли» — тихо, без спиннера:
  // недоступен раздел — проверка не показывается, тетрадь работает как раньше
  const loadOwn = useCallback(async () => {
    if (!canOwn) return
    try {
      const res = await authFetch('/api/state')
      if (res.ok) setOwn(await res.json())
    } catch {
      /* раздел недоступен — проверка не показывается */
    }
  }, [canOwn])

  // первая загрузка + живое окно: события платформы догружают тетрадь мгновенно,
  // интервальная страховка — каждые 30 секунд; кнопка «Обновить» не нужна
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    void loadOwn()
  }, [loadOwn])
  useLiveTab(() => { void load(); void loadOwn() }, liveTick, 30_000)

  // сверка «катались ли» для каждого контакта — пересчитывается при новых контактах/данных раздела
  const ridingBy = useMemo(() => {
    const map = new Map<string, RidingStat>()
    if (!own) return map
    for (const c of contacts) map.set(c.id, ridingOf(c, own))
    return map
  }, [contacts, own])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return contacts.filter((c) => {
      if (kindFilter !== 'all' && c.kind !== kindFilter) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q)
        || c.company.toLowerCase().includes(q)
        || c.phone.toLowerCase().includes(q)
        || c.deals.some((d) => d.route.toLowerCase().includes(q))
      )
    })
  }, [contacts, search, kindFilter])

  function openContact(edit: ContactDTO | null) {
    setContactForm(
      edit
        ? {
            name: edit.name,
            company: edit.company,
            companyInn: edit.companyInn ?? '',
            kind: edit.kind,
            phone: edit.phone,
            email: edit.email,
            atiRef: edit.atiRef ?? '',
            rating: edit.rating,
            notes: edit.notes,
          }
        : { ...EMPTY_CONTACT },
    )
    setContactDialog({ open: true, edit })
  }

  function openDeal(contactId: string, edit: DealDTO | null) {
    setDealForm(
      edit
        ? {
            direction: edit.direction,
            route: edit.route,
            cargo: edit.cargo,
            amount: edit.amount === null ? '' : String(edit.amount),
            status: edit.status,
            dealDate: edit.dealDate ?? '',
            notes: edit.notes,
          }
        : { ...EMPTY_DEAL },
    )
    setDealDialog({ open: true, contactId, edit })
  }

  async function submitContact() {
    const name = contactForm.name.trim()
    if (!name) {
      toast({ title: 'Укажите имя контакта', variant: 'destructive' })
      return
    }
    // телефон обязателен и должен быть набран полностью (11 цифр в маске)
    const phone = contactForm.phone.trim()
    if (!isPhoneComplete(phone)) {
      toast({ title: 'Телефон обязателен', description: 'Наберите номер полностью по маске: +7 (900) 000-00-00', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      const payload = { ...contactForm, name, phone, companyInn: contactForm.companyInn.trim(), atiRef: contactForm.atiRef.trim() || null }
      if (contactDialog.edit) {
        await apiFetch(`/api/contacts/${contactDialog.edit.id}`, { method: 'PATCH', body: JSON.stringify(payload) })
      } else {
        await apiFetch('/api/contacts', { method: 'POST', body: JSON.stringify(payload) })
      }
      toast({ title: 'Контакт сохранён' })
      setContactDialog({ open: false, edit: null })
      await load()
    } catch (e) {
      toast({ title: `Не удалось сохранить: ${errMsg(e)}`, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function submitDeal() {
    const amountRaw = dealForm.amount.trim()
    let amount: number | null = null
    if (amountRaw !== '') {
      const n = Number(amountRaw.replace(',', '.'))
      if (!Number.isFinite(n)) {
        toast({ title: 'Сумма должна быть числом', variant: 'destructive' })
        return
      }
      amount = n
    }
    setSaving(true)
    try {
      const payload = {
        direction: dealForm.direction,
        route: dealForm.route,
        cargo: dealForm.cargo,
        amount,
        status: dealForm.status,
        dealDate: dealForm.dealDate.trim() || null,
        notes: dealForm.notes,
      }
      if (dealDialog.edit) {
        await apiFetch(`/api/deals/${dealDialog.edit.id}`, { method: 'PATCH', body: JSON.stringify(payload) })
      } else {
        await apiFetch(`/api/contacts/${dealDialog.contactId}/deals`, { method: 'POST', body: JSON.stringify(payload) })
      }
      toast({ title: 'Сделка сохранена' })
      setDealDialog((s) => ({ ...s, open: false }))
      await load()
    } catch (e) {
      toast({ title: `Не удалось сохранить: ${errMsg(e)}`, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  async function removeContact(contact: ContactDTO) {
    try {
      await apiFetch(`/api/contacts/${contact.id}`, { method: 'DELETE' })
      toast({ title: 'Контакт удалён' })
      await load()
    } catch (e) {
      toast({ title: `Не удалось удалить: ${errMsg(e)}`, variant: 'destructive' })
    }
  }

  async function removeDeal(deal: DealDTO) {
    try {
      await apiFetch(`/api/deals/${deal.id}`, { method: 'DELETE' })
      toast({ title: 'Сделка удалена' })
      await load()
    } catch (e) {
      toast({ title: `Не удалось удалить: ${errMsg(e)}`, variant: 'destructive' })
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Контур «Память контактов» в «Справочниках» (переехала из контура
          собственного транспорта, где была подвкладкой): над контуром — общий
          переключатель справочника, здесь — компактная строка тетради
          с инструментами, без отдельного SectionHeader */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <BookUser className="h-4 w-4 text-slate-400" aria-hidden />
          Память контактов
        </div>
        <div className="min-w-0 flex-1 text-xs leading-snug text-slate-500" title="Рабочая тетрадь: с кем работали и какие сделки заключались — перевозчики, грузовладельцы, водители и менеджеры биржи, включая тех, с кем не сложилось. В каждой карточке — проверка «катались ли»: сверка с заказами, сделками биржи и рейсами парка.">
          с кем работали и какие сделки заключались — в каждой карточке проверка «катались ли» и гиперссылки в рабочие разделы парка
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* загрузка и выгрузка рабочей тетради: свой шаблон (Task: загрузка/выгрузка) */}
          <IoButtons dataset="contacts" importable onDone={() => void load()} />
        </div>
      </div>

      {loading ? (
        <LoadingBlock label="Загружаем рабочую тетрадь…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard
              icon={<BookUser aria-hidden className="h-5 w-5" />}
              label="Контактов"
              value={stats.total}
              hint="Все, с кем хотя бы разговаривали по сделке — включая «отказных»"
            />
            <KpiCard
              icon={<Handshake aria-hidden className="h-5 w-5" />}
              label="Сделок заключено"
              value={stats.done}
              tone="green"
              hint="Заключённые и выполненные сделки по всем контактам"
            />
            <KpiCard
              icon={<Phone aria-hidden className="h-5 w-5" />}
              label="В переговорах"
              value={stats.talks}
              tone="amber"
              hint="Сделки, по которым переговоры ещё идут"
            />
            <KpiCard
              icon={<XCircle aria-hidden className="h-5 w-5" />}
              label="Отказов"
              value={stats.refused}
              hint="Отказались от сотрудничества — не звонить повторно в пустоту"
            />
          </div>

          {/* панель управления: поиск, фильтр типа, обновление и новый контакт */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative min-w-0 flex-1">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Имя, компания, телефон, маршрут…"
                    aria-label="Поиск по контактам"
                    className="h-11 pl-10"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button className="h-11 flex-1 sm:flex-none" onClick={() => openContact(null)}>
                    <Plus aria-hidden />
                    Контакт
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Фильтр по типу контакта">
                {KIND_FILTERS.map((f) => (
                  <Chip key={f.value} active={kindFilter === f.value} onClick={() => setKindFilter(f.value)}>
                    {f.label}
                  </Chip>
                ))}
              </div>
            </CardContent>
          </Card>

          {error ? (
            <ErrorBlock message={error} onRetry={() => void load()} />
          ) : contacts.length === 0 ? (
            <EmptyState
              icon={<BookUser aria-hidden className="h-10 w-10" />}
              title="Контактов пока нет — добавьте первого"
              hint="Память контактов хранит всех, с кем работали: перевозчиков, грузовладельцев и водителей. Заведите первую запись кнопкой «Контакт»."
            />
          ) : visible.length === 0 ? (
            <EmptyState
              title="Ничего не найдено"
              hint="Измените поисковый запрос или фильтр типа — возможно, контакт записан под другим именем."
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((contact) => (
                <ContactCard
                  key={contact.id}
                  contact={contact}
                  expanded={expanded[contact.id] ?? false}
                  onToggle={() => setExpanded((s) => ({ ...s, [contact.id]: !(s[contact.id] ?? false) }))}
                  onEdit={() => openContact(contact)}
                  onAddDeal={() => openDeal(contact.id, null)}
                  onEditDeal={(deal) => openDeal(contact.id, deal)}
                  onDeleteContact={() => void removeContact(contact)}
                  onDeleteDeal={(deal) => void removeDeal(deal)}
                  riding={own ? ridingBy.get(contact.id) ?? null : null}
                  canNavigate={canOwn}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* диалог «Новый контакт» / «Изменить контакт» */}
      <Dialog open={contactDialog.open} onOpenChange={(open) => setContactDialog((s) => ({ ...s, open }))}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>{contactDialog.edit ? 'Изменить контакт' : 'Новый контакт'}</DialogTitle>
            <DialogDescription>
              {contactDialog.edit
                ? 'Правка записи рабочей тетради — имя должно быть заполнено.'
                : 'Запишите, с кем работали: тип, контакты и чем запомнился — чтобы не звонить повторно в пустоту.'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-5">
          {/* Поля — по экрану в две колонки (не в ряд подряд): короткие рядом,
              широкие (тип, рейтинг, заметка) — на всю ширину */}
          <div className="mx-auto grid w-full max-w-3xl gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="contact-name">Имя *</Label>
              <Input
                id="contact-name"
                className="h-11"
                value={contactForm.name}
                onChange={(e) => setContactForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="ФИО или имя контактного лица"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="contact-company">Компания</Label>
              <PartySelect
                id="contact-company"
                value={contactForm.company}
                onChange={(v) => setContactForm((f) => ({ ...f, company: v }))}
                onPick={(p) => setContactForm((f) => ({ ...f, companyInn: p.inn || f.companyInn }))}
                placeholder="Организация — или ИНН (поиск по DaData)"
                ariaLabel="Компания контакта"
              />
              {contactForm.companyInn && (
                <p className="font-mono text-[11px] text-slate-500" title="ИНН организации — реквизит из DaData, сохраняется в карточке компании контакта">
                  ИНН {contactForm.companyInn}
                </p>
              )}
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label>Тип</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Тип контакта">
                {(['carrier', 'shipper', 'driver', 'other'] as const).map((k) => (
                  <Chip key={k} active={contactForm.kind === k} onClick={() => setContactForm((f) => ({ ...f, kind: k }))}>
                    {KIND_META[k].label}
                  </Chip>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="contact-phone" className="flex items-center gap-1">
                  Телефон <span className="text-red-500" aria-hidden>*</span>
                </Label>
                <PhoneInput
                  id="contact-phone"
                  className="h-11"
                  value={contactForm.phone}
                  onChange={(v) => setContactForm((f) => ({ ...f, phone: v }))}
                  ariaLabel="Телефон контакта"
                  invalid={contactForm.phone !== '' && !isPhoneComplete(contactForm.phone)}
                />
                {contactForm.phone !== '' && !isPhoneComplete(contactForm.phone) && (
                  <p className="text-[11px] text-red-600">Наберите номер полностью — маска заполняется по длине</p>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="contact-email">Почта</Label>
                <Input
                  id="contact-email"
                  className="h-11"
                  inputMode="email"
                  value={contactForm.email}
                  onChange={(e) => setContactForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="name@company.ru"
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="contact-ati">Привязка к ATI.SU (номер груза/машины)</Label>
              <Input
                id="contact-ati"
                className="h-11"
                value={contactForm.atiRef}
                onChange={(e) => setContactForm((f) => ({ ...f, atiRef: e.target.value }))}
                placeholder="Например, 87123456"
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Рейтинг — как отработали вместе</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Рейтинг от 0 до 5">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setContactForm((f) => ({ ...f, rating: n }))}
                    aria-pressed={contactForm.rating === n}
                    aria-label={`Рейтинг ${n} из 5`}
                    className={`inline-flex h-11 w-11 items-center justify-center rounded-md border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                      contactForm.rating === n
                        ? 'border-amber-500 bg-amber-50 text-amber-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="contact-notes">Заметка</Label>
              <Textarea
                id="contact-notes"
                value={contactForm.notes}
                onChange={(e) => setContactForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Чем запомнился: возит аккуратно, платит в срок…"
              />
            </div>
          </div>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" className="h-11" onClick={() => setContactDialog({ open: false, edit: null })}>
              Отмена
            </Button>
            <Button className="h-11" onClick={() => void submitContact()} disabled={saving}>
              {saving && <Loader2 aria-hidden className="animate-spin" />}
              Сохранить
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* диалог «Новая сделка» / «Изменить сделку» */}
      <Dialog open={dealDialog.open} onOpenChange={(open) => setDealDialog((s) => ({ ...s, open }))}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>{dealDialog.edit ? 'Изменить сделку' : 'Новая сделка'}</DialogTitle>
            <DialogDescription>
              Что искали и на чём остановились — направление, маршрут, груз, сумма и статус.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-5">
          {/* Поля — по экрану в две колонки: направление/статус/заметка —
              на всю ширину, маршрут и груз — рядом */}
          <div className="mx-auto grid w-full max-w-3xl gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label>Направление</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Направление сделки">
                <Chip active={dealForm.direction === 'load'} onClick={() => setDealForm((f) => ({ ...f, direction: 'load' }))}>
                  Груз — нашли груз
                </Chip>
                <Chip active={dealForm.direction === 'truck'} onClick={() => setDealForm((f) => ({ ...f, direction: 'truck' }))}>
                  Машина — нашли перевозчика
                </Chip>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deal-route">Маршрут</Label>
              <Input
                id="deal-route"
                className="h-11"
                value={dealForm.route}
                onChange={(e) => setDealForm((f) => ({ ...f, route: e.target.value }))}
                placeholder="Скопин → Ростов-на-Дону"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="deal-cargo">Груз</Label>
              <Input
                id="deal-cargo"
                className="h-11"
                value={dealForm.cargo}
                onChange={(e) => setDealForm((f) => ({ ...f, cargo: e.target.value }))}
                placeholder="Что возили или что искали"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="deal-amount">Сумма, ₽</Label>
                <Input
                  id="deal-amount"
                  className="h-11"
                  inputMode="decimal"
                  value={dealForm.amount}
                  onChange={(e) => setDealForm((f) => ({ ...f, amount: e.target.value }))}
                  placeholder="Например, 125000"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="deal-date">Дата</Label>
                <Input
                  id="deal-date"
                  className="h-11"
                  value={dealForm.dealDate}
                  onChange={(e) => setDealForm((f) => ({ ...f, dealDate: e.target.value }))}
                  placeholder="ДД.ММ.ГГГГ"
                />
              </div>
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label>Статус</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Статус сделки">
                {(['talks', 'done', 'refuse', 'lost'] as const).map((s) => (
                  <Chip key={s} active={dealForm.status === s} onClick={() => setDealForm((f) => ({ ...f, status: s }))}>
                    {STATUS_META[s].label}
                  </Chip>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="deal-notes">Заметка</Label>
              <Textarea
                id="deal-notes"
                value={dealForm.notes}
                onChange={(e) => setDealForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Условия и нюансы"
              />
            </div>
          </div>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" className="h-11" onClick={() => setDealDialog((s) => ({ ...s, open: false }))}>
              Отмена
            </Button>
            <Button className="h-11" onClick={() => void submitDeal()} disabled={saving}>
              {saving && <Loader2 aria-hidden className="animate-spin" />}
              Сохранить
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
