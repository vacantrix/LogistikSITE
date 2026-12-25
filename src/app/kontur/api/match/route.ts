import { NextResponse } from 'next/server'
import { buildMatchForOrder } from '@/lib/kontur/matching'
import { requireKonturPerm } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// Умный подбор под заказ: GET /api/match?orderId=… — рейсы, к которым заказ
// выгодно добавить плечом, и свободный состав под новый рейс (клик по заказу).
// Право «Назначение собственного состава» (own:assign): подбор раскрывает
// занятость парка и данные состава — то же право, что и у назначения.
export async function GET(req: Request) {
  const auth = await requireKonturPerm('own:assign')
  if (auth instanceof NextResponse) return auth
  const orderId = new URL(req.url).searchParams.get('orderId')
  if (!orderId) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите orderId' } }, { status: 400 })
  }
  const result = await buildMatchForOrder(orderId)
  if (!result) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Заказ не найден' } }, { status: 404 })
  }
  return NextResponse.json(result)
}
