'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { Input } from '@/components/kontur/ui/input'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/kontur/ui/dialog'
import { Label } from '@/components/kontur/ui/label'
import { Textarea } from '@/components/kontur/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/kontur/ui/select'
import { useToast } from '@/hooks/use-toast'
import { STATUS_LABELS } from '@/lib/kontur/constants'
import type { StateResponse, TripDetail } from '@/lib/kontur/client-types'
import { StatusChip, TripStatusIcon, AckStatusIcon, Pill } from './bits'
import { CallButton } from './CallButton'
import { ConductTripButton } from './ConductTripButton'
import { CrewInfoMapBody, DriverPanel, InfoField, SquareMapBox, SpreadSection, UnitPanel, fmtRub, orDash } from './card-spread'
import { EditField, type TripEditDraft, orderSnap, legSnap, dealSnap, dirtyKeys, parseNum, correctionTargets, codeLabel } from './trip-edit-fields'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { CardLogsWindow, buildTripLogEntries } from './card-logs'
import { UnifiedSpine } from '@/components/platform/unified-spine'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'
import { BASE_CITY } from '@/lib/zone-map-data'
import { Camera, CameraOff, CheckCircle2, FileWarning, TriangleAlert, Undo2, ArrowLeftRight, ArrowLeft, PenLine, ExternalLink, Loader2, MapPinned, Trash2, Route, Map as MapIcon, Archive, Container, History, ListTree, MapPin, MessageSquareText, Tractor, Truck } from 'lucide-react'
import { apiFetch as fetch } from '@/lib/kontur/base-path'

