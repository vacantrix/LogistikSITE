'use client'

/**
 * Оболочка платформы: шапка с вошедшим пользователем и два вида платформы:
 *  — офис АЭМЗ (Логист 1 / Логист 2): площадка со встроенными торгами,
 *    сверка, реестр, справочники, отчёты;
 *  — кабинет перевозчика: участие в отборе рейсов, свои заявки и документы.
 *
 *  Мобильная версия (ТЗ Task 67):
 *  — шапка предельно компактная (один ряд 48px), закреплена сверху (sticky) и содержит
 *    только критичное: логотип, название, колокольчик уведомлений, профиль и выход;
 *  — основное меню перенесено в нижний Tab Bar (как в мобильных приложениях):
 *    зафиксирован внизу (position: fixed), виден поверх контента при скролле,
 *    до 5 иконок с подписями, лишние разделы — в меню «Ещё»;
 *  — учтены нижние безопасные зоны iOS/Android (env(safe-area-inset-bottom)).
 *  Десктоп: три колонки-меню в шапке — «Привлечённый», «Собственный» и «Функции»
 *  (открываются наведением, плавно) + колокольчик уведомлений (Task 69).
 *
 *  Мультиаккаунт (Task 74): вместо отдельной кнопки «Выйти» — меню аккаунта:
 *  текущий пользователь, быстрое переключение на сохранённые в браузере аккаунты,
 *  «Добавить аккаунт» (вход под новой учёткой без выбрасывания текущих сессий)
 *  и выход — затрагивающий только аккаунт этой вкладки.
 */
import { useState, useEffect, useRef, type ComponentType } from 'react'
import {
  Archive, ArrowLeft, BarChart3, BookOpen, BookUser, Bot, Brain, Building2, ChevronDown, CircleUserRound, ClipboardCheck, ClipboardList, CloudCog, Database, FilePen, FileSignature, FileUp, FileWarning, FolderOpen,
  Files, Gavel, History, Inbox, KeyRound, LayoutGrid, ListChecks, Loader2, LogIn, LogOut, Mail, MapPin, MessagesSquare, MoreHorizontal, Phone, Radar, Save, ScanSearch, ShieldCheck, Smartphone, Star, Terminal, Truck,
  UserCog, UserPen, UserPlus, UserRoundCheck, Users, Waypoints, DatabaseBackup, CalendarRange, CalendarClock,
} from 'lucide-react'
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from '@/components/ui/sheet'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { NotificationBell } from '@/components/platform/notification-bell'
import { LogoMark } from '@/components/platform/logo-mark'
import { PointSelect } from '@/components/platform/point-autocomplete'
import { useCan } from '@/components/platform/perms'
import type { PermKey } from '@/lib/perm-catalog'
import { Pill, type RoleKind, type TabKey } from '@/components/platform/common'
import type { ProfileDTO, SessionUserDTO } from '@/lib/types'
import { activateAccount, api, getSessionToken, listAccounts } from '@/lib/api'

/** Полный список разделов с пометкой ролей: A — администрация, L — логист, C — перевозчик.
 *  Система прав (Task 109): три роли — администрация (максимальные права: операционный
 *  фронт логиста плюс профили и база данных), логист (офис),
 *  перевозчик/экспедитор (кабинет). Профиль и обращения — у всех ролей.
 *  Task 113: внутри разделов функции скрываются по гранулярным правам (useCan).
 *
 *  Шапка — четыре колонки-меню (Task: «оптимизация места в шапке»):
 *  group = intake — «АЭМЗ поток» (фиолетовая, первая слева: входящие заявки
 *  до распределения по линиям работы + лента «Статусы заказов»),
 *  attracted — «Привлечённый» (площадка, торги, сверка, реестры),
 *  own — «Собственный»: РАЗДЕЛЬНЫЕ разделы работы парка (директива: не
 *  смешивать собственный транспорт и перевозки) — «Собственный транспорт»
 *  (карта + карточки заказов АЭМЗ, подвкладки «Список» и «Мониторинг»),
 *  «Обратные рейсы» (карта с фиолетовыми точками биржи + карточная версия
 *  2×2), «ATI.SU» (карта + карточки заявок биржи), «Исполнение рейсов»,
 *  «Реестр рейсов и заказов»; контакты — в «Справочниках»,
 *  funcs — «Функции» (справочники, отчёты, ИИ-помощник, избранное, журнал
 *  событий, а также служебные разделы администрации: PaddleOCR, Облачная LLM,
 *  профили и доступы, база данных). Колонки открываются наведением (плавно),
 *  внутри — все разделы группы.
 *  Видимость каждого раздела дополнительно закрыта правом section:* (SECTION_PERM). */
type NavGroup = 'intake' | 'attracted' | 'own' | 'funcs'

