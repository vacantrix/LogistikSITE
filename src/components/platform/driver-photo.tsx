'use client'

/**
 * Фото водителя для карточек раздела собственного транспорта: «там, где есть
 * водитель и на платформе есть его фото, карточка открывается с фото».
 *
 * Фото берётся из единых «Справочников» платформы (Task 54 — документы записи
 * водителя): предпочитается страница паспорта с фотографией, остальное —
 * первым загруженным документом. Файл отдаёт /api/files/directory/<id> c токеном
 * в query (secureFileUrl). Фото нет — аккуратная заглушка с инициалами,
 * карточка остаётся рабочей.
 *
 * Размеры: 'lg' — паспортный блок карточки-окна (новая раскладка «по экрану»),
 * 'md' — карточка объекта мониторинга, 'sm' — строка в карточке рейса/заказа.
 *
 * Клик по фото открывает крупный просмотр с ПРИБЛИЖЕНИЕМ: колесо мыши — зум,
 * перетаскивание — сдвиг, двойной клик — 1× ↔ 2,5×, кнопки +/−/«1:1» в панели.
 * Клик по заглушке — ничего: фото не загружено.
 */
import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { api, secureFileUrl } from '@/lib/api'
import type { DirectoryPhotoDTO } from '@/lib/types'
import { Minus, Plus, Maximize, ZoomIn } from 'lucide-react'

/** Сгенерированные фото водителей (public/drivers) — визуализация карточек,
 *  пока в «Справочниках» не загружен настоящий документ: каждому водителю
 *  стабильно достаётся своё фото по хешу id. 3 сгенерированных портрета. */
const GENERATED_DRIVER_PHOTOS = ['/drivers/driver-1.jpg', '/drivers/driver-2.jpg', '/drivers/driver-3.jpg']

/** Стабильный индекс сгенерированного фото по id водителя (одинаков в каждом месте) */
function generatedDriverPhoto(driverId: string): string {
  let h = 0
  for (let i = 0; i < driverId.length; i++) h = (h * 31 + driverId.charCodeAt(i)) >>> 0
  return GENERATED_DRIVER_PHOTOS[h % GENERATED_DRIVER_PHOTOS.length]
}

