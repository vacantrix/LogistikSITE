'use client'

/**
 * «Журнал платформы» — единый раздел: события для человека и тех-консоль
 * для разработчика, в одном месте (бывшие «Журнал событий» и «Логи платформы»).
 *
 * Два вида, переключение в шапке раздела:
 *  — «События» — каждое событие показывает, кто его сделал, что произошло,
 *    когда и с каким объектом:
 *      · действия всех пользователей единой платформы: площадка (привлечённый
 *        транспорт) и диспетчерская (собственный транспорт) — с пометкой источника;
 *      · входы и попытки входа (неудачные — предупреждением);
 *      · клики и переходы человека в интерфейсе — русскими словами;
 *      · заявки, ставки, документы, рейсы, справочники, контакты, ИИ, служебное;
 *      · предупреждения и ошибки сервера и интерфейса со стеком в подробностях;
 *      · фильтры «кто действует»: вид участника (сотрудник, перевозчик,
 *        водитель, нейросеть, интеграция, система) и конкретный профиль.
 *  — «Тех-консоль» — как работает код: каждый вызов точно — кем открыт
 *    (человек из вкладки, платформа, нейросеть, внешняя система), метод,
 *    путь, код ответа, длительность и полные параметры (секреты замазаны).
 *
 * Обе ленты живые: автообновление (события — по «пульсу» платформы каждые
 * 15 с, консоль — каждые 5 с) плюс догрузка по liveTick шины WS.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertCircle, Bot, Car, ChevronDown, Hourglass, Info, KeyRound,
  MousePointerClick, Radio, Server, Terminal, Timer, TimerReset, TriangleAlert,
  Truck, Users, Webhook, type LucideIcon,
} from 'lucide-react'
import {
  EmptyState, ErrorBlock, LoadingBlock, SectionHeader, StatusDot, type TabProps,
} from '@/components/platform/common'
import { IoButtons } from '@/components/platform/io-buttons'
import {
  LEVEL_META, TECH_KIND_META, actorInitials, actorLabel, contourLabel, fmtLogClock, fmtLogTime, typeLabelOf,
} from '@/components/platform/log-meta'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { ACTOR_KINDS, ACTOR_KIND_META, actorKindOf, type ActorKind } from '@/lib/log-actor'
import { fmtDateTime } from '@/lib/status'
import type {
  PlatformLogDTO, PlatformLogLevel, PlatformLogEntryDTO, JournalProfileDTO,
  TechLogDTO, TechLogEntryDTO, TechLogKind,
} from '@/lib/types'

type JournalView = 'events' | 'console'

export default function JournalTab({ liveTick }: TabProps) {
  const [view, setView] = useState<JournalView>('events')
  return (
    <div>
      <SectionHeader
        eyebrow="Функции"
        tone="amber"
        title="Журнал платформы"
        desc="В данном разделе вы можете просмотреть единый журнал платформы. Вид «События» показывает простыми словами, кем сделано, что и когда — заявки, рейсы, документы, справочники, ИИ, входы, клики и переходы; вы можете отфильтровать по участникам и конкретному профилю. Вид «Тех-консоль» покажет каждый вызов точно: кем открыт, метод, путь, код ответа, длительность и полные параметры с замазанными секретами. Обе ленты обновляются сами."
      >
        <Tabs value={view} onValueChange={(v) => setView(v as JournalView)}>
          <TabsList className="bg-slate-100 p-1" aria-label="Вид журнала">
            <TabsTrigger value="events" className="gap-1.5 data-[state=active]:bg-white">
              <Info className="h-4 w-4" aria-hidden />
              События
            </TabsTrigger>
            <TabsTrigger value="console" className="gap-1.5 data-[state=active]:bg-white">
              <Terminal className="h-4 w-4" aria-hidden />
              Тех-консоль
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </SectionHeader>
      {view === 'events'
        ? <EventsPanel liveTick={liveTick} />
        : <ConsolePanel liveTick={liveTick} />}
    </div>
  )
}

// ==================== Вид «События» ====================

type LevelTab = 'ALL' | PlatformLogLevel

/** Иконка вида участника — на чипах фильтра «кто действует» */
const KIND_ICON: Record<ActorKind, LucideIcon> = {
  human: Users,
  carrier: Truck,
  driver: Car,
  ai: Bot,
  integration: Webhook,
  system: Server,
}

