#!/usr/bin/env bun
/**
 * НАПОЛНЕНИЕ СТЕНДА демо-данными — чтобы разделы не были пустыми:
 *
 *   1. Справочник (привлечённый транспорт): карточки водителей/тягачей/прицепов
 *      заполняются реальными реквизитами + сканы (паспорт, СТС, техосмотр) —
 *      генерирует scripts/gen_demo_scans.py в scripts/seed-photos/.
 *   2. «Проверка документов»: заявкам назначаются экипажи и документы —
 *      кнопка «Папка для пропуска» (ZIP) получает содержимое.
 *   3. «АЭМЗ поток»: очередь заявок 1С (pending + распределённые).
 *   4. Собственный парк: водители/техника + рейсы по дням 18–23.12
 *      (завершённые, «в пути», «назначен»), один тягач в ремонте.
 *   5. «Архив»: демо-перевозка «ЮгТрансАвто» (водитель, тягач, прицеп с
 *      сканами) и заявка Z-2398 уходят в архив штатными снимками
 *      (lib/archive.ts), сами записи удаляются — как при реальном удалении.
 *
 * Идемпотентно: фото демо — id «seedph-*», свой парк — явные id own-*
 * (перезапись), очередь потока — P-* (перезапись), архив — дубликаты
 * снимков тихо пропускаются. Запуск:
 *
 *   DATABASE_URL=file:/home/z/my-project/logistiksite/db/custom.db \
 *     bun scripts/seed-demo.ts
 */
import { PrismaClient } from '@prisma/client'
import { PrismaClient as KonturPrisma } from '../src/generated/kontur-client'
import { snapshotDirectoryKind, snapshotRequest } from '../src/lib/archive'
import { ORDER_TN_DEMO } from '../src/lib/kontur/order-tn-demo'
import * as fs from 'node:fs'
import * as path from 'node:path'

const db = new PrismaClient()
const kdb = new KonturPrisma()

const HERE = path.dirname(new URL(import.meta.url).pathname)
const PHOTOS = path.join(HERE, 'seed-photos')

/** JPEG → dataUri */
function dataUri(name: string): string {
  const bytes = fs.readFileSync(path.join(PHOTOS, `${name}.jpg`))
  return `data:image/jpeg;base64,${bytes.toString('base64')}`
}

// ————————————————————————— данные демо-справочника —————————————————————————

interface DriverSeed {
  id: string
  fullName: string
  birthDate: string
  passport: string
  issuedBy: string
  issuedDate: string
  code: string
  address: string
  birthPlace: string
  phone: string
  licenseUntil: string
}

const DRIVERS: DriverSeed[] = [
  { id: 'cmxwrvkvm0001qdr0sowsz1r3', fullName: 'Пахомов Игорь Витальевич', birthDate: '14.05.1985', passport: '03 15 №782451', issuedBy: 'Отделом УФМС России по Краснодарскому краю в г. Абинске', issuedDate: '20.06.2015', code: '231-028', address: '353320, Краснодарский край, г. Абинск, ул. Мира, 41, кв. 12', birthPlace: 'г. Абинск Краснодарского края', phone: '+7 918 355-12-04', licenseUntil: '11.10.2028' },
  { id: 'cmxwrvkvm0002qdr02dzug2s9', fullName: 'Рябцев Михаил Андреевич', birthDate: '02.11.1979', passport: '03 16 №914203', issuedBy: 'ОУФМС России по Краснодарскому краю', issuedDate: '04.02.2016', code: '231-031', address: '350000, г. Краснодар, ул. Северная, 305, кв. 44', birthPlace: 'г. Краснодар', phone: '+7 961 522-77-19', licenseUntil: '02.03.2027' },
  { id: 'cmxwrvkvm0003qdr0moz2vc3z', fullName: 'Гладких Валерий Романович', birthDate: '27.02.1991', passport: '03 17 №228774', issuedBy: 'ТП №14 ОУФМС по Краснодарскому краю', issuedDate: '18.09.2017', code: '231-045', address: '352900, г. Армавир, ул. Комсомольская, 8', birthPlace: 'г. Армавир', phone: '+7 988 411-90-52', licenseUntil: '27.05.2029' },
  { id: 'cmxwrvkvo0009qdr0kydrjswz', fullName: 'Терёхин Денис Валерьевич', birthDate: '19.09.1983', passport: '03 14 №651298', issuedBy: 'Отделом УФМС России по Ростовской области', issuedDate: '30.03.2014', code: '612-019', address: '344011, г. Ростов-на-Дону, пр. Сельмаш, 22', birthPlace: 'г. Ростов-на-Дону', phone: '+7 929 830-44-16', licenseUntil: '19.12.2027' },
  { id: 'cmxwrvkvo000aqdr0ui1f1sjo', fullName: 'Луговой Степан Григорьевич', birthDate: '05.06.1988', passport: '03 18 №330541', issuedBy: 'ОУФМС России по Краснодарскому краю', issuedDate: '12.07.2018', code: '231-052', address: '353460, г. Горячий Ключ, ул. Ленина, 77', birthPlace: 'г. Горячий Ключ', phone: '+7 903 688-25-43', licenseUntil: '05.08.2028' },
  { id: 'cmxwrvkvq000eqdr0s4sbgckw', fullName: 'Шевцов Николай Иванович', birthDate: '23.12.1976', passport: '03 12 №182330', issuedBy: 'ОВД г. Таганрога, Ростовская область', issuedDate: '25.01.2012', code: '612-101', address: '347900, г. Таганрог, ул. Фрунзе, 15', birthPlace: 'г. Таганрог', phone: '+7 928 105-63-88', licenseUntil: '23.01.2026' },
  { id: 'cmxwrvkvq000fqdr0xvuc3yti', fullName: 'Примак Ольга Сергеевна', birthDate: '30.07.1990', passport: '03 19 №404618', issuedBy: 'Отделом УФМС по Краснодарскому краю', issuedDate: '09.10.2019', code: '231-063', address: '350015, г. Краснодар, ул. Ставропольская, 149', birthPlace: 'г. Краснодар', phone: '+7 917 940-11-27', licenseUntil: '30.09.2030' },
  { id: 'cmxwrvkvt000jqdr0t5fyu1bl', fullName: 'Фомин Аркадий Германович', birthDate: '11.03.1975', passport: '03 11 №550827', issuedBy: 'ОУФМС России по Краснодарскому краю', issuedDate: '16.05.2011', code: '231-007', address: '353320, г. Абинск, ул. Интернациональная, 4', birthPlace: 'г. Абинск', phone: '+7 918 200-18-95', licenseUntil: '11.04.2026' },
]

interface TruckSeed { id: string; plate: string; vin: string; sts: string; color: string; techTill: string }
const TRUCKS: TruckSeed[] = [
  { id: 'cmxwrvkvm0004qdr0hhzhspc4', plate: 'УТ 52714 23', vin: 'XTC5490J1F1234567', sts: '23 АВ 456219', color: 'белый', techTill: '18.02.2027' },
  { id: 'cmxwrvkvm0005qdr04mxgjj7k', plate: 'УТ 64802 23', vin: 'WMA06XZZ8MP123456', sts: '23 АВ 771304', color: 'серый', techTill: '03.04.2027' },
  { id: 'cmxwrvkvo000bqdr0mtphxm3i', plate: 'ЕК 39165 23', vin: 'YV2RT40A0FA123456', sts: '61 ВС 209518', color: 'красный', techTill: '22.06.2027' },
  { id: 'cmxwrvkvq000gqdr0esz39id2', plate: 'ОР 41293 23', vin: 'YS2R4X2000551234', sts: '61 ВС 330214', color: 'синий', techTill: '11.09.2027' },
  { id: 'cmxwrvkvt000kqdr04nr034qk', plate: 'ВМ 51937 23', vin: 'Y3M5440J0AM123456', sts: '23 АВ 118325', color: 'белый', techTill: '30.05.2027' },
]

