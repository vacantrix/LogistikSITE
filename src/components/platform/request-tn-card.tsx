'use client'

/**
 * КАРТОЧКА ЗАЯВКИ / РЕЙСА ПРИВЛЕЧЁННОГО ТРАНСПОРТА — единая трёхзонная
 * карточка для «Реестра заявок» и «Реестра рейсов» (площадка привлекала
 * транспорт, ставки, документы, пропуск).
 *
 * Раскладка — директива карточки, та же, что у заказов и рейсов
 * собственного транспорта (OrderView / TripView):
 *   — СЛЕВА фото состава: водитель, тягач и прицеп «связкой» с фото из базы
 *     (справочники перевозчика); до назначения — честные «не назначен»;
 *   — В ЦЕНТРЕ ПОЛНАЯ информация о перевозке, как в транспортной накладной
 *     и заявке: стоимость, адреса и график, стороны (заказчик, отправитель,
 *     грузополучатель, перевозчик), груз, вес, тип ТС, ставки, комментарий,
 *     который увидит водитель, документы и допуск, служебные поля;
 *   — СПРАВА квадратная карта маршрута.
 *
 * Ниже — статусы позвоночником ЕДИНОЙ СИСТЕМЫ (как в «АЭМЗ ПОТОК СТАТУСЫ»,
 * ветка привлечённого транспорта), под ним окно логов: все изменения,
 * новые записи сверху, самые первые — внизу.
 *
 * Поля синхронизированы с мастером «Создать заявку»: что логист набрал в
 * мастере (маршрут, груз, вес, тип ТС, окна, грузополучатель, комментарий,
 * ставка) — то и на карточке; после подключения Dadata/ATI.SU адреса и
 * грузы подставятся сюда автоматически, раскладка уже готова.
 */
import { useMemo, type ReactNode } from 'react'
import {
  Building2, CalendarDays, Container, FileCheck2, Gavel, History, ListTree, MapPin,
  MessageSquareText, Package, Route as RouteIcon, Tractor, Truck, UserRound, Wallet,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusDot, WithTip } from '@/components/platform/common'
import { RouteButton } from '@/components/platform/route-dialog'
import {
  CrewInfoMapBody, DriverPanel, InfoField, SquareMapBox, SpreadSection, UnitPanel, orDash,
} from '@/components/kontur/proto/card-spread'
import { CardLogsWindow, type CardLogEntry } from '@/components/kontur/proto/card-logs'
import { UnifiedSpine } from '@/components/platform/unified-spine'
import { PointsMiniMap, type MiniPoint } from '@/components/platform/points-mini-map'
import { useAtiCities, resolvePointWithAti } from '@/lib/kontur/atisu/geo-resolve'
import { BASE_CITY } from '@/lib/zone-map-data'
import { UNIFIED_STATUSES, unifiedCodeOfRequest } from '@/lib/unified-codes'
import { MODE_META, REQUEST_STATUS_META, fmtDateTime, num, rate } from '@/lib/status'
import { pointInfo } from '@/lib/points'
import { formatKm, straightLineKm } from '@/lib/geo'
import { useRoadDistance } from '@/lib/use-road-distance'
import {
  REQUEST_FILE_META, TRANSPORT_OWNERSHIP_META,
  type DriverDTO, type ExecutorRole, type RequestDTO, type TrailerDTO, type TruckDTO,
} from '@/lib/types'

const EXECUTOR_ROLE_LABEL: Record<ExecutorRole, string> = { CARRIER: 'Перевозчик', FORWARDER: 'Экспедитор' }

const ETRN_LABEL: Record<string, string> = {
  SIGNED: 'ЭТрН подписана',
  SENT: 'ЭТрН отправлена на подпись',
}

