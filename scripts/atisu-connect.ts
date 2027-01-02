/**
 * Подключение ATI.SU скриптом платформы — «наполнить грузы без ручного ввода»
 * (директива 2026-12-17: «Снова наполнить, но путем скрипта на платформе.
 * Пусть автоматика работает»).
 *
 * ДЕЛАЕТ ТО ЖЕ, что кнопка «Подключить и запустить» в разделе «Функции» →
 * «Токен ATI.SU», только из консоли — повторяемо и без входа в интерфейс:
 *
 *   1) проверяет токен живым запросом GET /v1.0/firms/contact — ATI.SU
 *      отвечает фирмой подключения (плохой ключ не сохраняется);
 *   2) сохраняет токен и данные приложения из кабинета («Мои токены»):
 *      имя приложения, app_id, фирма, срок действия;
 *   3) включает ОБА канала автоприёма (заказы биржи + грузы закрытых
 *      площадок) — дальше автоматика сервера (instrumentation) сама
 *      снимает данные по расписанию: заказы — тик 5 с, грузы площадок —
 *      тик 60 с, интервал съёма грузов 3 мин (выдача ATI кэшируется 15 мин);
 *   4) сразу снимает заказы и грузы — разделы ATI.su наполняются сейчас,
 *      не дожидаясь первого тика.
 *
 * Запуск (из корня платформы, bun подхватывает .env):
 *
 *   bun run ati:connect -- --token <токен> --app-name api-panda-portal \
 *                          --app-id <app_id> --expires 24.12.2026
 *
 *   --no-launch      — сохранить токен и включить каналы, но НЕ снимать
 *                      данные сейчас (снимет первый тик автоматки)
 *   --status         — только показать состояние токена и каналов
 *   --interval N     — интервал съёма грузов площадок, сек (60–3600)
 *
 * Ключ можно передать и переменной окружения ATISU_CONNECT_TOKEN — тогда
 * --token не нужен (секрет не остаётся в истории командной строки).
 * Токен НЕ печатается в консоль и не попадает в git — только в таблицу
 * настроек платформы (DispatchAtiOrderSync.apiToken), как из интерфейса.
 */
import { setApiToken, setSyncSettings, runOrdersSync, getSyncState } from '../src/lib/kontur/atisu/orders'
import { setBoardsSettings, runBoardsSync, getBoardsState } from '../src/lib/kontur/atisu/boards'
import { atisuTokenInfo, forgetDbToken } from '../src/lib/kontur/atisu/client'

