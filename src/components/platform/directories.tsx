'use client'

/**
 * «Справочники» — ЕДИНЫЙ справочник платформы (без вариаций):
 *  «Собственный парк АЭМЗ» — водители, тягачи и прицепы завода (данные
 *  диспетчерской, /api/state — живые, как во всём собственном транспорте);
 *  «Привлечённый транспорт» — кадры и техника перевозчиков: логисту — весь
 *  парк, перевозчику — только свой; «Память контактов» — рабочая тетрадь
 *  логиста (переехала сюда из контура собственного транспорта): с кем
 *  работали, какие сделки заключались, проверка «катались ли». Все три
 *  контура живут в одном разделе с одним переключателем; выбор
 *  запоминается. Раздел видно по правам: справочники привлечённого
 *  транспорта — section:directory, собственный парк — section:ownDirectory
 *  (перевозчику парк АЭМЗ не положен по определению), тетрадь — section:contacts.
 *
 * Раздел «Привлечённый транспорт»: ровно три раздела (водители, тягачи, прицепы),
 * каждый открывается на весь экран с табличным списком и фильтрами. На главной
 * странице — сводка «Кадры и техника»: кто и когда добавлен, что истекает.
 * Справочник грузов — внутренняя сущность платформы: в интерфейсе не
 * показывается, доступен только через API (для заявок). Отдельного раздела
 * «Перевозчики» больше нет — парк фильтруется по перевозчику внутри раздела.
 * Логисту внизу — «Компании-исполнители»: роль компании (перевозчик или экспедитор)
 * определяет договорной документ рейса в «Подписать ЭДО».
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookUser,
  Building2,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Truck,
  User,
  Users,
  Wrench,
} from 'lucide-react'
import {
  ErrorBlock, ExpiryBadge, InfoTip, LoadingBlock, SectionHeader, StatusDot, type TabKey, type TabProps,
} from '@/components/platform/common'
import ContactsMemoryTab from '@/components/platform/contacts-memory'
import { DocumentPreviewModal, ZoomableThumb } from '@/components/platform/document-preview'
import { IoButtons } from '@/components/platform/io-buttons'
import { PartySelect } from '@/components/platform/party-select'
import { useCan } from '@/components/platform/perms'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { api, secureFileUrl } from '@/lib/api'
import { expiryInfo, rowTint, worseState, type ExpiryState } from '@/lib/expiry'
import type {
  CarrierDTO, DirectoryPhotoDTO, DriverDTO, ExecutorRole, OwnershipType, TrailerDTO, TruckDTO,
} from '@/lib/types'
import { authFetch } from '@/lib/kontur/session-token'
import { DirectoriesPanel } from '@/components/kontur/proto/DirectoriesPanel'
import type { StateResponse } from '@/lib/kontur/client-types'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

type Kind = 'driver' | 'truck' | 'trailer'

type SectionKind = 'drivers' | 'trucks' | 'trailers'

interface FieldDef {
  key: string
  label: string
  placeholder?: string
}

const FORM_FIELDS: Record<Kind, FieldDef[]> = {
  driver: [
    { key: 'fullName', label: 'ФИО', placeholder: 'Смирнов Олег Викторович' },
    { key: 'birthDate', label: 'Дата рождения', placeholder: '11.03.1993' },
    { key: 'passport', label: 'Паспорт (серия и номер)', placeholder: '52 07 123456' },
  ],
  truck: [
    { key: 'brand', label: 'Марка', placeholder: 'MAN TGX' },
    { key: 'plate', label: 'Госномер', placeholder: 'А321ВС777' },
    { key: 'vin', label: 'VIN', placeholder: '17 символов' },
    { key: 'sts', label: 'СТС', placeholder: '99 00 123456' },
    { key: 'techTill', label: 'Техосмотр до', placeholder: 'ДД.ММ.ГГГГ' },
    { key: 'owner', label: 'Собственник', placeholder: 'ООО «КубаньТрансЛогистик»' },
  ],
  trailer: [
    { key: 'plate', label: 'Госномер', placeholder: 'АВ123777' },
    { key: 'type', label: 'Тип', placeholder: 'Полуприцеп тент' },
    { key: 'sts', label: 'СТС', placeholder: '99 00 123457' },
    { key: 'techTill', label: 'Техосмотр до', placeholder: 'ДД.ММ.ГГГГ' },
    { key: 'owner', label: 'Собственник', placeholder: 'ООО «КубаньТрансЛогистик» или ИП Иванов И.И.' },
  ],
}

const KIND_TITLES: Record<Kind, string> = {
  driver: 'Водители',
  truck: 'Тягачи (ТС)',
  trailer: 'Прицепы',
}

/** Плитки разделов на странице «Справочники» */
const SECTIONS: { key: SectionKind; kind: Kind; icon: typeof User; hint: string }[] = [
  { key: 'drivers', kind: 'driver', icon: User, hint: 'ФИО и паспорта' },
  { key: 'trucks', kind: 'truck', icon: Truck, hint: 'Марки, госномера, СТС, техосмотр' },
  { key: 'trailers', kind: 'trailer', icon: Wrench, hint: 'Типы, госномера, СТС, собственник' },
]

// ——— принадлежность записи справочника (Task 62): собственный парк / наёмный / аренда-лизинг ———

/** Подписи бейджа «Принадлежность» */
const OWNERSHIP_LABEL: Record<OwnershipType, string> = {
  OWNED: 'Собственный парк',
  HIRED: 'Наёмный',
  LEASE: 'Аренда · Лизинг',
}

/** Ячейка «Принадлежность»: тип обычным текстом + собственник; для аренды/лизинга — строка договора (Task 62).
 *  Для тягачей/прицепов имя собственника не дублируем — оно видно в колонке «Собственник» */
function OwnershipCell({ type, owner, contract, hideOwner = false }: { type: OwnershipType; owner: string; contract: string; hideOwner?: boolean }) {
  const showOwner = !hideOwner && owner !== '' && owner !== '—'
  const showContract = type === 'LEASE' && contract !== '' && contract !== '—'
  return (
    <TableCell className="max-w-[210px]">
      <div className="text-sm text-slate-700">{OWNERSHIP_LABEL[type]}</div>
      {showOwner && <div className="mt-1 truncate text-xs text-slate-500" title={owner}>{owner}</div>}
      {showContract && (
        <div className="truncate text-[11px] text-slate-400" title={`Договор-основание: ${contract}`}>{contract}</div>
      )}
    </TableCell>
  )
}

// ——— окно «Прикрепленные документы»: слоты документов записи со статусами (Task 62) ———

/** Ожидаемый скан записи: подпись + ключ даты срока (для статуса без загруженного файла) */
interface PhotoSlot {
  label: string
  expiryKey?: 'techTill'
}

const PHOTO_SLOTS: Record<Kind, PhotoSlot[]> = {
  driver: [
    { label: 'Паспорт: стр. с фото' },
    { label: 'Паспорт: регистрация' },
  ],
  truck: [
    { label: 'СТС тягача' },
    { label: 'Техосмотр (диагностическая карта)', expiryKey: 'techTill' },
  ],
  trailer: [
    { label: 'СТС прицепа' },
    { label: 'Техосмотр (диагностическая карта)', expiryKey: 'techTill' },
  ],
}

/** Бейдж статуса документа: иконка + подпись + классы */
/** Статус слота документа точкой и словом: цветной текст — только у того, что требует действия */
interface SlotStatus {
  label: string
  dot: string
  tone?: 'warning' | 'danger'
}

const STATUS_LOADED: SlotStatus = { label: 'Загружен', dot: 'bg-emerald-500' }
const STATUS_MISSING: SlotStatus = { label: 'Отсутствует', dot: 'bg-slate-300' }
const STATUS_EXPIRED: SlotStatus = { label: 'Истекает срок', dot: 'bg-red-500', tone: 'danger' }
const STATUS_EXPIRING: SlotStatus = { label: 'Истекает срок', dot: 'bg-amber-500', tone: 'warning' }
const STATUS_REVIEW: SlotStatus = { label: 'Требует проверки', dot: 'bg-amber-500', tone: 'warning' }

/** Статус слота документа: по скану (NEEDS_REVIEW) и сроку из карточки записи (Task 62) */
function slotStatus(photo: DirectoryPhotoDTO | undefined, expiryDate: string | undefined): SlotStatus {
  const info = expiryDate === undefined ? null : expiryInfo(expiryDate)
  if (photo) {
    // сначала скан: помеченный «требует проверки» важнее срока
    if (photo.status === 'NEEDS_REVIEW') return STATUS_REVIEW
    if (info?.state === 'expired') return STATUS_EXPIRED
    if (info?.state === 'warn' || info?.state === 'soon') return STATUS_EXPIRING
    return STATUS_LOADED
  }
  if (info) {
    if (info.state === 'expired') return STATUS_EXPIRED
    if (info.state === 'warn' || info.state === 'soon') return STATUS_EXPIRING
    if (info.state === 'none') return STATUS_MISSING
    return STATUS_LOADED
  }
  return STATUS_MISSING
}

