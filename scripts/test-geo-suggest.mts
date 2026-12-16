/**
 * Живая проверка гео-автокомплита городов ATI.SU (бесплатный метод раздела
 * «Словари адресов»: POST /gw/gis-dict/v1/autocomplete/suggestions).
 *
 *   bun scripts/test-geo-suggest.mts
 */
import { suggestAtiCities } from '@/lib/kontur/atisu/geo'
import { db } from '@/lib/kontur/db'

let failures = 0
const check = (ok: boolean, label: string, detail = ''): void => {
  if (!ok) failures++
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ' · ' + detail : ''}`)
}

// ——— подсказки по префиксу ———
const rostov = await suggestAtiCities('Ростов')
check(rostov.length > 0, `«Ростов» → ${rostov.length} подсказок`)
const rnd = rostov.find((r) => r.cityId === 200)
check(rnd != null, 'Ростов-на-Дону (city_id 200) в подсказках', rnd ? `${rnd.shortType} ${rnd.name} · ${rnd.region} · ${rnd.lat},${rnd.lng}` : '')
check(rostov.every((r) => r.cityId > 0 && r.name.length > 0), 'каждая подсказка с city_id и именем')

// кэш: повторный вызов — мгновенно, тот же результат
const again = await suggestAtiCities('Ростов')
check(again.length === rostov.length && again[0]?.cityId === rostov[0]?.cityId, 'кэш префикса: повторный вызов согласован')

// короткий префикс — без запроса
const short = await suggestAtiCities('Р')
check(short.length === 0, 'префикс <2 символов — пустой список без запроса')

// другой регион
const voronezh = await suggestAtiCities('Воронеж')
const vrn = voronezh.find((r) => r.name === 'Воронеж')
check(vrn != null, '«Воронеж» найден', vrn ? `id ${vrn.cityId} · ${vrn.region}` : '')

// ——— найденные города дописаны в кэш AtiCity (координаты для карты) ———
const cityRow = await db.atiCity.findUnique({ where: { id: 200 } })
check(cityRow != null && cityRow.lat != null && cityRow.lng != null, 'Ростов-на-Дону закэширован в AtiCity', cityRow ? `${cityRow.name} @ ${cityRow.lat},${cityRow.lng}` : 'нет строки')

console.log(`\n${failures === 0 ? 'ИТОГ: ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ — автокомплит городов работает, метод бесплатный' : `ИТОГ: ПРОВАЛОВ ${failures}`}`)
process.exit(failures === 0 ? 0 : 1)
