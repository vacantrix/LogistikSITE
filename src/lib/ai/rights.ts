// Матрица прав ИИ-помощника — единый источник правды для серверного промпта,
// раздела «Что может нейросеть» в «Облачной LLM» и журналов. Модуль чистый
// (без SDK и БД): импортируется и на клиенте, и на сервере.
//
// ГРАНУЛЯРНОСТЬ: каждое право — отдельный пункт, администратор управляет
// каждым по отдельности (что видно нейросети, что нет). Режимы:
//   write        — «полностью»: данные права передаются модели целиком;
//   read-partial — «частично»: безопасное подмножество (скрытые поля не
//                  передаются модели вовсе);
//   denied       — «запрещено»: данных этого пункта в контексте нет.
// Для пунктов без естественного деления на частичное/полное (сводки,
// история чата, файлы) галочка просто включает/выключает пункт.

export type AiRightMode = 'write' | 'read-partial' | 'denied'

export interface AiRight {
  key: string
  title: string
  mode: AiRightMode
  detail: string
}

export const AI_RIGHT_MODE_LABELS: Record<AiRightMode, string> = {
  'write': 'Разрешено (полностью)',
  'read-partial': 'Разрешено частично',
  'denied': 'Запрещено',
}

export const AI_RIGHTS: AiRight[] = [
  // ——— Память контактов ———
  {
    key: 'contacts-basic',
    title: 'Память контактов — карточки',
    mode: 'write',
    detail: 'Видит карточки памяти контактов: имена, компании, тип связи и рейтинг. Телефоны и почта — отдельное право, сделки — отдельное право.',
  },
  {
    key: 'contacts-channels',
    title: 'Телефоны и почта контактов',
    mode: 'denied',
    detail: 'Видит телефоны и почту из карточек контактов. Выключено (по умолчанию) — каналы связи скрыты: модель знает человека, но не знает, как ему позвонить.',
  },
  {
    key: 'contacts-deals',
    title: 'История сделок контактов',
    mode: 'write',
    detail: 'Видит последние сделки каждого контакта: статус, направление, маршрут и сумму.',
  },
  // ——— Данные платформы ———
  {
    key: 'platform-summary',
    title: 'Сводные показатели платформы',
    mode: 'write',
    detail: 'Видит сводные показатели: счётчики заявок по статусам, разыгранные заявки, объём перевозок, доход по лучшим ставкам и число ставок.',
  },
  {
    key: 'platform-revenue',
    title: 'Доходы перевозчиков',
    mode: 'write',
    detail: 'Видит доходы перевозчиков по разыгранным заявкам: победы, ставки, объём и сумма дохода.',
  },
  {
    key: 'platform-carriers',
    title: 'Справочник перевозчиков',
    mode: 'write',
    detail: 'Видит справочник перевозчиков. Полностью — название, ИНН, договор и парк; частично — только названия, роли и размер парка.',
  },
  {
    key: 'platform-requests',
    title: 'Заявки площадки',
    mode: 'write',
    detail: 'Видит заявки: номер, маршрут, груз, тоннаж, тип кузова, ставки и дату погрузки, статус, победителя.',
  },
  {
    key: 'platform-bids',
    title: 'Ставки по заявкам',
    mode: 'read-partial',
    detail: 'Видит ставки под заявками. Частично — только количество ставок; полностью — каждую ставку с перевозчиком и суммой.',
  },
  {
    key: 'platform-details',
    title: 'Служебные детали заявок',
    mode: 'denied',
    detail: 'Видит комментарии к заявкам и их создателей. Выключено (по умолчанию) — модель видит только деловые поля заявки.',
  },
  // ——— Контекст диалога ———
  {
    key: 'own-history',
    title: 'История текущего чата',
    mode: 'write',
    detail: 'Сервер передаёт последние сообщения диалога, чтобы модель продолжала разговор с места. Выключено — каждый вопрос разбирается с чистого листа.',
  },
  {
    key: 'files-read',
    title: 'Прикреплённые файлы',
    mode: 'write',
    detail: 'Читает файлы, прикреплённые человеком в чате: текст файла приходит прямо в сообщении. Выключено — файлы не передаются модели.',
  },
  {
    key: 'own-list',
    title: 'Свой список разборов',
    mode: 'write',
    detail: 'После каждого вопроса сохраняет разбор в собственный список вместе с виджетами (карточки подбора, карточки фактов, отчёты, ссылки). Человек смотрит список в любой момент.',
  },
  {
    key: 'own-log',
    title: 'Свой журнал действий',
    mode: 'write',
    detail: 'Каждое действие (вопрос, поиск, запись перевозчика, ошибка) попадает в журнал нейросети — видно, чем она занималась.',
  },
  // ——— Действия ———
  {
    key: 'carriers-write',
    title: 'Запись перевозчиков в память',
    mode: 'write',
    detail: 'По просьбе человека извлекает карточки перевозчиков из любого формата (связный текст, список, таблица, JSON) и сохраняет их в «Память контактов» с пометкой «записано ИИ». Правка и удаление записей — только человеком.',
  },
  {
    key: 'contacts-write',
    title: 'Правка и удаление контактов',
    mode: 'denied',
    detail: 'Не изменяет и не удаляет чужие записи — может только добавить новую карточку с пометкой «записано ИИ», а правит и удаляет человек.',
  },
  // ——— Зашито в платформу (безопасность) ———
  {
    key: 'platform-write',
    title: 'Заявки, рейсы, ЭДО, Диадок',
    mode: 'denied',
    detail: 'Никаких изменений платформы и внешних отправок: у нейросети нет доступа к операциям, влияющим на бизнес, сайту и сборке.',
  },
  {
    key: 'personal',
    title: 'Персональные данные',
    mode: 'denied',
    detail: 'Паспорта, документы людей, пароли и доступы не передаются модели вовсе; если человек прислал их в чат — модель обязана отказаться обрабатывать и предупредить.',
  },
]

