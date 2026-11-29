/**
 * Полная очистка базы платформы от наполнения: удаляются строки ВСЕХ таблиц
 * (платформа + контур «Собственный транспорт»). Служебные данные (должности
 * прав, OCR-шаблоны, настройки) восстанавливаются сами при первом обращении
 * (ensureAccess / ensureSeeded), пользователи — платформенным сидом.
 *
 * Запуск: bun scripts/aemz-db-wipe.ts
 * (путь к базе — как у prisma: DATABASE_URL, иначе db/custom.db)
 */
import { Database } from 'bun:sqlite'
import { existsSync, rmSync } from 'fs'
import { resolve, dirname } from 'path'

const arg = process.env.DATABASE_URL ?? 'file:../db/custom.db'
let dbPath = arg.replace(/^file:/, '')
if (!dbPath.startsWith('/')) dbPath = resolve(process.cwd(), 'prisma', dbPath)

if (!existsSync(dbPath)) {
  console.error(`База не найдена: ${dbPath}`)
  process.exit(1)
}

// старые бэкапы контура не должны возвращать строки после очистки
for (const extra of [`${dbPath}.kontur-bak`, `${dbPath}.kontur-bak.live`]) {
  if (existsSync(extra)) {
    rmSync(extra)
    console.log(`удалён старый бэкап: ${extra}`)
  }
}

const db = new Database(dbPath)
db.run('PRAGMA foreign_keys=OFF')
const tables = db
  .query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%'")
  .all() as { name: string }[]

let dropped = 0
for (const t of tables) {
  db.run(`DELETE FROM "${t.name}"`)
  dropped++
}
// счётчики автоинкремента — к исходному состоянию
try {
  const seq = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").all()
  if (seq.length > 0) db.run('DELETE FROM sqlite_sequence WHERE 1=1')
} catch {
  /* таблицы sqlite_sequence нет — не страшно */
}
db.close()

console.log(`Очищено таблиц: ${dropped} (${dirname(dbPath)}/${dbPath.split('/').pop()})`)
