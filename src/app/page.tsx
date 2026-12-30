'use client'

/**
 * Платформа «Автоматизация работы с привлечённым транспортом» — единый маршрут.
 * Два вида платформы по роли: офис АЭМЗ (логисты) и кабинет перевозчика.
 * Роль и перевозчик берутся из сессии входа (/api/auth/me), а не выбираются в шапке:
 * раньше роль хранилась в браузере, и любой мог стать логистом или другим перевозчиком.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { Loader2, RefreshCw } from 'lucide-react'
import { Shell, firstTabFor, firstAllowedTab, isOwnTab, navFor, sectionAllowed, type RoleSelection } from '@/components/platform/shell'
import { RoleNotice, type TabKey } from '@/components/platform/common'
import { LoginScreen } from '@/components/platform/login-screen'
import { DriverAppTab } from '@/components/platform/driver-app'
import { api, beginAddAccount, getSessionToken, UNAUTHORIZED_EVENT } from '@/lib/api'
import { installTechLogger } from '@/lib/tech-log-client'
import { installJournalClicks } from '@/lib/journal-clicks'
import type { SessionUserDTO } from '@/lib/types'

import BoardTab from '@/components/platform/board'
import IntakeTab from '@/components/platform/intake'
import OrderStatusesTab from '@/components/platform/order-statuses'
import DraftsTab from '@/components/platform/drafts'
import ApplyTab from '@/components/platform/apply'
import MyRequestsTab from '@/components/platform/my-requests'
import CrewTab from '@/components/platform/crew'
import VerifyTab from '@/components/platform/verification'
import RegistryTab from '@/components/platform/registry'
import RequestsRegistryTab from '@/components/platform/requests-registry'
import DirectoryTab from '@/components/platform/directories'
import ReportsTab from '@/components/platform/reports'
import JournalTab from '@/components/platform/journal'
import ArchiveTab from '@/components/platform/archive'
import EdoTab from '@/components/platform/edo'
import SupportTab from '@/components/platform/support'
import AdminUsersTab from '@/components/platform/admin-users'
import AdminDbTab from '@/components/platform/admin-db'
import NeuralTab from '@/components/platform/neural'
import CloudLlmTab from '@/components/platform/cloud-llm'
import { PermProvider, useCan, usePerms } from '@/components/platform/perms'
import AiAssistantTab from '@/components/platform/ai-assistant'
import FavoritesTab from '@/components/platform/favorites'
import { AtiTokenTab } from '@/components/platform/ati-token'
import AtiHistoryTab from '@/components/platform/ati-history'
import { BackupsTab } from '@/components/platform/backups'
import ReworkTab from '@/components/platform/rework'
import { KonturWorkspace } from '@/components/platform/kontur-workspace'

/** Роль интерфейса из пользователя сессии */
function roleOf(user: SessionUserDTO): RoleSelection {
  if (user.role === 'admin') return { kind: 'admin' }
  return user.role === 'logist'
    ? { kind: 'logist', logistName: user.name }
    : { kind: 'carrier', carrierId: user.carrierId }
}

