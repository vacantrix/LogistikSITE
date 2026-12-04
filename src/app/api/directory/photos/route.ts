import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { isStaff, requireUser } from '@/lib/auth'
import { notifyLive } from '@/lib/notify'
import { allowedFor, permDenied } from '@/lib/permissions'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

/**
 * GET /api/directory/photos?kind=driver|truck|trailer&id=... — фото/документы
 * записи справочника (Task 54) для модального окна предосмотра.
 * Видят логист и перевозчик-владелец записи. Сами файлы — по ссылке /api/files/directory/<id>.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const kind = req.nextUrl.searchParams.get('kind') ?? ''
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!['driver', 'truck', 'trailer'].includes(kind) || !id) {
    return NextResponse.json({ error: 'Нужны kind (driver/truck/trailer) и id' }, { status: 400 })
  }
  if (!isStaff(auth.role)) {
    const owner = kind === 'driver'
      ? await db.driver.findUnique({ where: { id }, select: { carrierId: true } })
      : kind === 'truck'
        ? await db.truck.findUnique({ where: { id }, select: { carrierId: true } })
        : await db.trailer.findUnique({ where: { id }, select: { carrierId: true } })
    if (!owner || owner.carrierId !== auth.carrierId) return NextResponse.json({ photos: [] })
  }
  const photos = await db.directoryPhoto.findMany({
    where: { kind, refId: id },
    select: { id: true, label: true, fileName: true, status: true },
    orderBy: { createdAt: 'asc' },
  })
  return NextResponse.json({
    photos: photos.map((p) => ({
      id: p.id, label: p.label, fileName: p.fileName,
      url: `/api/files/directory/${p.id}`,
      status: p.status === 'NEEDS_REVIEW' ? 'NEEDS_REVIEW' : 'LOADED',
    })),
  })
}

/**
 * DELETE /api/directory/photos?kind=driver|truck|trailer&id=...&photoId=... —
 * убрать скан из окна документов записи справочника. Право — то же, что на
 * правку карточек (directory:edit): перевыпущенный или не тот документ можно
 * убрать и загрузить заново. Фото, проверенное нейросетью, тоже снимается —
 * в окне останется слот «Скан не загружен», вердикт можно получить заново.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const kind = req.nextUrl.searchParams.get('kind') ?? ''
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const photoId = req.nextUrl.searchParams.get('photoId') ?? ''
  if (!['driver', 'truck', 'trailer'].includes(kind) || !id || !photoId) {
    return NextResponse.json({ error: 'Нужны kind (driver/truck/trailer), id записи и photoId' }, { status: 400 })
  }
  if (!(await allowedFor(auth, 'directory:edit'))) {
    return NextResponse.json({ error: permDenied('directory:edit') }, { status: 403 })
  }

  const photo = await db.directoryPhoto.findUnique({ where: { id: photoId } })
  if (!photo || photo.kind !== kind || photo.refId !== id) {
    return NextResponse.json({ error: 'Скан не найден' }, { status: 404 })
  }
  if (!isStaff(auth.role)) {
    const owner = kind === 'driver'
      ? await db.driver.findUnique({ where: { id }, select: { carrierId: true } })
      : kind === 'truck'
        ? await db.truck.findUnique({ where: { id }, select: { carrierId: true } })
        : await db.trailer.findUnique({ where: { id }, select: { carrierId: true } })
    if (!owner || owner.carrierId !== auth.carrierId) {
      return NextResponse.json({ error: 'Недостаточно прав для этого действия' }, { status: 403 })
    }
  }

  await db.directoryPhoto.delete({ where: { id: photoId } })
  notifyLive({ type: 'DIRECTORY_UPDATED' })
  await plog({
    type: 'DIRECTORY_PHOTO_DELETED', source: 'api/directory/photos',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Скан «${photo.label}» (${photo.fileName}) удалён из документов записи справочника (${kind})`,
  })
  return NextResponse.json({ ok: true })
}
