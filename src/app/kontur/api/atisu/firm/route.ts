import { NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { konturAllowedAny } from '@/lib/kontur/access'
import { firmSummary } from '@/lib/kontur/atisu/firm'

export const dynamic = 'force-dynamic'

// Карточка фирмы ATI.SU по коду АТИ — GET /v1.0/firms/summary/{atiId} биржи
// (официальный читающий метод: ИНН, город, рейтинг-звёзды, «Светофор»,
// рекомендации, претензии). Вызывается кликом по точке ATI.SU на карте
// «Распределения и поиска обратных рейсов» — краткая справка о грузовладельце в попапе.
//
//   GET /api/atisu/firm?atiId=3518206          → карточка live-токеном
//   GET /api/atisu/firm?atiId=3518206&firm=...  → hint: имя из сделки
//                                                 (демо-снимок без токена
//                                                 носит имя грузовладельца)
//
// Права — как у сделок биржи (section:ownAtisu/ownPlanning/ownOccupancy):
// карту «Распределения и поиска обратных рейсов» видят те же, кто видит сделки.
//
// Без токена или при недоступности биржи — детерминированный демо-снимок
// по atiId (source: 'stub'): попап показывает, что будет в проде.

export async function GET(req: Request) {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в платформу' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy']))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к сделкам ATI.SU' } },
      { status: 403 },
    )
  }

  const url = new URL(req.url)
  const atiId = Number(url.searchParams.get('atiId'))
  if (!Number.isInteger(atiId) || atiId <= 0) {
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: 'Нужен числовой код фирмы АТИ (atiId)' } },
      { status: 400 },
    )
  }
  // подсказка из сделки: имя грузовладельца и город — демо-снимку с чем сравнивать
  const firm = url.searchParams.get('firm')?.slice(0, 160) || undefined
  const city = url.searchParams.get('city')?.slice(0, 80) || undefined

  const { firm: card, source, error } = await firmSummary(atiId, { firm, city })
  return NextResponse.json({ firm: card, source, error: error ?? null })
}
