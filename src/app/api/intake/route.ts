import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { db as kdb } from '@/lib/kontur/db'
import { BASE_POINT } from '@/lib/kontur/planner'
import { requireUser, type SessionUser } from '@/lib/auth'
import { allowedFor, permDenied } from '@/lib/permissions'
import { notifyLive } from '@/lib/notify'
import { plog } from '@/lib/platform-log'

export const dynamic = 'force-dynamic'

// «АЭМЗ поток» — входящие заявки до распределения по линиям работы.
// В будущем их присылает 1С (кнопка «Передать заявку на АЭМЗ поток»);
// интеграция отложена, поэтому пока заявки заводятся вручную и демо-приёмом
// («Демо из 1С»). Распределение — POST /api/intake/[id].

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Следующий номер заявки потока: максимум числовой части P-N + 1 */
async function nextNumber(): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number | null }[]>`
    SELECT MAX(CAST(SUBSTR(number, 3) AS INTEGER)) AS n FROM "IntakeRequest" WHERE number LIKE 'P-%'`
  const max = Number(rows[0]?.n ?? 0)
  return (Number.isFinite(max) ? max : 0) + 1
}

const actorOf = (u: SessionUser) => ({ login: u.login, name: u.name, role: u.role })

/** GET /api/intake — список заявок потока: сначала ждут распределения, затем распределённые.
 *  Для распределённых — номер целевого объекта (черновик Z-… или заказ), чтобы
 *  реестр сразу показывал, куда заявка ушла.
 *  Заявки потока — ОБЩАЯ ОЧЕРЕДЬ на распределение (кто первый, тот и распределяет):
 *  закрепления за логистом здесь нет и быть не может — «закреплён человек» в этом
 *  разделе читалось бы как назначенный водитель, а это уже собственный транспорт.
 *  Изоляция профилей действует на заявки ATI.SU (AtiDeal), не на поток. Плюс
 *  закреплённая точка профиля — якорь потока (расчёт «до точки»), по умолчанию
 *  база АЭМЗ. */
export async function GET() {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const rows = await db.intakeRequest.findMany({ orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] })
  // метки целевых объектов: черновики (Request) и заказы собственного парка (DispatchOrder)
  const attractedIds = rows.filter((r) => r.status === 'attracted' && r.targetId).map((r) => r.targetId!)
  const ownIds = rows.filter((r) => r.status === 'own' && r.targetId).map((r) => r.targetId!)
  const [requestRows, orderRows] = await Promise.all([
    attractedIds.length
      ? db.request.findMany({ where: { id: { in: attractedIds } }, select: { id: true, number: true } })
      : Promise.resolve([]),
    ownIds.length
      ? kdb.order.findMany({ where: { id: { in: ownIds } }, select: { id: true, number: true } })
      : Promise.resolve([]),
  ])
  const labelById = new Map<string, string>()
  for (const r of requestRows) labelById.set(r.id, r.number)
  for (const o of orderRows) labelById.set(o.id, o.number)

  // закреплённая точка профиля — якорь «АЭМЗ потока»: к ней платформа считает
  // расстояния заявок (по умолчанию — база АЭМЗ)
  let basePoint = BASE_POINT
  try {
    const profile = await db.profile.findUnique({ where: { userId: auth.id }, select: { pinnedPoint: true } })
    if (profile?.pinnedPoint) basePoint = profile.pinnedPoint
  } catch {
    // профиля нет — база АЭМЗ
  }

  return NextResponse.json({
    basePoint,
    intake: rows.map((r) => ({ ...r, targetNumber: r.targetId ? labelById.get(r.targetId) ?? null : null })),
  })
}

/** Демо-заявка «из 1С»: случайные, но правдоподобные данные — как будто
 *  грузовладелец нажал в 1С «Передать заявку на АЭМЗ поток». Погрузка —
 *  почти всегда завод АЭМЗ (Абинск): «не на заводе» — редкий случай;
 *  выгрузка — города заказчиков металла (центр и юг) */
function demoIntake(): { customer: string; cargo: string; tonnage: number; fromPoint: string; toPoint: string; truckType: string; rate: number } {
  const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
  const customers = ['Абинский ЭМЗ', 'Кузнечный завод «Тяжмаш»', 'Агрокомплекс Ростов', 'Металлоторг', 'Юг-Полимер', 'Крымский консервный завод']
  const cargoes = ['Металлоконструкции', 'Лист стальной', 'Арматура', 'Оборудование', 'Трубы ВГП', 'Кабель на барабанах']
  // выгрузка — куда уходит проданный металл (заказчики: центр и юг)
  const destinations = ['Москва', 'Подольск', 'Орёл', 'Курск', 'Воронеж', 'Ростов-на-Дону', 'Краснодар', 'Новороссийск', 'Ставрополь', 'Волгоград', 'Нижний Новгород', 'Санкт-Петербург']
  // редкая погрузка «не на заводе»: площадки рядом с Абинском
  const rareOrigins = ['Афипский', 'Ильский', 'Аксай']
  // погрузка на заводе АЭМЗ — 9 заявок из 10
  const from = Math.random() < 0.9 ? 'АЭМЗ (Абинск)' : pick(rareOrigins)
  const to = pick(destinations)
  return {
    customer: pick(customers),
    cargo: pick(cargoes),
    tonnage: Math.round((8 + Math.random() * 22) * 10) / 10,
    fromPoint: from,
    toPoint: to,
    truckType: pick(['Тент', 'Борт']),
    rate: Math.round((1500 + Math.random() * 2500) / 10) * 10,
  }
}

