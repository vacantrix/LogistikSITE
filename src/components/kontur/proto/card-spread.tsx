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
import { UnitPhoto } from '@/components/platform/unit-photo'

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

/**
 * Панель ТЕХНИКИ состава (тягач/прицеп) — «связка» с фото из базы.
 *
 * Директива карточки заказа: «слева фото водителя, тягач и прицеп; с тягачом
 * и прицепом тоже сделать связку, чтобы показывались фотографии из базы».
 * Панель зеркалит блок водителя: заголовок с иконкой, фото из «Справочников»
 * (клик — приблизить), строки описания. Техники нет — заглушка «не назначен».
 */
export function UnitPanel({
  title,
  icon: Icon,
  unitId,
  unitKind,
  photoTitle,
  lines,
  emptyTitle = 'Не назначен',
  emptyNote,
  warning,
}: {
  title: string
  icon: LucideIcon
  /** id записи справочника: фото и строки показываются, только если он есть */
  unitId?: string | null
  /** вид техники — откуда брать фото (truck | trailer) */
  unitKind: 'truck' | 'trailer'
  /** подпись для крупного просмотра фото (марка и госномер) */
  photoTitle: string
  /** строки описания (марка, номер, ТО…) */
  lines: React.ReactNode
  emptyTitle?: string
  emptyNote?: string
  /** предупреждение строки (в ремонте…) */
  warning?: string
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{title}</span>
        {warning && (
          <span className="ml-auto inline-flex items-center rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
            {warning}
          </span>
        )}
      </div>
      {unitId ? (
        <div className="flex items-start gap-2.5">
          <UnitPhoto kind={unitKind} id={unitId} title={photoTitle} size="lg" />
          <div className="min-w-0 flex-1 space-y-1 text-sm text-slate-700">{lines}</div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-6 text-center">
          <Icon className="h-7 w-7 text-slate-300" aria-hidden />
          <div className="text-sm font-medium text-slate-600">{emptyTitle}</div>
          {emptyNote && <div className="text-xs leading-relaxed text-slate-400">{emptyNote}</div>}
        </div>
      )}
    </section>
  )
}

/**
 * Каркас карточки заказа/рейса: СЛЕВА состав (водитель с фото, тягач, прицеп),
 * В ЦЕНТРЕ ПОЛНАЯ информация о перевозке (стоимость, адреса, стороны, груз,
 * комментарий водителю — как в транспортной накладной), СПРАВА карта
 * маршрута в квадратном виде.
 *
 * Директива: «Карту поставь правее, между фотографиями и картой должна
 * располагаться информация о рейсе ПОЛНАЯ». На узких экранах колонки
 * складываются в одну в том же порядке: фото → информация → карта.
 */
export function CrewInfoMapBody({
  crew,
  info,
  map,
}: {
  /** левая колонка: панели водителя, тягача и прицепа (фото из базы) */
  crew: React.ReactNode
  /** центральная колонка: полная информация о перевозке (секции ТН) */
  info: React.ReactNode
  /** правая колонка: квадратная карта маршрута */
  map: React.ReactNode
}) {
  return (
    <div className="grid w-full items-start gap-4 xl:grid-cols-[344px_minmax(0,1fr)_minmax(320px,400px)]">
      <div className="min-w-0 space-y-3">{crew}</div>
      <div className="min-w-0 space-y-3">{info}</div>
      <div className="min-w-0">{map}</div>
    </div>
  )
}

/**
 * Каркас карточки заказа/рейса: СЛЕВА состав (водитель с фото, тягач, прицеп),
 * СПРАВА карта маршрута в квадратном виде — директива: «справа пусть будет
 * карта в квадратном виде, слева фото водителя, тягач и прицеп».
 *
 * На узких экранах колонки складываются в одну (состав сверху, карта ниже).
 */
export function CrewMapBody({
  crew,
  map,
}: {
  /** левая колонка: панели водителя, тягача и прицепа */
  crew: React.ReactNode
  /** правая колонка: квадратная карта маршрута */
  map: React.ReactNode
}) {
  return (
    <div className="grid w-full items-start gap-4 xl:grid-cols-[344px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">{crew}</div>
      <div className="min-w-0">{map}</div>
    </div>
  )
}

/** Квадратная карта маршрута: контейнер 1:1 (сторона ≤ 600px), внутри —
 *  мини-карта, занимающая всю высоту (height="fill"). */
export function SquareMapBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[600px]">
      <div className="aspect-square w-full">{children}</div>
    </div>
  )
}

/** Строка-поле полной информации (как в транспортной накладной): серая
 *  подпись сверху, значение снизу. Пустого значения нет — «—». */
export function InfoField({ label, children, className }: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-slate-800">{children ?? '—'}</dd>
    </div>
  )
}

/** Значение или честное «—» — единая подача для всех полей карточки */
export function orDash(v: React.ReactNode): React.ReactNode {
  return v === null || v === undefined || v === '' || v === false ? <span className="text-slate-300">—</span> : v
}

/** Рубли: 48 000 ₽; null — «—» */
export function fmtRub(v: number | null | undefined): React.ReactNode {
  return orDash(v != null ? `${v.toLocaleString('ru-RU')} ₽` : null)
}
