import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'
import { aiLog } from '@/lib/ai/core'
import {
  getGigachatConnectionInfo, gigachatTestConnection, invalidateGigaChatAuthCache,
} from '@/lib/ai/gigachat'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/engine — состояние облачного движка GigaChat: настроен ли ключ,
 * откуда он взят (база «Облачная LLM» или .env.local), маска ключа (секрет
 * не раскрывается никогда), модель по умолчанию и область доступа.
 * Читают все, у кого есть ИИ-помощник (section:ai) или вкладка
 * «Облачная LLM» (section:llm).
 *
 * PUT /api/ai/engine — «Подтвердить» ключ API в разделе «Облачная LLM»:
 * платформа ПРОВЕРЯЕТ ключ живым запросом к GigaChat и, если проверка прошла,
 * сохраняет его в базу — нейросеть начинает работать в чате сразу, без
 * перезапуска сервера. Только АДМИНИСТРАТОР с вкладкой «Облачная LLM».
 * Тело: { key: 'ClientID:ClientSecret' | API-ключ }.
 *
 * DELETE /api/ai/engine — удалить ключ из базы (вернётся пара из .env.local,
 * если она задана).
 */

export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:ai')) && !(await allowedFor(auth, 'section:llm'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }
  const engine = await getGigachatConnectionInfo()
  return NextResponse.json(engine)
}

export async function PUT(req: Request) {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:llm'))) {
    return NextResponse.json({ error: permDenied('section:llm') }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { key?: unknown } | null
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  if (key.length < 8 || key.length > 512) {
    return NextResponse.json({ error: 'Ключ не распознан: ожидается «ClientID:ClientSecret» или API-ключ' }, { status: 400 })
  }

  // проверка живым запросом: ключ сохраняется только если GigaChat его принял
  const test = await gigachatTestConnection(key)
  if (!test.ok) {
    await plog({
      level: 'WARN', type: 'AI_ENGINE_KEY_REJECTED', source: 'api/ai/engine',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: `Ключ API GigaChat не прошёл проверку: ${test.error ?? 'нет ответа'}`,
      objectType: 'ai_engine', objectId: 'gigachat.authkey',
    })
    return NextResponse.json({ error: `Ключ не прошёл проверку: ${test.error}` }, { status: 400 })
  }

  try {
    await db.aiSetting.upsert({
      where: { key: 'gigachat.authkey' },
      update: { value: key, updatedBy: auth.login },
      create: { key: 'gigachat.authkey', value: key, updatedBy: auth.login },
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Не удалось сохранить ключ' }, { status: 500 })
  }
  invalidateGigaChatAuthCache()
  const engine = await getGigachatConnectionInfo()

  await aiLog('info', 'engine_key_update', `Администратор ${auth.login} подтвердил ключ API GigaChat — нейросеть работает (проверка ${(test.ms / 1000).toFixed(1)} с)`)
  await plog({
    type: 'AI_ENGINE_KEY_CONFIRMED', source: 'api/ai/engine',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Ключ API GigaChat подтверждён администратором — движок работает (проверка ${test.ms} мс)`,
    objectType: 'ai_engine', objectId: 'gigachat.authkey',
    meta: { testedMs: test.ms, keyMasked: engine.keyMasked },
  })

  return NextResponse.json({
    message: 'Ключ подтверждён — нейросеть работает в чате',
    engine,
    test: { ms: test.ms },
  })
}

export async function DELETE() {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:llm'))) {
    return NextResponse.json({ error: permDenied('section:llm') }, { status: 403 })
  }
  try {
    const removed = await db.aiSetting.deleteMany({ where: { key: 'gigachat.authkey' } })
    invalidateGigaChatAuthCache()
    const engine = await getGigachatConnectionInfo()
    await aiLog('info', 'engine_key_remove', `Администратор ${auth.login} удалил ключ API GigaChat из базы (${removed.count > 0 ? 'движок: ' + (engine.configured ? '.env.local' : 'не настроен') : 'ключа не было'})`)
    await plog({
      type: 'AI_ENGINE_KEY_REMOVED', source: 'api/ai/engine',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: removed.count > 0
        ? `Ключ API GigaChat удалён администратором — движок: ${engine.configured ? '.env.local' : 'не настроен'}`
        : 'Ключа API GigaChat в базе не было',
      objectType: 'ai_engine', objectId: 'gigachat.authkey',
    })
    return NextResponse.json({
      message: engine.configured
        ? 'Ключ из базы удалён — движок работает на паре из .env.local'
        : 'Ключ удалён — нейросеть остановлена. Вставьте новый ключ и подтвердите.',
      engine,
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Не удалось удалить ключ' }, { status: 500 })
  }
}
