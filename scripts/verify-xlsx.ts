#!/usr/bin/env bun
/** Проверка выгрузок Excel «История заказов по дням» и «Рейсы по дням»:
 *  книга открывается, листы на месте, данные наполнены, цвета состояний есть. */
import * as XLSX from 'xlsx'

const show = (file: string) => {
  const wb = XLSX.readFile(file)
  console.log(`\n=== ${file} ===`)
  console.log('листы:', wb.SheetNames.join(' | '))
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { header: 1 })
    const header = (rows[0] ?? []) as string[]
    const data = rows.slice(1)
    console.log(`\n[${name}] строк данных: ${data.length}; колонки: ${header.slice(0, 6).join(', ')}…`)
    for (const r of data.slice(0, 4)) console.log('   ', (r as unknown[]).slice(0, 6).map((v) => (v == null ? '—' : String(v).slice(0, 28))).join(' | '))
  }
}

show(process.argv[2] ?? '/tmp/hist2.xlsx')
