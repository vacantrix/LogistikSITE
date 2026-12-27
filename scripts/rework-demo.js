/**
 * Временные демо-данные для проверки раздела «Возвраты СТС и паспортов»:
 * несколько заявок со статусом DOCS_REVIEW + события возврата.
 *
 *   node scripts/rework-demo.js set    — включить демо-статусы (бэкап в rework-demo-backup.json)
 *   node scripts/rework-demo.js revert — вернуть как было (из бэкапа)
 */
const fs = require('fs')
const path = require('path')
const { PrismaClient } = require('@prisma/client')
const p = new PrismaClient()

const NUMBERS = ['Z-2301', 'Z-2305', 'Z-2306', 'Z-2298', 'Z-2295', 'Z-2307']
const DAYS = [9, 7, 5, 4, 2, 1]
const BACKUP = path.join(__dirname, 'rework-demo-backup.json')

async function set_() {
  const backup = {}
  for (let i = 0; i < NUMBERS.length; i++) {
    const n = NUMBERS[i]
    const r = await p.request.findUnique({ where: { number: n }, select: { id: true, number: true, status: true, verifyComment: true } })
    if (!r) { console.log('skip (нет):', n); continue }
    backup[n] = { id: r.id, status: r.status, verifyComment: r.verifyComment }
    await p.request.update({
      where: { id: r.id },
      data: {
        status: 'DOCS_REVIEW',
        verifyComment: r.number === 'Z-2307' ? r.verifyComment : 'Фотографии нечитаемые — перезагрузите пакет документов',
      },
    })
    await p.event.create({
      data: {
        requestId: r.id,
        type: 'RETURNED_TO_AGENT',
        message: 'Возвращено агенту: документы нечитаемые, перезагрузите сканы (демо-проверка раздела)',
        createdAt: new Date(Date.now() - DAYS[i] * 86_400_000 - i * 3_600_000),
      },
    })
  }
  fs.writeFileSync(BACKUP, JSON.stringify(backup, null, 1))
  console.log('DEMO ON, backup saved:', Object.keys(backup).join(', '))
}

async function revert() {
  if (!fs.existsSync(BACKUP)) { console.log('нет бэкапа'); return }
  const backup = JSON.parse(fs.readFileSync(BACKUP, 'utf8'))
  for (const [n, b] of Object.entries(backup)) {
    await p.request.update({
      where: { id: b.id },
      data: { status: b.status, verifyComment: b.verifyComment },
    })
  }
  const del = await p.event.deleteMany({ where: { type: 'RETURNED_TO_AGENT', message: { contains: '(демо-проверка раздела)' } } })
  fs.unlinkSync(BACKUP)
  console.log('DEMO OFF: статусы возвращены, демо-событий удалено:', del.count)
}

const cmd = process.argv[2]
;(cmd === 'set' ? set_() : revert()).catch((e) => { console.error(e); process.exit(1) }).finally(() => process.exit(0))
