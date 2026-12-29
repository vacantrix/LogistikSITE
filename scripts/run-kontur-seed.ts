// Одноразовый запуск демо-сида диспетчерской на стенде песочницы.
// Использование: bun scripts/run-kontur-seed.ts
import { seedDemo } from '../src/lib/kontur/seed'

async function main() {
  const stats = await seedDemo()
  console.log('KONTUR_SEED_OK', JSON.stringify(stats))
}

main().catch((e) => {
  console.error('KONTUR_SEED_FAIL', e)
  process.exit(1)
})
