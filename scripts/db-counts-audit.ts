/** Быстрый аудит наполнения БД: количество строк по ключевым таблицам */
import { PrismaClient } from '@prisma/client'

const p = new PrismaClient()

async function main() {
  const tables = [
    'user', 'carrier', 'driver', 'truck', 'trailer', 'cargoType', 'request',
    'requestFile', 'ticket', 'ticketMessage', 'bid', 'document', 'edoDocument',
    'platformLog', 'memoryContact', 'memoryDeal', 'aiListItem', 'aiFavorite',
    'aiSavedMessage', 'aiLog', 'aiChatSession', 'aiChatMessage', 'ocrTemplate',
    'archiveEntry', 'intakeRequest', 'unifiedOrderState', 'setting', 'notification',
  ]
  const counts: Record<string, number> = {}
  for (const t of tables) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      counts[t] = await (p as any)[t].count()
    } catch {
      counts[t] = -1
    }
  }
  console.log(JSON.stringify(counts, null, 2))

  // что за справочники уже есть
  const cargos = await p.cargoType.findMany({ select: { name: true }, take: 60 })
  console.log('CARGO_TYPES:', cargos.map((c) => c.name).join(' | ') || '(пусто)')
  const carriers = await p.carrier.findMany({ select: { name: true, city: true }, take: 40 })
  console.log('CARRIERS:', carriers.map((c) => `${c.name} (${c.city})`).join(' | ') || '(пусто)')

  // пользователи и их роли
  const users = await p.user.findMany({ select: { login: true, role: true }, take: 40 })
  console.log('USERS:', users.map((u) => `${u.login}:${u.role}`).join(' | ') || '(пусто)')

  await p.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
