'use client'

/**
 * ОКНО ЛОГОВ карточки (рейса / заявки) — директива: «ниже статусов просто
 * окно логов, где вверху самые свежие и внизу самые первые данные. Пусть там
 * отражаются все изменения, то есть если логист или иное лицо что-то изменило,
 * то пусть фиксируется».
 *
 * Источники записи:
 *  — СТАТУС: пункт хронологии с единым кодом 10–97 (чип + момент + автор);
 *  — СОБЫТИЕ: служебная запись хронологии без кода (замена состава, инцидент);
 *  — ИЗМЕНЕНИЕ: запись единого журнала платформы (аудит) — кто, что и на что
 *    изменил (корректировка статуса, маршрут, состав, архив…).
 *
 * Окно одно на карточку, новые записи сверху. Хронология и журнал могут
 * описывать одно и то же действие дважды (корректировка пишет и событие
 * статуса, и запись аудита) — сборщик сливает дубли, оставляя самую
 * содержательную строку.
 */
import { FileClock } from 'lucide-react'
import type { AuditDto, Leg, TrailItem } from '@/lib/kontur/client-types'
import { unifiedCodeOfLeg } from '@/lib/unified-codes'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'

/** Одна строка окна логов */
export type CardLogEntry = {
  id: string
  at: string
  /** единый код статуса (чип), null — событие/изменение */
  code: number | null
  title: string
  /** деталь: было → стало, комментарий */
  detail?: string | null
  /** автор: логист · Иванов, водитель · Петров, система… */
  actor: string
  /** строка приглушена: статус заменён корректировкой */
  superseded?: boolean
  kind: 'status' | 'event' | 'change'
}

/** «30.12.2026 14:05» */
function logStamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const ts = (iso: string) => new Date(iso).getTime()
/** две записи об одном действии пишутся одним запросом — секунд в минуту */
const near = (a: string, b: string, ms = 240_000) => Math.abs(ts(a) - ts(b)) <= ms

/** Человекочитаемое название изменения из записи аудита (object + field) */
function auditTitle(a: AuditDto): string {
  const f = a.field ?? ''
  if (a.object === 'leg') {
    if (f === 'status') return 'Изменён статус плеча'
    if (f === 'routeLink') return 'Маршрут Яндекс.Карт'
    if (f.startsWith('route')) return 'Маршрут плеча'
  }
  if (a.object === 'trip') {
    if (f === 'composition') return 'Замена состава'
    if (f === 'status') return 'Изменён статус рейса'
    if (f === 'archive') return (a.became ?? '').includes('архив') ? 'Удалён в архив' : 'Восстановлен из архива'
  }
  if (a.object === 'order') {
    if (f === 'archive') return (a.became ?? '').includes('архив') ? 'Заявка удалена в архив' : 'Заявка восстановлена'
    if (f === 'plan_row') return 'Строка плана'
  }
  if (f) return `${a.object}.${f}`
  return a.comment ?? a.object
}

/**
 * Логи рейса: хронология (статусы + события) + записи аудита. Дубли
 * одного действия убираются:
 *  — аудит «изменён статус плеча» без нового кода не нужен: момент и автора
 *    уже несёт чип статуса из хронологии;
 *  — «Замена состава» из хронологии проигрывает аудиту — у аудита есть
 *    «было → стало».
 */
