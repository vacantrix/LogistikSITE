// Типы на клиенте (ответы /api/*)
export type Driver = {
  id: string; fullName: string; phone: string; status: string; statusComment?: string | null
  birthDate?: string | null; passport?: string | null; licenseUntil?: string | null
  createdAt?: string | null
  /** нейропроверка паспорта: NONE — не проверен, PASSED — проверен, FAILED — не прошёл */
  verifyStatus?: 'NONE' | 'PASSED' | 'FAILED'; verifiedAt?: string | null
}
export type Vehicle = {
  id: string; brand: string; plate: string; capacityT?: number | null; volumeM3?: number | null
  ownershipType?: string; isRepair: boolean
  vin?: string | null; sts?: string | null; techTill?: string | null
  createdAt?: string | null
}
export type Trailer = {
  id: string; brand: string; plate: string; type: string; volumeM3?: number | null
  beltsCount?: number | null; workingBoards: boolean; ownershipType?: string
  sts?: string | null; techTill?: string | null; isRepair?: boolean
  createdAt?: string | null
}
export type ProfileUser = {
  id: string; login: string; fullName: string; position: string
  role: 'logist' | 'admin'; phone: string | null; email: string | null
}
export type AccountBrief = {
  id: string; login: string; fullName: string; position: string; role: 'logist' | 'admin'
}
export type Order = {
  id: string; externalId: string; number: string; customer: string; product: string
  loadPoint: string; unloadPoint: string; tariff?: number | null; kp?: string | null
  source: string; status: string; createdAt: string
  loadDatePlan?: string | null; unloadDatePlan?: string | null
  extra?: string | null; updatedAt?: string | null
  // ——— Поля транспортной накладной (полная карточка заявки/рейса) ———
  /** тип ТС (Тент / Борт) — каким авто везём */
  truckType?: string | null
  /** вес груза, т */
  weightT?: number | null
  /** объём груза, м³ */
  volumeM3?: number | null
  /** упаковка / грузовые места */
  packages?: string | null
  /** окно погрузки (08:00–12:00) */
  loadWindow?: string | null
  /** окно выгрузки */
  unloadWindow?: string | null
  /** commercial — коммерческий / internal — хозяйственный */
  purpose?: string | null
  /** ставка, ₽/т (tariff — стоимость перевозки целиком) */
  rate?: number | null
  /** комментарий, который увидит водитель в приложении */
  driverComment?: string | null
  /** грузоотправитель (завод/склад отгрузки) */
  consignorName?: string | null
  consignorPhone?: string | null
  /** грузополучатель (организация или ФИО) */
  consigneeName?: string | null
  consigneeInn?: string | null
  consigneeContact?: string | null
  consigneePhone?: string | null
  consigneeEmail?: string | null
}
export type Leg = {
  id: string; tripId: string; seq: number; type: string; loadPoint: string; unloadPoint: string
  status: string; statusSource: string; statusSetAt: string; docsPending: boolean; docsLost: boolean
  cargoDesc?: string | null; kmPlan?: number | null; rate?: number | null; orderId?: string | null
  loadDatePlan?: string | null; unloadDatePlan?: string | null
  odometerStart?: number | null; odometerEnd?: number | null; kmFact?: number | null
  // источник груза и связка со сделкой ATI.SU (для сквозной синхронизации разделов)
  cargoSource?: string | null; dealId?: string | null; weightT?: number | null
  // контакт менеджера-контрагента по плечу (раздел «Планирование»,
  // правая колонка срез-листа Excel: с кем заключалась сделка)
  managerName?: string | null; managerPhone?: string | null; managerEmail?: string | null
  loadDateFact?: string | null; unloadDateFact?: string | null
  // Маршрут офиса из Яндекс.Карт (сохраняется в карточке плеча)
  routeLink?: string | null; routeWaypoints?: string | null
  routeGeometry?: string | null; routeSource?: string | null
  routeDistanceM?: number | null
  routeDurationS?: number | null; routeUpdatedAt?: string | null
}
export type Trip = {
  id: string; driverId: string; vehicleId: string; trailerId?: string | null
  status: string; ackStatus: string; ackAt?: string | null; createdAt: string
  waitingReturn: boolean; incidentOpen: boolean; version: number
  /** архив реестра: рейс удалён из реестра (deletedAt) — строка во «вкладке Архив» */
  deletedAt?: string | null
  driver: Driver | null; vehicle: Vehicle | null; trailer: Trailer | null; legs: Leg[]
}
export type Device = {
  id: string; driverId?: string | null; appVersion: string; isLegacy: boolean
  lastSeenAt?: string | null; clockSkewCount24h: number; systematicSkew: boolean
  fcmAvailable: boolean; driver: Driver | null
}
// Закрепление состава за водителем (водитель ↔ тягач ↔ прицеп)
export type Binding = {
  id: string; driverId: string; vehicleId: string; trailerId?: string | null
  pinnedAt: string; updatedAt?: string | null
  driver?: Driver | null
  vehicle?: Vehicle | null
  trailer?: Trailer | null
}
export type StatusEventDto = {
  id: string; legId: string; status: string; type: string; actorRole: string
  actorId?: string | null; clientId?: string | null; deviceId?: string | null
  seqNo?: number | null; clientTs?: string | null; serverTs: string
  receivedOffline: boolean; clockSkew: boolean; superseded: boolean; lateArrival: boolean
  needsReview: boolean; legacy: boolean; appliedByReview: boolean; skippedConflict: boolean
  parentCorrectionId?: string | null; comment?: string | null; requiredFiles?: string | null
  reviewState?: string | null; result?: string | null; rejectReason?: string | null
  leg?: Leg | null
}
export type TripEventDto = {
  id: string; tripId: string; type: string; actorId?: string | null; payload?: string | null; at: string
}
export type FileDto = {
  id: string; ownerId: string; kind: string; clientId: string; state: string
  eventClientId?: string | null; lateArrival: boolean; sizeBytes: number; createdAt: string
}
export type AuditDto = {
  id: string; actorRole: string; actorName?: string | null; object: string; objectId: string
  field?: string | null; was?: string | null; became?: string | null; comment?: string | null; at: string
}
export type NeedsReviewEvent = StatusEventDto
// Структурированный алерт B8.2: текст для показа + машина навигации,
// чтобы лицевая панель рисовала кнопку-ссылку «к проблеме», а не сырой текст.
export type AlertKind =
  | 'trip_ack' // рейс: назначение не подтверждено (эскалация)
  | 'leg_docs' // плечо: документы не доставлены (фото ожидается)
  | 'leg_docs_lost' // плечо: документ утрачен
  | 'device_skew' // устройство: систематический сдвиг часов
  | 'device_legacy' // устройство: legacy-приложение
  | 'new_orders' // новые заявки (инфо)
  | 'return_needed' // рейс близок к завершению — нужен обратный маршрут (ATI.SU)

