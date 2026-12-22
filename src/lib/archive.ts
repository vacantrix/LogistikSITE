/**
 * Архив платформы — снимки всего, что покидает платформу.
 *
 * Задача: любой элемент, который когда-либо существовал на платформе, остаётся
 * доступен для просмотра после удаления — заявка (со ставками, документами
 * и событиями), запись справочника (водитель — с историей нейропроверок и
 * комплектом фото), заменённые документы и фото. Содержимое снимка видно
 * только тем, кому администрация выдала доступ (ArchiveAccess); администрация
 * с правом archive:manage видит всё и управляет доступами.
 *
 * Точки съёма снимков:
 *  — удаление заявки (api/requests/[id]/action → 'delete');
 *  — удаление записи справочника (DELETE /api/directory);
 *  — замена документа заявки при повторной загрузке (api/requests/[id]/documents);
 *  — замена файла заявки (api/requests/[id]/files);
 *  — замена фото справочника (api/directory POST, lib/driver-verify — слот паспорта);
 *  — начальное наполнение (backfill): заявки, уже помеченные DELETED до появления архива.
 */
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'

// ——— типы и подписи ———

export const ARCHIVE_KINDS = ['request', 'driver', 'truck', 'trailer', 'carrier', 'cargo', 'document', 'photo', 'file'] as const
export type ArchiveKind = (typeof ARCHIVE_KINDS)[number]

export const ARCHIVE_KIND_LABEL: Record<ArchiveKind, string> = {
  request: 'Заявка',
  driver: 'Водитель',
  truck: 'Тягач',
  trailer: 'Прицеп',
  carrier: 'Перевозчик',
  cargo: 'Груз',
  document: 'Документ заявки',
  photo: 'Фото справочника',
  file: 'Файл заявки',
}

/** типы архива, связанные с проверкой документов (фильтр «Проверки документов») */
export const ARCHIVE_CHECK_KINDS: ArchiveKind[] = ['driver', 'document', 'photo', 'file']

export const DOC_TYPE_LABEL: Record<string, string> = {
  PASSPORT_PHOTO: 'Паспорт (стр. с фото)',
  PASSPORT_REG: 'Паспорт (прописка)',
  STS: 'СТС',
  REQUEST_DOC: 'Заявка',
  POA: 'Доверенность',
  ATTACHMENT: 'Вложение',
}

export const FILE_KIND_LABEL: Record<string, string> = {
  POA: 'Доверенность',
  REQUEST_DOC: 'Заявка',
  FOR_CARRIER: 'Документ от логиста',
}

export const isArchiveKind = (v: unknown): v is ArchiveKind => typeof v === 'string' && (ARCHIVE_KINDS as readonly string[]).includes(v)

/** Кто удалил/заменил — из сессии */
export interface ArchiveActor {
  login: string
  name: string
  role: string
}

/** максимум снимка: photo/dataUri комплектов редко больше; сверх — вырезаем данные */
const MAX_SNAPSHOT_BYTES = 8_000_000

// ——— запись в архив ———

interface ArchiveArgs {
  entityType: ArchiveKind
  entityId: string
  title: string
  subtitle?: string
  snapshot: unknown
  reason?: string | null
  actor: ArchiveActor
}

/** Сериализовать снимок; при превышении лимита — вырезать dataUri (оставить метаданные). */
function packSnapshot(snapshot: unknown): string {
  let json = JSON.stringify(snapshot)
  if (json.length > MAX_SNAPSHOT_BYTES) {
    const stripped = stripDataUri(snapshot)
    json = JSON.stringify(stripped)
  }
  return json
}

/** рекурсивно заменить dataUri на пометку — снимок «не влез» целиком */
function stripDataUri(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripDataUri)
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = k === 'dataUri' && typeof val === 'string'
        ? `[данные вырезаны: ${val.length} символов]`
        : stripDataUri(val)
    }
    return out
  }
  return v
}

