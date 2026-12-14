/**
 * Единый журнал диспетчерской (историческое имя файла — contour-audit.jsonl).
 *
 * Пишет те же JSONL-строки, что и платформа, в общий файл CONTOUR_AUDIT_FILE.
 * Вызывается из движка и маршрутов: каждое действие диспетчерской попадает
 * в сквозную историю платформы.
 *
 * Зеркало в базу платформы: каждое действие диспетчерской дополнительно
 * пишется в PlatformLog (источник = dispatcher) — так разделы «Журнал событий»
 * и «Логи платформы» показывают вообще все действия на платформе,
 * включая собственный транспорт, без отдельной интеграции.
 */
import { appendFile, mkdir, readFile } from 'fs/promises'
import { dirname, join } from 'path'
import { db as platformDb } from '@/lib/db'

export type ContourSource = 'platform' | 'dispatcher'

export interface ContourAuditEntry {
  contour: ContourSource
  action: string
  actorLogin?: string | null
  actorName?: string | null
  actorRole?: string | null
  objectType?: string | null
  objectId?: string | null
  requestNumber?: string | null
  before?: string | null
  after?: string | null
  message?: string
  ip?: string | null
  userAgent?: string | null
  correlationId?: string | null
  meta?: unknown
  at?: string
}

const auditFile = (): string =>
  process.env.CONTOUR_AUDIT_FILE || join(process.cwd(), 'logs', 'contour-audit.jsonl')

let dirReady: string | null = null

function safeMeta(value: unknown): unknown {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value, (key, v) =>
      /pass(word)?|token|secret|authorization|cookie/i.test(key) ? '[redacted]' : v))
  } catch {
    return undefined
  }
}

export async function writeContourAudit(entry: ContourAuditEntry): Promise<void> {
  let meta: unknown
  try {
    const target = auditFile()
    const dir = dirname(target)
    if (dirReady !== dir) {
      await mkdir(dir, { recursive: true })
      dirReady = dir
    }
    const at = entry.at ?? new Date().toISOString()
    meta = safeMeta(entry.meta)
    const line = JSON.stringify({ ...entry, at, meta })
    await appendFile(target, `${line.slice(0, 32_000)}\n`, 'utf8')
  } catch (e) {
    console.error('[contour-audit] write failed', e)
  }
  // Зеркало в журнал платформы: не должно ломать операцию — только печать в stderr
  try {
    const message = entry.message ?? `${entry.action}: ${entry.objectType ?? ''} ${entry.objectId ?? ''}`.trim()
    await platformDb.platformLog.create({
      data: {
        level: 'INFO',
        type: entry.action,
        source: `kontur/${entry.objectType ?? 'dispatcher'}`,
        actorLogin: entry.actorLogin ?? null,
        actorName: entry.actorName ?? null,
        actorRole: entry.actorRole ?? null,
        requestNumber: entry.requestNumber ?? null,
        message: message.slice(0, 2000),
        meta: meta === undefined ? null : JSON.stringify(meta).slice(0, 8000),
        contour: 'dispatcher',
        objectType: entry.objectType ?? null,
        objectId: entry.objectId ?? null,
        before: entry.before ?? null,
        after: entry.after ?? null,
        ip: entry.ip ?? null,
        userAgent: entry.userAgent ?? null,
        ...(entry.at ? { createdAt: new Date(entry.at) } : {}),
      },
    })
  } catch (e) {
    console.error('[contour-audit] platform mirror failed', e)
  }
}

export interface ContourAuditFilter {
  q?: string
  contour?: ContourSource | 'all'
  action?: string
  limit?: number
}

/** Последние записи сквозного журнала (новые сверху) — для экрана «Журнал событий» */
export async function readContourAudit(filter: ContourAuditFilter = {}): Promise<ContourAuditEntry[]> {
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 200), 1), 2000)
  const q = (filter.q ?? '').trim().toLowerCase()
  const action = (filter.action ?? '').trim().toLowerCase()
  try {
    const text = await readFile(auditFile(), 'utf8')
    const lines = text.split('\n').filter(Boolean)
    const out: ContourAuditEntry[] = []
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        const item = JSON.parse(lines[i]) as ContourAuditEntry
        if (filter.contour && filter.contour !== 'all' && item.contour !== filter.contour) continue
        if (action && !item.action.toLowerCase().includes(action)) continue
        if (q) {
          const hay = [item.action, item.actorLogin, item.actorName, item.actorRole,
            item.objectType, item.objectId, item.requestNumber, item.message]
            .filter(Boolean).join(' ').toLowerCase()
          if (!hay.includes(q)) continue
        }
        out.push(item)
      } catch { /* битая строка не ломает чтение журнала */ }
    }
    return out
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}
