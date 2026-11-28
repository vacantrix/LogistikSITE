/**
 * «Кто действует» в едином журнале платформы (Task: фильтры журнала по профилям).
 *
 * Каждая запись журнала относится к одному из видов участников — по этому
 * признаку руководитель оценивает работу логиста, а техподдержка видит,
 * что и как делает перевозчик: входит ли по инструкции, какие кнопки жмёт.
 *
 * Классификация — по данным самой записи (тип, источник, роль актёра) и не
 * требует отдельного поля в базе: работает и для старых записей, и для новых.
 *
 * Виды участников:
 *  — human       «Сотрудники»: логисты и администрация АЭМЗ (включая клики);
 *  — carrier     «Перевозчики»: внешние пользователи площадки — входы,
 *                 ставки, документы, клики в интерфейсе;
 *  — driver      «Водители»: водители собственного парка (приложение водителя);
 *  — ai          «Нейросеть»: ИИ-помощник и распознавание документов;
 *  — integration «Интеграции»: внешние системы — 1С, Диадок, ATI.SU;
 *  — system      «Система»: сама платформа — автоматика, планировщик, сбои.
 *
 * Модуль чистый (без обращений к базе и серверу) — используется и в API,
 * и в интерфейсе журнала. SQL-зеркало правил для фильтра — kindWhere
 * в /api/platform-log.
 */

/** Вид участника журнала */
export type ActorKind = 'human' | 'carrier' | 'driver' | 'ai' | 'integration' | 'system'

/** Все виды участников в порядке показа в фильтре */
export const ACTOR_KINDS: readonly ActorKind[] = [
  'human', 'carrier', 'driver', 'ai', 'integration', 'system',
] as const

/** Поля записи журнала, по которым определяется участник */
export interface ActorLike {
  type?: string | null
  source?: string | null
  actorLogin?: string | null
  actorName?: string | null
  actorRole?: string | null
}

/** Подпись и оформление вида участника — для фильтра и строк журнала */
export interface ActorKindMeta {
  /** Подпись для человека: «Сотрудники», «Перевозчики»… */
  label: string
  /** Подпись одного участника: «Сотрудник», «Перевозчик»… */
  one: string
  /** Что попадает в этот вид — подсказка-пояснение */
  hint: string
  /** Кружок-инициалы актёра в строке журнала (фон и текст) */
  avatar: string
  /** Цветная точка вида участника — для списков и подписей */
  dot: string
  /** Активный чип фильтра (рамка, фон, текст) */
  chip: string
}

export const ACTOR_KIND_META: Record<ActorKind, ActorKindMeta> = {
  human: {
    label: 'Сотрудники',
    one: 'Сотрудник',
    hint: 'Логисты и администрация АЭМЗ: заявки, документы, справочники, клики',
    avatar: 'bg-emerald-100 text-emerald-700',
    dot: 'bg-emerald-500',
    chip: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
  },
  carrier: {
    label: 'Перевозчики',
    one: 'Перевозчик',
    hint: 'Внешние пользователи площадки: входы, ставки, документы, клики',
    avatar: 'bg-sky-100 text-sky-700',
    dot: 'bg-sky-500',
    chip: 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100',
  },
  driver: {
    label: 'Водители',
    one: 'Водитель',
    hint: 'Водители собственного парка — действия в приложении водителя',
    avatar: 'bg-rose-100 text-rose-700',
    dot: 'bg-rose-500',
    chip: 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100',
  },
  ai: {
    label: 'Нейросеть',
    one: 'Нейросеть',
    hint: 'ИИ-помощник и распознавание документов: запросы, ответы, сбои распознавания',
    avatar: 'bg-violet-100 text-violet-700',
    dot: 'bg-violet-500',
    chip: 'border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100',
  },
  integration: {
    label: 'Интеграции',
    one: 'Интеграция',
    hint: 'Внешние системы: 1С, Диадок, ATI.SU — заявки, накладные, статусы',
    avatar: 'bg-amber-100 text-amber-700',
    dot: 'bg-amber-500',
    chip: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  },
  system: {
    label: 'Система',
    one: 'Система',
    hint: 'Сама платформа: автоматика, планировщик, служебные события и сбои',
    avatar: 'bg-slate-100 text-slate-500',
    dot: 'bg-slate-400',
    chip: 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200',
  },
}

/** Событие нейросети: ИИ-помощник, распознавание документов — независимо от того, кто его запустил */
const isAiEvent = (type: string, source: string): boolean =>
  type.startsWith('AI_')
  || type.startsWith('NN_')
  || type === 'OCR_FAILED'
  || source.startsWith('api/ai/')
  || source.startsWith('api/admin/nn')

/** Событие внешней системы без человека-актёра: 1С, Диадок, интеграционные входы */
const isIntegrationSource = (source: string): boolean =>
  source.startsWith('1c/')
  || source.startsWith('diadoc/')
  || source.startsWith('integration/')
  || source.startsWith('kontur/1c')

/** Вид участника записи журнала */
export function actorKindOf(e: ActorLike): ActorKind {
  const type = e.type ?? ''
  const source = (e.source ?? '').toLowerCase()
  const role = (e.actorRole ?? '').toLowerCase()
  const hasActor = Boolean((e.actorLogin ?? '').trim() || (e.actorName ?? '').trim())
  // 1) нейросеть: всё, что делает ИИ-помощник и распознавание, — даже если запустил человек
  if (isAiEvent(type, source)) return 'ai'
  // 2–4) человек по своей роли: перевозчик, водитель
  if (role === 'carrier') return 'carrier'
  if (role === 'driver') return 'driver'
  if (role === 'system') return 'system'
  // 5) есть имя или логин, роли нет — считаем сотрудником (человек действовал)
  if (hasActor) return 'human'
  // 6–7) без человека: внешняя система или сама платформа
  if (isIntegrationSource(source)) return 'integration'
  return 'system'
}
