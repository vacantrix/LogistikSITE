'use client'

/**
 * Трекер кликов для «Журнала событий» (Task: журнал фиксирует и клики).
 *
 * Один раз ставит обработчик кликов на документ (фаза перехвата — раньше
 * обработчиков самого интерфейса) и записывает КАЖДОЕ осмысленное действие
 * человека: нажатую кнопку, переход в раздел, выбор вкладки. Формулировки —
 * только понятными русскими словами для пользователя (не для программиста):
 * «Нажата кнопка «Создать заявку»», «Открыт раздел «Журнал событий»».
 *
 * Как получается имя действия:
 *  — data-journal="точная формулировка" на элементе — как есть (для тонкой
 *    настройки отдельных кнопок);
 *  — иначе берётся доступное имя (aria-label, подсказка title или видимый
 *    текст кнопки/ссылки) и собирается фраза по типу элемента.
 *
 * Клики буферизуются и раз в 5 секунд уходят батчем в POST
 * /api/platform-log/clicks (fire-and-forget, требует сессию — до входа в
 * систему клики не пишутся). Контейнеры с data-journal-off не пишутся
 * (сами журналы не должны засорять себя раскрытием своих строк).
 *
 * Техническая сторона этих же действий (вызовы API, параметры, длительность) —
 * в «Логах платформы» (перехватчик lib/tech-log-client.ts). Здесь — только
 * человеческая сторона: что нажал и где был человек.
 */
import { getSessionToken } from '@/lib/api'

interface ClickRec {
  ts: number
  message: string
  meta: Record<string, string>
}

const FLUSH_MS = 5_000
const BUF_MAX = 120
const DEDUPE_MS = 1_200

const buf: ClickRec[] = []
let installed = false
let lastMessage = ''
let lastTs = 0

/** Установить трекер (идемпотентно — безопасно при HMR) */
export function installJournalClicks(): void {
  if (typeof window === 'undefined' || installed) return
  installed = true
  const w = window as typeof window & { __aemzJournalClicks?: boolean }
  if (w.__aemzJournalClicks) return
  w.__aemzJournalClicks = true

  // capture=true: клик ловится раньше обработчиков раздела — трекер не мешает интерфейсу
  document.addEventListener('click', onDocClick, true)
  window.setInterval(flush, FLUSH_MS)
  // уход со страницы: отправить хвост сразу (keepalive доставит и после ухода)
  window.addEventListener('pagehide', flush)
}

function onDocClick(ev: MouseEvent): void {
  try {
    const raw = ev.target
    if (!(raw instanceof Element)) return
    // журналы не пишут собственные клики (раскрытие строк, фильтры консоли)
    if (raw.closest('[data-journal-off]')) return

    // точная формулировка от разработчика — высший приоритет
    const exact = raw.closest<HTMLElement>('[data-journal]')
    if (exact) {
      const msg = (exact.getAttribute('data-journal') ?? '').trim()
      if (msg) push(msg, { действие: msg })
      return
    }

    const el = raw.closest<HTMLElement>(
      'button, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], a[href], summary',
    )
    if (!el) return
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return

    const name = accessibleName(el)
    if (!name) return

    const meta: Record<string, string> = { действие: name, элемент: describe(el) }
    const href = el instanceof HTMLAnchorElement ? el.getAttribute('href') : null
    if (href && href !== '#') meta.ссылка = href.slice(0, 120)
    const section = currentSection()
    if (section) meta.раздел = section

    push(messageFor(el, name), meta)
  } catch {
    // трекер никогда не должен ломать клик
  }
}

/** Доступное имя элемента: подсказка, aria-label или видимый короткий текст.
 *  Длинные тексты (строки таблиц, пункты журнала) не подходят — пропускаем. */
function accessibleName(el: HTMLElement): string {
  const label = (el.getAttribute('aria-label') ?? el.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim()
  if (label) return humanWord(label).slice(0, 80)
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  if (!text || text.length > 80) return ''
  return humanWord(text).slice(0, 80)
}

/** Служебные английские подписи (кнопки библиотек компонентов) — по-русски,
 *  чтобы журнал оставался понятным не-программисту */
const EN_RU: Record<string, string> = {
  close: 'Закрыть окно',
  open: 'Открыть',
  ok: 'Подтвердить',
  cancel: 'Отмена',
  submit: 'Отправить',
  save: 'Сохранить',
  edit: 'Изменить',
  delete: 'Удалить',
  copy: 'Скопировать',
  more: 'Ещё',
  search: 'Поиск',
}

function humanWord(name: string): string {
  const key = name.trim().toLowerCase()
  return EN_RU[key] ?? name
}

/** Русская формулировка по типу элемента — простыми словами, без кода */
function messageFor(el: HTMLElement, name: string): string {
  const role = el.getAttribute('role')
  if (role === 'tab') return `Открыта вкладка «${name}»`
  if (role === 'menuitem') return `Открыт раздел «${name}»`
  if (role === 'option') return `Выбран пункт «${name}»`
  if (role === 'switch' || el.getAttribute('aria-checked') !== null) return `Переключение «${name}»`
  if (el instanceof HTMLAnchorElement) return `Открыта ссылка «${name}»`
  if (el.tagName === 'SUMMARY') return `Раскрыт блок «${name}»`
  return `Нажата кнопка «${name}»`
}

/** Что за элемент — коротко и по-русски (для подробностей записи) */
function describe(el: HTMLElement): string {
  const role = el.getAttribute('role')
  if (role) return `пункт «${role}»`
  const tag = el.tagName.toLowerCase()
  if (tag === 'a') return 'ссылка'
  if (tag === 'summary') return 'раскрывающийся блок'
  return 'кнопка'
}

/** Раздел, в котором сейчас человек (tab из адреса страницы) */
function currentSection(): string {
  try {
    return new URLSearchParams(window.location.search).get('tab') ?? ''
  } catch {
    return ''
  }
}

function push(message: string, meta: Record<string, string>): void {
  const now = Date.now()
  // двойной клик / тройное нажатие подряд — одно действие в журнале
  if (message === lastMessage && now - lastTs < DEDUPE_MS) return
  lastMessage = message
  lastTs = now
  buf.push({ ts: now, message, meta })
  if (buf.length > BUF_MAX) buf.splice(0, buf.length - BUF_MAX)
}

function flush(): void {
  if (buf.length === 0) return
  // до входа в систему клики не отправляются: журнал показывает, КТО действовал
  const token = getSessionToken()
  if (!token) { buf.length = 0; return }
  const clicks = buf.splice(0, 50)
  void fetch('/api/platform-log/clicks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ clicks }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => { /* журнал недоступен — не критично */ })
}
