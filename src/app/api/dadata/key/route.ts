import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'
import {
  DADATA_SETTING_KEY, getDaDataKey, invalidateDaDataKeyCache, maskDaDataKey, testDaDataKey,
} from '@/lib/dadata'

export const dynamic = 'force-dynamic'

/**
 * GET /api/dadata/key — состояние ключа DaData: настроен ли, откуда взят
 * (база «Токены и ключи» или ENV), маска (секрет не раскрывается никогда).
 * Читают все, у кого есть раздел «Токены и ключи» (section:atiToken).
 *
 * PUT /api/dadata/key — «Подтвердить» ключ в разделе «Токены и ключи»:
 * платформа ПРОВЕРЯЕТ ключ живым запросом к DaData (поиск организации по
 * названию) и, если проверка прошла, сохраняет его в базу — подсказки адресов
 * и поиск контрагентов по названию (с показом ИНН) начинают работать сразу,
 * без перезапуска сервера. Только АДМИНИСТРАТОР. Тело: { key: '…' }.
 *
 * DELETE /api/dadata/key — отозвать ключ из базы (ENV-ключ, если задан,
 * продолжает работать — приоритет окружения, как у токена ATI.SU).
 */

async function info() {
  const { key, source } = await getDaDataKey()
  return {
    configured: !!key,
    source,
    keyMasked: key ? maskDaDataKey(key) : null,
    envPriority: !!(process.env.DADATA_API_KEY ?? '').trim(),
  }
}

export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:atiToken'))) {
    return NextResponse.json({ error: permDenied('section:atiToken') }, { status: 403 })
  }
  return NextResponse.json(await info())
}

export async function PUT(req: Request) {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:atiToken'))) {
    return NextResponse.json({ error: permDenied('section:atiToken') }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { key?: unknown } | null
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  if (key.length < 16 || key.length > 128) {
    return NextResponse.json({ error: 'Ключ не распознан: скопируйте API-ключ из профиля dadata.ru → «Интеграции»' }, { status: 400 })
  }

  // проверка живым запросом: ключ сохраняется только если DaData его приняла
  const test = await testDaDataKey(key)
  if (!test.ok) {
    await plog({
      level: 'WARN', type: 'DADATA_KEY_REJECTED', source: 'api/dadata/key',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: `Ключ DaData не прошёл проверку: ${test.error ?? 'нет ответа'}`,
      objectType: 'dadata_key', objectId: DADATA_SETTING_KEY,
    })
    return NextResponse.json({ error: `Ключ не прошёл проверку: ${test.error}` }, { status: 400 })
  }

  try {
    await db.aiSetting.upsert({
      where: { key: DADATA_SETTING_KEY },
      update: { value: key, updatedBy: auth.login },
      create: { key: DADATA_SETTING_KEY, value: key, updatedBy: auth.login },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Не удалось сохранить ключ' }, { status: 500 })
  }
  invalidateDaDataKeyCache()
  const state = await info()

  await plog({
    type: 'DADATA_KEY_CONFIRMED', source: 'api/dadata/key',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Ключ DaData подтверждён администратором — подсказки адресов и поиск контрагентов работают (проверка ${test.ms} мс)`,
    objectType: 'dadata_key', objectId: DADATA_SETTING_KEY,
    meta: { testedMs: test.ms, keyMasked: state.keyMasked },
  })

  return NextResponse.json({
    message: 'Ключ подтверждён — поиск компаний по названию с ИНН и подсказки адресов работают',
    dadata: state,
    test: { ms: test.ms, firm: test.firm ?? null },
  })
}

export async function DELETE() {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:atiToken'))) {
    return NextResponse.json({ error: permDenied('section:atiToken') }, { status: 403 })
  }
  try {
    const removed = await db.aiSetting.deleteMany({ where: { key: DADATA_SETTING_KEY } })
    invalidateDaDataKeyCache()
    const state = await info()
    await plog({
      type: 'DADATA_KEY_REMOVED', source: 'api/dadata/key',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: removed.count > 0
        ? `Ключ DaData удалён администратором — источник: ${state.configured ? 'ENV (DADATA_API_KEY)' : 'нет ключа'}`
        : 'Ключа DaData в базе не было',
      objectType: 'dadata_key', objectId: DADATA_SETTING_KEY,
    })
    return NextResponse.json({
      message: state.configured
        ? 'Ключ из базы отозван — работает ключ из .env (DADATA_API_KEY)'
        : 'Ключ отозван — поиск контрагентов по названию и подсказки DaData остановлены',
      dadata: state,
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Не удалось удалить ключ' }, { status: 500 })
  }
}
