import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs/promises'
import path from 'path'

/**
 * Приёмник краш-отчётов нативного APK (CrashTrap.kt, v0.2.1-pilot).
 * POST { app, device, os, stack } — строка дописывается в db/crash-reports.jsonl
 * и дублируется в консоль (dev.log) маркером [AZMZ-CRASH].
 * GET — последние отчёты (диагностика без adb/logcat).
 */

const FILE = path.join(process.cwd(), 'db', 'crash-reports.jsonl')
const MAX_STACK = 8000

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>
    const record = {
      ts: Date.now(),
      app: typeof body.app === 'string' ? body.app : 'unknown',
      device: typeof body.device === 'string' ? body.device : '',
      os: typeof body.os === 'string' ? body.os : '',
      stack: typeof body.stack === 'string' ? body.stack.slice(0, MAX_STACK) : String(body.stack ?? ''),
    }
    await fs.appendFile(FILE, JSON.stringify(record) + '\n', 'utf8')
    console.log('[AZMZ-CRASH]', record.device, '|', record.os, '|', record.stack.split('\n').find(l => l.includes('Exception') || l.includes('Error')) ?? '')
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false, error: 'bad crash report' }, { status: 400 })
  }
}

export async function GET() {
  try {
    const text = await fs.readFile(FILE, 'utf8')
    const lines = text.trim().split('\n').filter(Boolean).slice(-20)
    const reports = lines.map(l => {
      try { return JSON.parse(l) } catch { return { raw: l } }
    })
    return NextResponse.json({ ok: true, count: reports.length, reports })
  } catch {
    return NextResponse.json({ ok: true, count: 0, reports: [] })
  }
}