interface TrailerSeed { id: string; plate: string; brand: string; sts: string; color: string; techTill: string }
const TRAILERS: TrailerSeed[] = [
  { id: 'cmxwrvkvm0006qdr05i9r7nd5', plate: 'МВ 21154 23', brand: 'МАЗ 975830', sts: '23 АЕ 221145', color: 'серебристый', techTill: '14.03.2027' },
  { id: 'cmxwrvkvm0007qdr0i5gdorih', plate: 'МВ 62297 23', brand: 'Schmitz S.KO', sts: '23 АЕ 880431', color: 'серебристый', techTill: '09.11.2027' },
  { id: 'cmxwrvkvo000cqdr03pxi8xbh', plate: 'АК 15682 23', brand: 'НефАЗ 93341', sts: '61 АЕ 130290', color: 'серебристый', techTill: '27.07.2027' },
  { id: 'cmxwrvkvq000hqdr0ixvm36cv', plate: 'АЕ 70831 23', brand: 'Kässbohrer', sts: '61 АЕ 455812', color: 'серебристый', techTill: '05.10.2027' },
  { id: 'cmxwrvkvt000lqdr06n7zg9q9', plate: 'АТ 54206 23', brand: 'Kögel Cargo', sts: '23 АЕ 640778', color: 'серебристый', techTill: '21.08.2027' },
]

// ————————————————————————— 0. реальные id справочника —————————————————————

/**
 * Стенд может быть налит prisma/seed.ts (свежие id) или достаться от старой
 * сборки (id из прошлой базы). Карточки ищем по устойчивым полям — ФИО водителя
 * и госномер техники: наполнение работает на любом стенде. Ключи сканов
 * (имена файлов seed-photos) остаются «старыми» id — это только имена файлов.
 */
const driverIdOf = new Map<string, string>() // seedKey → реальный id
const truckIdOf = new Map<string, string>()
const trailerIdOf = new Map<string, string>()

async function resolveIds(): Promise<void> {
  for (const d of DRIVERS) {
    const row = await db.driver.findFirst({ where: { fullName: d.fullName }, select: { id: true } })
    if (row) driverIdOf.set(d.id, row.id)
    else console.warn(`   ! водитель «${d.fullName}» не найден — карточка пропущена`)
  }
  for (const t of TRUCKS) {
    const row = await db.truck.findFirst({ where: { plate: t.plate }, select: { id: true } })
    if (row) truckIdOf.set(t.id, row.id)
    else console.warn(`   ! тягач ${t.plate} не найден — карточка пропущена`)
  }
  for (const t of TRAILERS) {
    const row = await db.trailer.findFirst({ where: { plate: t.plate }, select: { id: true } })
    if (row) trailerIdOf.set(t.id, row.id)
    else console.warn(`   ! прицеп ${t.plate} не найден — карточка пропущена`)
  }
}

/** демо-архив: перевозка «ЮгТрансАвто» — уходит в архив и удаляется */
const ARCH = {
  carrierId: 'arch-carrier-1',
  carrierName: 'ООО «ЮгТрансАвто»',
  driverId: 'arch-drv-1',
  truckId: 'arch-truck-1',
  trailerId: 'arch-trailer-1',
  requestId: 'arch-req-1',
}

// ————————————————————————— 1. фото справочника —————————————————————————

async function seedPhotos(): Promise<number> {
  // идемпотентность: прежние демо-фото убираем, сканы перечитываем
  await db.directoryPhoto.deleteMany({ where: { id: { startsWith: 'seedph-' } } })
  const jobs: Promise<unknown>[] = []
  let n = 0
  const push = (kind: 'driver' | 'truck' | 'trailer', refId: string, label: string, fileName: string, image: string): void => {
    n++
    jobs.push(db.directoryPhoto.create({
      data: { id: `seedph-${n}`, kind, refId, label, fileName, dataUri: dataUri(image), status: 'LOADED' },
    }))
  }
  for (const d of DRIVERS) {
    const realId = driverIdOf.get(d.id)
    if (!realId) continue
    push('driver', realId, 'Паспорт: стр. с фото', 'pasport_foto.jpg', `driver-${d.id}-passmain`)
    push('driver', realId, 'Паспорт: регистрация', 'pasport_reg.jpg', `driver-${d.id}-passreg`)
  }
  for (const t of TRUCKS) {
    const realId = truckIdOf.get(t.id)
    if (!realId) continue
    push('truck', realId, 'СТС тягача — лицевая', 'sts_front.jpg', `truck-${t.id}-stsfront`)
    push('truck', realId, 'СТС тягача — оборот', 'sts_back.jpg', `truck-${t.id}-stsback`)
    push('truck', realId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `truck-${t.id}-tech`)
  }
  for (const t of TRAILERS) {
    const realId = trailerIdOf.get(t.id)
    if (!realId) continue
    push('trailer', realId, 'СТС прицепа — лицевая', 'sts_front.jpg', `trailer-${t.id}-stsfront`)
    push('trailer', realId, 'СТС прицепа — оборот', 'sts_back.jpg', `trailer-${t.id}-stsback`)
    push('trailer', realId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `trailer-${t.id}-tech`)
  }
  // собственный парк АЭМЗ (сущности создаются ниже — фото уже можно: refId совпадает)
  for (const d of OWN_DRIVERS) {
    push('driver', d.id, 'Паспорт: стр. с фото', 'pasport_foto.jpg', `driver-${d.id}-passmain`)
    push('driver', d.id, 'Паспорт: регистрация', 'pasport_reg.jpg', `driver-${d.id}-passreg`)
  }
  for (const t of OWN_TRUCKS) {
    push('truck', t.id, 'СТС тягача — лицевая', 'sts_front.jpg', `truck-${t.id}-stsfront`)
    push('truck', t.id, 'СТС тягача — оборот', 'sts_back.jpg', `truck-${t.id}-stsback`)
    push('truck', t.id, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `truck-${t.id}-tech`)
  }
  for (const t of OWN_TRAILERS) {
    push('trailer', t.id, 'СТС прицепа — лицевая', 'sts_front.jpg', `trailer-${t.id}-stsfront`)
    push('trailer', t.id, 'СТС прицепа — оборот', 'sts_back.jpg', `trailer-${t.id}-stsback`)
    push('trailer', t.id, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `trailer-${t.id}-tech`)
  }
  // демо-архив
  push('driver', ARCH.driverId, 'Паспорт: стр. с фото', 'pasport_foto.jpg', `driver-${ARCH.driverId}-passmain`)
  push('driver', ARCH.driverId, 'Паспорт: регистрация', 'pasport_reg.jpg', `driver-${ARCH.driverId}-passreg`)
  push('truck', ARCH.truckId, 'СТС тягача — лицевая', 'sts_front.jpg', `truck-${ARCH.truckId}-stsfront`)
  push('truck', ARCH.truckId, 'СТС тягача — оборот', 'sts_back.jpg', `truck-${ARCH.truckId}-stsback`)
  push('truck', ARCH.truckId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `truck-${ARCH.truckId}-tech`)
  push('trailer', ARCH.trailerId, 'СТС прицепа — лицевая', 'sts_front.jpg', `trailer-${ARCH.trailerId}-stsfront`)
  push('trailer', ARCH.trailerId, 'СТС прицепа — оборот', 'sts_back.jpg', `trailer-${ARCH.trailerId}-stsback`)
  push('trailer', ARCH.trailerId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `trailer-${ARCH.trailerId}-tech`)

  // выполнить накопленные вставки
  await Promise.all(jobs)
  return n
}

