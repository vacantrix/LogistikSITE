'use client'

/**
 * ФОТО ТЕХНИКИ (тягач / прицеп) для карточек-окон — «связка» как у водителя.
 *
 * Директива карточки заказа: «слева фото водителя, тягач и прицеп; с тягачом
 * и прицепом тоже сделать связку, чтобы показывались фотографии из базы».
 * Фото берётся из единых «Справочников» платформы (Task 54 — документы записи
 * техники): предпочитается СТС (фото машины на документе), остальное —
 * первым загруженным документом. Файл отдаёт /api/files/directory/<id>
 * (secureFileUrl). Документа нет — аккуратная заглушка с иконкой техники:
 * карточка остаётся рабочей, глаз видит, куда встанет фото.
 *
 * Клик по фото — крупный просмотр с приближением (PhotoZoomViewer, общий
 * с фото водителя: колесо мыши — зум, перетаскивание — сдвиг).
 */
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { api, secureFileUrl } from '@/lib/api'
import type { DirectoryPhotoDTO } from '@/lib/types'
import { Container, ImageOff, Tractor, ZoomIn } from 'lucide-react'
import { PhotoZoomViewer } from '@/components/platform/driver-photo'

export type UnitKind = 'truck' | 'trailer'

const KIND_PLACEHOLDER_ICON = { truck: Tractor, trailer: Container } as const
const KIND_WORD = { truck: 'тягача', trailer: 'прицепа' } as const

/** Фото записи техники из «Справочников»: СТС предпочтительнее, далее — первый документ */
export function useUnitPhoto(kind: UnitKind | null, id?: string | null): {
  photo: DirectoryPhotoDTO | null
  loading: boolean
} {
  const [photo, setPhoto] = useState<DirectoryPhotoDTO | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!kind || !id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing the photo when there is no unit
      setPhoto(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setPhoto(null)
    api
      .directoryPhotos(kind, id)
      .then((res) => {
        if (cancelled) return
        const list = res.photos
        const best = list.find((p) => /стс/i.test(p.label)) ?? list[0] ?? null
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
  }, [kind, id])

  return { photo, loading }
}

/**
 * Фото тягача/прицепа в карточке. size — 'lg' (панель состава карточки-окна),
 * 'md' (строка/диалог). Документа нет — заглушка с иконкой техники.
 */
export function UnitPhoto({
  kind,
  id,
  title,
  size = 'lg',
}: {
  kind: UnitKind
  id?: string | null
  /** подпись: марка и номер — показывается в крупном просмотре */
  title: string
  size?: 'sm' | 'md' | 'lg'
}) {
  const { photo, loading } = useUnitPhoto(id ? kind : null, id)
  const [open, setOpen] = useState(false)
  const Icon = KIND_PLACEHOLDER_ICON[kind]

  if (!id) return null

  const dim =
    size === 'lg' ? 'h-24 w-36' : size === 'md' ? 'h-20 w-28' : 'h-14 w-20'

  if (loading) {
    return <div className={`${dim} shrink-0 animate-pulse rounded-lg bg-slate-100`} aria-label={`Загружаем фото ${KIND_WORD[kind]}`} />
  }

  if (!photo) {
    return (
      <>
        <button
          type="button"
          disabled
          title={`${title} — фото ${KIND_WORD[kind]} не загружено (добавьте документ в «Справочниках»)`}
          aria-label={`Фото ${KIND_WORD[kind]} ${title}: не загружено`}
          className={`${dim} grid shrink-0 place-items-center rounded-lg border border-dashed border-slate-200 bg-slate-50/70`}
        >
          <span className="flex flex-col items-center gap-1 text-slate-300">
            <Icon className="h-7 w-7" aria-hidden />
            <span className="flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wide">
              <ImageOff className="h-3 w-3" aria-hidden />нет фото
            </span>
          </span>
        </button>
      </>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${dim} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300`}
        title={`${title} — ${photo.label} (клик: открыть и приблизить)`}
        aria-label={`Фото ${KIND_WORD[kind]} ${title}: открыть крупно с приближением`}
      >
        {/* <img> — файл из API (/api/files), не статический ассет Next */}
        <img
          src={secureFileUrl(photo.url)}
          alt={`Фото ${KIND_WORD[kind]} ${title}`}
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
            {title}
            <span className="ml-2 font-normal text-slate-400">{photo.label}</span>
          </DialogTitle>
          <PhotoZoomViewer
            src={secureFileUrl(photo.url)}
            alt={`Фото ${KIND_WORD[kind]} ${title} (${photo.label})`}
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
