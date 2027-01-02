import { NextRequest, NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { konturAllowedAny } from '@/lib/kontur/access'
import { suggestAtiCities } from '@/lib/kontur/atisu/geo'

export const dynamic = 'force-dynamic'

// ГЕО-АВТОКОМПЛИТ ATI.SU: GET /api/atisu/cities/suggest?q=Рос
//
// Подсказки городов официального справочника биржи (бесплатный метод раздела
// «Словари адресов»: POST /gw/gis-dict/v1/autocomplete/suggestions, белый
// список гварда). Поля фильтров «Погрузка»/«Выгрузка» вызывают его при
// печатании (debounce на клиенте, кэш 1 ч на сервере) — город подбирается
// сразу, с регионом и city_id.
//
//   200 { suggestions: [{cityId, name, shortType, region, country, address, lat, lng, altName}] }
//   400 — короче 2 символов; 401/403 — вход/доступ; 502 — ATI.SU недоступен
export async function GET(req: NextRequest) {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy']))) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Нет доступа к данным ATI.SU' } }, { status: 403 })
  }
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim()
  if (q.length < 2) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Минимум 2 символа' } }, { status: 400 })
  }
  try {
    const suggestions = await suggestAtiCities(q.slice(0, 64))
    return NextResponse.json({ suggestions })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'ATI.SU не отвечает'
    return NextResponse.json(
      { error: { code: 'ATI_UNAVAILABLE', message: `Справочник ATI.SU недоступен: ${message}` } },
      { status: 502 },
    )
  }
}
