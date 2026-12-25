'use client'

/**
 * «АЭМЗ поток» — входящие заявки до распределения по линиям работы платформы.
 *
 * В будущем заявки сюда присылает 1С (кнопка «Передать заявку на АЭМЗ поток»);
 * интеграция отложена, поэтому пока заявки заводятся вручную и демо-приёмом
 * («Демо из 1С»). Логист распределяет заявку:
 *  — «В привлечённый транспорт» → черновик заявки в «Черновиках заявок»
 *    (дальше публикация на площадку и торги);
 *  — «В собственный транспорт» → заказ в «Заказах» собственного парка:
 *    сразу составом (движок планирования подбирает, кто вернётся к окну
 *    погрузки) или без назначения (состав подберут в «Заказах»).
 *
 * Блок подсказок удалён из интерфейса потока: подбор состава остаётся только
 * в диалоге распределения «В собственный транспорт».
 *
 * Раздел — рабочее место на одном экране: слева карточки заявок («падают» в
 * колонку, клик раскрывает детали и показывает точки заявки на карте), в центре
 * карта во весь экран, справа фильтры точек, ползунок яркости прошлых заказов
 * и сворачиваемая легенда — компонент intake-flow-map.tsx. ПОД рабочим местом —
 * панель истории заказов ATI.SU (по API и добавленных вручную): после
 * выполнения заказы остаются в потоке как история (intake-ati-history.tsx).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, CalendarDays, Copy, Factory, FilePen, Inbox, Loader2, Pencil, Plus, Radar, Truck,
} from 'lucide-react'
import {
  AttentionChip, ErrorBlock, LoadingBlock, Pill, SectionHeader, useLiveTab, type TabKey, type TabProps,
} from '@/components/platform/common'
import { SpreadBody, SpreadMain, SpreadSection, DriverPanel } from '@/components/kontur/proto/card-spread'
import { DriverPhoto } from '@/components/platform/driver-photo'
import { useCan } from '@/components/platform/perms'
import { IntakeCreateWizard } from '@/components/platform/intake-create-wizard'
import { takeIntakeWizardPrefill } from '@/lib/intake-wizard'
import { PointSelect } from '@/components/platform/point-autocomplete'
import IntakeFlowWorkspace from '@/components/platform/intake-flow-map'
import { IntakeAtiHistory } from '@/components/platform/intake-ati-history'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { api, getSessionToken } from '@/lib/api'
import { authFetch } from '@/lib/kontur/session-token'
import { dealCandidates, fmtWhen } from '@/lib/kontur/planner'
import type { AtiDealDto, StateResponse } from '@/lib/kontur/client-types'
import type { PermKey } from '@/lib/perm-catalog'
import type { CargoTypeDTO, IntakeDTO } from '@/lib/types'

const TRUCK_TYPES = ['Тент', 'Борт'] as const

/** Подписи кнопки подводки «куда ушла заявка» (мастер и распределение потока) */
const ROUTED_HINT_LABELS: Partial<Record<TabKey, string>> = {
  drafts: 'Открыть «Черновики заявок»',
  'own-requests': 'Открыть «Распределение и поиск»',
  'own-schedule': 'К планированию парка',
}

/** Заявка потока как «сделка» — кандидатoв считает общий движок планирования */
function pseudoDealOf(r: IntakeDTO): AtiDealDto {
  return {
    id: `intake-${r.id}`, loadId: r.number, atiId: null,
    from: r.fromPoint, fromRegion: null, to: r.toPoint, toRegion: null,
    km: null, bodies: null, cargo: r.cargo, weightT: r.tonnage > 0 ? r.tonnage : null, volumeM3: null,
    loadDateFrom: r.loadDate || null, loadDateTo: null, rate: r.rate, perKm: null, payment: null, ndsPct: null,
    carrierFirm: r.customer, carrierRating: null, contactName: null, contactPhone: null,
    stage: 'full', status: 'active', source: 'manual', comment: r.comment || null, cancelReason: null,
    agreedAt: r.createdAt, docsAt: null, createdByName: null, createdAt: r.createdAt, updatedAt: r.updatedAt,
  }
}