export function TripView({
  tripId, state, onChanged, onBack, backLabel = 'К заказам',
}: {
  tripId: string
  state: StateResponse
  onChanged: () => void
  onBack?: () => void
  /** подпись кнопки возврата: «К заказам» в разделе «Заказы», «К реестру» — в реестре */
  backLabel?: string
}) {
  const { toast } = useToast()
  // словарь городов ATI.SU (вся страна) — мини-карта карточки рейса решает
  // города сделок биржи (Тахтамукай…): локального справочника им мало;
  // запрос один на вкладку, словарь делится с диалогом «В план»
  const atiCities = useAtiCities()
  const [detail, setDetail] = useState<TripDetail | null>(null)
  const [compositionOpen, setCompositionOpen] = useState(false)
  // ——— ИНЛАЙН-РЕДАКТОР «ИЗМЕНИТЬ ДАННЫЕ» (директива: правка БЕЗ отдельного
  // окна — карточка сама становится редактором, блоки меняются с подсветкой,
  // статус выбирается кликом по полосе) ———
  const [editMode, setEditMode] = useState(false)
  const [draft, setDraft] = useState<TripEditDraft | null>(null)
  /** выбранный на полосе код статуса (превью корректировки) */
  const [pendingCode, setPendingCode] = useState<number | null>(null)
  /** причина корректировки статуса (обязательна, B8.4) */
  const [reason, setReason] = useState('')
  const [compDriver, setCompDriver] = useState('')
  const [compVehicle, setCompVehicle] = useState('')
  const [compTrailer, setCompTrailer] = useState('')
  const [compReason, setCompReason] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/trip/${tripId}`)
    if (res.ok) setDetail(await res.json())
  }, [tripId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- асинхронная загрузка, setState после await
    load()
  }, [load])

  if (!detail) {
    return <div className="p-8 text-center text-slate-500">Загрузка карточки рейса…</div>
  }

  const { trip, legs, files, audit, driver, vehicle, trailer, trail, orders, atiDeals } = detail

  /** первое НЕЗАКРЫТОЕ плечо по порядку — его и проводит кнопка действий:
   *  пока приложения водителя нет, логист ведёт заказ по лестнице сам,
   *  прямо из карточки рейса (директива: заказ не должен «висеть») */
  const activeLeg = [...legs].sort((a, b) => a.seq - b.seq).find((l) => l.status !== 'completed' && l.status !== 'cancelled') ?? null

  /** заказы плечей + сделки ATI: полная информация о перевозке между фото
   *  состава и квадратной картой (директива «информация о рейсе ПОЛНАЯ») */
  const orderById = new Map((orders ?? []).map((o) => [o.id, o]))
  const dealById = new Map((atiDeals ?? []).map((d) => [d.id, d]))
  /** основной заказ рейса — первый плечо с заказом завода */
  const mainOrder = legs.map((l) => (l.orderId ? orderById.get(l.orderId) : undefined)).find(Boolean) ?? null

  /** восстановление рейса из архива реестра (кнопка в бейдже архива) */
  async function restoreFromArchive() {
    const res = await fetch('/api/registry-archive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'restore', kind: 'trip', id: trip.id }),
    })
    if (res.ok) {
      toast({ title: 'Рейс восстановлен', description: 'Рейс вернулся из архива в реестр исполнения' })
      load()
      onChanged()
    } else {
      const data = await res.json().catch(() => null)
      toast({ title: 'Не удалось восстановить рейс', description: data?.error?.message, variant: 'destructive' })
    }
  }

  // ——— ИНЛАЙН-РЕДАКТОР «ИЗМЕНИТЬ ДАННЫЕ» ———
  /** вход в правку: черновик полей из свежей карточки (блоки карточки
   *  становятся редакторами с подсветкой изменений) */
  function startEdit() {
    if (!detail) return
    setDraft({
      orders: Object.fromEntries((detail.orders ?? []).map((o) => [o.id, orderSnap(o)])),
      legs: Object.fromEntries(detail.legs.map((l) => [l.id, legSnap(l)])),
      deals: Object.fromEntries((detail.atiDeals ?? []).map((d) => [d.id, dealSnap(d)])),
    })
    setPendingCode(null)
    setReason('')
    setEditMode(true)
  }

  function cancelEdit() {
    setEditMode(false)
    setDraft(null)
    setPendingCode(null)
    setReason('')
  }

  /** запись поля в черновик (orders / legs / deals по ключу записи) */
  function upd(section: 'orders' | 'legs' | 'deals', id: string, field: string, v: string) {
    setDraft((d) => {
      if (!d) return d
      return { ...d, [section]: { ...d[section], [id]: { ...(d[section][id] ?? {}), [field]: v } } }
    })
  }

  /** СОХРАНЕНИЕ: поля (заказы/плечи/сделки) — единым вызовом API, статус —
   *  корректировками плечей (B5.7) по выбранному на полосе этапу */
  async function saveEdits() {
    if (!draft || !detail) return
    const { legs: legList, orders: orderList, atiDeals: dealList } = detail
    type Patch = Record<string, string | number | null> & { id: string }
    const NUM_ORDER = ['weightT', 'volumeM3', 'rate', 'tariff']
    const NUM_LEG = ['weightT', 'kmPlan', 'rate']
    const NUM_DEAL = ['km', 'weightT', 'volumeM3', 'rate', 'perKm', 'ndsPct']
    const DATE_FIELDS = ['loadDatePlan', 'unloadDatePlan']

    const orderPatches: Patch[] = []
    for (const o of orderList ?? []) {
      const snap = orderSnap(o)
      const keys = dirtyKeys(draft.orders[o.id], snap)
      if (keys.length === 0) continue
      const p: Patch = { id: o.id }
      for (const k of keys) {
        const v = (draft.orders[o.id]?.[k] ?? '').trim()
        p[k] = NUM_ORDER.includes(k) ? parseNum(v) : DATE_FIELDS.includes(k) ? (v || null) : v
      }
      orderPatches.push(p)
    }
    const legPatches: Patch[] = []
    for (const l of legList) {
      const snap = legSnap(l)
      const keys = dirtyKeys(draft.legs[l.id], snap)
      if (keys.length === 0) continue
      const p: Patch = { id: l.id }
      for (const k of keys) {
        const v = (draft.legs[l.id]?.[k] ?? '').trim()
        p[k] = NUM_LEG.includes(k) ? parseNum(v) : DATE_FIELDS.includes(k) ? (v || null) : v
      }
      legPatches.push(p)
    }
    const dealPatches: Patch[] = []
    for (const d of dealList ?? []) {
      const snap = dealSnap(d)
      const keys = dirtyKeys(draft.deals[d.id], snap)
      if (keys.length === 0) continue
      const p: Patch = { id: d.id }
      for (const k of keys) {
        const v = (draft.deals[d.id]?.[k] ?? '').trim()
        p[k] = NUM_DEAL.includes(k) ? parseNum(v) : v
      }
      dealPatches.push(p)
    }
    // маршрут основного плеча зеркалится в заказ: карточки разделов не расходятся
    for (const lp of legPatches) {
      const leg = legList.find((l) => l.id === lp.id)
      if (!leg?.orderId || leg.type !== 'main') continue
      const op = orderPatches.find((p) => p.id === leg.orderId)
      const mirrorKeys = ['loadPoint', 'unloadPoint', 'loadDatePlan', 'unloadDatePlan'] as const
      if (op) {
        for (const k of mirrorKeys) if (k in lp) op[k] = lp[k]
      } else {
        const mirror: Patch = { id: leg.orderId }
        let any = false
        for (const k of mirrorKeys) if (k in lp) { mirror[k] = lp[k]; any = true }
        if (any) orderPatches.push(mirror)
      }
    }

    const dataChanged = orderPatches.length + legPatches.length + dealPatches.length > 0
    const statusChanged = pendingCode != null && pendingCode !== spineCode
    if (!dataChanged && !statusChanged) {
      toast({ title: 'Нет изменений', description: 'Отредактируйте поля или выберите этап на полосе статусов' })
      return
    }
    if (statusChanged && !reason.trim()) {
      toast({ title: 'Укажите причину', description: 'Корректировка статуса фиксируется с причиной (B8.4)', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      if (dataChanged) {
        const res = await fetch(`/api/trip/${tripId}/edit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orders: orderPatches, legs: legPatches, deals: dealPatches }),
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          toast({ title: 'Изменения не сохранены', description: data?.error?.message ?? `HTTP ${res.status}`, variant: 'destructive' })
          return
        }
      }
      if (statusChanged && pendingCode != null) {
        const targets = correctionTargets(pendingCode, legList)
        if (targets.length === 0) {
          toast({ title: 'Статус не изменён', description: 'Открытых плечей нет — рейс завершён' })
        } else {
          for (const t of targets) {
            const res = await fetch('/api/logist/correction', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'apply', legId: t.legId, status: t.status, comment: reason.trim() }),
            })
            const data = await res.json().catch(() => null)
            if (!res.ok) {
              toast({ title: 'Статус не скорректирован', description: data?.error?.message ?? `HTTP ${res.status}`, variant: 'destructive' })
              return
            }
          }
        }
      }
      toast({
        title: 'Изменения сохранены',
        description: [
          dataChanged ? 'поля карточки обновлены' : '',
          statusChanged ? `статус: ${codeLabel(spineCode)} → ${codeLabel(pendingCode)}` : '',
        ].filter(Boolean).join(' · '),
      })
      cancelEdit()
      load()
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  async function cancelCorrection(legId: string) {
    setBusy(true)
    const res = await fetch('/api/logist/correction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'cancel', legId }),
    })
    setBusy(false)
    const data = await res.json()
    if (!res.ok) {
      toast({ title: 'Отмена не выполнена', description: data.error?.message, variant: 'destructive' })
      return
    }
    toast({ title: 'Корректировка отменена', description: `${data.comment}. Статус восстановлен: ${STATUS_LABELS[data.restoreStatus] || data.restoreStatus}.` })
    load()
    onChanged()
  }

  async function applyComposition() {
    if (!compReason.trim() || (!compDriver && !compVehicle && !compTrailer)) {
      toast({ title: 'Укажите замену и причину', description: 'Замена ресурса и причина обязательны', variant: 'destructive' })
      return
    }
    setBusy(true)
    const res = await fetch('/api/logist/composition', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tripId: trip.id,
        driverId: compDriver || undefined,
        vehicleId: compVehicle || undefined,
        trailerId: compTrailer || undefined,
        reason: compReason,
      }),
    })
    setBusy(false)
    const data = await res.json()
    if (!res.ok) {
      toast({ title: 'Замена состава не выполнена', description: data.error?.message, variant: 'destructive' })
      return
    }
    toast({
      title: 'Состав изменён',
      description: 'Прежний водитель: события от него пойдут в разбор логистом, файлы принимаются всегда.',
    })
    setCompositionOpen(false)
    setCompReason('')
    load()
    onChanged()
  }

  async function fileAction(action: 'confirm' | 'lost', clientIds?: string[], clientId?: string) {
    const res = await fetch('/api/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, clientIds, clientId }),
    })
    if (res.ok) {
      toast({ title: action === 'confirm' ? 'Доставка файлов подтверждена' : 'Файл отмечен утраченным' })
      load()
      onChanged()
    }
  }

  const uploadedFiles = files.filter((f) => f.state === 'uploaded')
  void uploadedFiles

  // ——— маршрут рейса на карте: точки плечей погрузка → выгрузка ———
  // карта в карточке рейса — «где логически должна быть карта»: точки в порядке
  // плечей + дуги между ними; адрес без координат честно уходит в подпись снизу.
  // Вычисление без хука: блок живёт ПОСЛЕ раннего возврата «Загрузка карточки» —
  // useMemo там нарушил бы порядок хуков (Rules of Hooks), а пересчёт копеечный.
  // Города резолвятся локальным справочником + словарём ATI (вся страна):
  // обратные плечи заявок биржи ходят туда, где локальный справочник пуст
  function buildRouteMap(legs: TripDetail['legs'], cities = atiCities) {
    const byId = new Map<string, MiniPoint>()
    const missing = new Set<string>()
    // добавляет точку на карту; возвращает id точки (маршрут дуг ссылается на него)
    const addPoint = (raw: string | null | undefined, icon: string, color: string, subtitle: string): string | null => {
      const geo = resolvePointWithAti(raw, cities)
      if (!geo) {
        if (raw) missing.add(raw)
        return null
      }
      const id = `p-${geo.label}`
      const existing = byId.get(id)
      if (existing) {
        existing.rows = [...(existing.rows ?? []), subtitle]
        existing.subtitle = existing.rows.join(' · ')
        return id
      }
      byId.set(id, {
        id, lat: geo.lat, lng: geo.lng, label: geo.label,
        color, icon,
        title: geo.label,
        subtitle,
        rows: [subtitle],
      })
      return id
    }
    type FlowRow = { id: string; from: string | null; to: string | null; label: string }
    const flowRows: FlowRow[] = []
    for (const leg of legs) {
      const loadGeo = resolvePointWithAti(leg.loadPoint, cities)
      // погрузка на заводе — адрес без координат или пустой пункт: точка от базы АЭМЗ
      const fromBase = !leg.loadPoint || !loadGeo
      const fromId = fromBase
        ? addPoint(BASE_CITY.label, 'АЭ', '#059669', 'база АЭМЗ — погрузка на заводе')
        : addPoint(leg.loadPoint, 'П', '#2563eb', `плечо ${leg.seq} · погрузка`)
      const toId = addPoint(leg.unloadPoint, 'В', leg.type === 'main' ? '#0d9488' : '#059669', `плечо ${leg.seq} · выгрузка${leg.type === 'return' ? ' (обратное)' : ''}`)
      flowRows.push({ id: `f-${leg.id}`, from: fromId, to: toId, label: `Плечо ${leg.seq}: ${leg.loadPoint || 'база АЭМЗ'} → ${leg.unloadPoint}` })
      if (leg.loadPoint && !loadGeo) missing.add(leg.loadPoint)
    }
    const points = [...byId.values()]
    const flows = flowRows
      .filter((f) => f.from && f.to && f.from !== f.to)
      .map((f) => ({
        id: f.id, fromId: f.from!, toId: f.to!,
        color: '#2563eb', count: 1,
        title: f.label,
      }))
    return { points, flows, missing: [...missing] }
  }

  const routeMap = buildRouteMap(legs)

  // СТАТУСЫ: позвоночник единой системы (как в «АЭМЗ ПОТОК СТАТУСЫ»).
  // Терминальные статусы рейса важнее хронологии (демо-даты событий могут
  // расходиться с createdAt); иначе текущий код = последний незаменённый пункт
  const spineCode = trip.status === 'cancelled' ? 97
    : trip.status === 'completed' ? 95
      : [...(trail ?? [])].reverse().find((t) => t.code != null && !t.superseded)?.code ?? 31

  // ЛОГИ: все изменения по рейсу (статусы, события, записи аудита) — новые сверху
  const logEntries = buildTripLogEntries(trail, audit, legs)

  // ——— ЧЕРНОВИК «ИЗМЕНИТЬ ДАННЫЕ»: снапшоты оригиналов (сравнение →
  //     подсветка изменений в блоках) и счётчик изменённых полей ———
  const snapOrders = new Map((orders ?? []).map((o) => [o.id, orderSnap(o)]))
  const snapLegs = new Map(legs.map((l) => [l.id, legSnap(l)]))
  const snapDeals = new Map((atiDeals ?? []).map((d) => [d.id, dealSnap(d)]))
  const dirtyCount =
    [...snapOrders].reduce((a, [id, snap]) => a + dirtyKeys(draft?.orders?.[id], snap).length, 0) +
    [...snapLegs].reduce((a, [id, snap]) => a + dirtyKeys(draft?.legs?.[id], snap).length, 0) +
    [...snapDeals].reduce((a, [id, snap]) => a + dirtyKeys(draft?.deals?.[id], snap).length, 0)
  /** статус выбран на полосе и отличается от текущего — корректировка будет */
  const statusPending = pendingCode != null && pendingCode !== spineCode
  /** терминальные рейсы: статусы не корректируются, поля — можно */
  const tripTerminal = trip.status === 'completed' || trip.status === 'cancelled'

  /** поле черновика заказа: значение инпута, оригинал, сеттер — в один спред */
  const eo = (orderId: string, field: string) => {
    const orig = snapOrders.get(orderId)?.[field] ?? ''
    return { value: draft?.orders?.[orderId]?.[field] ?? orig, original: orig, onChange: (v: string) => upd('orders', orderId, field, v) }
  }
  const el = (legId: string, field: string) => {
    const orig = snapLegs.get(legId)?.[field] ?? ''
    return { value: draft?.legs?.[legId]?.[field] ?? orig, original: orig, onChange: (v: string) => upd('legs', legId, field, v) }
  }
  const edf = (dealId: string, field: string) => {
    const orig = snapDeals.get(dealId)?.[field] ?? ''
    return { value: draft?.deals?.[dealId]?.[field] ?? orig, original: orig, onChange: (v: string) => upd('deals', dealId, field, v) }
  }
  const numStr = (v: number | null | undefined): string => (v == null ? '' : String(v))
  /** подсветка секции в режиме правки: блок «в редакторе» */
  const sectCls = editMode && draft ? 'border-amber-200 bg-amber-50/30' : undefined

  /** «30.12.2026» — для строк техники (ТО) */
  const fmtDate = (iso?: string | null): string => {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }

  /** ——— ПОЛНАЯ ИНФОРМАЦИЯ О ПЕРЕВОЗКЕ (как в ТН и заявке): по каждому плечу —
   *  адреса и график, груз и вес, стоимость, стороны перевозки, комментарий
   *  водителю. Плечо без заказа/сделки (порожний возврат) — короткая сводка.
   *  В РЕЖИМЕ ПРАВКИ («Изменить данные») каждый блок становится редактором:
   *  поля — инпуты, изменившиеся подсвечиваются янтарным ——— */
  function renderLegInfo(leg: TripDetail['legs'][number]) {
    const order = leg.orderId ? orderById.get(leg.orderId) : undefined
    const deal = leg.dealId ? dealById.get(leg.dealId) : undefined
    const kindLabel = leg.type === 'main' ? 'Основное' : leg.type === 'return' ? 'Обратное' : 'Порожний возврат'

    if (order) {
      if (editMode && draft) {
        return (
          <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel} · заказ №${order.number}`} icon={Route} className={sectCls}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                  <MapPin className="h-3 w-3" aria-hidden />Погрузка
                </div>
                <div className="space-y-1.5">
                  <EditField label="Адрес" {...el(leg.id, 'loadPoint')} />
                  <EditField label="Дата" type="date" {...el(leg.id, 'loadDatePlan')} />
                  <EditField label="Окно" {...eo(order.id, 'loadWindow')} placeholder="08:00–12:00" />
                </div>
              </div>
              <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                  <MapPin className="h-3 w-3" aria-hidden />Выгрузка
                </div>
                <div className="space-y-1.5">
                  <EditField label="Адрес" {...el(leg.id, 'unloadPoint')} />
                  <EditField label="Дата" type="date" {...el(leg.id, 'unloadDatePlan')} />
                  <EditField label="Окно" {...eo(order.id, 'unloadWindow')} placeholder="09:00–18:00" />
                </div>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
              <EditField label="Заказчик" {...eo(order.id, 'customer')} />
              <EditField
                label="Груз"
                value={draft.legs[leg.id]?.cargoDesc ?? (leg.cargoDesc ?? order.product ?? '')}
                original={leg.cargoDesc ?? order.product ?? ''}
                onChange={(v) => upd('legs', leg.id, 'cargoDesc', v)}
              />
              <EditField
                label="Вес груза, т"
                type="number"
                value={draft.legs[leg.id]?.weightT ?? numStr(leg.weightT ?? order.weightT)}
                original={numStr(leg.weightT ?? order.weightT)}
                onChange={(v) => upd('legs', leg.id, 'weightT', v)}
              />
              <EditField label="Объём, м³" type="number" {...eo(order.id, 'volumeM3')} />
              <EditField label="Упаковка / грузовые места" {...eo(order.id, 'packages')} />
              <EditField label="Тип ТС (кузов)" {...eo(order.id, 'truckType')} placeholder="Тент / Борт" />
              <EditField label="Ставка, ₽/т" type="number" {...eo(order.id, 'rate')} />
              <EditField label="Стоимость перевозки, ₽" type="number" {...eo(order.id, 'tariff')} />
              <EditField label="КП" {...eo(order.id, 'kp')} placeholder="КП-424" />
              <EditField label="Грузоотправитель" {...eo(order.id, 'consignorName')} />
              <EditField label="Грузополучатель" {...eo(order.id, 'consigneeName')} />
              <EditField label="Контакт на выгрузке" {...eo(order.id, 'consigneeContact')} />
              <EditField label="Телефон на выгрузке" {...eo(order.id, 'consigneePhone')} />
            </dl>
          </SpreadSection>
        )
      }
      return (
        <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel} · заказ №${order.number}`} icon={Route}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                <MapPin className="h-3 w-3" aria-hidden />Погрузка
              </div>
              <div className="text-sm font-medium leading-snug text-slate-900">{leg.loadPoint || '—'}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {[leg.loadDatePlan ? `план ${fmtDate(leg.loadDatePlan)}` : '', order.loadWindow ? `окно ${order.loadWindow}` : ''].filter(Boolean).join(' · ') || 'срок не указан'}
              </div>
            </div>
            <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                <MapPin className="h-3 w-3" aria-hidden />Выгрузка
              </div>
              <div className="text-sm font-medium leading-snug text-slate-900">{leg.unloadPoint || '—'}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {[leg.unloadDatePlan ? `план ${fmtDate(leg.unloadDatePlan)}` : '', order.unloadWindow ? `окно ${order.unloadWindow}` : ''].filter(Boolean).join(' · ') || 'срок не указан'}
              </div>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
            <InfoField label="Заказчик">{orDash(order.customer)}</InfoField>
            <InfoField label="Груз">{orDash(leg.cargoDesc ?? order.product)}</InfoField>
            <InfoField label="Вес груза">
              {(leg.weightT ?? order.weightT) != null
                ? <span className="tabular-nums">{(leg.weightT ?? order.weightT)!.toLocaleString('ru-RU')} т</span>
                : orDash(null)}
            </InfoField>
            <InfoField label="Объём">
              {order.volumeM3 != null ? <span className="tabular-nums">{order.volumeM3.toLocaleString('ru-RU')} м³</span> : orDash(null)}
            </InfoField>
            <InfoField label="Упаковка / грузовые места">{orDash(order.packages)}</InfoField>
            <InfoField label="Тип ТС (кузов)">{orDash(order.truckType)}</InfoField>
            <InfoField label="Ставка, ₽/т">
              {order.rate != null ? <span className="tabular-nums">{order.rate.toLocaleString('ru-RU')} ₽/т</span> : orDash(null)}
            </InfoField>
            <InfoField label="Стоимость перевозки">
              <span className="font-semibold tabular-nums">{fmtRub(order.tariff ?? leg.rate)}</span>
            </InfoField>
            <InfoField label="КП">{orDash(order.kp)}</InfoField>
            <InfoField label="Грузоотправитель">{orDash(order.consignorName)}</InfoField>
            <InfoField label="Грузополучатель">{orDash(order.consigneeName)}</InfoField>
            <InfoField label="Контакт на выгрузке">
              {[order.consigneeContact, order.consigneePhone].filter(Boolean).join(' · ') || '—'}
            </InfoField>
          </dl>
        </SpreadSection>
      )
    }

    if (deal) {
      // плечо обратки ATI.SU: грузовладелец, груз, ставка и условия договорённости
      if (editMode && draft) {
        return (
          <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel} · ATI.SU${deal.cargoNumber ? ` · ${deal.cargoNumber}` : ''}`} icon={Undo2} className={sectCls}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
              <EditField label="Грузовладелец (контрагент)" {...edf(deal.id, 'carrierFirm')} />
              <EditField label="Регион погрузки" {...edf(deal.id, 'fromRegion')} />
              <EditField label="Регион выгрузки" {...edf(deal.id, 'toRegion')} />
              <EditField label="Погрузка (от)" {...edf(deal.id, 'from')} />
              <EditField label="Выгрузка (до)" {...edf(deal.id, 'to')} />
              <EditField label="Км" type="number" {...edf(deal.id, 'km')} />
              <EditField
                label="Груз"
                value={draft.legs[leg.id]?.cargoDesc ?? (leg.cargoDesc ?? deal.cargo ?? '')}
                original={leg.cargoDesc ?? deal.cargo ?? ''}
                onChange={(v) => upd('legs', leg.id, 'cargoDesc', v)}
              />
              <EditField label="Вес груза, т" type="number" {...edf(deal.id, 'weightT')} />
              <EditField label="Объём, м³" type="number" {...edf(deal.id, 'volumeM3')} />
              <EditField label="Ставка, ₽" type="number" {...edf(deal.id, 'rate')} />
              <EditField label="₽/км" type="number" {...edf(deal.id, 'perKm')} />
              <EditField label="Оплата" {...edf(deal.id, 'payment')} placeholder="безнал с НДС" />
              <EditField label="НДС, %" type="number" {...edf(deal.id, 'ndsPct')} />
              <EditField label="Контакт грузовладельца" {...edf(deal.id, 'contactName')} />
              <EditField label="Телефон грузовладельца" {...edf(deal.id, 'contactPhone')} />
              <EditField label="Окно погрузки, с" {...edf(deal.id, 'loadDateFrom')} placeholder="15.12" />
              <EditField label="Окно погрузки, до" {...edf(deal.id, 'loadDateTo')} placeholder="17.12" />
            </dl>
            <EditField label="Условия договорённости" multiline {...edf(deal.id, 'comment')} />
          </SpreadSection>
        )
      }
      return (
        <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel} · ATI.SU${deal.cargoNumber ? ` · ${deal.cargoNumber}` : ''}`} icon={Undo2}>
          <div className="text-sm font-medium leading-snug text-slate-900">
            {deal.from}{deal.fromRegion ? `, ${deal.fromRegion}` : ''} → {deal.to}{deal.toRegion ? `, ${deal.toRegion}` : ''}
            {deal.km != null ? ` · ${deal.km} км` : ''}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
            <InfoField label="Грузовладелец (контрагент)">{orDash(deal.carrierFirm)}</InfoField>
            <InfoField label="Груз">{orDash(leg.cargoDesc ?? deal.cargo)}</InfoField>
            <InfoField label="Вес груза">
              {(deal.weightT ?? leg.weightT) != null
                ? <span className="tabular-nums">{(deal.weightT ?? leg.weightT)!.toLocaleString('ru-RU')} т</span>
                : orDash(null)}
            </InfoField>
            <InfoField label="Объём">
              {deal.volumeM3 != null ? <span className="tabular-nums">{deal.volumeM3.toLocaleString('ru-RU')} м³</span> : orDash(null)}
            </InfoField>
            <InfoField label="Ставка">{fmtRub(deal.rate ?? leg.rate)}{deal.perKm != null ? <span className="ml-1 text-xs text-slate-500">({deal.perKm.toLocaleString('ru-RU')} ₽/км)</span> : null}</InfoField>
            <InfoField label="Оплата">
              {[deal.payment, deal.ndsPct != null ? `НДС ${deal.ndsPct}%` : ''].filter(Boolean).join(' · ') || '—'}
            </InfoField>
            <InfoField label="Контакт грузовладельца">
              {[deal.contactName, deal.contactPhone].filter(Boolean).join(' · ') || '—'}
            </InfoField>
            <InfoField label="Окно погрузки на бирже">
              {[deal.loadDateFrom, deal.loadDateTo].filter(Boolean).join('–') || '—'}
            </InfoField>
            <InfoField label="Стадия">{deal.stage === 'full' ? 'в силе (документы обменяны)' : 'предварительное согласование'}</InfoField>
          </dl>
          {deal.comment && (
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-sm leading-relaxed text-slate-600">
              Условия договорённости: {deal.comment}
            </div>
          )}
        </SpreadSection>
      )
    }

    // порожний возврат / плечо без заказа: короткая сводка
    if (editMode && draft) {
      return (
        <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel}`} icon={Undo2} className={sectCls}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
            <EditField label="Погрузка" {...el(leg.id, 'loadPoint')} />
            <EditField label="Выгрузка" {...el(leg.id, 'unloadPoint')} />
            <EditField label="Дата погрузки" type="date" {...el(leg.id, 'loadDatePlan')} />
            <EditField label="Дата выгрузки" type="date" {...el(leg.id, 'unloadDatePlan')} />
            <EditField label="Груз / примечание" {...el(leg.id, 'cargoDesc')} placeholder="без груза" />
            <EditField label="Плановые км" type="number" {...el(leg.id, 'kmPlan')} />
          </dl>
        </SpreadSection>
      )
    }
    return (
      <SpreadSection title={`Плечо ${leg.seq} · ${kindLabel}`} icon={Undo2}>
        <div className="text-sm font-medium leading-snug text-slate-900">{leg.loadPoint || '—'} → {leg.unloadPoint || '—'}</div>
        <div className="text-xs text-slate-500">
          {[leg.cargoDesc, leg.kmPlan ? `план ${leg.kmPlan} км` : ''].filter(Boolean).join(' · ') || 'без груза'}
        </div>
      </SpreadSection>
    )
  }
  return (
    <div className="space-y-4">
      {/* Возврат к реестру заказов (раздел «Заказы» или «Реестр», drill-down) */}
      {onBack && (
        <div>
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />{backLabel}
          </Button>
        </div>
      )}
      {/* Карточка рейса: строка заголовка и действий, ниже — ЭКИПАЖ СЛЕВА
          (водитель с фото, тягач и прицеп — фото из «Справочников», связка
          состава), В ЦЕНТРЕ ПОЛНАЯ информация о перевозке (как в ТН:
          адреса, стороны, груз, стоимость, комментарий водителю) и
          КВАДРАТНАЯ КАРТА маршрута СПРАВА (директива раскладки) */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-4 p-4">
          {/* заголовок: рейс, значки статусов, бейдж архива */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-slate-900">Рейс {trip.id.slice(0, 8)}</span>
            {mainOrder && (
              <span className="font-mono text-sm font-semibold text-slate-600">· заказ №&thinsp;{mainOrder.number}</span>
            )}
            {/* статусы — ЗНАЧКИ: слово появляется при наведении мыши */}
            <TripStatusIcon status={trip.status} />
            <AckStatusIcon status={trip.ackStatus} />
            {mainOrder?.truckType && (
              <Pill className="bg-slate-100 text-slate-600">{mainOrder.truckType}</Pill>
            )}
            {/* рейс в архиве реестра: бейдж + восстановление */}
            {trip.deletedAt && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                <Archive className="h-3.5 w-3.5" aria-hidden />
                в архиве реестра
                <button
                  type="button"
                  onClick={() => void restoreFromArchive()}
                  className="rounded-full bg-white px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 underline-offset-2 hover:bg-amber-100 hover:underline"
                  title="Вернуть рейс из архива в реестр исполнения"
                >
                  Восстановить
                </button>
              </span>
            )}
          </div>

          {/* ДЕЙСТВИЯ. Обычный режим — строкой: «Провести поездку» (первое
              незакрытое плечо), «Изменить данные» (инлайн-редактор карточки),
              отмена корректировки, замена состава. В режиме правки вместо
              действий — панель редактора с сохранением и причиной (директива:
              корректировка НЕ вызывает отдельное окно) */}
          {editMode && draft ? (
            <div className="space-y-2.5 rounded-lg border border-amber-300 bg-amber-50/70 p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                  <PenLine className="h-3.5 w-3.5" aria-hidden />
                  Редактирование рейса
                </span>
                <span className="text-xs text-slate-600">
                  {dirtyCount > 0 ? `изменено полей: ${dirtyCount}` : 'поля не тронуты'}
                  {' · '}
                  {statusPending ? `статус: ${codeLabel(spineCode)} → ${codeLabel(pendingCode ?? spineCode)}` : 'статус не меняется'}
                </span>
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={cancelEdit} disabled={busy}>
                    <Undo2 className="h-4 w-4 mr-1" />Отменить правку
                  </Button>
                  <Button size="sm" onClick={() => void saveEdits()} disabled={busy}>
                    {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" aria-hidden /> : <CheckCircle2 className="h-4 w-4 mr-1" aria-hidden />}
                    Сохранить изменения
                  </Button>
                </span>
              </div>
              {statusPending && (
                <div>
                  <label htmlFor="trip-edit-reason" className="text-xs font-medium text-slate-600">
                    Причина корректировки статуса — обязательна
                  </label>
                  <Input
                    id="trip-edit-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-1 h-9 bg-white"
                    placeholder="Например: водитель сообщил по телефону, что уже погрузился"
                  />
                </div>
              )}
              <div className="text-[11px] leading-relaxed text-amber-800/90">
                Блоки карточки стали редакторами: изменившиеся поля подсвечиваются.
                Статус выбирается кликом по этапу на полосе «Статусы» ниже — путь
                подсветится до выбранного этапа, дальнейшие погаснут.
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {activeLeg && (
                <ConductTripButton
                  legId={activeLeg.id}
                  status={activeLeg.status}
                  onChanged={() => { load(); onChanged() }}
                />
              )}
              <Button size="sm" variant="outline" onClick={startEdit}>
                <PenLine className="h-4 w-4 mr-1" />Изменить данные
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => legs[0] && cancelCorrection(legs[0].id)}>
                <Undo2 className="h-4 w-4 mr-1" />Отменить последнюю корректировку
              </Button>
              <Button size="sm" variant="outline" onClick={() => setCompositionOpen(true)}>
                <ArrowLeftRight className="h-4 w-4 mr-1" />Заменить состав
              </Button>
            </div>
          )}

          {/* экипаж с фото слева · полная информация в центре · карта справа */}
          <CrewInfoMapBody
            crew={
              <>
                <DriverPanel driverId={driver?.id ?? null} fullName={driver?.fullName ?? 'Водитель не назначен'}>
                  {driver?.phone && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                      <span className="tabular-nums">{driver.phone}</span>
                      <CallButton
                        phone={driver.phone}
                        name={driver.fullName}
                        driverId={driver.id}
                        orderId={legs.find((l) => l.orderId)?.orderId ?? undefined}
                        withLabel={false}
                        className="h-6 w-6 p-0"
                      />
                    </div>
                  )}
                </DriverPanel>
                <UnitPanel
                  title="Тягач"
                  icon={Tractor}
                  unitKind="truck"
                  unitId={vehicle?.id ?? null}
                  photoTitle={vehicle ? `${vehicle.brand} (${vehicle.plate})` : ''}
                  warning={vehicle?.isRepair ? 'в ремонте' : undefined}
                  lines={vehicle ? (
                    <>
                      <div className="font-semibold leading-snug text-slate-900">{vehicle.brand}</div>
                      <div className="font-mono text-xs text-slate-600">{vehicle.plate}</div>
                      {(vehicle.capacityT != null || vehicle.volumeM3 != null) && (
                        <div className="text-xs text-slate-500">
                          {[vehicle.capacityT != null ? `${vehicle.capacityT} т` : null, vehicle.volumeM3 != null ? `${vehicle.volumeM3} м³` : null].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {vehicle.techTill && <div className="text-xs text-slate-500">ТО до {fmtDate(vehicle.techTill)}</div>}
                    </>
                  ) : null}
                  emptyNote="Назначьте тягач в разделе «Планирование» — здесь появятся фото из базы"
                />
                <UnitPanel
                  title="Прицеп"
                  icon={Container}
                  unitKind="trailer"
                  unitId={trailer?.id ?? null}
                  photoTitle={trailer ? `${trailer.brand} (${trailer.plate})` : ''}
                  warning={trailer?.isRepair ? 'в ремонте' : undefined}
                  lines={trailer ? (
                    <>
                      <div className="font-semibold leading-snug text-slate-900">{trailer.brand}</div>
                      <div className="font-mono text-xs text-slate-600">{trailer.plate}</div>
                      {trailer.type && <div className="text-xs text-slate-500">{trailer.type}</div>}
                      {(trailer.volumeM3 != null || trailer.beltsCount != null) && (
                        <div className="text-xs text-slate-500">
                          {[trailer.volumeM3 != null ? `${trailer.volumeM3} м³` : null, trailer.beltsCount != null ? `ремней: ${trailer.beltsCount}` : null].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      {trailer.techTill && <div className="text-xs text-slate-500">ТО до {fmtDate(trailer.techTill)}</div>}
                    </>
                  ) : null}
                  emptyNote="Назначьте прицеп в разделе «Планирование» — здесь появятся фото из базы"
                />
              </>
            }
            info={
              <>
                {/* ——— РЕЙС: сводка (в правке — редактор: номер заказа, внешний
                    номер, тип ТС, заказчик; номер рейса, плечей, перевозчик и
                    дата создания — системные, не редактируются) ——— */}
                <SpreadSection title="Рейс" icon={Truck} className={sectCls}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Номер рейса">
                      <span className="font-mono font-semibold">{trip.id.slice(0, 8)}</span>
                    </InfoField>
                    {editMode && draft && mainOrder ? (
                      <>
                        <EditField label="Заказ завода" {...eo(mainOrder.id, 'number')} placeholder="ЗК-2116" />
                        <EditField label="Внешний номер (1С / АЭМЗ ПОТОК)" {...eo(mainOrder.id, 'externalId')} placeholder="ЗК-2116" />
                      </>
                    ) : (
                      <>
                        <InfoField label="Заказ завода">
                          {mainOrder ? <span className="font-mono">№&thinsp;{mainOrder.number}</span> : orDash(null)}
                        </InfoField>
                        <InfoField label="Внешний номер (1С / АЭМЗ ПОТОК)">
                          <span className="font-mono">{mainOrder?.externalId ?? '—'}</span>
                        </InfoField>
                      </>
                    )}
                    <InfoField label="Плечей в рейсе">{legs.length}</InfoField>
                    {editMode && draft && mainOrder ? (
                      <>
                        <EditField label="Тип ТС (кузов)" {...eo(mainOrder.id, 'truckType')} placeholder="Тент / Борт" />
                        <EditField label="Заказчик перевозки" {...eo(mainOrder.id, 'customer')} />
                      </>
                    ) : (
                      <>
                        <InfoField label="Тип ТС (кузов)">{orDash(mainOrder?.truckType)}</InfoField>
                        <InfoField label="Заказчик перевозки">{orDash(mainOrder?.customer)}</InfoField>
                      </>
                    )}
                    <InfoField label="Перевозчик">
                      <span title="Собственный парк АЭМЗ">АЭМЗ — собственный парк</span>
                    </InfoField>
                    <InfoField label="Создан">{orDash(fmtDate(trip.createdAt))}</InfoField>
                  </dl>
                </SpreadSection>

                {/* ——— ПО ПЛЕЧАМ: полная информация о каждом (заказ / ATI / возврат) ——— */}
                {legs.map((leg) => (
                  <div key={leg.id}>{renderLegInfo(leg)}</div>
                ))}

                {/* ——— КОММЕНТАРИЙ ВОДИТЕЛЮ (как в заявке, увидит в приложении;
                    в правке — редактор: можно и заполнить пустой) ——— */}
                {(mainOrder?.driverComment || (editMode && draft && mainOrder)) && (
                  <SpreadSection title="Комментарий — увидит водитель" icon={MessageSquareText} className={sectCls}>
                    {editMode && draft && mainOrder ? (
                      <EditField
                        label="Комментарий"
                        multiline
                        {...eo(mainOrder.id, 'driverComment')}
                        placeholder="Например: заехать на весовую после погрузки"
                        hint="передаётся в приложение водителя вместе с назначением рейса"
                      />
                    ) : (
                      <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-2.5 text-sm leading-relaxed text-slate-700">
                        {mainOrder?.driverComment}
                        <div className="mt-1 text-[11px] text-sky-700">
                          передаётся в приложение водителя вместе с назначением рейса
                        </div>
                      </div>
                    )}
                  </SpreadSection>
                )}
              </>
            }
            map={
              <div className="flex h-full flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <MapIcon className="h-3.5 w-3.5" aria-hidden />
                    Маршрут рейса на карте
                  </span>
                  <span className="text-xs text-slate-400">
                    {routeMap.points.length > 0
                      ? `${routeMap.points.length} ${routeMap.points.length === 1 ? 'точка' : routeMap.points.length < 5 ? 'точки' : 'точек'} · дуги — плечи по порядку`
                      : 'координаты плечей неизвестны'}
                  </span>
                </div>
                <SquareMapBox>
                  <PointsMiniMap points={routeMap.points} flows={routeMap.flows} height="fill" missing={routeMap.missing} />
                </SquareMapBox>
              </div>
            }
          />
        </CardContent>
      </Card>

      {/* СТАТУСЫ — позвоночник единой системы (как в «АЭМЗ ПОТОК СТАТУСЫ»):
          линия узлов с кодами 10–97, текущий этап подсвечен пульсом.
          В РЕЖИМЕ ПРАВКИ этапы исполнения выбираются кликом: путь горит
          до выбранного этапа, что дальше — гаснет (превью корректировки) */}
      <Card className={`border-slate-200 shadow-sm ${editMode && draft ? 'border-amber-200' : ''}`}>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <ListTree className="h-4 w-4 text-slate-400" aria-hidden />
            Статусы
            {editMode && draft && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                выберите этап кликом
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <UnifiedSpine
            code={spineCode}
            track="own"
            editMode={editMode && !!draft}
            pendingCode={pendingCode}
            onNodePick={editMode && !!draft && !tripTerminal ? (code) => setPendingCode(code) : undefined}
          />
          {editMode && draft && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed border-amber-300 bg-amber-50/50 px-2.5 py-1.5 text-xs text-amber-800">
              {tripTerminal ? (
                <span>Рейс завершён — корректировка статуса недоступна, поля карточки редактируются</span>
              ) : (
                <span>Клик по этапу исполнения — сделать его текущим: путь подсветится до него, дальнейшие погаснут</span>
              )}
              {statusPending && (
                <span className="ml-auto font-semibold">
                  {codeLabel(spineCode)} → {codeLabel(pendingCode ?? spineCode)}
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ЛОГИ: одно окно всех изменений по рейсу — новые записи сверху,
          самые первые данные внизу (статусы, события, правки логиста) */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-slate-400" aria-hidden />
            Логи
            <span className="font-normal text-xs text-slate-400">все изменения по рейсу · новые сверху</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CardLogsWindow entries={logEntries} emptyText="Логов пока нет — записи появятся с первым событием рейса" />
        </CardContent>
      </Card>

      {/* Плечи */}
      {legs.map((leg) => {
        const legFiles = files.filter((f) => f.ownerId === leg.id)
        return (
          <Card key={leg.id} className="border-slate-200 shadow-sm">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">
                  Плечо {leg.seq} · {leg.type === 'main' ? 'Основное' : leg.type === 'return' ? 'Обратное' : 'Порожний возврат'}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip status={leg.status} />
                  {/* «Провести поездку» прямо в карточке плеча: следующий этап
                      лестницы одним нажатием — заказ не стопорится без
                      приложения водителя */}
                  <ConductTripButton
                    legId={leg.id}
                    status={leg.status}
                    onChanged={() => { load(); onChanged() }}
                    className="h-7 text-[11px]"
                  />
                  {leg.statusSource === 'logist' && (
                    <Pill className="bg-slate-100 text-slate-600">статус установлен логистом</Pill>
                  )}
                  {leg.docsPending && (
                    <Pill className="bg-slate-100 text-slate-600"><Camera className="h-3 w-3 text-amber-600" />документы не доставлены</Pill>
                  )}
                  {leg.docsLost && (
                    <Pill className="bg-slate-100 text-slate-600"><CameraOff className="h-3 w-3 text-red-600" />документ утрачен</Pill>
                  )}
                </div>
              </div>
              <div className="text-sm text-slate-600">
                {leg.loadPoint} → {leg.unloadPoint}
                {leg.cargoDesc ? ` · ${leg.cargoDesc}` : ''}
                {leg.kmPlan ? ` · план ${leg.kmPlan} км` : ''}
              </div>
            </CardHeader>
          <CardContent className="space-y-4">
              <RouteEditor
                key={`${leg.id}-${leg.routeLink ?? ''}-${leg.routeWaypoints ?? ''}`}
                tripId={trip.id}
                leg={leg}
                onSaved={() => { load(); onChanged() }}
              />
              {/* Документы плеча — все события и изменения по рейсу теперь в
                  одном окне «Логи» карточки, таймлайн внутрь плеча не дублируем */}
              <div>
                <div className="mb-2 text-xs font-medium text-slate-500 uppercase">Документы</div>
                  {legFiles.length > 0 ? (
                    <div className="space-y-2">
                      {legFiles.map((f) => (
                        <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 transition-colors hover:bg-slate-50">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            {f.state === 'confirmed' ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : f.state === 'lost' ? <FileWarning className="h-4 w-4 text-red-600" /> : <Camera className="h-4 w-4 text-amber-600" />}
                            <span className="font-mono text-xs">{f.kind}:{f.clientId.slice(0, 14)}…</span>
                            <Pill className={f.state === 'confirmed' ? 'bg-slate-100 text-slate-600' : f.state === 'lost' ? 'bg-slate-100 text-slate-700' : 'bg-slate-100 text-slate-600'}>
                              {f.state === 'confirmed' ? 'доставлен' : f.state === 'lost' ? 'утрачен' : 'загружен, ждёт подтверждения'}
                            </Pill>
                            {f.lateArrival && <Pill className="bg-slate-100 text-slate-600">поздние данные</Pill>}
                          </div>
                          <div className="flex gap-2">
                            {f.state === 'uploaded' && (
                              <>
                                <Button size="sm" variant="outline" onClick={() => fileAction('confirm', [f.clientId])}>Подтвердить доставку</Button>
                                <Button size="sm" variant="destructive" onClick={() => fileAction('lost', undefined, f.clientId)}>Файл утерян</Button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-sm text-slate-400">Документов по плечу пока нет</div>
                  )}
              </div>
            </CardContent>
          </Card>
        )
      })}

      {/* Диалог замены состава */}
      <Dialog open={compositionOpen} onOpenChange={setCompositionOpen}>
        <DialogContent fullscreen>
          <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
            <DialogTitle>Замена состава</DialogTitle>
          </DialogHeader>
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-md space-y-4">
            <div className="space-y-2">
              <Label>Новый водитель</Label>
              <Select value={compDriver} onValueChange={setCompDriver}>
                <SelectTrigger><SelectValue placeholder="Оставить текущего" /></SelectTrigger>
                <SelectContent>
                  {state.drivers.filter((d) => d.status === 'active').map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.fullName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Новое ТС</Label>
              <Select value={compVehicle} onValueChange={setCompVehicle}>
                <SelectTrigger><SelectValue placeholder="Оставить текущее" /></SelectTrigger>
                <SelectContent>
                  {state.vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.brand} ({v.plate}){v.isRepair ? ' — в ремонте' : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Новый прицеп</Label>
              <Select value={compTrailer} onValueChange={setCompTrailer}>
                <SelectTrigger><SelectValue placeholder="Оставить текущий" /></SelectTrigger>
                <SelectContent>
                  {state.trailers.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.brand} ({t.plate})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Причина (обязательна)</Label>
              <Textarea value={compReason} onChange={(e) => setCompReason(e.target.value)} placeholder="Например: поломка ТС, замена водителя" />
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <TriangleAlert className="mr-1 inline h-3.5 w-3.5 text-amber-600" aria-hidden />
              Прежний водитель потеряет доступ к рейсу, но его офлайн-очередь не теряется:
              файлы принимаются, события уйдут в разбор логистом.
            </div>
          </div>
          </div>
          <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
            <Button variant="outline" onClick={() => setCompositionOpen(false)}>Отмена</Button>
            <Button onClick={applyComposition} disabled={busy}>Заменить состав</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/**
 * Маршрут рейса из Яндекс.Карт. Офис строит маршрут в Яндексе, копирует
 * ссылку «Поделиться» → «Ссылка» и вставляет сюда. Платформа сохраняет все
 * точки по порядку и дорожную линию; водитель получает готовый маршрут
 * автоматически — вручную точки в приложении не вводятся.
 */
function RouteEditor({
  tripId, leg, onSaved,
}: {
  tripId: string
  leg: TripDetail['legs'][number]
  onSaved: () => void
}) {
  const { toast } = useToast()
  const [link, setLink] = useState(leg.routeLink ?? '')
  const [busy, setBusy] = useState(false)

  let points = 0
  try {
    const arr = JSON.parse(leg.routeWaypoints ?? '[]') as unknown
    if (Array.isArray(arr)) points = arr.length
  } catch {
    points = 0
  }
  const km = leg.routeDistanceM ? Math.round(leg.routeDistanceM / 1000) : leg.kmPlan
  const duration = leg.routeDurationS ? Math.round(leg.routeDurationS / 60) : 0

  async function save() {
    if (!link.trim()) {
      toast({ title: 'Вставьте ссылку на маршрут', description: 'Яндекс.Карты → «Поделиться» → «Ссылка»', variant: 'destructive' })
      return
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/trip/${tripId}/route-link`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ legId: leg.id, link }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
      const bridge = data?.driverApp
      toast({
        title: 'Маршрут сохранён',
        description:
          `${data.route.points} точек · ${data.route.distanceM ? `${Math.round(data.route.distanceM / 1000)} км` : 'линия будет построена в приложении'}` +
          (data.route.source === 'yandex' ? ' · геометрия Яндекса' : data.route.source === 'osrm' ? ' · линия по точкам' : '') +
          (bridge?.sent ? ' · отправлен водителю' : ''),
      })
      onSaved()
    } catch (e) {
      toast({
        title: 'Маршрут не сохранён',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      })
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    setBusy(true)
    try {
      const res = await fetch(`/api/trip/${tripId}/route-link?legId=${encodeURIComponent(leg.id)}`, { method: 'DELETE' })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`)
      setLink('')
      toast({ title: 'Маршрут удалён', description: 'Водитель останется на прежней геометрии до нового назначения' })
      onSaved()
    } catch (e) {
      toast({ title: 'Не удалось удалить маршрут', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <MapPinned className="h-4 w-4 text-blue-600" aria-hidden />
          Маршрут Яндекс.Карт
        </div>
        {points > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
            <Route className="h-3 w-3" aria-hidden />
            {points} точек{km ? ` · ${km} км` : ''}{duration ? ` · ${duration} мин` : ''}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Постройте маршрут в Яндекс.Картах → «Поделиться» → «Ссылка» и вставьте сюда.
        Приложение водителя проложит маршрут через все точки в том же порядке автоматически.
      </p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="https://yandex.ru/maps/?rtext=…"
          className="h-9 flex-1 bg-white font-mono text-xs"
          aria-label="Ссылка на маршрут Яндекс.Карт"
        />
        <Button size="sm" className="h-9 shrink-0" onClick={save} disabled={busy}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <CheckCircle2 className="mr-1 h-4 w-4" aria-hidden />}
          Сохранить маршрут
        </Button>
      </div>
      {leg.routeLink && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2 text-xs">
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            Маршрут привязан к плечу
          </span>
          <a
            href={leg.routeLink}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-blue-700 underline-offset-2 hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            Открыть в Яндекс.Картах
          </a>
          {leg.routeGeometry ? (
            <span className="text-slate-500">
              {leg.routeSource === 'yandex'
                ? 'точная геометрия Яндекса'
                : 'линия по точкам (OSRM)'}
            </span>
          ) : (
            <span className="text-amber-700">линия не построена — приложение построит её по точкам</span>
          )}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-7 px-2 text-xs text-red-700"
            onClick={clear}
            disabled={busy}
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" aria-hidden />
            Удалить
          </Button>
        </div>
      )}
    </div>
  )
}