/** Значение «все участники» в списке профилей */
const PROFILE_ALL = '__all__'

/** Заголовок дня: «Сегодня», «Вчера» или дата */
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(Date.now() - 24 * 3600_000)
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(d, today)) return 'Сегодня'
  if (same(d, yesterday)) return 'Вчера'
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

function EventsPanel({ liveTick }: { liveTick: number }) {
  const [data, setData] = useState<PlatformLogDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [level, setLevel] = useState<LevelTab>('ALL')
  const [q, setQ] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // клики в интерфейсе показываются по умолчанию (переключатель в панели фильтров)
  const [showClicks, setShowClicks] = useState(true)
  // «кто действует»: вид участника (серверный фильтр — глубокая история) и
  // конкретный профиль (сотрудник, перевозчик, водитель)
  const [kind, setKind] = useState<ActorKind | 'all'>('all')
  const [profileKey, setProfileKey] = useState<string | null>(null)

  const profiles = useMemo(() => data?.profiles ?? [], [data])
  const selectedProfile = useMemo(
    () => profiles.find((p) => p.key === profileKey) ?? null,
    [profiles, profileKey],
  )

  // загрузка ленты (живой журнал: обновляется по liveTick шины WS и страховочным интервалом).
  // Цепочка промисов, как в колокольчике уведомлений — колбэк после ответа, без каскадных рендеров.
  // Фильтры «кто действует» передаются на сервер: по виду участника и профилю
  // собирается вся история, а не только последние показанные записи
  const load = useCallback(() => {
    return api.platformLog({
      limit: 300,
      kind: kind === 'all' ? undefined : kind,
      actorLogin: selectedProfile?.login ?? undefined,
      actorName: selectedProfile?.name ?? undefined,
    })
      .then((res) => { setData(res); setError(null) })
      .catch((e) => setError(e instanceof Error ? e.message : 'Неизвестная ошибка'))
  }, [kind, selectedProfile])

  // текущая загрузка для «пульса» шины: смена фильтра не должна вызывать лишний запрос
  const loadRef = useRef(load)
  useEffect(() => { loadRef.current = load })

  // первичная загрузка + смена фильтров («кто действует» передаётся на сервер)
  useEffect(() => { void load() }, [load])
  // догрузка по live-событиям шины и общему «пульсу» платформы (page.tsx, каждые 15 с) —
  // локальный интервал больше не нужен: один источник такта
  useEffect(() => { if (liveTick > 0) void loadRef.current() }, [liveTick])

  const entries = data?.entries ?? []
  const clickCount = useMemo(() => entries.filter((e) => e.type === 'UI_CLICK').length, [entries])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return entries.filter((e) => {
      // переключатель «клики» + таб уровня + поиск по всем полям записи
      if (!showClicks && e.type === 'UI_CLICK') return false
      if (level !== 'ALL' && e.level !== level) return false
      if (!needle) return true
      return [e.message, e.type, e.source, e.actorName, e.actorLogin, e.carrierName, e.requestNumber, e.ip, e.objectType]
        .some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [entries, q, level, showClicks])

  const tabCounts = useMemo(() => {
    const counts: Record<LevelTab, number> = { ALL: entries.length, INFO: 0, WARN: 0, ERROR: 0 }
    for (const e of entries) counts[e.level] += 1
    return counts
  }, [entries])

  const stats = data?.stats

  // группировка по дням: заголовок дня перед первой записью этого дня
  const rowsWithDays = useMemo(() => {
    const out: { e: PlatformLogEntryDTO; day: string | null }[] = []
    let lastDay = ''
    for (const e of filtered) {
      const day = dayLabel(e.createdAt)
      out.push({ e, day: day !== lastDay ? day : null })
      lastDay = day
    }
    return out
  }, [filtered])

  const filtersActive = kind !== 'all' || profileKey !== null

  return (
    <div className="space-y-4">
      {data === null && !error && <LoadingBlock label="Загружаем события…" />}
      {error && <ErrorBlock message={error} onRetry={() => { setError(null); void load() }} />}

      {data !== null && !error && (
        <div className="space-y-4">
          {/* строка инструментов вида: счётчик + выгрузка журнала */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="border-slate-200 bg-white text-slate-600">
              Записей: {filtered.length}{filtered.length !== entries.length ? ` из ${entries.length}` : ''}
            </Badge>
            {/* выгрузка журнала: с текущими фильтрами «кто действует» и уровня */}
            <IoButtons
              dataset="journal"
              label="Выгрузить журнал"
              params={{
                level: level === 'ALL' ? '' : level,
                actorLogin: selectedProfile?.login ?? '',
                actorName: selectedProfile?.name ?? '',
              }}
            />
          </div>

          {/* Сводка за сутки */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-sky-50 text-sky-600">
                  <Info className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{stats?.counts24h.INFO ?? 0}</div>
                <div className="text-sm font-medium text-slate-700">Событий за 24 часа</div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <KeyRound className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{(stats?.logins24h.success ?? 0) + (stats?.logins24h.failed ?? 0)}</div>
                <div className="text-sm font-medium text-slate-700">Попыток входа за 24 часа</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Успешных: {stats?.logins24h.success ?? 0} · отклонённых: {stats?.logins24h.failed ?? 0}
                </div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                  <AlertCircle className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{stats?.counts24h.WARN ?? 0}</div>
                <div className="text-sm font-medium text-slate-700">Предупреждений за 24 часа</div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  <TimerReset className="h-5 w-5" aria-hidden />
                </div>
                <div className="truncate text-lg font-bold leading-tight text-slate-900">
                  {stats?.lastErrorAt ? fmtDateTime(stats.lastErrorAt) : 'Нет'}
                </div>
                <div className="text-sm font-medium text-slate-700">Последняя ошибка</div>
                {stats?.lastErrorMessage && (
                  <div className="mt-1 truncate text-xs text-muted-foreground" title={stats.lastErrorMessage}>{stats.lastErrorMessage}</div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Табы уровней + фильтры «кто действует» + поиск */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="space-y-3 p-4">
              <Tabs value={level} onValueChange={(v) => setLevel(v as LevelTab)}>
                <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
                  <TabsTrigger value="ALL" className="gap-1.5 data-[state=active]:bg-white">
                    Все записи
                    <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{tabCounts.ALL}</Badge>
                  </TabsTrigger>
                  {(['INFO', 'WARN', 'ERROR'] as PlatformLogLevel[]).map((lv) => {
                    const meta = LEVEL_META[lv]
                    return (
                      <TabsTrigger key={lv} value={lv} className="gap-1.5 data-[state=active]:bg-white">
                        <span className="flex items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
                          {lv === 'INFO' ? 'События' : lv === 'WARN' ? 'Предупреждения' : 'Ошибки'}
                        </span>
                        <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{tabCounts[lv]}</Badge>
                      </TabsTrigger>
                    )
                  })}
                </TabsList>
              </Tabs>

              {/* чипы «кто действует»: вид участника — фильтр на сервере (вся история вида) */}
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Кто действует">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Кто действует</span>
                <button
                  type="button"
                  onClick={() => { setKind('all'); setProfileKey(null) }}
                  aria-pressed={kind === 'all'}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                    kind === 'all'
                      ? 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  Все участники
                </button>
                {ACTOR_KINDS.map((k) => {
                  const meta = ACTOR_KIND_META[k]
                  const Icon = KIND_ICON[k]
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => { setKind(k); setProfileKey(null) }}
                      aria-pressed={kind === k}
                      title={meta.hint}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                        kind === k ? meta.chip : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                      {meta.label}
                      <Badge
                        variant="outline"
                        className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500"
                        title="Действий за последние 24 часа"
                      >
                        {stats?.kinds24h[k] ?? 0}
                      </Badge>
                    </button>
                  )
                })}
              </div>

              {/* профиль: конкретный сотрудник, перевозчик или водитель + переключатель кликов */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowClicks((prev) => !prev)}
                  aria-pressed={showClicks}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm transition-colors ${
                    showClicks
                      ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  <MousePointerClick className="h-4 w-4" aria-hidden />
                  Клики в интерфейсе: {showClicks ? 'показаны' : 'скрыты'}
                  <Badge variant="outline" className={`h-5 border-slate-200 bg-white px-1.5 text-[10px] ${showClicks ? 'text-amber-700' : 'text-slate-500'}`}>
                    {clickCount}
                  </Badge>
                </button>
                <Select
                  value={profileKey ?? PROFILE_ALL}
                  onValueChange={(v) => {
                    setProfileKey(v === PROFILE_ALL ? null : v)
                    // профиль — тоже ответ «кто действует»: вид участника сбрасываем,
                    // иначе «сотрудник + вид перевозчик» даст пустую ленту
                    setKind('all')
                  }}
                >
                  <SelectTrigger
                    className="h-9 w-full sm:w-[300px]"
                    aria-label="Профиль: чьи действия показывать"
                    title="Чьи действия показывать: конкретный сотрудник, перевозчик или водитель"
                  >
                    <SelectValue placeholder="Профиль: все участники" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={PROFILE_ALL}>Профиль: все участники</SelectItem>
                    {profiles.map((p) => (
                      <ProfileItem key={p.key} p={p} />
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Поиск: текст события, заявка, пользователь, источник, IP…"
                aria-label="Поиск по журналу событий"
              />
            </CardContent>
          </Card>

          {/* Лента (data-journal-off: раскрытие строк журнала не пишется в сам журнал) */}
          {filtered.length === 0 ? (
            <EmptyState
              icon={<Info className="h-10 w-10" aria-hidden />}
              title={entries.length === 0 ? 'Журнал пуст' : 'Ничего не найдено'}
              hint={entries.length === 0
                ? (filtersActive
                    ? 'С такими фильтрами записей нет — выберите другого участника или профиль'
                    : 'Как только на платформе что-то произойдёт — событие появится здесь')
                : 'Измените уровень или условия поиска'}
            />
          ) : (
            <Card className="border-slate-200 shadow-sm" data-journal-off>
              <CardContent className="p-0">
                <ul className="divide-y divide-slate-100">
                  {rowsWithDays.map(({ e, day }) => (
                    <JournalRow
                      key={e.id}
                      e={e}
                      day={day}
                      expanded={expandedId === e.id}
                      onToggle={() => setExpandedId(expandedId === e.id ? null : e.id)}
                    />
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

/** Пункт списка профилей: точка вида участника, имя и активность */
function ProfileItem({ p }: { p: JournalProfileDTO }) {
  const meta = ACTOR_KIND_META[p.kind]
  return (
    <SelectItem value={p.key} className="gap-2">
      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} aria-hidden />
      <span className="truncate">{p.name || p.login}</span>
      <span className="text-slate-400">— {meta.one.toLowerCase()}</span>
      <Badge variant="outline" className="h-5 shrink-0 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500" title={`Действий в последних записях журнала · последнее: ${fmtDateTime(p.lastAt)}`}>
        {p.count}
      </Badge>
    </SelectItem>
  )
}

/** Строка журнала (с заголовком дня) + раскрывающиеся подробности */
function JournalRow({ e, day, expanded, onToggle }: {
  e: PlatformLogEntryDTO
  day: string | null
  expanded: boolean
  onToggle: () => void
}) {
  const meta = LEVEL_META[e.level]
  const actor = actorLabel(e)
  const kind = actorKindOf(e)
  const kindMeta = ACTOR_KIND_META[kind]
  return (
    <li>
      {day && (
        <div className="sticky top-0 z-10 flex items-center gap-2 border-y border-slate-100 bg-slate-50/95 px-4 py-1.5 backdrop-blur">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{day}</span>
          <span className="h-px flex-1 bg-slate-200" aria-hidden />
        </div>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50"
      >
        {/* время */}
        <span className="w-[104px] shrink-0 font-mono text-[11px] leading-5 text-slate-500">{fmtLogTime(e.createdAt)}</span>
        {/* уровень */}
        <StatusDot dot={meta.dot} tone={meta.tone} className="w-[88px] shrink-0">{meta.label}</StatusDot>
        {/* кто сделал: кружок с инициалами (окрашен по виду участника) и имя */}
        <span
          className="hidden w-[150px] shrink-0 items-center gap-1.5 text-sm text-slate-700 md:flex"
          title={`${kindMeta.one} · ${actor}${e.actorLogin ? ` (${e.actorLogin})` : ''}`}
        >
          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${kindMeta.avatar}`} aria-hidden>
            {actorInitials(e)}
          </span>
          <span className="truncate">{actor}</span>
        </span>
        {/* что произошло */}
        <span className="min-w-0 flex-1 break-words text-sm leading-snug text-slate-800">
          {e.message}
          {/* кто сделал — на узких экранах, где колонки нет */}
          <span className="md:hidden"> <span className="text-slate-400">— {actor}</span></span>
        </span>
        {/* контекст: заявка / перевозчик / источник */}
        <span className="hidden shrink-0 items-center gap-1 sm:flex">
          {e.requestNumber && (
            <Badge variant="outline" className="whitespace-nowrap border-slate-200 bg-white font-mono text-[11px] text-slate-700">
              {e.requestNumber}
            </Badge>
          )}
          {e.contour === 'dispatcher' && (
            <Badge variant="outline" className="whitespace-nowrap border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700" title="Действие диспетчерской — собственный транспорт">
              {contourLabel(e.contour)}
            </Badge>
          )}
          {e.carrierName && (
            <Badge variant="outline" className="max-w-[160px] truncate whitespace-nowrap border-slate-200 bg-white text-[10px] text-slate-600">
              {e.carrierName}
            </Badge>
          )}
        </span>
        <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {expanded && (
        <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 text-xs">
          <div className="flex flex-wrap gap-2">
            <Chip label="Кто" value={`${kindMeta.one}${kind === 'human' || kind === 'carrier' || kind === 'driver' ? '' : ' (без человека)'}`} />
            <Chip label="Тип" value={typeLabelOf(e.type)} />
            <Chip label="Код" value={e.type} mono />
            <Chip label="Источник" value={e.source} mono />
            <Chip label="Пользователь" value={`${actor}${e.actorLogin ? ` (${e.actorLogin})` : ''}`} />
            {e.actorRole && <Chip label="Роль" value={e.actorRole} />}
            {e.carrierName && <Chip label="Перевозчик" value={e.carrierName} />}
            {e.requestNumber && <Chip label="Заявка" value={e.requestNumber} mono />}
            {(e.objectType || e.objectId) && (
              <Chip label="Объект" value={[e.objectType, e.objectId?.slice(0, 12)].filter(Boolean).join(' · ')} mono />
            )}
            <Chip label="Источник" value={contourLabel(e.contour)} />
            {e.ip && <Chip label="IP" value={e.ip} mono />}
          </div>
          {(e.before || e.after) && (
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              {e.before && <span className="max-w-full truncate rounded bg-red-50 px-2 py-0.5 text-red-700" title={e.before}>было: {e.before}</span>}
              {e.after && <span className="max-w-full truncate rounded bg-emerald-50 px-2 py-0.5 text-emerald-700" title={e.after}>стало: {e.after}</span>}
            </div>
          )}
          {e.userAgent && (
            <div className="truncate font-mono text-[11px] text-slate-500" title={e.userAgent}>
              Устройство: {e.userAgent}
            </div>
          )}
          {e.meta && Object.keys(e.meta).length > 0 && (
            <div>
              <div className="mb-1 font-medium text-slate-500">Технические подробности</div>
              <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-700 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300 [&::-webkit-scrollbar-track]:bg-transparent">
                {JSON.stringify(e.meta, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

/** Контекстный чип подробностей: подпись + значение */
function Chip({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1">
      <span className="shrink-0 text-[11px] text-slate-400">{label}</span>
      <span className={`min-w-0 truncate ${mono ? 'font-mono' : ''} text-slate-700`}>{value}</span>
    </span>
  )
}

// ==================== Вид «Тех-консоль» ====================

const REFRESH_MS = 5_000
const PAGE_LIMIT = 500

type KindTab = 'all' | TechLogKind

const KIND_TAB: Record<KindTab, string> = {
  all: 'Все строки',
  api: 'Вызовы API',
  server: 'Сервер',
  client: 'Клиент',
  system: 'Система',
}

/** Цвет чипа вида строки в тёмной консоли */
const KIND_CHIP: Record<TechLogKind, string> = {
  api: 'bg-sky-400/10 text-sky-300',
  server: 'bg-violet-400/10 text-violet-300',
  client: 'bg-fuchsia-400/10 text-fuchsia-300',
  system: 'bg-slate-400/10 text-slate-300',
}

/** Цвет уровня события (для строк сервера/клиента/системы) */
const LEVEL_TEXT: Record<string, string> = {
  INFO: 'text-slate-100',
  WARN: 'text-amber-300',
  ERROR: 'text-red-400',
}

/** Код ответа цветом: 2xx — зелёный, 3xx — синий, 4xx — янтарь, 5xx/сбой — красный */
function statusCls(status: number | null): string {
  if (status === null || status >= 500) return 'text-red-400 font-semibold'
  if (status >= 400) return 'text-amber-300 font-semibold'
  if (status >= 300) return 'text-sky-300'
  return 'text-emerald-300'
}

/** Время с секундами из epoch ms */
const fmtClock = (ts: number): string =>
  new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function ConsolePanel({ liveTick }: { liveTick: number }) {
  const [data, setData] = useState<TechLogDTO | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState<KindTab>('all')
  const [q, setQ] = useState('')
  const [live, setLive] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)

  // загрузка ленты: фильтры вида и поиск применяем локально — переключение
  // вкладок мгновенное, счётчики видов не требуют нового запроса
  const load = useCallback(() => {
    return api.techLog({ limit: PAGE_LIMIT })
      .then((res) => { setData(res); setError(null); setUpdatedAt(new Date().toISOString()) })
      .catch((e) => setError(e instanceof Error ? e.message : 'Неизвестная ошибка'))
  }, [])

  useEffect(() => { void load() }, [load])
  // пауза «live» останавливает всё: и общий «пульс» платформы, и локальный такт
  useEffect(() => { if (liveTick > 0 && live) void load() }, [liveTick, live, load])
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => void load(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [load, live])

  const entries = data?.entries ?? []

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return entries.filter((e) => {
      if (kind !== 'all' && e.kind !== kind) return false
      if (!needle) return true
      return [e.message, e.path, e.method, e.origin, e.detail, e.status !== null ? String(e.status) : '']
        .some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [entries, q, kind])

  const kindCounts = useMemo(() => {
    const counts: Record<KindTab, number> = { all: entries.length, api: 0, server: 0, client: 0, system: 0 }
    for (const e of entries) counts[e.kind] += 1
    return counts
  }, [entries])

  const stats = data?.stats

  return (
    <div className="space-y-4">
      {data === null && !error && <LoadingBlock label="Подключаемся к технической консоли…" />}
      {error && <ErrorBlock message={error} onRetry={() => { setError(null); void load() }} />}

      {data !== null && !error && (
        <div className="space-y-4">
          {/* строка инструментов вида: онлайн-индикатор, счётчик, выгрузка логов */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500" role="status">
              <Radio className={`h-3.5 w-3.5 ${live ? 'animate-pulse text-emerald-500' : 'text-slate-300'}`} aria-hidden />
              {live ? 'Онлайн · обновление каждые 5 с' : 'Обновление выключено'}
            </span>
            <Badge variant="outline" className="border-slate-200 bg-white text-slate-600">
              Строк: {filtered.length}{filtered.length !== entries.length ? ` из ${entries.length}` : ''}
            </Badge>
            {/* выгрузка логов: с текущими фильтрами вида и поиска */}
            <IoButtons dataset="tech-log" label="Выгрузить логи" params={{ kind, q }} />
          </div>

          {/* Сводка за окно статистики */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-sky-50 text-sky-600">
                  <Activity className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{stats?.calls ?? 0}</div>
                <div className="text-sm font-medium text-slate-700">Вызовов API за {stats?.windowMin ?? 5} минут</div>
                <div className="mt-1 text-xs text-muted-foreground">Активных сессий: {stats?.sessions ?? 0}</div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <Timer className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{stats?.avgMs !== null && stats?.avgMs !== undefined ? `${stats.avgMs} мс` : '—'}</div>
                <div className="text-sm font-medium text-slate-700">Средний отклик</div>
                <div className="mt-1 text-xs text-muted-foreground">По вызовам за окно статистики</div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                  <TriangleAlert className="h-5 w-5" aria-hidden />
                </div>
                <div className={`text-2xl font-bold ${(stats?.errors ?? 0) > 0 ? 'text-red-600' : 'text-slate-900'}`}>
                  {stats?.errors ?? 0}
                </div>
                <div className="text-sm font-medium text-slate-700">Сбои за {stats?.windowMin ?? 5} минут</div>
                <div className="mt-1 text-xs text-muted-foreground">HTTP 4xx/5xx, сетевые и серверные</div>
              </CardContent>
            </Card>
            <Card className="border-slate-200 shadow-sm">
              <CardContent className="p-4">
                <div className="mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-violet-50 text-violet-600">
                  <Hourglass className="h-5 w-5" aria-hidden />
                </div>
                <div className="text-2xl font-bold text-slate-900">{stats?.slowest ? `${stats.slowest.ms} мс` : '—'}</div>
                <div className="text-sm font-medium text-slate-700">Самый медленный вызов</div>
                {stats?.slowest && (
                  <div className="mt-1 truncate font-mono text-xs text-muted-foreground" title={stats.slowest.path}>
                    {stats.slowest.path}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Панель управления: вид строки, поиск, живой режим */}
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <Tabs value={kind} onValueChange={(v) => setKind(v as KindTab)}>
                  <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1" aria-label="Вид строк">
                    {(['all', 'api', 'server', 'client', 'system'] as KindTab[]).map((k) => (
                      <TabsTrigger key={k} value={k} className="gap-1.5 data-[state=active]:bg-white">
                        {KIND_TAB[k]}
                        <Badge variant="outline" className="h-5 border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">{kindCounts[k]}</Badge>
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                  <Switch checked={live} onCheckedChange={setLive} aria-label="Живое обновление консоли" />
                  Онлайн
                </label>
              </div>
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Поиск: путь, метод, код, сообщение, сессия…"
                aria-label="Поиск по технической консоли"
              />
            </CardContent>
          </Card>

          {/* Консоль (data-journal-off: клики по строкам консоли не пишутся в журнал) */}
          <Card className="overflow-hidden border-slate-800 bg-slate-950 shadow-sm" data-journal-off>
            <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
              <Terminal className="h-4 w-4 text-amber-300" aria-hidden />
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">Техническая консоль</span>
              <span className="hidden font-mono text-[11px] text-slate-500 sm:inline">— кликните строку, чтобы увидеть параметры вызова</span>
              <span className="ml-auto shrink-0 font-mono text-[11px] text-slate-500">
                {updatedAt ? `обновлено ${fmtLogClock(updatedAt)}` : '—'}
              </span>
            </div>
            {filtered.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<Terminal className="h-10 w-10" aria-hidden />}
                  title={entries.length === 0 ? 'Консоль пуста' : 'Ничего не найдено'}
                  hint={entries.length === 0
                    ? 'Вызовы API и события сервера появятся здесь, как только платформа начнёт работать'
                    : 'Измените вид строки или условия поиска'}
                />
              </div>
            ) : (
              <div
                className="max-h-[70vh] overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-700 [&::-webkit-scrollbar-track]:bg-transparent"
                role="log"
                aria-label="Лента технической консоли"
              >
                <ul className="divide-y divide-white/5">
                  {filtered.map((e) => (
                    <li key={e.id}>
                      <ConsoleRow e={e} />
                    </li>
                  ))}
                </ul>
                {entries.length >= PAGE_LIMIT && (
                  <div className="px-4 py-2.5 text-center font-mono text-[11px] text-slate-500">
                    показаны последние {PAGE_LIMIT} строк — лента живёт в памяти сервера, перезапуск очищает её
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}

/** Строка консоли: время · вид · суть · кто вызвал. Клик раскрывает полные
 *  параметры вызова — тело запроса/ответа с замазанными секретами. */
function ConsoleRow({ e }: { e: TechLogEntryDTO }) {
  const [open, setOpen] = useState(false)
  const meta = TECH_KIND_META[e.kind]
  const title =
    e.kind === 'api'
      ? `${e.method} ${e.path} → ${e.status ?? 'сбой сети'}${e.ms !== null ? ` · ${e.ms} мс` : ''}${e.origin ? ` · ${e.origin}` : ''}`
      : `${e.message}${e.path ? ` (${e.path})` : ''}${e.origin ? ` · ${e.origin}` : ''}`
  return (
    <div className="border-b border-white/5 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={title}
        className="flex w-full items-center gap-3 px-4 py-1.5 text-left font-mono text-[12px] leading-relaxed hover:bg-white/5"
      >
        {/* время */}
        <span className="w-[64px] shrink-0 text-slate-500">{fmtClock(e.ts)}</span>
        {/* вид строки */}
        <span
          className={`w-[44px] shrink-0 rounded px-1.5 py-0.5 text-center text-[10px] font-semibold ${KIND_CHIP[e.kind]}`}
          title={meta.hint}
        >
          {meta.label}
        </span>
        {e.kind === 'api' ? (
          <>
            <span className="w-[42px] shrink-0 font-semibold text-slate-200">{e.method}</span>
            <span className={`w-[46px] shrink-0 text-right ${statusCls(e.status)}`}>{e.status ?? 'СБОЙ'}</span>
            <span className="min-w-0 flex-1 truncate text-slate-300">{e.path}</span>
            <span className={`shrink-0 text-slate-500 ${e.ms !== null && e.ms > 2000 ? 'text-amber-300' : ''}`}>
              {e.ms !== null ? `${e.ms} мс` : ''}
            </span>
          </>
        ) : (
          <span className={`min-w-0 flex-1 truncate ${LEVEL_TEXT[e.level] ?? 'text-slate-100'}`}>{e.message}</span>
        )}
        {/* кто вызвал: человек (логин), платформа, нейросеть, внешняя система */}
        {e.origin && (
          <span className="hidden shrink-0 max-w-[180px] truncate rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400 md:inline-block" title={`Кто: ${e.origin}`}>
            {e.origin}
          </span>
        )}
      </button>
      {open && (
        <div className="space-y-2 border-t border-white/5 bg-white/[0.03] px-4 py-2.5">
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
            <span>вид: {meta.hint}</span>
            {e.kind === 'api' && <span>метод: {e.method}</span>}
            {e.kind === 'api' && <span>код: {e.status ?? 'сбой сети'}</span>}
            {e.ms !== null && <span>длительность: {e.ms} мс</span>}
            {e.origin && <span>кто вызвал: {e.origin}</span>}
          </div>
          {e.path && <div className="break-all font-mono text-[11px] text-slate-300">{e.path}</div>}
          {e.detail && (
            <div>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wide text-slate-500">параметры вызова (секреты замазаны)</div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/10 bg-slate-900/80 p-3 font-mono text-[11px] leading-relaxed text-slate-300 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-700 [&::-webkit-scrollbar-track]:bg-transparent">
                {prettyDetail(e.detail)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Параметры вызова по-человечески: JSON — с отступами, иначе — как есть */
function prettyDetail(detail: string): string {
  try {
    return JSON.stringify(JSON.parse(detail), null, 2)
  } catch {
    return detail
  }
}
