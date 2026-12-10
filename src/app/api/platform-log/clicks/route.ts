import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/**
 * POST /api/platform-log/clicks — клики и действия человека в интерфейсе для
 * «Журнала событий» (Task: журнал фиксирует и клики).
 *
 * Трекер в браузере (lib/journal-clicks.ts) собирает каждое осмысленное
 * действие — нажатую кнопку, переход в раздел, выбор вкладки — русскими
 * словами для пользователя (не для программиста) и раз в 5 секунд присылает
 * батч. Записи идут прямо в таблицу PlatformLog (type UI_CLICK, source
 * interface): человек видит в журнале, ЧТО он и его коллеги делали, простыми
 * словами. Техническая сторона тех же действий — вызовы API с параметрами —
 * живёт в «Логах платформы», здесь она не дублируется.
 *
 * Ограничения: сессия обязательна (до входа клики не пишутся), батч ≤ 50,
 * время клиента доверяем в окне ±10 минут. Клик пишется как есть: формулировку
 * собрал трекер в браузере — сервер только ограничивает длину.
 */
export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const body = (await req.json().catch(() => null)) as { clicks?: unknown } | null
  const clicks: unknown[] = Array.isArray(body?.clicks) ? body!.clicks.slice(0, 50) : []
  const now = Date.now()

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || null
  const userAgent = req.headers.get('user-agent')?.slice(0, 500) ?? null

  let accepted = 0
  for (const raw of clicks) {
    try {
      const c = (raw ?? {}) as { ts?: unknown; message?: unknown; meta?: unknown }
      const message = typeof c.message === 'string' ? c.message.trim().slice(0, 300) : ''
      if (!message) continue
      const tsRaw = typeof c.ts === 'number' && Number.isFinite(c.ts) ? Math.trunc(c.ts) : now
      const ts = Math.min(Math.max(tsRaw, now - 10 * 60_000), now)
      let meta: string | null = null
      if (c.meta !== null && typeof c.meta === 'object') {
        meta = JSON.stringify(c.meta).slice(0, 2000)
      }
      await db.platformLog.create({
        data: {
          level: 'INFO',
          type: 'UI_CLICK',
          source: 'interface',
          contour: 'platform',
          actorLogin: auth.login,
          actorName: auth.name,
          actorRole: auth.role,
          message,
          meta,
          objectType: 'interface',
          objectId: null,
          correlationId: randomUUID(),
          ip,
          userAgent,
          createdAt: new Date(ts),
        },
      })
      accepted += 1
    } catch {
      // один неудачный клик не мешает записать остальные
    }
  }

  return NextResponse.json({ ok: true, accepted })
}
