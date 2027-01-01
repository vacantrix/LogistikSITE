/**
 * Предзаполнение мастера «Добавить заявку» — дублирование заявок.
 *
 * Заявку можно завести заново из существующей: из «Черновиков заявок», с
 * «Площадки заявок» (активные), из «Реестра заявок» и из «Архива» (удалённые —
 * по снимку записи). Раздел-источник кладёт снимок полей в sessionStorage и
 * уводит логиста в «АЭМЗ поток»; вкладка подхватывает снимок, открывает мастер
 * сразу на экране контура с заполненными полями. Данные живут до первого
 * чтения (take) и не переживают перезагрузку страницы.
 */
import type { IntakeDTO, RequestDTO } from '@/lib/types'

export interface IntakeWizardPrefill {
  /** откуда пришли: «Дублирование черновика Z-1049» — показывается в мастере */
  sourceLabel?: string
  /** с какого экрана открыть мастер: 'arrow' — с выбора контура (заявка
   *  потока ещё не распределена); по умолчанию — сразу экран контура */
  openAt?: 'arrow'
  customer?: string
  /** имя груза (на экране контура подбирается запись справочника по имени) */
  cargo?: string
  tonnage?: string
  truckType?: string
  fromPoint?: string
  toPoint?: string
  /** ДД.ММ.ГГГГ */
  loadDate?: string
  loadWindow?: string
  /** дата выгрузки ДД.ММ.ГГГГ */
  unloadDate?: string
  /** окно выгрузки */
  unloadWindow?: string
  /** объём груза, м³ (для ветки собственного транспорта) */
  volumeM3?: string
  /** грузополучатель (адресат) — организация или ФИО */
  consigneeName?: string
  /** ИНН грузополучателя */
  consigneeInn?: string
  /** контактное лицо на выгрузке */
  consigneeContact?: string
  /** контактные телефоны на выгрузке */
  consigneePhone?: string
  consigneeEmail?: string
  rate?: string
  comment?: string
}

const KEY = 'aemz_intake_wizard_prefill'

export function setIntakeWizardPrefill(p: IntakeWizardPrefill): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* приватный режим — мастер откроется пустым */
  }
}

/** Забрать предзаполнение (одноразово): null — мастер открывается с нуля */
export function takeIntakeWizardPrefill(): IntakeWizardPrefill | null {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    if (!raw) return null
    window.sessionStorage.removeItem(KEY)
    const parsed = JSON.parse(raw) as IntakeWizardPrefill
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** Снимок полей заявки площадки (черновик, активная, реестр) для мастера */
export function prefillFromRequest(r: RequestDTO, sourceLabel: string): IntakeWizardPrefill {
  return {
    sourceLabel,
    cargo: r.cargo,
    tonnage: r.tonnage > 0 ? String(r.tonnage) : '',
    truckType: r.truckType || '',
    fromPoint: r.fromPoint,
    toPoint: r.toPoint,
    loadDate: r.loadDate && r.loadDate !== '—' ? r.loadDate : '',
    loadWindow: r.loadWindow && r.loadWindow !== '—' ? r.loadWindow : '',
    unloadDate: r.unloadDate && r.unloadDate !== '—' ? r.unloadDate : '',
    unloadWindow: r.unloadWindow || '',
    customer: r.customer || '',
    consigneeName: r.consigneeName || '',
    consigneeInn: r.consigneeInn || '',
    consigneeContact: r.consigneeContact || '',
    consigneePhone: r.consigneePhone || '',
    consigneeEmail: r.consigneeEmail || '',
    rate: r.startRate > 0 ? String(r.startRate) : '',
    comment: r.comment ?? '',
  }
}

/** Снимок полей из записи архива (record заявки — сырые поля удалённой заявки) */
export function prefillFromArchiveRecord(record: Record<string, unknown>, sourceLabel: string): IntakeWizardPrefill {
  const s = (k: string): string | undefined => {
    const v = record[k]
    return typeof v === 'string' && v.trim() && v !== '—' ? v : undefined
  }
  const num = (k: string): string | undefined => {
    const v = record[k]
    return typeof v === 'number' && v > 0 ? String(v) : undefined
  }
  return {
    sourceLabel,
    cargo: s('cargo'),
    tonnage: num('tonnage'),
    truckType: s('truckType'),
    fromPoint: s('fromPoint'),
    toPoint: s('toPoint'),
    loadDate: s('loadDate'),
    loadWindow: s('loadWindow'),
    unloadDate: s('unloadDate'),
    unloadWindow: s('unloadWindow'),
    customer: s('customer'),
    consigneeName: s('consigneeName'),
    consigneeInn: s('consigneeInn'),
    consigneeContact: s('consigneeContact'),
    consigneePhone: s('consigneePhone'),
    consigneeEmail: s('consigneeEmail'),
    rate: num('startRate'),
    comment: s('comment'),
  }
}

/** Снимок полей заявки «АЭМЗ потока» (карточки потока): дублирование
 *  открывает МАСТЕР создания заявки с экрана выбора контура — у заявки
 *  потока контура ещё нет, логист выбирает его в мастере, как при создании
 *  кнопкой «Добавить заявку»: у потока и мастера один маршрут. */
export function prefillFromIntake(r: IntakeDTO, sourceLabel: string): IntakeWizardPrefill {
  return {
    sourceLabel,
    openAt: 'arrow',
    customer: r.customer || '',
    cargo: r.cargo || '',
    tonnage: r.tonnage > 0 ? String(r.tonnage) : '',
    truckType: r.truckType || '',
    fromPoint: r.fromPoint || '',
    toPoint: r.toPoint || '',
    loadDate: r.loadDate && r.loadDate !== '—' ? r.loadDate : '',
    loadWindow: r.loadWindow && r.loadWindow !== '—' ? r.loadWindow : '',
    rate: r.rate != null ? String(r.rate) : '',
    comment: r.comment ?? '',
  }
}
