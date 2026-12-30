'use client'

/**
 * СТАТУСНЫЙ ТРЕК — полный порядок статусов с моментами принятия.
 *
 * Директива реестра: «реестры по рейсам и заказам отображают полный порядок,
 * с визуализацией статусов и логами, когда и какой статус был принят; при
 * клике на статус — гиперссылка». Трек — общий кирпич трёх мест:
 *  — строка реестра (компактный трек: последние статусы, остальное — «+N»);
 *  — карточка рейса (полная хронология статусов);
 *  — карточка заявки без рейса (та же хронология заявки).
 *
 * Чип = единый код 10–97 + время; наведение показывает подпись, автора и
 * комментарий; клик — гиперссылка (открывает карточку). События, заменённые
 * корректировкой, показываются приглушённо — порядок честный, «как было».
 */
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import type { TrailItem } from '@/lib/kontur/client-types'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { History, type LucideIcon } from 'lucide-react'

/** «30.12 14:05» — короткая метка момента для чипа */
function shortStamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fullStamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('ru-RU')
}

function itemTitle(it: TrailItem): string {
  const parts = [
    it.code != null ? `${it.code} · ${UNIFIED_STATUSES[it.code]?.label ?? it.label}` : it.label,
    fullStamp(it.at),
    it.actor,
  ]
  if (it.legSeq != null) parts.push(`плечо ${it.legSeq}${it.legType === 'return' ? ' (обратное)' : ''}`)
  if (it.comment) parts.push(`«${it.comment}»`)
  if (it.superseded) parts.push('заменено корректировкой')
  return parts.join(' · ')
}

/** Один чип трека: код + время; клик — гиперссылка (кнопка в роли ссылки) */
function TrailChip({ it, onOpen, current }: { it: TrailItem; onOpen?: (it: TrailItem) => void; current?: boolean }) {
  const meta = it.code != null ? UNIFIED_STATUSES[it.code] : null
  const clickable = !!onOpen
  return (
    <button
      type="button"
      onClick={clickable ? () => onOpen?.(it) : undefined}
      disabled={!clickable}
      aria-label={`Статус: ${itemTitle(it)}`}
      title={itemTitle(it)}
      className={`group inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none transition-colors ${
        clickable
          ? 'cursor-pointer border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-400'
          : 'cursor-default border-slate-200 bg-white'
      } ${it.superseded ? 'opacity-45' : ''} ${current ? 'ring-1 ring-slate-400' : ''}`}
    >
      {meta ? (
        <UnifiedCodeBadge code={it.code!} title={itemTitle(it)} />
      ) : (
        <span className="inline-flex h-5 shrink-0 items-center justify-center rounded-full bg-slate-200 px-1.5 font-mono text-[10px] font-bold text-slate-600" aria-hidden>
          ●
        </span>
      )}
      <span className="font-mono tabular-nums text-slate-500 group-hover:text-slate-800">{shortStamp(it.at)}</span>
    </button>
  )
}

/**
 * Полный/компактный трек. compact — для строки реестра: не влезающие чипы
 * сворачиваются в «+N» с подсказкой; полный трек (карточки) показывает всё.
 */
export function StatusTrail({ items, onOpen, compact = false }: {
  items: TrailItem[]
  /** гиперссылка чипа: открыть карточку (рейса/заявки) */
  onOpen?: (it: TrailItem) => void
  compact?: boolean
}) {
  const list = items.filter((it) => it.code != null || it.label)
  if (list.length === 0) {
    return <span className="text-xs text-slate-400">статусов пока нет</span>
  }
  const currentIdx = (() => {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].code != null && !list[i].superseded) return i
    }
    return -1
  })()
  // компактно: первый чип + «…» + последние три (последний статус всегда виден)
  const head = compact && list.length > 4 ? [list[0]] : []
  const tail = compact && list.length > 4 ? list.slice(-3) : list
  const hidden = compact ? list.length - head.length - tail.length : 0
  const hiddenTitle = list
    .slice(head.length, head.length + hidden)
    .map((it) => `${shortStamp(it.at)} — ${it.code != null ? `${it.code} ${UNIFIED_STATUSES[it.code]?.label ?? ''}` : it.label}`)
    .join('\n')

  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1" role="group" aria-label="Хронология статусов">
      {head.map((it, i) => <TrailChip key={`h-${i}-${it.at}`} it={it} onOpen={onOpen} />)}
      {hidden > 0 && (
        <span
          className="inline-flex shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500"
          title={hiddenTitle}
        >
          +{hidden}
        </span>
      )}
      {tail.map((it, i) => (
        <TrailChip
          key={`t-${i}-${it.at}`}
          it={it}
          onOpen={onOpen}
          current={head.length + hidden + i === currentIdx}
        />
      ))}
    </span>
  )
}

/** Заголовок блока хронологии (карточки) — единый для рейса и заявки */
export function TrailTitle({ icon: Icon = History, label = 'Хронология статусов' }: { icon?: LucideIcon; label?: string }) {
  return (
    <span className="flex items-center gap-2 text-base font-semibold text-slate-800">
      <Icon className="h-4 w-4 text-slate-400" aria-hidden />
      {label}
      <span className="font-normal text-xs text-slate-400">когда и какой статус был принят</span>
    </span>
  )
}