// ————————————————————————— 2. карточки справочника —————————————————————————

async function seedDirectoryCards(): Promise<void> {
  for (const d of DRIVERS) {
    const realId = driverIdOf.get(d.id)
    if (!realId) continue
    await db.driver.update({
      where: { id: realId },
      data: {
        birthDate: d.birthDate, passport: d.passport, phone: d.phone,
        birthPlace: d.birthPlace, address: d.address,
        passportIssuedBy: d.issuedBy, passportIssuedDate: d.issuedDate,
        position: 'Водитель (категории C, E)', licenseUntil: d.licenseUntil,
      },
    })
  }
  const carriers = await db.carrier.findMany({ select: { id: true, name: true } })
  const ownerOf = (carrierId: string): string =>
    carriers.find((c) => c.id === carrierId)?.name ?? '—'
  for (const t of TRUCKS) {
    const realId = truckIdOf.get(t.id)
    if (!realId) continue
    const row = await db.truck.findUnique({ where: { id: realId }, select: { carrierId: true } })
    if (!row) continue
    await db.truck.update({
      where: { id: realId },
      data: { vin: t.vin, sts: t.sts, color: t.color, techTill: t.techTill, owner: ownerOf(row.carrierId) },
    })
  }
  for (const t of TRAILERS) {
    const realId = trailerIdOf.get(t.id)
    if (!realId) continue
    const row = await db.trailer.findUnique({ where: { id: realId }, select: { carrierId: true } })
    if (!row) continue
    await db.trailer.update({
      where: { id: realId },
      data: { sts: t.sts, color: t.color, techTill: t.techTill, brand: t.brand, owner: ownerOf(row.carrierId) },
    })
  }
}

// ————————————————————————— 3. заявки: экипажи и документы ———————————————————

interface CrewPlan {
  number: string
  status: string
  driverId: string
  truckId: string
  trailerId: string
  carrierName: string
  /** один документ «на доработку» (для заявки в статусе DOCS_REVIEW) */
  reupload?: boolean
  /** документы ждут нейропроверки (AT_LOGIST, только что загружены) */
  pending?: boolean
}

const CARRIERS_BY_NAME: Record<string, string> = {}
const PLANS: CrewPlan[] = [
  { number: 'Z-2301', status: 'AT_LOGIST', driverId: 'cmxwrvkvm0002qdr02dzug2s9', truckId: 'cmxwrvkvm0005qdr04mxgjj7k', trailerId: 'cmxwrvkvm0007qdr0i5gdorih', carrierName: 'ООО «КубаньТрансЛогистик»', pending: true },
  { number: 'Z-2305', status: 'AT_LOGIST', driverId: 'cmxwrvkvo0009qdr0kydrjswz', truckId: 'cmxwrvkvo000bqdr0mtphxm3i', trailerId: 'cmxwrvkvo000cqdr03pxi8xbh', carrierName: 'ООО «ЮгАвтоПеревозки»', pending: true },
  { number: 'Z-2306', status: 'AT_LOGIST', driverId: 'cmxwrvkvm0001qdr0sowsz1r3', truckId: 'cmxwrvkvm0004qdr0hhzhspc4', trailerId: 'cmxwrvkvm0006qdr05i9r7nd5', carrierName: 'ООО «КубаньТрансЛогистик»', pending: true },
  { number: 'Z-2307', status: 'DOCS_REVIEW', driverId: 'cmxwrvkvq000eqdr0s4sbgckw', truckId: 'cmxwrvkvq000gqdr0esz39id2', trailerId: 'cmxwrvkvq000hqdr0ixvm36cv', carrierName: 'ООО «Экспедитор-Юг»', reupload: true },
  { number: 'Z-2298', status: 'CONFIRMED', driverId: 'cmxwrvkvt000jqdr0t5fyu1bl', truckId: 'cmxwrvkvt000kqdr04nr034qk', trailerId: 'cmxwrvkvt000lqdr06n7zg9q9', carrierName: 'ИП Фомин Аркадий Германович' },
]

async function seedRequests(): Promise<void> {
  const carriers = await db.carrier.findMany({ select: { id: true, name: true } })
  for (const c of carriers) CARRIERS_BY_NAME[c.name] = c.id

  for (const plan of PLANS) {
    const req = await db.request.findUnique({ where: { number: plan.number }, select: { id: true } })
    if (!req) continue
    const realDriver = driverIdOf.get(plan.driverId)
    const realTruck = truckIdOf.get(plan.truckId)
    const realTrailer = trailerIdOf.get(plan.trailerId)
    if (!realDriver || !realTruck || !realTrailer) {
      console.warn(`   ! заявка ${plan.number}: экипаж не найден в справочнике — пропущена`)
      continue
    }
    const driver = await db.driver.findUnique({ where: { id: realDriver }, select: { fullName: true } })
    const truck = await db.truck.findUnique({ where: { id: realTruck }, select: { brand: true, plate: true } })
    const trailer = await db.trailer.findUnique({ where: { id: realTrailer }, select: { plate: true } })
    await db.request.update({
      where: { id: req.id },
      data: {
        status: plan.status,
        driverId: realDriver, truckId: realTruck, trailerId: realTrailer,
        winnerId: CARRIERS_BY_NAME[plan.carrierName] ?? null,
      },
    })
    await db.event.create({
      data: {
        requestId: req.id, type: 'confirmed',
        message: `Назначен экипаж: ${driver?.fullName ?? '—'} · ${truck ? `${truck.brand} (${truck.plate})` : '—'} · ${trailer?.plate ?? '—'}`,
      },
    })
    // документы: паспорт водителя, СТС тягача, доверенность, заявка, ТТН
    await db.document.deleteMany({ where: { requestId: req.id } })
    const docStatus = plan.pending ? 'PENDING' : 'PASSED'
    const docs: { type: string; fileName: string; dataUri: string }[] = [
      { type: 'PASSPORT_PHOTO', fileName: 'pasport_foto.jpg', dataUri: dataUri(`driver-${plan.driverId}-passmain`) },
      { type: 'PASSPORT_REG', fileName: 'pasport_reg.jpg', dataUri: dataUri(`driver-${plan.driverId}-passreg`) },
      { type: 'STS', fileName: 'sts_front.jpg', dataUri: dataUri(`truck-${plan.truckId}-stsfront`) },
      { type: 'POA', fileName: 'doverennost.jpg', dataUri: dataUri('doc-poa') },
      { type: 'REQUEST_DOC', fileName: 'zayavka.jpg', dataUri: dataUri('doc-request') },
      { type: 'ATTACHMENT', fileName: 'ttn.jpg', dataUri: dataUri('doc-ttn') },
    ]
    for (const doc of docs) {
      const reupload = plan.reupload && doc.type === 'PASSPORT_PHOTO'
      await db.document.create({
        data: {
          requestId: req.id, type: doc.type, fileName: doc.fileName, dataUri: doc.dataUri,
          status: reupload ? 'REUPLOAD' : docStatus,
          ...(reupload
            ? { issues: JSON.stringify(['Расхождение: ФИО в заявке не совпадает со сканом паспорта']), message: 'Проверьте данные паспорта водителя' }
            : doc.type === 'PASSPORT_PHOTO' || doc.type === 'STS'
              ? { engine: 'PaddleOCR', quality: 0.92, fields: JSON.stringify({ 'Распознано': 'совпадает с карточкой' }), confidence: JSON.stringify({ overall: 0.94 }) }
              : {}),
        },
      })
    }
  }
}

