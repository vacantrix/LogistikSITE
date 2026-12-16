/**
 * Проверка белого списка бесплатных методов ATI.SU (client.ts →
 * assertFreeEndpoint): каждый БЕСПЛАТНЫЙ метод платформы проходит, каждый
 * ПЛАТНЫЙ сервис ATI.SU и неизвестный путь — блокируется ДО отправки в сеть.
 *
 * Запуск: bun scripts/test-free-guard.mts
 */
import { assertFreeEndpoint, AtiError } from '@/lib/kontur/atisu/client'

type Case = [method: 'GET' | 'POST', path: string, allowed: boolean, note: string]

// БЕСПЛАТНЫЕ методы платформы (документация: разделы без пометки «Платные
// сервисы») + ПЛАТНЫЕ сервисы ATI.SU (api-panda-portal их не использует)
// + неизвестные/устаревшие пути — всё блокируется.
const CASES: Case[] = [
  // —— бесплатный контур платформы ——
  ['GET', '/v1.0/balance', true, 'биллинг: баланс (страховка бесплатности)'],
  ['GET', '/v1.0/firms/contact', true, 'фирмы: свой контакт'],
  ['GET', '/v1.0/firms/summary/238443', true, 'фирмы: карточка фирмы'],
  ['POST', '/v1.2/orders/search', true, 'заказы: поиск своих заказов'],
  ['GET', '/v2/boards/public/boards/list', true, 'площадки: список закрытых площадок'],
  ['GET', '/gw/dictionaries/v1/cartypes', true, 'словари: любой словарь'],
  ['GET', '/gw/dictionaries/v1/claim_types', true, 'словари: претензии'],
  ['GET', '/gw/marshak/v1/dictionaries/cartypes', true, 'запасное зеркало словарей'],
  ['POST', '/gw/gis-dict/v1/cities/by-ids', true, 'гео-словарь: города'],
  ['POST', '/gw/gis-dict/v1/regions/by-ids', true, 'гео-словарь: регионы'],
  ['POST', '/gw/gis-dict/v1/autocomplete/suggestions', true, 'гео-словарь: автокомплит'],
  ['GET', '/gw/search_loads/integration/v1/loads/search/by-boards', true, 'грузы закрытых площадок'],
  ['GET', '/gw/search_loads/integration/v1/loads/search/by-boards?skip=0&take=100&board_ids=abc', true, '…с query-строкой'],
  ['GET', '/gw/trucks/integrator/v1/trucks', true, 'ваши машины: список'],
  ['GET', '/gw/trucks/integrator/v1/trucks/count', true, 'ваши машины: счётчик'],
  ['POST', '/webhooks/v1/create', true, 'вебхуки: регистрация'],
  ['GET', '/webhooks/v1/status', true, 'вебхуки: список подписок'],
  ['GET', '/webhooks/v1/status/1b2a3c4d-0000-0000-0000-000000000000', true, 'вебхуки: состояние подписки'],
  ['POST', '/gw/cargo-counter-offers-api/integrator/v1/cargos/abc123/counter-offers', true, 'встречное предложение'],

  // —— ПЛАТНЫЕ сервисы ATI.SU (раздел документации «Платные сервисы») ——
  ['POST', '/v1.0/trucks/search/by-filter', false, 'ПЛАТНЫЙ: API Поиска транспорта'],
  ['GET', '/gw/average-rates/v1/rates', false, 'ПЛАТНЫЙ: Средние ставки'],
  ['GET', '/gw/similar-load-prices/v1/prices', false, 'ПЛАТНЫЙ: Ставки в похожих грузах'],
  ['GET', '/gw/index-by-directions/v1/index', false, 'ПЛАТНЫЙ: Индекс по направлениям'],
  ['GET', '/gw/active-carriers/v1/search', false, 'ПЛАТНЫЙ: Поиск активных перевозчиков'],
  ['GET', '/gw/routing/v1/distance', false, 'ПЛАТНЫЙ: Расчёт расстояний'],

  // —— публикации и прочие записи, которые платформа никогда не отправляет ——
  ['POST', '/gw/trucks/integrator/v1/trucks', false, 'публикация машины: DRY-RUN в платформе, сюда не доходит'],
  ['GET', '/v1.0/dictionaries/cartypes', false, 'устаревший v1.0 (документация: устарели)'],
  ['GET', '/v1.0/firms/summary/abc', false, 'мусорный путь (не число)'],
  ['POST', '/v1.2/orders/123/cancel', false, 'неизвестный платформе метод заказов'],
]

let failed = 0
for (const [method, path, allowed, note] of CASES) {
  let threw = false
  let msg = ''
  try {
    assertFreeEndpoint(method, path)
  } catch (e) {
    threw = true
    msg = e instanceof AtiError ? e.message : String(e)
  }
  const ok = threw !== allowed
  if (!ok) failed++
  console.log(`${ok ? '✓' : '✗'} ${method} ${path} — ${allowed ? 'пропущен' : 'ЗАБЛОКИРОВАН'} · ${note}${!allowed && threw ? '' : ''}`)
  if (!ok) console.log(`   ОЖИДАЛОСЬ: ${allowed ? 'заблокировать' : 'пропустить'}`)
}
console.log(`\n${failed === 0 ? 'ВСЕ ' + CASES.length + ' ПРОВЕРОК ПРОЙДЕНЫ' : 'ПРОВАЛЕНО: ' + failed}`)
process.exit(failed === 0 ? 0 : 1)
