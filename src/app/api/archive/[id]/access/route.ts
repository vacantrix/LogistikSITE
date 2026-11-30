import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { notifyLive } from '@/lib/notify'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * POST /api/archive/[id]/access — выдать доступ к записи архива (archive:manage).
 * { userId, reason?, days? } — days: 0/пусто = бессрочно, иначе срок в днях (1..1825).
 * Повторная выдача тому же пользователю обновляет причину и срок.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'archive:manage'))) {
    return NextResponse.json({ error: permDenied('archive:manage') }, { status: 403 })
  }

  const { id } = await params
  const body = await req.json().catch(() => null)
  const userId = str(body?.userId, 64)
  const reason = str(body?.reason, 500)
  const days = Number(body?.days ?? 0)
  if (!userId) return NextResponse.json({ error: 'Укажите пользователя' }, { status: 400 })
  if (!Number.isFinite(days) || days < 0 || days > 1825) return NextResponse.json({ error: 'Срок — от 0 (бессрочно) до 1825 дней' }, { status: 400 })

  const [entry, user] = await Promise.all([
    db.archiveEntry.findUnique({ where: { id }, select: { id: true, title: true, entityType: true } }),
    db.user.findUnique({ where: { id: userId }, select: { id: true, login: true, name: true, role: true } }),
  ])
  if (!entry) return NextResponse.json({ error: 'Запись архива не найдена' }, { status: 404 })
  if (!user) return NextResponse.json({ error: 'Пользователь не найден' }, { status: 404 })

  const expiresAt = days > 0 ? new Date(Date.now() + days * 24 * 3600_000) : null
  await db.archiveAccess.upsert({
    where: { entryId_userId: { entryId: id, userId } },
    update: { reason, expiresAt, grantedBy: auth.login, grantedByName: auth.name },
    create: { entryId: id, userId, reason, expiresAt, grantedBy: auth.login, grantedByName: auth.name },
  })

  notifyLive({ type: 'ARCHIVE_ACCESS_CHANGED' })
  await plog({
    type: 'ARCHIVE_ACCESS_GRANTED', source: 'api/archive/access',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Доступ к записи архива «${entry.title}» выдан: ${user.name} (${user.login})${days > 0 ? ` до ${expiresAt!.toLocaleDateString('ru-RU')}` : ''}${reason ? ` — ${reason}` : ''}`,
    objectType: entry.entityType,
    objectId: entry.id,
    meta: { userId, days, reason },
  })
  return NextResponse.json({ ok: true })
}

/**
 * DELETE /api/archive/[id]/access?userId=… — отозвать доступ (archive:manage).
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'archive:manage'))) {
    return NextResponse.json({ error: permDenied('archive:manage') }, { status: 403 })
  }

  const { id } = await params
  const url = new URL(req.url)
  const userId = url.searchParams.get('userId') ?? ''
  if (!userId) return NextResponse.json({ error: 'Укажите userId' }, { status: 400 })

  const removed = await db.archiveAccess.deleteMany({ where: { entryId: id, userId } })
  if (removed.count === 0) return NextResponse.json({ error: 'Доступ не найден' }, { status: 404 })
  notifyLive({ type: 'ARCHIVE_ACCESS_CHANGED' })
  await plog({
    type: 'ARCHIVE_ACCESS_REVOKED', source: 'api/archive/access',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: 'Доступ к записи архива отозван',
    objectId: id,
  })
  return NextResponse.json({ ok: true })
}
