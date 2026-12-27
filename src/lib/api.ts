/** Клиентский слой запросов к API платформы */
import type {
  AccessDataDTO, AccessUserInput, AdminDbTableDTO, AdminDbTableData, AdminUserDTO, ArchiveEntryDTO, ArchiveEntryDetailDTO, ArchiveKind, CargoTypeDTO, CarrierDTO, DiadocInfoDTO, DirectoryPhotoDTO, DriverAppStatusDTO, DriverDTO, DriverIntakeSaved, DriverVerifyItemDTO, DriverVerifyResultItemDTO, EdoPackageDTO, EventFeedItem, FileNodeDTO, FileReadDTO, IntakeDTO, IntakeDocVerdict, IntakeResult, NnLimitsDTO, NnStatusDTO, NnSettingsDTO, NnTestResultDTO, NnUpstreamDTO, OcrFieldDTO, OcrTemplateDTO, NotificationDTO, PartyDTO, PlatformLogDTO, ProfileDTO, RequestDTO, ReportSummary, SessionUserDTO, SettingsDTO, TechLogDTO, TicketDTO, TicketThreadDTO, TrailerDTO, TruckDTO, VehicleIntakeResult,
} from '@/lib/types'
import type { ReportId, ReportPreview, ReportSettings } from '@/lib/reports/catalog'
import type { EtrnT1Input } from '@/lib/diadoc/waybill'
import type { SuggestKind, Suggestion } from '@/lib/suggest'
import type { AtiDealDto } from '@/lib/kontur/client-types'
import {
  ACTIVE_TOKEN_KEY, accountById, getLastAccountId,
  listAccounts, migrateLegacyToken, removeAccountByToken, upsertAccount,
} from '@/lib/accounts'

/** Переключение аккаунта / «добавить аккаунт» / список сохранённых — для UI шапки и экрана входа */
export { activateAccount, beginAddAccount, listAccounts } from '@/lib/accounts'

/** Событие окна: сервер ответил 401 — сессия этой вкладки недействительна, страница показывает экран входа */
export const UNAUTHORIZED_EVENT = 'aemz:unauthorized'
/** Событие окна: сервер ответил «нет права» — права пользователя изменились, их надо перечитать */
export const PERMS_STALE_EVENT = 'aemz:perms-stale'

// ——— токен сессии (мультиаккаунт, Task 74) ———
// Активный токен хранится в sessionStorage — СВОЙ для каждой вкладки, поэтому две
// вкладки могут работать под разными учётками. Реестр всех аккаунтов браузера —
// в localStorage (см. lib/accounts.ts): новая вкладка продолжает с последнего
// активного аккаунта, меню аккаунта позволяет переключиться. Кука остаётся фолбэком
// для контекстов без заголовка; сервер при наличии Authorization читает только его.

/**
 * Сохранить токен активной сессии этой вкладки. С user — аккаунт дополнительно
 * попадает в реестр браузера (для переключения и новых вкладок).
 */
export function saveSessionToken(token: string | null | undefined, user?: SessionUserDTO): void {
  try {
    if (token) {
      sessionStorage.setItem(ACTIVE_TOKEN_KEY, token)
      if (user) upsertAccount(user, token)
    } else {
      sessionStorage.removeItem(ACTIVE_TOKEN_KEY)
    }
  } catch { /* приватный режим — работаем на куке */ }
}

export function getSessionToken(): string | null {
  try {
    const active = sessionStorage.getItem(ACTIVE_TOKEN_KEY)
    if (active) return active
  } catch {
    return null
  }
  // Новая вкладка: продолжаем с последнего активного аккаунта реестра браузера
  try {
    migrateLegacyToken()
    const last = getLastAccountId()
    const acc = (last ? accountById(last) : null) ?? listAccounts()[0] ?? null
    if (!acc) return null
    sessionStorage.setItem(ACTIVE_TOKEN_KEY, acc.token)
    return acc.token
  } catch {
    return null
  }
}

/** init для fetch(): добавляет Authorization: Bearer из токена ЭТОЙ вкладки (если есть) */
function withAuth(init: RequestInit = {}): RequestInit {
  const token = getSessionToken()
  if (!token) return init
  return { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } }
}

/**
 * Ссылка на файл (/api/files/...) для <img src> и download-ссылок: картинка не может
 * послать заголовок Authorization, поэтому токен добавляется query-параметром t
 * (маршрут /api/files принимает его через requireUserViaRequest).
 */
