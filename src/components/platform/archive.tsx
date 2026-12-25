'use client'

/**
 * «Архив платформы» — снимки всего, что когда-либо было на платформе и покинуло её:
 * удалённые заявки (карточка, ставки, документы, события), удалённые записи
 * справочников (водитель — со всей историей нейропроверок и комплектом фото),
 * заменённые документы заявок, фото и файлы.
 *
 * Просмотр содержимого — только по выданному доступу:
 *  — администрация с правом «Управление архивом» (archive:manage) видит все записи
 *    и их содержимое, выдаёт и отзывает доступ к конкретной записи (кому, зачем,
 *    до какого срока);
 *  — остальные видят записи, к которым им выдал доступ, и снимок по ним.
 * Список — метаданные: что было, кто удалил, когда и почему.
 *
 * Вход из «Проверки документов»: кнопка «Архив проверок» открывает архив
 * с фильтром «Проверки документов» (водители, документы, фото, файлы).
 *
 * Карточка записи открывается В ПОЛНЫЙ ЭКРАН: шапка с названием и метой
 * закреплена сверху, снимок прокручивается в комфортной колонке по центру —
 * на широком экране карточки не растягиваются до края, читаемость сохраняется.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Archive, Ban, CircleCheck, CircleHelp, Copy, Eye, FileStack, FileWarning,
  Image as ImageIcon, Inbox, KeyRound, Loader2, Lock, Package, Search, ShieldCheck, Truck, UserRound, X,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, InfoTip, LoadingBlock, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { useCan } from '@/components/platform/perms'
import { prefillFromArchiveRecord, setIntakeWizardPrefill } from '@/lib/intake-wizard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { api, secureFileUrl } from '@/lib/api'
import { ARCHIVE_FIELD_LABELS, ARCHIVE_SKIP_FIELDS } from '@/lib/archive-labels'
import { fmtDate, fmtDateTime } from '@/lib/status'
import type { ArchiveAccessDTO, ArchiveEntryDetailDTO, ArchiveEntryDTO, ArchiveKind, ArchiveVerificationDTO } from '@/lib/types'

const KIND_LABEL: Record<ArchiveKind, string> = {
  request: 'Заявка',
  driver: 'Водитель',
  truck: 'Тягач',
  trailer: 'Прицеп',
  carrier: 'Перевозчик',
  cargo: 'Груз',
  document: 'Документ',
  photo: 'Фото',
  file: 'Файл',
}

const KIND_ICON: Record<ArchiveKind, typeof Inbox> = {
  request: FileStack,
  driver: UserRound,
  truck: Truck,
  trailer: Package,
  carrier: Archive,
  cargo: Package,
  document: FileStack,
  photo: ImageIcon,
  file: FileStack,
}

type TypeFilter = 'all' | 'checks' | ArchiveKind

/** фильтры-чипы: все, проверки документов (водители/документы/фото), затем типы */
const FILTERS: { key: TypeFilter; label: string }[] = [
  { key: 'all', label: 'Все записи' },
  { key: 'checks', label: 'Проверки документов' },
  { key: 'request', label: 'Заявки' },
  { key: 'driver', label: 'Водители' },
  { key: 'truck', label: 'Тягачи' },
  { key: 'trailer', label: 'Прицепы' },
  { key: 'carrier', label: 'Перевозчики' },
  { key: 'cargo', label: 'Грузы' },
  { key: 'document', label: 'Документы' },
  { key: 'photo', label: 'Фото' },
  { key: 'file', label: 'Файлы' },
]

/** подписи полей карточек записей (снимки) — общий модуль с ZIP-пакетом архива */
const FIELD_LABELS = ARCHIVE_FIELD_LABELS

/** поля, которые не показываем в карточке (служебные/технические) */
const SKIP_FIELDS = ARCHIVE_SKIP_FIELDS

function fmtMoney(v: unknown): string {
  const n = Number(v)
  return Number.isFinite(n) ? `${n.toLocaleString('ru-RU')} ₽` : '—'
}

