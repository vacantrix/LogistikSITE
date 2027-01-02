import { NextRequest, NextResponse } from 'next/server'
import { isStaff, requireUser, viewerOf, type Role } from '@/lib/auth'
import { toRequestDTO } from '@/lib/serialize'
import { notifyLive } from '@/lib/notify'
import { notifyCarrier, notifyLogists, type NotifyPayload } from '@/lib/notify-users'
import { plog, plogError } from '@/lib/platform-log'
import { normalizePoint } from '@/lib/points'
import { diadocEnabled } from '@/lib/diadoc/config'
import {
  applyCrew, finalizeExpired, inTx, loadRequestFor, losingBidders, lostNotice, minActiveBid, money, parsePartyFields, parseRuDate, TRUCK_TYPES, validateCrew,
} from '@/lib/requests'
import { verifyDriverByRequestDocs } from '@/lib/driver-verify'
import { snapshotRequest } from '@/lib/archive'
import { allowedFor, permDenied, type PermKey } from '@/lib/permissions'
import { scopeAllows } from '@/lib/transport-scope'

/** Сообщение для «Журнала событий платформы» (Task 76) по выполненному действию */
function actionLogMessage(action: string, actor: string, number: string, body: Record<string, unknown>, winnerName: string | null): string {
  switch (action) {
    case 'bid': return `Ставка ${money(Number(body.amount))} — №${number} (${actor})`
    case 'withdraw': return `${actor}: отзыв ставки — №${number}`
    case 'assign': return `Экипаж указан перевозчиком — №${number}`
    case 'approve-crew': return `Экипаж утверждён агентом — №${number}`
    case 'extend': return `Приём ставок продлён на 2 часа — №${number} (${actor})`
    case 'direct-offer': return `Заявка №${number} передана напрямую: ${winnerName ?? '—'} (${actor})`
    case 'raise-rate': return `Стартовая ставка повышена до ${money(Number(body.amount))} — №${number} (${actor})`
    case 'confirm': return `Сверка подтверждена, пакет отправлен на оформление — №${number} (${actor})`
    case 'return': return `Документы возвращены агенту на доработку — №${number} (${actor})`
    case 'close': return `Рейс закрыт — №${number} (${actor})`
    case 'delete': return `Заявка удалена — №${number} (${actor})`
    case 'edit': return `Заявка отредактирована — №${number} (${actor})`
    case 'publish': return `Черновик опубликован на площадке — №${number} (${actor})`
    case 'quarantine': return `Заявка помещена в карантин: ${String(body.reason ?? '—')} — №${number} (${actor})`
    case 'unquarantine': return `Заявка возвращена из карантина — №${number} (${actor})`
    default: return `Действие «${action}» — №${number} (${actor})`
  }
}

/** Тип события журнала платформы по действию (Task 76) */
const ACTION_LOG_TYPE: Record<string, string> = {
  bid: 'BID_PLACED',
  withdraw: 'BID_WITHDRAWN',
  assign: 'CREW_ASSIGNED',
  'approve-crew': 'CREW_APPROVED',
  extend: 'DEADLINE_EXTENDED',
  'direct-offer': 'DIRECT_OFFER',
  'raise-rate': 'RATE_RAISED',
  confirm: 'TRIP_CONFIRMED',
  return: 'DOCS_RETURNED',
  close: 'TRIP_CLOSED',
  delete: 'REQUEST_DELETED',
  edit: 'REQUEST_UPDATED',
  publish: 'REQUEST_PUBLISHED',
  quarantine: 'REQUEST_QUARANTINED',
  unquarantine: 'REQUEST_RELEASED',
}

export const dynamic = 'force-dynamic'

/** Право (Task 111), закрывающее каждое действие: без него действие скрыто из интерфейса
 *  и отклоняется сервером. Удаление черновика и удаление заявки — разные права. */
const ACTION_PERM: Partial<Record<string, PermKey>> = {
  bid: 'bid:submit',
  withdraw: 'bid:submit',
  publish: 'request:publish',
  edit: 'draft:edit',
  extend: 'request:extend',
  'raise-rate': 'request:raise',
  'direct-offer': 'request:offer',
  assign: 'crew:assign',
  'approve-crew': 'crew:assign',
  confirm: 'verify:decide',
  return: 'verify:decide',
  close: 'trip:close',
  quarantine: 'request:quarantine',
  unquarantine: 'request:quarantine',
}

/** Кто может выполнять действие. Перевозчик действует только от своего имени — carrierId берётся из сессии.
 *  Сотрудники офиса (логист и администрация) выполняют операционные действия.
 *  RBAC (Task 65): действие delete — это разрешение delete_current_orders роли «Логист»:
 *  удалять можно только текущие заявки (не завершённые рейсы — они в реестре и бухгалтерии). */
