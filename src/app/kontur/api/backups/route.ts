import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless } from '@/lib/kontur/access'
import { plog } from '@/lib/platform-log'
import {
  createSnapshot, dbInfo, deleteSnapshot, listBackups, loadBackupSettings, rotateBackups,
  restoreFromBackupFile, restoreFromUpload, safeBackupPath, saveBackupSettings, backupDir,
} from '@/lib/backup'
import { readFileSync } from 'node:fs'

export const dynamic = 'force-dynamic'

// Резервные копии платформы — раздел «Функции» → «Резервные копии»
// (администрация, право section:adminDb). Директива 2026-12-25: «снять копию
// всей БД и загрузить, если что-то упало, и продолжить работать без потерь».
//
//   GET  /api/backups                       → состояние: файл/размер/целостность
//                                            базы, настройки, список снимков
//   GET  /api/backups?download=<имя>        → скачать снимок (файл .db)
//   POST /api/backups { action:'create' }   → снять снимок сейчас (VACUUM INTO)
//   POST /api/backups { action:'restore', name }      → восстановиться из снимка
//   POST /api/backups { action:'delete', name }      → удалить снимок
//   POST /api/backups { action:'settings', auto… }  → настройки авто-копий
//   POST /api/backups (multipart, поле file)         → загрузить файл бэкапа
//                                                      и восстановиться из него
//
// Восстановление: до любых изменений платформа снимает страховочную копию
// текущего состояния (aemz-…-pre-restore.db) — ошибочное восстановление
// тоже откатываемо. Всё выполняется одной транзакцией: сбой — откат.

type SessionUser = Awaited<ReturnType<typeof getSessionUser>>

async function denied(user: SessionUser): Promise<NextResponse | null> {
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  return denyUnless(user, 'section:adminDb')
}

export async function GET(req: Request) {
  const user = await getSessionUser()
  const no = await denied(user)
  if (no) return no

  // скачивание снимка: ?download=aemz-20261225-041500-auto.db
  const download = new URL(req.url).searchParams.get('download')
  if (download) {
    const path = safeBackupPath(download)
    if (!path) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Снимок с таким именем не найден' } }, { status: 404 })
    }
    const bytes = readFileSync(path)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${download}"`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'no-store',
      },
    })
  }

  const [info, settings, backups] = await Promise.all([dbInfo(), Promise.resolve(loadBackupSettings()), Promise.resolve(listBackups())])
  return NextResponse.json({ info, settings, backups, dir: backupDir() })
}

export async function POST(req: Request) {
  const user = await getSessionUser()
  const no = await denied(user)
  if (no) return no
  const actor = user ? { login: user.login, name: user.fullName, role: user.role } : undefined

  // —— загруженный файл бэкапа (multipart) → восстановление ——
  const contentType = req.headers.get('content-type') ?? ''
  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: { code: 'BAD', message: 'Не получен файл (поле file)' } }, { status: 400 })
    }
    if (file.size < 100) {
      return NextResponse.json({ error: { code: 'BAD', message: 'Файл слишком мал — это не база платформы' } }, { status: 400 })
    }
    if (file.size > 512 * 1024 * 1024) {
      return NextResponse.json({ error: { code: 'BAD', message: 'Файл больше 512 МБ — проверьте, тот ли это снимок' } }, { status: 400 })
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    try {
      const report = await restoreFromUpload(bytes)
      await plog({
        type: 'BACKUP_RESTORE',
        source: 'backups',
        actor,
        objectType: 'backup',
        objectId: file.name,
        message: `База восстановлена из загруженного файла «${file.name}»: ${report.tablesRestored} таблиц, ${report.rowsRestored} строк. Страховка: ${report.safetySnapshot}`,
        meta: { ...report, uploadedFile: file.name },
      })
      return NextResponse.json({ report })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await plog({
        type: 'BACKUP_RESTORE',
        source: 'backups',
        actor,
        level: 'ERROR',
        objectType: 'backup',
        objectId: file.name,
        message: `Восстановление из файла не удалось: ${message}`,
      })
      return NextResponse.json({ error: { code: 'RESTORE', message: `Восстановление не удалось: ${message}` } }, { status: 400 })
    }
  }

  // —— JSON-действия ——
  const body = await req.json().catch(() => ({})) as {
    action?: string
    name?: string
    autoEnabled?: boolean
    autoIntervalHours?: number
    keep?: number
  }

  if (body.action === 'create') {
    try {
      const snap = await createSnapshot('manual')
      rotateBackups()
      await plog({
        type: 'BACKUP_CREATE',
        source: 'backups',
        actor,
        objectType: 'backup',
        objectId: snap.name,
        message: `Снят снимок базы: ${snap.name} (${Math.round((snap.sizeBytes / 1024 / 1024) * 10) / 10} МБ)`,
      })
      return NextResponse.json({ snapshot: snap, backups: listBackups() })
    } catch (e) {
      return NextResponse.json({ error: { code: 'CREATE', message: `Снимок не создался: ${e instanceof Error ? e.message : String(e)}` } }, { status: 500 })
    }
  }

  if (body.action === 'restore') {
    const path = safeBackupPath(String(body.name ?? ''))
    if (!path) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Снимок с таким именем не найден' } }, { status: 404 })
    }
    try {
      const report = await restoreFromBackupFile(path)
      await plog({
        type: 'BACKUP_RESTORE',
        source: 'backups',
        actor,
        objectType: 'backup',
        objectId: String(body.name),
        message: `База восстановлена из снимка ${body.name}: ${report.tablesRestored} таблиц, ${report.rowsRestored} строк. Страховка: ${report.safetySnapshot}`,
        meta: report,
      })
      return NextResponse.json({ report })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await plog({
        type: 'BACKUP_RESTORE',
        source: 'backups',
        actor,
        level: 'ERROR',
        objectType: 'backup',
        objectId: String(body.name),
        message: `Восстановление из снимка не удалось: ${message}`,
      })
      return NextResponse.json({ error: { code: 'RESTORE', message: `Восстановление не удалось: ${message}` } }, { status: 400 })
    }
  }

  if (body.action === 'delete') {
    const ok = deleteSnapshot(String(body.name ?? ''))
    if (!ok) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Снимок не найден или уже удалён' } }, { status: 404 })
    }
    await plog({
      type: 'BACKUP_DELETE',
      source: 'backups',
      actor,
      objectType: 'backup',
      objectId: String(body.name),
      message: `Снимок удалён: ${body.name}`,
    })
    return NextResponse.json({ backups: listBackups() })
  }

  if (body.action === 'settings') {
    const settings = saveBackupSettings({
      autoEnabled: body.autoEnabled,
      autoIntervalHours: body.autoIntervalHours,
      keep: body.keep,
    })
    await plog({
      type: 'BACKUP_SETTINGS',
      source: 'backups',
      actor,
      objectType: 'backup',
      message: `Настройки авто-копий: ${settings.autoEnabled ? `каждые ${settings.autoIntervalHours} ч` : 'выключены'} · хранить ${settings.keep}`,
    })
    return NextResponse.json({ settings, backups: listBackups() })
  }

  return NextResponse.json({ error: { code: 'BAD', message: 'Неизвестное действие' } }, { status: 400 })
}
