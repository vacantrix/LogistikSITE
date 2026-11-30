import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { isStaff, requireUser, type SessionUser } from '@/lib/auth'
import { toCargoTypeDTO, toCarrierDTO, toDriverDTO, toTrailerDTO, toTruckDTO } from '@/lib/serialize'
import { notifyLive } from '@/lib/notify'
import { imageDataUriError } from '@/lib/settings'
import { allowedFor, permDenied } from '@/lib/permissions'
import { snapshotDirectoryKind, snapshotReplacedPhotos } from '@/lib/archive'
import { db as konturDb } from '@/lib/kontur/db'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

const norm = (s: string) => s.replace(/\s/g, '').toUpperCase()
/** Строковое поле из тела запроса: обрезка и ограничение длины */
const s = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
/** принадлежность записи (Task 62): OWNED | HIRED | LEASE */
const ownershipType = (v: unknown): string => (v === 'HIRED' || v === 'LEASE' || v === 'OWNED' ? v : 'OWNED')
const forbidden = () => NextResponse.json({ error: 'Недостаточно прав для этого действия' }, { status: 403 })

/**
 * Чей перевозчик: у перевозчика — всегда свой (из сессии), логист указывает carrierId явно.
 * Раньше carrierId брался из тела запроса — любой мог добавить водителя чужому перевозчику.
 */
async function targetCarrier(user: SessionUser, requested: unknown): Promise<string | NextResponse> {
  if (user.role === 'carrier') return user.carrierId!
  const id = s(requested, 64)
  if (!id) return NextResponse.json({ error: 'Укажите перевозчика' }, { status: 400 })
  const carrier = await db.carrier.findUnique({ where: { id }, select: { id: true } })
  return carrier ? carrier.id : NextResponse.json({ error: 'Перевозчик не найден' }, { status: 404 })
}

/** Запись справочника принадлежит пользователю (логисту — любая) */
async function ownsRecord(user: SessionUser, kind: string, id: string): Promise<boolean | null> {
  const rec = kind === 'driver'
    ? await db.driver.findUnique({ where: { id }, select: { carrierId: true } })
    : kind === 'truck'
      ? await db.truck.findUnique({ where: { id }, select: { carrierId: true } })
      : await db.trailer.findUnique({ where: { id }, select: { carrierId: true } })
  if (!rec) return null
  return isStaff(user.role) || rec.carrierId === user.carrierId
}

/**
 * GET /api/directory — справочник: перевозчики с водителями/тягачами/прицепами + справочник грузов.
 * Логист видит всех перевозчиков, перевозчик — только себя (паспорта чужих водителей не отдаются).
 */
export async function GET() {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth

  const carriers = await db.carrier.findMany({
    // собственный парк АЭМЗ (ownFleet) — не контрагент площадки: в списке
    // привлечённых перевозчиков его нет, справочник парка — отдельный контур
    where: isStaff(auth.role) ? { ownFleet: false } : { id: auth.carrierId!, ownFleet: false },
    include: {
      drivers: { orderBy: { fullName: 'asc' } },
      trucks: { orderBy: { plate: 'asc' } },
      trailers: { orderBy: { plate: 'asc' } },
      _count: { select: { wonRequests: true, bids: true } },
    },
    orderBy: { name: 'asc' },
  })
  const cargoTypes = await db.cargoType.findMany({
    include: { _count: { select: { requests: true } } },
    orderBy: { name: 'asc' },
  })
  return NextResponse.json({ carriers: carriers.map(toCarrierDTO), cargoTypes: cargoTypes.map(toCargoTypeDTO) })
}

/**
 * POST /api/directory — создать запись справочника { kind, data }.
 * Грузы и перевозчиков создаёт логист; водителей, тягачи и прицепы — перевозчик (себе) или логист.
 * Для водителя и тягача работает идемпотентно: повторное добавление с тем же
 * паспортом/госномером обновляет существующую запись и возвращает её.
 */
