import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { unifiedFeed } from '@/lib/unified-state'

export const dynamic = 'force-dynamic'

/**
 * GET /api/unified — слой единой системы статусов для ленты «Статусы
 * заказов»: код 10–97, поколение, итерации тендера, метка черновика,
 * претензия по каждому заказу платформы + карточки терминальных (96/97),
 * которых нет в обычных лентах разделов.
 */
export async function GET() {
  const auth = await requireUser('logist', 'admin', 'carrier')
  if (auth instanceof NextResponse) return auth
  try {
    const feed = await unifiedFeed()
    return NextResponse.json(feed)
  } catch (e) {
    console.error('GET /api/unified error', e)
    return NextResponse.json({ error: 'Не удалось собрать слой статусов' }, { status: 500 })
  }
}
