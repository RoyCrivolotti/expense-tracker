import { useState } from 'react'
import { MaybeSavedError } from '#src/data/addOnce.ts'
import type { NewTransaction } from '#src/data/dataSource.ts'
import type { MoneyFormat } from '#src/engine/money.ts'
import type { TransactionSeed } from '../actions'
import { noAnswer, sentAs } from '../unanswered'
import type { InstallmentDraft, InstallmentIntent } from './installmentIntent'
import type { FormFields } from './transactionFormState'

/** What a press asks to be saved, and the form it was made from. */
export interface Sent {
  input: NewTransaction
  id: number | undefined
  intent: InstallmentIntent | undefined
  form: FormFields
  draft: InstallmentDraft
}

/** A change of a saved row can be sent twice and is saved once. Anything that adds a row or a plan cannot. */
const adds = ({ id, intent }: Sent) => id === undefined || intent?.kind === 'new'

/**
 * What the form has sent, from the press until it is known how it ended. While it has had no answer (`unanswered`) that
 * is all the form can send, so it shows that and its fields are off: changed, it would be a second payment beside one
 * that may be saved.
 */
export function useSent({
  seed,
  form,
  draft,
  format,
}: Pick<Sent, 'form' | 'draft'> & { seed?: TransactionSeed | undefined; format: MoneyFormat }) {
  const [state, setState] = useState<{ sent: Sent; lost: boolean } | null>(() =>
    seed?.sent ? { sent: { input: seed.sent, id: undefined, intent: undefined, form, draft }, lost: true } : null,
  )
  // A new payment's plan goes first, so it can be saved when the payment is not. A saved one and its plan go together.
  const plan = state?.sent.intent?.kind === 'new' ? ' and its installment plan' : ''
  const what = state && adds(state.sent) ? sentAs([state.sent.input], format) + plan : null
  const unanswered = state?.lost ? state.sent : null
  return {
    unanswered,
    /** What may be saved without the form knowing, in words, or null. */
    unsure: what,
    said: unanswered && what ? noAnswer(what) : null,
    /** A press sends `sent`. One sent again stays what the form shows. */
    sending: (sent: Sent) => setState({ sent, lost: sent === unanswered }),
    /** True when the sending of `sent` got no answer. Any other failure says that nothing was saved. */
    failed: (
      error: unknown,
      sent: Sent,
    ): boolean => {
      const lost = error instanceof MaybeSavedError
      setState(lost ? { sent, lost } : null)
      return lost
    },
    answered: () => setState(null),
  }
}