export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  // права (Task 111): ручное добавление записей — directory:addManual
  if (!(await allowedFor(auth, 'directory:addManual'))) {
    await plog({
      level: 'WARN', type: 'DIRECTORY_ENTRY_DENIED', source: 'api/directory',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: 'Попытка добавить запись справочника отклонена: нет права на ручное добавление',
    })
    return NextResponse.json({ error: permDenied('directory:addManual') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const { kind, data } = (body ?? {}) as { kind?: string; data?: Record<string, unknown> }
  if (!kind || !data || typeof data !== 'object') return NextResponse.json({ error: 'Нужны kind и data' }, { status: 400 })
  if ((kind === 'cargo' || kind === 'carrier') && !isStaff(auth.role)) return forbidden()

  /** фото/документы записи справочника (Task 54): только изображения, не больше 8 штук */
  const rawPhotos = Array.isArray(body?.photos) ? (body.photos as unknown[]).slice(0, 8) : []
  const photos: { label: string; fileName: string; dataUri: string }[] = []
  for (const p of rawPhotos) {
    if (!p || typeof p !== 'object') continue
    const uri = (p as { dataUri?: unknown }).dataUri
    const err = imageDataUriError(uri)
    if (err) return NextResponse.json({ error: `Фото: ${err}` }, { status: 400 })
    photos.push({
      label: s((p as { label?: unknown }).label, 120) || 'Фото документа',
      fileName: s((p as { fileName?: unknown }).fileName, 200) || 'photo.png',
      dataUri: uri as string,
    })
  }

  /** записать фото под видом kind для созданной/обновлённой записи (идемпотентно — замена комплекта):
   *  прежний комплект уходит снимком в архив платформы (просмотр — по выданному доступу) */
  const savePhotos = async (refId: string) => {
    if (photos.length === 0) return
    try {
      await snapshotReplacedPhotos(kind as 'driver' | 'truck' | 'trailer', refId, { login: auth.login, name: auth.name, role: auth.role }, 'Комплект фото заменён при повторном добавлении записи')
    } catch (e) { console.error('archive snapshot (directory photos) failed', e) }
    await db.$transaction([
      db.directoryPhoto.deleteMany({ where: { kind, refId } }),
      db.directoryPhoto.createMany({ data: photos.map((p) => ({ kind, refId, ...p })) }),
    ])
  }

  try {
    switch (kind) {
      case 'cargo': {
        // справочник грузов: имя обязательно и уникально — именно оно попадает в заявки
        const name = s(data.name, 200)
        if (!name) return NextResponse.json({ error: 'Название груза обязательно' }, { status: 400 })
        const dup = (await db.cargoType.findMany()).find((c) => norm(c.name) === norm(name))
        if (dup) return NextResponse.json({ error: `Груз «${dup.name}» уже есть в справочнике` }, { status: 409 })
        const cargoType = await db.cargoType.create({
          data: {
            name,
            category: s(data.category, 100) || 'Прочее',
            truckType: s(data.truckType, 40) || 'Тент',
            dangerous: data.dangerous === 'true' || data.dangerous === true,
          },
        })
        await plog({
          type: 'DIRECTORY_ENTRY_CREATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Груз «${cargoType.name}» добавлен в справочник`,
          objectType: 'cargo', objectId: cargoType.id,
          meta: { kind: 'cargo', category: cargoType.category, truckType: cargoType.truckType, dangerous: cargoType.dangerous },
        })
        return NextResponse.json({ ok: true, cargoType: toCargoTypeDTO(cargoType) }, { status: 201 })
      }
      case 'carrier': {
        const name = s(data.name, 200)
        const inn = s(data.inn, 20)
        if (!name || !inn) return NextResponse.json({ error: 'Название и ИНН обязательны' }, { status: 400 })
        const carrier = await db.carrier.create({
          data: {
            name, inn,
            // роль исполнителя: перевозчик (заказ-заявка) или экспедитор (поручение экспедитору)
            role: data.role === 'FORWARDER' ? 'FORWARDER' : 'CARRIER',
            contractNo: s(data.contractNo, 100) || '—', contractDate: s(data.contractDate, 20) || '—',
            access: data.access !== 'false' && data.access !== false,
          },
        })
        await plog({
          type: 'DIRECTORY_ENTRY_CREATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Перевозчик «${carrier.name}» (ИНН ${carrier.inn}) добавлен в справочник`,
          objectType: 'carrier', objectId: carrier.id,
          meta: { kind: 'carrier', inn: carrier.inn, role: carrier.role },
        })
        return NextResponse.json({ ok: true }, { status: 201 })
      }
      case 'driver': {
        const carrierId = await targetCarrier(auth, data.carrierId)
        if (carrierId instanceof NextResponse) return carrierId
        const fullName = s(data.fullName, 200)
        if (!fullName) return NextResponse.json({ error: 'ФИО обязательно' }, { status: 400 })
        // тот же водитель — по серии и номеру паспорта
        const passport = s(data.passport, 40)
        const existing = passport && passport !== '—'
          ? (await db.driver.findMany({ where: { carrierId } })).find((d) => norm(d.passport) === norm(passport))
          : null
        const payload = {
          fullName,
          birthDate: s(data.birthDate, 20) || '—', passport: passport || '—',
          // кадровые поля проформы (Task 29)
          phone: s(data.phone, 40) || '—', birthPlace: s(data.birthPlace) || '—', address: s(data.address) || '—',
          citizenship: s(data.citizenship, 60) || '—', position: s(data.position, 100) || '—',
          passportIssuedBy: s(data.passportIssuedBy) || '—', passportIssuedDate: s(data.passportIssuedDate, 20) || '—',
          // принадлежность (Task 62)
          ownershipType: ownershipType(data.ownershipType),
          ownerName: s(data.ownerName, 200) || '—', leaseContract: s(data.leaseContract, 200) || '—',
        }
        const driver = existing
          ? await db.driver.update({ where: { id: existing.id }, data: payload })
          : await db.driver.create({ data: { carrierId, ...payload } })
        await savePhotos(driver.id)
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: existing ? 'DIRECTORY_ENTRY_UPDATED' : 'DIRECTORY_ENTRY_CREATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: existing
            ? `Водитель ${driver.fullName} обновлён (повторное добавление по паспорту)`
            : `Водитель ${driver.fullName} добавлен в справочник`,
          objectType: 'driver', objectId: driver.id,
          meta: { kind: 'driver', carrierId, photos: photos.length, updated: Boolean(existing) },
        })
        return NextResponse.json({ ok: true, driver: toDriverDTO(driver) }, { status: existing ? 200 : 201 })
      }
      case 'truck': {
        const carrierId = await targetCarrier(auth, data.carrierId)
        if (carrierId instanceof NextResponse) return carrierId
        const plate = s(data.plate, 20)
        if (!plate) return NextResponse.json({ error: 'Госномер обязателен' }, { status: 400 })
        const existing = (await db.truck.findMany({ where: { carrierId } })).find((t) => norm(t.plate) === norm(plate))
        const payload = {
          brand: s(data.brand, 100) || '—', plate, vin: s(data.vin, 30) || '—', sts: s(data.sts, 40) || '—',
          techTill: s(data.techTill, 20) || '—', owner: s(data.owner, 200) || '—', color: s(data.color, 60) || '—',
          ownershipType: ownershipType(data.ownershipType), leaseContract: s(data.leaseContract, 200) || '—',
        }
        const truck = existing
          ? await db.truck.update({ where: { id: existing.id }, data: payload })
          : await db.truck.create({ data: { carrierId, ...payload } })
        await savePhotos(truck.id)
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: existing ? 'DIRECTORY_ENTRY_UPDATED' : 'DIRECTORY_ENTRY_CREATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: existing
            ? `Тягач ${truck.brand === '—' ? '' : `${truck.brand} `}${truck.plate} обновлён (повторное добавление по госномеру)`
            : `Тягач ${truck.brand === '—' ? '' : `${truck.brand} `}${truck.plate} добавлен в справочник`,
          objectType: 'truck', objectId: truck.id,
          meta: { kind: 'truck', plate: truck.plate, carrierId, photos: photos.length, updated: Boolean(existing) },
        })
        return NextResponse.json({ ok: true, truck: toTruckDTO(truck) }, { status: existing ? 200 : 201 })
      }
      case 'trailer': {
        const carrierId = await targetCarrier(auth, data.carrierId)
        if (carrierId instanceof NextResponse) return carrierId
        const plate = s(data.plate, 20)
        if (!plate) return NextResponse.json({ error: 'Госномер обязателен' }, { status: 400 })
        // идемпотентно по госномеру + DTO в ответе (Task 29)
        const existingTrailer = (await db.trailer.findMany({ where: { carrierId } })).find((tr) => norm(tr.plate) === norm(plate))
        const trailerPayload = {
          type: s(data.type, 100) || '—', plate, sts: s(data.sts, 40) || '—',
          techTill: s(data.techTill, 20) || '—', color: s(data.color, 60) || '—', owner: s(data.owner, 200) || '—',
          ownershipType: ownershipType(data.ownershipType), leaseContract: s(data.leaseContract, 200) || '—',
        }
        const trailer = existingTrailer
          ? await db.trailer.update({ where: { id: existingTrailer.id }, data: trailerPayload })
          : await db.trailer.create({ data: { carrierId, ...trailerPayload } })
        await savePhotos(trailer.id)
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: existingTrailer ? 'DIRECTORY_ENTRY_UPDATED' : 'DIRECTORY_ENTRY_CREATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: existingTrailer
            ? `Прицеп ${trailer.type === '—' ? '' : `${trailer.type} `}${trailer.plate} обновлён (повторное добавление по госномеру)`
            : `Прицеп ${trailer.type === '—' ? '' : `${trailer.type} `}${trailer.plate} добавлен в справочник`,
          objectType: 'trailer', objectId: trailer.id,
          meta: { kind: 'trailer', plate: trailer.plate, carrierId, photos: photos.length, updated: Boolean(existingTrailer) },
        })
        return NextResponse.json({ ok: true, trailer: toTrailerDTO(trailer) }, { status: existingTrailer ? 200 : 201 })
      }
      default:
        return NextResponse.json({ error: 'Неизвестный kind' }, { status: 400 })
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return NextResponse.json({ error: 'Такая запись уже есть в справочнике' }, { status: 409 })
    }
    console.error('directory create error', e)
    return NextResponse.json({ error: 'Не удалось создать запись' }, { status: 500 })
  }
}

