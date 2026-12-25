/**
 * Резервные копии платформы — «снять копию всей БД и загрузить обратно»
 * (директива 2026-12-25: «создать систему восстановления: снять копию
 * всей БД и загрузить, если что-то упало, и продолжить работать без
 * каких-либо потерь»).
 *
 * Всё построено на штатном Prisma-клиенте платформы, без нативных
 * зависимостей (better-sqlite3 и т.п.) — работает и под bun (стенд),
 * и под node (боевой запуск publish/start-platform.ps1):
 *
 *   СНИМОК (backup)  — VACUUM INTO 'файл': штатный консистентный снимок
 *     SQLite даже под нагрузкой (короткая read-lock, файл получается
 *     компактным и проверенным). Хранится в db/backups/ рядом с базой.
 *   ВОССТАНОВЛЕНИЕ (restore) — загруженный файл или локальный снимок:
 *     1) проверка заголовка «SQLite format 3» + PRAGMA integrity_check;
 *     2) автоматический страховочный снимок текущего состояния
 *        (pre-restore) — восстановление обратимо само по себе;
 *     3) одна транзакция живой базы: PRAGMA defer_foreign_keys + DELETE
 *        всех пользовательских таблиц + INSERT пачками по ~900 параметров
 *        (значения только через привязку параметров — SQL-инъекций нет);
 *     4) сбой на любом шаге — откат, живая база не меняется.
 *     Замены файла на диске нет — работает под Windows, где открытый
 *     файл не переименовать, и не требует перезапуска сервера.
 *   АВТОКОПИИ — таймер instrumentation (тик 10 мин): если включено и
 *     пора — снимок + ротация «хранить N последних». Настройки — файл
 *     db/backups/settings.json (в БД не хранятся НАРОЧНО: восстановление
 *     старого снимка не должно откатывать настройки резервирования).
 */
import { PrismaClient } from '@prisma/client'
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, isAbsolute, resolve } from 'node:path'
import { db } from '@/lib/db'

// ——— где живёт база и снимки ———

/** Абсолютный путь файла живой БД (DATABASE_URL=file:…, абсолютный или относительный) */
export function liveDbFile(): string {
  const raw = process.env.DATABASE_URL ?? ''
  const m = raw.match(/^file:(.*)$/) ?? []
  let p = m[1] ?? ''
  if (!p) p = 'db/custom.db' // запасной вариант: стандартное место стенда
  if (!isAbsolute(p)) {
    // относительный file:URL приживается от каталога схемы (prisma/),
    // но для файловых операций нужен путь от корня процесса
    const fromCwd = resolve(process.cwd(), p)
    const fromSchema = resolve(process.cwd(), 'prisma', p)
    p = existsSync(fromCwd) ? fromCwd : resolve(process.cwd(), '..', p)
    if (!existsSync(p) && existsSync(fromSchema)) p = fromSchema
  }
  return p
}

/** Каталог снимков: db/backups/ рядом с живой базой */
export const backupDir = (): string => join(dirname(liveDbFile()), 'backups')

const SQLITE_MAGIC = 'SQLite format 3'

/** это файл SQLite? (заголовок «SQLite format 3\0») */
function isSqliteFile(path: string): boolean {
  try {
    const fd = readFileSync(path, { encoding: 'latin1', flag: 'r' }) as unknown as string
    return typeof fd === 'string' && fd.startsWith(SQLITE_MAGIC)
  } catch {
    return false
  }
}

// ——— настройки авто-копий (файл, не БД — переживают восстановление) ———

export interface BackupSettings {
  /** авто-снимки по расписанию включены */
  autoEnabled: boolean
  /** интервал авто-снимков, часов (минимум 1) */
  autoIntervalHours: number
  /** сколько последних снимков хранить (минимум 1) */
  keep: number
  /** ISO-время последнего авто-снимка */
  lastAutoAt: string | null
}

const SETTINGS_FILE = 'settings.json'

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  autoEnabled: true,
  autoIntervalHours: 24,
  keep: 7,
  lastAutoAt: null,
}

