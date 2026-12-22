/**
 * Минимальный ZIP-архиватор (метод STORE, без зависимостей).
 *
 * Зачем: пакет «водитель + тягач + прицеп» для пропуска скачивается одной
 * папкой — платформа собирает ZIP из фото и данных, не добавляя библиотек
 * (jszip/archiver) в проект. Сканы — уже сжатые JPEG: упаковка методом STORE
 * (без deflate) не тратит CPU и не увеличивает размер.
 *
 * Имена файлов — UTF-8 с установленным битом 0x0800 (General Purpose Bit 11):
 * кириллица корректно открывается в Проводнике Windows и штатными архиваторами.
 */

/** Один файл архива: путь внутри архива (может быть с папками «Водитель/…») */
export interface ZipEntry {
  path: string
  data: Buffer
}

// ---------------- CRC-32 (IEEE 802.3, полином 0xEDB88320) ----------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// ---------------- структура ZIP ----------------

/** DOS-дата/время (2+2 байта) — по текущему моменту создания архива */
function dosDateTime(d = new Date()): { date: number; time: number } {
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  return { date, time }
}

/** Собрать ZIP из файлов; пустой список — корректный пустой архив */
export function buildZip(entries: ZipEntry[]): Buffer {
  const { date, time } = dosDateTime()
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const crc = crc32(entry.data)
    const size = entry.data.length

    // ——— локальный заголовок файла (PK\x03\x04) ———
    // 0 сигнатура · 4 версия · 6 флаги · 8 метод · 10 время · 12 дата ·
    // 14 CRC · 18 сжатый · 22 исходный · 26 имя · 28 доп. поле
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(0x0014, 4) // версия распаковки 2.0
    local.writeUInt16LE(0x0800, 6) // бит 11: имя файла в UTF-8
    local.writeUInt16LE(0, 8) // метод STORE
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18) // сжатый = исходный (STORE)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28) // без доп. поля
    chunks.push(local, name, entry.data)

    // ——— запись центрального каталога (PK\x01\x02) ———
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(0x0014, 4) // версия создателя (2.0 — нужна для UTF-8 флага)
    dir.writeUInt16LE(0x0014, 6) // версия распаковки
    dir.writeUInt16LE(0x0800, 8)
    dir.writeUInt16LE(0, 10) // STORE
    dir.writeUInt16LE(time, 12)
    dir.writeUInt16LE(date, 14)
    dir.writeUInt32LE(crc, 16)
    dir.writeUInt32LE(size, 20)
    dir.writeUInt32LE(size, 24)
    dir.writeUInt16LE(name.length, 28)
    dir.writeUInt16LE(0, 30) // доп. поле
    dir.writeUInt16LE(0, 32) // комментарий
    dir.writeUInt16LE(0, 34) // номер диска
    dir.writeUInt16LE(0, 36) // внутренние атрибуты
    dir.writeUInt32LE(0, 38) // внешние атрибуты
    dir.writeUInt32LE(offset, 42) // смещение локального заголовка
    central.push(dir, name)

    offset += 30 + name.length + size
  }

  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4) // номер диска
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20) // комментарий

  return Buffer.concat([...chunks, centralBuf, end])
}

// ---------------- утилиты для сборки пакета ----------------

/** Безопасное имя файла/папки: без разделителей путей и управляющих символов */
export function safeName(name: string, fallback = 'file'): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()
  return cleaned === '' ? fallback : cleaned
}

/** Расширение из имени файла (".jpg"); PDF/не-картинка — исходное расширение */
export function extOf(fileName: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(fileName.trim())
  return m ? `.${m[1].toLowerCase()}` : ''
}

/** data:<mime>[;base64],<payload> → байты (фото платформы хранятся в dataUri) */
export function dataUriToBuffer(dataUri: string): Buffer | null {
  const m = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(;[^,]*)?,([\s\S]*)$/i.exec(dataUri)
  if (!m) return null
  try {
    const isBase64 = (m[2] ?? '').toLowerCase().includes('base64')
    return isBase64 ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8')
  } catch {
    return null
  }
}

/** Уникальный путь внутри архива: при совпадении добавляет « (2)», « (3)»… */
export class ZipPathUniquifier {
  private used = new Set<string>()

  unique(path: string): string {
    if (!this.used.has(path)) {
      this.used.add(path)
      return path
    }
    const dot = path.lastIndexOf('.')
    const stem = dot > 0 ? path.slice(0, dot) : path
    const ext = dot > 0 ? path.slice(dot) : ''
    let i = 2
    let candidate = `${stem} (${i})${ext}`
    while (this.used.has(candidate)) {
      i += 1
      candidate = `${stem} (${i})${ext}`
    }
    this.used.add(candidate)
    return candidate
  }
}
