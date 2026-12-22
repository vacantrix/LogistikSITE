import { NextRequest, NextResponse } from 'next/server'
import { isStaff, requireUser } from '@/lib/auth'
import { analyzeIntakeDoc, buildIntakeDraft, mismatchVerdict, type VerifyVerdict } from '@/lib/verify'
import type { DocType } from '@/lib/verify'
import type { IntakeDocVerdict, IntakeResult } from '@/lib/types'
import { imageDataUriError, loadVerifySettings } from '@/lib/settings'
import { startOcrJob } from '@/lib/ocr-jobs'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

const DOC_TYPES: DocType[] = ['PASSPORT_PHOTO', 'PASSPORT_REG', 'STS', 'REQUEST_DOC', 'POA']
/** страницы паспорта: перепутанные слотами меняются местами */
const PASSPORT_PAGES: DocType[] = ['PASSPORT_PHOTO', 'PASSPORT_REG']
/** названия документов для журнала платформы */
const DOC_LABELS: Record<DocType, string> = {
  PASSPORT_PHOTO: 'паспорт (страница с фото)',
  PASSPORT_REG: 'регистрация',
  STS: 'СТС',
  REQUEST_DOC: 'документ заявки',
  POA: 'доверенность',
  ATTACHMENT: 'вложение',
}

/**
 * POST /api/drivers/intake — добавление водителя с распознаванием документов.
 * Принимает загруженные документы (паспорт, опционально регистрацию и СТС),
 * распознаёт их и возвращает черновик карточки водителя:
 * поля, уверенность по каждому полю, перекрёстные сверки и вердикты по документам.
 * Страницы паспорта, загруженные не в свои слоты, меняются местами (movedFrom в вердикте).
 *
 * Долгая операция (5–40 с на документ): валидируем запрос сразу, а распознавание
 * уходит в фоновую задачу — маршрут мгновенно отвечает { jobId } (202), клиент
 * опрашивает GET /api/ocr-jobs. Иначе шлюз обрывает длинный ответ и браузер
 * показывает «Ошибка запроса (502)», хотя нейросеть успешно дорабатывает.
 */
export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const body = await req.json().catch(() => null)
  const docs = (body?.docs ?? {}) as Partial<Record<DocType, { fileName?: string; dataUri?: string }>>
  const provided = (Object.keys(docs) as DocType[]).filter((t) => DOC_TYPES.includes(t) && docs[t]?.dataUri)

  if (!provided.includes('PASSPORT_PHOTO')) {
    return NextResponse.json({ error: 'Для распознавания нужен паспорт (страница с фото)' }, { status: 400 })
  }
  for (const t of provided) {
    const err = imageDataUriError(docs[t]!.dataUri)
    if (err) return NextResponse.json({ error: err }, { status: 400 })
  }

  const started = startOcrJob<IntakeResult>(async () => {
    const settings = await loadVerifySettings()
    const pairs = await Promise.all(
      provided.map(async (t) => {
        const doc = docs[t]!
        const retype = PASSPORT_PAGES.includes(t) ? PASSPORT_PAGES : undefined
        const verdict = await analyzeIntakeDoc(String(doc.fileName ?? '').slice(0, 200), t, doc.dataUri!, settings, retype)
        return [t, verdict] as const
      }),
    )

    // файл не в своём слоте переезжает в слот того, что на нём распознано; если тот слот
    // уже занят своим документом — остаётся отказ «несоответствие вида»
    const placed = new Map<DocType, { from: DocType; v: VerifyVerdict }>()
    for (const [t, v] of pairs) if (!v.movedFrom) placed.set(t, { from: t, v })
    for (const [t, v] of pairs) {
      if (!v.movedFrom) continue
      const target = v.detectedType as DocType
      if (!placed.has(target)) placed.set(target, { from: t, v })
      else placed.set(t, { from: t, v: mismatchVerdict(t, target, v.engine, v.quality) })
    }
    const map = Object.fromEntries([...placed].map(([t, x]) => [t, x.v])) as Partial<Record<DocType, VerifyVerdict>>

    const draft = buildIntakeDraft(map)
    // страницы от разных паспортов: регистрацию не принимаем, пока не заменят фото
    const reg = placed.get('PASSPORT_REG')
    if (reg && draft.crossChecks.some((c) => !c.ok)) {
      const msg = 'Серия и номер не совпадают со страницей с фото — загрузите регистрацию из того же паспорта'
      reg.v = { ...reg.v, status: 'REJECTED', issues: [msg, ...reg.v.issues], message: msg }
    }
    const documents: IntakeDocVerdict[] = [...placed].map(([type, { from, v }]) => ({
      type,
      movedFrom: from !== type ? from : null,
      status: v.status,
      quality: v.quality,
      engine: v.engine,
      fields: v.fields,
      confidence: v.confidences,
      issues: v.issues,
      message: v.message,
      detectedType: v.detectedType ?? null,
    }))

    return {
      driver: draft.driver,
      truck: draft.truck,
      crossChecks: draft.crossChecks,
      documents,
    }
  }, { login: auth.login, staff: isStaff(auth.role) })

  if (!started) return NextResponse.json({ error: 'Очередь распознавания переполнена — подождите немного и повторите' }, { status: 429 })
  await plog({
    type: 'INTAKE_SAVED', source: 'api/drivers/intake',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Отправлены документы водителя на распознавание: ${provided.map((t) => DOC_LABELS[t]).join(', ')}`,
    objectType: 'driver',
    meta: { jobId: started.id, docs: provided },
  })
  return NextResponse.json({ jobId: started.id }, { status: 202 })
}
