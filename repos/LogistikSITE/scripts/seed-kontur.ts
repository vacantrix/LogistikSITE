/**
 * Засев демо-данных контура «Собственный транспорт» (мини-объём) — отдельно
 * от платформенного сида. Запуск: bun scripts/seed-kontur.ts
 */
import { seedDemo } from '../src/lib/kontur/seed'

seedDemo()
  .then((stats) => {
    console.log('Контур засеян:', stats)
    process.exit(0)
  })
  .catch((e) => {
    console.error('Не удалось засеять контур:', e)
    process.exit(1)
  })