// ————————————————————————— 4. собственный парк —————————————————————————

interface OwnDriverSeed { id: string; fullName: string; birthDate: string; passport: string; phone: string; address: string; licenseUntil: string; status: string; statusComment?: string }
const OWN_DRIVERS: OwnDriverSeed[] = [
  { id: 'own-drv-1', fullName: 'Кравченко Сергей Павлович', birthDate: '08.04.1982', passport: '03 13 №220541', phone: '+7 918 611-40-22', address: '353320, Краснодарский край, г. Абинск, ул. Заводская, 12, кв. 5', licenseUntil: '08.06.2028', status: 'active' },
  { id: 'own-drv-2', fullName: 'Дорохов Виктор Иванович', birthDate: '16.10.1978', passport: '03 12 №448120', phone: '+7 909 477-21-08', address: '353380, Краснодарский край, г. Крымск, ул. Прямая, 30', licenseUntil: '16.11.2027', status: 'active' },
  { id: 'own-drv-3', fullName: 'Мельник Андрей Петрович', birthDate: '24.05.1986', passport: '03 15 №911027', phone: '+7 962 512-88-30', address: '353320, г. Абинск, ул. Крестьянская, 71', licenseUntil: '24.07.2029', status: 'active' },
  { id: 'own-drv-4', fullName: 'Ситников Олег Валерьевич', birthDate: '30.01.1990', passport: '03 17 №103944', phone: '+7 960 330-17-95', address: '350000, г. Краснодар, ул. Дзержинского, 88, кв. 210', licenseUntil: '30.03.2030', status: 'vacation', statusComment: 'Отпуск до 15.01.2027' },
]
interface OwnTruckSeed { id: string; brand: string; plate: string; vin: string; sts: string; color: string; techTill: string; isRepair: boolean; repairNote?: string }
const OWN_TRUCKS: OwnTruckSeed[] = [
  { id: 'own-truck-1', brand: 'КАМАЗ 65201', plate: 'АК 4715 23', vin: 'XTC65201J1F778899', sts: '23 АВ 901442', color: 'оранжевый', techTill: '20.02.2027', isRepair: false },
  { id: 'own-truck-2', brand: 'Scania R440', plate: 'АР 2190 23', vin: 'YS2R4X2000569901', sts: '61 ВС 118276', color: 'белый', techTill: '15.06.2027', isRepair: false },
  { id: 'own-truck-3', brand: 'MAN TGS 33.400', plate: 'ВМ 7734 23', vin: 'WMA06XZZ8MP776655', sts: '23 АВ 445901', color: 'серый', techTill: '01.05.2027', isRepair: true, repairNote: 'Ремонт лебёдки, ТО — сервис «КАМАТех»' },
  { id: 'own-truck-4', brand: 'Volvo FH 500', plate: 'АЕ 1088 23', vin: 'YV2RT40A0FA885522', sts: '23 АВ 200318', color: 'синий', techTill: '28.09.2027', isRepair: false },
]
interface OwnTrailerSeed { id: string; brand: string; type: string; plate: string; sts: string; techTill: string }
const OWN_TRAILERS: OwnTrailerSeed[] = [
  { id: 'own-trailer-1', brand: 'НефАЗ 93341', type: 'Полуприцеп тент', plate: 'АТ 7712 23', sts: '23 АЕ 100441', techTill: '12.03.2027' },
  { id: 'own-trailer-2', brand: 'Schmitz S.KO20', type: 'Полуприцеп реф', plate: 'АУ 3345 23', sts: '23 АЕ 500318', techTill: '04.11.2027' },
  { id: 'own-trailer-3', brand: 'Kögel Cargo', type: 'Полуприцеп тент', plate: 'АС 9018 23', sts: '23 АЕ 711209', techTill: '22.07.2027' },
]

const D = (iso: string): Date => new Date(iso)