const ACTION_ROLE: Record<string, Role> = {
  bid: 'carrier',
  withdraw: 'carrier',
  assign: 'carrier',
  'approve-crew': 'carrier',
  extend: 'logist',
  'direct-offer': 'logist',
  'raise-rate': 'logist',
  confirm: 'logist',
  return: 'logist',
  close: 'logist',
  delete: 'logist',
  edit: 'logist',
  publish: 'logist',
  quarantine: 'logist',
  unquarantine: 'logist',
}

/** Проверка роли действия: перевозчик — только роль carrier, операционные действия — офис */
const roleAllows = (actionRole: Role, userRole: Role): boolean =>
  actionRole === 'carrier' ? userRole === 'carrier' : isStaff(userRole)

class ActionError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}
const fail = (message: string, status = 400): never => { throw new ActionError(message, status) }

const MAX_RATE = 10_000_000
const MAX_DEADLINE_HOURS = 30 * 24

/** Названия полей заявки для события «Заявка отредактирована» */
const EDIT_FIELD_LABEL: Record<string, string> = {
  cargo: 'груз', cargoTypeId: 'груз', fromPoint: 'точка погрузки', toPoint: 'точка выгрузки',
  loadDate: 'дата погрузки', loadWindow: 'окно погрузки', comment: 'комментарий', tonnage: 'тоннаж',
  truckType: 'тип ТС', startRate: 'стартовая ставка', mode: 'вид тендера',
  customer: 'заказчик', unloadDate: 'дата выгрузки', unloadWindow: 'окно выгрузки',
  consigneeName: 'грузополучатель', consigneeInn: 'ИНН грузополучателя',
  consigneeContact: 'контактное лицо', consigneePhone: 'телефоны на выгрузке', consigneeEmail: 'e-mail на выгрузке',
}

/** Ключи блока «заказчик + грузополучатель» — правится целиком, если хоть одно поле пришло */
const PARTY_KEYS = ['customer', 'unloadDate', 'unloadWindow', 'consigneeName', 'consigneeInn', 'consigneeContact', 'consigneePhone', 'consigneeEmail'] as const

