/**
 * Нейропроверка паспортов водителей — связка единого справочника с PaddleOCR.
 *
 * Зачем: запись в справочник можно загрузить любым способом (файл xlsx,
 * «Добавить вручную», «Подать документы»), но без проверки паспорта по фото
 * водителя нельзя окончательно выбрать в рейс — approve-crew/confirm заявки
 * и изменение состава рейса парка проверяют Driver.verifyStatus.
 *
 * Проверка — экран «Проверка документов» → «Водители»: логист отмечает
 * водителей галочками, загружает фото паспорта для каждого и запускает
 * сверку. Нейросеть читает паспорт (PaddleOCR, 5–90 с на документ),
 * платформа сверяет распознанное с данными справочника:
 *   ФИО (фамилия/имя/отчество), дата рождения, серия и номер паспорта.
 * Фото сохраняется в слот «Паспорт: стр. с фото» записи — тот же комплект
 * фото, что в «Справочниках» (единый источник).
 *
 * Второй путь проверки — сверка заявки: паспорт заявки, проверенный логистом
 * при подтверждении, автоматически засчитывается как нейропроверка водителя
 * (source = 'request'): та же нейросеть, те же поля, двойной работы не нужно.
 */
import { db } from '@/lib/db'
import { plog } from '@/lib/platform-log'
import { snapshotReplacedPhotos } from '@/lib/archive'
import { loadVerifySettings } from '@/lib/settings'
import { analyzeIntakeDoc } from '@/lib/verify'

export type DriverVerifyStatus = 'NONE' | 'PASSED' | 'FAILED'

/** строка сверки паспорта со справочником */
export interface DriverVerifyRow {
  label: string
  /** ожидаемое значение из справочника; null — сверка не требуется */
  expected: string | null
  /** распознано нейросетью */
  actual: string
  kind: 'fio' | 'digits' | 'text'
  /** true/false — результат сверки; null — сравнивать не с чем (нет данных или не прочитано) */
  match: boolean | null
}

export interface DriverVerifyCheck {
  status: 'PASSED' | 'FAILED'
  message: string | null
  engine: string | null
  quality: number | null
  checkedAt: string
  checkedBy: string
  source: 'manual' | 'request'
  rows: DriverVerifyRow[]
  issues: string[]
}

export interface DriverVerifyItem {
  id: string
  fullName: string
  phone: string
  passport: string
  birthDate: string
  carrierId: string
  carrierName: string
  /** собственный парк АЭМЗ (единый справочник, оба контура) */
  isOwn: boolean
  verifyStatus: DriverVerifyStatus
  verifiedAt: string | null
  lastCheck: DriverVerifyCheck | null
}

export interface DriverVerifyResultItem {
  driverId: string
  fullName: string
  carrierName: string
  status: 'PASSED' | 'FAILED'
  message: string
  engine: string | null
  quality: number | null
  rows: DriverVerifyRow[]
}

// ——— нормализация значений для сверки (как на экране сверки заявки) ———

function normBase(s: string): string {
  return s.toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ').trim()
}

function normValue(s: string, kind: 'fio' | 'digits' | 'text'): string {
  if (kind === 'digits') return s.replace(/\D/g, '')
  return normBase(s)
}

/** «—» и пустая строка — данных нет (собственный парк заводится без паспорта) */
function hasValue(s: string | null | undefined): boolean {
  return s != null && s.trim() !== '' && s.trim() !== '—'
}

/**
 * Строки сверки паспорта со справочником: ФИО по частям, дата рождения,
 * серия и номер. Ожидаемое берём из записи справочника; если поле в
 * справочнике не заполнено — сверка не требуется (null).
 */
export function passportRows(
  driver: { fullName: string; birthDate: string; passport: string },
  fields: Record<string, string>,
): DriverVerifyRow[] {
  const parts = driver.fullName.split(' ')
  const rows: { label: string; expected: string | null; kind: DriverVerifyRow['kind'] }[] = [
    { label: 'Фамилия', expected: hasValue(parts[0]) ? parts[0] : null, kind: 'fio' },
    { label: 'Имя', expected: hasValue(parts[1]) ? parts[1] : null, kind: 'fio' },
    { label: 'Отчество', expected: hasValue(parts[2]) ? parts[2] : null, kind: 'fio' },
    { label: 'Дата рождения', expected: hasValue(driver.birthDate) ? driver.birthDate : null, kind: 'text' },
    { label: 'Серия и номер', expected: hasValue(driver.passport) ? driver.passport : null, kind: 'digits' },
  ]
  return rows.map((r) => {
    const actual = (fields?.[r.label] ?? '').trim()
    return {
      label: r.label,
      expected: r.expected,
      actual,
      kind: r.kind,
      match: r.expected != null && actual !== '' ? normValue(r.expected, r.kind) === normValue(actual, r.kind) : null,
    }
  })
}

