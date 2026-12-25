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

/** Код сущности в интерфейсе: ПОЛНЫЙ № груза биржи («OSX10240722» /
 *  «VYE113850») — главный идентификатор, по которому логист находит груз
 *  на ATI.SU (и по нему же строится прямая ссылка atiLoadPageUrl).
 *  Нет номера (заявка вручную/демо) — код АТИ контрагента «ATI 238443»;
 *  нет и его — короткий id. ЕДИНЫЙ код для карточки, реестра, поиска,
 *  попапов и закладок карты — везде один и тот же. */
export function atiEntityCode(x: { atiId?: number | null; cargoNumber?: string | null; loadId: string }): string {
  return x.cargoNumber ?? (x.atiId != null ? `ATI ${x.atiId}` : x.loadId.slice(0, 8))
}

/** Карточка КОНКРЕТНОГО груза на ATI.SU: страница груза живёт по его ПОЛНОМУ
 *  номеру биржи (load_number/cargo_number вида «OSX10240722», «VYE113850» —
 *  буквы+цифры из выдачи API; в модели ATI других идентификаторов груза нет:
 *  cargo_id — UUID, числового load_id не существует). НЕ путать с кодом АТИ
 *  фирмы (у грузов площадок cargo.ati_id — код ГРУЗОВЛАДЕЛЬЦА, а не номер
 *  груза): ati.su/loads/238443, где 238443 — код фирмы, даёт 404.
 *  ДИАГНОСТИКА (живые запросы): ATI.SU отдаёт 404 «У вас нет доступа к этой
 *  странице» ЛЮБОМУ анонимному /loads/* — даже на случайный числовой номер;
 *  /boards/* в это же время редиректит на вход id.ati.su. Вывод: страница
 *  груза показывается только залогиненным УЧАСТНИКАМ площадки (и только пока
 *  груз не снят — снятые тоже 404). Вызывающий код копирует № груза в буфер
 *  (№ вставляется в поиск на ATI.SU) и подсказывает пользователю про вход. */
export function atiLoadPageUrl(loadNumber: string): string {
  return `https://ati.su/loads/${encodeURIComponent(loadNumber)}`
}

/**
 * ПРЯМАЯ карточка груза на самой бирже — формат самой ATI.SU:
 * loads.ati.su/loadinfo/{cargo_id}, где cargo_id — UUID груза из выдачи API
 * (тот же идентификатор в адресной строке живой страницы «подробнее о грузе»,
 * показан пользователем на работающей бирже). Приоритет: UUID груза, если он
 * есть (у грузов площадок и заявок — всегда), иначе фолбэк ati.su/loads/{№}.
 * Страница по-прежнему видна только залогиненным участникам площадки:
 * аноним получает 404 «нет доступа» (см. диагностику выше) — поэтому вместе
 * со ссылкой всегда подсказываем про вход на ATI.SU.
 */
export function atiLoadCardUrl(x: { loadId?: string | null; cargoNumber?: string | null }): string | null {
  const id = x.loadId?.trim() ?? ''
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return `https://loads.ati.su/loadinfo/${id}`
  }
  const num = x.cargoNumber?.trim() ?? ''
  return num ? atiLoadPageUrl(num) : null
}

/**
 * Открыть карточку груза ATI.SU ИЗ ОБРАБОТЧИКА КЛИКА — СИНХРОННО.
 * ДИАГНОСТИКА (25.12.2026, «кнопка не работает»): window.open обязан
 * выполняться в стеке пользовательского жеста; открытие из .then() после
 * асинхронного буфера обмена попап-блокировщик молча съедал — вкладка не
 * открывалась, кнопка «не работала». Теперь окно открывается СРАЗУ, буфер
 * обмена копируется ПОСЛЕ (асинхронно). Возвращает { url, opened }:
 * opened=false — вкладка заблокирована браузером; вызывающий код показывает
 * прямую ссылку в карточке для клика вручную.
 */
export function openAtiLoadCardSync(x: { loadId?: string | null; cargoNumber?: string | null }): { url: string | null; opened: boolean } {
  const url = atiLoadCardUrl(x)
  if (!url) return { url: null, opened: false }
  const win = window.open(url, '_blank', 'noopener,noreferrer')
  return { url, opened: !!win }
}

/** Открыть карточку груза на ATI.SU в новой вкладке. Возвращает URL
 *  (для подсказки/тоста — логист видит, куда ушёл переход). */
export function openAtiLoadPage(loadNumber: string): string {
  const url = atiLoadPageUrl(loadNumber)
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
