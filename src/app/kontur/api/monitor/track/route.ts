import { NextResponse } from 'next/server'
import { getDriverTrackHistory } from '@/lib/kontur/track-history'
import { requireKonturPerm } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// GET /api/monitor/track?driverId=&from=&to= — слой мониторинга водителя:
// история движения за период, плановый маршрут плеча, контрольные точки,
// журнал движения (контрольная точка преодолена, долгий простой, отклонение
// от маршрута, разрыв данных). from/to — ISO; по умолчанию последние 24 часа.
export async function GET(req: Request) {
  const auth = await requireKonturPerm('section:ownMonitor')
  if (auth instanceof NextResponse) return auth
  const url = new URL(req.url)
  const driverId = url.searchParams.get('driverId')
  if (!driverId) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Не указан водитель' } }, { status: 400 })
  }
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const data = await getDriverTrackHistory(driverId, from, to)
  if (!data) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Водитель не найден' } }, { status: 404 })
  }
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
}