export function loadBackupSettings(): BackupSettings {
  try {
    const raw = readFileSync(join(backupDir(), SETTINGS_FILE), 'utf8')
    const parsed = JSON.parse(raw) as Partial<BackupSettings>
    return {
      autoEnabled: typeof parsed.autoEnabled === 'boolean' ? parsed.autoEnabled : DEFAULT_BACKUP_SETTINGS.autoEnabled,
      autoIntervalHours: clampHours(parsed.autoIntervalHours, DEFAULT_BACKUP_SETTINGS.autoIntervalHours),
      keep: clampKeep(parsed.keep, DEFAULT_BACKUP_SETTINGS.keep),
      lastAutoAt: typeof parsed.lastAutoAt === 'string' ? parsed.lastAutoAt : null,
    }
  } catch {
    return { ...DEFAULT_BACKUP_SETTINGS }
  }
}

export function saveBackupSettings(patch: Partial<BackupSettings>): BackupSettings {
  const cur = loadBackupSettings()
  const next: BackupSettings = {
    autoEnabled: typeof patch.autoEnabled === 'boolean' ? patch.autoEnabled : cur.autoEnabled,
    autoIntervalHours: patch.autoIntervalHours != null ? clampHours(patch.autoIntervalHours, cur.autoIntervalHours) : cur.autoIntervalHours,
    keep: patch.keep != null ? clampKeep(patch.keep, cur.keep) : cur.keep,
    lastAutoAt: patch.lastAutoAt ?? cur.lastAutoAt,
  }
  mkdirSync(backupDir(), { recursive: true })
  writeFileSync(join(backupDir(), SETTINGS_FILE), JSON.stringify(next, null, 2), 'utf8')
  return next
}

const clampHours = (v: unknown, dflt: number): number => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 24 * 30) : dflt
}
const clampKeep = (v: unknown, dflt: number): number => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 90) : dflt
}

// ——— снимки ———

export interface BackupFile {
  name: string
  sizeBytes: number
  createdAt: string
  kind: 'auto' | 'manual' | 'pre-restore' | 'upload'
  kindLabel: string
}

const KIND_LABELS: Record<BackupFile['kind'], string> = {
  auto: 'авто',
  manual: 'вручную',
  'pre-restore': 'страховка',
  upload: 'загружен',
}

/** имя вида aemz-20261225-041500-auto.db → вид снимка */
function kindFromName(name: string): BackupFile['kind'] {
  // суффикс вида стоит в конце имени (перед .db и номером уникальности -N)
  if (/-(auto|manual|pre-restore|upload)(-\d+)?\.db$/.test(name)) {
    if (name.includes('-auto')) return 'auto'
    if (name.includes('-pre-restore')) return 'pre-restore'
    if (name.includes('-upload')) return 'upload'
    return 'manual'
  }
  return 'manual'
}

/** только имена файлов снимков — без чужих файлов и настроек;
 *  суффикс -N — уникальность, когда два снимка в одну секунду */
function isBackupName(name: string): boolean {
  return /^aemz-\d{8}-\d{6}-(auto|manual|pre-restore|upload)(-\d+)?\.db$/.test(name)
}

export function listBackups(): BackupFile[] {
  try {
    const names = readdirSync(backupDir()).filter((n) => isBackupName(n))
    return names
      .map((name) => {
        const st = statSync(join(backupDir(), name))
        const kind = kindFromName(name)
        return {
          name,
          sizeBytes: st.size,
          createdAt: new Date(st.mtime).toISOString(),
          kind,
          kindLabel: KIND_LABELS[kind],
        }
      })
      .sort((a, b) => b.name.localeCompare(a.name))
  } catch {
    return []
  }
}

/** штамп имени: aemz-20261225-041530 */
function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * Снять консистентный снимок живой базы (VACUUM INTO). Возвращает файл
 * в db/backups/ — его можно скачать, а позже «Восстановить».
 */