/**
 * Записать снимок в архив. Дубликат (запись уже заархивирована) — не ошибка.
 * Журнал платформы получает событие — удалённое остаётся в истории.
 */
export async function archiveEntry(args: ArchiveArgs): Promise<void> {
  try {
    await db.archiveEntry.create({
      data: {
        entityType: args.entityType,
        entityId: args.entityId,
        title: args.title.slice(0, 300),
        subtitle: (args.subtitle ?? '').slice(0, 300),
        snapshot: packSnapshot(args.snapshot),
        reason: args.reason ? args.reason.slice(0, 500) : null,
        deletedBy: args.actor.login,
        deletedByName: args.actor.name,
        deletedByRole: args.actor.role,
      },
    })
  } catch (e) {
    // дубликат снимка (unique entityType+entityId) — тихо пропускаем
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return
    throw e
  }
  await plog({
    type: 'ARCHIVE_ENTRY',
    source: 'lib/archive',
    actor: { login: args.actor.login, name: args.actor.name, role: args.actor.role },
    message: `В архив отправлена запись «${args.title}»${args.subtitle ? ` (${args.subtitle})` : ''}`,
    objectType: args.entityType,
    objectId: args.entityId,
    meta: { entityType: args.entityType, reason: args.reason ?? null },
  })
}

// ——— снимки по типам записей ———

