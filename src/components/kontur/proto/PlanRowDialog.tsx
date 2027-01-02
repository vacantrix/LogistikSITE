'use client'

/**
 * Строка плана «как в Excel» — создание и правка.
 *
 * Создание: заказ собственного парка + сразу состав (водитель + тягач +
 * прицеп) → рейс с плечом; либо без состава — в очередь «к плану». Всё
 * попадает в единую модель (Order → Trip → Leg), поэтому строка сразу видна
 * в «Исполнении рейсов», реестре и у водителя в приложении.
 *
 * Правка: плановые поля плеча (даты, ставка, груз) и контакт менеджера —
 * POST /api/planning action=save (синхронизирует и заказ).
 *
 * Автозаполнение из реестров: клиент — тетрадь контактов + история заказов +
 * заявки ATI.SU; при выборе ранее работавшей фирмы её статичные данные
 * (контакт, телефон, почта) подставляются в поле «Менеджер».
 */
import { useEffect, useMemo, useState } from 'react'
import { Loader2, Pencil, Plus, UserRound } from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Input } from '@/components/kontur/ui/input'
import { Label } from '@/components/kontur/ui/label'
import { Pill } from '@/components/kontur/proto/bits'
import { PointSelect } from '@/components/platform/point-autocomplete'
import { authFetch } from '@/lib/kontur/session-token'
import { getSessionToken } from '@/lib/api'
import { useToast } from '@/hooks/use-toast'
import type { StateResponse, Leg } from '@/lib/kontur/client-types'
import { autoCompositionOfDriver } from '@/lib/kontur/last-composition'

export type PlanRowInput = {
  legId?: string
  customer: string
  product: string
  weightT: string
  loadPoint: string
  unloadPoint: string
  loadDate: string
  unloadDate: string
  rate: string
  comment: string
  managerName: string
  managerPhone: string
  managerEmail: string
  driverId: string
  vehicleId: string
  trailerId: string
}

/** кандидат реестра: фирма + контакт (тетрадь/история/заявки) */
type RegistryFirm = {
  company: string
  managerName: string | null
  managerPhone: string | null
  managerEmail: string | null
  source: 'contact' | 'order' | 'deal'
}

const emptyRow: PlanRowInput = {
  customer: '', product: '', weightT: '', loadPoint: '', unloadPoint: '',
  loadDate: '', unloadDate: '', rate: '', comment: '',
  managerName: '', managerPhone: '', managerEmail: '',
  driverId: '', vehicleId: '', trailerId: '',
}

