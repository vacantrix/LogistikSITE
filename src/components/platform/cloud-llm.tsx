'use client'

/**
 * Раздел «Облачная LLM» (администрация) — в «Функциях платформы»:
 * НАСТРОЙКИ НЕЙРОСЕТИ ИИ-помощника и состояние облачного движка. Рядом с
 * PaddleOCR (локальное распознавание документов на серверах АЭМЗ) обе
 * нейросети платформы настраиваются в одном меню функций. Здесь:
 *   1) ключ API — поле и кнопка «Подтвердить»: платформа проверяет ключ
 *      живым запросом к GigaChat и подхватывает его сразу, без перезапуска —
 *      после подтверждения нейросеть работает в чате. Здесь же маска
 *      действующего ключа и его источник (база или .env.local);
 *   2) системный промпт — редактор «персоны» (роль и задачи) и стиля ответа:
 *      промпт у ИИ-помощника ОДИН на всю платформу (отдельных промптов под
 *      разделы нет — harness собирается из кода + этих настроек); жёсткие
 *      блоки (права, конфиденциальность, инструменты записи) зашиты в код;
 *   3) «Что может нейросеть» — ГАЛОЧКИ ПО ПУНКТАМ: каждое право — отдельная
 *      строка со своей галочкой (что видно нейросети, что нет), для пунктов
 *      с глубиной чтения — переключатель «частично/полностью». Правка
 *      действует сразу для следующих вопросов.
 *
 * Пояснения к блокам — значки подсказок (i) при наведении, а не приписки.
 * Права «Заявки, рейсы, ЭДО, Диадок» и «Персональные данные» зашиты в
 * платформу и не редактируются (безопасность). Доступ к самому ИИ-помощнику
 * выдаётся правом «ИИ-помощник» в «Профилях и доступах».
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Bot, CircleCheck, CloudCog, Eye, EyeOff, Info, KeyRound, Lock,
  RotateCcw, Save, ShieldCheck, Trash2,
} from 'lucide-react'
import {
  ErrorBlock, LoadingBlock, NoticeLine, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { aiFetch } from '@/components/platform/ai-shared'
import { AI_RIGHT_MODE_LABELS, type AiRight, type AiRightMode } from '@/lib/ai/rights'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useToast } from '@/hooks/use-toast'

/** Настройки системного промпта из /api/ai/prompt */
interface PromptInfo {
  persona: string
  style: string
  defaults: { persona: string; style: string }
  maxLength: number
  editable: boolean
}

/** Состояние движка из /api/ai/rights и /api/ai/engine */
interface EngineInfo {
  configured: boolean
  model: string
  scope: string
  keySource: 'db' | 'env' | null
  keyMasked: string | null
}

/** Права с глубиной чтения: галочка + переключатель «частично/полностью» */
const PARTIAL_RIGHTS = new Set(['platform-bids', 'platform-carriers'])

/** Пункты матрицы прав — каждая галочка управляет своим пунктом отдельно */
const RIGHT_BLOCKS: { title: string; hint: string; keys: string[] }[] = [
  {
    title: 'Память контактов',
    hint: 'Что из памяти контактов видит нейросеть: карточки, телефоны и почта, история сделок — каждое отдельно',
    keys: ['contacts-basic', 'contacts-channels', 'contacts-deals'],
  },
  {
    title: 'Данные платформы',
    hint: 'Данные платформы: сводные показатели, доходы, справочник, заявки, ставки и служебные детали — каждое отдельно',
    keys: ['platform-summary', 'platform-revenue', 'platform-carriers', 'platform-requests', 'platform-bids', 'platform-details'],
  },
  {
    title: 'Контекст диалога',
    hint: 'Что нейросеть помнит и читает в чате: история переписки, прикреплённые файлы, свой список разборов, свой журнал',
    keys: ['own-history', 'files-read', 'own-list', 'own-log'],
  },
  {
    title: 'Действия',
    hint: 'Что нейросеть может делать: записывать новых перевозчиков; правка и удаление чужих записей закрыта по умолчанию',
    keys: ['carriers-write', 'contacts-write'],
  },
  {
    title: 'Зашито в платформу',
    hint: 'Изменения платформы и персональные данные людей недоступны нейросети всегда — не редактируется',
    keys: ['platform-write', 'personal'],
  },
]

/** Значок подсказки (i): пояснение при наведении — вместо приписек под блоками */
function Hint({ text, label = 'Подсказка' }: { text: string; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex h-5 w-5 shrink-0 cursor-help items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
        >
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-80">
        <p className="text-xs leading-relaxed">{text}</p>
      </TooltipContent>
    </Tooltip>
  )
}

