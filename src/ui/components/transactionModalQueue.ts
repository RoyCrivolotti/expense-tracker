import { useLayoutEffect, useRef } from 'react'
import type { NewTransaction } from '#src/data/dataSource.ts'
import { PossibleDuplicateError } from '#src/data/recommendationsApi.ts'
import type { Transaction } from '#src/types.ts'
import type { ExpenseActions, SeedCard, TransactionSeed } from '../actions'
import { useToast } from '../hooks/useToast'
import type { InstallmentIntent } from './installmentIntent'
import { useQueueSpot } from './reviewPages'
import { saveTransaction } from './transactionSaveIntent'

/** Nothing is saved for a card until it is answered, and the question is shown where it is. */
function refuseUnanswered(
  card: SeedCard | undefined,
  input: NewTransaction,
): void {
  if (!card || (card.answer.accountId !== null && input.accountId !== 0)) return
  // The question says it itself when it is on screen, so the form does not say it a second time.
  throw new Error(card.ask?.() ? '' : card.unanswered)
}

/**
 * A save the server refused for an entry the payment may already be shows the question about the two, which says it all,
 * so the form says nothing. Any other failure is the form's to say.
 */
function askedInstead(
  seed: TransactionSeed | undefined,
  error: unknown,
): unknown {
  if (!(error instanceof PossibleDuplicateError) || !seed?.same) return error
  seed.same.refused(error)
  seed.same.show?.()
  return new Error('', { cause: error })
}

/** Saves the form, once an answer just given about the payment has been sent: it says whether it is there already. */
async function save(
  actions: ExpenseActions,
  seed: TransactionSeed | undefined,
  ...[input, id, intent]: [NewTransaction, number | undefined, InstallmentIntent | undefined]
): Promise<Transaction | null> {
  await seed?.same?.sent()
  try {
    return await saveTransaction(actions, input, id, intent, seed?.recommendationId)
  } catch (e) {
    throw askedInstead(seed, e)
  }
}

/**
 * The form's identity: a new payment gets a fresh form, so its fields start from its own seed, and so does the same
 * payment filled from another series.
 */
export function formKeyOf(
  editing: Transaction | null,
  seed: TransactionSeed | undefined,
): string | number {
  return editing?.id ?? (seed?.recommendationId ? `${seed.recommendationId}|${seed.fromSeries ?? ''}` : 'new')
}

/**
 * What the add form does at the end of a queue of captured payments: after a save it opens the next payment's form in
 * place of closing, and "Don't add" hands over the same way. Without a queue it only closes. `shown` is false for a
 * payment's form kept behind the one on screen: a save or a link it started still lands, but does not move the sheet
 * off the payment the person went on to.
 */
export function useQueueAdvance(
  seed: TransactionSeed | undefined,
  actions: ExpenseActions,
  onClose: () => void,
  shown = true,
) {
  const next = useRef<TransactionSeed | undefined>(undefined)
  // What to tell when a card could not be remembered after its payment was saved.
  const notRemembered = useRef<string | null>(null)
  const onScreen = useRef(shown)
  useLayoutEffect(() => {
    onScreen.current = shown
  }, [shown])
  const { showToast } = useToast()
  const queue = seed?.queue
  const spot = useQueueSpot(queue)
  // Moves the sheet on to the payment a decision handed back, or closes it at the end of the list.
  const go = (following: TransactionSeed | undefined) => {
    if (following) actions.onAdd(following)
    else onClose()
  }
  const finish = () => {
    if (notRemembered.current) showToast(notRemembered.current, 'error')
    notRemembered.current = null
    if (!onScreen.current) return
    if (next.current) actions.onAdd(next.current)
    else onClose()
  }
  return {
    /** Saves the form. After a create it asks the queue what comes next. */
    submit: async (
      input: NewTransaction,
      id?: number,
      intent?: InstallmentIntent,
    ) => {
      const card = seed?.card
      // A card is asked about so that the account is never a guess: nothing is saved until it is answered.
      if (id == null) refuseUnanswered(card, input)
      // 0 is "nothing chosen": a payment with no suggested category opens that way, and is never filed under a guess.
      if (id == null && input.categoryId === 0) throw new Error('Choose a category')
      const saved = await save(actions, seed, input, id, intent)
      // Remembered after the payment is saved, so the message is only ever about a payment that was added, and before
      // the queue moves on, so the payments behind this one already know the account.
      if (saved && card?.answer.remember) notRemembered.current = await card.remember(input.accountId)
      if (saved) next.current = queue?.next()
      return saved
    },
    finish,
    /** The form's own labels for a queue, or undefined when there is none. */
    forForm: queue
      ? {
          // Every other payment still waiting, before this one or after it: deciding this one shows one of them.
          left: spot.at > 0 ? spot.of - 1 : spot.of,
          onSkip: () => go(queue.dontAdd()),
          onLeave: go,
        }
      : undefined,
  }
}
