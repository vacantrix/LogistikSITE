/**
 * Подключение GigaChat скриптом платформы — «вставить ключ API нейросети
 * без ручного ввода в интерфейсе».
 *
 * ДЕЛАЕТ ТО ЖЕ, что поле для ключа и кнопка «Подтвердить» в разделе
 * «Настройки» → «Облачная LLM», только из консоли — повторяемо и без входа
 * в интерфейс:
 *
 *   1) проверяет ключ живым запросом (авторизация GigaChat + GET /models) —
 *      плохой ключ не сохраняется;
 *   2) сохраняет ключ в настройки платформы (AiSetting 'gigachat.authkey');
 *   3) нейросеть в чате начинает работать сразу, без перезапуска сервера —
 *      кэш движка сбрасывается, ключ подхватывается следующим вопросом.
 *
 * Запуск (из корня платформы, bun подхватывает .env):
 *
 *   bun run ai:connect -- --key <ключ>
 *   bun run ai:connect -- --key <ClientID>:<ClientSecret>
 *   bun run ai:status            — состояние движка (маска ключа, модель, доступ)
 *   bun run ai:connect -- --clear — отозвать ключ: нейросеть остановится
 *
 * Формат ключа — как в интерфейсе: одиночный API-ключ, пара
 * «ClientID:ClientSecret» или base64-пара; парсер распознаёт сам.
 * Ключ можно передать переменной окружения GIGACHAT_CONNECT_KEY — тогда
 * --key не нужен (секрет не остаётся в истории командной строки).
 * Ключ НЕ печатается в консоль и не попадает в git — только в таблицу
 * настроек платформы (AiSetting), как из интерфейса.
 */
import { db } from '../src/lib/db'
import {
  getGigachatConnectionInfo,
  gigachatTestConnection,
  invalidateGigaChatAuthCache,
} from '../src/lib/ai/gigachat'

/** Ключ в AiSetting — «поле для ключа → Подтвердить» в разделе «Облачная LLM» */
const SETTING_KEY = 'gigachat.authkey'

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

async function main(): Promise<void> {
  // ——— только состояние: что с ключом и движком сейчас ———
  if (has('status')) {
    console.log('=== Облачная LLM (GigaChat) ===')
    const e = await getGigachatConnectionInfo()
    console.log(
      e.configured
        ? `движок работает · ключ ${e.keyMasked} · источник: ${
            e.keySource === 'db' ? 'раздел «Облачная LLM»' : '.env.local (GIGACHAT_CLIENT_ID/SECRET)'
          } · модель ${e.model} · доступ ${e.scope}`
        : 'НЕ настроен: вставьте ключ API в разделе «Настройки» → «Облачная LLM» или скриптом ai:connect',
    )
    return
  }

  // ——— отозвать ключ: нейросеть останавливается, .env.local-пара (если есть) ———
  if (has('clear')) {
    const removed = await db.aiSetting.deleteMany({ where: { key: SETTING_KEY } })
    invalidateGigaChatAuthCache()
    const e = await getGigachatConnectionInfo()
    console.log(
      removed.count > 0
        ? `Ключ отозван (удалён из настроек платформы). Движок: ${e.configured ? 'работает на паре из .env.local' : 'остановлен — нейросеть в чате не отвечает до нового ключа'}`
        : 'Ключа в настройках платформы не было — отзывать нечего',
    )
    return
  }

  const key = arg('key') ?? process.env.GIGACHAT_CONNECT_KEY ?? ''
  if (!key) {
    console.error('Нужен ключ API GigaChat: --key <ключ> или переменная GIGACHAT_CONNECT_KEY.')
    console.error('Форматы: одиночный API-ключ, ClientID:ClientSecret или base64-пара. Пример:')
    console.error('  bun run ai:connect -- --key <ключ>')
    process.exit(2)
  }

  // ——— 1. живая проверка ключа: авторизация + список моделей ———
  // (до сохранения: неверный ключ не попадает в базу, консоль сразу
  // показывает, что вставлено не то)
  console.log('Проверяем ключ живым запросом к GigaChat…')
  const test = await gigachatTestConnection(key)
  if (!test.ok) {
    console.error(`GigaChat не принял ключ — ${test.error ?? 'нет ответа'}. Ключ НЕ сохранён.`)
    process.exit(1)
  }
  console.log(`Ключ принят (проверка ${(test.ms / 1000).toFixed(1)} с).`)

  // ——— 2. сохранение ключа в настройки платформы ———
  await db.aiSetting.upsert({
    where: { key: SETTING_KEY },
    update: { value: key, updatedBy: 'скрипт ai:connect' },
    create: { key: SETTING_KEY, value: key, updatedBy: 'скрипт ai:connect' },
  })

  // ——— 3. кэш движка сбрасывается — ключ подхватывается сразу ———
  invalidateGigaChatAuthCache()
  const e = await getGigachatConnectionInfo()
  console.log(
    `Ключ сохранён: ${e.keyMasked} · модель ${e.model} · доступ ${e.scope}.` +
      ' Нейросеть работает в чате — без перезапуска сервера.',
  )
}

main()
  .catch((e) => {
    console.error('Скрипт не отработал:', e instanceof Error ? e.message : String(e))
    process.exit(1)
  })
  .then(() => {
    process.exit(0)
  })