export type Alert = {
  level: 'red' | 'amber' | 'info'
  /** Короткий текст кнопки (полное описание — в подсказке при наведении) */
  text: string
  kind: AlertKind
  /** Для trip_ack / leg_docs — рейс, куда ведёт ссылка */
  tripId?: string
  /** Для leg_docs — конкретное плечо */
  legId?: string
  /** Для device_* — устройство */
  deviceId?: string
}
export type StateResponse = {
  trips: Trip[]; orders: Order[]; devices: Device[]; drivers: Driver[]
  vehicles: Vehicle[]; trailers: Trailer[]; bindings: Binding[]
  deals: AtiDealDto[]
  needsReview: NeedsReviewEvent[]
  alerts: Alert[]
  /** закреплённая точка профиля (пусто — база АЭМЗ): к ней платформа считает
   * возвраты составов и «до точки N км» в заявках ATI.SU и «АЭМЗ потоке» */
  basePoint?: string
  /** кто в кабинете: карточкам на карте — «своя/общая» заявка и право
   *  «Взять себе» (закрепление за логистом); отдаёт /api/state */
  me?: { id: string; role: 'logist' | 'admin' }
}
export type TripDetail = {
  trip: Trip; legs: Leg[]; statusEvents: StatusEventDto[]; tripEvents: TripEventDto[]
  files: FileDto[]; audit: AuditDto[]; driver: Driver | null; vehicle: Vehicle | null; trailer: Trailer | null
  /** хронология статусов — когда и какой статус был принят (единые коды 10–97) */
  trail?: TrailItem[]
  /** заказы плечей (полная информация о перевозке: стороны, груз, стоимость) */
  orders?: Order[]
  /** сделки ATI.SU плечей обратки (грузовладелец, груз, ставка, контакты) */
  atiDeals?: AtiDealDto[]
}

