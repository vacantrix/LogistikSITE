import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { plog } from '@/lib/platform-log'
import { isValidInn } from '@/lib/parties/inn'
import { DaDataConfigError, DaDataNetworkError, PartyCard, partyFromCache, upsertParty } from '@/lib/parties/dadata-party'

export const dynamic = 'force-dynamic'

/** Карточка с клиента: только поля, которые платформа показывает и сохраняет */
function str(v: unknown, max = 300): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

const normType = (v: unknown): PartyCard['type'] => (v === 'LEGAL' || v === 'INDIVIDUAL' ? v : '')
const normStatus = (v: unknown): PartyCard['status'] => (
  v === 'ACTIVE' || v === 'LIQUIDATING' || v === 'LIQUIDATED' ? v : ''
)

const normDelivery = (v: unknown): PartyCard['delivery'] => {
  const d = (v ?? {}) as Record<string, unknown>
  return {
    zip: str(d.zip, 10), region: str(d.region, 2), city: str(d.city, 100),
    street: str(d.street, 150), building: str(d.building, 30),
  }
}

/**
 * POST /api/parties/select — логист выбрал карточку контрагента из подсказок:
 * она сохраняется (upsert) в справочник кэша и возвращается с внутренним id,
 * на который можно сослаться из заявки/договора.
 *
 * Тело: либо { party: {…} } — карточка как пришла из /api/parties/lookup,
 * либо { inn, kpp? } — только реквизит (карточку достанем из кэша/DaData).
 * Логист и админ — правят справочник; перевозчику выбор контрагентов не нужен.
 */
export async function POST(req: Request) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth

  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Некорректный запрос' }, { status: 400 })

  try {
    const inn = str(body.party?.inn ?? body.inn)
    const kpp = str(body.party?.kpp ?? body.kpp)
    if (!/^\d{10}$|^\d{12}$/.test(inn)) {
      return NextResponse.json({ error: 'ИНН — 10 цифр для организации или 12 для ИП' }, { status: 400 })
    }
    if (!isValidInn(inn)) {
      return NextResponse.json({ error: 'Контрольная сумма ИНН не сходится — проверьте цифры' }, { status: 400 })
    }

    // карточка целиком: сохраняем как выбрали (данные только что показаны человеку)
    let card: PartyCard
    if (body.party && typeof body.party === 'object' && str(body.party.inn)) {
      card = {
        inn, kpp,
        ogrn: str(body.party.ogrn, 15),
        type: normType(body.party.type),
        shortName: str(body.party.shortName, 200),
        fullName: str(body.party.fullName, 300),
        address: str(body.party.address, 300),
        status: normStatus(body.party.status),
        delivery: normDelivery(body.party.delivery),
      }
    } else {
      // только реквизит: достаём по ИНН из кэша 30 дней, просроченный — обновляем из DaData;
      // КПП филиала, если передан, остаётся выбором человека (тождественность записи)
      try {
        const hit = await partyFromCache(inn)
        if (!hit) return NextResponse.json({ error: 'Организация по ИНН не найдена' }, { status: 404 })
        card = { ...hit.card, kpp: kpp || hit.card.kpp }
      } catch (e) {
        if (e instanceof DaDataConfigError) return NextResponse.json({ error: e.message, config: true }, { status: 503 })
        if (e instanceof DaDataNetworkError) return NextResponse.json({ error: e.message }, { status: 502 })
        throw e
      }
    }

    const party = await upsertParty(card)

    await plog({
      type: 'PARTY_SELECTED', source: 'api/parties/select',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: `Контрагент «${party.shortName}» (ИНН ${party.inn}${party.kpp ? `, КПП ${party.kpp}` : ''}) выбран из подсказок`,
      objectType: 'party', objectId: party.id ?? undefined,
      meta: { inn: party.inn, kpp: party.kpp, ogrn: party.ogrn, status: party.status },
    })
    return NextResponse.json({ party })
  } catch (e) {
    console.error('[api/parties/select] POST:', e)
    return NextResponse.json({ error: 'Не удалось сохранить контрагента' }, { status: 500 })
  }
}
