'use client'

/**
 * «ИЗМЕНИТЬ ДАННЫЕ» — инлайн-редактор карточки рейса (без отдельного окна).
 *
 * Директива: корректировка работает как редактор — каждый элемент блоков
 * («Рейс», «Плечо N · …», комментарий водителю) меняется прямо в карточке,
 * изменённые поля подсвечиваются; статусы выбираются кликом по полосе —
 * «горит всё, что было до выбранного этапа, что дальше — гаснет».
 *
 * Здесь: поле-редактор (с подсветкой изменения), черновик правки
 * (orders / legs / deals — по ключам записей) и маппинг выбранного кода
 * единой системы статусов на статусы плечей для корректировки.
 */
import { Input } from '@/components/kontur/ui/input'
import { Textarea } from '@/components/kontur/ui/textarea'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'

/** Поле черновика: всё в строках — числа и даты парсятся при сохранении */
export type TripEditDraft = {
  orders: Record<string, Record<string, string>>
  legs: Record<string, Record<string, string>>
  deals: Record<string, Record<string, string>>
}

const s = (v: string | null | undefined): string => v ?? ''
const n = (v: number | null | undefined): string => (v == null ? '' : String(v))
const day = (iso?: string | null): string => (iso ? new Date(iso).toISOString().slice(0, 10) : '')

/** значения-оригиналы: тот же формат, что и черновик — сравнение строк */
export function orderSnap(o: {
  number: string; externalId: string; customer: string; product: string
  truckType?: string | null; packages?: string | null; loadWindow?: string | null; unloadWindow?: string | null
  kp?: string | null; weightT?: number | null; volumeM3?: number | null; rate?: number | null; tariff?: number | null
  loadDatePlan?: string | null; unloadDatePlan?: string | null
  consignorName?: string | null; consignorPhone?: string | null; consigneeName?: string | null
  consigneeContact?: string | null; consigneePhone?: string | null; driverComment?: string | null
}): Record<string, string> {
  return {
    number: s(o.number), externalId: s(o.externalId), customer: s(o.customer), product: s(o.product),
    truckType: s(o.truckType), packages: s(o.packages), loadWindow: s(o.loadWindow), unloadWindow: s(o.unloadWindow),
    kp: s(o.kp), weightT: n(o.weightT), volumeM3: n(o.volumeM3), rate: n(o.rate), tariff: n(o.tariff),
    loadDatePlan: day(o.loadDatePlan), unloadDatePlan: day(o.unloadDatePlan),
    consignorName: s(o.consignorName), consignorPhone: s(o.consignorPhone), consigneeName: s(o.consigneeName),
    consigneeContact: s(o.consigneeContact), consigneePhone: s(o.consigneePhone), driverComment: s(o.driverComment),
  }
}

export function legSnap(l: {
  loadPoint: string; unloadPoint: string; cargoDesc?: string | null; weightT?: number | null
  kmPlan?: number | null; rate?: number | null; loadDatePlan?: string | null; unloadDatePlan?: string | null
}): Record<string, string> {
  return {
    loadPoint: s(l.loadPoint), unloadPoint: s(l.unloadPoint), cargoDesc: s(l.cargoDesc),
    weightT: n(l.weightT), kmPlan: n(l.kmPlan), rate: n(l.rate),
    loadDatePlan: day(l.loadDatePlan), unloadDatePlan: day(l.unloadDatePlan),
  }
}

export function dealSnap(d: {
  from: string; fromRegion?: string | null; to: string; toRegion?: string | null; km?: number | null
  cargo: string; weightT?: number | null; volumeM3?: number | null; rate?: number | null; perKm?: number | null
  ndsPct?: number | null; payment?: string | null; contactName?: string | null; contactPhone?: string | null
  comment?: string | null; loadDateFrom?: string | null; loadDateTo?: string | null
}): Record<string, string> {
  return {
    from: s(d.from), fromRegion: s(d.fromRegion), to: s(d.to), toRegion: s(d.toRegion), km: n(d.km),
    cargo: s(d.cargo), weightT: n(d.weightT), volumeM3: n(d.volumeM3), rate: n(d.rate), perKm: n(d.perKm),
    ndsPct: n(d.ndsPct), payment: s(d.payment), contactName: s(d.contactName), contactPhone: s(d.contactPhone),
    comment: s(d.comment), loadDateFrom: s(d.loadDateFrom), loadDateTo: s(d.loadDateTo),
  }
}

/** изменившиеся ключи одной записи (черновик против оригинала) */
export function dirtyKeys(draft: Record<string, string> | undefined, orig: Record<string, string>): string[] {
  if (!draft) return []
  const out: string[] = []
  for (const k of Object.keys(orig)) {
    if ((draft[k] ?? '').trim() !== (orig[k] ?? '').trim()) out.push(k)
  }
  return out
}