export default function IntakeTab({ onNavigate, liveTick, navFilters }: TabProps) {
  const { toast } = useToast()
  const can = useCan()

  // ——— реестр заявок потока ———
  const [rows, setRows] = useState<IntakeDTO[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // закреплённая точка профиля — якорь потока: карта, «до точки N км» в карточках,
  // предзаполнение точки погрузки при создании заявки (по умолчанию завод АЭМЗ)
  const [basePoint, setBasePoint] = useState<string | null>(null)

  // ——— состояние собственного парка для подсказок планирования ———
  const [state, setState] = useState<StateResponse | null>(null)
  const [stateDenied, setStateDenied] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  const hasOwnAccess = (['section:ownRequests', 'section:ownPlanning', 'section:ownOccupancy', 'section:ownRegistry', 'section:ownAtisu', 'section:ownMonitor'] as PermKey[])
    .some((k) => can(k))

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setError(null)
    try {
      const d = await api.listIntake()
      setRows(d.intake)
      setBasePoint(d.basePoint ?? null)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка')
    }
  }, [])

  const loadPark = useCallback(async () => {
    if (!hasOwnAccess) return
    try {
      const res = await authFetch('/api/state')
      if (res.status === 403) {
        setStateDenied(true)
        return
      }
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`)
      setState(json as StateResponse)
      setStateDenied(false)
    } catch {
      // подсказки необязательны — реестр работает и без них
      setState(null)
    }
  }, [hasOwnAccess])

  // микрозадача: первичная загрузка (как в page.tsx — без каскада синхронных рендеров)
  useEffect(() => { void Promise.resolve().then(() => { void load(); void loadPark() }) }, [load, loadPark])
  // живое окно: события WS (пришла заявка из 1С / распределение) и «пульс» платформы
  useLiveTab(() => { void load({ silent: true }); void loadPark() }, liveTick)

  // ——— подсказка распределения больше не часть интерфейса АЭМЗ потока:
  // движок планирования остаётся для назначения состава в диалоге ———

  const pending = rows?.filter((r) => r.status === 'pending') ?? []

  // подсветка «все заявки, ждущие распределения»: чип подсвечивает каждую строку
  const [flashPending, setFlashPending] = useState(false)
  useEffect(() => {
    if (!flashPending) return
    const t = window.setTimeout(() => setFlashPending(false), 3300)
    return () => window.clearTimeout(t)
  }, [flashPending])
  const flashAllPending = () => {
    setFlashPending(false)
    window.setTimeout(() => {
      setFlashPending(true)
      document.getElementById('intake-pending-first')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 30)
  }

  // ——— создание заявки: мастер-стрелка — контур выбирается сразу (наемный /
  // ATI.SU / собственный), экран контура создаёт заявку в целевом разделе.
  // При дублировании (черновики, площадка, реестр, архив) предзаполнение
  // кладёт раздел-источник — мастер открывается сразу на экране контура ———
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardPrefill, setWizardPrefill] = useState<ReturnType<typeof takeIntakeWizardPrefill>>(null)

  // дублирование: снимок одноразовый — повторный заход во вкладку мастер не открывает
  useEffect(() => {
    if (navFilters?.tab !== 'intake') return
    const prefill = takeIntakeWizardPrefill()
    if (!prefill) return
    setWizardPrefill(prefill)
    setWizardOpen(true)
  }, [navFilters])

  // ——— дублирование заявки потока: окно создания новой заявки с предзаполненными
  // данными (история заказов ATI.SU / карточки потока); заявка НЕ создаётся молча:
  // человек видит все поля, правит что нужно и подтверждает ———
  const [duplicateTarget, setDuplicateTarget] = useState<IntakeDTO | null>(null)
  // ——— правка заявки на распределении (только pending, право intake:edit) ———
  const [editTarget, setEditTarget] = useState<IntakeDTO | null>(null)
  const canEditIntake = can('intake:edit')

  // ——— диалоги распределения ———
  const [attractedTarget, setAttractedTarget] = useState<IntakeDTO | null>(null)
  const [ownTarget, setOwnTarget] = useState<IntakeDTO | null>(null)
  // подводка после распределения: куда ушла заявка и что делать дальше
  const [routedHint, setRoutedHint] = useState<{ text: string; go: TabKey; filters?: Record<string, string> } | null>(null)

  // ——— выбранная заявка: карточка слева раскрыта, точка мигает на карте ———
  // (заявки из 1С грузятся на заводе — мигает только выгрузка)
  const [mapTarget, setMapTarget] = useState<IntakeDTO | null>(null)

  const createDemo = useCallback(async () => {
    setBusy('demo')
    try {
      const d = await api.createIntake({ demo: true })
      toast({ title: 'Заявка принята «из 1С» (демо)', description: `№${d.intake.number}: ${d.intake.fromPoint} → ${d.intake.toPoint} · ${d.intake.cargo}. Ждёт распределения.` })
      await load({ silent: true })
    } catch (e) {
      toast({ title: 'Не получилось принять демо-заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }, [load, toast])

  // ——— создание/дублирование/правка: одна форма, три сценария ———

  const submitCreate = useCallback(async (fields: IntakeFormFields) => {
    setBusy('create')
    try {
      const d = await api.createIntake({
        number: fields.number || undefined,
        customer: fields.customer, cargo: fields.cargo,
        tonnage: fields.tonnage, truckType: fields.truckType,
        fromPoint: fields.fromPoint, toPoint: fields.toPoint,
        loadDate: fields.loadDate, loadWindow: fields.loadWindow,
        rate: fields.rate,
        comment: fields.comment,
        managerName: fields.managerName || undefined,
        managerPhone: fields.managerPhone || undefined,
        managerEmail: fields.managerEmail || undefined,
        searchSource: fields.searchSource,
      })
      toast({
        title: duplicateTarget ? 'Дубликат заявки заведён в поток' : 'Заявка заведена в поток',
        description: `№${d.intake.number}: ${d.intake.fromPoint} → ${d.intake.toPoint} · ${d.intake.cargo}. Ждёт распределения.`,
      })
      setDuplicateTarget(null)
      await load({ silent: true })
    } catch (e) {
      toast({ title: 'Не удалось завести заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }, [duplicateTarget, load, toast])

  const submitEdit = useCallback(async (r: IntakeDTO, fields: IntakeFormFields) => {
    setBusy(`edit-${r.id}`)
    try {
      await api.updateIntake(r.id, {
        customer: fields.customer, cargo: fields.cargo,
        tonnage: fields.tonnage, truckType: fields.truckType,
        fromPoint: fields.fromPoint, toPoint: fields.toPoint,
        loadDate: fields.loadDate, loadWindow: fields.loadWindow,
        rate: fields.rate,
        comment: fields.comment,
      })
      toast({ title: 'Заявка исправлена', description: `№${r.number}: изменения сохранены — заявка ждёт распределения` })
      setEditTarget(null)
      await load({ silent: true })
    } catch (e) {
      toast({ title: 'Не удалось сохранить правку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }, [load, toast])

  async function routeOwn(r: IntakeDTO, body: Record<string, unknown>) {
    setBusy(`own-${r.id}`)
    try {
      const d = await api.routeIntake(r.id, { target: 'own', ...body })
      setOwnTarget(null)
      await load({ silent: true })
      setRoutedHint({
        text: d.tripId
          ? `Заказ №${d.order?.number ?? r.number} создан и назначен составу — водитель получил уведомление в приложении.`
          : `Заказ №${d.order?.number ?? r.number} создан в «Заказах» собственного транспорта — назначьте состав в разделе «Заказы».`,
        go: 'own-requests',
      })
      toast({ title: 'Заявка распределена в собственный транспорт', description: `Заказ №${d.order?.number ?? r.number}${d.tripId ? ' — рейс назначен' : ' — без назначения состава'}` })
    } catch (e) {
      toast({ title: 'Не удалось распределить заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  async function routeAttracted(r: IntakeDTO, fields: Record<string, unknown>) {
    setBusy(`att-${r.id}`)
    try {
      const d = await api.routeIntake(r.id, { target: 'attracted', ...fields })
      setAttractedTarget(null)
      await load({ silent: true })
      setRoutedHint({
        text: `Черновик №${d.request?.number ?? ''} сохранён в «Черновики заявок» — опубликуйте его на площадку, когда будете готовы.`,
        go: 'drafts',
      })
      toast({ title: 'Заявка распределена в привлечённый транспорт', description: `Черновик №${d.request?.number ?? ''} ждёт публикации` })
    } catch (e) {
      toast({ title: 'Не удалось распределить заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Входящие заявки"
        tone="blue"
        title="АЭМЗ поток"
        desc="Заявки попадают сюда из 1С (кнопка «Передать заявку на АЭМЗ поток» — интеграция в плане; пока работают ручной ввод и демо-приём). Дальше логист распределяет заявку по линиям работы платформы: «В привлечённый транспорт» — черновик заявки для площадки и торгов; «В собственный транспорт» — заказ собственного парка, при желании сразу с назначением состава."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className="h-9" onClick={() => void createDemo()} disabled={busy === 'demo'}>
            {busy === 'demo' ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Factory className="mr-1 h-3.5 w-3.5" />}
            Демо из 1С
          </Button>
          <Button size="sm" className="h-9" onClick={() => { setWizardPrefill(null); setWizardOpen(true) }}>
            <Plus className="mr-1 h-3.5 w-3.5" />Добавить заявку
          </Button>
        </div>
      </SectionHeader>

      {error && <ErrorBlock message={error} onRetry={() => void load()} />}

      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-y border-slate-200 py-2.5" role="status" aria-label="Требует распределения">
          <span className="mr-1 text-xs font-medium text-amber-700">Требует распределения:</span>
          <AttentionChip
            dot="bg-sky-500" icon={Inbox} shape="circle" label="заявки"
            count={pending.length}
            title="Подсветить все заявки, которые ждут распределения между привлечённым и собственным транспортом"
            onClick={flashAllPending}
          />
        </div>
      )}

      {routedHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-2 text-sm text-blue-900">
          <span>{routedHint.text}</span>
          <Button size="sm" variant="outline" className="h-8" onClick={() => { onNavigate(routedHint.go, routedHint.filters ? { filters: routedHint.filters } : undefined); setRoutedHint(null) }}>
            {ROUTED_HINT_LABELS[routedHint.go] ?? 'Открыть'}
            <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden />
          </Button>
        </div>
      )}

      {/* Рабочее место логиста: слева карточки заявок («падают» в колонку),
          в центре карта во весь экран с панелью значков над ней (период,
          роли точек, область, яркость, легенда). Клик по карточке раскрывает
          заявку и подсвечивает её на карте мигающим маркером: заявки из 1С
          грузятся на заводе — мигает выгрузка. */}
      {rows === null ? (
        <LoadingBlock label="Загружаем заявки потока…" />
      ) : (
        <IntakeFlowWorkspace
          requests={rows}
          selected={mapTarget}
          onSelect={setMapTarget}
          onRouteAttracted={setAttractedTarget}
          onRouteOwn={setOwnTarget}
          onNavigate={onNavigate}
          onDuplicate={setDuplicateTarget}
          canEditIntake={canEditIntake}
          onEdit={setEditTarget}
          flashPending={flashPending}
          anchorPoint={basePoint}
        />
      )}

      {/* ——— история заказов ATI.SU (по API и добавленных вручную): заказы
          биржи после выполнения остаются в потоке для истории; выполняется по
          связи плеча рейса с сделкой (leg.dealId) ——— */}
      {state && state.deals.length > 0 && (
        <IntakeAtiHistory deals={state.deals} trips={state.trips} />
      )}

      {/* ——— дубликат заявки потока (из истории ATI.SU / карточек потока):
              прежняя форма без выбора контура — запись по подтверждению ——— */}
      <CreateIntakeDialog
        open={!!duplicateTarget}
        onOpenChange={(open) => { if (!open) setDuplicateTarget(null) }}
        busy={busy === 'create'}
        basePoint={basePoint}
        prefill={duplicateTarget}
        onSubmit={(fields) => void submitCreate(fields)}
      />

      {/* ——— мастер «Добавить заявку»: стрелка с выбором контура — наемный /
          ATI.SU (возврат машин) / собственный транспорт; экран контура создаёт
          заявку сразу в целевом разделе ——— */}
      <IntakeCreateWizard
        open={wizardOpen}
        onOpenChange={(o) => {
          setWizardOpen(o)
          if (!o) { setWizardPrefill(null); void load({ silent: true }); void loadPark() }
        }}
        basePoint={basePoint}
        state={state}
        stateDenied={stateDenied}
        nowTick={nowTick}
        prefill={wizardPrefill}
        onNavigate={onNavigate}
        onDone={(hint) => { if (hint) setRoutedHint(hint) }}
      />
      {/* ——— правка заявки на распределении (право intake:edit, только ждущие) ——— */}
      <EditIntakeDialog
        target={editTarget}
        busy={busy === `edit-${editTarget?.id ?? ''}`}
        onOpenChange={(open) => { if (!open) setEditTarget(null) }}
        onSubmit={(r, fields) => void submitEdit(r, fields)}
      />

      {/* ——— распределение в привлечённый транспорт ——— */}
      <RouteAttractedDialog
        target={attractedTarget}
        onOpenChange={(open) => { if (!open) setAttractedTarget(null) }}
        busy={busy === `att-${attractedTarget?.id ?? ''}`}
        onConfirm={(r, fields) => void routeAttracted(r, fields)}
      />

      {/* ——— распределение в собственный транспорт ——— */}
      <RouteOwnDialog
        target={ownTarget}
        hasOwnAccess={hasOwnAccess}
        state={state}
        stateDenied={stateDenied}
        nowTick={nowTick}
        busy={busy === `own-${ownTarget?.id ?? ''}`}
        onOpenChange={(open) => { if (!open) setOwnTarget(null) }}
        onConfirm={(r, body) => void routeOwn(r, body)}
      />
    </div>
  )
}

// ——— диалог создания/дублирования заявки потока (поля — отдельным компонентом внутри
// DialogContent: Radix монтирует контент только при открытии, поля сбрасываются сами;
// при дублировании поля предзаполнены исходной заявкой, запись — только по кнопке) ———

function CreateIntakeDialog({ open, onOpenChange, busy, basePoint, prefill, prefillLoad, onSubmit }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  /** закреплённая точка профиля — предзаполнение точки погрузки */
  basePoint: string | null
  /** дублирование: заявка, чьими данными предзаполнить поля (номер не переносится) */
  prefill?: IntakeDTO | null
  /** найденный груз (поиск обратки в «Планировании»): автозаполнение всех возможных полей */
  prefillLoad?: IntakeLoadPrefill | null
  onSubmit: (fields: IntakeFormFields) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            {prefillLoad ? (
              <>
                <Radar className="h-4 w-4 text-violet-600" aria-hidden />
                Заявка из найденного груза
                {prefillLoad.cargoNumber ? <span className="font-mono text-xs font-normal text-slate-400">{prefillLoad.cargoNumber}</span> : null}
              </>
            ) : prefill ? (
              <>
                <Copy className="h-4 w-4 text-blue-600" aria-hidden />
                Дублирование заявки №{prefill.number}
              </>
            ) : (
              <>
                <Plus className="h-4 w-4 text-blue-600" aria-hidden />
                Заявка в «АЭМЗ поток»
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {prefillLoad ? (
              <>
                Поля заполнены данными груза{prefillLoad.cargoNumber ? ` №${prefillLoad.cargoNumber}` : ''} с площадки ATI.SU
                {prefillLoad.searchPoint ? ` (найден в ${prefillLoad.radiusKm ?? 100} км от ${prefillLoad.searchPoint})` : ''}.
                Клиента и менеджера платформа подставит из реестров — если работали с фирмой. Проверьте и «Заведите в поток».
              </>
            ) : prefill ? (
              <>
                Поля заполнены данными заявки №{prefill.number} ({prefill.fromPoint} → {prefill.toPoint} · {prefill.cargo}).
                Проверьте их и поправьте, что нужно — по кнопке «Завести в поток» в поток падает НОВАЯ заявка со своим номером.
              </>
            ) : (
              <>
                Завести заявку в поток вручную. Когда интеграция с 1С заработает, заявки будут приходить сами —
                из 1С по кнопке «Передать заявку на АЭМЗ поток».
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
          <div className="w-full max-w-xl">
        <IntakeRequestFields
          busy={busy}
          basePoint={basePoint}
          initial={prefill}
          prefillLoad={prefillLoad}
          mode="create"
          submitLabel={prefillLoad ? 'Завести в поток' : prefill ? 'Завести дубликат в поток' : 'Завести в поток'}
          onClose={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ——— правка заявки потока ДО распределения: те же поля, но сохранение правит
// существующую заявку (сервер проверяет право intake:edit и статус pending) ———

function EditIntakeDialog({ target, busy, onOpenChange, onSubmit }: {
  target: IntakeDTO | null
  busy: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (r: IntakeDTO, fields: IntakeFormFields) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        {target && (
          <>
            <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
                <Pencil className="h-4 w-4 text-blue-600" aria-hidden />
                Изменение заявки №{target.number}
                <span className="font-mono text-xs font-normal text-slate-400">до распределения</span>
              </DialogTitle>
              <DialogDescription>
                Правка полей входящей заявки: опечатки, тоннаж, точки, дата. Пока заявка ждёт распределения,
                изменения касаются только её; после распределения правьте черновик или заказ, куда она ушла.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
              <div className="w-full max-w-xl">
                <IntakeRequestFields
                  busy={busy}
                  initial={target}
                  mode="edit"
                  submitLabel="Сохранить изменения"
                  onClose={() => onOpenChange(false)}
                  onSubmit={(fields) => onSubmit(target, fields)}
                />
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Значения формы заявки потока (создание, дублирование, правка) */
export type IntakeFormFields = {
  number: string
  customer: string
  cargo: string
  tonnage: number
  truckType: string
  fromPoint: string
  toPoint: string
  loadDate: string
  loadWindow: string
  rate: number | undefined
  comment: string
  /** контакт менеджера-контрагента — правая колонка срез-листа планирования */
  managerName: string
  managerPhone: string
  managerEmail: string
  /** откуда логист взял груз: внутренняя площадка / открытая биржа / вручную */
  searchSource: 'manual' | 'ati-board' | 'ati-market'
}

/** Предзаполнение заявки из НАЙДЕННОГО ГРУЗА (поиск обратки в «Планировании»):
 *  платформа подтягивает всё, что возможно, — логист допроверяет и сохраняет */
export type IntakeLoadPrefill = {
  cargo: string
  weightT: number | null
  fromPoint: string
  toPoint: string
  loadDate: string
  rate: number | undefined
  note: string
  source: 'manual' | 'ati-board' | 'ati-market'
  cargoNumber: string | null
  searchPoint?: string
  radiusKm?: number
}

function IntakeRequestFields({ busy, basePoint, initial, prefillLoad, mode, submitLabel, onClose, onSubmit }: {
  busy: boolean
  /** закреплённая точка профиля — предзаполнение точки погрузки (режим создания) */
  basePoint?: string | null
  /** заявка, чьими данными предзаполнить поля (дублирование/правка) */
  initial?: IntakeDTO | null
  /** найденный груз (поиск обратки в «Планировании»): автозаполнение */
  prefillLoad?: IntakeLoadPrefill | null
  /** create — номер можно задать вручную; edit — номер не меняется */
  mode: 'create' | 'edit'
  submitLabel: string
  onClose: () => void
  onSubmit: (fields: IntakeFormFields) => void
}) {
  const L = prefillLoad ?? null
  const [number, setNumber] = useState('')
  const [customer, setCustomer] = useState('')
  const [cargo, setCargo] = useState(initial?.cargo ?? L?.cargo ?? '')
  const [tonnage, setTonnage] = useState(initial?.tonnage ? String(initial.tonnage) : L?.weightT != null ? String(L.weightT) : '')
  const [truckType, setTruckType] = useState<string>(initial?.truckType || 'Тент')
  // точка погрузки: при дублировании/правке — точка заявки, иначе закреплённая точка профиля (завод АЭМЗ);
  // из найденного груза — точка его погрузки (куда освободившийся состав подъедет)
  const [fromPoint, setFromPoint] = useState(() => initial?.fromPoint || L?.fromPoint || basePoint || '')
  const [toPoint, setToPoint] = useState(initial?.toPoint ?? L?.toPoint ?? '')
  const [loadDate, setLoadDate] = useState(initial?.loadDate ?? L?.loadDate ?? '')
  const [loadWindow, setLoadWindow] = useState(initial?.loadWindow ?? '')
  const [rate, setRate] = useState(initial?.rate != null ? String(initial.rate) : L?.rate != null ? String(L.rate) : '')
  const [comment, setComment] = useState(
    initial?.comment
    ?? (L ? [L.note, L.searchPoint ? `груз найден в ${L.radiusKm ?? 100} км от ${L.searchPoint}` : null].filter(Boolean).join('; ') : '')
    ?? '',
  )
  // контакт менеджера-контрагента + источник поиска (внутренняя площадка / биржа / вручную)
  const [managerName, setManagerName] = useState('')
  const [managerPhone, setManagerPhone] = useState('')
  const [managerEmail, setManagerEmail] = useState('')
  const [searchSource, setSearchSource] = useState<'manual' | 'ati-board' | 'ati-market'>(L?.source ?? 'manual')
  // ——— реестры: клиент-автокомплит + статичные данные ранее работавших фирм ———
  const [firms, setFirms] = useState<{ company: string; name: string | null; phone: string | null; email: string | null }[]>([])
  const [firmPicked, setFirmPicked] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    const token = getSessionToken()
    void fetch('/api/contacts', { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async (res) => {
        if (!res.ok) return
        const json = (await res.json()) as { contacts?: { name: string; company: string; phone: string; email: string }[] }
        if (cancelled) return
        const seen = new Set<string>()
        const list: { company: string; name: string | null; phone: string | null; email: string | null }[] = []
        for (const c of json.contacts ?? []) {
          const key = (c.company || c.name).toLowerCase().trim()
          if (!key || seen.has(key)) continue
          seen.add(key)
          list.push({ company: c.company || c.name, name: c.name || null, phone: c.phone || null, email: c.email || null })
        }
        setFirms(list.slice(0, 80))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  function pickCustomer(v: string) {
    setCustomer(v)
    const hit = firms.find((f) => f.company.toLowerCase() === v.trim().toLowerCase())
    if (hit) {
      setFirmPicked(hit.company)
      // статичные данные ранее работавшей фирмы подтягиваются сразу
      if (hit.name) setManagerName(hit.name)
      if (hit.phone) setManagerPhone(hit.phone)
      if (hit.email) setManagerEmail(hit.email)
    } else {
      setFirmPicked(null)
    }
  }

  function submit() {
    onSubmit({
      number: number.trim(),
      customer: customer.trim(),
      cargo: cargo.trim(),
      tonnage: tonnage ? Number(tonnage.replace(',', '.')) : 0,
      truckType, fromPoint: fromPoint.trim(), toPoint: toPoint.trim(),
      loadDate: loadDate.trim(), loadWindow: loadWindow.trim(),
      rate: rate ? Number(rate.replace(',', '.')) : undefined,
      comment,
      managerName: managerName.trim(),
      managerPhone: managerPhone.trim(),
      managerEmail: managerEmail.trim(),
      searchSource,
    })
  }

  const valid = customer.trim() && cargo.trim() && fromPoint.trim() && toPoint.trim()

  return (
    <>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            {mode === 'create' ? (
              <div className="space-y-1.5">
                <Label htmlFor="intake-number">Номер (пусто — автоматический)</Label>
                <Input id="intake-number" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="P-…" />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label>Номер заявки</Label>
                <div className="flex h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 font-mono text-sm text-slate-500">№{initial?.number}</div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="intake-customer">Заказчик *</Label>
              <Input
                id="intake-customer"
                list="intake-firms"
                value={customer}
                onChange={(e) => pickCustomer(e.target.value)}
                placeholder="Абинский ЭМЗ"
              />
              <datalist id="intake-firms">
                {firms.slice(0, 40).map((f, i) => (
                  <option key={i} value={f.company}>{f.name ? `${f.name} · тетрадь` : 'тетрадь контактов'}</option>
                ))}
              </datalist>
              {firmPicked && (
                <div className="text-[10px] leading-snug text-emerald-700">фирма из реестров — контакт менеджера подтянут ниже</div>
              )}
            </div>
          </div>
          {/* источник поиска обратного рейса: внутренняя площадка / открытая биржа / вручную */}
          {mode === 'create' && (
            <div className="space-y-1.5">
              <Label htmlFor="intake-src">Откуда груз</Label>
              <Select value={searchSource} onValueChange={(v) => setSearchSource(v as typeof searchSource)}>
                <SelectTrigger id="intake-src" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Вручную (свой клиент)</SelectItem>
                  <SelectItem value="ati-board">Внутренняя площадка ATI.SU</SelectItem>
                  <SelectItem value="ati-market">Открытая биржа ATI.SU</SelectItem>
                </SelectContent>
              </Select>
              {searchSource !== 'manual' && (
                <div className="text-[10px] leading-snug text-slate-500">
                  {searchSource === 'ati-board'
                    ? 'груз найден в кэше площадок ATI.SU — поля заполнены автоматически'
                    : 'груз с открытой биржи: данные вносит логист, статичные — подтянутся из реестров по фирме'}
                </div>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-cargo">Груз *</Label>
              <Input id="intake-cargo" value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Металлоконструкции" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-tonnage">Тоннаж, т</Label>
              <Input id="intake-tonnage" value={tonnage} onChange={(e) => setTonnage(e.target.value)} inputMode="decimal" placeholder="20" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Точка погрузки *</Label>
              <PointSelect id="intake-from" value={fromPoint} onChange={setFromPoint} placeholder="Абинск" ariaLabel="Точка погрузки" />
            </div>
            <div className="space-y-1.5">
              <Label>Точка выгрузки *</Label>
              <PointSelect id="intake-to" value={toPoint} onChange={setToPoint} placeholder="Краснодар" ariaLabel="Точка выгрузки" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-date">Дата погрузки</Label>
              <Input id="intake-date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} placeholder="ДД.ММ.ГГГГ" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-window">Окно погрузки</Label>
              <Input id="intake-window" value={loadWindow} onChange={(e) => setLoadWindow(e.target.value)} placeholder="08:00–12:00" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="intake-truck">Тип ТС</Label>
              <Select value={truckType} onValueChange={setTruckType}>
                <SelectTrigger id="intake-truck" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="intake-rate">Ставка, ₽/т</Label>
              <Input id="intake-rate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="не задана" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="intake-comment">Комментарий</Label>
            <Textarea id="intake-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Особенности погрузки, контакт на месте…" />
          </div>
          {/* контакт менеджера-контрагента: подтягивается из реестров по фирме
              (тетрадь контактов), уточняется вручную; уйдёт в строку плана */}
          {mode === 'create' && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Менеджер контрагента</div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="int-mgr-name">Имя</Label>
                  <Input id="int-mgr-name" value={managerName} onChange={(e) => setManagerName(e.target.value)} placeholder="Ирина П." />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="int-mgr-phone">Телефон</Label>
                  <Input id="int-mgr-phone" value={managerPhone} onChange={(e) => setManagerPhone(e.target.value)} placeholder="+7 900 000-00-00" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="int-mgr-email">Почта</Label>
                  <Input id="int-mgr-email" value={managerEmail} onChange={(e) => setManagerEmail(e.target.value)} placeholder="mail@firma.ru" />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Отмена</Button>
          <Button onClick={submit} disabled={busy || !valid}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
            {submitLabel}
          </Button>
        </div>
    </>
  )
}

// ——— распределение в привлечённый транспорт: черновик заявки (поля — отдельным
// компонентом внутри DialogContent: монтируется при открытии и предзаполняется заявкой) ———

function RouteAttractedDialog({ target, onOpenChange, busy, onConfirm }: {
  target: IntakeDTO | null
  onOpenChange: (open: boolean) => void
  busy: boolean
  onConfirm: (r: IntakeDTO, fields: Record<string, unknown>) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        {target && <AttractedFields target={target} busy={busy} onOpenChange={onOpenChange} onConfirm={onConfirm} />}
      </DialogContent>
    </Dialog>
  )
}

function AttractedFields({ target, busy, onOpenChange, onConfirm }: {
  target: IntakeDTO
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (r: IntakeDTO, fields: Record<string, unknown>) => void
}) {
  const { toast } = useToast()
  // предзаполнение из заявки — поля живут в этом компоненте (монтируется при открытии диалога)
  const [cargoTypes, setCargoTypes] = useState<CargoTypeDTO[] | null>(null)
  const [cargoTypeId, setCargoTypeId] = useState(() => '')
  const [tonnage, setTonnage] = useState(() => String(target.tonnage || ''))
  const [truckType, setTruckType] = useState<string>(() => target.truckType || 'Тент')
  const [loadDate, setLoadDate] = useState(() => target.loadDate || '')
  const [rate, setRate] = useState(() => (target.rate != null ? String(target.rate) : ''))
  const [comment, setComment] = useState(() => target.comment || '')
  const [preselect, setPreselect] = useState<string | null>(null)

  // груз — только из справочника (единое имя во всех разделах); подставляем
  // точное совпадение по имени или ближайший совет — одним запросом при открытии
  useEffect(() => {
    let cancelled = false
    void api.directory().then((d) => {
      if (cancelled) return
      const list = d.cargoTypes ?? []
      setCargoTypes(list)
      const exact = list.find((c) => c.name.toLowerCase() === target.cargo.trim().toLowerCase())
      const guess = list.find((c) => target.cargo && (c.name.toLowerCase().includes(target.cargo.toLowerCase()) || target.cargo.toLowerCase().includes(c.name.toLowerCase())))
      setPreselect((exact ?? guess)?.id ?? '')
    }).catch(() => { if (!cancelled) setCargoTypes([]) })
    return () => { cancelled = true }
  }, [target])

  const effectiveCargoTypeId = cargoTypeId || preselect || ''

  const submit = () => {
    if (!effectiveCargoTypeId) {
      toast({ title: 'Выберите груз из справочника', description: 'Черновик заявки работает со справочными грузами — при необходимости добавьте новый в «Справочниках».' })
      return
    }
    onConfirm(target, {
      cargoTypeId: effectiveCargoTypeId,
      tonnage: tonnage ? Number(tonnage.replace(',', '.')) : 0,
      truckType,
      loadDate,
      rate: rate || undefined,
      comment,
    })
  }

  return (
    <>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <FilePen className="h-4 w-4 text-blue-600" aria-hidden />
            В привлечённый транспорт
            <span className="font-mono text-xs font-normal text-slate-400">заявка №{target.number}</span>
          </DialogTitle>
          <DialogDescription>
            Создаётся черновик заявки в «Черновиках заявок»: {target.fromPoint} → {target.toPoint} · {target.cargo}.
            Дальше опубликуйте его на площадку — пойдут торги перевозчиков.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-1 items-center justify-center overflow-y-auto p-5">
        <div className="w-full max-w-xl">
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Груз из справочника *</Label>
              <Select value={effectiveCargoTypeId || undefined} onValueChange={(v) => { setCargoTypeId(v); setPreselect(null) }}>
                <SelectTrigger className="h-9"><SelectValue placeholder={cargoTypes === null ? 'Загружаем…' : 'Выберите груз'} /></SelectTrigger>
                <SelectContent className="max-h-64">
                  {(cargoTypes ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}<span className="ml-1 text-xs text-slate-400">{c.category}</span></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="att-tonnage">Тоннаж, т *</Label>
              <Input id="att-tonnage" value={tonnage} onChange={(e) => setTonnage(e.target.value)} inputMode="decimal" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="att-truck">Тип ТС *</Label>
              <Select value={truckType} onValueChange={setTruckType}>
                <SelectTrigger id="att-truck" className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TRUCK_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="att-date">Дата погрузки</Label>
              <Input id="att-date" value={loadDate} onChange={(e) => setLoadDate(e.target.value)} placeholder="ДД.ММ.ГГГГ" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-rate">Ставка, ₽/т (необязательно — задаётся при публикации)</Label>
            <Input id="att-rate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-comment">Комментарий</Label>
            <Textarea id="att-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} />
          </div>
        </div>
        </div>
        </div>

        <DialogFooter className="flex-none border-t border-slate-200 bg-slate-50 p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            Сохранить в черновики
          </Button>
        </DialogFooter>
    </>
  )
}

// ——— распределение в собственный транспорт: заказ + назначение состава ———

function RouteOwnDialog({ target, hasOwnAccess, state, stateDenied, nowTick, busy, onOpenChange, onConfirm }: {
  target: IntakeDTO | null
  hasOwnAccess: boolean
  state: StateResponse | null
  stateDenied: boolean
  nowTick: number
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (r: IntakeDTO, body: Record<string, unknown>) => void
}) {
  const candidates = useMemo(() => {
    if (!target || !state) return []
    return dealCandidates(pseudoDealOf(target), state, nowTick, state.basePoint)
  }, [target, state, nowTick])

  if (!target) return null

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent fullscreen>
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold">
            <Truck className="h-4 w-4 text-emerald-600" aria-hidden />
            В собственный транспорт
            <span className="font-mono text-xs font-normal text-slate-400">заявка №{target.number}</span>
          </DialogTitle>
          <DialogDescription>
            Создаётся заказ в «Заказах» собственного парка: {target.fromPoint} → {target.toPoint} · {target.cargo}.
            Можно сразу назначить состав — по возвратам парка к окну погрузки заявки.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5">
        {/* Раскладка «по экрану»: слева — заявка и блок водителя, справа —
            кандидаты с фото и «без назначения» */}
        <SpreadBody
          aside={
            <div className="space-y-3">
              <SpreadSection title={`Заявка №${target.number}`} icon={Inbox}>
                <div className="text-xs leading-relaxed text-slate-600">
                  {target.fromPoint} <ArrowRight className="inline h-3 w-3 align-[-1px] text-slate-400" aria-hidden /> {target.toPoint}
                  <div className="mt-1">{target.cargo}{target.tonnage > 0 ? ` · ${target.tonnage} т` : ''}{target.truckType ? ` · ${target.truckType}` : ''}</div>
                  <div className="mt-1 text-slate-400">погрузка {target.loadDate || '—'}{target.loadWindow ? ` · ${target.loadWindow}` : ''}</div>
                </div>
              </SpreadSection>
              <DriverPanel
                driverId={null}
                fullName="Водитель не назначен"
                emptyTitle="Водитель не назначен"
                emptyNote="Назначьте кандидата из списка справа — фото появится в карточке заказа и рейса"
              />
            </div>
          }
        >
        <SpreadMain>
        {!hasOwnAccess ? (
          <SpreadSection title="Доступ" span={3}>
            <div className="text-sm text-amber-800">
              Нет доступа к разделам собственного транспорта — распределить заявку в собственный парк
              может только сотрудник офиса с нужным правом.
            </div>
          </SpreadSection>
        ) : (
          <>
            <SpreadSection title="Состав к окну погрузки" icon={Truck} span={3}>
            <div className="space-y-1.5">
              {state === null && !stateDenied && (
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Загружаем план парка…
                </div>
              )}
              {stateDenied && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Данные парка недоступны: нет доступа к разделам собственного транспорта.
                </div>
              )}
              {candidates.length === 0 && state !== null && (
                <div className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-sm text-slate-500">
                  Подходящего состава нет: свободных водителей под тоннаж груза не осталось,
                  а рейсы в работе не успевают к окну погрузки. Создайте заказ без назначения —
                  состав подберут в «Заказах», когда парк освободится.
                </div>
              )}
              {candidates.map((c) => (
                <div key={`${c.kind}-${c.driverId}`} className="rounded-lg border border-slate-200 px-3 py-2 transition-colors hover:border-slate-300">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
                      <DriverPhoto driverId={c.driverId} fullName={c.driverName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-900">{c.driverName}</div>
                        <div className="truncate text-xs text-slate-500">
                          {c.vehicleLabel}{c.trailerPlate ? ` + ${c.trailerPlate}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 basis-56 text-xs text-slate-600">
                      {c.kind === 'trip' ? (
                        <>
                          <div className="truncate">
                            <CalendarDays className="mr-1 inline h-3 w-3 text-emerald-600" aria-hidden />
                            освободится {fmtWhen(c.freesAt, nowTick)}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {c.freesPoint ?? '—'} → погрузка заявки{c.deadheadKm != null ? ` · ${c.deadheadKm} км порожняка` : ''}
                          </div>
                        </>
                      ) : (
                        <div className="truncate text-[11px] text-slate-500">
                          {c.deadheadKm != null ? `с базы АЭМЗ · ${c.deadheadKm} км до погрузки` : 'выезд с базы АЭМЗ'}
                        </div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => onConfirm(target, {
                        driverId: c.driverId,
                        vehicleId: c.vehicleId,
                        ...(c.kind === 'trip' ? { tripId: c.tripId ?? undefined } : {}),
                      })}
                      title={c.kind === 'composition' ? 'Создать заказ и назначить рейс — водитель получит уведомление в приложении' : 'Добавить заказ плечом к текущему рейсу этого состава'}
                    >
                      {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1 h-3.5 w-3.5" aria-hidden />}
                      {c.kind === 'composition' ? 'Назначить' : 'Плечом к рейсу'}
                    </Button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {c.reasons.map((reason, i) => (
                      <Pill key={i} className={reason.kind === 'plus' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}>
                        {reason.text}
                      </Pill>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            </SpreadSection>

            <SpreadSection title="Без назначения" span={3}>
              <div className="text-sm font-medium text-slate-800">Создать заказ без состава</div>
              <div className="text-xs leading-relaxed text-slate-500">
                Заказ появится в «Заказах» со статусом «новый» — состав назначите там,
                когда решите, кого из парка отправить по заявке.
              </div>
              <Button size="sm" variant="outline" className="mt-1" disabled={busy} onClick={() => onConfirm(target, {})}>
                Создать заказ без назначения
              </Button>
            </SpreadSection>
          </>
        )}
        </SpreadMain>
        </SpreadBody>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ——— БЫСТРАЯ ЗАЯВКА из разделов планирования (поиск обратки): тот же диалог
// создания, но самодостаточный — сам отправляет POST /api/intake и тостит.
// Используется из «Планирования» («Создать заявку в поток» по найденному
// грузу): поля предзаполнены грузом, клиент/менеджер — из реестров ———
export function IntakeQuickDialog({ prefillLoad, basePoint, onDone, onClose }: {
  prefillLoad: IntakeLoadPrefill | null
  basePoint: string | null
  onDone?: () => void
  onClose: () => void
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  return (
    <CreateIntakeDialog
      open={!!prefillLoad}
      onOpenChange={(open) => { if (!open) onClose() }}
      busy={busy}
      basePoint={basePoint}
      prefillLoad={prefillLoad}
      onSubmit={(fields) => {
        setBusy(true)
        void api.createIntake({
          number: fields.number || undefined,
          customer: fields.customer, cargo: fields.cargo,
          tonnage: fields.tonnage, truckType: fields.truckType,
          fromPoint: fields.fromPoint, toPoint: fields.toPoint,
          loadDate: fields.loadDate, loadWindow: fields.loadWindow,
          rate: fields.rate,
          comment: fields.comment,
          managerName: fields.managerName || undefined,
          managerPhone: fields.managerPhone || undefined,
          managerEmail: fields.managerEmail || undefined,
          searchSource: fields.searchSource,
        })
          .then((d) => {
            toast({
              title: 'Заявка заведена в поток',
              description: `№${d.intake.number}: ${d.intake.fromPoint} → ${d.intake.toPoint} · ${d.intake.cargo}. Ждёт распределения.`,
            })
            onClose()
            onDone?.()
          })
          .catch((e) => {
            toast({ title: 'Не удалось завести заявку', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
          })
          .finally(() => setBusy(false))
      }}
    />
  )
}
