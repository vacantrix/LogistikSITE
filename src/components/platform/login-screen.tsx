'use client'

/**
 * Экран входа на платформу: логин + пароль из созданного справочника
 * пользователей. Ниже — «Быстрый вход» демо-стенда: плашки учёток
 * (администратор, логисты, перевозчики); клик по плашке входит сразу.
 *
 * Два режима быстрого входа — работает любой из них:
 *  — DEMO_LOGIN=1 на сервере (рантайм-флаг .env.local, пересборка не нужна,
 *    только перезапуск): клик по плашке входит без пароля через
 *    POST /api/auth/demo-login — пароль на клиент не попадает вообще;
 *  — NEXT_PUBLIC_DEMO_PASSWORD при сборке (тот же, что SEED_PASSWORD при
 *    заполнении базы): на плашках видны логин и пароль, клик подставляет их
 *    в форму и входит.
 *
 * Мультиаккаунт (Task 74): сохранённые в этом браузере аккаунты показываются
 * чипами «Продолжить как» — вход одним кликом без повторного набора пароля;
 * новый вход добавляется в реестр и не выбрасывает другие аккаунты.
 */
import { useEffect, useState } from 'react'
import { Building2, ChevronRight, CircleAlert, Eye, EyeOff, KeyRound, Loader2, LogIn, ShieldCheck, UserCog } from 'lucide-react'
import { activateAccount, listAccounts, saveSessionToken } from '@/lib/api'
import type { SavedAccount } from '@/lib/accounts'
import { LogoMark } from '@/components/platform/logo-mark'

/** Демо-доступы (демо-стенд): пароль один, логины разные.
 *  Task 113 — подписаны персонажами платформы (ФИО, как в проформах). */
export const DEMO_ACCOUNTS: { login: string; name: string; role: 'admin' | 'logist' | 'carrier' }[] = [
  { login: 'admin', name: 'Громова Елена Викторовна · администратор платформы', role: 'admin' },
  { login: 'logist1', name: 'Соколов Дмитрий Алексеевич · ведущий специалист', role: 'logist' },
  { login: 'logist2', name: 'Морозова Анна Сергеевна · специалист по логистике', role: 'logist' },
  { login: 'carrier-a', name: 'Ковалёв Игорь Петрович · ООО «КубаньТрансЛогистик»', role: 'carrier' },
  { login: 'carrier-b', name: 'Богданов Сергей Михайлович · ООО «ЮгАвтоПеревозки»', role: 'carrier' },
  { login: 'carrier-v', name: 'Литвинов Артём Владимирович · ООО «Экспедитор-Юг»', role: 'carrier' },
  { login: 'carrier-g', name: 'Ткачёв Николай Андреевич · ИП Фомин Аркадий Германович', role: 'carrier' },
]
export const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? ''

/** Иконка роли на экране входа и в демо-доступах */
function RoleMark({ role, className = 'h-5 w-5 shrink-0' }: { role: 'admin' | 'logist' | 'carrier'; className?: string }) {
  if (role === 'admin') return <ShieldCheck className={`${className} text-violet-600`} aria-hidden />
  return role === 'logist'
    ? <UserCog className={`${className} text-blue-600`} aria-hidden />
    : <Building2 className={`${className} text-emerald-600`} aria-hidden />
}

const ROLE_LABEL: Record<'admin' | 'logist' | 'carrier', string> = {
  admin: 'администрация',
  logist: 'логист АЭМЗ',
  carrier: 'перевозчик',
}

/** Вход не должен «крутиться» вечно: если путь до платформы завис (прокси/VPN
 *  держит соединение без ответа), через 20 с кнопка освобождается и показывается
 *  ошибка — вместо вечного индикатора занятости. */
const LOGIN_TIMEOUT_MS = 20_000
const fetchWithTimeout = (url: string, init: RequestInit): Promise<Response> => {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), LOGIN_TIMEOUT_MS)
  return fetch(url, { ...init, signal: ac.signal }).finally(() => clearTimeout(timer))
}

