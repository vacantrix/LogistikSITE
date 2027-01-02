/**
 * ЖИВАЯ ПРОВЕРКА функционала словарей ATI.SU для «АЭМЗ поток» (16.12.2026).
 *
 * Проверяет тем же продакшн-кодом, которым работает приложение:
 *   1. Баланс до прогона (бесплатный GET /v1.0/balance)
 *   2. syncAtiDictionaries() — все 32 официальных словаря (только бесплатные
 *      GET /gw/dictionaries/v1/{name}; гвард белого списка — в client.ts)
 *   3. Баланс после прогона — списаний быть не должно
 *   4. Локальная копия в БД (AtiDictionaryItem): счётчики по каждому словарю
 *   5. getDictionariesState() — ровно то, что читает карточка «Словари ATI.SU» в UI
 *   6. Офлайн-фолбэк фильтров биржи: readDictionaryFromDb (cartypes и др.)
 *   7. Гвард: попытка платного пути — блокируется ДО сети (assertFreeEndpoint)
 *
 * Запуск: bun scripts/verify-dictionaries-live.mts
 */
import { atiGet, assertFreeEndpoint, AtiError } from '@/lib/kontur/atisu/client'
import { syncAtiDictionaries, getDictionariesState, readDictionaryFromDb, ATI_DICTIONARY_REGISTRY } from '@/lib/kontur/atisu/dictionaries'

let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ' · ' + detail : ''}`)
}

// ——— 1. баланс до ———
const before = await atiGet<number>('/v1.0/balance')
console.log(`\n[1] Баланс ATI.SU до прогона: ${before.toFixed(2)} ₽ (бесплатный /v1.0/balance)\n`)

// ——— 2. синхронизация всех 32 словарей ———
console.log('[2] Синхронизация всех официальных словарей (бесплатный раздел «Словари ATI.SU»)...')
const res = await syncAtiDictionaries()
check(res.ok, `Синхронизация: ${res.dictsOk} из ${res.dictsOk + res.dictsFailed} словарей`, `${res.totalItems} элементов, ${(res.durationMs / 1000).toFixed(1)} с`)
if (res.errors.length > 0) {
  for (const e of res.errors) console.log(`   ✗ ${e.name}: ${e.error}`)
  failures++
}

// ——— 3. баланс после ———
const after = await atiGet<number>('/v1.0/balance')
console.log('')
check(Math.abs(after - before) < 0.005, `Баланс после прогона: ${after.toFixed(2)} ₽`, `изменение ${after - before >= 0 ? '+' : ''}${(after - before).toFixed(2)} ₽ — списаний нет`)

// ——— 4. локальная копия в БД ———
console.log('\n[4] Локальная копия словарей (таблица AtiDictionaryItem):')
const state = await getDictionariesState()
let emptyDicts = 0
const byGroup = new Map<string, { ok: number; items: number; empty: string[] }>()
for (const d of state.registry) {
  const g = byGroup.get(d.group) ?? { ok: 0, items: 0, empty: [] }
  if (d.count > 0) { g.ok++; g.items += d.count } else { g.empty.push(d.name); emptyDicts++ }
  byGroup.set(d.group, g)
}
for (const [group, g] of [...byGroup.entries()]) {
  console.log(`   ${group}: ${g.ok} словарей скопировано, ${g.items} элементов${g.empty.length ? ` · ПУСТЫЕ: ${g.empty.join(', ')}` : ''}`)
}
check(emptyDicts === 0, 'Все словари из реестра имеют непустую локальную копию', emptyDicts === 0 ? '' : `${emptyDicts} пустых`)
check(state.registry.length === ATI_DICTIONARY_REGISTRY.length, `Реестр: ${state.registry.length} словарей (6 групп документации)`)
check(state.registry.filter((d) => d.used).length === 4, `Используются фильтрами биржи: ${state.registry.filter((d) => d.used).map((d) => d.name).join(', ')}`)

// ——— 5. состояние для UI-карточки ———
console.log('\n[5] Состояние для карточки «Словари ATI.SU» (getDictionariesState → UI):')
check(state.sync != null && state.sync.lastOk, `Последний прогон: ${state.sync?.lastSyncAt ? new Date(state.sync.lastSyncAt).toLocaleString('ru-RU') : '—'}`, `${state.sync?.dictsOk}/${(state.sync?.dictsOk ?? 0) + (state.sync?.dictsFailed ?? 0)} словарей, ${state.sync?.totalItems} элементов, ${((state.sync?.lastDurationMs ?? 0) / 1000).toFixed(1)} с`)
check(state.sync?.lastError == null, 'Ошибок последнего прогона нет', state.sync?.lastError ?? '')

// ——— 6. офлайн-фолбэк фильтров биржи ———
console.log('\n[6] Офлайн-фолбэк фильтров биржи (словарь из локальной копии, без сети):')
for (const name of ['cartypes', 'load_type', 'cargo_typ', 'pack_types'] as const) {
  const items = await readDictionaryFromDb(name)
  check(items.length > 0, `${name}: ${items.length} элементов в копии`, items.slice(0, 3).map((i) => `${i.id}=${i.name}`).join(', ') + '…')
}

// ——— 7. гвард бесплатности ———
console.log('\n[7] Гвард белого списка (платные пути блокируются ДО сети):')
let blocked = false
try {
  assertFreeEndpoint('POST', '/v1.0/trucks/search/by-filter')
} catch (e) {
  blocked = e instanceof AtiError
}
check(blocked, 'Платный API Поиска транспорта заблокирован локально')
blocked = false
try {
  assertFreeEndpoint('GET', '/gw/average-rates/v1/rates')
} catch {
  blocked = true
}
check(blocked, 'Платные «Средние ставки» заблокированы локально')

console.log(`\n${failures === 0 ? 'ИТОГ: ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ — функционал словарей работает, только бесплатные методы, списаний нет' : `ИТОГ: ПРОВАЛОВ ${failures}`}`)
process.exit(failures === 0 ? 0 : 1)
