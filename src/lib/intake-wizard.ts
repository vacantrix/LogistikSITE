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
   *  потока ещё не распределена / сделка биржи); 'own' — сразу экран
   *  собственного парка с заполненными полями (дублирование перевозки:
   *  всё подставлено, меняется только водитель); по умолчанию (без openAt) —
   *  сразу экран привлечённого транспорта (дублирование заявок площадки) */
  openAt?: 'arrow' | 'own'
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
  /** назначение перевозки для ветки собственного парка (дублирование заказа) */
  purpose?: 'commercial' | 'internal'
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

/** Дата «ISO → ДД.ММ.ГГГГ» (для loadDatePlan/unloadDatePlan заказа); '' — не разобрана */
function isoToRuLoose(v: string | null | undefined): string {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('ru-RU')
}

/** Снимок полей ЗАКАЗА СОБСТВЕННОГО ПАРКА (директива: «дублирование открывает
 *  карточку заполненную уже — дублируем всё: грузоотправителя, перевозчика,
 *  груз, адреса и так далее; менять нужно только водителя»): мастер открывает
 *  СРАЗУ экран собственного контура с заполненными полями — заказчик, груз,
 *  адреса, окна, ТН-поля грузополучателя, ставка, назначение и комментарий
 *  водителю; состав (водитель/тягач/прицеп) НЕ дублируется — его выбирают
 *  заново из свободных по планированию. */
export function prefillFromOwnOrder(
  o: {
    number?: string
    customer: string | null
    product: string | null
    weightT?: number | null
    volumeM3?: number | null
    truckType?: string | null
    loadPoint: string | null
    unloadPoint: string | null
    loadDatePlan?: string | null
    unloadDatePlan?: string | null
    loadWindow?: string | null
    unloadWindow?: string | null
    purpose?: string | null
    rate?: number | null
    tariff?: number | null
    consigneeName?: string | null
    consigneeInn?: string | null
    consigneeContact?: string | null
    consigneePhone?: string | null
    consigneeEmail?: string | null
    driverComment?: string | null
    extra?: string | null
  },
  sourceLabel: string,
): IntakeWizardPrefill {
  // ставка ₽/т: если в заказе задана только стоимость целиком — считаем её
  // из тоннажа, чтобы дубликат нёс прежнюю экономику рейса
  const ratePerT = o.rate != null && o.rate > 0
    ? o.rate
    : o.tariff != null && o.tariff > 0 && o.weightT != null && o.weightT > 0
      ? Math.round(o.tariff / o.weightT)
      : null
  return {
    sourceLabel,
    openAt: 'own',
    customer: o.customer || '',
    cargo: o.product || '',
    tonnage: o.weightT != null && o.weightT > 0 ? String(o.weightT) : '',
    truckType: o.truckType || '',
    fromPoint: o.loadPoint || '',
    toPoint: o.unloadPoint || '',
    loadDate: isoToRuLoose(o.loadDatePlan),
    loadWindow: o.loadWindow || '',
    unloadDate: isoToRuLoose(o.unloadDatePlan),
    unloadWindow: o.unloadWindow || '',
    volumeM3: o.volumeM3 != null && o.volumeM3 > 0 ? String(o.volumeM3) : '',
    purpose: o.purpose === 'internal' ? 'internal' : 'commercial',
    consigneeName: o.consigneeName || '',
    consigneeInn: o.consigneeInn || '',
    consigneeContact: o.consigneeContact || '',
    consigneePhone: o.consigneePhone || '',
    consigneeEmail: o.consigneeEmail || '',
    rate: ratePerT != null ? String(ratePerT) : '',
    comment: o.driverComment || o.extra || '',
  }
}