/** POST /api/intake — завести заявку в поток: вручную (форма логиста) или демо-приёмом «из 1С».
 *  Заявки потока — общая очередь: поля ownerId/ownerName не заполняются (см. GET). */
export async function POST(req: NextRequest) {
  const auth = await requireUser('logist', 'admin')
  if (auth instanceof NextResponse) return auth
  if (!(await allowedFor(auth, 'section:intake'))) {
    return NextResponse.json({ error: permDenied('section:intake') }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Некорректный JSON' }, { status: 400 })

  const demo = body.demo === true
  // ручная заявка: поля проверяем; демо — генерируем сами
  const data = demo ? demoIntake() : {
    customer: str(body.customer, 200),
    cargo: str(body.cargo, 120),
    tonnage: Number(body.tonnage ?? 0),
    fromPoint: str(body.fromPoint, 200),
    toPoint: str(body.toPoint, 200),
    truckType: str(body.truckType, 40) || 'Тент',
    rate: body.rate == null || body.rate === '' ? null : Number(body.rate),
  }
  if (!demo) {
    if (!data.customer) return NextResponse.json({ error: 'Укажите заказчика' }, { status: 400 })
    if (!data.cargo) return NextResponse.json({ error: 'Укажите груз' }, { status: 400 })
    if (!data.fromPoint) return NextResponse.json({ error: 'Укажите точку погрузки' }, { status: 400 })
    if (!data.toPoint) return NextResponse.json({ error: 'Укажите точку выгрузки' }, { status: 400 })
    if (!Number.isFinite(data.tonnage) || data.tonnage < 0 || data.tonnage > 200) {
      return NextResponse.json({ error: 'Тоннаж — число от 0 до 200 т' }, { status: 400 })
    }
    if (data.rate != null && (!Number.isFinite(data.rate) || data.rate <= 0)) {
      return NextResponse.json({ error: 'Ставка — положительное число, ₽/т' }, { status: 400 })
    }
  }

  const loadDate = str(body.loadDate, 20) || ''
  const loadWindow = str(body.loadWindow, 40) || ''
  const comment = str(body.comment, 1000) || ''
  const manualNumber = str(body.number, 40)
  // контакт менеджера-контрагента (реестры/ввод логиста) и источник поиска
  // обратного рейса: ati-board — внутренняя площадка, ati-market — открытая биржа
  const managerName = demo ? null : str(body.managerName, 120) || null
  const managerPhone = demo ? null : str(body.managerPhone, 60) || null
  const managerEmail = demo ? null : str(body.managerEmail, 120) || null
  const searchSourceRaw = demo ? '' : str(body.searchSource, 20)
  const searchSource = searchSourceRaw === 'ati-board' || searchSourceRaw === 'ati-market' ? searchSourceRaw : ''

  // номер: P-N (или ручной — уникален); при коллизии пробуем следующий
  for (let attempt = 0; attempt < 5; attempt++) {
    const auto = `P-${(await nextNumber()) + attempt}`
    const number = attempt === 0 && manualNumber ? manualNumber : auto
    try {
      const row = await db.intakeRequest.create({
        data: {
          number,
          customer: data.customer,
          cargo: data.cargo,
          tonnage: data.tonnage,
          truckType: data.truckType,
          fromPoint: data.fromPoint,
          toPoint: data.toPoint,
          loadDate,
          loadWindow,
          comment,
          rate: data.rate ?? null,
          source: demo ? 'demo' : (searchSource || 'manual'),
          managerName,
          managerPhone,
          managerEmail,
          // заявка потока — общая очередь на распределение: закрепления за
          // логистом нет («закреплён человек» = собственный транспорт, не поток)
          ownerId: null,
          ownerName: null,
        },
      })
      notifyLive({ type: 'INTAKE_CREATED' })
      await plog({
        type: 'INTAKE_CREATED',
        source: 'api/intake',
        actor: actorOf(auth),
        message: demo
          ? `Демо-приём «из 1С»: заявка №${row.number} ${row.fromPoint} → ${row.toPoint} (${row.cargo}) ждёт распределения`
          : `Заявка №${row.number} ${row.fromPoint} → ${row.toPoint} (${row.cargo}) заведена в «АЭМЗ поток»`,
      })
      return NextResponse.json({ intake: row }, { status: 201 })
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'P2002') continue // номер занят — пробуем следующий
      console.error('intake create error', e)
      return NextResponse.json({ error: 'Не удалось завести заявку' }, { status: 500 })
    }
  }
  return NextResponse.json({ error: 'Не удалось выдать номер заявки — повторите' }, { status: 409 })
}
