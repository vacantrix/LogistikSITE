'use client'

/**
 * Кнопки «Загрузить» и «Выгрузить» — единая система обмена файлами разделов.
 *
 * «Шаблон» — пустой xlsx раздела: заголовки колонок, строка-пример и лист
 * «Инструкция». У каждого наполняемого раздела свой шаблон (водители, тягачи,
 * прицепы — отдельно; заказы, контакты — отдельно).
 * «Загрузить» — диалог выбора файла: строки проверяются, запись создаётся
 * или обновляется; итог — отчёт «создано / обновлено / ошибки по строкам».
 * «Выгрузить» — живые данные раздела в xlsx (реестр, справочник, журнал, логи).
 *
 * importable — раздел наполняется файлами (шаблон + загрузка); без него —
 * только «Выгрузить» (реестры и журналы читаются, но не загружаются обратно).
 * params — фильтры выгрузки (журнал: уровень и профиль; логи: вид).
 * onDone — обновить раздел после успешной загрузки (живые данные).
 */
import { useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { getSessionToken, UNAUTHORIZED_EVENT } from '@/lib/api'

/** ответ сервера после загрузки: сколько строк легло и что не прошло */
export interface IoImportResult {
  title: string
  created: number
  updated: number
  skipped?: number
  errors: { row: number; message: string }[]
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getSessionToken()
  return token ? { Authorization: `Bearer ${token}`, ...extra } : extra
}

/** ответ сервера: ошибка — исключение; 401 — экран входа (как весь api) */
async function resJson<T>(res: Response): Promise<T> {
  if (res.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
  return data
}

/** скачать файл из ответа: имя — из Content-Disposition (кириллица), blob — в загрузки.
 *  Вынесено наружу: крупные стилевые выгрузки (например, «Рейсы по дням») живут
 *  своими кнопками в разделах — им нужно то же сохранение, что у IoButtons. */
export async function saveBlob(res: Response, fallback: string): Promise<string> {
  const cd = res.headers.get('content-disposition') ?? ''
  const star = cd.match(/filename\*=UTF-8''([^;]+)/)
  const plain = cd.match(/filename="?([^";]+)"?/)
  const name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : fallback
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
  return name
}

export function IoButtons({ dataset, label, importable = false, params, onDone, size = 'sm' }: {
  /** id набора данных (src/lib/io/registry.ts) */
  dataset: string
  /** своя подпись кнопки выгрузки (например, «Выгрузить рейсы») */
  label?: string
  importable?: boolean
  /** фильтры выгрузки — передаются на сервер как есть */
  params?: Record<string, string>
  /** обновить раздел после успешной загрузки */
  onDone?: () => void
  size?: 'sm' | 'default'
}) {
  const { toast } = useToast()
  const [exporting, setExporting] = useState(false)
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<IoImportResult | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const downloadTemplate = async () => {
    try {
      const res = await fetch('/api/io/template', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: dataset }),
      })
      if (!res.ok) await resJson(res) // ошибка сервера → сообщение из ответа
      const name = await saveBlob(res, 'шаблон.xlsx')
      toast({ title: 'Шаблон скачан', description: `${name} — заполните и загрузите кнопкой «Загрузить»` })
    } catch (e) {
      toast({ title: 'Не удалось скачать шаблон', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    }
  }

  const exportXlsx = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const res = await fetch('/api/io/export', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: dataset, params: params ?? {} }),
      })
      if (!res.ok) await resJson(res)
      const name = await saveBlob(res, 'выгрузка.xlsx')
      toast({ title: 'Выгрузка готова', description: name })
    } catch (e) {
      toast({ title: 'Не удалось выгрузить', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  const doImport = async () => {
    if (!file || busy) return
    setBusy(true)
    try {
      const form = new FormData()
      form.append('id', dataset)
      form.append('file', file)
      const res = await fetch('/api/io/import', { method: 'POST', headers: authHeaders(), body: form })
      const data = await resJson<IoImportResult>(res)
      setReport(data)
      if (data.errors.length === 0) {
        toast({ title: `Загружено: ${data.title}`, description: `создано ${data.created}, обновлено ${data.updated}` })
      } else {
        toast({
          title: `Загружено с ошибками: ${data.title}`,
          description: `создано ${data.created}, обновлено ${data.updated}, ошибок ${data.errors.length}`,
          variant: 'destructive',
        })
      }
      if (data.created + data.updated > 0) onDone?.()
    } catch (e) {
      toast({ title: 'Файл не загружен', description: e instanceof Error ? e.message : 'Повторите', variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {importable && (
          <>
            <Button
              variant="outline" size={size} className="h-9 gap-1.5"
              onClick={() => void downloadTemplate()}
              title="Скачать пустой шаблон загрузки (xlsx): колонки, строка-пример и инструкция"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden />
              Шаблон
            </Button>
            <Button
              variant="outline" size={size} className="h-9 gap-1.5"
              onClick={() => { setFile(null); setReport(null); setOpen(true) }}
              title="Загрузить заполненный шаблон: строки создадутся или обновятся"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden />
              Загрузить
            </Button>
          </>
        )}
        <Button
          variant="outline" size={size} className="h-9 gap-1.5"
          onClick={() => void exportXlsx()} disabled={exporting}
          title="Выгрузить данные раздела в Excel (xlsx)"
        >
          {exporting
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            : <Download className="h-3.5 w-3.5" aria-hidden />}
          {label ?? 'Выгрузить'}
        </Button>
      </div>

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setFile(null); setReport(null) } }}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>Загрузка из файла</DialogTitle>
            <DialogDescription>
              Заполненный шаблон раздела (xlsx или csv): строки создадутся, существующие записи — обновятся.
              Пустые ячейки не затирают заполненные поля.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-lg">
          {!report ? (
            <div className="space-y-3">
              <input
                ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null) }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 px-4 py-8 text-center transition-colors hover:border-blue-400 hover:bg-blue-50/40"
              >
                <FileSpreadsheet className="h-7 w-7 text-slate-400" aria-hidden />
                <span className="text-sm font-medium text-slate-700">
                  {file ? file.name : 'Выберите файл: шаблон xlsx или csv'}
                </span>
                <span className="text-xs text-slate-500">
                  {file ? `${(file.size / 1024).toFixed(0)} КБ — нажмите «Загрузить»` : 'до 5 МБ; Excel и CSV'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void downloadTemplate()}
                className="text-sm text-blue-700 underline-offset-2 hover:underline"
              >
                Скачать шаблон с инструкцией
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                <span>
                  Создано: <b>{report.created}</b> · Обновлено: <b>{report.updated}</b>
                  {report.skipped ? ` · пустых строк пропущено: ${report.skipped}` : ''}
                </span>
              </div>
              {report.errors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
                  <div className="mb-1.5 flex items-center gap-2 font-medium">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                    Не загружено строк: {report.errors.length}
                  </div>
                  <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                    {report.errors.slice(0, 30).map((er, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="shrink-0 font-mono">стр. {er.row}</span>
                        <span>{er.message}</span>
                      </li>
                    ))}
                    {report.errors.length > 30 && (
                      <li className="text-slate-500">…и ещё {report.errors.length - 30}</li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}

          </div>
          </div>

          <DialogFooter className="flex-none gap-2 border-t border-slate-200 bg-slate-50 p-4">
            {!report && (
              <>
                <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Отмена</Button>
                <Button onClick={() => void doImport()} disabled={!file || busy}>
                  {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
                  Загрузить
                </Button>
              </>
            )}
            {report && (
              <Button
                onClick={() => { setFile(null); setReport(null); if (fileRef.current) fileRef.current.value = '' }}
                variant="outline"
              >
                Загрузить ещё файл
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