// —— Логи статусов реестра (ответ /api/registry-logs) ——
// Пункт хронологии: КОГДА и КАКОЙ статус был принят (единый код 10–97)
export type TrailItem = {
  at: string
  /** единый код справочника; null — служебная заметка (замена состава и др.) */
  code: number | null
  label: string
  actor: string
  comment?: string | null
  legSeq?: number | null
  legType?: string | null
  /** заменено корректировкой — приглушённый чип */
  superseded?: boolean
}
export type RegistryLogsResponse = {
  trips: Record<string, TrailItem[]>
  orders: Record<string, TrailItem[]>
}

// —— Умный подбор под заявку (ответ /api/match?orderId=…) ——

export type MatchReason = { kind: 'plus' | 'warn'; text: string }
export type MatchCandidate = {
  kind: 'trip' | 'composition'
  score: number // 0..100
  grade: 'ideal' | 'good' | 'risky'
  tripId?: string // для kind=trip
  driver: { id: string; fullName: string; phone: string }
  vehicle: { id: string; brand: string; plate: string; capacityT: number | null }
  trailer: { id: string; brand: string; plate: string; type: string } | null
  pinned: boolean // состав закреплён за водителем (кнопка «Закрепить»)
  usual: { vehicleBrand: string; vehiclePlate: string; trailerPlate: string | null } | null // закрепление водителя, если отличается от предложенного
  freesAt: string | null // ISO: когда состав освобождается (null = свободен сейчас)
  freesAtPoint: string | null
  deadheadKm: number | null // порожний пробег до пункта погрузки заявки
  nowRoute: string | null // текущее плечо (для занятых)
  nowStatus: string | null // статус онлайн-мониторинга
  reasons: MatchReason[]
}
export type MatchResponse = {
  order: {
    id: string; number: string; weightT: number; weightSource: 'lines' | 'estimate'
    loadAt: string; loadPoint: string; unloadPoint: string
  }
  trips: MatchCandidate[]
  compositions: MatchCandidate[]
  meta: {
    generatedAt: string; activeTrips: number; freeDrivers: number; freeVehicles: number; notes: string[]
  }
}

// —— Заявка на груз ATI.SU, по которому договорились (ответ /api/atisu/deals) ——
// stage=preliminary — предварительное согласование (документы не обменяны);
// stage=full        — полное: документы обменяны, заявка вступила в силу.
export type AtiDealDto = {
  id: string
  loadId: string
  atiId: number | null
  /** № груза биржи (load_number «VYE…»/«OSX…») — прямая ссылка
   *  ati.su/loads/{cargoNumber}; atiId — код контрагента, НЕ страница груза */
  cargoNumber?: string | null
  from: string
  fromRegion: string | null
  to: string
  toRegion: string | null
  km: number | null
  bodies: string | null
  /** числовые коды carTypes (через запятую) — точное сопоставление с фильтрами */
  bodyIds?: string | null
  /** способы погрузки/разгрузки (справочник /gw/dictionaries/v1/load_type) */
  loadingTypes?: string | null
  /** нужны все перечисленные способы (body_loading.is_all_required) */
  loadingAll?: boolean | null
  koniki?: boolean | null
  /** сцепка (requirements.road_train) */
  roadTrain?: boolean | null
  /** пневмоход (requirements.air_suspension) */
  airSuspension?: boolean | null
  roundTrip?: boolean | null
  partialLoad?: boolean | null
  adr?: number | null
  /** температурный режим, °C */
  tempFrom?: number | null
  tempTo?: number | null
  /** разрешения: TIR / CMR / T1 / медкнижка */
  tir?: boolean | null
  cmr?: boolean | null
  t1?: boolean | null
  medicalCard?: boolean | null
  hydrolift?: boolean | null
  pallets?: number | null
  lengthM?: number | null
  widthM?: number | null
  heightM?: number | null
  prepayPct?: number | null
  /** предоплата топливом */
  prepayFuel?: boolean | null
  /** все площадки размещения (через запятую) */
  boardIds?: string | null
  /** груз можно забронировать (boards[].reservation_enabled) */
  reservation?: boolean | null
  /** ставка безнал без НДС */
  rateNoVat?: number | null
  /** ставка наличными */
  cashRate?: number | null
  /** наличные можно перевести на карту */
  onCard?: boolean | null
  /** delayed-payment — с отсрочкой / on-unloading — на выгрузке */
  payMode?: string | null
  /** отсрочка, банковских дней */
  payDelayDays?: number | null
  /** id торгов (payment.type=auction) */
  auctionId?: string | null
  loadType?: string | null
  trucksCount?: number | null
  /** экипаж: 2 водителя (requirements.team_driving) */
  teamDriving?: boolean | null
  cargo: string
  weightT: number | null
  volumeM3: number | null
  loadDateFrom: string | null
  loadDateTo: string | null
  rate: number | null
  perKm: number | null
  payment: string | null
  ndsPct: number | null
  carrierFirm: string
  carrierRating: number | null
  contactName: string | null
  contactPhone: string | null
  contactEmail?: string | null
  stage: 'preliminary' | 'full'
  status: 'active' | 'cancelled'
  /** линейная стадия работы по заявке (директива «не терять недозвоны
   *  и договорённости»): new — взята, noanswer — не дозвонились,
   *  reached — связались, agreed — договорились (по умолчанию) */
  pipeline?: 'new' | 'noanswer' | 'reached' | 'agreed' | null
  /** журнал работы по заявке — кто звонил, с кем связался, на что договорился
   *  (последние события сверху; заполняет GET /api/atisu/deals) */
  events?: AtiDealEventDto[]
  /** откуда заявка попала на платформу: manual | auto | webhook | demo | board (с площадки) */
  source?: 'manual' | 'auto' | 'webhook' | 'demo' | 'board'
  /** логист, который ведёт заявку (изоляция профилей); null — новая, общая очередь */
  ownerId?: string | null
  ownerName?: string | null
  comment: string | null
  cancelReason: string | null
  agreedAt: string
  docsAt: string | null
  createdByName: string | null
  createdAt: string
  updatedAt: string
}