export function LoginScreen({ onAuthed }: { onAuthed: () => void }) {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  // Сохранённые аккаунты браузера (читаем один раз при открытии экрана)
  const [saved] = useState<SavedAccount[]>(() => listAccounts())
  // Режим быстрого входа демо-стенда: 'check' — спрашиваем сервер,
  // 'server' — без пароля (DEMO_LOGIN=1), 'password' — по паролю сборки
  // (NEXT_PUBLIC_DEMO_PASSWORD), 'off' — плашек нет
  const [demoMode, setDemoMode] = useState<'check' | 'server' | 'password' | 'off'>('check')
  useEffect(() => {
    let alive = true
    fetch('/api/auth/demo-login')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean } | null) => {
        if (!alive) return
        setDemoMode(d?.enabled ? 'server' : DEMO_PASSWORD ? 'password' : 'off')
      })
      .catch(() => {
        if (alive) setDemoMode(DEMO_PASSWORD ? 'password' : 'off')
      })
    return () => {
      alive = false
    }
  }, [])

  /** общий вход по логину и паролю — и из формы, и из плашки быстрого входа */
  const doLogin = async (l: string, p: string) => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetchWithTimeout('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: l, password: p }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error ?? 'Не удалось войти')
        return
      }
      // Токен сессии сохраняем как фолбэк: во встроенном окне предпросмотра браузер
      // может не принимать куки — тогда API вызовы пойдут с Authorization: Bearer.
      // Вместе с карточкой пользователя аккаунт попадает в реестр браузера (Task 74):
      // его можно будет открыть в новой вкладке или выбрать в меню аккаунта.
      if (typeof data?.token === 'string' && data?.user) saveSessionToken(data.token, data.user)
      else if (typeof data?.token === 'string') saveSessionToken(data.token)
      onAuthed()
    } catch {
      setError('Сервер недоступен — попробуйте ещё раз')
    } finally {
      setBusy(false)
    }
  }

  /** Быстрый вход по плашке демо-учётки: безпарольный режим сервера
   *  (DEMO_LOGIN=1 → POST /api/auth/demo-login) или подстановка пароля
   *  сборки (NEXT_PUBLIC_DEMO_PASSWORD) — как раньше */
  const quickLogin = async (a: { login: string; name: string }) => {
    if (demoMode !== 'server') {
      setLogin(a.login)
      setPassword(DEMO_PASSWORD)
      setError(null)
      await doLogin(a.login, DEMO_PASSWORD)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetchWithTimeout('/api/auth/demo-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: a.login }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error ?? 'Не удалось войти')
        return
      }
      // тот же контракт, что у обычного входа: токен — фолбэк для окна предпросмотра,
      // а карточка пользователя попадает в реестр аккаунтов браузера (Task 74)
      if (typeof data?.token === 'string' && data?.user) saveSessionToken(data.token, data.user)
      else if (typeof data?.token === 'string') saveSessionToken(data.token)
      onAuthed()
    } catch {
      setError('Сервер недоступен — попробуйте ещё раз')
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    if (!login.trim() || !password) {
      setError('Укажите логин и пароль')
      return
    }
    await doLogin(login.trim(), password)
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <div className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          {/* логотип */}
          <div className="mb-6 flex flex-col items-center text-center">
            <LogoMark className="h-14 w-14 drop-shadow-lg" />
            <h1 className="mt-4 text-2xl font-bold text-slate-900">АЭМЗ Поток</h1>
            <p className="mt-1 text-sm text-slate-500">Заявки, торги, собственный парк и рейсы — в одной системе</p>
          </div>

          {/* Мультиаккаунт (Task 74): быстрый вход в сохранённые аккаунты этого браузера */}
          {saved.length > 0 && (
            <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium text-slate-500">Продолжить как</p>
              <div className="mt-2 space-y-1.5">
                {saved.map((a) => (
                  <button
                    key={a.userId}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (activateAccount(a.userId)) onAuthed()
                    }}
                    aria-label={`Продолжить как ${a.name}`}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/60 disabled:opacity-60"
                  >
                    <RoleMark role={a.role} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{a.name}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {a.login} · {ROLE_LABEL[a.role]}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  </button>
                ))}
              </div>
              <p className="mt-2.5 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
                Или войдите другой учётной записью — сохранённые аккаунты не выбрасываются
              </p>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
              className="space-y-4"
            >
              <div>
                <label htmlFor="login" className="mb-1.5 block text-sm font-medium text-slate-700">Логин</label>
                <input
                  id="login"
                  type="text"
                  autoComplete="username"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  placeholder="например, logist1"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-700">Пароль</label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    spellCheck={false}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="h-10 w-full rounded-lg border border-slate-300 px-3 pr-11 font-mono text-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    onMouseDown={(e) => e.preventDefault()}
                    aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    aria-pressed={showPassword}
                    title={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    className="absolute right-0 top-0 flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500"
                  >
                    {showPassword
                      ? <EyeOff className="h-4 w-4" aria-hidden />
                      : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
              </div>

              {error && (
                <p className="flex items-start gap-2 border-y border-slate-200 py-2.5 text-sm text-red-700" role="alert">
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>{error}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0E1B2C] text-sm font-semibold text-white transition-colors hover:bg-[#16304f] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LogIn className="h-4 w-4" aria-hidden />}
                Войти
              </button>
            </form>
          </div>

          {/* Быстрый вход демо-стенда: безпарольный режим сервера (DEMO_LOGIN=1)
              или пароль сборки (NEXT_PUBLIC_DEMO_PASSWORD) — клик по плашке
              входит сразу (как «Продолжить как» для сохранённых) */}
          {(demoMode === 'server' || demoMode === 'password') && (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <KeyRound className="h-3.5 w-3.5" aria-hidden />
                Быстрый вход — демо-учётки стенда
              </p>
              <div className="mt-2 space-y-1.5">
                {DEMO_ACCOUNTS.map((a) => (
                  <button
                    key={a.login}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null)
                      void quickLogin(a)
                    }}
                    aria-label={`Войти как ${a.name} (${a.login})`}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/60 disabled:opacity-60"
                  >
                    <RoleMark role={a.role} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{a.name.split(' · ')[0]}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {demoMode === 'server' ? (
                          <>{ROLE_LABEL[a.role]} · <span className="font-mono">{a.login}</span> · вход без пароля</>
                        ) : (
                          <>{ROLE_LABEL[a.role]} · <span className="font-mono">{a.login}</span> · <span className="font-mono">{DEMO_PASSWORD}</span></>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  </button>
                ))}
              </div>
              <p className="mt-2.5 border-t border-slate-100 pt-2 text-[11px] text-slate-400">
                {demoMode === 'server' ? 'Клик по плашке — вход сразу, пароль не нужен' : 'Клик по плашке — вход сразу, без набора пароля'}
              </p>
            </div>
          )}

          {/* Документация платформы с экрана входа убрана: файлы остаются
              в public/downloads, но стартовый экран — только вход */}
        </div>
      </div>

      <footer className="bg-[#0E1B2C] py-4 text-center text-xs text-blue-200">
        <span className="rounded border border-blue-100/20 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-blue-200">
          V 1.01
        </span>
      </footer>
    </div>
  )
}
