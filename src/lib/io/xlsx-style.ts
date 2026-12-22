/**
 * Стилевой сборщик xlsx — цветные таблицы Excel без новых зависимостей.
 *
 * Зачем: выгрузки платформы должны быть не просто «колонки и строки», а
 * оформленными таблицами — цветная шапка, полосатые строки, подсветка
 * состояний (в пути — фиолетовый, завершено — зелёный, ремонт — красный).
 * Библиотека xlsx (SheetJS CE) стили ячеек не пишет, поэтому книга Excel
 * собирается вручную: zip-контейнер берётся у lib/zip.ts, XML-части
 * (workbook/styles/sheets) пишутся здесь.
 *
 * API:
 *   const buf = buildStyledXlsx([
 *     { name: 'Рейсы', columns: [{ header: 'Дата', width: 12 }], rows: [[{ v: '18.12.2026' }, { v: 'В пути', fill: 'EDE9FE' }]] },
 *   ])
 *
 * Файл открывается Excel/LibreOffice/SheetJS: строки-заголовки закреплены,
 * включён автофильтр, ширины колонок — из описания.
 */
import { buildZip, type ZipEntry } from '@/lib/zip'

// ————————————————————————— типы —————————————————————————

export interface StyledColumn {
  /** заголовок колонки */
  header: string
  /** ширина в символах */
  width: number
  /** выравнивание данных (заголовок всегда по центру) */
  align?: 'left' | 'center' | 'right'
}

export interface StyledCell {
  v: string | number | boolean | null
  /** заливка ячейки, hex RRGGBB */
  fill?: string
  /** цвет текста, hex RRGGBB */
  color?: string
  bold?: boolean
  align?: 'left' | 'center' | 'right'
}

export interface StyledSheet {
  name: string
  columns: StyledColumn[]
  /** строки: ячейка — либо объект со стилем, либо готовое значение */
  rows: (StyledCell | string | number | boolean | null)[][]
  /** полосатые строки (по умолчанию включено) */
  zebra?: boolean
  /** закрепить строку заголовков (по умолчанию включено) */
  freeze?: boolean
  /** автофильтр по заголовкам (по умолчанию включено) */
  autoFilter?: boolean
}

// ————————————————————————— цвета темы —————————————————————————

/** тёмно-синяя шапка (белый жирный текст) */
export const XLSX_HEADER_BG = '1F3864'
/** полоса «зебры» */
export const XLSX_ZEBRA_BG = 'F4F7FB'
/** граница тонких линий */
export const XLSX_BORDER = 'D8DFE8'

// ————————————————————————— XML-примитивы —————————————————————————

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** hex RRGGBB → ARGB для xlsx (прозрачный альфа-канал) */
const argb = (rgb: string): string => `FF${rgb}`

