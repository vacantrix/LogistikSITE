import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { plog } from '@/lib/platform-log'
import { ARCHIVE_CHECK_KINDS, ARCHIVE_KINDS, backfillArchive, isArchiveKind, type ArchiveKind } from '@/lib/archive'

export const dynamic = 'force-dynamic'

/**
 * GET /api/archive — список записей архива платформы.
 *
 * Управление архивом (archive:manage): все записи, счётчики доступов.
 * Остальные (право section:archive): только записи, к которым им выдан
 * персональный доступ (не истёкший) — метаданные без содержимого снимка.
 * Параметры: type (request|driver|…|checks — проверка документов), q (поиск), take.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:archive'))) {
    return NextResponse.json({ error: permDenied('section:archive') }, { status: 403 })
  }
  const manage = await allowedFor(auth, 'archive:manage')

  // разовое наполнение: заявки, удалённые до появления архива
  try {
    await backfillArchive({ login: 'system', name: 'Архив платформы', role: 'system' })
  } catch (e) {
    console.error('archive backfill failed', e)
  }

  const url = new URL(req.url)
  const typeParam = url.searchParams.get('type') ?? 'all'
  const q = (url.searchParams.get('q') ?? '').trim()
  const take = Math.min(Math.max(Number(url.searchParams.get('take') ?? 100) || 100, 1), 500)

  const types: ArchiveKind[] | null | undefined = typeParam === 'all'
    ? null
    : typeParam === 'checks'
      ? ARCHIVE_CHECK_KINDS
      : isArchiveKind(typeParam)
        ? [typeParam]
        : undefined
  if (types === undefined) return NextResponse.json({ error: 'Неизвестный тип записи архива' }, { status: 400 })

  const now = new Date()
  const where: Record<string, unknown> = {
    ...(types ? { entityType: { in: types } } : {}),
    ...(q ? { OR: [{ title: { contains: q } }, { subtitle: { contains: q } }, { deletedByName: { contains: q } }] } : {}),
    ...(manage
      ? {}
      : { access: { some: { userId: auth.id, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } } }),
  }

  const entries = await db.archiveEntry.findMany({
    where,
    orderBy: { deletedAt: 'desc' },
    take,
    include: {
      access: { include: { user: { select: { id: true, login: true, name: true, role: true } } }, orderBy: { createdAt: 'asc' } },
    },
  })

  return NextResponse.json({
    manage,
    entries: entries.map((e) => {
      const mine = e.access.find((a) => a.userId === auth.id)
      return {
        id: e.id,
        entityType: e.entityType,
        title: e.title,
        subtitle: e.subtitle,
        reason: e.reason,
        deletedBy: { login: e.deletedBy, name: e.deletedByName, role: e.deletedByRole },
        createdAt: e.createdAt.toISOString(),
        deletedAt: e.deletedAt.toISOString(),
        accessCount: e.access.length,
        myAccess: mine
          ? { grantedByName: mine.grantedByName, reason: mine.reason, expiresAt: mine.expiresAt?.toISOString() ?? null }
          : null,
      }
    }),
  })
}
