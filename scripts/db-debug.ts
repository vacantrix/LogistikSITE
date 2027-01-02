/** Отладка: куда смотрит kontur-клиент и что в базе (ati:connect падал на apiAppName). */
import { PrismaClient } from '../src/generated/kontur-client'

async function main() {
  console.log('DATABASE_URL =', process.env.DATABASE_URL ?? '(пусто)')
  const db = new PrismaClient()
  // сырой SQL — мимо модели, прямо в таблицу
  const raw = await db.$queryRawUnsafe(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%OrderSync%'`)
  console.log('таблицы OrderSync:', JSON.stringify(raw))
  const cols = await db.$queryRawUnsafe(`PRAGMA table_info("DispatchAtiOrderSync")`)
  console.log('колонки DispatchAtiOrderSync:', (cols as { name: string }[]).map((c) => c.name).join(', '))
  // модельный запрос — то, что падает в ati:connect (orders.ts:116)
  const row = await db.atiOrderSync.findUnique({ where: { id: 'main' } })
  console.log('atiOrderSync.findUnique →', row ? { id: row.id, enabled: row.enabled, boardsEnabled: row.boardsEnabled } : 'строки main нет')
  await db.$disconnect()
}

main().then(() => process.exit(0)).catch((e) => { console.error('ОШИБКА:', e instanceof Error ? e.message : String(e)); process.exit(1) })
