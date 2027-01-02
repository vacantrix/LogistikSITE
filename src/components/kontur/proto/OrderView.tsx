'use client'

/**
 * КАРТОЧКА ЗАЯВКИ (без рейса) — drill-down строки-заявки единого реестра
 * «Исполнения рейсов».
 *
 * Раскладка (директива): СЛЕВА фото состава (водитель, тягач, прицеп —
 * связка с фото из базы; у заявки до планирования состава ещё нет, панели
 * честно показывают «не назначен»), В ЦЕНТРЕ — ПОЛНАЯ информация о
 * перевозке, как в транспортной накладной и заявке (стоимость, адреса,
 * стороны, груз, вес, тип ТС, комментарий водителю — всё на одной
 * карточке), СПРАВА — квадратная карта маршрута.
 *
 * Поля ТН заполняются мастером «Добавить заявку» (собственный транспорт)
 * и синхронизированы с ним; адреса по Dadata и грузы ATI.SU подставятся
 * в карточку автоматически после подключения интеграций.
 *
 * Статусы — позвоночник единой системы (как в «АЭМЗ ПОТОК СТАТУСЫ»),
 * ниже — окно логов: все изменения по заявке, новые записи сверху.
 *
 * Здесь же — переход в «Планирование»: назначить водителя, тягач и прицеп.
 */
import { useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/kontur/ui/card'
import { Button } from '@/components/kontur/ui/button'
import {
  ArrowLeft, Building2, CalendarDays, Container, Hash, History, Inbox, ListTree,
  MapPin, MessageSquareText, Package, Route, Tractor, Wallet,
} from 'lucide-react'
import type { Order, StateResponse, TrailItem } from '@/lib/kontur/client-types'
import { UNIFIED_STATUSES } from '@/lib/unified-codes'
import { UnifiedCodeBadge, UnifiedSpine } from '@/components/platform/unified-spine'
import { CrewInfoMapBody, DriverPanel, InfoField, SquareMapBox, SpreadSection, UnitPanel, fmtRub, orDash } from './card-spread'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'
import { BASE_CITY } from '@/lib/zone-map-data'
import { CardLogsWindow, buildOrderLogEntries } from './card-logs'
import { Pill } from './bits'

const fmtDate = (iso?: string | null): string => {
  if (!iso) return ''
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

const PURPOSE_LABELS: Record<string, string> = {
  commercial: 'Коммерческий рейс — зарабатываем на перевозке',
  internal: 'Хозяйственная перевозка — без выручки, для предприятия',
}

/** Перевозчик раздела: собственный парк АЭМЗ (карточка ТН) */
const CARRIER_LABEL = 'АЭМЗ — собственный парк'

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

  // ЛОГИ: все изменения по заявке (создание + записи журнала) — новые сверху
  const logEntries = useMemo(() => buildOrderLogEntries(trail), [trail])
  void state

  return (
    <div className="space-y-4">
      {onBack && (
        <div>
          <Button size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />{backLabel}
          </Button>
        </div>
      )}

      {/* Карточка заявки: заголовок и действие, ниже — ФОТО СОСТАВА СЛЕВА
          (пока «не назначен»: фото появятся после планирования), В ЦЕНТРЕ —
          полная информация о перевозке (ТН + заявка), КВАДРАТНАЯ КАРТА
          маршрута СПРАВА */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-4 p-4">
          {/* заголовок: заявка, код статуса, источник */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-slate-900">№&thinsp;{order.number}</span>
            <UnifiedCodeBadge code={currentCode} title={`${currentCode} · ${UNIFIED_STATUSES[currentCode].label}`} />
            <span className="text-sm font-medium text-slate-700">{UNIFIED_STATUSES[currentCode].label}</span>
            {order.truckType && (
              <Pill className="bg-slate-100 text-slate-600">{order.truckType}</Pill>
            )}
          </div>
          <div className="text-xs text-slate-500">{SOURCE_LABELS[order.source] ?? order.source}</div>

          {/* действие — назначить состав */}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onOpenPlanning}>
              <Inbox className="h-4 w-4 mr-1" />Назначить состав в «Планировании»
            </Button>
          </div>

          {/* фото состава слева · полная информация в центре · карта справа */}
          <CrewInfoMapBody
            crew={
              <>
                <DriverPanel driverId={null} fullName="Водитель не назначен" emptyNote="Назначьте водителя в разделе «Планирование» — после этого здесь появится его фото">
                  <div />
                </DriverPanel>
                <UnitPanel
                  title="Тягач"
                  icon={Tractor}
                  unitKind="truck"
                  unitId={null}
                  photoTitle=""
                  lines={null}
                  emptyNote="После планирования здесь появятся марка, номер и фото из базы"
                />
                <UnitPanel
                  title="Прицеп"
                  icon={Container}
                  unitKind="trailer"
                  unitId={null}
                  photoTitle=""
                  lines={null}
                  emptyNote="После планирования здесь появятся тип, номер и фото из базы"
                />
              </>
            }
            info={
              <>
                {/* ——— ПОЛНАЯ ИНФОРМАЦИЯ О ПЕРЕВОЗКЕ (как в ТН и заявке) ——— */}
                <SpreadSection title="Заказ и стоимость" icon={Wallet}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Номер заявки">
                      <span className="font-mono font-semibold">№&thinsp;{order.number}</span>
                    </InfoField>
                    <InfoField label="Внешний номер (1С / АЭМЗ ПОТОК)">
                      <span className="font-mono">{order.externalId}</span>
                    </InfoField>
                    <InfoField label="Заказчик">{orDash(order.customer)}</InfoField>
                    <InfoField label="Назначение перевозки">{orDash(PURPOSE_LABELS[order.purpose ?? ''])}</InfoField>
                    <InfoField label="Ставка, ₽/т">
                      {order.rate != null
                        ? <span className="tabular-nums">{order.rate.toLocaleString('ru-RU')} ₽/т</span>
                        : orDash(null)}
                    </InfoField>
                    <InfoField label="Стоимость перевозки">
                      <span className="font-semibold tabular-nums">{fmtRub(order.tariff)}</span>
                    </InfoField>
                    <InfoField label="КП (коммерческое предложение)">{orDash(order.kp)}</InfoField>
                  </dl>
                </SpreadSection>

                <SpreadSection title="Маршрут и график" icon={Route}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                        <MapPin className="h-3 w-3" aria-hidden />Погрузка (точка А)
                      </div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{order.loadPoint || '—'}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {[
                          order.loadDatePlan ? `план ${fmtDate(order.loadDatePlan)}` : '',
                          order.loadWindow ? `окно ${order.loadWindow}` : '',
                        ].filter(Boolean).join(' · ') || 'срок не указан'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                        <MapPin className="h-3 w-3" aria-hidden />Выгрузка (точка Б)
                      </div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{order.unloadPoint || '—'}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {[
                          order.unloadDatePlan ? `план ${fmtDate(order.unloadDatePlan)}` : '',
                          order.unloadWindow ? `окно ${order.unloadWindow}` : '',
                        ].filter(Boolean).join(' · ') || 'срок не указан'}
                      </div>
                    </div>
                  </div>
                </SpreadSection>

                <SpreadSection title="Груз и транспорт" icon={Package}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Груз">{orDash(order.product)}</InfoField>
                    <InfoField label="Вес груза">
                      {order.weightT != null
                        ? <span className="tabular-nums">{order.weightT.toLocaleString('ru-RU')} т</span>
                        : orDash(null)}
                    </InfoField>
                    <InfoField label="Объём">
                      {order.volumeM3 != null
                        ? <span className="tabular-nums">{order.volumeM3.toLocaleString('ru-RU')} м³</span>
                        : orDash(null)}
                    </InfoField>
                    <InfoField label="Упаковка / грузовые места">{orDash(order.packages)}</InfoField>
                    <InfoField label="Тип ТС (кузов)">{orDash(order.truckType)}</InfoField>
                    <InfoField label="Перевозчик">
                      <span title="Собственный парк АЭМЗ">{CARRIER_LABEL}</span>
                    </InfoField>
                  </dl>
                </SpreadSection>

                <SpreadSection title="Стороны перевозки (по ТН)" icon={Building2}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Грузоотправитель</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{orDash(order.consignorName)}</div>
                      <div className="text-xs text-slate-500">{orDash(order.consignorPhone)}</div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Грузополучатель</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{orDash(order.consigneeName)}</div>
                      <div className="text-xs text-slate-500">
                        {[
                          order.consigneeInn ? `ИНН ${order.consigneeInn}` : '',
                          order.consigneeContact,
                          order.consigneePhone,
                          order.consigneeEmail,
                        ].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                  </div>
                </SpreadSection>

                <SpreadSection title="Комментарий — увидит водитель" icon={MessageSquareText}>
                  {order.driverComment ? (
                    <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-2.5 text-sm leading-relaxed text-slate-700">
                      {order.driverComment}
                      <div className="mt-1 text-[11px] text-sky-700">
                        комментарий передаётся в приложение водителя при назначении рейса
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-slate-400">Комментарий не задан — водитель получит только маршрут и груз</div>
                  )}
                </SpreadSection>

                <SpreadSection title="Служебное" icon={CalendarDays}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Источник">{SOURCE_LABELS[order.source] ?? order.source}</InfoField>
                    <InfoField label="Создана">{orDash(fmtDate(order.createdAt))}</InfoField>
                    <InfoField label="Обновлена">{orDash(fmtDate(order.updatedAt))}</InfoField>
                  </dl>
                </SpreadSection>
              </>
            }
            map={
              <div className="flex h-full flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <MapPin className="h-3.5 w-3.5" aria-hidden />
                    Маршрут заявки на карте
                  </span>
                  <span className="text-xs text-slate-400">
                    {routeMap.points.length > 0 ? 'точки погрузки и выгрузки' : 'координаты заявки неизвестны'}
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
          линия узлов с кодами 10–97, текущий этап — «Подбор экипажа» */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListTree className="h-4 w-4 text-slate-400" aria-hidden />
            Статусы
          </CardTitle>
        </CardHeader>
        <CardContent>
          <UnifiedSpine code={currentCode} track="own" />
        </CardContent>
      </Card>

      {/* ЛОГИ: одно окно всех изменений по заявке — новые записи сверху,
          самые первые данные внизу */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-slate-400" aria-hidden />
            Логи
            <span className="font-normal text-xs text-slate-400">все изменения по заявке · новые сверху</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CardLogsWindow entries={logEntries} emptyText="Логов пока нет — записи появятся с первым изменением заявки" />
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
