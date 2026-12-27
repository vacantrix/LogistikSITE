import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { isDigits, isFullInn, isFullOgrn, isValidInn, isValidOgrn } from '@/lib/parties/inn'
import {
  BadInnError, DaDataConfigError, DaDataNetworkError, PartyCard,
  mergeParties, partyFromCache, searchCachedParties, suggestParties,
} from '@/lib/parties/dadata-party'

export const dynamic = 'force-dynamic'

/** Минимальная длина текстового запроса: «ме» ещё ничего не значит */
const TEXT_MIN = 3

/**
 * GET /api/parties/lookup?query=… — поиск контрагентов РФ (ЮЛ и ИП) для полей
 * «грузополучатель», «заказчик», «контрагент», «фирма на бирже»:
 *  — полный ИНН (10/12 цифр): свежий кэш 30 дней → сразу, иначе DaData findById
 *    + сохранение в кэш; ОГРН (13/15) — так же точечно;
 *  — ИНН/ОГРН с неверной контрольной суммой → 400 (опечатка, квоту не тратим);
 *  — текст (от 3 символов): локальный кэш + подсказки DaData suggest, список
 *    suggest в кэш НЕ пишется — только выбранная карточка (POST /api/parties/select).
 *
 * Доступ: любая сессия платформы (справочные данные, без своих/чужих записей).
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const query = (req.nextUrl.searchParams.get('query') ?? '').trim().slice(0, 200)
  if (query === '') return NextResponse.json({ items: [] })

  try {
    // ——— реквизит: полный ИНН или ОГРН — точечный поиск с кэшем ———
    if (isDigits(query) && (isFullInn(query) || isFullOgrn(query))) {
      const valid = isFullInn(query) ? isValidInn(query) : isValidOgrn(query)
      if (!valid) {
        return NextResponse.json(
          { error: `Проверьте ${isFullInn(query) ? 'ИНН' : 'ОГРН'}: контрольная сумма не сходится — похоже на опечатку` },
          { status: 400 },
        )
      }
      try {
        const hit = await partyFromCache(query)
        if (!hit) return NextResponse.json({ items: [] })
        return NextResponse.json({ items: [hit.card], fresh: hit.fresh })
      } catch (e) {
        if (e instanceof DaDataConfigError) return configError(e)
        if (e instanceof DaDataNetworkError) return networkError(e)
        console.error('[api/parties/lookup] findById:', e)
        return NextResponse.json({ error: 'Не удалось найти организацию' }, { status: 502 })
      }
    }

    // ——— текст: локальный кэш + подсказки DaData (в кэш не пишем) ———
    if (query.length < TEXT_MIN) return NextResponse.json({ items: [] })
    const local = await searchCachedParties(query)
    let remote: PartyCard[] = []
    let dadata = true
    try {
      remote = await suggestParties(query, 10)
    } catch {
      // нет ключа/квоты/сети — локальный кэш остаётся рабочим источником
      dadata = false
    }
    return NextResponse.json({ items: mergeParties(local, remote), dadata })
  } catch (e) {
    if (e instanceof BadInnError) return NextResponse.json({ error: e.message }, { status: 400 })
    console.error('[api/parties/lookup] GET:', e)
    return NextResponse.json({ error: 'Поиск контрагентов не удался' }, { status: 500 })
  }
}

const configError = (e: DaDataConfigError) =>
  NextResponse.json({ error: e.message, config: true }, { status: 503 })

const networkError = (e: DaDataNetworkError) =>
  NextResponse.json({ error: e.message }, { status: 502 })
