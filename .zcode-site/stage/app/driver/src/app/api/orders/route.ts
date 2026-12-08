import { NextRequest, NextResponse } from 'next/server'

/**
 * Тонкий прокси к платформе «АЭМЗ Поток» (лента заказов водителя).
 * Контракты:
 *
 * GET  /api/orders → список заказов водителя (на платформе — /kontur/api/driver/orders)
 * POST /api/orders → обратный канал { orderId, action: ACCEPT|PRETRIP_STEP|START_ROUTE|COMPLETE_TRIP, stepId?, at? }
 *
 * Наружный прокси обращается к платформе по /kontur/api/driver/orders
 * (заголовок X-Driver-Id пробрасывается как есть).
 *
 * Адрес платформы — env KONTUR_URL (по умолчанию http://127.0.0.1:3001/kontur —
 * basePath обязателен: платформа открыта под /kontur).
 * Если платформа недоступна — 502; клиент офлайн-first остаётся на локальном сиде.
 */

const BASE = process.env.KONTUR_URL ?? 'http://127.0.0.1:3001/kontur'

async function proxy(req: NextRequest, method: 'GET' | 'POST') {
  const headers: Record<string, string> = {}
  const driverId = req.headers.get('x-driver-id')
  if (driverId) headers['X-Driver-Id'] = driverId
  if (method === 'POST') headers['Content-Type'] = 'application/json'
  try {
    const r = await fetch(`${BASE}/api/driver/orders`, {
      method,
      headers,
      body: method === 'POST' ? await req.text() : undefined,
      cache: 'no-store',
    })
    return new NextResponse(r.body, {
      status: r.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch {
    return NextResponse.json(
      { ok: false, error: `Платформа «АЭМЗ Поток» недоступна (${BASE})` },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export async function GET(req: NextRequest) {
  return proxy(req, 'GET')
}

export async function POST(req: NextRequest) {
  return proxy(req, 'POST')
}