// —— Журнал работы по заявке ATI.SU (лента шагов внутри карточки) ———
// «до кого дозвонился, с кем связался и на что договорился» — директива.
export type AtiDealEventDto = {
  id: string
  dealId: string
  kind: 'create' | 'claim' | 'call' | 'stage' | 'note' | 'counter' | 'docs' | 'plan' | 'cancel' | 'restore'
  userName: string | null
  contactName: string | null
  result: string | null
  comment: string | null
  createdAt: string
}

// —— Груз с закрытой площадки ATI.SU (ответ /api/atisu/boards) ——
// Предложение грузовладельца с площадки, где состоит фирма: пока не заявка —
// логист видит его в разделе ATI.SU → «Площадки» и может взять в заявки
// (claim) — тогда появится AtiDeal со значком «с площадки».
export type AtiBoardLoadDto = {
  id: string
  loadId: string
  atiId: number | null
  cargoNumber: string | null
  boardId: string | null
  boardName: string | null
  from: string
  fromRegion: string | null
  fromLat: number | null
  fromLng: number | null
  to: string
  toRegion: string | null
  toLat: number | null
  toLng: number | null
  km: number | null
  bodies: string | null
  /** числовые коды carTypes (через запятую) */
  bodyIds?: string | null
  /** способы погрузки/разгрузки (справочник /gw/dictionaries/v1/load_type) */
  loadingTypes?: string | null
  /** нужны все перечисленные способы (body_loading.is_all_required) */
  loadingAll?: boolean | null
  koniki?: boolean | null
  /** сцепка (requirements.road_train) */
  roadTrain?: boolean | null
  /** пневмоход (requirements.air_suspension) */
  airSuspension?: boolean | null
  roundTrip?: boolean | null
  partialLoad?: boolean | null
  adr?: number | null
  /** температурный режим, °C */
  tempFrom?: number | null
  tempTo?: number | null
  /** разрешения: TIR / CMR / T1 / медкнижка */
  tir?: boolean | null
  cmr?: boolean | null
  t1?: boolean | null
  medicalCard?: boolean | null
  hydrolift?: boolean | null
  pallets?: number | null
  lengthM?: number | null
  widthM?: number | null
  heightM?: number | null
  prepayPct?: number | null
  /** предоплата топливом */
  prepayFuel?: boolean | null
  /** все площадки размещения (через запятую) */
  boardIds?: string | null
  /** груз можно забронировать (boards[].reservation_enabled) */
  reservation?: boolean | null
  /** ставка безнал без НДС */
  rateNoVat?: number | null
  /** ставка наличными */
  cashRate?: number | null
  /** наличные можно перевести на карту */
  onCard?: boolean | null
  /** delayed-payment — с отсрочкой / on-unloading — на выгрузке */
  payMode?: string | null
  /** отсрочка, банковских дней */
  payDelayDays?: number | null
  /** id торгов (payment.type=auction) */
  auctionId?: string | null
  loadType?: string | null
  trucksCount?: number | null
  /** экипаж: 2 водителя */
  teamDriving?: boolean | null
  cargo: string
  weightT: number | null
  volumeM3: number | null
  loadDateFrom: string | null
  loadDateTo: string | null
  rate: number | null
  perKm: number | null
  payment: string | null
  note: string | null
  offerCount: number | null
  seenAt: string
  /** груз исчез из выдачи — снят с площадки (серая строка истории) */
  removedAt: string | null
  createdAt: string
  updatedAt: string
}

