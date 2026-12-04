'use client'

/**
 * Маршрут рейса: полные адреса погрузки и выгрузки + построение маршрута.
 *
 * RoutePointsInline — компактная пара точек (таблица площадки, карточки
 * заявок, диалоги); RouteButton — кнопка, открывающая диалог.
 *
 * Диалог — раскладка «по экрану» (не комком в центре): слева колонка точек
 * (погрузка, выгрузка, расстояние по дорогам, переход в Яндекс.Карты), справа
 * карта маршрута во всю высоту — точки «П»/«В» и дуга между ними. Карта —
 * PointsMiniMap (тот же вид карты, что в карточках контура), координаты —
 * resolveGeoPoint по справочникам платформы.
 */
import { useState, type ComponentProps } from 'react'
import { ArrowDown, ExternalLink, MapPin, Navigation2, Route as RouteIcon, Warehouse } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { pointInfo, routeMapUrl } from '@/lib/points'
import { resolveGeoPoint } from '@/lib/geo-point'
import { useRoadDistance } from '@/lib/use-road-distance'
import { PointsMiniMap, type MiniFlowSpec, type MiniPoint } from '@/components/platform/points-mini-map'

/** Компактная пара точек маршрута: строгая вертикальная сетка — иконки в
 *  фиксированной колонке, названия и адреса — строго друг под другом,
 *  независимо от длины текста. Погрузка сверху, выгрузка под ней. */
export function RoutePointsInline({ from, to, className }: { from: string; to: string; className?: string }) {
  const a = pointInfo(from)
  const b = pointInfo(to)
  const FromIcon = a.icon
  const ToIcon = b.icon
  return (
    <div className={`min-w-0 ${className ?? ''}`}>
      <div className="grid grid-cols-[0.875rem_1fr] items-start gap-x-2 gap-y-1.5">
        {/* Погрузка */}
        <span className="flex h-3.5 items-center" aria-hidden>
          <FromIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        </span>
        <div className="min-w-0">
          <div className="break-words text-[13px] font-medium leading-tight text-slate-800">{a.short}</div>
          <div className="line-clamp-2 text-[11px] leading-snug text-muted-foreground" title={a.address}>{a.address}</div>
        </div>
        {/* Выгрузка */}
        <span className="flex h-3.5 items-center" aria-hidden>
          <ToIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        </span>
        <div className="min-w-0">
          <div className="break-words text-[13px] font-medium leading-tight text-slate-800">{b.short}</div>
          <div className="line-clamp-2 text-[11px] leading-snug text-muted-foreground" title={b.address}>{b.address}</div>
        </div>
      </div>
    </div>
  )
}

type ButtonVariant = ComponentProps<typeof Button>['variant']
type ButtonSize = ComponentProps<typeof Button>['size']

