import type { NewTransaction } from '#src/data/dataSource.ts'
import { formatCents, type MoneyFormat } from '#src/engine/money.ts'

/** What was sent, in a few words: "12,50 € Lunch", or "12,50 € Lunch and 2 more". */
export function sentAs(
  rows: readonly Pick<NewTransaction, 'amountCents' | 'description'>[],
  format: MoneyFormat,
): string {
  const [first] = rows
  if (!first) return ''
  const more = rows.length > 1 ? ` and ${rows.length - 1} more` : ''
  return `${formatCents(Math.abs(first.amountCents), format)} ${first.description}`.trimEnd() + more
}

/** What a form says while what it sent has had no answer. */
export const noAnswer = (what: string): string =>
  `No answer from Keel. ${what} may already be saved. Trying again adds nothing twice.`

/** The question on the way out of such a form, or of one that is still waiting for its answer. */
export const leaveUnanswered = (what: string) => ({
  title: 'Leave without an answer?',
  message: `${what} may already be saved. Look in Transactions first, so that nothing is added twice.`,
  confirmLabel: 'Leave',
  cancelLabel: 'Stay',
})
