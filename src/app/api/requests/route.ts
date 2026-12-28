import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { isStaff, requireUser, viewerOf } from '@/lib/auth'
import { REQUEST_INCLUDE, toRequestDTO } from '@/lib/serialize'
import { finalizeExpired, money, parsePartyFields, parseRuDate, requestWhereFor, TRUCK_TYPES } from '@/lib/requests'
import { notifyLive } from '@/lib/notify'
import { plog, plogError } from '@/lib/platform-log'
import { normalizePoint } from '@/lib/points'
import { allowedFor, permDenied } from '@/lib/permissions'
import { scopeAllows } from '@/lib/transport-scope'

import type { PermKey } from '@/lib/perm-catalog'

export const dynamic = 'force-dynamic'

const STATUSES = ['DRAFT', 'PUBLISHED', 'AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'QUARANTINE', 'CONFIRMED', 'CLOSED', 'DELETED']
const MODES = ['AUCTION', 'CLOSED']
const MAX_DEADLINE_HOURS = 30 * 24

/** Разделы, в которых показывается список заявок (server-side гейт списка):
 *  снимая все эти вкладки, администрация отзывает и доступ к данным. */
const REQUEST_LIST_SECTIONS: PermKey[] = [
  'section:board', 'section:drafts', 'section:requests', 'section:registry',
  'section:my', 'section:crew', 'section:verify',
]

/** GET /api/requests — список заявок (фильтры: status, mode, q; includeDeleted=1 — только для логиста).
 *  Удалённые заявки (Task 65) по умолчанию скрыты от всех — их показывает только «Реестр заявок».
 *  Доступ — хотя бы к одной вкладке со списком заявок (REQUEST_LIST_SECTIONS). */
export async function GET(req: NextRequest) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  const viewer = viewerOf(auth)

  // серверная проверка вкладок со списком заявок: без единой вкладки — 403
  let listAllowed = false
  for (const key of REQUEST_LIST_SECTIONS) {
    if (await allowedFor(auth, key)) { listAllowed = true; break }
  }
  if (!listAllowed) {
    return NextResponse.json(
      { error: 'Нет права видеть список заявок. Его выдаёт администрация в «Профилях и доступах»' },
      { status: 403 },
    )
  }

  await finalizeExpired()

  const sp = req.nextUrl.searchParams
  const where: Prisma.RequestWhereInput[] = [requestWhereFor(viewer)]
  const status = sp.get('status')
  const mode = sp.get('mode')
  const q = sp.get('q')?.trim().slice(0, 100)
  const includeDeleted = sp.get('includeDeleted') === '1' && isStaff(viewer.role)
  if (!includeDeleted) where.push({ status: { not: 'DELETED' } })
  if (status && STATUSES.includes(status)) where.push({ status })
  if (mode && MODES.includes(mode)) where.push({ mode })
  if (q) {
    where.push({
      OR: [
        { number: { contains: q } },
        { cargo: { contains: q } },
        { fromPoint: { contains: q } },
        { toPoint: { contains: q } },
      ],
    })
  }
  const requests = await db.request.findMany({
    where: { AND: where },
    include: REQUEST_INCLUDE,
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json({ requests: requests.map((r) => toRequestDTO(r, viewer)) })
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Следующий номер заявки: максимум по числовой части (строковое сравнение ломалось после Z-9999) */
async function nextNumber(): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number | null }[]>`
    SELECT MAX(CAST(SUBSTR(number, 3) AS INTEGER)) AS n FROM "Request" WHERE number LIKE 'Z-%'`
  const max = Number(rows[0]?.n ?? 1000)
  return (Number.isFinite(max) ? Math.max(max, 1000) : 1000) + 1
}

/** POST /api/requests — сотрудник офиса публикует заявку или сохраняет её в «Черновики заявок» (draft: true) */
export async function POST(req: NextRequest) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  const viewer = viewerOf(auth)

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })

  // черновик: заявка хранится у логиста, на площадку не выходит — срок и ставка необязательны
  const isDraft = body.draft === true
  // права (Task 111): создание — draft:create; немедленная публикация ещё и request:publish
  if (!(await allowedFor(auth, 'draft:create'))) return NextResponse.json({ error: permDenied('draft:create') }, { status: 403 })
  if (!isDraft && !(await allowedFor(auth, 'request:publish'))) return NextResponse.json({ error: permDenied('request:publish') }, { status: 403 })
  // точки: точное совпадение со справочником — справочное значение, иначе свободный адрес как есть;
  // поиск по ключевым словам не применяется — «ул. Портовая» в Ейске не порт Петербурга
  const fromPoint = normalizePoint(body.fromPoint)
  const toPoint = normalizePoint(body.toPoint)
  const cargoTypeId = str(body.cargoTypeId, 64) || null
  const truckType = str(body.truckType, 40) || 'Тент'
  const loadWindow = str(body.loadWindow, 40) || '08:00–12:00'
  // заказчик и грузополучатель (адресат): кто заказал, кто примет груз — ИНН, контакты, дата выгрузки
  const party = parsePartyFields(body)
  if ('error' in party) return NextResponse.json({ error: party.error }, { status: 400 })
  const loadDateRaw = str(body.loadDate, 20)
  const mode = body.mode == null || body.mode === '' ? 'AUCTION' : body.mode
  const startRate = Number(body.startRate)
  const tonnage = body.tonnage == null || body.tonnage === '' ? 20 : Number(body.tonnage)
  // комментарий для исполнителя (Task 64)
  const comment = str(body.comment, 1000)

  // груз — только из справочника грузов (единое имя во всех разделах)
  const cargoType = cargoTypeId ? await db.cargoType.findUnique({ where: { id: cargoTypeId } }) : null
  if (!cargoType) return NextResponse.json({ error: 'Выберите груз из справочника грузов' }, { status: 400 })
  const cargoName = cargoType.name

  if (!fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
  if (!toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
  if (!MODES.includes(mode)) return NextResponse.json({ error: 'Вид тендера: AUCTION или CLOSED' }, { status: 400 })
  if (!TRUCK_TYPES.includes(truckType)) return NextResponse.json({ error: `Тип ТС — ${TRUCK_TYPES.join(' или ')}` }, { status: 400 })
  // специализация логиста: нельзя завести заявку в чужой группе транспорта
  if (auth.role === 'logist' && !scopeAllows(auth.transportScope, truckType)) {
    return NextResponse.json({ error: `Заявки типа «${truckType}» вне вашей специализации — обратитесь к администратору` }, { status: 403 })
  }
  // у черновика ставку можно не указывать (0 — «не задана»), к публикации она обязательна
  const rateOptional = isDraft && (body.startRate == null || body.startRate === '' || startRate === 0)
  if (!rateOptional && (!Number.isFinite(startRate) || startRate <= 0 || startRate > 10_000_000)) {
    return NextResponse.json({ error: 'Стартовая ставка — положительное число, ₽/т' }, { status: 400 })
  }
  if (!Number.isFinite(tonnage) || tonnage <= 0 || tonnage > 200) {
    return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  let loadDate = '—'
  if (loadDateRaw && loadDateRaw !== '—') {
    const d = parseRuDate(loadDateRaw)
    if (!d) return NextResponse.json({ error: 'Дата погрузки — в формате ДД.ММ.ГГГГ' }, { status: 400 })
    if (d < today) return NextResponse.json({ error: 'Дата погрузки уже прошла' }, { status: 400 })
    loadDate = loadDateRaw
  }
  // на площадку — только с датой погрузки: перевозчик ставит под конкретный день
  if (!isDraft && loadDate === '—') return NextResponse.json({ error: 'Укажите дату погрузки — без неё заявку не опубликовать' }, { status: 400 })

  // срок приёма ставок обязателен: по нему автоматически определяется победитель.
  // Принимаем deadlineHours (часы) или deadline (ISO) — интерфейс отправлял второе, а сервер читал только первое
  let deadline: Date | null = null
  if (body.deadlineHours != null && body.deadlineHours !== '') {
    const h = Number(body.deadlineHours)
    if (!Number.isFinite(h) || h <= 0 || h > MAX_DEADLINE_HOURS) {
      return NextResponse.json({ error: `Срок приёма ставок — от 1 часа до ${MAX_DEADLINE_HOURS / 24} дней` }, { status: 400 })
    }
    deadline = new Date(Date.now() + h * 3600_000)
  } else if (typeof body.deadline === 'string' && body.deadline) {
    const d = new Date(body.deadline)
    const ms = d.getTime() - Date.now()
    if (Number.isNaN(ms) || ms <= 0 || ms > MAX_DEADLINE_HOURS * 3600_000) {
      return NextResponse.json({ error: `Срок приёма ставок — в будущем, не дальше ${MAX_DEADLINE_HOURS / 24} дней` }, { status: 400 })
    }
    deadline = d
  }
  if (isDraft) deadline = null // срок приёма ставок задаётся при публикации черновика
  else if (!deadline) return NextResponse.json({ error: 'Укажите срок приёма ставок' }, { status: 400 })

  // номер: максимум + 1; при одновременной публикации уникальный индекс не даст дубль — пробуем следующий
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = (await nextNumber()) + attempt
    try {
      const request = await db.request.create({
        data: {
          number: `Z-${n}`,
          fromPoint, toPoint, cargo: cargoName, cargoTypeId,
          comment,
          createdBy: auth.name || '—',
          tonnage, truckType, mode,
          startRate: rateOptional ? 0 : Math.round(startRate),
          loadDate, loadWindow, deadline,
          customer: party.fields.customer,
          unloadDate: party.fields.unloadDate,
          unloadWindow: party.fields.unloadWindow,
          consigneeName: party.fields.consigneeName,
          consigneeInn: party.fields.consigneeInn,
          consigneeContact: party.fields.consigneeContact,
          consigneePhone: party.fields.consigneePhone,
          consigneeEmail: party.fields.consigneeEmail,
          status: isDraft ? 'DRAFT' : 'PUBLISHED',
          events: {
            create: isDraft
              ? { type: 'REQUEST_DRAFTED', message: 'Заявка сохранена в черновики — на площадку не опубликована' }
              : { type: 'REQUEST_PUBLISHED', message: `Заявка опубликована логистом: стартовая ставка ${money(startRate)}` },
          },
        },
        include: REQUEST_INCLUDE,
      })
      notifyLive({ type: isDraft ? 'REQUEST_DRAFTED' : 'REQUEST_PUBLISHED', requestId: request.id })
      // ——— карточка компании → «Память контактов»: грузополучатель с контактами
      //     остаётся в тетради логиста (дубль по компании — обновляется, не создаётся) ———
      const cc = party.fields
      if (cc.consigneeName && (cc.consigneePhone || cc.consigneeEmail || cc.consigneeContact)) {
        try {
          const same = await db.memoryContact.findMany({
            where: { company: cc.consigneeName, kind: 'shipper' },
            orderBy: { updatedAt: 'desc' },
            take: 1,
          })
          if (same.length > 0) {
            await db.memoryContact.update({
              where: { id: same[0].id },
              data: {
                phone: cc.consigneePhone || same[0].phone,
                email: cc.consigneeEmail || same[0].email,
                companyInn: cc.consigneeInn || same[0].companyInn,
              },
            })
          } else {
            await db.memoryContact.create({
              data: {
                name: cc.consigneeContact || cc.consigneeName,
                company: cc.consigneeName,
                companyInn: cc.consigneeInn,
                kind: 'shipper',
                phone: cc.consigneePhone,
                email: cc.consigneeEmail,
                source: 'manual',
                notes: `Грузополучатель по заявке №${request.number}`,
              },
            })
          }
        } catch (e) {
          // тетрадь не должна ломать сохранение заявки — пишем в консоль и идём дальше
          console.warn('[api/requests] memory contact not saved:', e instanceof Error ? e.message : e)
        }
      }
      // журнал событий платформы (Task 76): опубликована заявка или сохранён черновик
      await plog({
        type: isDraft ? 'REQUEST_DRAFTED' : 'REQUEST_CREATED', source: 'api/requests',
        actor: { login: auth.login, name: auth.name, role: auth.role },
        requestId: request.id, requestNumber: request.number,
        message: isDraft
          ? `Черновик заявки №${request.number}: ${request.fromPoint} → ${request.toPoint}, ${request.cargo}`
          : `Опубликована заявка №${request.number}: ${request.fromPoint} → ${request.toPoint}, ${request.cargo}, стартовая ставка ${money(startRate)}`,
      })
      return NextResponse.json({ request: toRequestDTO(request, viewer) }, { status: 201 })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue
      console.error('request create error', e)
      await plogError('api/requests', e, {
        type: 'REQUEST_CREATE_FAILED',
        actor: { login: auth.login, name: auth.name, role: auth.role },
        message: 'Сбой публикации заявки',
      })
      return NextResponse.json({ error: 'Не удалось опубликовать заявку' }, { status: 500 })
    }
  }
  return NextResponse.json({ error: 'Не удалось выдать номер заявки — повторите' }, { status: 409 })
}
