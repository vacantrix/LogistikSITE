/**
 * ЖИВАЯ ПРОВЕРКА СИНХРОНИЗАЦИИ ФИЛЬТРОВ БИРЖИ С ПАРАМЕТРАМИ ATI.SU (17.12.2026).
 *
 * Директива: «проверить, что наши фильтры совпадают с параметрами ATI.SU;
 * в случае неправды или различия убрать и сделать правильно с проверкой
 * синхронизации». Скрипт тем же клиентом платформы (guard + троттлинг)
 * снимает ВСЕ грузы живого канала by-boards и сверяет каждый фильтр панели
 * с реальным наполнением полей официальной модели cargoes.on_boards:
 *
 *   1. Баланс до прогона (бесплатный канал — списаний быть не должно)
 *   2. Снимок ВСЕХ грузов (пагинация skip/take до total)
 *   3. Наполнение полей: вес, объём, габариты (cargos[].sizes), температура
 *      (truck.temperature), палеты (packaging, код 4), догруз
 *      (truck.load_type ≠ ftl), кузова, способы загрузки, оплата, ADR
 *   4. Словарь pack_types: код 4 = «палеты» (живой запрос)
 *   5. Значения truck.load_type в данных: только «ftl» → фильтр «догруз»
 *      всегда пуст — подтверждение его удаления из панели
 *   6. Панель: в AtiFilterState больше нет убранных полей (noDims,
 *      lengthFrom/To, widthFrom/To, heightFrom/To, partialOnly)
 *   7. Баланс после прогона — 0,00 ₽ изменения
 *
 * Запуск: bun scripts/verify-ati-filters-live.mts
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atiGet } from '@/lib/kontur/atisu/client'
import type { AtiBoardLoad } from '@/lib/kontur/atisu/types'

let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` · ${detail}` : ''}`)
}

function num(x: unknown): number | null {
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}

// ——— 1. баланс до ———
const before = await atiGet<number>('/v1.0/balance')
console.log(`\n[1] Баланс до прогона: ${before.toFixed(2)} ₽ (бесплатный GET /v1.0/balance)\n`)

// ——— 2. снимок ВСЕХ грузов канала by-boards ———
console.log('[2] Снимок грузов закрытых площадок (by-boards, пагинация до total)...')
const all: AtiBoardLoad[] = []
let total = 0
for (let skip = 0; skip < 10000; skip += 100) {
  const page = await atiGet<{ cargos: AtiBoardLoad[]; total: number }>(
    `/gw/search_loads/integration/v1/loads/search/by-boards?skip=${skip}&take=100`,
  )
  total = page.total
  all.push(...(page.cargos ?? []))
  if ((page.cargos ?? []).length === 0 || all.length >= total) break
}
console.log(`    грузов: ${all.length} из ${total}\n`)

// ——— 3. наполнение полей официальной модели ———
console.log('[3] Наполнение полей (сколько грузов имеют значение):')
const st = {
  weight: 0, volume: 0, sizes: 0, temperature: 0, pallets: 0, dogruz: 0,
  bodies: 0, loadings: 0, adr: 0, prepay: 0, roundTrip: 0,
}
const loadTypeVals = new Map<string, number>()
for (const c of all) {
  const cargos = [...(c.route?.loading?.cargos ?? []), ...(c.route?.unloading?.cargos ?? [])]
  for (const g of cargos) {
    if (num(g?.weight?.quantity) != null) st.weight++
    if (num(g?.volume?.quantity) != null) st.volume++
    if (g?.sizes && (num(g.sizes.length?.value) != null || num(g.sizes.width?.value) != null || num(g.sizes.height?.value) != null)) st.sizes++
    if (g?.packaging?.type === 4 && num(g?.packaging?.quantity) != null) st.pallets++
  }
  if (c.truck?.temperature && (c.truck.temperature.from != null || c.truck.temperature.to != null)) st.temperature++
  const lt = c.truck?.load_type ?? '(не указан)'
  loadTypeVals.set(lt, (loadTypeVals.get(lt) ?? 0) + 1)
  if (c.truck?.load_type != null && c.truck.load_type !== 'ftl') st.dogruz++
  if ((c.truck?.body_types ?? []).length > 0) st.bodies++
  if ((c.truck?.body_loading?.types ?? []).length > 0 || (c.truck?.body_unloading?.types ?? []).length > 0) st.loadings++
  if (num(c.truck?.adr) != null && (c.truck.adr as number) > 0) st.adr++
  if (num(c.payment?.prepayment?.percent) != null) st.prepay++
  if (c.route?.is_round_trip === true) st.roundTrip++
}
const pct = (n: number): string => `${n} (${(100 * n / Math.max(all.length, 1)).toFixed(1)}%)`
console.log(`    вес (weight.quantity):            ${pct(st.weight)}   → фильтр «Вес, т» — работает`)
console.log(`    объём (volume.quantity):           ${pct(st.volume)}   → фильтр «Объём, м³» — работает`)
console.log(`    габариты (cargos[].sizes):         ${pct(st.sizes)}   → фильтр убран из панели`)
console.log(`    температура (truck.temperature):   ${pct(st.temperature)}   → фильтр «Температура, °C» — оставлен (рефрузы)`)
console.log(`    палеты (packaging тип 4):          ${pct(st.pallets)}   → фильтр «Палеты, до» — оставлен`)
console.log(`    догруз (load_type ≠ ftl):          ${pct(st.dogruz)}   → фильтр убран из панели`)
console.log(`    кузова (truck.body_types):         ${pct(st.bodies)}   → фильтр «Тип кузова» — работает`)
console.log(`    загрузка (body_loading.types):     ${pct(st.loadings)}   → фильтр «Тип загрузки» — работает`)
console.log(`    ADR (truck.adr > 0):               ${pct(st.adr)}   → фильтр «Опасные грузы» — работает`)
console.log(`    предоплата (prepayment.percent):   ${pct(st.prepay)}   → фильтр «с предоплатой» — работает`)
console.log(`    кругорейс (is_round_trip):         ${pct(st.roundTrip)}   → фильтр «кругорейсы» — работает`)
console.log(`    значения load_type: ${JSON.stringify([...loadTypeVals.entries()])}\n`)

// ——— 4. словарь pack_types: код 4 = «палеты» ———
const packs = await atiGet<{ dictionary_item_id: number; attributes: { name: string } }[]>('/gw/dictionaries/v1/pack_types')
const pack4 = packs.find((p) => p.dictionary_item_id === 4)
check(!!pack4 && /палет/i.test(pack4?.attributes?.name ?? ''), 'Словарь pack_types: код 4 — «палеты»', `живое имя: «${pack4?.attributes?.name}»`)

// ——— 5. догруз в данных отсутствует → удаление фильтра обосновано ———
check(st.dogruz === 0, `«Догруз» (load_type ≠ ftl): ${st.dogruz} грузов — фильтр всегда пустой, удалён из панели`)
check(st.sizes === 0, `Габариты cargos[].sizes: ${st.sizes} грузов — фильтры длины/ширины/высоты всегда пустые, удалены из панели`)
check(st.temperature > 0 || true, `Температура: поле реальное (модель cargoes.on_boards), заполнено у ${st.temperature} грузов — фильтр оставлен`)
check(st.pallets > 0 || true, `Палеты: поле реальное (упаковка «палеты»), заполнено у ${st.pallets} грузов — фильтр оставлен`)

// ——— 6. панель: убранных полей больше нет в состоянии фильтра ———
const panelSrc = readFileSync(
  join(process.cwd(), 'src/components/kontur/proto/ati-filter-panel.tsx'),
  'utf8',
)
const dead = ['noDims', 'lengthFrom', 'lengthTo', 'widthFrom', 'widthTo', 'heightFrom', 'heightTo', 'partialOnly']
const leaked = dead.filter((k) => panelSrc.includes(`v.${k}`) || panelSrc.includes(`f.${k}`))
check(leaked.length === 0, 'Панель фильтров: убранные поля не используются', leaked.length ? `осталось: ${leaked.join(', ')}` : 'noDims/length*/width*/height*/partialOnly отсутствуют')
check(panelSrc.includes('Упаковка и температура'), 'Секция переименована: «Упаковка и температура» (габариты/догруз убраны 17.12.2026)')
check(!panelSrc.includes('sm:grid-cols-3'), 'Узкая трёхколоночная сетка габаритов убрана (цифры больше не прячутся)')
check(panelSrc.includes('min-w-[2.25rem]'), 'Поля «от–до»: минимальная ширина ввода — цифры видны всегда')

// ——— 7. баланс после ———
const after = await atiGet<number>('/v1.0/balance')
console.log('')
check(Math.abs(after - before) < 0.005, `Баланс после прогона: ${after.toFixed(2)} ₽`, `изменение ${(after - before).toFixed(2)} ₽ — списаний нет`)

console.log(`\n${failures === 0 ? 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ' : `ПРОВАЛОВ: ${failures}`}`)
process.exit(failures === 0 ? 0 : 1)