/** Этапы допуска: документы, пропуск, ЭТрН — компактные точки */
function PermitDots({ r }: { r: RequestDTO }) {
  const docsChecked = ['AT_LOGIST', 'CONFIRMED', 'CLOSED'].includes(r.status)
  const docsReview = r.status === 'DOCS_REVIEW'
  return (
    <div className="flex flex-wrap gap-1.5">
      <StatusDot dot={docsChecked ? 'bg-emerald-500' : docsReview ? 'bg-amber-500' : 'bg-slate-300'} className="text-xs">
        {docsChecked ? 'Документы проверены' : docsReview ? 'Документы на проверке' : 'Документы загружаются'}
      </StatusDot>
      <StatusDot dot={r.passPackage ? 'bg-emerald-500' : 'bg-slate-300'} className="text-xs">
        {r.passPackage ? 'Пропуск оформлен' : 'Пропуск не оформлен'}
      </StatusDot>
      <StatusDot dot={r.etrnStatus === 'SIGNED' ? 'bg-emerald-500' : r.etrnStatus === 'SENT' ? 'bg-amber-500' : 'bg-slate-300'} className="text-xs">
        {ETRN_LABEL[r.etrnStatus] ?? 'ЭТрН не оформлена'}
      </StatusDot>
    </div>
  )
}

