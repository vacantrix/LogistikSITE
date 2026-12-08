/**
 * Навигационный движок фраз: типы манёвров (совместимы с OSRM maneuver.type +
 * modifier) и русские формулировки для баннера и голосовых подсказок.
 *
 * Маршрут в пилоте строится по OSRM/OSM; позже геометрию и манёвры будет
 * присылать система (1С → диспетчерская) — контракт типов не меняется:
 * любой источник даёт список { f, type, street, distanceM } вдоль ломаной.
 */

export type NavTurnType =
  | 'left'
  | 'right'
  | 'slight_left'
  | 'slight_right'
  | 'sharp_left'
  | 'sharp_right'
  | 'uturn'
  | 'straight'
  | 'roundabout'
  | 'merge'
  | 'fork_left'
  | 'fork_right'
  | 'exit_left'
  | 'exit_right'
  | 'arrive'

/** Шаг маршрута, как его отдаёт OSRM (legs[].steps[]). */
export interface NavStep {
  distanceM: number
  durationS: number
  /** Название улицы/дороги ПОСЛЕ манёвра (name/ref из OSRM). */
  street: string
  type: NavTurnType
}

/** Манёвр, привязанный к доле маршрута f∈[0..1] (баннер + голос). */
export interface NavManeuver {
  f: number
  type: NavTurnType
  street: string
  /** Расстояние манёвра от начала маршрута, м (для отладки/таблиц). */
  alongM: number
  /** Длина участка ПОСЛЕ манёвра, м. */
  distanceM: number
}

interface OsrmManeuver {
  type?: string
  modifier?: string
}

/**
 * OSRM maneuver.type + maneuver.modifier → NavTurnType.
 * Отбрасываем «шум»: depart (старт), new name (просто смена названия улицы),
 * continue без разворота — баннер не должен мигать на каждом перекрёстке.
 */
export function navTypeFromOsrm(m: OsrmManeuver): NavTurnType | null {
  const mod = (m.modifier ?? 'straight').toLowerCase()
  const dir: NavTurnType | null =
    mod === 'left'
      ? 'left'
      : mod === 'right'
        ? 'right'
        : mod === 'slight left'
          ? 'slight_left'
          : mod === 'slight right'
            ? 'slight_right'
            : mod === 'sharp left'
              ? 'sharp_left'
              : mod === 'sharp right'
                ? 'sharp_right'
                : mod === 'uturn'
                  ? 'uturn'
                  : null

  switch (m.type) {
    case 'turn':
    case 'end of road':
      return dir ?? 'straight'
    case 'fork':
      return dir === 'left' ? 'fork_left' : dir === 'slight_left' ? 'fork_left' : dir === 'sharp_left' ? 'fork_left' : 'fork_right'
    case 'merge':
      return 'merge'
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
    case 'exit roundabout':
    case 'exit rotary':
      return 'roundabout'
    case 'exit':
      return mod.includes('left') ? 'exit_left' : 'exit_right'
    case 'continue':
      return mod === 'uturn' ? 'uturn' : null
    case 'new name':
    case 'depart':
    case 'use lane':
    case 'notification':
      return null
    case 'arrive':
      return 'arrive'
    default:
      return dir // 'turn'-подобные неизвестные типы: верим modifier
  }
}

/** Русская формулировка манёвра для баннера (короткая, без дистанции). */
export function navPhraseRu(type: NavTurnType, street: string): string {
  const on = street ? ` на ${street}` : ''
  switch (type) {
    case 'left':
      return `Поверните налево${on}`
    case 'right':
      return `Поверните направо${on}`
    case 'slight_left':
      return `Плавно налево${on}`
    case 'slight_right':
      return `Плавно направо${on}`
    case 'sharp_left':
      return `Резко налево${on}`
    case 'sharp_right':
      return `Резко направо${on}`
    case 'uturn':
      return 'Развернитесь'
    case 'straight':
      return street ? `Продолжайте прямо, ${street}` : 'Продолжайте прямо'
    case 'roundabout':
      return street ? `Круговое движение, выезд${on}` : 'Движение по кругу'
    case 'merge':
      return 'Пристройтесь к потоку'
    case 'fork_left':
      return 'Держитесь левее'
    case 'fork_right':
      return 'Держитесь правее'
    case 'exit_left':
      return `Съезд налево${on}`
    case 'exit_right':
      return `Съезд направо${on}`
    case 'arrive':
      return 'Финиш: точка выгрузки'
  }
}

/** Русские формы: 1 метр / 2 метра / 5 метров. */
function pluralRu(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1]
  return forms[2]
}

/** «800 метров» / «1 километр» / «2 километра» — для голоса. */
function distPhraseRu(distM: number): string {
  if (distM >= 950) {
    const km = Math.round(distM / 1000)
    return `${km} ${pluralRu(km, ['километр', 'километра', 'километров'])}`
  }
  const m = Math.max(10, Math.round(distM / 10) * 10)
  return `${m} ${pluralRu(m, ['метр', 'метра', 'метров'])}`
}

/**
 * Фраза для TTS: «Через 300 метров поверните направо на улицу Мира».
 * distM <= 60 → «сейчас» (последнее напоминание перед манёвром).
 */
export function navTtsRu(type: NavTurnType, street: string, distM: number): string {
  const body = (pre: string) => {
    switch (type) {
      case 'left':
        return `${pre} поверните налево${street ? ` на ${street}` : ''}`
      case 'right':
        return `${pre} поверните направо${street ? ` на ${street}` : ''}`
      case 'slight_left':
        return `${pre} плавно налево`
      case 'slight_right':
        return `${pre} плавно направо`
      case 'sharp_left':
        return `${pre} резко налево`
      case 'sharp_right':
        return `${pre} резко направо`
      case 'uturn':
        return `${pre} развернитесь`
      case 'straight':
        return `${pre} продолжайте прямо${street ? `, ${street}` : ''}`
      case 'roundabout':
        return `${pre} круговое движение${street ? `, выезд на ${street}` : ''}`
      case 'merge':
        return `${pre} пристройтесь к потоку`
      case 'fork_left':
        return `${pre} держитесь левее`
      case 'fork_right':
        return `${pre} держитесь правее`
      case 'exit_left':
        return `${pre} съезд налево`
      case 'exit_right':
        return `${pre} съезд направо`
      case 'arrive':
        return 'Финиш, точка выгрузки впереди'
    }
  }
  if (distM <= 60) return type === 'arrive' ? body('') : body('Сейчас')
  return body(`Через ${distPhraseRu(distM)}`)
}

/** Короткое «слепое» описание манёвра для озвучки схода/перестроения. */
export function navTtsAction(type: NavTurnType): string {
  switch (type) {
    case 'left':
    case 'sharp_left':
    case 'slight_left':
    case 'fork_left':
    case 'exit_left':
      return 'поворот налево'
    case 'right':
    case 'sharp_right':
    case 'slight_right':
    case 'fork_right':
    case 'exit_right':
      return 'поворот направо'
    case 'uturn':
      return 'разворот'
    case 'roundabout':
      return 'круговое движение'
    case 'arrive':
      return 'финиш'
    default:
      return 'продолжайте прямо'
  }
}
