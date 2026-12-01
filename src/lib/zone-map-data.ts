/**
 * Данные «Карты заказов» (раздел «Карта заказов» контура собственного
 * транспорта): где парк берёт погрузки.
 *
 * 1. Справочник городов-точек погрузки с координатами и зоной (федеральный
 *    округ). Точки будущего 1С — те же города, что в истории перевозок.
 *    Координаты городов приблизительные (центр населённого пункта), для
 *    зонной карты этого достаточно; отдельные малые населённые пункты
 *    (х. Ленина, п. Берёзовый, д. Фёдоровское, Крутово) помечены
 *    approx — позиция уточняется по первым выгрузкам.
 * 2. «Старые заказы» — временный перенос истории погрузок из выгрузки 1С
 *    (январь–февраль 2026): 79 погрузок за 06.01.2026–06.02.2026.
 *    Данные перенесены вручную по списку заказов; маршруты не строятся —
 *    только точки. После включения интеграции с 1С слой заменят живые
 *    заказы, а история переедет в БД.
 */

export type ZoneKey = 'south' | 'caucasus' | 'center' | 'nw' | 'volga' | 'ural'

export interface ZoneInfo {
  key: ZoneKey
  label: string
  color: string
}

/** Зоны заказов: федеральные округа, куда приходится погрузка */
export const ZONES: Record<ZoneKey, ZoneInfo> = {
  south: { key: 'south', label: 'Юг', color: '#16a34a' },
  caucasus: { key: 'caucasus', label: 'Кавказ', color: '#ea580c' },
  center: { key: 'center', label: 'Центр', color: '#2563eb' },
  nw: { key: 'nw', label: 'Северо-Запад', color: '#0891b2' },
  volga: { key: 'volga', label: 'Поволжье', color: '#7c3aed' },
  ural: { key: 'ural', label: 'Урал', color: '#db2777' },
}

export interface CityPoint {
  /** короткая подпись на карте («Челябинск») */
  label: string
  zone: ZoneKey
  lat: number
  lng: number
  /** позиция приблизительная — подпись в подсказке честно предупреждает */
  approx?: boolean
  /** фрагменты для узнавания города в строке адреса погрузки */
  match: string[]
}

