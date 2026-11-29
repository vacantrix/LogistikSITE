import { NextResponse, type NextRequest } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { ioDataset } from '@/lib/io/registry'
import { buildTemplateBook, templateFileName, fileMime } from '@/lib/io/xlsx'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/io/template — шаблон загрузки раздела (xlsx): заголовки колонок,
 * строка-пример и лист «Инструкция». Право — то же, что на загрузку раздела.
 * Тело: { id: 'directory-drivers' | 'own-orders' | … }.
 */
export async function POST(req: NextRequest) {
  const user = await requireUser()
  if (user instanceof NextResponse) return user

  const body = (await req.json().catch(() => null)) as { id?: unknown } | null
  const dataset = typeof body?.id === 'string' ? ioDataset(body.id) : undefined
  if (!dataset || !dataset.importable || !dataset.permImport) {
    return NextResponse.json({ error: 'Неизвестный набор для загрузки — скачайте шаблон из раздела' }, { status: 404 })
  }
  if (!(await allowedFor(user, dataset.permImport))) {
    return NextResponse.json({ error: permDenied(dataset.permImport) }, { status: 403 })
  }

  const name = templateFileName(dataset)
  return new NextResponse(new Uint8Array(buildTemplateBook(dataset)), {
    headers: {
      'Content-Type': fileMime(name),
      'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    },
  })
}
