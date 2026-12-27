'use client'

/**
 * «Редактирование заказа» — правка «по факту»: поля, даты, маршрут, а главное
 * ПЕРЕНАЗНАЧЕНИЕ РЕЙСА и смена водителя/тягача/прицепа у заказа, который уже
 * в работе (случаи переназначения рейсов и смены экипажей).
 *
 * Три действия (API /kontur/api/orders/edit, право «own:orderEdit»):
 *  — поля заказа: заказчик, груз, пункты, даты, ставка, КП (плечи рейса
 *    синхронизируются на сервере, если ещё не начаты);
 *  — смена состава рейса: другой водитель/тягач/прицеп на ТЕМ ЖЕ рейсе —
 *    подтверждение водителя сбрасывается заново (SLA);
 *  — перенос заказа на другой активный рейс: плечо уезжает к другому составу,
 *    опустевший рейс закрывается.
 *
 * Раскладка — та же «по экрану»: слева блок водителя с фото паспорта (клик —
 * приблизить), справа секции полей и состава.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, ClipboardList, MapPin, PenLine, Route, Truck, UserX, Warehouse } from 'lucide-react'
import { Button } from '@/components/kontur/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Input } from '@/components/kontur/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/kontur/ui/select'
import { PartySelect } from '@/components/platform/party-select'
import { useToast } from '@/hooks/use-toast'
import { authFetch } from '@/lib/kontur/session-token'
import { ACK_LABELS, TRIP_STATUS_LABELS } from '@/lib/kontur/constants'
import { tripLinksByOrder } from '@/lib/kontur/order-display'
import type { Order, StateResponse } from '@/lib/kontur/client-types'
import { DotWord, Pill } from './bits'
import { SpreadBody, SpreadMain, SpreadSection, DriverPanel } from './card-spread'

const isoDay = (iso?: string | null): string => (iso ? new Date(iso).toISOString().slice(0, 10) : '')

export function EditOrderDialog({ open, order, state, onOpenChange, onDone }: {
  open: boolean
  order: Order | null
  state: StateResponse
  onOpenChange: (v: boolean) => void
  onDone: () => void
}) {
  const { toast } = useToast()
  // ——— поля заказа (загружаем при открытии диалога) ———
  const [f, setF] = useState({ customer: '', product: '', loadPoint: '', unloadPoint: '', kp: '', tariff: '', loadDate: '', unloadDate: '' })
  const [saveBusy, setSaveBusy] = useState(false)
  // ——— смена состава ———
  const [newDriver, setNewDriver] = useState('')
  const [newVehicle, setNewVehicle] = useState('')
  const [newTrailer, setNewTrailer] = useState('')
  const [compBusy, setCompBusy] = useState(false)
  // ——— перенос на другой рейс ———
  const [targetTrip, setTargetTrip] = useState('')
  const [moveBusy, setMoveBusy] = useState(false)

  useEffect(() => {
    if (!order) return
    setF({
      customer: order.customer ?? '',
      product: order.product ?? '',
      loadPoint: order.loadPoint ?? '',
      unloadPoint: order.unloadPoint ?? '',
      kp: order.kp ?? '',
      tariff: order.tariff != null ? String(order.tariff) : '',
      loadDate: isoDay(order.loadDatePlan),
      unloadDate: isoDay(order.unloadDatePlan),
    })
    setNewDriver('')
    setNewVehicle('')
    setNewTrailer('')
    setTargetTrip('')
  }, [order])

  const link = useMemo(() => (order ? tripLinksByOrder(state.trips).get(order.id) ?? null : null), [order, state.trips])
  const currentTrip = link?.trip ?? null
  const tripId = currentTrip?.id ?? ''

  async function post(body: Record<string, unknown>, okTitle: string, okDesc?: string) {
    const res = await authFetch('/api/orders/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      toast({ title: 'Не удалось сохранить', description: data?.error?.message, variant: 'destructive' })
      return false
    }
    toast({ title: okTitle, description: okDesc })
    onDone()
    return true
  }

  async function saveFields() {
    if (!order) return
    setSaveBusy(true)
    try {
      const tariffNum = f.tariff.trim() === '' ? null : Number(f.tariff.replace(',', '.'))
      await post(
        {
          action: 'save', orderId: order.id,
          customer: f.customer, product: f.product, loadPoint: f.loadPoint, unloadPoint: f.unloadPoint,
          kp: f.kp, tariff: tariffNum != null && !Number.isNaN(tariffNum) ? tariffNum : null,
          loadDatePlan: f.loadDate || null, unloadDatePlan: f.unloadDate || null,
        },
        'Поля заказа сохранены',
        'Неначатые плечи рейса синхронизированы с новым маршрутом и датами',
      )
    } finally {
      setSaveBusy(false)
    }
  }

  async function saveComposition() {
    if (!order || !newDriver || !newVehicle) {
      toast({ title: 'Выберите тягача и водителя', variant: 'destructive' })
      return
    }
    setCompBusy(true)
    try {
      await post(
        { action: 'reassign-composition', orderId: order.id, driverId: newDriver, vehicleId: newVehicle, trailerId: newTrailer || null },
        'Состав рейса переназначен',
        'Новый экипаж подтверждает назначение заново (SLA 30 мин); смена видна в истории рейса',
      )
    } finally {
      setCompBusy(false)
    }
  }

  async function moveOrder() {
    if (!order || !targetTrip) {
      toast({ title: 'Выберите рейс, на который переносится заказ', variant: 'destructive' })
      return
    }
    setMoveBusy(true)
    try {
      await post(
        { action: 'reassign-trip', orderId: order.id, targetTripId: targetTrip },
        'Заказ перенесён на другой рейс',
        'Плечо уехало к новому составу; опустевший рейс закрыт',
      )
    } finally {
      setMoveBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullscreen data-order-edit={order?.number ?? ''}>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-lg font-bold">
            <PenLine className="h-4 w-4 text-slate-400" aria-hidden />
            Редактирование заказа {order?.number}
            {order && <Pill className="bg-slate-100 text-slate-600">{order.customer}</Pill>}
          </DialogTitle>
        </DialogHeader>

        {order && (
        <div className="flex-1 overflow-y-auto p-5">
        <SpreadBody
          aside={
            <DriverPanel
              driverId={newDriver || currentTrip?.driver?.id || null}
              fullName={(() => {
                const d = newDriver ? state.drivers.find((x) => x.id === newDriver) : currentTrip?.driver
                return d?.fullName ?? 'Состав не назначен'
              })()}
              emptyTitle="Состав не назначен"
              emptyNote="Выберите новый состав в секции «Состав рейса» — фото водителя появится здесь"
            >
              {(() => {
                const v = newVehicle ? state.vehicles.find((x) => x.id === newVehicle) : currentTrip?.vehicle
                const t = newTrailer ? state.trailers.find((x) => x.id === newTrailer) : currentTrip?.trailer
                return v ? (
                  <div className="font-mono text-xs text-slate-600">
                    {v.brand} ({v.plate}){t ? ` · прицеп ${t.plate}` : ''}
                  </div>
                ) : null
              })()}
              {currentTrip && !newDriver && (
                <div className="text-[11px] text-slate-400">
                  {TRIP_STATUS_LABELS[currentTrip.status]} · {ACK_LABELS[currentTrip.ackStatus]}
                </div>
              )}
            </DriverPanel>
          }
        >
        <SpreadMain>
          {/* ——— поля заказа ——— */}
          <SpreadSection title="Заказ — поля" icon={ClipboardList} span={2}>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-xs text-slate-500">Заказчик</span>
                <PartySelect
                  id="eod-customer"
                  value={f.customer}
                  onChange={(customer) => setF({ ...f, customer })}
                  onPick={() => { /* наименование уже в поле — заказу реквизиты не нужны */ }}
                  placeholder="Абинский ЭМЗ — или ИНН"
                  ariaLabel="Заказчик заказа"
                  inputClassName="h-9"
                />
              </div>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Груз</span>
                <Input value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} className="h-9" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Ставка, ₽/т</span>
                <Input value={f.tariff} onChange={(e) => setF({ ...f, tariff: e.target.value })} inputMode="decimal" className="h-9" placeholder="не указана" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">КП / спецификация</span>
                <Input value={f.kp} onChange={(e) => setF({ ...f, kp: e.target.value })} className="h-9" placeholder="—" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Дата погрузки</span>
                <Input type="date" value={f.loadDate} onChange={(e) => setF({ ...f, loadDate: e.target.value })} className="h-9" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Дата выгрузки</span>
                <Input type="date" value={f.unloadDate} onChange={(e) => setF({ ...f, unloadDate: e.target.value })} className="h-9" />
              </label>
            </div>
          </SpreadSection>

          {/* ——— маршрут ——— */}
          <SpreadSection title="Маршрут" icon={Warehouse}>
            <label className="space-y-1">
              <span className="text-xs text-slate-500">Погрузка («откуда отправляем»)</span>
              <Input value={f.loadPoint} onChange={(e) => setF({ ...f, loadPoint: e.target.value })} className="h-9" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-slate-500">Выгрузка</span>
              <Input value={f.unloadPoint} onChange={(e) => setF({ ...f, unloadPoint: e.target.value })} className="h-9" />
            </label>
            <div className="text-[11px] leading-relaxed text-slate-400">
              Неначатые плечи рейса подтянут новые пункты и даты после сохранения
            </div>
          </SpreadSection>

          {/* ——— состав рейса и переназначение ——— */}
          <SpreadSection title="Состав рейса и переназначение" icon={ArrowRightLeft} span={3}>
            {currentTrip ? (
              <div className="space-y-3">
                {/* текущий состав */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
                  <Route className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                  <span className="font-semibold text-slate-900">{currentTrip.driver?.fullName ?? '—'}</span>
                  <span className="font-mono text-xs text-slate-600">{currentTrip.vehicle?.brand} ({currentTrip.vehicle?.plate}){currentTrip.trailer ? ` · прицеп ${currentTrip.trailer.plate}` : ''}</span>
                  <DotWord dot={currentTrip.ackStatus === 'pending' ? 'bg-amber-500' : 'bg-emerald-500'} tone={currentTrip.ackStatus === 'pending' ? 'warning' : undefined}>
                    {ACK_LABELS[currentTrip.ackStatus]}
                  </DotWord>
                  <span className="ml-auto text-[11px] text-slate-400">плечей в рейсе: {currentTrip.legs.length}</span>
                </div>

                {/* смена водителя / тягача / прицепа на том же рейсе */}
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                    <UserX className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                    Смена водителя, тягача или прицепа — рейс остаётся тем же
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <Select value={newDriver} onValueChange={setNewDriver}>
                      <SelectTrigger className="h-9"><SelectValue placeholder="Водитель (новый)" /></SelectTrigger>
                      <SelectContent>
                        {state.drivers.filter((d) => d.status === 'active').map((d) => {
                          const busyD = state.trips.some((t) => t.status === 'active' && t.id !== tripId && t.driverId === d.id)
                          return (
                            <SelectItem key={d.id} value={d.id} disabled={busyD}>
                              {d.fullName}{busyD ? ' — в рейсе' : ''}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                    <Select value={newVehicle} onValueChange={setNewVehicle}>
                      <SelectTrigger className="h-9"><SelectValue placeholder="Тягач (новый)" /></SelectTrigger>
                      <SelectContent>
                        {state.vehicles.filter((v) => v.ownershipType !== 'HIRED').map((v) => {
                          const busyV = state.trips.some((t) => t.status === 'active' && t.id !== tripId && t.vehicleId === v.id) || v.isRepair
                          return (
                            <SelectItem key={v.id} value={v.id} disabled={busyV}>
                              {v.brand} ({v.plate}){v.isRepair ? ' — в ремонте' : busyV ? ' — в рейсе' : ''}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                    <Select value={newTrailer} onValueChange={setNewTrailer}>
                      <SelectTrigger className="h-9"><SelectValue placeholder="Прицеп (новый)" /></SelectTrigger>
                      <SelectContent>
                        {state.trailers.map((t) => {
                          const busyT = state.trips.some((tr) => tr.status === 'active' && tr.id !== tripId && tr.trailerId === t.id)
                          return (
                            <SelectItem key={t.id} value={t.id} disabled={busyT}>
                              {t.brand} ({t.plate}) · {t.type}{busyT ? ' — в рейсе' : ''}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Button size="sm" className="h-8" disabled={compBusy || !newDriver || !newVehicle} onClick={() => void saveComposition()}>
                      <Truck className="h-3.5 w-3.5" />Переназначить состав
                    </Button>
                    <span className="text-[11px] text-slate-400">подтверждение водителя начнётся заново (SLA 30 мин)</span>
                  </div>
                </div>

                {/* перенос заказа на другой рейс */}
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                    Перенести заказ на другой активный рейс — заказ уедет другим составом
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Select value={targetTrip} onValueChange={setTargetTrip}>
                      <SelectTrigger className="h-9 w-full sm:w-[340px]"><SelectValue placeholder="Рейс (водитель · тягач)" /></SelectTrigger>
                      <SelectContent>
                        {state.trips.filter((t) => t.status === 'active' && t.id !== tripId).map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.driver?.fullName ?? '—'} · {t.vehicle?.plate ?? '—'} · плечей: {t.legs.length}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" className="h-8" disabled={moveBusy || !targetTrip} onClick={() => void moveOrder()}>
                      <ArrowRightLeft className="h-3.5 w-3.5" />Перенести на рейс
                    </Button>
                  </div>
                  <div className="mt-2 text-[11px] text-slate-400">
                    Переносимы неначатые плечи; рейс, оставшийся без плеч, закрывается — его состав освобождается
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-4 text-sm text-slate-500">
                Состав не назначен — назначьте его из карточки заказа («Назначить состав» или умный подбор),
                а переназначение появится здесь, когда заказ окажется в рейсе
              </div>
            )}
          </SpreadSection>
        </SpreadMain>
        </SpreadBody>
        </div>
        )}

        <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4 gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Закрыть</Button>
          <Button disabled={saveBusy} onClick={() => void saveFields()}>
            <PenLine className="h-3.5 w-3.5" />Сохранить поля заказа
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
