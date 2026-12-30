'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { InfoTip, SectionHeader, useLiveTab } from '@/components/platform/common'
import { useToast } from '@/hooks/use-toast'
import { fmtDateTime } from '@/lib/kontur/client-types'
import { authFetch } from '@/lib/kontur/session-token'
import {
  BadgeCheck, CircleCheck, Download, Eye, EyeOff, Inbox, KeyRound, Loader2, RefreshCw, Trash2, Webhook, Zap,
} from 'lucide-react'

// ---------------------------------------------------------------------------
// Раздел «Функции» → «Токены и ключи»: ключи внешних сервисов платформы.
// Оба интеграционных ключа в одном месте — чтобы рабочие разделы оставались
// чистыми реестрами:
//
// 1) Токен ATI.SU — приоритет у переменной окружения ATISU_TOKEN; сохранённый
//    здесь токен действует, когда переменная не задана. Сам секрет наружу не
//    отдаётся — только маска и срок действия. Канал автоприёма: съём заказов
//    перевозчика из ATI.SU API (интервал — от 5 с) и вебхук биржи «orders».
//
// 2) Ключ DaData «Подсказки» — поиск контрагентов по названию (с показом ИНН)
//    и подсказки адресов России (ФИАС). Приоритет у ENV (DADATA_API_KEY);
//    подтверждённый ключ сохраняется в базу и подхватывается сразу, без
//    перезапуска сервера. Бесплатный тариф — 10 000 запросов в день.
// ---------------------------------------------------------------------------

type TokenInfo = {
  configured: boolean
  source: 'env' | 'db' | null
  masked: string | null
  expiresAt: string | null
  daysLeft: number | null
  clientId: string | null
  /** приложение из кабинета ATI.SU («Мои токены») — вставляется с токеном */
  appName: string | null
  appId: string | null
  firmName: string | null
}

/** состояние ключа DaData — /api/dadata/key */
type DadataInfo = {
  configured: boolean
  source: 'env' | 'db' | null
  keyMasked: string | null
  envPriority: boolean
}

/** состояние канала площадок (грузы) — приходит вместе с токеном */
type BoardsState = {
  enabled: boolean
  intervalSec: number
  lastSyncAt: string | null
  lastOk: boolean
  seen: number
  lastError: string | null
}

type SyncState = {
  enabled: boolean
  intervalSec: number
  lastSyncAt: string | null
  lastOk: boolean
  lastTrigger: string
  lastCreated: number
  lastUpdated: number
  totalImported: number
  lastError: string | null
}

type AutoWebhook = {
  registered: boolean
  id: string | null
  callback: string | null
  status: string | null
  error: string | null
  registeredAt: string | null
  keyMasked: string | null
}

type AutoState = {
  configured: boolean
  state: SyncState
  recent: { id: string; from: string; to: string; cargo: string; rate: number | null; source: string; createdAt: string }[]
  webhook: AutoWebhook | null
}

const INTERVALS: { value: number; label: string }[] = [
  { value: 5, label: '5 секунд' },
  { value: 10, label: '10 секунд' },
  { value: 30, label: '30 секунд' },
  { value: 60, label: '1 минута' },
  { value: 300, label: '5 минут' },
  { value: 1800, label: '30 минут' },
]

const SOURCE_LABEL: Record<string, string> = { auto: 'съём API', webhook: 'вебхук', demo: 'демо' }

function humanInterval(sec: number): string {
  const found = INTERVALS.find((i) => i.value === sec)
  if (found) return found.label
  if (sec < 60) return `${sec} с`
  if (sec < 3600) return `${Math.round(sec / 60)} мин`
  return 'раз в час'
}

