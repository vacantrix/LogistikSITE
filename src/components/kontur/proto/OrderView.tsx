'use client'

/**
 * КАРТОЧКА ЗАЯВКИ (без рейса) — drill-down строки-заявки единого реестра
 * «Исполнения рейсов».
 *
 * Директива: «при клике по заказу всегда открывается карточка рейса, где
 * мини-карта, блок с фото водителя, тягач, прицеп, полная информация и логи
 * с статусами». У заявки до планирования рейса ещё нет — карточка зеркалит
 * карточку рейса (TripView): та же раскладка «водитель с фото слева», место
 * состава — честное «не назначен», мини-карта маршрута заявки, полная
 * информация о заявке и ХРОНОЛОГИЯ СТАТУСОВ (когда и какой статус принят).
 *
 * Здесь же — переход в «Планирование»: назначить водителя, тягач и прицеп.
 */
import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import { ArrowLeft, CalendarDays, ClipboardList, Hash, Inbox, MapPin, Package, Route, Ruler, Truck, UserRound } from 'lucide-react'
import type { Order, StateResponse, TrailItem } from '@/lib/kontur/client-types'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import { UnifiedCodeBadge } from '@/components/platform/unified-spine'
import { SpreadBody, SpreadMain, SpreadSection, DriverPanel } from './card-spread'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'
import { BASE_CITY } from '@/lib/zone-map-data'
import { StatusTrail, TrailTitle } from './status-trail'
import { Pill } from './bits'

const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const SOURCE_LABELS: Record<string, string> = {
  intake: '«АЭМЗ ПОТОК» (распределена в собственный транспорт)',
  manual: 'создана вручную',
  csv: 'загружена файлом',
  api: 'API',
}

