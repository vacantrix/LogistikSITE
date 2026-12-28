/**
 * Сериализация Prisma-моделей в DTO для клиента.
 *
 * Что видит перевозчик, решает сервер, а не интерфейс (раньше API отдавал всё,
 * а скрывал только экран):
 *  — ставки: только свои; в закрытых торгах лучшая ставка и число ставок скрыты до итогов;
 *  — имя победителя: только если победил он сам;
 *  — документы и экипаж: только по своим выигранным рейсам;
 *  — журнал: свои события и общие (публикация, продление, повышение ставки).
 * Сами файлы документов в списки не попадают — только ссылка /api/files/... с проверкой прав.
 */
import type { Carrier, CargoType, Driver, Event, Prisma, Trailer, Truck } from '@prisma/client'
import { isStaff, type Viewer } from '@/lib/auth'
import type {
  CargoTypeDTO, CarrierDTO, DocumentDTO, DriverDTO, ExecutorRole, RequestDTO, RequestFileDTO, RequestFileKind, TrailerDTO, TransportOwnership, TruckDTO,
} from '@/lib/types'

/** Поля файла обмена без самого файла (dataUri тяжёлый — читается только в /api/files) */
const REQUEST_FILE_SELECT = {
  id: true, requestId: true, kind: true, fileName: true, sizeBytes: true, uploadedBy: true, uploadedByName: true, createdAt: true,
} satisfies Prisma.RequestFileSelect

/** Поля документа без самого файла (dataUri тяжёлый — читается только в /api/files) */
export const DOC_SELECT = {
  id: true, requestId: true, type: true, fileName: true, status: true, quality: true, engine: true,
  fields: true, confidence: true, issues: true, message: true, createdAt: true, updatedAt: true,
} satisfies Prisma.DocumentSelect

/** Единый include заявки для всех маршрутов, которые отдают RequestDTO */
export const REQUEST_INCLUDE = {
  bids: { include: { carrier: { select: { id: true, name: true } } } },
  documents: { select: DOC_SELECT },
  files: { select: REQUEST_FILE_SELECT, orderBy: { createdAt: 'asc' as const } },
  events: true,
  winner: { select: { id: true, name: true, role: true } },
  cargoType: true,
} satisfies Prisma.RequestInclude

export type RequestFull = Prisma.RequestGetPayload<{ include: typeof REQUEST_INCLUDE }>
type DocumentLite = Prisma.DocumentGetPayload<{ select: typeof DOC_SELECT }>

/** События, которые видят все перевозчики площадки */
const PUBLIC_EVENT_TYPES = new Set(['REQUEST_PUBLISHED', 'DEADLINE_EXTENDED', 'RATE_RAISED', 'AUCTION_FINISHED'])
/** События торгов: перевозчику — только собственные */
const BID_EVENT_TYPES = new Set(['BID_PLACED', 'BID_WITHDRAWN'])

/** Видит ли перевозчик событие (администрация и логист видят все) */
export function eventVisibleTo(
  e: Pick<Event, 'type' | 'carrierId'>,
  viewer: Viewer,
  winnerId: string | null,
): boolean {
  if (isStaff(viewer.role)) return true
  const me = viewer.carrierId
  if (!me) return false
  if (e.carrierId) return e.carrierId === me
  if (PUBLIC_EVENT_TYPES.has(e.type)) return true
  if (BID_EVENT_TYPES.has(e.type)) return false // старые записи без carrierId — не раскрываем
  return winnerId === me // процесс по рейсу (документы, сверка) — только победителю
}

export function toCargoTypeDTO(c: CargoType & { _count?: { requests: number } }): CargoTypeDTO {
  return {
    id: c.id, name: c.name, category: c.category, truckType: c.truckType, dangerous: c.dangerous,
    usageCount: c._count?.requests ?? 0, createdAt: c.createdAt.toISOString(),
  }
}

