// Стандартная точка входа instrumentation (Next.js подхватывает файл именно
// с этим именем — src/instrumentation.ts). Реализация живёт в
// instrumentation-nodejs.ts (nodejs-runtime): стартовые фоновые таймеры
// платформы (автоприём заявок ATI.SU, съём грузов с площадок, подведение
// итогов торгов, сверка Диадока) и onRequestError для «Журнала событий».
//
// ФИКС: dev-сервер 16.4.6 не исполнял вариант имени instrumentation-nodejs.ts
// сам по себе — register() не вызывался ни разу (нет записи «Сервер платформы
// запущен», фоновые тики ATI не срабатывали).
//
// Подключение — по документированному паттерну Next.js: статическая проверка
// process.env.NEXT_RUNTIME + динамический import. Turbopack подставляет
// значение рантайма при сборке, поэтому edge-бандл не тянет за собой
// node-зависимости instrumentation-nodejs.ts (crypto, fs, process.cwd) —
// ранее edge-инструментация падала на этих импортах. Повторный register при
// горячей перезагрузке безопасен: таймеры в instrumentation-nodejs.ts
// пересоздаются через глобальные ссылки.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const mod = await import('./instrumentation-nodejs')
  await mod.register()
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers?: Record<string, string | undefined> },
  context: { routerKind: 'App Router' | 'Pages Router'; routePath?: string; routeType?: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const mod = await import('./instrumentation-nodejs')
  await mod.onRequestError(err, request, context)
}
