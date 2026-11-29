import { NextRequest, NextResponse } from 'next/server'
import { isStaff, requireUser } from '@/lib/auth'
import { driverVerifyList, verifyDriversBatch } from '@/lib/driver-verify'
import { imageDataUriError } from '@/lib/settings'
import { startOcrJob } from '@/lib/ocr-jobs'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

/**
 * Нейропроверка паспортов водителей (единый справочник, оба контура).
 *
 * GET — список всех водителей с состоянием проверки и последней сверкой:
 * экран «Проверка документов» → «Водители». Видят сотрудники внутреннего
 * контура (логисты и администрация): перевозчик проверяет своих водителей
 * подачей документов на заявки, пакетную сверку делает логист.
 *
 * POST — пакетная проверка отмеченных водителей: { items: [{ driverId,
 * fileName, dataUri }] }. Распознавание долгое (5–90 с на паспорт) —
 * маршрут мгновенно отвечает { jobId } (202), клиент опрашивает GET
 * /api/ocr-jobs (шлюз не обрывает короткие запросы), нейросеть считает
 * в фоне и по завершении отдаёт итог по каждому водителю.
 */
export async function GET() {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!isStaff(auth.role)) return NextResponse.json({ error: 'Нейропроверку водителей выполняет логист' }, { status: 403 })

  const drivers = await driverVerifyList()
  return NextResponse.json({ drivers })
}

export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!isStaff(auth.role)) return NextResponse.json({ error: 'Нейропроверку водителей выполняет логист' }, { status: 403 })

  const body = await req.json().catch(() => null)
  const raw = Array.isArray(body?.items) ? body.items : []
  const items: { driverId: string; fileName: string; dataUri: string }[] = []
  for (const it of raw.slice(0, 20)) {
    const driverId = typeof it?.driverId === 'string' ? it.driverId : ''
    const dataUri = typeof it?.dataUri === 'string' ? it.dataUri : ''
    const fileName = typeof it?.fileName === 'string' ? it.fileName.slice(0, 200) : ''
    if (!driverId) return NextResponse.json({ error: 'Не выбран водитель для проверки' }, { status: 400 })
    const err = imageDataUriError(dataUri, { pdf: true })
    if (err) return NextResponse.json({ error: `Фото паспорта: ${err}` }, { status: 400 })
    items.push({ driverId, fileName: fileName || 'passport.jpg', dataUri })
  }
  if (items.length === 0) {
    return NextResponse.json({ error: 'Отметьте водителей галочками и приложите фото паспорта' }, { status: 400 })
  }

  const started = startOcrJob(() => verifyDriversBatch(items, { login: auth.login, name: auth.name, role: auth.role }), {
    login: auth.login,
    staff: isStaff(auth.role),
  })
  if (!started) {
    return NextResponse.json({ error: 'Очередь распознавания переполнена — подождите немного и повторите' }, { status: 429 })
  }
  await plog({
    type: 'DRIVER_VERIFY_STARTED', source: 'api/drivers/verify',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: `Запущена нейропроверка паспортов: ${items.length} вод. — ${auth.name}`,
    meta: { jobId: started.id, count: items.length },
  })
  return NextResponse.json({ jobId: started.id }, { status: 202 })
}