/** заказы + рейсы + плечи собственного парка: по дням 18–23.12 */
async function seedOwnPark(): Promise<void> {
  // прежние демо-рейсы — убрать (id явные)
  await kdb.leg.deleteMany({ where: { id: { startsWith: 'own-leg-' } } })
  await kdb.trip.deleteMany({ where: { id: { startsWith: 'own-trip-' } } })
  await kdb.order.deleteMany({ where: { id: { startsWith: 'own-order-' } } })

  // единый справочник: записи собственного парка (полные карточки — через
  // платформенного клиента: у контурного клиента полей карточки меньше)
  await db.driver.deleteMany({ where: { id: { in: OWN_DRIVERS.map((d) => d.id) } } })
  await db.truck.deleteMany({ where: { id: { in: OWN_TRUCKS.map((t) => t.id) } } })
  await db.trailer.deleteMany({ where: { id: { in: OWN_TRAILERS.map((t) => t.id) } } })
  for (const d of OWN_DRIVERS) {
    await db.driver.create({
      data: {
        id: d.id, carrierId: 'aemz-own-fleet', fullName: d.fullName, birthDate: d.birthDate,
        passport: d.passport, phone: d.phone, address: d.address, birthPlace: 'Краснодарский край',
        passportIssuedBy: 'ОУФМС России по Краснодарскому краю', passportIssuedDate: '01.03.2010',
        position: 'Водитель (категории C, E)', licenseUntil: d.licenseUntil,
        status: d.status, statusComment: d.statusComment ?? null, ownershipType: 'OWNED',
        ownerName: 'ООО «АЭМЗ»',
      },
    })
  }
  for (const t of OWN_TRUCKS) {
    await db.truck.create({
      data: {
        id: t.id, carrierId: 'aemz-own-fleet', brand: t.brand, plate: t.plate, vin: t.vin, sts: t.sts,
        techTill: t.techTill, color: t.color, owner: 'ООО «АЭМЗ»',
        ownershipType: 'OWNED', isRepair: t.isRepair, capacityT: 25,
      },
    })
  }
  for (const t of OWN_TRAILERS) {
    await db.trailer.create({
      data: {
        id: t.id, carrierId: 'aemz-own-fleet', plate: t.plate, type: t.type, brand: t.brand,
        sts: t.sts, techTill: t.techTill, color: 'серебристый', owner: 'ООО «АЭМЗ»',
        ownershipType: 'OWNED', volumeM3: 92,
      },
    })
  }

  const orders: { id: string; number: string; customer: string; product: string; from: string; to: string; date: string; tariff: number }[] = [
    { id: 'own-order-1', number: 'INTAKE-001', customer: 'АО «Торговый дом АЭМЗ»', product: 'Арматура А500С', from: 'Абинск, промзона', to: 'Краснодар, распределительный центр', date: '2026-12-18', tariff: 48000 },
    { id: 'own-order-2', number: 'INTAKE-002', customer: 'АО «Торговый дом АЭМЗ»', product: 'Катанка 6,5', from: 'Абинск, промзона', to: 'Славянск-на-Кубани, терминал', date: '2026-12-19', tariff: 52000 },
    { id: 'own-order-3', number: 'INTAKE-003', customer: 'ООО «Металлсервис»', product: 'Пруток 12 мм', from: 'Абинск, промзона', to: 'Воронеж, северная площадка', date: '2026-12-20', tariff: 96000 },
    { id: 'own-order-4', number: 'INTAKE-004', customer: 'ООО «Кубань-Опора»', product: 'Арматура А400', from: 'Абинск, промзона', to: 'Ростов-на-Дону, складская зона', date: '2026-12-22', tariff: 74000 },
    { id: 'own-order-5', number: 'INTAKE-005', customer: 'ООО «Новоросметалл»', product: 'Металлолом (брикеты)', from: 'Абинск, промзона', to: 'Новороссийск, терминал', date: '2026-12-23', tariff: 68000 },
    { id: 'own-order-6', number: 'INTAKE-006', customer: 'АО «Тагмет-Трейд»', product: 'Катанка 8', from: 'Абинск, промзона', to: 'Таганрог, порт', date: '2026-12-25', tariff: 105000 },
  ]
  for (const o of orders) {
    await kdb.order.create({
      data: {
        id: o.id, externalId: `SEED-${o.id}`, number: o.number, customer: o.customer, product: o.product,
        loadPoint: o.from, unloadPoint: o.to,
        loadDatePlan: D(`${o.date}T08:00:00Z`), unloadDatePlan: D(`${o.date}T18:00:00Z`),
        tariff: o.tariff, source: 'intake',
        // ТН-поля — из единой демо-карты (вес, окна, грузополучатель,
        // комментарий водителю): карточка заказа полная с первого сида
        ...ORDER_TN_DEMO[o.number],
        consignorName: 'Абинский ЭМЗ (завод)',
        status: o.id === 'own-order-6' ? 'ready_to_plan' : 'planned',
      },
    })
  }

  /** рейс: [id, дата, водитель, тягач, прицеп, заказ, статус плеча, статус рейса] */
  const trips: {
    id: string; date: string; driverId: string; vehicleId: string; trailerId: string
    orderId: string; legStatus: string; tripStatus: string; startedAt?: string; endedAt?: string
    fact?: { load: string; unload: string }; km: number
  }[] = [
    { id: 'own-trip-1', date: '2026-12-18', driverId: 'own-drv-1', vehicleId: 'own-truck-1', trailerId: 'own-trailer-1', orderId: 'own-order-1', legStatus: 'completed', tripStatus: 'completed', startedAt: '2026-12-18T07:40:00Z', endedAt: '2026-12-18T17:20:00Z', fact: { load: '2026-12-18T08:05:00Z', unload: '2026-12-18T16:30:00Z' }, km: 84 },
    { id: 'own-trip-2', date: '2026-12-19', driverId: 'own-drv-2', vehicleId: 'own-truck-2', trailerId: 'own-trailer-2', orderId: 'own-order-2', legStatus: 'completed', tripStatus: 'completed', startedAt: '2026-12-19T07:30:00Z', endedAt: '2026-12-19T18:10:00Z', fact: { load: '2026-12-19T08:10:00Z', unload: '2026-12-19T17:40:00Z' }, km: 118 },
    { id: 'own-trip-3', date: '2026-12-20', driverId: 'own-drv-3', vehicleId: 'own-truck-4', trailerId: 'own-trailer-3', orderId: 'own-order-3', legStatus: 'completed', tripStatus: 'completed', startedAt: '2026-12-20T06:50:00Z', endedAt: '2026-12-21T02:30:00Z', fact: { load: '2026-12-20T07:20:00Z', unload: '2026-12-21T01:45:00Z' }, km: 641 },
    { id: 'own-trip-4', date: '2026-12-22', driverId: 'own-drv-1', vehicleId: 'own-truck-1', trailerId: 'own-trailer-1', orderId: 'own-order-4', legStatus: 'en_route', tripStatus: 'active', startedAt: '2026-12-22T06:15:00Z', fact: { load: '2026-12-22T06:50:00Z' }, km: 312 },
    { id: 'own-trip-5', date: '2026-12-23', driverId: 'own-drv-2', vehicleId: 'own-truck-2', trailerId: 'own-trailer-2', orderId: 'own-order-5', legStatus: 'assigned', tripStatus: 'active', km: 210 },
  ]
  for (const t of trips) {
    await kdb.trip.create({
      data: {
        id: t.id, vehicleId: t.vehicleId, trailerId: t.trailerId, driverId: t.driverId,
        startedAt: t.startedAt ? D(t.startedAt) : null, endedAt: t.endedAt ? D(t.endedAt) : null,
        status: t.tripStatus, ackStatus: t.tripStatus === 'active' ? 'acknowledged' : 'pending',
        ackAt: t.tripStatus === 'active' ? D(`${t.date}T05:00:00Z`) : null,
      },
    })
    await kdb.leg.create({
      data: {
        id: `own-leg-${t.id.slice(-1)}`, tripId: t.id, seq: 1, type: 'main',
        loadPoint: 'Абинск, промзона', unloadPoint: orders.find((o) => o.id === t.orderId)?.to ?? '—',
        loadDatePlan: D(`${t.date}T08:00:00Z`), unloadDatePlan: D(`${t.date}T18:00:00Z`),
        loadDateFact: t.fact?.load ? D(t.fact.load) : null, unloadDateFact: t.fact?.unload ? D(t.fact.unload) : null,
        status: t.legStatus, statusSource: 'driver', statusSetAt: D(`${t.date}T08:00:00Z`),
        rate: orders.find((o) => o.id === t.orderId)?.tariff ?? null,
        cargoDesc: orders.find((o) => o.id === t.orderId)?.product ?? null,
        weightT: 24, kmPlan: t.km, orderId: t.orderId,
      },
    })
  }
}

// ————————————————————————— 5. очередь «АЭМЗ поток» —————————————————————————

async function seedIntake(): Promise<void> {
  await db.intakeRequest.deleteMany({ where: { id: { startsWith: 'seedint-' } } })
  const z2303 = await db.request.findUnique({ where: { number: 'Z-2303' }, select: { id: true } })
  const pending: { n: number; customer: string; cargo: string; tonnage: number; from: string; to: string; date: string; rate: number }[] = [
    { n: 1, customer: 'АО «Торговый дом АЭМЗ»', cargo: 'Арматура А500С', tonnage: 25, from: 'Абинск, промзона', to: 'Краснодар, распределительный центр', date: '23.12.2026', rate: 2100 },
    { n: 2, customer: 'АО «Торговый дом АЭМЗ»', cargo: 'Пруток 10 мм', tonnage: 28, from: 'Абинск, промзона', to: 'Ставрополь, промзона', date: '24.12.2026', rate: 2350 },
    { n: 3, customer: 'ООО «Металлсервис»', cargo: 'Арматура 8 мм', tonnage: 30, from: 'Абинск, промзона', to: 'Воронеж, северная площадка', date: '25.12.2026', rate: 3200 },
    { n: 4, customer: 'ООО «Тагмет-Трейд»', cargo: 'Проволока ВР-1', tonnage: 22, from: 'Абинск, промзона', to: 'Таганрог, порт', date: '26.12.2026', rate: 3800 },
    { n: 5, customer: 'ООО «Кубань-Опора»', cargo: 'Моток 12 мм', tonnage: 24, from: 'Абинск, промзона', to: 'Ростов-на-Дону, складская зона', date: '26.12.2026', rate: 2900 },
  ]
  for (const p of pending) {
    await db.intakeRequest.create({
      data: {
        id: `seedint-${p.n}`, number: `P-${p.n}`, customer: p.customer, cargo: p.cargo,
        tonnage: p.tonnage, truckType: 'Тент', fromPoint: p.from, toPoint: p.to,
        loadDate: p.date, loadWindow: '08:00–14:00', rate: p.rate, status: 'pending',
        comment: 'Демо-заявка потока (скрипт наполнения)',
      },
    })
  }
  // распределённые: одна — в привлечённый транспорт (Z-2303), одна — в собственный
  await db.intakeRequest.create({
    data: {
      id: 'seedint-6', number: 'P-6', customer: 'АО «Торговый дом АЭМЗ»', cargo: 'Арматура А500С',
      tonnage: 26, truckType: 'Тент', fromPoint: 'Абинск, промзона', toPoint: 'Воронеж, северная площадка',
      loadDate: '25.12.2026', loadWindow: '08:00–12:00', rate: 3100, status: 'attracted',
      routedBy: 'Соколов Дмитрий Алексеевич', routedAt: D('2026-12-21T10:00:00Z'),
      targetId: z2303?.id ?? null,
    },
  })
  await db.intakeRequest.create({
    data: {
      id: 'seedint-7', number: 'P-7', customer: 'ООО «Кубань-Опора»', cargo: 'Арматура А400',
      tonnage: 24, truckType: 'Тент', fromPoint: 'Абинск, промзона', toPoint: 'Ростов-на-Дону, складская зона',
      loadDate: '22.12.2026', loadWindow: '08:00–14:00', rate: 2900, status: 'own',
      routedBy: 'Соколов Дмитрий Алексеевич', routedAt: D('2026-12-22T07:00:00Z'),
      targetId: 'own-order-4',
    },
  })
}