/**
 * PUT /api/directory — обновить запись { kind, id, data }.
 * Перевозчик обновляет только свои записи (срок техосмотра, поля карточки);
 * грузы, данные перевозчика и его доступ к площадке меняет только логист.
 */
export async function PUT(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  // права (Task 111): правка карточек — directory:edit (у администрации и логиста включено;
  // персональный deny в «Профилях и доступах» закрывает правку)
  if (!(await allowedFor(auth, 'directory:edit'))) {
    await plog({
      level: 'WARN', type: 'DIRECTORY_ENTRY_DENIED', source: 'api/directory',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: 'Попытка изменить запись справочника отклонена: нет права на правку карточек',
    })
    return NextResponse.json({ error: permDenied('directory:edit') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const { kind, id, data } = (body ?? {}) as { kind?: string; id?: string; data?: Record<string, unknown> }
  if (!kind || typeof id !== 'string' || !id || !data || typeof data !== 'object') {
    return NextResponse.json({ error: 'Нужны kind, id и data' }, { status: 400 })
  }
  if ((kind === 'cargo' || kind === 'carrier') && !isStaff(auth.role)) return forbidden()
  if (kind === 'driver' || kind === 'truck' || kind === 'trailer') {
    const own = await ownsRecord(auth, kind, id)
    if (own === null) return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
    if (!own) return forbidden()
  }

  try {
    switch (kind) {
      case 'cargo': {
        const name = s(data.name, 200)
        if (!name) return NextResponse.json({ error: 'Название груза обязательно' }, { status: 400 })
        const dup = (await db.cargoType.findMany()).find((c) => c.id !== id && norm(c.name) === norm(name))
        if (dup) return NextResponse.json({ error: `Груз «${dup.name}» уже есть в справочнике` }, { status: 409 })
        const cargoType = await db.$transaction(async (tx) => {
          const updated = await tx.cargoType.update({
            where: { id },
            data: {
              name,
              category: s(data.category, 100) || 'Прочее',
              truckType: s(data.truckType, 40) || 'Тент',
              dangerous: data.dangerous === 'true' || data.dangerous === true,
            },
          })
          // имя груза изменилось — обновляем денормализованную копию в заявках, чтобы всё везде было одинаково
          await tx.request.updateMany({ where: { cargoTypeId: id, NOT: { cargo: name } }, data: { cargo: name } })
          return updated
        })
        await plog({
          type: 'DIRECTORY_ENTRY_UPDATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Груз «${cargoType.name}» изменён`,
          objectType: 'cargo', objectId: cargoType.id,
          meta: { kind: 'cargo', category: cargoType.category, truckType: cargoType.truckType },
        })
        return NextResponse.json({ ok: true, cargoType: toCargoTypeDTO(cargoType) })
      }
      case 'driver': {
        const fullName = s(data.fullName, 200)
        if (!fullName) return NextResponse.json({ error: 'ФИО обязательно' }, { status: 400 })
        const driver = await db.driver.update({
          where: { id },
          data: {
            fullName, birthDate: s(data.birthDate, 20) || '—', passport: s(data.passport, 40) || '—',
            ownershipType: ownershipType(data.ownershipType),
            ownerName: s(data.ownerName, 200) || '—', leaseContract: s(data.leaseContract, 200) || '—',
          },
        })
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: 'DIRECTORY_ENTRY_UPDATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Водитель ${driver.fullName} изменён`,
          objectType: 'driver', objectId: driver.id,
          meta: { kind: 'driver', fullName: driver.fullName },
        })
        return NextResponse.json({ ok: true, driver: toDriverDTO(driver) })
      }
      case 'truck': {
        const plate = s(data.plate, 20)
        if (!plate) return NextResponse.json({ error: 'Госномер обязателен' }, { status: 400 })
        const truck = await db.truck.update({
          where: { id },
          data: {
            brand: s(data.brand, 100) || '—', plate, vin: s(data.vin, 30) || '—', sts: s(data.sts, 40) || '—',
            techTill: s(data.techTill, 20) || '—', owner: s(data.owner, 200) || '—',
            ownershipType: ownershipType(data.ownershipType), leaseContract: s(data.leaseContract, 200) || '—',
          },
        })
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: 'DIRECTORY_ENTRY_UPDATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Тягач ${truck.brand === '—' ? '' : `${truck.brand} `}${truck.plate} изменён`,
          objectType: 'truck', objectId: truck.id,
          meta: { kind: 'truck', plate: truck.plate, techTill: truck.techTill },
        })
        return NextResponse.json({ ok: true, truck: toTruckDTO(truck) })
      }
      case 'trailer': {
        const plate = s(data.plate, 20)
        if (!plate) return NextResponse.json({ error: 'Госномер обязателен' }, { status: 400 })
        const trailer = await db.trailer.update({
          where: { id },
          data: {
            plate, sts: s(data.sts, 40) || '—', type: s(data.type, 100) || '—',
            techTill: s(data.techTill, 20) || '—', owner: s(data.owner, 200) || '—',
            ownershipType: ownershipType(data.ownershipType), leaseContract: s(data.leaseContract, 200) || '—',
          },
        })
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: 'DIRECTORY_ENTRY_UPDATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Прицеп ${trailer.type === '—' ? '' : `${trailer.type} `}${trailer.plate} изменён`,
          objectType: 'trailer', objectId: trailer.id,
          meta: { kind: 'trailer', plate: trailer.plate, techTill: trailer.techTill },
        })
        return NextResponse.json({ ok: true, trailer: toTrailerDTO(trailer) })
      }
      case 'carrier': {
        const name = s(data.name, 200)
        const inn = s(data.inn, 20)
        if (!name || !inn) return NextResponse.json({ error: 'Название и ИНН обязательны' }, { status: 400 })
        const carrier = await db.carrier.update({
          where: { id },
          data: {
            name, inn, contractNo: s(data.contractNo, 100) || '—',
            contractDate: s(data.contractDate, 20) || '—',
            ...(data.role === 'FORWARDER' || data.role === 'CARRIER' ? { role: data.role } : {}),
            ...(data.access !== undefined ? { access: data.access !== 'false' && data.access !== false } : {}),
          },
        })
        notifyLive({ type: 'DIRECTORY_UPDATED' })
        await plog({
          type: 'DIRECTORY_ENTRY_UPDATED', source: 'api/directory',
          actor: { login: auth.login, name: auth.name, role: auth.role },
          message: `Перевозчик «${carrier.name}» (ИНН ${carrier.inn}) изменён`,
          objectType: 'carrier', objectId: carrier.id,
          meta: { kind: 'carrier', inn: carrier.inn, access: carrier.access, role: carrier.role },
        })
        return NextResponse.json({ ok: true, carrier: { id: carrier.id, name: carrier.name } })
      }
      default:
        return NextResponse.json({ error: 'Неизвестный kind' }, { status: 400 })
    }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
      return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
    }
    console.error('directory update error', e)
    return NextResponse.json({ error: 'Не удалось обновить запись — проверьте данные' }, { status: 500 })
  }
}