export function AtiTokenTab({ liveTick }: { liveTick: number }) {
  const { toast } = useToast()
  const [token, setToken] = useState<TokenInfo | null>(null)
  const [state, setState] = useState<SyncState | null>(null)
  const [boards, setBoards] = useState<BoardsState | null>(null)
  const [auto, setAuto] = useState<AutoState | null>(null)
  const [dadata, setDadata] = useState<DadataInfo | null>(null)
  const [dadataKey, setDadataKey] = useState('')
  const [showDadataKey, setShowDadataKey] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  // форма подключения: ВСЕ данные приложения из кабинета ATI.SU
  const [appName, setAppName] = useState('')
  const [appId, setAppId] = useState('')
  const [secret, setSecret] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [callbackUrl, setCallbackUrl] = useState('')

  const load = useCallback(async () => {
    try {
      const [tokenRes, autoRes, dadataRes] = await Promise.all([
        authFetch('/api/atisu/token'),
        authFetch('/api/atisu/orders-auto'),
        authFetch('/api/dadata/key'),
      ])
      const tokenJson = await tokenRes.json().catch(() => null)
      const autoJson = await autoRes.json().catch(() => null)
      if (tokenRes.ok && tokenJson) {
        setToken(tokenJson.token as TokenInfo)
        setState(tokenJson.state as SyncState)
        if (tokenJson.boards) setBoards(tokenJson.boards as BoardsState)
      }
      if (autoRes.ok && autoJson) setAuto(autoJson as AutoState)
      if (dadataRes.ok) {
        const dj = await dadataRes.json().catch(() => null)
        if (dj) setDadata(dj as DadataInfo)
      }
    } catch {
      /* тихо: следующее обновление повторит */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  // живое состояние: изменения канала (демо-приём, вебхук) приходят мгновенно
  useLiveTab(load, liveTick)

  // ——— ПОДКЛЮЧИТЬ И ЗАПУСТИТЬ (директива 2026-12-17: при сбросе полномочий
  // токена пользователь сам запускает ATI.SU API с платформы): вставляем все
  // данные приложения из кабинета — платформа проверяет токен живым запросом,
  // сохраняет, включает оба канала автоприёма и сразу снимает заказы и грузы ———
  const connect = useCallback(async () => {
    setBusy('save')
    try {
      const res = await authFetch('/api/atisu/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          token: secret,
          appName: appName || undefined,
          appId: appId || undefined,
          expiresAt: expiresAt || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setToken(json.token as TokenInfo)
      setState(json.state as SyncState)
      if (json.boards) setBoards(json.boards as BoardsState)
      setSecret('')
      setAppName('')
      setAppId('')
      toast({ title: 'ATI.SU API запущен с платформы', description: json.message })
    } catch (e) {
      toast({ title: 'Не удалось подключить ATI.SU API', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }, [secret, appName, appId, expiresAt, toast])

  const clearToken = useCallback(async () => {
    setBusy('clear')
    try {
      const res = await authFetch('/api/atisu/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear' }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setToken(json.token as TokenInfo)
      toast({ title: 'Сохранённый токен убран', description: json.message })
    } catch (e) {
      toast({ title: 'Не удалось убрать токен', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }, [toast])

  const channelAction = useCallback(async (body: Record<string, unknown>) => {
    const what = String(body.action ?? '')
    setBusy(what)
    try {
      const res = await authFetch('/api/atisu/orders-auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      if (json.state) setState(json.state as SyncState)
      toast({ title: 'Автоприём заявок', description: json.message })
      return { ok: true }
    } catch (e) {
      toast({ title: 'Не получилось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
      return { ok: false }
    } finally {
      setBusy('')
      // карточку канала перечитываем после каждого действия: съём/демо/вебхук
      // меняют список последних заявок и состояние вебхука
      void load()
    }
  }, [toast, load])

  // ——— DADATA: подтвердить ключ живой проверкой / отозвать ———
  const confirmDadata = useCallback(async () => {
    setBusy('dadata-save')
    try {
      const res = await authFetch('/api/dadata/key', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: dadataKey.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setDadata(json.dadata as DadataInfo)
      setDadataKey('')
      toast({
        title: 'Ключ DaData подтверждён',
        description: json.test?.firm
          ? `Живая проверка нашла организацию «${json.test.firm}» — поиск компаний по названию с ИНН работает`
          : json.message,
      })
    } catch (e) {
      toast({ title: 'Ключ не подтверждён', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }, [dadataKey, toast])

  const clearDadata = useCallback(async () => {
    setBusy('dadata-clear')
    try {
      const res = await authFetch('/api/dadata/key', { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setDadata(json.dadata as DadataInfo)
      toast({ title: 'Ключ DaData отозван', description: json.message })
    } catch (e) {
      toast({ title: 'Не удалось отозвать ключ', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy('')
    }
  }, [toast])

  const st = state
  const tokenFromEnv = token?.source === 'env'
  const tokenSaved = token?.source === 'db'

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Функции платформы"
        tone="amber"
        title="Токены и ключи"
        desc="Здесь вы можете подключить внешние сервисы: токен ATI.SU с каналом автоприёма заказов и грузов (вебхук + съём каждые 5 секунд) и ключ DaData — поиск контрагентов по названию с ИНН и подсказки адресов. Каждый ключ вы можете проверить живым запросом прямо в этом разделе — он подхватывается сразу, без перезапуска сервера."
      >
        {/* карточка живёт сама: события платформы и опрос каждые 15 секунд —
            кнопка «Обновить» не нужна, при догрузке мигает «обновляем…» */}
        <span
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-500"
          title="Карточка токена и канала автоприёма обновляется сама: события платформы и опрос каждые 15 секунд"
        >
          {loading
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            : <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />}
          {loading ? 'обновляем…' : 'автообновление'}
        </span>
      </SectionHeader>

      {/* ==================== Токен ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-amber-500" aria-hidden />
            Токен доступа к бирже
            <InfoTip label="Как получить данные приложения">
              <span className="block">Здесь вы можете подключить биржу: данные приложения вы можете получить в личном кабинете ATI.SU — <b>ati.su → «Мои токены»</b> → «Создать временный токен» (приложение api-panda-portal).</span>
              <span className="block">Скопируйте имя, app_id, токен и срок действия — и заполните поля ниже. Если токен сброшен — просто укажите актуальные данные и нажмите кнопку: платформа автоматически проверит ключ и начнёт принимать заказы и грузы.</span>
            </InfoTip>
            {token?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-px text-[10px] font-bold text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
                {tokenFromEnv ? 'задан в окружении' : 'подключён'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-px text-[10px] font-bold text-slate-600">
                не задан
              </span>
            )}
          </div>

          {token?.configured && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <span className="font-mono">{token.masked}</span>
              {token.daysLeft != null && (
                <span className={token.daysLeft <= 3 ? 'font-semibold text-amber-700' : ''}>
                  до {(token.expiresAt ?? '').slice(0, 10)} · осталось {token.daysLeft} дн.
                </span>
              )}
              {token.firmName && <span className="font-medium text-slate-800">{token.firmName}</span>}
              {token.appName && <span className="text-slate-500">приложение {token.appName}</span>}
              {token.appId && (
                <span className="font-mono text-slate-500" title="app_id приложения ATI.SU">
                  {token.appId.slice(0, 8)}…{token.appId.slice(-4)}
                </span>
              )}
              {!token.firmName && token.clientId && <span className="text-slate-500">контакт {token.clientId}</span>}
            </div>
          )}

          {tokenFromEnv && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2 text-xs leading-relaxed text-sky-800">
              Сейчас действует <b>ATISU_TOKEN из настроек сервера</b> (.env) — он имеет приоритет.
              Сохранённый ниже токен начнёт действовать, когда переменную уберут.
            </div>
          )}

          {/* Форма: подключение приложения ATI.SU — все данные из кабинета */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="grid gap-2.5 lg:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ati-token-app" className="text-xs text-slate-600">Приложение</Label>
                <Input
                  id="ati-token-app"
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder="api-panda-portal"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 font-mono text-xs"
                  title="Имя приложения из кабинета ATI.SU («Мои токены») — для отображения"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ati-token-appid" className="text-xs text-slate-600">app_id</Label>
                <Input
                  id="ati-token-appid"
                  type="text"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="8cba5266…"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 font-mono text-xs"
                  title="app_id приложения из кабинета ATI.SU — идентификатор, не секрет"
                />
              </div>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-[1fr_11rem]">
              <div className="space-y-1.5">
                <Label htmlFor="ati-token-secret" className="text-xs text-slate-600">
                  {tokenSaved ? 'Новый токен (замена подключённого)' : 'Токен (app_secret)'}
                </Label>
                <div className="relative">
                  <Input
                    id="ati-token-secret"
                    type={showSecret ? 'text' : 'password'}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder="секрет приложения из «Мои токены»"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-9 pr-9 font-mono text-xs"
                  />
                  <button
                    type="button"
                    aria-label={showSecret ? 'Скрыть токен' : 'Показать токен'}
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-700"
                  >
                    {showSecret ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ati-token-expires" className="text-xs text-slate-600">Действует до</Label>
                <Input
                  id="ati-token-expires"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm" className="h-9"
                onClick={() => void connect()}
                disabled={busy === 'save' || secret.trim().length < 16}
                title="Здесь вы можете проверить токен живым запросом к ATI.SU API, сохранить его, включить каналы автоприёма и сразу снять заказы и грузы площадок"
              >
                {busy === 'save' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Zap className="mr-1 h-3.5 w-3.5" />}
                Подключить и запустить
              </Button>
              {tokenSaved && (
                <Button size="sm" variant="outline" className="h-9" onClick={() => void clearToken()} disabled={busy === 'clear'}>
                  {busy === 'clear' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="mr-1 h-3.5 w-3.5" />}
                  Убрать сохранённый
                </Button>
              )}
              <span className="text-[11px] text-slate-400">Токен хранится в базе платформы и не показывается целиком</span>
            </div>
            {tokenSaved && (
              <p className="text-[11px] leading-relaxed text-slate-500">
                Подключено. Если токен сброшен (истёк срок или ключ перевыпущен в кабинете ATI.SU) —
                вы можете вставить новые данные в форму и снова нажать «Подключить и запустить»:
                каналы подхватят ключ сами, без перезапуска платформы.
              </p>
            )}
          </div>

          {/* статус каналов после подключения: заказы + грузы площадок */}
          {(st || boards) && token?.configured && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1" title="Съём заказов биржи, где АЭМЗ — перевозчик">
                <Inbox className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                заказы: {st?.enabled ? <b className="text-emerald-700">канал включён</b> : <span>выключен</span>}
              </span>
              <span className="inline-flex items-center gap-1" title="Съём грузов с закрытых площадок — наполняет «Карту» и «Список»">
                <Download className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                грузы площадок: {boards?.enabled ? <b className="text-emerald-700">канал включён</b> : <span>выключен</span>}
              </span>
              {boards?.lastSyncAt && (
                <span title="Время и объём последнего съёма грузов с площадок">
                  съём: {fmtDateTime(boards.lastSyncAt)} · {boards.seen} грузов
                </span>
              )}
              {boards?.lastError && <span className="text-amber-700">{boards.lastError}</span>}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ==================== Канал автоприёма ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <Zap className="h-4 w-4 text-slate-400" aria-hidden />
            Автоприём заказов
            <InfoTip label="Что делает автоприём">
              <span className="block">Заказы, по которым вы заключились как перевозчик, платформа забирает сама и показывает в реестре заказов ATI.SU.</span>
              <span className="block">Руками вносить ничего не нужно; скорость — съём каждые N секунд, мгновенно — вебхуком.</span>
            </InfoTip>
            {st && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-px text-[10px] font-bold ${st.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                <span className={`h-2 w-2 rounded-full ${st.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
                {st.enabled ? 'работает' : 'выключен'}
              </span>
            )}
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-slate-500">{st?.enabled ? 'вкл.' : 'выкл.'}</span>
              <Switch
                checked={st?.enabled ?? false}
                disabled={!st}
                onCheckedChange={(v) => void channelAction({ action: 'toggle', enabled: v === true })}
                aria-label="Автоприём заказов ATI.SU"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="ati-auto-interval" className="text-xs text-slate-500">съём каждые</label>
            <select
              id="ati-auto-interval"
              value={st?.intervalSec ?? 5}
              disabled={!st || busy === 'interval'}
              onChange={(e) => void channelAction({ action: 'interval', seconds: Number(e.target.value) })}
              className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
            >
              {INTERVALS.map((i) => (
                <option key={i.value} value={i.value}>{i.label}</option>
              ))}
              {st && !INTERVALS.some((i) => i.value === st.intervalSec) && (
                <option value={st.intervalSec}>{humanInterval(st.intervalSec)}</option>
              )}
            </select>
            <Button size="sm" variant="outline" className="h-8" onClick={() => void channelAction({ action: 'run' })} disabled={!st || busy === 'run'}>
              {busy === 'run' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Съём сейчас
            </Button>
            <Button size="sm" variant="outline" className="h-8" onClick={() => void channelAction({ action: 'demo' })} disabled={busy === 'demo'} title="Проверка канала: заказ появляется в реестре сам, без ключа биржи">
              {busy === 'demo' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Inbox className="mr-1 h-3.5 w-3.5" />}
              Демо: пришла заявка
            </Button>
          </div>

          {st && (
            <div className="text-xs text-slate-600">
              {st.lastSyncAt ? (
                <>
                  Последний приём: {fmtDateTime(st.lastSyncAt)}
                  {st.lastOk ? ` · новых ${st.lastCreated}, обновлено ${st.lastUpdated}` : ` · сбой: ${st.lastError}`}
                </>
              ) : (
                'Съём ещё не выполнялся'
              )}
              <span className="text-slate-400"> · всего принято {st.totalImported}</span>
            </div>
          )}

          {auto && !auto.configured && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
              Токен не задан: реальный съём заказов заработает после подключения биржи (карточка выше).
              «Демо: пришла заявка» показывает канал целиком — заказ появляется в реестре сам.
            </div>
          )}

          {/* Вебхук биржи */}
          {auto?.webhook && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                <Webhook className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                Вебхук биржи — мгновенный канал
                {(() => {
                  const w = auto.webhook
                  const label = !w.registered ? 'не зарегистрирован' : w.error ? 'ошибка' : w.status === 'active' ? 'активен' : w.status === 'verification' || w.status === 'created' ? 'проверяется' : w.status ?? '—'
                  const tone = !w.registered ? 'bg-slate-200 text-slate-600' : w.error || (w.status ?? '').includes('fail') ? 'bg-red-100 text-red-700' : w.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                  return (
                    <span className={`rounded-full px-2 py-px text-[10px] font-bold ${tone}`} title={w.error ?? undefined}>
                      {label}
                    </span>
                  )
                })()}
                {auto.webhook.registered && auto.webhook.callback && (
                  <span className="max-w-72 truncate font-normal text-slate-500" title={auto.webhook.callback}>{auto.webhook.callback}</span>
                )}
              </div>
              {auto.webhook.registered && (
                <p className="text-[11px] leading-relaxed text-slate-500">
                  {auto.webhook.error
                    ? auto.webhook.error
                    : `Подписка «orders» в ATI.SU${auto.webhook.keyMasked ? ` · ключ ${auto.webhook.keyMasked}` : ''}: заказы, по которым грузовладелец принял ваше встречное предложение, приходят сразу — без ожидания съёма.`}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  value={callbackUrl}
                  onChange={(e) => setCallbackUrl(e.target.value)}
                  placeholder="https://<домен платформы>/kontur/api/atisu/orders-webhook"
                  className="h-8 min-w-64 flex-1 rounded-lg border border-slate-300 bg-white px-2 text-xs outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
                  aria-label="Публичный HTTPS-адрес вебхука ATI.SU"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={busy === 'webhook-register' || !callbackUrl.trim().startsWith('https://')}
                  onClick={() => void channelAction({ action: 'webhook-register', callbackUrl: callbackUrl.trim() })}
                  title="Зарегистрировать подписку «orders» в ATI.SU (POST /webhooks/v1/create)"
                >
                  {busy === 'webhook-register' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Webhook className="mr-1 h-3.5 w-3.5" />}
                  Зарегистрировать
                </Button>
                <Button size="sm" variant="outline" className="h-8" disabled={busy === 'webhook-refresh'} onClick={() => void channelAction({ action: 'webhook-refresh' })}>
                  {busy === 'webhook-refresh' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
                  Статус
                </Button>
                <Button size="sm" variant="outline" className="h-8" disabled={busy === 'webhook-test'} onClick={() => void channelAction({ action: 'webhook-test' })} title="Прогон сообщения той же формы, что присылает биржа">
                  {busy === 'webhook-test' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Inbox className="mr-1 h-3.5 w-3.5" />}
                  Тест: пришла заявка
                </Button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Требования ATI.SU к адресу: HTTPS и публичный IPv4 (не localhost), уникальный URL.
                При регистрации биржа проверит адрес GET-запросом с challenge — платформа отвечает сама.
              </p>
            </div>
          )}

          {/* Последние авто-заявки */}
          {auto?.recent && auto.recent.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <CircleCheck className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                Последние авто-заявки
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {auto.recent.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1.5 text-xs">
                    <span className="font-medium text-slate-800">{r.from} → {r.to}</span>
                    <span className="max-w-48 truncate text-slate-500">{r.cargo}</span>
                    {r.rate != null && <span className="font-semibold text-slate-700">{r.rate.toLocaleString('ru-RU')} ₽</span>}
                    <span
                      className={`ml-auto rounded-full px-1.5 py-px text-[10px] font-bold ${
                        r.source === 'demo' ? 'bg-amber-100 text-amber-700' : 'bg-sky-100 text-sky-700'
                      }`}
                      title={r.source === 'webhook' ? 'Прислана вебхуком биржи — мгновенно' : r.source === 'demo' ? 'Демо-приём канала' : 'Снята из ATI.SU API по расписанию'}
                    >
                      {SOURCE_LABEL[r.source] ?? r.source}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
            <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden />
            Каналы приёма: съём из ATI.SU API (POST /v1.2/orders/search, роль «Перевозчик») и вебхук биржи
            POST /kontur/api/atisu/orders-webhook — заказ становится заявкой сразу. Реестр заказов обновляется
            сам, без обновления страницы.
          </p>
        </CardContent>
      </Card>

      {/* ==================== Ключ DaData ==================== */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-sky-500" aria-hidden />
            Ключ DaData — компании и адреса
            <InfoTip label="Зачем ключ DaData">
              <span className="block"><b>Поиск контрагентов по названию</b>: начните вводить организацию в любом поле выбора компании — под полем появятся карточки из DaData с ИНН, КПП, адресом и статусом. Реквизиты подставляются автоматически.</span>
              <span className="block"><b>Подсказки адресов</b> (ФИАС): точные адреса с домом и индексом в полях «Точка А/Б» и адресах регистрации. Без ключа адреса ищутся через геокодер OSM — поле остаётся рабочим.</span>
              <span className="block">Ключ — профиль dadata.ru → «Интеграции» → API-ключ. Бесплатный тариф: 10 000 запросов в день.</span>
            </InfoTip>
            {dadata?.configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-px text-[10px] font-bold text-emerald-700">
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
                {dadata.source === 'env' ? 'задан в окружении' : 'подтверждён'}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-px text-[10px] font-bold text-slate-600">
                не задан — компании ищутся только по кэшу
              </span>
            )}
          </div>

          {dadata?.configured && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <span className="font-mono">{dadata.keyMasked}</span>
              <span className="text-slate-500">
                источник: {dadata.source === 'env' ? '.env сервера (DADATA_API_KEY) — приоритет' : 'база платформы (подтверждён с этой страницы)'}
              </span>
            </div>
          )}

          {dadata?.envPriority && (
            <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2 text-xs leading-relaxed text-sky-800">
              Сейчас действует <b>DADATA_API_KEY из настроек сервера</b> (.env) — он имеет приоритет.
              Ключ, подтверждённый ниже, начнёт действовать, когда переменную уберут.
            </div>
          )}

          {/* Форма: вставка ключа + живая проверка + сохранение */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="space-y-1.5">
              <Label htmlFor="dadata-key" className="text-xs text-slate-600">
                {dadata?.source === 'db' ? 'Новый ключ (замена подтверждённого)' : 'API-ключ DaData'}
              </Label>
              <div className="relative">
                <Input
                  id="dadata-key"
                  type={showDadataKey ? 'text' : 'password'}
                  value={dadataKey}
                  onChange={(e) => setDadataKey(e.target.value)}
                  placeholder="API-ключ из профиля dadata.ru → «Интеграции»"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 pr-9 font-mono text-xs"
                />
                <button
                  type="button"
                  aria-label={showDadataKey ? 'Скрыть ключ' : 'Показать ключ'}
                  onClick={() => setShowDadataKey((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-700"
                >
                  {showDadataKey ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm" className="h-9"
                onClick={() => void confirmDadata()}
                disabled={busy === 'dadata-save' || dadataKey.trim().length < 16}
                title="Проверить ключ живым запросом к DaData (поиск организации по названию) и сохранить — подсказки заработают сразу"
              >
                {busy === 'dadata-save' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Zap className="mr-1 h-3.5 w-3.5" />}
                Подтвердить
              </Button>
              {dadata?.source === 'db' && (
                <Button size="sm" variant="outline" className="h-9" onClick={() => void clearDadata()} disabled={busy === 'dadata-clear'}>
                  {busy === 'dadata-clear' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="mr-1 h-3.5 w-3.5" />}
                  Отозвать
                </Button>
              )}
              <span className="text-[11px] text-slate-400">Ключ хранится в базе платформы и не показывается целиком</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              После подтверждения поиск компаний по названию заработает во всех полях выбора организации:
              заказчик, грузополучатель, контрагент, фирма на бирже, компания в «Памяти контактов» — с показом
              ИНН, КПП и адреса из DaData. Подсказки адресов тоже станут точнее (ФИАС вместо OSM).
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