/** паспорт прочитан: нейросеть вытащила хотя бы одно сверяемое поле */
function recognized(rows: DriverVerifyRow[]): boolean {
  return rows.some((r) => r.actual !== '')
}

/** расхождения со справочником: прочитанное поле не совпало */
function mismatchLabels(rows: DriverVerifyRow[]): string[] {
  return rows.filter((r) => r.match === false).map((r) => r.label.toLowerCase())
}

/** Кому показывать водителя: собственный парк — «Собственный парк АЭМЗ», иначе перевозчик */
export function carrierLabel(c: { name: string; ownFleet: boolean } | null): string {
  if (!c) return '—'
  return c.ownFleet ? 'Собственный парк АЭМЗ' : c.name
}

interface ActorName {
  login: string
  name: string
  role: string
}

/** сохранить результат проверки: DriverVerification + статус водителя */
async function saveCheck(
  driverId: string,
  fileName: string,
  status: 'PASSED' | 'FAILED',
  verdict: { engine: string; quality: number; fields: Record<string, string>; confidences: Record<string, number>; issues: string[] } | null,
  rows: DriverVerifyRow[],
  message: string,
  source: 'manual' | 'request',
  checkedBy: string,
): Promise<void> {
  await db.driverVerification.create({
    data: {
      driverId,
      fileName: fileName.slice(0, 200),
      status,
      engine: verdict?.engine ?? null,
      quality: verdict?.quality ?? null,
      fields: verdict ? JSON.stringify(verdict.fields) : null,
      confidence: verdict ? JSON.stringify(verdict.confidences) : null,
      issues: verdict ? JSON.stringify(verdict.issues) : null,
      rows: JSON.stringify(rows),
      message: message.slice(0, 500),
      source,
      checkedBy: checkedBy.slice(0, 200),
    },
  })
  await db.driver.update({
    where: { id: driverId },
    data: { verifyStatus: status, ...(status === 'PASSED' ? { verifiedAt: new Date() } : { verifiedAt: null }) },
  })
}

/**
 * Нейропроверка одного водителя: фото паспорта → PaddleOCR → сверка со справочником.
 * Фото заменяет слот «Паспорт: стр. с фото» записи (единый комплект фото справочника).
 */
