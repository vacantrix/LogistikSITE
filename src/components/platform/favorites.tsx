'use client'

/**
 * «Избранное» ИИ-помощника — календарь рабочего дня: всё, что дал агент,
 *  и всё, что человек записал сам.
 *  — ответы чата, сохранённые кнопкой «В избранное» (AiSavedMessage);
 *  — варианты, отобранные человеком из списков ai-best (AiFavorite);
 *  — свои записи человека (AiUserNote): контакт, договорённость, напоминание.
 * Календарь показывает дни с сохранениями; клик по дню открывает всё
 * сохранённое за него. Отсюда можно позвонить, скопировать карточку
 * или убрать сохранение.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowLeft,
  Bot,
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  NotebookPen,
  PenLine,
  Phone,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import {
  EmptyState,
  ErrorBlock,
  KpiCard,
  LoadingBlock,
  SectionHeader,
  useLiveTab,
  type TabProps,
} from '@/components/platform/common'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useToast } from '@/hooks/use-toast'
import { aiFetch } from '@/components/platform/ai-shared'
import { gigaModelLabel } from '@/lib/ai/models'
import { AI_ENGINE_LABELS } from '@/lib/ai/rights'

interface FavoriteDTO {
  id: string
  key: string
  query: string
  rank: number
  title: string
  route: string
  rate: string
  date: string
  company: string
  contact: string
  note: string
  engine: string | null
  createdAt: string
}

/** сохранённый ответ агента (AiSavedMessage) */
interface SavedMessageDTO {
  id: string
  messageId: string | null
  question: string
  answer: string
  modelKey: string | null
  engine: string | null
  createdAt: string
}

/** своя запись человека (AiUserNote) — без нейросети */
interface UserNoteDTO {
  id: string
  userId: string
  title: string
  body: string
  createdAt: string
}

const MONTHS_RU = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
]
const WEEKDAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function fmtDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function fmtDayLong(key: string): string {
  const d = new Date(`${key}T00:00:00`)
  if (Number.isNaN(d.getTime())) return key
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'long' })
}

/** ключ дня «ГГГГ-ММ-ДД» — по местным часам браузера */
function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Телефон из свободного контакта: «Иван, +7 900 000-00-00» → tel:+79000000000 */
function phoneHref(contact: string): string | null {
  const match = contact.match(/\+?\d[\d\s\-()]{8,}\d/)
  if (!match) return null
  const digits = match[0].replace(/[^\d+]/g, '')
  return digits.replace(/\D/g, '').length >= 10 ? `tel:${digits}` : null
}

