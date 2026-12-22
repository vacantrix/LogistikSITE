/**
 * Сборка и разбор xlsx для кнопок «Загрузить» и «Выгрузить».
 *
 * Шаблон загрузки: лист с заголовками и строкой-примером + лист «Инструкция».
 * Выгрузка: те же заголовки + живые строки. Формат — Excel (xlsx), для чтения
 * принимаются и xlsx, и csv (Excel сохраняет «лист как CSV»).
 *
 * Книги собираются стилевым писателем (xlsx-style.ts): тёмно-синяя шапка с
 * белым жирным текстом, полосатые строки, тонкие рамки, закреплённая строка
 * заголовков и автофильтр — выгрузки и шаблоны платформы выглядят аккуратно
 * сразу после открытия, без ручного форматирования.
 */
import * as XLSX from 'xlsx'
import type { IoColumn, IoDataset, IoRow, IoValue } from './registry'
import { buildStyledXlsx, type StyledSheet } from './xlsx-style'

const TODAY = (): string => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

const mime = (name: string): string =>
  name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Лист данных набора: колонки набора → колонки стилевого писателя */
function dataSheet(name: string, columns: IoColumn[], rows: IoValue[][]): StyledSheet {
  return {
    name,
    columns: columns.map((c) => ({ header: c.header, width: c.width })),
    rows: rows.map((row) => row.map((v) => v ?? '')),
  }
}

/** Шаблон загрузки: заголовки + строка-пример + лист «Инструкция» */
export function buildTemplateBook(dataset: IoDataset): Buffer {
  const instruction: StyledSheet = {
    name: 'Инструкция',
    columns: [{ header: `Как заполнять «${dataset.sheet}»`, width: 110 }],
    rows: [
      [`Как заполнять «${dataset.sheet}»`],
      [null],
      ...dataset.instruction.map((line, i) => [`${i + 1}. ${line}`] as (string | null)[]),
      [null],
      ['Заполненный файл загружается кнопкой «Загрузить» в разделе платформы.'],
    ],
    zebra: false,
    freeze: false,
    autoFilter: false,
  }
  return buildStyledXlsx([
    dataSheet(dataset.sheet, dataset.columns, [dataset.columns.map((c) => c.example)]),
    instruction,
  ])
}

/** Выгрузка: заголовки + живые строки раздела */
export function buildExportBook(dataset: IoDataset, rows: IoRow[]): Buffer {
  const table = rows.map((row) => dataset.columns.map((c) => row[c.key] ?? ''))
  return buildStyledXlsx([dataSheet(dataset.sheet, dataset.columns, table)])
}

export function templateFileName(dataset: IoDataset): string {
  return `${dataset.file}-шаблон.xlsx`
}
export function exportFileName(dataset: IoDataset): string {
  return `${dataset.file}-${TODAY()}.xlsx`
}
export function fileMime(name: string): string {
  return mime(name)
}

/**
 * Разбор загруженного файла в строки набора. Строки сопоставляются колонкам
 * по заголовкам (как в шаблоне). Возвращает готовые для импорта объекты
 * { ключ колонки → значение } — только колонки набора, лишнее игнорируется.
 */
export function parseImportFile(buffer: Buffer, dataset: IoDataset): { rows: IoRow[]; skipped: number } {
  const wb = XLSX.read(buffer, { type: 'buffer' })
  const sheetName = wb.SheetNames.find((n) => n !== 'Инструкция') ?? wb.SheetNames[0]
  if (!sheetName) throw new Error('В файле нет листа с данными')
  const ws = wb.Sheets[sheetName]
  const aoa = XLSX.utils.sheet_to_json<IoValue[]>(ws, { header: 1, blankrows: false, defval: '' })
  if (!aoa.length) throw new Error('Файл пустой — нет ни одной строки')
  const header = (aoa[0] ?? []).map((h) => String(h ?? '').trim())
  const byHeader = new Map<string, number>()
  header.forEach((h, i) => { if (h) byHeader.set(h.toLowerCase(), i) })
  const colIndex = dataset.columns.map((c) => byHeader.get(c.header.toLowerCase()) ?? -1)
  const missing = dataset.columns.filter((c, i) => c.required && colIndex[i] === -1)
  if (missing.length) {
    throw new Error(`В файле нет обязательных столбцов: ${missing.map((c) => `«${c.header}»`).join(', ')} — скачайте шаблон и заполните его`)
  }
  const rows: IoRow[] = []
  let skipped = 0
  for (let r = 1; r < aoa.length; r++) {
    const line = aoa[r]
    const row: IoRow = {}
    let filled = false
    dataset.columns.forEach((c, i) => {
      const idx = colIndex[i]
      if (idx === -1 || idx >= line.length) return
      const v = line[idx]
      if (v !== '' && v !== null && v !== undefined) filled = true
      row[c.key] = typeof v === 'string' ? v.trim() : (v as IoValue)
    })
    if (!filled) { skipped++; continue } // пустые строки и «хвост» файла — молча пропускаем
    rows.push(row)
  }
  return { rows, skipped }
}
