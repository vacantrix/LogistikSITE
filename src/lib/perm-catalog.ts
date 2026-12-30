/**
 * Каталог прав платформы — чистый модуль без серверных зависимостей:
 * импортируется и на клиенте (раздел «Профили и доступы», подсказки), и на сервере,
 * и в сид-скриптах. Проверка прав — в src/lib/permissions.ts.
 *
 * Модель доступа «роль → должность → исключение»:
 *  1. Роль учётной записи (администрация / логист / перевозчик; тип в коде — Contour). Определяет,
 *     какие права для пользователя вообще существуют: право вне роли не выдаётся
 *     и всегда ложно (админу нельзя дать «Создание черновиков», перевозчику — «Отчёты»).
 *  2. Должность — именованный набор прав внутри роли (AccessTemplate).
 *     У каждого пользователя ровно одна; без неё действует должность роли по умолчанию.
 *  3. Исключение — личное разрешение или запрет одного права сверх должности
 *     (PermException): с причиной и, по возможности, сроком.
 */

/** Ключи прав */
export type PermKey =
  // — Заявки и торги (логист) —
  | 'draft:create'
  | 'draft:edit'
  | 'draft:delete'
  | 'request:publish'
  | 'request:extend'
  | 'request:raise'
  | 'request:offer'
  | 'request:delete'
  | 'request:quarantine'
  | 'intake:edit'
  // — Торги (перевозчик) —
  | 'bid:submit'
  // — Документы, экипажи, рейсы —
  | 'verify:decide'
  | 'docs:upload'
  | 'docs:request'
  | 'crew:assign'
  | 'trip:close'
  // — ЭДО —
  | 'edo:sync'
  | 'edo:send'
  | 'edo:sign'
  // — Справочники —
  | 'directory:addManual'
  | 'directory:edit'
  | 'directory:delete'
  | 'notify:agent'
  // — Собственный транспорт (диспетчерская) —
  | 'own:process'
  | 'own:assign'
  | 'own:orderEdit'
  | 'own:plan'
  | 'own:atisu'
  | 'own:directory'
  // — Разделы и профиль —
  | 'reports:view'
  | 'profile:edit'
  // — Видимость разделов (двухуровневая навигация) —
  | 'section:board'
  | 'section:drafts'
  | 'section:my'
  | 'section:apply'
  | 'section:crew'
  | 'section:verify'
  | 'section:requests'
  | 'section:registry'
  | 'section:edo'
  | 'section:directory'
  | 'section:reports'
  | 'section:journal'
  | 'section:archive'
  | 'section:support'
  | 'section:contacts'
  | 'section:ai'
  | 'section:adminUsers'
  | 'section:adminDb'
  | 'section:neural'
  | 'section:llm'
  | 'section:ownRequests'
  | 'section:ownAtisu'
  | 'section:ownSchedule'
  | 'section:ownOccupancy'
  | 'section:ownPlanning'
  | 'section:ownMonitor'
  | 'section:ownRegistry'
  | 'section:ownDirectory'
  | 'section:driverApp'
  | 'section:atiToken'
  | 'section:intake'
  // — Управление платформой (администрация) —
  | 'admin:users'
  | 'admin:db'
  | 'archive:manage'

/** Роль учётной записи (тип в коде — Contour) */
export type Contour = 'admin' | 'logist' | 'carrier'
/** @deprecated — то же, что Contour (старое имя) */
export type PermRole = Contour

/** Насколько опасно право: «важное» и «критичное» помечаются в редакторах */
export type PermRisk = 'normal' | 'important' | 'critical'

export interface PermItem {
  key: PermKey
  /** название права */
  label: string
  /** где право появляется в интерфейсе */
  hint: string
  group: string
  risk: PermRisk
  /** в каких ролях право существует */
  contours: Contour[]
  /** название для конкретной роли, если отличается («Подпись КЭП от АЭМЗ» / «от компании») */
  labelBy?: Partial<Record<Contour, string>>
}

export const CONTOURS: Contour[] = ['logist', 'carrier', 'admin']

export const CONTOUR_LABELS: Record<Contour, string> = {
  logist: 'Логист АЭМЗ',
  carrier: 'Перевозчик',
  admin: 'Администрация',
}
/** @deprecated — то же, что CONTOUR_LABELS */
export const ROLE_LABELS = CONTOUR_LABELS

