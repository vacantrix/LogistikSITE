/**
 * Проверка реквизитов российской организации/ИП до похода в DaData:
 *  — ИНН: формат + контрольная сумма ФНС (10 цифр — юр. лицо, 12 — ИП);
 *  — ОГРН: формат + контрольная цифра (13 цифр — юр. лицо, 15 — ОГРНИП ИП).
 *
 * Подсказки платформы сначала проверяют реквизит локально: «ИНН-подобная»
 * строка с неверной контрольной суммой — почти наверняка опечатка, и запрос
 * к DaData только потратил бы суточную квоту. Функции чистые, без побочных
 * эффектов — используются и на сервере (роуты /api/parties), и в клиенте
 * (подсказки у полей формы заявки).
 */

/** Веса разрядов ИНН юр. лица (10 цифр, одна контрольная) */
const INN10_W = [2, 4, 10, 3, 5, 9, 4, 6, 8]
/** Веса первого проверочного разряда ИП (12 цифр, две контрольных) */
const INN12_W1 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]
/** Веса второго проверочного разряда ИП */
const INN12_W2 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]

const digitAt = (v: string, i: number): number => v.charCodeAt(i) - 48
const weighted = (v: string, weights: number[]): number =>
  weights.reduce((sum, w, i) => sum + w * digitAt(v, i), 0)

/** Контрольная цифра ФНС: остаток суммы с весами, приведённый к одной цифре */
const checkDigit = (sum: number): number => (sum % 11) % 10

/**
 * ИНН корректен: только цифры, длина 10 (ЮЛ) или 12 (ИП) и контрольная сумма сходится.
 * Пустая строка — не ошибка (поле необязательное), проверять отдельно.
 */
export function isValidInn(inn: string): boolean {
  const v = inn.replace(/\s/g, '')
  if (!/^\d{10}$|^\d{12}$/.test(v)) return false
  if (v.length === 10) return checkDigit(weighted(v, INN10_W)) === digitAt(v, 9)
  const n10 = checkDigit(weighted(v, INN12_W1))
  if (n10 !== digitAt(v, 10)) return false
  return checkDigit(weighted(v, INN12_W2)) === digitAt(v, 11)
}

/**
 * ОГРН/ОГРНИП корректен: 13 или 15 цифр, последняя — контрольная
 * (остаток от деления числа из первых 12/14 разрядов на 11 или 13).
 */
export function isValidOgrn(ogrn: string): boolean {
  const v = ogrn.replace(/\s/g, '')
  if (!/^\d{13}$|^\d{15}$/.test(v)) return false
  if (v.length === 13) return Number(v.slice(0, 12)) % 11 % 10 === digitAt(v, 12)
  return Number(v.slice(0, 14)) % 13 % 10 === digitAt(v, 14)
}

/** Строка состоит только из цифр (после обрезки пробелов) — признак «ввели реквизит» */
export const isDigits = (s: string): boolean => /^\d+$/.test(s.replace(/\s/g, ''))

/** Вид запроса «найти компанию»: длина полного ИНН или ОГРН, под которые можно искать точечно */
export const isFullInn = (s: string): boolean => /^\d{10}$|^\d{12}$/.test(s.replace(/\s/g, ''))
export const isFullOgrn = (s: string): boolean => /^\d{13}$|^\d{15}$/.test(s.replace(/\s/g, ''))