const NAV_ALL: { key: TabKey; label: string; roles: RoleKind[]; group: NavGroup; muted?: boolean }[] = [
  { key: 'board', label: 'Площадка заявок', roles: ['logist', 'carrier', 'admin'], group: 'attracted' },
  // — «АЭМЗ поток»: отдельная фиолетовая колонка — первая слева в шапке.
  // Раздел только для логиста/администрации: входящие заявки до распределения
  // между привлечённым и собственным транспортом (порядок в NAV_ALL не меняет
  // раздел по умолчанию после входа — остаётся «Площадка заявок»)
  { key: 'intake', label: 'АЭМЗ поток', roles: ['logist', 'admin'], group: 'intake' },
  // — «Статусы заказов»: единая лента всех заказов ПО ДАТАМ (тонкие
  // разделители, как в ленте «Исполнения рейсов»); у каждой карточки схема-развилка:
  // верхний маршрут (стрелка вверх) — собственный транспорт, нижний (стрелка
  // вниз) — привлечённый; фильтры по статусам + быстрый поиск
  { key: 'order-statuses', label: 'Статусы заказов', roles: ['logist', 'admin'], group: 'intake' },
  { key: 'drafts', label: 'Черновики заявок', roles: ['logist', 'admin'], group: 'attracted' },
  { key: 'my', label: 'Мои заявки', roles: ['carrier'], group: 'attracted' },
  { key: 'apply', label: 'Подать документы', roles: ['carrier'], group: 'attracted' },
  { key: 'crew', label: 'Назначение экипажей', roles: ['carrier'], group: 'attracted' },
  { key: 'verify', label: 'Проверка документов', roles: ['logist', 'admin'], group: 'attracted' },
  { key: 'requests', label: 'Реестр заявок', roles: ['logist', 'admin'], group: 'attracted' },
  { key: 'registry', label: 'Реестр рейсов', roles: ['logist', 'admin'], group: 'attracted' },
  { key: 'edo', label: 'Подписать ЭДО', roles: ['logist', 'carrier', 'admin'], group: 'attracted', muted: true },
  { key: 'support', label: 'Обращения', roles: ['logist', 'carrier', 'admin'], group: 'attracted' },

  // — «Планирование» — очередь заявок собственного транспорта: заявки из
  // «АЭМЗ ПОТОКА» (а также из файла и созданные вручную) падают СНАЧАЛА
  // сюда; логист ставит к заявке водителя, тягач и прицеп (состав
  // подставляется из последнего рейса водителя — сменить можно) — и заявка
  // переходит в «Доставку готовой продукции»
  { key: 'own-plan', label: 'Планирование', roles: ['logist', 'admin'], group: 'own' },
  // — «Собственный транспорт» — ОТДЕЛЬНЫЙ раздел: доставка готовой
  // продукции — заказы АЭМЗ в основном ОТ ЗАВОДА ДО КЛИЕНТА (заказы для
  // завода заводим здесь же мастером «Добавить заявку»), подвкладки «Карта»
  // и «Список» (карточки заказов сеткой 2×2) и
  // «Мониторинг» (карта машин сейчас). Ключ остался own-requests: прежние
  // гиперссылки, права и фильтры работают
  { key: 'own-requests', label: 'Доставка готовой продукции', roles: ['logist', 'admin'], group: 'own' },
  // — «Обратные рейсы ATI.SU» — ЕДИНЫЙ раздел (бывшие «Обратные рейсы» и
  // «ATI.SU» были дубликатами по смыслу и объединены): карта с фиолетовыми
  // точками биржи — грузы-обратки вокруг выгрузок + парк; списочная версия —
  // квадратные карточки с описанием (клик чуть расширяет и открывает
  // мини-карту): лента «Водителям нужна обратка», план плеч по дням и заявки
  // ATI.SU с пайплайном согласования. Прежние ссылки ?tab=own-schedule и
  // ?tab=own-atisu открывают этот же раздел
  { key: 'own-backhaul', label: 'Обратные рейсы ATI.SU', roles: ['logist', 'admin'], group: 'own' },
  // — «Исполнение рейсов» — ОБЪЕДИНЁННЫЙ раздел (бывшие «Исполнение
  // рейсов» и «Реестр рейсов и заказов»): лента рейсов по датам с единой
  // системой статусов (как «Статусы заказов») + вид «Реестр» (таблица со
  // статусами); клик по рейсу открывает карточку рейса. Ключ остался
  // own-planning, прежние ссылки ?tab=own-registry открывают вид «Реестр»
  { key: 'own-planning', label: 'Исполнение рейсов', roles: ['logist', 'admin'], group: 'own' },
  // — «Мониторинг» — НЕ отдельный раздел: подвкладка «Доставки готовой
  // продукции» (карта машин, треки, контрольные точки, простои,
  // устройства). Прежние ссылки ?tab=own-monitor открывают подвкладку.
  // «Реестр рейсов и заказов» — НЕ отдельный раздел: объединён с «Исполнением
  // рейсов» (вид «Реестр»); прежние ссылки ?tab=own-registry открывают его
  // — «Карта заказов» убрана: карты живут внутри рабочих разделов
  // («Собственный транспорт» — подвкладки «Карта» и «Мониторинг»,
  // «Обратные рейсы ATI.SU» — своя карта), отдельного раздела нет
  { key: 'driver-app', label: 'Приложение водителя', roles: ['admin'], group: 'own' },

  // — «Функции» — нетранспортные разделы платформы: единый справочник парка
  // (привлечённый транспорт и собственный парк АЭМЗ), отчёты, ИИ-помощник,
  // избранное, журнал платформы (события и тех-консоль)
  { key: 'directory', label: 'Справочники', roles: ['logist', 'carrier', 'admin'], group: 'funcs' },
  { key: 'reports', label: 'Отчёты', roles: ['logist', 'admin'], group: 'funcs' },
  { key: 'archive', label: 'Архив', roles: ['logist', 'carrier', 'admin'], group: 'funcs' },
  // — «История заказов»: реестр заказов ATI.SU (по API — площадки/автоприём/
  // вебхук — и добавленных пользователями): что возили по бирже, с учётом
  // выполнения; те же заказы — панелью истории в «АЭМЗ потоке»
  { key: 'ati-history', label: 'История заказов', roles: ['logist', 'admin'], group: 'funcs' },
  // — «Возвраты СТС и паспортов»: доп. статус агента «документы на доработке» —
  // все заявки, возвращённые агенту (DOCS_REVIEW) за СТС и паспорта,
  // сгруппированы по перевозчикам: у кого из агентов что висит, с причинами
  // и сроком. Раздел связан со статусами: заявка приходит из «Проверки документов»
  // и уходит обратно туда же, когда агент исправляет пакет
  { key: 'rework', label: 'Возвраты СТС и паспортов', roles: ['logist', 'admin'], group: 'funcs' },
  { key: 'ai', label: 'ИИ-помощник', roles: ['logist', 'admin'], group: 'funcs' },
  { key: 'favorites', label: 'Избранное', roles: ['logist', 'admin'], group: 'funcs' },
  { key: 'journal', label: 'Журнал платформы', roles: ['logist', 'admin'], group: 'funcs' },

  // — служебные разделы администрации — в колонке «Функции» рядом с остальными
  // нетранспортными разделами: распознавание, облачная нейросеть, доступы, база —
  // вся «функциональная» часть платформы в одном меню
  { key: 'nn', label: 'PaddleOCR', roles: ['admin'], group: 'funcs' },
  { key: 'llm', label: 'Облачная LLM', roles: ['admin'], group: 'funcs' },
  { key: 'ati-token', label: 'Токены и ключи', roles: ['admin'], group: 'funcs' },
  { key: 'admin-users', label: 'Профили и доступы', roles: ['admin'], group: 'funcs' },
  { key: 'admin-db', label: 'База данных', roles: ['admin'], group: 'funcs' },
  { key: 'backups', label: 'Резервные копии', roles: ['admin'], group: 'funcs' },
]

/** Иконка и короткая подпись раздела для нижнего Tab Bar (мобильные) */
const TAB_ICONS: Record<TabKey, { Icon: ComponentType<{ className?: string }>; short: string }> = {
  board: { Icon: LayoutGrid, short: 'Площадка' },
  intake: { Icon: LogIn, short: 'Поток' },
  'order-statuses': { Icon: ClipboardCheck, short: 'Статусы' },
  drafts: { Icon: FilePen, short: 'Черновики' },
  my: { Icon: ClipboardList, short: 'Заявки' },
  apply: { Icon: FileUp, short: 'Документы' },
  crew: { Icon: Users, short: 'Экипажи' },
  verify: { Icon: ScanSearch, short: 'Проверка' },
  requests: { Icon: ListChecks, short: 'Заявки' },
  registry: { Icon: Truck, short: 'Рейсы' },
  edo: { Icon: FileSignature, short: 'ЭДО' },
  directory: { Icon: FolderOpen, short: 'Справочники' },
  reports: { Icon: BarChart3, short: 'Отчёты' },
  archive: { Icon: Archive, short: 'Архив' },
  journal: { Icon: History, short: 'Журнал' },
  nn: { Icon: Brain, short: 'PaddleOCR' },
  llm: { Icon: CloudCog, short: 'LLM' },
  'admin-users': { Icon: UserCog, short: 'Профили' },
  'admin-db': { Icon: Database, short: 'База' },
  'backups': { Icon: DatabaseBackup, short: 'Копии' },
  support: { Icon: MessagesSquare, short: 'Обращения' },
  ai: { Icon: Bot, short: 'ИИ' },
  favorites: { Icon: Star, short: 'Избранное' },
  'own-requests': { Icon: Truck, short: 'Транспорт' },
  'own-backhaul': { Icon: Waypoints, short: 'Обратные ATI' },
  'own-plan': { Icon: CalendarClock, short: 'План' },
  'own-planning': { Icon: ClipboardList, short: 'Исполнение' },
  // own-monitor / own-contacts / own-schedule / own-registry — бывшие
  // прямые разделы: в меню их нет, ключи живут для прежних ссылок — они
  // открывают подвкладки «Собственного транспорта» (мониторинг), раздел
  // «Обратные рейсы» (расписание), «Справочники» (контакты) и вид «Реестр»
  // объединённого «Исполнения рейсов»
  'own-monitor': { Icon: Radar, short: 'Мониторинг' },
  'own-registry': { Icon: Files, short: 'Реестр' },
  'own-atisu': { Icon: Gavel, short: 'ATI.SU' },
  'own-contacts': { Icon: BookUser, short: 'Контакты' },
  'own-schedule': { Icon: CalendarRange, short: 'Обратки' },
  'driver-app': { Icon: Smartphone, short: 'Водитель' },
  'ati-token': { Icon: KeyRound, short: 'Ключи' },
  'ati-history': { Icon: History, short: 'История' },
  rework: { Icon: FileWarning, short: 'Возвраты' },
}