/**
 * DELETE /api/directory — удалить запись справочника { kind, id, reason? }.
 *
 * Удаление — не потеря: запись уходит снимком в «Архив платформы» (карточка,
 * комплект фото, у водителя — вся история нейропроверок). Просмотр снимка —
 * только по выданному доступу (выдаёт администрация с правом archive:manage).
 *
 * Права (directory:delete): перевозчик удаляет только свои записи, логист — любые;
 * перевозчиков и грузы удаляет только внутренний контур. Запись, задействованная
 * в активных заявках или рейсах собственного парка, не удаляется — сначала
 * закройте их.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'directory:delete'))) {
    await plog({
      level: 'WARN', type: 'DIRECTORY_DELETE_DENIED', source: 'api/directory',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      message: 'Попытка удалить запись справочника отклонена: нет права на удаление',
    })
    return NextResponse.json({ error: permDenied('directory:delete') }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const { kind, id, reason } = (body ?? {}) as { kind?: string; id?: string; reason?: string }
  if (!kind || !['driver', 'truck', 'trailer', 'carrier', 'cargo'].includes(kind) || typeof id !== 'string' || !id) {
    return NextResponse.json({ error: 'Нужны kind (driver/truck/trailer/carrier/cargo) и id' }, { status: 400 })
  }
  const why = typeof reason === 'string' ? reason.trim().slice(0, 500) : ''
  const actor = { login: auth.login, name: auth.name, role: auth.role }

  // активные заявки, где задействована запись (экипаж ещё работает)
  const ACTIVE_REQUEST = ['DRAFT', 'PUBLISHED', 'AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'QUARANTINE', 'CONFIRMED']

  try {
    if (kind === 'driver' || kind === 'truck' || kind === 'trailer') {
      const own = await ownsRecord(auth, kind, id)
      if (own === null) return NextResponse.json({ error: 'Запись не найдена' }, { status: 404 })
      if (!own) return forbidden()

      // заявки привлечённого контура с этой записью в экипаже
      const where = kind === 'driver' ? { driverId: id } : kind === 'truck' ? { truckId: id } : { trailerId: id }
      const busyRequest = await db.request.findFirst({ where: { ...where, status: { in: ACTIVE_REQUEST } }, select: { number: true } })
      if (busyRequest) {
        return NextResponse.json({ error: `Запись задействована в заявке №${busyRequest.number} — сначала закройте её` }, { status: 409 })
      }
      // рейсы собственного парка с этой записью в составе
      const tripWhere = kind === 'driver' ? { driverId: id } : kind === 'truck' ? { vehicleId: id } : { trailerId: id }
      const busyTrip = await konturDb.trip.findFirst({ where: { ...tripWhere, status: { in: ['draft', 'active'] } }, select: { id: true } })
      if (busyTrip) {
        return NextResponse.json({ error: 'Запись задействована в рейсе собственного транспорта — сначала закройте или отмените его' }, { status: 409 })
      }

      // снимок (карточка + комплект фото, у водителя — история проверок), затем удаление
      await snapshotDirectoryKind(kind, id, actor, why || null)
      await db.$transaction([
        db.directoryPhoto.deleteMany({ where: { kind, refId: id } }),
        ...(kind === 'driver' ? [db.driverVerification.deleteMany({ where: { driverId: id } })] : []),
        kind === 'driver'
          ? db.driver.delete({ where: { id } })
          : kind === 'truck' ? db.truck.delete({ where: { id } }) : db.trailer.delete({ where: { id } }),
      ])
      notifyLive({ type: 'DIRECTORY_UPDATED' })
      await plog({
        type: 'DIRECTORY_ENTRY_DELETED', source: 'api/directory',
        actor, message: `Запись справочника (${kind}) удалена — снимок в архиве платформы${why ? `: ${why}` : ''}`,
        objectType: kind, objectId: id,
        meta: { kind, reason: why || null },
      })
      return NextResponse.json({ ok: true, archived: true })
    }

    if (kind === 'carrier') {
      if (!isStaff(auth.role)) return forbidden()
      const carrier = await db.carrier.findUnique({ where: { id }, select: { id: true, name: true } })
      if (!carrier) return NextResponse.json({ error: 'Перевозчик не найден' }, { status: 404 })
      if (carrier.id === auth.carrierId) {
        return NextResponse.json({ error: 'Нельзя удалить компанию, с которой вы работаете' }, { status: 400 })
      }
      // участие в торгах и заявках: ставки и победы остаются в истории — компанию удалить нельзя
      const [bids, won] = await Promise.all([
        db.bid.count({ where: { carrierId: id } }),
        db.request.count({ where: { winnerId: id } }),
      ])
      if (bids > 0 || won > 0) {
        return NextResponse.json({ error: `Перевозчик участвовал в заявках (${bids} ставок, побед в ${won}) — его история не удаляется; можно закрыть доступ к площадке в карточке` }, { status: 409 })
      }
      // вложенные записи (водители, техника) уходят отдельными снимками архива
      const drivers = await db.driver.findMany({ where: { carrierId: id }, select: { id: true } })
      const trucks = await db.truck.findMany({ where: { carrierId: id }, select: { id: true } })
      const trailers = await db.trailer.findMany({ where: { carrierId: id }, select: { id: true } })
      for (const d of drivers) await snapshotDirectoryKind('driver', d.id, actor, `Перевозчик «${carrier.name}» удалён из справочника`)
      for (const t of trucks) await snapshotDirectoryKind('truck', t.id, actor, `Перевозчик «${carrier.name}» удалён из справочника`)
      for (const t of trailers) await snapshotDirectoryKind('trailer', t.id, actor, `Перевозчик «${carrier.name}» удалён из справочника`)
      await snapshotDirectoryKind('carrier', id, actor, why || null)

      await db.$transaction(async (tx) => {
        for (const d of drivers) {
          await tx.driverVerification.deleteMany({ where: { driverId: d.id } })
          await tx.directoryPhoto.deleteMany({ where: { kind: 'driver', refId: d.id } })
        }
        for (const t of trucks) await tx.directoryPhoto.deleteMany({ where: { kind: 'truck', refId: t.id } })
        for (const t of trailers) await tx.directoryPhoto.deleteMany({ where: { kind: 'trailer', refId: t.id } })
        await tx.driver.deleteMany({ where: { carrierId: id } })
        await tx.truck.deleteMany({ where: { carrierId: id } })
        await tx.trailer.deleteMany({ where: { carrierId: id } })
        // учётки перевозчика остаются (история входов), отвязываются от компании
        await tx.user.updateMany({ where: { carrierId: id }, data: { carrierId: null } })
        await tx.carrier.delete({ where: { id } })
      })
      notifyLive({ type: 'DIRECTORY_UPDATED' })
      await plog({
        type: 'DIRECTORY_ENTRY_DELETED', source: 'api/directory',
        actor, message: `Перевозчик «${carrier.name}» удалён из справочника: снимки записей в архиве (${drivers.length + trucks.length + trailers.length + 1})${why ? `: ${why}` : ''}`,
        objectType: 'carrier', objectId: id,
        meta: { kind: 'carrier', reason: why || null, cascaded: drivers.length + trucks.length + trailers.length },
      })
      return NextResponse.json({ ok: true, archived: true })
    }

    // cargo
    if (!isStaff(auth.role)) return forbidden()
    const cargo = await db.cargoType.findUnique({ where: { id }, select: { name: true } })
    if (!cargo) return NextResponse.json({ error: 'Груз не найден' }, { status: 404 })
    await snapshotDirectoryKind('cargo', id, actor, why || null)
    await db.$transaction([
      // заявки остаются с денормализованным именем груза; ссылка снимается
      db.request.updateMany({ where: { cargoTypeId: id }, data: { cargoTypeId: null } }),
      db.cargoType.delete({ where: { id } }),
    ])
    notifyLive({ type: 'DIRECTORY_UPDATED' })
    await plog({
      type: 'DIRECTORY_ENTRY_DELETED', source: 'api/directory',
      actor, message: `Груз «${cargo.name}» удалён из справочника — снимок в архиве платформы${why ? `: ${why}` : ''}`,
      objectType: 'cargo', objectId: id,
      meta: { kind: 'cargo', reason: why || null },
    })
    return NextResponse.json({ ok: true, archived: true })
  } catch (e) {
    console.error('directory delete error', e)
    return NextResponse.json({ error: 'Не удалось удалить запись — попробуйте ещё раз' }, { status: 500 })
  }
}
