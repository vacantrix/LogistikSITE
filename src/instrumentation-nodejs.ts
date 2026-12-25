/**
 * Инструментация сервера Next.js (Task 76).
 *
 * onRequestError ловит ВСЕ необработанные ошибки серверной части — маршруты API,
 * рендер и серверные действия — и пишет их в «Журнал событий платформы»
 * (таблица PlatformLog). Так логист видит в интерфейсе реальные сбои платформы,
 * а не только бизнес-события. Запись идёт через lib/platform-log (fire-and-forget):
 * сбой журналирования не влияет на ответ сервера.
 */
import { apiCallLine, logTech } from '@/lib/tech-log'

/**
 * Старт сервера:
 *  — фоновое подведение итогов торгов: срок вышел — победитель получает уведомление сразу,
 *    а не когда кто-то откроет платформу; период — AUCTION_SWEEP_SEC (по умолчанию 30 с, 0 — выкл.);
 *  — фоновый автоприём заявок ATI.SU: заказы биржи, по которым АЭМЗ заключился как
 *    перевозчик, сами попадают в «Мои заявки» (раздел собственного транспорта) —
 *    без ручного внесения; период таймера — ATI_ORDERS_SYNC_SEC (по умолчанию 60 с,
 *    0 — выкл.), сам интервал съёма и выключатель — в настройках автоприёма;
 *  — фоновый съём грузов с закрытых площадок ATI.SU (бесплатный канал): грузи
 *    площадок, где состоит фирма, приходят в раздел ATI.SU → «Площадки»; период
 *    таймера — ATI_BOARDS_SYNC_SEC (по умолчанию 60 с, 0 — выкл.), сам интервал
 *    и выключатель — в настройках канала (по умолчанию выключен);
 *  — фоновая сверка ЭТрН с Диадоком (если интеграция настроена).
 *    Подписи перевозчика (Т2/Т4), УИД ГИС ЭПД и ошибки приходят без участия логиста;
 *    период — DIADOC_SYNC_INTERVAL_SEC (по умолчанию 180 с, 0 — только по кнопке).
 *  — фоновые авто-резервные копии базы (раздел «Функции» → «Резервные копии»):
 *    раз в интервал снимок VACUUM INTO в db/backups + ротация; настройки — там же.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // «сегодня», сроки техосмотра, дата погрузки и исключений прав считаются по часам сервера:
  // на сервере в UTC с 00:00 до 03:00 МСК вчерашняя дата ещё считалась бы сегодняшней.
  // Платформа работает по Москве — часовой пояс процесса задаём явно (APP_TZ — если нужен другой)
  process.env.TZ = process.env.APP_TZ || 'Europe/Moscow'
  // техническая консоль («Логи»): старт сервера — первая строка ленты после запуска
  logTech({ kind: 'system', message: 'Сервер платформы запущен' })
  // техническая консоль: перехват исходящих вызовов серверного кода — что платформа
  // вызывает вовне (ATI.SU, Диадок, Дадата, 2ГИС, OCR-сервис…) и чем отвечает нейросеть.
  installOutgoingFetchTrace()
  // старые «Завод → Порт» и грузы без справочника — к справочникам (идемпотентно)
  await import('@/lib/data-fixes')
    .then(({ normalizeLegacyData }) => normalizeLegacyData())
    .catch((e) => console.error('[data-fixes] не удалось привести данные', e))
  // при горячей перезагрузке в dev register вызывается повторно — таймеры по одному
  const g = globalThis as unknown as {
    __diadocSyncTimer?: ReturnType<typeof setInterval>
    __auctionSweepTimer?: ReturnType<typeof setInterval>
    __atiOrdersTimer?: ReturnType<typeof setInterval>
    __atiBoardsTimer?: ReturnType<typeof setInterval>
    __backupTimer?: ReturnType<typeof setInterval>
  }
  const sweepSec = Number(process.env.AUCTION_SWEEP_SEC ?? 30)
  if (g.__auctionSweepTimer) clearInterval(g.__auctionSweepTimer)
  if (Number.isFinite(sweepSec) && sweepSec > 0) {
    g.__auctionSweepTimer = setInterval(() => {
      void import('@/lib/requests')
        .then(({ sweepAuctions }) => sweepAuctions())
        .catch((e) => console.error('[auction-sweep] сбой подведения итогов', e))
    }, sweepSec * 1000)
  }
  // автоприём заявок ATI.SU: тик проверяет настройки сам (вкл/выкл, интервал,
  // токен биржи) — ошибочный тик пишется в состояние канала, а не в консоль.
  // Период таймера — ATI_ORDERS_SYNC_SEC (по умолчанию 5 с: заказы, по которым
  // грузовладелец принял встречное предложение, появляются почти сразу; сам
  // интервал съёма не ниже 5 с, мгновенный канал — вебхук биржи)
  const atiOrdersSec = Number(process.env.ATI_ORDERS_SYNC_SEC ?? 5)
  if (g.__atiOrdersTimer) clearInterval(g.__atiOrdersTimer)
  if (Number.isFinite(atiOrdersSec) && atiOrdersSec > 0) {
    g.__atiOrdersTimer = setInterval(() => {
      void import('@/lib/kontur/atisu/orders')
        .then(({ autoTick }) => autoTick())
        .catch((e) => console.error('[ati-orders-sync] сбой автоприёма заявок ATI.SU', e))
    }, atiOrdersSec * 1000)
  }
  // грузы с закрытых площадок (бесплатно): тик смотрит настройки сам (вкл/выкл,
  // интервал); период таймера выше интервала съёма не нужен — по умолчанию 60 с
  const atiBoardsSec = Number(process.env.ATI_BOARDS_SYNC_SEC ?? 60)
  if (g.__atiBoardsTimer) clearInterval(g.__atiBoardsTimer)
  if (Number.isFinite(atiBoardsSec) && atiBoardsSec > 0) {
    g.__atiBoardsTimer = setInterval(() => {
      void import('@/lib/kontur/atisu/boards')
        .then(({ boardsTick }) => boardsTick())
        .catch((e) => console.error('[ati-boards-sync] сбой съёма грузов с площадок', e))
    }, atiBoardsSec * 1000)
  }
  // авто-резервные копии базы (раздел «Функции» → «Резервные копии»):
  // тик раз в 10 мин смотрит настройки сам (вкл/выкл, интервал, сколько
  // хранить); снимок — VACUUM INTO в db/backups + ротация; период таймера —
  // BACKUP_TICK_SEC (0 — выкл.)
  const backupSec = Number(process.env.BACKUP_TICK_SEC ?? 600)
  if (g.__backupTimer) clearInterval(g.__backupTimer)
  if (Number.isFinite(backupSec) && backupSec > 0) {
    g.__backupTimer = setInterval(() => {
      void import('@/lib/backup')
        .then(({ backupTick }) => backupTick())
        .catch((e) => console.error('[backup] сбой авто-копий', e))
    }, backupSec * 1000)
  }
  const { diadocConfig, diadocEnabled } = await import('@/lib/diadoc/config')
  const interval = diadocConfig().syncIntervalSec
  if (!diadocEnabled() || interval <= 0) return
  if (g.__diadocSyncTimer) clearInterval(g.__diadocSyncTimer)
  g.__diadocSyncTimer = setInterval(() => {
    void import('@/lib/diadoc/etrn')
      .then(({ syncDiadoc }) => syncDiadoc())
      .catch(() => { /* ошибка уже записана в DiadocState.lastError — покажем в разделе ЭДО */ })
  }, interval * 1000)
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers?: Record<string, string | undefined> },
  context: { routerKind: 'App Router' | 'Pages Router'; routePath?: string; routeType?: string },
): Promise<void> {
  try {
    const { plogError } = await import('@/lib/platform-log')
    await plogError('server', err, {
      type: 'SERVER_ERROR',
      source: request.path,
      message: `Серверная ошибка: ${err instanceof Error ? err.message : String(err)}`,
      meta: {
        path: request.path,
        method: request.method,
        routerKind: context.routerKind,
        routePath: context.routePath ?? null,
        routeType: context.routeType ?? null,
      },
    })
  } catch {
    // журналирование не должно ломать обработку ошибок
  }
}

