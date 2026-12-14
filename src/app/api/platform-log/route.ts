import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { ACTOR_KINDS, actorKindOf, type ActorKind } from '@/lib/log-actor'

export const dynamic = 'force-dynamic'

/**
 * GET /api/platform-log — «Журнал событий» и «Логи платформы» (Task 76).
 * Только логист и администрация с правом section:journal (видимость вкладки
 * «Журнал платформы»): снятие вкладки у должности отзывает доступ и к данным.
 * Все действия пользователей единой платформы
 * (платформа + диспетчерская), попытки входа, предупреждения и ошибки.
 *
 * Фильтры: level (INFO|WARN|ERROR), contour (platform|dispatcher), type, source,
 * actor, q — поиск по всем полям, limit — сколько последних записей отдать.
 *
 * Фильтры «кто действует» (Task: профили в журнале — оценка работы логиста
 * и помощь техподдержке по действиям перевозчика):
 *  — kind: human|carrier|driver|ai|integration|system — вид участника;
 *  — actorLogin + actorName: конкретный профиль (точное совпадение).
 *
 * Возвращает ленту (новые сверху), список активных профилей, статистику
 * за 24 часа — по уровням и по видам участников — для плиток и чипов фильтра.
 */

/** SQL-зеркало правил actorKindOf (lib/log-actor): событие нейросети */
const AI_WHERE: Prisma.PlatformLogWhereInput = {
  OR: [
    { type: { startsWith: 'AI_' } },
    { type: { startsWith: 'NN_' } },
    { type: 'OCR_FAILED' },
    { source: { startsWith: 'api/ai/' } },
    { source: { startsWith: 'api/admin/nn' } },
  ],
}
/** …событие внешней системы (Диадок, интеграционные входы) */
const INTEGRATION_WHERE: Prisma.PlatformLogWhereInput = {
  OR: [
    { source: { startsWith: 'diadoc/' } },
    { source: { startsWith: 'integration/' } },
  ],
}
/** …у записи есть человек-актёр (логин или имя) */
const ACTOR_SET_WHERE: Prisma.PlatformLogWhereInput = {
  OR: [{ actorLogin: { not: null } }, { actorName: { not: null } }],
}

