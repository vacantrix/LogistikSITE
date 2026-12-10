// ЖУРНАЛ работы по заявке ATI.SU (DispatchAtiDealEvent): «до кого дозвонился,
// с кем связался и на что договорился» — каждая запись — род шага, автор,
// контакт и исход/комментарий. Пишется из действий логиста (встречное
// предложение, звонок, стадия, документы, план) и автоприёма.
import { db } from '@/lib/kontur/db'

/** Записать шаг в журнал заявки. */
export async function logDealEvent(dealId: string, data: {
  kind: string
  userName?: string | null
  contactName?: string | null
  result?: string | null
  comment?: string | null
}): Promise<void> {
  await db.atiDealEvent.create({
    data: {
      dealId,
      kind: data.kind,
      userName: data.userName ?? null,
      contactName: data.contactName ?? null,
      result: data.result ?? null,
      comment: data.comment?.trim() ? data.comment.trim() : null,
    },
  })
}
