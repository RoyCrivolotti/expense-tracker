import type { SameAnswer } from '../capture/sameAnswers'
import type { Money } from '../capture/sameMoney'

/** What "Same payment?" compares: waiting payments, the entries near them, and the person's answers so far. */
export interface SameMoney {
  items: Money[]
  answers: SameAnswer[]
}