/** Точка маршрута в левой колонке диалога: фигура-кружок, роль, название и адрес */
function RoutePointCard({
  role, name, address, icon: Icon, tone, note,
}: {
  role: string
  name: string
  address: string
  icon: typeof Warehouse
  tone: string
  note?: string
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white ${tone}`} aria-hidden>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{role}</div>
          <div className="mt-0.5 break-words text-sm font-semibold text-slate-900">{name}</div>
          <div className="mt-0.5 break-words text-sm text-slate-600">{address}</div>
          {note && <div className="mt-1.5 text-xs leading-snug text-slate-500">{note}</div>}
        </div>
      </div>
    </section>
  )
}

/** Карта маршрута диалога: точки «П»/«В» + дуга; пункты без координат — подпись */
function RouteDialogMap({ from, to }: { from: string; to: string }) {
  const aGeo = resolveGeoPoint(from)
  const bGeo = resolveGeoPoint(to)
  const points: MiniPoint[] = []
  const missing: string[] = []
  if (aGeo) {
    points.push({
      id: 'route-from', lat: aGeo.lat, lng: aGeo.lng, label: aGeo.label,
      color: '#2563eb', icon: 'П', title: aGeo.label, subtitle: 'точка погрузки',
      rows: ['точка погрузки рейса'],
    })
  } else missing.push(from)
  if (bGeo) {
    points.push({
      id: 'route-to', lat: bGeo.lat, lng: bGeo.lng, label: bGeo.label,
      color: '#059669', icon: 'В', title: bGeo.label, subtitle: 'точка выгрузки',
      rows: ['точка выгрузки рейса'],
    })
  } else missing.push(to)
  const flows: MiniFlowSpec[] = points.length === 2
    ? [{ id: 'route-flow', fromId: 'route-from', toId: 'route-to', color: '#7c3aed', count: 1, title: 'маршрут рейса: погрузка → выгрузка' }]
    : []
  return <PointsMiniMap points={points} flows={flows} missing={missing} height="fill" />
}

/** Тело диалога — живёт отдельным компонентом: хук дорожного расстояния
 *  считается только при открытом диалоге (монтируется вместе с контентом). */
function RouteDialogBody({ from, to, number }: { from: string; to: string; number?: string }) {
  const a = pointInfo(from)
  const b = pointInfo(to)
  const { km } = useRoadDistance(from, to)
  return (
    <DialogContent fullscreen>
      <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
        <DialogTitle className="flex items-center gap-2">
          <RouteIcon className="h-4 w-4 text-slate-400" aria-hidden />
          Маршрут рейса{number ? ` ${number}` : ''}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {b.known
            ? 'Полные адреса погрузки и выгрузки, карта маршрута и переход в Яндекс.Карты.'
            : 'Адрес погрузки указан точно — маршрут можно продолжить в Яндекс.Картах.'}
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {/* раскладка «по экрану»: слева колонка точек, справа карта во всю
            высоту — данные раскиданы, а не комком в центре */}
        <div className="grid h-full min-h-[420px] gap-4 xl:grid-cols-[minmax(300px,400px)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <RoutePointCard
              role="Погрузка" name={a.name} address={a.address}
              icon={Warehouse} tone="bg-blue-600"
            />
            <div className="flex items-center justify-center text-slate-300" aria-hidden>
              <ArrowDown className="h-4 w-4" />
            </div>
            <RoutePointCard
              role="Выгрузка" name={b.name} address={b.address}
              icon={Navigation2} tone="bg-emerald-600"
              note={!b.known ? 'Точный адрес — в комплекте документов заявки; на карте маршрут строится от точки погрузки.' : undefined}
            />
            {km != null && (
              <div className="flex items-center justify-center gap-1.5 text-sm text-slate-600">
                <RouteIcon className="h-4 w-4 text-slate-400" aria-hidden />
                ~{km.toLocaleString('ru-RU')} км по дорогам
              </div>
            )}
            <Button asChild className="mt-1 w-full gap-2">
              <a href={routeMapUrl(from, to)} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden />
                {b.known ? 'Построить маршрут в Яндекс.Картах' : 'Открыть точку погрузки в Яндекс.Картах'}
              </a>
            </Button>
          </div>
          <div className="min-h-[320px] min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
            <RouteDialogMap from={from} to={to} />
          </div>
        </div>
      </div>
    </DialogContent>
  )
}

/**
 * Кнопка «Маршрут»: диалог с полными адресами погрузки/выгрузки, картой
 * маршрута и переходом в Яндекс.Карты.
 */
export function RouteButton({
  from,
  to,
  number,
  label = 'Маршрут',
  variant = 'outline',
  size = 'sm',
  className,
}: {
  from: string
  to: string
  number?: string
  label?: string
  variant?: ButtonVariant
  size?: ButtonSize
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant={variant}
          size={size}
          className={`gap-1.5 ${className ?? ''}`}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Построить маршрут${number ? ` по заявке ${number}` : ''}`}
        >
          <MapPin className="h-4 w-4" aria-hidden />
          {label}
        </Button>
      </DialogTrigger>
      {open && <RouteDialogBody from={from} to={to} number={number} />}
    </Dialog>
  )
}
