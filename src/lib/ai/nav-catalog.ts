// Каталог разделов платформы для ссылок нейросети (блок ai-links и инлайн-ссылки #nav:).
// Модуль чистый (без React и серверных импортов) — импортируется и на клиенте
// (валидация ссылок в UI), и на сервере (проверка блока, сборка промпта).
//
// Синхронизирован с NAV_ALL в src/components/platform/shell.tsx: ключи и
// названия разделов должны совпадать. hint — чем человек там занимается,
// идёт в системный промпт: модель понимает, КУДА она отправляет человека,
// и не ссылается на разделы, которых нет.
export interface AiNavLinkMeta {
  tab: string
  label: string
  hint: string
}

/** Каким значениям верить при разборе фильтра (белые списки как в market-stubs) */
export interface AiNavFilterSpec {
  /** text — короткая строка; number — число; list — значения через запятую */
  kind: 'text' | 'number' | 'list'
  /** максимум: длина строки, величина числа или число элементов списка */
  max: number
  /** для kind=list — допустимые значения (пустое = любые короткие строки) */
  values?: readonly string[]
}

/**
 * Фильтры, которые нейросеть может применить к разделу (ai-links → filters).
 * Нейросеть «выполняет работу по платформе»: переходит в раздел и сама
 * выставляет фильтры/поиск. Ключи и значения — белые списки: всё лишнее
 * сервер отбрасывает, интерфейс клампит ещё раз.
 *
 * board/requests/own-requests/own-backhaul/own-plan — поисковый запрос q
 * (строка поиска раздела). own-requests дополнительно понимает view — подвкладки
 * раздела: list (реестр), monitor (мониторинг парка); own-planning — вид
 * объединённого раздела исполнения: feed (лента), registry (таблица).
 */
export const AI_NAV_FILTERS: Partial<Record<string, Record<string, AiNavFilterSpec>>> = {
  board: { q: { kind: 'text', max: 80 } },
  requests: { q: { kind: 'text', max: 80 } },
  'own-requests': {
    q: { kind: 'text', max: 80 },
    view: { kind: 'list', max: 1, values: ['list', 'monitor'] },
  },
  'own-backhaul': { q: { kind: 'text', max: 80 } },
  'own-plan': { q: { kind: 'text', max: 80 } },
  'own-planning': {
    q: { kind: 'text', max: 80 },
    view: { kind: 'list', max: 1, values: ['feed', 'registry'] },
  },
}