export async function verifyDriverRecord(
  driverId: string,
  fileName: string,
  dataUri: string,
  actor: ActorName,
  source: 'manual' | 'request' = 'manual',
): Promise<DriverVerifyResultItem> {
  const driver = await db.driver.findUnique({ where: { id: driverId }, include: { carrier: { select: { name: true, ownFleet: true } } } })
  if (!driver) {
    return { driverId, fullName: '—', carrierName: '—', status: 'FAILED', message: 'Водитель не найден в справочнике', engine: null, quality: null, rows: [] }
  }
  const carrierName = carrierLabel(driver.carrier)

  const verdict = await analyzeIntakeDoc(fileName, 'PASSPORT_PHOTO', dataUri, await loadVerifySettings())
  const rows = passportRows(driver, verdict.fields)
  const read = recognized(rows)
  const mismatches = mismatchLabels(rows)

  // итог: нейросеть прочитала паспорт, вид совпал и каждое сверяемое поле сошлось
  let status: 'PASSED' | 'FAILED' = 'FAILED'
  let message: string
  if (verdict.status === 'PENDING') {
    // сервис занят — проверка НЕ выполнена: статус водителя не меняем, фото не сохраняем
    return {
      driverId, fullName: driver.fullName, carrierName, status: 'FAILED',
      message: 'Сервис распознавания занят — повторите проверку через минуту (статус водителя не менялся)',
      engine: verdict.engine, quality: verdict.quality, rows,
    }
  } else if (verdict.status === 'REJECTED') {
    message = verdict.message || 'Документ не принят — загрузите чёткое фото страницы паспорта с фотографией'
  } else if (verdict.status === 'MANUAL' || verdict.status === 'REUPLOAD') {
    const matched = rows.filter((r) => r.match === true).length
    message = `${verdict.message} — загрузите чёткое фото страницы паспорта и повторите (прочитано и сверено полей: ${matched} из ${rows.length})`
  } else if (!read) {
    message = 'Нейросеть не смогла прочитать поля паспорта — проверьте качество фото'
  } else if (mismatches.length > 0) {
    message = `Расхождение со справочником: ${mismatches.join(', ')} — исправьте запись или загрузите фото того же паспорта`
  } else if (!rows.some((r) => r.match === true)) {
    // прочитано, но сверить не с чем (запись справочника пустая): проверка ничего
    // не сверила — «проверенным» водителя не считаем, пусть заполнят справочник
    message = 'Паспорт прочитан, но сверить не с чем — заполните ФИО, дату рождения и паспорт в справочнике и проверьте снова'
  } else {
    status = 'PASSED'
    message = `Паспорт сверён со справочником нейросетью — расхождений нет${verdict.quality ? ` (качество фото ${verdict.quality} из 100)` : ''}`
  }

  await saveCheck(driverId, fileName, status, verdict, rows, message, source, actor.name)

  // архив платформы: прежний скан паспорта из слота «Паспорт: стр. с фото» уходит
  // снимком — история проверок не теряет ни одного фото (просмотр — по выданному доступу)
  try {
    await snapshotReplacedPhotos('driver', driverId, { login: actor.login, name: actor.name, role: actor.role }, 'Заменён при нейропроверке паспорта', 'Паспорт: стр. с фото')
  } catch (e) { console.error('archive snapshot (passport photo) failed', e) }

  // фото — в слот «Паспорт: стр. с фото» (замена, не накопление): проверенный
  // скан сразу виден в «Справочниках» → «Фото документов»
  await db.$transaction([
    db.directoryPhoto.deleteMany({ where: { kind: 'driver', refId: driverId, label: 'Паспорт: стр. с фото' } }),
    db.directoryPhoto.create({
      data: {
        kind: 'driver',
        refId: driverId,
        label: 'Паспорт: стр. с фото',
        fileName: fileName.slice(0, 200) || 'passport.jpg',
        dataUri,
        // статус фото: не прошедший проверку скан помечаем «требует проверки»
        status: status === 'PASSED' ? 'LOADED' : 'NEEDS_REVIEW',
      },
    }),
  ])

  await plog({
    type: status === 'PASSED' ? 'DRIVER_VERIFIED' : 'DRIVER_VERIFY_FAILED',
    source: 'lib/driver-verify',
    actor: { login: actor.login, name: actor.name, role: actor.role },
    message:
      status === 'PASSED'
        ? `Водитель ${driver.fullName} (${carrierName}) прошёл нейропроверку паспорта${source === 'request' ? ' — по сверке заявки' : ''}`
        : `Водитель ${driver.fullName} (${carrierName}) не прошёл нейропроверку: ${message}`,
    objectType: 'driver',
    objectId: driverId,
    meta: { status, source, engine: verdict.engine, quality: verdict.quality },
  })

  return { driverId, fullName: driver.fullName, carrierName, status, message, engine: verdict.engine, quality: verdict.quality, rows }
}

/**
 * Пакетная проверка (экран «Водители»): водители обрабатываются по очереди —
 * машина нейросети всё равно берёт ограниченное число фото одновременно.
 * Ошибка одного водителя не останавливает остальных: каждый получает свой итог.
 */
export async function verifyDriversBatch(
  items: { driverId: string; fileName: string; dataUri: string }[],
  actor: ActorName,
): Promise<{ results: DriverVerifyResultItem[] }> {
  const results: DriverVerifyResultItem[] = []
  for (const item of items.slice(0, 20)) {
    try {
      results.push(await verifyDriverRecord(item.driverId, item.fileName || 'passport.jpg', item.dataUri, actor))
    } catch (e) {
      results.push({
        driverId: item.driverId,
        fullName: '—',
        carrierName: '—',
        status: 'FAILED',
        message: e instanceof Error ? e.message : 'Проверка не удалась — повторите',
        engine: null,
        quality: null,
        rows: [],
      })
    }
  }
  return { results }
}