// ————————————————————————— 6.5. история заказов ATI.SU ——————————————————

/**
 * Демо-заявки биржи для раздела «Функции → История заказов» и Excel
 * «История заказов по дням»: разные источники (автоприём, площадка, вебхук,
 * вручную), стадии согласования, отмена с причиной и связь с рейсами парка
 * (плечо обратки) — «в рейсе» и «выполнена».
 */
async function seedAtiHistory(): Promise<void> {
  // идемпотентность: прежние демо-заявки и плечи обратки убираем
  await kdb.atiDealEvent.deleteMany({ where: { dealId: { startsWith: 'seeddeal-' } } })
  await kdb.atiDeal.deleteMany({ where: { id: { startsWith: 'seeddeal-' } } })
  await kdb.leg.deleteMany({ where: { id: { in: ['own-leg-3r', 'own-leg-4r'] } } })

  const logist = await db.user.findUnique({ where: { login: 'logist1' }, select: { id: true, name: true } })

  const deals: {
    id: string; loadId: string; cargoNumber: string; from: string; to: string; cargo: string
    weightT: number; rate: number; carrierFirm: string; source: string; stage: string
    status: string; ownerId: string | null; ownerName: string | null; agreedAt: Date
    docsAt?: Date; cancelReason?: string; comment?: string; contactName?: string; contactPhone?: string
    fromRegion?: string; toRegion?: string; km?: number
  }[] = [
    {
      id: 'seeddeal-1', loadId: 'seedload-2601', cargoNumber: 'VYE4832110',
      from: 'Абинск, промзона', to: 'Воронеж, северная площадка', cargo: 'Арматура А500С',
      weightT: 25, rate: 96000, carrierFirm: 'ООО «Воронежметалл-Трейд»', source: 'auto', stage: 'preliminary',
      status: 'active', ownerId: null, ownerName: null, agreedAt: D('2026-12-20T09:12:00Z'),
      comment: 'Ставка согласована по телефону, документы после погрузки', contactName: 'Ковалёв Роман Ильич',
      contactPhone: '+7 473 212-44-19', fromRegion: 'Краснодарский край', toRegion: 'Воронежская обл.', km: 861,
    },
    {
      id: 'seeddeal-2', loadId: 'seedload-2602', cargoNumber: 'OSX1188302',
      from: 'Абинск, промзона', to: 'Ростов-на-Дону, складская зона', cargo: 'Катанка 6,5',
      weightT: 24, rate: 73500, carrierFirm: 'АО «Донмет-Логистика»', source: 'board', stage: 'full',
      status: 'active', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-19T14:40:00Z'),
      docsAt: D('2026-12-20T11:05:00Z'), comment: 'Полное согласование, документы обменяны', fromRegion: 'Краснодарский край', toRegion: 'Ростовская обл.', km: 312,
    },
    {
      id: 'seeddeal-3', loadId: 'seedload-2603', cargoNumber: 'KTR5520931',
      from: 'Краснодар, распределительный центр', to: 'Ставрополь, промзона', cargo: 'Пруток 12 мм',
      weightT: 22, rate: 41000, carrierFirm: 'ООО «Ставрополь-Транс»', source: 'manual', stage: 'preliminary',
      status: 'active', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-21T10:22:00Z'),
      comment: 'Встречное предложение грузовладельца', contactName: 'Гуреев Артём Петрович', fromRegion: 'Краснодарский край', toRegion: 'Ставропольский край', km: 265,
    },
    {
      id: 'seeddeal-4', loadId: 'seedload-2604', cargoNumber: 'OSX1190554',
      from: 'Абинск, промзона', to: 'Таганрог, порт', cargo: 'Проволока ВР-1',
      weightT: 21, rate: 102000, carrierFirm: 'ООО «Порт-Сервис Юг»', source: 'webhook', stage: 'preliminary',
      status: 'active', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-22T08:55:00Z'),
      contactName: 'Ломов Кирилл Сергеевич', fromRegion: 'Краснодарский край', toRegion: 'Ростовская обл.', km: 590,
    },
    {
      // обратная загрузка рейса own-trip-3: доставлена (плечо завершено) → «выполнена»
      id: 'seeddeal-5', loadId: 'seedload-2605', cargoNumber: 'VYE4837904',
      from: 'Воронеж, северная площадка', to: 'Абинск, промзона', cargo: 'Метизы (саморезы), 30 паллет',
      weightT: 18, rate: 84000, carrierFirm: 'ООО «Метиз-Торг»', source: 'auto', stage: 'full',
      status: 'active', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-20T16:30:00Z'),
      docsAt: D('2026-12-20T17:00:00Z'), comment: 'Обратная загрузка после выгрузки арматуры', fromRegion: 'Воронежская обл.', toRegion: 'Краснодарский край', km: 861,
    },
    {
      // обратная загрузка рейса own-trip-4: назначена (плечо в работе) → «в рейсе»
      id: 'seeddeal-6', loadId: 'seedload-2606', cargoNumber: 'OSX1191607',
      from: 'Ростов-на-Дону, складская зона', to: 'Абинск, промзона', cargo: 'Сетка кладочная, 12 рулонов',
      weightT: 14, rate: 62000, carrierFirm: 'ООО «ЮгСетка»', source: 'webhook', stage: 'full',
      status: 'active', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-22T13:10:00Z'),
      docsAt: D('2026-12-22T14:00:00Z'), comment: 'Обратный груз: погрузка 23.12 после выгрузки', fromRegion: 'Ростовская обл.', toRegion: 'Краснодарский край', km: 312,
    },
    {
      // несостоявшаяся договорённость — остаётся в истории с причиной
      id: 'seeddeal-7', loadId: 'seedload-2607', cargoNumber: 'KTR5529118',
      from: 'Абинск, промзона', to: 'Новороссийск, терминал', cargo: 'Металлолом (брикеты)',
      weightT: 28, rate: 68000, carrierFirm: 'ООО «Чермет-Юг»', source: 'auto', stage: 'preliminary',
      status: 'cancelled', ownerId: logist?.id ?? null, ownerName: logist?.name ?? null, agreedAt: D('2026-12-18T11:35:00Z'),
      cancelReason: 'Грузовладелец передал перевозку постоянному подрядчику', fromRegion: 'Краснодарский край', toRegion: 'Краснодарский край', km: 180,
    },
  ]
  for (const d of deals) {
    await kdb.atiDeal.create({
      data: {
        id: d.id, loadId: d.loadId, cargoNumber: d.cargoNumber,
        from: d.from, fromRegion: d.fromRegion, to: d.to, toRegion: d.toRegion, km: d.km,
        cargo: d.cargo, weightT: d.weightT, rate: d.rate, payment: 'cashless_vat', ndsPct: 20,
        carrierFirm: d.carrierFirm, contactName: d.contactName, contactPhone: d.contactPhone,
        stage: d.stage, status: d.status, source: d.source,
        ownerId: d.ownerId, ownerName: d.ownerName,
        agreedAt: d.agreedAt, docsAt: d.docsAt ?? null,
        cancelReason: d.cancelReason ?? null, comment: d.comment ?? null,
      },
    })
    // лента шагов (журнал работы по заявке) — по паре событий на заявку
    await kdb.atiDealEvent.create({
      data: {
        dealId: d.id, kind: 'create', userName: d.source === 'manual' ? 'Соколов Д.А.' : 'ATI.SU · автоприём',
        comment: d.source === 'manual' ? 'Встречное предложение грузовладельца' : 'Заявка заведена автоматически',
        createdAt: d.agreedAt,
      },
    })
    if (d.docsAt) {
      await kdb.atiDealEvent.create({
        data: { dealId: d.id, kind: 'docs', userName: 'Соколов Д.А.', comment: 'Документы обменяны (полное согласование)', createdAt: d.docsAt },
      })
    }
    if (d.status === 'cancelled') {
      await kdb.atiDealEvent.create({
        data: { dealId: d.id, kind: 'cancel', userName: 'Соколов Д.А.', comment: d.cancelReason ?? 'Договорённость не состоялась', createdAt: D('2026-12-18T15:20:00Z') },
      })
    }
  }

  // ——— плечи обратки: связь заявок биржи с рейсами собственного парка ———
  // own-trip-3 (завершён): обратная загрузка доставлена → заявка «выполнена»
  await kdb.leg.create({
    data: {
      id: 'own-leg-3r', tripId: 'own-trip-3', seq: 2, type: 'return', cargoSource: 'ati',
      dealId: 'seeddeal-5', orderId: null,
      loadPoint: 'Воронеж, северная площадка', unloadPoint: 'Абинск, промзона',
      loadDatePlan: D('2026-12-21T10:00:00Z'), unloadDatePlan: D('2026-12-21T22:00:00Z'),
      loadDateFact: D('2026-12-21T10:40:00Z'), unloadDateFact: D('2026-12-21T21:55:00Z'),
      status: 'completed', statusSource: 'driver', statusSetAt: D('2026-12-21T21:55:00Z'),
      rate: 84000, cargoDesc: 'Метизы (саморезы), 30 паллет', weightT: 18, kmPlan: 861,
    },
  })
  // own-trip-4 (в рейсе): обратная загрузка назначена → заявка «в рейсе»
  await kdb.leg.create({
    data: {
      id: 'own-leg-4r', tripId: 'own-trip-4', seq: 2, type: 'return', cargoSource: 'ati',
      dealId: 'seeddeal-6', orderId: null,
      loadPoint: 'Ростов-на-Дону, складская зона', unloadPoint: 'Абинск, промзона',
      loadDatePlan: D('2026-12-23T12:00:00Z'), unloadDatePlan: D('2026-12-23T22:00:00Z'),
      status: 'assigned', statusSource: 'planner', statusSetAt: D('2026-12-22T14:05:00Z'),
      rate: 62000, cargoDesc: 'Сетка кладочная, 12 рулонов', weightT: 14, kmPlan: 312,
    },
  })
}