export function OrderView({
  order, state, trail, onBack, onOpenPlanning, backLabel = 'К реестру',
}: {
  order: Order
  state: StateResponse
  /** хронология статусов заявки — из /api/registry-logs */
  trail?: TrailItem[]
  onBack?: () => void
  /** кнопка «Назначить состав» — переход в раздел «Планирование» */
  onOpenPlanning: () => void
  backLabel?: string
}) {
  // города для мини-карты — тот же словарь ATI.SU, что в карточке рейса
  const atiCities = useAtiCities()

  // мини-карта заявки: погрузка → выгрузка; адрес без координат — честно в подпись
  const routeMap = useMemo(() => {
    const points: MiniPoint[] = []
    const missing: string[] = []
    const add = (raw: string | null | undefined, icon: string, color: string, subtitle: string) => {
      const geo = resolvePointWithAti(raw, atiCities)
      if (!geo) {
        if (raw) missing.push(raw)
        return
      }
      const id = `p-${geo.label}`
      if (!points.some((p) => p.id === id)) {
        points.push({ id, lat: geo.lat, lng: geo.lng, label: geo.label, color, icon, title: geo.label, subtitle, rows: [subtitle] })
      }
    }
    // погрузка на заводе без адреса — точка базы АЭМЗ
    const loadGeo = resolvePointWithAti(order.loadPoint, atiCities)
    if (!order.loadPoint || !loadGeo) {
      add(BASE_CITY.label, 'АЭ', '#059669', 'база АЭМЗ — погрузка на заводе')
    } else {
      add(order.loadPoint, 'П', '#2563eb', 'погрузка')
    }
    add(order.unloadPoint, 'В', '#0d9488', 'выгрузка')
    const flows = points.length >= 2 && points[0].id !== points[points.length - 1].id
      ? [{ id: 'f-order', fromId: points[0].id, toId: points[points.length - 1].id, color: '#2563eb', count: 1, title: `${order.loadPoint} → ${order.unloadPoint}` }]
      : []
    return { points, flows, missing }
  }, [order.loadPoint, order.unloadPoint, atiCities])

  // текущий статус заявки — 30 «Подбор экипажа» (заявка без рейса)
  const current = trail?.filter((it) => it.code != null && !it.superseded).at(-1) ?? null
  const currentCode = current?.code ?? 30

  return (
    <div className="space-y-4">
      {onBack && (
        <div>
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />{backLabel}
          </Button>
        </div>
      )}

      {/* Шапка карточки — та же раскладка, что у карточки рейса: слева блок
          водителя (пока «не назначен»), справа заявка, статусы и действия */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="p-4">
          <SpreadBody
            aside={
              <DriverPanel driverId={null} fullName="Водитель не назначен" emptyNote="Назначьте водителя, тягач и прицеп в разделе «Планирование» — после этого здесь появится фото водителя и состав">
                <div />
              </DriverPanel>
            }
          >
            <SpreadMain>
              <SpreadSection title="Заявка" icon={ClipboardList}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900">№&thinsp;{order.number}</span>
                  <UnifiedCodeBadge code={currentCode} title={`${currentCode} · ${UNIFIED_STATUSES[currentCode].label}`} />
                  <span className="text-sm font-medium text-slate-700">{UNIFIED_STATUSES[currentCode].label}</span>
                </div>
                <div className="text-xs text-slate-500">{SOURCE_LABELS[order.source] ?? order.source}</div>
              </SpreadSection>
              <SpreadSection title="Состав" icon={Truck}>
                <div className="flex flex-wrap items-center gap-3 text-sm text-slate-400">
                  <span className="inline-flex items-center gap-1.5"><UserRound className="h-4 w-4" aria-hidden />водитель — не назначен</span>
                  <span className="inline-flex items-center gap-1.5"><Truck className="h-4 w-4" aria-hidden />тягач — не назначен</span>
                  <span className="inline-flex items-center gap-1.5"><Ruler className="h-4 w-4" aria-hidden />прицеп — не назначен</span>
                </div>
              </SpreadSection>
              <SpreadSection title="Действия" className="md:col-span-2 2xl:col-span-2">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={onOpenPlanning}>
                    <Inbox className="h-4 w-4 mr-1" />Назначить состав в «Планировании»
                  </Button>
                </div>
              </SpreadSection>
            </SpreadMain>
          </SpreadBody>
        </CardContent>
      </Card>

      {/* Маршрут заявки на мини-карте: погрузка «П»/база «АЭ» → выгрузка «В» */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4 text-slate-400" aria-hidden />
              Маршрут заявки на карте
            </CardTitle>
            <span className="text-xs text-slate-400">
              {routeMap.points.length > 0 ? 'точки погрузки и выгрузки' : 'координаты заявки неизвестны'}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          <PointsMiniMap points={routeMap.points} flows={routeMap.flows} height={280} missing={routeMap.missing} />
        </CardContent>
      </Card>

      {/* ХРОНОЛОГИЯ СТАТУСОВ: когда и какой статус был принят */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <TrailTitle label="Хронология статусов заявки" />
        </CardHeader>
        <CardContent>
          {trail && trail.length > 0 ? (
            <StatusTrail items={trail} />
          ) : (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-sm text-slate-400">
              Статусов пока нет — хронология появится с первым событием заявки
            </div>
          )}
        </CardContent>
      </Card>

      {/* Полная информация о заявке */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Route className="h-4 w-4 text-slate-400" aria-hidden />
            Полная информация о заявке
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Номер заявки</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-slate-900">{order.number}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Внешний номер (1С / АЭМЗ ПОТОК)</dt>
              <dd className="mt-0.5 font-mono text-sm text-slate-800">{order.externalId}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Заказчик</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{order.customer}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Груз</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{order.product}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Погрузка</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{order.loadPoint}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Выгрузка</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{order.unloadPoint}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Дата погрузки (план)</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{fmtDate(order.loadDatePlan)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Дата выгрузки (план)</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{fmtDate(order.unloadDatePlan)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Ставка</dt>
              <dd className="mt-0.5 text-sm tabular-nums text-slate-800">
                {order.tariff ? `${order.tariff.toLocaleString('ru-RU')} ₽` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Создана</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{fmtDate(order.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Источник</dt>
              <dd className="mt-0.5 text-sm text-slate-800">{SOURCE_LABELS[order.source] ?? order.source}</dd>
            </div>
            {order.kp && (
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">КП</dt>
                <dd className="mt-0.5 text-sm text-slate-800">{order.kp}</dd>
              </div>
            )}
          </dl>
          {order.extra && (
            <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <CalendarDays className="mr-1 inline h-3.5 w-3.5" aria-hidden />Дополнительно: {order.extra}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Легенда статуса */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <Pill className="bg-sky-50 text-sky-700">
          <Hash className="h-3 w-3" aria-hidden />
          {currentCode} — {UNIFIED_STATUSES[currentCode].label}
        </Pill>
        <Package className="h-3.5 w-3.5 text-slate-400" aria-hidden />
        После назначения состава (водитель + тягач + прицеп) заявка перейдёт в «Доставку готовой продукции» и здесь появится карточка рейса.
      </div>
    </div>
  )
}