/**
 * POST /api/requests/[id]/action — действия рабочего процесса.
 * Перевозчик: bid | withdraw | assign | approve-crew.
 * Сотрудник АЭМЗ (логист и администрация): extend | direct-offer | raise-rate | confirm | return | close | delete | edit | publish.
 * Победителя торгов никто не выбирает вручную: по окончании срока заявка
 * автоматически уходит минимальной ставке (src/lib/requests.ts → finalizeExpired).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser()
  if (auth instanceof NextResponse) return auth
  const viewer = viewerOf(auth)
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''

  if (action === 'award') {
    return NextResponse.json({
      error: 'Победитель определяется автоматически: по окончании приёма ставок заявка уходит перевозчику с минимальной ставкой',
    }, { status: 400 })
  }
  const role = ACTION_ROLE[action]
  if (!role) return NextResponse.json({ error: `Неизвестное действие: ${action || '—'}` }, { status: 400 })
  if (!roleAllows(role, auth.role)) return NextResponse.json({ error: 'Недостаточно прав для этого действия' }, { status: 403 })

  // итоги торгов по сроку подводятся до любого действия — ставка после срока не пройдёт
  await finalizeExpired()
  const visible = await loadRequestFor(id, viewer)
  if (!visible) return NextResponse.json({ error: 'Заявка не найдена' }, { status: 404 })

  // права (Task 111): действие выполняется только при включённом праве роли
  const permKey: PermKey | undefined = action === 'delete'
    ? (visible.status === 'DRAFT' ? 'draft:delete' : 'request:delete')
    : ACTION_PERM[action]
  if (permKey && !(await allowedFor(auth, permKey))) {
    return NextResponse.json({ error: permDenied(permKey) }, { status: 403 })
  }

  const me = auth.carrierId
  let liveType = action
  /** отложенные персональные уведомления (Task 69): создаются после успешной транзакции */
  let notes: { carrierId?: string | null; payload: NotifyPayload }[] = []

  try {
    await inTx(async (tx) => {
      notes = [] // при повторе транзакции не дублируем
      const r = await tx.request.findUnique({ where: { id } })
      if (!r) return fail('Заявка не найдена', 404)
      const now = new Date()
      const event = (type: string, message: string, carrierId: string | null = null) =>
        tx.event.create({ data: { requestId: id, type, message, carrierId } })

      switch (action) {
        // ------- перевозчик: ставка -------
        case 'bid': {
          const amt = Math.round(Number(body.amount))
          if (!Number.isFinite(amt) || amt <= 0 || amt > MAX_RATE) fail('Укажите ставку за тонну')
          if (r.status !== 'PUBLISHED') fail('Заявка недоступна для ставок')
          if (!r.deadline) fail('У заявки не задан срок приёма ставок — обратитесь к логисту')
          if (r.deadline! <= now) fail('Приём ставок по заявке завершён')
          const loadDay = parseRuDate(r.loadDate)
          const today = new Date(now)
          today.setHours(0, 0, 0, 0)
          if (loadDay && loadDay < today) fail(`Дата погрузки ${r.loadDate} прошла — ставки по заявке не принимаются`)
          const min = await minActiveBid(tx, id)
          if (r.mode === 'AUCTION') {
            const floor = min ?? r.startRate
            if (amt >= floor) fail(`Ставка должна быть ниже текущей лучшей (${money(floor)})`)
          } else if (amt > r.startRate) {
            // закрытый тендер: стартовая ставка — потолок цены, выше неё заявка не уходит
            fail(`Ставка не может быть выше стартовой (${money(r.startRate)})`)
          }
          // чью лучшую ставку перебили (для уведомления BID_OUTBID, Task 69)
          const prevBest = await tx.bid.findFirst({
            where: { requestId: id, withdrawn: false },
            orderBy: [{ amount: 'asc' }, { createdAt: 'asc' }],
            select: { carrierId: true },
          })
          const carrier = await tx.carrier.findUnique({ where: { id: me! }, select: { name: true } })
          await tx.bid.create({ data: { requestId: id, carrierId: me!, amount: amt } })
          // лучшая ставка — минимум активных ставок; считаем внутри транзакции, чтобы не «откатиться» вверх
          await tx.request.update({ where: { id }, data: { bestRate: min == null ? amt : Math.min(min, amt) } })
          await event('BID_PLACED', r.mode === 'CLOSED'
            ? `${carrier?.name ?? 'Перевозчик'}: подана закрытая ставка`
            : `${carrier?.name ?? 'Перевозчик'}: ставка ${money(amt)}`, me)
          notes.push({
            payload: {
              type: 'BID_PLACED',
              title: `Новая ставка · №${r.number}`,
              body: r.mode === 'CLOSED'
                ? `${carrier?.name ?? 'Перевозчик'}: подана закрытая ставка — ${r.fromPoint} → ${r.toPoint}`
                : `${carrier?.name ?? 'Перевозчик'}: ${money(amt)} — ${r.fromPoint} → ${r.toPoint}`,
              requestId: id,
            },
          })
          if (r.mode === 'AUCTION' && prevBest && prevBest.carrierId !== me) {
            notes.push({
              carrierId: prevBest.carrierId,
              payload: {
                type: 'BID_OUTBID',
                title: `Ставку перебили · №${r.number}`,
                body: `Новая лучшая ставка ${money(amt)} — ${r.fromPoint} → ${r.toPoint}. Можно предложить ниже, пока идёт приём ставок`,
                requestId: id,
              },
            })
          }
          break
        }

        // ------- перевозчик: добровольный выход из заявки (Task 52) -------
        case 'withdraw': {
          // согласованную заявку у победителя не забираем (правило платформы, Task 50)
          if (r.status !== 'PUBLISHED') fail('Выйти из заявки можно только пока идёт тендер — победитель уже определён')
          const active = await tx.bid.count({ where: { requestId: id, carrierId: me!, withdrawn: false } })
          if (!active) fail('Активной ставки на эту заявку нет — выходить не из чего')
          await tx.bid.updateMany({ where: { requestId: id, carrierId: me! }, data: { withdrawn: true } })
          await tx.request.update({ where: { id }, data: { bestRate: await minActiveBid(tx, id) } })
          const carrier = await tx.carrier.findUnique({ where: { id: me! }, select: { name: true } })
          await event('BID_WITHDRAWN', `${carrier?.name ?? 'Перевозчик'}: отозвал ставку и снялся с заявки`, me)
          break
        }

        // ------- логист: торги -------
        case 'extend': {
          if (r.status !== 'PUBLISHED') fail('Торги уже завершены')
          const base = r.deadline && r.deadline > now ? r.deadline : now
          await tx.request.update({ where: { id }, data: { deadline: new Date(base.getTime() + 2 * 3600_000) } })
          await event('DEADLINE_EXTENDED', 'Логист продлил приём ставок на 2 часа')
          break
        }

        case 'direct-offer': {
          if (r.status !== 'PUBLISHED') fail('Победитель уже определён — заявку нельзя забрать у победителя')
          const carrierId = typeof body.carrierId === 'string' ? body.carrierId : ''
          const carrier = carrierId ? await tx.carrier.findUnique({ where: { id: carrierId } }) : null
          if (!carrier) fail('Перевозчик не найден', 404)
          if (!carrier!.access) fail('У перевозчика закрыт доступ к площадке')
          // ставка рейса — та, на которую согласился сам перевозчик: его лучшая активная ставка,
          // а если он не торговался — стартовая. Чужая (меньшая) ставка ему не навязывается.
          const own = await tx.bid.findFirst({
            where: { requestId: id, carrierId, withdrawn: false },
            orderBy: [{ amount: 'asc' }, { createdAt: 'asc' }],
          })
          const rate = own?.amount ?? r.startRate
          const moved = await tx.request.updateMany({
            where: { id, status: 'PUBLISHED' },
            data: { status: 'AWARDED', winnerId: carrierId, bestRate: rate },
          })
          if (moved.count === 0) fail('Заявка уже передана перевозчику')
          await tx.bid.updateMany({ where: { requestId: id }, data: { isWinner: false } })
          if (own) await tx.bid.update({ where: { id: own.id }, data: { isWinner: true } })
          for (const l of await losingBidders(tx, id, carrierId)) {
            notes.push({ carrierId: l.carrierId, payload: lostNotice(r.number, l.amount, rate, id) })
          }
          await event('DIRECT_OFFER', `Заявка предложена напрямую: ${carrier!.name} — ${money(rate)}`, carrierId)
          await event('AUCTION_FINISHED', 'Приём ставок завершён — заявка передана перевозчику напрямую')
          notes.push({
            carrierId,
            payload: {
              type: 'WINNER_AWARDED',
              title: `Вам назначена заявка · №${r.number}`,
              body: `Ставка ${money(rate)} — ${r.fromPoint} → ${r.toPoint}. Укажите экипаж и подайте документы`,
              requestId: id,
            },
          })
          notes.push({
            payload: {
              type: 'AUCTION_FINISHED',
              title: `Итоги торгов · №${r.number}`,
              body: `Приём ставок завершён — заявка передана напрямую: ${carrier!.name}, ${money(rate)}`,
              requestId: id,
            },
          })
          liveType = 'WINNER_AWARDED'
          break
        }

        case 'raise-rate': {
          if (r.status !== 'PUBLISHED') fail('Поднять стартовую ставку можно только пока идёт приём ставок')
          const amt = Math.round(Number(body.amount))
          if (!Number.isFinite(amt) || amt <= r.startRate || amt > MAX_RATE) fail(`Новая ставка должна быть выше ${money(r.startRate)}`)
          await tx.request.update({ where: { id }, data: { startRate: amt } })
          await event('RATE_RAISED', `Стартовая ставка повышена до ${money(amt)}`)
          break
        }

        // ------- перевозчик-победитель: экипаж -------
        case 'assign':
        case 'approve-crew': {
          if (r.winnerId !== me) fail('Рейс закреплён за другим перевозчиком', 403)
          if (r.status !== 'AWARDED' && r.status !== 'DOCS_REVIEW') {
            fail('Экипаж можно менять, пока заявка у перевозчика — после передачи логисту состав зафиксирован')
          }
          // исполнитель по заявке (Task 109): перевозчик или экспедитор — выбор перевозчика;
          // не передан — сохраняем прежнее значение (null = работает роль компании)
          const executorRole = body.executorRole === undefined || body.executorRole === null || body.executorRole === ''
            ? r.executorRole
            : body.executorRole === 'FORWARDER'
              ? 'FORWARDER'
              : body.executorRole === 'CARRIER' ? 'CARRIER' : null
          if (body.executorRole !== undefined && body.executorRole !== null && body.executorRole !== '' && executorRole === null) {
            fail('Исполнитель по заявке — «перевозчик» или «экспедитор»')
          }
          // транспорт по заявке (Task 109): по умолчанию — транспорт в собственности
          const transportOwnership = body.transportOwnership === 'HIRED' || body.transportOwnership === 'LEASE'
            ? body.transportOwnership
            : 'OWNED'
          const crew = await validateCrew(tx, r, { driverId: body.driverId, truckId: body.truckId, trailerId: body.trailerId })
          if (typeof crew === 'string') return fail(crew)
          // нейропроверка водителя (единый справочник): окончательно утвердить экипаж
          // без проверки паспорта нейросетью нельзя (черновое указание — можно) —
          // экран «Проверка документов» → «Водители»
          if (action === 'approve-crew' && crew.driver.verifyStatus !== 'PASSED') {
            return fail(`Водитель ${crew.driver.fullName} не прошёл нейропроверку паспорта — проверьте его в разделе «Проверка документов» → «Водители» и повторите`)
          }
          await applyCrew(tx, r, crew)
          await tx.request.update({ where: { id }, data: { executorRole, transportOwnership } })
          const who = `${crew.driver.fullName}, ${crew.truck.brand} (${crew.truck.plate}) + ${crew.trailer.plate}`
          if (action === 'assign') await event('DRIVER_ASSIGNED', `Указаны водитель и ТС: ${who}`, me)
          else await event('CREW_APPROVED', `Экипаж утверждён агентом: ${who} — состав передан логисту`, me)
          if (executorRole && executorRole !== (r.executorRole ?? null)) {
            await event('EXECUTOR_SET', `Исполнитель по заявке: ${executorRole === 'FORWARDER' ? 'экспедитор' : 'перевозчик'}`, me)
          }
          if (transportOwnership !== r.transportOwnership) {
            await event('OWNERSHIP_SET', `Транспорт по заявке: ${transportOwnership === 'OWNED' ? 'в собственности' : transportOwnership === 'HIRED' ? 'наёмный' : 'аренда/лизинг'}`, me)
          }
          notes.push({
            payload: {
              type: 'CREW_ASSIGNED',
              title: `Экипаж ${action === 'assign' ? 'указан' : 'утверждён'} · №${r.number}`,
              body: `${who} — документы можно подавать на сверку`,
              requestId: id,
            },
          })
          break
        }

        // ------- логист: сверка -------
        case 'confirm': {
          if (r.status !== 'AT_LOGIST') fail('Подтвердить можно заявку в статусе «У логиста»')
          // нейропроверка водителя (единый справочник): сверка паспорта заявки считается
          // проверкой водителя (нейросеть уже прочитала паспорт и сверила со справочником);
          // без проверенного паспорта ни в заявке, ни в справочнике — подтвердить нельзя
          if (r.driverId) {
            const drv = await tx.driver.findUnique({ where: { id: r.driverId }, select: { id: true, fullName: true, verifyStatus: true } })
            if (drv && drv.verifyStatus !== 'PASSED') {
              const byRequest = await verifyDriverByRequestDocs(tx, id, drv.id, { login: auth.login, name: auth.name, role: auth.role })
              if (!byRequest) {
                return fail(`Водитель ${drv.fullName} не прошёл нейропроверку паспорта — проверьте его в разделе «Проверка документов» → «Водители» и повторите`)
              }
            }
          }
          // ЭДО (Task 76): рейс подтвердился — транспортная накладная доступна к подписанию
          // в разделе «Подписать ЭДО» (скан и реквизиты добираются там же, при чтении)
          const tripSeq = r.number.replace(/^Z-/, '')
          await tx.edoDocument.create({
            data: { requestId: id, kind: 'ETRN', party: 'CARRIER', number: `ЭТрН ${tripSeq}`, payload: '{}' },
          })
          await tx.request.update({
            where: { id },
            data: {
              status: 'CONFIRMED', passPackage: true, etrnStatus: 'SENT',
              ...(typeof body.comment === 'string' && body.comment.trim() ? { verifyComment: body.comment.trim().slice(0, 500) } : { verifyComment: null }),
            },
          })
          await event('DOCS_CONFIRMED', 'Документы сверены и подтверждены — рейс выполняется')
          await event('PASS_SENT', 'Пакет на пропуск сформирован из заявки — логист загружает на платформу порта')
          await event('ETRN_SENT', 'Транспортная накладная подготовлена — ждёт подписания сторонами')
          notes.push({
            carrierId: r.winnerId,
            payload: {
              type: 'DOCS_CONFIRMED',
              title: `Документы подтверждены · №${r.number}`,
              body: 'Логист сверил пакет — рейс выполняется: пропуск готовится, документы ждут подписания',
              requestId: id,
            },
          })
          break
        }

        case 'return': {
          if (r.status !== 'AT_LOGIST') fail('Вернуть агенту можно только заявку на сверке у логиста')
          const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : ''
          if (!reason) fail('Укажите причину возврата')
          const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 500) : ''
          await tx.request.update({
            where: { id },
            data: {
              status: 'AWARDED',
              verifyComment: [reason, comment].filter(Boolean).join('. ') || null,
            },
          })
          await event('RETURNED_TO_AGENT', `Возвращено агенту: ${[reason, comment].filter(Boolean).join('. ')}`)
          notes.push({
            carrierId: r.winnerId,
            payload: {
              type: 'DOCS_RETURNED',
              title: `Документы возвращены · №${r.number}`,
              body: `Причина: ${reason}. Исправьте пакет и подайте заново — та же заявка`,
              requestId: id,
            },
          })
          break
        }

        case 'close': {
          if (r.status !== 'CONFIRMED') fail('Закрыть можно подтверждённый рейс')
          // ЭТрН, отправленная через Диадок, живёт своим документооборотом: статус и подписи
          // берутся из Диадока, при закрытии рейса их не подменяем
          const viaDiadoc = await tx.edoDocument.count({ where: { requestId: id, kind: 'ETRN', diadocMessageId: { not: null } } })
          await tx.request.update({ where: { id }, data: { status: 'CLOSED', ...(viaDiadoc ? {} : { etrnStatus: 'SIGNED' }) } })
          // ЭДО (Task 76): рейс закрыт — накладная подписана обеими сторонами,
          // акт оказанных услуг добирается автоматически в разделе «Подписать ЭДО»
          // без Диадока подписи нет — ставим отметку «закрыто без ЭДО» только недостающей стороне,
          // не выдаём её за КЭП и не затираем тех, кто уже отметил подписание в разделе ЭДО
          const mark = diadocEnabled()
            ? 'отметка при закрытии рейса (ЭТрН не отправлялась в Диадок)'
            : 'отметка при закрытии рейса (Диадок не подключён)'
          await tx.edoDocument.updateMany({
            where: { requestId: id, kind: 'ETRN', diadocMessageId: null, aemzSigned: false },
            data: { aemzSigned: true, aemzSignedAt: now, aemzSigner: mark },
          })
          await tx.edoDocument.updateMany({
            where: { requestId: id, kind: 'ETRN', diadocMessageId: null, partySigned: false },
            data: { partySigned: true, partySignedAt: now, partySigner: mark },
          })
          await event('TRIP_CLOSED', 'Рейс закрыт: данные в реестре, отчёты сходятся с бухгалтерией')
          notes.push({
            carrierId: r.winnerId,
            payload: {
              type: 'TRIP_CLOSED',
              title: `Рейс закрыт · №${r.number}`,
              body: `${r.fromPoint} → ${r.toPoint} — рейс выполнен и закрыт, заявка завершена`,
              requestId: id,
            },
          })
          break
        }

        // ------- логист: карантин заявки (единый статус раздела) -------
        case 'quarantine': {
          if (r.status === 'QUARANTINE') fail('Заявка уже в карантине')
          if (r.status === 'CLOSED' || r.status === 'DELETED') fail('Завершённую или удалённую заявку в карантин не помещают')
          const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : ''
          if (!reason) fail('Укажите причину карантина — она попадёт в журнал и уведомление')
          await tx.request.update({
            where: { id },
            data: {
              status: 'QUARANTINE',
              statusBeforeQuarantine: r.status,
              quarantineReason: reason,
              quarantinedAt: now,
              quarantinedBy: auth.name,
            },
          })
          await event('REQUEST_QUARANTINED', `Заявка помещена в карантин: ${reason}`)
          if (r.winnerId) {
            notes.push({
              carrierId: r.winnerId,
              payload: {
                type: 'REQUEST_QUARANTINED',
                title: `Заявка приостановлена · №${r.number}`,
                body: `Заявка временно в карантине: ${reason}. Работа по ней приостановлена до решения логиста`,
                requestId: id,
              },
            })
          }
          liveType = 'REQUEST_QUARANTINED'
          break
        }

        case 'unquarantine': {
          if (r.status !== 'QUARANTINE') fail('Вернуть из карантина можно только заявку в карантине')
          // возвращаем ровно тот статус, в котором заявка была до карантина; неизвестное значение — на площадку
          const back = r.statusBeforeQuarantine && ['DRAFT', 'PUBLISHED', 'AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'CONFIRMED'].includes(r.statusBeforeQuarantine)
            ? r.statusBeforeQuarantine
            : 'PUBLISHED'
          await tx.request.update({
            where: { id },
            data: {
              status: back,
              statusBeforeQuarantine: null,
              quarantineReason: null,
              quarantinedAt: null,
              quarantinedBy: null,
            },
          })
          await event('REQUEST_RELEASED', `Заявка возвращена из карантина в статус «${back}»`)
          if (r.winnerId) {
            notes.push({
              carrierId: r.winnerId,
              payload: {
                type: 'REQUEST_RELEASED',
                title: `Заявка возвращена в работу · №${r.number}`,
                body: `Карантин снят — заявка снова в работе (${r.fromPoint} → ${r.toPoint})`,
                requestId: id,
              },
            })
          }
          liveType = 'REQUEST_RELEASED'
          break
        }

        // ------- логист: удаление текущей заявки (Task 65, RBAC: delete_current_orders) -------
        case 'delete': {
          if (r.status === 'CONFIRMED' || r.status === 'CLOSED') {
            fail('Завершённые рейсы удалять нельзя — они уже в реестре рейсов и отчётах для бухгалтерии')
          }
          if (r.status === 'DELETED') fail('Заявка уже удалена')
          // КАРАНТИН (директива: «когда заявка в карантине, то можно только
          // тогда удалить»): черновик — набросок, его чистят свободно; живая
          // заявка удаляется только из карантина — сначала карантин с причиной
          if (r.status !== 'DRAFT' && r.status !== 'QUARANTINE') {
            fail('Удаление доступно только из карантина: сначала поместите заявку в карантин с причиной (кнопка «Карантин»), затем удаляйте')
          }
          // уведомим всех, кто участвовал: победитель и активные ставки (Task 69)
          const participants = await tx.bid.findMany({
            where: { requestId: id, withdrawn: false },
            select: { carrierId: true },
          })
          const notifiedCarriers = new Set<string>(participants.map((p) => p.carrierId))
          if (r.winnerId) notifiedCarriers.add(r.winnerId)
          await tx.request.update({ where: { id }, data: { status: 'DELETED' } })
          await event('REQUEST_DELETED', `Заявка удалена логистом ${auth.name} — с площадки снята, ставки остановлены`)
          for (const carrierId of notifiedCarriers) {
            notes.push({
              carrierId,
              payload: {
                type: 'REQUEST_DELETED',
                title: `Заявка удалена · №${r.number}`,
                body: `Логист снял заявку ${r.fromPoint} → ${r.toPoint} с площадки — участие в ней больше не требуется`,
                requestId: id,
              },
            })
          }
          liveType = 'REQUEST_DELETED'
          break
        }

        // ------- логист: публикация черновика на площадке -------
        case 'publish': {
          if (r.status !== 'DRAFT') fail('Опубликовать можно только черновик')
          const h = Number(body.deadlineHours)
          if (!Number.isFinite(h) || h <= 0 || h > MAX_DEADLINE_HOURS) fail(`Срок приёма ставок — от 1 часа до ${MAX_DEADLINE_HOURS / 24} дней`)
          let startRate = r.startRate
          if (body.startRate != null && body.startRate !== '') {
            const s = Math.round(Number(body.startRate))
            if (!Number.isFinite(s) || s <= 0 || s > MAX_RATE) fail('Стартовая ставка — положительное число, ₽/т')
            startRate = s
          }
          if (!(startRate > 0)) fail('Укажите стартовую ставку — без неё заявку не опубликовать')
          const load = parseRuDate(r.loadDate)
          const today = new Date(now)
          today.setHours(0, 0, 0, 0)
          if (!load) fail('Укажите дату погрузки в черновике — без неё заявку не опубликовать')
          if (load! < today) fail(`Дата погрузки ${r.loadDate} уже прошла — измените её в черновике`)
          // старые ставки (отозванные) в новых торгах не участвуют
          await tx.bid.updateMany({ where: { requestId: id }, data: { withdrawn: true, isWinner: false } })
          await tx.request.update({
            where: { id },
            data: { status: 'PUBLISHED', startRate, bestRate: null, deadline: new Date(now.getTime() + h * 3600_000) },
          })
          await event('REQUEST_PUBLISHED', `Черновик опубликован на площадке: стартовая ставка ${money(startRate)}, приём ставок ${h} ч`)
          liveType = 'REQUEST_PUBLISHED'
          break
        }

        // ------- логист: редактирование заявки до начала работы (реестр заявок, черновики) -------
        case 'edit': {
          if (r.status !== 'PUBLISHED' && r.status !== 'DRAFT') fail('Редактировать можно только черновики и заявки, ещё не ушедшие в работу')
          const patch: Record<string, unknown> = {}
          // груз и точки — только из справочников
          if (typeof body.cargoTypeId === 'string' && body.cargoTypeId) {
            const cargoType = await tx.cargoType.findUnique({ where: { id: body.cargoTypeId } })
            if (!cargoType) fail('Выбранный груз не найден в справочнике грузов')
            patch.cargoTypeId = cargoType!.id
            patch.cargo = cargoType!.name
          }
          for (const key of ['fromPoint', 'toPoint'] as const) {
            const raw = body[key]
            if (typeof raw !== 'string' || !raw.trim()) continue
            // точное совпадение со справочником — справочное значение, иначе свободный адрес как есть
            const point = normalizePoint(raw)
            if (!point) continue
            patch[key] = point
          }
          if (r.status === 'DRAFT' && (body.mode === 'AUCTION' || body.mode === 'CLOSED')) patch.mode = body.mode
          if (typeof body.loadDate === 'string' && body.loadDate.trim() && body.loadDate.trim() !== r.loadDate) {
            const d = parseRuDate(body.loadDate.trim())
            if (!d) fail('Дата погрузки — в формате ДД.ММ.ГГГГ')
            const today = new Date(now)
            today.setHours(0, 0, 0, 0)
            if (d! < today) fail('Дата погрузки уже прошла')
            patch.loadDate = body.loadDate.trim()
          }
          if (typeof body.loadWindow === 'string' && body.loadWindow.trim()) patch.loadWindow = body.loadWindow.trim().slice(0, 40)
          if (typeof body.comment === 'string') patch.comment = body.comment.trim().slice(0, 1000)
          // заказчик и грузополучатель: блок правится целиком (форма присылает все поля);
          // выгрузка сверяется с итоговой датой погрузки — новой, если её тоже правят
          if (PARTY_KEYS.some((k) => k in body)) {
            const effectiveLoad = typeof body.loadDate === 'string' && body.loadDate.trim() ? body.loadDate : r.loadDate
            const party = parsePartyFields({ ...body, loadDate: effectiveLoad })
            if ('error' in party) fail(party.error)
            else Object.assign(patch, party.fields)
          }
          if (body.tonnage != null && body.tonnage !== '') {
            const t = Number(body.tonnage)
            if (!Number.isFinite(t) || t <= 0 || t > 200) fail('Тоннаж — число от 0 до 200 т')
            patch.tonnage = t
          }
          if (typeof body.truckType === 'string' && body.truckType.trim() && body.truckType.trim() !== r.truckType) {
            if (!TRUCK_TYPES.includes(body.truckType.trim())) fail(`Тип ТС — ${TRUCK_TYPES.join(' или ')}`)
            if (auth.role === 'logist' && !scopeAllows(auth.transportScope, body.truckType.trim())) {
              fail(`Тип ТС «${body.truckType.trim()}» вне вашей специализации`)
            }
            patch.truckType = body.truckType.trim()
          }
          if (body.startRate != null && body.startRate !== '') {
            const s = Number(body.startRate)
            if (!Number.isFinite(s) || s <= 0 || s > MAX_RATE) fail('Стартовая ставка — положительное число, ₽/т')
            patch.startRate = Math.round(s)
          }
          // форма присылает все поля — неизменённые не считаем правкой
          for (const k of Object.keys(patch)) if (patch[k] === (r as Record<string, unknown>)[k]) delete patch[k]
          if (Object.keys(patch).length === 0) fail('Нет изменений для сохранения')
          // ставки сделаны под условия заявки: пока они есть, условия не меняются —
          // иначе ставка за рейс в Сочи молча стала бы ставкой за другой маршрут или тоннаж
          if (r.status === 'PUBLISHED' && Object.keys(patch).some((k) => k !== 'comment')) {
            const bids = await tx.bid.count({ where: { requestId: id, withdrawn: false } })
            if (bids > 0) {
              fail('По заявке уже есть ставки — маршрут, груз, тоннаж, дату и ставку менять нельзя. Можно поправить комментарий, продлить приём или повысить ставку; для других условий удалите заявку и опубликуйте новую')
            }
          }
          await tx.request.update({ where: { id }, data: patch })
          const changed = [...new Set(Object.keys(patch).map((k) => EDIT_FIELD_LABEL[k] ?? k))].join(', ')
          await event('REQUEST_UPDATED', `Заявка отредактирована логистом ${auth.name}: ${changed}`)
          break
        }
      }
    })
  } catch (e) {
    if (e instanceof ActionError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('action error', action, e)
    // журнал платформы (Task 76): сбой действия — ошибка в журнале у логиста
    await plogError('api/requests/action', e, {
      type: 'ACTION_FAILED', source: 'api/requests/action',
      actor: { login: auth.login, name: auth.name, role: auth.role },
      requestId: id, requestNumber: visible.number,
      message: `Сбой действия «${action}» — №${visible.number}`,
    })
    return NextResponse.json({ error: 'Внутренняя ошибка действия — повторите' }, { status: 500 })
  }

  // журнал событий платформы (Task 76): выполненное действие — с актёром и номером заявки
  const fresh = await loadRequestFor(id, viewer)
  // архив платформы: удалённая заявка уходит снимком (карточка, ставки, документы, файлы,
  // события, экипаж именами) — просмотр по выданному доступу; сбой архива не отменяет удаление
  if (action === 'delete') {
    try {
      await snapshotRequest(id, { login: auth.login, name: auth.name, role: auth.role }, typeof body.reason === 'string' ? body.reason.slice(0, 500) : null)
    } catch (err) {
      console.error('archive snapshot (request) failed', err)
      await plogError('api/requests/action', err, {
        type: 'ARCHIVE_FAILED', source: 'lib/archive',
        actor: { login: auth.login, name: auth.name, role: auth.role },
        requestId: id, requestNumber: visible.number,
        message: `Не удалось заархивировать заявку №${visible.number} перед удалением`,
      })
    }
  }
  await plog({
    type: ACTION_LOG_TYPE[action] ?? action.toUpperCase(), source: 'api/requests/action',
    actor: { login: auth.login, name: auth.name, role: auth.role },
    requestId: id, requestNumber: visible.number, carrierName: visible.winner?.name ?? null,
    objectType: 'request', objectId: id,
    before: visible.status, after: fresh?.status ?? null,
    message: actionLogMessage(action, auth.name, visible.number, body, visible.winner?.name ?? null),
  })

  // персональные уведомления (Task 69) — после успешной транзакции, вне её
  for (const n of notes) {
    try {
      if (n.carrierId) await notifyCarrier(n.carrierId, n.payload)
      else await notifyLogists(n.payload)
    } catch (err) {
      console.error('notification error', n.payload.type, err)
    }
  }

  notifyLive({ type: liveType, requestId: id })
  if (!fresh) return NextResponse.json({ ok: true })
  return NextResponse.json({ request: toRequestDTO(fresh, viewer) })
}
