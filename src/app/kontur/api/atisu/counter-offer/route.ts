import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { audit } from '@/lib/kontur/audit'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import { getMyAtiContact, sendCounterOffer } from '@/lib/kontur/atisu/counter-offer'
import { logDealEvent } from '@/lib/kontur/atisu/deal-events'

export const dynamic = 'force-dynamic'

// ВСТРЕЧНЫЕ ПРЕДЛОЖЕНИЯ на грузы ATI.SU — «отправка встречки прямо из
// карточки груза» (карта «Распределения и поиска обратных рейсов» и заявка «Биржи»).
//
//   GET  /api/atisu/counter-offer  → возможность и контакт токена:
//        { configured, contact: { contactId, name, firmName } | null }
//        (кто подпишет встречку; сам секрет не отдаётся)
//   POST /api/atisu/counter-offer { loadId?, dealId?, price, nds,
//        ndsPercent?, prepayPercent?, loadingDate?, note? }
//        → отправить встречное предложение на груз бирже ATI.SU:
//          POST /gw/cargo-counter-offers-api/integrator/v1/cargos/{cargoId}/counter-offers
//          cargoId = GUID груза (loadId); шаг пишется в ЖУРНАЛ заявки,
//          если груз уже взят в заявки (kind='counter').

const PERM_KEYS = ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy'] as const

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, [...PERM_KEYS]))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к встречным предложениям ATI.SU' } },
      { status: 403 },
    )
  }
  const contact = await getMyAtiContact()
  return NextResponse.json({
    configured: contact != null,
    contact: contact ? { contactId: contact.contactId, name: contact.name, firmName: contact.firmName } : null,
  })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'own:atisu')
  if (denied) return denied
  const actor = shortName(user.fullName)

  // груз-цель: GUID груза на бирже. Приходит либо loadId (карточка ГРУЗА
  // площадки на карте — директива «встречка прямо из карточки груза»),
  // либо dealId (карточка ЗАЯВКИ — груз уже в работе, встречка = шаг
  // переговоров «на что договорились»)
  const loadId = typeof body.loadId === 'string' && body.loadId.trim() ? body.loadId.trim() : null
  const dealId = typeof body.dealId === 'string' && body.dealId.trim() ? body.dealId.trim() : null
  if (!loadId && !dealId) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите груз (loadId) или заявку (dealId)' } }, { status: 400 })
  }

  // ставка: положительное число (₽)
  const price = typeof body.price === 'number' ? body.price : Number(body.price)
  if (!Number.isFinite(price) || price <= 0) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите ставку встречного предложения (₽)' } }, { status: 400 })
  }
  const nds = body.nds !== false // по умолчанию — б/нал с НДС (22%)
  const ndsPercent = typeof body.ndsPercent === 'number' ? body.ndsPercent : 22
  const prepayPercent =
    typeof body.prepayPercent === 'number' && Number.isFinite(body.prepayPercent)
      ? Math.max(0, Math.min(100, Math.round(body.prepayPercent)))
      : null
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 512) : ''
  const loadingDate = typeof body.loadingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.loadingDate)
    ? body.loadingDate
    : null

  // ——— разрешаем GUID груза и связанную заявку (изоляция профилей) ———
  // заявка по dealId: cargoId = deal.loadId; заявка по loadId — через поиск
  let cargoId = loadId
  type DealRow = { id: string; ownerId: string | null; ownerName: string | null; status: string; loadId: string | null }
  let deal: DealRow | null = null
  if (dealId) {
    deal = (await db.atiDeal.findUnique({ where: { id: dealId } })) as DealRow | null
    if (!deal) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заявка не найдена' } }, { status: 404 })
    }
    cargoId = deal.loadId ?? null
    if (!cargoId) {
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: 'У заявки нет груза биржи (создана вручную) — встречное предложение отправить нельзя' } },
        { status: 400 },
      )
    }
  } else {
    deal = (await db.atiDeal.findUnique({ where: { loadId: cargoId! } })) as DealRow | null
  }
  if (!cargoId) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Груз без идентификатора ATI.SU' } }, { status: 400 })
  }

  // изоляция логистов: заявку ведёт один логист — встречка по ЧУЖОЙ заявке
  // не уходит; груз без заявки — общая витрина (встречка доступна, журнал
  // не пишется до появления заявки)
  if (deal && user.role !== 'admin') {
    if (deal.ownerId != null && deal.ownerId !== user.id) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: `Груз в заявках — их ведёт ${deal.ownerName ?? 'другой логист'}` } },
        { status: 403 },
      )
    }
  }

  // контакт токена: встречка уходит от лица контакта нашей фирмы (АЭМЗ)
  const contact = await getMyAtiContact()
  if (!contact) {
    return NextResponse.json(
      {
        error: {
          code: 'ATISU',
          message: 'Токен ATI.SU не задан или контакт недоступен — задайте его в «Функциях» → «Токен ATI.SU»',
        },
      },
      { status: 502 },
    )
  }

  try {
    const counter = await sendCounterOffer({
      cargoId,
      contactId: contact.contactId,
      price,
      nds,
      ndsPercent,
      prepayPercent,
      loadingDate,
      note: note || null,
    })

    // шаг в ЖУРНАЛ заявки («на что договорились» — встречка с нашей ставкой)
    // + закрепление за логистом при первом действии с общей заявкой
    if (deal && deal.status === 'active') {
      if (user.role === 'logist' && deal.ownerId == null) {
        await db.atiDeal.update({ where: { id: deal.id }, data: { ownerId: user.id, ownerName: user.fullName } })
      }
      const priceLabel = `${Math.round(price).toLocaleString('ru-RU')} ₽${nds ? ` с НДС ${ndsPercent}%` : ' без НДС'}`
      await logDealEvent(deal.id, {
        kind: 'counter',
        userName: actor,
        result: 'sent',
        comment: `Встречное предложение на ATI.SU: ${priceLabel}${prepayPercent ? ` · предоплата ${prepayPercent}%` : ''}${note ? ` · «${note}»` : ''}`,
      })
    }

    await audit({
      actorRole: user.role,
      actorName: user.fullName,
      object: 'ati_counter_offer',
      objectId: counter.id,
      field: 'cargo',
      became: `${cargoId.slice(0, 12)} · ${Math.round(price).toLocaleString('ru-RU')} ₽`,
      comment: `Встречное предложение отправлено на груз ATI.SU (от контакта ${contact.name})`,
    })

    const priceLabel = `${Math.round(price).toLocaleString('ru-RU')} ₽${nds ? ' с НДС' : ' без НДС'}`
    return NextResponse.json({
      ok: true,
      counter: { id: counter.id, cargoNumber: counter.cargoNumber },
      message: `Встречное предложение отправлено: ${priceLabel} — от контакта ${contact.name}${counter.cargoNumber ? ` · груз ${counter.cargoNumber}` : ''}. Если грузовладельца устроит ставка, он пришлёт приглашение на сделку`,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json(
      { error: { code: 'ATISU', message: `ATI.SU не принял встречное предложение: ${message}` } },
      { status: 502 },
    )
  }
}
