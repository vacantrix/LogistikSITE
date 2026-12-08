'use client'

/**
 * «Проверка документов» → «Водители» — нейропроверка паспортов единого справочника.
 *
 * Справочник наполняется любым способом (файл xlsx, «Добавить вручную»,
 * «Подать документы»), но без нейропроверки паспорта водителя нельзя
 * окончательно выбрать в рейс: approve-crew/confirm заявки и замена состава
 * рейса парка проверяют статус «Проверен».
 *
 * Здесь логист отмечает водителей галочками (в т.ч. пришедших из «Справочников»
 * кнопкой «На проверку»), загружает фото паспорта для каждого и запускает
 * сверку: нейросеть (PaddleOCR) читает паспорт, платформа сверяет ФИО,
 * дату рождения и серию/номер с записью справочника. Фото сохраняется в слот
 * «Паспорт: стр. с фото» записи — тот же комплект, что в «Справочниках».
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  Ban,
  CheckCheck,
  CircleCheck,
  ClipboardCheck,
  Eye,
  FileImage,
  Image as ImageIcon,
  Loader2,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, InfoTip, LoadingBlock, SectionHeader, StatusDot,
} from '@/components/platform/common'
import { IoButtons } from '@/components/platform/io-buttons'
import { useCan } from '@/components/platform/perms'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { fileToCompressedDataUri } from '@/lib/demo-media'
import type { DriverVerifyCheckDTO, DriverVerifyItemDTO, DriverVerifyResultItemDTO } from '@/lib/types'

const THIN_SCROLL = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-thumb]:rounded-full'

type StatusFilter = 'ALL' | 'NONE' | 'PASSED' | 'FAILED'

/** мета статуса нейропроверки: бейдж таблицы и фильтр-чип */
const STATUS_META: Record<DriverVerifyItemDTO['verifyStatus'], { label: string; dot: string; tone?: 'warning' | 'danger' }> = {
  NONE: { label: 'Не проверен', dot: 'bg-amber-500', tone: 'warning' },
  PASSED: { label: 'Проверен', dot: 'bg-emerald-500' },
  FAILED: { label: 'Не прошёл проверку', dot: 'bg-red-500', tone: 'danger' },
}

const fmtDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** итог последней проверки короткой строкой: дата, кем и по чему (заявка/экран) */
function checkSummary(check: DriverVerifyCheckDTO | null): string {
  if (!check) return ''
  const from = check.source === 'request' ? 'по сверке заявки' : 'по фото на экране'
  return `${fmtDateTime(check.checkedAt)} · ${check.checkedBy} · ${from}`
}

