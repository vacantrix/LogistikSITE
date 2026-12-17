// Типы интеграции ATI.SU (api.ati.su) — обратные рейсы, волна 2.
// Модели по официальной документации разработчиков ATI.SU (ati.su/developers).

/** Ответ GET /v1.0/balance — баланс контакта (руб.) */
export type AtiBalance = number

/** Ответ GET /gw/trucks/integrator/v1/trucks/count */
export type AtiTrucksCount = {
  firm_trucks_count: number
  contact_trucks_count: number
  unpublished_firm_trucks_count: number
  unpublished_contact_trucks_count: number
  responses_for_contact_count: number
  responses_for_firm_count: number
}

/** Машина раздела «Ваши машины» (GET /gw/trucks/integrator/v1/trucks) */
export type AtiTruck = {
  truck_id: string
  contact_id1?: number
  contact_id2?: number | null
  department_id?: number | null
  note?: string | null
  first_date?: string | null
  last_date?: string | null
  date_type?: number
  added_at?: string | null
  updated_at?: string | null
  ati_id?: number
  is_archive_truck?: boolean
  transport?: {
    car_type?: number
    weight?: number
    volume?: number
    truck_length?: number
    trailer_length?: number
    [key: string]: unknown
  }
  loading?: { city_id?: number; radius?: number }
  payment?: { rate_sum?: number; currency_id?: number; nds?: boolean }
  [key: string]: unknown
}

/** Город гео-словаря (POST /gw/gis-dict/v1/cities/by-ids) */
export type AtiCity = {
  city_id: number
  name: string
  alt_name?: string
  region_id: number
  country_id: number
  is_regional_center: boolean
  size?: number
}

/** Габариты груза (cargos[].sizes): значение + выделение на бирже */
export type AtiCargoSize = { value: number; is_highlighted?: boolean }

/** Груз в точке маршрута — модель cargoes.on_boards (документация ATI.SU).
 *  Поля со значением null в выдаче отсутствуют. */
export type AtiLoadCargo = {
  /** каноничное наименование груза. dict: GET /gw/dictionaries/v1/cargo_typ → dictionary_item_id */
  name_id?: number
  /** наименование, как ввёл грузовладелец */
  name?: string
  cargo_id?: number
  /** вес: type «tons» — тонны, «kilos» — килограммы */
  weight?: { type?: string; quantity?: number }
  volume?: { quantity?: number }
  /** упаковка. dict type: GET /gw/dictionaries/v1/pack_types (4 = «палетты») */
  packaging?: { type?: number; quantity?: number }
  /** габариты груза — именно они показываются в поиске биржи как длина/ширина/высота */
  sizes?: {
    length?: AtiCargoSize
    width?: AtiCargoSize
    height?: AtiCargoSize
  }
}

/** Груз с закрытых площадок — модель cargoes.on_boards по официальной
 *  документации GET /gw/search_loads/integration/v1/loads/search/by-boards.
 *  Комментарии к полям — из описания метода (как в документации). */
