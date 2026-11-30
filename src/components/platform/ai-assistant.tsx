'use client'

/**
 * Раздел «ИИ-помощник» — чат с нейросетью-консультантом платформы.
 *
 * Экран нейросети — ПОЛНОЭКРАННЫЙ (терминальная эстетика harness):
 *  — чат занимает весь экран под шапкой платформы: без рамок, отступов
 *    и светлой «прослойки» по периметру (Shell открывает раздел ИИ на всю
 *    ширину, подвал платформы на этом разделе скрыт);
 *  — заголовков раздела нет: сразу чат; вверху слева — индикатор состояния
 *    нейросети с подписью («Готова» / текущий шаг): когда нейросеть не занята —
 *    спокойная изумрудная точка с мягким свечением (не спиннер!),
 *    когда отвечает — янтарный вращающийся луч; справа — кнопки
 *    «Прошлые чаты» и «Новый чат»;
 *  — каждый диалог — отдельный чат (AiChatSession): «Новый чат» начинает
 *    новый диалог, не удаляя прежние; первый вопрос становится названием;
 *    кнопка «Прошлые чаты» открывает панель со всеми чатами — переключение
 *    на любой прошлый чат и удаление ненужного (сообщения удаляются вместе
 *    с чатом; копии ответов в «Избранном» остаются — это отдельные записи);
 *  — история переписки хранится на сервере (AiChatMessage) и не теряется;
 *  — ход работы — harness, как в Claude Code / Codex: во время ответа вживую
 *    виден каждый шаг с таймингом («✓ права загружены · 0.1 с»), активный шаг
 *    отмечен «⏺» и его секундомер тикает; закончив, журнал сворачивается в одну
 *    строку «✓ ход работы · 7 шагов · 4.2 с» — раскрывается кликом;
 *  — время у каждого сообщения: когда отправлено (человек) и когда отвечено,
 *    плюс полное время работы нейросети над ответом; во время работы в шапке
 *    тикает живой секундомер;
 *  — ответ печатается медленно и постепенно: сервер стримит чанки, а клиент
 *    «печатает» их с плавным темпом (rAF-тайперайтер) + мигающая каретка;
 *  — СТАРТОВЫЙ ЭКРАН: пустой чат открывается приветствием по центру экрана —
 *    по времени суток и по имени человека («Доброе утро, Игорь! Чем я могу
 *    вам помочь?»); слова проявляются по очереди (стаггер + размытие в фокус);
 *    как только человек начинает печатать или прикрепляет файл — приветствие
 *    мягко растворяется (прозрачность + сдвиг + блюр), убрать текст — вернётся;
 *  — анимации везде: сообщения всплывают снизу с мягким зумом, harness-шаги
 *    и виджеты проявляются по очереди, панели и карточки — без резких скачков;
 *  — экран чата открывается с анимацией: карточка всплывает и проявляется,
 *    панель, лента и композер появляются по очереди — не мгновенно;
 *  — новые сообщения, строки хода работы и виджеты появляются с мягкими
 *    анимациями (fade/slide-in);
 *  — выбор уровня модели GigaChat — компактный переключатель в композере,
 *    рядом с кнопкой «Спросить»;
 *  — кнопка «добавить файл»: текстовые файлы читаются и попадают в контекст;
 *  — кнопки-вкладки «Чат», «Логи», «Список ИИ» убраны: всё отражается в самом
 *    чате; матрица прав нейросети редактируется администратором в разделе
 *    «Управление → Облачная LLM» — здесь кнопка «Права» не дублируется;
 *  — любой ответ агента можно сохранить кнопкой «В избранное» — он попадает
 *    в календарь раздела «Избранное» (AiSavedMessage) вместе с вопросом.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LoadingBlock, ErrorBlock, useLiveTab, type TabProps, type TabKey } from '@/components/platform/common'
import { AI_ENGINE_LABELS } from '@/lib/ai/rights'
import { aiNavLink } from '@/lib/ai/nav-catalog'
import { type AiBestOffer, type AiCard, type AiLinkRef, type AiReport } from '@/lib/ai/tools'
import { AiOfferList } from '@/components/platform/ai-offer-list'
import { AiCardList, AiLinkChips, AiReportCard } from '@/components/platform/ai-widgets'
import { aiFetch } from '@/components/platform/ai-shared'
import { GIGA_MODELS, DEFAULT_GIGA_MODEL, gigaModelLabel } from '@/lib/ai/models'
import { useToast } from '@/hooks/use-toast'
import {
  ChevronRight, Cpu, FileText, History, Loader2, Paperclip, PenLine, Send, Star, Trash2, X,
} from 'lucide-react'

/** метаданные чата-диалога для панели «Прошлые чаты» */
type ChatSessionMeta = { id: string; title: string; updatedAt: string; count: number }

/** шаг хода работы — строка текста (harness-лог: «что я сейчас делаю») */
type ChatStep = { at: number; text: string }
/** метаданные прикреплённого файла в истории */
type ChatFileMeta = { name: string; size: number; excerpt?: string }
/** файл, прикреплённый в композере (текст уже прочитан на клиенте) */
type AttachedFile = { name: string; size: number; type: string; text: string }

type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  engine?: string
  modelKey?: string
  createdAt?: string
  steps?: ChatStep[]
  files?: ChatFileMeta[]
  saved?: string[]
  best?: AiBestOffer[]
  bestQuery?: string
  bestEngine?: string
  cards?: AiCard[]
  report?: AiReport | null
  links?: AiLinkRef[]
}

/** прикреплять можно текстовые файлы — их содержимое попадает в контекст модели */
const TEXT_FILE_RE = /\.(txt|md|markdown|csv|tsv|json|xml|log|html?|ya?ml)$/i
const MAX_FILES = 3
const MAX_FILE_BYTES = 64_000

/** минимальная скорость «печати» ответа (симв./сек); при большом отставании
 *  от стрима темп плавно подрастает, чтобы не отставать больше ~3 секунд */