/** Города-точки погрузок из 1С (по истории и текущим заявкам) */
export const CITY_POINTS: CityPoint[] = [
  // — Юг (ЮФО): дом, база АЭМЗ — Краснодарский край и Ростовская область
  { label: 'Абинск', zone: 'south', lat: 44.877, lng: 38.155, match: ['абинск'] },
  { label: 'Афипский', zone: 'south', lat: 44.884, lng: 38.829, match: ['афипск'] },
  { label: 'Краснодар', zone: 'south', lat: 45.035, lng: 38.976, match: ['краснодар'] },
  { label: 'Кропоткин', zone: 'south', lat: 45.438, lng: 41.086, match: ['кропоткин'] },
  { label: 'Славянск-на-Кубани', zone: 'south', lat: 45.259, lng: 38.126, match: ['славянск'] },
  { label: 'Динск', zone: 'south', lat: 45.215, lng: 39.478, match: ['динск'] },
  { label: 'Армавир', zone: 'south', lat: 44.999, lng: 41.122, match: ['армавир'] },
  { label: 'Усть-Лабинск', zone: 'south', lat: 45.216, lng: 39.681, match: ['усть-лабинск'] },
  { label: 'Ейск', zone: 'south', lat: 46.705, lng: 38.275, match: ['ейск'] },
  { label: 'Волгоград', zone: 'south', lat: 48.721, lng: 44.514, match: ['волгоград'] },
  { label: 'х. Ленина', zone: 'south', lat: 44.9, lng: 37.98, approx: true, match: ['ленина'] },
  { label: 'п. Берёзовый', zone: 'south', lat: 45.3, lng: 39.9, approx: true, match: ['березов'] },
  { label: 'Волгодонск', zone: 'south', lat: 47.513, lng: 42.151, match: ['волгодонск'] },
  { label: 'Таганрог', zone: 'south', lat: 47.208, lng: 38.927, match: ['таганрог'] },
  // — Кавказ (СКФО): Ставрополье и Дагестан
  { label: 'Пятигорск', zone: 'caucasus', lat: 44.049, lng: 43.059, match: ['пятигорск'] },
  { label: 'Будённовск', zone: 'caucasus', lat: 44.782, lng: 44.161, match: ['буденновск', 'будённовск'] },
  { label: 'с. Дружба (Дагестан)', zone: 'caucasus', lat: 43.251, lng: 46.586, approx: true, match: ['дружба'] },
  // — Центр (ЦФО): Москва и область, и всё вокруг
  { label: 'Домодедово', zone: 'center', lat: 55.442, lng: 37.761, match: ['домодедов'] },
  { label: 'Подольск', zone: 'center', lat: 55.431, lng: 37.552, match: ['подольск'] },
  { label: 'Ганусовское', zone: 'center', lat: 55.15, lng: 38.36, approx: true, match: ['ганусовск'] },
  { label: 'Солнечногорск', zone: 'center', lat: 56.031, lng: 36.588, match: ['солнечногорск'] },
  { label: 'Лобня', zone: 'center', lat: 56.041, lng: 37.474, match: ['лобня'] },
  { label: 'Софрино', zone: 'center', lat: 56.019, lng: 37.473, match: ['софрино'] },
  { label: 'Орехово-Зуево', zone: 'center', lat: 55.806, lng: 38.977, match: ['орехово'] },
  { label: 'Лыткарино', zone: 'center', lat: 55.579, lng: 37.902, match: ['лыткарино'] },
  { label: 'Хотьково', zone: 'center', lat: 56.059, lng: 38.052, match: ['хотьково'] },
  { label: 'Тверь', zone: 'center', lat: 56.859, lng: 35.917, match: ['тверь'] },
  { label: 'д. Фёдоровское (Владимирская обл.)', zone: 'center', lat: 55.9, lng: 40.2, approx: true, match: ['федоровское'] },
  { label: 'Курск', zone: 'center', lat: 51.729, lng: 36.187, match: ['курск'] },
  { label: 'Курчатов', zone: 'center', lat: 51.666, lng: 35.649, match: ['курчатов'] },
  { label: 'Рязань', zone: 'center', lat: 54.629, lng: 39.737, match: ['рязань'] },
  { label: 'Брянск', zone: 'center', lat: 53.243, lng: 34.361, match: ['брянск'] },
  { label: 'Иваново (Ивановская обл.)', zone: 'center', lat: 56.996, lng: 40.993, match: ['ивановск'] },
  { label: 'Крутово (Ивановская обл.)', zone: 'center', lat: 56.55, lng: 41.65, approx: true, match: ['крутово'] },
  { label: 'Ростов (Ярославская обл.)', zone: 'center', lat: 57.186, lng: 39.414, match: ['ростов (ярославская', 'ростов ярославская'] },
  // — Северо-Запад (СЗФО)
  { label: 'Санкт-Петербург', zone: 'nw', lat: 59.931, lng: 30.343, match: ['петербург', 'спб'] },
  // — Поволжье (ПФО)
  { label: 'Нижний Новгород', zone: 'volga', lat: 56.329, lng: 44.002, match: ['нижний новгород'] },
  { label: 'Выкса', zone: 'volga', lat: 55.318, lng: 42.169, match: ['выкса'] },
  { label: 'Чкаловск (Нижегородская обл.)', zone: 'volga', lat: 56.239, lng: 43.044, match: ['чкаловск'] },
  { label: 'Балаково (Саратовская обл.)', zone: 'volga', lat: 52.026, lng: 47.793, match: ['балаково'] },
  { label: 'Саратов', zone: 'volga', lat: 51.532, lng: 46.034, match: ['саратов'] },
  { label: 'Астрахань', zone: 'volga', lat: 46.349, lng: 48.043, match: ['астрахань'] },
  // — Урал (УФО)
  { label: 'Челябинск', zone: 'ural', lat: 55.16, lng: 61.4, match: ['челябинск'] },
  { label: 'Екатеринбург', zone: 'ural', lat: 56.823, lng: 60.613, match: ['екатеринбург'] },
]