// ---------- разбор аргументов ----------

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`)
  if (i < 0 || i + 1 >= process.argv.length) return null
  const v = process.argv[i + 1]
  return v.startsWith('--') ? '' : v.trim()
}

function has(name: string): boolean {
  return process.argv.includes(`--${name}`)
}

/** «24.12.2026» и «2026-12-24» → конец суток по МСК (срок действия токена) */
function parseExpires(raw: string): Date {
  const s = raw.trim()
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/) // дд.мм.гггг
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/) // гггг-мм-дд
  const [y, mo, d] = m ? [m[3], m[2], m[1]] : iso ? [iso[1], iso[2], iso[3]] : []
  if (!y) throw new Error(`Дата срока действия не распознана: «${s}» — нужен формат 24.12.2026 или 2026-12-24`)
  return new Date(`${y}-${mo}-${d}T23:59:59+03:00`)
}

async function main(): Promise<void> {
  // ——— только состояние: что с токеном и каналами сейчас ———
  if (has('status')) {
    const [token, state, boards] = await Promise.all([atisuTokenInfo(), getSyncState(), getBoardsState()])
    console.log('=== Токен ATI.SU ===')
    console.log(
      token.configured
        ? `подключён (${token.source === 'env' ? 'окружение ATISU_TOKEN' : 'раздел платформы'}): ${token.masked}` +
          `${token.appName ? ` · приложение ${token.appName}` : ''}${token.appId ? ` (app_id ${token.appId.slice(0, 8)}…)` : ''}` +
          `${token.firmName ? ` · фирма «${token.firmName}»` : ''}` +
          (token.expiresAt ? ` · до ${token.expiresAt.slice(0, 10)} (${token.daysLeft ?? '?'} дн.)` : ' · без срока')
        : 'НЕ задан (ATISU_TOKEN в .env или этот скрипт / раздел «Функции» → «Токен ATI.SU»)',
    )
    console.log(`=== Автоприём заказов === ${state.enabled ? 'вкл' : 'выкл'} · интервал ${state.intervalSec} с · последний съём: ${
      state.lastSyncAt ? `${state.lastOk ? 'успех' : 'ошибка'} ${state.lastSyncAt.toLocaleString('ru-RU')}${state.lastError ? ` (${state.lastError})` : ''}` : 'ещё не было'} · всего принято ${state.totalImported}`)
    console.log(`=== Грузы площадок === ${boards.enabled ? 'вкл' : 'выкл'} · интервал ${boards.intervalSec} с · последний съём: ${
      boards.lastSyncAt ? `${boards.lastOk ? 'успех' : 'ошибка'} ${boards.lastSyncAt.toLocaleString('ru-RU')}${boards.lastError ? ` (${boards.lastError})` : ''}` : 'ещё не было'} · всего грузов ${boards.totalImported}${boards.balanceRub != null ? ` · баланс ATI ${boards.balanceRub} ₽` : ''}`)
    return
  }

  const token = arg('token') ?? process.env.ATISU_CONNECT_TOKEN ?? ''
  const appName = arg('app-name') ?? arg('app') ?? ''
  const appId = arg('app-id') ?? ''
  const expiresRaw = arg('expires') ?? arg('until') ?? ''

  if (!token) {
    console.error('Нужен токен ATI.SU из кабинета («Мои токены»): --token <токен> или переменная ATISU_CONNECT_TOKEN.')
    console.error('Формат: bun run ati:connect -- --token <токен> --app-name api-panda-portal --app-id <app_id> --expires 24.12.2026')
    process.exit(2)
  }
  if (token.length < 16) {
    console.error('Токен выглядит слишком коротким — проверьте значение из кабинета «Мои токены».')
    process.exit(2)
  }
  const expiresAt = expiresRaw ? parseExpires(expiresRaw) : null

  // ——— 1. живая проверка токена: ATI.SU отвечает фирмой подключения ——
  const base = process.env.ATISU_API_BASE ?? 'https://api.ati.su'
  let firmName = ''
  let firmCheck = ''
  try {
    const res = await fetch(`${base}/v1.0/firms/contact`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    })
    if (res.status === 401 || res.status === 403) {
      console.error(`ATI.SU отклонил токен (HTTP ${res.status}) — проверьте значение из кабинета «Мои токены».`)
      process.exit(1)
    }
    if (res.ok) {
      const j = (await res.json().catch(() => null)) as { firm_name?: string } | null
      firmName = j?.firm_name ?? ''
    } else {
      firmCheck = ` (биржа ответила HTTP ${res.status} — проверим первым съёмом)`
    }
  } catch (e) {
    firmCheck = ` (сеть до ATI.SU не ответила: ${e instanceof Error ? e.message : String(e)} — токен сохранён, проверит первый съём автоматки)`
  }

  // ——— 2. сохранение токена + приложения ———
  await setApiToken(token, expiresAt, 'скрипт ati:connect', { appName, appId, firmName })
  forgetDbToken()
  console.log(
    `Токен сохранён: приложение ${appName || '—'}${appId ? ` (app_id ${appId.slice(0, 8)}…)` : ''}` +
      `${firmName ? ` · фирма «${firmName}»` : ''}${expiresAt ? ` · до ${expiresAt.toISOString().slice(0, 10)}` : ' · без срока'}${firmCheck}`,
  )

  // ——— 3. включить оба канала автоматки ———
  const boardsInterval = arg('interval')
  await setSyncSettings({ enabled: true })
  await setBoardsSettings(boardsInterval ? { enabled: true, intervalSec: Number(boardsInterval) } : { enabled: true })
  console.log('Каналы автоприёма включены: заказы биржи (тик 5 с) + грузы закрытых площадок (тик 60 с, съём раз в 3 мин) — автоматика сервера работает сама.')

  // ——— 4. первый съём сразу (или только каналами, если --no-launch) ———
  if (has('no-launch')) {
    console.log('Съём пропущен (--no-launch): данные снимет первый тик фонового таймера.')
    return
  }

  console.log('Снимаем заказы биржи и грузы площадок…')
  const orders = await runOrdersSync('manual')
  console.log(
    orders.ok
      ? `Заказы: создано ${orders.created}, обновлено ${orders.updated}`
      : `Заказы: съём не прошёл — ${orders.error ?? 'нет данных'}`,
  )
  const boards = await runBoardsSync('manual')
  console.log(
    boards.ok
      ? `Грузы площадок: в выдаче ${boards.seen}, новых ${boards.created}, обновлено ${boards.updated}` +
          (boards.balanceRub != null ? ` · баланс ATI ${boards.balanceRub} ₽ (канал бесплатный)` : '')
      : `Грузы площадок: съём не прошёл — ${boards.error ?? 'нет данных'}`,
  )

  const [state, boardsState] = await Promise.all([getSyncState(), getBoardsState()])
  console.log('---')
  console.log(`Автоприём заказов: ${state.enabled ? 'вкл' : 'выкл'} · всего принято ${state.totalImported}`)
  console.log(`Грузы площадок: ${boardsState.enabled ? 'вкл' : 'выкл'} · всего заведено ${boardsState.totalImported} грузов`)
  if (!boards.ok && !orders.ok) process.exit(1)
}

main()
  .catch((e) => {
    console.error('Скрипт не отработал:', e instanceof Error ? e.message : String(e))
    process.exit(1)
  })
  .then(() => {
    process.exit(0)
  })
