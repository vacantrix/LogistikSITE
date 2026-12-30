'use client'

/** «База данных» — просмотр записей платформы (только администрация).
 *
 *  Раздел показывает, что платформа сама записала в свои таблицы, — без
 *  редактирования: записи создаются работой разделов и каналов (заявки,
 *  справочники, журнал, ATI.SU), руками их менять не нужно.
 *
 *  Длинные значения по умолчанию скрыты «звёздочками», чтобы экран не
 *  вываливал всё сразу (имена, токены, файлы). Клик по строке или по
 *  звёздочкам открывает запись целиком — со всеми значениями полностью. */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Database, Loader2, Search } from 'lucide-react'
import {
  EmptyState, ErrorBlock, LoadingBlock, NoticeLine, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import type { AdminDbTableData, AdminDbTableDTO } from '@/lib/types'

type AdminDbColumn = AdminDbTableData['columns'][number]
type AdminDbCell = string | number | boolean | null

/** Значение длиннее этого порога скрыто «звёздочками»: экран не показывает всё сразу */
const MASK_LIMIT = 20
/** Ровный ряд точек — одна и та же ширина у всех скрытых значений */
const DOTS = '••••••••••••'
/** В окне записи строка длиннее этого порога разворачивается в прокручиваемый блок */
const LONG_VALUE = 120

/** ISO → «ДД.ММ.ГГГГ ЧЧ:мм» (уже отформатированное значение возвращается как есть) */
const fmtDateTime = (v: string): string => {
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function AdminDbTab({ liveTick }: TabProps) {
  const { toast } = useToast()
  const [tables, setTables] = useState<AdminDbTableDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [tableKey, setTableKey] = useState('')
  const [data, setData] = useState<AdminDbTableData | null>(null)
  const [tableLoading, setTableLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('') // отправленный поисковый запрос

  // окно записи: id открытой строки и её полные значения (сервер отдаёт без обрезки)
  const [viewId, setViewId] = useState<string | null>(null)
  const [viewValues, setViewValues] = useState<Record<string, AdminDbCell> | null>(null)
  const [viewLoading, setViewLoading] = useState(false)

  const loadTables = useCallback(async () => {
    try {
      const t = await api.adminDbTables()
      setTables(t.tables)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  // тихий режим (автообновление): без спиннера и тостов — строки обновляются на месте
  const loadRows = useCallback(async (key: string, q: string, opts?: { silent?: boolean }) => {
    if (!key) return
    const silent = !!opts?.silent
    if (!silent) setTableLoading(true)
    try {
      const res = await api.adminDbTable(key, q ? { q } : {})
      setData(res.data ?? null)
      setError(null)
    } catch (e) {
      if (silent) return // тихое обновление молчит: прежние строки остаются
      toast({
        title: 'Не удалось загрузить таблицу',
        description: e instanceof Error ? e.message : 'Попробуйте ещё раз',
        variant: 'destructive',
      })
    } finally {
      if (!silent) setTableLoading(false)
    }
  }, [toast])

  useEffect(() => { void loadTables() }, [loadTables])

  // живое окно: список таблиц и строки открытой таблицы остаются свежими — общий
  // «пульс» платформы + страховочный интервал; окно записи не трогаем
  const tableKeyRef = useRef('')
  const queryRef = useRef('')
  useEffect(() => { tableKeyRef.current = tableKey }, [tableKey])
  useEffect(() => { queryRef.current = query }, [query])
  const silentRefresh = useCallback(() => {
    void loadTables()
    if (tableKeyRef.current) void loadRows(tableKeyRef.current, queryRef.current, { silent: true })
  }, [loadTables, loadRows])
  useLiveTab(silentRefresh, liveTick, 20_000)

  const selectTable = (key: string) => {
    setTableKey(key)
    setSearch('')
    setQuery('')
    setData(null)
    void loadRows(key, '')
  }

  const submitSearch = (e: FormEvent) => {
    e.preventDefault()
    if (!tableKey) return
    setQuery(search)
    void loadRows(tableKey, search)
  }

  /** Открыть запись целиком: сервер отдаёт все поля без обрезки длинных строк */
  const openRecord = useCallback(async (id: string) => {
    if (!tableKey) return
    setViewId(id)
    setViewValues(null)
    setViewLoading(true)
    try {
      const res = await api.adminDbTable(tableKey, { id })
      if (!res.row) throw new Error('Запись не найдена')
      setViewValues(res.row.values)
    } catch (e) {
      toast({
        title: 'Не удалось открыть запись',
        description: e instanceof Error ? e.message : 'Попробуйте ещё раз',
        variant: 'destructive',
      })
      setViewId(null)
    } finally {
      setViewLoading(false)
    }
  }, [tableKey, toast])

  const closeRecord = () => { setViewId(null); setViewValues(null) }

  /** Ячейка таблицы: короткие значения видны сразу, длинные — «звёздочками» */
  const cell = (col: AdminDbColumn, v: AdminDbCell) => {
    if (v === null) return <span className="text-slate-400">—</span>
    if (col.kind === 'boolean') {
      return <StatusDot dot={v ? 'bg-emerald-500' : 'bg-slate-400'}>{v ? 'Да' : 'Нет'}</StatusDot>
    }
    if (col.kind === 'datetime') return <span className="whitespace-nowrap text-slate-600">{fmtDateTime(String(v))}</span>
    if (col.kind === 'number') return <span className="whitespace-nowrap font-mono text-xs text-slate-900">{String(v)}</span>
    const s = String(v)
    if (s.length <= MASK_LIMIT) return <span className="text-slate-600">{s}</span>
    return (
      <span
        className="cursor-pointer select-none font-mono text-xs tracking-wider text-slate-500 decoration-slate-400 underline-offset-4 transition-colors hover:text-slate-900 hover:underline hover:decoration-dotted"
        title={`Значение скрыто (${s.length} симв.) — нажмите, чтобы открыть запись`}
      >
        {DOTS}
      </span>
    )
  }

  if (tables === null && !error) return <LoadingBlock label="Загрузка таблиц…" />
  if (error && !tables) return <ErrorBlock message={error} onRetry={() => { setError(null); void loadTables() }} />

  const currentLabel = data?.table.label ?? tables?.find((t) => t.key === tableKey)?.label ?? ''
  const columns = data?.columns ?? []

  return (
    <div>
      <SectionHeader
        title="База данных"
        eyebrow="Администрирование"
        tone="slate"
        desc="Здесь вы можете посмотреть записи, которые платформа создаёт в своих таблицах: заявки, справочники, журнал, ATI.SU. Длинные значения скрыты звёздочками — кликните по строке, чтобы открыть запись целиком."
      />

      <NoticeLine tone="info" className="mb-4">
        Данные только для просмотра: записи создаёт сама платформа. Длинные значения скрыты
        звёздочками — экран не вываливает всё сразу. Кликните по строке, чтобы открыть запись полностью.
      </NoticeLine>

      {/* ——— Управление: таблица, поиск ——— */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="db-table">Таблица</Label>
          <Select value={tableKey} onValueChange={selectTable}>
            <SelectTrigger id="db-table" className="w-[250px]" aria-label="Таблица базы данных">
              <SelectValue placeholder="Выберите таблицу" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {(tables ?? []).map((t) => (
                <SelectItem key={t.key} value={t.key}>{t.label} · {t.count}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <form className="min-w-[220px] flex-1 space-y-1.5" onSubmit={submitSearch}>
          <Label htmlFor="db-search">Поиск</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              id="db-search"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по строкам…"
              aria-label="Поиск по строкам таблицы"
            />
          </div>
        </form>
      </div>

      {/* ——— Строки таблицы ——— */}
      {!tableKey && !error ? (
        <EmptyState
          icon={<Database className="h-8 w-8" aria-hidden />}
          title="Выберите таблицу"
        />
      ) : tableLoading && !data ? (
        <LoadingBlock label="Загрузка строк…" />
      ) : data ? (
        <>
          {data.truncated ? (
            <NoticeLine tone="info" className="mb-3">
              Показаны первые {data.rows.length} записей — уточните поиск
            </NoticeLine>
          ) : (
            <div className="mb-2 text-sm text-slate-500">Показано {data.rows.length} из {data.table.count}</div>
          )}

          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="font-mono text-xs">id</TableHead>
                      {columns.filter((c) => c.key !== 'id').map((c) => (
                        <TableHead key={c.key} className="font-mono text-xs">{c.key}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={columns.length} className="py-10 text-center text-sm text-slate-500">
                          Ничего не найдено
                        </TableCell>
                      </TableRow>
                    ) : data.rows.map((row) => (
                      <TableRow
                        key={row.id}
                        className="cursor-pointer"
                        title={`Открыть запись ${row.id} — все значения полностью`}
                        onClick={() => void openRecord(row.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void openRecord(row.id) }}
                        tabIndex={0}
                      >
                        <TableCell>
                          <span className="block max-w-[180px] break-all font-mono text-xs text-slate-500">
                            {row.id.length > MASK_LIMIT ? DOTS : row.id}
                          </span>
                        </TableCell>
                        {columns.filter((c) => c.key !== 'id').map((c) => (
                          <TableCell key={c.key}>{cell(c, row.values[c.key] ?? null)}</TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* ——— Окно записи: просмотр всех значений полностью ——— */}
      {viewId && (
        <Dialog open onOpenChange={(o) => { if (!o) closeRecord() }}>
          <DialogContent fullscreen>
            <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
              <DialogTitle>Запись {viewId}</DialogTitle>
              <DialogDescription>
                Таблица «{currentLabel}» · все значения полностью
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-5">
              <div className="mx-auto max-w-2xl">
                {viewLoading ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-slate-500">
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                    Загрузка записи…
                  </div>
                ) : viewValues ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-400">id</div>
                      <div className="break-all font-mono text-xs text-slate-900">{viewId}</div>
                    </div>
                    {columns.filter((c) => c.key !== 'id').map((col) => {
                      const v = viewValues[col.key] ?? null
                      const long = typeof v === 'string' && v.length > LONG_VALUE
                      return (
                        <div key={col.key} className={`space-y-1.5 ${long ? 'sm:col-span-2' : ''}`}>
                          <div className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-400">{col.key}</div>
                          {v === null ? (
                            <div className="text-sm text-slate-400">—</div>
                          ) : col.kind === 'boolean' ? (
                            <StatusDot dot={v ? 'bg-emerald-500' : 'bg-slate-400'}>{v ? 'Да' : 'Нет'}</StatusDot>
                          ) : long ? (
                            <div className="max-h-44 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs leading-relaxed text-slate-800">
                              {String(v)}
                            </div>
                          ) : (
                            <div className={`break-words text-sm text-slate-800 ${col.kind === 'number' || col.kind === 'datetime' ? 'whitespace-nowrap' : ''}`}>
                              {col.kind === 'datetime' ? fmtDateTime(String(v)) : String(v)}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            <DialogFooter className="flex-none gap-2 border-t border-slate-200 bg-slate-50 p-4">
              <Button variant="outline" onClick={closeRecord}>Закрыть</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