/** Снимок заявки: карточка + ставки + документы + файлы + события + экипаж именами. */
export async function snapshotRequest(id: string, actor: ArchiveActor, reason?: string | null): Promise<void> {
  const r = await db.request.findUnique({
    where: { id },
    include: {
      winner: { select: { name: true } },
      bids: { include: { carrier: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
      documents: true,
      files: true,
      events: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!r) return
  const [driver, truck, trailer] = await Promise.all([
    r.driverId ? db.driver.findUnique({ where: { id: r.driverId }, select: { fullName: true } }) : null,
    r.truckId ? db.truck.findUnique({ where: { id: r.truckId }, select: { brand: true, plate: true } }) : null,
    r.trailerId ? db.trailer.findUnique({ where: { id: r.trailerId }, select: { type: true, plate: true } }) : null,
  ])
  // карточка без вложенных связей (они рядом отдельными ключами — с именами вместо id)
  const { bids, documents, files, events, winner, ...record } = r
  await archiveEntry({
    entityType: 'request',
    entityId: r.id,
    title: `Заявка №${r.number}`,
    subtitle: `${r.fromPoint} → ${r.toPoint} · ${r.cargo}`,
    reason: reason ?? null,
    actor,
    snapshot: {
      record,
      crew: {
        winnerName: winner?.name ?? null,
        driverName: driver?.fullName ?? null,
        truckLabel: truck ? `${truck.brand} ${truck.plate}` : null,
        trailerLabel: trailer ? `${trailer.type} ${trailer.plate}` : null,
      },
      bids: bids.map((b) => ({
        carrierName: b.carrier.name,
        amount: b.amount,
        withdrawn: b.withdrawn,
        isWinner: b.isWinner,
        createdAt: b.createdAt,
      })),
      // документы — с человекочитаемыми подписями: ZIP-пакет записи называет
      // файлы по подписи («Паспорт (стр. с фото) — …»), не обезличенным «Скан»
      documents: documents.map((doc) => ({
        label: DOC_TYPE_LABEL[doc.type] ?? doc.type,
        fileName: doc.fileName,
        dataUri: doc.dataUri,
      })),
      files,
      events: events.map((e) => ({ type: e.type, message: e.message, createdAt: e.createdAt })),
    },
  })
}

/** строка или объект — вернуть объект (JSON-поля проверок в базе лежат строками) */
function parseJson<T>(raw: string | null): T | null {
  if (raw == null) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

/** Снимок записи справочника: водитель (с историей проверок и фото), техника, перевозчик, груз. */
export async function snapshotDirectoryKind(
  kind: 'driver' | 'truck' | 'trailer' | 'carrier' | 'cargo',
  id: string,
  actor: ArchiveActor,
  reason?: string | null,
): Promise<void> {
  if (kind === 'driver') {
    const d = await db.driver.findUnique({
      where: { id },
      include: {
        carrier: { select: { name: true, ownFleet: true } },
        verifications: { orderBy: { checkedAt: 'asc' } },
      },
    })
    if (!d) return
    const photos = await db.directoryPhoto.findMany({ where: { kind: 'driver', refId: id } })
    const { verifications, carrier, ...record } = d
    // JSON-поля проверок (rows/issues/…) — парсим: в снимке лежат объектами, не строками
    const verificationsView = verifications.map((v) => ({
      ...v,
      rows: parseJson(v.rows),
      issues: parseJson(v.issues),
      fields: parseJson(v.fields),
      confidence: parseJson(v.confidence),
    }))
    await archiveEntry({
      entityType: 'driver',
      entityId: d.id,
      title: d.fullName,
      subtitle: d.carrier?.ownFleet ? 'Собственный парк АЭМЗ' : (d.carrier?.name ?? '—'),
      reason: reason ?? null,
      actor,
      snapshot: {
        record,
        carrierName: d.carrier?.name ?? null,
        isOwn: d.carrier?.ownFleet ?? false,
        verifications: verificationsView,
        photos,
      },
    })
    return
  }
  if (kind === 'truck' || kind === 'trailer') {
    const t = kind === 'truck'
      ? await db.truck.findUnique({ where: { id }, include: { carrier: { select: { name: true, ownFleet: true } } } })
      : await db.trailer.findUnique({ where: { id }, include: { carrier: { select: { name: true, ownFleet: true } } } })
    if (!t) return
    const photos = await db.directoryPhoto.findMany({ where: { kind, refId: id } })
    const { carrier, ...record } = t
    const label = kind === 'truck' && 'brand' in t ? `${t.brand} ${t.plate}` : `${('type' in t ? t.type : '')} ${t.plate}`
    await archiveEntry({
      entityType: kind,
      entityId: t.id,
      title: label.trim(),
      subtitle: t.carrier?.ownFleet ? 'Собственный парк АЭМЗ' : (t.carrier?.name ?? '—'),
      reason: reason ?? null,
      actor,
      snapshot: { record: t, carrierName: t.carrier?.name ?? null, isOwn: t.carrier?.ownFleet ?? false, photos },
    })
    return
  }
  if (kind === 'carrier') {
    const c = await db.carrier.findUnique({
      where: { id },
      include: { _count: { select: { drivers: true, trucks: true, trailers: true, bids: true, wonRequests: true } } },
    })
    if (!c) return
    const users = await db.user.findMany({ where: { carrierId: id }, select: { login: true, name: true, role: true } })
    await archiveEntry({
      entityType: 'carrier',
      entityId: c.id,
      title: c.name,
      subtitle: `ИНН ${c.inn}${c.role === 'FORWARDER' ? ' · экспедитор' : ''}`,
      reason: reason ?? null,
      actor,
      snapshot: { record: c, counts: c._count, users },
    })
    return
  }
  // cargo
  const g = await db.cargoType.findUnique({ where: { id }, include: { _count: { select: { requests: true } } } })
  if (!g) return
  const usage = await db.request.findMany({ where: { cargoTypeId: id }, select: { number: true, status: true } })
  await archiveEntry({
    entityType: 'cargo',
    entityId: g.id,
    title: `Груз «${g.name}»`,
    subtitle: g.category,
    reason: reason ?? null,
    actor,
    snapshot: { record: g, usageCount: g._count.requests, usage },
  })
}

/**
 * Снимок заменённых документов заявки (повторная загрузка того же типа).
 * Вызывается ДО deleteMany: хранит и данные (фото/PDF), и результат сверки.
 */
export async function snapshotReplacedDocuments(requestId: string, docType: string, actor: ArchiveActor): Promise<void> {
  const request = await db.request.findUnique({ where: { id: requestId }, select: { number: true } })
  if (!request) return
  const docs = await db.document.findMany({ where: { requestId, type: docType } })
  for (const doc of docs) {
    await archiveEntry({
      entityType: 'document',
      entityId: doc.id,
      title: `${DOC_TYPE_LABEL[doc.type] ?? doc.type} · заявка №${request.number}`,
      subtitle: doc.fileName,
      reason: 'Заменён при повторной загрузке документа',
      actor,
      snapshot: { record: doc, requestNumber: request.number },
    })
  }
}

/** Снимок заменённого файла заявки (повторная загрузка того же вида). */
export async function snapshotReplacedFiles(requestId: string, fileKind: string, keepId: string, actor: ArchiveActor): Promise<void> {
  const request = await db.request.findUnique({ where: { id: requestId }, select: { number: true } })
  if (!request) return
  const files = await db.requestFile.findMany({ where: { requestId, kind: fileKind, id: { not: keepId } } })
  for (const f of files) {
    await archiveEntry({
      entityType: 'file',
      entityId: f.id,
      title: `${FILE_KIND_LABEL[f.kind] ?? f.kind} · заявка №${request.number}`,
      subtitle: f.fileName,
      reason: 'Заменён при повторной загрузке файла',
      actor,
      snapshot: { record: f, requestNumber: request.number },
    })
  }
}

/** Снимок заменённых фото справочника (комплект фото или отдельный слот — паспорт). */
export async function snapshotReplacedPhotos(
  kind: 'driver' | 'truck' | 'trailer',
  refId: string,
  actor: ArchiveActor,
  reason: string,
  label?: string,
): Promise<void> {
  const photos = await db.directoryPhoto.findMany({ where: { kind, refId, ...(label ? { label } : {}) } })
  const refTitle = kind === 'driver'
    ? (await db.driver.findUnique({ where: { id: refId }, select: { fullName: true } }))?.fullName ?? '—'
    : kind === 'truck'
      ? (await db.truck.findUnique({ where: { id: refId }, select: { brand: true, plate: true } }))?.plate ?? '—'
      : (await db.trailer.findUnique({ where: { id: refId }, select: { plate: true } }))?.plate ?? '—'
  if (photos.length === 0) return
  for (const p of photos) {
    await archiveEntry({
      entityType: 'photo',
      entityId: p.id,
      title: `${p.label} · ${refTitle}`,
      subtitle: p.fileName,
      reason,
      actor,
      snapshot: { record: p, refTitle, directoryKind: kind },
    })
  }
}

// ——— начальное наполнение ———

/**
 * Backfill: заявки, удалённые (DELETED) до появления архива, — перенести снимками.
 * Идемпотентно — отметка в Setting (одна строка «archiveBackfillAt»).
 */
export async function backfillArchive(actor: ArchiveActor): Promise<void> {
  const setting = await db.setting.findUnique({ where: { id: 'main' } })
  const rules = setting?.rules ?? '{}'
  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse(rules) as Record<string, unknown>
  } catch {
    parsed = {}
  }
  if (parsed.archiveBackfillAt) return

  const deleted = await db.request.findMany({ where: { status: 'DELETED' }, select: { id: true } })
  for (const r of deleted) {
    // существует ли уже снимок этой заявки (могла быть заархивирована при удалении)
    const exists = await db.archiveEntry.findFirst({ where: { entityType: 'request', entityId: r.id }, select: { id: true } })
    if (exists) continue
    await snapshotRequest(r.id, actor, 'Удалена до появления архива (перенос)')
  }
  parsed.archiveBackfillAt = new Date().toISOString()
  await db.setting.upsert({
    where: { id: 'main' },
    update: { rules: JSON.stringify(parsed) },
    create: { id: 'main', rules: JSON.stringify(parsed) },
  })
}