/** Проверенные фильтры для перехода: только белые ключи/значения, всё клампится */
export function sanitizeNavFilters(tab: string, raw: unknown): Record<string, string> | undefined {
  const specs = AI_NAV_FILTERS[tab]
  if (!specs || !raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const [key, spec] of Object.entries(specs)) {
    const v = o[key]
    if (v === undefined || v === null) continue
    if (spec.kind === 'number') {
      const n = typeof v === 'number' ? v : Number(v)
      if (Number.isFinite(n)) out[key] = String(Math.max(0, Math.min(spec.max, n)))
      continue
    }
    if (spec.kind === 'list') {
      const list = (typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : [])
        .map((s) => String(s).trim())
        .filter((s) => (spec.values ? spec.values.includes(s) : s.length > 0 && s.length <= spec.max))
        .slice(0, spec.max)
      if (list.length > 0) out[key] = list.join(',')
      continue
    }
    const s = String(v).trim().slice(0, spec.max)
    if (s) out[key] = s
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Список фильтров раздела для системного промпта: «tab: key1, key2…» */
export function aiNavFiltersPromptLines(): string {
  return Object.entries(AI_NAV_FILTERS)
    .map(([tab, specs]) => `${tab}: ${Object.keys(specs ?? {}).join(', ')}`)
    .join('\n')
}

export const AI_NAV_CATALOG: AiNavLinkMeta[] = [
  { tab: 'board', label: 'Площадка заявок', hint: 'тендеры и ставки привлечённого транспорта' },
  { tab: 'drafts', label: 'Черновики заявок', hint: 'незавершённые заявки' },
  { tab: 'verify', label: 'Проверка документов', hint: 'документы перевозчиков и автопроверка' },
  { tab: 'requests', label: 'Реестр заявок', hint: 'все заявки офиса АЭМЗ' },
  { tab: 'registry', label: 'Реестр рейсов', hint: 'выполненные и текущие рейсы' },
  { tab: 'edo', label: 'Подписать ЭДО', hint: 'подписание документов через Диадок' },
  { tab: 'directory', label: 'Справочники', hint: 'единый справочник платформы: водители, тягачи и прицепы (собственный парк АЭМЗ и привлечённый транспорт) + контур «Память контактов» — рабочая тетрадь: с кем работали и какие сделки заключались' },
  { tab: 'reports', label: 'Отчёты', hint: 'бумажные отчёты с выгрузкой Word' },
  { tab: 'journal', label: 'Журнал платформы', hint: 'что происходило на платформе: вид «События» — кто, что и когда сделал; вид «Тех-консоль» — каждый вызов точно, для разработчика' },
  { tab: 'support', label: 'Обращения', hint: 'поддержка платформы' },
  { tab: 'own-plan', label: 'Планирование', hint: 'очередь заявок собственного транспорта: заявки из «АЭМЗ ПОТОКА» (и из файла) ждут водителя, тягач и прицеп; состав подставляется из последнего рейса водителя — после назначения заявка переходит в «Доставку готовой продукции»' },
  { tab: 'own-requests', label: 'Доставка готовой продукции', hint: 'заказы собственного парка от завода АЭМЗ до клиента (и для завода — здесь же): карта и широкие карточки заказов в 2 колонки, подвкладка «Мониторинг» — машины сейчас (фильтр view: list/monitor)' },
  { tab: 'own-backhaul', label: 'Обратные рейсы ATI.SU', hint: 'обратные рейсы и биржа одним разделом: карта с фиолетовыми точками грузов ATI.SU вокруг выгрузок и список квадратными карточками — лента «Водителям нужна обратка», поиск грузов в радиусе +100 км, «Обраткой к рейсу», заявки биржи с пайплайном согласования, встречным предложением и журналом дозвонов' },
  { tab: 'ai', label: 'ИИ-помощник', hint: 'этот раздел: чат с нейросетью-консультантом; права нейросети настраиваются в разделе Облачная LLM' },
  { tab: 'favorites', label: 'Избранное', hint: 'варианты из списков ИИ и переговоры по ним' },
  { tab: 'own-planning', label: 'Исполнение рейсов', hint: 'объединённый раздел исполнения и реестра: лента рейсов парка по датам с единой системой статусов (как «Статусы заказов») и вид «Реестр» (таблица рейсов и заказов); клик по рейсу открывает карточку рейса (фильтр view: registry — таблица)' },
  { tab: 'driver-app', label: 'Приложение водителя', hint: 'PWA и APK водителя' },
  { tab: 'nn', label: 'PaddleOCR', hint: 'единый конструктор распознавания документов на серверах АЭМЗ: движок, приёмка и правила, шаблоны полей, пропуск' },
  { tab: 'llm', label: 'Облачная LLM', hint: 'права нейросети ИИ-помощника и облачный движок GigaChat' },
  { tab: 'ati-token', label: 'Токен ATI.SU', hint: 'ключ доступа к API биржи и канал автоприёма заказов (интервал съёма и вебхук) — для администрации' },
  { tab: 'ati-history', label: 'История заказов', hint: 'реестр заказов ATI.SU по API и добавленных пользователями: что возили по бирже — выполненные, в рейсе, активные и отменённые с полными условиями' },
  { tab: 'admin-users', label: 'Профили и доступы', hint: 'пользователи и права' },
  { tab: 'admin-db', label: 'База данных', hint: 'просмотр записей базы (длинные значения — звёздочками)' },
]

/** Быстрый поиск метаданных раздела по ключу */
export function aiNavLink(tab: string): AiNavLinkMeta | undefined {
  return AI_NAV_CATALOG.find((n) => n.tab === tab)
}

/** Список «key — название (подсказка)» для системного промпта модели */
export function aiNavPromptLines(): string {
  return AI_NAV_CATALOG.map((n) => `${n.tab} — ${n.label} (${n.hint})`).join('\n')
}
