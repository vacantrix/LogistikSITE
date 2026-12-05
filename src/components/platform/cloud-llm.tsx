'use client'

/**
 * Раздел «Облачная LLM» (администрация) — в «Функциях платформы»: права нейросети
 * ИИ-помощника и состояние облачного движка. Рядом с PaddleOCR (локальное
 * распознавание документов на серверах АЭМЗ) обе нейросети платформы
 * настраиваются в одном меню функций. Здесь:
 *   1) состояние облачного движка: настроены ли ключи, модель, область доступа;
 *   2) матрица прав нейросети ИИ-помощника — те же режимы, что в разделе «Права»
 *      чата: правка действует сразу для следующих вопросов (промпт и контекст
 *      собираются по новой матрице), смена фиксируется в журнале нейросети.
 *
 * Права «Заявки, рейсы, ЭДО, Диадок» и «Персональные данные» зашиты в платформу
 * и не редактируются (безопасность). Доступ к самому ИИ-помощнику выдаётся
 * правом «ИИ-помощник» в «Профилях и доступах» — контур логистов.
 */
import { useCallback, useEffect, useState } from 'react'
import { Ban, CloudCog, Eye, KeyRound, Lock, PenLine, ShieldCheck } from 'lucide-react'
import {
  ErrorBlock, LoadingBlock, NoticeLine, SectionHeader, StatusDot, useLiveTab, type TabProps,
} from '@/components/platform/common'
import { aiFetch } from '@/components/platform/ai-shared'
import { AI_RIGHT_MODE_LABELS, type AiRight, type AiRightMode } from '@/lib/ai/rights'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'

const RIGHT_ICON: Record<AiRightMode, typeof Ban> = {
  write: PenLine, 'read-partial': Eye, denied: Ban,
}
const RIGHT_BADGE: Record<AiRightMode, string> = {
  write: 'bg-emerald-100 text-emerald-800',
  'read-partial': 'bg-amber-100 text-amber-800',
  denied: 'bg-red-100 text-red-800',
}

/** Состояние облачного движка из /api/ai/rights (gigachatConnectionInfo) */
interface EngineInfo {
  configured: boolean
  model: string
  scope: string
}

/** Плитка состояния движка — единая анатомия плиток платформы */
function EngineTile({ Icon, label, children }: {
  Icon: typeof CloudCog
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
        <Icon className="h-3.5 w-3.5 text-slate-400" aria-hidden />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 min-w-0 truncate text-sm font-bold text-slate-900">{children}</div>
    </div>
  )
}

