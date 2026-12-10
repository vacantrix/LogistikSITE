import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'

export const dynamic = 'force-dynamic'

/**
 * GET /api/archive/[id] — содержимое записи архива (снимок).
 *
 * Снимок (карточка, фото, история проверок, ставки, документы, события)
 * виден: управлению архивом (archive:manage) — все записи; остальным —
 * только по персонально выданному и не истёкшему доступу.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:archive'))) {
    return NextResponse.json({ error: permDenied('section:archive') }, { status: 403 })
  }
  const manage = await allowedFor(auth, 'archive:manage')

  const { id } = await params
  const entry = await db.archiveEntry.findUnique({
    where: { id },
    include: { access: { include: { user: { select: { id: true, login: true, name: true, role: true } } }, orderBy: { createdAt: 'asc' } } },
  })
  if (!entry) return NextResponse.json({ error: 'Запись архива не найдена' }, { status: 404 })

  const now = new Date()
  const mine = entry.access.find((a) => a.userId === auth.id && (!a.expiresAt || a.expiresAt > now))
  if (!manage && !mine) {
    return NextResponse.json({ error: 'Нет доступа к этой записи архива — его выдаёт администрация платформы' }, { status: 403 })
  }

  let snapshot: unknown = null
  try {
    snapshot = JSON.parse(entry.snapshot)
  } catch {
    snapshot = null
  }

  return NextResponse.json({
    entry: {
      id: entry.id,
      entityType: entry.entityType,
      title: entry.title,
      subtitle: entry.subtitle,
      reason: entry.reason,
      deletedBy: { login: entry.deletedBy, name: entry.deletedByName, role: entry.deletedByRole },
      createdAt: entry.createdAt.toISOString(),
      deletedAt: entry.deletedAt.toISOString(),
    },
    snapshot,
    manage,
    access: entry.access.map((a) => ({
      id: a.id,
      user: a.user,
      grantedByName: a.grantedByName,
      reason: a.reason,
      expiresAt: a.expiresAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    })),
  })
}