// ————————————————————————— 6. демо-архив —————————————————————————

async function seedArchive(): Promise<void> {
  const actor = { login: 'admin', name: 'Громова Елена Викторовна', role: 'admin' }
  // демо-перевозка: если осталась с прошлого запуска — убрать
  await cleanupArchiveDemo()
  await db.carrier.create({
    data: {
      id: ARCH.carrierId, name: ARCH.carrierName, inn: '2310055099', role: 'CARRIER',
      contractNo: 'Д-2026/098', contractDate: '03.02.2026', phone: '+7 861 322-11-09',
    },
  })
  await db.driver.create({
    data: {
      id: ARCH.driverId, carrierId: ARCH.carrierId, fullName: 'Семёнов Пётр Аркадьевич',
      birthDate: '17.06.1984', passport: '03 14 №715038', phone: '+7 918 774-30-12',
      birthPlace: 'г. Славянск-на-Кубани', address: '353860, г. Славянск-на-Кубани, ул. Красная, 12',
      passportIssuedBy: 'ОВД г. Славянска-на-Кубани', passportIssuedDate: '28.02.2014',
      position: 'Водитель (категории C, E)', licenseUntil: '17.08.2028',
    },
  })
  await db.truck.create({
    data: {
      id: ARCH.truckId, carrierId: ARCH.carrierId, brand: 'Scania R400', plate: 'РТ 4821 23',
      vin: 'YS2R4X2000123456', sts: '23 АВ 312665', techTill: '10.01.2027',
      owner: ARCH.carrierName, color: 'белый',
    },
  })
  await db.trailer.create({
    data: {
      id: ARCH.trailerId, carrierId: ARCH.carrierId, plate: 'РС 7742 23', type: 'Полуприцеп тент',
      sts: '23 АЕ 907744', techTill: '18.04.2027', color: 'серебристый',
      owner: ARCH.carrierName, brand: 'MAKS-1160',
    },
  })
  // заявка с экипажем и документами — уходит в архив
  await db.request.create({
    data: {
      id: ARCH.requestId, number: 'Z-2398', fromPoint: 'Абинск, промзона', toPoint: 'Краснодар, база «Прибой»',
      cargo: 'Перевозка готовой продукции - катанка', tonnage: 24, truckType: 'Тент', mode: 'CLOSED', startRate: 61000,
      bestRate: 58500, status: 'AWARDED', loadDate: '21.12.2026', loadWindow: '09:00–15:00',
      createdBy: 'Соколов Дмитрий Алексеевич', winnerId: ARCH.carrierId,
      driverId: ARCH.driverId, truckId: ARCH.truckId, trailerId: ARCH.trailerId,
    },
  })
  await db.event.create({
    data: { requestId: ARCH.requestId, type: 'WINNER_AWARDED', message: `Победитель: ${ARCH.carrierName}, ставка 58 500 ₽` },
  })
  for (const doc of [
    { type: 'PASSPORT_PHOTO', fileName: 'pasport_foto.jpg', image: `driver-${ARCH.driverId}-passmain` },
    { type: 'STS', fileName: 'sts_front.jpg', image: `truck-${ARCH.truckId}-stsfront` },
    { type: 'POA', fileName: 'doverennost.jpg', image: 'doc-poa' },
  ]) {
    await db.document.create({
      data: { requestId: ARCH.requestId, type: doc.type, fileName: doc.fileName, dataUri: dataUri(doc.image), status: 'PASSED' },
    })
  }
  // фото демо-записей: пересоздать ЗДЕСЬ (cleanup в начале шага мог их убрать,
  // а шаг 2 с фото выполнялся до него — снимки делаются прямо сейчас)
  await db.directoryPhoto.deleteMany({
    where: { OR: [{ refId: ARCH.driverId }, { refId: ARCH.truckId }, { refId: ARCH.trailerId }] },
  })
  const photoJobs: Promise<unknown>[] = []
  const photoPush = (kind: 'driver' | 'truck' | 'trailer', refId: string, label: string, fileName: string, image: string): void => {
    photoJobs.push(db.directoryPhoto.create({
      data: { kind, refId, label, fileName, dataUri: dataUri(image), status: 'LOADED' },
    }))
  }
  photoPush('driver', ARCH.driverId, 'Паспорт: стр. с фото', 'pasport_foto.jpg', `driver-${ARCH.driverId}-passmain`)
  photoPush('driver', ARCH.driverId, 'Паспорт: регистрация', 'pasport_reg.jpg', `driver-${ARCH.driverId}-passreg`)
  photoPush('truck', ARCH.truckId, 'СТС тягача — лицевая', 'sts_front.jpg', `truck-${ARCH.truckId}-stsfront`)
  photoPush('truck', ARCH.truckId, 'СТС тягача — оборот', 'sts_back.jpg', `truck-${ARCH.truckId}-stsback`)
  photoPush('truck', ARCH.truckId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `truck-${ARCH.truckId}-tech`)
  photoPush('trailer', ARCH.trailerId, 'СТС прицепа — лицевая', 'sts_front.jpg', `trailer-${ARCH.trailerId}-stsfront`)
  photoPush('trailer', ARCH.trailerId, 'СТС прицепа — оборот', 'sts_back.jpg', `trailer-${ARCH.trailerId}-stsback`)
  photoPush('trailer', ARCH.trailerId, 'Техосмотр (диагностическая карта)', 'tehosmotr.jpg', `trailer-${ARCH.trailerId}-tech`)
  await Promise.all(photoJobs)
  // прежние снимки демо-записей — убрать (пересоздадим с фото)
  await db.archiveEntry.deleteMany({
    where: {
      OR: [{ entityId: ARCH.driverId }, { entityId: ARCH.truckId }, { entityId: ARCH.trailerId }, { entityId: ARCH.carrierId }, { entityId: ARCH.requestId }],
    },
  })
  // снимки штатными функциями архива
  await snapshotDirectoryKind('driver', ARCH.driverId, actor, 'Уволился, устроился на завод')
  await snapshotDirectoryKind('truck', ARCH.truckId, actor, 'Техника продана')
  await snapshotDirectoryKind('trailer', ARCH.trailerId, actor, 'Техника продана')
  await snapshotDirectoryKind('carrier', ARCH.carrierId, actor, 'Сотрудничество прекращено: расторжение договора')
  await snapshotRequest(ARCH.requestId, actor, 'Заявка закрыта, перевозка исполнена ранее')

  // ——— демо-доступ логистам: по модели доступа запись архива видит
  // администрация (archive:manage) и тот, кому доступ выдан персонально.
  // На стенде выдаём логистам — раздел «Архив» не пустой, ZIP-запись
  // скачивается и без прав администрации
  const logists = await db.user.findMany({ where: { role: 'logist' }, select: { id: true } })
  const demoEntries = await db.archiveEntry.findMany({
    where: { entityId: { in: [ARCH.driverId, ARCH.truckId, ARCH.trailerId, ARCH.carrierId, ARCH.requestId] } },
    select: { id: true },
  })
  for (const l of logists) {
    await db.archiveAccess.deleteMany({ where: { userId: l.id, grantedBy: 'seed-demo' } })
    for (const e of demoEntries) {
      await db.archiveAccess.create({
        data: {
          entryId: e.id, userId: l.id,
          grantedBy: 'seed-demo', grantedByName: 'Наполнение стенда',
          reason: 'Демо-стенд: доступ к записи архива',
        },
      }).catch(() => { /* дубль (entryId+userId) — пропускаем */ })
    }
  }
  // удаляем демо-записи (как при реальном удалении)
  await db.request.update({
    where: { id: ARCH.requestId },
    data: { status: 'DELETED', winnerId: null, driverId: null, truckId: null, trailerId: null },
  })
  await db.directoryPhoto.deleteMany({
    where: { OR: [{ refId: ARCH.driverId }, { refId: ARCH.truckId }, { refId: ARCH.trailerId }] },
  })
  await db.driver.delete({ where: { id: ARCH.driverId } })
  await db.truck.delete({ where: { id: ARCH.truckId } })
  await db.trailer.delete({ where: { id: ARCH.trailerId } })
  await db.carrier.delete({ where: { id: ARCH.carrierId } })
}