export const RISK_LABELS: Record<Exclude<PermRisk, 'normal'>, string> = {
  important: 'важное',
  critical: 'критичное',
}

// операционные права офиса есть и у администрации (максимум прав платформы, Task 113)
const L: Contour[] = ['logist', 'admin']
const C: Contour[] = ['carrier']
const A: Contour[] = ['admin']

export const PERMS: PermItem[] = [
  { key: 'draft:create', group: 'Заявки и торги', contours: L, risk: 'normal', label: 'Создание черновиков', hint: 'Кнопка «Новая заявка» в «Черновиках заявок»' },
  { key: 'draft:edit', group: 'Заявки и торги', contours: L, risk: 'normal', label: 'Правка черновиков', hint: 'Редактирование черновиков и заявок до начала работы' },
  { key: 'draft:delete', group: 'Заявки и торги', contours: L, risk: 'normal', label: 'Удаление черновиков', hint: 'Корзина в «Черновиках заявок»' },
  { key: 'request:publish', group: 'Заявки и торги', contours: L, risk: 'important', label: 'Публикация на площадку', hint: '«Опубликовать» — выставить черновик на торги' },
  { key: 'request:extend', group: 'Заявки и торги', contours: L, risk: 'normal', label: 'Продление приёма ставок', hint: '«Продлить» на площадке' },
  { key: 'request:raise', group: 'Заявки и торги', contours: L, risk: 'important', label: 'Повышение стартовой ставки', hint: '«Повысить ставку» на площадке' },
  { key: 'request:offer', group: 'Заявки и торги', contours: L, risk: 'critical', label: 'Прямое предложение без торгов', hint: '«Предложить напрямую» — заявка уходит перевозчику без торгов' },
  { key: 'request:delete', group: 'Заявки и торги', contours: L, risk: 'critical', label: 'Удаление заявок', hint: 'Снятие заявок с площадки и из реестра' },
  { key: 'request:quarantine', group: 'Заявки и торги', contours: L, risk: 'important', label: 'Карантин заявки', hint: 'Поместить заявку в карантин с причиной и вернуть в работу после исправления' },
  { key: 'intake:edit', group: 'Заявки и торги', contours: L, risk: 'important', label: 'Правка заявок потока', hint: 'Кнопка «Изменить» в «АЭМЗ потоке»: правка полей входящей заявки, пока она ждёт распределения; после распределения правка недоступна' },
  { key: 'bid:submit', group: 'Торги и экипажи', contours: C, risk: 'important', label: 'Ставки', hint: '«Сделать ставку», отзыв ставки' },
  { key: 'crew:assign', group: 'Торги и экипажи', contours: C, risk: 'normal', label: 'Назначение экипажа', hint: 'Водитель, тягач и прицеп по выигранной заявке' },
  { key: 'verify:decide', group: 'Документы и рейсы', contours: L, risk: 'important', label: 'Решения сверки', hint: '«Передать дальше», «Вернуть», «Отказ» по документам' },
  { key: 'docs:upload', group: 'Документы и рейсы', contours: L, risk: 'normal', label: 'Документы перевозчику', hint: 'Загрузка документов для перевозчика в карточке заявки' },
  { key: 'docs:request', group: 'Документы и подписи', contours: C, risk: 'normal', label: 'Доверенность и заявка логисту', hint: 'Загрузка документов по заявке в «Моих заявках»' },
  { key: 'trip:close', group: 'Документы и рейсы', contours: L, risk: 'critical', label: 'Закрытие рейсов', hint: '«Закрыть рейс» в реестре рейсов' },
  { key: 'edo:sync', group: 'Документы рейса', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Обновление статусов документов', hint: '«Обновить статусы» в разделе документов' },
  { key: 'edo:send', group: 'Документы рейса', contours: L, risk: 'important', label: 'Отправка накладной', hint: '«Отправить накладную» в разделе документов' },
  { key: 'edo:sign', group: 'Документы рейса', contours: ['logist', 'carrier', 'admin'], risk: 'critical', label: 'Подпись документов КЭП', hint: '«Подписать» в разделе документов', labelBy: { logist: 'Подпись КЭП от АЭМЗ', admin: 'Подпись КЭП от АЭМЗ', carrier: 'Подпись КЭП от компании' } },
  { key: 'directory:addManual', group: 'Справочники', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Добавление вручную', hint: '«Добавить вручную» в справочниках', labelBy: { carrier: 'Добавление водителей и техники вручную' } },
  { key: 'directory:edit', group: 'Справочники', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Правка справочников', hint: 'Редактирование карточек в справочниках', labelBy: { carrier: 'Правка карточек своей компании' } },
  { key: 'directory:delete', group: 'Справочники', contours: ['logist', 'carrier', 'admin'], risk: 'important', label: 'Удаление записей справочников', hint: 'Удаление записи справочника: снимок попадает в «Архив», просмотр — по выданному доступу' },
  { key: 'notify:agent', group: 'Справочники', contours: L, risk: 'normal', label: 'Уведомить агента', hint: 'Рассылка перевозчикам об истекающих документах' },

  // ——— собственный транспорт (диспетчерская) ———
  { key: 'own:process', group: 'Собственный транспорт', contours: L, risk: 'important', label: 'Обработка заказов', hint: 'Перевод заказа в план и коррекции в «Заказах» собственного транспорта' },
  { key: 'own:assign', group: 'Собственный транспорт', contours: L, risk: 'critical', label: 'Назначение собственного состава', hint: 'Подбор и назначение тягача, прицепа и водителя на заказ, привязка состава' },
  { key: 'own:orderEdit', group: 'Собственный транспорт', contours: L, risk: 'important', label: 'Редактирование заказов', hint: 'Правка полей заказа и переназначение рейса/состава: смена водителя, тягача или прицепа — для случаев переназначения рейсов в работе' },
  { key: 'own:plan', group: 'Собственный транспорт', contours: L, risk: 'normal', label: 'Планирование собственного парка', hint: 'Ручной план, закрытие и снятие событий в «Планировании»' },
  { key: 'own:atisu', group: 'Собственный транспорт', contours: L, risk: 'important', label: 'Сделки ATI.SU', hint: 'Согласование и назначение грузов ATI.SU на собственный состав' },
  { key: 'own:directory', group: 'Собственный транспорт', contours: L, risk: 'important', label: 'Справочники парка', hint: 'Добавление и правка водителей, тягачей и прицепов собственного парка' },

  // ——— видимость разделов: двухуровневая навигация ———
  { key: 'section:board', group: 'Разделы: привлечённый транспорт', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Площадка заявок', hint: 'Вкладка «Площадка заявок»: торги и предложения перевозчиков' },
  { key: 'section:drafts', group: 'Разделы: привлечённый транспорт', contours: L, risk: 'normal', label: 'Черновики заявок', hint: 'Вкладка «Черновики заявок»' },
  { key: 'section:intake', group: 'Разделы: АЭМЗ поток', contours: L, risk: 'normal', label: 'АЭМЗ поток', hint: 'Вкладка «АЭМЗ поток» (фиолетовая колонка шапки): входящие заявки (в будущем — из 1С по кнопке «Передать заявку на АЭМЗ поток») ждут распределения логистом между привлечённым и собственным транспортом; платформа подсказывает, кто скоро вернётся на АЭМЗ' },
  { key: 'section:verify', group: 'Разделы: привлечённый транспорт', contours: L, risk: 'normal', label: 'Проверка документов', hint: 'Вкладка «Проверка документов»' },
  { key: 'section:requests', group: 'Разделы: привлечённый транспорт', contours: L, risk: 'normal', label: 'Реестр заявок', hint: 'Вкладка «Реестр заявок»' },
  { key: 'section:registry', group: 'Разделы: привлечённый транспорт', contours: L, risk: 'normal', label: 'Реестр рейсов', hint: 'Вкладка «Реестр рейсов»' },
  { key: 'section:reports', group: 'Разделы: функции', contours: L, risk: 'normal', label: 'Отчёты', hint: 'Вкладка «Отчёты»: сводные отчёты по заявкам и рейсам с выгрузкой' },
  { key: 'section:journal', group: 'Разделы: функции', contours: L, risk: 'normal', label: 'Журнал платформы', hint: 'Вкладка «Журнал платформы»: два вида — «События» (кто что делал: действия, заявки, рейсы, документы) и «Тех-консоль» (каждый вызов точно: метод, путь, код ответа, длительность)' },
  { key: 'section:archive', group: 'Разделы: функции', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Архив', hint: 'Вкладка «Архив»: снимки всего удалённого с платформы — заявки, записи справочников, документы и фото; содержимое — только по выданному доступу' },
  { key: 'section:my', group: 'Разделы: кабинет перевозчика', contours: C, risk: 'normal', label: 'Мои заявки', hint: 'Вкладка «Мои заявки» в кабинете перевозчика' },
  { key: 'section:apply', group: 'Разделы: кабинет перевозчика', contours: C, risk: 'normal', label: 'Подать документы', hint: 'Вкладка «Подать документы»' },
  { key: 'section:crew', group: 'Разделы: кабинет перевозчика', contours: C, risk: 'normal', label: 'Назначение экипажей', hint: 'Вкладка «Назначение экипажей»' },
  { key: 'section:edo', group: 'Разделы: общие', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'ЭДО', hint: 'Вкладка «Подписать ЭДО»' },
  { key: 'section:directory', group: 'Разделы: общие', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Справочники', hint: 'Единый справочник платформы: привлечённый транспорт, а с правом «Справочники парка» — и собственный парк АЭМЗ' },
  { key: 'section:support', group: 'Разделы: общие', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Обращения', hint: 'Вкладка «Обращения»' },
  { key: 'section:contacts', group: 'Разделы: общие', contours: L, risk: 'normal', label: 'Память контактов', hint: 'Контур «Память контактов» в «Справочниках» (бывшая вкладка контура собственного транспорта): рабочая тетрадь — с кем работали и какие сделки заключались' },
  { key: 'section:ownRequests', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Доставка готовой продукции', hint: 'Раздел «Доставка готовой продукции» (бывш. «Собственный транспорт»): карта и широкие карточки заказов АЭМЗ в 2 колонки (в основном от завода до клиента), подвкладка «Мониторинг» — машины сейчас' },
  { key: 'section:ownAtisu', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'ATI.SU', hint: 'Вкладка «ATI.SU»: реестр заказов биржи — заказы, по которым грузовладелец принял встречное предложение, приходят вебхуком и API, дальше логист назначает водителя' },
  { key: 'section:ownSchedule', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Обратные рейсы (планирование парка)', hint: 'Раздел «Обратные рейсы»: карта с фиолетовыми точками грузов биржи вокруг выгрузок и карточная версия 2×2 — лента «Водителям нужна обратка», кнопка «Найти обратку», «Обраткой к рейсу» — груз площадки сразу в план водителя, срез-лист парка по датам (типы машин, госномера, менеджер-контрагент)' },
  { key: 'section:ai', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'ИИ-помощник', hint: 'Вкладка «ИИ-помощник»: нейросеть-консультант по грузам и машинам ATI.SU; права жёстко ограничены (запись — только свой список и журнал)' },
  { key: 'section:ownOccupancy', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Исполнение рейсов — доп. доступ', hint: 'Дополнительный доступ к разделу «Исполнение рейсов» и данным биржи (ранее — вид «Сейчас» планирования; сохранён для должностей с прежним набором прав)' },
  { key: 'section:ownPlanning', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Исполнение рейсов', hint: 'Раздел «Исполнение рейсов» (объединён с реестром): лента рейсов по датам с единой системой статусов + вид «Реестр» — таблица рейсов и заказов; клик по рейсу открывает карточку. Также открывает очередь «Планирования» — заявки без состава' },
  { key: 'section:ownMonitor', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Мониторинг', hint: 'Подвкладка «Мониторинг» раздела «Доставка готовой продукции»: статусы, геолокация и устройства' },
  { key: 'section:ownRegistry', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Реестр рейсов и заказов — доп. доступ', hint: 'Дополнительный доступ к виду «Реестр» объединённого раздела «Исполнение рейсов» (бывший отдельный раздел «Реестр рейсов и заказов»; сохранён для должностей с прежним набором прав)' },
  { key: 'section:ownDirectory', group: 'Разделы: собственный транспорт', contours: L, risk: 'normal', label: 'Справочники парка', hint: 'Раздел «Собственный парк» в единых «Справочниках»: водители, тягачи и прицепы АЭМЗ' },
  { key: 'section:driverApp', group: 'Разделы: функции', contours: A, risk: 'normal', label: 'Приложение водителя', hint: 'Вкладка «Приложение водителя»: веб-версия, APK, состояние сервиса и GPS' },
  { key: 'section:atiToken', group: 'Разделы: функции', contours: A, risk: 'important', label: 'Токен ATI.SU', hint: 'Вкладка «Токен ATI.SU» в «Функциях»: ключ доступа к API биржи (ENV имеет приоритет) и канал автоприёма заказов — интервал съёма и вебхук' },
  { key: 'section:adminUsers', group: 'Разделы: функции', contours: A, risk: 'critical', label: 'Профили и доступы', hint: 'Раздел «Профили и доступы» в «Функциях»: учётные записи, круговая схема прав, должности и исключения' },
  { key: 'section:adminDb', group: 'Разделы: функции', contours: A, risk: 'critical', label: 'База данных', hint: 'Раздел «База данных» в «Функциях»: просмотр записей' },
  { key: 'section:neural', group: 'Разделы: функции', contours: A, risk: 'normal', label: 'PaddleOCR', hint: 'Раздел «PaddleOCR» в «Функциях»: единый конструктор распознавания — движок, пороги приёмки, шаблоны полей и пропуск документов' },
  { key: 'section:llm', group: 'Разделы: функции', contours: A, risk: 'important', label: 'Облачная LLM', hint: 'Раздел «Облачная LLM» в «Функциях»: настройки нейросети ИИ-помощника — ключ API GigaChat (поле + «Подтвердить»), системный промпт (персона и стиль), права «что может нейросеть» галочкой на каждом пункте отдельно — и состояние облачного движка' },

  { key: 'admin:users', group: 'Управление', contours: A, risk: 'critical', label: 'Профили и доступы', hint: 'Учётные записи, должности и исключения' },
  { key: 'archive:manage', group: 'Управление', contours: A, risk: 'important', label: 'Управление архивом', hint: 'Раздел «Архив»: все записи и содержимое, выдача и отзыв доступа к конкретным записям' },
  { key: 'admin:db', group: 'Управление', contours: A, risk: 'critical', label: 'Просмотр базы данных', hint: 'Раздел «База данных»: чтение записей (без изменения)' },
  { key: 'reports:view', group: 'Разделы и профиль', contours: ['logist', 'admin'], risk: 'normal', label: 'Отчёты', hint: 'Раздел «Отчёты» и выгрузка' },
  { key: 'profile:edit', group: 'Разделы и профиль', contours: ['logist', 'carrier', 'admin'], risk: 'normal', label: 'Правка своего профиля', hint: '«Изменить» в меню аккаунта: ФИО, должность, телефон, почта' },
]

export const PERM_KEYS: PermKey[] = PERMS.map((p) => p.key)

const BY_KEY = new Map(PERMS.map((p) => [p.key, p]))

export const isPermKey = (key: unknown): key is PermKey => typeof key === 'string' && BY_KEY.has(key as PermKey)

export const isContour = (v: unknown): v is Contour => v === 'admin' || v === 'logist' || v === 'carrier'

/** Существует ли право в роли */
export const inContour = (contour: Contour, key: PermKey): boolean => BY_KEY.get(key)?.contours.includes(contour) ?? false

/** Права роли в порядке каталога */
export const permsFor = (contour: Contour): PermItem[] => PERMS.filter((p) => p.contours.includes(contour))

/** Группы прав роли в порядке каталога */
export function permGroupsFor(contour: Contour): { title: string; items: PermItem[] }[] {
  const groups: { title: string; items: PermItem[] }[] = []
  for (const p of permsFor(contour)) {
    const g = groups.find((x) => x.title === p.group)
    if (g) g.items.push(p)
    else groups.push({ title: p.group, items: [p] })
  }
  return groups
}

/** Название права (с учётом роли, если оно там называется иначе) */
export function permLabel(key: PermKey, contour?: Contour): string {
  const p = BY_KEY.get(key)
  if (!p) return key
  return (contour && p.labelBy?.[contour]) || p.label
}

export const permRisk = (key: PermKey): PermRisk => BY_KEY.get(key)?.risk ?? 'normal'
export const permHint = (key: PermKey): string => BY_KEY.get(key)?.hint ?? ''

// ——— стартовые должности ———

export interface TemplateSeed {
  contour: Contour
  name: string
  description: string
  perms: PermKey[]
  /** должность для новых учёток роли */
  isDefault?: boolean
}

const allOf = (contour: Contour, except: PermKey[] = []): PermKey[] =>
  permsFor(contour).map((p) => p.key).filter((k) => !except.includes(k))

/**
 * Стартовые должности. Наборы повторяют прежнее поведение платформы: «Ведущий логист» —
 * прежний логист по умолчанию, «Логист» — урезанный набор линейного сотрудника (logist2),
 * «Руководитель компании» — прежние права перевозчика, «Администратор» — прежняя администрация.
 * Правка своего профиля по умолчанию только у администрации (Task 112).
 *
 * Видимость вкладок — отдельные права `section:*`: администратор включает и выключает
 * целые разделы двухуровневой навигации, не меняя операционные права. Так логист видит
 * только тот объём привлечённого и собственного транспорта, который ему выдан должностью.
 */
export const LOGIST_VIEW_SECTIONS: PermKey[] = [
  'section:board', 'section:drafts', 'section:intake', 'section:verify', 'section:requests', 'section:registry',
  'section:reports', 'section:journal', 'section:archive', 'section:edo', 'section:directory', 'section:support', 'section:contacts',
]
export const OWN_VIEW_SECTIONS: PermKey[] = [
  'section:ownRequests', 'section:ownAtisu', 'section:ownSchedule', 'section:ownOccupancy',
  'section:ownPlanning', 'section:ownMonitor', 'section:ownRegistry', 'section:ownDirectory', 'section:ai',
]
export const ADMIN_VIEW_SECTIONS: PermKey[] = [
  'section:adminUsers', 'section:adminDb', 'section:neural', 'section:llm',
  'section:driverApp', 'section:atiToken',
]
export const CARRIER_VIEW_SECTIONS: PermKey[] = [
  'section:board', 'section:my', 'section:apply', 'section:crew',
  'section:edo', 'section:directory', 'section:support', 'section:archive',
]

export const TEMPLATE_SEEDS: TemplateSeed[] = [
  { contour: 'logist', name: 'Ведущий логист', description: 'Весь операционный фронт: торги, сверка, рейсы, документы, отчёты и собственный парк.', perms: allOf('logist', ['profile:edit']) },
  { contour: 'logist', name: 'Логист', description: 'Черновики заявок, документы перевозчику, справочники и планирование собственного парка. Назначение состава и ATI.SU — у ведущего логиста.', isDefault: true,
    perms: [
      'draft:create', 'draft:edit', 'draft:delete', 'docs:upload', 'intake:edit',
      'directory:addManual', 'directory:edit',
      ...LOGIST_VIEW_SECTIONS.filter((k) => k !== 'section:reports' && k !== 'section:journal'),
      'section:ownRequests', 'section:ownSchedule', 'section:ownPlanning', 'section:ownOccupancy', 'section:ownRegistry', 'section:ownDirectory',
      'own:process', 'own:plan', 'own:directory',
    ] },
  { contour: 'logist', name: 'Наблюдатель', description: 'Видит все разделы привлечённого и собственного транспорта, ничего не меняет. Для стажёров и руководства.', perms: [...LOGIST_VIEW_SECTIONS, ...OWN_VIEW_SECTIONS] },
  { contour: 'carrier', name: 'Руководитель компании', description: 'Торги, экипажи, документы и подпись от компании.', isDefault: true,
    perms: ['bid:submit', 'crew:assign', 'docs:request', 'edo:sign', 'directory:edit', ...CARRIER_VIEW_SECTIONS] },
  { contour: 'carrier', name: 'Диспетчер', description: 'Ставки, экипажи и документы. Без права подписи.', perms: ['bid:submit', 'crew:assign', 'docs:request', 'directory:edit', ...CARRIER_VIEW_SECTIONS] },
  { contour: 'carrier', name: 'Подписант', description: 'Подпись накладных и актов КЭП, на которого она оформлена, и документы по заявкам.', perms: ['edo:sign', 'docs:request', 'section:my', 'section:apply', 'section:edo', 'section:directory', 'section:support', 'section:archive'] },
  { contour: 'admin', name: 'Администратор', description: 'Максимум прав: весь операционный фронт логиста и собственного парка, учётные записи и доступы, база данных.', isDefault: true,
    perms: allOf('admin') },
  { contour: 'admin', name: 'Администратор доступа', description: 'Учётные записи, доступы, база данных и архив — без операций с заявками.',
    perms: ['admin:users', 'admin:db', 'archive:manage', 'reports:view', 'profile:edit', 'section:adminUsers', 'section:adminDb', 'section:archive', 'section:reports', 'section:support'] },
  { contour: 'admin', name: 'Аудитор', description: 'Видит разделы, журналы, архив (метаданные — по доступам) и отчёты, ничего не меняет.', perms: ['reports:view', ...LOGIST_VIEW_SECTIONS, ...OWN_VIEW_SECTIONS] },
]
