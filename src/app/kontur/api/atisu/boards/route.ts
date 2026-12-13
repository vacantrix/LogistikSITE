import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/kontur/db'
import { getSessionUser, shortName } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import {
  getBoardsState, listBoards, runBoardsSync, setBoardsSettings, claimBoardLoad, type BoardInfo,
} from '@/lib/kontur/atisu/boards'

export const dynamic = 'force-dynamic'

// Грузы с закрытых площадок ATI.SU — бесплатный канал платформы:
// фирма состоит в закрытых группах грузовладельцев, ATI.SU отдаёт их грузы
// по API (общая биржа в поиск не входит). Проверено живым токеном: чтение
// ничего не списывает; страховка кошелька — баланс до/после каждого съёма,
// при списании канал отключается сам.
//
//   GET  /api/atisu/boards                    → грузы площадок + состояние канала
//   POST /api/atisu/boards { action:'sync' }  → съём сейчас
//   POST /api/atisu/boards { action:'settings', enabled?, intervalSec? }
//                                            → вкл/выкл канала и интервал съёма
//   POST /api/atisu/boards { action:'claim', loadId }
//                                            → взять груз с площадки в заявки
//                                              (AtiDeal, source='board', за логистом)

const PERM_KEYS = ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy'] as const

export async function GET(req: NextRequest) {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, [...PERM_KEYS]))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к грузам площадок ATI.SU. Его выдаёт администрация в «Профилях и доступах»' } },
      { status: 403 },
    )
  }

  // «лёгкий» ответ для КАРТЫ («Распределение и поиск обратных рейсов» ?lite=1): только грузы
  // из БД — без live-запроса списка площадок ATI и без состояния канала;
  // первый экран карты получает слой грузов сразу после чтения БД
  if (new URL(req.url).searchParams.get('lite') === '1') {
    const loads = await db.atiBoardLoad.findMany({ orderBy: [{ removedAt: 'asc' }, { seenAt: 'desc' }] })
    return NextResponse.json({ loads })
  }

  const [loads, sync, boards] = await Promise.all([
    db.atiBoardLoad.findMany({ orderBy: [{ removedAt: 'asc' }, { seenAt: 'desc' }] }),
    getBoardsState(),
    listBoards().catch(() => [] as BoardInfo[]),
  ])
  // грузы площадок — общая витрина до взятия в заявки (изоляция профилей
  // начинается с заявки), снятые с площадки остаются серыми для истории
  return NextResponse.json({ loads, sync, boards })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'own:atisu')
  if (denied) return denied
  const actor = shortName(user.fullName)

  // --- съём грузов с площадок сейчас ---
  if (body.action === 'sync') {
    const res = await runBoardsSync('manual')
    return NextResponse.json({
      ok: res.ok,
      message: res.skipped
        ? 'Канал площадок выключен — включите его, чтобы снимать грузы'
        : res.ok
          ? `Съём площадок: ${res.seen} грузов${res.created ? `, новых ${res.created}` : ''}${res.removed ? `, снято с площадок ${res.removed}` : ''}${res.balanceAfter != null ? ` · баланс ${res.balanceAfter.toLocaleString('ru-RU')} ₽${res.balanceBefore === res.balanceAfter ? ' — без списаний' : ''}` : ''}`
          : (res.error ?? 'Съём не удался'),
      result: res,
    })
  }

  // --- настройки канала ---
  if (body.action === 'settings') {
    const sync = await setBoardsSettings({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      intervalSec: typeof body.intervalSec === 'number' ? body.intervalSec : undefined,
    })
    return NextResponse.json({
      ok: true,
      sync,
      message: sync.enabled
        ? `Канал площадок включён: съём каждые ${Math.round(sync.intervalSec / 60)} мин — бесплатно, списаний нет`
        : 'Канал площадок выключен',
    })
  }

  // --- взять груз с площадки в заявки ---
  if (body.action === 'claim') {
    const loadId = typeof body.loadId === 'string' ? body.loadId : null
    if (!loadId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Укажите груз' } }, { status: 400 })
    }
    try {
      const { dealId } = await claimBoardLoad(loadId, { id: user.id, fullName: actor })
      return NextResponse.json({
        ok: true,
        dealId,
        message: `Груз с площадки взят в заявки — предварительное согласование за ${actor}`,
      })
    } catch (e) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: e instanceof Error ? e.message : String(e) } },
        { status: 409 },
      )
    }
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