/** Запись в блоке «Требуют внимания» */
interface ExpiryItem {
  key: string
  tab: SectionKind
  icon: typeof User
  title: string
  docLabel: string
  info: ReturnType<typeof expiryInfo>
  carrierName: string
}

/** Запись в сводке «Последние добавления» */
interface RecentAddition {
  key: string
  tab: SectionKind
  icon: typeof User
  title: string
  kindLabel: string
  carrierName: string
  createdAt: string
}

const fmtCreated = (iso: string): string =>
  new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Панель фильтров справочника: текстовый поиск + срок документов + доп. фильтры раздела */
function DirFilterBar({ query, onQuery, expiry, onExpiry, withExpiry, count, children, extraActive, onReset }: {
  query: string
  onQuery: (v: string) => void
  expiry: 'all' | 'soon' | 'expired'
  onExpiry: (v: 'all' | 'soon' | 'expired') => void
  withExpiry: boolean
  count?: string
  /** дополнительные фильтры раздела (перевозчик) */
  children?: ReactNode
  extraActive?: boolean
  onReset?: () => void
}) {
  const active = query.trim() !== '' || expiry !== 'all' || !!extraActive
  const reset = onReset ?? (() => { onQuery(''); onExpiry('all') })
  return (
    <div className="mb-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Поиск по справочнику…"
            className="h-9 pl-8"
            aria-label="Поиск по справочнику"
          />
        </div>
        {withExpiry && (
          <Select value={expiry} onValueChange={(v) => onExpiry(v as 'all' | 'soon' | 'expired')}>
            <SelectTrigger className="h-9 w-[200px]" aria-label="Фильтр по сроку документов">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все сроки документов</SelectItem>
              <SelectItem value="soon">Истекает (90 дней)</SelectItem>
              <SelectItem value="expired">Истёкшие документы</SelectItem>
            </SelectContent>
          </Select>
        )}
        {children}
        {active && (
          <Button size="sm" variant="ghost" className="h-9" onClick={reset}>
            Сбросить
          </Button>
        )}
        {count && <div className="ml-auto text-xs text-slate-500">{count}</div>}
      </div>
    </div>
  )
}

/** Где запоминается выбранный контур единого справочника */
const CONTOUR_KEY = 'aemz.directory.contour'
type DirectoryContour = 'attracted' | 'own' | 'contacts'

/** Единый справочник: один экран — оба парка и память контактов. Переключатель
 *  виден, когда доступны хотя бы два контура; иначе раздел сразу открывает
 *  единственный разрешённый. «Память контактов» (бывшая подвкладка раздела
 *  «Распределение и поиск обратных рейсов») — рабочая тетрадь: с кем работали
 *  и какие сделки заключались; прежние ссылки ?tab=own-contacts открывают
 *  контур напрямую. */
