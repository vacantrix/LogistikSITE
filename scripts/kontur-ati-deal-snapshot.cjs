// Снапшот/восстановление живой ATI-сделки (автоприём Липецк→Балаково, №113850)
// вокруг демо-ресета контура: seedDemo() затирает DispatchAtiDeal/Event.
// bun ati-deal-snapshot.cjs save|restore [файл]
const { Database } = require('bun:sqlite')
const mode = process.argv[2] || 'save'
const file = process.argv[3] || '/tmp/ati-deal-snapshot.json'
const db = new Database('/home/z/my-project/logistiksite/db/custom.db')

const rows = (t) => db.query(`SELECT * FROM ${t}`).all()
const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)

if (mode === 'save') {
  const deals = rows('DispatchAtiDeal')
  const events = rows('DispatchAtiDealEvent')
  require('fs').writeFileSync(file, JSON.stringify({ deals, events }, null, 1))
  console.log(`сохранено: сделок ${deals.length}, событий ${events.length} → ${file}`)
} else if (mode === 'restore') {
  const { deals, events } = JSON.parse(require('fs').readFileSync(file, 'utf8'))
  const dCols = cols('DispatchAtiDeal')
  const eCols = cols('DispatchAtiDealEvent')
  let restoredDeals = 0, restoredEvents = 0
  for (const d of deals) {
    const exists = db.query('SELECT id FROM DispatchAtiDeal WHERE id = ?').get(d.id)
    if (exists) continue
    const ph = dCols.map(() => '?').join(',')
    const q = (s) => '"' + s + '"'
    db.run(`INSERT OR IGNORE INTO DispatchAtiDeal (${dCols.map(q).join(',')}) VALUES (${ph})`, dCols.map((c) => d[c]))
    restoredDeals++
  }
  for (const e of events) {
    const exists = db.query('SELECT id FROM DispatchAtiDealEvent WHERE id = ?').get(e.id)
    if (exists) continue
    const ph = eCols.map(() => '?').join(',')
    const q = (s) => '"' + s + '"'
    db.run(`INSERT OR IGNORE INTO DispatchAtiDealEvent (${eCols.map(q).join(',')}) VALUES (${ph})`, eCols.map((c) => e[c]))
    restoredEvents++
  }
  console.log(`восстановлено: сделок ${restoredDeals}, событий ${restoredEvents}`)
} else {
  console.log('режим: save | restore')
}