function favoriteText(f: FavoriteDTO): string {
  return [
    f.title,
    f.route && `Маршрут: ${f.route}`,
    f.rate && `Ставка: ${f.rate}`,
    f.date && `Дата: ${f.date}`,
    f.company && `Компания: ${f.company}`,
    f.contact && `Контакт: ${f.contact}`,
    f.note && `Примечание: ${f.note}`,
    f.query && `Запрос: ${f.query}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function savedText(s: SavedMessageDTO): string {
  return [s.question && `Вопрос: ${s.question}`, `Ответ: ${s.answer}`].filter(Boolean).join('\n\n')
}

function userNoteText(n: UserNoteDTO): string {
  return [n.title, n.body].filter(Boolean).join('\n\n')
}

export default function FavoritesTab({ onNavigate, liveTick }: TabProps) {
  const { toast } = useToast()
  const [items, setItems] = useState<FavoriteDTO[] | null>(null)
  const [answers, setAnswers] = useState<SavedMessageDTO[] | null>(null)
  const [myNotes, setMyNotes] = useState<UserNoteDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // календарь: показываемый месяц (первое число) и выбранный день
  const [month, setMonth] = useState<Date>(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [selectedDay, setSelectedDay] = useState<string>(() => dayKey(new Date()))
  // «за день» ↔ «всё» — переключатель под календарём
  const [showAll, setShowAll] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [favRes, ansRes, notesRes] = await Promise.all([
        aiFetch('/api/ai/favorites'),
        aiFetch('/api/ai/saved-messages'),
        aiFetch('/api/ai/user-notes'),
      ])
      const favJson = await favRes.json().catch(() => ({}))
      if (!favRes.ok) throw new Error(favJson?.error ?? `HTTP ${favRes.status}`)
      const ansJson = await ansRes.json().catch(() => ({}))
      if (!ansRes.ok) throw new Error(ansJson?.error ?? `HTTP ${ansRes.status}`)
      const notesJson = await notesRes.json().catch(() => ({}))
      if (!notesRes.ok) throw new Error(notesJson?.error ?? `HTTP ${notesRes.status}`)
      setItems(Array.isArray(favJson?.favorites) ? (favJson.favorites as FavoriteDTO[]) : [])
      setAnswers(Array.isArray(ansJson?.messages) ? (ansJson.messages as SavedMessageDTO[]) : [])
      setMyNotes(Array.isArray(notesJson?.notes) ? (notesJson.notes as UserNoteDTO[]) : [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // живое окно: избранное и сохранённые ответы обновляются сами — общий «пульс»
  // платформы (события WS + такт page.tsx) и страховочный интервал; тихо, на месте
  useLiveTab(load, liveTick, 20_000)

  // ——— свои записи человека: что важно, логист пишет сам ———
  const [noteFormOpen, setNoteFormOpen] = useState(false)
  const [noteFormId, setNoteFormId] = useState<string | null>(null)
  const [noteFormTitle, setNoteFormTitle] = useState('')
  const [noteFormBody, setNoteFormBody] = useState('')

  const openNoteForm = useCallback(() => {
    setNoteFormId(null)
    setNoteFormTitle('')
    setNoteFormBody('')
    setNoteFormOpen(true)
  }, [])

  const openNoteEdit = useCallback((n: UserNoteDTO) => {
    setNoteFormId(n.id)
    setNoteFormTitle(n.title)
    setNoteFormBody(n.body)
    setNoteFormOpen(true)
  }, [])

  const saveMyNote = useCallback(async () => {
    const title = noteFormTitle.trim()
    if (!title) {
      toast({ title: 'Укажите заголовок записи', variant: 'destructive' })
      return
    }
    const body = noteFormBody.trim()
    const id = noteFormId
    setBusy(id ?? 'user-note')
    try {
      const res = await aiFetch('/api/ai/user-notes', {
        method: id ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(id ? { id, title, body } : { title, body }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      const note = json.note as UserNoteDTO
      setMyNotes((prev) =>
        id ? (prev ? prev.map((n) => (n.id === id ? note : n)) : prev) : [note, ...(prev ?? [])],
      )
      toast({ title: id ? 'Запись поправлена' : 'Записано в избранное', description: title })
      // показать день, куда легла запись
      const at = new Date(note.createdAt)
      setMonth(new Date(at.getFullYear(), at.getMonth(), 1))
      setSelectedDay(dayKey(at))
      setShowAll(false)
      setNoteFormOpen(false)
      setNoteFormId(null)
      setNoteFormTitle('')
      setNoteFormBody('')
    } catch (e) {
      toast({
        title: 'Не удалось сохранить запись',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      })
    } finally {
      setBusy(null)
    }
  }, [noteFormBody, noteFormId, noteFormTitle, toast])

  const removeMyNote = useCallback(
    async (id: string) => {
      setBusy(id)
      try {
        const res = await aiFetch(`/api/ai/user-notes?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
        setMyNotes((prev) => (prev ? prev.filter((n) => n.id !== id) : prev))
        toast({ title: 'Запись убрана' })
      } catch (e) {
        toast({
          title: 'Не удалось убрать запись',
          description: e instanceof Error ? e.message : String(e),
          variant: 'destructive',
        })
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  // ——— заметка человека по варианту (рабочая память: договорились, спросить) ———
  const [noteEditId, setNoteEditId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')

  const saveNote = useCallback(
    async (id: string, note: string) => {
      setBusy(id)
      try {
        const res = await aiFetch(`/api/ai/favorites`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, note }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
        setItems((prev) => (prev ? prev.map((f) => (f.id === id ? { ...f, note } : f)) : prev))
        toast({ title: note ? 'Заметка сохранена' : 'Заметка снята' })
      } catch (e) {
        toast({
          title: 'Не удалось сохранить заметку',
          description: e instanceof Error ? e.message : String(e),
          variant: 'destructive',
        })
      } finally {
        setNoteEditId(null)
        setBusy(null)
      }
    },
    [toast],
  )

  const removeFavorite = useCallback(
    async (id: string) => {
      setBusy(id)
      try {
        const res = await aiFetch(`/api/ai/favorites?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
        setItems((prev) => (prev ? prev.filter((f) => f.id !== id) : prev))
        toast({ title: 'Убрано из избранного' })
      } catch (e) {
        toast({
          title: 'Не удалось убрать',
          description: e instanceof Error ? e.message : String(e),
          variant: 'destructive',
        })
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  const removeAnswer = useCallback(
    async (id: string) => {
      setBusy(id)
      try {
        const res = await aiFetch(`/api/ai/saved-messages?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
        setAnswers((prev) => (prev ? prev.filter((s) => s.id !== id) : prev))
        toast({ title: 'Сохранённый ответ убран' })
      } catch (e) {
        toast({
          title: 'Не удалось убрать',
          description: e instanceof Error ? e.message : String(e),
          variant: 'destructive',
        })
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )

  const copy = useCallback(
    async (text: string, title: string) => {
      try {
        await navigator.clipboard.writeText(text)
        toast({ title: 'Скопировано', description: title })
      } catch {
        toast({ title: 'Браузер не дал доступ к буферу', variant: 'destructive' })
      }
    },
    [toast],
  )

  // ——— календарь: всё сохранённое по дням ———
  const byDay = useMemo(() => {
    const map = new Map<string, { offers: FavoriteDTO[]; answers: SavedMessageDTO[]; notes: UserNoteDTO[] }>()
    const put = (key: string) => {
      let cell = map.get(key)
      if (!cell) {
        cell = { offers: [], answers: [], notes: [] }
        map.set(key, cell)
      }
      return cell
    }
    for (const n of myNotes ?? []) {
      const key = dayKey(new Date(n.createdAt))
      put(key).notes.push(n)
    }
    for (const f of items ?? []) {
      const key = dayKey(new Date(f.createdAt))
      put(key).offers.push(f)
    }
    for (const s of answers ?? []) {
      const key = dayKey(new Date(s.createdAt))
      put(key).answers.push(s)
    }
    for (const cell of map.values()) {
      // внутри дня — от старого к новому, как в ленте чата
      cell.offers.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      cell.answers.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      cell.notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    }
    return map
  }, [items, answers, myNotes])

  /** дни месяца: 6 недель от понедельника — чтобы сетка была ровной */
  const grid = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1)
    const shift = (first.getDay() + 6) % 7 // Пн=0 … Вс=6
    const start = new Date(first)
    start.setDate(start.getDate() - shift)
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start)
      d.setDate(d.getDate() + i)
      return d
    })
  }, [month])

  const shiftMonth = useCallback((delta: number) => {
    setMonth((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth() + delta, 1)
      return next
    })
    setShowAll(false)
  }, [])

  const goToday = useCallback(() => {
    const now = new Date()
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1))
    setSelectedDay(dayKey(now))
    setShowAll(false)
  }, [])

  const selectDay = useCallback((key: string) => {
    setSelectedDay(key)
    setShowAll(false)
  }, [])

  const kpi = useMemo(() => {
    const offers = items ?? []
    const saved = answers ?? []
    const notes = myNotes ?? []
    return {
      total: offers.length + saved.length + notes.length,
      notes: notes.length,
      answers: saved.length,
      offers: offers.length,
    }
  }, [items, answers, myNotes])

  const todayKey = dayKey(new Date())
  const dayCell = byDay.get(selectedDay)
  const dayOffers = dayCell?.offers ?? []
  const dayAnswers = dayCell?.answers ?? []
  const dayNotes = dayCell?.notes ?? []
  const listTitle = showAll ? 'Все сохранения' : fmtDayLong(selectedDay)

  // при «всё»: сначала новые дни
  const allDays = useMemo(() => {
    return [...byDay.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, cell]) => ({ key, cell }))
  }, [byDay])

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="ИИ-помощник"
        tone="amber"
        title="Избранное"
        desc={(
          <div className="space-y-1.5">
            <span className="block">Календарь рабочего дня: что дал ИИ-помощник и что вы записали сами. Клик по дню открывает сохранённое за него.</span>
            <span className="block">Кнопка «Записать» добавляет свою карточку — контакт, договорённость, напоминание. У вариантов можно позвонить и скопировать карточку.</span>
          </div>
        )}
      >
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="h-9" onClick={openNoteForm}>
            <NotebookPen aria-hidden className="mr-1 h-3.5 w-3.5" />
            Записать
          </Button>
          <Button size="sm" variant="outline" className="h-9" onClick={() => onNavigate('ai')}>
            <ArrowLeft aria-hidden className="mr-1 h-3.5 w-3.5" />
            К ИИ-помощнику
          </Button>
        </div>
      </SectionHeader>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard icon={<Star className="h-5 w-5" aria-hidden />} label="Сохранено всего" value={kpi.total} tone="violet" />
        <KpiCard icon={<NotebookPen className="h-5 w-5" aria-hidden />} label="Мои записи" value={kpi.notes} tone="blue" />
        <KpiCard icon={<Bot className="h-5 w-5" aria-hidden />} label="Ответов агента" value={kpi.answers} tone="navy" />
        <KpiCard icon={<Building2 className="h-5 w-5" aria-hidden />} label="Вариантов" value={kpi.offers} tone="green" />
      </div>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}
      {items === null && answers === null && myNotes === null && !error && <LoadingBlock label="Загружаем избранное…" />}

      {items !== null && answers !== null && myNotes !== null && (
        <div className="space-y-5">
          {/* ——— календарь сохранённого ——— */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 w-9 p-0"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Предыдущий месяц"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden />
                  </Button>
                  <div className="min-w-[10.5rem] text-center font-semibold text-slate-900">
                    {MONTHS_RU[month.getMonth()]} {month.getFullYear()}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 w-9 p-0"
                    onClick={() => shiftMonth(1)}
                    aria-label="Следующий месяц"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
                <Button variant="outline" size="sm" className="h-9" onClick={goToday}>
                  <CalendarDays aria-hidden className="mr-1 h-3.5 w-3.5" />
                  Сегодня
                </Button>
                <div className="ml-auto flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-sky-500" aria-hidden />
                    мои записи
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-violet-500" aria-hidden />
                    варианты
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-zinc-700" aria-hidden />
                    ответы агента
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`Календарь сохранённого: ${MONTHS_RU[month.getMonth()]}`}>
                {WEEKDAYS_RU.map((wd) => (
                  <div key={wd} className="py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    {wd}
                  </div>
                ))}
                {grid.map((d) => {
                  const key = dayKey(d)
                  const inMonth = d.getMonth() === month.getMonth()
                  const cell = byDay.get(key)
                  const offersN = cell?.offers.length ?? 0
                  const answersN = cell?.answers.length ?? 0
                  const notesN = cell?.notes.length ?? 0
                  const has = offersN + answersN + notesN > 0
                  const isToday = key === todayKey
                  const isSel = key === selectedDay && !showAll
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => selectDay(key)}
                      aria-label={`${d.getDate()} ${MONTHS_RU[d.getMonth()]}${has ? ` — сохранений: ${offersN + answersN + notesN}` : ''}`}
                      aria-pressed={isSel}
                      className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg border text-sm transition-colors ${
                        isSel
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : has
                            ? 'border-slate-300 bg-white text-slate-900 hover:border-slate-500'
                            : 'border-transparent text-slate-400 hover:bg-slate-100'
                      } ${!inMonth ? 'opacity-35' : ''}`}
                    >
                      <span className={`leading-none ${isToday && !isSel ? 'font-bold text-slate-900' : ''}`}>
                        {d.getDate()}
                        {isToday && !isSel && <span className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-violet-600 align-baseline" aria-hidden />}
                      </span>
                      {has && (
                        <span className="mt-1 flex items-center gap-1" aria-hidden>
                          {notesN > 0 && <span className="inline-block h-1.5 w-1.5 rounded-full bg-sky-500" />}
                          {offersN > 0 && <span className="inline-block h-1.5 w-1.5 rounded-full bg-violet-500" />}
                          {answersN > 0 && <span className="inline-block h-1.5 w-1.5 rounded-full bg-zinc-600" />}
                          <span className="text-[10px] leading-none">{offersN + answersN + notesN}</span>
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          {/* ——— сохранённое за выбранный день (или всё) ——— */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{listTitle}</h3>
              {!showAll && (
                <Badge variant="outline" className="border-slate-300 font-normal text-slate-500">
                  {dayOffers.length + dayAnswers.length + dayNotes.length} шт.
                </Badge>
              )}
              <Button
                variant={showAll ? 'default' : 'outline'}
                size="sm"
                className="h-9"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? 'Показать выбранный день' : 'Показать все сохранения'}
              </Button>
              <Button size="sm" className="ml-auto h-9" onClick={openNoteForm}>
                <NotebookPen aria-hidden className="mr-1 h-3.5 w-3.5" />
                Записать
              </Button>
            </div>

            {/* ——— форма своей записи: контакт, договорённость, напоминание ——— */}
            {noteFormOpen && (
              <Card className="border-sky-200 shadow-sm">
                <CardContent className="space-y-2.5 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <NotebookPen className="h-4 w-4 text-sky-600" aria-hidden />
                    {noteFormId ? 'Поправить запись' : 'Новая запись'}
                    <span className="ml-auto text-[11px] font-normal text-slate-400">{fmtDayLong(dayKey(new Date()))}</span>
                  </div>
                  <Input
                    value={noteFormTitle}
                    onChange={(e) => setNoteFormTitle(e.target.value)}
                    maxLength={300}
                    placeholder="Заголовок — с чего начинается запись: «Позвонить Гущину по арматуре»"
                    aria-label="Заголовок записи"
                    className="h-9"
                  />
                  <textarea
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition-colors focus:border-sky-400"
                    rows={4}
                    maxLength={20000}
                    placeholder="Текст записи: контакт, договорились, спросить, что важно не забыть…"
                    value={noteFormBody}
                    onChange={(e) => setNoteFormBody(e.target.value)}
                    aria-label="Текст записи"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="h-9" disabled={busy === (noteFormId ?? 'user-note')} onClick={() => void saveMyNote()}>
                      {busy === (noteFormId ?? 'user-note')
                        ? <Loader2 aria-hidden className="mr-1 h-3.5 w-3.5 animate-spin" />
                        : <NotebookPen aria-hidden className="mr-1 h-3.5 w-3.5" />}
                      {noteFormId ? 'Сохранить правку' : 'Записать'}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-9 text-slate-500" onClick={() => setNoteFormOpen(false)}>
                      <X aria-hidden className="mr-1 h-3.5 w-3.5" />
                      Отмена
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {!showAll && dayOffers.length === 0 && dayAnswers.length === 0 && dayNotes.length === 0 && (
              <EmptyState
                icon={<CalendarDays className="h-10 w-10" aria-hidden />}
                title="В этот день ничего нет"
                hint="Нажмите «Записать» — своя карточка появится в этот день. Или в чате ИИ-помощника сохраните ответ кнопкой «В избранное»; дни с сохранениями помечены точками."
              />
            )}

            {showAll ? (
              allDays.length === 0 ? (
                <EmptyState
                  icon={<Star className="h-10 w-10" aria-hidden />}
                  title="Пока пусто"
                  hint="Нажмите «Записать» — своя карточка попадёт в календарь. Или сохраните ответ ИИ-помощника кнопкой «В избранное»."
                />
              ) : (
                <div className="space-y-5">
                  {allDays.map(({ key, cell }) => (
                    <div key={key} className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-slate-200 pb-1">
                        <h4 className="text-sm font-semibold text-slate-700">{fmtDayLong(key)}</h4>
                        <Badge variant="outline" className="border-slate-300 font-normal text-slate-500">
                          {cell.offers.length + cell.answers.length + cell.notes.length} шт.
                        </Badge>
                      </div>
                      <DayList
                        offers={cell.offers}
                        answers={cell.answers}
                        notes={cell.notes}
                        busy={busy}
                        onCopy={copy}
                        onRemoveFavorite={(id) => void removeFavorite(id)}
                        onRemoveAnswer={(id) => void removeAnswer(id)}
                        onRemoveNote={(id) => void removeMyNote(id)}
                        onEditNote={(n) => openNoteEdit(n)}
                        noteEditId={noteEditId}
                        noteDraft={noteDraft}
                        onNoteDraft={setNoteDraft}
                        onNoteEdit={(id, draft) => { setNoteEditId(id); setNoteDraft(draft) }}
                        onSaveNote={(id, note) => void saveNote(id, note)}
                      />
                    </div>
                  ))}
                </div>
              )
            ) : (
              <DayList
                offers={dayOffers}
                answers={dayAnswers}
                notes={dayNotes}
                busy={busy}
                onCopy={copy}
                onRemoveFavorite={(id) => void removeFavorite(id)}
                onRemoveAnswer={(id) => void removeAnswer(id)}
                onRemoveNote={(id) => void removeMyNote(id)}
                onEditNote={(n) => openNoteEdit(n)}
                noteEditId={noteEditId}
                noteDraft={noteDraft}
                onNoteDraft={setNoteDraft}
                onNoteEdit={(id, draft) => { setNoteEditId(id); setNoteDraft(draft) }}
                onSaveNote={(id, note) => void saveNote(id, note)}
              />
            )}
          </div>

          {kpi.total === 0 && (
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={openNoteForm}>
                <NotebookPen aria-hidden className="mr-1 h-3.5 w-3.5" />
                Записать в избранное
              </Button>
              <Button variant="outline" onClick={() => onNavigate('ai')}>
                Открыть ИИ-помощник
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** содержимое одного дня: свои записи, карточки вариантов и сохранённые ответы агента */
function DayList({ offers, answers, notes, busy, onCopy, onRemoveFavorite, onRemoveAnswer, onRemoveNote, onEditNote, noteEditId, noteDraft, onNoteDraft, onNoteEdit, onSaveNote }: {
  offers: FavoriteDTO[]
  answers: SavedMessageDTO[]
  notes: UserNoteDTO[]
  busy: string | null
  onCopy: (text: string, title: string) => void
  onRemoveFavorite: (id: string) => void
  onRemoveAnswer: (id: string) => void
  onRemoveNote: (id: string) => void
  onEditNote: (n: UserNoteDTO) => void
  /** заметка человека по варианту: редактирование на месте */
  noteEditId: string | null
  noteDraft: string
  onNoteDraft: (text: string) => void
  onNoteEdit: (id: string | null, draft: string) => void
  onSaveNote: (id: string, note: string) => void
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {notes.map((n) => (
        <Card key={n.id} className="border-sky-200 bg-sky-50/40 shadow-sm">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-600 text-white">
                <NotebookPen className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 font-semibold leading-snug text-slate-900">{n.title}</div>
              <div className="shrink-0 text-[11px] text-slate-400">{fmtDate(n.createdAt)}</div>
            </div>

            {n.body && (
              <div className="whitespace-pre-wrap break-words rounded-lg border border-sky-100 bg-white px-3 py-2 text-sm text-slate-800">
                {n.body}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                onClick={() => onEditNote(n)}
              >
                <PenLine aria-hidden className="mr-1 h-3.5 w-3.5" />
                Поправить
              </Button>
              <Button size="sm" variant="outline" className="h-9" onClick={() => onCopy(userNoteText(n), n.title)}>
                <Copy aria-hidden className="mr-1 h-3.5 w-3.5" />
                Скопировать
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-9 text-slate-500 hover:text-red-600"
                    disabled={busy === n.id}
                  >
                    {busy === n.id ? (
                      <Loader2 aria-hidden className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 aria-hidden className="mr-1 h-3.5 w-3.5" />
                    )}
                    Убрать
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Убрать запись?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Запись «{n.title}» исчезнет из календаря избранного безвозвратно.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Отмена</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onRemoveNote(n.id)}>Убрать</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardContent>
        </Card>
      ))}

      {offers.map((f) => {
        const tel = phoneHref(f.contact)
        return (
          <Card key={f.id} className="border-slate-200 shadow-sm">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full bg-violet-50 px-2 text-xs font-bold text-violet-700">
                  #{f.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold leading-snug text-slate-900">{f.title}</div>
                  {f.route && <div className="mt-0.5 text-sm text-slate-600">{f.route}</div>}
                </div>
                <div className="shrink-0 text-right">
                  {f.rate && <div className="text-lg font-bold text-emerald-700">{f.rate}</div>}
                  <div className="text-[11px] text-slate-400">{fmtDate(f.createdAt)}</div>
                </div>
              </div>

              {(f.date || f.company || f.contact || f.engine) && (
                <div className="flex flex-wrap gap-1.5">
                  {f.date && (
                    <Badge variant="outline" className="gap-1 border-slate-300 font-normal text-slate-600">
                      <CalendarDays className="h-3 w-3" aria-hidden />
                      {f.date}
                    </Badge>
                  )}
                  {f.company && (
                    <Badge variant="outline" className="gap-1 border-slate-300 font-normal text-slate-600">
                      <Building2 className="h-3 w-3" aria-hidden />
                      {f.company}
                    </Badge>
                  )}
                  {f.contact && (
                    <Badge variant="outline" className="gap-1 border-slate-300 font-normal text-slate-600">
                      <Phone className="h-3 w-3" aria-hidden />
                      {f.contact}
                    </Badge>
                  )}
                  {f.engine && (
                    <Badge variant="outline" className="border-slate-300 font-normal text-slate-500">
                      {f.engine}
                    </Badge>
                  )}
                </div>
              )}

              {noteEditId === f.id ? (
                <div className="space-y-1.5">
                  <textarea
                    className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-amber-400"
                    rows={3}
                    maxLength={2000}
                    placeholder="Заметка по варианту: договорились, спросить, куда звонить…"
                    value={noteDraft}
                    onChange={(e) => onNoteDraft(e.target.value)}
                    aria-label="Текст заметки"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" className="h-8" disabled={busy === f.id} onClick={() => onSaveNote(f.id, noteDraft.trim())}>
                      {busy === f.id ? <Loader2 aria-hidden className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                      Сохранить
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 text-slate-500" onClick={() => onNoteEdit(null, '')}>
                      Отмена
                    </Button>
                    {f.note && (
                      <Button
                        size="sm" variant="ghost"
                        className="h-8 text-slate-400 hover:text-red-600"
                        disabled={busy === f.id}
                        onClick={() => onSaveNote(f.id, '')}
                        title="Снять заметку"
                      >
                        Снять заметку
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {f.note && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      {f.note}
                    </div>
                  )}
                  <button
                    type="button"
                    className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-amber-50 hover:text-amber-800"
                    onClick={() => onNoteEdit(f.id, f.note)}
                    aria-label={f.note ? 'Редактировать заметку' : 'Добавить заметку'}
                    title={f.note ? 'Редактировать заметку' : 'Добавить заметку по варианту'}
                  >
                    <NotebookPen className="h-3.5 w-3.5" aria-hidden />
                    {f.note ? 'Изменить заметку' : 'Заметка'}
                  </button>
                </>
              )}

              {f.query && (
                <div className="text-xs text-slate-500">
                  <span className="font-medium text-slate-600">Запрос:</span> {f.query}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                {tel && (
                  <Button size="sm" className="h-9" onClick={() => { window.location.href = tel }}>
                    <Phone aria-hidden className="mr-1 h-3.5 w-3.5" />
                    Позвонить
                  </Button>
                )}
                <Button size="sm" variant="outline" className="h-9" onClick={() => onCopy(favoriteText(f), f.title)}>
                  <Copy aria-hidden className="mr-1 h-3.5 w-3.5" />
                  Скопировать
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto h-9 text-slate-500 hover:text-red-600"
                      disabled={busy === f.id}
                    >
                      {busy === f.id ? (
                        <Loader2 aria-hidden className="mr-1 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 aria-hidden className="mr-1 h-3.5 w-3.5" />
                      )}
                      Убрать
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Убрать вариант из избранного?</AlertDialogTitle>
                      <AlertDialogDescription>
                        «{f.title}» и переговоры по нему будут удалены. Сохранённые ответы агента не изменятся.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Отмена</AlertDialogCancel>
                      <AlertDialogAction onClick={() => onRemoveFavorite(f.id)}>Убрать</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </CardContent>
          </Card>
        )
      })}

      {answers.map((s) => (
        <Card key={s.id} className="border-zinc-300 bg-zinc-50 shadow-sm">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white">
                <Bot className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1 font-semibold leading-snug text-slate-900">Ответ агента</div>
              <div className="shrink-0 text-[11px] text-slate-400">{fmtDate(s.createdAt)}</div>
            </div>

            {s.question && (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                <span className="font-medium text-slate-700">Вопрос:</span>{' '}
                <span className="text-slate-600">{s.question}</span>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto rounded-lg border border-zinc-200 bg-white px-3 py-2">
              <div className="markdown-view text-sm text-slate-800">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{s.answer}</ReactMarkdown>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {s.modelKey && (
                <Badge variant="outline" className="border-zinc-300 font-normal text-slate-600">
                  {gigaModelLabel(s.modelKey)}
                </Badge>
              )}
              {s.engine && (
                <Badge variant="outline" className="border-zinc-300 font-normal text-slate-500">
                  {AI_ENGINE_LABELS[s.engine] ?? s.engine}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" className="h-9" onClick={() => onCopy(savedText(s), 'Ответ агента')}>
                <Copy aria-hidden className="mr-1 h-3.5 w-3.5" />
                Скопировать
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-9 text-slate-500 hover:text-red-600"
                    disabled={busy === s.id}
                  >
                    {busy === s.id ? (
                      <Loader2 aria-hidden className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 aria-hidden className="mr-1 h-3.5 w-3.5" />
                    )}
                    Убрать
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Убрать сохранённый ответ?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Ответ исчезнет из календаря избранного. Сама переписка в чате ИИ-помощника останется.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Отмена</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onRemoveAnswer(s.id)}>Убрать</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