/** Плитка состояния движка — единая анатомия плиток платформы */
function EngineTile({ Icon, label, hint, children }: {
  Icon: typeof CloudCog
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
        <Icon className="h-3.5 w-3.5 text-slate-400" aria-hidden />
        <span className="truncate">{label}</span>
        {hint && <Hint text={hint} label={`Подсказка: ${label}`} />}
      </div>
      <div className="mt-1 min-w-0 truncate text-sm font-bold text-slate-900">{children}</div>
    </div>
  )
}

/** Поле редактора промпта: текстовая область со счётчиком и меткой «стандартный» */
function PromptField({ id, label, hint, value, defaultValue, maxLength, disabled, onChange }: {
  id: string
  label: string
  hint: string
  value: string
  defaultValue: string
  maxLength: number
  disabled: boolean
  onChange: (v: string) => void
}) {
  const dirty = value.trim() !== '' && value !== defaultValue
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-slate-700">{label}</label>
        {value.trim() === '' ? (
          <Badge variant="outline" className="border-slate-300 text-slate-500">стандартный</Badge>
        ) : dirty ? (
          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">изменён</Badge>
        ) : null}
        <Hint text={hint} label={`Подсказка: ${label}`} />
        <span className="ml-auto font-mono text-[10px] text-slate-400">
          {value.length} / {maxLength}
        </span>
      </div>
      <Textarea
        id={id}
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        placeholder={defaultValue}
        className="min-h-24 text-xs leading-relaxed"
        aria-label={label}
      />
    </div>
  )
}

