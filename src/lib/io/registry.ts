/**
 * Реестр наборов данных для кнопок «Загрузить» и «Выгрузить» (единая система
 * разделов платформы). Один модуль — один источник правды о колонках:
 *
 *   • ШАБЛОН загрузки — колонки с заголовками и строкой-примером (xlsx);
 *   • ЗАГРУЗКА — файл по шаблону: каждая строка проверяется, запись создаётся
 *     или обновляется (ничего не стирается: пустые ячейки не затирают данные);
 *   • ВЫГРУЗКА — те же колонки, заполненные живыми данными раздела (xlsx).
 *
 * Набор = раздел + сущность. У каждой кнопки шаблона свой набор (водители,
 * тягачи, прицепы, заказы, контакты) — «для каждого шаблона своя кнопка».
 * Выгрузка без загрузки — там, где наполнять нечего: реестры, журнал, логи.
 *
 * Права: выгрузка — право просмотра раздела, загрузка — право изменения
 * (справочники: directory:addManual / own:directory, заказы: own:process,
 * контакты: section:contacts). Сервер проверяет их повторно — кнопки в
 * интерфейсе только прячут недоступное.
 */
import { db } from '@/lib/db'
import { db as kdb, OWN_CARRIER_ID } from '@/lib/kontur/db'
import { statusLabel } from '@/lib/status-map'
import { UNIFIED_STATUSES, unifiedCodeOfRequest, unifiedCodeOfOwnOrder, unifiedBackhaulPhase } from '@/lib/unified-codes'
import type { PermKey } from '@/lib/perm-catalog'

/** Колонка набора: заголовок в xlsx и ключ строки импорта */
export interface IoColumn {
  key: string
  header: string
  width: number
  /** импорт: ячейка обязательна */
  required?: boolean
  /** строка-пример в шаблоне */
  example: string
}

export type IoValue = string | number | boolean | null
/** строка набора: ключи колонок → значения */
export interface IoRow { [key: string]: IoValue }

export interface IoImportIssue { row: number; message: string }
export interface IoImportReport {
  title: string
  created: number
  updated: number
  errors: IoImportIssue[]
}

/** кто загружает: достаточно полей платформенной сессии для правил импорта */
export interface IoActor {
  id: string
  login: string
  name: string
  role: 'admin' | 'logist' | 'carrier'
  carrierId: string | null
}

export interface IoDataset {
  id: string
  /** человекочитаемое имя для шапки шаблона и журнала */
  title: string
  sheet: string
  /** база имени файла: шаблон «<file>-шаблон.xlsx», выгрузка «<file>-ДД.ММ.ГГГГ.xlsx» */
  file: string
  importable: boolean
  permView: PermKey
  permImport?: PermKey
  columns: IoColumn[]
  /** лист «Инструкция» шаблона: правила заполнения строкой на пункт */
  instruction: string[]
  /** выгрузка: строки живых данных (параметры — фильтры раздела) */
  loadRows: (params?: Record<string, string>) => Promise<IoRow[]>
  /** загрузка: применить строки файла (actor — кто загружает) */
  importRows?: (rows: IoRow[], actor: IoActor) => Promise<IoImportReport>
}

// ——————————————————————————————— разбор ячеек ———————————————————————————————

const norm = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase()

const cell = (v: IoValue | undefined): string => (v == null ? '' : String(v).trim())

/** число: запятая как десятичный разделитель — норма Excel в русском */
function num(v: IoValue | undefined): number | null {
  const raw = cell(v).replace(',', '.').replace(/\s/g, '')
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/** да/нет (нет/пусто — false; да — true) */
function bool(v: IoValue | undefined): boolean {
  const raw = norm(cell(v))
  return raw === 'да' || raw === 'yes' || raw === 'true' || raw === '1' || raw === '+'
}

/** дата: ДД.ММ.ГГГГ или ГГГГ-ММ-ДД (ISO); без сдвига поясов */
function date(v: IoValue | undefined): Date | null {
  const raw = cell(v)
  if (!raw) return null
  let d: Date | null = null
  const ru = raw.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/)
  if (ru) d = new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1]))
  else if (/^\d{4}-\d{2}-\d{2}/.test(raw)) d = new Date(raw.slice(0, 10) + 'T00:00:00')
  else {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) d = parsed
  }
  return d && !Number.isNaN(d.getTime()) ? d : null
}

const fmtDate = (d: Date | string | null | undefined): string => {
  if (!d) return '—'
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return '—'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(dt.getDate())}.${p(dt.getMonth() + 1)}.${dt.getFullYear()}`
}

const fmtDateTime = (d: Date | string | null | undefined): string => {
  if (!d) return '—'
  const dt = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(dt.getTime())) return '—'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(dt.getDate())}.${p(dt.getMonth() + 1)}.${dt.getFullYear()} ${p(dt.getHours())}:${p(dt.getMinutes())}`
}

// ——————————————————————————————— словари значений ———————————————————————————————

const OWNERSHIP_WORDS: Record<string, string> = {
  'собственный': 'OWNED', 'собственные': 'OWNED', 'своя': 'OWNED', own: 'OWNED', owned: 'OWNED',
  'наёмный': 'HIRED', 'наемный': 'HIRED', 'найм': 'HIRED', hired: 'HIRED',
  'аренда': 'LEASE', 'аренда-лизинг': 'LEASE', 'лизинг': 'LEASE', lease: 'LEASE',
}
const ownershipOf = (v: IoValue | undefined): string | null => {
  const raw = norm(cell(v))
  return raw ? OWNERSHIP_WORDS[raw] ?? null : null
}

const DRIVER_STATUS_WORDS: Record<string, string> = {
  'работает': 'active', 'активен': 'active', 'готов': 'active', active: 'active',
  'отпуск': 'vacation', vacation: 'vacation',
  'болеет': 'sick', 'больничный': 'sick', sick: 'sick',
  'другое': 'other', other: 'other',
}
const driverStatusOf = (v: IoValue | undefined): string | null => {
  const raw = norm(cell(v))
  return raw ? DRIVER_STATUS_WORDS[raw] ?? null : null
}

const CONTACT_KIND_WORDS: Record<string, string> = {
  'перевозчик': 'carrier', 'грузовладелец': 'shipper',
  'водитель': 'driver', 'другое': 'other',
}
const CONTACT_KIND_LABEL: Record<string, string> = {
  carrier: 'Перевозчик', shipper: 'Грузовладелец', driver: 'Водитель', other: 'Другое',
}
const CONTACT_SOURCE_LABEL: Record<string, string> = {
  manual: 'вручную', ati: 'ATI.SU', ai: 'нейросеть',
}

const OWN_PARK_LABEL = 'Собственный парк АЭМЗ'

function ownershipLabel(v: string): string {
  if (v === 'HIRED') return 'наёмный'
  if (v === 'LEASE') return 'аренда'
  return 'собственный'
}
function driverStatusLabel(v: string): string {
  if (v === 'vacation') return 'отпуск'
  if (v === 'sick') return 'болеет'
  if (v === 'other') return 'другое'
  return 'работает'
}

// ——————————————————————————————— справочники ———————————————————————————————

/** колонка «Компания»: нужна логисту в разделе привлечённого транспорта, не нужна в парке */
function companyColumn(withCompany: boolean, example: string): IoColumn[] {
  return withCompany
    ? [{ key: 'company', header: 'Компания (перевозчик)', width: 24, required: true, example }]
    : []
}

