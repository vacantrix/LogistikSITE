import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { allowedFor, permDenied } from '@/lib/permissions'
import { requireUserViaRequest } from '@/lib/auth'
import { ARCHIVE_FIELD_LABELS, ARCHIVE_SKIP_FIELDS } from '@/lib/archive-labels'
import { buildZip, dataUriToBuffer, extOf, safeName, ZipPathUniquifier, type ZipEntry } from '@/lib/zip'

export const dynamic = 'force-dynamic'

/** Человекочитаемый вид записи архива — для имени папки и «Сведений» */
const KIND_LABEL: Record<string, string> = {
  request: 'Заявка',
  driver: 'Водитель',
  truck: 'Тягач',
  trailer: 'Прицеп',
  carrier: 'Перевозчик',
  cargo: 'Груз',
  document: 'Документ',
  photo: 'Фото',
  file: 'Файл',
}

/** Папка для фото записи (водитель/тягач/прицеп — свои папки, как в пакете пропуска) */
const PHOTO_FOLDER: Record<string, string> = {
  driver: 'Водитель',
  truck: 'Тягач',
  trailer: 'Прицеп',
}

/**
 * GET /api/archive/[id]/package — запись архива одной папкой (ZIP): все фото
 * и документы снимка + карточка-сведения. Скачивание прямой ссылкой (?t=…):
 * повторные выгрузки из архива — одним кликом, без поштучных скачиваний.
 *
 * Доступ — как к содержимому записи (GET /api/archive/[id]): управление архивом
 * видит все записи, остальные — только по персонально выданному доступу.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUserViaRequest(req)
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:archive'))) {
    return NextResponse.json({ error: permDenied('section:archive') }, { status: 403 })
  }
  const manage = await allowedFor(auth, 'archive:manage')

  const { id } = await params
  const entry = await db.archiveEntry.findUnique({
    where: { id },
    include: { access: { select: { userId: true, expiresAt: true } } },
  })
  if (!entry) return NextResponse.json({ error: 'Запись архива не найдена' }, { status: 404 })

  const now = new Date()
  const mine = entry.access.find((a) => a.userId === auth.id && (!a.expiresAt || a.expiresAt > now))
  if (!manage && !mine) {
    return NextResponse.json({ error: 'Нет доступа к этой записи архива — его выдаёт администрация платформы' }, { status: 403 })
  }

  let snapshot: {
    record?: Record<string, unknown>
    carrierName?: string | null
    crew?: { winnerName: string | null; driverName: string | null; truckLabel: string | null; trailerLabel: string | null }
    photos?: { label?: string; fileName: string; dataUri: string }[]
    documents?: { label?: string; fileName: string; dataUri: string }[]
    requestNumber?: string
  } | null = null
  try {
    snapshot = JSON.parse(entry.snapshot)
  } catch {
    snapshot = null
  }
  if (!snapshot) return NextResponse.json({ error: 'Снимок записи повреждён' }, { status: 409 })

  const kindLabel = KIND_LABEL[entry.entityType] ?? entry.entityType
  const root = safeName(`${kindLabel} — ${entry.title}`, 'Запись архива')
  const uniq = new ZipPathUniquifier()
  const entries: ZipEntry[] = []

  const pushFile = (folder: string, label: string | undefined, fileName: string, dataUri: string): void => {
    const bytes = dataUriToBuffer(dataUri)
    if (!bytes || bytes.length === 0) return
    const name = `${safeName(label ?? '', 'Скан')}${extOf(fileName) || '.jpg'}`
    entries.push({ path: uniq.unique(`${root}/${folder}/${name}`), data: bytes })
  }

  const photoFolder = PHOTO_FOLDER[entry.entityType] ?? 'Фото документов'
  for (const p of snapshot.photos ?? []) pushFile(photoFolder, p.label, p.fileName, p.dataUri)
  for (const d of snapshot.documents ?? []) pushFile('Документы заявки', d.label, d.fileName, d.dataUri)

  // ——— карточка-сведения теми же полями и подписями, что показывает интерфейс ———
  const record = snapshot.record ?? {}
  const fields = Object.entries(record).filter(
    ([k, v]) => !ARCHIVE_SKIP_FIELDS.has(k) && v != null && v !== '' && v !== '—' && typeof v !== 'object',
  )
  const lines: string[] = [
    `ЗАПИСЬ АРХИВА · ${kindLabel.toUpperCase()}`,
    `Наименование: ${entry.title}`,
    entry.subtitle ? `Дополнительно: ${entry.subtitle}` : '',
    snapshot.carrierName ? `Перевозчик: ${snapshot.carrierName}` : '',
    `Удалена: ${entry.deletedAt.toLocaleString('ru-RU')} · ${entry.deletedByName} (${entry.deletedByRole})`,
    entry.reason ? `Причина удаления: ${entry.reason}` : '',
    `Сформировано платформой LogistikSITE: ${new Date().toLocaleString('ru-RU')}`,
    '',
    'КАРТОЧКА ЗАПИСИ',
  ]
  for (const [k, v] of fields) lines.push(`${ARCHIVE_FIELD_LABELS[k] ?? k}: ${String(v)}`)
  const crew = snapshot.crew
  if (crew) {
    lines.push('', 'ЭКИПАЖ ЗАЯВКИ')
    if (crew.winnerName) lines.push(`Победитель: ${crew.winnerName}`)
    if (crew.driverName) lines.push(`Водитель: ${crew.driverName}`)
    if (crew.truckLabel) lines.push(`Тягач: ${crew.truckLabel}`)
    if (crew.trailerLabel) lines.push(`Прицеп: ${crew.trailerLabel}`)
  }
  if (entries.length > 0) lines.push('', `В архиве файлов: ${entries.length}.`)

  const info = Buffer.from(`\uFEFF${lines.filter((l) => l !== undefined).join('\r\n')}`, 'utf8')
  entries.unshift({ path: uniq.unique(`${root}/Сведения.txt`), data: info })

  const zip = buildZip(entries)
  const downloadName = `${root}.zip`
  return new NextResponse(new Uint8Array(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="archive_${entry.id.slice(0, 8)}.zip"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      'Cache-Control': 'no-store',
    },
  })
}
