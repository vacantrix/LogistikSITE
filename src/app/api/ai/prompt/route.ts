import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'
import {
  AI_PROMPT_MAX_LEN, DEFAULT_AI_PERSONA, DEFAULT_AI_STYLE,
  aiLog, getAiPromptSettings, invalidateAiPromptCache,
} from '@/lib/ai/core'

export const dynamic = 'force-dynamic'

/**
 * GET /api/ai/prompt — настройки системного промпта ИИ-помощника:
 * действующие «персона» и «стиль» (пусто = стандарт из кода), стандартные
 * значения, лимит длины и право редактирования. Читают все, у кого есть
 * ИИ-помощник (section:ai) или вкладка «Облачная LLM» (section:llm) —
 * раздел «Облачная LLM» рисует редактор по этому ответу.
 *
 * PUT /api/ai/prompt — изменить «персону» и/или «стиль». Только АДМИНИСТРАТОР
 * с вкладкой «Облачная LLM». Тело: { persona?: string, style?: string }.
 * Пустая строка/пробелы = сброс к стандартному значению из кода. Промпт
 * применяется к следующим вопросам сразу; смена фиксируется в журнале
 * нейросети и платформенном журнале.
 */

function promptPayload(persona: string | null, style: string | null, editable: boolean) {
  return {
    persona: persona ?? '',
    style: style ?? '',
    defaults: { persona: DEFAULT_AI_PERSONA, style: DEFAULT_AI_STYLE },
    maxLength: AI_PROMPT_MAX_LEN,
    editable,
  }
}

export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  // настройки промпта видит и раздел «ИИ-помощник» (section:ai), и вкладка
  // «Облачная LLM» (section:llm) — достаточно одного из них
  if (!(await allowedFor(auth, 'section:ai')) && !(await allowedFor(auth, 'section:llm'))) {
    return NextResponse.json({ error: permDenied('section:ai') }, { status: 403 })
  }
  const editable = auth.role === 'admin' && (await allowedFor(auth, 'section:llm'))
  const settings = await getAiPromptSettings()
  return NextResponse.json(promptPayload(settings.persona ?? null, settings.style ?? null, editable))
}

export async function PUT(req: Request) {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:llm'))) {
    return NextResponse.json({ error: permDenied('section:llm') }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { persona?: unknown; style?: unknown } | null
  const clean = (v: unknown): string | null => {
    if (typeof v !== 'string') return null
    if (v.length > AI_PROMPT_MAX_LEN) throw new RangeError(`Лимит ${AI_PROMPT_MAX_LEN} символов`)
    return v.trim() === '' ? null : v.trim()
  }
  let persona: string | null
  let style: string | null
  try {
    persona = clean(body?.persona)
    style = clean(body?.style)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Неверная длина' }, { status: 400 })
  }
  if (body?.persona === undefined && body?.style === undefined) {
    return NextResponse.json({ error: 'Нет полей для сохранения' }, { status: 400 })
  }

  // сохраняем только переданные поля: пустое значение — сброс к стандарту (строка удаляется)
  const before = await getAiPromptSettings()
  const after: { persona: string | null; style: string | null } = {
    persona: body?.persona !== undefined ? persona : (before.persona ?? null),
    style: body?.style !== undefined ? style : (before.style ?? null),
  }
  try {
    for (const [key, value] of [
      ['prompt.persona', body?.persona !== undefined ? persona : undefined],
      ['prompt.style', body?.style !== undefined ? style : undefined],
    ] as const) {
      if (value === undefined) continue
      if (value === null) {
        await db.aiSetting.deleteMany({ where: { key } })
      } else {
        await db.aiSetting.upsert({
          where: { key },
          update: { value, updatedBy: auth.login },
          create: { key, value, updatedBy: auth.login },
        })
      }
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Не удалось сохранить промпт' }, { status: 500 })
  }
  invalidateAiPromptCache()

  const resetBoth = after.persona === null && after.style === null
  await aiLog('info', 'prompt_update', `Администратор ${auth.login} изменил системный промпт (${resetBoth ? 'сброс к стандартному' : 'новые персона/стиль'})`)
  await plog({
    type: 'AI_PROMPT_CHANGED', source: 'api/ai/prompt',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: resetBoth
      ? 'Системный промпт ИИ возвращён к стандартному'
      : 'Системный промпт ИИ изменён администратором',
    objectType: 'ai_prompt', objectId: 'prompt',
    meta: { personaLen: after.persona?.length ?? 0, styleLen: after.style?.length ?? 0 },
  })

  return NextResponse.json({
    message: resetBoth
      ? 'Промпт возвращён к стандартному — действует для следующих вопросов'
      : 'Промпт сохранён — действует для следующих вопросов',
    ...promptPayload(after.persona, after.style, true),
  })
}