/** Загруженное фото водителя: страница с фотографией предпочтительнее */
export function useDriverPhoto(driverId?: string | null): {
  photo: DirectoryPhotoDTO | null
  loading: boolean
} {
  const [photo, setPhoto] = useState<DirectoryPhotoDTO | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!driverId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing the photo when there is no driver
      setPhoto(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setPhoto(null)
    api
      .directoryPhotos('driver', driverId)
      .then((res) => {
        if (cancelled) return
        const list = res.photos
        // страница паспорта с фото — основной вариант; «регистрация» — не она
        const best =
          list.find((p) => /фото/i.test(p.label) && !/регистрац/i.test(p.label)) ?? list[0] ?? null
        setPhoto(best)
      })
      .catch(() => {
        if (!cancelled) setPhoto(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [driverId])

  return { photo, loading }
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8

/**
 * Фото водителя в карточке. size — 'lg' (паспортный блок раскладки «по
 * экрану»), 'md' (карточка мониторинга, 96px), 'sm' (строка карточки, 56px).
 * title — подпись под фото не выводится, чтобы не разъезжать вёрстку;
 * источник фото виден в тултипе.
 */
export function DriverPhoto({
  driverId,
  fullName,
  size = 'md',
}: {
  driverId?: string | null
  fullName: string
  size?: 'sm' | 'md' | 'lg'
}) {
  const { photo, loading } = useDriverPhoto(driverId)
  const [open, setOpen] = useState(false)

  if (!driverId) return null

  const dim =
    size === 'lg' ? 'h-60 w-44' : size === 'md' ? 'h-24 w-[72px]' : 'h-14 w-[42px]'

  if (loading) {
    return <div className={`${dim} shrink-0 animate-pulse rounded-lg bg-slate-100`} aria-label="Загружаем фото водителя" />
  }

  if (!photo) {
    // сгенерированное фото (public/drivers): паспортные снимки для визуализации —
    // настоящий документ из «Справочников» всегда важнее и заменяет его
    const src = generatedDriverPhoto(driverId)
    return (
      <>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${dim} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300`}
          title={`${fullName} — сгенерированное фото (загрузите документ в «Справочниках», чтобы заменить)`}
          aria-label={`Фото водителя ${fullName}: открыть крупно с приближением`}
        >
          {/* <img> — статический ассет Next (public), не API-файл */}
          <img
            src={src}
            alt={`Фото водителя ${fullName}`}
            className="h-full w-full object-cover"
          />
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-gradient-to-t from-slate-900/70 to-transparent px-1 pt-2 pb-0.5 text-[8px] font-semibold leading-none text-white opacity-0 transition-opacity group-hover:opacity-100">
            <ZoomIn className="h-2.5 w-2.5" aria-hidden />
            увеличить
          </span>
        </button>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-2xl border-slate-200 p-0" aria-describedby={undefined}>
            <DialogTitle className="px-4 pt-4 text-sm font-bold text-slate-800">
              {fullName}
              <span className="ml-2 font-normal text-slate-400">сгенерированное фото</span>
            </DialogTitle>
            <PhotoZoomViewer
              src={src}
              alt={`Фото водителя ${fullName} (сгенерированное)`}
            />
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${dim} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300`}
        title={`${fullName} — ${photo.label} (клик: открыть и приблизить)`}
        aria-label={`Фото водителя ${fullName}: открыть крупно с приближением`}
      >
        {/* <img> — файл из API (/api/files), не статический ассет Next */}
        <img
          src={secureFileUrl(photo.url)}
          alt={`Фото водителя ${fullName}`}
          className="h-full w-full object-cover"
        />
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-gradient-to-t from-slate-900/70 to-transparent px-1 pt-2 pb-0.5 text-[8px] font-semibold leading-none text-white opacity-0 transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-2.5 w-2.5" aria-hidden />
          увеличить
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl border-slate-200 p-0" aria-describedby={undefined}>
          <DialogTitle className="px-4 pt-4 text-sm font-bold text-slate-800">
            {fullName}
            <span className="ml-2 font-normal text-slate-400">{photo.label}</span>
          </DialogTitle>
          <PhotoZoomViewer
            src={secureFileUrl(photo.url)}
            alt={`Фото водителя ${fullName} (${photo.label})`}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * Просмотр фото с приближением: колесо мыши — зум (1×–8×),
 * перетаскивание — сдвиг, двойной клик — 1× ↔ 2,5×, панель +/−/«1:1».
 * Открыли фото — можно прочитать реквизиты, не открывая «Справочники».
 *
 * Общий для фото водителя (паспорт) и фото техники (тягач/прицеп):
 * экспортируется для unit-photo.tsx.
 */
export function PhotoZoomViewer({ src, alt }: { src: string; alt: string }) {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const areaRef = useRef<HTMLDivElement | null>(null)

  // сброс при каждом открытии
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- сброс масштаба и положения при смене фото
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [src])

  const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

  const applyZoom = (next: number) => {
    const z = clampZoom(next)
    setZoom(z)
    if (z === MIN_ZOOM) setPan({ x: 0, y: 0 })
  }

  // колесо мыши — не-пассивный слушатель, чтобы гасить прокрутку страницы
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      applyZoom(zoom * (e.deltaY < 0 ? 1.2 : 1 / 1.2))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom])

  const onPointerDown = (e: React.PointerEvent) => {
    if (zoom <= MIN_ZOOM) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { px: e.clientX, py: e.clientY, x: pan.x, y: pan.y }
    setDragging(true)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    setPan({ x: d.x + (e.clientX - d.px), y: d.y + (e.clientY - d.py) })
  }
  const onPointerUp = (e: React.PointerEvent) => {
    dragRef.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const cursor = zoom > MIN_ZOOM ? (dragging ? 'grabbing' : 'grab') : 'zoom-in'

  return (
    <div className="p-3 pt-1">
      <div
        ref={areaRef}
        className="relative flex h-[68vh] touch-none select-none items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => applyZoom(zoom > 1.01 ? MIN_ZOOM : 2.5)}
        style={{ cursor }}
      >
        {/* <img> — файл из API (/api/files), не статический ассет Next */}
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="max-h-full max-w-full object-contain will-change-transform"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        />
        {zoom <= MIN_ZOOM && (
          <span className="pointer-events-none absolute bottom-2 right-3 rounded bg-slate-900/50 px-2 py-0.5 text-[10px] font-medium text-white">
            колесо мыши — приблизить · двойной клик — 2,5×
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={zoom <= MIN_ZOOM} onClick={() => applyZoom(zoom / 1.35)} aria-label="Уменьшить" title="Уменьшить">
          <Minus className="h-4 w-4" aria-hidden />
        </Button>
        <span className="w-14 text-center font-mono text-xs tabular-nums text-slate-600" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={zoom >= MAX_ZOOM} onClick={() => applyZoom(zoom * 1.35)} aria-label="Приблизить" title="Приблизить">
          <Plus className="h-4 w-4" aria-hidden />
        </Button>
        <Button size="sm" variant="outline" className="h-8" disabled={zoom <= MIN_ZOOM} onClick={() => applyZoom(MIN_ZOOM)} title="Сбросить масштаб и положение">
          <Maximize className="mr-1 h-3.5 w-3.5" aria-hidden />1:1
        </Button>
        <span className="ml-auto hidden text-[11px] text-slate-400 sm:inline">перетащите, чтобы рассмотреть</span>
      </div>
    </div>
  )
}
