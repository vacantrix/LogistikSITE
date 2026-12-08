/**
 * Одноразовая вставка демо-обраток для скоринга (этап 3) в РАБОЧУЮ базу:
 * два окупающихся груза ATI.SU «в силе» без состава из Геленджика — туда,
 * где после выгрузки ждёт обратку состав рейса Абинск → Геленджик.
 * Идемпотентно по loadId. Те же сделки добавлены в src/lib/kontur/seed.ts.
 * Запуск: bun scripts/backhaul-demo-deals.ts
 */
import { db } from '../src/lib/kontur/db'

const isoDay = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10)
const daysAgo = (d: number) => new Date(Date.now() - d * 86400000)
const minutesAgo = (m: number) => new Date(Date.now() - m * 60000)

const deals = [
  {
    loadId: '2341-9042', atiId: 512433,
    from: 'Геленджик', fromRegion: 'Краснодарский край', to: 'Краснодар', toRegion: 'Краснодарский край', km: 180,
    bodies: 'тент', cargo: 'Оборудование в ящиках', weightT: 8, volumeM3: 46,
    loadDateFrom: isoDay(1), loadDateTo: isoDay(1),
    rate: 14500, perKm: 80.6, payment: 'cashless_vat', ndsPct: 22,
    carrierFirm: 'ООО «ЮгТоргСервис»', carrierRating: 4.7,
    contactName: 'Гончаров Руслан Ильич', contactPhone: '+7 861 555-19-08',
    stage: 'full', status: 'active',
    comment: 'Заявка в силе через ATI.Docs, погрузка со склада на Тельмана, straps обязательны',
    agreedAt: daysAgo(1), docsAt: minutesAgo(220), createdById: 'seed', createdByName: 'Морозова А. С.',
  },
  {
    loadId: '2341-9117', atiId: 512508,
    from: 'Геленджик', fromRegion: 'Краснодарский край', to: 'Новороссийск', toRegion: 'Краснодарский край', km: 60,
    bodies: 'тент', cargo: 'Бытовая техника в коробах', weightT: 6, volumeM3: 60,
    loadDateFrom: isoDay(1), loadDateTo: isoDay(2),
    rate: 5600, perKm: 93.3, payment: 'cashless', ndsPct: 22,
    carrierFirm: 'ИП Фомичев А.А.', carrierRating: 4.1,
    contactName: 'Фомичев Аркадий Андреевич', contactPhone: '+7 918 555-64-31',
    stage: 'full', status: 'active',
    comment: 'Мягкие мешки и короба, выгрузка на причале, работа сутки',
    agreedAt: daysAgo(1), docsAt: minutesAgo(140), createdById: 'seed', createdByName: 'Соколов Д. А.',
  },
] as const

async function main() {
  for (const d of deals) {
    const existing = await db.atiDeal.findUnique({ where: { loadId: d.loadId } })
    if (existing && existing.status === 'active') {
      console.log(`= ${d.loadId} ${d.from} → ${d.to} уже есть (${existing.stage}) — пропущено`)
      continue
    }
    if (existing) {
      await db.atiDeal.update({ where: { loadId: d.loadId }, data: { ...d } as never })
      console.log(`~ ${d.loadId} ${d.from} → ${d.to} обновлена`)
    } else {
      await db.atiDeal.create({ data: { ...d } as never })
      console.log(`+ ${d.loadId} ${d.from} → ${d.to} вставлена`)
    }
  }
  const active = await db.atiDeal.findMany({ where: { status: 'active' }, select: { loadId: true, from: true, to: true, stage: true, rate: true, km: true } })
  console.log('Активные сделки после вставки:')
  for (const a of active) console.log(`  ${a.from} → ${a.to} · ${a.km} км · ${a.rate} ₽ · ${a.stage}`)
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
