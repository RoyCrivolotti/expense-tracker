import { entryKey } from '#src/domain/capture/sameMoney.ts'
import type { Recommendation } from '#src/domain/ports/captureRecommendations.ts'
import type { AnsweredSame, CaptureSameStore } from '#src/domain/ports/captureSame.ts'
import { GET_RECOMMENDATION_SQL, toRecommendation, type RecommendationRow } from '../capture/captureRecommendationsSql'
import {
  ANSWER_ENTRY_SQL,
  ANSWER_PAYMENTS_SQL,
  CLOSE_SAME_SQL,
  COUNT_SAME_ANSWERS_SQL,
  JOIN_DECIDED_SQL,
  JOIN_WAITING_SQL,
  SAME_BLANK_SQL,
  SAME_FORGET_MESSAGE_SQL,
  SAME_NAME_SQL,
} from '../capture/captureSameSql'
import { withCardBills } from './d1CaptureCardBills'
import { moneyOf, withoutCardBills } from './d1CaptureSame'
import { withSuggestions } from './d1CaptureSuggestions'
import { missingSchema } from './d1CaptureSupport'

/** What a yes changes, every statement guarded by the yes itself. The payment is closed last. */
function yesStatements(
  db: D1Database,
  pair: readonly [string, string, string, string],
  { other, name, at }: AnsweredSame,
): D1PreparedStatement[] {
  const close = (entry: number | null) => db.prepare(CLOSE_SAME_SQL).bind(...pair, entry, at)
  const forget = db.prepare(SAME_FORGET_MESSAGE_SQL).bind(...pair)
  if ('payment' in other) {
    const { id } = other.payment
    const named = name === null ? [] : [db.prepare(SAME_NAME_SQL).bind(...pair, id, name)]
    return [...named, forget, db.prepare(JOIN_WAITING_SQL).bind(...pair, id), close(null)]
  }
  const { id, answeredBy } = other.entry
  return answeredBy === null
    ? [forget, db.prepare(SAME_BLANK_SQL).bind(...pair), close(id)]
    : [forget, db.prepare(JOIN_DECIDED_SQL).bind(...pair, answeredBy), close(null)]
}

/** The answer first, guarded by both items being as they were read, then what a yes changes. */
async function answerSame(
  db: D1Database,
  owner: string,
  answered: AnsweredSame,
): Promise<boolean> {
  const { payment, other, same, at } = answered
  const [sql, key, read] =
    'entry' in other
      ? ([ANSWER_ENTRY_SQL, entryKey(other.entry.id), other.entry] as const)
      : ([ANSWER_PAYMENTS_SQL, other.payment.id, other.payment] as const)
  const [a, b] = [payment.id, key].sort() as [string, string]
  const asRead = [payment.amountCents, payment.text, read.id, read.amountCents, read.text] as const
  const heldBy = 'answeredBy' in read ? [read.answeredBy] : []
  const answer = db.prepare(sql).bind(owner, payment.id, a, b, same ? 1 : 0, at, ...asRead, ...heldBy)
  const yes = same ? yesStatements(db, [owner, payment.id, a, b], answered) : []
  const results = await db.batch([answer, ...yes])
  return (results[0]?.meta?.changes ?? 0) > 0
}

/** These open payments as the list shows them, with their suggestions. */
async function openPayments(
  db: D1Database,
  owner: string,
  ids: readonly string[],
): Promise<Recommendation[]> {
  const found = await Promise.all(
    ids.map((id) => db.prepare(GET_RECOMMENDATION_SQL).bind(owner, id).first<RecommendationRow>()),
  )
  const open = found.flatMap((row) => (row?.state === 'open' ? [toRecommendation(row)] : []))
  return withSuggestions(db, owner, open)
}

export function sameAnswers(db: D1Database): CaptureSameStore {
  return {
    moneyNear: async (
      owner,
      ids,
    ) => {
      const page = await withCardBills(db, owner, await openPayments(db, owner, ids))
      return withoutCardBills(page, await moneyOf(db, owner, page))
    },
    moneyAsSaved: async (
      owner,
      id,
      row,
    ) => moneyOf(db, owner, await openPayments(db, owner, [id]), row),
    answerSame: (
      owner,
      answered,
    ) => answerSame(db, owner, answered),
    countSameAnswers: async (owner) => {
      try {
        const row = await db.prepare(COUNT_SAME_ANSWERS_SQL).bind(owner).first<{ yes: number; no: number }>()
        return { yes: row?.yes ?? 0, no: row?.no ?? 0 }
      } catch (error) {
        if (!missingSchema(error)) throw error
        return { yes: 0, no: 0 }
      }
    },
  }
}