// ——— Перехват исходящих вызовов серверного кода («Логи»: полная картина) ———
//
// Патчит globalThis.fetch один раз за жизнь процесса: каждый исходящий вызов
// серверного кода (ATI.SU, Диадок, Дадата, 2ГИС, Яндекс, OCR-сервис, мини-
// сервисы) попадает в техническую консоль — метод, адрес, параметры (секреты
// замазаны), код ответа и длительность. Инициатор виден в origin: «Платформа →
// сервис» или «Нейросеть GigaChat». Так в «Логах» видно, что и как вызывается
// со стороны платформы — а не только со стороны человека в браузере.
//
// Фильтры: свой origin (порт 3000) и служебные пути Next не пишутся, чтобы
// не заспамить ленту внутренними переадресациями; ошибки трассировки никогда
// не ломают сам вызов.

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Кто инициатор исходящего вызова — по адресу, куда идёт запрос */
function outgoingOrigin(host: string, port: string): string {
  const h = host.toLowerCase()
  if (h.includes('gigachat') || h.includes('sberbank') || h.includes('giga')) return 'Нейросеть GigaChat'
  if (h.includes('ati.su')) return 'Платформа → ATI.SU'
  if (h.includes('sbis') || h.includes('diadoc')) return 'Платформа → Диадок'
  if (h.includes('dadata')) return 'Платформа → Дадата'
  if (h.includes('2gis')) return 'Платформа → 2ГИС'
  if (h.includes('yandex')) return 'Платформа → Яндекс'
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1') {
    if (port === '3020' || h.includes('ocr')) return 'Платформа → OCR-сервис'
    if (port === '3003' || h.includes('ws')) return 'Платформа → WS-шина'
    return `Платформа → мини-сервис :${port}`
  }
  return `Платформа → ${h}`
}