export function secureFileUrl(url: string): string {
  const token = getSessionToken()
  if (!token) return url
  return `${url}${url.includes('?') ? '&' : '?'}t=${encodeURIComponent(token)}`
}

async function json<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && typeof window !== 'undefined') {
    // Сессия этой вкладки недействительна: убираем из реестра только её аккаунт,
    // сохранённые аккаунты других вкладок не трогаем (мультиаккаунт, Task 74)
    try {
      const token = sessionStorage.getItem(ACTIVE_TOKEN_KEY)
      if (token) removeAccountByToken(token)
      sessionStorage.removeItem(ACTIVE_TOKEN_KEY)
    } catch { /* приватный режим */ }
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
  // Журнал платформы (Task 76): серверная ошибка — отчёт из браузера (fire-and-forget),
  // чтобы в «Журнале событий» были видны и те сбои, что сервер не поймал сам.
  // Сам репорт не репортим (иначе цикл) — raw fetch с проглатыванием ошибок.
  if (res.status >= 500 && typeof window !== 'undefined' && !res.url.includes('/api/platform-log/client')) {
    void fetch('/api/platform-log/client', withAuth({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'api5xx', message: `API ${res.status}: ${res.url}`, url: res.url }),
    })).catch(() => { /* журнал недоступен — не критично */ })
  }
  // сервер ответил «нет права» — права в интерфейсе устарели (их изменила администрация):
  // PermProvider перечитает их, и недоступные кнопки исчезнут без перезагрузки
  if (res.status === 403 && typeof window !== 'undefined' && String((data as { error?: string }).error ?? '').startsWith('Нет права')) {
    window.dispatchEvent(new Event(PERMS_STALE_EVENT))
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Ошибка запроса (${res.status})`)
  return data as T
}

/**
 * Фоновая нейрооперация (распознавание документов). POST мгновенно отвечает
 * { jobId } (202), дальше клиент короткими запросами опрашивает GET /api/ocr-jobs,
 * пока задача не завершится. Так шлюз перед приложением не обрывает длинный ответ
 * (раньше через ~30 с браузер получал «Ошибка запроса (502)», хотя сервер успешно
 * дорабатывал), а нейросеть может считать сколько угодно — прогресс не теряется.
 */
/** Положение фото в общей очереди: ждёт (позиция с 1) или уже обрабатывается */
export interface OcrQueueInfo {
  state: 'waiting' | 'active'
  position: number
  /** фото в работе у нейросети / всего ждут в очереди */
  active: number
  waiting: number
}

async function runOcrJob<T>(start: Promise<{ jobId?: string }>, onQueue?: (q: OcrQueueInfo | null) => void): Promise<T> {
  const { jobId } = await start
  if (!jobId) throw new Error('Не удалось запустить распознавание')
  const t0 = Date.now()
  let pause = 500 // первый опрос сразу, дальше раз в 1.5 с
  for (;;) {
    await new Promise((r) => setTimeout(r, pause))
    pause = 1500
    let res: Response
    try {
      res = await fetch(`/api/ocr-jobs?id=${encodeURIComponent(jobId)}`, withAuth({ cache: 'no-store' }))
    } catch {
      continue // единичный сбой сети не отменяет задачу — сервер продолжает считать
    }
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { status?: string; result?: T; error?: string; queue?: OcrQueueInfo } | null
      // позиция в очереди — на каждый опрос: видно, как фото двигается к нейросети
      if (onQueue) onQueue(data?.queue ?? null)
      if (data?.status === 'done') return data.result as T
      if (data?.status === 'error') throw new Error(data.error || 'Распознавание не удалось')
    } else if (res.status === 404) {
      // рестарт сервера: задача потеряна — честно просим повторить
      throw new Error('Задача распознавания потеряна — повторите операцию')
    } else if (res.status === 401) {
      throw new Error('Требуется вход в систему')
    }
    // прочие коды (5xx/502 единичного опроса) — не фатальны, продолжаем опрос
    if (Date.now() - t0 > 10 * 60_000) throw new Error('Распознавание идёт слишком долго — повторите операцию')
  }
}

export const api = {
  /**
   * Сессия текущей вкладки. signal — таймаут загрузки платформы: если путь до
   * сервера завис (обрыв туннеля, корпоративный прокси держит соединение без
   * ответа), экран входа не крутится вечно, а предлагает повторить попытку.
   */
  me: (signal?: AbortSignal) =>
    fetch('/api/auth/me', withAuth({ cache: 'no-store', signal })).then(json<{ user: SessionUserDTO }>),
  logout: () => {
    // Токен уходит заголовком: сервер сбросит общую куку только если она принадлежит
    // выходящему аккаунту — сессии других вкладок/аккаунтов не затрагиваются (Task 74)
    return fetch('/api/auth/logout', withAuth({ method: 'POST' }))
      .then(json<{ ok: boolean }>)
      .finally(() => {
        try {
          const token = sessionStorage.getItem(ACTIVE_TOKEN_KEY)
          if (token) removeAccountByToken(token)
          sessionStorage.removeItem(ACTIVE_TOKEN_KEY)
        } catch { /* приватный режим */ }
      })
  },

  listRequests: (params?: { status?: string; mode?: string; q?: string; includeDeleted?: boolean }) => {
    const entries: [string, string][] = Object.entries(params ?? {})
      .filter(([, v]) => v !== undefined && v !== null && v !== false && v !== '')
      .map(([k, v]) => [k, v === true ? '1' : String(v)])
    const qs = new URLSearchParams(entries)
    return fetch(`/api/requests${qs.toString() ? `?${qs}` : ''}`, withAuth({ cache: 'no-store' })).then(json<{ requests: RequestDTO[] }>)
  },
  getRequest: (id: string) => fetch(`/api/requests/${id}`, withAuth({ cache: 'no-store' })).then(json<{ request: RequestDTO }>),
  // ——— АЭМЗ поток: входящие заявки до распределения между привлечённым и собственным транспортом ———
  listIntake: () => fetch('/api/intake', withAuth({ cache: 'no-store' })).then(json<{ intake: IntakeDTO[]; basePoint?: string }>),
  createIntake: (body: Record<string, unknown>) =>
    fetch('/api/intake', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ intake: IntakeDTO }>),
  /** Направленное создание из мастера «Добавить заявку»: контур выбран сразу —
   *  attracted → черновик привлечённого транспорта; own → заказ собственного
   *  парка (± состав); atisu → сделка ATI.SU (обратный груз, вручную) */
  createIntakeRouted: (body: Record<string, unknown>) =>
    fetch('/api/intake', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{
      intake: IntakeDTO
      request?: { id: string; number: string }
      order?: { id: string; number: string }
      tripId?: string | null
      driverNotified?: boolean
      deal?: AtiDealDto
    }>),
  routeIntake: (id: string, body: { target: 'attracted' | 'own' } & Record<string, unknown>) =>
    fetch(`/api/intake/${id}`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ intake: IntakeDTO; request?: { id: string; number: string }; order?: { id: string; number: string }; tripId?: string | null }>),
  /** Правка входящей заявки потока до распределения (право intake:edit) */
  updateIntake: (id: string, body: Record<string, unknown>) =>
    fetch(`/api/intake/${id}`, withAuth({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ intake: IntakeDTO }>),
  /** Расстояние по автомобильным дорогам (OSRM) для пар точек — батчем, с кэшем на сервере */
  routeDistance: (pairs: { from: string; to: string }[]) =>
    fetch('/api/route-distance', withAuth({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs }),
    })).then(json<{ distances: (number | null)[] }>),
  createRequest: (body: Partial<RequestDTO> & { deadlineHours?: number; draft?: boolean }) =>
    fetch('/api/requests', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ request: RequestDTO }>),
  action: (id: string, action: string, payload: Record<string, unknown> = {}) =>
    fetch(`/api/requests/${id}/action`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...payload }) })).then(json<{ request: RequestDTO }>),
  uploadDocument: (id: string, body: { type: string; fileName: string; dataUri: string }) =>
    fetch(`/api/requests/${id}/documents`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ document: RequestDTO['documents'][number]; request: RequestDTO }>),
  verifyDocuments: (id: string) =>
    fetch(`/api/requests/${id}/verify`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).then(json<{ request: RequestDTO }>),

  /** Нейросеть распознаёт документы нового водителя и возвращает черновик карточки (фоновая задача).
   * Одна сильная модель (Task 86) — бывшие кнопки «Автозаполнение»/«Проверить» объединены.
   * onQueue — живое положение фото в общей очереди (для оверлея проверки). */
  intakeDriver: (docs: Partial<Record<string, { fileName: string; dataUri: string }>>, onQueue?: (q: OcrQueueInfo | null) => void) =>
    runOcrJob<IntakeResult>(
      fetch('/api/drivers/intake', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docs }) })).then(json<{ jobId: string }>),
      onQueue,
    ),

  /** Распознавание СТС для карточек «Добавить ТС»/«Добавить прицеп» (Task 83);
   * выполняется фоновой задачей — клиент опрашивает статус, шлюз не обрывает ответ */
  intakeVehicle: (body: { kind: 'truck' | 'trailer'; sts?: { fileName: string; dataUri: string }; stsBack?: { fileName: string; dataUri: string } }, onQueue?: (q: OcrQueueInfo | null) => void) =>
    runOcrJob<VehicleIntakeResult>(
      fetch('/api/vehicles/intake', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ jobId: string }>),
      onQueue,
    ),

  /** Подсказки проформы водителя: адрес и место рождения — из карты, «Кем выдан» — по региону и базе */
  suggest: (body: { kind: SuggestKind; q?: string; region?: string; county?: string; address?: string; lat?: number; lon?: number; level?: 'place' }) =>
    fetch('/api/suggest', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ items: Suggestion[]; unavailable?: boolean }>),

  /** Подсказки адресов России для точек заявки: DaData (ФИАС), без ключа — карта OSM */
  suggestAddress: (q: string) =>
    fetch('/api/suggest', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'address' as const, q }) })).then(json<{ items: Suggestion[]; unavailable?: boolean }>).then((d) => ({ items: d.items ?? [] })),

  /** Поиск контрагентов РФ (ЮЛ и ИП) по ИНН, ОГРН и названию: DaData «Подсказки» + кэш платформы */
  partyLookup: (query: string) =>
    fetch(`/api/parties/lookup?query=${encodeURIComponent(query)}`, withAuth({ cache: 'no-store' }))
      .then(json<{ items: PartyDTO[]; fresh?: boolean; dadata?: boolean }>),

  /** Сохранить выбранную карточку контрагента (или ИНН+КПП) в справочник — ответ с внутренним id */
  partySelect: (body: { party: PartyDTO } | { inn: string; kpp?: string }) =>
    fetch('/api/parties/select', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ party: PartyDTO }>),

  /** Мгновенная нейропроверка одного документа при загрузке (соответствие вида + качество + поля), фоновая задача */
  checkDocument: (body: { type: string; fileName: string; dataUri: string }, onQueue?: (q: OcrQueueInfo | null) => void) =>
    runOcrJob<{ verdict: IntakeDocVerdict }>(
      fetch('/api/documents/check', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ jobId: string }>),
      onQueue,
    ),

  /** Массовая подача заявок из Excel: назначение водителя/ТС на список выигранных рейсов */
  bulkAssign: (body: { rows: { requestId: string; driverId: string; truckId: string; trailerId?: string }[] }) =>
    fetch('/api/requests/bulk-assign', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ assigned: number; total: number; results: { requestId: string; number: string; ok: boolean; error?: string }[] }>),

  directory: () => fetch('/api/directory', withAuth({ cache: 'no-store' })).then(json<{ carriers: CarrierDTO[]; cargoTypes: CargoTypeDTO[] }>),
  createDirectory: (kind: 'carrier' | 'driver' | 'truck' | 'trailer' | 'cargo', data: Record<string, unknown>, photos?: { label: string; fileName: string; dataUri: string }[]) =>
    fetch('/api/directory', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, data, photos }) })).then(json<{ ok: boolean; driver?: DriverDTO; truck?: TruckDTO; trailer?: TrailerDTO; cargoType?: CargoTypeDTO }>),
  /** Фото/документы записи справочника — для модального окна предосмотра (Task 54) */
  directoryPhotos: (kind: 'driver' | 'truck' | 'trailer', id: string) =>
    fetch(`/api/directory/photos?kind=${kind}&id=${id}`, withAuth({ cache: 'no-store' })).then(json<{ photos: DirectoryPhotoDTO[] }>),
  /** Удалить скан из окна документов записи справочника (право directory:edit) */
  deleteDirectoryPhoto: (kind: 'driver' | 'truck' | 'trailer', id: string, photoId: string) =>
    fetch(`/api/directory/photos?kind=${kind}&id=${id}&photoId=${photoId}`, withAuth({ method: 'DELETE' })).then(json<{ ok: boolean }>),
  /** Единый список водителей с состоянием нейропроверки («Проверка документов» → «Водители») */
  driverVerifyList: () =>
    fetch('/api/drivers/verify', withAuth({ cache: 'no-store' })).then(json<{ drivers: DriverVerifyItemDTO[] }>),
  /** Пакетная нейропроверка паспортов отмеченных водителей — фоновая задача OCR, итог по опросу */
  verifyDrivers: (items: { driverId: string; fileName: string; dataUri: string }[]) =>
    runOcrJob<{ results: DriverVerifyResultItemDTO[] }>(
      fetch('/api/drivers/verify', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })).then(json<{ jobId: string }>),
    ),
  /** Обновить запись базы аккаунта (в т.ч. сроки действия документов и справочник грузов) */
  updateDirectory: (kind: 'carrier' | 'driver' | 'truck' | 'trailer' | 'cargo', id: string, data: Record<string, unknown>) =>
    fetch('/api/directory', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id, data }) })).then(json<{ ok: boolean; cargoType?: CargoTypeDTO }>),

  /** Удалить запись справочника — снимок уходит в архив платформы */
  deleteDirectory: (kind: 'carrier' | 'driver' | 'truck' | 'trailer' | 'cargo', id: string, reason?: string) =>
    fetch('/api/directory', withAuth({ method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id, reason }) })).then(json<{ ok: boolean; archived: boolean }>),

  /** Список архива платформы: управлению — все записи, остальным — по выданным доступам */
  archiveList: (params?: { type?: string; q?: string }) => {
    const qs = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v) as [string, string][])
    return fetch(`/api/archive${qs.toString() ? `?${qs}` : ''}`, withAuth({ cache: 'no-store' })).then(json<{ manage: boolean; entries: ArchiveEntryDTO[] }>)
  },
  /** Содержимое записи архива — снимок (карточка, проверки, фото, ставки, события) */
  archiveEntry: (id: string) =>
    fetch(`/api/archive/${id}`, withAuth({ cache: 'no-store' })).then(json<ArchiveEntryDetailDTO>),
  /** Выдать доступ к записи архива (archive:manage) */
  archiveGrant: (entryId: string, userId: string, reason?: string, days?: number) =>
    fetch(`/api/archive/${entryId}/access`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, reason, days }) })).then(json<{ ok: boolean }>),
  /** Отозвать доступ к записи архива (archive:manage) */
  archiveRevoke: (entryId: string, userId: string) =>
    fetch(`/api/archive/${entryId}/access?userId=${encodeURIComponent(userId)}`, withAuth({ method: 'DELETE' })).then(json<{ ok: boolean }>),


  reports: (params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v) as [string, string][])
    return fetch(`/api/reports${qs.toString() ? `?${qs}` : ''}`, withAuth({ cache: 'no-store' })).then(json<ReportSummary>)
  },
  /** Сводка отчёта из каталога по настройкам — сколько строк и на какую сумму попадёт в документ */
  reportPreview: (report: ReportId, settings: ReportSettings) =>
    fetch('/api/reports/export', withAuth({
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report, settings, preview: true }),
    })).then(json<{ preview: ReportPreview }>),
  /**
   * Сформировать отчёт и получить DOCX blob'ом: токен сессии уходит заголовком Authorization,
   * имя файла берётся из Content-Disposition (filename* UTF-8 — кириллица и пробелы сохраняются).
   */
  reportExport: async (report: ReportId, settings: ReportSettings): Promise<{ blob: Blob; fileName: string }> => {
    const res = await fetch('/api/reports/export', withAuth({
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report, settings }), cache: 'no-store',
    }))
    if (res.status === 401 && typeof window !== 'undefined') {
      // сессия недействительна — как в json(): убираем аккаунт этой вкладки и показываем экран входа
      try {
        const token = sessionStorage.getItem(ACTIVE_TOKEN_KEY)
        if (token) removeAccountByToken(token)
        sessionStorage.removeItem(ACTIVE_TOKEN_KEY)
      } catch { /* приватный режим */ }
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
      throw new Error('Требуется вход в систему')
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error || `Ошибка запроса (${res.status})`)
    }
    const cd = res.headers.get('Content-Disposition') ?? ''
    let fileName = `aemz-${report}.docx`
    const utf8 = /filename\*=UTF-8''([^;\s]+)/i.exec(cd)
    if (utf8?.[1]) {
      fileName = decodeURIComponent(utf8[1].replace(/^["']|["']$/g, ''))
    } else {
      const ascii = /filename="?([^";]+)"?/i.exec(cd)
      if (ascii?.[1]) fileName = ascii[1]
    }
    return { blob: await res.blob(), fileName }
  },
  /**
   * «Скачать Excel» в «Отчётах»: многолистовая книга с исходными данными и методикой.
   * Период — текущие даты формы; имя файла приходит из Content-Disposition.
   */
  reportExcel: async (params: { from: string; to: string }): Promise<{ blob: Blob; fileName: string }> => {
    const res = await fetch(`/api/reports/excel?${new URLSearchParams(params).toString()}`, withAuth({ cache: 'no-store' }))
    if (res.status === 401 && typeof window !== 'undefined') {
      try {
        const token = sessionStorage.getItem(ACTIVE_TOKEN_KEY)
        if (token) removeAccountByToken(token)
        sessionStorage.removeItem(ACTIVE_TOKEN_KEY)
      } catch { /* приватный режим */ }
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
      throw new Error('Требуется вход в систему')
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error || `Ошибка запроса (${res.status})`)
    }
    const cd = res.headers.get('Content-Disposition') ?? ''
    let fileName = `aemz-otchety_${params.from}_${params.to}.xlsx`
    const utf8 = /filename\*=UTF-8''([^;\s]+)/i.exec(cd)
    if (utf8?.[1]) fileName = decodeURIComponent(utf8[1].replace(/^["']|["']$/g, ''))
    return { blob: await res.blob(), fileName }
  },
  events: (limit = 30) => fetch(`/api/events?limit=${limit}`, withAuth({ cache: 'no-store' })).then(json<{ events: EventFeedItem[] }>),

  /** Уведомления колокольчика (Task 69): список + число непрочитанных */
  listNotifications: () =>
    fetch('/api/notifications', withAuth({ cache: 'no-store' })).then(json<{ notifications: NotificationDTO[]; unread: number }>),
  /** Отметить прочитанными: конкретные id или все сразу ({ all: true }) */
  markNotifications: (body: { ids?: string[]; all?: boolean }) =>
    fetch('/api/notifications', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ ok: boolean; unread: number }>),
  /** Рассылка перевозчикам о сроках документов техники (кнопка «Уведомить агента») */
  notifyDocExpiry: () =>
    fetch('/api/notifications/doc-expiry', withAuth({ method: 'POST' })).then(json<{ notified: string[]; skipped: string[] }>),

  /** Проформа учётной записи (Task 109): прочитать / сохранить свои данные */
  getProfile: () =>
    fetch('/api/profile', withAuth({ cache: 'no-store' })).then(json<{ profile: ProfileDTO; role: string; carrierRole: 'CARRIER' | 'FORWARDER' | null }>),
  saveProfile: (data: Partial<ProfileDTO>) =>
    fetch('/api/profile', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).then(json<{ profile: ProfileDTO }>),

  /** Права доступа (Task 111): матрица «роль × право» и её правка администрацией */
  permissions: () =>
    fetch('/api/permissions', withAuth({ cache: 'no-store' })).then(json<{ mine: string[]; sources: Record<string, 'template' | 'exception'>; templateName: string | null }>),
  // «Профили и доступы»: должности, исключения, журнал (право admin:users)
  accessData: () =>
    fetch('/api/admin/access', withAuth({ cache: 'no-store' })).then(json<AccessDataDTO>),
  accessTemplateSave: (data: { id?: string; contour?: string; name: string; description: string; perms: string[] }) =>
    fetch('/api/admin/access', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'template-save', ...data }) })).then(json<AccessDataDTO>),
  accessTemplateDelete: (id: string) =>
    fetch('/api/admin/access', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'template-delete', id }) })).then(json<AccessDataDTO>),
  accessTemplateDefault: (id: string) =>
    fetch('/api/admin/access', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'template-default', id }) })).then(json<AccessDataDTO>),
  accessUserSave: (data: AccessUserInput) =>
    fetch('/api/admin/access', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'user-access', ...data }) })).then(json<AccessDataDTO>),
  adminUsers: () =>
    fetch('/api/admin/users', withAuth({ cache: 'no-store' })).then(json<{ users: AdminUserDTO[] }>),
  adminUserCreate: (data: { login: string; name: string; password: string; role: string; carrierId?: string | null; templateId?: string | null; transportScope?: string; profile?: Partial<ProfileDTO> }) =>
    fetch('/api/admin/users', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).then(json<{ user: AdminUserDTO }>),
  adminUserUpdate: (data: { id: string; name?: string; role?: string; carrierId?: string | null; templateId?: string; transportScope?: string; password?: string; profile?: Partial<ProfileDTO> }) =>
    fetch('/api/admin/users', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).then(json<{ user: AdminUserDTO }>),
  adminUserDelete: (id: string) =>
    fetch(`/api/admin/users?id=${encodeURIComponent(id)}`, withAuth({ method: 'DELETE' })).then(json<{ ok: boolean }>),

  /** Просмотр базы данных (администрация, Task 109) — только чтение */
  adminDbTables: () =>
    fetch('/api/admin/db', withAuth({ cache: 'no-store' })).then(json<{ tables: AdminDbTableDTO[] }>),
  adminDbTable: (table: string, params?: { q?: string; limit?: number; id?: string }) => {
    const sp = new URLSearchParams({ table })
    if (params?.q) sp.set('q', params.q)
    if (params?.limit) sp.set('limit', String(params.limit))
    if (params?.id) sp.set('id', params.id)
    return fetch(`/api/admin/db?${sp}`, withAuth({ cache: 'no-store' })).then(json<{ data?: AdminDbTableData; row?: AdminDbTableData['rows'][number] }>)
  },

  /** Обмен документами по заявке (Task 109): доверенность/заявка от перевозчика, документы от логиста */
  uploadRequestFile: (id: string, body: { kind: string; fileName: string; dataUri: string }) =>
    fetch(`/api/requests/${id}/files`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ request: RequestDTO }>),
  deleteRequestFile: (id: string, fileId: string) =>
    fetch(`/api/requests/${id}/files?fileId=${encodeURIComponent(fileId)}`, withAuth({ method: 'DELETE' })).then(json<{ ok: boolean }>),

  /** Обращения и чаты (Task 109): перевозчик — в поддержку, персонал — перевозчику */
  tickets: (params?: { status?: string; q?: string }) => {
    const sp = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v) as [string, string][])
    return fetch(`/api/support/tickets${sp.toString() ? `?${sp}` : ''}`, withAuth({ cache: 'no-store' })).then(json<{ tickets: TicketDTO[] }>)
  },
  /** Адресаты чатов персонала: компании-перевозчики (id, название, ИНН) */
  supportCarriers: () =>
    fetch('/api/support/carriers', withAuth({ cache: 'no-store' })).then(json<{ carriers: { id: string; name: string; inn: string; access: boolean }[] }>),
  createTicket: (body: { subject: string; category: string; body: string; targetCarrierId?: string; attachments?: { fileName: string; dataUri: string }[] }) =>
    fetch('/api/support/tickets', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ ticket: TicketDTO }>),
  ticketThread: (id: string) =>
    fetch(`/api/support/tickets/${id}`, withAuth({ cache: 'no-store' })).then(json<TicketThreadDTO>),
  ticketMessage: (id: string, body: { body: string; attachments?: { fileName: string; dataUri: string }[] }) =>
    fetch(`/api/support/tickets/${id}`, withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ ok?: boolean }>),
  ticketStatus: (id: string, action: 'close' | 'reopen') =>
    fetch(`/api/support/tickets/${id}`, withAuth({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })).then(json<{ ok: boolean; status: string }>),
  settings: () => fetch('/api/settings', withAuth({ cache: 'no-store' })).then(json<SettingsDTO>),
  saveSettings: (data: Partial<SettingsDTO>) =>
    fetch('/api/settings', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).then(json<SettingsDTO>),

  /** Состояние модуля «Приложение водителя» для панели «Функции» (section:driverApp).
   *  Роут платформы /api/driver-app/status — без префикса /kontur: панель живёт
   *  в платформенном разделе, а не в диспетчерской, поэтому запрос идёт
   *  напрямую через withAuth (раньше authFetch добавлял basePath и ловил 404) */
  driverAppStatus: () => fetch('/api/driver-app/status', withAuth({ cache: 'no-store' })).then(json<DriverAppStatusDTO>),

  /** Нейросеть (админ): настройки пропуска документов, статус, тестовый прогон */
  nnStatus: () => fetch('/api/admin/nn', withAuth({ cache: 'no-store' })).then(json<NnStatusDTO>),
  saveNn: (settings: Partial<NnSettingsDTO>) =>
    fetch('/api/admin/nn', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) })).then(json<{ settings: NnSettingsDTO; limits: NnLimitsDTO }>),
  nnAction: (body: { action: 'upstream' | 'test' | 'clear-cache'; docType?: string; fresh?: boolean }) =>
    fetch('/api/admin/nn', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<NnUpstreamDTO & NnTestResultDTO & { ok: boolean; cache?: NnStatusDTO['cache'] }>),

  /** Шаблоны документов PaddleOCR (конструктор администратора) */
  nnTemplates: () => fetch('/api/admin/nn/templates', withAuth({ cache: 'no-store' })).then(json<{ templates: OcrTemplateDTO[] }>),
  saveNnTemplate: (template: OcrTemplateDTO) =>
    fetch('/api/admin/nn/templates', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(template) })).then(json<{ template: OcrTemplateDTO }>),
  deleteNnTemplate: (docType: string) =>
    fetch(`/api/admin/nn/templates?docType=${encodeURIComponent(docType)}`, withAuth({ method: 'DELETE' })).then(json<{ ok: boolean }>),

  /** Файловый проводник «Архитектуры» (админ): дерево, чтение, сохранение */
  fileTree: () => fetch('/api/admin/files?op=tree', withAuth({ cache: 'no-store' })).then(json<{ root: string; tree: FileNodeDTO[]; truncated: boolean }>),
  fileRead: (path: string) =>
    fetch(`/api/admin/files?op=read&path=${encodeURIComponent(path)}`, withAuth({ cache: 'no-store' })).then(json<FileReadDTO>),
  fileSave: (path: string, content: string) =>
    fetch('/api/admin/files', withAuth({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content }) })).then(json<{ ok: boolean; path: string; size: number; mtime: string }>),

  /** Журнал событий и логи платформы (Task 76, логист и администрация):
   *  лента всех действий платформы + статистика за 24 ч */
  platformLog: (params?: { level?: string; q?: string; limit?: number; contour?: string; type?: string; source?: string; actor?: string; kind?: string; actorLogin?: string; actorName?: string }) => {
    const sp = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== '') as [string, string][])
    return fetch(`/api/platform-log${sp.toString() ? `?${sp}` : ''}`, withAuth({ cache: 'no-store' })).then(json<PlatformLogDTO>)
  },

  /** Техническая консоль («Логи платформы», Task: функции-журналы): вызовы API,
   *  коды ответов, задержки, сбои — короткие строки о работе кода (не людей) */
  techLog: (params?: { limit?: number; kind?: string; q?: string }) => {
    const sp = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== '') as [string, string][])
    return fetch(`/api/platform-log/tech${sp.toString() ? `?${sp}` : ''}`, withAuth({ cache: 'no-store' })).then(json<TechLogDTO>)
  },

  /** ЭДО (Task 76): пакеты документов рейсов + действия (формирование/подписание) */
  edoList: () => fetch('/api/edo', withAuth({ cache: 'no-store' })).then(json<{ packages: EdoPackageDTO[]; diadoc: DiadocInfoDTO }>),
  edoAction: (body: { requestId: string; action: 'sign'; docId?: string }) =>
    fetch('/api/edo', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).then(json<{ ok: boolean }>),
  /** Диадок: черновик ЭТрН из данных рейса и отправка титула Т1 */
  etrnDraft: (requestId: string, docId: string) =>
    fetch('/api/edo', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, docId, action: 'etrn-draft' }) })).then(json<{ draft: EtrnT1Input }>),
  etrnSend: (requestId: string, docId: string, input: EtrnT1Input) =>
    fetch('/api/edo', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, docId, action: 'etrn-send', input }) })).then(json<{ ok: boolean; message: string }>),
  /** Диадок: сверить статусы ЭТрН сейчас */
  diadocSync: () =>
    fetch('/api/edo', withAuth({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'diadoc-sync' }) })).then(json<{ ok: boolean; checked: number; changed: number }>),
}

export type { DriverIntakeSaved }
