'use client'

/**
 * «Доступы и права» — колесо выдачи прав (как в игре).
 *
 * Окно появляется:
 *  — сразу после создания профиля кнопкой «Доступы и права»;
 *  — при нажатии «Редактировать» в списке пользователей, когда нужно изменить права.
 *
 * Устройство: слева — большое колесо спецификаций (АЭМЗ поток, привлечённый
 * транспорт, собственный, функции). Клик по сектору оставляет справа только
 * права этой спецификации; переключатель у права выдает или снимает его. Права
 * держит должность; снятие/выдача сверх должности — личное исключение с причиной
 * «колесом доступа» (видно в журнале изменений). Окно подтверждения показывает
 * «было → стало», сервер повторяет все проверки.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, IdCard, Loader2, ShieldCheck } from 'lucide-react'
import { AccessWheel, specOfGroup, type WheelSpecId } from '@/components/platform/access-wheel'
import {
  CONTOUR_META, CONTOUR_ORDER, DiffList, ExceptionChip, RiskBadge, effectiveOf, exActive, plural, ruDate, todayIso,
  type DiffLine, type ExceptionDraft,
} from '@/components/platform/access-ui'
import { StatusDot } from '@/components/platform/common'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/hooks/use-toast'
import { api } from '@/lib/api'
import { permGroupsFor, permLabel, permsFor, type PermKey } from '@/lib/perm-catalog'
import type { AccessDataDTO, AccessTemplateDTO, AccessUserDTO } from '@/lib/types'
import type { RoleKind } from '@/components/platform/common'

/** Причина исключения, созданного колесом, — попадает в журнал изменений */
const REASON_GRANT = 'Выдано колесом доступа'
const REASON_DENY = 'Снято колесом доступа'