/** целевой перевозчик строки: перевозчик грузит в свою компанию, логист — по колонке «Компания» */
async function targetCarrier(
  row: IoRow,
  actor: IoActor,
  ownContour: boolean,
): Promise<{ id: string } | { error: string }> {
  if (ownContour) return { id: OWN_CARRIER_ID }
  if (actor.role === 'carrier') {
    return actor.carrierId ? { id: actor.carrierId } : { error: 'У учётной записи не указана компания' }
  }
  const name = cell(row.company)
  if (!name) return { error: 'Укажите компанию (перевозчика)' }
  const carriers = await db.carrier.findMany({ where: { ownFleet: false }, select: { id: true, name: true } })
  const n = norm(name)
  const hit = carriers.find((c) => norm(c.name) === n) ?? carriers.find((c) => norm(c.name).includes(n))
  return hit ? { id: hit.id } : { error: `Компания «${name}» не найдена в справочнике перевозчиков` }
}

/** общий импорт записей справочника: найти по ключу внутри перевозчика → обновить/создать */
async function importDirectoryRows<T extends { id: string }>(opts: {
  rows: IoRow[]
  actor: IoActor
  ownContour: boolean
  title: string
  required: (row: IoRow) => string | null
  list: (carrierId: string) => Promise<T[]>
  match: (rec: T, row: IoRow) => boolean
  /** ключевые поля создаваемой записи из строки (ФИО, госномер…) — обязательные колонки */
  keyData: (row: IoRow) => Record<string, unknown>
  /** поля записи из строки: только непустые ячейки (пустая ячейка не затирает) */
  patch: (row: IoRow) => Record<string, unknown>
  create: (carrierId: string, data: Record<string, unknown>) => Promise<T>
  update: (id: string, data: Record<string, unknown>) => Promise<T>
}): Promise<IoImportReport> {
  const report: IoImportReport = { title: opts.title, created: 0, updated: 0, errors: [] }
  const cache = new Map<string, T[]>()
  const list = async (carrierId: string) => {
    let arr = cache.get(carrierId)
    if (!arr) { arr = await opts.list(carrierId); cache.set(carrierId, arr) }
    return arr
  }
  for (let i = 0; i < opts.rows.length; i++) {
    const row = opts.rows[i]
    const line = i + 2 // +1 заголовок, +1 счёт строк с 1
    try {
      const miss = opts.required(row)
      if (miss) { report.errors.push({ row: line, message: miss }); continue }
      const target = await targetCarrier(row, opts.actor, opts.ownContour)
      if ('error' in target) { report.errors.push({ row: line, message: target.error }); continue }
      const existing = (await list(target.id)).find((r) => opts.match(r, row)) ?? null
      const data = opts.patch(row)
      if (existing) {
        await opts.update(existing.id, data)
        report.updated++
      } else {
        await opts.create(target.id, { ...opts.keyData(row), ...data })
        report.created++
      }
    } catch (e) {
      report.errors.push({ row: line, message: e instanceof Error ? e.message : 'Не удалось загрузить строку' })
    }
  }
  return report
}