export async function createSnapshot(kind: BackupFile['kind'] = 'manual'): Promise<BackupFile> {
  const dir = backupDir()
  mkdirSync(dir, { recursive: true })
  // уникальность секунды: два снимка в одну секунду — суффикс -2
  let name = `aemz-${stamp()}-${kind}.db`
  for (let i = 2; existsSync(join(dir, name)); i++) name = `aemz-${stamp()}-${kind}-${i}.db`
  const path = join(dir, name)
  await db.$executeRawUnsafe(`VACUUM INTO '${path.replaceAll("'", "''")}'`)
  if (kind === 'auto') saveBackupSettings({ lastAutoAt: new Date().toISOString() })
  const st = statSync(path)
  return { name, sizeBytes: st.size, createdAt: new Date(st.mtime).toISOString(), kind, kindLabel: KIND_LABELS[kind] }
}

/** Ротация: оставить последние keep снимков (по имени = по времени), лишние удалить */
export function rotateBackups(keep?: number): number {
  const n = keep ?? loadBackupSettings().keep
  const all = listBackups()
  const extra = all.slice(Math.max(1, n))
  for (const f of extra) {
    try { unlinkSync(join(backupDir(), f.name)) } catch { /* уже нет — ок */ }
  }
  return extra.length
}

/** Проверка имени при запросах из API: без путей, только известный формат */
export function safeBackupPath(name: string): string | null {
  if (!isBackupName(name)) return null
  const path = join(backupDir(), name)
  return existsSync(path) ? path : null
}

export function deleteSnapshot(name: string): boolean {
  const path = safeBackupPath(name)
  if (!path) return false
  unlinkSync(path)
  return true
}

// ——— восстановление ———

export interface RestoreReport {
  /** имя страховочного снимка текущего состояния (перед восстановлением) */
  safetySnapshot: string
  /** сколько таблиц восстановлено из снимка */
  tablesRestored: number
  /** всего перенесено строк */
  rowsRestored: number
  /** таблицы живой базы, которых нет в снимке — очищены */
  emptiedTables: string[]
  /** таблицы снимка, которых нет в живой базе — пропущены */
  skippedTables: string[]
  /** предупреждения (нет совпадающих колонок и т.п.) */
  warnings: string[]
  /** длительность, мс */
  tookMs: number
}

export class RestoreError extends Error {}

/** прочитать список пользовательских таблиц базы (без sqlite_* и _prisma*) */
async function userTables(client: PrismaClient): Promise<string[]> {
  const rows = await client.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%' ORDER BY name",
  ) as { name: string }[]
  return rows.map((r) => r.name)
}

/** колонки таблицы: пересечение живой базы и источника — только их переносим */
async function tableColumns(client: PrismaClient, table: string): Promise<string[]> {
  const rows = await client.$queryRawUnsafe(`PRAGMA table_info("${table}")`) as { name: string }[]
  return rows.map((r) => r.name)
}

/**
 * Восстановить живую базу из файла снимка (локальный или загруженный).
 * Перед заменой создаётся страховочный снимок текущего состояния —
 * «без потерь» работает в обе стороны: ошибочное восстановление тоже
 * откатываемо. Любой сбой — откат, живая база не тронута.
 */
