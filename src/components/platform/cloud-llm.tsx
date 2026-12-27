'use client'

/**
 * Раздел «Облачная LLM» (администрация) — в «Функциях платформы»:
 * НАСТРОЙКИ НЕЙРОСЕТИ ИИ-помощника и состояние облачного движка. Рядом с
 * PaddleOCR (локальное распознавание документов на серверах АЭМЗ) обе
 * нейросети платформы настраиваются в одном меню функций. Здесь:
 *   1) состояние облачного движка: настроены ли ключи, модель, область доступа;
 *   2) системный промпт — редактор «персоны» (роль и задачи) и стиля ответа:
 *      промпт у ИИ-помощника ОДИН на всю платформу (отдельных промптов под
 *      разделы нет — harness собирается из кода + этих настроек); жёсткие
 *      блоки (права, конфиденциальность, инструменты записи) зашиты в код;
 *   3) «Что может нейросеть» — ГАЛОЧКИ ПО БЛОКАМ: включено/выключено каждое
 *      право, для частичных — глубина чтения («частично»/«полностью»). Правка
 *      действует сразу для следующих вопросов (промпт и контекст собираются
 *      по новой матрице), смена фиксируется в журнале нейросети.
 *
 * Права «Заявки, рейсы, ЭДО, Диадок» и «Персональные данные» зашиты в платформу
 * и не редактируются (безопасность). Доступ к самому ИИ-помощнику выдаётся
 * правом «ИИ-помощник» в «Профилях и доступах» — офис логистов.
 */
