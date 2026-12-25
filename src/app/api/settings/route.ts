import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { toSettingsDTO } from '@/lib/settings'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)
const num = (v: unknown): number | null => {
  const n = Number(v)
  return v == null || v === '' || !Number.isFinite(n) ? null : n
}

/** GET /api/settings — пороги уверенности и правила проверки (вкладка «PaddleOCR») */
export async function GET() {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:neural'))) {
    return NextResponse.json({ error: permDenied('section:neural') }, { status: 403 })
  }
  return NextResponse.json(toSettingsDTO(await db.setting.findUnique({ where: { id: 'main' } })))
}

/** PUT /api/settings — обновить пороги и правила (вкладка «PaddleOCR») */
export async function PUT(req: NextRequest) {
  const auth = await requireUser('admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:neural'))) {
    return NextResponse.json({ error: permDenied('section:neural') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })
  const current = toSettingsDTO(await db.setting.findUnique({ where: { id: 'main' } }))

  const cr = num(body.confReupload)
  const cj = num(body.confReject)
  const ca = num(body.confAuto)
  const mq = num(body.minQuality)
  const confReupload = cr != null ? clamp(cr, 0.3, 0.9) : current.confReupload
  // порог отказа — отдельная настройка: не ниже порога перезагрузки, не выше 0.999
  const confReject = cj != null ? clamp(cj, confReupload, 0.999) : Math.max(current.confReject, confReupload)
  const confAuto = ca != null ? clamp(ca, confReupload + 0.01, 0.999) : current.confAuto
  const minQuality = mq != null ? clamp(Math.round(mq), 10, 95) : current.minQuality
  const rules: Record<string, string> = { ...current.rules }
  if (body.rules && typeof body.rules === 'object' && !Array.isArray(body.rules)) {
    for (const [k, v] of Object.entries(body.rules as Record<string, unknown>).slice(0, 50)) {
      if (typeof v === 'string') rules[k.slice(0, 64)] = v.slice(0, 500)
    }
  }

  const data = { confReupload, confReject, confAuto, minQuality, rules: JSON.stringify(rules) }
  const saved = await db.setting.upsert({ where: { id: 'main' }, update: data, create: { id: 'main', ...data } })

  // журнал: какие ключи изменились и значения основных порогов до/после
  const changedRules = Object.keys(rules).filter((k) => rules[k] !== current.rules[k])
  const keys = [
    ...(confReupload !== current.confReupload ? ['confReupload'] : []),
    ...(confReject !== current.confReject ? ['confReject'] : []),
    ...(confAuto !== current.confAuto ? ['confAuto'] : []),
    ...(minQuality !== current.minQuality ? ['minQuality'] : []),
    ...changedRules.map((k) => `rules.${k}`),
  ]
  const parts = [
    confReupload !== current.confReupload ? `порог перезагрузки ${current.confReupload} → ${confReupload}` : null,
    confReject !== current.confReject ? `порог отказа ${current.confReject} → ${confReject}` : null,
    confAuto !== current.confAuto ? `порог автоприёмки ${current.confAuto} → ${confAuto}` : null,
    minQuality !== current.minQuality ? `минимальное качество скана ${current.minQuality} → ${minQuality}` : null,
    changedRules.length > 0 ? `правила проверки (${changedRules.length})` : null,
  ].filter(Boolean)
  await plog({
    type: 'SETTINGS_CHANGED', source: 'api/settings',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: keys.length > 0
      ? `Настройки платформы изменены: ${parts.join(', ')}`
      : 'Настройки платформы сохранены без изменений',
    meta: {
      keys,
      before: { confReupload: current.confReupload, confReject: current.confReject, confAuto: current.confAuto, minQuality: current.minQuality },
      after: { confReupload, confReject, confAuto, minQuality },
    },
  })

  return NextResponse.json(toSettingsDTO(saved))
}
