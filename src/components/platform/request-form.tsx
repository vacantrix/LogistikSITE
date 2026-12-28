'use client'

/**
 * Форма заявки (Task 64) — одна для «Площадки заявок», «Черновиков заявок» и «Реестра заявок»:
 *  — новая заявка: «Опубликовать» (сразу на площадку) или «Сохранить в черновики»
 *    (заявка остаётся у логиста, перевозчики её не видят);
 *  — правка черновика или заявки, которая ещё на площадке.
 * Груз выбирается только из справочника грузов; точки А/Б — быстрый выбор «АЭМЗ»,
 * точка справочника или любой адрес вручную (сохраняется в заявке как есть).
 * Тип ТС — только «Борт» и «Тент» (Task 110: старые «Реф»/«Изотерм» убраны из выбора).
 * Параметры торгов всегда на виду: ставка и срок приёма ставок решают исход торгов.
 * Монтируется на время показа (родитель рендерит её только открытой, с key заявки):
 * форма заполняется один раз при открытии — данными заявки или автосохранением.
 */
import { useEffect, useRef, useState } from 'react'
import { FileText, Paperclip, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { InfoTip } from '@/components/platform/common'
import { PartySelect } from '@/components/platform/party-select'
import { PhoneInput, isPhoneComplete } from '@/components/platform/phone-input'
import { PointSelect } from '@/components/platform/point-autocomplete'
import { SearchSelect } from '@/components/platform/search-select'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { fileToCompressedDataUri } from '@/lib/demo-media'
import { isValidInn } from '@/lib/parties/inn'
import type { CargoTypeDTO, RequestDTO, RequestMode } from '@/lib/types'

/** Ключ автосохранения новой заявки в localStorage: случайно закрытое окно не теряет данные */
const CREATE_AUTOSAVE_KEY = 'aemz_request_form_v2'

const MAX_FILE_SIZE = 8 * 1024 * 1024
const MAX_FILES = 8
/* Только борт и тент (Task 110): «Реф»/«Изотерм» из выбора убраны; если в правимой
 * заявке остался прежний тип, он временно добавляется первым с пометкой «прежний тип» */
const TRUCK_TYPES = ['Борт', 'Тент']
export const DEADLINE_OPTIONS: [string, string][] = [
  ['2', '2 часа'], ['4', '4 часа'], ['8', '8 часов'], ['24', '1 сутки'], ['48', '2 суток'], ['72', '3 суток'],
]

const EMPTY_FORM = {
  cargoTypeId: '',
  fromPoint: '',
  toPoint: '',
  loadDate: '', // YYYY-MM-DD (input type=date); в заявку уходит ДД.ММ.ГГГГ
  loadWindow: '08:00–12:00',
  unloadDate: '', // YYYY-MM-DD; «—» в заявке — не указана
  unloadWindow: '',
  customer: '',
  consigneeName: '',
  consigneeInn: '',
  consigneeContact: '',
  consigneePhone: '',
  consigneeEmail: '',
  comment: '',
  tonnage: '20',
  truckType: 'Тент',
  mode: 'AUCTION' as RequestMode,
  startRate: '',
  deadlineHours: '4',
}
type FormState = typeof EMPTY_FORM

const isoToRuDate = (iso: string): string => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}
const ruToIsoDate = (s: string): string => {
  const m = (s ?? '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}

function formFromRequest(r: RequestDTO): FormState {
  return {
    cargoTypeId: r.cargoTypeId ?? '',
    // точки — сырыми строками заявки: справочный город или свободный адрес как есть
    fromPoint: r.fromPoint,
    toPoint: r.toPoint,
    loadDate: ruToIsoDate(r.loadDate),
    loadWindow: r.loadWindow === '—' ? '08:00–12:00' : r.loadWindow,
    unloadDate: ruToIsoDate(r.unloadDate),
    unloadWindow: r.unloadWindow ?? '',
    customer: r.customer ?? '',
    consigneeName: r.consigneeName ?? '',
    consigneeInn: r.consigneeInn ?? '',
    consigneeContact: r.consigneeContact ?? '',
    consigneePhone: r.consigneePhone ?? '',
    consigneeEmail: r.consigneeEmail ?? '',
    comment: r.comment ?? '',
    tonnage: String(r.tonnage),
    truckType: r.truckType,
    mode: r.mode,
    startRate: r.startRate > 0 ? String(r.startRate) : '',
    deadlineHours: '4',
  }
}

/** Справочник грузов — один раз на сессию страницы */
let cargoCache: CargoTypeDTO[] | null = null

/** Новая заявка: автосохранённая форма, если окно в прошлый раз закрыли случайно */
function restoreAutosave(): FormState {
  try {
    const raw = localStorage.getItem(CREATE_AUTOSAVE_KEY)
    return raw ? { ...EMPTY_FORM, ...(JSON.parse(raw) as Partial<FormState>) } : EMPTY_FORM
  } catch {
    return EMPTY_FORM
  }
}

export type RequestFormResult = 'published' | 'draft' | 'updated'

export function RequestFormDialog({ open, onOpenChange, request, onDone }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** заявка для правки (черновик или на площадке); без неё — новая заявка */
  request?: RequestDTO | null
  onDone: (request: RequestDTO, result: RequestFormResult) => void
}) {
  const { toast } = useToast()
  const editing = Boolean(request)
  const isDraft = request?.status === 'DRAFT'
  const [form, setForm] = useState<FormState>(() => (request ? formFromRequest(request) : restoreAutosave()))
  const [files, setFiles] = useState<File[]>([])
  const [cargoTypes, setCargoTypes] = useState<CargoTypeDTO[] | null>(cargoCache)
  const [saving, setSaving] = useState<RequestFormResult | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open || cargoCache) return
    api.directory()
      .then((d) => { cargoCache = d.cargoTypes; setCargoTypes(d.cargoTypes) })
      .catch(() => toast({ title: 'Справочник грузов не загрузился', description: 'Закройте форму и откройте снова', variant: 'destructive' }))
  }, [open, toast])

  // автосохранение новой заявки: каждое изменение формы пишется в localStorage
  // (после успешного сохранения ключ удаляется, а форма закрывается вместе с компонентом)
  useEffect(() => {
    if (!open || editing || saving) return
    try { localStorage.setItem(CREATE_AUTOSAVE_KEY, JSON.stringify(form)) } catch { /* приватный режим */ }
  }, [open, editing, form, saving])

  const rateNum = Number(form.startRate.replace(/\s/g, '').replace(',', '.'))
  const rateOk = form.startRate.trim() !== '' && Number.isFinite(rateNum) && rateNum > 0
  const baseOk = form.cargoTypeId !== '' && form.fromPoint !== '' && form.toPoint !== ''
  // ИНН адресата: если указан — 10 цифр (организация) или 12 (ИП) + контрольная сумма ФНС;
  // длина без суммы не проходит — опечатка ловится ещё до отправки формы
  const innClean = form.consigneeInn.replace(/\s/g, '')
  const innLenOk = innClean === '' || /^\d{10}(\d{2})?$/.test(innClean)
  const innOk = innClean === '' || isValidInn(innClean)
  // телефон на выгрузке: фиксированная маска, обязательный параметр карточки компании
  const phoneNeeded = form.consigneeName.trim() !== ''
  const phoneOk = !phoneNeeded || isPhoneComplete(form.consigneePhone)
  const emailOk = form.consigneeEmail.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.consigneeEmail.trim())
  // выгрузка не раньше погрузки
  const unloadOk = !form.unloadDate || !form.loadDate || form.unloadDate >= form.loadDate
  const canDraft = baseOk && innOk && unloadOk && phoneOk && emailOk && (form.startRate.trim() === '' || rateOk)
  // на площадку — только с датой погрузки (сервер тоже не опубликует без неё)
  const canPublish = baseOk && innOk && unloadOk && phoneOk && emailOk && rateOk && !!form.loadDate
  // правка заявки на площадке требует ставку, черновик можно сохранить и без неё
  const canSave = editing && (isDraft ? canDraft : canPublish)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))

  const pickCargo = (id: string) => {
    const ct = cargoTypes?.find((c) => c.id === id)
    // тип ТС подставляется из справочника грузов — его можно сменить вручную
    setForm((f) => ({ ...f, cargoTypeId: id, truckType: ct?.truckType && TRUCK_TYPES.includes(ct.truckType) ? ct.truckType : f.truckType }))
  }

  const onPickFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return
    const picked = Array.from(list)
    const tooBig = picked.filter((f) => f.size > MAX_FILE_SIZE)
    if (tooBig.length > 0) {
      toast({ title: 'Файлы пропущены', description: `Больше 8 МБ: ${tooBig.map((f) => f.name).join(', ')}`, variant: 'destructive' })
    }
    setFiles((prev) => [...prev, ...picked.filter((f) => f.size <= MAX_FILE_SIZE)].slice(0, MAX_FILES))
  }

  const payload = () => ({
    cargoTypeId: form.cargoTypeId,
    fromPoint: form.fromPoint,
    toPoint: form.toPoint,
    tonnage: Number(form.tonnage) || 20,
    truckType: form.truckType,
    mode: form.mode,
    loadDate: form.loadDate ? isoToRuDate(form.loadDate) : '—',
    loadWindow: form.loadWindow.trim() || '08:00–12:00',
    unloadDate: form.unloadDate ? isoToRuDate(form.unloadDate) : '—',
    unloadWindow: form.unloadWindow.trim(),
    customer: form.customer.trim(),
    consigneeName: form.consigneeName.trim(),
    consigneeInn: innClean,
    consigneeContact: form.consigneeContact.trim(),
    consigneePhone: form.consigneePhone.trim(),
    consigneeEmail: form.consigneeEmail.trim(),
    comment: form.comment.trim(),
  })

  const submit = async (result: RequestFormResult) => {
    setSaving(result)
    try {
      let saved: RequestDTO
      if (request) {
        const { mode, ...rest } = payload()
        saved = (await api.action(request.id, 'edit', {
          ...rest,
          ...(isDraft ? { mode } : {}),
          startRate: rateOk ? rateNum : undefined,
        })).request
      } else {
        saved = (await api.createRequest({
          ...payload(),
          startRate: rateOk ? rateNum : undefined,
          ...(result === 'draft' ? { draft: true } : { deadlineHours: Number(form.deadlineHours) || 4 }),
        })).request
        // вложения загружаются после создания заявки; сбой файла не отменяет заявку
        for (const f of files) {
          try {
            const dataUri = await fileToCompressedDataUri(f)
            await api.uploadDocument(saved.id, { type: 'ATTACHMENT', fileName: f.name, dataUri })
          } catch {
            toast({ title: 'Файл не приложен', description: `${f.name}: заявка сохранена, но файл не загрузился`, variant: 'destructive' })
          }
        }
        try { localStorage.removeItem(CREATE_AUTOSAVE_KEY) } catch { /* ignore */ }
      }
      onOpenChange(false)
      onDone(saved, result)
    } catch (e) {
      toast({ title: 'Заявка не сохранена', description: e instanceof Error ? e.message : 'Попробуйте ещё раз', variant: 'destructive' })
    } finally {
      setSaving(null)
    }
  }

  // тип ТС: только борт/тент; прежний тип старой заявки временно первым, чтобы Select не показывал пустоту
  const truckTypeOptions: { value: string; label: string }[] = [
    ...(!TRUCK_TYPES.includes(form.truckType) ? [{ value: form.truckType, label: `${form.truckType} (прежний тип)` }] : []),
    ...TRUCK_TYPES.map((t) => ({ value: t, label: t })),
  ]

  const sectionTitle = (n: number, text: string) => (
    <h4 className="flex items-center gap-2 text-xs font-medium text-slate-500">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600" aria-hidden>{n}</span>
      {text}
    </h4>
  )
  const req = <span className="text-red-500" aria-hidden>*</span>

  const formHint = !request
    ? '«Опубликовать» — заявка сразу выходит на площадку с номером Z-XXXX. «Сохранить в черновики» — заявка остаётся в «Черновиках заявок», перевозчики её не видят.'
    : isDraft
      ? 'Черновик не виден перевозчикам. Опубликовать его можно в «Черновиках заявок».'
      : 'Заявка открыта для ставок — изменения сразу видны перевозчикам.'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex items-center gap-2">
            {!request ? 'Новая заявка' : isDraft ? `Черновик ${request.number}` : `Редактирование заявки ${request.number}`}
            <InfoTip label="Как сохраняется заявка">{formHint}</InfoTip>
          </DialogTitle>
          <DialogDescription className="sr-only">{formHint}</DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-2xl space-y-5">
          <section aria-label="Груз и маршрут" className="space-y-3">
            {sectionTitle(1, 'Груз и маршрут')}
            <div className="space-y-1.5">
              <Label htmlFor="rf-cargo">Груз — из справочника грузов {req}</Label>
              <SearchSelect
                value={form.cargoTypeId}
                options={(cargoTypes ?? []).map((c) => ({ value: c.id, label: c.name, sub: c.category }))}
                onChange={pickCargo}
                placeholder={cargoTypes ? 'Выберите груз' : 'Загружаем справочник…'}
                ariaLabel="Груз"
                disabled={!cargoTypes}
              />
              {cargoTypes && cargoTypes.length === 0 && (
                <p className="text-xs text-amber-700">Справочник грузов пуст — добавьте груз в «Справочниках»</p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rf-from" className="flex items-center gap-1.5">
                  Точка А — погрузка {req}
                  <InfoTip label="Точки маршрута">
                    АЭМЗ — быстрый выбор. Чтобы найти другую точку, начните вводить город или адрес —
                    появятся подсказки. Любой адрес можно вписать вручную — он сохранится в заявке как есть;
                    расстояние КМ считается по точкам справочника.
                  </InfoTip>
                </Label>
                <PointSelect id="rf-from" value={form.fromPoint} onChange={(v) => set('fromPoint', v)} ariaLabel="Точка А — погрузка" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-to">Точка Б — выгрузка {req}</Label>
                <PointSelect id="rf-to" value={form.toPoint} onChange={(v) => set('toPoint', v)} ariaLabel="Точка Б — выгрузка" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-date">Дата погрузки</Label>
                <Input id="rf-date" type="date" value={form.loadDate} onChange={(e) => set('loadDate', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-window">Окно погрузки</Label>
                <Input id="rf-window" placeholder="08:00–12:00" value={form.loadWindow} onChange={(e) => set('loadWindow', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-udate" className="flex items-center gap-1.5">
                  Дата выгрузки
                  <InfoTip label="Когда груз должен быть в точке Б">Необязательно: без даты карточка покажет «по согласованию». Не может быть раньше даты погрузки.</InfoTip>
                </Label>
                <Input id="rf-udate" type="date" value={form.unloadDate} onChange={(e) => set('unloadDate', e.target.value)} />
                {!unloadOk && <p className="text-xs text-red-600">Дата выгрузки раньше даты погрузки</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-uwindow">Окно выгрузки</Label>
                <Input id="rf-uwindow" placeholder="09:00–18:00" value={form.unloadWindow} onChange={(e) => set('unloadWindow', e.target.value)} />
              </div>
            </div>
          </section>

          <section aria-label="Заказчик и грузополучатель" className="space-y-3">
            {sectionTitle(2, 'Заказчик и грузополучатель')}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rf-customer" className="flex items-center gap-1.5">
                  Заказчик
                  <InfoTip label="Поиск по DaData">Начните вводить название компании — подскажем организации с ИНН, КПП и адресом; клик подставит реквизиты. Можно оставить свой вариант.</InfoTip>
                </Label>
                <PartySelect
                  id="rf-customer"
                  value={form.customer}
                  onChange={(v) => set('customer', v)}
                  onPick={(p) => {
                    // выбранная компания сразу подставляется и адресату, если он пуст
                    if (form.consigneeName.trim() === '') {
                      setForm((f) => ({ ...f, consigneeName: p.shortName, consigneeInn: p.inn }))
                    }
                  }}
                  placeholder="Абинский ЭМЗ или ИНН"
                  ariaLabel="Заказчик — поиск по DaData"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-cons" className="flex items-center gap-1.5">
                  Адресат — кто примет груз
                  <InfoTip label="Кто и что это">Организация или ФИО человека на выгрузке — попадёт в карточку заявки, перевозчик увидит, кому сдаёт груз. Название или ИНН можно начать вводить — подставим реквизиты организации из справочника DaData.</InfoTip>
                </Label>
                <PartySelect
                  id="rf-cons"
                  value={form.consigneeName}
                  onChange={(v) => set('consigneeName', v)}
                  onPick={(p) => {
                    // карточка организации выбрана из подсказок: ИНН подставляется рядом,
                    // наименование уже в поле — остаётся вручную дозаполнить контакт
                    setForm((f) => ({ ...f, consigneeName: p.shortName, consigneeInn: p.inn }))
                    // карточка компании сохраняется в «Память контактов»
                    void api.partySelect({ party: p }).catch(() => { /* карточка в кэше не обязательна */ })
                  }}
                  placeholder="ООО «СтройМеталл», Иванов И. И. — или ИНН"
                  ariaLabel="Грузополучатель: организация или ФИО"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-inn">ИНН адресата</Label>
                <Input id="rf-inn" inputMode="numeric" placeholder="2311000007" value={form.consigneeInn} onChange={(e) => set('consigneeInn', e.target.value)} />
                {!innLenOk && <p className="text-xs text-red-600">ИНН — 10 цифр для организации или 12 для ИП</p>}
                {innLenOk && !innOk && <p className="text-xs text-red-600">Контрольная сумма ИНН не сходится — проверьте цифры</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-contact">Контактное лицо на выгрузке</Label>
                <Input id="rf-contact" placeholder="Кто встретит машину, должность" value={form.consigneeContact} onChange={(e) => set('consigneeContact', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-phone" className="flex items-center gap-1.5">
                  Телефон на выгрузке
                  <span className="text-red-500" aria-hidden>*</span>
                  <InfoTip label="Обязательный телефон">Маска заполняется по мере набора: +7 (код) 000-00-00 — полный номер 11 цифр. Карточка компании сохраняется в «Память контактов».</InfoTip>
                </Label>
                <PhoneInput
                  id="rf-phone"
                  value={form.consigneePhone}
                  onChange={(v) => set('consigneePhone', v)}
                  ariaLabel="Телефон на выгрузке"
                  invalid={phoneNeeded && !phoneOk}
                />
                {phoneNeeded && !phoneOk && (
                  <p className="text-xs text-red-600">Введите номер полностью — маска сама подставит цифры</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-email">E-mail на выгрузке</Label>
                <Input id="rf-email" inputMode="email" placeholder="sklad@company.ru" value={form.consigneeEmail} onChange={(e) => set('consigneeEmail', e.target.value)} />
                {!emailOk && <p className="text-xs text-red-600">Проверьте адрес — кажется, есть опечатка</p>}
              </div>
            </div>
          </section>

          <section aria-label="Параметры торгов" className="space-y-3">
            {sectionTitle(3, 'Параметры торгов')}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rf-tonnage">Тоннаж, т</Label>
                <Input id="rf-tonnage" type="number" min={1} max={200} value={form.tonnage} onChange={(e) => set('tonnage', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-truck">Тип ТС</Label>
                <Select value={form.truckType} onValueChange={(v) => set('truckType', v)}>
                  <SelectTrigger id="rf-truck" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {truckTypeOptions.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-mode">Вид тендера</Label>
                <Select value={form.mode} onValueChange={(v) => set('mode', v as RequestMode)} disabled={editing && !isDraft}>
                  <SelectTrigger id="rf-mode" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AUCTION">Торги (аукцион на понижение)</SelectItem>
                    <SelectItem value="CLOSED">Закрытые ставки</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-rate">Стартовая ставка, ₽/т {req}</Label>
                <Input id="rf-rate" type="number" min={1} step={100} placeholder="Например, 8400" value={form.startRate} onChange={(e) => set('startRate', e.target.value)} />
              </div>
              {!editing && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="rf-deadline" className="flex items-center gap-1.5">
                    Приём ставок после публикации
                    <InfoTip label="Срок приёма ставок">Если за это время ставок не будет, заявка сама уйдёт в «Черновики заявок».</InfoTip>
                  </Label>
                  <Select value={form.deadlineHours} onValueChange={(v) => set('deadlineHours', v)}>
                    <SelectTrigger id="rf-deadline" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DEADLINE_OPTIONS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </section>

          <section aria-label="Дополнительно" className="space-y-3">
            {sectionTitle(4, 'Дополнительно')}
            <div className="space-y-1.5">
              <Label htmlFor="rf-comment">Комментарий для исполнителя</Label>
              <Textarea
                id="rf-comment"
                rows={3}
                placeholder="Особые условия погрузки, контакты на месте, требования к машине…"
                value={form.comment}
                onChange={(e) => set('comment', e.target.value)}
              />
            </div>
            {!editing && (
              <div className="space-y-1.5">
                <Label htmlFor="rf-files" className="flex items-center gap-1.5">
                  Прикреплённые файлы
                  <InfoTip label="Какие файлы можно прикрепить">Фото или сканы (JPG, PNG, WebP) до 8 МБ, до {MAX_FILES} файлов — например, схема погрузки.</InfoTip>
                </Label>
                <input
                  ref={fileInputRef}
                  id="rf-files"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => { onPickFiles(e.target.files); e.target.value = '' }}
                />
                <Button type="button" variant="outline" className="gap-1.5" onClick={() => fileInputRef.current?.click()} disabled={files.length >= MAX_FILES}>
                  <Paperclip className="h-4 w-4 text-slate-500" aria-hidden />
                  Прикрепить файлы
                </Button>
                {files.length > 0 && (
                  <ul className="space-y-1.5" aria-label="Выбранные файлы">
                    {files.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                        <span className="min-w-0 flex-1 break-all text-xs font-medium text-slate-700">{f.name}</span>
                        <span className="shrink-0 text-[10px] text-slate-400">{Math.max(1, Math.round(f.size / 1024))} КБ</span>
                        <button
                          type="button"
                          onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                          aria-label={`Убрать файл ${f.name}`}
                          className="shrink-0 rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
        </div>

        <DialogFooter className="flex-none gap-2 border-t border-slate-200 bg-slate-50 p-4 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          {editing ? (
            <Button onClick={() => void submit('updated')} disabled={!canSave || saving !== null}>
              {saving ? 'Сохраняем…' : 'Сохранить'}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                onClick={() => void submit('draft')}
                disabled={!canDraft || saving !== null}
                title={canDraft ? 'Заявка останется в «Черновиках заявок»' : 'Выберите груз и точки А и Б'}
              >
                {saving === 'draft' ? 'Сохраняем…' : 'Сохранить в черновики'}
              </Button>
              <Button
                onClick={() => void submit('published')}
                disabled={!canPublish || saving !== null}
                title={canPublish ? 'Опубликовать заявку на площадке' : 'Выберите груз, точки А и Б, дату погрузки и укажите стартовую ставку'}
              >
                {saving === 'published' ? 'Публикуем…' : 'Опубликовать'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
