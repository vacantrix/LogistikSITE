'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, CardContent } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { Switch } from '@/components/kontur/ui/switch'
import { InfoTip, Pill } from './bits'
import { fmtDateTime, type StateResponse, type Trip } from '@/lib/kontur/client-types'
import { AtiSuMarketPanel, type MarketMode } from './AtiSuMarketPanel'
import { AtiAiSearchDialog } from './AtiAiSearchDialog'
import { useToast } from '@/hooks/use-toast'
import {
  BadgeCheck, Calculator, FileCheck2, History, Inbox, Loader2, MapPin, RefreshCw, Repeat2, Route,
  Save, Search, Star, Truck, Webhook, Zap,
} from 'lucide-react'
import { apiFetch as fetch } from '@/lib/kontur/base-path'

// ---------------------------------------------------------------------------
// Раздел «ATI.SU» — биржа грузов для логиста: поиск грузов, заявки по
// договорённостям, обратные рейсы и вспомогательные списки. Навигация плоская
// (один уровень), интерфейс рабочий — без технических подробностей интеграции.
// ---------------------------------------------------------------------------

type AtiStatus = {
  configured: boolean
  token: { expiresAt: string | null; daysLeft: number | null; clientId: string | null }
  balance: number | null
  trucksCount: {
    firm_trucks_count: number
    unpublished_firm_trucks_count: number
  } | null
  live: { ok: boolean; error: string | null }
  trucksError?: string | null
}

type Sub = MarketMode | 'backhaul'

/** «21.11» из ISO-даты; null, если даты нет */
function fmtDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}