export default function DirectoriesTab(props: TabProps) {
  const can = useCan()
  const canAttracted = can('section:directory')
  const canOwn = can('section:ownDirectory')
  const canContacts = can('section:contacts')
  const [contour, setContourState] = useState<DirectoryContour>(() => {
    try {
      const saved = window.localStorage.getItem(CONTOUR_KEY)
      if (saved === 'own' || saved === 'attracted' || saved === 'contacts') return saved
    } catch { /* приватный режим — дефолт */ }
    return 'attracted'
  })
  // права загрузились/изменились: выбранный контур должен оставаться разрешённым.
  // Каноничный паттерн «корректировка при смене входа» (до коммита, без эффектов)
  const [permSnap, setPermSnap] = useState({ attracted: canAttracted, own: canOwn, contacts: canContacts })
  if (permSnap.attracted !== canAttracted || permSnap.own !== canOwn || permSnap.contacts !== canContacts) {
    setPermSnap({ attracted: canAttracted, own: canOwn, contacts: canContacts })
    if (contour === 'own' && !canOwn) setContourState(canAttracted ? 'attracted' : 'contacts')
    else if (contour === 'contacts' && !canContacts) setContourState(canAttracted ? 'attracted' : 'own')
    else if (contour === 'attracted' && !canAttracted) setContourState(canOwn ? 'own' : 'contacts')
  }
  const setContour = (c: DirectoryContour) => {
    setContourState(c)
    try { window.localStorage.setItem(CONTOUR_KEY, c) } catch { /* не критично */ }
  }

  const anySwitcher = (canAttracted ? 1 : 0) + (canOwn ? 1 : 0) + (canContacts ? 1 : 0) > 1
  const switcher = anySwitcher ? (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Контур справочника">
        {canOwn && (
          <button
            type="button"
            aria-pressed={contour === 'own'}
            onClick={() => setContour('own')}
            title="Водители, тягачи и прицепы собственного парка АЭМЗ — закрепления, ремонты и сроки документов"
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${contour === 'own' ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Truck className="h-3.5 w-3.5" aria-hidden />Собственный парк АЭМЗ
          </button>
        )}
        {canAttracted && (
          <button
            type="button"
            aria-pressed={contour === 'attracted'}
            onClick={() => setContour('attracted')}
            title="Водители и техника перевозчиков — привлечённый транспорт"
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${contour === 'attracted' ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden />Привлечённый транспорт
          </button>
        )}
        {canContacts && (
          <button
            type="button"
            aria-pressed={contour === 'contacts'}
            onClick={() => setContour('contacts')}
            title="Рабочая тетрадь: с кем работали и какие сделки заключались — перевозчики, грузовладельцы, менеджеры биржи; проверка «катались ли» по сделкам ATI.SU и заказам парка"
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors ${contour === 'contacts' ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <BookUser className="h-3.5 w-3.5" aria-hidden />Память контактов
          </button>
        )}
      </div>
      <InfoTip label="Единый справочник">
        Один справочник на всю платформу: оба парка и память контактов.
        Переключение запоминается — в следующий раз раздел откроется на том же
        выборе. Право «Справочники парка» открывает собственный парк АЭМЗ,
        «Справочники» — привлечённый транспорт, «Память контактов» — рабочую тетрадь.
      </InfoTip>
    </div>
  ) : null

  if (contour === 'own' && canOwn) {
    return (
      <div>
        {switcher}
        <OwnParkDirectory liveTick={props.liveTick} onNavigate={props.onNavigate} />
      </div>
    )
  }
  if (contour === 'contacts' && canContacts) {
    return (
      <div>
        {switcher}
        <ContactsMemoryTab {...props} />
      </div>
    )
  }
  return (
    <div>
      {switcher}
      <AttractedDirectories {...props} />
    </div>
  )
}

/** Раздел «Собственный парк АЭМЗ»: живые данные /api/state — шина WS и «пульс»
 *  платформы перечитывают их без перезагрузки, как в ленте «Исполнения рейсов» и «Мониторинге» */
function OwnParkDirectory({ liveTick, onNavigate }: { liveTick: number; onNavigate?: (tab: TabKey, opts?: { filters?: Record<string, string> }) => void }) {
  const [state, setState] = useState<StateResponse | null>(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/state')
      if (!res.ok) {
        const json = await res.json().catch(() => null)
        throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      }
      setState(await res.json())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Данные диспетчерской недоступны')
    }
  }, [])

  // живое окно: первичная загрузка + такты «пульса» платформы (WS + 15 с)
  useEffect(() => { void load() }, [load, reloadKey, liveTick])

  if (error) return <ErrorBlock message={error} onRetry={() => { setError(''); void load() }} />
  if (!state) return <LoadingBlock label="Загрузка парка АЭМЗ…" />
  return (
    <div>
      <SectionHeader eyebrow="Собственный транспорт" tone="emerald" title="Справочники парка" />
      <DirectoriesPanel state={state} onChanged={() => setReloadKey((k) => k + 1)} onNavigate={onNavigate} />
    </div>
  )
}

/** Раздел «Привлечённый транспорт»: кадры и техника перевозчиков */
function AttractedDirectories({ activeCarrierId, role, onNavigate, liveTick }: TabProps) {
  const { toast } = useToast()
  const [carriers, setCarriers] = useState<CarrierDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // открытый на весь экран раздел; null — сводка «Справочников»
  const [open, setOpen] = useState<SectionKind | null>(null)
  const [addKind, setAddKind] = useState<Kind | null>(null)
  const [editing, setEditing] = useState<{ kind: Kind; id: string } | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  // рассылка «Уведомить агента» по срокам документов техники (Task 108)
  const [notifying, setNotifying] = useState(false)
  const isLogist = role === 'logist'
  // персонал видит весь парк перевозчиков; правка записей — логист и владелец-перевозчик (Task 110)
  const isStaff = isLogist || role === 'admin'
  // права платформы (Task 111): ручное добавление — directory:addManual, правка строк —
  // directory:edit, рассылка агенту — notify:agent; нет права — функция не отображается
  // (сервер проверяет то же самое)
  const can = useCan()
  const canEditRows = can('directory:edit')
  // удаление записи справочника (снимок — в архив платформы, просмотр по доступу)
  const canDeleteRows = can('directory:delete')
  // ——— удаление записи: подтверждение с причиной — снимок уходит в архив ———
  const [del, setDel] = useState<{ kind: Kind; id: string; title: string } | null>(null)
  const [delReason, setDelReason] = useState('')
  const [deleting, setDeleting] = useState(false)
  // ——— фильтры справочника: текстовый поиск + срок документов + перевозчик (логисту) ———
  const [dirQuery, setDirQuery] = useState('')
  const [dirExpiry, setDirExpiry] = useState<'all' | 'soon' | 'expired'>('all')
  const [dirCarrier, setDirCarrier] = useState('all')
  // принадлежность записи: собственный парк / наёмный / аренда-лизинг (Task 62)
  const [dirOwnership, setDirOwnership] = useState<'all' | OwnershipType>('all')
  // переход «Открыть» из блока «Сроки документов»: открыть раздел, снять фильтры
  // и подсветить конкретную запись (attention-flash), прокрутив её в центр экрана
  const [flashRow, setFlashRow] = useState<{ id: string; ts: number } | null>(null)

  // подсветка записи после перехода: прокрутка к строке и мягкое затухание (~3,3 с,
  // как у чипов «Требуют внимания» в разделах парка)
  useEffect(() => {
    if (!flashRow) return
    const scrollTimer = window.setTimeout(() => {
      document.getElementById(`dir-row-${flashRow.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 120)
    const clearTimer = window.setTimeout(() => setFlashRow(null), 3300)
    return () => { window.clearTimeout(scrollTimer); window.clearTimeout(clearTimer) }
  }, [flashRow])
  // ——— модальное окно «Прикрепленные документы» (Task 54 + статусы Task 62) ———
  const [photoView, setPhotoView] = useState<{
    kind: Kind; id: string; title: string; expiry?: { techTill?: string }
  } | null>(null)
  const [photoList, setPhotoList] = useState<DirectoryPhotoDTO[] | null>(null)
  const [photoLoading, setPhotoLoading] = useState(false)
  // полноразмерный просмотр документа: поворот, зум, скачивание (Task 62)
  const [preview, setPreview] = useState<{ src: string; title: string; fileName: string; downloadUrl: string } | null>(null)
  // отмеченные водители для нейропроверки паспорта («На проверку»): справочник
  // наполняется любым способом без проверки, но окончательно выбрать водителя в
  // рейс нельзя — переход в «Проверка документов» → «Водители» с предвыбором
  const [verifySel, setVerifySel] = useState<Set<string>>(new Set())

  // открытие окна фото: подтягиваем загруженные и проверенные документы записи
  useEffect(() => {
    if (!photoView) return
    let cancelled = false
    setPhotoList(null)
    setPhotoLoading(true)
    api.directoryPhotos(photoView.kind, photoView.id)
      .then((res) => { if (!cancelled) setPhotoList(res.photos) })
      .catch(() => { if (!cancelled) setPhotoList([]) })
      .finally(() => { if (!cancelled) setPhotoLoading(false) })
    return () => { cancelled = true }
  }, [photoView])

  // ——— удаление скана из окна документов (право directory:edit) ———
  const [photoDeleting, setPhotoDeleting] = useState<string | null>(null)
  const removePhoto = async (photoId: string, label: string) => {
    if (!photoView) return
    setPhotoDeleting(photoId)
    try {
      await api.deleteDirectoryPhoto(photoView.kind, photoView.id, photoId)
      setPhotoList((prev) => (prev ? prev.filter((p) => p.id !== photoId) : prev))
      toast({ title: 'Скан удалён', description: `${label} — слот освобождён, можно загрузить документ заново` })
    } catch (e) {
      toast({ title: 'Не удалось удалить скан', description: e instanceof Error ? e.message : 'Повторите попытку', variant: 'destructive' })
    } finally {
      setPhotoDeleting(null)
    }
  }

  // удаление записи справочника: снимок в архив, запись убирается из списков
  const confirmDelete = async () => {
    if (!del) return
    setDeleting(true)
    try {
      await api.deleteDirectory(del.kind, del.id, delReason.trim() || undefined)
      toast({
        title: 'Запись удалена',
        description: 'Снимок сохранён в архиве платформы — содержимое доступно по выданному доступу',
      })
      setDel(null)
      setDelReason('')
      await load()
    } catch (e) {
      toast({ title: 'Не удалось удалить запись', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setDeleting(false)
    }
  }

  // перевозчику доступен только его собственный парк — данные конкурентов скрыты
  const visibleCarriers = useMemo(
    () => (isStaff ? (carriers ?? []) : (carriers ?? []).filter((c) => c.id === activeCarrierId)),
    [carriers, isStaff, activeCarrierId],
  )

  const load = useCallback(async () => {
    try {
      const dir = await api.directory()
      setCarriers(dir.carriers)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // real-time (Task 49): событие из шины WS мгновенно догружает справочники
  useEffect(() => {
    if (liveTick > 0) void load()
  }, [liveTick, load])

  // фильтры справочника — на весь экран: при закрытии раздела сбрасываем
  const closeSection = useCallback(() => {
    setOpen(null)
    setDirQuery('')
    setDirExpiry('all')
    setDirCarrier('all')
    setDirOwnership('all')
    setVerifySel(new Set())
  }, [])

  // переход в нейропроверку: отмеченные водители предвыбираются на экране «Водители»
  const goVerify = (): void => {
    const ids = [...verifySel]
    onNavigate('verify', ids.length > 0 ? { filters: { mode: 'drivers', driverIds: ids.join(',') } } : { filters: { mode: 'drivers' } })
  }

  // на весь экран: блокируем прокрутку фона и закрываем по Escape
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSection() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [open, closeSection])

  // —— фильтрация справочника ——
  const dirQ = dirQuery.trim().toLowerCase()
  const dirByQuery = useCallback(
    (...fields: (string | null | undefined)[]) =>
      !dirQ || fields.some((f) => (f ?? '').toLowerCase().includes(dirQ)),
    [dirQ],
  )
  const dirByExpiry = useCallback(
    (dates: (string | null | undefined)[]) => {
      if (dirExpiry === 'all') return true
      const worst = dates.reduce<ExpiryState>((acc, d) => worseState(acc, expiryInfo(d).state), 'none')
      return dirExpiry === 'expired' ? worst === 'expired' : worst === 'soon' || worst === 'warn'
    },
    [dirExpiry],
  )
  const dirByCarrier = useCallback(
    (carrierId: string) => !isStaff || dirCarrier === 'all' || carrierId === dirCarrier,
    [isStaff, dirCarrier],
  )
  const dirByOwnership = useCallback(
    (type: OwnershipType) => dirOwnership === 'all' || type === dirOwnership,
    [dirOwnership],
  )

  // —— полный (нефильтрованный) парк видимой области: сводка и счётчики ——
  const allDrivers = useMemo(
    () => visibleCarriers.flatMap((c) => c.drivers.map((d) => ({ d, carrierId: c.id, carrierName: c.name }))),
    [visibleCarriers],
  )
  const allTrucks = useMemo(
    () => visibleCarriers.flatMap((c) => c.trucks.map((t) => ({ t, carrierId: c.id, carrierName: c.name }))),
    [visibleCarriers],
  )
  const allTrailers = useMemo(
    () => visibleCarriers.flatMap((c) => c.trailers.map((z) => ({ z, carrierId: c.id, carrierName: c.name }))),
    [visibleCarriers],
  )

  // —— отфильтрованные выборки для таблиц ——
  const driversFlat = useMemo(
    () => allDrivers
      .filter(({ d, carrierId }) => dirByCarrier(carrierId) && dirByOwnership(d.ownershipType)
        && dirByQuery(d.fullName, d.passport, d.phone, d.ownerName) && dirByExpiry([])),
    [allDrivers, dirByQuery, dirByExpiry, dirByCarrier, dirByOwnership],
  )
  const driversTotal = allDrivers.length
  const trucksFlat = useMemo(
    () => allTrucks
      .filter(({ t, carrierId }) => dirByCarrier(carrierId) && dirByOwnership(t.ownershipType)
        && dirByQuery(t.brand, t.plate, t.vin, t.owner) && dirByExpiry([t.techTill])),
    [allTrucks, dirByQuery, dirByExpiry, dirByCarrier, dirByOwnership],
  )
  const trucksTotal = allTrucks.length
  const trailersFlat = useMemo(
    () => allTrailers
      .filter(({ z, carrierId }) => dirByCarrier(carrierId) && dirByOwnership(z.ownershipType)
        && dirByQuery(z.plate, z.type, z.owner) && dirByExpiry([z.techTill])),
    [allTrailers, dirByQuery, dirByExpiry, dirByCarrier, dirByOwnership],
  )
  const trailersTotal = allTrailers.length

  /** Краткая сводка: кто и когда добавлен агентом — последние записи по времени */
  const recentAdditions = useMemo<RecentAddition[]>(() => {
    const items: RecentAddition[] = [
      ...allDrivers.map(({ d, carrierName }) => ({ key: `d-${d.id}`, tab: 'drivers' as const, icon: User, title: d.fullName, kindLabel: 'Водитель', carrierName, createdAt: d.createdAt })),
      ...allTrucks.map(({ t, carrierName }) => ({ key: `t-${t.id}`, tab: 'trucks' as const, icon: Truck, title: `${t.brand} · ${t.plate}`, kindLabel: 'Тягач', carrierName, createdAt: t.createdAt })),
      ...allTrailers.map(({ z, carrierName }) => ({ key: `z-${z.id}`, tab: 'trailers' as const, icon: Wrench, title: `${z.plate} · ${z.type}`, kindLabel: 'Прицеп', carrierName, createdAt: z.createdAt })),
    ]
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
  }, [allDrivers, allTrucks, allTrailers])

  /** Что и когда истекает: все документы с плохими/близкими сроками */
  const expiryItems = useMemo<ExpiryItem[]>(() => {
    const items: ExpiryItem[] = []
    const bad = (i: ReturnType<typeof expiryInfo>) => i.state === 'expired' || i.state === 'warn'
    for (const c of visibleCarriers) {
      for (const t of c.trucks) {
        const v = expiryInfo(t.techTill)
        if (bad(v)) items.push({ key: t.id, tab: 'trucks', icon: Truck, title: `${t.brand} · ${t.plate}`, docLabel: 'Техосмотр', info: v, carrierName: c.name })
      }
      for (const z of c.trailers) {
        const v = expiryInfo(z.techTill)
        if (bad(v)) items.push({ key: z.id, tab: 'trailers', icon: Wrench, title: `${z.type} · ${z.plate}`, docLabel: 'Техосмотр', info: v, carrierName: c.name })
      }
    }
    return items.sort((a, b) => (a.info.days ?? 0) - (b.info.days ?? 0))
  }, [visibleCarriers])

  const expiredCount = expiryItems.filter((i) => i.info.state === 'expired').length

  /** «Открыть» из блока «Сроки документов»: открыть раздел справочника на весь экран,
   *  снять фильтры (запись с плохим сроком должна быть видна) и подсветить её строку */
  const openAtRow = (tab: SectionKind, id: string) => {
    setDirQuery('')
    setDirExpiry('all')
    setDirCarrier('all')
    setDirOwnership('all')
    setOpen(tab)
    setFlashRow({ id, ts: Date.now() })
  }

  const openAdd = (kind: Kind) => {
    setForm({ carrierId: isStaff ? (carriers?.[0]?.id ?? '') : (activeCarrierId ?? ''), ownershipType: 'OWNED' })
    setEditing(null)
    setAddKind(kind)
  }

  /** «Уведомить агента»: разослать перевозчикам уведомление об истекающих документах техники */
  const notifyAgents = async () => {
    setNotifying(true)
    try {
      const res = await api.notifyDocExpiry()
      if (res.notified.length > 0) {
        toast({
          title: 'Уведомление отправлено',
          description: `Получатели: ${res.notified.join(', ')}${res.skipped.length > 0 ? `. Уже уведомлены сегодня: ${res.skipped.join(', ')}` : ''}`,
        })
      } else if (res.skipped.length > 0) {
        toast({ title: 'Уже уведомлены сегодня', description: `Рассылка сегодня уже уходила: ${res.skipped.join(', ')}` })
      } else {
        toast({ title: 'Некому отправлять', description: 'По истекающим документам получатели не найдены' })
      }
    } catch (e) {
      toast({ title: 'Не удалось отправить уведомление', description: e instanceof Error ? e.message : 'Повторите попытку' })
    } finally {
      setNotifying(false)
    }
  }

  const openEdit = (kind: Kind, id: string, record: Record<string, string>) => {
    setForm({ ...record })
    setAddKind(null)
    setEditing({ kind, id })
  }

  const closeDialog = () => {
    setAddKind(null)
    setEditing(null)
  }

  const submitAdd = async () => {
    if (!addKind) return
    setSaving(true)
    try {
      await api.createDirectory(addKind, form)
      toast({
        title: 'Запись добавлена в справочник',
        description: `${KIND_TITLES[addKind]}: запись создана и доступна при назначении экипажа`,
      })
      closeDialog()
      await load()
    } catch (e) {
      toast({
        title: 'Не удалось добавить запись',
        description: e instanceof Error ? e.message : 'Проверьте заполнение полей',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  /** Роль компании-исполнителя: от неё зависит договорной документ рейса в ЭДО */
  const [roleSaving, setRoleSaving] = useState<string | null>(null)
  const changeRole = async (c: CarrierDTO, role: ExecutorRole) => {
    if (c.role === role) return
    setRoleSaving(c.id)
    try {
      await api.updateDirectory('carrier', c.id, {
        name: c.name, inn: c.inn, contractNo: c.contractNo, contractDate: c.contractDate, role,
      })
      toast({
        title: 'Роль компании изменена',
        description: `${c.name}: ${role === 'FORWARDER' ? 'экспедитор — рейсы получают поручение экспедитору' : 'перевозчик — рейсы получают заказ-заявку на перевозку'}`,
      })
      await load()
    } catch (e) {
      toast({ title: 'Роль не сохранена', description: e instanceof Error ? e.message : 'Попробуйте ещё раз', variant: 'destructive' })
    } finally {
      setRoleSaving(null)
    }
  }

  const submitEdit = async () => {
    if (!editing) return
    setSaving(true)
    try {
      await api.updateDirectory(editing.kind, editing.id, form)
      toast({
        title: 'Запись обновлена',
        description: `${KIND_TITLES[editing.kind]}: данные и сроки документов сохранены`,
      })
      closeDialog()
      await load()
    } catch (e) {
      toast({
        title: 'Не удалось обновить запись',
        description: e instanceof Error ? e.message : 'Проверьте заполнение полей',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  if (carriers === null && !error) return <LoadingBlock label="Загрузка кадров и техники…" />
  if (error) return <ErrorBlock message={error} onRetry={() => { setError(null); void load() }} />

  const dialogKind = addKind ?? editing?.kind ?? null
  const addLabel = addKind ? KIND_TITLES[addKind] : editing ? KIND_TITLES[editing.kind] : ''
  const counts: Record<SectionKind, number> = { drivers: driversTotal, trucks: trucksTotal, trailers: trailersTotal }

  return (
    <div>
      <SectionHeader
        eyebrow="Привлечённый транспорт"
        tone="blue"
        title="Справочники"
      />

      {/* Кадры и техника: сводка добавленного агентом */}
      <Card className="mb-4 shadow-sm">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Database className="h-4 w-4 text-slate-400" aria-hidden />
              Кадры и техника
              <InfoTip label="Кадры и техника">
                {isLogist
                  ? 'Водители и техника, добавленные перевозчиками — агентами АЭМЗ.'
                  : role === 'admin'
                    ? 'Кадры и техника всех перевозчиков — доступны просмотр и правка.'
                    : 'Добавляется через «Подать документы» после допуска карточек.'}
              </InfoTip>
            </div>
          </div>
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-medium text-slate-500">Последние добавления</div>
            {recentAdditions.length === 0 ? (
              <p className="text-xs text-slate-500">Пока ничего</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {recentAdditions.map((r) => {
                  const Icon = r.icon
                  return (
                    <li key={r.key}>
                      <button
                        type="button"
                        onClick={() => setOpen(r.tab)}
                        title={`${r.kindLabel} — добавлен ${fmtCreated(r.createdAt)}${isStaff ? ` · ${r.carrierName}` : ''}`}
                        className="flex max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                        <span className="max-w-[200px] truncate font-medium">{r.title}</span>
                        {isStaff && <span className="hidden max-w-[140px] truncate text-slate-400 sm:inline">· {r.carrierName}</span>}
                        <span className="shrink-0 text-slate-400">· {fmtCreated(r.createdAt)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Сроки документов: что и когда истекает */}
      <Card className="mb-4 border-slate-200 shadow-sm">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              {expiryItems.length === 0
                ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
                : <CalendarClock className={`h-4 w-4 ${expiredCount > 0 ? 'text-red-600' : 'text-amber-600'}`} aria-hidden />}
              Сроки документов
              {expiryItems.length > 0 && (
                <StatusDot dot={expiredCount > 0 ? 'bg-red-500' : 'bg-amber-500'} tone={expiredCount > 0 ? 'danger' : 'warning'} className="font-normal">
                  {expiredCount > 0 ? `истекло: ${expiredCount}` : 'требуют внимания'}
                  {expiryItems.length > expiredCount ? ` · истекают: ${expiryItems.length - expiredCount}` : ''}
                </StatusDot>
              )}
              <InfoTip label="Цвета сроков">Точка у срока: красная — срок истёк, янтарная — осталось до 30 дней, серая — до 90 дней.</InfoTip>
            </div>
            {/* рассылка «Уведомить агента» — по праву notify:agent (Task 108/111) */}
            {can('notify:agent') && expiryItems.length > 0 && (
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" onClick={notifyAgents} disabled={notifying}>
                  {notifying
                    ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    : <Send className="h-4 w-4" aria-hidden />}
                  Уведомить агента
                </Button>
                <InfoTip label="Про рассылку">
                  Разошлёт перевозчикам, у чьей техники истёк техосмотр или истекает в ближайшие 30 дней,
                  уведомления в личный кабинет. Повторно за день не дублируется.
                </InfoTip>
              </div>
            )}
          </div>

          {expiryItems.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">Истекающих сроков нет</p>
          ) : (
            <ul className={`mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1 ${THIN_SCROLL}`}>
              {expiryItems.map((item) => {
                const Icon = item.icon
                return (
                  <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <Icon className={`h-4 w-4 shrink-0 ${item.info.state === 'expired' ? 'text-red-500' : 'text-amber-500'}`} aria-hidden />
                    <span className="text-sm font-medium text-slate-800">{item.title}</span>
                    {isStaff && <span className="text-xs text-slate-400">{item.carrierName}</span>}
                    <span className="text-xs text-slate-500">{item.docLabel}</span>
                    <ExpiryBadge date={item.info.date} className="ml-auto" />
                    <button
                      onClick={() => openAtRow(item.tab, item.key)}
                      className="rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50"
                      title="Открыть раздел и показать эту запись"
                    >
                      Открыть
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* три раздела справочника — каждый открывается на весь экран */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {SECTIONS.map((s) => {
          const Icon = s.icon
          const expiring = expiryItems.filter((i) => i.tab === s.key).length
          return (
            <button
              key={s.key}
              type="button"
              title={s.hint}
              onClick={() => setOpen(s.key)}
              className="group rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              aria-label={`Открыть раздел «${KIND_TITLES[s.kind]}» на весь экран`}
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-blue-50 group-hover:text-blue-700">
                  <Icon className="h-4.5 w-4.5" aria-hidden />
                </span>
                <span className="text-sm font-bold text-slate-900">{KIND_TITLES[s.kind]}</span>
                {expiring > 0 && (
                  <StatusDot dot="bg-amber-500" tone="warning" className="ml-auto text-xs">
                    истекает: {expiring}
                  </StatusDot>
                )}
              </div>
              <div className="mt-3 flex items-end justify-between gap-2">
                <div className="text-2xl font-bold tabular-nums text-slate-900">{counts[s.key]}</div>
                <span className="flex items-center gap-1 text-xs font-medium text-blue-700">
                  Открыть раздел
                  <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" aria-hidden />
                </span>
              </div>
            </button>
          )
        })}
      </div>

      {/* Компании-исполнители (офис): смена роли компании — правом directory:edit (права, Task 111) */}
      {isStaff && can('directory:edit') && (carriers ?? []).length > 0 && (
        <Card className="mt-4 shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Building2 className="h-4 w-4 text-slate-400" aria-hidden />
                Компании-исполнители
                <InfoTip label="Роль компании">
                  Перевозчик — рейсы получают заказ-заявку на перевозку, экспедитор — поручение экспедитору. Смена роли меняет ещё не подписанные документы; подписанные остаются как есть.
                </InfoTip>
              </div>
            </div>
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {(carriers ?? []).map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-sm font-medium text-slate-900">{c.name}</div>
                    <div className="text-xs text-slate-500">
                      ИНН {c.inn}{c.contractNo && c.contractNo !== '—' ? ` · договор ${c.contractNo}${c.contractDate && c.contractDate !== '—' ? ` от ${c.contractDate}` : ''}` : ''}
                    </div>
                  </div>
                  <Select value={c.role} onValueChange={(v) => void changeRole(c, v as ExecutorRole)} disabled={roleSaving === c.id}>
                    <SelectTrigger className="h-9 w-[180px]" aria-label={`Роль компании ${c.name}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="CARRIER">Перевозчик</SelectItem>
                      <SelectItem value="FORWARDER">Экспедитор</SelectItem>
                    </SelectContent>
                  </Select>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* ——— раздел на весь экран ——— */}
      {open !== null && (() => {
        const section = SECTIONS.find((s) => s.key === open)!
        const Icon = section.icon
        const flat = open === 'drivers' ? driversFlat : open === 'trucks' ? trucksFlat : trailersFlat
        const total = counts[open]
        return (
          <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-modal="true" aria-label={`${KIND_TITLES[section.kind]} — на весь экран`}>
            {/* шапка раздела — на всю ширину экрана (Task 54: меньше пустых отступов слева) */}
            <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" size="sm" className="h-9 gap-1.5" onClick={closeSection}>
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  Справочники
                </Button>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <h2 className="text-base font-bold text-slate-900">{KIND_TITLES[section.kind]}</h2>
                <Badge variant="outline" className="border-slate-300 bg-slate-50 text-slate-600">{total}</Badge>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {/* нейропроверка паспортов отмеченных водителей: загрузить запись можно
                      и без проверки, но окончательно выбрать водителя в рейс — нельзя.
                      Переход в «Проверка документов» → «Водители» с предвыбором */}
                  {open === 'drivers' && (
                    <Button
                      size="sm" variant="outline" className="h-9 gap-1.5"
                      onClick={goVerify}
                      aria-label={verifySel.size > 0 ? `Проверить паспорт: отмечено ${verifySel.size}` : 'Перейти к нейропроверке водителей'}
                    >
                      <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden />
                      На проверку{verifySel.size > 0 ? ` (${verifySel.size})` : ''}
                    </Button>
                  )}
                  {/* папка документов отмеченных водителей одним архивом: сканы
                      «Фото документов» + карточка + итог нейропроверки паспорта.
                      Отфильтруйте вид парка («Собственный парк»/«Наёмные»/перевозчик)
                      и отметьте нужных — скачается папка на каждого */}
                  {open === 'drivers' && verifySel.size > 0 && (
                    <a
                      href={secureFileUrl(`/api/directory/driver-docs?ids=${[...verifySel].join(',')}`)}
                      download
                      title="Папки документов отмеченных водителей одним архивом: сканы «Фото документов» + карточка водителя + итог нейропроверки паспорта"
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-sky-700 transition-colors hover:bg-sky-50"
                      aria-label={`Скачать папки документов: отмечено водителей ${verifySel.size}`}
                    >
                      <Download className="h-4 w-4" aria-hidden />
                      Документы ({verifySel.size})
                    </a>
                  )}
                  {!isLogist && role === 'carrier' && open === 'drivers' && (
                    <Button size="sm" variant="outline" className="h-9 gap-1.5" onClick={() => onNavigate('apply')}>
                      Подать документы
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  )}
                  {/* загрузка и выгрузка этого справочника: свой шаблон на каждую
                      сущность (водители/тягачи/прицепы). Загрузка — по праву
                      directory:addManual, выгрузка — по праву раздела */}
                  <IoButtons
                    dataset={open === 'drivers' ? 'directory-drivers' : open === 'trucks' ? 'directory-trucks' : 'directory-trailers'}
                    importable={can('directory:addManual')}
                    onDone={() => void load()}
                  />
                  {/* «Добавить вручную» — по праву directory:addManual; перевозчик пополняет
                      базу через «Подать документы» (Task 110/111) */}
                  {can('directory:addManual') && (
                    <Button size="sm" className="h-9 gap-1.5" onClick={() => openAdd(section.kind)}>
                      <Plus className="h-4 w-4" aria-hidden />
                      Добавить вручную
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* таблица раздела — на всю ширину экрана (Task 54: колонки левее, больше полезной площади) */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
              <div>
                <DirFilterBar
                  query={dirQuery} onQuery={setDirQuery}
                  expiry={dirExpiry} onExpiry={setDirExpiry} withExpiry
                  count={`Показано: ${flat.length} из ${total}`}
                  extraActive={dirCarrier !== 'all' || dirOwnership !== 'all'}
                  onReset={() => { setDirQuery(''); setDirExpiry('all'); setDirCarrier('all'); setDirOwnership('all') }}
                >
                  <Select value={dirOwnership} onValueChange={(v) => setDirOwnership(v as 'all' | OwnershipType)}>
                    <SelectTrigger className="h-9 w-[200px]" aria-label="Фильтр по принадлежности">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Вся принадлежность</SelectItem>
                      <SelectItem value="OWNED">Собственный парк</SelectItem>
                      <SelectItem value="HIRED">Наёмные</SelectItem>
                      <SelectItem value="LEASE">Аренда и лизинг</SelectItem>
                    </SelectContent>
                  </Select>
                  {isStaff && (
                    <Select value={dirCarrier} onValueChange={setDirCarrier}>
                      <SelectTrigger className="h-9 w-[230px]" aria-label="Фильтр по перевозчику">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Все перевозчики</SelectItem>
                        {(carriers ?? []).map((c) => (
                          <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </DirFilterBar>

                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                  <Table>
                    {open === 'drivers' && (
                      <>
                        <TableHeader>
                          <TableRow className="bg-slate-50">
                            <TableHead className="w-10">
                              <Checkbox
                                checked={driversFlat.length > 0 && driversFlat.every(({ d }) => verifySel.has(d.id)) ? true : driversFlat.some(({ d }) => verifySel.has(d.id)) ? 'indeterminate' : false}
                                onCheckedChange={(v) => setVerifySel((prev) => {
                                  const next = new Set(prev)
                                  const ids = driversFlat.map(({ d }) => d.id)
                                  if (v === true) ids.forEach((id) => next.add(id))
                                  else ids.forEach((id) => next.delete(id))
                                  return next
                                })}
                                aria-label="Выбрать всех видимых водителей"
                              />
                            </TableHead>
                            <TableHead>ФИО</TableHead>
                            {isStaff && <TableHead>Перевозчик</TableHead>}
                            <TableHead>Дата рождения</TableHead>
                            <TableHead>Паспорт</TableHead>
                            <TableHead>Принадлежность</TableHead>
                            <TableHead>Нейропроверка</TableHead>
                            <TableHead>Добавлен</TableHead>
                            <TableHead className="w-10"><span className="sr-only">Фото документов</span></TableHead>
                            <TableHead className="w-10"><span className="sr-only">Папка документов</span></TableHead>
                            {canEditRows && <TableHead className="w-10"><span className="sr-only">Изменить</span></TableHead>}
                            {canDeleteRows && <TableHead className="w-10"><span className="sr-only">Удалить</span></TableHead>}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {driversFlat.map(({ d, carrierId, carrierName }) => (
                            <DriverRow key={d.id} d={d} carrierName={carrierName} showCarrier={isStaff} showEdit={canEditRows} showDelete={canDeleteRows} flash={flashRow?.id === d.id} onEdit={() => openEdit('driver', d.id, {
                              carrierId,
                              fullName: d.fullName, birthDate: d.birthDate, passport: d.passport,
                              ownershipType: d.ownershipType,
                              ownerName: d.ownerName === '—' ? '' : d.ownerName,
                              leaseContract: d.leaseContract === '—' ? '' : d.leaseContract,
                            })} onPhotos={() => setPhotoView({ kind: 'driver', id: d.id, title: d.fullName })}
                              onDownloadDocs={secureFileUrl(`/api/directory/driver-docs?id=${d.id}`)}
                              onDelete={canDeleteRows ? () => setDel({ kind: 'driver', id: d.id, title: d.fullName }) : undefined}
                              selected={verifySel.has(d.id)}
                              onToggleSelect={(on) => setVerifySel((prev) => {
                                const next = new Set(prev)
                                if (on) next.add(d.id)
                                else next.delete(d.id)
                                return next
                              })}
                            />
                          ))}
                          {driversFlat.length === 0 && (
                            <TableRow><TableCell colSpan={9 + (isStaff ? 1 : 0) + (canEditRows ? 1 : 0) + (canDeleteRows ? 1 : 0)} className="text-center text-slate-400">Записей нет</TableCell></TableRow>
                          )}
                        </TableBody>
                      </>
                    )}
                    {open === 'trucks' && (
                      <>
                        <TableHeader>
                          <TableRow className="bg-slate-50">
                            <TableHead>Марка</TableHead>
                            {isStaff && <TableHead>Перевозчик</TableHead>}
                            <TableHead>Госномер</TableHead>
                            <TableHead>СТС</TableHead>
                            <TableHead>Техосмотр до</TableHead>
                            <TableHead>Собственник</TableHead>
                            <TableHead>Принадлежность</TableHead>
                            <TableHead>Добавлен</TableHead>
                            <TableHead className="w-10"><span className="sr-only">Фото документов</span></TableHead>
                            {canEditRows && <TableHead className="w-10"><span className="sr-only">Изменить</span></TableHead>}
                            {canDeleteRows && <TableHead className="w-10"><span className="sr-only">Удалить</span></TableHead>}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {trucksFlat.map(({ t, carrierId, carrierName }) => (
                            <TruckRow key={t.id} t={t} carrierName={carrierName} showCarrier={isStaff} showEdit={canEditRows} showDelete={canDeleteRows} flash={flashRow?.id === t.id} onEdit={() => openEdit('truck', t.id, {
                              carrierId,
                              brand: t.brand, plate: t.plate, vin: t.vin, sts: t.sts,
                              techTill: t.techTill === '—' ? '' : t.techTill, owner: t.owner,
                              ownershipType: t.ownershipType,
                              leaseContract: t.leaseContract === '—' ? '' : t.leaseContract,
                            })} onPhotos={() => setPhotoView({ kind: 'truck', id: t.id, title: `${t.brand} · ${t.plate}`, expiry: { techTill: t.techTill } })}
                              onDelete={canDeleteRows ? () => setDel({ kind: 'truck', id: t.id, title: `${t.brand} ${t.plate}` }) : undefined} />
                          ))}
                          {trucksFlat.length === 0 && (
                            <TableRow><TableCell colSpan={8 + (isStaff ? 1 : 0) + (canEditRows ? 1 : 0) + (canDeleteRows ? 1 : 0)} className="text-center text-slate-400">Записей нет</TableCell></TableRow>
                          )}
                        </TableBody>
                      </>
                    )}
                    {open === 'trailers' && (
                      <>
                        <TableHeader>
                          <TableRow className="bg-slate-50">
                            <TableHead>Госномер</TableHead>
                            {isStaff && <TableHead>Перевозчик</TableHead>}
                            <TableHead>Тип</TableHead>
                            <TableHead>СТС</TableHead>
                            <TableHead>Техосмотр до</TableHead>
                            <TableHead>Собственник</TableHead>
                            <TableHead>Принадлежность</TableHead>
                            <TableHead>Добавлен</TableHead>
                            <TableHead className="w-10"><span className="sr-only">Фото документов</span></TableHead>
                            {canEditRows && <TableHead className="w-10"><span className="sr-only">Изменить</span></TableHead>}
                            {canDeleteRows && <TableHead className="w-10"><span className="sr-only">Удалить</span></TableHead>}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {trailersFlat.map(({ z, carrierId, carrierName }) => (
                            <TrailerRow key={z.id} z={z} carrierName={carrierName} showCarrier={isStaff} showEdit={canEditRows} showDelete={canDeleteRows} flash={flashRow?.id === z.id} onEdit={() => openEdit('trailer', z.id, {
                              carrierId,
                              plate: z.plate, type: z.type, sts: z.sts, techTill: z.techTill === '—' ? '' : z.techTill,
                              owner: z.owner === '—' ? '' : z.owner,
                              ownershipType: z.ownershipType,
                              leaseContract: z.leaseContract === '—' ? '' : z.leaseContract,
                            })} onPhotos={() => setPhotoView({ kind: 'trailer', id: z.id, title: `${z.type} · ${z.plate}`, expiry: { techTill: z.techTill } })}
                              onDelete={canDeleteRows ? () => setDel({ kind: 'trailer', id: z.id, title: `${z.type} ${z.plate}` }) : undefined} />
                          ))}
                          {trailersFlat.length === 0 && (
                            <TableRow><TableCell colSpan={8 + (isStaff ? 1 : 0) + (canEditRows ? 1 : 0) + (canDeleteRows ? 1 : 0)} className="text-center text-slate-400">Записей нет</TableCell></TableRow>
                          )}
                        </TableBody>
                      </>
                    )}
                  </Table>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* диалог добавления / изменения записи */}
      <Dialog open={!!dialogKind} onOpenChange={(o) => { if (!o) closeDialog() }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>{addKind ? 'Добавить запись' : 'Изменить запись'} — {addLabel}</DialogTitle>
            <DialogDescription className="sr-only">
              {addKind ? 'Новая запись справочника' : 'Изменение записи справочника'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-lg space-y-3">
            {/* перевозчик записи: офис выбирает, перевозчику запись принадлежит его аккаунту */}
            {isStaff && dialogKind && (
              <div className="space-y-1.5">
                <Label>Перевозчик</Label>
                <Select value={form.carrierId ?? ''} onValueChange={(v) => setForm((f) => ({ ...f, carrierId: v }))} disabled={!!editing}>
                  <SelectTrigger aria-label="Выбор перевозчика">
                    <SelectValue placeholder="Выберите перевозчика" />
                  </SelectTrigger>
                  <SelectContent>
                    {(carriers ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* принадлежность записи: собственный парк / наёмный / аренда-лизинг (Task 62) */}
            {dialogKind && (
              <div className="space-y-1.5">
                <Label>Принадлежность</Label>
                <Select
                  value={form.ownershipType ?? 'OWNED'}
                  onValueChange={(v) => setForm((f) => ({ ...f, ownershipType: v }))}
                >
                  <SelectTrigger aria-label="Принадлежность записи">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OWNED">Собственный парк (Компания)</SelectItem>
                    <SelectItem value="HIRED">Наёмный (ИП / ООО)</SelectItem>
                    <SelectItem value="LEASE">Аренда / Лизинг (по договору)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* наёмный водитель: кто именно нанимает (контрагент) — можно выбрать из справочника организаций */}
            {dialogKind === 'driver' && (form.ownershipType ?? 'OWNED') !== 'OWNED' && (
              <div className="space-y-1.5">
                <Label htmlFor="add-ownerName">Контрагент (ИП / ООО «Название»)</Label>
                <PartySelect
                  id="add-ownerName"
                  value={form.ownerName ?? ''}
                  onChange={(v) => setForm((f) => ({ ...f, ownerName: v }))}
                  onPick={() => { /* наименование уже в поле — контрагенту хватает названия */ }}
                  placeholder="ИП Смирнов О.В. или ООО «ТрансЛогистик» — или ИНН"
                  ariaLabel="Контрагент наёмного водителя"
                />
              </div>
            )}

            {/* аренда / лизинг: договор-основание (Task 62) */}
            {dialogKind && (form.ownershipType ?? 'OWNED') === 'LEASE' && (
              <div className="space-y-1.5">
                <Label htmlFor="add-leaseContract">Договор-основание (№, дата)</Label>
                <Input
                  id="add-leaseContract"
                  placeholder="№ 42-А от 15.01.2025"
                  value={form.leaseContract ?? ''}
                  onChange={(e) => setForm((f) => ({ ...f, leaseContract: e.target.value }))}
                />
              </div>
            )}

            {dialogKind && FORM_FIELDS[dialogKind].map((field) => (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={`add-${field.key}`}>{field.label}</Label>
                {/* собственник — организация: подсказки DaData (название или ИНН),
                    остальные поля справочника — обычный ввод */}
                {field.key === 'owner' ? (
                  <PartySelect
                    id={`add-${field.key}`}
                    value={form[field.key] ?? ''}
                    onChange={(v) => setForm((f) => ({ ...f, [field.key]: v }))}
                    onPick={() => { /* наименование уже в поле — реквизиты не требуются */ }}
                    placeholder={field.placeholder}
                    ariaLabel={field.label}
                  />
                ) : (
                  <Input
                    id={`add-${field.key}`}
                    placeholder={field.placeholder}
                    value={form[field.key] ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, [field.key]: e.target.value }))}
                  />
                )}
              </div>
            ))}
          </div>

          </div>

          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" onClick={closeDialog}>Отмена</Button>
            <Button disabled={saving} onClick={() => void (addKind ? submitAdd() : submitEdit())}>
              {saving ? 'Сохранение…' : addKind ? 'Добавить' : 'Сохранить'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ——— удаление записи справочника: снимок уходит в архив платформы ——— */}
      <Dialog open={!!del} onOpenChange={(o) => { if (!o) { setDel(null); setDelReason('') } }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-red-500" aria-hidden />
              Удалить «{del?.title ?? ''}»?
            </DialogTitle>
            <DialogDescription>
              Запись уйдёт из списков, но не потеряется: в «Архиве платформы» останется снимок —
              карточка, фото документов{del?.kind === 'driver' ? ', вся история нейропроверок' : ''}.
              Содержимое снимка увидят только те, кому администрация выдаст доступ.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
            <div className="w-full max-w-md space-y-1.5">
            <Label htmlFor="del-reason">Причина удаления (необязательно — попадёт в архив)</Label>
            <Input
              id="del-reason"
              value={delReason}
              onChange={(e) => setDelReason(e.target.value)}
              placeholder="Уволен, продана техника, ошибка ввода…"
            />
            </div>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" onClick={() => { setDel(null); setDelReason('') }}>Отмена</Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? 'Удаление…' : 'Удалить — в архив'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ——— окно «Прикрепленные документы»: слоты со статусами (Task 54 + Task 62) ——— */}
      <Dialog open={!!photoView} onOpenChange={(o) => { if (!o) setPhotoView(null) }}>
        <DialogContent fullscreen>
          {photoView && (
            <>
              <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
                <DialogTitle>Прикрепленные документы — {photoView.title}</DialogTitle>
                <DialogDescription className="sr-only">
                  Клик по миниатюре открывает полноразмерный просмотр с поворотом и зумом.
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto p-5">
              {photoLoading ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-10 text-sm text-slate-500" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Загружаем фото…
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {PHOTO_SLOTS[photoView.kind].flatMap((slot) => {
                    // слот может закрываться несколькими сканами одного документа:
                    // «СТС тягача» — лицевая и оборот; совпадение — точная подпись
                    // или префикс «<слот> — …»
                    const slotPhotos = (photoList ?? []).filter(
                      (p) => p.label === slot.label || p.label.startsWith(`${slot.label} —`),
                    )
                    const expiryDate = slot.expiryKey ? photoView.expiry?.[slot.expiryKey] : undefined
                    const info = expiryDate === undefined ? null : expiryInfo(expiryDate)

                    // сканов нет — плашка «не загружен» со статусом по сроку карточки
                    if (slotPhotos.length === 0) {
                      const status = slotStatus(undefined, expiryDate)
                      return [
                        <figure key={slot.label} className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
                          <div className="px-2.5 pt-2">
                            <StatusDot dot={status.dot} tone={status.tone} className="text-xs">{status.label}</StatusDot>
                          </div>
                          <div className={`mx-2.5 mt-2 flex flex-1 flex-col items-center justify-center gap-1 rounded-lg border px-3 py-8 text-center ${slot.expiryKey ? 'border-slate-200 bg-slate-50' : 'border-dashed border-slate-300 bg-slate-50'}`}>
                            <ImageIcon className="h-5 w-5 text-slate-300" aria-hidden />
                            <span className="text-xs text-slate-400">Скан не загружен</span>
                          </div>
                          <figcaption className="mt-auto space-y-1.5 p-2.5">
                            <div className="truncate text-xs font-semibold text-slate-800" title={slot.label}>{slot.label}</div>
                            {info && info.state !== 'none' && (
                              <div className="text-[11px] text-slate-400">Срок действия: {info.date}</div>
                            )}
                          </figcaption>
                        </figure>,
                      ]
                    }

                    // каждый скан слота — своя карточка (лицевая и оборот СТС — рядом)
                    return slotPhotos.map((photo) => {
                      const status = slotStatus(photo, expiryDate)
                      return (
                        <figure key={photo.id} className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
                          {/* статус документа — точкой и словом сверху карточки */}
                          <div className="px-2.5 pt-2">
                            <StatusDot dot={status.dot} tone={status.tone} className="text-xs">{status.label}</StatusDot>
                          </div>
                          <div className="px-2.5 pt-2">
                            <ZoomableThumb
                              src={secureFileUrl(photo.url)}
                              alt={`Скан: ${photo.label} — ${photoView.title}`}
                              className="h-40 w-full bg-slate-50"
                              onClick={() => setPreview({
                                src: secureFileUrl(photo.url),
                                title: `${photo.label} — ${photoView.title}`,
                                fileName: photo.fileName,
                                downloadUrl: secureFileUrl(`${photo.url}?download=1`),
                              })}
                            />
                          </div>
                          <figcaption className="mt-auto space-y-1.5 p-2.5">
                            <div className="truncate text-xs font-semibold text-slate-800" title={photo.label}>{photo.label}</div>
                            <div className="truncate text-[11px] text-slate-400" title={photo.fileName}>{photo.fileName}</div>
                            {info && info.state !== 'none' && (
                              <div className="text-[11px] text-slate-400">Срок действия: {info.date}</div>
                            )}
                            <div className="flex flex-wrap gap-1.5">
                              {/* скачивание — внутри окна документов (Task 54) */}
                              <a
                                href={secureFileUrl(`${photo.url}?download=1`)}
                                download={photo.fileName}
                                className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-50"
                                aria-label={`Скачать: ${photo.label}`}
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden />
                                Скачать
                              </a>
                              {/* удаление скана (право directory:edit) */}
                              {canEditRows && (
                                <button
                                  type="button"
                                  className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                                  disabled={photoDeleting === photo.id}
                                  onClick={() => void removePhoto(photo.id, photo.label)}
                                  aria-label={`Удалить скан: ${photo.label}`}
                                  title="Удалить скан — слот освобождается, документ можно загрузить заново"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                  Удалить
                                </button>
                              )}
                            </div>
                          </figcaption>
                        </figure>
                      )
                    })
                  })}
                </div>
              )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ——— полноразмерный просмотр документа: поворот, зум, скачивание (Task 62) ——— */}
      {preview && (
        <DocumentPreviewModal
          open={!!preview}
          onOpenChange={(o) => { if (!o) setPreview(null) }}
          src={preview.src}
          title={preview.title}
          fileName={preview.fileName}
          downloadUrl={preview.downloadUrl}
        />
      )}
    </div>
  )
}

// ---------------- строки таблиц с подсветкой сроков ----------------

/** Кнопка фото-предосмотра (Task 54): открывает модальное окно с документами записи */
function PhotosButton({ title, onOpen }: { title: string; onOpen: () => void }) {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="h-8 w-8 text-slate-400 hover:text-blue-700"
      title={`Фото документов: ${title}`}
      aria-label={`Предосмотр фото документов: ${title}`}
      onClick={onOpen}
    >
      <ImageIcon className="h-3.5 w-3.5" aria-hidden />
    </Button>
  )
}

function DriverRow({ d, carrierName, showCarrier, showEdit, showDelete, flash, onEdit, onPhotos, onDownloadDocs, onDelete, selected, onToggleSelect }: {
  d: DriverDTO
  carrierName: string
  showCarrier: boolean
  showEdit: boolean
  /** кнопка удаления — по праву directory:delete (снимок в архив) */
  showDelete: boolean
  /** подсветка attention-flash — переход из «Сроков документов» */
  flash: boolean
  onEdit: () => void
  onPhotos: () => void
  /** ссылка на ZIP-папку всех документов водителя (сканы + карточка + нейропроверка) */
  onDownloadDocs: string
  /** удаление записи — снимок уходит в архив платформы */
  onDelete?: () => void
  /** отмечен для нейропроверки паспорта (кнопка «На проверку») */
  selected: boolean
  onToggleSelect: (on: boolean) => void
}) {
  return (
    <TableRow id={`dir-row-${d.id}`} className={flash ? 'attention-flash' : selected ? 'bg-emerald-50/40' : undefined}>
      <TableCell>
        <Checkbox checked={selected} onCheckedChange={(v) => onToggleSelect(v === true)} aria-label={`Отметить для нейропроверки: ${d.fullName}`} />
      </TableCell>
      <TableCell className="font-medium text-slate-800">{d.fullName}</TableCell>
      {showCarrier && <TableCell className="whitespace-nowrap text-slate-600">{carrierName}</TableCell>}
      <TableCell className="whitespace-nowrap text-slate-600">{d.birthDate}</TableCell>
      <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{d.passport}</TableCell>
      <OwnershipCell type={d.ownershipType} owner={d.ownerName} contract={d.leaseContract} />
      <TableCell>
        {d.verifyStatus === 'PASSED' ? <StatusDot dot="bg-emerald-500">проверен</StatusDot>
          : d.verifyStatus === 'FAILED' ? <StatusDot dot="bg-red-500" tone="danger">не прошёл</StatusDot>
          : <StatusDot dot="bg-amber-500" tone="warning">не проверен</StatusDot>}
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs text-slate-400">{fmtCreated(d.createdAt)}</TableCell>
      <TableCell>
        <PhotosButton title={d.fullName} onOpen={onPhotos} />
      </TableCell>
      {/* папка документов одним архивом: сканы «Фото документов» + карточка + итог нейропроверки */}
      <TableCell>
        <a
          href={onDownloadDocs}
          download
          title="Папка документов одним архивом: сканы «Фото документов», карточка водителя и итог нейропроверки паспорта"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-sky-50 hover:text-sky-600"
          aria-label={`Скачать папку документов: ${d.fullName}`}
        >
          <Download className="h-3.5 w-3.5" aria-hidden />
        </a>
      </TableCell>
      {/* правка строки — по праву directory:edit (Task 111) */}
      {showEdit && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Изменить ${d.fullName}`} onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
      {/* удаление записи — по праву directory:delete: снимок уходит в архив платформы */}
      {showDelete && onDelete && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" aria-label={`Удалить ${d.fullName} (в архив)`} onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
    </TableRow>
  )
}

function TruckRow({ t, carrierName, showCarrier, showEdit, showDelete, flash, onEdit, onPhotos, onDelete }: { t: TruckDTO; carrierName: string; showCarrier: boolean; showEdit: boolean; showDelete: boolean; flash: boolean; onEdit: () => void; onPhotos: () => void; onDelete?: () => void }) {
  const tech = expiryInfo(t.techTill)
  return (
    <TableRow id={`dir-row-${t.id}`} className={flash ? `attention-flash ${rowTint([tech.state])}` : rowTint([tech.state])}>
      <TableCell className="font-medium text-slate-800">{t.brand}</TableCell>
      {showCarrier && <TableCell className="whitespace-nowrap text-slate-600">{carrierName}</TableCell>}
      <TableCell className="whitespace-nowrap font-mono text-sm font-semibold text-slate-800">{t.plate}</TableCell>
      <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{t.sts}</TableCell>
      <TableCell><ExpiryBadge date={t.techTill} /></TableCell>
      <TableCell className="text-slate-600">{t.owner}</TableCell>
      <OwnershipCell type={t.ownershipType} owner={t.owner} contract={t.leaseContract} hideOwner />
      <TableCell className="whitespace-nowrap text-xs text-slate-400">{fmtCreated(t.createdAt)}</TableCell>
      <TableCell>
        <PhotosButton title={`${t.brand} · ${t.plate}`} onOpen={onPhotos} />
      </TableCell>
      {/* правка строки — по праву directory:edit (Task 111) */}
      {showEdit && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Изменить ${t.plate}`} onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
      {/* удаление записи — по праву directory:delete: снимок уходит в архив платформы */}
      {showDelete && onDelete && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" aria-label={`Удалить ${t.plate} (в архив)`} onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
    </TableRow>
  )
}

function TrailerRow({ z, carrierName, showCarrier, showEdit, showDelete, flash, onEdit, onPhotos, onDelete }: { z: TrailerDTO; carrierName: string; showCarrier: boolean; showEdit: boolean; showDelete: boolean; flash: boolean; onEdit: () => void; onPhotos: () => void; onDelete?: () => void }) {
  const tech = expiryInfo(z.techTill)
  return (
    <TableRow id={`dir-row-${z.id}`} className={flash ? `attention-flash ${rowTint([tech.state])}` : rowTint([tech.state])}>
      <TableCell className="whitespace-nowrap font-mono text-sm font-semibold text-slate-800">{z.plate}</TableCell>
      {showCarrier && <TableCell className="whitespace-nowrap text-slate-600">{carrierName}</TableCell>}
      <TableCell className="text-slate-600">{z.type}</TableCell>
      <TableCell className="whitespace-nowrap font-mono text-xs text-slate-600">{z.sts}</TableCell>
      <TableCell><ExpiryBadge date={z.techTill} /></TableCell>
      <TableCell className="text-slate-600">{z.owner}</TableCell>
      <OwnershipCell type={z.ownershipType} owner={z.owner} contract={z.leaseContract} hideOwner />
      <TableCell className="whitespace-nowrap text-xs text-slate-400">{fmtCreated(z.createdAt)}</TableCell>
      <TableCell>
        <PhotosButton title={`${z.type} · ${z.plate}`} onOpen={onPhotos} />
      </TableCell>
      {/* правка строки — по праву directory:edit (Task 111) */}
      {showEdit && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Изменить ${z.plate}`} onClick={onEdit}>
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
      {/* удаление записи — по праву directory:delete: снимок уходит в архив платформы */}
      {showDelete && onDelete && (
        <TableCell>
          <Button size="icon" variant="ghost" className="h-8 w-8 text-slate-400 hover:text-red-600" aria-label={`Удалить ${z.plate} (в архив)`} onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </Button>
        </TableCell>
      )}
    </TableRow>
  )
}