const TYPE_SPEED_MIN = 80
const TYPE_LAG_SEC = 3

function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // сегодня — только время (14:05); в другой день — с датой (27.11, 14:05)
  const sameDay = d.toDateString() === new Date().toDateString()
  if (sameDay) return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} Б`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`
  return `${(n / 1024 / 1024).toFixed(1)} МБ`
}

/** длительность шага/работы: «0.4 с»; меньше секунды — в миллисекундах */
function fmtDur(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} мс`
  return `${(ms / 1000).toFixed(1)} с`
}

/** русская плюрализация: 1 шаг / 2 шага / 5 шагов */
function pluralRu(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

/** приветствие по времени суток (локальные часы человека) */
function greetingFor(d: Date): string {
  const h = d.getHours()
  if (h >= 5 && h < 12) return 'Доброе утро'
  if (h >= 12 && h < 17) return 'Добрый день'
  if (h >= 17 && h < 23) return 'Добрый вечер'
  return 'Доброй ночи'
}

/** имя для приветствия: из ФИО «Ковалёв Игорь Петрович» — «Игорь»;
 *  из одного слова — как есть; из двух — первое */
function firstNameOf(fio?: string): string {
  if (!fio) return ''
  const parts = fio.trim().split(/\s+/)
  if (parts.length >= 3) return parts[1]
  return parts[0]
}

/** полное время работы над ответом: от «вопрос принят» до последнего шага */
function stepsWorkMs(steps: ChatStep[]): number {
  if (steps.length < 2) return 0
  return Math.max(0, steps[steps.length - 1].at - steps[0].at)
}

/** длительность шага: до начала следующего; у последнего шага истории — неизвестна (null) */
function stepMs(steps: ChatStep[], i: number): number | null {
  if (i + 1 >= steps.length) return null
  return Math.max(0, steps[i + 1].at - steps[i].at)
}

/** Гиперссылка в тексте ответа: [фраза](#nav:tab) — быстрая адресация на раздел
 *  платформы; клик открывает раздел сразу. Обычные внешние ссылки — как есть. */
function markdownLink(onNavigate?: (tab: TabKey) => void) {
  return function AiMarkdownLink({ href, children }: ComponentPropsWithoutRef<'a'>): ReactNode {
    const m = /^#nav:([a-z0-9-]+)$/i.exec(href ?? '')
    if (m && onNavigate) {
      const key = m[1]
      const meta = aiNavLink(key)
      if (meta) {
        return (
          <button
            type="button"
            onClick={() => onNavigate(key as TabKey)}
            title={`Открыть раздел «${meta.label}»`}
            aria-label={`Открыть раздел «${meta.label}»`}
            className="cursor-pointer font-medium text-emerald-300 underline decoration-emerald-400/50 underline-offset-2 transition-colors hover:text-emerald-200 hover:decoration-emerald-300"
          >
            {children}
          </button>
        )
      }
    }
    return (
      <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-white">
        {children}
      </a>
    )
  }
}

/** одна строка harness-лога: «✓ права загружены   0.1 с» — моноширинно */
function HarnessLine({ done, text, ms }: { done: boolean; text: string; ms: number | null }) {
  return (
    <div className="animate-in fade-in slide-in-from-left-2 duration-300 flex items-baseline gap-2">
      <span
        className={`shrink-0 select-none ${done ? 'text-zinc-600' : 'animate-pulse text-zinc-100'}`}
        aria-hidden
      >
        {done ? '✓' : '⏺'}
      </span>
      <span className={`min-w-0 flex-1 break-words ${done ? 'text-zinc-500' : 'text-zinc-200'}`}>
        {text}
      </span>
      {ms != null && <span className="shrink-0 tabular-nums text-zinc-600">{fmtDur(ms)}</span>}
    </div>
  )
}

/** живой harness-журнал во время ответа: каждый шаг с таймингом,
 *  активный шаг «⏺» тикает (now обновляется каждые 0.1 с) */
function HarnessLive({ steps, now }: { steps: ChatStep[]; now: number }) {
  if (steps.length === 0) return null
  return (
    <div
      role="log"
      aria-label="Ход работы нейросети"
      className="animate-in fade-in slide-in-from-left-1 fill-mode-both duration-300 ease-out space-y-0.5 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[12px] leading-relaxed"
    >
      {steps.map((s, i) => {
        const active = i === steps.length - 1
        return (
          <HarnessLine
            key={i}
            done={!active}
            text={s.text}
            ms={active ? Math.max(0, now - s.at) : stepMs(steps, i)}
          />
        )
      })}
    </div>
  )
}

/** harness-журнал в истории: свёрнут в строку «✓ ход работы · 7 шагов · 4.2 с»
 *  (как свёрнутые вызовы инструментов в Claude Code), раскрывается кликом */
function HarnessLog({ steps, open, onToggle }: { steps: ChatStep[]; open: boolean; onToggle: () => void }) {
  if (steps.length === 0) return null
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="inline-flex max-w-full items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-[12px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-zinc-600 transition-transform duration-300 ${open ? 'rotate-90' : ''}`}
          aria-hidden
        />
        <span aria-hidden className="text-zinc-500">✓</span>
        <span className="truncate">
          ход работы · {steps.length} {pluralRu(steps.length, 'шаг', 'шага', 'шагов')} · {fmtDur(stepsWorkMs(steps))}
        </span>
      </button>
      {open && (
        <div className="animate-in fade-in slide-in-from-top-1 duration-300 mt-1.5 space-y-0.5 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-[12px] leading-relaxed">
          {steps.map((s, i) => (
            <HarnessLine key={i} done text={s.text} ms={stepMs(steps, i)} />
          ))}
        </div>
      )}
    </div>
  )
}