/** Последняя проверка каждого водителя (для списка экрана «Водители») */
function lastCheckOf(
  v: { status: string; message: string | null; engine: string | null; quality: number | null; checkedAt: Date; checkedBy: string; source: string; rows: string | null; issues: string | null } | null,
): DriverVerifyCheck | null {
  if (!v) return null
  let rows: DriverVerifyRow[] = []
  try {
    rows = v.rows ? (JSON.parse(v.rows) as DriverVerifyRow[]) : []
  } catch {
    rows = []
  }
  let issues: string[] = []
  try {
    issues = v.issues ? (JSON.parse(v.issues) as string[]) : []
  } catch {
    issues = []
  }
  return {
    status: v.status === 'PASSED' ? 'PASSED' : 'FAILED',
    message: v.message,
    engine: v.engine,
    quality: v.quality,
    checkedAt: v.checkedAt.toISOString(),
    checkedBy: v.checkedBy,
    source: v.source === 'request' ? 'request' : 'manual',
    rows,
    issues,
  }
}

/** Единый список водителей для экрана «Водители»: оба контура + последняя проверка */
export async function driverVerifyList(): Promise<DriverVerifyItem[]> {
  const drivers = await db.driver.findMany({
    include: { carrier: { select: { name: true, ownFleet: true } } },
    orderBy: { fullName: 'asc' },
  })
  const checks = await db.driverVerification.findMany({ orderBy: { checkedAt: 'desc' }, take: 800 })
  const lastByDriver = new Map<string, NonNullable<Parameters<typeof lastCheckOf>[0]>>()
  for (const c of checks) {
    if (!lastByDriver.has(c.driverId)) lastByDriver.set(c.driverId, c)
  }
  return drivers.map((d) => {
    const status: DriverVerifyStatus = d.verifyStatus === 'PASSED' ? 'PASSED' : d.verifyStatus === 'FAILED' ? 'FAILED' : 'NONE'
    return {
      id: d.id,
      fullName: d.fullName,
      phone: d.phone,
      passport: d.passport,
      birthDate: d.birthDate,
      carrierId: d.carrierId,
      carrierName: carrierLabel(d.carrier),
      isOwn: d.carrier?.ownFleet === true,
      verifyStatus: status,
      verifiedAt: d.verifiedAt?.toISOString() ?? null,
      lastCheck: lastCheckOf(lastByDriver.get(d.id) ?? null),
    }
  })
}

/**
 * Нейропроверка по сверке заявки: логист подтвердил заявку (confirm) — паспорт
 * заявки уже прочитан нейросетью и сверен со справочником. Такая сверка
 * засчитывается водителю (создаётся запись DriverVerification со source='request').
 * Возвращает true, если паспорт заявки подтверждает водителя.
 */
interface RequestPassportDoc {
  fileName: string
  status: string
  fields: string | null
  confidence: string | null
  engine: string | null
  quality: number | null
}

interface VerifyTx {
  driver: { findUnique(args: { where: { id: string } }): Promise<{ id: string; fullName: string; birthDate: string; passport: string; verifyStatus: string } | null> }
  document: { findMany(args: { where: { requestId: string; type: string } }): Promise<RequestPassportDoc[]> }
}

export async function verifyDriverByRequestDocs(tx: VerifyTx, requestId: string, driverId: string, actor: ActorName): Promise<boolean> {
  const driver = await tx.driver.findUnique({ where: { id: driverId } })
  if (!driver) return false
  const docs = await tx.document.findMany({ where: { requestId, type: 'PASSPORT_PHOTO' } })
  for (const doc of docs) {
    if (doc.status === 'REJECTED') continue
    let fields: Record<string, string> = {}
    try {
      fields = doc.fields ? (JSON.parse(doc.fields) as Record<string, string>) : {}
    } catch {
      fields = {}
    }
    const rows = passportRows(driver, fields)
    if (!recognized(rows)) continue
    if (mismatchLabels(rows).length === 0) {
      let confidences: Record<string, number> = {}
      try {
        confidences = doc.confidence ? (JSON.parse(doc.confidence) as Record<string, number>) : {}
      } catch {
        confidences = {}
      }
      const message = 'Паспорт сверён при подтверждении заявки — расхождений со справочником нет'
      await saveCheck(
        driverId,
        doc.fileName,
        'PASSED',
        { engine: doc.engine ?? '—', quality: doc.quality ?? 0, fields, confidences, issues: [] },
        rows,
        message,
        'request',
        actor.name,
      )
      await plog({
        type: 'DRIVER_VERIFIED', source: 'lib/driver-verify',
        actor: { login: actor.login, name: actor.name, role: actor.role },
        message: `Водитель ${driver.fullName} прошёл нейропроверку паспорта — по сверке заявки`,
        objectType: 'driver', objectId: driverId,
        meta: { status: 'PASSED', source: 'request', requestId },
      })
      return true
    }
  }
  return false
}
