// ВСТРЕЧНЫЕ ПРЕДЛОЖЕНИЯ на грузы ATI.SU (директива «можно ли встречные
// направлять по API» — изучено и теперь реализовано).
//
// Метод официального API биржи (исследовано по документации ATI.SU,
// usecases/carrier/finddeal):
//   POST /gw/cargo-counter-offers-api/integrator/v1/cargos/{cargoId}/counter-offers
// Тело запроса:
//   contact_id        — контакт, ОТ ЛИЦА КОТОРОГО выставляется встречка
//                       (наш контакт токена: GET /v1.0/firms/contact);
//   price             — ставка наличными (заполняем только вариант оплаты,
//                       который выбрал логист);
//   currency_id       — валюта (1 = рубль, словарь валют ATI);
//   nds_price         — ставка б/нал С НДС;
//   nds_percent        — процент НДС ставки (22 для РФ);
//   nds_currency_id    — валюта ставки б/нал с НДС;
//   not_nds_price      — ставка б/нал БЕЗ НДС;
//   not_nds_currency_id— валюта б/нал без НДС;
//   note               — примечание к встречке (≤512 символов);
//   prepay_percent     — предоплата, 0–100;
//   pay_after_max_bank_days — оплата через N банковских дней;
//   loading_date      — дата загрузки (YYYY-MM-DD);
//   pay_attributes    — атрибуты оплаты, БИТОВАЯ сумма:
//                       1 наличные · 2 безнал · 4 блиц · 8 с НДС ·
//                       16 предоплата · 32 оплата на выгрузке ·
//                       64 оплата через N банковских дней.
// Ответ 200 — созданное встречное предложение (id, cargo_number, цена…):
// если грузовладельца устроит встречка, он отправит приглашение на сделку
// (GET /v1.2/orders/invites/my — приглашения читаются следующим этапом).
//
// Лимиты API общие: 5000 запросов/24ч на контакт, 10 rps (троттлинг и
// retry уже в клиенте atiPost/atiGet).

import { AtiError, atiGet, atiPost } from './client'

// ---------- контакт токена: от чьего имени уходит встречка ----------

export type AtiMyContact = {
  contactId: number
  name: string
  firmName: string
  atiId: string | null
}

/** кэш контакта токена (процесс, 10 минут): contact_id нужен каждой встречке,
 *  а метод /v1.0/firms/contact лишний раз не дёргаем */
let myContactCache: { at: number; value: AtiMyContact | null } | null = null
const MY_CONTACT_TTL_MS = 10 * 60 * 1000

/** Контакт, от лица которого действует токен ATI.SU (наша фирма — АЭМЗ).
 *  null — токена нет либо контакт не даёт персональные данные (404 по
 *  документации: «если контакт не дал согласие на обработку ПД»). */
export async function getMyAtiContact(force = false): Promise<AtiMyContact | null> {
  if (!force && myContactCache && Date.now() - myContactCache.at < MY_CONTACT_TTL_MS) {
    return myContactCache.value
  }
  try {
    const raw = await atiGet<Record<string, unknown>>('/v1.0/firms/contact')
    const contactId =
      typeof raw.contact_id === 'number' ? raw.contact_id
        : typeof raw.id === 'number' ? raw.id
        : null
    const value: AtiMyContact | null = contactId != null
      ? {
        contactId,
        name: typeof raw.name === 'string' ? raw.name : '',
        firmName: typeof raw.firm_name === 'string' ? raw.firm_name : '',
        atiId: typeof raw.ati_id === 'string' ? raw.ati_id : null,
      }
      : null
    myContactCache = { at: Date.now(), value }
    return value
  } catch {
    // нет токена / сеть / 404 персональных данных — кэшируем пустой на минуту,
    // чтобы карточка не дёргала метод на каждое открытие
    myContactCache = { at: Date.now(), value: null }
    return null
  }
}

// ---------- отправка встречного предложения ----------

export type CounterOfferInput = {
  /** GUID груза на бирже (cargo_id: loadId площадки либо AtiDeal.loadId) */
  cargoId: string
  /** контакт, от лица которого выставляется встречка (getMyAtiContact) */
  contactId: number
  /** ставка, ₽ (выбранный вариант оплаты: б/нал с НДС или без НДС) */
  price: number
  /** true — б/нал С НДС, false — б/нал БЕЗ НДС */
  nds: boolean
  /** процент НДС ставки (для РФ с НДС — 22) */
  ndsPercent?: number
  /** предоплата, % (0–100); 0/undefined — не указываем */
  prepayPercent?: number | null
  /** дата загрузки YYYY-MM-DD (окно погрузки груза) */
  loadingDate?: string | null
  /** примечание к встречке (≤512 символов) */
  note?: string | null
}

export type CounterOfferResult = {
  id: string
  cargoNumber: string | null
  price: number | null
  ndsPercent: number | null
  note: string | null
  prepayPercent: number | null
  loadingDate: string | null
}

/** Посчитать pay_attributes — битовую сумму атрибутов оплаты по выбору
 *  логиста: безнал всегда (мы биржа безнала), с НДС при выборе, предоплата
 *  при предоплате > 0, оплата на выгрузке не заявляем */
function payAttributesBits(nds: boolean, prepayPercent?: number | null): number {
  let bits = 2 // безналичный расчёт
  if (nds) bits |= 8 // оплата с НДС
  if ((prepayPercent ?? 0) > 0) bits |= 16 // возможна предоплата
  return bits
}

/** Отправить встречное предложение на груз ATI.SU. Кидает AtiError при
 *  ошибке API (нет токена, груз снят, ставка не прошла валидацию). */
export async function sendCounterOffer(input: CounterOfferInput): Promise<CounterOfferResult> {
  const ndsPct = input.nds ? (input.ndsPercent ?? 22) : 0
  const body: Record<string, unknown> = {
    contact_id: input.contactId,
    currency_id: 1, // рубль (словарь валют ATI)
    // выбранный логистом вариант оплаты: б/нал с НДС либо б/нал без НДС;
    // наличную ставку не заполняем (встречка АЭМЗ — безнал)
    ...(input.nds
      ? { nds_price: input.price, nds_percent: ndsPct, nds_currency_id: 1 }
      : { not_nds_price: input.price, not_nds_currency_id: 1 }),
    pay_attributes: payAttributesBits(input.nds, input.prepayPercent),
    prepay_percent: Math.max(0, Math.min(100, Math.round(input.prepayPercent ?? 0))),
    pay_after_max_bank_days: 0,
    ...(input.loadingDate ? { loading_date: input.loadingDate } : {}),
    ...(input.note && input.note.trim() ? { note: input.note.trim().slice(0, 512) } : {}),
  }
  const raw = await atiPost<Record<string, unknown>>(
    `/gw/cargo-counter-offers-api/integrator/v1/cargos/${encodeURIComponent(input.cargoId)}/counter-offers`,
    body,
  )
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
  return {
    id: typeof raw.id === 'string' ? raw.id : `co-${Date.now()}`,
    cargoNumber: str(raw.cargo_number),
    price: num(raw.price) ?? num(raw.nds_price) ?? num(raw.not_nds_price),
    ndsPercent: num(raw.nds_percent),
    note: str(raw.note),
    prepayPercent: num(raw.prepay_percent),
    loadingDate: str(raw.loading_date),
  }
}

export { AtiError }