export function toRequestDTO(r: RequestFull, viewer: Viewer): RequestDTO {
  const isLogist = isStaff(viewer.role)
  const me = viewer.carrierId
  const isWinner = !!me && r.winnerId === me
  // закрытые ставки: до итогов перевозчик не видит ни лучшую цену, ни число участников
  const sealed = !isLogist && r.mode === 'CLOSED' && r.status === 'PUBLISHED'
  const activeBids = r.bids.filter((b) => !b.withdrawn)
  const bestRate = sealed ? null : r.bestRate
  const savings = bestRate != null && bestRate < r.startRate ? r.startRate - bestRate : null
  const seesTrip = isLogist || isWinner
  // исполнитель по заявке: явный выбор перевозчика; если не выбран — роль компании-победителя
  const executorRole: ExecutorRole = (r.executorRole ?? r.winner?.role) === 'FORWARDER' ? 'FORWARDER' : 'CARRIER'

  return {
    id: r.id,
    number: r.number,
    fromPoint: r.fromPoint,
    toPoint: r.toPoint,
    cargo: r.cargo,
    cargoTypeId: r.cargoTypeId,
    cargoCategory: r.cargoType?.category ?? null,
    comment: r.comment,
    createdBy: r.createdBy,
    tonnage: r.tonnage,
    truckType: r.truckType,
    mode: r.mode as RequestDTO['mode'],
    startRate: r.startRate,
    bestRate,
    bidsCount: sealed ? null : activeBids.length,
    status: r.status as RequestDTO['status'],
    // карантин — служебная информация персонала, перевозчику не отдаётся
    quarantineReason: isLogist ? r.quarantineReason ?? null : null,
    quarantinedAt: isLogist && r.quarantinedAt ? r.quarantinedAt.toISOString() : null,
    quarantinedBy: isLogist ? r.quarantinedBy ?? null : null,
    loadDate: r.loadDate,
    loadWindow: r.loadWindow,
    customer: r.customer,
    unloadDate: r.unloadDate,
    unloadWindow: r.unloadWindow,
    consigneeName: r.consigneeName,
    consigneeInn: r.consigneeInn,
    consigneeContact: r.consigneeContact,
    consigneePhone: r.consigneePhone,
    consigneeEmail: r.consigneeEmail ?? '',
    deadline: r.deadline ? r.deadline.toISOString() : null,
    winnerId: r.winnerId,
    winnerName: seesTrip ? r.winner?.name ?? null : null,
    driverId: seesTrip ? r.driverId : null,
    truckId: seesTrip ? r.truckId : null,
    trailerId: seesTrip ? r.trailerId : null,
    executorRole: seesTrip ? executorRole : null,
    transportOwnership: ownership(r.transportOwnership),
    files: seesTrip
      ? r.files
        .filter((f) => isLogist || f.uploadedBy === 'logist' || isWinner)
        .map(toRequestFileDTO)
      : [],
    // ход рейса (пропуск, ЭТрН, комментарий сверки) — только логисту и победителю
    passPackage: seesTrip ? r.passPackage : false,
    etrnStatus: seesTrip ? r.etrnStatus : 'NONE',
    verifyComment: seesTrip ? r.verifyComment : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    savings,
    bids: r.bids
      .filter((b) => isLogist || b.carrierId === me)
      .sort((a, b) => a.amount - b.amount || a.createdAt.getTime() - b.createdAt.getTime())
      .map((b) => ({ id: b.id, carrierId: b.carrierId, carrierName: b.carrier.name, amount: b.amount, isWinner: b.isWinner, withdrawn: b.withdrawn, createdAt: b.createdAt.toISOString() })),
    documents: seesTrip
      ? r.documents
        .slice()
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(toDocumentDTO)
      : [],
    events: r.events
      .filter((e) => eventVisibleTo(e, viewer, r.winnerId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((e) => ({ id: e.id, type: e.type, message: e.message, createdAt: e.createdAt.toISOString() })),
  }
}

const parseJson = <T>(s: string | null, fallback: T): T => {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}

export function toDocumentDTO(d: DocumentLite): DocumentDTO {
  return {
    id: d.id,
    type: d.type as DocumentDTO['type'],
    fileName: d.fileName,
    url: `/api/files/document/${d.id}`,
    isPdf: /\.pdf$/i.test(d.fileName),
    status: d.status as DocumentDTO['status'],
    quality: d.quality,
    engine: d.engine,
    fields: parseJson(d.fields, null),
    confidence: parseJson(d.confidence, null),
    issues: parseJson(d.issues, []),
    message: d.message,
    createdAt: d.createdAt.toISOString(),
  }
}

const OWNERSHIP = new Set(['OWNED', 'HIRED', 'LEASE'])
/** принадлежность записи: незнакомое значение трактуем как собственный парк */
const ownership = (v: string): TransportOwnership => (OWNERSHIP.has(v) ? (v as TransportOwnership) : 'OWNED')

/** DTO файла обмена по заявке (превью: mime не нужен — isPdf/isImage по имени файла) */
export function toRequestFileDTO(f: Prisma.RequestFileGetPayload<{ select: typeof REQUEST_FILE_SELECT }>): RequestFileDTO {
  return {
    id: f.id,
    kind: f.kind as RequestFileKind,
    fileName: f.fileName,
    url: `/api/files/request-file/${f.id}`,
    isPdf: /\.pdf$/i.test(f.fileName),
    isImage: /\.(png|jpe?g|gif|webp|svg|bmp|heic|heif)$/i.test(f.fileName),
    sizeBytes: f.sizeBytes,
    uploadedBy: f.uploadedBy === 'carrier' ? 'carrier' : 'logist',
    uploadedByName: f.uploadedByName,
    createdAt: f.createdAt.toISOString(),
  }
}

export function toDriverDTO(d: Driver): DriverDTO {
  return {
    id: d.id, carrierId: d.carrierId, fullName: d.fullName, birthDate: d.birthDate, passport: d.passport,
    phone: d.phone, birthPlace: d.birthPlace, address: d.address, citizenship: d.citizenship,
    passportIssuedBy: d.passportIssuedBy, passportIssuedDate: d.passportIssuedDate, position: d.position,
    ownershipType: ownership(d.ownershipType), ownerName: d.ownerName, leaseContract: d.leaseContract,
    verifyStatus: d.verifyStatus === 'PASSED' ? 'PASSED' : d.verifyStatus === 'FAILED' ? 'FAILED' : 'NONE',
    verifiedAt: d.verifiedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  }
}

export function toTruckDTO(t: Truck): TruckDTO {
  return {
    id: t.id, carrierId: t.carrierId, brand: t.brand, plate: t.plate, vin: t.vin, sts: t.sts,
    techTill: t.techTill, owner: t.owner, color: t.color,
    ownershipType: ownership(t.ownershipType), leaseContract: t.leaseContract,
    createdAt: t.createdAt.toISOString(),
  }
}
export function toTrailerDTO(t: Trailer): TrailerDTO {
  return {
    id: t.id, carrierId: t.carrierId, plate: t.plate, sts: t.sts, type: t.type,
    techTill: t.techTill, color: t.color, owner: t.owner,
    ownershipType: ownership(t.ownershipType), leaseContract: t.leaseContract,
    createdAt: t.createdAt.toISOString(),
  }
}
export function toCarrierDTO(
  c: Carrier & { drivers: Driver[]; trucks: Truck[]; trailers: Trailer[]; _count?: { wonRequests: number; bids: number } },
): CarrierDTO {
  return {
    id: c.id, name: c.name, inn: c.inn, role: c.role === 'FORWARDER' ? 'FORWARDER' : 'CARRIER', contractNo: c.contractNo, contractDate: c.contractDate, access: c.access,
    drivers: c.drivers.map(toDriverDTO),
    trucks: c.trucks.map(toTruckDTO),
    trailers: c.trailers.map(toTrailerDTO),
    takenCount: c._count?.wonRequests ?? 0,
    bidsCount: c._count?.bids ?? 0,
  }
}
