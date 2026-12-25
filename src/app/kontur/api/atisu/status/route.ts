import { NextResponse } from 'next/server'
import { AtiError, atisuConfiguredAsync, atisuTokenInfo } from '@/lib/kontur/atisu/client'
import { getBalance, getTrucksCount } from '@/lib/kontur/atisu/free'
import { requireKonturAny } from '@/lib/kontur/access'

export const dynamic = 'force-dynamic'

// Статус интеграции: конфигурация токена (ENV или раздел «Токен ATI.SU») +
// живая проверка (баланс, счётчик машин). Сам токен в ответ не попадает —
// только маска и срок действия.
// Доступ — как у грузов биржи (разделы собственного транспорта) или вкладка
// «Токен ATI.SU» (администрация): статус показывается там же, где им пользуются.
export async function GET() {
  const auth = await requireKonturAny([
    'section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy', 'section:atiToken',
  ])
  if (auth instanceof NextResponse) return auth
  const token = await atisuTokenInfo()
  if (!(await atisuConfiguredAsync())) {
    return NextResponse.json({ configured: false, token, balance: null, trucksCount: null, live: { ok: false, error: 'Токен ATI.SU не задан' } })
  }

  const [balanceRes, trucksRes] = await Promise.all([
    getBalance().then(
      (v) => ({ ok: true as const, value: v }),
      (e) => ({ ok: false as const, error: e instanceof AtiError ? `${e.status}: ${e.message}` : String(e) })
    ),
    getTrucksCount().then(
      (v) => ({ ok: true as const, value: v }),
      (e) => ({ ok: false as const, error: e instanceof AtiError ? `${e.status}: ${e.message}` : String(e) })
    ),
  ])

  return NextResponse.json({
    configured: true,
    token,
    balance: balanceRes.ok ? balanceRes.value : null,
    trucksCount: trucksRes.ok ? trucksRes.value : null,
    live: {
      ok: balanceRes.ok,
      error: balanceRes.ok ? null : balanceRes.error,
    },
    trucksError: trucksRes.ok ? null : trucksRes.error,
  })
}