/** Условие фильтра «кто действует» на языке базы — точное зеркало actorKindOf */
function kindWhere(kind: ActorKind): Prisma.PlatformLogWhereInput {
  switch (kind) {
    case 'ai':
      return AI_WHERE
    case 'carrier':
      return { AND: [{ NOT: AI_WHERE }, { actorRole: 'carrier' }] }
    case 'driver':
      return { AND: [{ NOT: AI_WHERE }, { actorRole: 'driver' }] }
    case 'human':
      return {
        AND: [
          { NOT: AI_WHERE },
          { actorRole: { notIn: ['carrier', 'driver', 'system'] } },
          ACTOR_SET_WHERE,
        ],
      }
    case 'integration':
      return {
        AND: [
          { NOT: AI_WHERE },
          { NOT: ACTOR_SET_WHERE },
          { actorRole: { not: 'system' } },
          INTEGRATION_WHERE,
        ],
      }
    case 'system':
      return {
        OR: [
          { AND: [{ NOT: AI_WHERE }, { actorRole: 'system' }] },
          { AND: [{ NOT: AI_WHERE }, { NOT: ACTOR_SET_WHERE }, { NOT: INTEGRATION_WHERE }] },
        ],
      }
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireUser('admin', 'logist')
  if (auth instanceof NextResponse) return auth

  // журнал — только с правом section:journal (вкладка «Журнал платформы»)
  if (!(await allowedFor(auth, 'section:journal'))) {
    return NextResponse.json({ error: permDenied('section:journal') }, { status: 403 })
  }

  const sp = req.nextUrl.searchParams

  const levelRaw = sp.get('level') ?? 'ALL'
  const level = ['ALL', 'INFO', 'WARN', 'ERROR'].includes(levelRaw) ? levelRaw : 'ALL'

  const contourRaw = sp.get('contour') ?? 'all'
  const contour = ['all', 'platform', 'dispatcher'].includes(contourRaw) ? contourRaw : 'all'

  const q = (sp.get('q') ?? '').trim().slice(0, 200)
  const type = (sp.get('type') ?? '').trim().slice(0, 100)
  const source = (sp.get('source') ?? '').trim().slice(0, 100)
  const actor = (sp.get('actor') ?? '').trim().slice(0, 100)

  // «кто действует»: вид участника и конкретный профиль
  const kindRaw = sp.get('kind') ?? 'all'
  const kind: ActorKind | null = (ACTOR_KINDS as readonly string[]).includes(kindRaw)
    ? (kindRaw as ActorKind)
    : null
  const actorLogin = (sp.get('actorLogin') ?? '').trim().slice(0, 100)
  const actorName = (sp.get('actorName') ?? '').trim().slice(0, 200)
  const profileWhere: Prisma.PlatformLogWhereInput | null = actorLogin || actorName
    ? {
        OR: [
          ...(actorLogin ? [{ actorLogin }] : []),
          ...(actorName ? [{ actorName }] : []),
        ],
      }
    : null

  const rawLimit = Number(sp.get('limit') ?? 200)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 1000) : 200

  const where: Prisma.PlatformLogWhereInput = {
    ...(level === 'ALL' ? {} : { level }),
    ...(contour === 'all' ? {} : { contour }),
    ...(type ? { type: { contains: type } } : {}),
    ...(source ? { source: { contains: source } } : {}),
    ...(actor
      ? { OR: [{ actorName: { contains: actor } }, { actorLogin: { contains: actor } }] }
      : {}),
    ...(kind ? kindWhere(kind) : {}),
    ...(profileWhere ?? {}),
    ...(q
      ? {
          OR: [
            { message: { contains: q } },
            { requestNumber: { contains: q } },
            { actorName: { contains: q } },
            { actorLogin: { contains: q } },
            { carrierName: { contains: q } },
            { source: { contains: q } },
            { type: { contains: q } },
            { objectType: { contains: q } },
            { objectId: { contains: q } },
            { ip: { contains: q } },
          ],
        }
      : {}),
  }

  const since24h = new Date(Date.now() - 24 * 3600_000)

  const [items, byLevel, lastError, logins, dayRows, recentRows] = await Promise.all([
    db.platformLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit }),
    db.platformLog.groupBy({
      by: ['level'],
      where: { createdAt: { gte: since24h } },
      _count: { _all: true },
    }),
    db.platformLog.findFirst({ where: { level: 'ERROR' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, message: true } }),
    db.platformLog.groupBy({
      by: ['type'],
      where: { createdAt: { gte: since24h }, type: { in: ['LOGIN', 'LOGIN_FAILED', 'LOGIN_DENIED', 'LOGIN_LOCKOUT'] } },
      _count: { _all: true },
    }),
    // «кто действует» за сутки: короткие поля последних записей — классификация на месте
    db.platformLog.findMany({
      where: { createdAt: { gte: since24h } },
      select: { type: true, source: true, actorLogin: true, actorName: true, actorRole: true },
    }),
    // профили для фильтра: люди и перевозчики, которые действовали в последних записях
    db.platformLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 1000,
      select: { actorLogin: true, actorName: true, actorRole: true, createdAt: true },
    }),
  ])

  const counts24h: Record<'INFO' | 'WARN' | 'ERROR', number> = { INFO: 0, WARN: 0, ERROR: 0 }
  for (const row of byLevel) {
    if (row.level === 'INFO' || row.level === 'WARN' || row.level === 'ERROR') {
      counts24h[row.level] = row._count._all
    }
  }

  // действия по видам участников за 24 часа — чипы фильтра «кто действует»
  const kinds24h: Record<ActorKind, number> = {
    human: 0, carrier: 0, driver: 0, ai: 0, integration: 0, system: 0,
  }
  for (const row of dayRows) kinds24h[actorKindOf(row)] += 1

  // попытки входа за сутки: успешные входы и отклонённые (неверный пароль, закрытый
  // доступ перевозчика, блокировка подбора) — плитка раздела «Логи платформы»
  let loginOk = 0
  let loginFail = 0
  for (const row of logins) {
    if (row.type === 'LOGIN') loginOk = row._count._all
    else loginFail += row._count._all
  }

  // профили: группировка последних записей по актёру — самый активный сверху.
  // записи без человека (система, интеграции) в профили не попадают: для них
  // есть чипы видов участников
  const profileMap = new Map<string, {
    key: string; login: string | null; name: string | null; role: string | null; count: number; lastAt: Date
  }>()
  for (const row of recentRows) {
    const login = row.actorLogin?.trim() ?? ''
    const name = row.actorName?.trim() ?? ''
    if (!login && !name) continue
    const key = login || name
    const prev = profileMap.get(key)
    if (prev) {
      prev.count += 1
      continue
    }
    profileMap.set(key, { key, login: login || null, name: name || null, role: row.actorRole, count: 1, lastAt: row.createdAt })
  }
  const profiles = [...profileMap.values()]
    .sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime())
    .slice(0, 40)
    .map((p) => ({
      key: p.key,
      login: p.login,
      name: p.name,
      role: p.role,
      kind: actorKindOf({ type: '', source: '', actorLogin: p.login, actorName: p.name, actorRole: p.role }),
      count: p.count,
      lastAt: p.lastAt.toISOString(),
    }))

  return NextResponse.json({
    entries: items.map((e) => ({
      id: e.id,
      level: e.level,
      type: e.type,
      source: e.source,
      contour: e.contour,
      actorName: e.actorName,
      actorLogin: e.actorLogin,
      actorRole: e.actorRole,
      requestId: e.requestId,
      requestNumber: e.requestNumber,
      carrierName: e.carrierName,
      objectType: e.objectType,
      objectId: e.objectId,
      before: e.before,
      after: e.after,
      ip: e.ip,
      userAgent: e.userAgent,
      correlationId: e.correlationId,
      message: e.message,
      meta: e.meta ? (JSON.parse(e.meta) as Record<string, unknown>) : null,
      createdAt: e.createdAt.toISOString(),
    })),
    profiles,
    stats: {
      counts24h,
      kinds24h,
      logins24h: { success: loginOk, failed: loginFail },
      lastErrorAt: lastError?.createdAt.toISOString() ?? null,
      lastErrorMessage: lastError?.message ?? null,
    },
  })
}