/** Разделы, доступные выбранной роли. muted — раздел приглушён в навигации
 *  (в подготовке), но остаётся доступным. */
export function navFor(role: RoleKind): { key: TabKey; label: string; group: NavGroup; muted?: boolean }[] {
  return NAV_ALL.filter((n) => n.roles.includes(role)).map(({ key, label, group, muted }) => ({ key, label, group, muted }))
}

/** Короткие подписи для рядов шапки (десктоп): чтобы все кнопки вмещались
 *  в один ряд без переноса. Полное название остаётся в тултипе, боковом меню
 *  и заголовке раздела. */
const ROW_SHORT: Partial<Record<TabKey, string>> = {
  board: 'Площадка', // Площадка заявок
  intake: 'Поток', // АЭМЗ поток
  'order-statuses': 'Статусы', // Статусы заказов
  drafts: 'Черновики', // Черновики заявок
  verify: 'Проверка', // Проверка документов
  requests: 'Заявки', // Реестр заявок
  registry: 'Рейсы', // Реестр рейсов
  edo: 'ЭДО', // Подписать ЭДО
  journal: 'Журнал', // Журнал событий
  'own-requests': 'Доставка', // Доставка готовой продукции
  'own-backhaul': 'Обратные', // Обратные рейсы ATI.SU
  'own-plan': 'Планирование', // Планирование — очередь заявок
  'own-planning': 'Исполнение', // Исполнение рейсов
  'own-atisu': 'ATI.SU', // ATI.SU
  'own-contacts': 'Контакты', // Память контактов
  'ati-token': 'Ключи', // Токены и ключи (ATI.SU + DaData)
  'backups': 'Копии', // Резервные копии
  'ati-history': 'История', // История заказов
  rework: 'Возвраты СТС', // Возвраты СТС и паспортов
}

/** подпись кнопки в ряду шапки: короткая, если есть, иначе полная */
function rowLabel(key: TabKey, label: string): string {
  return ROW_SHORT[key] ?? label
}

/** Названия колонок шапки: полные и компактные (на узких экранах) */
const GROUP_LABEL: Record<NavGroup, { long: string; short: string }> = {
  intake: { long: 'АЭМЗ поток — входящие заявки', short: 'АЭМЗ поток' },
  attracted: { long: 'Привлечённый транспорт', short: 'Привлечённый' },
  own: { long: 'Собственный транспорт', short: 'Собственный' },
  funcs: { long: 'Функции платформы', short: 'Функции' },
}

/** Цветовые акценты колонок шапки: точка-индикатор, текст триггера и активная подложка.
 *  Ряды платформы читаются цветом: фиолетовый — АЭМЗ поток (входящие заявки),
 *  синий — привлечённый транспорт, зелёный — собственный, янтарный — функции. */
const GROUP_TONE: Record<NavGroup, { dot: string; text: string; active: string }> = {
  intake: { dot: 'bg-violet-400', text: 'text-violet-100', active: 'bg-violet-400/25 text-white' },
  attracted: { dot: 'bg-blue-400', text: 'text-blue-100', active: 'bg-white/15 text-white' },
  own: { dot: 'bg-emerald-400', text: 'text-emerald-100', active: 'bg-emerald-400/20 text-white' },
  funcs: { dot: 'bg-amber-400', text: 'text-amber-100', active: 'bg-amber-400/20 text-white' },
}

/** Колонка шапки (десктоп): разделы одной группы в выпадающем меню.
 *  Открывается наведением мыши с плавным появлением (opacity + сдвиг),
 *  закрывается с небольшой задержкой — курсор успевает доехать до пунктов;
 *  клик тоже переключает (тач-экраны), Escape закрывает (клавиатура).
 *  Активный раздел группы показывается в самом триггере: видно, где находишься,
 *  не открывая меню. */