/** ссылка колонки: 0→A, 25→Z, 26→AA */
function colRef(i: number): string {
  let s = ''
  let n = i + 1
  while (n > 0) {
    const rem = (n - 1) % 26
    s = String.fromCharCode(65 + rem) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

// ————————————————————————— реестр стилей —————————————————————————

interface FontSpec { bold: boolean; color: string | null; size: number }
interface XfSpec {
  font: number
  fill: number
  border: number
  align: string | null
  wrap: boolean
}

class StyleBook {
  private fonts: FontSpec[] = [{ bold: false, color: null, size: 10 }]
  private fills: string[] = []
  private xfs: XfSpec[] = [{ font: 0, fill: 0, border: 0, align: null, wrap: false }]
  private fontKeys = new Map<string, number>()
  private fillKeys = new Map<string, number>()
  private xfKeys = new Map<string, number>()

  /** шрифт по описанию (0 — системный дефолт, не трогаем) */
  fontOf(spec: FontSpec): number {
    const key = JSON.stringify(spec)
    const found = this.fontKeys.get(key)
    if (found != null) return found
    const idx = this.fonts.push(spec) - 1
    this.fontKeys.set(key, idx)
    return idx
  }

  /** заливка сплошным цветом (индексы 0..1 занимает спецификация: none, gray125) */
  fillOf(rgb: string): number {
    const key = rgb.toUpperCase()
    const found = this.fillKeys.get(key)
    if (found != null) return found
    const idx = this.fills.push(key) - 1 + 2
    this.fillKeys.set(key, idx)
    return idx
  }

  /** стиль ячейки → индекс cellXfs */
  xf(font: number, fill: number, border: boolean, align: string | null, wrap: boolean): number {
    const borderIdx = border ? 1 : 0
    const key = `${font}|${fill}|${borderIdx}|${align}|${wrap}`
    const found = this.xfKeys.get(key)
    if (found != null) return found
    const idx = this.xfs.push({ font, fill, border: borderIdx, align, wrap }) - 1
    this.xfKeys.set(key, idx)
    return idx
  }

  /** styles.xml целиком */
  xml(): string {
    const fontsXml = this.fonts
      .map((f) => `<font><sz val="${f.size}"/>${f.bold ? '<b/>' : ''}${f.color ? `<color rgb="${argb(f.color)}"/>` : ''}<name val="Arial"/></font>`)
      .join('')
    // 0 — none, 1 — gray125 (обязательные), далее сплошные из реестра
    const fillsXml = [
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      ...this.fills.map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${argb(c)}"/><bgColor indexed="64"/></patternFill></fill>`),
    ].join('')
    const bordersXml = [
      '<border><left/><right/><top/><bottom/><diagonal/></border>',
      `<border><left style="thin"><color rgb="${argb(XLSX_BORDER)}"/></left><right style="thin"><color rgb="${argb(XLSX_BORDER)}"/></right><top style="thin"><color rgb="${argb(XLSX_BORDER)}"/></top><bottom style="thin"><color rgb="${argb(XLSX_BORDER)}"/></bottom><diagonal/></border>`,
    ].join('')
    const cellXfsXml = this.xfs
      .map((x) => {
        const alignment = x.align || x.wrap
          ? `<alignment${x.align ? ` horizontal="${x.align}"` : ''}${x.wrap ? ' wrapText="1"' : ''} vertical="center"/>`
          : '<alignment vertical="center"/>'
        return `<xf numFmtId="0" fontId="${x.font}" fillId="${x.fill}" borderId="${x.border}" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`
      })
      .join('')
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="0"/><fonts count="' + (this.fonts.length) + '">' + fontsXml + '</fonts>' +
      '<fills count="' + (this.fills.length + 2) + '">' + fillsXml + '</fills>' +
      '<borders count="2">' + bordersXml + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + this.xfs.length + '">' + cellXfsXml + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Обычный" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    )
  }
}

// ————————————————————————— лист —————————————————————————

function sheetXml(sheet: StyledSheet, styles: StyleBook): string {
  const zebra = sheet.zebra !== false
  const freeze = sheet.freeze !== false
  const autoFilter = sheet.autoFilter !== false

  // стили (регистрируются до сборки XML)
  const headerFont = styles.fontOf({ bold: true, color: 'FFFFFF', size: 10 })
  const bodyFont = styles.fontOf({ bold: false, color: null, size: 10 })
  const boldFont = styles.fontOf({ bold: true, color: null, size: 10 })
  const sHeader = styles.xf(headerFont, styles.fillOf(XLSX_HEADER_BG), true, 'center', true)

  const colsCount = sheet.columns.length
  const lastCol = colRef(Math.max(colsCount - 1, 0))
  const totalRows = sheet.rows.length + 1

  // ширины колонок
  const colsXml = sheet.columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(c.width + 2, 6)}" customWidth="1"/>`)
    .join('')

  // строка заголовков
  const headerRow = `<row r="1" ht="24" customHeight="1" s="1" customFormat="1">${sheet.columns
    .map((c, i) => `<c r="${colRef(i)}1" s="${sHeader}" t="inlineStr"><is><t xml:space="preserve">${esc(c.header)}</t></is></c>`)
    .join('')}</row>`

  // строки данных
  const bodyRows = sheet.rows
    .map((row, r) => {
      const rowIdx = r + 2
      const zebraFill = zebra && r % 2 === 1 ? XLSX_ZEBRA_BG : null
      const cells = sheet.columns
        .map((col, ci) => {
          const raw = row[ci] ?? null
          const cell: StyledCell = raw != null && typeof raw === 'object' ? (raw as StyledCell) : { v: raw as string | number | boolean | null }
          const align = cell.align ?? col.align ?? (typeof cell.v === 'number' ? 'right' : 'left')
          const fill = cell.fill ?? zebraFill
          const font = cell.bold ? boldFont : bodyFont
          const style = styles.xf(font, fill ? styles.fillOf(fill) : 0, true, align, false)
          const ref = `${colRef(ci)}${rowIdx}`
          if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
            return `<c r="${ref}" s="${style}"><v>${cell.v}</v></c>`
          }
          const text = cell.v == null ? '' : String(cell.v)
          return text === '' ? `<c r="${ref}" s="${style}"/>` : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`
        })
        .join('')
      return `<row r="${rowIdx}" ht="18">${cells}</row>`
    })
    .join('')

  const pane = freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''
  const filter = autoFilter && sheet.rows.length > 0 ? `<autoFilter ref="A1:${lastCol}${totalRows}"/>` : ''

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${lastCol}${Math.max(totalRows, 1)}"/>` +
    `<sheetViews><sheetView xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" workbookViewId="0">${pane}</sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="18"/>' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${headerRow}${bodyRows}</sheetData>` +
    filter +
    '</worksheet>'
  )
}

// ————————————————————————— книга —————————————————————————

/** Собрать книгу Excel (xlsx) из стилевых листов */
export function buildStyledXlsx(sheets: StyledSheet[]): Buffer {
  const styles = new StyleBook()
  const sheetXmls = sheets.map((s) => sheetXml(s, styles))
  // прогон стилей: sheetXml регистрирует их в общем StyleBook — styles.xml пишем после
  const sheetNames = sheets.map((s) => s.name)

  // [Content_Types].xml
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheetNames
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>'

  // _rels/.rels
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>'

  // xl/workbook.xml
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${sheetNames
      .map((name, i) => `<sheet name="${esc(name).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets>` +
    '</workbook>'

  // xl/_rels/workbook.xml.rels
  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetNames
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('') +
    `<Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>'

  const entries: ZipEntry[] = [
    { path: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { path: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { path: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { path: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
    { path: 'xl/styles.xml', data: Buffer.from(styles.xml(), 'utf8') },
    ...sheetXmls.map((xml, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(xml, 'utf8') })),
  ]
  return buildZip(entries)
}
