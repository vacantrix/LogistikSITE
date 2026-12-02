'use client'

/**
 * Фото водителя для карточек контура собственного транспорта: «там, где есть
 * водитель и на платформе есть его фото, карточка открывается с фото».
 *
 * Фото берётся из единых «Справочников» платформы (Task 54 — документы записи
 * водителя): предпочитается страница паспорта с фотографией, остальное —
 * первым загруженным документом. Файл отдаёт /api/files/directory/<id> c токеном
 * в query (secureFileUrl). Фото нет — аккуратная заглушка с инициалами,
 * карточка остаётся рабочей.
 *
 * Клик по фото открывает крупный просмотр (модальное окно), клик по заглушке —
 * ничего: фото не загружено.
 */
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { api, secureFileUrl } from '@/lib/api'
import type { DirectoryPhotoDTO } from '@/lib/types'

/** Инициалы для заглушки: «Гончаров Виктор Ильич» → «ГИ» */
function initialsOf(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const fam = words[0][0] ?? '?'
  const im = words[1]?.[0] ?? ''
  return (fam + im).toUpperCase()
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

/**
 * Фото водителя в карточке: узкий вертикальный снимок слева от данных.
 * size — 'md' (карточка объекта мониторинга, 96px) и 'sm' (строка в карточке
 * рейса/заказа, 56px). title — подпись под фото не выводится, чтобы не
 * разъезжать вёрстку; источник фото виден в тултипе.
 */
export function DriverPhoto({
  driverId,
  fullName,
  size = 'md',
}: {
  driverId?: string | null
  fullName: string
  size?: 'md' | 'sm'
}) {
  const { photo, loading } = useDriverPhoto(driverId)
  const [open, setOpen] = useState(false)

  if (!driverId) return null

  const dim = size === 'md' ? 'h-24 w-[72px]' : 'h-14 w-[42px]'
  const initialsCls = size === 'md' ? 'text-xl' : 'text-sm'

  if (loading) {
    return <div className={`${dim} shrink-0 animate-pulse rounded-lg bg-slate-100`} aria-label="Загружаем фото водителя" />
  }

  if (!photo) {
    return (
      <div
        className={`${dim} flex shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 font-bold text-slate-400 ${initialsCls}`}
        title="Фото водителя не загружено — загрузите документ в «Справочниках»"
        aria-label={`Фото водителя ${fullName} не загружено`}
      >
        {initialsOf(fullName)}
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${dim} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300`}
        title={`${fullName} — ${photo.label} (клик: увеличить)`}
        aria-label={`Фото водителя ${fullName}: открыть крупно`}
      >
        {/* <img> — файл из API (/api/files), не статический ассет Next */}
        <img
          src={secureFileUrl(photo.url)}
          alt={`Фото водителя ${fullName}`}
          className="h-full w-full object-cover"
        />
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-900/70 to-transparent px-1 pt-2 pb-0.5 text-[8px] font-semibold leading-none text-white opacity-0 transition-opacity group-hover:opacity-100">
          увеличить
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md border-slate-200 p-0" aria-describedby={undefined}>
          <DialogTitle className="px-4 pt-4 text-sm font-bold text-slate-800">
            {fullName}
            <span className="ml-2 font-normal text-slate-400">{photo.label}</span>
          </DialogTitle>
          <div className="max-h-[70vh] overflow-auto bg-slate-100 p-3">
            {/* <img> — файл из API (/api/files), не статический ассет Next */}
            <img
              src={secureFileUrl(photo.url)}
              alt={`Фото водителя ${fullName} (${photo.label})`}
              className="mx-auto max-h-[62vh] w-auto rounded-lg border border-slate-200 bg-white object-contain"
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
