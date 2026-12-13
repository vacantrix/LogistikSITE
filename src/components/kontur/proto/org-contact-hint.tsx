'use client'

// ---------------------------------------------------------------------------
// «Контакт организации» — СЛУЖЕБНАЯ ПОДСКАЗКА логисту (директива пользователя):
// «Контакт» — не статус, а отдельная категория, закреплённая за организациями
// по ИНН/КПП. Показывается в карточках заказов ATI.SU («Биржа» и карта
// «Распределение и поиск обратных рейсов»): с кем ранее работали, внутренний
// рейтинг и отзывы, 3 последние заказа организации — завершённые ИЛИ нет.
// Сами контакты живут в разделе «Контакты» (тетрадь) — рядом с «Биржей».
// ---------------------------------------------------------------------------
import { useMemo } from 'react'
import { BookUser } from 'lucide-react'
import { getSessionToken } from '@/lib/api'

/** контакт тетради — поля как в GET /api/contacts */
export interface OrgContactDTO {
  id: string
  name: string
  company: string
  kind: string
  phone: string
  email?: string
  atiRef?: string | null
  rating: number
  notes: string
  deals: { id: string; direction: string; route: string; cargo: string; amount: number | null; status: string; dealDate: string | null }[]
  dealsTotal: number
  dealsDone: number
}

/** Нормализованный ключ организации: регистр, кавычки-«ёлочки», «ё»,
 *  пунктуация и двойные пробелы не должны мешать сопоставлению —
 *  «ООО «Вектор-Логистик» и ооо Вектор логистик — одна организация. */