export default function CloudLlmTab({ liveTick }: TabProps) {
  const { toast } = useToast()
  const [rights, setRights] = useState<AiRight[] | null>(null)
  const [lockedRights, setLockedRights] = useState<string[]>([])
  const [engine, setEngine] = useState<EngineInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await aiFetch('/api/ai/rights')
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setRights(json.rights as AiRight[])
      setLockedRights(Array.isArray(json.locked) ? (json.locked as string[]) : [])
      setEngine(json.engine ?? null)
    } catch (e) {
      // тихое автообновление не сносит матрицу: прежние права остаются, ошибка — строкой
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // живое окно: матрица прав и состояние движка обновляются сами — общий «пульс»
  // платформы и страховочный интервал; переключатели не сбрасываются
  useLiveTab(load, liveTick, 30_000)

  const changeRight = useCallback(async (right: AiRight, mode: AiRightMode) => {
    setSavingKey(right.key)
    try {
      const res = await aiFetch('/api/ai/rights', { method: 'PUT', body: JSON.stringify({ key: right.key, mode }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`)
      setRights(json.rights as AiRight[])
      toast({
        title: 'Право обновлено',
        description: `«${right.title}» → ${AI_RIGHT_MODE_LABELS[mode]}. Матрица действует для следующих вопросов.`,
      })
    } catch (e) {
      toast({ title: 'Право не сохранено', description: e instanceof Error ? e.message : String(e), variant: 'destructive' })
    } finally {
      setSavingKey(null)
    }
  }, [toast])

  return (
    <div>
      <SectionHeader
        title="Облачная LLM"
        eyebrow="Функции платформы"
        tone="amber"
        desc="Права нейросети ИИ-помощника и состояние облачного движка GigaChat (Сбер). Локальное распознавание документов — в разделе «PaddleOCR»."
      >
        <span
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-500"
          title="Матрица прав и состояние движка обновляются сами: события платформы и опрос каждые 30 секунд"
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          автообновление
        </span>
      </SectionHeader>

      {error && !rights && <ErrorBlock message={error} onRetry={() => void load()} />}

      {/* ——— 1. Движок ——— */}
      <Card className="border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <CloudCog className="h-5 w-5 text-emerald-600" aria-hidden />
            Облачный движок
          </CardTitle>
          <CardDescription>
            ИИ-помощник логистов работает в облаке — единственный движок GigaChat (Сбер),
            без скрытых переключений: сбой движка показывается человеку честной ошибкой
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <EngineTile Icon={CloudCog} label="Движок">
              GigaChat (Сбер)
            </EngineTile>
            <EngineTile Icon={ShieldCheck} label="Область доступа">
              <span className="font-mono text-[13px]">{engine?.scope ?? '—'}</span>
            </EngineTile>
            <EngineTile Icon={Eye} label="Модель по умолчанию">
              <span className="font-mono text-[13px]">{engine?.model ?? '—'}</span>
            </EngineTile>
            <EngineTile Icon={KeyRound} label="Ключи GIGACHAT">
              <StatusDot dot={engine?.configured ? 'bg-emerald-500' : 'bg-red-500'}>
                {engine == null ? '—' : engine.configured ? 'настроены' : 'не заполнены'}
              </StatusDot>
            </EngineTile>
          </div>

          {engine && !engine.configured && (
            <NoticeLine tone="warning">
              Ключи GigaChat не заполнены: задайте GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET в .env.local —
              без них ИИ-помощник отвечает ошибкой (резервный движок отключён и не подменяет облако молча).
            </NoticeLine>
          )}
          <p className="text-xs text-muted-foreground">
            Уровень модели для конкретного вопроса логист выбирает в чате рядом с кнопкой отправки;
            здесь показан уровень по умолчанию (GIGACHAT_MODEL).
          </p>
        </CardContent>
      </Card>

      {/* ——— 2. Права нейросети ИИ-помощника ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden />
            Права нейросети ИИ-помощника
          </CardTitle>
          <CardDescription>
            Режимы применяются к следующим вопросам сразу — сервер собирает промпт и контекст
            по действующей матрице. Права «Заявки, рейсы, ЭДО, Диадок» и «Персональные данные»
            зашиты в платформу и не редактируются
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {rights === null && !error && <LoadingBlock label="Загружаем матрицу прав…" />}
          {rights !== null && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {rights.map((r) => {
                const Icon = RIGHT_ICON[r.mode]
                const locked = lockedRights.includes(r.key)
                return (
                  <Card key={r.key} className="border-slate-200 shadow-sm transition-all duration-200 hover:border-slate-300 hover:shadow-md">
                    <CardContent className="p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${r.mode === 'denied' ? 'text-red-500' : r.mode === 'read-partial' ? 'text-amber-600' : 'text-emerald-600'}`}
                          aria-hidden
                        />
                        <span className="text-sm font-semibold text-slate-900">{r.title}</span>
                        <span className="ml-auto flex shrink-0 items-center gap-1.5">
                          {locked && (
                            <Badge variant="outline" className="gap-1 border-slate-300 text-slate-500">
                              <Lock className="h-3 w-3" aria-hidden />
                              зашито
                            </Badge>
                          )}
                          {!locked ? (
                            <Select
                              value={r.mode}
                              onValueChange={(v) => void changeRight(r, v as AiRightMode)}
                              disabled={savingKey === r.key}
                            >
                              <SelectTrigger className="h-8 w-[210px] text-xs" aria-label={`Режим права «${r.title}»`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {(['write', 'read-partial', 'denied'] as AiRightMode[]).map((mode) => (
                                  <SelectItem key={mode} value={mode} className="text-xs">
                                    {AI_RIGHT_MODE_LABELS[mode]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Badge className={`border-0 ${RIGHT_BADGE[r.mode]}`}>{AI_RIGHT_MODE_LABELS[r.mode]}</Badge>
                          )}
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">{r.detail}</p>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ——— 3. Кто пользуется ИИ-помощником ——— */}
      <Card className="mt-6 border-slate-200 shadow-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-slate-900">
            <Eye className="h-5 w-5 text-emerald-600" aria-hidden />
            Кто пользуется
          </CardTitle>
          <CardDescription>Доступ к ИИ-помощнику выдаётся правом «ИИ-помощник» в «Профилях и доступах»</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { title: 'Логист АЭМЗ', text: 'Право «ИИ-помощник» — в должностях контура; вкладка «ИИ-помощник» и «Избранное»' },
              { title: 'Администрация', text: 'Весь набор прав по должности «Администратор»; матрица прав нейросети правится здесь' },
              { title: 'Перевозчики', text: 'Доступа к ИИ-помощнику нет: право существует только во внутреннем контуре' },
            ].map((c) => (
              <div
                key={c.title}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 transition-all duration-200 hover:border-slate-300 hover:shadow-md"
              >
                <div className="text-[11px] font-medium text-slate-500">{c.title}</div>
                <div className="mt-1 text-sm text-slate-700">{c.text}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Кому из логистов выдана вкладка — смотрите «Профили и доступы» → «Кто имеет право».
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