// —— Состояние канала площадок (бесплатный съём грузов) ——
export type BoardsSyncDto = {
  enabled: boolean
  intervalSec: number
  lastSyncAt: string | null
  lastOk: boolean
  lastError: string | null
  seen: number
  removed: number
  totalImported: number
  balanceRub: number | null
  charged: boolean
}

export type BoardInfoDto = { id: string; name: string; contentCount: number }

// —— Поиск обратного груза вокруг точки (ответ /api/planning?near=…) ——
// Гиперссылка точки выгрузки в «Планировании»: грузы площадок ATI.SU,
// у которых ПОГРУЗКА в радиусе (по умолчанию +100 км) от точки
export type PlanningRadiusLoad = {
  id: string; loadId: string; cargoNumber: string | null; boardName: string | null
  from: string; fromRegion: string | null; to: string; toRegion: string | null
  km: number | null; bodies: string | null; cargo: string; weightT: number | null; volumeM3: number | null
  loadDateFrom: string | null; loadDateTo: string | null; rate: number | null; perKm: number | null
  payment: string | null; note: string | null; offerCount: number | null
  /** км от точки до погрузки груза (null — совпадение по городу без координат) */
  distanceKm: number | null
  /** груз уже взят в заявки (есть AtiDeal по loadId) — не участвует в поиске */
  claimed: boolean
  claimedBy: string | null
}
export type PlanningRadiusResponse = {
  center: { point: string; city: string; lat: number | null; lng: number | null; resolvedBy: 'client' | 'platform' | null } | null
  radiusKm: number
  total: number
  freeCount: number
  loads: PlanningRadiusLoad[]
}

export function fmtTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) + ' ' +
    d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
}
export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString('ru-RU')
}

// —— сроки документов справочника (стиль LogistikSITE / lib/expiry) ——
export type ExpiryState = 'none' | 'ok' | 'soon' | 'warn' | 'expired'
export type ExpiryInfo = { state: ExpiryState; date: string; days: number | null; label: string }

/** Разбор даты «ДД.ММ.ГГГГ» с классификацией срока (дни до истечения) */
export function expiryInfo(date?: string | null): ExpiryInfo {
  if (!date || !/^\d{2}\.\d{2}\.\d{4}$/.test(date)) return { state: 'none', date: date ?? '—', days: null, label: date || '—' }
  const [d, m, y] = date.split('.').map(Number)
  const target = new Date(y, m - 1, d)
  if (Number.isNaN(target.getTime())) return { state: 'none', date, days: null, label: date }
  const days = Math.round((target.getTime() - Date.now()) / 86400000)
  if (days < 0) return { state: 'expired', date, days, label: `истёк ${Math.abs(days)} дн.` }
  if (days <= 30) return { state: 'warn', date, days, label: `истекает · ${days} дн.` }
  if (days <= 90) return { state: 'soon', date, days, label: `скоро · ${days} дн.` }
  return { state: 'ok', date, days, label: date }
}

/** Худшее из нескольких состояний срока */
export function worseState(a: ExpiryState, b: ExpiryState): ExpiryState {
  const order: ExpiryState[] = ['none', 'ok', 'soon', 'warn', 'expired']
  return order.indexOf(a) >= order.indexOf(b) ? a : b
}

/** Тон строки таблицы с плохим сроком: красный — истёк, янтарный — истекает */
export function rowTint(states: ExpiryState[]): string {
  const worst = states.reduce<ExpiryState>((acc, s) => worseState(acc, s), 'none')
  if (worst === 'expired') return 'bg-red-50/60'
  if (worst === 'warn') return 'bg-amber-50/50'
  return ''
}