/** числовые поля черновика: строка → число | null (пусто = не указано) */
export const parseNum = (v: string): number | null => {
  const t = v.trim()
  if (!t) return null
  const x = Number(t.replace(',', '.'))
  return Number.isNaN(x) ? null : x
}

/** ——— ВЫБОР СТАТУСА ПО КЛИКУ НА ПОЛОСЕ → СТАТУСЫ ПЛЕЧЕЙ ———
 *  Код единой системы → статус плеча лестницы B5.1 (корректировка B5.7).
 *  Этапы до старта исполнения (10–33) не выбираются — это очередь и
 *  назначение состава, а не исполнение рейса. */
export const CODE_TO_LEG_STATUS: Record<number, string> = {
  50: 'assigned',
  55: 'en_route_to_loading',
  60: 'at_loading',
  65: 'loaded',
  70: 'en_route',
  75: 'at_unloading',
  80: 'unloaded',
  90: 'completed',
  95: 'completed',
  97: 'cancelled',
}

/** Какие плечи корректируем под выбранный код:
 *  50–80, 90 — активное плечо (первое незакрытое);
 *  81 — основные плечи «выгружены» (машина ждёт обратку);
 *  82 — плечи обратки закрываются (обратная загрузка доставлена);
 *  95 — все открытые плечи завершаются (рейс закроется сам, B5.10);
 *  97 — все открытые плечи отменяются. */
export function correctionTargets(
  code: number,
  legs: Array<{ id: string; type: string; status: string }>,
): { legId: string; status: string }[] {
  const open = legs.filter((l) => l.status !== 'completed' && l.status !== 'cancelled')
  if (open.length === 0) return []
  if (code === 95) return open.map((l) => ({ legId: l.id, status: 'completed' }))
  if (code === 97) return open.map((l) => ({ legId: l.id, status: 'cancelled' }))
  if (code === 81) {
    const mains = open.filter((l) => l.type === 'main')
    return mains.map((l) => ({ legId: l.id, status: 'unloaded' }))
  }
  if (code === 82) {
    const backs = open.filter((l) => l.type === 'return' || l.type === 'empty_return')
    return backs.map((l) => ({ legId: l.id, status: 'completed' }))
  }
  const st = CODE_TO_LEG_STATUS[code]
  if (!st) return []
  const active = open[0]
  return [{ legId: active.id, status: st }]
}

/** подпись выбранного статуса для плашки редактора: «75 · На выгрузке» */
export function codeLabel(code: number): string {
  const m = UNIFIED_STATUSES[code]
  return m ? `${code} · ${m.label}` : String(code)
}

/** ——— ПОЛЕ-РЕДАКТОР: подпись сверху, инпут снизу; изменение — подсветка ——— */
export function EditField({ label, value, original, onChange, type = 'text', placeholder, hint, multiline }: {
  label: string
  value: string
  /** оригинал (снапшот): отличается — поле подсвечено янтарным */
  original: string
  onChange: (v: string) => void
  type?: 'text' | 'number' | 'date'
  placeholder?: string
  hint?: string
  multiline?: boolean
}) {
  const dirty = value.trim() !== (original ?? '').trim()
  const cls = dirty
    ? 'border-amber-300 bg-amber-50/80 ring-1 ring-amber-300 focus-visible:ring-amber-400'
    : 'bg-white'
  const common = `h-8 w-full text-sm ${cls}`
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
        <span className="truncate">{label}</span>
        {dirty && (
          <span
            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
            title="изменено"
            aria-label="поле изменено"
          />
        )}
      </dt>
      <dd className="mt-0.5">
        {multiline ? (
          <Textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder ?? '—'}
            className={`min-h-[56px] bg-white text-sm leading-snug ${dirty ? 'border-amber-300 ring-1 ring-amber-300 focus-visible:ring-amber-400' : ''}`}
            aria-label={label}
          />
        ) : (
          /* число — ТЕКСТОВЫЙ ввод с десятичной клавиатурой: русская запятая
             «20,5» не вырезается браузером (type=number её отбрасывает),
             parseNum понимает и запятую, и точку */
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            type={type === 'number' ? 'text' : type}
            inputMode={type === 'number' ? 'decimal' : type === 'date' ? 'numeric' : undefined}
            placeholder={placeholder ?? (type === 'number' ? 'число' : '—')}
            className={common}
            aria-label={label}
          />
        )}
        {hint && <div className="mt-0.5 text-[10px] text-slate-400">{hint}</div>}
      </dd>
    </div>
  )
}