/** Строка права: галочка пункта + для частичных — глубина чтения */
function RightRow({ right, locked, editable, saving, onMode }: {
  right: AiRight
  locked: boolean
  editable: boolean
  saving: boolean
  onMode: (mode: AiRightMode) => void
}) {
  const enabled = right.mode !== 'denied'
  const partial = PARTIAL_RIGHTS.has(right.key)
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 transition-all duration-200 hover:border-slate-300 hover:shadow-sm">
      <Checkbox
        id={`right-${right.key}`}
        checked={enabled}
        disabled={locked || !editable || saving}
        onCheckedChange={(v) => onMode(v === true ? (partial ? 'read-partial' : 'write') : 'denied')}
        className="mt-0.5"
        aria-label={`${enabled ? 'Скрыть' : 'Показать'}: ${right.title}`}
      />
      <div className="min-w-0 flex-1">
        <label
          htmlFor={`right-${right.key}`}
          className="cursor-pointer text-sm font-semibold text-slate-900"
          title={locked ? 'Право зашито в платформу и не редактируется' : enabled ? 'Снимите галочку, чтобы скрыть от нейросети' : 'Поставьте галочку, чтобы показать нейросети'}
        >
          {right.title}
        </label>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{right.detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {locked ? (
          <Badge variant="outline" className="gap-1 border-slate-300 text-slate-500">
            <Lock className="h-3 w-3" aria-hidden />
            зашито
          </Badge>
        ) : enabled && partial ? (
          <span className="inline-flex overflow-hidden rounded-md border border-slate-200" role="group" aria-label={`Глубина чтения права «${right.title}»`}>
            {(['read-partial', 'write'] as AiRightMode[]).map((m) => (
              <button
                key={m}
                type="button"
                disabled={!editable || saving}
                onClick={() => onMode(m)}
                aria-pressed={right.mode === m}
                className={`h-7 px-2.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  right.mode === m ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
                title={m === 'read-partial' ? 'Частично — скрытые поля не передаются модели' : 'Полностью — модель видит все данные пункта'}
              >
                {m === 'read-partial' ? 'частично' : 'полностью'}
              </button>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export default function CloudLlmTab({ liveTick }: TabProps) {
  const { toast } = useToast()
  const [rights, setRights] = useState<AiRight[] | null>(null)
  const [lockedRights, setLockedRights] = useState<string[]>([])
  const [rightsEditable, setRightsEditable] = useState(false)
  const [engine, setEngine] = useState<EngineInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState<string | null>(null)

  // ключ API: поле + «Подтвердить» — платформа проверяет и подхватывает сразу
  const [keyDraft, setKeyDraft] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [keyBusy, setKeyBusy] = useState(false)
  const [keyFormOpen, setKeyFormOpen] = useState(false)

  // системный промпт: действующие значения + черновик редактора
  const [prompt, setPrompt] = useState<PromptInfo | null>(null)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [personaDraft, setPersonaDraft] = useState<string | null>(null)
  const [styleDraft, setStyleDraft] = useState<string | null>(null)
  const [savingPrompt, setSavingPrompt] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await aiFetch('/api/ai/rights')
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setError(null)
      setRights(json.rights as AiRight[])
      setLockedRights(Array.isArray(json.locked) ? (json.locked as string[]) : [])
      setRightsEditable(json.editable === true)
      setEngine(json.engine ?? null)
    } catch (e) {
      // тихое автообновление не сносит матрицу: прежние права остаются, ошибка — строкой
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  const loadPrompt = useCallback(async () => {
    try {
      const res = await aiFetch('/api/ai/prompt')
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setPromptError(null)
      setPrompt(json as PromptInfo)
    } catch (e) {
      // ошибка загрузки промпта — показываем честно, с повтором (не «вечная загрузка»)
      setPromptError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  // стартовая загрузка — отложенным тиком, чтобы setState не срабатывал синхронно
  // в теле эффекта (каскадные рендеры); дальше — live-события и интервал
  useEffect(() => {
    const t = window.setTimeout(() => { void load(); void loadPrompt() }, 0)
    return () => window.clearTimeout(t)
  }, [load, loadPrompt])

  // живое окно: матрица прав, промпт и состояние движка обновляются сами — общий
  // «пульс» платформы и страховочный интервал; переключатели не сбрасываются
  useLiveTab(useCallback(() => { void load(); void loadPrompt() }, [load, loadPrompt]), liveTick, 30_000)

  const changeRight = useCallback(async (right: AiRight, mode: AiRightMode) => {
    setSavingKey(right.key)
    try {
      const res = await aiFetch('/api/ai/rights', { method: 'PUT', body: JSON.stringify({ key: right.key, mode }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setRights(json.rights as AiRight[])
      toast({
        title: mode === 'denied' ? 'Пункт скрыт от нейросети' : 'Пункт открыт нейросети',
        description: `«${right.title}» → ${AI_RIGHT_MODE_LABELS[mode]}. Действует для следующих вопросов.`,
      })
    } catch (e) {
      toast({ title: 'Право не сохранено', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSavingKey(null)
    }
  }, [toast])

  const confirmKey = useCallback(async () => {
    const key = keyDraft.trim()
    if (!key) return
    setKeyBusy(true)
    try {
      const res = await aiFetch('/api/ai/engine', { method: 'PUT', body: JSON.stringify({ key }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setEngine(json.engine ?? null)
      setKeyDraft('')
      setKeyFormOpen(false)
      await load()
      toast({
        title: 'Ключ подтверждён',
        description: 'Нейросеть работает в чате — можно задавать вопросы.',
      })
    } catch (e) {
      toast({ title: 'Ключ не подтверждён', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setKeyBusy(false)
    }
  }, [keyDraft, load, toast])

  const removeKey = useCallback(async () => {
    setKeyBusy(true)
    try {
      const res = await aiFetch('/api/ai/engine', { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setEngine(json.engine ?? null)
      toast({ title: 'Ключ удалён', description: json?.message ?? 'Движок переключился по настройкам .env.local' })
    } catch (e) {
      toast({ title: 'Не удалось удалить ключ', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setKeyBusy(false)
    }
  }, [toast])

  const persona = personaDraft ?? prompt?.persona ?? ''
  const style = styleDraft ?? prompt?.style ?? ''
  const promptDirty =
    (persona ?? '') !== (prompt?.persona ?? '') || (style ?? '') !== (prompt?.style ?? '')

  const savePrompt = useCallback(async (personaValue: string, styleValue: string) => {
    setSavingPrompt(true)
    try {
      const res = await aiFetch('/api/ai/prompt', {
        method: 'PUT',
        body: JSON.stringify({ persona: personaValue, style: styleValue }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setPersonaDraft(null)
      setStyleDraft(null)
      await loadPrompt()
      toast({
        title: personaValue.trim() === '' && styleValue.trim() === '' ? 'Промпт возвращён к стандартному' : 'Промпт сохранён',
        description: json?.message ?? 'Действует для следующих вопросов нейросети',
      })
    } catch (e) {
      toast({ title: 'Промпт не сохранён', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSavingPrompt(false)
    }
  }, [loadPrompt, toast])

  const canEditPrompt = prompt?.editable === true

  return (
    <div>
      <SectionHeader
        title="Облачная LLM"
        eyebrow="Функции платформы"
        tone="amber"
        desc="Здесь вы можете настроить нейросеть ИИ-помощника: ключ API, системный промпт, права «что может» и состояние облачного движка GigaChat (Сбер). Локальное распознавание документов — в разделе «PaddleOCR»."
      >
        <span
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-500"
          title="Настройки и состояние движка обновляются сами: события платформы и опрос каждые 30 секунд"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          автообновление
        </span>
      </SectionHeader>

      {error && !rights && <ErrorBlock message={error} onRetry={() => void load()} />}

      {/* ——— 1. Движок и ключ API ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <CloudCog className="h-5 w-5 text-emerald-600" aria-hidden />
            Облачный движок
            <Hint
              label="Подсказка: облачный движок"
              text="ИИ-помощник логистов работает в облаке — единственный движок GigaChat (Сбер), без скрытых переключений: сбой движка показывается человеку честной ошибкой."
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <EngineTile Icon={CloudCog} label="Движок">
              GigaChat (Сбер)
            </EngineTile>
            <EngineTile Icon={KeyRound} label="Область доступа">
              <span className="font-mono text-[13px]">{engine?.scope ?? '—'}</span>
            </EngineTile>
            <EngineTile
              Icon={ShieldCheck}
              label="Модель по умолчанию"
              hint="Уровень модели для конкретного вопроса логист выбирает в чате рядом с кнопкой отправки; здесь показан уровень по умолчанию (GIGACHAT_MODEL)."
            >
              <span className="font-mono text-[13px]">{engine?.model ?? '—'}</span>
            </EngineTile>
            <EngineTile
              Icon={KeyRound}
              label="Ключи GIGACHAT"
              hint="Ключ берётся из базы (подтверждён в этом разделе) или из пары GIGACHAT_CLIENT_ID / GIGACHAT_CLIENT_SECRET в .env.local; секрет не показывается — только маска."
            >
              <StatusDot dot={engine?.configured ? 'bg-emerald-500' : 'bg-red-500'}>
                {engine == null ? '—' : engine.configured ? 'настроены' : 'не заполнены'}
              </StatusDot>
            </EngineTile>
          </div>

          {/* поле для ключа + «Подтвердить» — платформа подхватывает сразу */}
          {engine !== null && engine.configured ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
              <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
              <span className="text-sm text-slate-700">
                Ключ действует{engine.keySource === 'db' ? ' (подтверждён в этом разделе)' : ' (из .env.local)'}
                {engine.keyMasked && (
                  <span className="ml-2 font-mono text-xs text-slate-500">{engine.keyMasked}</span>
                )}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={keyBusy} onClick={() => setKeyFormOpen((v) => !v)}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden />Заменить ключ
                </Button>
                {engine.keySource === 'db' && (
                  <Button size="sm" variant="outline" disabled={keyBusy} onClick={() => void removeKey()}>
                    <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden />Удалить
                  </Button>
                )}
              </div>
            </div>
          ) : (
            engine !== null && !engine.configured && (
              <NoticeLine tone="warning">
                Нейросеть в чате не работает: ключ API не задан. Вставьте ключ ниже и подтвердите —
                платформа подхватит его сразу, без перезапуска.
              </NoticeLine>
            )
          )}

          {((engine !== null && !engine.configured) || keyFormOpen) && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="gigachat-key" className="text-xs font-semibold text-slate-700">Ключ API GigaChat</label>
                <Hint
                  label="Подсказка: формат ключа"
                  text="Вставьте «ClientID:ClientSecret» из личного кабинета GigaChat или одиночный API-ключ. Платформа проверит ключ живым запросом и начнёт использовать его сразу после подтверждения."
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-60 flex-1">
                  <Input
                    id="gigachat-key"
                    type={keyVisible ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void confirmKey() }}
                    placeholder="ClientID:ClientSecret или API-ключ"
                    className="pr-10 font-mono text-xs"
                    aria-label="Ключ API GigaChat"
                  />
                  <button
                    type="button"
                    onClick={() => setKeyVisible((v) => !v)}
                    className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-slate-400 transition-colors hover:text-slate-600"
                    aria-label={keyVisible ? 'Скрыть ключ' : 'Показать ключ'}
                  >
                    {keyVisible ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
                <Button size="sm" disabled={keyBusy || keyDraft.trim().length < 8} onClick={() => void confirmKey()}>
                  <ShieldCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
                  {keyBusy ? 'Проверяем ключ…' : 'Подтвердить'}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ——— 2. Системный промпт ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <Bot className="h-5 w-5 text-emerald-600" aria-hidden />
            Системный промпт
            <Hint
              label="Подсказка: системный промпт"
              text="Промпт у ИИ-помощника один на всю платформу — отдельных промптов под разделы нет. Администратор редактирует «персону» (роль и задачи) и «стиль ответа»; они применяются к следующим вопросам сразу. Пустое поле = стандартное значение из кода."
            />
            <Hint
              label="Подсказка: что зашито"
              text="Всегда зашито в платформу (не редактируется): жёсткие права — по действующей матрице ниже; конфиденциальность и персональные данные; инструменты записи (ai-contact / ai-best / ai-card / ai-report / ai-links); каталог разделов платформы для ссылок."
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {prompt === null ? (
            promptError ? (
              <ErrorBlock message={promptError} onRetry={() => void loadPrompt()} />
            ) : (
              <LoadingBlock label="Загружаем настройки промпта…" />
            )
          ) : (
            <>
              <PromptField
                id="prompt-persona"
                label="Роль и задачи (персона)"
                hint="Кем нейросеть себя считает и чем помогает: первое, что она читает в каждом вопросе."
                value={persona}
                defaultValue={prompt.defaults.persona}
                maxLength={prompt.maxLength}
                disabled={!canEditPrompt || savingPrompt}
                onChange={(v) => setPersonaDraft(v)}
              />
              <PromptField
                id="prompt-style"
                label="Стиль ответа"
                hint="Как нейросеть отвечает: язык, длина, структура, честность оценок и предпочтение виджетов."
                value={style}
                defaultValue={prompt.defaults.style}
                maxLength={prompt.maxLength}
                disabled={!canEditPrompt || savingPrompt}
                onChange={(v) => setStyleDraft(v)}
              />

              {canEditPrompt ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" disabled={!promptDirty || savingPrompt} onClick={() => void savePrompt(persona, style)}>
                    <Save className="mr-1 h-3.5 w-3.5" aria-hidden />Сохранить промпт
                  </Button>
                  <Button
                    size="sm" variant="outline" disabled={savingPrompt}
                    onClick={() => { setPersonaDraft(''); setStyleDraft(''); void savePrompt('', '') }}
                    title="Вернуть стандартные значения из кода платформы"
                  >
                    <RotateCcw className="mr-1 h-3.5 w-3.5" aria-hidden />Стандартный промпт
                  </Button>
                  {promptDirty && (
                    <Button size="sm" variant="ghost" disabled={savingPrompt} onClick={() => { setPersonaDraft(null); setStyleDraft(null) }}>
                      Отменить правку
                    </Button>
                  )}
                  <Hint
                    label="Подсказка: сохранение промпта"
                    text="Смена фиксируется в журнале нейросети и действует для следующих вопросов."
                  />
                </div>
              ) : (
                <NoticeLine tone="info">
                  Редактирование промпта — только администрация. Текущие настройки видны всем, у кого есть ИИ-помощник.
                </NoticeLine>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* ——— 3. Что может нейросеть — галочка на каждом пункте ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden />
            Что может нейросеть
            <Hint
              label="Подсказка: как работают галочки"
              text="Каждый пункт управляется своей галочкой: включено — данные пункта видны нейросети, выключено — в контексте их нет вовсе. Для пунктов с глубиной («Ставки по заявкам», «Справочник перевозчиков») рядом переключатель «частично/полностью»: частично — скрытые поля не передаются модели. Правки действуют для следующих вопросов сразу."
            />
            <Hint
              label="Подсказка: режимы прав"
              text="«Разрешено (полностью)» — модель видит все данные пункта; «Разрешено частично» — безопасное подмножество; «Запрещено» — данных этого пункта в контексте нет вовсе."
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          {rights === null && !error && <LoadingBlock label="Загружаем матрицу прав…" />}
          {rights !== null && RIGHT_BLOCKS.map((block) => {
            const blockRights = block.keys
              .map((k) => rights.find((r) => r.key === k))
              .filter((r): r is AiRight => !!r)
            if (blockRights.length === 0) return null
            return (
              <div key={block.title}>
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-500">{block.title}</span>
                  <Hint text={block.hint} label={`Подсказка: ${block.title}`} />
                </div>
                <div className="space-y-1.5">
                  {blockRights.map((r) => (
                    <RightRow
                      key={r.key}
                      right={r}
                      locked={lockedRights.includes(r.key)}
                      editable={rightsEditable}
                      saving={savingKey === r.key}
                      onMode={(mode) => void changeRight(r, mode)}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}