export function buildTripLogEntries(
  trail: TrailItem[] | undefined,
  audit: AuditDto[],
  legs: Leg[],
): CardLogEntry[] {
  const legSeqById = new Map(legs.map((l) => [l.id, l.seq]))
  const statusTrail = (trail ?? []).filter((t) => t.code != null)

  const auditKept = audit.filter((a) => {
    // корректировка статуса плеча: событие статуса уже в хронологии —
    // запись аудита не добавляем, дубль не нужен
    if (a.object === 'leg' && (a.field === 'status' || a.field == null)) {
      const code = a.became ? unifiedCodeOfLeg(a.became, false) : null
      const seq = legSeqById.get(a.objectId) ?? null
      if (code != null && statusTrail.some((t) => t.code === code && (t.legSeq ?? null) === seq && near(t.at, a.at))) {
        return false
      }
    }
    return true
  })

  const entries: CardLogEntry[] = []
  for (const t of trail ?? []) {
    // «Замена состава» — детальнее в аудите (was → became): строку хронологии не дублируем
    if (t.code == null && t.label.includes('Замена состава')
      && auditKept.some((a) => a.object === 'trip' && a.field === 'composition' && near(a.at, t.at))) {
      continue
    }
    entries.push({
      id: `t-${t.at}-${t.label}`,
      at: t.at,
      code: t.code,
      title: t.legSeq != null ? `${t.label} · плечо ${t.legSeq}` : t.label,
      detail: t.comment ?? null,
      actor: t.actor,
      superseded: t.superseded,
      kind: t.code != null ? 'status' : 'event',
    })
  }
  for (const a of auditKept) {
    const change = a.was || a.became ? `${a.was || '∅'} → ${a.became || '∅'}` : null
    entries.push({
      id: `a-${a.id}`,
      at: a.at,
      code: null,
      title: auditTitle(a),
      detail: [change, a.comment].filter(Boolean).join(' — ') || null,
      actor: a.actorName ? `${a.actorRole} · ${a.actorName}` : a.actorRole,
      kind: 'change',
    })
  }

  // новые сверху, старые внизу
  return entries.sort((a, b) => ts(b.at) - ts(a.at))
}

/** Логи заявки: хронология заявки (создание + записи журнала), новые сверху */
export function buildOrderLogEntries(trail: TrailItem[] | undefined): CardLogEntry[] {
  return (trail ?? [])
    .map((t) => ({
      id: `o-${t.at}-${t.label}`,
      at: t.at,
      code: t.code,
      title: t.label,
      detail: t.comment ?? null,
      actor: t.actor,
      superseded: t.superseded,
      kind: t.code != null ? ('status' as const) : ('event' as const),
    }))
    .sort((a, b) => ts(b.at) - ts(a.at))
}

const KIND_DOT: Record<CardLogEntry['kind'], string> = {
  status: 'bg-sky-500',
  event: 'bg-violet-500',
  change: 'bg-amber-500',
}
const KIND_WORD: Record<CardLogEntry['kind'], string> = {
  status: 'статус',
  event: 'событие',
  change: 'изменение',
}

/**
 * Окно логов карточки: прокручиваемый список, вверху самые свежие записи,
 * внизу самые первые. Чип статуса — гиперссылка не нужна: окно уже в карточке.
 */
export function CardLogsWindow({ entries, emptyText }: {
  entries: CardLogEntry[]
  emptyText?: string
}) {
  if (entries.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-sm text-slate-400">
        {emptyText ?? 'Записей пока нет — лог появится с первым изменением'}
      </div>
    )
  }
  return (
    <div
      className="max-h-[420px] space-y-0 overflow-y-auto rounded-lg border border-slate-200 bg-white pr-1"
      role="log"
      aria-label="Логи: новые записи сверху"
    >
      {entries.map((e, idx) => (
        <div
          key={e.id}
          className={`flex items-start gap-2.5 px-3 py-2 ${idx > 0 ? 'border-t border-slate-100' : ''} ${e.superseded ? 'opacity-50' : ''}`}
        >
          <span className="w-[104px] shrink-0 pt-0.5 font-mono text-[11px] tabular-nums leading-tight text-slate-400">
            {logStamp(e.at)}
          </span>
          {e.code != null ? (
            <UnifiedCodeBadge code={e.code} />
          ) : (
            <span
              className={`mt-1 h-2 w-2 shrink-0 rounded-full ${KIND_DOT[e.kind]}`}
              aria-label={KIND_WORD[e.kind]}
            />
          )}
          <div className="min-w-0 flex-1">
            <span className="text-sm font-medium leading-snug text-slate-800">{e.title}</span>
            {e.detail && <span className="block text-xs leading-snug text-slate-500">{e.detail}</span>}
            {e.actor && <span className="block text-[11px] leading-snug text-slate-400">{e.actor}</span>}
          </div>
        </div>
      ))}
      <div className="flex items-center gap-1.5 border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400">
        <FileClock className="h-3 w-3" aria-hidden />
        конец истории — самые первые записи
      </div>
    </div>
  )
}
