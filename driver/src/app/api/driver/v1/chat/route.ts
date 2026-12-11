import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ensureSeeded } from '@/lib/server/seed'

export const dynamic = 'force-dynamic'

/**
 * Мостовой HTTP-канал чата «водитель ↔ офис» для платформы «Контур 1С».
 *
 * GET  — все сообщения чата (двусторонняя синхронизация с окном «Обсуждение»).
 * POST — сообщение диспетчера: сохраняется в чат и ОБЯЗАНО попасть в журнал
 *        синхронизации под каждый известный ключ устройства (интеграционная
 *        точка №3 по ТЗ: PWA — демо-водитель, нативный APK — ключ каркаса),
 *        иначе приложение водителя его не получит.
 */

// PWA / веб-версия: демо-водитель демо-сервера (Иванов С.П.)
const PWA_DRIVER_ID = 'a1b2c3d4-1111-4222-8333-444455556666'
// Нативный APK (каркас, AppGraph.DEFAULT_DRIVER_ID): ключ, под которым приходят push-операции телефона
const DEVICE_DRIVER_ID = '06c075d1-3088-45f2-a7ae-090e8c355447'

async function journalWrite(driverId: string, payload: unknown): Promise<void> {
  await db.syncJournal.create({
    data: { driverId, entity: 'CHAT_MESSAGE', op: 'UPSERT', payload: JSON.stringify(payload) },
  })
}

export async function GET() {
  await ensureSeeded()
  const rows = await db.chatMessage.findMany({ orderBy: { createdAt: 'asc' } })
  return NextResponse.json({
    messages: rows.map((m) => ({
      id: m.id,
      sender: m.sender,
      body: m.body,
      tripId: m.tripId,
      driverId: m.driverId,
      at: m.createdAt.toISOString(),
    })),
  })
}

export async function POST(req: NextRequest) {
  await ensureSeeded()
  let body: { body?: string; actor?: string }
  try {
    body = (await req.json()) as { body?: string; actor?: string }
  } catch {
    return NextResponse.json({ ok: false, error: 'Некорректное тело запроса' }, { status: 400 })
  }
  if (!body?.body?.trim())
    return NextResponse.json({ ok: false, error: 'Нужен body' }, { status: 400 })

  const msg = await db.chatMessage.create({
    data: {
      id: randomUUID(),
      driverId: DEVICE_DRIVER_ID,
      tripId: null,
      sender: 'DISPATCHER',
      body: body.body.trim(),
      createdAt: new Date(),
    },
  })

  const snapshot = {
    id: msg.id,
    driverId: msg.driverId,
    tripId: msg.tripId,
    sender: msg.sender,
    body: msg.body,
    createdAt: msg.createdAt.getTime(),
  }
  await journalWrite(PWA_DRIVER_ID, { ...snapshot, driverId: PWA_DRIVER_ID })
  await journalWrite(DEVICE_DRIVER_ID, snapshot)

  return NextResponse.json({
    ok: true,
    message: { id: msg.id, sender: msg.sender, body: msg.body, at: msg.createdAt.toISOString() },
  })
}
