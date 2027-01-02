import { NextRequest, NextResponse } from 'next/server'
import { getSessionUser } from '@/lib/kontur/auth'
import { denyUnless, konturAllowedAny } from '@/lib/kontur/access'
import { getDictionariesState, syncAtiDictionaries } from '@/lib/kontur/atisu/dictionaries'

export const dynamic = 'force-dynamic'

// Словари ATI.SU — локальная копия официальных словарей биржи (бесплатный
// раздел «Словари ATI.SU»: GET /gw/dictionaries/v1/{name}, 32 словаря из
// 6 групп документации). Копия хранится в AtiDictionaryItem; фильтры биржи
// работают по ней даже без сети (free.ts → офлайн-фолбэк).
//
//   GET  /api/atisu/dictionaries                    → реестр + счётчики + состояние
//   POST /api/atisu/dictionaries { action:'sync' }  → синхронизировать все словари

const PERM_KEYS = ['section:ownAtisu', 'section:ownPlanning', 'section:ownOccupancy'] as const

export async function GET() {
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  if (!(await konturAllowedAny(user, [...PERM_KEYS]))) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Нет доступа к словарям ATI.SU. Его выдаёт администрация в «Профилях и доступах»' } },
      { status: 403 },
    )
  }
  const state = await getDictionariesState()
  return NextResponse.json(state)
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const user = await getSessionUser()
  if (!user) {
    return NextResponse.json({ error: { code: 'AUTH', message: 'Нужен вход в кабинет' } }, { status: 401 })
  }
  const denied = await denyUnless(user, 'own:atisu')
  if (denied) return denied

  // --- синхронизировать все словари сейчас ---
  if (body.action === 'sync') {
    const res = await syncAtiDictionaries()
    return NextResponse.json({
      ok: res.ok,
      result: res,
      message: res.ok
        ? `Словари ATI.SU синхронизированы: ${res.dictsOk} из ${res.dictsOk + res.dictsFailed} словарей, ${res.totalItems} элементов · ${(res.durationMs / 1000).toFixed(1)} с`
        : `Синхронизировано ${res.dictsOk}, ошибок ${res.dictsFailed}: ${res.errors.map((e) => e.name).join(', ')}`,
    })
  }

  return NextResponse.json({ error: { code: 'VALIDATION', message: 'Неизвестное действие' } }, { status: 400 })
}