import { useCallback, useEffect, useState } from 'react'
import { Bot, CloudCog, Eye, FileText, KeyRound, Lock, PenLine, RotateCcw, Save, ShieldCheck } from 'lucide-react'
import {
  ErrorBlock, LoadingBlock, NoticeLine, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { aiFetch } from '@/components/platform/ai-shared'
import { AI_RIGHT_MODE_LABELS, type AiRight, type AiRightMode } from '@/lib/ai/rights'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'

/** Настройки системного промпта из /api/ai/prompt */
interface PromptInfo {
  persona: string
  style: string
  defaults: { persona: string; style: string }
  maxLength: number
  editable: boolean
}

/** Права с режимом частичного чтения: галочка + глубина «частично/полностью» */
const PARTIAL_RIGHTS = new Set(['contacts-read', 'platform-read'])

/** Блоки матрицы прав — галочки «что может нейросеть» сгруппированы по смыслу */
const RIGHT_BLOCKS: { title: string; hint: string; keys: string[] }[] = [
  {
    title: 'Память и контакты',
    hint: 'Список разборов, журнал действий нейросети, запись и чтение карточек перевозчиков',
    keys: ['own-list', 'own-log', 'carriers-write', 'contacts-read', 'contacts-write'],
  },
  {
    title: 'Биржа и данные платформы',
    hint: 'Витрина ATI.SU и данные платформы: справочник перевозчиков, заявки, ставки, сводки',
    keys: ['ati-read', 'platform-read'],
  },
  {
    title: 'Безопасность платформы — зашито',
    hint: 'Заявки, рейсы, ЭДО, Диадок и персональные данные людей: недоступны нейросети всегда',
    keys: ['platform-write', 'personal'],
  },
]

/** Плитка состояния движка — единая анатомия плиток платформы */
function EngineTile({ Icon, label, children }: {
  Icon: typeof CloudCog
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
        <Icon className="h-3.5 w-3.5 text-slate-400" aria-hidden />
        <span className="truncate">{label}</span>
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
      <p className="text-[11px] leading-snug text-slate-500">{hint}</p>
    </div>
  )
}

/** Строка права: галочка «что может нейросеть» + для частичных — глубина чтения */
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
        aria-label={`${enabled ? 'Запретить' : 'Разрешить'}: ${right.title}`}
      />
      <div className="min-w-0 flex-1">
        <label
          htmlFor={`right-${right.key}`}
          className="cursor-pointer text-sm font-semibold text-slate-900"
          title={locked ? 'Право зашито в платформу и не редактируется' : enabled ? 'Снимите галочку, чтобы запретить' : 'Поставьте галочку, чтобы разрешить'}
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
                title={m === 'read-partial' ? 'Частичное чтение — скрытые поля не передаются модели' : 'Полное чтение — модель видит все данные права'}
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
  const [engine, setEngine] = useState<{ configured: boolean; model: string; scope: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState<string | null>(null)

  // системный промпт: действующие значения + черновик редактора
  const [prompt, setPrompt] = useState<PromptInfo | null>(null)
  const [personaDraft, setPersonaDraft] = useState<string | null>(null)
  const [styleDraft, setStyleDraft] = useState<string | null>(null)
  const [savingPrompt, setSavingPrompt] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await aiFetch('/api/ai/rights')
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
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
      setPrompt(json as PromptInfo)
    } catch {
      // промпт не критичен для матрицы — просто не показываем редактор
    }
  }, [])

  useEffect(() => { void load(); void loadPrompt() }, [load, loadPrompt])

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
        title: mode === 'denied' ? 'Право выключено' : 'Право включено',
        description: `«${right.title}» → ${AI_RIGHT_MODE_LABELS[mode]}. Матрица действует для следующих вопросов.`,
      })
    } catch (e) {
      toast({ title: 'Право не сохранено', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSavingKey(null)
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
        desc="Настройки нейросети ИИ-помощника: системный промпт, права «что может» и состояние облачного движка GigaChat (Сбер). Локальное распознавание документов — в разделе «PaddleOCR»."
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

      {/* ——— 1. Движок ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <CloudCog className="h-5 w-5 text-emerald-600" aria-hidden />
            Облачный движок
          </CardTitle>
          <CardDescription>
            ИИ-помощник логистов работает в облаке — единственный движок GigaChat (Сбер),
            без скрытых переключений: сбой движка показывается человеку честной ошибкой
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <EngineTile Icon={CloudCog} label="Движок">
              GigaChat (Сбер)
            </EngineTile>
            <EngineTile Icon={ShieldCheck} label="Область доступа">
              <span className="font-mono text-[13px]">{engine?.scope ?? '—'}</span>
            </EngineTile>
            <EngineTile Icon={Eye} label="Модель по умолчанию">
              <span className="font-mono text-[13px]">{engine?.model ?? '—'}</span>
            </EngineTile>
            <EngineTile Icon={KeyRound} label="Ключи GIGACHAT">
              <StatusDot dot={engine?.configured ? 'bg-emerald-500' : 'bg-red-500'}>
                {engine == null ? '—' : engine.configured ? 'настроены' : 'не заполнены'}
              </StatusDot>
            </EngineTile>
          </div>

          {engine && !engine.configured && (
            <NoticeLine tone="warning">
              Ключи GigaChat не заполнены: задайте GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET в .env.local —
              без них ИИ-помощник отвечает ошибкой (резервный движок отключён и не подменяет облако молча).
            </NoticeLine>
          )}
          <p className="text-xs text-muted-foreground">
            Уровень модели для конкретного вопроса логист выбирает в чате рядом с кнопкой отправки;
            здесь показан уровень по умолчанию (GIGACHAT_MODEL).
          </p>
        </CardContent>
      </Card>

      {/* ——— 2. Системный промпт ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <Bot className="h-5 w-5 text-emerald-600" aria-hidden />
            Системный промпт
          </CardTitle>
          <CardDescription>
            Промпт у ИИ-помощника один на всю платформу — отдельных промптов под разделы нет.
            Администратор редактирует «персону» (роль и задачи) и «стиль ответа» — они применяются
            к следующим вопросам сразу. Пустое поле = стандартное значение из кода.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {prompt === null ? (
            <LoadingBlock label="Загружаем настройки промпта…" />
          ) : (
            <>
              <PromptField
                id="prompt-persona"
                label="Роль и задачи (персона)"
                hint="Кем нейросеть себя считает и чем помогает: первое, что она читает в каждом вопросе"
                value={persona}
                defaultValue={prompt.defaults.persona}
                maxLength={prompt.maxLength}
                disabled={!canEditPrompt || savingPrompt}
                onChange={(v) => setPersonaDraft(v)}
              />
              <PromptField
                id="prompt-style"
                label="Стиль ответа"
                hint="Как нейросеть отвечает: язык, длина, структура, честность оценок и предпочтение виджетов"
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
                  <span className="text-[11px] text-slate-400">
                    смена фиксируется в журнале нейросети; действует для следующих вопросов
                  </span>
                </div>
              ) : (
                <NoticeLine tone="info">
                  Редактирование промпта — только администрация. Текущие настройки видны всем, у кого есть ИИ-помощник.
                </NoticeLine>
              )}

              {/* что не редактируется — зашито в код платформы */}
              <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-[11px] leading-snug text-slate-500">
                <span className="font-medium text-slate-600">Всегда зашито в платформу (не редактируется):</span>
                <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3 w-3 text-emerald-600" aria-hidden />жёсткие права — по действующей матрице ниже</span>
                <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3 text-slate-400" aria-hidden />конфиденциальность и персональные данные</span>
                <span className="inline-flex items-center gap-1"><PenLine className="h-3 w-3 text-slate-400" aria-hidden />инструменты записи (ai-contact / ai-best / ai-card / ai-report / ai-links)</span>
                <span className="inline-flex items-center gap-1"><FileText className="h-3 w-3 text-slate-400" aria-hidden />каталог разделов платформы для ссылок</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ——— 3. Что может нейросеть — галочки по блокам ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden />
            Что может нейросеть
          </CardTitle>
          <CardDescription>
            Галочка — право включено, без галочки — запрещено; для частичных прав рядом — глубина чтения
            («частично» = скрытые поля не передаются модели). Режимы применяются к следующим вопросам сразу —
            сервер собирает промпт и контекст по действующей матрице
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {rights === null && !error && <LoadingBlock label="Загружаем матрицу прав…" />}
          {rights !== null && (
            <>
              {RIGHT_BLOCKS.map((block) => {
                const blockRights = block.keys
                  .map((k) => rights.find((r) => r.key === k))
                  .filter((r): r is AiRight => !!r)
                return (
                  <div key={block.title}>
                    <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">{block.title}</span>
                      <span className="text-[11px] text-slate-400">{block.hint}</span>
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
              <p className="text-[11px] text-muted-foreground">
                Режимы прав: «Разрешено — только своё» и «Чтение — частично» различаются набором полей, которые
                сервер передаёт модели; «Запрещено» — данных этого блока в контексте нет вовсе.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      {/* ——— 4. Кто пользуется ИИ-помощником ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <Eye className="h-5 w-5 text-emerald-600" aria-hidden />
            Кто пользуется
          </CardTitle>
          <CardDescription>Доступ к ИИ-помощнику выдаётся правом «ИИ-помощник» в «Профилях и доступах»</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { title: 'Логист АЭМЗ', text: 'Право «ИИ-помощник» — в должностях офиса; вкладка «ИИ-помощник» и «Избранное»' },
              { title: 'Администрация', text: 'Весь набор прав по должности «Администратор»; настройки нейросети правятся здесь' },
              { title: 'Перевозчики', text: 'Доступа к ИИ-помощнику нет: право существует только у сотрудников АЭМЗ' },
            ].map((c) => (
              <div
                key={c.title}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 transition-all duration-200 hover:border-slate-300 hover:shadow-md"
              >
                <div className="text-[11px] font-medium text-slate-500">{c.title}</div>
                <div className="mt-1 text-sm text-slate-700">{c.text}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Кому из логистов выдана вкладка — смотрите «Профили и доступы» → «Кто имеет право».
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