/** Писать ли вызов в консоль: http/https, не свой сервер и не внутренности Next */
function shouldTraceOutgoing(u: URL): boolean {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const self =
    (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === '::1')
    && (u.port === '3000' || u.port === '')
  if (self) return false
  if (u.pathname.startsWith('/_next/')) return false
  return true
}

/** Адрес без секретов: query-параметры token/t/password замазываются */
function cleanOutgoingUrl(u: URL): string {
  for (const k of [...u.searchParams.keys()]) {
    if (/^(t|token|password|secret|key)$/i.test(k)) u.searchParams.set(k, '***')
  }
  return `${u.host}${u.pathname}${u.search}`.slice(0, 300)
}

function installOutgoingFetchTrace(): void {
  const g = globalThis as unknown as { __aemzOutgoingTrace?: boolean }
  if (g.__aemzOutgoingTrace) return
  g.__aemzOutgoingTrace = true
  const original = globalThis.fetch as FetchLike
  if (typeof original !== 'function') return
  const traced: FetchLike = async function tracedFetch(input, init) {
    // адрес вызова: относительные пути и не-http(s) — трассировка не нужна
    let u: URL | null = null
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      u = new URL(raw)
    } catch {
      u = null
    }
    if (!u || !shouldTraceOutgoing(u)) return original.call(globalThis, input, init)
    const method = String(
      init?.method ?? (typeof input === 'object' && input !== null && !('href' in input) && 'method' in input ? input.method : 'GET'),
    ).toUpperCase()
    const t0 = Date.now()
    // параметры вызова: тело запроса строкой (секреты замажет logTech)
    let detail: string | null = null
    try {
      if (typeof init?.body === 'string') detail = JSON.stringify({ запрос: init.body.slice(0, 1200) })
      else if (init?.body instanceof FormData) detail = JSON.stringify({ запрос: { форма: [...init.body.keys()].slice(0, 30) } })
      else if (init?.body instanceof Blob) detail = JSON.stringify({ запрос: { файл: `${init.body.type || 'бинарный'} · ${init.body.size} байт` } })
    } catch { /* детали не критичны */ }
    const path = cleanOutgoingUrl(u)
    const origin = outgoingOrigin(u.hostname, u.port)
    try {
      const res = await original.call(globalThis, input, init)
      const ms = Date.now() - t0
      logTech({
        kind: 'api',
        level: res.status >= 500 ? 'ERROR' : res.status >= 400 ? 'WARN' : 'INFO',
        method,
        path,
        status: res.status,
        ms,
        origin,
        message: apiCallLine(method, path, res.status, ms),
        detail,
      })
      return res
    } catch (e) {
      const ms = Date.now() - t0
      const why = e instanceof Error ? e.message : String(e)
      logTech({
        kind: 'api',
        level: 'ERROR',
        method,
        path,
        status: null,
        ms,
        origin,
        message: `${method} ${path} → сбой сети (${why})`,
        detail,
      })
      throw e
    }
  }
  globalThis.fetch = traced as typeof globalThis.fetch
}