export async function restoreFromBackupFile(sourcePath: string): Promise<RestoreReport> {
  if (!existsSync(sourcePath)) throw new RestoreError('Файл снимка не найден')
  if (!isSqliteFile(sourcePath)) {
    throw new RestoreError('Это не база SQLite (нет заголовка «SQLite format 3») — выберите файл снимка платформы')
  }
  const started = Date.now()

  // страховочный снимок текущего состояния — до любых изменений
  const safety = await createSnapshot('pre-restore')

  // клиент-источник: та же схема Prisma, но файл другой
  const src = new PrismaClient({ datasources: { db: { url: 'file:' + sourcePath } } })
  try {
    const integrity = await src.$queryRawUnsafe('PRAGMA integrity_check') as { integrity_check: string }[]
    if (integrity[0]?.integrity_check !== 'ok') {
      throw new RestoreError(`Снимок повреждён (integrity_check: ${integrity[0]?.integrity_check ?? 'нет ответа'}) — восстановление отменено`)
    }
    const srcTables = await userTables(src)
    if (srcTables.length === 0) throw new RestoreError('В снимке нет таблиц платформы — восстановление отменено')
    const liveTables = await userTables(db)

    const toRestore = srcTables.filter((t) => liveTables.includes(t))
    const skippedTables = srcTables.filter((t) => !liveTables.includes(t))
    const emptiedTables = liveTables.filter((t) => !srcTables.includes(t))
    const warnings: string[] = []
    if (skippedTables.length > 0) warnings.push(`В снимке нет таблиц живой базы (пропущены): ${skippedTables.join(', ')}`)
    if (emptiedTables.length > 0) warnings.push(`Таблиц живой базы нет в снимке (будут очищены): ${emptiedTables.join(', ')}`)

    // читаем источник в память ДО транзакции (внутри интерактивной транзакции
    // нельзя работать другим клиентом), колонки — пересечение со схемой живой базы
    const data: Record<string, { cols: string[]; rows: Record<string, unknown>[] }> = {}
    for (const t of toRestore) {
      const srcCols = await tableColumns(src, t)
      const liveCols = await tableColumns(db, t)
      const cols = srcCols.filter((c) => liveCols.includes(c))
      if (cols.length === 0) {
        warnings.push(`Таблица ${t}: нет совпадающих колонок — пропущена`)
        continue
      }
      const all = await src.$queryRawUnsafe(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM "${t}"`) as Record<string, unknown>[]
      data[t] = { cols, rows: all }
    }

    // одна транзакция живой базы: FK отложены до COMMIT, все или ничего
    let rowsRestored = 0
    const tablesRestored = Object.keys(data).length
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('PRAGMA defer_foreign_keys = ON')
      for (const t of liveTables) {
        await tx.$executeRawUnsafe(`DELETE FROM "${t}"`)
      }
      for (const t of Object.keys(data)) {
        const { cols, rows } = data[t]
        if (rows.length === 0) continue
        const perBatch = Math.max(1, Math.floor(900 / cols.length))
        const colList = cols.map((c) => `"${c}"`).join(', ')
        for (let i = 0; i < rows.length; i += perBatch) {
          const batch = rows.slice(i, i + perBatch)
          const values: unknown[] = []
          const tuples = batch.map(() => `(${cols.map(() => '?').join(',')})`).join(',')
          for (const row of batch) for (const c of cols) values.push(row[c])
          await tx.$executeRawUnsafe(`INSERT INTO "${t}" (${colList}) VALUES ${tuples}`, ...values)
        }
        rowsRestored += rows.length
      }
    }, { timeout: 300_000, maxWait: 20_000 })

    return {
      safetySnapshot: safety.name,
      tablesRestored,
      rowsRestored,
      emptiedTables,
      skippedTables,
      warnings,
      tookMs: Date.now() - started,
    }
  } finally {
    await src.$disconnect().catch(() => {})
  }
}

/** временный файл загруженного снимка → восстановить → убрать за собой */
export async function restoreFromUpload(bytes: Uint8Array): Promise<RestoreReport> {
  const dir = backupDir()
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `upload-${stamp()}.tmp`)
  try {
    writeFileSync(tmp, bytes)
    return await restoreFromBackupFile(tmp)
  } finally {
    try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
  }
}

// ——— фоновый тик авто-копий (вызывается instrumentation по расписанию) ———

/** раз в интервал — снимок + ротация; тихие ошибки — в консоль сервера */
export async function backupTick(): Promise<void> {
  const s = loadBackupSettings()
  if (!s.autoEnabled) return
  const last = s.lastAutoAt ? Date.parse(s.lastAutoAt) : 0
  const dueMs = s.autoIntervalHours * 3600_000
  if (Number.isFinite(last) && Date.now() - last < dueMs - 60_000) return
  try {
    await createSnapshot('auto')
    rotateBackups()
  } catch (e) {
    console.error('[backup] авто-снимок не удался', e)
  }
}

/** состояние живой базы для раздела «Резервные копии» */
export async function dbInfo(): Promise<{ file: string; sizeBytes: number; integrity: string }> {
  const file = liveDbFile()
  const st = existsSync(file) ? statSync(file).size : 0
  const rows = await db.$queryRawUnsafe('PRAGMA integrity_check') as { integrity_check: string }[]
  return { file, sizeBytes: st, integrity: rows[0]?.integrity_check ?? 'нет ответа' }
}