export function PlanRowDialog({ open, mode, initial, state, onClose, onChanged }: {
  open: boolean
  mode: 'create' | 'edit'
  /** правка: плечо рейса (поля заказа подтянутся сами) */
  initial?: { leg: Leg; customer: string; comment: string } | null
  state: StateResponse
  onClose: () => void
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [form, setForm] = useState<PlanRowInput>(emptyRow)
  const [busy, setBusy] = useState(false)
  const [firms, setFirms] = useState<RegistryFirm[] | null>(null)
  const [firmPicked, setFirmPicked] = useState<string | null>(null)

  // ——— реестры для автозаполнения: тетрадь контактов + заказы + заявки ATI ———
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const token = getSessionToken()
    void fetch('/api/contacts', { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async (res) => {
        if (!res.ok) throw new Error('нет доступа')
        const json = (await res.json()) as { contacts?: { name: string; company: string; phone: string; email: string }[] }
        if (cancelled) return
        const fromBook: RegistryFirm[] = (json.contacts ?? []).map((c) => ({
          company: c.company || c.name,
          managerName: c.name || null,
          managerPhone: c.phone || null,
          managerEmail: c.email || null,
          source: 'contact',
        }))
        const fromOrders: RegistryFirm[] = state.orders
          .filter((o) => o.customer)
          .map((o) => ({ company: o.customer, managerName: null, managerPhone: null, managerEmail: null, source: 'order' as const }))
        const fromDeals: RegistryFirm[] = state.deals
          .filter((d) => d.carrierFirm)
          .map((d) => ({
            company: d.carrierFirm,
            managerName: d.contactName ?? null,
            managerPhone: d.contactPhone ?? null,
            managerEmail: null,
            source: 'deal' as const,
          }))
        // приоритет: тетрадь → заявки (с контактами) → история заказов
        const seen = new Set<string>()
        const all: RegistryFirm[] = []
        for (const f of [...fromBook, ...fromDeals, ...fromOrders]) {
          const key = f.company.toLowerCase().trim()
          if (!key || seen.has(key)) continue
          seen.add(key)
          all.push(f)
        }
        setFirms(all.slice(0, 200))
      })
      .catch(() => { if (!cancelled) setFirms([]) })
    return () => { cancelled = true }
  }, [open, state.orders, state.deals])

  // сброс/предзаполнение при открытии
  useEffect(() => {
    if (!open) return
    if (mode === 'edit' && initial) {
      const leg = initial.leg
      setForm({
        legId: leg.id,
        customer: initial.customer,
        product: leg.cargoDesc ?? '',
        weightT: leg.weightT != null ? String(leg.weightT) : '',
        loadPoint: leg.loadPoint,
        unloadPoint: leg.unloadPoint,
        loadDate: leg.loadDatePlan ? new Date(leg.loadDatePlan).toLocaleDateString('ru-RU') : '',
        unloadDate: leg.unloadDatePlan ? new Date(leg.unloadDatePlan).toLocaleDateString('ru-RU') : '',
        rate: leg.rate != null ? String(leg.rate) : '',
        comment: initial.comment,
        managerName: leg.managerName ?? '',
        managerPhone: leg.managerPhone ?? '',
        managerEmail: leg.managerEmail ?? '',
        driverId: '', vehicleId: '', trailerId: '',
      })
    } else {
      setForm({ ...emptyRow })
    }
    setFirmPicked(null)
  }, [open, mode, initial])

  const set = <K extends keyof PlanRowInput>(k: K, v: PlanRowInput[K]) => setForm((f) => ({ ...f, [k]: v }))

  // выбор клиента из реестра → подтянуть статичные данные фирмы (менеджера)
  function pickCustomer(company: string) {
    set('customer', company)
    const hit = (firms ?? []).find((f) => f.company.toLowerCase() === company.trim().toLowerCase())
    if (hit) {
      setFirmPicked(hit.company)
      if (hit.managerName) set('managerName', hit.managerName)
      if (hit.managerPhone) set('managerPhone', hit.managerPhone)
      if (hit.managerEmail) set('managerEmail', hit.managerEmail)
    } else {
      setFirmPicked(null)
    }
  }

  // ——— свободный парк для назначения ———
  const busyIds = useMemo(() => {
    const ids = { drivers: new Set<string>(), vehicles: new Set<string>(), trailers: new Set<string>() }
    for (const t of state.trips) {
      if (t.status !== 'active' && t.status !== 'draft') continue
      ids.drivers.add(t.driverId)
      ids.vehicles.add(t.vehicleId)
      if (t.trailerId) ids.trailers.add(t.trailerId)
    }
    return ids
  }, [state.trips])

  const freeDrivers = state.drivers.filter((d) => d.status === 'active' && !busyIds.drivers.has(d.id))
  const freeVehicles = state.vehicles.filter((v) => !v.isRepair && v.ownershipType === 'OWNED' && !busyIds.vehicles.has(v.id))
  const freeTrailers = state.trailers.filter((t) => !t.isRepair && !busyIds.trailers.has(t.id))

  // ——— закреплённый состав: выбрали водителя → подставить его тягач/прицеп
  //     из ПОСЛЕДНЕГО рейса (водитель уже катался — система помнит), иначе —
  //     закрепление; сменить можно (подстановка — значение по умолчанию).
  //     Подставляем только свободную технику — селекты показывают её ———
  function pickDriver(driverId: string) {
    set('driverId', driverId)
    const auto = autoCompositionOfDriver(state, driverId)
    if (auto) {
      set('vehicleId', freeVehicles.some((v) => v.id === auto.vehicleId) ? auto.vehicleId : '')
      set('trailerId', auto.trailerId && freeTrailers.some((t) => t.id === auto.trailerId) ? auto.trailerId : '')
    } else {
      set('vehicleId', '')
      set('trailerId', '')
    }
  }

  const valid = form.customer.trim() && form.product.trim() && form.loadPoint.trim() && form.unloadPoint.trim()

  async function submit() {
    setBusy(true)
    try {
      const body = mode === 'edit'
        ? {
            action: 'save',
            legId: form.legId,
            loadDatePlan: form.loadDate ? ruToIso(form.loadDate) : null,
            unloadDatePlan: form.unloadDate ? ruToIso(form.unloadDate) : null,
            rate: form.rate ? Number(form.rate.replace(/[^\d.,]/g, '').replace(',', '.')) : null,
            cargoDesc: form.product.trim(),
            managerName: form.managerName.trim() || null,
            managerPhone: form.managerPhone.trim() || null,
            managerEmail: form.managerEmail.trim() || null,
          }
        : {
            action: 'create',
            customer: form.customer.trim(),
            product: form.product.trim(),
            loadPoint: form.loadPoint.trim(),
            unloadPoint: form.unloadPoint.trim(),
            loadDatePlan: form.loadDate ? ruToIso(form.loadDate) : null,
            unloadDatePlan: form.unloadDate ? ruToIso(form.unloadDate) : null,
            rate: form.rate ? Number(form.rate.replace(/[^\d.,]/g, '').replace(',', '.')) : null,
            weightT: form.weightT ? Number(form.weightT.replace(',', '.')) : null,
            comment: form.comment.trim() || null,
            managerName: form.managerName.trim() || null,
            managerPhone: form.managerPhone.trim() || null,
            managerEmail: form.managerEmail.trim() || null,
            driverId: form.driverId || undefined,
            vehicleId: form.vehicleId || undefined,
            trailerId: form.trailerId || undefined,
          }
      const res = await authFetch('/api/planning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      toast({
        title: mode === 'edit' ? 'Строка плана обновлена' : form.driverId ? 'Рейс в плане — водителю ушло задание' : 'Строка в плане — ждёт состава',
        description: mode === 'edit' ? undefined : 'Видна в «Исполнении рейсов» и у водителя в приложении',
      })
      onChanged()
      onClose()
    } catch (e) {
      toast({ title: 'Не удалось сохранить строку плана', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            {mode === 'edit' ? (
              <><Pencil className="h-4 w-4 text-emerald-600" aria-hidden />Правка строки плана</>
            ) : (
              <><Plus className="h-4 w-4 text-emerald-600" aria-hidden />Новый рейс в плане</>
            )}
          </DialogTitle>
          <DialogDescription>
            {mode === 'edit'
              ? 'Плановые поля плеча: даты, ставка, груз и контакт менеджера-контрагента. Изменения синхронизируются с заказом.'
              : 'Строка плана собственного транспорта: заказ + сразу состав (или в очередь без назначения). Всё синхронизировано со статусами платформы.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-2xl">
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pln-customer">Клиент *</Label>
                  <Input
                    id="pln-customer"
                    list="pln-firms"
                    value={form.customer}
                    onChange={(e) => pickCustomer(e.target.value)}
                    placeholder="ООО «СтройБаза»"
                  />
                  <datalist id="pln-firms">
                    {(firms ?? []).slice(0, 60).map((f, i) => (
                      <option key={i} value={f.company}>{f.managerName ? `${f.managerName} · ` : ''}{f.source === 'contact' ? 'тетрадь' : f.source === 'deal' ? 'ATI.SU' : 'история'}</option>
                    ))}
                  </datalist>
                  {firmPicked && (
                    <div className="text-[10px] leading-snug text-emerald-700">
                      Фирма из реестров — контакт менеджера подтянут автоматически
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pln-product">Продукт *</Label>
                  <Input id="pln-product" value={form.product} onChange={(e) => set('product', e.target.value)} placeholder="Керамогранит" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Точка погрузки *</Label>
                  <PointSelect id="pln-from" value={form.loadPoint} onChange={(v) => set('loadPoint', v)} placeholder="Орёл" ariaLabel="Точка погрузки" />
                </div>
                <div className="space-y-1.5">
                  <Label>Точка выгрузки *</Label>
                  <PointSelect id="pln-to" value={form.unloadPoint} onChange={(v) => set('unloadPoint', v)} placeholder="Липецк" ariaLabel="Точка выгрузки" />
                </div>
              </div>
              <div className="grid grid-cols-4 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pln-load">Дата погрузки</Label>
                  <Input id="pln-load" value={form.loadDate} onChange={(e) => set('loadDate', e.target.value)} placeholder="ДД.ММ.ГГГГ" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pln-unload">Дата выгрузки</Label>
                  <Input id="pln-unload" value={form.unloadDate} onChange={(e) => set('unloadDate', e.target.value)} placeholder="ДД.ММ.ГГГГ" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pln-weight">Вес, т</Label>
                  <Input id="pln-weight" value={form.weightT} onChange={(e) => set('weightT', e.target.value)} inputMode="decimal" placeholder="20" disabled={mode === 'edit'} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pln-rate">Ставка, ₽</Label>
                  <Input id="pln-rate" value={form.rate} onChange={(e) => set('rate', e.target.value)} inputMode="decimal" placeholder="155 000" />
                </div>
              </div>

              {/* контакт менеджера-контрагента — правая колонка срез-листа */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <UserRound className="h-3.5 w-3.5" aria-hidden />Менеджер контрагента
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="pln-mgr-name">Имя</Label>
                    <Input id="pln-mgr-name" value={form.managerName} onChange={(e) => set('managerName', e.target.value)} placeholder="Ирина П." />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pln-mgr-phone">Телефон</Label>
                    <Input id="pln-mgr-phone" value={form.managerPhone} onChange={(e) => set('managerPhone', e.target.value)} placeholder="+7 900 000-00-00" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pln-mgr-email">Почта</Label>
                    <Input id="pln-mgr-email" value={form.managerEmail} onChange={(e) => set('managerEmail', e.target.value)} placeholder="mail@firma.ru" />
                  </div>
                </div>
              </div>

              {mode === 'create' && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Состав (необязательно — без состава заявка уйдёт в «Планирование»)
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label>Водитель</Label>
                      <select
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500"
                        value={form.driverId}
                        onChange={(e) => pickDriver(e.target.value)}
                      >
                        <option value="">— без назначения —</option>
                        {freeDrivers.map((d) => <option key={d.id} value={d.id}>{d.fullName}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Тягач</Label>
                      <select
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500"
                        value={form.vehicleId}
                        onChange={(e) => set('vehicleId', e.target.value)}
                      >
                        <option value="">—</option>
                        {freeVehicles.map((v) => <option key={v.id} value={v.id}>{v.brand} · {v.plate}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Прицеп</Label>
                      <select
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm outline-none focus:border-emerald-500"
                        value={form.trailerId}
                        onChange={(e) => set('trailerId', e.target.value)}
                      >
                        <option value="">—</option>
                        {freeTrailers.map((t) => <option key={t.id} value={t.id}>{t.type} · {t.plate}</option>)}
                      </select>
                    </div>
                  </div>
                  {form.driverId && !form.vehicleId && (
                    <div className="mt-2 text-[10px] leading-snug text-amber-700">
                      Для создания рейса выберите и тягач — иначе строка уйдёт в очередь без состава
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="pln-comment">Примечание</Label>
                <Input id="pln-comment" value={form.comment} onChange={(e) => set('comment', e.target.value)} placeholder="ПЛ, особенности погрузки…" />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              {mode === 'create' && (
                <Pill className="bg-slate-100 text-slate-500">
                  строка попадёт в общий поток статусов платформы
                </Pill>
              )}
              <Button variant="outline" onClick={onClose}>Отмена</Button>
              <Button onClick={() => void submit()} disabled={busy || !valid}>
                {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
                {mode === 'edit' ? 'Сохранить' : form.driverId && form.vehicleId ? 'Создать рейс' : 'В очередь к плану'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** «25.12.2026» → «2026-12-25» (сервис принимает и ДД.ММ.ГГГГ, но ISO надёжнее) */
function ruToIso(s: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s.trim())
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  const t = Date.parse(s.trim())
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}