export default function ArchiveTab({ onNavigate, navFilters, liveTick }: TabProps) {
  const can = useCan()
  const { toast } = useToast()
  const [entries, setEntries] = useState<ArchiveEntryDTO[] | null>(null)
  const [manage, setManage] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  const [navSnap, setNavSnap] = useState(navFilters ?? null)
  const [openId, setOpenId] = useState<string | null>(null)

  // навигация с фильтром (кнопка «Архив проверок» из «Проверки документов»)
  if (navFilters && navSnap?.ts !== navFilters.ts) {
    setNavSnap(navFilters)
    const f = navFilters.filters ?? {}
    if (typeof f.type === 'string' && FILTERS.some((x) => x.key === f.type)) setType(f.type as TypeFilter)
    if (typeof f.q === 'string') setQ(f.q)
  }

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await api.archiveList({ type, q: q.trim() || undefined })
      setEntries(res.entries)
      setManage(res.manage)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить архив')
    }
  }, [type, q])

  // живое окно: архив обновляется сам — события платформы мгновенно,
  // плюс страховочный опрос; кнопка «Обновить» не нужна
  useLiveTab(load, liveTick, 30_000)

  const counts = useMemo(() => {
    const byKind: Record<string, number> = {}
    for (const e of entries ?? []) byKind[e.entityType] = (byKind[e.entityType] ?? 0) + 1
    const checks = (byKind.driver ?? 0) + (byKind.document ?? 0) + (byKind.photo ?? 0) + (byKind.file ?? 0)
    return { all: entries?.length ?? 0, checks, ...byKind }
  }, [entries])

  const visible = useMemo(() => (entries ?? []).filter((e) => {
    if (type === 'checks') return ['driver', 'document', 'photo', 'file'].includes(e.entityType)
    if (type !== 'all') return e.entityType === type
    return true
  }), [entries, type])

  return (
    <div>
      <SectionHeader
        eyebrow="Функции платформы"
        tone="amber"
        title="Архив платформы"
        desc={(
          <div className="space-y-2 text-sm font-normal">
            <p>Всё, что покидает платформу, остаётся здесь: удалённые заявки — со ставками, документами и событиями; удалённые записи справочников — водители со всей историей нейропроверок и комплектами фото; заменённые документы и фото.</p>
            <p>
              Содержимое снимка видно только тем, кому выдан доступ — администрация платформы выдаёт его персонально, с причиной и сроком.
              {manage && ' У вас право управления архивом: видны все записи, доступы выдаются и отзываются прямо в карточке.'}
            </p>
          </div>
        )}
      >
      </SectionHeader>

      {/* фильтры: тип записи + поиск */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Название, маршрут, кто удалил…"
              className="h-9 pl-8"
              aria-label="Поиск по архиву"
            />
          </div>
          {FILTERS.map((f) => {
            const count = f.key === 'all' ? counts.all : f.key === 'checks' ? counts.checks : (counts as Record<string, number>)[f.key] ?? 0
            const active = type === f.key
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setType(f.key)}
                className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  active ? 'border-amber-500 bg-amber-50 text-amber-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                aria-pressed={active}
              >
                {f.label} · {count}
              </button>
            )
          })}
          <span className="ml-auto text-xs text-slate-400">Показано: {visible.length} из {entries?.length ?? 0}</span>
        </div>
      </div>

      {/* список записей архива */}
      {entries === null && !error ? (
        <LoadingBlock label="Загружаем архив…" />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void load()} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Archive className="h-10 w-10 text-slate-300" aria-hidden />}
          title={q ? 'Ничего не найдено' : 'Архив пуст'}
          hint={q ? 'Измените поиск или фильтр' : 'Как только с платформы что-то удалится — снимок появится здесь'}
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50">
                <TableHead className="w-[130px]">Тип</TableHead>
                <TableHead>Запись</TableHead>
                <TableHead className="w-[210px]">Удалил</TableHead>
                <TableHead className="w-[130px]">Когда</TableHead>
                <TableHead className="hidden md:table-cell w-[190px]">Причина</TableHead>
                <TableHead className="w-[210px]">Доступ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((e) => (
                <TableRow
                  key={e.id}
                  className="cursor-pointer hover:bg-slate-50"
                  onClick={() => setOpenId(e.id)}
                >
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5">
                      {(() => { const I = KIND_ICON[e.entityType]; return <I className="h-3.5 w-3.5 text-slate-400" /> })()}
                      <Badge variant="outline" className="border-slate-200 text-xs font-normal text-slate-600">
                        {KIND_LABEL[e.entityType]}
                      </Badge>
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="font-medium text-slate-800">{e.title}</div>
                    {e.subtitle && <div className="text-xs text-slate-500">{e.subtitle}</div>}
                  </TableCell>
                  <TableCell className="text-sm text-slate-600">
                    {e.deletedBy.name}
                    <div className="text-xs text-slate-400">{e.deletedBy.role === 'logist' ? 'логист' : e.deletedBy.role === 'admin' ? 'администрация' : e.deletedBy.role === 'carrier' ? 'перевозчик' : e.deletedBy.role}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-slate-600">{fmtDate(e.deletedAt)}</TableCell>
                  <TableCell className="hidden md:table-cell max-w-[190px] truncate text-sm text-slate-500" title={e.reason ?? ''}>
                    {e.reason ?? '—'}
                  </TableCell>
                  <TableCell>
                    {e.myAccess ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                        выдан{e.myAccess.expiresAt ? ` до ${fmtDate(e.myAccess.expiresAt)}` : ' бессрочно'}
                      </span>
                    ) : manage ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                        <KeyRound className="h-3.5 w-3.5" aria-hidden />
                        {e.accessCount > 0 ? `${e.accessCount} ${plural(e.accessCount)}` : 'никому не выдан'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        <Lock className="h-3.5 w-3.5" aria-hidden />
                        нет доступа
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {openId && (
        <EntryDialog
          entryId={openId}
          manage={manage}
          onClose={() => setOpenId(null)}
          onAccessChanged={() => void load()}
          onNavigate={onNavigate}
        />
      )}
      {!manage && (entries ?? []).length > 0 && (
        <InfoTip>
          У вас нет доступа к содержимому записей архива. Администрация платформы выдаёт его персонально — в карточке записи появится бейдж «доступ выдан».
        </InfoTip>
      )}
    </div>
  )
}

function plural(n: number): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return 'доступ'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'доступа'
  return 'доступов'
}

