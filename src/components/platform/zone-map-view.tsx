'use client'

/**
 * Карта зон заказов (Leaflet + OpenStreetMap) — вид «Карта заказов» контура
 * собственного транспорта.
 *
 * На карте — ТОЧКИ погрузок (маршруты пока не строим): база АЭМЗ в Абинске,
 * текущие заказы парка и заявки АЭМЗ потока (из 1С), и, по кнопке, слой
 * «старые заказы» — временный перенос истории погрузок из выгрузки 1С.
 * Маркеры красятся зонами (федеральные округа) — так видно, куда и что
 * катается парк. Модуль подключается через next/dynamic с ssr:false —
 * Leaflet работает только в браузере; тайлы идут через прокси
 * /api/map-tile (см. delivery-map.tsx).
 */

import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MapCredit } from '@/components/platform/delivery-map'

export interface ZoneMarker {
  id: string
  lat: number
  lng: number
  /** подпись маркера («Челябинск», «База АЭМЗ») */
  label: string
  color: string
  /** число в кружке маркера (погрузки/заказы) */
  count: number
  /** значок вместо числа (база — «» */
  icon?: string
  /** горизонтальный сдвиг кружка в пикселях: в городе несколько ролей —
   * маркеры раскладываются рядом, чтобы цвета читались без смешивания */
  dx?: number
  /** мигающий маркер (точки выбранной заявки): кружок пульсирует */
  blink?: boolean
  /** заголовок карточки маркера */
  title: string
  /** подпись под заголовком («Юг · 4 погрузки») */
  subtitle?: string
  /** строки карточки: даты погрузок, номера заказов и т.п. */
  rows?: string[]
  /** строка-подводка в конце карточки (примечание) */
  note?: string
}

/** Экранирование HTML в подписях маркеров */
function esc(v: string): string {
  return v.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  )
}

/** Карточка маркера: заголовок, подпись, строки (до 12) и примечание */
function popupHtml(m: ZoneMarker): string {
  const shown = m.rows?.slice(0, 12) ?? []
  const rest = (m.rows?.length ?? 0) - shown.length
  const rows = shown
    .map((r) => `<li style="font-size:12px;color:#0f172a">${esc(r)}</li>`)
    .join('')
  const more = rest > 0 ? `<li style="font-size:11px;color:#64748b">и ещё ${rest}…</li>` : ''
  return (
    `<div style="min-width:210px">` +
    `<div style="font-size:14px;font-weight:700;color:#0f172a">${esc(m.title)}</div>` +
    (m.subtitle ? `<div style="font-size:11px;color:#475569;margin-top:2px">${esc(m.subtitle)}</div>` : '') +
    (shown.length > 0
      ? `<ul style="list-style:none;display:flex;flex-direction:column;gap:3px;margin:6px 0 0;padding:6px 0 0;border-top:1px solid #e2e8f0">${rows}${more}</ul>`
      : '') +
    (m.note ? `<div style="margin-top:5px;font-size:11px;color:#94a3b8">${esc(m.note)}</div>` : '') +
    `</div>`
  )
}

export default function ZoneMapView({ markers }: { markers: ZoneMarker[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)

  // стабильная подпись набора маркеров: без изменений маркеры не перерисовываются
  const signature = markers.map((m) => `${m.id}:${m.count}:${m.dx ?? 0}:${m.blink ? 1 : 0}:${m.color}`).join('|')

  // инициализация карты — один раз на монтирование (как в delivery-map)
  useEffect(() => {
    const el = containerRef.current
    if (!el || mapRef.current) return
    const map = L.map(el, { center: [47.5, 41.0], zoom: 5, attributionControl: false })
    L.tileLayer('/api/map-tile/{z}/{x}/{y}.png', { maxZoom: 18 }).addTo(map)
    new MapCredit({ position: 'bottomright' }).addTo(map)
    layerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      layerRef.current = null
    }
  }, [])

  // маркеры точек — перестраиваются при смене состава слоёв (кнопка «старые заказы»)
  useEffect(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return
    layer.clearLayers()
    const bounds = L.latLngBounds([])
    for (const m of markers) {
      const size = m.blink ? 32 : m.icon ? 34 : 30
      const label = m.icon ?? String(m.count)
      const fontSize = m.icon ? '16px' : '13px'
      const circleStyle =
        `display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;` +
        `border-radius:9999px;background:${m.color};color:#fff;font-size:${fontSize};` +
        `font-weight:700;line-height:1;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.45)` +
        (m.dx ? `;transform:translateX(${m.dx}px)` : '')
      // мигающая точка заявки: кружок + расходящееся кольцо того же цвета роли
      const html = m.blink
        ? `<div style="position:relative;display:flex;align-items:center;justify-content:center;` +
          `width:${size + 16}px;height:${size + 16}px">` +
          `<span class="intake-pin-ring" style="position:absolute;inset:0;border-radius:9999px;` +
          `border:3px solid ${m.color}"></span>` +
          `<span class="intake-pin-blink" style="${circleStyle}">${esc(label)}</span>` +
          `</div>`
        : `<span style="${circleStyle}">${esc(label)}</span>`
      const box = m.blink ? size + 16 : size
      const icon = L.divIcon({
        className: 'zone-map-pin',
        html,
        iconSize: [box, box],
        iconAnchor: [box / 2, box / 2],
        popupAnchor: [0, -box / 2 - 2],
      })
      const marker = L.marker([m.lat, m.lng], { icon, title: m.label }).addTo(layer)
      marker.bindPopup(popupHtml(m), { maxWidth: 320 })
      bounds.extend([m.lat, m.lng])
    }
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.25), { maxZoom: 8 })
    // маркеры читаются по signature — сами координаты стабильны
  }, [signature])

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      role="application"
      aria-label="Карта зон заказов"
    />
  )
}
