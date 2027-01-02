import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { isStaff, requireUserViaRequest } from '@/lib/auth'
import { DOC_TYPE_LABEL } from '@/lib/verify'
import { buildZip, dataUriToBuffer, extOf, safeName, ZipPathUniquifier, type ZipEntry } from '@/lib/zip'

export const dynamic = 'force-dynamic'

/**
 * GET /api/requests/[id]/pass-package — ZIP-папка для пропуска: водитель, тягач
 * и прицеп одним архивом, плюс краткие сведения. Пропуск готовится вручную —
 * раньше под него собирали папку из отдельных скачиваний; теперь один клик.
 *
 * Состав архива:
 *   Сведения для пропуска.txt — данные карточек (кто везёт, номера, сроки);
 *   Водитель/… — паспорт (страница с фото, регистрация);
 *   Тягач/…, Прицеп/… — СТС (лицевая и оборот) из справочника;
 *   Документы заявки/… — файлы, приложенные перевозчиком к заявке.
 *
 * Доступ: логист/админ (готовит пропуск). Скачивание — прямой ссылкой
 * (?t=…, как /api/files) — браузер не умеет заголовок Authorization в <a href>.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUserViaRequest(req)
  if (auth instanceof NextResponse) return auth
  if (!isStaff(auth.role)) return NextResponse.json({ error: 'Нет доступа' }, { status: 403 })

  const { id } = await params
  const request = await db.request.findUnique({
    where: { id },
    include: {
      winner: { select: { id: true, name: true, inn: true } },
      documents: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!request) return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 })

  const [driver, truck, trailer] = await Promise.all([
    request.driverId ? db.driver.findUnique({ where: { id: request.driverId } }) : null,
    request.truckId ? db.truck.findUnique({ where: { id: request.truckId } }) : null,
    request.trailerId ? db.trailer.findUnique({ where: { id: request.trailerId } }) : null,
  ])
  if (!driver && !truck && !trailer) {
    return NextResponse.json({ error: 'К заявке ещё не назначен экипаж (водитель, тягач, прицеп)' }, { status: 409 })
  }

  // фото справочника: паспорт водителя и СТС техники
  const [driverPhotos, truckPhotos, trailerPhotos] = await Promise.all([
    driver ? db.directoryPhoto.findMany({ where: { kind: 'driver', refId: driver.id }, orderBy: { createdAt: 'asc' } }) : [],
    truck ? db.directoryPhoto.findMany({ where: { kind: 'truck', refId: truck.id }, orderBy: { createdAt: 'asc' } }) : [],
    trailer ? db.directoryPhoto.findMany({ where: { kind: 'trailer', refId: trailer.id }, orderBy: { createdAt: 'asc' } }) : [],
  ])

  // ——— сборка архива ———
  const root = safeName(`Пропуск ${request.number}${driver ? ` — ${driver.fullName}` : ''}`, 'Пропуск')
  const uniq = new ZipPathUniquifier()
  const entries: ZipEntry[] = []

  const pushPhoto = (folder: string, label: string, fileName: string, dataUri: string): void => {
    const bytes = dataUriToBuffer(dataUri)
    if (!bytes || bytes.length === 0) return
    const name = `${safeName(label, 'Скан')}${extOf(fileName) || '.jpg'}`
    entries.push({ path: uniq.unique(`${root}/${folder}/${name}`), data: bytes })
  }

  for (const p of driverPhotos) pushPhoto('Водитель', p.label, p.fileName, p.dataUri)
  for (const p of truckPhotos) pushPhoto('Тягач', p.label, p.fileName, p.dataUri)
  for (const p of trailerPhotos) pushPhoto('Прицеп', p.label, p.fileName, p.dataUri)
  for (const doc of request.documents) {
    const bytes = dataUriToBuffer(doc.dataUri)
    if (!bytes || bytes.length === 0) continue
    const label = DOC_TYPE_LABEL[doc.type as keyof typeof DOC_TYPE_LABEL] ?? doc.type
    entries.push({
      path: uniq.unique(`${root}/Документы заявки/${safeName(label, 'Документ')} — ${safeName(doc.fileName, 'файл')}`),
      data: bytes,
    })
  }

  // ——— краткие сведения: поля, нужные для пропуска, без захода в платформу ———
  const lines: string[] = [
    'ПАКЕТ ДЛЯ ПРОПУСКА (сформирован платформой LogistikSITE автоматически)',
    `Дата формирования: ${new Date().toLocaleString('ru-RU')}`,
    '',
    `Заявка №${request.number} · ${request.loadDate}${request.loadWindow ? ` (${request.loadWindow})` : ''}`,
    `Маршрут: ${request.fromPoint} → ${request.toPoint}`,
    `Груз: ${request.cargo}${request.tonnage ? ` · ${request.tonnage} т` : ''}`,
    request.winner ? `Перевозчик: ${request.winner.name}${request.winner.inn ? ` (ИНН ${request.winner.inn})` : ''}` : 'Перевозчик: —',
    '',
  ]
  if (driver) {
    lines.push(
      'ВОДИТЕЛЬ',
      `ФИО: ${driver.fullName}`,
      `Дата рождения: ${driver.birthDate || '—'}`,
      `Паспорт: ${driver.passport || '—'}${driver.passportIssuedDate ? ` · выдан ${driver.passportIssuedDate}` : ''}`,
      driver.passportIssuedBy && driver.passportIssuedBy !== '—' ? `Кем выдан: ${driver.passportIssuedBy}` : '',
      `Телефон: ${driver.phone || '—'}`,
      `Адрес регистрации: ${driver.address || '—'}`,
      driver.licenseUntil ? `ВУ действительно до: ${driver.licenseUntil}` : '',
      '',
    )
  } else {
    lines.push('ВОДИТЕЛЬ: к заявке не назначен', '')
  }
  if (truck) {
    lines.push(
      'ТЯГАЧ',
      `${truck.brand} · госномер ${truck.plate}`,
      truck.vin ? `VIN: ${truck.vin}` : '',
      truck.sts ? `СТС: ${truck.sts}` : '',
      `Цвет: ${truck.color}`,
      `Собственник: ${truck.owner}`,
      `Техосмотр до: ${truck.techTill}`,
      '',
    )
  } else {
    lines.push('ТЯГАЧ: к заявке не назначен', '')
  }
  if (trailer) {
    lines.push(
      'ПРИЦЕП',
      `${trailer.type} · госномер ${trailer.plate}`,
      trailer.sts ? `СТС: ${trailer.sts}` : '',
      `Цвет: ${trailer.color}`,
      `Собственник: ${trailer.owner}`,
      `Техосмотр до: ${trailer.techTill}`,
      '',
    )
  } else {
    lines.push('ПРИЦЕП: к заявке не назначен', '')
  }
  lines.push(entries.length > 0 ? `В архиве сканов: ${entries.length}.` : 'Сканов документов к экипажу не приложено.')
  const info = Buffer.from(`\uFEFF${lines.filter((l) => l !== undefined).join('\r\n')}`, 'utf8')
  entries.unshift({ path: uniq.unique(`${root}/Сведения для пропуска.txt`), data: info })

  const zip = buildZip(entries)
  const downloadName = `Пропуск_${request.number}${driver ? `_${driver.fullName}` : ''}.zip`
  return new NextResponse(new Uint8Array(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="pass_${request.number}.zip"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      'Cache-Control': 'no-store',
    },
  })
}