export function orgKey(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"'„”'`]/g, '')
    .replace(/[.,;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Контакты тетради, совпадающие с организацией заказа (по названию;
 *  ИНН/КПП показываются из карточки фирмы ATI.SU, когда она догрузилась) */
export function matchOrgContacts(contacts: OrgContactDTO[], firmName: string | null | undefined): OrgContactDTO[] {
  const key = orgKey(firmName)
  if (!key) return []
  return contacts.filter((c) => orgKey(c.company) === key || (orgKey(c.company).length > 5 && (orgKey(c.company).includes(key) || key.includes(orgKey(c.company)))))
}

// ——— тетрадь грузится один раз на вкладку (модульный кэш на 60 с):
// карточки заявки/груза и «Биржа» делят один ответ, лишних запросов нет ———
let cache: { at: number; data: OrgContactDTO[] } | null = null
let inflight: Promise<OrgContactDTO[]> | null = null

export async function fetchOrgContacts(): Promise<OrgContactDTO[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.data
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const t = getSessionToken()
      const r = await fetch('/api/contacts', t ? { headers: { Authorization: `Bearer ${t}` } } : undefined)
      if (!r.ok) return cache?.data ?? []
      const j = (await r.json()) as { contacts?: OrgContactDTO[] }
      const data = j.contacts ?? []
      cache = { at: Date.now(), data }
      return data
    } catch {
      return cache?.data ?? []
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** подпись статуса сделки тетради — «завершённые или не завершённые» */
const DEAL_STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: 'выполнена', cls: 'bg-emerald-50 text-emerald-700' },
  talks: { label: 'шли переговоры', cls: 'bg-sky-50 text-sky-700' },
  refuse: { label: 'отказ', cls: 'bg-slate-100 text-slate-500' },
  lost: { label: 'не вышло', cls: 'bg-red-50 text-red-600' },
}

/** «★★★★☆» из целого рейтинга 0..5 */
function stars(rating: number): string {
  return '★'.repeat(Math.max(0, Math.min(5, rating))) + '☆'.repeat(Math.max(0, 5 - rating))
}

/**
 * Блок-подсказка «Контакт организации» для карточек заказов ATI.SU:
 *  — шапка с ИНН/КПП организации (если известны из карточки фирмы);
 *  — внутренний рейтинг (как отработали вместе) и отзывы логистов;
 *  — 3 последние заказа организации из тетради — ЛЮБОГО статуса
 *    (завершённые и незавершённые), свежие сверху.
 * Нет совпадений — блок не показывается (не шумит).
 */
export function OrgContactHint({ firmName, inn, kpp, contacts, limit = 3 }: {
  firmName: string | null | undefined
  /** ИНН/КПП организации — из карточки фирмы ATI.SU (карта), если есть */
  inn?: string | null
  kpp?: string | null
  contacts: OrgContactDTO[]
  /** сколько последних заказов показать (по директиве — 3) */
  limit?: number
}) {
  const matched = useMemo(() => matchOrgContacts(contacts, firmName), [contacts, firmName])
  const recentDeals = useMemo(
    () => matched
      .flatMap((c) => c.deals)
      .filter(Boolean)
      .slice()
      .sort((a, b) => (b.dealDate ?? '').localeCompare(a.dealDate ?? ''))
      .slice(0, limit),
    [matched, limit],
  )
  if (matched.length === 0) return null
  return (
    <div className="rounded-md border border-cyan-100 bg-cyan-50/40 px-2 py-1.5">
      <div
        className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-800"
        title="Контакт — отдельная категория за организациями (ИНН/КПП), не статус: показывает, с кем ранее работали и какие отзывы внутри компании. Раздел «Контакты» — рядом с «Биржей»"
      >
        <BookUser className="h-3.5 w-3.5" aria-hidden />
        Контакт организации
        <span className="rounded-full bg-white px-1.5 py-px font-mono text-[9px] font-bold normal-case text-cyan-700">
          работали ранее · {matched.length} {matched.length === 1 ? 'контакт' : 'контакта'}
        </span>
        {(inn || kpp) && (
          <span className="font-mono text-[9px] font-normal normal-case text-slate-500" title="Организация закрепляется по ИНН и КПП">
            {inn ? `ИНН ${inn}` : ''}{inn && kpp ? ' · ' : ''}{kpp ? `КПП ${kpp}` : ''}
          </span>
        )}
      </div>
      <div className="mt-1 space-y-0.5">
        {matched.slice(0, 2).map((c) => (
          <div key={c.id} className="flex flex-wrap items-baseline gap-x-1.5 text-[11px]">
            <span className="font-semibold text-slate-800">{c.name}</span>
            <span className="text-amber-600" title={`Внутренний рейтинг «как отработали вместе»: ${c.rating} из 5`}>{stars(c.rating)}</span>
            {c.phone && <span className="font-mono text-slate-500">{c.phone}</span>}
            {c.notes && <span className="min-w-0 flex-1 truncate text-slate-600" title={`Отзыв внутри компании: ${c.notes}`}>«{c.notes}»</span>}
          </div>
        ))}
      </div>
      {recentDeals.length > 0 && (
        <div className="mt-1 space-y-1">
          <div className="text-[10px] text-slate-500">Последние {recentDeals.length} {recentDeals.length === 1 ? 'заказ' : 'заказа'} организации — завершённые и нет:</div>
          {recentDeals.map((dd) => {
            const st = DEAL_STATUS[dd.status] ?? { label: dd.status, cls: 'bg-slate-100 text-slate-500' }
            return (
              <div key={dd.id} className="rounded-md border border-slate-100 bg-white px-1.5 py-1">
                <div className="flex items-center gap-1.5">
                  <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${st.cls}`}>{st.label}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-600" title={dd.route}>{dd.route || '—'}</span>
                  {dd.amount != null && <span className="shrink-0 font-mono text-[10px] text-slate-500">{dd.amount.toLocaleString('ru-RU')} ₽</span>}
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">{dd.dealDate ?? ''}</span>
                </div>
              </div>
            )
          })}
          <div className="text-[10px] text-slate-400">вся тетрадь организации — раздел «Контакты» (рядом с «Биржей»)</div>
        </div>
      )}
    </div>
  )
}
