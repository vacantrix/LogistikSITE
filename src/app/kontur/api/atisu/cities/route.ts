import { NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { getSessionUser } from '@/lib/kontur/auth'
import { konturAllowedAny } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// Гео-словарь городов ATI.SU для карты грузов: GET /api/atisu/cities
// возвращает города, которые платформа видела в съёмах (AtiCity) вместе с
// координатами geo_point официального словаря биржи. Карта использует его
// как запасной источник точек: локальный справочник платформы (zone-map-data)
// знает лишь ~50 городов юга/Москвы/Урала, а грузов площадок — сотни.
//
// Без координат города не отдаются (карта всё равно не поставит точку).
export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy']))) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Нет доступа к данным ATI.SU' } }, { status: 403 })
  }
  const rows = await db.atiCity.findMany({
    where: { lat: { not: null }, lng: { not: null } },
    select: { name: true, lat: true, lng: true },
  })
  const cities = rows.map((r) => ({ name: r.name, lat: r.lat as number, lng: r.lng as number }))
  return NextResponse.json({ cities })
}
