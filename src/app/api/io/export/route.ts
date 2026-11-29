import { NextResponse, type NextRequest } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { ioDataset } from '@/lib/io/registry'
import { buildExportBook, exportFileName, fileMime } from '@/lib/io/xlsx'
import { plog, plogError } from '@/lib/platform-log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/io/export — выгрузка раздела в xlsx: колонки раздела + живые данные.
 * Тело: { id, params? } — params передаёт фильтры раздела (например, журнал —
 * уровень и профиль). Выгрузка пишется в журнал платформы.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (user instanceof NextResponse) return user

  const body = (await req.json().catch(() => null)) as { id?: unknown; params?: Record<string, unknown> } | null
  const dataset = typeof body?.id === 'string' ? ioDataset(body.id) : undefined
  if (!dataset) return NextResponse.json({ error: 'Неизвестный раздел выгрузки' }, { status: 404 })
  if (!(await allowedFor(user, dataset.permView))) {
    return NextResponse.json({ error: permDenied(dataset.permView) }, { status: 403 })
  }

  const params: Record<string, string> = {}
  for (const [k, v] of Object.entries(body?.params ?? {})) {
    if (typeof v === 'string' && v) params[k] = v.slice(0, 200)
  }

  try {
    const rows = await dataset.loadRows(params)
    const name = exportFileName(dataset)
    await plog({
      type: 'IO_EXPORTED', source: 'api/io/export',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Выгрузка «${dataset.title}»: ${rows.length} строк — файл ${name}`,
    })
    return new NextResponse(new Uint8Array(buildExportBook(dataset, rows)), {
      headers: {
        'Content-Type': fileMime(name),
        'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    await plogError('api/io/export', e, {
      type: 'IO_EXPORT_FAILED', source: 'api/io/export',
      actor: { login: user.login, name: user.name, role: user.role },
      message: `Не удалось выгрузить «${dataset.title}»`,
    })
    return NextResponse.json({ error: 'Не удалось сформировать выгрузку — повторите' }, { status: 500 })
  }
}