/** СТАРТОВЫЙ ЭКРАН пустого чата: приветствие по центру всего экрана —
 *  по времени суток и по имени человека. Слова проявляются по очереди
 *  (стаггер: всплытие + размытие в фокус); как только человек начинает
 *  печатать или прикрепляет файл — весь блок мягко растворяется
 *  (прозрачность + сдвиг вниз + блюр); убрать текст — вернётся тем же путём.
 *  CSS-переходы вместо резкого скрытия: ни одного скачка. */
function GreetingScreen({ userName, modelLabel, hidden }: { userName?: string; modelLabel: string; hidden: boolean }) {
  const hello = greetingFor(new Date())
  const first = firstNameOf(userName)
  const words = (first ? `${hello}, ${first}!` : `${hello}!`).split(' ')
  return (
    <div
      aria-hidden={hidden}
      className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 px-6 text-center transition-[opacity,transform,filter] duration-500 ease-out ${
        hidden
          ? 'translate-y-4 scale-[0.96] opacity-0 blur-md'
          : 'translate-y-0 scale-100 opacity-100 blur-0'
      }`}
    >
      {/* маячок: нейросеть на линии — тёплая изумрудная точка со свечением */}
      <span
        style={{ animationDelay: '0.05s' }}
        className="animate-in fade-in zoom-in fill-mode-both duration-700 ease-out"
      >
        <span
          className="animate-pulse inline-block h-2.5 w-2.5 rounded-full bg-emerald-300 shadow-[0_0_14px_rgba(110,231,183,0.95)]"
          aria-hidden
        />
      </span>
      {/* приветствие: слова всплывают и проявляются из размытия — по очереди */}
      <h2 className="flex max-w-3xl flex-wrap items-baseline justify-center gap-x-[0.34em] gap-y-2 text-balance text-2xl font-medium tracking-tight text-zinc-100 sm:text-4xl">
        {words.map((w, i) => (
          <span
            key={i}
            style={{ animationDelay: `${0.12 + i * 0.14}s` }}
            className="animate-in fade-in slide-in-from-bottom-6 blur-in fill-mode-both duration-700 ease-out"
          >
            {w}
          </span>
        ))}
      </h2>
      {/* вопрос: появляется следом, мягким всплытием */}
      <p
        style={{ animationDelay: '0.72s' }}
        className="animate-in fade-in slide-in-from-bottom-4 blur-in fill-mode-both duration-700 ease-out text-base text-zinc-500 sm:text-xl"
      >
        Чем я могу вам помочь?
      </p>
      {/* служебная строка: модель и подсказки — в терминальном духе */}
      <p
        style={{ animationDelay: '0.95s' }}
        className="animate-in fade-in fill-mode-both duration-1000 ease-out font-mono text-[11px] uppercase tracking-wide text-zinc-600"
      >
        нейросеть на линии · {modelLabel} · Enter — отправить
      </p>
    </div>
  )
}

/** Чат с нейросетью: история, модель, файлы, живой ход работы и медленно печатающийся ответ */
export default function AiAssistantTab({ onNavigate, liveTick, userName }: TabProps) {
  const { toast } = useToast()
  // рендер ссылок в тексте ответа: #nav:tab — быстрая адресация на раздел платформы
  const mdComponents = useMemo(() => ({ a: markdownLink(onNavigate) }), [onNavigate])

  // ——— чат: история из БД ———
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  // ——— чаты-диалоги (AiChatSession): текущий + список для «Прошлых чатов» ———
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ChatSessionMeta[]>([])
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null)
  // выбранная модель чата (уровень GigaChat) — переключатель у кнопки отправить
  const [modelKey, setModelKey] = useState<string>(DEFAULT_GIGA_MODEL)
  // прикреплённые файлы (текст уже прочитан)
  const [attached, setAttached] = useState<AttachedFile[]>([])
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  // ход работы текущего ответа — текстом, по мере выполнения
  const [liveSteps, setLiveSteps] = useState<ChatStep[]>([])
  // потоковый текст ответа — печатается плавно (тайперайтер ниже)
  const [liveAnswer, setLiveAnswer] = useState('')
  // время работы над ответом: тикает каждые 0.1 с — видно в шапке и у активного шага
  const [liveMs, setLiveMs] = useState(0)
  const sentAtRef = useRef(0)
  useEffect(() => {
    if (!sending) return
    const t = window.setInterval(() => setLiveMs(Date.now() - sentAtRef.current), 100)
    return () => window.clearInterval(t)
  }, [sending])
  // какие harness-журналы истории раскрыты (id сообщений с ходом работы)
  const [openStepsIds, setOpenStepsIds] = useState<Set<string>>(new Set())
  const toggleSteps = useCallback((id: string): void => {
    setOpenStepsIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  // ——— сохранение ответов в «Избранное» (календарь агента) ———
  // id уже сохранённых сообщений (звезда заполнена) + какое сохраняем прямо сейчас
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set())
  const [savingAnswer, setSavingAnswer] = useState<string | null>(null)
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [messages, liveSteps, liveAnswer])

  // СТАРТОВЫЙ ЭКРАН: приветствие в пустом чате — по центру экрана; как только
  // человек начинает печатать (или прикрепляет файл/отправляет вопрос) — оно
  // мягко растворяется; убрать текст — вернётся (CSS-переход, не скрытие)
  const greetingHidden = input.trim().length > 0 || attached.length > 0 || sending

  // ——— тайперайтер: ответ печатается медленно и постепенно ———
  // стрим приносит чанки сразу пачками; клиент «печатает» их с ровным темпом,
  // чтобы текст появлялся плавно, как в живом диалоге
  const typerRef = useRef<{ target: string; shown: number; rendered: number; last: number | null }>({
    target: '', shown: 0, rendered: 0, last: null,
  })
  const rafRef = useRef<number | null>(null)
  const activeRef = useRef(false)
  const drainRef = useRef<(() => void) | null>(null)
  const tickRef = useRef<(ts: number) => void>(() => {})

  const tick = useCallback((ts: number): void => {
    const t = typerRef.current
    if (t.last == null) t.last = ts
    const dt = Math.max(0, (ts - t.last) / 1000)
    t.last = ts
    const backlog = t.target.length - t.shown
    if (backlog > 0) {
      const speed = Math.max(TYPE_SPEED_MIN, Math.ceil(backlog / TYPE_LAG_SEC))
      t.shown = Math.min(t.target.length, t.shown + speed * dt)
    }
    const shownInt = Math.floor(t.shown)
    if (shownInt !== t.rendered) {
      t.rendered = shownInt
      setLiveAnswer(t.target.slice(0, shownInt))
    }
    if (t.shown >= t.target.length && !activeRef.current) {
      // допечатано и стрим закрыт — останавливаем цикл, отпускаем ожидание
      rafRef.current = null
      t.last = null
      drainRef.current?.()
      drainRef.current = null
      return
    }
    rafRef.current = requestAnimationFrame((next) => tickRef.current(next))
  }, [])

  useEffect(() => { tickRef.current = tick }, [tick])
  useEffect(() => () => { if (rafRef.current != null) cancelAnimationFrame(rafRef.current) }, [])

  /** дождаться, пока тайперайтер допечатает накопленный текст */
  const waitTyped = useCallback((): Promise<void> => new Promise<void>((resolve) => {
    const t = typerRef.current
    if (t.shown >= t.target.length) return resolve()
    drainRef.current = resolve
  }), [])

  const stopTyper = useCallback((): void => {
    activeRef.current = false
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    drainRef.current = null
    typerRef.current.last = null
  }, [])

  const loadHistory = useCallback(async (sid?: string | null) => {
    setHistoryError(null)
    // переключение чата — сразу терминальное «подключение…», без старой ленты
    setMessages(null)
    try {
      const res = await aiFetch(`/api/ai/messages${sid ? `?sessionId=${encodeURIComponent(sid)}` : ''}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      const rows = (json.messages ?? []) as ChatMessage[]
      setMessages(rows)
      setSessionId((json.session?.id as string | undefined) ?? null)
      setSessions(Array.isArray(json.sessions) ? (json.sessions as ChatSessionMeta[]) : [])
      // какие ответы уже в «Избранном» — звезда у них заполнена
      const saved = Array.isArray(json.savedMessageIds) ? (json.savedMessageIds as string[]) : []
      setSavedIds(new Set(saved))
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : String(e))
      setMessages([])
    }
  }, [])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  // живое окно прошлых чатов: список обновляется сам (общий «пульс» платформы +
  // страховочный интервал). Сам диалог не трогаем — лента, печать ответа и ввод
  // неприкосновенны; чат, созданный в другом окне, просто появляется в списке
  const sendingRef = useRef(false)
  useEffect(() => { sendingRef.current = sending }, [sending])
  const refreshSessions = useCallback(async () => {
    if (sendingRef.current) return // ответ печатается — не дёргаем даже список
    try {
      const res = await aiFetch('/api/ai/sessions')
      const json = await res.json().catch(() => ({}))
      if (!res.ok) return
      if (Array.isArray(json.sessions)) setSessions(json.sessions as ChatSessionMeta[])
    } catch {
      /* тихое обновление молчит */
    }
  }, [])
  useLiveTab(refreshSessions, liveTick, 30_000)

  // ——— сохранить ответ агента в «Избранное» (календарь ответов) ———
  const saveAnswer = useCallback(async (m: ChatMessage, question: string) => {
    if (!m.id || savingAnswer || savedIds.has(m.id)) return
    setSavingAnswer(m.id)
    try {
      const res = await aiFetch('/api/ai/saved-messages', {
        method: 'POST',
        body: JSON.stringify({
          messageId: m.id,
          question,
          answer: m.content,
          modelKey: m.modelKey,
          engine: m.engine,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setSavedIds((prev) => new Set(prev).add(m.id))
      toast({
        title: 'Ответ сохранён в избранное',
        description: 'Календарь сохранённых ответов — раздел «Избранное».',
      })
    } catch (e) {
      toast({
        title: 'Не удалось сохранить',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      })
    } finally {
      setSavingAnswer(null)
    }
  }, [savingAnswer, savedIds, toast])

  /** вопрос, на который агент дал этот ответ: ближайшее сообщение человека выше в ленте */
  const questionBefore = useCallback((idx: number): string => {
    const list = messages ?? []
    for (let i = idx - 1; i >= 0; i--) {
      if (list[i].role === 'user') return list[i].content
    }
    return ''
  }, [messages])

  // ——— чаты-диалоги: новый чат / переключение / удаление ———
  /** «Новый чат»: отдельный пустой диалог; прежние чаты остаются в «Прошлых» */
  const newChat = useCallback(async () => {
    if (sending) return
    try {
      const res = await aiFetch('/api/ai/sessions', { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      const s = json.session as ChatSessionMeta | undefined
      if (!s) throw new Error('Сервер не вернул чат')
      setSessions((prev) => [s, ...prev])
      setSessionId(s.id)
      setMessages([])
      setLiveSteps([])
      setLiveAnswer('')
      setChatError(null)
      setSessionsOpen(false)
      setArmedDeleteId(null)
    } catch (e) {
      toast({ title: 'Не удалось начать новый чат', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }, [sending, toast])

  /** переключиться на прошлый чат (его лента подгружается с сервера) */
  const switchSession = useCallback((id: string) => {
    setSessionsOpen(false)
    setArmedDeleteId(null)
    if (sending || id === sessionId) return
    void loadHistory(id)
  }, [sending, sessionId, loadHistory])

  /** удалить чат: первый клик взводит подтверждение, второй — удаляет */
  const deleteSession = useCallback(async (id: string) => {
    if (armedDeleteId !== id) {
      setArmedDeleteId(id)
      window.setTimeout(() => setArmedDeleteId((cur) => (cur === id ? null : cur)), 4000)
      return
    }
    setArmedDeleteId(null)
    try {
      const res = await aiFetch(`/api/ai/sessions?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      const rest = Array.isArray(json.sessions) ? (json.sessions as ChatSessionMeta[]) : []
      setSessions(rest)
      // удалён текущий чат — открываем самый свежий из оставшихся (или новый пустой)
      if (id === sessionId) void loadHistory()
    } catch (e) {
      toast({ title: 'Не удалось удалить чат', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    }
  }, [armedDeleteId, sessionId, loadHistory, toast])

  // Esc закрывает панель «Прошлых чатов»
  useEffect(() => {
    if (!sessionsOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setSessionsOpen(false)
        setArmedDeleteId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sessionsOpen])

  // ——— прикрепление файлов: читаем текст на клиенте ———
  const pickFiles = useCallback(async (fileList: FileList | null): Promise<void> => {
    if (!fileList || fileList.length === 0) return
    const next = [...attached]
    for (const f of Array.from(fileList)) {
      if (next.length >= MAX_FILES) {
        toast({ title: 'Файлов слишком много', description: `Не больше ${MAX_FILES} файлов на один вопрос.`, variant: 'destructive' })
        break
      }
      if (!TEXT_FILE_RE.test(f.name)) {
        toast({ title: 'Файл не прочитан', description: `«${f.name}»: пока понимаем только текстовые форматы (txt, csv, json, md, xml…).`, variant: 'destructive' })
        continue
      }
      if (f.size > MAX_FILE_BYTES) {
        toast({ title: 'Файл слишком большой', description: `«${f.name}»: до 64 КБ на файл.`, variant: 'destructive' })
        continue
      }
      const text = await f.text()
      next.push({ name: f.name, size: f.size, type: f.type || 'text', text: text.slice(0, 8_000) })
    }
    setAttached(next)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [attached, toast])

  const removeFile = useCallback((name: string): void => {
    setAttached((prev) => prev.filter((f) => f.name !== name))
  }, [])

  // ——— отправка вопроса: NDJSON-стрим шагов, дельт и итога ———
  const send = useCallback(async () => {
    const text = input.trim()
    if (!text || sending) return
    setSending(true)
    setChatError(null)
    setLiveSteps([])
    setLiveAnswer('')
    sentAtRef.current = Date.now()
    setLiveMs(0)
    typerRef.current = { target: '', shown: 0, rendered: 0, last: null }
    activeRef.current = true
    if (rafRef.current == null) rafRef.current = requestAnimationFrame((ts) => tickRef.current(ts))
    const localId = `local-${Date.now()}`
    const filesMeta = attached.map((f) => ({ name: f.name, size: f.size }))
    setMessages((m) => [
      ...(m ?? []),
      { id: localId, role: 'user', content: text, createdAt: new Date().toISOString(), files: filesMeta },
    ])
    setInput('')
    const files = attached.map((f) => ({ name: f.name, size: f.size, type: f.type, text: f.text }))
    try {
      const res = await aiFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ message: text, model: modelKey, files, sessionId: sessionId ?? undefined }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json?.error ?? `HTTP ${res.status}`)
      }
      if (!res.body) throw new Error('Стрим недоступен — обновите страницу')
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      // накопитель стрима: событие done приносит итог — все виджеты и метаданные
      const acc: {
        steps: ChatStep[]
        answer: string
        done?: {
          answer: string; engine: string; model: string; modelKey?: string; latencyMs: number; sessionId?: string
          savedContacts?: { name: string; company: string }[]
          best?: AiBestOffer[]; cards?: AiCard[]; report?: AiReport | null; links?: AiLinkRef[]
          assistantMessageId?: string
        }
        error?: string
      } = { steps: [], answer: '' }
      const handleLine = (line: string): void => {
        if (!line.trim()) return
        let ev: { type?: string; at?: number; text?: string; error?: string } & Record<string, unknown>
        try {
          ev = JSON.parse(line) as typeof ev
        } catch {
          return
        }
        if (ev.type === 'step') {
          acc.steps = [...acc.steps, { at: Number(ev.at) || Date.now(), text: String(ev.text ?? '') }]
          setLiveSteps(acc.steps)
        } else if (ev.type === 'delta') {
          // чанк стрима — в накопитель тайперайтера (он печатает ровным темпом)
          typerRef.current.target += String(ev.text ?? '')
        } else if (ev.type === 'done') {
          acc.done = ev as NonNullable<typeof acc.done>
        } else if (ev.type === 'error') {
          acc.error = String(ev.error ?? 'Ошибка')
        }
      }
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let nl = buf.indexOf('\n')
        while (nl !== -1) {
          handleLine(buf.slice(0, nl))
          buf = buf.slice(nl + 1)
          nl = buf.indexOf('\n')
        }
      }
      if (buf) handleLine(buf)
      if (acc.error) throw new Error(acc.error)
      const done = acc.done
      if (!done) throw new Error('Соединение оборвалось до конца ответа')
      // стрим закрыт: тайперайтер допечатывает накопленное — и только потом итог в ленту
      activeRef.current = false
      await waitTyped()
      const savedContacts = Array.isArray(done.savedContacts)
        ? done.savedContacts.map((c) => [c.name, c.company].filter(Boolean).join(' · '))
        : []
      const assistantId = done.assistantMessageId ?? `a-${Date.now()}`
      setMessages((m) => [
        ...(m ?? []),
        {
          id: assistantId,
          role: 'assistant',
          content: done.answer,
          engine: done.engine,
          modelKey: done.modelKey ?? modelKey,
          steps: acc.steps,
          saved: savedContacts,
          best: Array.isArray(done.best) ? done.best.slice(0, 8) : [],
          bestQuery: text.slice(0, 200),
          bestEngine: done.engine,
          cards: Array.isArray(done.cards) ? done.cards.slice(0, 6) : [],
          report: done.report && typeof done.report === 'object' ? done.report : null,
          links: Array.isArray(done.links) ? done.links.slice(0, 5) : [],
        },
      ])
      setAttached([])
      // чат обновляется локально: поднимается наверх «Прошлых чатов»,
      // первый вопрос становится названием, счётчик растёт (без перезагрузки)
      const sid = done.sessionId ?? sessionId
      if (sid) {
        setSessionId(sid)
        const title = text.replace(/\s+/g, ' ').trim().slice(0, 60)
        setSessions((prev) => {
          const cur = prev.find((s) => s.id === sid)
          return [
            { id: sid, title: cur?.title && cur.title !== 'Новый чат' ? cur.title : title, updatedAt: new Date().toISOString(), count: (cur?.count ?? 0) + 2 },
            ...prev.filter((s) => s.id !== sid),
          ]
        })
      }
    } catch (e) {
      // вопрос остаётся в истории (сервер сохранил до вызова модели) — ошибка показывается честно
      stopTyper()
      setChatError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
      setLiveSteps([])
      setLiveAnswer('')
    }
  }, [input, sending, attached, modelKey, sessionId, waitTyped, stopTyper])

  return (
    <>
      {/* ——— Чат: полноэкранный чисто-чёрный экран нейросети — без рамок и
          светлых полей по периметру, во всю высоту под шапкой платформы ——— */}
      <Card className="relative overflow-hidden rounded-none border-0 bg-black text-zinc-100 shadow-none animate-in fade-in slide-in-from-bottom-4 fill-mode-both duration-500 ease-out">
          <CardContent className="flex h-[calc(100vh-var(--header-h)-3.75rem-env(safe-area-inset-bottom,0px))] md:h-[calc(100vh-var(--header-h))] flex-col gap-3 p-3 sm:p-4">
            {/* верхняя панель: статус нейросети + действия */}
            <div className="animate-in fade-in slide-in-from-top-2 fill-mode-both delay-100 duration-500 flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-2">
              {/* живой индикатор нейросети: пока не занята — спокойная
                  изумрудная точка с мягким свечением (НЕ спиннер — не выглядит
                  вечной загрузкой); при ответе — янтарный вращающийся луч
                  и последний шаг хода работы в подписи */}
              <span className="inline-flex min-h-[36px] items-center gap-2 text-sm text-zinc-300" aria-live="polite">
                <span
                  aria-hidden
                  className={`inline-block h-3.5 w-3.5 shrink-0 ${
                    sending
                      ? 'animate-spin rounded-full border-2 border-transparent border-t-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.85)]'
                      : 'animate-pulse rounded-full bg-emerald-300 shadow-[0_0_10px_rgba(110,231,183,0.9)]'
                  }`}
                />
                <span className="truncate">
                  {sending
                    ? (liveAnswer
                        ? 'печатаю ответ…'
                        : liveSteps.length > 0 ? liveSteps[liveSteps.length - 1].text : 'Работаю…')
                    : 'Готова'}
                </span>
              </span>
              {/* живой секундомер работы — тикает, пока нейросеть отвечает */}
              {sending && (
                <span
                  className="shrink-0 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-amber-200/90"
                  title="Время работы над ответом"
                >
                  {(liveMs / 1000).toFixed(1)} с
                </span>
              )}
              <div className="ml-auto flex items-center gap-2">
                {/* «Прошлые чаты»: панель со всеми диалогами — переключение и удаление */}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 border-zinc-700 bg-transparent text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  onClick={() => { setSessionsOpen(true); setArmedDeleteId(null) }}
                  disabled={sending}
                  aria-label="Прошлые чаты — список диалогов с нейросетью"
                  title="Прошлые чаты — переключиться на любой прошлый диалог или удалить ненужный"
                >
                  <History className="mr-1 h-3.5 w-3.5" aria-hidden />
                  <span className="hidden sm:inline">Прошлые чаты</span>
                  {sessions.length > 1 && (
                    <span className="ml-0.5 rounded border border-zinc-700 bg-zinc-900 px-1 font-mono text-[10px] tabular-nums text-zinc-300">
                      {sessions.length}
                    </span>
                  )}
                </Button>
                {/* «Новый чат»: начинает отдельный диалог; прежние остаются в «Прошлых» */}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 border-zinc-700 bg-transparent text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  onClick={() => void newChat()}
                  disabled={sending}
                  title="Начать новый диалог — прошлые чаты останутся в списке"
                >
                  <PenLine className="mr-1 h-3.5 w-3.5" aria-hidden />
                  Новый чат
                </Button>
              </div>
            </div>

            {/* лента сообщений: ч/б, всё отражается здесь же (grayscale — строго монохром) */}
            <div
              className="grayscale min-h-0 flex-1 animate-in fade-in fill-mode-both delay-150 duration-700 space-y-3 overflow-y-auto pr-1"
              style={{ scrollbarWidth: 'thin' }}
              aria-label="Лента чата с нейросетью"
            >
              {messages === null && !historyError && <LoadingBlock label="Загружаем историю чата…" />}
              {historyError && <ErrorBlock message={historyError} onRetry={() => void loadHistory()} />}
              {messages?.map((m, idx) => (
                <div key={m.id} className="animate-in fade-in slide-in-from-bottom-3 zoom-in-95 fill-mode-both duration-500 ease-out space-y-2">
                  {/* ход работы — свёрнутый harness-журнал, раскрывается кликом */}
                  {m.role === 'assistant' && m.steps && m.steps.length > 0 && (
                    <HarnessLog steps={m.steps} open={openStepsIds.has(m.id)} onToggle={() => toggleSteps(m.id)} />
                  )}
                  <div className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[min(46rem,92%)] rounded-2xl px-4 py-2.5 ${
                        m.role === 'user'
                          ? 'bg-white text-neutral-950'
                          : 'border border-zinc-800 bg-zinc-900 text-zinc-100'
                      }`}
                    >
                      {m.role === 'assistant' ? (
                        <div className="markdown-view markdown-view-dark text-sm text-zinc-100">
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{m.content}</ReactMarkdown>
                          {m.saved && m.saved.length > 0 && (
                            <div className="mt-2 rounded-lg border border-zinc-700 bg-zinc-800/60 px-2.5 py-2 text-xs text-zinc-300">
                              <span className="font-semibold">Записано в «Память контактов»:</span> {m.saved.join(', ')}
                              <span className="mt-1 block text-zinc-500">
                                Карточки помечены «Записано ИИ» — проверьте их в разделе «Привлечённый транспорт → Память контактов».
                              </span>
                            </div>
                          )}
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                            <div className="font-mono text-[10px] uppercase tracking-wide text-zinc-500">
                              {[
                                m.engine ? (AI_ENGINE_LABELS[m.engine] ?? m.engine) : '',
                                m.modelKey ? `уровень: ${gigaModelLabel(m.modelKey)}` : '',
                                m.steps && m.steps.length >= 2 ? `работа: ${fmtDur(stepsWorkMs(m.steps))}` : '',
                                m.createdAt ? fmtTime(m.createdAt) : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                            {/* сохранить ответ агента в «Избранное» — появится в календаре */}
                            <button
                              type="button"
                              onClick={() => void saveAnswer(m, questionBefore(idx))}
                              disabled={savingAnswer === m.id || savedIds.has(m.id)}
                              aria-label={savedIds.has(m.id) ? 'Ответ уже в избранном' : 'Сохранить ответ в избранное'}
                              title={savedIds.has(m.id) ? 'Ответ уже в избранном — календарь в разделе «Избранное»' : 'Сохранить ответ в избранное'}
                              className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                                savedIds.has(m.id)
                                  ? 'border-zinc-500 bg-zinc-800 text-zinc-200'
                                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                              }`}
                            >
                              <Star
                                className={`h-3 w-3 ${savedIds.has(m.id) ? 'fill-zinc-300 text-zinc-300' : ''}`}
                                aria-hidden
                              />
                              {savingAnswer === m.id ? 'Сохраняю…' : savedIds.has(m.id) ? 'В избранном' : 'В избранное'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="whitespace-pre-wrap text-sm">{m.content}</p>
                          {m.createdAt && (
                            <div className="mt-1 text-right font-mono text-[10px] uppercase tracking-wide text-neutral-400">
                              отправлено {fmtTime(m.createdAt)}
                            </div>
                          )}
                          {m.files && m.files.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {m.files.map((f) => (
                                <span
                                  key={f.name}
                                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-100 px-2 py-1 text-[11px] text-zinc-700"
                                >
                                  <FileText className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden />
                                  <span className="truncate">{f.name}</span>
                                  <span className="shrink-0 text-zinc-400">{fmtBytes(f.size)}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {m.role === 'assistant' && m.best && m.best.length > 0 && (
                    <div className="animate-in fade-in duration-700">
                      <AiOfferList offers={m.best} query={m.bestQuery ?? ''} engine={m.bestEngine} onNavigate={onNavigate} compact />
                    </div>
                  )}
                  {m.role === 'assistant' && m.cards && m.cards.length > 0 && (
                    <div className="animate-in fade-in duration-700">
                      <AiCardList cards={m.cards} />
                    </div>
                  )}
                  {m.role === 'assistant' && m.report && (
                    <div className="animate-in fade-in duration-700">
                      <AiReportCard report={m.report} />
                    </div>
                  )}
                  {m.role === 'assistant' && m.links && m.links.length > 0 && (
                    <div className="animate-in fade-in duration-700">
                      <AiLinkChips links={m.links} onNavigate={onNavigate} />
                    </div>
                  )}
                </div>
              ))}

              {/* живой ответ: harness-журнал с таймингом + медленно печатающийся текст */}
              {sending && (
                <div className="animate-in fade-in slide-in-from-bottom-3 zoom-in-95 fill-mode-both duration-500 ease-out space-y-2">
                  <HarnessLive steps={liveSteps} now={sentAtRef.current + liveMs} />
                  <div className="flex justify-start">
                    <div className="max-w-[min(46rem,92%)] rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm text-zinc-100">
                      <div className="markdown-view markdown-view-dark">
                        {liveAnswer ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{liveAnswer}</ReactMarkdown>
                        ) : (
                          <span className="inline-flex items-center gap-2 font-mono text-[12.5px] text-zinc-400">
                            <span className="animate-pulse text-zinc-100" aria-hidden>⏺</span>
                            {liveSteps.length > 0 ? liveSteps[liveSteps.length - 1].text : 'нейросеть начинает…'}
                          </span>
                        )}
                        {liveAnswer && (
                          <span className="ml-0.5 inline-block h-4 w-[2px] animate-caret-blink bg-zinc-400 align-middle" aria-hidden />
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* ——— стартовый экран: приветствие по центру всего экрана (пока
                чат пуст и человек ещё не начал печатать); растворяется при
                печати — и возвращается, если текст убрать ——— */}
            {messages != null && messages.length === 0 && !historyError && (
              <GreetingScreen userName={userName} modelLabel={gigaModelLabel(modelKey)} hidden={greetingHidden} />
            )}

            {chatError && (
              <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200">
                <span className="font-semibold">Не получилось:</span> {chatError}
              </div>
            )}

            {/* композер: файлы + вопрос + модель (у кнопки отправить) */}
            <div className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both delay-200 duration-500 space-y-2 border-t border-zinc-800 pt-2">
              {attached.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {attached.map((f) => (
                    <span
                      key={f.name}
                      className="animate-in fade-in duration-500 inline-flex max-w-full items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300"
                    >
                      <FileText className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden />
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-zinc-500">{fmtBytes(f.size)}</span>
                      <button
                        type="button"
                        onClick={() => removeFile(f.name)}
                        aria-label={`Убрать файл ${f.name}`}
                        className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".txt,.md,.markdown,.csv,.tsv,.json,.xml,.log,.html,.htm,.yml,.yaml"
                  className="hidden"
                  onChange={(e) => void pickFiles(e.target.files)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 w-11 shrink-0 border-zinc-700 bg-zinc-900 p-0 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                  aria-label="Прикрепить файл (текстовый)"
                  title="Прикрепить файл: txt, csv, json, md, xml — до 3 файлов по 64 КБ"
                >
                  <Paperclip className="h-4 w-4" aria-hidden />
                </Button>
                <Textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void send()
                    }
                  }}
                  rows={2}
                  aria-label="Вопрос нейросети"
                  placeholder="Спросите про груз, ставку или риски — Enter отправить"
                  className="min-w-[12rem] flex-1 border-zinc-700 bg-zinc-900 text-sm text-zinc-100 caret-zinc-100 placeholder:text-zinc-500 focus-visible:ring-zinc-500"
                />
                {/* выбор модели перенесён к кнопке отправить: в триггере — только короткое имя уровня */}
                <Select value={modelKey} onValueChange={(v) => setModelKey(v)} disabled={sending}>
                  <SelectTrigger
                    size="sm"
                    className="h-11 w-[12rem] shrink-0 border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                    aria-label="Уровень модели GigaChat"
                    title={`Уровень модели GigaChat: ${gigaModelLabel(modelKey)}`}
                  >
                    <Cpu className="mr-1 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
                    <span className="truncate">{gigaModelLabel(modelKey)}</span>
                  </SelectTrigger>
                  <SelectContent className="border-zinc-700 bg-zinc-900 text-zinc-100">
                    {GIGA_MODELS.map((m) => (
                      <SelectItem
                        key={m.key}
                        value={m.key}
                        className="focus:bg-zinc-800 focus:text-white [&_svg:not([class*='text-'])]:text-zinc-500"
                      >
                        <span className="flex flex-col items-start gap-0.5">
                          <span className="text-sm font-medium">{m.label}</span>
                          <span className="text-xs text-zinc-500">{m.hint}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  onClick={() => void send()}
                  disabled={sending || !input.trim()}
                  className="h-11 shrink-0 bg-white text-neutral-950 hover:bg-zinc-200"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                  Спросить
                </Button>
              </div>
            </div>
          </CardContent>

          {/* ——— Панель «Прошлые чаты»: все диалоги нейросети — переключение,
              удаление, начать новый; открывается поверх чата с анимацией ——— */}
          {sessionsOpen && (
            <div
              className="absolute inset-0 z-30 flex flex-col bg-black/95 backdrop-blur-sm animate-in fade-in zoom-in-95 duration-300 ease-out"
              role="dialog"
              aria-label="Прошлые чаты"
              aria-modal="true"
            >
              <div className="flex items-center gap-2 border-b border-zinc-800 px-3 py-2.5 sm:px-4">
                <History className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                <span className="text-sm font-medium text-zinc-100">Прошлые чаты</span>
                <span className="font-mono text-[10px] uppercase tracking-wide text-zinc-500">
                  {sessions.length} {pluralRu(sessions.length, 'диалог', 'диалога', 'диалогов')}
                </span>
                <button
                  type="button"
                  onClick={() => { setSessionsOpen(false); setArmedDeleteId(null) }}
                  aria-label="Закрыть панель прошлых чатов"
                  className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-800 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div
                className="grayscale min-h-0 flex-1 space-y-1 overflow-y-auto p-2 sm:p-3"
                style={{ scrollbarWidth: 'thin' }}
                aria-label="Список прошлых чатов"
              >
                {sessions.length === 0 && (
                  <div className="px-3 py-4 font-mono text-[12.5px] text-zinc-500">
                    <span className="text-zinc-300" aria-hidden>⏺ </span>
                    пока нет ни одного чата — начните первый вопросом ниже
                  </div>
                )}
                {sessions.map((s) => {
                  const active = s.id === sessionId
                  const armed = armedDeleteId === s.id
                  return (
                    <div
                      key={s.id}
                      className={`animate-in fade-in slide-in-from-bottom-1 duration-300 group flex items-center gap-1 rounded-lg border px-2.5 py-2 transition-colors ${
                        active
                          ? 'border-amber-400/40 bg-amber-400/10'
                          : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900'
                      } ${armed ? 'border-red-400/50' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={() => switchSession(s.id)}
                        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 py-0.5 text-left"
                        aria-label={`Открыть чат «${s.title}»`}
                        aria-current={active ? 'true' : undefined}
                      >
                        <span className={`truncate text-sm ${active ? 'font-medium text-amber-200' : 'text-zinc-100'}`}>
                          <span aria-hidden className="mr-1.5 font-mono text-[11px] text-zinc-500">{active ? '⏺' : '›'}</span>
                          {s.title}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                          {fmtTime(s.updatedAt)} · {s.count} {pluralRu(s.count, 'сообщение', 'сообщения', 'сообщений')}
                          {active ? ' · открыт' : ''}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSession(s.id)}
                        aria-label={armed ? `Точно удалить чат «${s.title}»?` : `Удалить чат «${s.title}»`}
                        title={armed ? 'Нажмите ещё раз — чат удалится вместе с сообщениями' : 'Удалить чат (вместе с сообщениями)'}
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors ${
                          armed
                            ? 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
                            : 'text-zinc-600 hover:bg-zinc-800 hover:text-zinc-200'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  )
                })}
              </div>
              <div className="border-t border-zinc-800 p-2 sm:p-3">
                <Button
                  onClick={() => void newChat()}
                  disabled={sending}
                  className="h-10 w-full border border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 hover:text-white"
                  variant="outline"
                >
                  <PenLine className="mr-1.5 h-4 w-4" aria-hidden />
                  Начать новый чат
                </Button>
              </div>
            </div>
          )}
      </Card>

    </>
  )
}
