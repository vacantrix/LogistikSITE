import { NextResponse, type NextRequest } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { ioDataset, type IoActor } from '@/lib/io/registry'
import { parseImportFile } from '@/lib/io/xlsx'
import { plog, plogError } from '@/lib/platform-log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BYTES = 5 * 1024 * 1024 // 5 МБ — справочник или заказы в один файл

/**
 * POST /api/io/import — загрузка файла по шаблону раздела (multipart form-data:
 * file — xlsx/csv, id — набор данных). Каждая строка проверяется и применяется
 * отдельно: ошибки по строкам не останавливают загрузку, итог — отчёт
 * «создано / обновлено / ошибки с номерами строк». Шаблон без данных
 * скачивается отдельно: POST /api/io/template.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (user instanceof NextResponse) return user

  const form = await req.formData().catch(() => null)
  const idRaw = form?.get('id')
  const dataset = typeof idRaw === 'string' ? ioDataset(idRaw) : undefined
  if (!dataset || !dataset.importable || !dataset.permImport || !dataset.importRows) {
    return NextResponse.json({ error: 'Неизвестный набор для загрузки — скачайте шаблон из раздела' }, { status: 404 })
  }
  if (!(await allowedFor(user, dataset.permImport))) {
    return NextResponse.json({ error: permDenied(dataset.permImport) }, { status: 403 })
  }

  const file = form?.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Выберите файл — заполненный шаблон xlsx или csv' }, { status: 400 })
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'Файл больше 5 МБ — разбейте на несколько загрузок' }, { status: 400 })
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer())
    const { rows, skipped } = parseImportFile(buffer, dataset)
    if (!rows.length) {
      return NextResponse.json({ error: 'В файле нет заполненных строк — заполните шаблон и загрузите снова' }, { status: 400 })
    }
    const actor: IoActor = { id: user.id, login: user.login, name: user.name, role: user.role, carrierId: user.carrierId }
    const report = await dataset.importRows(rows, actor)
    const total = report.created + report.updated
    await plog({
      type: 'IO_IMPORTED', source: 'api/io/import',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Загрузка «${dataset.title}» (${file.name}): создано ${report.created}, обновлено ${report.updated}`
        + (report.errors.length ? `, ошибок ${report.errors.length}` : '')
        + (skipped ? `, пустых строк пропущено ${skipped}` : ''),
      meta: { dataset: dataset.id, file: file.name, created: report.created, updated: report.updated, errors: report.errors.slice(0, 50) },
    })
    return NextResponse.json({ ...report, skipped, fileName: file.name })
  } catch (e) {
    await plogError('api/io/import', e, {
      type: 'IO_IMPORT_FAILED', source: 'api/io/import',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Не удалось загрузить файл в «${dataset.title}» (${file.name})`,
    })
    const message = e instanceof Error ? e.message : 'Не удалось разобрать файл'
    return NextResponse.json({ error: `Файл не принят: ${message}` }, { status: 400 })
  }
}