/** Ставки площадки: перевозчик, ₽/т, победитель/отозвана, время */
function BidsList({ bids }: { bids: RequestDTO['bids'] }) {
  const sorted = [...bids].sort((a, b) =>
    (a.withdrawn ? 1 : 0) - (b.withdrawn ? 1 : 0) ||
    (a.withdrawn ? a.createdAt.localeCompare(b.createdAt) : a.amount - b.amount))
  return (
    <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
      {sorted.map((b) => (
        <div key={b.id} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-slate-100 px-2.5 py-1.5 last:border-b-0 ${b.withdrawn ? 'text-slate-400' : ''}`}>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800" title={b.carrierName}>{b.carrierName}</span>
          {b.isWinner && !b.withdrawn && (
            <StatusDot dot="bg-emerald-500" className="text-[11px]">Победитель</StatusDot>
          )}
          {b.withdrawn && <span className="text-[11px]">отозвана</span>}
          <span className="text-sm font-semibold tabular-nums text-slate-900">{rate(b.amount)}</span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">{fmtDateTime(b.createdAt)}</span>
        </div>
      ))}
    </div>
  )
}

/** Файлы обмена перевозчик ↔ логист по заявке: вид, автор, дата, размер */
function FilesList({ files }: { files: RequestDTO['files'] }) {
  return (
    <div className="max-h-56 space-y-1.5 overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300">
      {files.map((f) => (
        <a
          key={f.id}
          href={f.url}
          download={f.fileName}
          className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 transition-colors hover:border-blue-200"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-slate-800">{f.fileName}</span>
            <span className="block text-[11px] text-slate-500">
              {REQUEST_FILE_META[f.kind].label} · {f.uploadedByName} · {fmtDateTime(f.createdAt)}
            </span>
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
            {f.sizeBytes < 1024 * 1024
              ? `${Math.max(1, Math.round(f.sizeBytes / 1024))} КБ`
              : `${(f.sizeBytes / 1024 / 1024).toFixed(1)} МБ`}
          </span>
        </a>
      ))}
    </div>
  )
}

const fmtTs = (iso: string) => new Date(iso).getTime()

/**
 * Тело карточки: статусы + три зоны (фото | полная информация | карта) + окно
 * логов. Заголовок окна (номер, единый статус) и действия («Закрыть рейс»)
 * остаются за реестрами — им передаётся footer.
 */
export function RequestTnCard({
  detail,
  kind,
  drivers,
  trucks,
  trailers,
  footer,
}: {
  detail: RequestDTO
  /** «заявка» (Реестр заявок) или «рейс» (Реестр рейсов) — только подписи */
  kind: 'request' | 'trip'
  drivers: Map<string, DriverDTO>
  trucks: Map<string, TruckDTO>
  trailers: Map<string, TrailerDTO>
  /** кнопки действий под карточкой (например, «Закрыть рейс») */
  footer?: ReactNode
}) {
  const atiCities = useAtiCities()
  const { km: roadKm, road } = useRoadDistance(detail.fromPoint, detail.toPoint)
  const km = roadKm ?? straightLineKm(detail.fromPoint, detail.toPoint)

  const code = unifiedCodeOfRequest(detail.status)
  const word = kind === 'trip' ? 'рейса' : 'заявки' // родительный: «номер рейса»
  const wordD = kind === 'trip' ? 'рейсу' : 'заявке' // дательный: «по рейсу»

  const driver = detail.driverId ? drivers.get(detail.driverId) : undefined
  const truck = detail.truckId ? trucks.get(detail.truckId) : undefined
  const trailer = detail.trailerId ? trailers.get(detail.trailerId) : undefined

  // мини-карта: погрузка → выгрузка (точка без координат — честно в подпись)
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
    add(detail.fromPoint, 'П', '#2563eb', 'погрузка')
    add(detail.toPoint, 'В', '#0d9488', 'выгрузка')
    const flows = points.length >= 2 && points[0].id !== points[points.length - 1].id
      ? [{ id: 'f-req', fromId: points[0].id, toId: points[points.length - 1].id, color: '#2563eb', count: 1, title: `${detail.fromPoint} → ${detail.toPoint}` }]
      : []
    return { points, flows, missing }
  }, [detail.fromPoint, detail.toPoint, atiCities])

  // ЛОГИ: журнал событий заявки — все изменения, новые сверху
  const logEntries = useMemo<CardLogEntry[]>(() =>
    detail.events
      .map((ev) => ({
        id: ev.id,
        at: ev.createdAt,
        code: null,
        title: ev.message,
        detail: null,
        actor: '',
        kind: 'event' as const,
      }))
      .sort((a, b) => fmtTs(b.at) - fmtTs(a.at)),
    [detail.events])

  // стоимость: ставка ₽/т × вес (как в отчётах платформы)
  const bestOf = detail.bestRate ?? detail.startRate
  const amount = Math.round(bestOf * detail.tonnage)
  const saving = detail.savings ?? Math.max(0, Math.round((detail.startRate - bestOf) * detail.tonnage))

  const fromInfo = pointInfo(detail.fromPoint)
  const toInfo = pointInfo(detail.toPoint)

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      {/* ——— ТРИ ЗОНЫ: фото состава | полная информация | квадратная карта ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-4 p-4">
          <CrewInfoMapBody
            crew={
              <>
                <DriverPanel
                  driverId={detail.driverId}
                  fullName={driver?.fullName ?? 'Водитель не назначен'}
                  emptyNote="Перевозчик назначит водителя после победы в торгах — здесь появится его фото из базы"
                >
                  {driver?.phone && (
                    <div className="font-mono text-xs text-slate-600">{driver.phone}</div>
                  )}
                  {driver?.position && <div className="text-xs text-slate-500">{driver.position}</div>}
                  {driver?.ownerName && (
                    <div className="text-xs text-slate-500" title="Владелец/работодатель водителя">{driver.ownerName}</div>
                  )}
                </DriverPanel>
                <UnitPanel
                  title="Тягач"
                  icon={Tractor}
                  unitKind="truck"
                  unitId={detail.truckId}
                  photoTitle={truck ? `${truck.brand} (${truck.plate})` : ''}
                  lines={truck ? (
                    <>
                      <div className="font-semibold leading-snug text-slate-900">{truck.brand}</div>
                      <div className="font-mono text-xs text-slate-600">{truck.plate}</div>
                      {truck.techTill && <div className="text-xs text-slate-500">ТО до {truck.techTill}</div>}
                      {truck.owner && <div className="text-xs text-slate-500">{truck.owner}</div>}
                    </>
                  ) : null}
                  emptyNote="Тягач появится, когда перевозчик подаст состав по заявке"
                />
                <UnitPanel
                  title="Прицеп"
                  icon={Container}
                  unitKind="trailer"
                  unitId={detail.trailerId}
                  photoTitle={trailer ? `${trailer.type} (${trailer.plate})` : ''}
                  lines={trailer ? (
                    <>
                      <div className="font-semibold leading-snug text-slate-900">{trailer.type || 'Прицеп'}</div>
                      <div className="font-mono text-xs text-slate-600">{trailer.plate}</div>
                      {trailer.techTill && <div className="text-xs text-slate-500">ТО до {trailer.techTill}</div>}
                    </>
                  ) : null}
                  emptyNote="Прицеп появится вместе с составом перевозчика"
                />
              </>
            }
            info={
              <>
                {/* ——— ПОЛНАЯ ИНФОРМАЦИЯ О ПЕРЕВОЗКЕ (ТН + заявка) ——— */}
                <SpreadSection title="Заявка и стоимость" icon={Wallet}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label={`Номер ${word}`}>
                      <span className="font-mono font-semibold">№&thinsp;{detail.number}</span>
                    </InfoField>
                    <InfoField label="Вид тендера">{MODE_META[detail.mode].label}</InfoField>
                    <InfoField label="Заказчик">{orDash(detail.customer)}</InfoField>
                    <InfoField label="Перевозчик">{orDash(detail.winnerName)}</InfoField>
                    <InfoField label="Стартовая ставка">
                      {detail.startRate > 0
                        ? <span className="tabular-nums">{rate(detail.startRate)}</span>
                        : orDash(null)}
                    </InfoField>
                    <InfoField label="Лучшая ставка">
                      {detail.bestRate != null
                        ? <span className="tabular-nums">{rate(detail.bestRate)}</span>
                        : orDash(null)}
                    </InfoField>
                    <InfoField label="Стоимость перевозки">
                      <span className="font-semibold tabular-nums">{amount.toLocaleString('ru-RU')} ₽</span>
                      <span className="ml-1 text-[11px] font-normal text-slate-400">ставка × вес</span>
                    </InfoField>
                    <InfoField label="Экономия против старта">
                      {saving > 0
                        ? <span className="font-semibold tabular-nums text-emerald-700">{saving.toLocaleString('ru-RU')} ₽</span>
                        : orDash(saving > 0 ? saving : null)}
                    </InfoField>
                    <InfoField label="Приём ставок до">
                      {detail.deadline ? orDash(fmtDateTime(detail.deadline)) : orDash(null)}
                    </InfoField>
                  </dl>
                </SpreadSection>

                <SpreadSection title="Маршрут и график" icon={RouteIcon}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                        <MapPin className="h-3 w-3" aria-hidden />Погрузка (точка А)
                      </div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{detail.fromPoint || '—'}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {fromInfo.known ? fromInfo.address : `адрес по данным заявки: ${detail.fromPoint}`}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {[detail.loadDate, detail.loadWindow].filter(Boolean).join(' · ') || 'срок не указан'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                        <MapPin className="h-3 w-3" aria-hidden />Выгрузка (точка Б)
                      </div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{detail.toPoint || '—'}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {toInfo.known ? toInfo.address : `адрес по данным заявки: ${detail.toPoint}`}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {[
                          detail.unloadDate && detail.unloadDate !== '—' ? detail.unloadDate : '',
                          detail.unloadWindow || '',
                        ].filter(Boolean).join(' · ') || 'срок не указан'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <WithTip tip={road ? 'Расстояние по автомобильным дорогам (OSRM)' : 'Пока считается по прямой — дорожное подставится автоматически'}>
                      <span tabIndex={0} className="flex items-baseline gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
                        <span className="text-[11px] text-slate-500">{road ? 'по маршруту' : 'по прямой'}</span>
                        <span className="text-sm font-semibold text-slate-900">{km != null ? `${road ? '' : '≈ '}${formatKm(km)}` : '—'}</span>
                      </span>
                    </WithTip>
                    <RouteButton from={detail.fromPoint} to={detail.toPoint} number={detail.number} />
                  </div>
                </SpreadSection>

                <SpreadSection title="Груз и транспорт" icon={Package}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Груз">{orDash(detail.cargo)}</InfoField>
                    <InfoField label="Категория груза">{orDash(detail.cargoCategory)}</InfoField>
                    <InfoField label="Вес груза">
                      <span className="tabular-nums">{num(detail.tonnage)} т</span>
                    </InfoField>
                    <InfoField label="Тип ТС (кузов)">{orDash(detail.truckType)}</InfoField>
                    <InfoField label="Исполнитель по заявке">
                      {detail.executorRole ? EXECUTOR_ROLE_LABEL[detail.executorRole] : 'По роли компании'}
                    </InfoField>
                    <InfoField label="Транспорт по заявке">
                      {TRANSPORT_OWNERSHIP_META[detail.transportOwnership].label}
                    </InfoField>
                  </dl>
                </SpreadSection>

                <SpreadSection title="Стороны перевозки (по ТН)" icon={Building2}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Грузоотправитель (погрузка)</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{detail.fromPoint || '—'}</div>
                      <div className="text-xs text-slate-500">{fromInfo.known ? fromInfo.address : 'адрес по данным заявки'}</div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Грузополучатель</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{orDash(detail.consigneeName)}</div>
                      <div className="text-xs text-slate-500">
                        {[
                          detail.consigneeInn ? `ИНН ${detail.consigneeInn}` : '',
                          detail.consigneeContact,
                          detail.consigneePhone,
                          detail.consigneeEmail,
                        ].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Заказчик перевозки</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{orDash(detail.customer)}</div>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Перевозчик</div>
                      <div className="text-sm font-medium leading-snug text-slate-900">{orDash(detail.winnerName)}</div>
                    </div>
                  </div>
                </SpreadSection>

                {detail.bids.length > 0 && (
                  <SpreadSection title="Ставки перевозчиков" icon={Gavel}>
                    <BidsList bids={detail.bids} />
                  </SpreadSection>
                )}

                <SpreadSection title="Комментарий — увидит водитель" icon={MessageSquareText}>
                  {detail.comment ? (
                    <div className="rounded-lg border border-sky-100 bg-sky-50/60 p-2.5 text-sm leading-relaxed text-slate-700">
                      {detail.comment}
                      <div className="mt-1 text-[11px] text-sky-700">
                        комментарий передаётся перевозчику и водителю по заявке
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-slate-400">Комментарий не задан — водитель получит только маршрут и груз</div>
                  )}
                  {detail.verifyComment && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm leading-relaxed text-slate-700">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Комментарий сверки · </span>
                      {detail.verifyComment}
                    </div>
                  )}
                </SpreadSection>

                <SpreadSection title="Документы и допуск" icon={FileCheck2}>
                  <PermitDots r={detail} />
                  {detail.files.length > 0 ? (
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Обмен документами ({detail.files.length})</div>
                      <FilesList files={detail.files} />
                    </div>
                  ) : (
                    <div className="text-sm text-slate-400">Обмена документами не было</div>
                  )}
                  {detail.documents.length > 0 && (
                    <div>
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Вложения ({detail.documents.length})</div>
                      <div className="flex flex-wrap gap-2">
                        {detail.documents.map((d) => (
                          <a
                            key={d.id}
                            href={d.url}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-200 hover:text-blue-700"
                          >
                            {d.fileName}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </SpreadSection>

                <SpreadSection title="Служебное" icon={CalendarDays}>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                    <InfoField label="Создатель">{orDash(detail.createdBy)}</InfoField>
                    <InfoField label="Создана">{orDash(fmtDateTime(detail.createdAt))}</InfoField>
                    <InfoField label="Обновлена">{orDash(fmtDateTime(detail.updatedAt))}</InfoField>
                    <InfoField label="Стадия площадки">
                      {REQUEST_STATUS_META[detail.status]?.label ?? detail.status}
                    </InfoField>
                  </dl>
                </SpreadSection>
              </>
            }
            map={
              <div className="flex h-full flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <MapPin className="h-3.5 w-3.5" aria-hidden />
                    Маршрут {word} на карте
                  </span>
                  <span className="text-xs text-slate-400">
                    {routeMap.points.length > 0 ? 'погрузка и выгрузка' : 'координаты неизвестны'}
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

      {/* ——— СТАТУСЫ: позвоночник единой системы (как в «АЭМЗ ПОТОК СТАТУСЫ») ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ListTree className="h-4 w-4 text-slate-400" aria-hidden />
            Статусы
            <span className="font-normal text-xs text-slate-400">
              единая система · ветка привлечённого транспорта
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <UnifiedSpine code={code} track="attracted" />
          {detail.status === 'QUARANTINE' && (
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">
              <span className="font-medium">Карантин: работа приостановлена. </span>
              {detail.quarantineReason ?? 'Причина не указана'}
              <div className="mt-1 text-[11px] text-orange-700/80">
                {detail.quarantinedBy ? `${detail.quarantinedBy} · ` : ''}
                {detail.quarantinedAt ? fmtDateTime(detail.quarantinedAt) : ''}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ——— ОКНО ЛОГОВ: все изменения по заявке, новые записи сверху ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-slate-400" aria-hidden />
            Логи
            <span className="font-normal text-xs text-slate-400">все изменения по {wordD} · новые сверху</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CardLogsWindow
            entries={logEntries}
            emptyText="Логов пока нет — записи появятся с первым изменением заявки"
          />
        </CardContent>
      </Card>

      {footer}
    </div>
  )
}
