// Восстановление демо-данных контура «Собственный транспорт» (рейсы, плечи,
// заявки ATI.SU с демо-обратками) — тот же сид, что кнопка «Пересоздать
// демо-данные» в «Заказах»; запуск вручную после сбоя миграции.
import { seedDemo } from '../src/lib/kontur/seed'

void seedDemo().then(() => {
  console.log('kontur demo seed complete')
  process.exit(0)
}).catch((e) => {
  console.error(e)
  process.exit(1)
})