/** База АЭМЗ — первый элемент справочника (Абинск) */
export const BASE_CITY: CityPoint = CITY_POINTS[0]

const norm = (s: string) => (s ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ')

/** Узнать город точки погрузки в справочнике (null — города нет) */
export function cityPointOf(place: string): CityPoint | null {
  const v = norm(place)
  if (!v) return null
  const direct = CITY_POINTS.find((c) => c.match.some((m) => v === norm(m) || v.startsWith(norm(m))))
  if (direct) return direct
  // адрес пишется от региона к улице: ищем узнаваемый фрагмент города
  return CITY_POINTS.find((c) => c.match.some((m) => v.includes(norm(m)))) ?? null
}

/** Одна погрузка «старого заказа»: дата и адрес погрузки из выгрузки 1С */
export interface OldOrderRecord {
  /** дата погрузки, как в выгрузке («06.01.2026») */
  date: string
  /** адрес/город погрузки, как в выгрузке 1С */
  place: string
  /** пометка из выгрузки (поломка ТС, замена, две точки выгрузки…) */
  note?: string
}

/**
 * «Старые заказы» — история погрузок собственного парка из выгрузки 1С
 * (временный перенос: 06.01.2026–06.02.2026, 81 погрузка). С этих погрузок
 * парк возвращается в Краснодарский край и далее на базу АЭМЗ в Абинск —
 * поэтому точка «Абинск» показана как «база». Маршруты не строятся: только
 * точки погрузки; повторные погрузки в один город сгруппированы в один маркер.
 */
export const OLD_ORDERS: OldOrderRecord[] = [
  { date: '06.01.2026', place: 'Домодедово' },
  { date: '08.01.2026', place: 'Челябинск' },
  { date: '09.01.2026', place: 'Подольск' },
  { date: '09.01.2026', place: 'Санкт-Петербург' },
  { date: '09.01.2026', place: 'Санкт-Петербург' },
  { date: '09.01.2026', place: 'Санкт-Петербург' },
  { date: '09.01.2026', place: 'Санкт-Петербург' },
  { date: '10.01.2026', place: 'Курск' },
  { date: '10.01.2026', place: 'Нижний Новгород' },
  { date: '10.01.2026', place: 'Ганусовское' },
  { date: '10.01.2026', place: 'Астрахань' },
  { date: '10.01.2026', place: 'Астрахань' },
  { date: '10.01.2026', place: 'Астрахань' },
  { date: '12.01.2026', place: 'Ганусовское' },
  { date: '12.01.2026', place: 'Рязань' },
  { date: '12.01.2026', place: 'Солнечногорск' },
  { date: '12.01.2026', place: 'Лобня' },
  { date: '12.01.2026', place: 'Балаково' },
  { date: '13.01.2026', place: 'Владимирская обл., д. Фёдоровское' },
  { date: '16.01.2026', place: 'Выкса' },
  { date: '16.01.2026', place: 'Ганусовское' },
  { date: '18.01.2026', place: 'Тверь' },
  { date: '18.01.2026', place: 'Тверь' },
  { date: '19.01.2026', place: 'Волгодонск' },
  { date: '19.01.2026', place: 'Санкт-Петербург' },
  { date: '19.01.2026', place: 'Брянск', note: 'выгрузка в 2 точках: Брянск + Орехово-Зуево' },
  { date: '19.01.2026', place: 'Будённовск' },
  { date: '20.01.2026', place: 'Волгодонск' },
  { date: '20.01.2026', place: 'Хотьково' },
  { date: '20.01.2026', place: 'Нижегородская обл., Чкаловск' },
  { date: '20.01.2026', place: 'Ивановская' },
  { date: '21.01.2026', place: 'Волгодонск' },
  { date: '21.01.2026', place: 'Саратов' },
  { date: '22.01.2026', place: 'Афипский' },
  { date: '22.01.2026', place: 'Челябинск' },
  { date: '22.01.2026', place: 'Волгодонск' },
  { date: '22.01.2026', place: 'п. Березовый' },
  { date: '23.01.2026', place: 'Ганусовское' },
  { date: '23.01.2026', place: 'Брянск', note: 'выгрузка в 2 точках: Брянск + Лыткарино' },
  { date: '24.01.2026', place: 'Орехово-Зуево' },
  { date: '25.01.2026', place: 'Екатеринбург' },
  { date: '25.01.2026', place: 'Пятигорск' },
  { date: '27.01.2026', place: 'х. Ленина' },
  { date: '27.01.2026', place: 'Пятигорск' },
  { date: '27.01.2026', place: 'Пятигорск' },
  { date: '27.01.2026', place: 'Крутово ИО' },
  { date: '27.01.2026', place: 'Таганрог' },
  { date: '27.01.2026', place: 'Таганрог' },
  { date: '27.01.2026', place: 'Будённовск' },
  { date: '28.01.2026', place: 'Таганрог' },
  { date: '28.01.2026', place: 'Таганрог' },
  { date: '29.01.2026', place: 'х. Ленина' },
  { date: '29.01.2026', place: 'Краснодар' },
  { date: '29.01.2026', place: 'Таганрог' },
  { date: '30.01.2026', place: 'Санкт- Петербург' },
  { date: '01.02.2026', place: 'Волгодонск' },
  { date: '01.02.2026', place: 'Челябинск' },
  { date: '01.02.2026', place: 'Таганрог' },
  { date: '01.02.2026', place: 'Таганрог' },
  { date: '02.02.2026', place: 'Курчатов', note: 'СЛОМАЛСЯ — замена на В860ОК' },
  { date: '02.02.2026', place: 'Курчатов' },
  { date: '02.02.2026', place: 'Курчатов' },
  { date: '02.02.2026', place: 'Курчатов' },
  { date: '03.02.2026', place: 'Софрино' },
  { date: '03.02.2026', place: 'с. Дружба /Дагестан/' },
  { date: '03.02.2026', place: 'Ростов (Ярославская обл.)' },
  { date: '03.02.2026', place: 'Курчатов' },
  { date: '03.02.2026', place: 'Курчатов' },
  { date: '03.02.2026', place: 'Таганрог' },
  { date: '03.02.2026', place: 'Таганрог' },
  { date: '03.02.2026', place: 'Волгодонск' },
  { date: '04.02.2026', place: 'х. Ленина' },
  { date: '04.02.2026', place: 'Волгодонск' },
  { date: '05.02.2026', place: 'Афипский' },
  { date: '05.02.2026', place: 'х. Ленина' },
  { date: '05.02.2026', place: 'Екатеринбург' },
  { date: '06.02.2026', place: 'х. Ленина' },
  { date: '06.02.2026', place: 'Волгодонск' },
  { date: '06.02.2026', place: 'Выкса' },
]

/** Слой «старые заказы» — точки погрузок истории, сгруппированные по городу */
export interface OldOrdersPoint {
  city: CityPoint
  loads: OldOrderRecord[]
}

/** Группировка истории погрузок по городам: маркер = город, внутри — погрузки */
export function oldOrdersByCity(): { points: OldOrdersPoint[]; unresolved: OldOrderRecord[] } {
  const points: OldOrdersPoint[] = []
  const unresolved: OldOrderRecord[] = []
  for (const rec of OLD_ORDERS) {
    const city = cityPointOf(rec.place)
    if (!city) { unresolved.push(rec); continue }
    const found = points.find((p) => p.city === city)
    if (found) found.loads.push(rec)
    else points.push({ city, loads: [rec] })
  }
  points.sort((a, b) => b.loads.length - a.loads.length)
  return { points, unresolved }
}