function HeaderMenu({ group, items, tab, onNavigate }: {
  group: NavGroup
  items: { key: TabKey; label: string; muted?: boolean }[]
  tab: TabKey
  onNavigate: (t: TabKey) => void
}) {
  const [open, setOpen] = useState(false)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const clearTimers = () => {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null }
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null }
  }
  useEffect(() => clearTimers, [])

  const openNow = () => { clearTimers(); setOpen(true) }
  const scheduleOpen = () => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null }
    if (open) return
    openTimer.current = setTimeout(() => { openTimer.current = null; setOpen(true) }, 80)
  }
  const scheduleClose = () => {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null }
    closeTimer.current = setTimeout(() => { closeTimer.current = null; setOpen(false) }, 180)
  }

  const tone = GROUP_TONE[group]
  const label = GROUP_LABEL[group]
  const activeItem = items.find((n) => n.key === tab) ?? null

  return (
    <div
      ref={boxRef}
      className="relative"
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onFocus={scheduleOpen}
      onBlur={(e) => {
        // фокус ушёл из колонки целиком (триггер и пункты) — закрываем
        if (!e.currentTarget.contains(e.relatedTarget as Node)) scheduleClose()
      }}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? scheduleClose() : openNow())}
        onKeyDown={(e) => { if (e.key === 'Escape') { clearTimers(); setOpen(false) } }}
        title={label.long}
        className={`flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
          activeItem ? tone.active : `${tone.text} hover:bg-white/10 hover:text-white`
        }`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${tone.dot} ${activeItem ? '' : 'opacity-60'}`} aria-hidden />
        <span className="hidden xl:inline">{label.short}</span>
        <span className="xl:hidden">{label.short}</span>
        {activeItem && (
          <span className="hidden items-center gap-1 text-white/70 lg:inline-flex">
            ·
            <span className="font-medium text-white">{rowLabel(activeItem.key, activeItem.label)}</span>
          </span>
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 opacity-70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {/* плавное раскрытие: панель всегда в доме, анимация opacity + сдвига */}
      <div
        role="menu"
        aria-label={label.long}
        className={`absolute left-0 top-full z-50 min-w-[290px] pt-1.5 transition-all duration-200 ease-out ${
          open ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none -translate-y-1 opacity-0'
        }`}
      >
        <div className="max-h-[min(24rem,calc(100vh-11rem))] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl shadow-slate-900/20">
          {items.map((n) => {
            const { Icon } = TAB_ICONS[n.key]
            const active = tab === n.key
            return (
              <button
                key={n.key}
                type="button"
                role="menuitem"
                onClick={() => { clearTimers(); setOpen(false); onNavigate(n.key) }}
                aria-current={active ? 'page' : undefined}
                title={n.muted ? `${n.label} — в подготовке` : n.label}
                className={`flex min-h-[40px] w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors ${
                  active ? 'bg-slate-100 font-semibold text-slate-900' : n.muted ? 'text-slate-400 hover:bg-slate-50' : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="flex-1">{n.label}</span>
                {n.muted && !active && <span className="text-[11px] font-normal text-slate-400">в подготовке</span>}
                {active && <span className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} aria-hidden />}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/** Разделы, закрытые правом: без права раздел не показывается в меню и не открывается.
 *  Значение — одно право или набор: набор значит «хотя бы одно из прав».
 *  Объединённые разделы: «Исполнение рейсов» (бывшее «Планирование»),
 *  «Справочники» — привлечённый транспорт или собственный парк АЭМЗ. */
const SECTION_PERM: Partial<Record<TabKey, PermKey | PermKey[]>> = {
  board: 'section:board',
  intake: 'section:intake',
  'order-statuses': 'section:intake',
  drafts: 'section:drafts',
  my: 'section:my',
  apply: 'section:apply',
  crew: 'section:crew',
  verify: 'section:verify',
  // «Возвраты СТС и паспортов» — та же очередь проверки, развёрнутая по агентам:
  // раздел живёт на праве «Проверка документов»
  rework: 'section:verify',
  requests: 'section:requests',
  registry: 'section:registry',
  edo: 'section:edo',
  directory: ['section:directory', 'section:ownDirectory'],
  reports: 'section:reports',
  archive: 'section:archive',
  journal: 'section:journal',
  support: 'section:support',
  ai: 'section:ai',
  favorites: 'section:ai',
  nn: 'section:neural',
  llm: 'section:llm',
  'admin-users': 'section:adminUsers',
  'admin-db': 'section:adminDb',
  'own-requests': 'section:ownRequests',
  // «Обратные рейсы ATI.SU» — объединение бывших «Обратных рейсов» и
  // «ATI.SU»: право даёт любой из трёх источников (планирование/занятость
  // старого раздела обраток ИЛИ отдельное право биржи)
  'own-backhaul': ['section:ownPlanning', 'section:ownOccupancy', 'section:ownAtisu'],
  // «Планирование» — очередь заявок (переехала из «Собственного транспорта»):
  // право даёт любой из источников контура планирования/доставки
  'own-plan': ['section:ownRequests', 'section:ownPlanning', 'section:ownOccupancy'],
  // «Исполнение рейсов» — объединённый раздел (бывшие «Исполнение рейсов»
  // и «Реестр рейсов и заказов»): право любого из источников, прежнее
  // own-registry тоже открывает (ссылки перенаправляются в вид «Реестр»)
  'own-planning': ['section:ownPlanning', 'section:ownOccupancy', 'section:ownRegistry'],
  'own-monitor': 'section:ownMonitor',
  'own-registry': 'section:ownRegistry',
  'own-atisu': 'section:ownAtisu',
  'own-contacts': 'section:contacts',
  'driver-app': 'section:driverApp',
  'ati-token': 'section:atiToken',
  'ati-history': 'section:ownAtisu',
  'backups': 'section:adminDb',
}

export function sectionAllowed(tab: TabKey, can: (key: PermKey) => boolean): boolean {
  const key = SECTION_PERM[tab]
  if (!key) return true
  return Array.isArray(key) ? key.some(can) : can(key)
}

export const isOwnTab = (tab: TabKey): boolean => tab.startsWith('own-')

export function firstTabFor(role: RoleKind): TabKey {
  return navFor(role)[0]?.key ?? 'board'
}

/** Первый доступный раздел с учётом прав: используется после загрузки прав и при смене роли */
export function firstAllowedTab(role: RoleKind, can: (key: PermKey) => boolean): TabKey {
  return navFor(role).find((n) => sectionAllowed(n.key, can))?.key ?? firstTabFor(role)
}

export interface RoleSelection {
  kind: RoleKind
  /** имя тестового логиста (для kind = logist) */
  logistName?: string
  /** перевозчик (для kind = carrier) */
  carrierId?: string | null
}

/** Кнопка нижней панели: иконка + короткая подпись, полоска-индикатор у активного раздела */
function TabItem({ tabKey, label, short, active, onClick, Icon, muted }: {
  tabKey: string
  label: string
  short: string
  active: boolean
  onClick: () => void
  Icon: ComponentType<{ className?: string }>
  muted?: boolean
}) {
  return (
    <button
      key={tabKey}
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
      title={muted ? `${label} — в подготовке` : label}
      className={`relative flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 px-0.5 pt-1.5 pb-1 transition-colors ${
        active ? 'text-slate-900' : muted ? 'text-slate-400/70 active:bg-slate-100' : 'text-slate-500 active:bg-slate-100'
      }`}
    >
      {/* индикатор активного раздела — полоска сверху */}
      <span
        aria-hidden
        className={`absolute top-0 h-0.5 w-8 rounded-full bg-blue-700 transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`}
      />
      <Icon className="h-5 w-5" />
      <span className="max-w-full truncate text-[10px] font-medium leading-none">{short}</span>
    </button>
  )
}

/** Нижний Tab Bar (мобильные, < md): до 5 разделов иконками с подписями.
 *  Если разделов больше 5 — последний пункт «Ещё» открывает лист с остальными.
 *  Зафиксирован внизу экрана, поверх контента при скролле, с safe-area iOS/Android. */
function BottomTabBar({ tab, onNavigate, nav }: {
  tab: TabKey
  onNavigate: (t: TabKey) => void
  nav: { key: TabKey; label: string; muted?: boolean }[]
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const MAX_ITEMS = 5
  const visible = nav.slice(0, MAX_ITEMS - (nav.length > MAX_ITEMS ? 1 : 0))
  const hidden = nav.slice(visible.length)

  return (
    <>
      <nav
        aria-label="Нижняя навигация по разделам"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.08)] md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid auto-cols-fr grid-flow-col">
          {visible.map((n) => (
            <TabItem
              key={n.key}
              tabKey={n.key}
              label={n.label}
              short={TAB_ICONS[n.key].short}
              active={tab === n.key}
              muted={n.muted}
              onClick={() => onNavigate(n.key)}
              Icon={TAB_ICONS[n.key].Icon}
            />
          ))}
          {hidden.length > 0 && (
            <TabItem
              key="__more"
              tabKey="__more"
              label="Все разделы"
              short="Ещё"
              active={hidden.some((n) => n.key === tab)}
              onClick={() => setMoreOpen(true)}
              Icon={MoreHorizontal}
            />
          )}
        </div>
      </nav>

      {/* меню «Ещё»: разделы, не поместившиеся в панель */}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="pb-1 text-left">
            <SheetTitle>Все разделы</SheetTitle>
            <SheetDescription>Разделы, не поместившиеся в нижнюю панель</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-1 gap-1 pb-2">
            {hidden.map((n) => {
              const { Icon } = TAB_ICONS[n.key]
              const active = tab === n.key
              return (
                <button
                  key={n.key}
                  type="button"
                  onClick={() => { setMoreOpen(false); onNavigate(n.key) }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                    active ? 'bg-slate-100 text-slate-900' : n.muted ? 'text-slate-400 hover:bg-slate-50' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="flex-1">{n.label}</span>
                  {n.muted && !active && <span className="text-[11px] font-normal text-slate-400">в подготовке</span>}
                  {active && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-700" aria-hidden />}
                </button>
              )
            })}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

/** Иконка и бейдж роли в меню аккаунта */
function RoleIcon({ role, className }: { role: RoleKind; className?: string }) {
  if (role === 'admin') return <ShieldCheck className={`${className ?? 'h-4 w-4'} text-violet-600`} aria-hidden />
  return role === 'logist'
    ? <UserCog className={`${className ?? 'h-4 w-4'} text-blue-600`} aria-hidden />
    : <Building2 className={`${className ?? 'h-4 w-4'} text-emerald-600`} aria-hidden />
}

const roleLabelOf = (role: RoleKind): string =>
  role === 'admin' ? 'администрация' : role === 'logist' ? 'логист АЭМЗ' : 'перевозчик'

/** Данные проформы для плашки аккаунта: ФИО крупнее, ниже — должность и организация.
 *  Без проформы — имя учётки и роль. */
function pillLines(profile: ProfileDTO | null, user: SessionUserDTO): { title: string; position: string; company: string } {
  return {
    title: profile?.fullName?.trim() || user.name,
    position: profile?.position?.trim() || '',
    company: profile?.companyName?.trim() || '',
  }
}

/** Строка под ФИО в триггере плашки: должность слева, затем организация (переносится внутри пузыря) */
const pillSub = (l: { position: string; company: string }, fallback: string): string =>
  [l.position, l.company].filter(Boolean).join(' · ') || fallback

/** Редактируемые поля проформы — форма правки переехала из раздела «Профиль» в плашку.
 *  pinnedPoint — закреплённая точка профиля (расчёты «до точки», якорь потока) */
type ProfileDraft = Pick<ProfileDTO,
  'fullName' | 'position' | 'phone' | 'email' | 'companyName' | 'inn' | 'kpp' | 'address' | 'director' | 'contactName' | 'note' | 'pinnedPoint'>

const toDraft = (p: ProfileDTO): ProfileDraft => ({
  fullName: p.fullName, position: p.position, phone: p.phone, email: p.email,
  companyName: p.companyName, inn: p.inn, kpp: p.kpp, address: p.address,
  director: p.director, contactName: p.contactName, note: p.note, pinnedPoint: p.pinnedPoint ?? '',
})

/** Поле формы правки профиля внутри плашки */
function EditField({ id, label, value, onChange, placeholder, type = 'text' }: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  type?: string
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-[11px] font-normal text-slate-500">{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 text-sm"
      />
    </div>
  )
}

/**
 * Меню аккаунта: белая плашка — полноценный раздел «Профиль» (Task 114):
 * просмотр по макету (крупный значок человека, ФИО, должность · организация,
 * телефон и почта) и правка прямо внутри плашки — все поля проформы; без права
 * profile:edit пункт «Изменить профиль» отсутствует вовсе. Здесь же переключение
 * на сохранённые аккаунты, «Добавить аккаунт» и выход (Task 74). Строка «логин ·
 * роль» не показывается (Task 113); после сохранения рядом с ФИО появляется
 * значок человека «Профиль обновлён» (гаснет через несколько секунд).
 */
function AccountMenu({ user, profile, compact, canEditProfile, onLogout, onAddAccount }: {
  user: SessionUserDTO
  /** проформа текущего пользователя (ФИО, должность, организация, контакты) */
  profile: ProfileDTO | null
  /** компактный вид для мобильной шапки (48px) */
  compact?: boolean
  /** право «Редактирование своего профиля» — показывает «Изменить профиль» */
  canEditProfile?: boolean
  onLogout: () => void
  onAddAccount: () => void
}) {
  const { toast } = useToast()
  const others = listAccounts().filter((a) => a.userId !== user.id)
  const pill = pillLines(profile, user)
  const phone = profile?.phone?.trim() || ''
  const email = profile?.email?.trim() || ''
  const isCarrier = user.role === 'carrier'
  // значок человека при изменении профиля: событие из плашки или из «Профилей и доступов»
  const [justUpdated, setJustUpdated] = useState(false)
  const updatedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const onProfileUpdated = () => {
      setJustUpdated(true)
      if (updatedTimer.current) clearTimeout(updatedTimer.current)
      updatedTimer.current = setTimeout(() => setJustUpdated(false), 8000)
    }
    window.addEventListener('aemz:profile-updated', onProfileUpdated)
    return () => {
      window.removeEventListener('aemz:profile-updated', onProfileUpdated)
      if (updatedTimer.current) clearTimeout(updatedTimer.current)
    }
  }, [])

  // ——— правка профиля внутри плашки ———
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [saving, setSaving] = useState(false)

  const startEdit = () => {
    if (!profile) return
    setDraft(toDraft(profile))
    setEditing(true)
  }
  const cancelEdit = () => {
    setEditing(false)
    setDraft(null)
  }
  const saveEdit = async () => {
    if (!draft || saving) return
    setSaving(true)
    try {
      const res = await api.saveProfile(draft)
      setDraft(toDraft(res.profile))
      setEditing(false)
      // плашка обновится через собственный слушатель этого события
      window.dispatchEvent(new CustomEvent<ProfileDTO>('aemz:profile-updated', { detail: res.profile }))
      toast({ title: 'Профиль сохранён' })
    } catch (e) {
      toast({
        title: 'Не удалось сохранить профиль',
        description: e instanceof Error ? e.message : 'Попробуйте ещё раз',
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }
  const setField = (key: keyof ProfileDraft) => (v: string) =>
    setDraft((d) => (d ? { ...d, [key]: v } : d))

  const switchTo = (userId: string) => {
    if (activateAccount(userId)) window.location.reload()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <button
            type="button"
            aria-label="Меню аккаунта"
            title={`${pill.title} — меню аккаунта`}
            className="flex h-8 min-w-0 items-center gap-1 rounded-md border border-white/20 bg-white/10 px-1.5 text-xs font-medium text-blue-100 transition-colors hover:bg-white/20 hover:text-white"
          >
            <CircleUserRound className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-w-[92px] truncate">{user.name}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-80" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Меню аккаунта"
            title={`${pill.title} — меню аккаунта`}
            className="flex max-w-full items-center gap-2 rounded-md border border-white/20 bg-white/10 px-3 py-1.5 text-left transition-colors hover:bg-white/20 hover:text-white"
          >
            <CircleUserRound className="h-[22px] w-[22px] shrink-0" aria-hidden />
            <span className="flex min-w-0 max-w-[150px] flex-col leading-tight sm:max-w-[240px]">
              <span className="truncate text-[15px] font-semibold text-white">{pill.title}</span>
              <span className="line-clamp-2 break-words text-left text-[11px] font-normal leading-snug text-blue-100/85">
                {pillSub(pill, roleLabelOf(user.role))}
              </span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[calc(100vh-5rem)] w-80 overflow-y-auto">
        {editing && draft ? (
          // ——— правка профиля внутри плашки (бывший раздел «Профиль») ———
          <div className="p-1">
            <div className="flex items-center gap-1 px-1.5 pb-2 pt-1">
              <button
                type="button"
                onClick={cancelEdit}
                disabled={saving}
                aria-label="Вернуться к профилю"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </button>
              <span className="text-sm font-semibold text-slate-900">Изменение профиля</span>
            </div>
            <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
              <EditField id="menu-fullname" label="ФИО" value={draft.fullName} onChange={setField('fullName')} placeholder="Иванов Иван Иванович" />
              <EditField id="menu-position" label="Должность" value={draft.position} onChange={setField('position')} placeholder="Менеджер по логистике" />
              <EditField id="menu-phone" label="Телефон" value={draft.phone} onChange={setField('phone')} placeholder="+7 900 000-00-00" />
              <EditField id="menu-email" label="Рабочая почта" type="email" value={draft.email} onChange={setField('email')} placeholder="name@company.ru" />
              {!isCarrier && (
                <div className="space-y-1.5">
                  <Label className="text-[11px] font-normal text-slate-500" title="Точка, к которой платформа считает пробег: возвраты составов в ленте «Исполнения рейсов», «до точки N км» в заявках ATI.SU и якорь карты «АЭМЗ потока». По умолчанию — база АЭМЗ">
                    Закреплённая точка
                  </Label>
                  <PointSelect
                    id="menu-pinned-point"
                    value={draft.pinnedPoint ?? ''}
                    onChange={setField('pinnedPoint')}
                    placeholder="АЭМЗ (Абинск) — по умолчанию"
                    ariaLabel="Закреплённая точка профиля"
                  />
                </div>
              )}
              {isCarrier && (
                <>
                  <EditField id="menu-company" label="Наименование организации" value={draft.companyName} onChange={setField('companyName')} placeholder="ООО «Перевозчик»" />
                  <div className="grid grid-cols-2 gap-2.5">
                    <EditField id="menu-inn" label="ИНН" value={draft.inn} onChange={setField('inn')} placeholder="0000000000" />
                    <EditField id="menu-kpp" label="КПП" value={draft.kpp} onChange={setField('kpp')} placeholder="000000000" />
                  </div>
                  <EditField id="menu-address" label="Юридический адрес" value={draft.address} onChange={setField('address')} placeholder="Индекс, город, улица, дом" />
                  <EditField id="menu-director" label="Руководитель" value={draft.director} onChange={setField('director')} placeholder="Генеральный директор" />
                  <EditField id="menu-contact" label="Контактное лицо" value={draft.contactName} onChange={setField('contactName')} placeholder="ФИО и телефон" />
                </>
              )}
              <div className="min-w-0 space-y-1">
                <Label htmlFor="menu-note" className="text-[11px] font-normal text-slate-500">Примечание</Label>
                <Textarea
                  id="menu-note"
                  value={draft.note}
                  onChange={(e) => setField('note')(e.target.value)}
                  rows={2}
                  placeholder="Реквизиты договора и другие заметки"
                  className="text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-3">
              <Button variant="outline" className="h-9 flex-1" onClick={cancelEdit} disabled={saving}>
                Отмена
              </Button>
              <Button className="h-9 flex-1" onClick={() => void saveEdit()} disabled={saving}>
                {saving
                  ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  : <Save className="h-4 w-4" aria-hidden />}
                Сохранить
              </Button>
            </div>
          </div>
        ) : (
          // ——— просмотр: карточка профиля по макету ———
          <>
            <DropdownMenuLabel className="px-0">
              <div className="flex flex-col items-center px-4 pb-2 pt-3 text-center">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100" aria-hidden>
                  <CircleUserRound className="h-9 w-9 text-slate-400" />
                </span>
                <span className="mt-2.5 block break-words text-base font-bold leading-snug text-slate-900">{pill.title}</span>
                {justUpdated && (
                  <Pill className="mt-1 bg-emerald-50 text-emerald-700">
                    <UserRoundCheck className="h-3 w-3" aria-hidden />
                    Профиль обновлён
                  </Pill>
                )}
                {(pill.position || pill.company) && (
                  <span className="mt-0.5 block break-words text-center text-xs leading-snug text-slate-500">
                    {[pill.position, pill.company].filter(Boolean).join(' · ')}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 border-t border-slate-100 px-3.5 pt-2.5">
                <span className="flex items-center gap-2 text-xs text-slate-600">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                  <span className={`min-w-0 truncate ${phone ? '' : 'text-slate-300'}`}>{phone || 'Телефон не указан'}</span>
                </span>
                <span className="flex items-center gap-2 text-xs text-slate-600">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                  <span className={`min-w-0 truncate ${email ? '' : 'text-slate-300'}`}>{email || 'Почта не указана'}</span>
                </span>
                {!isCarrier && (
                  <span className="flex items-center gap-2 text-xs text-slate-600" title="Закреплённая точка профиля: к ней платформа считает пробег (возвраты составов, «до точки N км» в заявках, якорь «АЭМЗ потока»). Меняется правкой профиля">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                    <span className="min-w-0 truncate">{(profile?.pinnedPoint ?? '').trim() || 'точка: АЭМЗ (Абинск) — по умолчанию'}</span>
                  </span>
                )}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {/* правка профиля — только с правом: без права пункт отсутствует.
                Обычная кнопка вместо DropdownMenuItem — меню не закрывается при переходе к форме */}
            {canEditProfile && (
              <button
                type="button"
                role="menuitem"
                onClick={startEdit}
                disabled={!profile}
                className="flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-slate-100 focus:bg-slate-100 disabled:opacity-50"
              >
                <UserPen className="h-4 w-4" aria-hidden />
                Изменить профиль
              </button>
            )}

            {others.length > 0 && (
              <>
                <DropdownMenuLabel className="text-xs font-medium text-slate-500">Сменить аккаунт</DropdownMenuLabel>
                {others.map((a) => (
                  <DropdownMenuItem key={a.userId} onSelect={() => switchTo(a.userId)} className="gap-2.5">
                    <RoleIcon role={a.role} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{a.name}</span>
                      <span className="block truncate text-xs text-slate-500">{a.login}</span>
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={onAddAccount} className="gap-2.5">
              <UserPlus className="h-4 w-4" aria-hidden />
              Добавить аккаунт
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onLogout} className="gap-2.5 text-red-600 focus:text-red-700">
              <LogOut className="h-4 w-4" aria-hidden />
              Выйти
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
/** Боковое меню, открывающееся справа по клику на закладку у правого края:
 *  все разделы платформы по группам + блок ИИ-помощника с последним разбором. */
function SideMenuSheet({ nav, tab, onNavigate }: {
  nav: { key: TabKey; label: string; group: NavGroup; muted?: boolean }[]
  tab: TabKey
  onNavigate: (t: TabKey) => void
}) {
  const [open, setOpen] = useState(false)
  const [latest, setLatest] = useState<{ kind: string; query: string; createdAt: string } | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    const load = async () => {
      try {
        const headers = new Headers()
        const token = getSessionToken()
        if (token) headers.set('Authorization', `Bearer ${token}`)
        const res = await fetch('/api/ai/list?latest=1', { headers })
        if (!res.ok) return
        const json = await res.json().catch(() => null)
        if (alive) setLatest(json?.item ?? null)
      } catch {
        /* последний разбор не критичен */
      }
    }
    void load()
    return () => { alive = false }
  }, [open])
  const hasAi = nav.some((n) => n.key === 'ai')
  const groups: { title: string; items: { key: TabKey; label: string; muted?: boolean }[] }[] = [
    { title: 'АЭМЗ поток', items: nav.filter((n) => n.group === 'intake') },
    { title: 'Привлечённый транспорт', items: nav.filter((n) => n.group === 'attracted') },
    { title: 'Собственный транспорт', items: nav.filter((n) => n.group === 'own') },
    { title: 'Функции платформы', items: nav.filter((n) => n.group === 'funcs' && n.key !== 'ai') },
  ].filter((g) => g.items.length > 0)
  return (
    <>
      {/* закладка у правого края экрана: клик открывает меню */}
      <button
        type="button"
        aria-label="Открыть боковое меню"
        title="Боковое меню"
        onClick={() => setOpen(true)}
        className="fixed right-0 top-1/2 z-40 -translate-y-1/2 rounded-l-xl border border-r-0 border-slate-700 bg-slate-900 px-1 py-4 text-[11px] font-semibold uppercase tracking-widest text-white shadow-lg transition-colors hover:bg-slate-800"
      >
        <span className="inline-block [writing-mode:vertical-rl]">Меню</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-80 overflow-y-auto sm:w-96">
          <SheetHeader className="pb-1 text-left">
            <SheetTitle>Меню</SheetTitle>
            <SheetDescription>Все разделы платформы, ИИ-помощник и журналы</SheetDescription>
          </SheetHeader>

          {/* ИИ-помощник: отдельный блок наверху + последний разбор нейросети */}
          {hasAi && (
            <div className="mt-2 space-y-2">
              <button
                type="button"
                onClick={() => { setOpen(false); onNavigate('ai') }}
                aria-current={tab === 'ai' ? 'page' : undefined}
                className="flex w-full min-h-[44px] items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left text-sm font-semibold text-slate-800 shadow-sm transition-colors hover:bg-slate-50"
              >
                <Bot className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden />
                <span className="flex-1">ИИ-помощник</span>
                {tab === 'ai' && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
              </button>
              {latest && (
                <button
                  type="button"
                  onClick={() => { setOpen(false); onNavigate('ai') }}
                  className="flex w-full flex-col gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition-colors hover:bg-slate-100"
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Последний разбор нейросети</span>
                  <span className="truncate text-xs text-slate-600">{latest.query}</span>
                  <span className="text-[10px] text-slate-400">
                    {new Date(latest.createdAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Разделы по группам */}
          <div className="mt-3 space-y-3 pb-4">
            {groups.map((g) => (
              <div key={g.title}>
                <div className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{g.title}</div>
                <div className="grid grid-cols-1 gap-1">
                  {g.items.map((n) => {
                    const { Icon } = TAB_ICONS[n.key]
                    const active = tab === n.key
                    return (
                      <button
                        key={n.key}
                        type="button"
                        onClick={() => { setOpen(false); onNavigate(n.key) }}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                          active ? 'bg-slate-100 text-slate-900' : n.muted ? 'text-slate-400 hover:bg-slate-50' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="flex-1">{n.label}</span>
                        {active && <span className="h-2 w-2 shrink-0 rounded-full bg-blue-700" aria-hidden />}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

export function Shell({ tab, onNavigate, role, user, onLogout, onAddAccount, liveTick, children }: {
  tab: TabKey
  onNavigate: (t: TabKey) => void
  role: RoleSelection
  /** вошедший пользователь (логист или перевозчик) */
  user: SessionUserDTO
  /** выход из аккаунта этой вкладки */
  onLogout: () => void
  /** «Добавить аккаунт»: на экран входа, сохраняя сессии других аккаунтов (Task 74) */
  onAddAccount: () => void
  /** счётчик live-обновлений шины WS — догружает колокольчик уведомлений (Task 69) */
  liveTick: number
  children: React.ReactNode
}) {
  const isLogist = role.kind === 'logist'
  const isAdmin = role.kind === 'admin'
  const can = useCan()
  // разделы роли; каждый раздел дополнительно закрыт правом section:* —
  // без права пункт меню исчезает целиком
  const nav = navFor(role.kind).filter((n) => sectionAllowed(n.key, can))
  // «АЭМЗ поток» — первая колонка шапки (фиолетовая): заявки до распределения
  const intakeNav = nav.filter((n) => n.group === 'intake')
  const attractedNav = nav.filter((n) => n.group === 'attracted')
  const ownNav = nav.filter((n) => n.group === 'own')
  // «Функции» — нетранспортные разделы (единый справочник парка, ИИ-помощник,
  // избранное, журнал событий, логи): колонка в шапке рядом с транспортными.
  // Справочник парка есть и у перевозчика — колонка «Функции» ему тоже положена
  const funcsNav = nav.filter((n) => n.group === 'funcs')
  const ownTransportNav = ownNav
  const internal = role.kind !== 'carrier'
  // у офиса верхняя строка — фиолетовый ряд «АЭМЗ поток» и ряд
  // привлечённого транспорта, нижняя панель — собственный транспорт и функции;
  // у перевозчика собственного транспорта нет, поэтому нижняя панель — его
  // разделы (привлечённые + справочник из «Функций»; потока у перевозчика нет)
  const mobileBottomNav = internal
    ? [...ownNav, ...funcsNav]
    : [...attractedNav, ...funcsNav]
  // проформа для плашки аккаунта: ФИО, должность, организация (Task 111)
  const [profile, setProfile] = useState<ProfileDTO | null>(null)
  useEffect(() => {
    let alive = true
    api.getProfile().then((d) => { if (alive) setProfile(d.profile) }).catch(() => { /* плашка покажет имя учётки */ })
    return () => { alive = false }
  }, [user.id])
  // сохранение проформы в разделе «Профиль» отражается в плашке сразу (Task 112)
  useEffect(() => {
    const onProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent<ProfileDTO>).detail
      if (detail) setProfile(detail)
    }
    window.addEventListener('aemz:profile-updated', onProfileUpdated)
    return () => window.removeEventListener('aemz:profile-updated', onProfileUpdated)
  }, [])
  // проформа может быть отредактирована админом в «Профилях и доступах» — обновляем по возврату на вкладку
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        api.getProfile().then((d) => setProfile(d.profile)).catch(() => { /* плашка покажет прошлые данные */ })
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  // высота шапки — для sticky-шапок таблиц (реестры): меню разделов больше не
  // переносится на вторую строку (четыре колонки), но офсет остаётся — шапка растёт
  // вместе с содержимым
  const headerRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const update = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <div className={`flex min-h-screen flex-col ${tab === 'ai' ? 'bg-black' : 'bg-slate-50'}`}>
      <header ref={headerRef} className="sticky top-0 z-40 bg-[#0E1B2C] text-white shadow-lg shadow-slate-900/10">
        {/* Мобильная шапка (ТЗ Task 67): один ряд, минимальная высота, только критичные
            элементы — логотип, название, профиль и выход. Меню ушло в нижний Tab Bar. */}
        <div className="flex h-12 items-center gap-2 px-3 md:hidden">
          <LogoMark variant="inverse" className="h-7 w-7" />
          <div className="truncate text-sm font-bold leading-none">АЭМЗ Поток</div>
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            <NotificationBell role={role.kind} onNavigate={onNavigate} liveTick={liveTick} tabs={nav.map((n) => n.key)} />
            {/* меню аккаунта: смена/добавление/выход (Task 74) */}
            <AccountMenu
              user={user}
              profile={profile}
              compact
              canEditProfile={can('profile:edit')}
              onLogout={onLogout}
              onAddAccount={onAddAccount}
            />
          </div>
        </div>

        {/* Мобильный верхний уровень — два ряда: «АЭМЗ поток» (фиолетовый) и
            «Привлечённый транспорт». Собственный транспорт — в нижней панели:
            так группы не конкурируют за место на экране. Перевозчику потока нет. */}
        {internal && intakeNav.length > 0 && (
          <nav aria-label="АЭМЗ поток" className="border-t border-white/10 md:hidden">
            <div className="flex gap-1 overflow-x-auto px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <span className="shrink-0 self-center pr-1 text-[10px] font-semibold uppercase tracking-wide text-violet-300/70">Поток</span>
              {intakeNav.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.key)}
                  aria-current={tab === item.key ? 'page' : undefined}
                  title={item.label}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition-colors ${
                    tab === item.key
                      ? 'bg-violet-500 font-semibold text-white shadow-sm'
                      : item.muted ? 'text-violet-200/45' : 'text-violet-100 hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        )}
        {internal && ownNav.length > 0 && attractedNav.length > 0 && (
          <nav aria-label="Привлечённый транспорт" className="border-t border-white/10 md:hidden">
            <div className="flex gap-1 overflow-x-auto px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <span className="shrink-0 self-center pr-1 text-[10px] font-semibold uppercase tracking-wide text-blue-300/70">Привлечённый</span>
              {attractedNav.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onNavigate(item.key)}
                  aria-current={tab === item.key ? 'page' : undefined}
                  title={item.label}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition-colors ${
                    tab === item.key
                      ? 'bg-white font-semibold text-[#0E1B2C]'
                      : item.muted ? 'text-blue-200/45' : 'text-blue-100 hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        )}

        {/* Десктопная шапка: полный блок с бейджем роли, именем и горизонтальным меню */}
        <div className="hidden w-full flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6 md:flex">
          <div className="flex items-center gap-2.5">
            <LogoMark variant="inverse" className="h-9 w-9" />
            <div>
              <div className="text-sm font-bold leading-tight sm:text-base">АЭМЗ Поток</div>
              <div className="text-[11px] text-slate-300">{isAdmin ? 'Администрация платформы' : isLogist ? 'Отдел логистики' : 'Кабинет перевозчика'}</div>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* Real-time индикатор убран (Task 52): потеря связи показывается оверлеем
                «Восстанавливаем соединение»; пузырь вида платформы убран (Task 70) */}
            {/* колокольчик персональных уведомлений (Task 69) */}
            <NotificationBell role={role.kind} onNavigate={onNavigate} liveTick={liveTick} tabs={nav.map((n) => n.key)} />
            {/* меню аккаунта: смена/добавление/выход (Task 74); роль задаётся учётной записью */}
            <AccountMenu
              user={user}
              profile={profile}
              canEditProfile={can('profile:edit')}
              onLogout={onLogout}
              onAddAccount={onAddAccount}
            />
          </div>
        </div>
        {/* Десктопная навигация — четыре колонки-меню (Task «оптимизация места в шапке»):
            «АЭМЗ поток» (фиолетовая, первая слева), «Привлечённый», «Собственный»
            и «Функции». Колонка открывается наведением (плавно), внутри — все
            разделы группы с иконками; активный раздел виден прямо в триггере.
            Меню администрации — справа, как прежде. */}
        <nav aria-label="Разделы платформы" className="hidden border-t border-white/10 md:block">
          <div className="flex w-full items-center gap-1 px-2 py-1 sm:px-4">
            {intakeNav.length > 0 && (
              <HeaderMenu group="intake" items={intakeNav} tab={tab} onNavigate={onNavigate} />
            )}
            {attractedNav.length > 0 && (
              <HeaderMenu group="attracted" items={attractedNav} tab={tab} onNavigate={onNavigate} />
            )}
            {ownTransportNav.length > 0 && (
              <HeaderMenu group="own" items={ownTransportNav} tab={tab} onNavigate={onNavigate} />
            )}
            {funcsNav.length > 0 && (
              <HeaderMenu group="funcs" items={funcsNav} tab={tab} onNavigate={onNavigate} />
            )}
          </div>
        </nav>
      </header>

      {/* Боковое меню (открывается справа по клику): все разделы + ИИ-помощник */}
      <SideMenuSheet nav={nav} tab={tab} onNavigate={onNavigate} />

      {/* ИИ-помощник — полноэкранный раздел: чат занимает весь экран под шапкой,
          без отступов и светлой «прослойки» по периметру; подвал на этом разделе скрыт */}
      <main className={tab === 'ai' ? 'w-full flex-1' : 'w-full flex-1 px-4 py-6 sm:px-6'}>{children}</main>

      {tab !== 'ai' && (
        <footer className="mt-auto bg-[#0E1B2C] text-blue-100" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center px-4 py-4 text-xs">
            <span className="rounded border border-blue-100/20 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-blue-200">
              V 1.01
            </span>
          </div>
        </footer>
      )}

      {/* Нижний Tab Bar (только мобильные): фиксирован поверх контента — под ним
          оставляем отбеливающий отступ, чтобы подвал не перекрывался панелью.
          В полноэкранном ИИ-чате высота чата уже учитывает панель — отступ не нужен */}
      {tab !== 'ai' && (
        <div
          aria-hidden
          className="h-[calc(3.75rem+env(safe-area-inset-bottom,0px))] bg-[#0E1B2C] md:hidden"
        />
      )}
      <BottomTabBar tab={tab} onNavigate={onNavigate} nav={mobileBottomNav} />
    </div>
  )
}