/** таблица сверки паспорта со справочником (итог проверки и окно «журнал») */
export function RowsTable({ rows }: { rows: DriverVerifyResultItemDTO['rows'] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="bg-slate-50">
          <TableHead>Поле</TableHead>
          <TableHead>Справочник</TableHead>
          <TableHead>Распознано нейросетью</TableHead>
          <TableHead className="w-16">Итог</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.label}>
            <TableCell className="text-sm text-slate-600">{row.label}</TableCell>
            <TableCell className="text-sm text-slate-700">{row.expected ?? <span className="text-slate-400">не заполнено</span>}</TableCell>
            <TableCell className={`text-sm ${row.actual === '' ? 'text-slate-400' : row.match === false ? 'font-semibold text-red-700' : 'text-slate-700'}`}>
              {row.actual || 'не прочитано'}
            </TableCell>
            <TableCell>
              {row.match === true && <CircleCheck className="h-4 w-4 text-emerald-600" aria-label="Совпадает" />}
              {row.match === false && <Ban className="h-4 w-4 text-red-600" aria-label="Расхождение" />}
              {row.match === null && <span className="text-xs text-slate-400">—</span>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

/** карточка итога проверки одного водителя (в диалоге после прогона) */
function ResultCard({ r }: { r: DriverVerifyResultItemDTO }) {
  const ok = r.status === 'PASSED'
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusDot dot={ok ? 'bg-emerald-500' : 'bg-red-500'} tone={ok ? undefined : 'danger'}>
          {ok ? 'Проверен' : 'Не прошёл проверку'}
        </StatusDot>
        <span className="text-sm font-semibold text-slate-900">{r.fullName}</span>
        <span className="text-xs text-slate-500">{r.carrierName}</span>
        {r.engine && <span className="ml-auto text-[11px] text-slate-400">{r.engine}{r.quality != null ? ` · качество ${r.quality}` : ''}</span>}
      </div>
      <p className={`mt-2 text-xs ${ok ? 'text-slate-500' : 'text-red-700'}`}>{r.message}</p>
      {r.rows.length > 0 && (
        <div className="mt-2 overflow-hidden rounded-lg border border-slate-100">
          <RowsTable rows={r.rows} />
        </div>
      )}
    </div>
  )
}

export function DriverVerifyPanel({ navFilters, onNavigate, liveTick }: {
  /** переход с фильтрами: из «Справочников» кнопкой «На проверку» — предвыбор водителей */
  navFilters?: { tab: string; filters: Record<string, string>; ts: number } | null
  /** переход в другой раздел — кнопка «Архив проверок» открывает «Архив» с фильтром */
  onNavigate?: (tab: 'archive', opts?: { filters?: Record<string, string> }) => void
  /** живой такт платформы: список сам обновляется */
  liveTick: number
}) {
  const { toast } = useToast()
  const can = useCan()
  const [items, setItems] = useState<DriverVerifyItemDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')

  // диалог проверки: выбор фото на каждого отмеченного водителя
  const [open, setOpen] = useState(false)
  const [photos, setPhotos] = useState<Record<string, { fileName: string; dataUri: string }>>({})
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<DriverVerifyResultItemDTO[] | null>(null)
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({})
  const [logCheck, setLogCheck] = useState<DriverVerifyItemDTO | null>(null)

  const load = useCallback(async () => {
    try {
      const { drivers } = await api.driverVerifyList()
      setItems(drivers)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (liveTick > 0) void load() }, [liveTick, load])

  // из «Справочников» кнопкой «На проверку»: предвыбрать пришедших водителей.
  // Переход монтирует панель уже с фильтрами (ленивая инициализация) и может
  // сменить их после монтирования — корректировка при смене входа (как в page.tsx)
  const preselected = (nf: typeof navFilters): Set<string> => {
    if (nf?.tab !== 'verify' || nf.filters.mode !== 'drivers') return new Set()
    const ids = (nf.filters.driverIds ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    return new Set(ids)
  }
  const [selected, setSelected] = useState<Set<string>>(() => preselected(navFilters))
  const [navSnap, setNavSnap] = useState(navFilters ?? null)
  if (navSnap !== (navFilters ?? null)) {
    setNavSnap(navFilters ?? null)
    const ids = preselected(navFilters)
    if (ids.size > 0) {
      setSelected(ids)
      setStatusFilter('ALL')
      setQ('')
    }
  }

  const counts = useMemo(() => {
    const c: Record<DriverVerifyItemDTO['verifyStatus'], number> = { NONE: 0, PASSED: 0, FAILED: 0 }
    for (const d of items ?? []) c[d.verifyStatus]++
    return c
  }, [items])

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (items ?? []).filter((d) => {
      if (statusFilter !== 'ALL' && d.verifyStatus !== statusFilter) return false
      if (!needle) return true
      return [d.fullName, d.carrierName, d.passport, d.phone].join(' ').toLowerCase().includes(needle)
    })
  }, [items, statusFilter, q])

  const toggle = (id: string, on: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const allVisibleSelected = visible.length > 0 && visible.every((d) => selected.has(d.id))
  const toggleAll = (): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) visible.forEach((d) => next.delete(d.id))
      else visible.forEach((d) => next.add(d.id))
      return next
    })
  }

  const selectedDrivers = useMemo(
    () => (items ?? []).filter((d) => selected.has(d.id)),
    [items, selected],
  )

  const openDialog = (): void => {
    setResults(null)
    setPhotos({})
    setOpen(true)
  }

  const pickFile = async (driverId: string, file: File | null): Promise<void> => {
    if (!file) return
    try {
      const dataUri = await fileToCompressedDataUri(file)
      setPhotos((prev) => ({ ...prev, [driverId]: { fileName: file.name, dataUri } }))
    } catch (e) {
      toast({ title: 'Фото не прочитано', description: e instanceof Error ? e.message : 'Выберите изображение или PDF', variant: 'destructive' })
    }
  }

  const runVerify = async (): Promise<void> => {
    const payload = selectedDrivers
      .filter((d) => photos[d.id])
      .map((d) => ({ driverId: d.id, fileName: photos[d.id]!.fileName, dataUri: photos[d.id]!.dataUri }))
    if (payload.length === 0) return
    setBusy(true)
    try {
      const { results: res } = await api.verifyDrivers(payload)
      setResults(res)
      const passed = res.filter((r) => r.status === 'PASSED').length
      toast({
        title: `Нейропроверка завершена: ${passed} из ${res.length} прошли`,
        description: 'Статусы водителей обновлены в справочнике; фото сохранены в комплекты документов',
      })
      await load()
    } catch (e) {
      toast({ title: 'Нейропроверка не удалась', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  if (items === null && error) {
    return (
      <section className="space-y-4">
        <ErrorBlock message={error} onRetry={() => void load()} />
      </section>
    )
  }

  return (
    <section className="space-y-4">
      <SectionHeader
        eyebrow="Проверка документов · Водители"
        title="Нейропроверка водителей"
        tone="emerald"
        desc={(
          <div className="space-y-2 text-sm font-normal">
            <p>Запись в справочник можно загрузить любым способом — файлом, вручную, подачей документов. Но окончательно выбрать водителя в рейс без нейропроверки паспорта нельзя: утверждение экипажа по заявке, подтверждение заявки и замена состава рейса парка проверяют статус «Проверен».</p>
            <p>Отметьте водителей галочками, загрузите фото паспорта (страница с фотографией) и запустите сверку: нейросеть читает паспорт и сверяет ФИО, дату рождения и серию/номер со справочником. Фото сохраняется в комплект документов водителя. Сверка паспорта заявки при подтверждении тоже засчитывается как проверка.</p>
          </div>
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <IoButtons dataset="driver-verifications" label="Выгрузить журнал проверок" />
          {onNavigate && (
            <Button
              size="sm" variant="outline" className="h-9 gap-1.5"
              onClick={() => onNavigate('archive', { filters: { type: 'checks' } })}
            >
              <Archive className="h-4 w-4" aria-hidden />
              Архив проверок
            </Button>
          )}
        </div>
      </SectionHeader>

      {/* фильтры: статус-чипы с количеством + поиск */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ФИО, компания, паспорт, телефон…"
              className="h-9 pl-8"
              aria-label="Поиск водителя"
            />
          </div>
          {(['ALL', 'NONE', 'PASSED', 'FAILED'] as StatusFilter[]).map((f) => {
            const label = f === 'ALL' ? 'Все' : STATUS_META[f].label
            const count = f === 'ALL' ? (items?.length ?? 0) : counts[f]
            const active = statusFilter === f
            return (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  active ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                aria-pressed={active}
              >
                {label} · {count}
              </button>
            )
          })}
          <span className="ml-auto text-xs text-slate-400">Показано: {visible.length} из {items?.length ?? 0}</span>
        </div>
      </div>

      {/* панель массовых действий: переход в проверку отмеченных из «Справочников» */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
          <ClipboardCheck className="h-4 w-4 text-emerald-700" aria-hidden />
          <span className="text-sm text-emerald-900">
            Отмечено: <span className="font-semibold">{selected.size}</span>
          </span>
          {can('verify:decide') && (
            <Button size="sm" className="ml-auto h-9 gap-1.5" onClick={openDialog}>
              <Upload className="h-4 w-4" aria-hidden />
              Загрузить фото и проверить
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-9 gap-1.5" onClick={() => setSelected(new Set())}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Снять отметки
          </Button>
        </div>
      )}

      {/* список водителей единого справочника */}
      {items === null ? (
        <LoadingBlock label="Загружаем водителей…" />
      ) : visible.length === 0 ? (
        <EmptyState icon={<UserRound className="h-10 w-10 text-slate-300" aria-hidden />} title="Водителей не найдено" hint="Измените поиск или фильтр статуса" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50">
                <TableHead className="w-10">
                  <Checkbox
                    checked={allVisibleSelected ? true : visible.some((d) => selected.has(d.id)) ? 'indeterminate' : false}
                    onCheckedChange={() => toggleAll()}
                    aria-label="Выбрать всех видимых водителей"
                  />
                </TableHead>
                <TableHead>ФИО</TableHead>
                <TableHead>Компания</TableHead>
                <TableHead>Паспорт</TableHead>
                <TableHead>Нейропроверка</TableHead>
                <TableHead className="w-10"><span className="sr-only">Журнал проверки</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((d) => {
                const meta = STATUS_META[d.verifyStatus]
                return (
                  <TableRow key={d.id} className={selected.has(d.id) ? 'bg-emerald-50/40' : undefined}>
                    <TableCell>
                      <Checkbox
                        checked={selected.has(d.id)}
                        onCheckedChange={(v) => toggle(d.id, v === true)}
                        aria-label={`Выбрать ${d.fullName}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="text-sm font-medium text-slate-900">{d.fullName}</div>
                      <div className="text-xs text-slate-500">{d.phone}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-sm text-slate-700">{d.carrierName}</div>
                      {d.isOwn && <div className="text-[11px] text-slate-400">собственный парк</div>}
                    </TableCell>
                    <TableCell className="text-sm text-slate-600">
                      {d.passport && d.passport !== '—' ? d.passport : <span className="text-slate-400">не заполнен</span>}
                    </TableCell>
                    <TableCell>
                      <StatusDot dot={meta.dot} tone={meta.tone}>{meta.label}</StatusDot>
                      {d.lastCheck && (
                        <div className="mt-1 max-w-[280px] truncate text-[11px] text-slate-400" title={checkSummary(d.lastCheck)}>
                          {checkSummary(d.lastCheck)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {d.lastCheck && (
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setLogCheck(d)} aria-label={`Журнал проверки: ${d.fullName}`}>
                          <Eye className="h-4 w-4 text-slate-400" aria-hidden />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* диалог: фото паспорта на каждого отмеченного → нейропроверка */}
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v) }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden />
              {results ? 'Итог нейропроверки' : 'Нейропроверка паспортов'}
            </DialogTitle>
            <DialogDescription>
              {results
                ? 'Статусы обновлены в справочнике; фото сохранены в комплекты документов водителей'
                : 'Загрузите фото паспорта (страница с фотографией) для каждого отмеченного водителя — нейросеть сверит его со справочником'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-5">
          <div className={`mx-auto max-w-2xl ${THIN_SCROLL}`}>
          {results ? (
            <div className="space-y-3">
              {results.map((r) => <ResultCard key={r.driverId} r={r} />)}
            </div>
          ) : (
            <div className="space-y-2">
              {selectedDrivers.map((d) => {
                const photo = photos[d.id]
                return (
                  <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-900">{d.fullName}</div>
                      <div className="truncate text-xs text-slate-500">{d.carrierName}{photo ? ` · ${photo.fileName}` : ''}</div>
                    </div>
                    {photo ? (
                      <div className="flex items-center gap-2">
                        {/* миниатюра загруженного фото (PDF — иконкой: предосмотр не нужен) */}
                        {photo.dataUri.startsWith('data:image/') ? (
                          <img
                            src={photo.dataUri}
                            alt={`Фото паспорта: ${d.fullName}`}
                            className="h-9 w-14 rounded border border-slate-200 object-cover"
                          />
                        ) : (
                          <span className="flex h-9 w-14 items-center justify-center rounded border border-slate-200 bg-slate-50">
                            <FileImage className="h-4 w-4 text-slate-400" aria-hidden />
                          </span>
                        )}
                        <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-slate-500" onClick={() => fileInputs.current[d.id]?.click()}>
                          Заменить
                        </Button>
                      </div>
                    ) : (
                      <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => fileInputs.current[d.id]?.click()}>
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden />
                        Фото паспорта
                      </Button>
                    )}
                    <input
                      ref={(el) => { fileInputs.current[d.id] = el }}
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(e) => { void pickFile(d.id, e.target.files?.[0] ?? null); e.target.value = '' }}
                      aria-label={`Фото паспорта: ${d.fullName}`}
                    />
                  </div>
                )
              })}
              {selectedDrivers.some((d) => !photos[d.id]) && (
                <p className="flex items-start gap-1.5 text-xs text-slate-400">
                  <FileImage className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  Файл нужен каждому отмеченному водителю: без фото проверка не запустится
                </p>
              )}
            </div>
          )}
          </div>
          </div>

          <DialogFooter className="flex-none items-center gap-2 border-t border-slate-200 bg-slate-50 p-4 sm:justify-between">
            {results ? (
              <>
                <span className="text-xs text-slate-500">
                  Проверено: {results.length} · прошли: {results.filter((r) => r.status === 'PASSED').length}
                </span>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => { setOpen(false); setSelected(new Set()) }}>Готово</Button>
                  <Button variant="outline" onClick={() => { setResults(null); setPhotos({}) }}>Ещё проверка</Button>
                </div>
              </>
            ) : (
              <>
                <span className="text-xs text-slate-500">
                  {busy ? 'Нейросеть читает паспорта — 5–90 секунд на документ, окно закрывать не нужно' : `Фото загружено: ${Object.keys(photos).length} из ${selectedDrivers.length}`}
                </span>
                {busy ? (
                  <span className="flex items-center gap-2 text-sm text-slate-600">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Проверяем…
                  </span>
                ) : (
                  <Button
                    disabled={selectedDrivers.length === 0 || selectedDrivers.some((d) => !photos[d.id])}
                    onClick={() => void runVerify()}
                  >
                    <CheckCheck className="h-4 w-4" aria-hidden />
                    Выполнить нейропроверку
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* окно журнала: последняя проверка водителя */}
      <Dialog open={logCheck !== null} onOpenChange={(v) => { if (!v) setLogCheck(null) }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle className="text-base">Проверка: {logCheck?.fullName}</DialogTitle>
            <DialogDescription>
              {logCheck?.lastCheck ? checkSummary(logCheck.lastCheck) : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-xl space-y-3">
          {logCheck?.lastCheck && (
            <div className="space-y-3">
              <StatusDot dot={logCheck.lastCheck.status === 'PASSED' ? 'bg-emerald-500' : 'bg-red-500'} tone={logCheck.lastCheck.status === 'PASSED' ? undefined : 'danger'}>
                {logCheck.lastCheck.status === 'PASSED' ? 'Проверен' : 'Не прошёл проверку'}
              </StatusDot>
              {logCheck.lastCheck.message && <p className="text-sm text-slate-600">{logCheck.lastCheck.message}</p>}
              {logCheck.lastCheck.rows.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-slate-100">
                  <RowsTable rows={logCheck.lastCheck.rows} />
                </div>
              )}
              {logCheck.lastCheck.issues.length > 0 && (
                <ul className="list-inside list-disc text-xs text-amber-700">
                  {logCheck.lastCheck.issues.map((issue, i) => <li key={i}>{issue}</li>)}
                </ul>
              )}
            </div>
          )}
          </div>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