export function AtiSuPanel({ state, initialSub = 'search', onChanged, onOpenTrip, onOpenAi, marketFilters }: {
  state: StateResponse
  /** стартовый подраздел: 'deals' — когда ведём пользователя к сделке из других разделов */
  initialSub?: 'search' | 'deals'
  /** обновление состояния после планирования груза (связка с «Занятостью» и «Планированием») */
  onChanged?: () => void
  /** переход к карточке рейса запланированного груза в «Заказах» */
  onOpenTrip?: (tripId: string) => void
  /** переход к разделу «ИИ-помощник» (список нейросети) из окна поиска */
  onOpenAi?: () => void
  /** фильтры от нейросети (ai-links → filters): витрина применяет их сама по ts */
  marketFilters?: { filters: Record<string, string>; ts: number } | null
}) {
  const [sub, setSub] = useState<Sub>(initialSub)
  const [status, setStatus] = useState<AtiStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)
  const [dealsCount, setDealsCount] = useState(0)

  const loadStatus = useCallback(async () => {
    setStatusLoading(true)
    try {
      const res = await fetch('/api/atisu/status')
      setStatus(await res.json())
    } catch {
      setStatus(null)
    } finally {
      setStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const connected = !!status?.configured && status.live.ok
  const lostLink = !!status?.configured && !status.live.ok

  return (
    <div className="space-y-4">
      {/* Состояние биржи: одна компактная строка */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Truck className="h-4 w-4 text-slate-400" aria-hidden />
            Биржа ATI.SU
            {connected ? (
              <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />Подключено</Pill>
            ) : lostLink ? (
              <Pill className="bg-slate-100 text-slate-700"><span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />Нет связи</Pill>
            ) : (
              <Pill className="bg-slate-100 text-slate-600" title="Демо-режим">Демо-данные</Pill>
            )}
          </div>

          {status?.configured && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              {status.balance != null && (
                <span>баланс: <b className="text-slate-900">{status.balance.toLocaleString('ru-RU')} ₽</b></span>
              )}
              {fmtDay(status.token.expiresAt) && (
                <span className={(status.token.daysLeft ?? 99) <= 3 ? 'font-semibold text-amber-700' : ''}>
                  ключ до {fmtDay(status.token.expiresAt)}
                  {status.token.daysLeft != null ? ` · осталось ${status.token.daysLeft} дн.` : ''}
                </span>
              )}
              {status.trucksCount != null && (
                <span>машин на бирже: <b className="text-slate-900">{status.trucksCount.firm_trucks_count}</b></span>
              )}
            </div>
          )}

          {/* ИИ-поиск + связь: справа в ряд; окно «что найти» открывает нейросеть,
              которая видит и грузы, и поиск машин */}
          <div className="ml-auto flex items-center gap-2">
            <AtiAiSearchDialog onOpenAi={onOpenAi} />
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => void loadStatus()}
              disabled={statusLoading}
            >
              {statusLoading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Проверить связь
            </Button>
          </div>

          {lostLink && (
            <div className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle" aria-hidden />
              Связь с ATI.SU не отвечает — показатели могли обновиться не полностью. Попробуйте «Проверить связь» ещё раз.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Автоприём заявок: заказы, по которым заключились как перевозчик, приходят сами */}
      <AutoReceiveCard onChanged={onChanged} onDealsOpen={() => setSub('deals')} />

      {/* Плоская навигация: три основных раздела + служебные списки */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 text-sm">
          {([
            ['search', 'Поиск грузов', Search],
            ['deals', 'Мои заявки', FileCheck2],
            ['backhaul', 'Обратные рейсы', Repeat2],
          ] as const).map(([id, title, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSub(id)}
              aria-current={sub === id ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium transition-colors ${
                sub === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {title}
              {id === 'deals' && dealsCount > 0 && (
                <span className="rounded-full bg-slate-200 px-1.5 text-[10px] font-bold text-slate-700">{dealsCount}</span>
              )}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1 px-1 text-xs">
          {([
            ['saved', 'Сохранённые фильтры', Save],
            ['history', 'История поиска', History],
            ['transport', 'По транспорту', Truck],
            ['tracked', 'Отслеживаемые', Star],
          ] as const).map(([id, title, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSub(id)}
              aria-current={sub === id ? 'true' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors ${
                sub === id ? 'font-semibold text-slate-900' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <Icon className="h-3 w-3" aria-hidden />
              {title}
            </button>
          ))}
        </div>
      </div>

      {sub === 'backhaul' ? (
        <BackhaulDemo state={state} />
      ) : (
        <AtiSuMarketPanel state={state} mode={sub} onModeChange={setSub} onDealsCount={setDealsCount} onChanged={onChanged} onOpenTrip={onOpenTrip} appliedFilters={marketFilters} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Автоприём заявок ATI.SU: заказы биржи, по которым АЭМЗ заключился как
// перевозчик, попадают в «Мои заявки» без ручного внесения — по расписанию
// из ATI.SU API (фоновый таймер) или мгновенно вебхуком биржи. Здесь —
// управление каналом: вкл/выкл, интервал, съём сейчас, демо-приём и
// последние заведённые заявки.
// ---------------------------------------------------------------------------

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
  state: {
    enabled: boolean
    intervalMin: number
    lastSyncAt: string | null
    lastOk: boolean
    lastTrigger: string
    lastCreated: number
    lastUpdated: number
    totalImported: number
    lastError: string | null
  }
  recent: { id: string; from: string; to: string; cargo: string; rate: number | null; source: string; createdAt: string; stage: string }[]
  webhook: AutoWebhook | null
}

const AUTO_SOURCE_LABEL: Record<string, string> = {
  auto: 'авто',
  webhook: 'вебхук',
  demo: 'демо',
}

function AutoReceiveCard({ onChanged, onDealsOpen }: { onChanged?: () => void; onDealsOpen: () => void }) {
  const { toast } = useToast()
  const [data, setData] = useState<AutoState | null>(null)
  const [busy, setBusy] = useState('')
  const [callbackUrl, setCallbackUrl] = useState('')

  const load = useCallback(async (silent = false) => {
    try {
      const res = await fetch('/api/atisu/orders-auto')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setData(await res.json())
    } catch {
      // карточка состояния не критична для остальной панели — тихо остаёмся без статуса
      if (!silent) setData(null)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const action = useCallback(
    async (body: Record<string, unknown>): Promise<boolean> => {
      const what = String(body.action ?? '')
      setBusy(what)
      try {
        const res = await fetch('/api/atisu/orders-auto', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
        toast({ title: 'Автоприём заявок', description: json.message })
        if (what === 'demo' || what === 'webhook-test') {
          onDealsOpen() // заявка уже в «Моих заявках» — показываем её сразу
          onChanged?.()
        } else if (what === 'run') {
          onChanged?.()
        }
        await load(true)
        return json.ok !== false
      } catch (e) {
        toast({ title: 'Автоприём: не получилось', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
        return false
      } finally {
        setBusy('')
      }
    },
    [load, onChanged, onDealsOpen, toast],
  )

  const st = data?.state
  const configured = data?.configured ?? false

  return (
    <Card className="rounded-xl border-slate-200 shadow-sm">
      <CardContent className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-900">
          <Zap className="h-4 w-4 text-slate-400" aria-hidden />
          Автоприём заявок
          {st && (
            <Pill className={st.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}>
              <span className={`h-2 w-2 rounded-full ${st.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden />
              {st.enabled ? 'работает' : 'выключен'}
            </Pill>
          )}
          <InfoTip>
            Заказы, по которым вы заключились на ATI.SU как перевозчик, платформа забирает сама
            из ATI.SU API по расписанию и вебхуком биржи — мгновенно. Руками вносить ничего не нужно.
          </InfoTip>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-slate-500">{st?.enabled ? 'вкл.' : 'выкл.'}</span>
            <Switch
              checked={st?.enabled ?? false}
              disabled={!st}
              onCheckedChange={(v) => void action({ action: 'toggle', enabled: v === true })}
              aria-label="Автоприём заявок ATI.SU"
            />
          </div>
        </div>

        <p className="text-xs leading-relaxed text-slate-600">
          Заказы, по которым вы заключились на ATI.SU как перевозчик, попадают в «Мои заявки» сами —
          без ручного внесения. Дальше как обычно: документы → в план на состав.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ati-auto-interval" className="text-xs text-slate-500">съём каждые</label>
          <select
            id="ati-auto-interval"
            value={st?.intervalMin ?? 10}
            disabled={!st || busy === 'interval'}
            onChange={(e) => void action({ action: 'interval', minutes: Number(e.target.value) })}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
          >
            {[5, 10, 15, 30, 60, 120].map((m) => (
              <option key={m} value={m}>{m} мин</option>
            ))}
          </select>
          <Button size="sm" variant="outline" className="h-8" onClick={() => void action({ action: 'run' })} disabled={!st || busy === 'run'}>
            {busy === 'run' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
            Съём сейчас
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => void action({ action: 'demo' })} disabled={busy === 'demo'}>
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

        {!configured && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
            Ключ ATI.SU не подключён (ATISU_TOKEN в .env): реальный съём заказов заработает после
            подключения биржи. «Демо: пришла заявка» показывает канал целиком — заявка появляется в
            «Моих заявках» сама.
          </div>
        )}

        {data?.recent && data.recent.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-700">Последние авто-заявки</div>
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {data.recent.map((r) => (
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
                    {AUTO_SOURCE_LABEL[r.source] ?? 'авто'}
                  </span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={onDealsOpen}
              className="text-xs font-medium text-sky-700 hover:underline"
            >
              Все — в «Моих заявках» →
            </button>
          </div>
        )}

        {data?.webhook && (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
              <Webhook className="h-3.5 w-3.5 text-slate-400" aria-hidden />
              Вебхук биржи — мгновенный канал
              {(() => {
                const w = data.webhook
                const label = !w.registered ? 'не зарегистрирован' : w.error ? 'ошибка' : w.status === 'active' ? 'активен' : w.status === 'verification' || w.status === 'created' ? 'проверяется' : w.status ?? '—'
                const tone = !w.registered ? 'bg-slate-200 text-slate-600' : w.error || (w.status ?? '').includes('fail') ? 'bg-red-100 text-red-700' : w.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                return (
                  <span className={`rounded-full px-2 py-px text-[10px] font-bold ${tone}`} title={w.error ?? undefined}>
                    {label}
                  </span>
                )
              })()}
              {data.webhook.registered && data.webhook.callback && (
                <span className="max-w-72 truncate font-normal text-slate-500" title={data.webhook.callback}>{data.webhook.callback}</span>
              )}
            </div>
            {data.webhook.registered && (
              <p className="text-[11px] leading-relaxed text-slate-500">
                {data.webhook.error
                  ? data.webhook.error
                  : `Подписка «orders» в ATI.SU${data.webhook.keyMasked ? ` · ключ ${data.webhook.keyMasked}` : ''}: заказы, по которым грузовладелец принял ваше встречное предложение, приходят сразу — без ожидания съёма.`}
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
                disabled={!configured || busy === 'webhook-register' || !callbackUrl.trim().startsWith('https://')}
                onClick={() => void action({ action: 'webhook-register', callbackUrl: callbackUrl.trim() })}
                title="Зарегистрировать подписку «orders» в ATI.SU (POST /webhooks/v1/create)"
              >
                {busy === 'webhook-register' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Webhook className="mr-1 h-3.5 w-3.5" />}
                Зарегистрировать
              </Button>
              <Button size="sm" variant="outline" className="h-8" disabled={!configured || busy === 'webhook-refresh'} onClick={() => void action({ action: 'webhook-refresh' })}>
                {busy === 'webhook-refresh' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
                Статус
              </Button>
              <Button size="sm" variant="outline" className="h-8" disabled={busy === 'webhook-test'} onClick={() => void action({ action: 'webhook-test' })} title="Прогон сообщения той же формы, что присылает биржа">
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

        <p className="text-[11px] leading-relaxed text-slate-400">
          Каналы приёма: съём из ATI.SU API (POST /v1.2/orders/search, роль «Перевозчик») и вебхук биржи
          POST /kontur/api/atisu/orders-webhook — заказ становится заявкой сразу.
        </p>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Подбор обратной загрузки для рейса: грузы биржи по направлению, ориентиры
// по ставке и расстоянию, карточка машины для публикации.
// ---------------------------------------------------------------------------

type BackhaulResponse = {
  trip: { id: string; status: string; waitingReturn: boolean; driver: string | null; vehicle: string | null; trailer: string | null }
  direction: { from: string; to: string }
  real: {
    ok: boolean
    error?: string
    total: number
    boards: string[]
    matches: { cargo_number: string; from: string; to: string; cargo: string | null; weight_t: number | null; first_date: string | null; rate: number | null; distance_km: number | null }[]
    latest: { cargo_number: string; from: string; to: string; cargo: string | null; weight_t: number | null; first_date: string | null; rate: number | null; distance_km: number | null }[]
    citiesResolved: Record<string, number | undefined>
  }
  stubs: {
    rates: { data: { direction: string; avg_rate: number; min_rate: number; max_rate: number; per_km: number; samples: number; updated: string } }
    distance: { data: { distance_km: number; duration_hours: number } }
    nearestCities: { data: { city: string; distance_km: number }[] }
  }
  truckDraft: { endpoint: string; dryRun: true; note: string; payload: Record<string, unknown> }
}

function BackhaulDemo({ state }: { state: StateResponse }) {
  const candidates = useMemo<Trip[]>(() => {
    const order: Record<string, number> = { active: 0, draft: 1, completed: 2, cancelled: 3 }
    return [...state.trips].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))
  }, [state.trips])

  const [tripId, setTripId] = useState(candidates[0]?.id ?? '')
  const [data, setData] = useState<BackhaulResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (id: string) => {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/atisu/backhaul?tripId=${encodeURIComponent(id)}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setData(json as BackhaulResponse)
    } catch (e) {
      setError(String(e))
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tripId) void run(tripId)
  }, [tripId, run])

  const trip = candidates.find((t) => t.id === tripId)
  const draftNote = data ? (data.truckDraft.payload as { note?: string }).note : null

  return (
    <div className="space-y-4">
      {/* Выбор рейса */}
      <Card className="rounded-xl border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Repeat2 className="h-4 w-4 text-slate-500" />
            Обратная загрузка для рейса
            <InfoTip>
              Подбираем грузы на обратный путь машины: выбираете рейс — показываем подходящие грузы биржи,
              ожидаемую ставку и расстояние.
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={tripId}
              onChange={(e) => setTripId(e.target.value)}
              className="h-9 min-w-72 rounded-lg border border-slate-300 bg-white px-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            >
              {candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  Рейс {t.id.slice(0, 8)} · {t.driver?.fullName ?? '—'} · {t.vehicle?.plate ?? '—'}
                  {t.legs.some((l) => l.type === 'return') ? ' · есть обратное плечо' : t.waitingReturn ? ' · ждёт обратку' : ''}
                </option>
              ))}
            </select>
            <Button size="sm" variant="outline" className="h-9" onClick={() => void run(tripId)} disabled={loading}>
              {loading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Обновить
            </Button>
          </div>
          {trip && (
            <div className="flex flex-wrap gap-2 text-xs text-slate-600">
              <span>{data?.trip.driver ?? trip.driver?.fullName}</span>
              <span className="text-slate-300">·</span>
              <span>{data?.trip.vehicle ?? trip.vehicle?.brand}</span>
              {data?.direction.from && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-semibold text-slate-800">обратка: {data.direction.from} → {data.direction.to}</span>
                </>
              )}
            </div>
          )}
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        </CardContent>
      </Card>

      {data && (
        <>
          {/* Грузы биржи по направлению обратки */}
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                <Search className="h-4 w-4 text-slate-500" />
                Грузы биржи по направлению
                {data.direction.from && (
                  <span className="font-bold">{data.direction.from} → {data.direction.to}</span>
                )}
                <span className="text-xs font-normal text-slate-500">
                  всего доступно: {data.real.total} · площадок: {data.real.boards.length}
                </span>
              </div>
              {data.real.ok ? (
                data.real.matches.length > 0 ? (
                  <LoadTable rows={data.real.matches} />
                ) : (
                  <>
                    <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      Подходящих грузов по этому направлению сейчас нет. Свежие грузы биржи для обзора:
                    </div>
                    <LoadTable rows={data.real.latest} />
                  </>
                )
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                  <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle" aria-hidden />
                  Грузы биржи сейчас не загрузились — попробуйте обновить ещё раз.
                </div>
              )}
            </CardContent>
          </Card>

          {/* Ориентиры по обратке */}
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            Ориентиры по обратке
            <InfoTip>Ставки и расстояния — примерные, чтобы быстро оценить выгоду обратного плеча.</InfoTip>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <InfoCard
              icon={Calculator}
              title="Средняя ставка"
              hint={`${data.stubs.rates.data.direction} · ${data.stubs.rates.data.samples} предложений`}
              rows={[
                ['средняя', `${data.stubs.rates.data.avg_rate.toLocaleString('ru-RU')} ₽`],
                ['мин / макс', `${data.stubs.rates.data.min_rate.toLocaleString('ru-RU')} / ${data.stubs.rates.data.max_rate.toLocaleString('ru-RU')} ₽`],
                ['за км', `${data.stubs.rates.data.per_km} ₽`],
              ]}
            />
            <InfoCard
              icon={Route}
              title="Расстояние обратки"
              hint="маршрут и время в пути"
              rows={[
                ['расстояние', `${data.stubs.distance.data.distance_km} км`],
                ['в пути', `${data.stubs.distance.data.duration_hours} ч`],
              ]}
            />
            <InfoCard
              icon={MapPin}
              title="Города рядом"
              hint="куда расширить поиск обратки"
              rows={data.stubs.nearestCities.data.slice(0, 4).map((c) => [c.city, `${c.distance_km} км`])}
            />
          </div>

          {/* Машина для публикации на бирже */}
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardContent className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                <Truck className="h-4 w-4 text-slate-500" />
                Машина на бирже
                <Pill className="bg-slate-100 text-slate-600">черновик</Pill>
                <InfoTip>
                  Карточка машины для биржи собирается автоматически по рейсу. Публикация включается после
                  подключения к ATI.SU.
                </InfoTip>
              </div>
              {draftNote && <div className="text-xs leading-relaxed text-slate-600">{draftNote}</div>}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

function LoadTable({ rows }: {
  rows: { cargo_number: string; from: string; to: string; cargo: string | null; weight_t: number | null; first_date: string | null; rate: number | null; distance_km: number | null }[]
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
            <th className="px-2.5 py-2 font-medium">Номер</th>
            <th className="px-2.5 py-2 font-medium">Направление</th>
            <th className="px-2.5 py-2 font-medium">Груз</th>
            <th className="px-2.5 py-2 font-medium">Вес, т</th>
            <th className="px-2.5 py-2 font-medium">Погрузка</th>
            <th className="px-2.5 py-2 font-medium">Ставка, ₽</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.cargo_number + i} className="border-b border-slate-100 last:border-0">
              <td className="px-2.5 py-1.5 font-mono text-slate-500">{r.cargo_number}</td>
              <td className="px-2.5 py-1.5 font-medium text-slate-800">{r.from} → {r.to}</td>
              <td className="max-w-40 truncate px-2.5 py-1.5 text-slate-600">{r.cargo ?? '—'}</td>
              <td className="px-2.5 py-1.5 text-slate-600">{r.weight_t ?? '—'}</td>
              <td className="px-2.5 py-1.5 text-slate-600">{r.first_date ?? '—'}</td>
              <td className="px-2.5 py-1.5 text-slate-700">{r.rate != null ? r.rate.toLocaleString('ru-RU') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function InfoCard({ icon: Icon, title, hint, rows }: {
  icon: typeof Calculator
  title: string
  hint: string
  rows: [string, string][]
}) {
  return (
    <Card className="rounded-xl border-slate-200 shadow-sm">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Icon className="h-4 w-4 text-slate-500" aria-hidden />
          {title}
        </div>
        <div className="text-[11px] text-slate-500">{hint}</div>
        <div className="space-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-slate-500">{k}</span>
              <span className="font-semibold text-slate-800">{v}</span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
