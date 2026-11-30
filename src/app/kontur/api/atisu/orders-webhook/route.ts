import { NextResponse } from 'next/server'
import { applyWebhookMessage, getWebhookKey, verifyWebhookAuth } from '@/lib/kontur/atisu/orders'
import { audit } from '@/lib/kontur/audit'

export const dynamic = 'force-dynamic'

// Вебхук ATI.SU (тема «orders») — мгновенный канал автоприёма: биржа присылает
// сообщение, как только по заказу произошло событие (грузовладелец принял
// встречное предложение — сделка ушла в «Заявки», сменился статус, обменяны
// документы), и заявка сразу появляется в «Моих заявках» раздела ATI.SU —
// руками вносить ничего не нужно. Протокол — официальная документация
// «Вебхуки» / «Аутентификация запросов вебхуков» (ati.su/developers):
//
//   GET  /kontur/api/atisu/orders-webhook?challenge=…&topic=orders&status=verification…
//        — верификация подписки: ответом обязана быть JSON-строка с содержимым
//          challenge (в течение 20 секунд); прочие GET — оповещения о состоянии
//          вебхука (провал верификации/отправки), ответа не ждут;
//
//   POST /kontur/api/atisu/orders-webhook?topic=orders
//        — сообщение {topic, entities: [{entity_id, action_date, entity}],
//          is_retry}: сущности {load_copy, deal} становятся заявками.
//          Заголовок Authorization: HMAC-SHA-256 Credential=…&SignedHeaders=
//          Date;Digest;Host&Signature=… — подпись сверяется ключом hook.key
//          зарегистрированной подписки; без ключа (подписка не зарегистриро-
//          вана) — запасной секрет ATISU_WEBHOOK_SECRET; без обоих — приём
//          открыт (стенд/до настройки), событие пишется в журнал.
//
// Ожидается ответ 2xx в течение 20 секунд — обработка не блокирует ответ.

const SHARED_SECRET = process.env.ATISU_WEBHOOK_SECRET ?? ''

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const challenge = searchParams.get('challenge')
  if (challenge) {
    // верификация: эхо challenge JSON-строкой (документация ATI.SU)
    return new Response(JSON.stringify(challenge), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }
  // оповещение о состоянии (status/verification_status/distribution_status…) —
  // фиксируем в журнал, отвечаем 200
  const what = searchParams.get('status') ?? searchParams.get('distribution_status') ?? 'state'
  void audit({
    actorRole: 'system',
    actorName: 'ATI.SU · вебхук',
    object: 'ati_webhook',
    objectId: 'orders',
    field: 'state',
    became: what,
    comment: `ATI.SU сообщил о состоянии вебхука: ${what}`,
  }).catch(() => {})
  return NextResponse.json({ ok: true })
}

export async function POST(req: Request) {
  // аутентификация сообщения: ключ зарегистрированной подписки (HMAC-SHA-256),
  // иначе — общий секрет ATISU_WEBHOOK_SECRET, иначе — открытый приём (стенд)
  const key = await getWebhookKey().catch(() => null)
  if (key) {
    if (!verifyWebhookAuth(req, key)) {
      void audit({
        actorRole: 'system',
        actorName: 'ATI.SU · вебхук',
        object: 'ati_webhook',
        objectId: 'orders',
        field: 'auth',
        became: 'rejected',
        comment: 'Сообщение вебхука отклонено: подпись HMAC-SHA-256 не совпала с ключом подписки',
      }).catch(() => {})
      return NextResponse.json({ error: { code: 'AUTH', message: 'Подпись вебхука не сошлась' } }, { status: 401 })
    }
  } else if (SHARED_SECRET) {
    const supplied = req.headers.get('x-ati-secret') ?? ''
    if (supplied !== SHARED_SECRET) {
      return NextResponse.json({ error: { code: 'AUTH', message: 'Неверный секрет вебхука' } }, { status: 401 })
    }
  } else {
    // подписка не зарегистрирована и секрет не задан: приём открыт (стенд),
    // но событие фиксируется — видно, что сообщение пришло без проверки
    void audit({
      actorRole: 'system',
      actorName: 'ATI.SU · вебхук',
      object: 'ati_webhook',
      objectId: 'orders',
      field: 'auth',
      became: 'open',
      comment: 'Сообщение вебхука принято без проверки подписи (подписка не зарегистрирована, секрет не задан)',
    }).catch(() => {})
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'VALIDATION', message: 'Пустое тело вебхука' } }, { status: 400 })
  }
  try {
    const r = await applyWebhookMessage(body)
    return NextResponse.json({
      ok: true,
      created: r.created,
      updated: r.updated,
      skipped: r.skipped,
      message: r.created > 0
        ? `Заявка заведена автоматически по вебхуку биржи (событий: ${r.deals.length})`
        : r.updated > 0
          ? `Заявка обновлена по вебхуку биржи`
          : 'Событие вебхука учтено',
    })
  } catch (e) {
    // битое сообщение не должно ронять канал: 200 — ATI не будет ретраить
    // невалидное бесконечно, ошибка видна в журнале платформы
    void audit({
      actorRole: 'system',
      actorName: 'ATI.SU · вебхук',
      object: 'ati_webhook',
      objectId: 'orders',
      field: 'parse',
      became: 'failed',
      comment: `Не удалось разобрать сообщение вебхука: ${e instanceof Error ? e.message : String(e)}`,
    }).catch(() => {})
    return NextResponse.json(
      { error: { code: 'VALIDATION', message: e instanceof Error ? e.message : 'Не удалось разобрать сообщение вебхука' } },
      { status: 200 },
    )
  }
}
