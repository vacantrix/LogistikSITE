import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { isStaff, requireUserViaRequest } from '@/lib/auth'
import { buildZip, dataUriToBuffer, extOf, safeName, ZipPathUniquifier, type ZipEntry } from '@/lib/zip'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

/**
 * GET /api/directory/driver-docs?id=… / ?ids=a,b,c — ZIP-папка со всеми
 * документами водителя из «Справочников» → «Водители»: сканы «Фото документов»
 * + карточка водителя + итог нейропроверки паспорта (что распознала нейросеть
 * и что сверено со справочником) в одном txt.
 *
 * ?id= — один водитель; ?ids= — отмеченные водители одним архивом (папка на
 * каждого): отфильтровав справочник по принадлежности («Собственный парк» /
 * «Наёмные» / перевозчик), можно скачать документы только своего вида парка.
 *
 * Доступ: логист/админ — весь справочник; перевозчик — только записи своей
 * компании (чужие id молча пропускаются, как в окне документов записи).
 * Скачивание — прямой ссылкой (?t=…, как /api/files): браузер не умеет
 * заголовок Authorization в <a href>.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUserViaRequest(req)
  if (auth instanceof NextResponse) return auth

  const sp = req.nextUrl.searchParams
  const rawIds = [...new Set(
    (sp.get('ids') ?? sp.get('id') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )].slice(0, 30)
  if (rawIds.length === 0) {
    return NextResponse.json({ error: 'Не выбран водитель (параметр id или ids)' }, { status: 400 })
  }

  const drivers = await db.driver.findMany({
    where: { id: { in: rawIds } },
    include: { carrier: { select: { name: true, ownFleet: true } } },
    orderBy: { fullName: 'asc' },
  })
  // изоляция: перевозчику — только своя компания (чужие записи не попадают в архив)
  const visible = isStaff(auth.role) ? drivers : drivers.filter((d) => d.carrierId === auth.carrierId)
  if (visible.length === 0) {
    return NextResponse.json({ error: 'Водители не найдены или недоступны вашей учётке' }, { status: 404 })
  }

  const uniq = new ZipPathUniquifier()
  const entries: ZipEntry[] = []
  const single = visible.length === 1
  const root = single
    ? safeName(`Документы водителя — ${visible[0].fullName}`, 'Документы водителя')
    : `Документы водителей (${visible.length})`

  for (const d of visible) {
    const carrierName = d.carrier?.ownFleet ? 'Собственный парк АЭМЗ' : d.carrier?.name ?? '—'
    // одиночная выгрузка — файлы сразу в корне; несколько водителей — папка на каждого
    const folder = single
      ? root
      : safeName(`${d.fullName} — ${carrierName}`, 'Водитель')

    // сканы «Фото документов» записи: паспорт, ВУ и другие слоты
    const photos = await db.directoryPhoto.findMany({
      where: { kind: 'driver', refId: d.id },
      orderBy: { createdAt: 'asc' },
    })
    for (const p of photos) {
      const bytes = dataUriToBuffer(p.dataUri)
      if (!bytes || bytes.length === 0) continue
      const mark = p.status === 'NEEDS_REVIEW' ? ' — требует проверки' : ''
      entries.push({
        path: uniq.unique(`${folder}/${safeName(p.label, 'Скан')}${mark}${extOf(p.fileName) || '.jpg'}`),
        data: bytes,
      })
    }

    // последняя нейропроверка паспорта: что распознала и сверила нейросеть
    const check = await db.driverVerification.findFirst({
      where: { driverId: d.id },
      orderBy: { checkedAt: 'desc' },
    })
    const lines: string[] = [
      'ДОКУМЕНТЫ ВОДИТЕЛЯ (сформировано платформой LogistikSITE автоматически)',
      `Дата формирования: ${new Date().toLocaleString('ru-RU')}`,
      '',
      'ВОДИТЕЛЬ',
      `ФИО: ${d.fullName}`,
      `Телефон: ${d.phone || '—'}`,
      `Дата рождения: ${d.birthDate || '—'}`,
      `Место рождения: ${d.birthPlace || '—'}`,
      `Паспорт: ${d.passport || '—'}${d.passportIssuedDate && d.passportIssuedDate !== '—' ? ` · выдан ${d.passportIssuedDate}` : ''}`,
      `Кем выдан: ${d.passportIssuedBy || '—'}`,
      `Гражданство: ${d.citizenship || '—'}`,
      `Адрес регистрации: ${d.address || '—'}`,
      `Должность: ${d.position || '—'}`,
      d.licenseUntil ? `ВУ действительно до: ${d.licenseUntil}` : '',
      '',
      'ПРИНАДЛЕЖНОСТЬ',
      `Перевозчик: ${carrierName}`,
      `Вид: ${d.ownershipType === 'OWNED' ? 'собственный штат' : d.ownershipType === 'HIRED' ? 'наёмный (привлечённый транспорт)' : d.ownershipType === 'LEASE' ? 'аренда/лизинг' : d.ownershipType}`,
      `Собственник: ${d.ownerName || '—'}`,
      d.leaseContract && d.leaseContract !== '—' ? `Договор: ${d.leaseContract}` : '',
      `Добавлен в справочник: ${d.createdAt.toLocaleString('ru-RU')}`,
      '',
      'НЕЙРОПРОВЕРКА ПАСПОРТА',
    ]
    if (!check) {
      lines.push('Статус: не проверялся — паспорт ещё не сверялся нейросетью')
    } else {
      const status =
        d.verifyStatus === 'PASSED' ? 'ПРОВЕРЕН — паспорт сверен нейросетью, расхождений нет'
        : d.verifyStatus === 'FAILED' ? 'НЕ ПРОШЁЛ — есть расхождения или документ не принят'
        : 'не проверен'
      lines.push(
        `Статус: ${status}`,
        `Дата проверки: ${check.checkedAt.toLocaleString('ru-RU')}`,
        `Проверил: ${check.checkedBy}${check.source === 'request' ? ' (сверка заявки)' : ''}`,
        check.engine ? `Распознавание: ${check.engine}` : '',
        check.quality != null ? `Качество фото: ${check.quality} из 100` : '',
        check.message ? `Итог: ${check.message}` : '',
      )
      try {
        const rows = check.rows ? (JSON.parse(check.rows) as { label: string; expected: string | null; actual: string; match: boolean | null }[]) : []
        if (rows.length > 0) {
          lines.push('', 'Сверка со справочником (что распознала нейросеть):')
          for (const r of rows) {
            const mark = r.match === true ? 'совпало' : r.match === false ? 'РАСХОЖДЕНИЕ' : 'не сверялось'
            lines.push(`  ${r.label}: справочник «${r.expected ?? '—'}» · распознано «${r.actual || '—'}» — ${mark}`)
          }
        }
      } catch { /* строк сверки нет — не критично */ }
      try {
        const issues = check.issues ? (JSON.parse(check.issues) as string[]) : []
        if (issues.length > 0) lines.push('', `Замечания: ${issues.join('; ')}`)
      } catch { /* нет замечаний — не критично */ }
    }
    lines.push(
      '',
      photos.length > 0
        ? `В папке сканов: ${photos.length}.`
        : 'Сканов документов к записи не приложено — приложите через «Фото документов».',
    )
    const info = Buffer.from(`\uFEFF${lines.filter((l) => l !== undefined).join('\r\n')}`, 'utf8')
    entries.push({ path: uniq.unique(`${folder}/Сведения и нейропроверка.txt`), data: info })
  }

  const zip = buildZip(entries)
  const downloadName = single
    ? `Документы_водителя_${visible[0].fullName}.zip`
    : `Документы_водителей_${visible.length}_шт.zip`
  await plog({
    type: 'DIRECTORY_DRIVER_DOCS_DOWNLOADED', source: 'api/directory/driver-docs',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    message: single
      ? `Скачана папка документов водителя ${visible[0].fullName} (${visible[0].carrier?.ownFleet ? 'собственный парк' : visible[0].carrier?.name ?? '—'})`
      : `Скачана папка документов по ${visible.length} водителям одним архивом`,
  })
  return new NextResponse(new Uint8Array(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="driver_docs.zip"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      'Cache-Control': 'no-store',
    },
  })
}
