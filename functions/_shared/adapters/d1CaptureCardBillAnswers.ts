import {
  MAX_CARD_BILLS_LISTED,
  type CaptureCardBillAnswers,
  type RememberedCardBill,
} from '#src/domain/ports/captureCardBills.ts'
import { FORGET_CARD_BILL_SQL, LIST_CARD_BILL_ANSWERS_SQL } from '../capture/captureCardBillsSql'
import { changed, missingSchema, rows } from './d1CaptureSupport'

interface AnswerRow {
  key: string
  answer: 'yes' | 'no'
  updated_at: string
  account_id: number | null
  account_name: string | null
  active: number | null
}

/** A yes whose card was deleted has no account row to name it, so it carries no card. */
const toRemembered = (r: AnswerRow): RememberedCardBill => ({
  key: r.key,
  answer: r.answer,
  card:
    r.answer === 'yes' && r.account_id !== null && r.account_name !== null
      ? { id: r.account_id, name: r.account_name, active: r.active === 1 }
      : null,
  updatedAt: r.updated_at,
})

export function cardBillAnswers(db: D1Database): CaptureCardBillAnswers {
  return {
    listCardBillAnswers: async (owner) => {
      try {
        return (await rows<AnswerRow>(db, LIST_CARD_BILL_ANSWERS_SQL, owner, MAX_CARD_BILLS_LISTED)).map(toRemembered)
      } catch (error) {
        if (!missingSchema(error)) throw error
        return []
      }
    },
    forgetCardBillAnswer: (
      owner,
      key,
    ) => changed(db, FORGET_CARD_BILL_SQL, owner, key),
  }
}
