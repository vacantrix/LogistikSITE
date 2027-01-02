// СТОРОЖ КОШЕЛЬКА ATI.SU — второй рубеж защиты от платных списаний.
//
// Первый рубеж — белый список бесплатных методов в client.ts: платный или
// неизвестный вызов отклоняется ЛОКАЛЬНО, до отправки в сеть. Этот модуль —
// второй рубеж: баланс виртуального счёта ATI.SU замеряется не чаще раза в
// минуту (бесплатный метод GET /v1.0/balance, кэш в процессе); если баланс
// уменьшился с последнего замера (изменение тарификации ATI, платное
// действие извне) — каналы заказов и площадок автоматически отключаются
// с честной ошибкой: пользователь не платит молча.
import { db } from '@/lib/kontur/db'
import { atiGet } from './client'

/** кэш замера баланса: 60 с — метод бесплатный, но лишний раз не дёргаем */
const BALANCE_CACHE_MS = 60_000

let balanceCache: { at: number; value: number } | null = null

/** Прочитать баланс ATI.SU (кэш 60 с). null — баланс недоступен (сеть);
 *  при недоступности возвращается последнее известное значение. */
export async function sampleBalance(): Promise<number | null> {
  if (balanceCache && Date.now() - balanceCache.at < BALANCE_CACHE_MS) return balanceCache.value
  try {
    const v = await atiGet<number>('/v1.0/balance')
    if (typeof v === 'number' && Number.isFinite(v)) {
      balanceCache = { at: Date.now(), value: v }
    }
  } catch {
    // недоступен — остаётся кэш (или null)
  }
  return balanceCache?.value ?? null
}

/**
 * Замерить баланс и сравнить с последним сохранённым (AtiOrderSync.
 * walletBalanceRub). Уменьшился — оба канала (заказы и площадки) отключаются
 * автоматически, ставится walletCharged. Возвращает текст ошибки для канала
 * или null, если всё в порядке.
 */
export async function walletGuard(): Promise<string | null> {
  const balance = await sampleBalance()
  if (balance == null) return null
  const row = await db.atiOrderSync.findUnique({
    where: { id: 'main' },
    select: { walletBalanceRub: true, walletCharged: true },
  })
  if (row == null) return null
  const known = row.walletBalanceRub
  if (known != null && balance < known - 0.005) {
    const amount = (known - balance).toFixed(2)
    await db.atiOrderSync.update({
      where: { id: 'main' },
      data: {
        walletBalanceRub: balance,
        walletCharged: true,
        enabled: false,
        boardsEnabled: false,
        boardsLastError: `ATI.SU списал ${amount} ₽ с виртуального счёта — каналы автоматически отключены (сторож кошелька)`,
      },
    })
    return `ATI.SU списал ${amount} ₽ с виртуального счёта — каналы автоматически отключены. Проверьте историю операций в ATI.SU (Биллинг), прежде чем включать снова`
  }
  if (known !== balance) {
    await db.atiOrderSync.update({ where: { id: 'main' }, data: { walletBalanceRub: balance } })
  }
  return null
}
