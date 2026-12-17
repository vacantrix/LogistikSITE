/**
 * Переход к поиску грузов на бирже ATI.SU — механика «как с Яндексом в
 * маршрутах», но наоборот: платформа не разбирает вставленную ссылку, а
 * открывает биржу и передаёт логисту направление из данных рейса.
 *
 * Почему просто ссылка + буфер обмена, а не «предзаполненный поиск»:
 * биржа грузов (loads.ati.su) — SPA: параметры адресной строки (?from=…&to=…)
 * он не читает, состояние поиска в URL не кодируется (проверено на живой
 * странице), поэтому передать города «внутрь» поиска по ссылке технически
 * нельзя. Ближайший рабочий эквивалент: открыть биржу в новой вкладке и
 * положить город в буфер обмена — логист вставляет его в поле «Загрузка»
 * одним Ctrl+V, второй город копируется кнопкой-чипом рядом.
 *
 * Уточнение по API (проверено живым токеном api.ati.su): бесплатно по API
 * доступны ТОЛЬКО грузы Персональных площадок, на которых состоит фирма;
 * общей биржи в API нет. На площадках АЭМЗ лежат их же объявления, поэтому
 * автоподбор обраток «сам себя хвалит» — вместо него биржу открывает
 * логист: направление (пункт выгрузки → база АЭМЗ) известно заранее.
 */

/** Биржа грузов ATI.SU (поиск грузов для перевозки). */
export const ATI_LOADS_URL = 'https://loads.ati.su/'

/** Карточка КОНКРЕТНОГО груза на ATI.SU: номер груза биржи → его страница
 *  (https://ati.su/loads/{atiId}). Снятые с биржи старые грузы отдают 404 —
 *  это страница самой биржи, ссылка остаётся корректной. */
export function atiLoadPageUrl(atiId: number): string {
  return `https://ati.su/loads/${atiId}`
}

/** Открыть карточку груза на ATI.SU в новой вкладке. Возвращает URL
 *  (для подсказки/тоста — логист видит, куда ушёл переход). */
export function openAtiLoadPage(atiId: number): string {
  const url = atiLoadPageUrl(atiId)
  window.open(url, '_blank', 'noopener,noreferrer')
  return url
}

/** «Абинск (АЭМЗ)» → «Абинск»: город без уточнений в скобках и адреса. */
export function cityOfPoint(point: string): string {
  return point.split(',')[0].replace(/\s*\(.*\)\s*$/, '').trim()
}

/** Копирование текста в буфер обмена с деградацией: navigator.clipboard
 *  требует HTTPS/localhost; на старых браузерах — невидимое textarea. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // secure-контекст недоступен — пробуем через DOM
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

/**
 * Открыть поиск грузов на ATI.SU в новой вкладке. Возвращает URL, по которому
 * открыли (для тоста/подсказки — логист видит, куда ушёл переход).
 */
export function openAtiLoadSearch(): string {
  const url = ATI_LOADS_URL
  window.open(url, '_blank', 'noopener,noreferrer')
  return url
}

/**
 * Открыть биржу и скопировать город погрузки обратки (пункт, где освобождается
 * состав). Город выгрузки обратки логист выбирает на бирже сам — обычно база
 * АЭМЗ; строка направления возвращается для тоста-инструкции.
 */
export async function openAtiBackhaulSearch(fromCity: string): Promise<{ url: string; from: string; copied: boolean }> {
  const url = openAtiLoadSearch()
  const copied = await copyTextToClipboard(fromCity)
  return { url, from: fromCity, copied }
}