/** Раздел из адресной строки: /?tab=own-planning или редирект с /kontur */
function tabFromLocation(): TabKey | null {
  if (typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('tab')
  if (!raw) return null
  // Старые ссылки объединённых разделов: «Занятость» (бывшая) — раздел
  // «Исполнение рейсов», «Справочники парка» — контур «Собственный парк» единого справочника
  if (raw === 'own-occupancy') {
    return 'own-planning'
  }
  if (raw === 'own-directory') {
    try { localStorage.setItem('aemz.directory.contour', 'own') } catch { /* приватный режим */ }
    return 'directory'
  }
  // «Планирование парка» удалено как раздел: его суть — раздел «Обратные
  // рейсы ATI.SU» (лента «Водителям нужна обратка», поиск грузов вокруг
  // выгрузки, «Обраткой к рейсу»); очередь заявок — в разделе «Планирование»
  if (raw === 'own-schedule') {
    return 'own-backhaul'
  }
  // «ATI.SU» перестал быть отдельным разделом (дубликат «Обратных рейсов»
  // по смыслу — объединены): прежние ссылки открывают объединённый раздел
  if (raw === 'own-atisu') {
    return 'own-backhaul'
  }
  // «Реестр рейсов и заказов» объединён с «Исполнением рейсов» (вид
  // «Реестр»): прежние ссылки открывают объединённый раздел на таблице
  if (raw === 'own-registry') {
    try { localStorage.setItem('aemz.own.execution', 'registry') } catch { /* приватный режим */ }
    return 'own-planning'
  }
  // Старые прямые ссылки: «Мониторинг» — подвкладка «Собственного транспорта»
  // (подсказка, какую подвкладку открыть); ATI.SU — снова отдельный раздел;
  // «Память контактов» переехала в «Справочники» (контур контактов)
  if (raw === 'own-monitor') {
    try { localStorage.setItem('aemz.own.sub', 'monitor') } catch { /* приватный режим */ }
    return 'own-requests'
  }
  if (raw === 'own-contacts') {
    try { localStorage.setItem('aemz.directory.contour', 'contacts') } catch { /* приватный режим */ }
    return 'directory'
  }
  return navFor('admin').some((n) => n.key === raw) ? (raw as TabKey) : null
}

/** Ровный «пульс» платформы: такт, которым открытые окна догружают данные.
 *  Шина WS присылает platform:update мгновенно; пульс гарантирует, что окна
 *  продолжают обновляться, даже когда шина молчит — весь интерфейс живой. */
const HEARTBEAT_MS = 15_000

/** Сколько ждём проверку сессии при загрузке платформы. Соединение, которое
 *  «висит» без ответа (обрыв туннеля, корпоративный прокси/VPN держит запрос,
 *  но ответ не приходит), не должно оставить вечный спиннер — после таймаута
 *  показываем экран с кнопкой повтора. */
const BOOT_TIMEOUT_MS = 20_000

export default function Page() {
  // undefined — проверяем сессию, null — не вошёл
  const [user, setUser] = useState<SessionUserDTO | null | undefined>(undefined)
  const [tab, setTab] = useState<TabKey>('board')
  // real-time (Task 49): счётчик изменений с сервера
  const [liveTick, setLiveTick] = useState(0)
  // права пользователя перечитываются, когда администрация меняет должности или исключения
  const [permTick, setPermTick] = useState(0)
  // обработка потери соединения (Task 52): оверлей «Восстанавливаем соединение»
  // показывается только когда связь БЫЛА установлена и оборвалась — при первом
  // отсутствии сервиса интерфейс продолжает работать на автообновлении
  const [connLost, setConnLost] = useState(false)
  const wasConnectedRef = useRef(false)
  // путь до платформы завис на проверке сессии — показываем экран повтора
  const [bootFailed, setBootFailed] = useState(false)

  const loadSession = useCallback(async () => {
    setBootFailed(false)
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), BOOT_TIMEOUT_MS)
    try {
      const { user: u } = await api.me(ac.signal)
      if (!u) throw new Error('Пустой ответ сессии')
      setUser(u)
      setTab(() => {
        const fromUrl = tabFromLocation()
        const kind = roleOf(u).kind
        const nav = navFor(kind)
        if (fromUrl && nav.some((n) => n.key === fromUrl)) return fromUrl
        // Раздел входа платформы (директива 2026-12-11 «должна сразу платформа
        // открыться — АЭМЗ поток»): без прямой ссылки офис (логист,
        // администрация) сразу видит «АЭМЗ поток» — рабочий пояс входящих заявок;
        // перевозчику «Потока» нет — остаётся первый раздел списка («Площадка
        // заявок»). Текущее значение state не учитываем: это либо начальное
        // 'board', либо сброс после выхода — выбор человека и так живёт в адресе
        // (?tab=…), а при закрытых правах раздел EffectView уводит на первый
        // разрешённый
        if ((kind === 'logist' || kind === 'admin') && nav.some((n) => n.key === 'intake')) return 'intake'
        return firstTabFor(kind)
      })
    } catch (e) {
      // таймаут — путь до платформы завис: не показываем экран входа (вход тоже
      // не пройдёт), а честный экран повтора; обычные ошибки (401, сеть) — как было
      if (e instanceof DOMException && e.name === 'AbortError') setBootFailed(true)
      else setUser(null)
    } finally {
      clearTimeout(timer)
    }
  }, [])

  // микрозадача: проверка сессии после монтирования (как раньше восстанавливалась роль)
  useEffect(() => { void Promise.resolve().then(loadSession) }, [loadSession])

  // любой ответ 401 (сессия истекла, доступ перевозчика закрыт) возвращает на экран входа
  useEffect(() => {
    const onUnauthorized = () => setUser(null)
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  // выбранный раздел живёт в адресе: ссылку можно сохранить, /kontur ведёт на «Заказы»
  useEffect(() => {
    if (!user) return
    const url = new URL(window.location.href)
    if (tab === firstTabFor(roleOf(user).kind)) url.searchParams.delete('tab')
    else url.searchParams.set('tab', tab)
    window.history.replaceState(null, '', url)
  }, [tab, user])

  // техническая консоль («Логи», Task: функции-журналы): перехватчик window.fetch
  // записывает каждый вызов /api/* — метод, путь, код ответа, длительность и
  // параметры — и батчами отправляет в /api/platform-log/tech. Один раз за жизнь страницы.
  useEffect(() => { installTechLogger() }, [])

  // «Журнал событий» фиксирует и клики человека (Task: журнал — что происходило
  // для пользователя): нажатые кнопки и переходы пишутся русскими словами.
  useEffect(() => { installJournalClicks() }, [])

  // журнал платформы (Task 76): неперехваченные ошибки интерфейса уходят в
  // «Журнал событий» (троттлинг — не чаще раза в 5 секунд, без спама)
  useEffect(() => {
    let lastSent = 0
    const report = (kind: string, message: string, stack?: string) => {
      const now = Date.now()
      if (now - lastSent < 5000) return
      lastSent = now
      void fetch('/api/platform-log/client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, message: message.slice(0, 1000), stack: stack?.slice(0, 3000), url: window.location.href }),
      }).catch(() => { /* журнал недоступен — не критично */ })
    }
    const onError = (e: ErrorEvent) => {
      if (e.message?.includes('ResizeObserver')) return // шум браузера, не ошибка платформы
      report('window.error', e.message ?? 'Неизвестная ошибка', e.error?.stack)
    }
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason instanceof Error ? `${e.reason.message}` : String(e.reason ?? 'reject')
      report('unhandledrejection', `Обещание отклонено: ${reason}`, e.reason instanceof Error ? e.reason.stack : undefined)
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  // подключение к real-time шине ws-service (Task 49) — только после входа: шина проверяет
  // ту же сессию. На стенде — через шлюз Caddy (относительный путь и порт в query XTransformPort);
  // локально без шлюза — напрямую по NEXT_PUBLIC_WS_URL (например, http://localhost:3003).
  const userId = user?.id ?? null
  useEffect(() => {
    if (!userId) return
    // Авторизация шины: кука сессии (основной способ) или токен в query — для окна
    // предпросмотра, где браузер не отдает сторонние куки (см. ws-service allowRequest).
    const token = getSessionToken()
    const direct = process.env.NEXT_PUBLIC_WS_URL
    const url = direct
      ? `${direct.replace(/\/$/, '')}/${token ? `?token=${encodeURIComponent(token)}` : ''}`
      : `/?XTransformPort=3003${token ? `&token=${encodeURIComponent(token)}` : ''}`
    const socket: Socket = io(url, {
      transports: ['websocket', 'polling'],
      forceNew: true,
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 3000,
      timeout: 10000,
    })
    socket.on('connect', () => {
      wasConnectedRef.current = true
      setConnLost(false)
    })
    const onLost = () => {
      if (wasConnectedRef.current) setConnLost(true)
    }
    socket.on('disconnect', onLost)
    const onError = (err: Error) => {
      onLost()
      // сессия недействительна (истекла или отозвана): бесконечный цикл переподключений
      // бессмысленен — шина отвечает «unauthorized» на каждый заход. Прекращаем попытки
      // и возвращаемся на экран входа тем же механизмом, что и для 401 от API
      if (/unauthorized/i.test(err?.message ?? '')) {
        socket.disconnect()
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
      }
    }
    socket.on('connect_error', onError)
    socket.on('platform:update', (ev?: { type?: string }) => {
      // смена прав: пересчитать свои права и обновить данные (списки учёток, кнопки разделов)
      if (ev?.type === 'PERMS_CHANGED') setPermTick((t) => t + 1)
      setLiveTick((t) => t + 1)
    })
    return () => {
      socket.disconnect()
      wasConnectedRef.current = false
      setConnLost(false)
    }
  }, [userId])

  // общий «пульс» платформы: все открытые окна постоянно обновляются сами — без
  // перезагрузки страницы. Шина WS даёт мгновенные события, а этот ровный такт
  // каждые 15 с догружает данные, даже когда шина молчит (нетель или пауза):
  // каждый раздел реагирует на liveTick, как «привлечённый транспорт». Пока
  // вкладка браузера скрыта — такт на паузе (без пустых запросов); вернулись
  // к вкладке — сразу один такт: человек видит свежие данные в момент возврата
  useEffect(() => {
    if (!userId) return
    const tick = () => setLiveTick((t) => t + 1)
    const t = window.setInterval(() => { if (!document.hidden) tick() }, HEARTBEAT_MS)
    const onVisible = () => { if (!document.hidden) tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])

  const logout = useCallback(async () => {
    // api.logout() снимает сессию только аккаунта этой вкладки (Task 74):
    // другие вкладки и сохранённые аккаунты продолжают работать
    await api.logout().catch(() => {})
    setUser(null)
    setTab('board')
  }, [])

  // «Добавить аккаунт» (Task 74): на экран входа, не выбрасывая сохранённые аккаунты —
  // вернуться можно одним кликом через «Продолжить как» на экране входа
  const addAccount = useCallback(() => {
    beginAddAccount()
    setUser(null)
    setTab('board')
  }, [])

  if (user === undefined) {
    if (bootFailed) {
      // Платформа не ответила за отведённое время: путь до сервера завис
      // (прокси/VPN держит соединение без ответа, обрыв туннеля) — вечный
      // спиннер не честен, показываем причину и кнопку повтора.
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6" role="alert" aria-live="assertive">
          <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-7 text-center shadow-xl">
            <RefreshCw className="h-8 w-8 text-slate-700" aria-hidden />
            <div className="text-base font-semibold text-slate-900">Платформа не отвечает</div>
            <div className="text-sm text-slate-500">
              Не удалось связаться с сервером за 20 секунд. Проверьте подключение к сети (VPN, прокси) — и повторите попытку.
            </div>
            <button
              type="button"
              onClick={() => void loadSession()}
              className="mt-1 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-700"
            >
              Повторить
            </button>
          </div>
        </div>
      )
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50" role="status" aria-live="polite">
        <Loader2 className="h-6 w-6 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Проверяем вход…</span>
      </div>
    )
  }
  if (user === null) return <LoginScreen onAuthed={() => void loadSession()} />

  // права платформы (Task 111): контекст вокруг всего интерфейса — разделы и функции
  // внутри проверяют себя через useCan(); пока права не загружены, разделы показываются
  // (сервер всё равно проверит), после загрузки лишние скрываются
  return (
    <PermProvider refreshKey={permTick}>
      <PlatformView
        user={user}
        tab={tab}
        setTab={setTab}
        liveTick={liveTick}
        connLost={connLost}
        onLogout={() => void logout()}
        onAddAccount={addAccount}
      />
    </PermProvider>
  )
}

/** Интерфейс платформы для вошедшего пользователя (внутри PermProvider — здесь доступны права) */
function PlatformView(props: {
  user: SessionUserDTO
  tab: TabKey
  setTab: (t: TabKey) => void
  liveTick: number
  connLost: boolean
  onLogout: () => void
  onAddAccount: () => void
}) {
  const { user, tab } = props
  const setTab: (t: TabKey) => void = props.setTab
  const { liveTick, connLost, onLogout, onAddAccount } = props
  const can = useCan()
  const { ready: permsReady } = usePerms()
  const role = roleOf(user)
  const activeCarrierId = role.kind === 'carrier' ? role.carrierId ?? null : null
  // цель последней навигации с фильтрами (от нейросети): раздел применяет их сам
  const [navFilters, setNavFilters] = useState<{ tab: TabKey; filters: Record<string, string>; ts: number } | null>(null)
  // переход с фильтрами: нейросеть из чата отправляет человека в раздел с уже
  // выставленным поиском/фильтрами (ai-links → filters, инлайн-ссылки #nav:)
  const go = (t: TabKey, opts?: { filters?: Record<string, string> }) => {
    // прежние прямые разделы, которых больше нет в меню: «Планирование парка»
    // (own-schedule) и «ATI.SU» (own-atisu) — раздел «Обратные рейсы ATI.SU»,
    // «Мониторинг» (own-monitor) — подвкладка «Доставки готовой продукции»,
    // «Реестр рейсов и заказов» (own-registry) — вид «Реестр» объединённого
    // «Исполнения рейсов», «Память контактов» (own-contacts) — контур
    // контактов «Справочников». Перехват здесь — чтобы внутренние гиперссылки
    // (мастер, нейросеть, избранное) работали без правки их кода
    let target = t
    if (t === 'own-schedule' || t === 'own-atisu') {
      target = 'own-backhaul'
    } else if (t === 'own-registry') {
      target = 'own-planning'
      try { localStorage.setItem('aemz.own.execution', 'registry') } catch { /* приватный режим */ }
    } else if (t === 'own-monitor') {
      target = 'own-requests'
      try { localStorage.setItem('aemz.own.sub', 'monitor') } catch { /* приватный режим */ }
    } else if (t === 'own-contacts') {
      target = 'directory'
      try { localStorage.setItem('aemz.directory.contour', 'contacts') } catch { /* приватный режим */ }
    }
    if (opts?.filters && Object.keys(opts.filters).length > 0) {
      setNavFilters({ tab: target, filters: opts.filters, ts: Date.now() })
    }
    setTab(target)
  }
  const tabProps = { activeCarrierId, role: role.kind, onNavigate: go, liveTick, navFilters, userName: user.name }
  // права загрузились, а текущий раздел закрыт — уводим на первый доступный:
  // так после смены должности логист не остаётся на «пустом» экране
  useEffect(() => {
    if (!permsReady) return
    if (!sectionAllowed(tab, can)) setTab(firstAllowedTab(role.kind, can))
  }, [permsReady, tab, can, role.kind, setTab])
  // долгий обрыв (аудит №3): первые секунды — блокирующий оверлей (штатный рестарт шины
  // занимает 1–3 с), дальше — неблокирующий баннер: шина real-time — только ускорение,
  // HTTP-автообновление (15–30 с) продолжает работать, блокировать работу нечестно
  const [outageLong, setOutageLong] = useState(false)
  const [outageDismissed, setOutageDismissed] = useState(false)
  // сброс при восстановлении связи — корректировка состояния при изменении пропа
  // (паттерн React «adjust state when props change», без setState внутри effect)
  const [prevConnLost, setPrevConnLost] = useState(connLost)
  if (prevConnLost !== connLost) {
    setPrevConnLost(connLost)
    setOutageLong(false)
    setOutageDismissed(false)
  }
  useEffect(() => {
    if (!connLost) return
    const t = setTimeout(() => setOutageLong(true), 8000)
    return () => clearTimeout(t)
  }, [connLost])
  // защита: раздел недоступен текущей роли — показываем пояснение вместо содержимого;
  // часть разделов дополнительно закрыта правом (sectionAllowed — общее правило с меню)
  const allowed = navFor(role.kind).some((n) => n.key === tab) && sectionAllowed(tab, can)

  return (
    <Shell tab={tab} onNavigate={go} role={role} user={user} onLogout={onLogout} onAddAccount={onAddAccount} liveTick={liveTick}>
      {/* смена раздела — мягкое появление контента. Разделы собственного
          транспорта живут в ОДНОМ поддереве (key «own»): KonturWorkspace держит
          цели переходов (focusOrder/focusTrip/focusDevice — чипы «Требует
          внимания» и гиперссылки на заказы) в собственном состоянии, и смена
          key его бы перемонтировала — подсветка цели терялась бы при переходе
          с другой вкладки. Анимацию внутри раздела перезапускает сам workspace
          (key=tab на его корне) */}
      <div key={isOwnTab(tab) ? 'own' : tab} className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-300 ease-out">
      {!allowed ? (
        <RoleNotice role={role.kind} />
      ) : isOwnTab(tab) ? (
        <KonturWorkspace tab={tab} onNavigate={go} liveTick={liveTick} navFilters={navFilters} tabProps={tabProps} />
      ) : (
        <>
          {tab === 'board' && <BoardTab {...tabProps} />}
          {tab === 'intake' && <IntakeTab {...tabProps} />}
          {tab === 'order-statuses' && <OrderStatusesTab {...tabProps} />}
          {tab === 'drafts' && <DraftsTab {...tabProps} />}
          {tab === 'apply' && <ApplyTab {...tabProps} />}
          {tab === 'my' && <MyRequestsTab {...tabProps} />}
          {tab === 'crew' && <CrewTab {...tabProps} />}
          {tab === 'verify' && <VerifyTab {...tabProps} />}
          {tab === 'requests' && <RequestsRegistryTab {...tabProps} />}
          {tab === 'registry' && <RegistryTab {...tabProps} />}
          {tab === 'edo' && <EdoTab {...tabProps} />}
          {tab === 'directory' && <DirectoryTab {...tabProps} />}
          {tab === 'reports' && <ReportsTab {...tabProps} />}
          {tab === 'journal' && <JournalTab {...tabProps} />}
          {tab === 'archive' && <ArchiveTab {...tabProps} />}
          {tab === 'support' && <SupportTab {...tabProps} />}
          {tab === 'ai' && <AiAssistantTab {...tabProps} />}
          {tab === 'favorites' && <FavoritesTab {...tabProps} />}
          {tab === 'nn' && <NeuralTab {...tabProps} />}
          {tab === 'llm' && <CloudLlmTab {...tabProps} />}
          {tab === 'admin-users' && <AdminUsersTab {...tabProps} />}
          {tab === 'admin-db' && <AdminDbTab {...tabProps} />}
          {tab === 'ati-token' && <AtiTokenTab liveTick={liveTick} />}
          {tab === 'backups' && <BackupsTab liveTick={liveTick} />}
          {tab === 'ati-history' && <AtiHistoryTab {...tabProps} />}
          {tab === 'rework' && <ReworkTab {...tabProps} />}
          {tab === 'driver-app' && <DriverAppTab liveTick={liveTick} />}
        </>
      )}
      </div>

      {/* потеря соединения (Task 52 + аудит №3): первые 8 секунд — оверлей (обычный
          рестарт шины укладывается в 1–3 с), при долгом простое — неблокирующий баннер */}
      {connLost && !outageLong && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-white/80 backdrop-blur-sm"
          role="alert"
          aria-live="assertive"
          aria-label="Соединение потеряно, идёт восстановление"
        >
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white px-8 py-7 shadow-xl">
            <RefreshCw className="h-8 w-8 animate-spin text-slate-700" aria-hidden />
            <div className="text-sm font-semibold text-slate-900">Восстанавливаем соединение</div>
            <div className="text-xs text-slate-500">Связь с платформой прервалась — данные обновятся автоматически</div>
          </div>
        </div>
      )}
      {connLost && outageLong && !outageDismissed && (
        <div
          className="fixed inset-x-0 top-0 z-[100] flex items-center justify-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 shadow-md"
          role="status"
          aria-live="polite"
          aria-label="Соединение потеряно, данные обновляются автоматически"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-amber-700" aria-hidden />
          <div className="text-xs text-amber-900">
            <span className="font-semibold">Нет связи с шиной реального времени</span>
            <span className="hidden sm:inline"> — изменения приходят с задержкой до 30 секунд</span>
          </div>
          <button
            type="button"
            onClick={() => setOutageDismissed(true)}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100"
          >
            Продолжить работу
          </button>
        </div>
      )}
    </Shell>
  )
}