export function AccessWheelDialog({ user, templates, meId, onEditCard, onClose, onSaved }: {
  user: AccessUserDTO
  templates: AccessTemplateDTO[]
  /** собственная учётка: роль себе не меняется (сервер тоже не даст) */
  meId?: string
  /** открыть карточку профиля (правки ФИО, пароля и т.д.) поверх колеса закрывает его */
  onEditCard: () => void
  onClose: () => void
  onSaved: (data: AccessDataDTO) => void
}) {
  const { toast } = useToast()
  const today = todayIso()
  // роль (контур) — прописывается прямо здесь: смена переводит на основную
  // должность нового контура и снимает личные исключения (как в карточке профиля)
  const [role, setRole] = useState<RoleKind>(user.role)
  const contour = role
  const own = useMemo(() => templates.filter((t) => t.contour === contour), [templates, contour])
  const [templateId, setTemplateId] = useState(user.templateId ?? own.find((t) => t.isDefault)?.id ?? own[0]?.id ?? '')
  const [exceptions, setExceptions] = useState<ExceptionDraft[]>(user.exceptions.map(({ key, effect, reason, expiresAt }) => ({ key, effect, reason, expiresAt })))
  const [wheelSel, setWheelSel] = useState<WheelSpecId | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [showSees, setShowSees] = useState(false)

  const roleChanged = role !== user.role
  const tpl = own.find((t) => t.id === templateId)
  const tplPerms = new Set(tpl?.perms ?? [])
  const beforeTpl = new Set(templates.find((t) => t.id === user.templateId)?.perms ?? [])
  const catalog = permsFor(contour)
  const groups = permGroupsFor(contour)

  /** Смена роли в колесе: новый контур — основная должность, личные исключения снимаются */
  const pickRole = (v: string) => {
    const next = v as RoleKind
    if (next === role) return
    const nextOwn = templates.filter((t) => t.contour === next)
    setRole(next)
    setTemplateId(nextOwn.find((t) => t.isDefault)?.id ?? nextOwn[0]?.id ?? '')
    setExceptions([])
    setWheelSel(null)
  }

  /** Колесо: итоговое состояние права (должность + действующие исключения) */
  const stateOf = (key: string) => {
    const r = effectiveOf(tplPerms, exceptions, key, today)
    return { on: r.on, source: r.source }
  }

  /** Переключатель права: работает поверх должности через личное исключение */
  const toggle = (key: string) => {
    const r = effectiveOf(tplPerms, exceptions, key, today)
    const rest = exceptions.filter((x) => x.key !== key)
    if (r.source === 'exception') {
      // право держит исключение — снятие исключения возвращает состояние должности
      setExceptions(rest)
      return
    }
    // право из должности (или его нет): выдать/снять — исключение противоположно
    setExceptions([...rest, {
      key,
      effect: r.on ? 'deny' : 'allow',
      reason: r.on ? REASON_DENY : REASON_GRANT,
      expiresAt: null,
    }])
  }

  /** Срок исключения — до какого числа действует (пусто — бессрочно) */
  const setTerm = (key: string, expiresAt: string | null) => {
    setExceptions((xs) => xs.map((x) => (x.key === key ? { ...x, expiresAt: expiresAt || null } : x)))
  }

  /** Изменения «было → стало» для окна подтверждения */
  const changes = useMemo<DiffLine[]>(() => {
    const lines: DiffLine[] = []
    if (roleChanged) {
      lines.push({ sign: '•', text: `Роль: «${CONTOUR_META[user.role].label}» → «${CONTOUR_META[contour].label}»` })
      if (user.exceptions.length > 0) {
        lines.push({ sign: '•', text: `Личные исключения снимаются (${user.exceptions.length}) — новый контур свои должности и права` })
      }
      lines.push({ sign: '•', text: `Должность: «${user.templateName}» → «${tpl?.name ?? '—'}» (контур «${CONTOUR_META[contour].label}»)` })
      return lines
    }
    if (templateId !== user.templateId) {
      lines.push({ sign: '•', text: `Должность: «${user.templateName}» → «${tpl?.name ?? '—'}»` })
    }
    for (const e of exceptions) {
      const old = user.exceptions.find((x) => x.key === e.key)
      if (!old || old.effect !== e.effect || old.reason !== e.reason || old.expiresAt !== e.expiresAt) {
        lines.push({
          sign: '•',
          text: `Исключение «${permLabel(e.key as PermKey, contour)}»: ${e.effect === 'allow' ? 'разрешено' : 'запрещено'}${e.expiresAt ? ` до ${ruDate(e.expiresAt)}` : ' бессрочно'}. Причина: ${e.reason}`,
        })
      }
    }
    for (const old of user.exceptions) {
      if (!exceptions.some((e) => e.key === old.key)) lines.push({ sign: '•', text: `Снято исключение «${permLabel(old.key as PermKey, contour)}»` })
    }
    for (const p of catalog) {
      const a = effectiveOf(beforeTpl, user.exceptions, p.key, today).on
      const b = effectiveOf(tplPerms, exceptions, p.key, today).on
      if (a !== b) lines.push({ sign: b ? '+' : '−', text: permLabel(p.key, contour) })
    }
    return lines
  }, [role, templateId, exceptions, user, tpl, tplPerms, beforeTpl, today, contour, catalog, roleChanged])

  const effOn = catalog.filter((p) => effectiveOf(tplPerms, exceptions, p.key, today).on)
  const activeExceptions = exceptions.filter((e) => exActive(e, today))

  const save = async () => {
    setSaving(true)
    setSaveError('')
    try {
      const data = await api.accessUserSave({
        userId: user.id, templateId, role: contour,
        exceptions: roleChanged ? [] : exceptions,
      })
      toast({
        title: 'Доступ сохранён',
        description: roleChanged
          ? `${user.fullName}: роль «${CONTOUR_META[contour].label}» — права обновятся при следующем входе`
          : `${user.fullName}: права обновятся у пользователя сразу, без перезагрузки страницы`,
      })
      setConfirm(false)
      onSaved(data)
      onClose()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Не удалось сохранить доступ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving) onClose() }}>
      <DialogContent fullscreen className="flex max-h-none flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="flex-none border-b border-slate-200 p-5 pb-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-violet-600" aria-hidden />
            Доступы и права · {user.fullName}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusDot dot={CONTOUR_META[contour].dot}>{CONTOUR_META[contour].label}</StatusDot>
            <span>{user.login}{user.carrierName ? ` · ${user.carrierName}` : ''}{user.position ? ` · ${user.position}` : ''}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-0 overflow-hidden lg:grid-cols-[minmax(340px,440px)_1fr]">
          {/* ——— левая колонна: колесо спецификаций ——— */}
          <div className="overflow-y-auto border-b border-slate-200 p-5 lg:border-b-0 lg:border-r">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Колесо прав · спецификации
            </div>
            <AccessWheel
              groups={groups}
              stateOf={stateOf}
              selected={wheelSel}
              onSelect={setWheelSel}
              contourLabel={CONTOUR_META[contour].label}
              maxW={420}
            />
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Наведите на сектор — он загорится и покажет сводку; клик оставляет справа только права
              выбранной спецификации. Переключатели справа выдают и снимают права — центрический
              счётчик оживает сразу.
            </p>
          </div>

          {/* ——— правая колонна: роль + должность + права переключателями ——— */}
          <div className="overflow-y-auto px-5 py-4">
            <section className="pb-4">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Роль и должность</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Select value={role} onValueChange={pickRole}>
                  <SelectTrigger aria-label="Роль (контур)" className="w-full" disabled={meId === user.id}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTOUR_ORDER.map((c) => <SelectItem key={c} value={c}>{CONTOUR_META[c].label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={templateId} onValueChange={setTemplateId}>
                  <SelectTrigger aria-label="Должность" className="w-full"><SelectValue placeholder="Выберите должность" /></SelectTrigger>
                  <SelectContent>
                    {own.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name} — {t.perms.length} {plural(t.perms.length, 'право', 'права', 'прав')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {meId === user.id && (
                <p className="mt-2 text-xs text-slate-500">Свою роль не меняет сам администратор — попросите другого.</p>
              )}
              {roleChanged && (
                <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Смена роли переводит на выбранную должность нового контура и снимает личные исключения.
                  Перевозчиком может стать только учётка с привязкой к компании — она задаётся в карточке профиля.
                </p>
              )}
              {tpl?.description && <p className="mt-2 text-xs text-slate-500">{tpl.description}</p>}
            </section>

            <section className="border-t border-slate-200 py-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Права · {wheelSel ? 'выбранная спецификация' : 'все'}
                </div>
                <span className="font-mono text-[11px] text-slate-400">{effOn.length}/{catalog.length}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {groups
                  .filter((g) => wheelSel === null || specOfGroup(g.title) === wheelSel)
                  .map((g) => (
                    <div key={g.title} className="py-2">
                      <div className="mb-1 text-[11px] font-semibold text-slate-400">{g.title}</div>
                      {g.items.map((p) => {
                        const r = effectiveOf(tplPerms, exceptions, p.key, today)
                        return (
                          <div key={p.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-1.5" title={p.hint}>
                            <span className={`flex flex-wrap items-center gap-1.5 text-sm ${r.on ? 'text-slate-900' : 'text-slate-400'}`}>
                              <span className="sr-only">{r.on ? 'Выдано: ' : 'Не выдано: '}</span>
                              {permLabel(p.key, contour)}
                              {r.on && <RiskBadge perm={p.key} />}
                              <span className="text-[11px] font-medium text-violet-600">
                                {r.source === 'exception' ? 'исключение' : ''}
                              </span>
                            </span>
                            <Switch
                              checked={r.on}
                              onCheckedChange={() => toggle(p.key)}
                              aria-label={`${r.on ? 'Снять право' : 'Выдать право'}: ${permLabel(p.key, contour)}`}
                            />
                          </div>
                        )
                      })}
                    </div>
                  ))}
              </div>
            </section>

            {activeExceptions.length > 0 && (
              <section className="border-t border-slate-200 py-4">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Личные исключения · {activeExceptions.length}
                </div>
                <div className="space-y-2">
                  {activeExceptions.map((e) => (
                    <div key={e.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2.5">
                      <ExceptionChip ex={e} contour={contour} />
                      <span className="text-xs text-slate-600">
                        {e.expiresAt ? (exActive(e, today) ? `до ${ruDate(e.expiresAt)}` : `истекло ${ruDate(e.expiresAt)}`) : 'бессрочно'} · {e.reason}
                      </span>
                      <span className="ml-auto flex items-center gap-2">
                        <Input
                          type="date"
                          value={e.expiresAt ?? ''}
                          min={today}
                          onChange={(ev) => setTerm(e.key, ev.target.value)}
                          className="h-8 w-[150px]"
                          aria-label={`Срок исключения: ${permLabel(e.key as PermKey, contour)}`}
                        />
                        <Button
                          variant="ghost" size="sm" className="h-8 px-2 text-red-600 hover:bg-red-50 hover:text-red-700"
                          onClick={() => setExceptions((xs) => xs.filter((x) => x.key !== e.key))}
                        >
                          Снять
                        </Button>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Исключение — личная правка одного права с причиной и сроком. Одинаковые нужны нескольким — заведите должность.
                </p>
              </section>
            )}

            <section className="border-t border-slate-200 py-4">
              <button
                type="button"
                className="flex items-center gap-1 text-sm font-medium text-violet-700 hover:underline"
                aria-expanded={showSees}
                onClick={() => setShowSees((v) => !v)}
              >
                <ChevronDown className={`h-4 w-4 transition-transform ${showSees ? 'rotate-180' : ''}`} aria-hidden />
                Что увидит пользователь · {effOn.length} {plural(effOn.length, 'функция', 'функции', 'функций')}
              </button>
              {showSees && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
                  {effOn.length === 0 && <li>Только просмотр разделов своего контура</li>}
                  {effOn.map((p) => <li key={p.key}>{p.hint}</li>)}
                </ul>
              )}
            </section>
          </div>
        </div>

        <DialogFooter className="flex-row flex-wrap items-center gap-2 flex-none border-t border-slate-200 bg-slate-50 p-4">
          <span className="mr-auto text-sm text-slate-600">{changes.length ? `Изменений: ${changes.length}` : 'Изменений нет'}</span>
          <Button
            variant="ghost"
            className="gap-1.5"
            onClick={() => { onClose(); onEditCard() }}
            disabled={saving}
          >
            <IdCard className="h-4 w-4" aria-hidden />
            Карточка профиля
          </Button>
          <Button variant="outline" onClick={onClose} disabled={saving}>Отмена</Button>
          <Button onClick={() => { setSaveError(''); setConfirm(true) }} disabled={changes.length === 0 || !templateId}>Сохранить…</Button>
        </DialogFooter>

        <AlertDialog open={confirm} onOpenChange={(o) => { if (!o && !saving) setConfirm(false) }}>
          <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle>Сохранить доступ: {user.fullName}</AlertDialogTitle>
              <AlertDialogDescription>Права обновятся у пользователя сразу, без перезагрузки страницы.</AlertDialogDescription>
            </AlertDialogHeader>
            <DiffList lines={changes} />
            {saveError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{saveError}</p>}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={saving}>Вернуться</AlertDialogCancel>
              <Button onClick={() => void save()} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Сохранить
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
