'use client'

/**
 * Раскладка «информация по экрану» для карточек-окон платформы.
 *
 * Принцип (по требованию): карточка, которая ОТКРЫВАЕТСЯ (заказ, рейс,
 * назначение состава, «взять груз в план», запись плана, распределение
 * заявки), больше не колонка «в ряд подряд», а:
 *   — слева блок ВОДИТЕЛЯ: паспортное фото (клик — открыть и приблизить,
 *     см. DriverPhoto) + ФИО/телефон/состав; водителя нет — аккуратная
 *     заглушка «не назначен»;
 *   — справа информация РАСКИДАНА сеткой секций по экрану (2 колонки на
 *     средних экранах, 3 — на широких): маршрут, карта, поля, строки,
 *     подбор — каждая в своей ячейке.
 *
 * Сборка: <SpreadBody aside={<DriverPanel …/>}><SpreadMain>…секции…
 * <SpreadSection …>…</SpreadSection>…</SpreadMain></SpreadBody>.
 *
 * Ни одна секция не «висит в пустоте»: у ячеек одинаковые скругления и
 * рамки, широкий контент (карта, подбор) занимает 2–3 колонки (span).
 * На узких экранах колонки складываются в одну — мобильный вид не ломается.
 */
import type { LucideIcon } from 'lucide-react'
import { UserRound } from 'lucide-react'
import { DriverPhoto } from '@/components/platform/driver-photo'

/** Каркас раскладки: слева блок водителя, справа — контент по экрану */
export function SpreadBody({
  aside,
  children,
  className,
}: {
  aside: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={`grid w-full items-start gap-4 xl:grid-cols-[220px_minmax(0,1fr)] ${className ?? ''}`}>
      {aside}
      {children}
    </div>
  )
}

/** Левая колонка блока водителя (внутри SpreadBody) */
export function SpreadAside({ children, className }: { children: React.ReactNode; className?: string }) {
  return <aside className={`min-w-0 ${className ?? ''}`}>{children}</aside>
}

/** Правая часть: сетка секций — информация «раскидана по экрану» */
export function SpreadMain({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`grid min-w-0 items-start gap-3 md:grid-cols-2 2xl:grid-cols-3 ${className ?? ''}`}>
      {children}
    </div>
  )
}

/** Секция-ячейка раскладки: заголовок с иконкой + контент.
 * span — сколько колонок сетки занимает ячейка (1 | 2 | 3). */
export function SpreadSection({
  title,
  icon: Icon,
  span = 1,
  className,
  children,
}: {
  title: string
  icon?: LucideIcon
  span?: 1 | 2 | 3
  className?: string
  children: React.ReactNode
}) {
  const spanCls =
    span === 3
      ? 'md:col-span-2 2xl:col-span-3'
      : span === 2
        ? 'md:col-span-2 2xl:col-span-2'
        : ''
  return (
    <section className={`rounded-lg border border-slate-200 bg-white p-3 ${spanCls} ${className ?? ''}`}>
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        <span className="truncate">{title}</span>
      </div>
      <div className="space-y-2 text-sm text-slate-700">{children}</div>
    </section>
  )
}

/**
 * Блок водителя — левая колонка карточки-окна: паспортное фото (клик —
 * приблизить), ФИО, и всё что передадут детьми (телефон, состав, статусы).
 * driverId нет — заглушка «не назначен/не выбран» с подсказкой: раскладка
 * не разваливается, глаз понимает, куда встанет фото.
 */
export function DriverPanel({
  driverId,
  fullName,
  children,
  emptyTitle = 'Водитель не назначен',
  emptyNote,
}: {
  driverId?: string | null
  fullName: string
  children?: React.ReactNode
  emptyTitle?: string
  emptyNote?: string
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">Водитель</span>
      </div>
      {driverId ? (
        <div className="flex flex-col gap-2.5">
          <DriverPhoto driverId={driverId} fullName={fullName} size="lg" />
          <div className="min-w-0 space-y-1.5 text-sm">
            <div className="font-semibold leading-snug text-slate-900">{fullName}</div>
            {children}
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-8 text-center">
          <UserRound className="h-8 w-8 text-slate-300" aria-hidden />
          <div className="text-sm font-medium text-slate-600">{emptyTitle}</div>
          {emptyNote && <div className="text-xs leading-relaxed text-slate-400">{emptyNote}</div>}
        </div>
      )}
    </div>
  )
}
