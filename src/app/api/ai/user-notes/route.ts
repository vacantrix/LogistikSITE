import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

/**
 * «Избранное»: записи человека. Не только то, что дала нейросеть, — логист
 * пишет и свои карточки: контакт, договорённость, напоминание на день.
 * Запись видна только своему автору. Календарь «Избранного» показывает их
 * вместе с вариантами ИИ и сохранёнными ответами — день за днём.
 */

function clean(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

/** GET /api/ai/user-notes — свои записи, новые сверху. */
export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  // раздел «ИИ-помощник»: без права вкладки (section:ai) API тоже закрыт
  if (!(await allowedFor(auth, 'section:ai'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }

  const notes = await db.aiUserNote.findMany({
    where: { userId: auth.id },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
  return NextResponse.json({ notes })
}

/** POST /api/ai/user-notes — записать свою карточку в избранное. */
export async function POST(req: Request) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  // раздел «ИИ-помощник»: без права вкладки (section:ai) API тоже закрыт
  if (!(await allowedFor(auth, 'section:ai'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const title = clean(body?.title, 300)
  if (!title) {
    return NextResponse.json({ error: 'Укажите заголовок записи' }, { status: 400 })
  }
  const noteBody = clean(body?.body, 20000)

  const note = await db.aiUserNote.create({
    data: { userId: auth.id, title, body: noteBody },
  })
  await plog({
    type: 'AI_USER_NOTE_ADDED', source: 'api/ai/user-notes',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Запись «${title.slice(0, 80)}» добавлена в избранное`,
    objectType: 'ai_user_note', objectId: note.id,
    meta: { title },
  })
  return NextResponse.json({ ok: true, note })
}

/** PATCH /api/ai/user-notes — поправить свою запись. */
export async function PATCH(req: Request) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  // раздел «ИИ-помощник»: без права вкладки (section:ai) API тоже закрыт
  if (!(await allowedFor(auth, 'section:ai'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const id = clean(body?.id, 64)
  const title = clean(body?.title, 300)
  const noteBody = clean(body?.body, 20000)
  if (!id) return NextResponse.json({ error: 'Не указана запись' }, { status: 400 })
  if (!title) return NextResponse.json({ error: 'Укажите заголовок записи' }, { status: 400 })

  const existing = await db.aiUserNote.findUnique({ where: { id } })
  if (!existing || existing.userId !== auth.id) {
    return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
  }

  const note = await db.aiUserNote.update({
    where: { id },
    data: { title, body: noteBody },
  })
  await plog({
    type: 'AI_USER_NOTE_EDITED', source: 'api/ai/user-notes',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Запись «${title.slice(0, 80)}» поправлена`,
    objectType: 'ai_user_note', objectId: id,
  })
  return NextResponse.json({ ok: true, note })
}

/** DELETE /api/ai/user-notes?id=… — убрать свою запись. */
export async function DELETE(req: Request) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  // раздел «ИИ-помощник»: без права вкладки (section:ai) API тоже закрыт
  if (!(await allowedFor(auth, 'section:ai'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }

  const id = clean(new URL(req.url).searchParams.get('id'), 64)
  if (!id) return NextResponse.json({ error: 'Не указана запись' }, { status: 400 })

  const existing = await db.aiUserNote.findUnique({ where: { id } })
  if (!existing || existing.userId !== auth.id) {
    return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
  }

  await db.aiUserNote.delete({ where: { id } })
  await plog({
    type: 'AI_USER_NOTE_REMOVED', source: 'api/ai/user-notes',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Запись «${existing.title.slice(0, 80)}» удалена из избранного`,
    objectType: 'ai_user_note', objectId: id,
  })
  return NextResponse.json({ ok: true })
}
