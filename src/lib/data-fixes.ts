/**
 * Приведение старых данных к справочникам — при старте сервера (instrumentation.ts).
 * Идемпотентно: повторный запуск ничего не меняет.
 *  — точки маршрута «Завод», «Порт», «Склад», «Новороссийск (порт)» → города
 *    справочника точек («Абинск», «Санкт-Петербург», …);
 *  — груз без ссылки на справочник получает её, если название однозначно
 *    узнаётся (например, «металлолом» → «Перевозка металлолома»);
 *  — «АО «АЭМЗ»» в реквизитах документов ЭДО → «ООО «АЭМЗ»»; поручение экспедитору — номер ПОР-…;
 *  — фейковые подписи «КЭП АЭМЗ»/«КЭП перевозчика» в старых документах (автодобор
 *    закрытых рейсов до Диадока) — честная «Отметка платформы»; подписи из Диадока не трогаем;
 *  — дубли документов ЭДО одного вида по рейсу (одновременный добор) — лишние
 *    копии удаляются, остаётся самая ранняя (отправленные в Диадок не трогаем);
 *  — личные deny-исключения, противоречащие собственному шаблону должности
 *    (перенос из пустой матрицы запрещал даже администратору удаление записей
 *    справочника и управление архивом), — снимаются: право возвращает шаблон.
 */
import { db } from '@/lib/db'
import { legacyPointValue } from '@/lib/points'
import { ensureOwnFleetCarrier } from '@/lib/kontur/db'

export async function normalizeLegacyData(): Promise<void> {
  // единый справочник парка: служебный перевозчик-«АЭМЗ» (ownFleet) — контейнер
  // собственных водителей и техники в общих таблицах Driver/Truck/Trailer
  try {
    await ensureOwnFleetCarrier()
  } catch (e) {
    console.error('[data-fixes] не удалось создать перевозчика собственного парка', e)
  }
  const requests = await db.request.findMany({
    select: { id: true, fromPoint: true, toPoint: true, cargo: true, cargoTypeId: true },
  })
  const cargoTypes = await db.cargoType.findMany({ select: { id: true, name: true } })
  // ключ груза — последнее слово названия без окончаний: «металлолома» и «металлолом» совпадут
  const stem = (v: string) => v.toLowerCase().replace(/[^а-яё ]/g, ' ').trim().split(/\s+/).pop()?.slice(0, 7) ?? ''

  let points = 0
  let cargo = 0
  for (const r of requests) {
    const data: { fromPoint?: string; toPoint?: string; cargo?: string; cargoTypeId?: string } = {}
    // старые короткие значения («Завод», «Порт») → города справочника;
    // свободные адреса заявок (с запятой/цифрами) не трогаются
    const from = legacyPointValue(r.fromPoint)
    const to = legacyPointValue(r.toPoint)
    if (from && from !== r.fromPoint) data.fromPoint = from
    if (to && to !== r.toPoint) data.toPoint = to
    if (!r.cargoTypeId) {
      const key = stem(r.cargo)
      const hits = key ? cargoTypes.filter((c) => stem(c.name) === key) : []
      if (hits.length === 1) {
        data.cargoTypeId = hits[0].id
        data.cargo = hits[0].name
      }
    }
    if (Object.keys(data).length === 0) continue
    await db.request.update({ where: { id: r.id }, data })
    if (data.fromPoint || data.toPoint) points++
    if (data.cargoTypeId) cargo++
  }
  const etrn = await db.event.updateMany({
    where: { type: 'ETRN_SENT', message: { contains: 'Логистика.Про' } },
    data: { message: 'Транспортная накладная подготовлена — ждёт подписания сторонами' },
  })
  const org = await db.$executeRaw`UPDATE "EdoDocument" SET payload = REPLACE(payload, 'АО «АЭМЗ»', 'ООО «АЭМЗ»') WHERE payload LIKE '%АО «АЭМЗ»%'`
    // профили сотрудников — та же организационно-правовая форма, что в документах
    + await db.$executeRaw`UPDATE "Profile" SET "companyName" = 'ООО «АЭМЗ»' WHERE "companyName" = 'АО «АЭМЗ»'`
  // поручение экспедитору нумеруется ПОР-…, а не ЗАК-… (как заказ-заявка перевозчику)
  const orderNo = await db.$executeRaw`UPDATE "EdoDocument" SET number = 'ПОР-' || SUBSTR(number, 5) WHERE kind = 'ORDER' AND party = 'EXPEDITOR' AND number LIKE 'ЗАК-%'`
  // старые автоподписи закрытых рейсов называли отметку платформы КЭП — пишем честно;
  // подписанные в Диадоке («КЭП АЭМЗ · подписано в Диадоке») не трогаем
  const kepAemz = await db.$executeRaw`UPDATE "EdoDocument" SET "aemzSigner" = 'Отметка платформы (Диадок не подключён)' WHERE "aemzSigner" = 'КЭП АЭМЗ' AND "diadocMessageId" IS NULL`
  const kepParty = await db.$executeRaw`UPDATE "EdoDocument" SET "partySigner" = 'Отметка платформы (Диадок не подключён)' WHERE "partySigner" IN ('КЭП перевозчика', 'КЭП экспедитора') AND "diadocMessageId" IS NULL`
  const kepLine = await db.$executeRaw`UPDATE "EdoDocument" SET payload = REPLACE(payload, 'подписи КЭП сторон', 'подписи сторон') WHERE payload LIKE '%подписи КЭП сторон%'`
  const texts = etrn.count + org + orderNo + kepAemz + kepParty + kepLine

  const edoDocs = await db.edoDocument.findMany({
    select: { id: true, requestId: true, kind: true, aemzSigned: true, partySigned: true, diadocMessageId: true },
    orderBy: { createdAt: 'asc' },
  })
  const seen = new Set<string>()
  const dupes: string[] = []
  for (const d of edoDocs) {
    const key = `${d.requestId}:${d.kind}`
    if (!seen.has(key)) { seen.add(key); continue }
    // договорной документ (ORDER) платформа добирает сама, в том числе сразу подписанным
    // у закрытых рейсов, — его копии лишние всегда; прочие — только неподписанные
    if (!d.diadocMessageId && (d.kind === 'ORDER' || (!d.aemzSigned && !d.partySigned))) dupes.push(d.id)
  }
  if (dupes.length) {
    await db.edoDocument.deleteMany({ where: { id: { in: dupes } } })
    console.log(`[data-fixes] удалены дубли документов ЭДО: ${dupes.length}`)
  }

  // Личные deny-исключения, противоречащие собственному шаблону пользователя:
  // перенос из пустой прежней матрицы запрещал даже администратору удаление
  // записей справочника и управление архивом. Право возвращает шаблон должности;
  // осознанно запретить человек может сам в «Профилях и доступах» — такой запрет
  // пишется уже с другой причиной и этой чисткой не трогается.
  const bogusDeny = await db.$executeRawUnsafe(`
    DELETE FROM PermException
     WHERE effect = 'deny' AND reason LIKE 'Перенесено из прежних%'
       AND EXISTS (SELECT 1 FROM User u
                    JOIN TemplatePerm p ON u.templateId = p.templateId
                    WHERE u.id = PermException.userId AND p.key = PermException.key)`)
  if (bogusDeny) console.log(`[data-fixes] сняты deny-исключения, противоречащие шаблону должности: ${bogusDeny}`)

  if (points || cargo || texts) {
    console.log(`[data-fixes] точки маршрута приведены к городам: ${points}, груз связан со справочником: ${cargo}, старые тексты обновлены: ${texts}`)
  }
}
