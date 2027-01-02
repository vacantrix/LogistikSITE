'use client'

/** «Функции» → «Резервные копии» — система восстановления платформы
 *  (директива 2026-12-25: «снять копию всей БД и загрузить, если что-то
 *  упало, и продолжить работать без каких-либо потерь»).
 *
 *  Снимок — консистентная копия всей базы (VACUUM INTO): скачивается на
 *  компьютер и хранится локально на сервере; восстановление — из локального
 *  снимка или из загруженного файла. Перед каждым восстановлением платформа
 *  сама снимает страховочную копию текущего состояния — откат работает
 *  в обе стороны.
 *
 *  Оформление — единый строй «Функций платформы» (как у «Токена ATI.SU»):
 *  полноширинные карточки, иконка + заголовок + статус-пилюля, светлые
 *  бесшовные вставки внутри, минимум цвета. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { InfoTip, SectionHeader, useLiveTab } from '@/components/platform/common'
import { useToast } from '@/hooks/use-toast'
import { authFetch } from '@/lib/kontur/session-token'
import {
  ArchiveRestore, CheckCircle2, DatabaseBackup, Download, HardDriveDownload, Loader2, RefreshCw,
  ShieldCheck, Trash2, Upload,
} from 'lucide-react'

type BackupFile = {
  name: string
  sizeBytes: number
  createdAt: string
  kind: 'auto' | 'manual' | 'pre-restore' | 'upload'
  kindLabel: string
}

type BackupSettings = {
  autoEnabled: boolean
  autoIntervalHours: number
  keep: number
  lastAutoAt: string | null
}

type DbInfo = { file: string; sizeBytes: number; integrity: string }

type RestoreReport = {
  safetySnapshot: string
  tablesRestored: number
  rowsRestored: number
  emptiedTables: string[]
  skippedTables: string[]
  warnings: string[]
  tookMs: number
}

const fmtSize = (bytes: number): string => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} КБ`
  return `${bytes} Б`
}

const fmtDate = (iso: string): string => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

export function BackupsTab({ liveTick }: { liveTick: number }) {
  const { toast } = useToast()
  const [info, setInfo] = useState<DbInfo | null>(null)
  const [settings, setSettings] = useState<BackupSettings | null>(null)
  const [backups, setBackups] = useState<BackupFile[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [report, setReport] = useState<RestoreReport | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'snapshot' | 'upload'; name: string } | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/backups')
      const json = await res.json().catch(() => null)
      if (res.ok && json) {
        setInfo(json.info as DbInfo)
        setSettings(json.settings as BackupSettings)
        setBackups(json.backups as BackupFile[])
      }
    } catch {
      /* тихо — следующий тик повторит */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useLiveTab(load, liveTick)

  const act = async (body: Record<string, unknown>, busyKey: string, okTitle: string): Promise<unknown> => {
    setBusy(busyKey)
    try {
      const res = await authFetch('/api/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      if (json?.backups) setBackups(json.backups as BackupFile[])
      if (json?.settings) setSettings(json.settings as BackupSettings)
      toast({ title: okTitle, description: json?.message })
      return json
    } catch (e) {
      toast({ title: 'Не получилось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
      return null
    } finally {
      setBusy('')
    }
  }

  // ——— снять снимок и сразу забрать файл на компьютер ———
  // две кнопки («снять» + «скачать») слиты в одну: администратору в бою
  // важно ОДНО действие — «я застрахован и файл у меня», а не два клика
  const snapshotAndDownload = async () => {
    setReport(null)
    setBusy('create')
    try {
      const res = await authFetch('/api/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create' }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      if (json?.backups) setBackups(json.backups as BackupFile[])
      const name = (json?.snapshot as { name?: string } | undefined)?.name
      if (!name) throw new Error('Снимок создан, но имя не получено — скачайте его из списка ниже')
      // тот же файл, что лёг на сервер — скачиваем без второго запроса состояния
      const res2 = await authFetch(`/api/backups?download=${encodeURIComponent(name)}`)
      if (!res2.ok) throw new Error(`Скачивание не удалось (HTTP ${res2.status}) — файл остался на сервере`)
      const blob = await res2.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
      toast({ title: 'Снимок снят и скачан', description: name })
    } catch (e) {
      toast({ title: 'Не получилось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }

  // ——— восстановление из локального снимка / загруженного файла ———
  const doRestore = async () => {
    if (!confirm) return
    const { kind, name } = confirm
    setConfirm(null)
    setBusy(`restore-${name}`)
    try {
      if (kind === 'snapshot') {
        const res = await authFetch('/api/backups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'restore', name }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
        setReport(json.report as RestoreReport)
        toast({ title: 'База восстановлена', description: `${json.report.tablesRestored} таблиц · ${json.report.rowsRestored} строк` })
      } else if (pendingFile) {
        const form = new FormData()
        form.append('file', pendingFile)
        const res = await authFetch('/api/backups', { method: 'POST', body: form })
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
        setReport(json.report as RestoreReport)
        toast({ title: 'База восстановлена из файла', description: `${json.report.tablesRestored} таблиц · ${json.report.rowsRestored} строк` })
      }
      setPendingFile(null)
      if (fileRef.current) fileRef.current.value = ''
      await load()
    } catch (e) {
      toast({ title: 'Восстановление не удалось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }

  const download = async (name: string) => {
    setBusy(`download-${name}`)
    try {
      const res = await authFetch(`/api/backups?download=${encodeURIComponent(name)}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)
      toast({ title: 'Снимок скачан', description: name })
    } catch (e) {
      toast({ title: 'Не удалось скачать', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }

  const saveSettings = () => {
    if (!settings) return
    void act(
      { action: 'settings', autoEnabled: settings.autoEnabled, autoIntervalHours: settings.autoIntervalHours, keep: settings.keep },
      'settings',
      'Настройки авто-копий сохранены',
    )
  }

  // самый свежий снимок — строка «последний: …» у объединённой кнопки
  const latest = backups && backups.length > 0 ? backups[0] : null

  return (
    <div className="space-y-4">
      <SectionHeader eyebrow="Функции платформы" tone="blue" title="Резервные копии"
        desc={(
          <div className="space-y-1.5 font-normal">
            <span className="block">Ваша страховка на случай сбоя сервера. Одна кнопка ниже снимает полную копию базы и сразу скачивает файл на этот компьютер — храните его вне сервера.</span>
            <span className="block">После сбоя загрузите файл обратно — работа продолжится без потерь: заявки, документы, справочники и журнал. Перед любым восстановлением платформа сама страхует текущее состояние, так что ошибочный откат можно отменить.</span>
          </div>
        )}
      >
        <span
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-500"
          title="Карточка обновляется сама: события платформы и опрос каждые 15 секунд"
        >
          {loading
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            : <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />}
          {loading ? 'обновляем…' : 'автообновление'}
        </span>
      </SectionHeader>

      {/* ==================== Состояние базы ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <DatabaseBackup className="h-4 w-4 text-violet-500" aria-hidden />
            База платформы
            <InfoTip label="Что делает кнопка">
              <span className="block">Кнопка снимает консистентную копию всей базы и сразу скачивает файл .db на этот компьютер.</span>
              <span className="block">Файл храните где угодно — NAS, флешка, облако. После сбоя он полностью восстанавливает платформу: заявки, документы, справочники и журнал.</span>
            </InfoTip>
            {info && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-px text-[10px] font-bold ${info.integrity === 'ok' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>
                <span className={`h-2 w-2 rounded-full ${info.integrity === 'ok' ? 'bg-emerald-500' : 'bg-red-500'}`} aria-hidden />
                {info.integrity === 'ok' ? 'целостность: ок' : `целостность: ${info.integrity}`}
              </span>
            )}
          </div>
          {info && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <span className="font-mono" title="Путь файла базы на сервере">{info.file}</span>
              <span className="font-semibold">{fmtSize(info.sizeBytes)}</span>
              <span className="text-slate-500">{backups?.length ?? 0} снимков на сервере</span>
            </div>
          )}

          {/* ——— Снять снимок и сразу забрать на компьютер ——— */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm" className="h-9"
              disabled={busy === 'create'}
              title="Снять полную копию базы и сразу скачать файл на компьютер"
              onClick={() => void snapshotAndDownload()}
            >
              {busy === 'create' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden /> : <HardDriveDownload className="mr-1 h-3.5 w-3.5" aria-hidden />}
              {busy === 'create' ? 'Снимаем базу…' : 'Снять снимок и скачать'}
            </Button>
            {latest && (
              <span className="text-xs text-slate-500">
                последний: <span className="font-mono">{latest.name}</span> · {fmtSize(latest.sizeBytes)}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ==================== Авто-копии ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <RefreshCw className="h-4 w-4 text-sky-500" aria-hidden />
            Автоматические копии
            <InfoTip label="Как работает автосъём">
              <span className="block">Платформа сама снимает копии по расписанию и хранит на сервере последние N — старые удаляет ротация, любые виды.</span>
              <span className="block">На сервере копии остаются, пока не сработает ротация — внешний файл надёжнее. Перед крупными изменениями снимите копию кнопкой выше.</span>
            </InfoTip>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-px text-[10px] font-bold ${settings?.autoEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
              <span className={`h-2 w-2 rounded-full ${settings?.autoEnabled ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
              {settings?.autoEnabled ? 'работают' : 'выключены'}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-slate-500">{settings?.autoEnabled ? 'вкл.' : 'выкл.'}</span>
              <Switch
                aria-label="Автоматические снимки базы"
                checked={settings?.autoEnabled ?? false}
                onCheckedChange={(v) => setSettings((s) => (s ? { ...s, autoEnabled: v } : s))}
              />
            </div>
          </div>
          <div className="grid gap-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="backups-interval" className="text-xs text-slate-600">Интервал, часов</Label>
              <Input
                id="backups-interval" type="number" min={1} max={720} className="h-9"
                value={settings?.autoIntervalHours ?? 24}
                onChange={(e) => setSettings((s) => (s ? { ...s, autoIntervalHours: Number(e.target.value) } : s))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="backups-keep" className="text-xs text-slate-600">Хранить последних</Label>
              <Input
                id="backups-keep" type="number" min={1} max={90} className="h-9"
                value={settings?.keep ?? 7}
                onChange={(e) => setSettings((s) => (s ? { ...s, keep: Number(e.target.value) } : s))}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" className="h-8" disabled={busy === 'settings' || !settings} onClick={saveSettings}>
              {busy === 'settings' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden /> : <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden />}
              Сохранить настройки
            </Button>
            {settings?.lastAutoAt && (
              <span className="text-xs text-slate-500">последняя авто-копия: {fmtDate(settings.lastAutoAt)}</span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ==================== Восстановление из файла ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <Upload className="h-4 w-4 text-amber-500" aria-hidden />
            Восстановить из файла
            <InfoTip label="Что произойдёт при загрузке">
              <span className="block">Загрузите файл, который скачивали раньше (имя вида <span className="font-mono">aemz-20261225-041500-manual.db</span>).</span>
              <span className="block">Платформа проверит файл, сама снимет страховочную копию текущего состояния и заменит данные в одной транзакции — без перезапуска сервера. Ошиблись — откат по страховочной копии.</span>
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef} type="file" accept=".db" className="hidden"
              onChange={(e) => { setPendingFile(e.target.files?.[0] ?? null); setReport(null) }}
              aria-label="Файл снимка базы"
            />
            <Button size="sm" variant="outline" className="h-8" onClick={() => fileRef.current?.click()}>
              <Upload className="mr-1 h-3.5 w-3.5" aria-hidden /> Выбрать файл
            </Button>
            {pendingFile && (
              <>
                <span className="max-w-[280px] truncate font-mono text-xs text-slate-700" title={pendingFile.name}>
                  {pendingFile.name}
                </span>
                <span className="text-xs text-slate-500">{fmtSize(pendingFile.size)}</span>
                <Button
                  size="sm" className="h-8"
                  disabled={busy.startsWith('restore-')}
                  onClick={() => setConfirm({ kind: 'upload', name: pendingFile.name })}
                >
                  {busy.startsWith('restore-') ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden /> : <ArchiveRestore className="mr-1 h-3.5 w-3.5" aria-hidden />}
                  Восстановить из файла
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ==================== Снимки на сервере ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden />
            Снимки на сервере
            <InfoTip label="Как читать список">
              <span className="block">Ручные — сняты кнопкой выше, авто — по расписанию, страховочные — перед восстановлением.</span>
              <span className="block">Серверные копии живут до ротации: важное скачивайте на компьютер.</span>
            </InfoTip>
            <span className="text-xs font-normal text-slate-500">{backups?.length ?? 0} шт.</span>
          </div>
          {!loading && backups?.length === 0 && (
            <p className="text-xs text-slate-500">Снимков ещё нет — снимите первым или включите автокопии.</p>
          )}
          <div className="space-y-1.5">
            {(backups ?? []).map((b) => (
              <div key={b.name} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-slate-50 px-3 py-2">
                <span className="shrink-0 rounded-full bg-slate-200/80 px-2 py-px text-[10px] font-bold text-slate-600" title="Как появился снимок">
                  {b.kindLabel}
                </span>
                <span className="min-w-0 max-w-full break-all font-mono text-xs text-slate-800" title={b.name}>{b.name}</span>
                <span className="text-xs text-slate-500">{fmtSize(b.sizeBytes)}</span>
                <span className="text-xs text-slate-400">{fmtDate(b.createdAt)}</span>
                <span className="ml-auto flex items-center gap-1.5">
                  <Button
                    variant="outline" size="sm" className="h-7 gap-1 px-2 text-[11px]"
                    disabled={busy === `download-${b.name}`}
                    onClick={() => void download(b.name)}
                    aria-label={`Скачать снимок ${b.name}`}
                  >
                    {busy === `download-${b.name}` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Download className="h-3 w-3" aria-hidden />}
                    Скачать
                  </Button>
                  <Button
                    variant="outline" size="sm" className="h-7 gap-1 px-2 text-[11px]"
                    disabled={busy === `restore-${b.name}`}
                    onClick={() => { setReport(null); setConfirm({ kind: 'snapshot', name: b.name }) }}
                    aria-label={`Восстановить базу из снимка ${b.name}`}
                  >
                    {busy === `restore-${b.name}` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <ArchiveRestore className="h-3 w-3" aria-hidden />}
                    Восстановить
                  </Button>
                  <Button
                    variant="ghost" size="sm" className="h-7 w-7 p-0 text-slate-400 hover:text-red-600"
                    disabled={busy === `delete-${b.name}`}
                    onClick={() => { void act({ action: 'delete', name: b.name }, `delete-${b.name}`, 'Снимок удалён') }}
                    aria-label={`Удалить снимок ${b.name}`}
                    title="Удалить снимок с сервера"
                  >
                    {busy === `delete-${b.name}` ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Trash2 className="h-3 w-3" aria-hidden />}
                  </Button>
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ==================== Отчёт восстановления ==================== */}
      {report && (
        <Card className="rounded-xl border-slate-200 shadow-sm">
          <CardContent className="space-y-2 p-4">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
              База восстановлена
            </div>
            <div className="text-xs leading-relaxed text-slate-700">
              Таблиц: <b>{report.tablesRestored}</b> · строк: <b>{report.rowsRestored}</b> · время: <b>{(report.tookMs / 1000).toFixed(1)} с</b>.
              Откат: <span className="font-mono">{report.safetySnapshot}</span> — «Восстановить» по ней вернёт всё назад.
            </div>
            {report.warnings.length > 0 && (
              <ul className="list-disc space-y-1 pl-4 text-xs text-amber-700">
                {report.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* ——— подтверждение восстановления ——— */}
      <AlertDialog open={confirm != null} onOpenChange={(v) => { if (!v) setConfirm(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Восстановить базу из {confirm?.kind === 'upload' ? 'файла' : 'снимка'}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-slate-600">
                <span className="block font-mono text-xs">{confirm?.name}</span>
                <span>
                  Текущие данные будут заменены состоянием снимка. Страховочная копия текущего
                  состояния снимется автоматически — восстановление можно отменить.
                </span>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction className="bg-amber-600 hover:bg-amber-700" onClick={() => { void doRestore() }}>
              Да, восстановить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