async function cleanupArchiveDemo(): Promise<void> {
  // следы прошлого запуска: сущности могли остаться, если скрипт прервали
  await db.document.deleteMany({ where: { requestId: ARCH.requestId } })
  await db.event.deleteMany({ where: { requestId: ARCH.requestId } })
  await db.request.deleteMany({ where: { id: ARCH.requestId } })
  const existing = await db.carrier.findUnique({ where: { id: ARCH.carrierId }, select: { id: true } })
  if (!existing) return
  await db.request.updateMany({
    where: { winnerId: ARCH.carrierId },
    data: { status: 'DELETED', winnerId: null, driverId: null, truckId: null, trailerId: null },
  })
  await db.directoryPhoto.deleteMany({
    where: { OR: [{ refId: ARCH.driverId }, { refId: ARCH.truckId }, { refId: ARCH.trailerId }] },
  })
  await db.driver.deleteMany({ where: { id: ARCH.driverId } })
  await db.truck.deleteMany({ where: { id: ARCH.truckId } })
  await db.trailer.deleteMany({ where: { id: ARCH.trailerId } })
  await db.carrier.deleteMany({ where: { id: ARCH.carrierId } })
}

// ————————————————————————— main —————————————————————————

async function main(): Promise<void> {
  // предусловие: базовое наполнение (перевозчики/заявки) — без него демо
  // не к чему привязывать; сначала bun prisma/seed.ts
  const carrierCount = await db.carrier.count()
  const requestCount = await db.request.count()
  if (carrierCount === 0 || requestCount === 0) {
    console.error(
      'База пуста: сначала базовое наполнение — bun prisma/seed.ts (перевозчики, заявки Z-2295…Z-2307),\n' +
      'затем повторите этот скрипт (экипажи, сканы, свой парк, архив).',
    )
    process.exitCode = 1
    return
  }
  console.log('0/7 разрешение карточек справочника (ФИО/госномера → id)…')
  await resolveIds()
  console.log('1/7 карточки справочника…')
  await seedDirectoryCards()
  console.log('2/7 сканы справочника…')
  const photos = await seedPhotos()
  console.log(`   фото: ${photos}`)
  console.log('3/7 экипажи и документы заявок…')
  await seedRequests()
  console.log('4/7 собственный парк (рейсы 18–23.12)…')
  await seedOwnPark()
  console.log('5/7 очередь «АЭМЗ поток»…')
  await seedIntake()
  console.log('6/7 история заказов ATI.SU…')
  await seedAtiHistory()
  console.log('7/7 демо-архив…')
  await seedArchive()

  const counts = {
    водители: await db.driver.count(),
    тягачи: await db.truck.count(),
    прицепы: await db.trailer.count(),
    фото: await db.directoryPhoto.count(),
    заявки: await db.request.count(),
    документы: await db.document.count(),
    поток: await db.intakeRequest.count(),
    заказы_парка: await kdb.order.count(),
    рейсы_парка: await kdb.trip.count(),
    плечи_парка: await kdb.leg.count(),
    архив: await db.archiveEntry.count(),
    история_atisu: await kdb.atiDeal.count(),
  }
  console.log('ИТОГО:', JSON.stringify(counts, null, 2))
}

main()
  .catch((e) => { console.error('ОШИБКА:', e); process.exitCode = 1 })
  .finally(() => { void db.$disconnect(); void kdb.$disconnect() })