/** Ключи старой (до гранулярной) матрицы → новые права. Нужно для чтения
 *  переопределений администратора из БД: строки со старыми ключами
 *  разворачиваются в новые, прямые переопределения новых ключей сильнее. */
export const AI_LEGACY_RIGHT_EXPANSION: Record<string, Partial<Record<AiRightMode, Record<string, AiRightMode>>>> = {
  'contacts-read': {
    denied: { 'contacts-basic': 'denied', 'contacts-channels': 'denied', 'contacts-deals': 'denied' },
    'read-partial': { 'contacts-basic': 'write', 'contacts-channels': 'denied', 'contacts-deals': 'write' },
    write: { 'contacts-basic': 'write', 'contacts-channels': 'write', 'contacts-deals': 'write' },
  },
  'platform-read': {
    denied: {
      'platform-summary': 'denied', 'platform-revenue': 'denied', 'platform-carriers': 'denied',
      'platform-requests': 'denied', 'platform-bids': 'denied', 'platform-details': 'denied',
    },
    'read-partial': {
      'platform-summary': 'write', 'platform-revenue': 'write', 'platform-carriers': 'write',
      'platform-requests': 'write', 'platform-bids': 'read-partial', 'platform-details': 'denied',
    },
    write: {
      'platform-summary': 'write', 'platform-revenue': 'write', 'platform-carriers': 'write',
      'platform-requests': 'write', 'platform-bids': 'write', 'platform-details': 'write',
    },
  },
}

/** Человекочитаемые ярлыки действий журнала — для раздела «Логи» */
export const AI_ACTION_LABELS: Record<string, string> = {
  chat_start: 'Вопрос в чате',
  chat_done: 'Ответ в чате',
  chat_error: 'Ошибка чата',
  chat_stream_fallback: 'Поток не пошёл — отвечено обычным вызовом',
  chat_history_clear: 'Чат очищен (новый чат)',
  rights_update: 'Права ИИ изменены администратором',
  prompt_update: 'Системный промпт ИИ изменён администратором',
  engine_key_update: 'Ключ API нейросети подтверждён администратором',
  engine_key_remove: 'Ключ API нейросети удалён администратором',
  search_start: 'Поиск начат',
  search_done: 'Разбор готов',
  search_error: 'Ошибка поиска',
  list_write: 'Запись в свой список',
  list_clear: 'Список очищен',
  contact_write: 'Запись перевозщика в память',
  contact_write_error: 'Ошибка записи карточки',
  diagnose_start: 'Диагностика начата',
  diagnose_done: 'Диагностика модели готова',
  diagnose_error: 'Ошибка диагностики',
  report_download: 'Выгрузка Word-отчёта из чата',
  report_download_error: 'Ошибка выгрузки отчёта',
  engine_fallback: 'Резервный движок (старое)',
  engine_error: 'Сбой движка GigaChat',
}

/** Ярлыки типа записи в списке ИИ */
export const AI_KIND_LABELS: Record<string, string> = {
  load: 'Грузы',
  truck: 'Машины',
  both: 'Грузы и машины',
  chat: 'Консультация',
}

/** Ярлыки формата записи перевозчика (у записей ИИ) */
export const AI_FORMAT_LABELS: Record<string, string> = {
  card: 'карточка',
  list: 'список',
  table: 'таблица',
  text: 'текст',
}

/** Движки: как подписывать в интерфейсе */
export const AI_ENGINE_LABELS: Record<string, string> = {
  gigachat: 'GigaChat (Сбер)',
  // старые записи журнала/списка до отключения GLM — подписываем честно
  ultra: 'GLM Ultra (отключена)',
  reserve: 'Резервный профиль (отключён)',
}
