/**
 * Голосовые подсказки навигации через встроенный синтез речи браузера
 * (SpeechSynthesis). Без API-ключей и без интернета на большинстве
 * устройств Android (движок TTS системы). Русский голос выбирается по
 * lang=ru, при отсутствии — системный default.
 *
 * Важно: первые speak() должны идти после касания экрана (политика
 * автоплея) — в приложении это гарантировано: навигация стартует кнопкой
 * «Начать маршрут».
 */

let cachedVoice: SpeechSynthesisVoice | null = null
let voicesHooked = false

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
  return window.speechSynthesis
}

function pickVoice(): SpeechSynthesisVoice | null {
  const s = synth()
  if (!s) return null
  if (cachedVoice) return cachedVoice
  const voices = s.getVoices()
  if (!voices.length) return null
  cachedVoice =
    voices.find((v) => v.lang?.toLowerCase().startsWith('ru') && /google|yandex/i.test(v.name)) ??
    voices.find((v) => v.lang?.toLowerCase().startsWith('ru')) ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  return cachedVoice
}

/** Голоса подгружаются асинхронно — подписываемся один раз. */
function hookVoices(): void {
  const s = synth()
  if (!s || voicesHooked) return
  voicesHooked = true
  s.addEventListener?.('voiceschanged', () => {
    cachedVoice = null
    pickVoice()
  })
}

/** Доступен ли синтез речи вообще (для диагностики в настройках). */
export function ttsAvailable(): boolean {
  return !!synth()
}

/**
 * Произнести фразу. previous отменяется: очередь не копится, важнее
 * последняя подсказка. Проигрываем только если страница видима — в фоне
 * браузеры всё равно молчат, зато не копим хвост при возврате.
 */
export function speak(text: string): void {
  const s = synth()
  if (!s || !text.trim()) return
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
  try {
    hookVoices()
    s.cancel()
    const u = new SpeechSynthesisUtterance(text)
    const v = pickVoice()
    if (v) u.voice = v
    u.lang = v?.lang?.startsWith('ru') ? v.lang : 'ru-RU'
    u.rate = 1.05
    u.pitch = 1
    u.volume = 1
    s.speak(u)
  } catch {
    /* TTS не критичен: молча пропускаем */
  }
}

/** Остановить текущую озвучку (выключение подсказок, завершение рейса). */
export function stopSpeaking(): void {
  try {
    synth()?.cancel()
  } catch {
    /* ignore */
  }
}