/** водитель (единый справочник парка) */
function driversDataset(withCompany: boolean): IoDataset {
  const own = !withCompany
  return {
    id: withCompany ? 'directory-drivers' : 'own-drivers',
    title: own ? 'Водители — собственный парк АЭМЗ' : 'Водители — привлечённый транспорт',
    sheet: 'Водители',
    file: 'voditeli',
    importable: true,
    permView: own ? 'section:ownDirectory' : 'section:directory',
    permImport: own ? 'own:directory' : 'directory:addManual',
    columns: [
      { key: 'fullName', header: 'ФИО', width: 30, required: true, example: 'Иванов Иван Иванович' },
      ...companyColumn(withCompany, 'ООО «Транс-Лайн»'),
      { key: 'phone', header: 'Телефон', width: 18, example: '+7 900 123-45-67' },
      { key: 'citizenship', header: 'Гражданство', width: 16, example: 'Россия' },
      { key: 'birthDate', header: 'Дата рождения (ДД.ММ.ГГГГ)', width: 16, example: '12.05.1985' },
      { key: 'birthPlace', header: 'Место рождения', width: 24, example: 'г. Рязань' },
      { key: 'passport', header: 'Паспорт (серия и номер)', width: 18, example: '1234 567890' },
      { key: 'passportIssuedBy', header: 'Паспорт: кем выдан', width: 28, example: 'ОУФМС по Рязанской области' },
      { key: 'passportIssuedDate', header: 'Паспорт: дата выдачи', width: 16, example: '20.06.2010' },
      { key: 'address', header: 'Адрес регистрации', width: 32, example: 'Рязанская обл., г. Скопин' },
      { key: 'position', header: 'Должность', width: 18, example: 'Водитель' },
      { key: 'licenseUntil', header: 'ВУ действительно до', width: 16, example: '11.04.2028' },
      { key: 'status', header: 'Состояние (работает / отпуск / болеет / другое)', width: 22, example: 'работает' },
      { key: 'statusComment', header: 'Комментарий к состоянию', width: 24, example: 'в отпуске до 15.01' },
      { key: 'ownershipType', header: 'Принадлежность (собственный / наёмный / аренда)', width: 26, example: 'собственный' },
      { key: 'ownerName', header: 'Собственник (для наёмных и аренды)', width: 24, example: 'ИП Петров П. П.' },
      { key: 'leaseContract', header: 'Договор-основание', width: 22, example: '№ 47 от 01.02.2026' },
    ],
    instruction: [
      'Одна строка — один водитель. Столбец «ФИО» обязательный.',
      own
        ? 'Компания не нужна: все строки попадают в собственный парк АЭМЗ.'
        : 'Логист заполняет столбец «Компания» — водитель попадёт в справочник этой компании. Перевозчик грузит в свою компанию — столбец можно не заполнять.',
      'Если водитель с таким ФИО уже есть у компании — запись обновится, новая не создастся.',
      'Пустая ячейка не затирает: чтобы изменить поле, заполните его; чтобы оставить как есть — оставьте пустым.',
      'Состояние: работает / отпуск / болеет / другое. Принадлежность: собственный / наёмный / аренда.',
      'Даты — в формате ДД.ММ.ГГГГ.',
    ],
    loadRows: async () => {
      const drivers = await db.driver.findMany({
        where: own ? { carrierId: OWN_CARRIER_ID } : undefined,
        include: { carrier: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      })
      return drivers.map((d) => ({
        fullName: d.fullName,
        company: own ? OWN_PARK_LABEL : d.carrier.name,
        phone: d.phone,
        citizenship: d.citizenship,
        birthDate: d.birthDate,
        birthPlace: d.birthPlace,
        passport: d.passport,
        passportIssuedBy: d.passportIssuedBy,
        passportIssuedDate: d.passportIssuedDate,
        address: d.address,
        position: d.position,
        licenseUntil: d.licenseUntil ?? '—',
        status: driverStatusLabel(d.status),
        statusComment: d.statusComment ?? '',
        ownershipType: ownershipLabel(d.ownershipType),
        ownerName: d.ownerName,
        leaseContract: d.leaseContract,
      }))
    },
    importRows: (rows, actor) =>
      importDirectoryRows({
        rows,
        actor,
        ownContour: own,
        title: 'Водители',
        required: (row) => (cell(row.fullName) ? null : 'Укажите ФИО водителя'),
        list: (carrierId) =>
          db.driver.findMany({ where: { carrierId }, select: { id: true, fullName: true } }) as unknown as Promise<
            { id: string; fullName: string }[]
          >,
        match: (rec, row) => norm(rec.fullName) === norm(cell(row.fullName)),
        keyData: (row) => ({ fullName: cell(row.fullName) }),
        patch: (row) => {
          const data: Record<string, unknown> = {}
          const put = (key: string, v: string) => { if (v) data[key] = v }
          put('phone', cell(row.phone))
          put('citizenship', cell(row.citizenship))
          put('birthDate', cell(row.birthDate))
          put('birthPlace', cell(row.birthPlace))
          put('passport', cell(row.passport))
          put('passportIssuedBy', cell(row.passportIssuedBy))
          put('passportIssuedDate', cell(row.passportIssuedDate))
          put('address', cell(row.address))
          put('position', cell(row.position))
          put('licenseUntil', cell(row.licenseUntil))
          const st = driverStatusOf(row.status)
          if (st) data.status = st
          put('statusComment', cell(row.statusComment))
          const own1 = ownershipOf(row.ownershipType)
          if (own1) data.ownershipType = own1
          put('ownerName', cell(row.ownerName))
          put('leaseContract', cell(row.leaseContract))
          return data
        },
        create: (carrierId, data) => db.driver.create({ data: { carrierId, ...data } as never }),
        update: (id, data) => db.driver.update({ where: { id }, data: data as never }),
      }),
  }
}

/** тягачи (единый справочник парка) */
function trucksDataset(withCompany: boolean): IoDataset {
  const own = !withCompany
  return {
    id: withCompany ? 'directory-trucks' : 'own-trucks',
    title: own ? 'Тягачи — собственный парк АЭМЗ' : 'Тягачи — привлечённый транспорт',
    sheet: 'Тягачи',
    file: 'tyagachi',
    importable: true,
    permView: own ? 'section:ownDirectory' : 'section:directory',
    permImport: own ? 'own:directory' : 'directory:addManual',
    columns: [
      { key: 'plate', header: 'Госномер', width: 14, required: true, example: 'К 123 ТК 62' },
      { key: 'brand', header: 'Марка (модель)', width: 22, required: true, example: 'КАМАЗ 5490' },
      ...companyColumn(withCompany, 'ООО «Транс-Лайн»'),
      { key: 'vin', header: 'VIN', width: 20, example: 'XTC5490C123456789' },
      { key: 'sts', header: 'СТС', width: 14, example: '6262 123456' },
      { key: 'techTill', header: 'Техосмотр до', width: 14, example: '11.04.2027' },
      { key: 'color', header: 'Цвет', width: 12, example: 'белый' },
      { key: 'capacityT', header: 'Грузоподъёмность, т', width: 16, example: '20' },
      { key: 'volumeM3', header: 'Объём, м³', width: 12, example: '82' },
      { key: 'isRepair', header: 'В ремонте (да / нет)', width: 16, example: 'нет' },
      { key: 'ownershipType', header: 'Принадлежность (собственный / наёмный / аренда)', width: 26, example: 'собственный' },
      { key: 'owner', header: 'Собственник (для наёмных и аренды)', width: 24, example: 'ИП Петров П. П.' },
      { key: 'leaseContract', header: 'Договор-основание', width: 22, example: '№ 47 от 01.02.2026' },
    ],
    instruction: [
      'Одна строка — один тягач. Обязательные столбцы: «Госномер» и «Марка».',
      own
        ? 'Компания не нужна: все строки попадают в собственный парк АЭМЗ.'
        : 'Логист заполняет столбец «Компания». Перевозчик грузит в свою компанию — столбец можно не заполнять.',
      'Если тягач с таким госномером уже есть у компании — запись обновится.',
      'Пустая ячейка не затирает заполненное поле. Даты — ДД.ММ.ГГГГ.',
    ],
    loadRows: async () => {
      const trucks = await db.truck.findMany({
        where: own ? { carrierId: OWN_CARRIER_ID } : undefined,
        include: { carrier: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      })
      return trucks.map((t) => ({
        plate: t.plate,
        brand: t.brand,
        company: own ? OWN_PARK_LABEL : t.carrier.name,
        vin: t.vin,
        sts: t.sts,
        techTill: t.techTill,
        color: t.color,
        capacityT: t.capacityT ?? '—',
        volumeM3: t.volumeM3 ?? '—',
        isRepair: t.isRepair ? 'да' : 'нет',
        ownershipType: ownershipLabel(t.ownershipType),
        owner: t.owner,
        leaseContract: t.leaseContract,
      }))
    },
    importRows: (rows, actor) =>
      importDirectoryRows({
        rows,
        actor,
        ownContour: own,
        title: 'Тягачи',
        required: (row) =>
          cell(row.plate) ? (cell(row.brand) ? null : 'Укажите марку тягача') : 'Укажите госномер',
        list: (carrierId) =>
          db.truck.findMany({ where: { carrierId }, select: { id: true, plate: true } }) as unknown as Promise<
            { id: string; plate: string }[]
          >,
        match: (rec, row) => norm(rec.plate) === norm(cell(row.plate)),
        keyData: (row) => ({ plate: cell(row.plate) }),
        patch: (row) => {
          const data: Record<string, unknown> = {}
          const put = (key: string, v: string) => { if (v) data[key] = v }
          put('brand', cell(row.brand))
          put('vin', cell(row.vin))
          put('sts', cell(row.sts))
          put('techTill', cell(row.techTill))
          put('color', cell(row.color))
          const cap = num(row.capacityT)
          if (cap !== null) data.capacityT = cap
          const vol = num(row.volumeM3)
          if (vol !== null) data.volumeM3 = vol
          if (cell(row.isRepair)) data.isRepair = bool(row.isRepair)
          const own1 = ownershipOf(row.ownershipType)
          if (own1) data.ownershipType = own1
          put('owner', cell(row.owner))
          put('leaseContract', cell(row.leaseContract))
          return data
        },
        create: (carrierId, data) => db.truck.create({ data: { carrierId, plate: '', brand: '', ...data } as never }),
        update: (id, data) => db.truck.update({ where: { id }, data: data as never }),
      }),
  }
}

/** прицепы (единый справочник парка) */
function trailersDataset(withCompany: boolean): IoDataset {
  const own = !withCompany
  return {
    id: withCompany ? 'directory-trailers' : 'own-trailers',
    title: own ? 'Прицепы — собственный парк АЭМЗ' : 'Прицепы — привлечённый транспорт',
    sheet: 'Прицепы',
    file: 'pritsepy',
    importable: true,
    permView: own ? 'section:ownDirectory' : 'section:directory',
    permImport: own ? 'own:directory' : 'directory:addManual',
    columns: [
      { key: 'plate', header: 'Госномер', width: 14, required: true, example: 'АВ 4567 62' },
      { key: 'type', header: 'Тип', width: 18, required: true, example: 'шторный' },
      { key: 'brand', header: 'Марка', width: 16, example: 'МАЗ 931010' },
      ...companyColumn(withCompany, 'ООО «Транс-Лайн»'),
      { key: 'sts', header: 'СТС', width: 14, example: '6262 654321' },
      { key: 'techTill', header: 'Техосмотр до', width: 14, example: '11.04.2027' },
      { key: 'volumeM3', header: 'Объём, м³', width: 12, example: '92' },
      { key: 'sideLoadHeightM', header: 'Высота боковой загрузки, м', width: 20, example: '1,1' },
      { key: 'beltsCount', header: 'Ремней, шт', width: 12, example: '12' },
      { key: 'workingBoards', header: 'Рабочие борта (да / нет)', width: 18, example: 'да' },
      { key: 'isRepair', header: 'В ремонте (да / нет)', width: 16, example: 'нет' },
      { key: 'ownershipType', header: 'Принадлежность (собственный / наёмный / аренда)', width: 26, example: 'собственный' },
      { key: 'owner', header: 'Собственник (для наёмных и аренды)', width: 24, example: 'ИП Петров П. П.' },
      { key: 'leaseContract', header: 'Договор-основание', width: 22, example: '№ 47 от 01.02.2026' },
    ],
    instruction: [
      'Одна строка — один прицеп. Обязательные столбцы: «Госномер» и «Тип».',
      own
        ? 'Компания не нужна: все строки попадают в собственный парк АЭМЗ.'
        : 'Логист заполняет столбец «Компания». Перевозчик грузит в свою компанию — столбец можно не заполнять.',
      'Если прицеп с таким госномером уже есть у компании — запись обновится.',
      'Пустая ячейка не затирает заполненное поле. Даты — ДД.ММ.ГГГГ.',
    ],
    loadRows: async () => {
      const trailers = await db.trailer.findMany({
        where: own ? { carrierId: OWN_CARRIER_ID } : undefined,
        include: { carrier: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      })
      return trailers.map((t) => ({
        plate: t.plate,
        type: t.type,
        brand: t.brand,
        company: own ? OWN_PARK_LABEL : t.carrier.name,
        sts: t.sts,
        techTill: t.techTill,
        volumeM3: t.volumeM3 ?? '—',
        sideLoadHeightM: t.sideLoadHeightM ?? '—',
        beltsCount: t.beltsCount ?? '—',
        workingBoards: t.workingBoards ? 'да' : 'нет',
        isRepair: t.isRepair ? 'да' : 'нет',
        ownershipType: ownershipLabel(t.ownershipType),
        owner: t.owner,
        leaseContract: t.leaseContract,
      }))
    },
    importRows: (rows, actor) =>
      importDirectoryRows({
        rows,
        actor,
        ownContour: own,
        title: 'Прицепы',
        required: (row) =>
          cell(row.plate) ? (cell(row.type) ? null : 'Укажите тип прицепа') : 'Укажите госномер',
        list: (carrierId) =>
          db.trailer.findMany({ where: { carrierId }, select: { id: true, plate: true } }) as unknown as Promise<
            { id: string; plate: string }[]
          >,
        match: (rec, row) => norm(rec.plate) === norm(cell(row.plate)),
        keyData: (row) => ({ plate: cell(row.plate) }),
        patch: (row) => {
          const data: Record<string, unknown> = {}
          const put = (key: string, v: string) => { if (v) data[key] = v }
          put('type', cell(row.type))
          put('brand', cell(row.brand))
          put('sts', cell(row.sts))
          put('techTill', cell(row.techTill))
          const vol = num(row.volumeM3)
          if (vol !== null) data.volumeM3 = vol
          const h = num(row.sideLoadHeightM)
          if (h !== null) data.sideLoadHeightM = h
          const belts = num(row.beltsCount)
          if (belts !== null) data.beltsCount = Math.trunc(belts)
          if (cell(row.workingBoards)) data.workingBoards = bool(row.workingBoards)
          if (cell(row.isRepair)) data.isRepair = bool(row.isRepair)
          const own1 = ownershipOf(row.ownershipType)
          if (own1) data.ownershipType = own1
          put('owner', cell(row.owner))
          put('leaseContract', cell(row.leaseContract))
          return data
        },
        create: (carrierId, data) => db.trailer.create({ data: { carrierId, plate: '', type: '', ...data } as never }),
        update: (id, data) => db.trailer.update({ where: { id }, data: data as never }),
      }),
  }
}

// ——————————————————————————————— заказы (собственный транспорт) ———————————————————————————————

/** отображаемый статус заказа — ЕДИНАЯ СИСТЕМА (коды 10–97): колонка
 *  экспорта = «код · слово справочника», как в реестрах платформы */
interface OrderLinkText {
  tripStatus: string
  legStatus: string
  ackStatus: string | null
  waitingReturn: boolean
  returnStatuses: string[]
}
function orderStatusText(status: string, link?: OrderLinkText): string {
  if (status === 'cancelled') return '97 · Отменён'
  if (!link) {
    // «Новый» и «К планированию» объединены — один статус до назначения состава
    return status === 'new' || status === 'ready_to_plan' ? '30 · Подбор экипажа' : status
  }
  const backhaul = unifiedBackhaulPhase(
    link.tripStatus, link.legStatus, link.waitingReturn, link.returnStatuses,
  )
  const code = unifiedCodeOfOwnOrder(
    status, link.tripStatus, link.ackStatus, link.legStatus,
    link.tripStatus === 'completed', backhaul,
  )
  const meta = UNIFIED_STATUSES[code]
  return meta ? `${code} · ${meta.label}` : status
}
const ORDER_SOURCE_LABEL: Record<string, string> = {
  manual: 'вручную',
  csv: 'загрузка файла',
  intake: 'АЭМЗ поток',
  api: 'ATI.SU (API)',
}

/** связь заказ → рейс (плечо с orderId) для отображаемого статуса */
async function orderLinks(): Promise<Map<string, OrderLinkText>> {
  // Trip и Leg в prisma-клиенте диспетчерской без связей — собираем вручную, как /api/state
  const [trips, legs] = await Promise.all([
    kdb.trip.findMany({ select: { id: true, status: true, ackStatus: true, waitingReturn: true } }),
    kdb.leg.findMany({ select: { tripId: true, orderId: true, type: true, status: true } }),
  ])
  const tripById = new Map(trips.map((t) => [t.id, t]))
  const returnsByTrip = new Map<string, string[]>()
  for (const leg of legs) {
    if (leg.type === 'return') {
      const arr = returnsByTrip.get(leg.tripId) ?? []
      arr.push(leg.status)
      returnsByTrip.set(leg.tripId, arr)
    }
  }
  const map = new Map<string, OrderLinkText>()
  for (const leg of legs) {
    if (leg.orderId && !map.has(leg.orderId) && leg.type === 'main') {
      const t = tripById.get(leg.tripId)
      map.set(leg.orderId, {
        tripStatus: t?.status ?? '',
        legStatus: leg.status,
        ackStatus: t?.ackStatus ?? null,
        waitingReturn: t?.waitingReturn ?? false,
        returnStatuses: returnsByTrip.get(leg.tripId) ?? [],
      })
    }
  }
  return map
}

const ownOrdersDataset: IoDataset = {
  id: 'own-orders',
  title: 'Заказы (собственный транспорт)',
  sheet: 'Заказы',
  file: 'zakazy',
  importable: true,
  permView: 'section:ownRequests',
  permImport: 'own:process',
  columns: [
    { key: 'number', header: 'Номер заказа', width: 18, required: true, example: 'ЗК-1046' },
    { key: 'customer', header: 'Заказчик', width: 24, example: 'АЭМЗ — цех №2' },
    { key: 'product', header: 'Продукт', width: 26, example: 'Прокат листовой' },
    { key: 'loadPoint', header: 'Погрузка (адрес)', width: 28, example: 'Рязанская обл., г. Скопин, ул. Заводская, 1' },
    { key: 'unloadPoint', header: 'Разгрузка (адрес)', width: 28, example: 'г. Воронеж, ул. Дорожная, 12' },
    { key: 'loadDatePlan', header: 'Дата погрузки (ДД.ММ.ГГГГ)', width: 18, example: '02.12.2026' },
    { key: 'unloadDatePlan', header: 'Дата выгрузки (ДД.ММ.ГГГГ)', width: 18, example: '03.12.2026' },
    { key: 'tariff', header: 'Ставка, ₽', width: 12, example: '48000' },
    { key: 'kp', header: 'КП (коммерческое предложение)', width: 18, example: 'КП-2071' },
    { key: 'extra', header: 'Примечание', width: 28, example: 'пропуск оформлен' },
  ],
  instruction: [
    'Одна строка — один заказ. Обязательный столбец: «Номер заказа».',
    'Заказ с таким номером уже есть — запись обновится (статус и рейс не трогаются); нового нет — создастся со статусом «Новый».',
    'Пустая ячейка не затирает заполненное поле. Даты — ДД.ММ.ГГГГ.',
    'Загруженные заказы видны в разделе «Заказы» и в «Реестре рейсов и заказов».',
  ],
  loadRows: async () => {
    const orders = await kdb.order.findMany({ orderBy: { createdAt: 'desc' } })
    const links = await orderLinks()
    return orders.map((o) => ({
      number: o.number,
      externalId: o.externalId,
      status: orderStatusText(o.status, links.get(o.id)),
      customer: o.customer,
      product: o.product,
      loadPoint: o.loadPoint,
      unloadPoint: o.unloadPoint,
      loadDatePlan: fmtDate(o.loadDatePlan),
      unloadDatePlan: fmtDate(o.unloadDatePlan),
      tariff: o.tariff ?? '—',
      kp: o.kp ?? '—',
      source: ORDER_SOURCE_LABEL[o.source] ?? o.source,
      extra: o.extra ?? '',
      createdAt: fmtDateTime(o.createdAt),
    }))
  },
  importRows: async (rows) => {
    const report: IoImportReport = { title: 'Заказы', created: 0, updated: 0, errors: [] }
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const line = i + 2
      try {
        const number = cell(row.number)
        if (!number) { report.errors.push({ row: line, message: 'Укажите номер заказа' }); continue }
        const patch: Record<string, unknown> = {}
        const put = (key: string, v: string) => { if (v) patch[key] = v }
        put('customer', cell(row.customer))
        put('product', cell(row.product))
        put('loadPoint', cell(row.loadPoint))
        put('unloadPoint', cell(row.unloadPoint))
        const ld = date(row.loadDatePlan)
        if (ld) patch.loadDatePlan = ld
        const ud = date(row.unloadDatePlan)
        if (ud) patch.unloadDatePlan = ud
        const tariff = num(row.tariff)
        if (tariff !== null) patch.tariff = tariff
        put('kp', cell(row.kp))
        put('extra', cell(row.extra))
        const existing = await kdb.order.findUnique({ where: { externalId: number } })
        if (existing) {
          await kdb.order.update({ where: { id: existing.id }, data: patch as never })
          report.updated++
        } else {
          await kdb.order.create({
            data: { externalId: number, number, status: 'new', source: 'csv', ...patch } as never,
          })
          report.created++
        }
      } catch (e) {
        report.errors.push({ row: line, message: e instanceof Error ? e.message : 'Не удалось загрузить строку' })
      }
    }
    return report
  },
}

// ——————————————————————— реестр заявок / реестр рейсов (привлечённый транспорт) ———————————————————————

const requestsRegistryDataset: IoDataset = {
  id: 'requests-registry',
  title: 'Реестр заявок',
  sheet: 'Заявки',
  file: 'reestr-zayavok',
  importable: false,
  permView: 'section:requests',
  columns: [
    { key: 'number', header: 'Номер', width: 14, example: 'ЗП-0042' },
    { key: 'status', header: 'Статус', width: 22, example: '70 · В пути' },
    { key: 'createdAt', header: 'Создана', width: 17, example: '12.11.2026 10:24' },
    { key: 'createdBy', header: 'Создал (логист)', width: 20, example: 'Егорова А.' },
    { key: 'route', header: 'Маршрут', width: 38, example: 'Скопин → Ростов-на-Дону' },
    { key: 'cargo', header: 'Груз', width: 24, example: 'Прокат листовой' },
    { key: 'tonnage', header: 'Вес, т', width: 10, example: '22' },
    { key: 'truckType', header: 'Тип ТС', width: 18, example: 'штора' },
    { key: 'loadDate', header: 'Дата погрузки', width: 14, example: '13.11.2026' },
    { key: 'loadWindow', header: 'Окно погрузки', width: 14, example: '08:00–14:00' },
    { key: 'customer', header: 'Заказчик', width: 22, example: 'Абинский ЭМЗ' },
    { key: 'unloadDate', header: 'Дата выгрузки', width: 14, example: '14.11.2026' },
    { key: 'unloadWindow', header: 'Окно выгрузки', width: 14, example: '09:00–18:00' },
    { key: 'consignee', header: 'Грузополучатель', width: 28, example: 'ООО «СтройМеталл» · ИНН 2311000000' },
    { key: 'deadline', header: 'Дедлайн', width: 17, example: '14.11.2026 18:00' },
    { key: 'startRate', header: 'Ставка старт, ₽', width: 14, example: '52000' },
    { key: 'bestRate', header: 'Лучшая ставка, ₽', width: 16, example: '47500' },
    { key: 'bidsCount', header: 'Ставок', width: 9, example: '3' },
    { key: 'winnerName', header: 'Перевозчик', width: 24, example: 'ООО «Транс-Лайн»' },
    { key: 'savings', header: 'Экономия, ₽', width: 13, example: '4500' },
  ],
  instruction: ['Выгрузка реестра заявок: колонки раздела «Реестр заявок» вживую. Загрузки обратно нет — заявки создаёт логист вручную или загрузкой файла.'],
  loadRows: async () => {
    const requests = await db.request.findMany({
      orderBy: { createdAt: 'desc' },
      include: { bids: { select: { amount: true, withdrawn: true } }, winner: { select: { name: true } } },
    })
    return requests.map((r) => {
      const live = r.bids.filter((b) => !b.withdrawn)
      const bestRate = live.length ? Math.min(...live.map((b) => b.amount)) : null
      const savings = bestRate !== null && bestRate < r.startRate ? r.startRate - bestRate : null
      return {
        number: r.number,
        status: `${unifiedCodeOfRequest(r.status)} · ${UNIFIED_STATUSES[unifiedCodeOfRequest(r.status)]?.label ?? r.status}`,
        createdAt: fmtDateTime(r.createdAt),
        createdBy: r.createdBy,
        route: `${r.fromPoint} → ${r.toPoint}`,
        cargo: r.cargo,
        tonnage: r.tonnage,
        truckType: r.truckType,
        loadDate: r.loadDate,
        loadWindow: r.loadWindow,
        customer: r.customer || '—',
        unloadDate: r.unloadDate && r.unloadDate !== '—' ? r.unloadDate : '—',
        unloadWindow: r.unloadWindow || '—',
        consignee: r.consigneeName
          ? `${r.consigneeName}${r.consigneeInn ? ` · ИНН ${r.consigneeInn}` : ''}`
          : '—',
        deadline: r.deadline ? fmtDateTime(r.deadline) : '—',
        startRate: r.startRate,
        bestRate: bestRate ?? '—',
        bidsCount: live.length,
        winnerName: r.winner?.name ?? '—',
        savings: savings ?? '—',
      }
    })
  },
}

const TRIP_STATUSES = ['AWARDED', 'DOCS_REVIEW', 'AT_LOGIST', 'CONFIRMED', 'CLOSED']

const tripsRegistryDataset: IoDataset = {
  id: 'trips-registry',
  title: 'Реестр рейсов (привлечённый транспорт)',
  sheet: 'Рейсы',
  file: 'reestr-reysov',
  importable: false,
  permView: 'section:registry',
  columns: [
    { key: 'number', header: 'Заявка', width: 14, example: 'ЗП-0042' },
    { key: 'status', header: 'Статус', width: 22, example: '70 · В пути' },
    { key: 'winnerName', header: 'Перевозчик', width: 24, example: 'ООО «Транс-Лайн»' },
    { key: 'driver', header: 'Водитель', width: 26, example: 'Иванов И. И.' },
    { key: 'truck', header: 'Тягач', width: 16, example: 'К 123 ТК 62' },
    { key: 'trailer', header: 'Прицеп', width: 16, example: 'АВ 4567 62' },
    { key: 'route', header: 'Маршрут', width: 38, example: 'Скопин → Ростов-на-Дону' },
    { key: 'cargo', header: 'Груз', width: 24, example: 'Прокат листовой' },
    { key: 'tonnage', header: 'Вес, т', width: 10, example: '22' },
    { key: 'bestRate', header: 'Ставка, ₽', width: 14, example: '47500' },
    { key: 'loadDate', header: 'Дата погрузки', width: 14, example: '13.11.2026' },
    { key: 'createdAt', header: 'Создана', width: 17, example: '12.11.2026 10:24' },
    { key: 'savings', header: 'Экономия, ₽', width: 13, example: '4500' },
  ],
  instruction: ['Выгрузка реестра рейсов: заявки от «Назначена перевозчику» до «Рейс закрыт», с составом экипажа.'],
  loadRows: async () => {
    const requests = await db.request.findMany({
      where: { status: { in: TRIP_STATUSES } },
      orderBy: { createdAt: 'desc' },
      include: { bids: { select: { amount: true, withdrawn: true } }, winner: { select: { name: true } } },
    })
    const drivers = await db.driver.findMany({ select: { id: true, fullName: true } })
    const trucks = await db.truck.findMany({ select: { id: true, plate: true } })
    const trailers = await db.trailer.findMany({ select: { id: true, plate: true } })
    const driverName = new Map(drivers.map((d) => [d.id, d.fullName]))
    const truckPlate = new Map(trucks.map((t) => [t.id, t.plate]))
    const trailerPlate = new Map(trailers.map((t) => [t.id, t.plate]))
    return requests.map((r) => {
      const live = r.bids.filter((b) => !b.withdrawn)
      const bestRate = live.length ? Math.min(...live.map((b) => b.amount)) : null
      const savings = bestRate !== null && bestRate < r.startRate ? r.startRate - bestRate : null
      return {
        number: r.number,
        status: `${unifiedCodeOfRequest(r.status)} · ${UNIFIED_STATUSES[unifiedCodeOfRequest(r.status)]?.label ?? r.status}`,
        winnerName: r.winner?.name ?? '—',
        driver: r.driverId ? driverName.get(r.driverId) ?? '—' : '—',
        truck: r.truckId ? truckPlate.get(r.truckId) ?? '—' : '—',
        trailer: r.trailerId ? trailerPlate.get(r.trailerId) ?? '—' : '—',
        route: `${r.fromPoint} → ${r.toPoint}`,
        cargo: r.cargo,
        tonnage: r.tonnage,
        bestRate: bestRate ?? '—',
        loadDate: r.loadDate,
        createdAt: fmtDateTime(r.createdAt),
        savings: savings ?? '—',
      }
    })
  },
}

// ——————————————————————— реестр рейсов и заказов (собственный транспорт) ———————————————————————

const TRIP_STATUS_TEXT: Record<string, string> = {
  draft: 'Черновик', active: 'Активен', completed: 'Завершён', cancelled: 'Отменён',
}
const ACK_TEXT: Record<string, string> = {
  pending: 'Ожидает подтверждения', acknowledged: 'Подтверждён', problem: 'Проблема',
}

const ownTripsRegistryDataset: IoDataset = {
  id: 'own-registry-trips',
  title: 'Реестр рейсов (собственный транспорт)',
  sheet: 'Рейсы',
  file: 'reestr-reysov-sobstvennye',
  importable: false,
  permView: 'section:ownRegistry',
  columns: [
    { key: 'createdAt', header: 'Создан', width: 12, example: '12.11.2026' },
    { key: 'driver', header: 'Водитель', width: 26, example: 'Иванов И. И.' },
    { key: 'vehicle', header: 'Тягач', width: 16, example: 'К 123 ТК 62' },
    { key: 'trailer', header: 'Прицеп', width: 16, example: 'АВ 4567 62' },
    { key: 'route', header: 'Маршрут', width: 40, example: 'Скопин → Воронеж' },
    { key: 'legs', header: 'Плечей', width: 9, example: '1' },
    { key: 'km', header: 'Пробег, км', width: 12, example: '310' },
    { key: 'ack', header: 'Подтверждение', width: 26, example: 'Подтверждён' },
    { key: 'docs', header: 'Документы', width: 22, example: 'в порядке' },
    { key: 'status', header: 'Статус', width: 14, example: 'Активен' },
    { key: 'startedAt', header: 'Начало', width: 17, example: '13.11.2026 08:10' },
    { key: 'endedAt', header: 'Окончание', width: 17, example: '13.11.2026 19:40' },
  ],
  instruction: ['Выгрузка рейсов собственного транспорта: как в сводном реестре, с составом и пробегом.'],
  loadRows: async () => {
    const trips = await kdb.trip.findMany({ orderBy: { createdAt: 'desc' } })
    const legs = await kdb.leg.findMany({ orderBy: [{ tripId: 'asc' }, { seq: 'asc' }] })
    const legsByTrip = new Map<string, typeof legs>()
    for (const leg of legs) {
      const arr = legsByTrip.get(leg.tripId) || []
      arr.push(leg)
      legsByTrip.set(leg.tripId, arr)
    }
    const [drivers, vehicles, trailers] = await Promise.all([
      kdb.driver.findMany(),
      kdb.vehicle.findMany(),
      kdb.trailer.findMany(),
    ])
    const driverName = new Map(drivers.map((d) => [d.id, d.fullName]))
    const vehiclePlate = new Map(vehicles.map((v) => [v.id, v.plate]))
    const trailerPlate = new Map(trailers.map((t) => [t.id, t.plate]))
    return trips.map((t) => {
      const tl = legsByTrip.get(t.id) ?? []
      const km = tl.reduce((n, l) => n + (l.kmFact ?? l.kmPlan ?? 0), 0)
      const docsPending = tl.filter((l) => l.docsPending).length
      const docsLost = tl.filter((l) => l.docsLost).length
      const docs = docsLost > 0 ? `утрачено: ${docsLost}` : docsPending > 0 ? `ожидается: ${docsPending}` : 'в порядке'
      const ack = t.ackStatus === 'problem' && t.ackProblemReason
        ? `Проблема: ${t.ackProblemReason}`
        : ACK_TEXT[t.ackStatus] ?? t.ackStatus
      return {
        createdAt: fmtDate(t.createdAt),
        driver: driverName.get(t.driverId) ?? '—',
        vehicle: vehiclePlate.get(t.vehicleId) ?? '—',
        trailer: t.trailerId ? trailerPlate.get(t.trailerId) ?? '—' : '—',
        route: tl.length ? `${tl[0].loadPoint} → ${tl[tl.length - 1].unloadPoint}` : '—',
        legs: tl.length,
        km: km || '—',
        ack,
        docs,
        status: TRIP_STATUS_TEXT[t.status] ?? t.status,
        startedAt: fmtDateTime(t.startedAt),
        endedAt: fmtDateTime(t.endedAt),
      }
    })
  },
}

const ownRegistryOrdersDataset: IoDataset = {
  id: 'own-registry-orders',
  title: 'Реестр заказов (собственный транспорт)',
  sheet: 'Заказы',
  file: 'reestr-zakazov-sobstvennye',
  importable: false,
  permView: 'section:ownRegistry',
  columns: [
    { key: 'number', header: 'Номер', width: 16, example: 'ЗК-1046' },
    { key: 'status', header: 'Статус', width: 18, example: '32 · Задание отправлено' },
    { key: 'customer', header: 'Заказчик', width: 24, example: 'АЭМЗ — цех №2' },
    { key: 'route', header: 'Маршрут', width: 40, example: 'Скопин → Воронеж' },
    { key: 'loadDatePlan', header: 'Дата погрузки', width: 14, example: '02.12.2026' },
    { key: 'unloadDatePlan', header: 'Дата выгрузки', width: 14, example: '03.12.2026' },
    { key: 'tariff', header: 'Ставка, ₽', width: 12, example: '48000' },
    { key: 'kp', header: 'КП', width: 14, example: 'КП-2071' },
    { key: 'createdAt', header: 'Создан', width: 17, example: '01.12.2026 09:30' },
  ],
  instruction: ['Выгрузка заказов собственного транспорта: как в сводном реестре, одним файлом.'],
  loadRows: async () => {
    const orders = await kdb.order.findMany({ orderBy: { createdAt: 'desc' } })
    const links = await orderLinks()
    return orders.map((o) => ({
      number: o.number,
      status: orderStatusText(o.status, links.get(o.id)),
      customer: o.customer,
      route: `${o.loadPoint} → ${o.unloadPoint}`,
      loadDatePlan: fmtDate(o.loadDatePlan),
      unloadDatePlan: fmtDate(o.unloadDatePlan),
      tariff: o.tariff ?? '—',
      kp: o.kp ?? '—',
      createdAt: fmtDateTime(o.createdAt),
    }))
  },
}

// ——————————————————————————————— память контактов ———————————————————————————————

const contactsDataset: IoDataset = {
  id: 'contacts',
  title: 'Память контактов',
  sheet: 'Контакты',
  file: 'kontakty',
  importable: true,
  permView: 'section:contacts',
  permImport: 'section:contacts',
  columns: [
    { key: 'name', header: 'ФИО', width: 28, required: true, example: 'Смирнов Сергей' },
    { key: 'company', header: 'Организация', width: 26, example: 'ООО «Автотранс»' },
    { key: 'kind', header: 'Тип (перевозчик / грузовладелец / водитель / другое)', width: 30, example: 'перевозчик' },
    { key: 'phone', header: 'Телефон', width: 18, example: '+7 900 111-22-33' },
    { key: 'email', header: 'Email', width: 22, example: 's.smirnov@avtotrans.ru' },
    { key: 'rating', header: 'Рейтинг (0–5)', width: 12, example: '4' },
    { key: 'notes', header: 'Заметка', width: 40, example: 'возит аккуратно, платит в срок' },
  ],
  instruction: [
    'Одна строка — один контакт. Обязательный столбец: «ФИО».',
    'Контакт с таким ФИО и организацией уже есть — запись обновится; нового нет — создастся.',
    'Тип: перевозчик / грузовладелец / водитель / другое. Рейтинг — целое от 0 до 5.',
    'Пустая ячейка не затирает заполненное поле.',
  ],
  loadRows: async () => {
    const contacts = await db.memoryContact.findMany({
      include: { _count: { select: { deals: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return contacts.map((c) => ({
      name: c.name,
      company: c.company,
      kind: CONTACT_KIND_LABEL[c.kind] ?? c.kind,
      phone: c.phone,
      email: c.email,
      rating: c.rating,
      notes: c.notes,
      source: CONTACT_SOURCE_LABEL[c.source] ?? c.source,
      atiRef: c.atiRef ?? '',
      dealsTotal: c._count.deals,
      createdAt: fmtDateTime(c.createdAt),
    }))
  },
  importRows: async (rows) => {
    const report: IoImportReport = { title: 'Контакты', created: 0, updated: 0, errors: [] }
    const key = (name: string, company: string) => `${norm(name)}|${norm(company)}`
    const existing = await db.memoryContact.findMany({ select: { id: true, name: true, company: true } })
    const byKey = new Map(existing.map((c) => [key(c.name, c.company), c.id]))
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const line = i + 2
      try {
        const name = cell(row.name)
        if (!name) { report.errors.push({ row: line, message: 'Укажите ФИО контакта' }); continue }
        const company = cell(row.company)
        const data: Record<string, unknown> = {}
        const put = (k: string, v: string) => { if (v) data[k] = v }
        const kindRaw = norm(cell(row.kind))
        if (kindRaw) {
          const kind = CONTACT_KIND_WORDS[kindRaw]
          if (!kind) { report.errors.push({ row: line, message: 'Тип: перевозчик, грузовладелец, водитель или другое' }); continue }
          data.kind = kind
        }
        put('company', company)
        put('phone', cell(row.phone))
        put('email', cell(row.email))
        const rating = num(row.rating)
        if (rating !== null) data.rating = Math.max(0, Math.min(5, Math.round(rating)))
        put('notes', cell(row.notes))
        const found = byKey.get(key(name, company))
        if (found) {
          await db.memoryContact.update({ where: { id: found }, data: data as never })
          report.updated++
        } else {
          const created = await db.memoryContact.create({
            data: { name, source: 'manual', ...data } as never,
          })
          byKey.set(key(name, company), created.id)
          report.created++
        }
      } catch (e) {
        report.errors.push({ row: line, message: e instanceof Error ? e.message : 'Не удалось загрузить строку' })
      }
    }
    return report
  },
}

// ——————————————————————————————— журнал и логи ———————————————————————————————

const journalDataset: IoDataset = {
  id: 'journal',
  title: 'Журнал событий',
  sheet: 'Журнал',
  file: 'zhurnal-sobytij',
  importable: false,
  permView: 'section:journal',
  columns: [
    { key: 'createdAt', header: 'Дата и время', width: 17, example: '28.11.2026 14:03' },
    { key: 'type', header: 'Событие', width: 26, example: 'REQUEST_CREATED' },
    { key: 'message', header: 'Что произошло', width: 60, example: 'Логист создал заявку ЗП-0042' },
    { key: 'actor', header: 'Кто', width: 24, example: 'Егорова А. (logist)' },
    { key: 'level', header: 'Уровень', width: 10, example: 'INFO' },
    { key: 'contour', header: 'Источник', width: 15, example: 'платформа' },
    { key: 'source', header: 'Источник', width: 22, example: 'api/requests' },
    { key: 'requestNumber', header: 'Заявка', width: 14, example: 'ЗП-0042' },
    { key: 'carrierName', header: 'Перевозчик', width: 24, example: 'ООО «Транс-Лайн»' },
  ],
  instruction: ['Выгрузка журнала событий: кто что делал на платформе. Загрузки нет — журнал пишет сама платформа.'],
  loadRows: async (params = {}) => {
    const where: { level?: string; actorLogin?: string; actorName?: string } = {}
    if (params.level && params.level !== 'ALL') where.level = params.level
    if (params.actorLogin) where.actorLogin = params.actorLogin
    else if (params.actorName) where.actorName = params.actorName
    const rows = await db.platformLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 2000 })
    return rows.map((r) => ({
      createdAt: fmtDateTime(r.createdAt),
      type: r.type,
      message: r.message,
      actor: r.actorName ? `${r.actorName}${r.actorRole ? ` (${r.actorRole})` : ''}` : '—',
      level: r.level,
      contour: r.contour === 'dispatcher' ? 'диспетчерская' : 'платформа',
      source: r.source,
      requestNumber: r.requestNumber ?? '',
      carrierName: r.carrierName ?? '',
    }))
  },
}

const TECH_KIND_TEXT: Record<string, string> = {
  api: 'Вызов API', server: 'Сервер', client: 'Интерфейс', system: 'Система',
}

const techLogDataset: IoDataset = {
  id: 'tech-log',
  title: 'Логи платформы',
  sheet: 'Логи',
  file: 'logi-platformy',
  importable: false,
  permView: 'section:journal',
  columns: [
    { key: 'ts', header: 'Дата и время', width: 18, example: '28.11.2026 14:03:11' },
    { key: 'kind', header: 'Вид', width: 13, example: 'Вызов API' },
    { key: 'message', header: 'Сообщение', width: 70, example: 'POST /api/requests → 200' },
    { key: 'method', header: 'Метод', width: 9, example: 'POST' },
    { key: 'path', header: 'Путь', width: 34, example: '/api/requests' },
    { key: 'status', header: 'Код', width: 8, example: '200' },
    { key: 'ms', header: 'мс', width: 9, example: '86' },
    { key: 'level', header: 'Уровень', width: 10, example: 'info' },
  ],
  instruction: ['Выгрузка технических логов: вызовы API, коды ответов и задержки — как в разделе «Логи платформы», с учётом открытых фильтров.'],
  loadRows: async (params = {}) => {
    const { techSnapshot } = await import('@/lib/tech-log')
    let entries = techSnapshot().entries
    const kind = params.kind && params.kind !== 'all' ? params.kind : ''
    if (kind) entries = entries.filter((e) => e.kind === kind)
    const q = (params.q ?? '').trim().toLowerCase()
    if (q) {
      entries = entries.filter((e) =>
        [e.message, e.path, e.method, e.status !== null ? String(e.status) : ''].some((v) =>
          (v ?? '').toLowerCase().includes(q),
        ),
      )
    }
    return entries.map((e) => ({
      ts: fmtDateTime(new Date(e.ts)),
      kind: TECH_KIND_TEXT[e.kind] ?? e.kind,
      message: e.message,
      method: e.method ?? '',
      path: e.path ?? '',
      status: e.status ?? '',
      ms: e.ms ?? '',
      level: e.level,
    }))
  },
}

// ——————————————————————————————— реестр наборов ———————————————————————————————

/** Журнал нейропроверки водителей: когда и кто проверял паспорт, чем закончилось */
const driverVerificationsDataset: IoDataset = {
  id: 'driver-verifications',
  title: 'Нейропроверка водителей — журнал проверок паспортов',
  sheet: 'Проверки',
  file: 'neyroproverka-voditeley',
  importable: false,
  permView: 'section:verify',
  columns: [
    { key: 'checkedAt', header: 'Дата и время', width: 18, example: '13.12.2026 11:20' },
    { key: 'driver', header: 'Водитель', width: 30, example: 'Иванов Иван Иванович' },
    { key: 'company', header: 'Компания', width: 26, example: 'Собственный парк АЭМЗ' },
    { key: 'status', header: 'Итог', width: 16, example: 'Проверен' },
    { key: 'message', header: 'Что сверило', width: 60, example: 'Паспорт сверён со справочником нейросетью — расхождений нет' },
    { key: 'source', header: 'Откуда', width: 22, example: 'Экран «Водители»' },
    { key: 'checkedBy', header: 'Кто проверил', width: 20, example: 'Смирнова Елена' },
    { key: 'quality', header: 'Качество фото', width: 14, example: '88' },
    { key: 'engine', header: 'Нейросеть', width: 16, example: 'paddle-ocr' },
  ],
  instruction: ['Выгрузка журнала нейропроверки паспортов водителей: экран «Проверка документов» → «Водители» и сверки при подтверждении заявок.'],
  loadRows: async () => {
    const [checks, drivers] = await Promise.all([
      db.driverVerification.findMany({ orderBy: { checkedAt: 'desc' }, take: 500 }),
      db.driver.findMany({ include: { carrier: { select: { name: true, ownFleet: true } } } }),
    ])
    const driverName = new Map(drivers.map((d) => [d.id, d.fullName]))
    const companyOf = new Map(drivers.map((d) => [d.id, d.carrier.ownFleet ? 'Собственный парк АЭМЗ' : d.carrier.name]))
    return checks.map((c) => ({
      checkedAt: fmtDateTime(c.checkedAt),
      driver: driverName.get(c.driverId) ?? '—',
      company: companyOf.get(c.driverId) ?? '—',
      status: c.status === 'PASSED' ? 'Проверен' : 'Не прошёл',
      message: c.message ?? '',
      source: c.source === 'request' ? 'Сверка заявки' : 'Экран «Водители»',
      checkedBy: c.checkedBy,
      quality: c.quality ?? '',
      engine: c.engine ?? '',
    }))
  },
}

export const IO_DATASETS: IoDataset[] = [
  driversDataset(true),        // directory-drivers — справочники, привлечённый транспорт
  trucksDataset(true),         // directory-trucks
  trailersDataset(true),       // directory-trailers
  driversDataset(false),       // own-drivers — справочники, собственный парк
  trucksDataset(false),        // own-trucks
  trailersDataset(false),      // own-trailers
  ownOrdersDataset,            // own-orders — «Заказы»
  requestsRegistryDataset,     // requests-registry — «Реестр заявок»
  tripsRegistryDataset,        // trips-registry — «Реестр рейсов»
  ownTripsRegistryDataset,     // own-registry-trips — «Реестр рейсов и заказов», вид «Рейсы»
  ownRegistryOrdersDataset,    // own-registry-orders — вид «Заказы»
  contactsDataset,             // contacts — «Память контактов»
  journalDataset,              // journal — «Журнал событий»
  techLogDataset,              // tech-log — «Логи платформы»
  driverVerificationsDataset,  // driver-verifications — журнал нейропроверки водителей
]

export function ioDataset(id: string): IoDataset | undefined {
  return IO_DATASETS.find((d) => d.id === id)
}
