import { NextResponse } from 'next/server'
import { changeComposition } from '@/lib/kontur/engine'
import { requireKonturPerm } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// B5.8.1: замена водителя/ТС/прицепа с effective_at и причиной.
// Право «Назначение собственного состава» (own:assign) — как у кнопок
// назначения в «Заказах»: смена водителя/тягача/прицепа и есть назначение состава.
export async function POST(req: Request) {
  const auth = await requireKonturPerm('own:assign')
  if (auth instanceof NextResponse) return auth
  const body = await req.json()
  try {
    const result = await changeComposition(body.tripId, {
      driverId: body.driverId || undefined,
      vehicleId: body.vehicleId || undefined,
      trailerId: body.trailerId || undefined,
    }, body.reason)
    return NextResponse.json(result)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Ошибка'
    return NextResponse.json({ error: { code: 'STATE_CONFLICT', message } }, { status: 409 })
  }
}