// ==================== Карточка записи: снимок ====================

function EntryDialog({ entryId, manage, onClose, onAccessChanged, onNavigate }: {
  entryId: string
  manage: boolean
  onClose: () => void
  onAccessChanged: () => void
  onNavigate: TabProps['onNavigate']
}) {
  const { toast } = useToast()
  const [data, setData] = useState<ArchiveEntryDetailDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.archiveEntry(entryId)
      setData(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть запись')
    } finally {
      setLoading(false)
    }
  }, [entryId])

  useEffect(() => { void load() }, [load])

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent
        fullscreen
        className="duration-300"
        aria-label="Карточка записи архива — полный экран"
      >
        {/* закреплённая шапка: что за запись, кто и когда удалил — всегда видна */}
        <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
          <div className="mx-auto flex max-w-5xl items-start gap-3 pr-10">
            <Archive className="mt-1 h-5 w-5 shrink-0 text-amber-500" aria-hidden />
            <DialogHeader className="flex-1 text-left">
              <DialogTitle className="text-base leading-tight sm:text-lg">
                {data?.entry.title ?? 'Запись архива'}
              </DialogTitle>
              <DialogDescription className="text-xs sm:text-sm">
                {data
                  ? `${KIND_LABEL[data.entry.entityType]} · удалена ${fmtDateTime(data.entry.deletedAt)} · ${data.entry.deletedBy.name}${data.entry.reason ? ` — ${data.entry.reason}` : ''}`
                  : 'Содержимое — по выданному доступу'}
              </DialogDescription>
            </DialogHeader>
          </div>
        </div>
        {/* тело: прокручивается; содержимое — в комфортной центральной колонке */}
        <div
          className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6"
          style={{ scrollbarWidth: 'thin' }}
          aria-label="Снимок записи архива"
        >
          <div className="mx-auto max-w-5xl">
            {loading ? (
              <div className="flex items-center justify-center py-16" role="status">
                <Loader2 className="h-5 w-5 animate-spin text-slate-400" aria-hidden />
                <span className="sr-only">Загружаем снимок…</span>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <Lock className="h-8 w-8 text-slate-300" aria-hidden />
                <p className="text-sm text-slate-600">{error}</p>
              </div>
            ) : data ? (
              <div className="space-y-4">
                <SnapshotView data={data} onNavigate={onNavigate} />
                {manage && <AccessPanel data={data} onChanged={() => { void load(); onAccessChanged() }} />}
              </div>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Универсальный рендер снимка: карточка, проверки, фото, документы, ставки, события */
function SnapshotView({ data, onNavigate }: { data: ArchiveEntryDetailDTO; onNavigate: TabProps['onNavigate'] }) {
  const can = useCan()
  const snap = data.snapshot
  if (!snap) {
    return <ErrorBlock message="Снимок записи повреждён" onRetry={undefined} />
  }
  const record = (snap.record ?? {}) as Record<string, unknown>
  const kind = data.entry.entityType
  const fields = Object.entries(record).filter(([k, v]) => !SKIP_FIELDS.has(k) && v != null && v !== '' && v !== '—' && typeof v !== 'object')
  // заявка (удалённая) — можно завести заново мастером «Добавить заявку»
  const requestPrefill = kind === 'request' && can('draft:create')
    ? prefillFromArchiveRecord(record, typeof record.number === 'string' ? `Дублирование из архива: заявка ${record.number}` : 'Дублирование из архива')
    : null

  return (
    <div className="space-y-4">
      {/* Карточка записи */}
      <Card>
        <CardContent className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-slate-800">Карточка{snap.carrierName ? ` · ${String(snap.carrierName)}` : ''}</h4>
            {(Array.isArray(snap.photos) && snap.photos.length > 0) || (Array.isArray(snap.documents) && snap.documents.length > 0) ? (
              <>
                <span className="flex-1" />
                {/* вся запись одной папкой: фото и документы из снимка + сведения (ZIP) */}
                <a
                  href={secureFileUrl(`/api/archive/${data.entry.id}/package`)}
                  download
                  title="Один архив: все фото и документы записи и карточка-сведения — папка собирается одним кликом"
                  className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50"
                  aria-label={`Скачать запись архива «${data.entry.title}» одной папкой (ZIP)`}
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden />
                  Скачать папкой (ZIP)
                </a>
              </>
            ) : <span className="flex-1" />}
            {requestPrefill && (
              <button
                type="button"
                onClick={() => {
                  setIntakeWizardPrefill(requestPrefill)
                  onNavigate?.('intake', { filters: { wizard: '1' } })
                }}
                className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-50"
                aria-label="Дублировать заявку из архива"
                title="Завести заново: мастер «Добавить заявку» откроется с полями удалённой заявки"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden />
                Дублировать заявку
              </button>
            )}
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {fields.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-dashed border-slate-100 pb-1">
                <dt className="text-xs text-slate-500">{FIELD_LABELS[k] ?? k}</dt>
                <dd className="text-right text-sm font-medium text-slate-800">{renderValue(k, v)}</dd>
              </div>
            ))}
            {kind === 'request' && snap.crew && (
              <>
                {snap.crew.winnerName && <Line label="Победитель" value={String(snap.crew.winnerName)} />}
                {snap.crew.driverName && <Line label="Водитель" value={String(snap.crew.driverName)} />}
                {snap.crew.truckLabel && <Line label="Тягач" value={String(snap.crew.truckLabel)} />}
                {snap.crew.trailerLabel && <Line label="Прицеп" value={String(snap.crew.trailerLabel)} />}
              </>
            )}
            {typeof snap.usageCount === 'number' && (
              <Line label="Использовалась в заявках" value={`${snap.usageCount}`} />
            )}
          </dl>
        </CardContent>
      </Card>

      {/* История нейропроверок (водители) */}
      {Array.isArray(snap.verifications) && snap.verifications.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h4 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden />
              История нейропроверок ({snap.verifications.length})
            </h4>
            <div className="space-y-3">
              {snap.verifications.map((v, i) => <VerificationCard key={i} v={v} />)}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Фото справочника */}
      {Array.isArray(snap.photos) && snap.photos.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h4 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <ImageIcon className="h-4 w-4 text-slate-400" aria-hidden />
              Фото документов ({snap.photos.length})
            </h4>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {snap.photos.map((p, i) => <PhotoTile key={i} label={p.label ?? p.fileName} dataUri={p.dataUri} />)}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Документы заявки */}
      {Array.isArray(snap.documents) && snap.documents.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h4 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
              <FileStack className="h-4 w-4 text-slate-400" aria-hidden />
              Документы заявки ({snap.documents.length})
            </h4>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {snap.documents.map((d, i) => <PhotoTile key={i} label={d.label ?? d.fileName} dataUri={d.dataUri} />)}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Ставки */}
      {Array.isArray(snap.bids) && snap.bids.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h4 className="mb-3 text-sm font-semibold text-slate-800">Ставки ({snap.bids.length})</h4>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-100 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead>Перевозчик</TableHead>
                    <TableHead className="text-right">Ставка, ₽/т</TableHead>
                    <TableHead className="w-[130px]">Состояние</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snap.bids.map((b, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-sm text-slate-700">{b.carrierName}</TableCell>
                      <TableCell className="text-right font-mono text-sm text-slate-800">{b.amount.toLocaleString('ru-RU')}</TableCell>
                      <TableCell>
                        {b.isWinner ? <StatusDot dot="bg-emerald-500">победа</StatusDot>
                          : b.withdrawn ? <StatusDot dot="bg-slate-300">отозвана</StatusDot>
                            : <StatusDot dot="bg-amber-400">участие</StatusDot>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* События заявки */}
      {Array.isArray(snap.events) && snap.events.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h4 className="mb-3 text-sm font-semibold text-slate-800">События ({snap.events.length})</h4>
            <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm text-slate-600 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
              {snap.events.map((ev, i) => (
                <li key={i} className="flex gap-2">
                  <span className="shrink-0 font-mono text-xs text-slate-400">{fmtDate(String(ev.createdAt))}</span>
                  <span>{ev.message}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Служебные подробности для разработчика */}
      <details className="rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2">
        <summary className="cursor-pointer text-xs text-slate-500">Технические данные снимка (JSON, данные фото сокращены)</summary>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-relaxed text-slate-500">
          {JSON.stringify(snap, null, 1).replace(/"dataUri":"[^"]{50,}"/g, '"dataUri":"…данные…"').slice(0, 12000)}
        </pre>
      </details>
    </div>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-dashed border-slate-100 pb-1">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-right text-sm font-medium text-slate-800">{value}</dd>
    </div>
  )
}

/** человекочитаемые значения служебных статусов в карточках снимков */
const STATUS_LABELS: Record<string, string> = {
  DELETED: 'удалена', DRAFT: 'черновик', PUBLISHED: 'на площадке', AWARDED: 'победитель определён',
  DOCS_REVIEW: 'на сверке', AT_LOGIST: 'у логиста', QUARANTINE: 'карантин', CONFIRMED: 'подтверждена', CLOSED: 'закрыта',
  active: 'работает', vacation: 'отпуск', sick: 'на больничном', other: 'иное',
  PENDING: 'ожидает проверки', PASSED: 'прошёл', REUPLOAD: 'перегрузить', REJECTED: 'отклонён', MANUAL: 'вручную',
  LOADED: 'загружено', NEEDS_REVIEW: 'требует проверки', CARRIER: 'перевозчик', FORWARDER: 'экспедитор',
  AUCTION: 'торги', NONE: 'нет', SENT: 'отправлен', SIGNED: 'подписан',
}

function renderValue(k: string, v: unknown): string {
  if (k === 'startRate' || k === 'bestRate') return fmtMoney(v)
  if (typeof v === 'boolean') return v ? 'да' : 'нет'
  if (k === 'verifyStatus') return v === 'PASSED' ? 'проверен' : v === 'FAILED' ? 'не прошёл' : 'не проверен'
  if (k === 'mode') return v === 'AUCTION' ? 'торги' : 'прямое назначение'
  const s = String(v)
  return STATUS_LABELS[s] ?? s
}

/** Карточка одной нейропроверки из снимка */
function VerificationCard({ v }: { v: ArchiveVerificationDTO }) {
  const rows = Array.isArray(v.rows) ? v.rows : []
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {v.status === 'PASSED'
          ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800"><CircleCheck className="h-3 w-3" aria-hidden />прошёл</span>
          : <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800"><Ban className="h-3 w-3" aria-hidden />не прошёл</span>}
        <span className="text-xs text-slate-500">{fmtDateTime(v.checkedAt)} · {v.checkedBy}</span>
        {v.source === 'request' && <Badge variant="outline" className="border-slate-200 text-[10px] text-slate-500">по сверке заявки</Badge>}
        {v.engine && <span className="text-[11px] text-slate-400">{v.engine}</span>}
        {v.quality != null && <span className="text-[11px] text-slate-400">качество {Math.round(v.quality)}/100</span>}
      </div>
      {rows.length > 0 && (
        <div className="overflow-hidden rounded-md border border-slate-100 bg-white">
          <Table>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell className="w-[130px] text-xs text-slate-500">{r.label}</TableCell>
                  <TableCell className="text-xs text-slate-600">{r.expected ?? '—'}</TableCell>
                  <TableCell className="text-xs text-slate-600">{r.actual || '—'}</TableCell>
                  <TableCell className="w-[28px]">
                    {r.match === true ? <CircleCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                      : r.match === false ? <X className="h-3.5 w-3.5 text-red-500" aria-hidden />
                        : <CircleHelp className="h-3.5 w-3.5 text-slate-300" aria-hidden />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {v.message && <p className="mt-2 text-xs text-slate-600">{v.message}</p>}
    </div>
  )
}

/** Фото из снимка — предпросмотр с раскрытием */
function PhotoTile({ label, dataUri }: { label: string; dataUri: string }) {
  const isPdf = dataUri.startsWith('data:application/pdf')
  const [enlarged, setEnlarged] = useState(false)
  if (dataUri.startsWith('[данные вырезаны')) {
    return (
      <div className="flex h-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2 text-center text-[11px] text-slate-400">
        <FileWarning className="h-4 w-4" aria-hidden />
        {dataUri}
      </div>
    )
  }
  if (isPdf) {
    return (
      <a
        href={dataUri}
        download={`${label.replace(/[^\wа-яА-ЯёЁ .-]/g, '_')}.pdf`}
        className="flex h-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2 text-center text-[11px] text-slate-500 hover:border-amber-300 hover:text-amber-700"
      >
        <FileStack className="h-5 w-5" aria-hidden />
        {label} · PDF — скачать
      </a>
    )
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setEnlarged(true)}
        className="group relative overflow-hidden rounded-lg border border-slate-200"
        aria-label={`Открыть фото: ${label}`}
      >        <img src={dataUri} alt={label} className="h-28 w-full object-cover transition-transform group-hover:scale-105" />
        <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-slate-900/70 to-transparent px-1.5 pb-1 pt-3 text-left text-[10px] text-white">{label}</span>
      </button>
      {enlarged && (
        <Dialog open onOpenChange={(o) => { if (!o) setEnlarged(false) }}>
          <DialogContent fullscreen>
            <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
              <DialogTitle className="text-sm">{label}</DialogTitle>
            </DialogHeader>
            <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
              <img src={dataUri} alt={label} className="max-h-full w-full rounded-lg border border-slate-200 object-contain" />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

// ==================== Доступы (управление архивом) ====================

const DAY_OPTIONS: { days: number; label: string }[] = [
  { days: 0, label: 'Бессрочно' },
  { days: 7, label: '7 дней' },
  { days: 30, label: '30 дней' },
  { days: 90, label: '90 дней' },
]

function AccessPanel({ data, onChanged }: { data: ArchiveEntryDetailDTO; onChanged: () => void }) {
  const { toast } = useToast()
  const [users, setUsers] = useState<{ id: string; login: string; name: string; role: string }[] | null>(null)
  const [userId, setUserId] = useState('')
  const [reason, setReason] = useState('')
  const [days, setDays] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.adminUsers().then((res) => {
      const list = res.users.map((u) => ({ id: u.id, login: u.login, name: u.name, role: u.role }))
      setUsers(list)
      setUserId((prev) => prev || list[0]?.id || '')
    }).catch(() => setUsers([]))
  }, [])

  const grant = async () => {
    if (!userId) return
    setBusy(true)
    try {
      await api.archiveGrant(data.entry.id, userId, reason.trim() || undefined, days)
      toast({ title: 'Доступ выдан', description: 'Пользователь увидит содержимое записи в своём архиве' })
      setReason('')
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось выдать доступ', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (uid: string) => {
    setBusy(true)
    try {
      await api.archiveRevoke(data.entry.id, uid)
      toast({ title: 'Доступ отозван' })
      onChanged()
    } catch (e) {
      toast({ title: 'Не удалось отозвать доступ', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="border-amber-200 bg-amber-50/40">
      <CardContent className="space-y-3 p-4">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          <KeyRound className="h-4 w-4 text-amber-600" aria-hidden />
          Доступ к записи
        </h4>

        {/* выдача */}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-56">
            <label htmlFor="archive-user" className="mb-1 block text-xs text-slate-500">Кому</label>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger id="archive-user" className="h-9">
                <SelectValue placeholder="Пользователь" />
              </SelectTrigger>
              <SelectContent>
                {(users ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.name} · {u.login}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-44">
            <label htmlFor="archive-term" className="mb-1 block text-xs text-slate-500">Срок</label>
            <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
              <SelectTrigger id="archive-term" className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DAY_OPTIONS.map((d) => (
                  <SelectItem key={d.days} value={String(d.days)}>{d.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-[180px] flex-1">
            <label htmlFor="archive-reason" className="mb-1 block text-xs text-slate-500">Причина (необязательно)</label>
            <Input id="archive-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Запрос бухгалтерии, разбор спора…" className="h-9" />
          </div>
          <Button size="sm" className="h-9 gap-1.5" disabled={!userId || busy} onClick={() => void grant()}>
            <Eye className="h-4 w-4" aria-hidden />
            Выдать доступ
          </Button>
        </div>

        {/* список выданных */}
        {data.access.length === 0 ? (
          <p className="text-xs text-slate-500">Доступ ещё не выдан никому — снимок виден только управлению архивом.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-amber-200/70 bg-white">
            <Table>
              <TableHeader>
                <TableRow className="bg-amber-50/60">
                  <TableHead>Пользователь</TableHead>
                  <TableHead className="w-[150px]">Выдал</TableHead>
                  <TableHead className="w-[110px]">Срок</TableHead>
                  <TableHead className="hidden md:table-cell">Причина</TableHead>
                  <TableHead className="w-[54px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.access.map((a: ArchiveAccessDTO) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-sm text-slate-700">{a.user.name}<span className="ml-1 text-xs text-slate-400">{a.user.login}</span></TableCell>
                    <TableCell className="text-xs text-slate-500">{a.grantedByName}</TableCell>
                    <TableCell className="text-xs text-slate-600">{a.expiresAt ? `до ${fmtDate(a.expiresAt)}` : 'бессрочно'}</TableCell>
                    <TableCell className="hidden md:table-cell max-w-[200px] truncate text-xs text-slate-500" title={a.reason}>{a.reason || '—'}</TableCell>
                    <TableCell>
                      <Button
                        size="icon" variant="ghost" className="h-7 w-7 text-slate-400 hover:text-red-600"
                        aria-label={`Отозвать доступ: ${a.user.name}`}
                        disabled={busy}
                        onClick={() => void revoke(a.user.id)}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
