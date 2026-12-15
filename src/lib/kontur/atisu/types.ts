// Типы интеграции ATI.SU (api.ati.su) — обратные рейсы, волна 2.
// Модели по официальной документации разработчиков ATI.SU (ati.su/developers).

/** Элемент словаря ATI.SU (v1.0/dictionaries/*) */
export type AtiDictionaryItem = {
  Id: number
  Id2?: string
  Name: string
  NameEng?: string
  ShortName?: string
  [key: string]: unknown
}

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

/** Груз в точке маршрута (модель выдачи биржи, сокращено) */
export type AtiLoadCargo = {
  /** код справочника cargoTypes — каноничное наименование груза ATI.SU */
  name_id?: number
  name?: string
  weight?: { type?: string; quantity?: number }
  volume?: { quantity?: number }
}

/** Груз с закрытых площадок (GET /gw/search_loads/integration/v1/loads/search/by-boards) */
export type AtiBoardLoad = {
  cargo_id: string
  cargo_number: string
  added_at: string
  updated_at?: string
  refreshed_at?: string
  ati_id?: number
  route: {
    loading: {
      city_id: number
      address?: string
      dates?: { type?: string; first_date?: string; last_date?: string }
      cargos?: AtiLoadCargo[]
    }
    unloading: {
      city_id: number
      address?: string
      dates?: { first_date?: string; last_date?: string }
    }
    way_points?: unknown[]
    is_round_trip?: boolean
  }
  truck?: {
    trucks_count?: number
    /** ftl — полная загрузка, ltl — сборная (НЕ тип кузова!) */
    load_type?: string
    /** числовые коды справочника /gw/marshak/v1/dictionaries/cartypes
     *  (dictionary_item_id: 100=контейнер, 200=тент, 300=реф, 400=изотерм…) */
    body_types?: number[]
    /** способы загрузки — битовые коды справочника loadingTypes (1=верхняя, 2=боковая, 4=задняя…) */
    body_loading?: { types?: number[]; is_all_required?: boolean }
    /** способы разгрузки — те же коды loadingTypes */
    body_unloading?: { types?: number[]; is_all_required?: boolean }
    required_capacity?: number
    /** коники для перевозки металла/леса */
    koniki?: boolean
    /** книжка МДП (TIR) */
    tir?: boolean
    /** книжка ЕКМТ */
    ekmt?: boolean
    /** класс опасности ADR (0/отсутствует — не опасный) */
    adr_types?: number
    /** есть гидроборт */
    hydrolift?: boolean
    /** готовы к догрузу (сборный груз) */
    partial_load?: boolean
    /** вместимость, палет */
    pallets?: number
    /** требуемая грузоподъёмность, т */
    weight?: number | null
    /** требуемый объём, м³ */
    volume?: number | null
    /** требуемая длина кузова, м */
    length?: number | null
    /** требуемая ширина кузова, м */
    width?: number | null
    /** требуемая высота кузова, м */
    height?: number | null
    /** требования к машине: лесовоз, автопоезд, пневмоподвеска, экипаж 2 водителя */
    requirements?: {
      logging_truck?: boolean
      road_train?: boolean
      air_suspension?: boolean
      team_driving?: boolean
    }
    /** документы: TIR, CMR, T1, медкарта */
    documents?: { tir?: boolean; cmr?: boolean; t1?: boolean; medical_card?: boolean }
  }
  payment?: {
    type?: string
    rate?: number
    rate_with_vat?: number
    rates_with_vat?: { rate_with_vat: number; vat_percent: number }[]
    prepayment?: { percent?: number }
    payment_mode?: { type?: string; payment_delay_days?: number }
  }
  note?: string
  distance?: number
  offer_count?: number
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
  fetchedAt: string
}

/** Результат одного вызова ATI.SU для панели тестов */
export type AtiCallResult<T> = {
  ok: boolean
  status: number
  ms: number
  data?: T
  error?: string
}