export type AtiBoardLoad = {
  cargo_id: string
  cargo_number: string
  added_at: string
  updated_at?: string
  refreshed_at?: string
  /** Id фирмы-владельца груза */
  persistent_user_id?: number
  ati_id?: number
  route: {
    loading: {
      city_id: number
      address?: string
      coordinates?: { longitude: number; latitude: number }
      organization?: { name?: string; ownership?: number }
      near_cities?: number[]
      dates?: { type?: string; is_available_tomorrow?: boolean; first_date?: string; last_date?: string }
      cargos?: AtiLoadCargo[]
    }
    unloading: {
      city_id: number
      address?: string
      coordinates?: { longitude: number; latitude: number }
      organization?: { name?: string; ownership?: number }
      near_cities?: number[]
      dates?: { type?: string; first_date?: string; last_date?: string }
      cargos?: AtiLoadCargo[]
    }
    way_points?: unknown[]
    /** кругорейс */
    is_round_trip?: boolean
  }
  /** Требования к транспорту — все поля по документации */
  truck?: {
    /** сколько машин нужно */
    trucks_count?: number
    /** загрузка: ftl — отдельной машиной, dont-care — не важно */
    load_type?: string
    /** типы кузова. dict: GET /gw/dictionaries/v1/cartypes → dictionary_item_id */
    body_types?: number[]
    /** способы погрузки. dict: GET /gw/dictionaries/v1/load_type; is_all_required — нужны все перечисленные */
    body_loading?: { types?: number[]; is_all_required?: boolean }
    /** способы разгрузки — те же коды load_type */
    body_unloading?: { types?: number[]; is_all_required?: boolean }
    /** температурный режим, °C (нижняя/верхняя граница) */
    temperature?: { from?: number; to?: number }
    /** разрешения: книжка TIR, накладная CMR, декларация T1, медкнижка */
    documents?: { tir?: boolean; cmr?: boolean; t1?: boolean; medical_card?: boolean }
    /** требования к машине: logging_truck — коники, road_train — сцепка,
     *  air_suspension — пневмоход, team_driving — экипаж из двух водителей */
    requirements?: {
      logging_truck?: boolean
      road_train?: boolean
      air_suspension?: boolean
      team_driving?: boolean
    }
    /** класс опасности груза ADR */
    adr?: number
    /** сколько нужно ремней */
    belts_count?: number
    /** нужен трекинг через АТИ Водитель */
    is_tracking?: boolean
    /** требуемая грузоподъёмность, т */
    required_capacity?: number
  }
  /** Условия оплаты — модель payment cargoes.on_boards */
  payment?: {
    /** with-bargaining — с торгом, without-bargaining — без торга, rate-request — запрос ставки, auction — торги */
    type?: string
    /** id торгов при type=auction */
    auction_id?: string
    /** прямой договор с грузовладельцем */
    direct_offer?: boolean
    prepayment?: { percent?: number; using_fuel?: boolean }
    /** delayed-payment — с отсрочкой, on-unloading — на выгрузке */
    payment_mode?: { type?: string; payment_delay_days?: number }
    /** Id валюты ставок. dict: GET /gw/marshak/v1/currency */
    currency_type?: number
    /** ставка безнал с НДС */
    rate_with_vat?: number
    /** ставка безнал без НДС */
    rate_without_vat?: number
    /** ставка наличными */
    cash?: number
    /** наличные можно перевести на карту */
    on_card?: boolean
  }
  note?: string
  /** Id контактов фирмы-владельца, указанных в грузе (контакты — платный метод) */
  contacts?: number[]
  /** расстояние маршрута, км; 0 — маршрут ещё не посчитан */
  distance?: number
  /** число встречных предложений («Предложений: N») */
  offer_count?: number
  /** размещения на площадках: id + reservation_enabled — перевозчики могут забронировать груз */
  boards?: { id: string; reservation_enabled?: boolean }[]
}

/** Страница выдачи поиска грузов на площадках */
export type AtiBoardLoadsPage = {
  cargos: AtiBoardLoad[]
  total: number
}

/** Карточка фирмы ATI.SU (GET /v1.0/firms/summary/{atiId}) — краткая справка
 *  о грузовладельце: ИНН, город, рейтинг-звёзды, «Светофор», рекомендации */
export type AtiFirmSummary = {
  atiId: number
  /** live — живой ответ биржи; stub — демо-снимок без токена (стабилен по atiId) */
  source: 'live' | 'stub'
  firmName: string
  ownership?: string
  city?: string
  region?: string
  address?: string
  inn?: string
  kpp?: string
  ogrn?: string
  /** рейтинг-звёзды (0–5, дробный); отрицательный у живого ответа — «красные звёзды» */
  score?: number | null
  /** цвет «Светофора»: Green / Yellow / Red / White / NoData */
  tfFirmColor?: string
  tfHasSignals?: boolean
  claimsCount?: number
  recommendationsCount?: number
  badPartnerMentions?: number
  verifiedTrucks?: number
  firmType?: string
  webSite?: string
  infoReference?: string
  passportReference?: string
  registrationDate?: string
  /** участник реестра нац. платформы «ГосЛог» (значок в карточке): в краткой
   *  карточке firms/summary поля нет — выставляется по признакам платформы
   *  (груз с площадки «ГосЛог», демо-снимок); у живого ответа не задан */
  goslog?: boolean
  fetchedAt: string
}

/** Менеджер фирмы — строка GET /v1.0/firms/{atiId}/contacts/summary
 *  (официальный API, раздел «Фирмы»): контакты с номерами и почтой для
 *  карточки груза/заявки. Поля приходят, когда тариф фирмы открывает её
 *  контакты (свой контакт, оплаченный доступ или тариф самой фирмы) */
export type AtiFirmContact = {
  contactId: number
  name: string
  /** рабочий телефон (raw: 78312345678) */
  phone?: string
  /** мобильный (raw) */
  mobile?: string
  email?: string
  city?: string
  source: 'live' | 'stub'
}

/** Результат одного вызова ATI.SU для панели тестов */
export type AtiCallResult<T> = {
  ok: boolean
  status: number
  ms: number
  data?: T
  error?: string
}
