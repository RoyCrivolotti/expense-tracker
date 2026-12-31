import type { NewTransaction } from '../data/dataSource'
import type { PossibleMatch } from '../capture/duplicate'
import { SavedDifferentlyError } from '../data/savedRequest'
import type { CaptureRepository } from '../ports/captureRepository'
import type { Recommendation } from '../ports/captureRecommendations'
import type { ExpenseRepository } from '../ports/expenseRepository'
import type { Transaction } from '../types'
import { entryAskedAbout } from './entryAskedAbout'
import { learnAfterDecision, savedRow } from './recommendationLearning'
import type { Decision } from './recommendationService'
import { createTransaction } from './transactionService'
import { validateNewTransaction } from './transactionValidation'

/** A submit refused because a typed row already looks like this payment and the person has not said to add it anyway. */
export interface DuplicateRefusal {
  ok: false
  reason: 'possible-duplicate'
  possibleMatch: PossibleMatch
}

/** The row this request's key has already saved, or null: another sending of the same press came first. */
async function rowAlreadySaved(
  expenses: ExpenseRepository,
  owner: string,
  input: NewTransaction,
  requestKey: string | undefined,
): Promise<Transaction | null> {
  if (requestKey === undefined) return null
  const saved = await expenses.transactionsSavedUnder(owner, [validateNewTransaction(input)], requestKey)
  return saved?.[0] ?? null
}

type Submitted = Decision<{ transaction: Transaction }>

/**
 * The answer when the recommendation is not open and this request has a row in the ledger. A row that a recommendation
 * answers for was added, and is the answer: this request marked it, or the person said since that it is the payment of
 * this one or of another. Any other is left from a sending that could not mark it, and the person has decided otherwise
 * since, so it goes: with a payment they added in its place, it would be that payment a second time.
 */
async function settle(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  row: Transaction,
): Promise<Submitted> {
  if ((await captures.recommendationOf(owner, row.id)) !== null) return { ok: true, transaction: row }
  await expenses.deleteTransaction(owner, row.id)
  return { ok: false, reason: 'decided' }
}

/** The open recommendation, or the answer when it is not open. */
async function openOrAnswered(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  alreadySaved: () => Promise<Transaction | null>,
): Promise<{ rec: Recommendation } | { answer: Submitted }> {
  const rec = await captures.getRecommendation(owner, id)
  if (!rec) return { answer: { ok: false, reason: 'missing' } }
  if (rec.state === 'open') return { rec }
  const row = await alreadySaved()
  return { answer: row ? await settle(captures, expenses, owner, row) : { ok: false, reason: 'decided' } }
}

/**
 * Creates the expense the person edited, through the ordinary create path, and marks the recommendation submitted.
 * The two writes cannot share a batch, so the row just created is deleted again when something else decided the
 * recommendation in between. The person's input is validated by the create path before anything is written; nothing
 * from the recommendation is trusted over what they sent.
 *
 * With a `requestKey` another sending of the same request ends as the first one did, whichever of the two writes that
 * one had reached. One that asks for something else throws `SavedDifferentlyError`, with the recommendation marked for
 * the payment that was saved: it was added, so it must not be offered again. When something else decided the
 * recommendation first, that payment is settled as an unchanged request's is.
 */
export async function submitRecommendation(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  input: NewTransaction,
  now: Date,
  options: SubmitOptions = {},
): Promise<Submitted | DuplicateRefusal> {
  try {
    return await submitOnce(captures, expenses, owner, id, input, now, options)
  } catch (error) {
    // A submit saves one row. Several are another request's, and not this one's to mark or to delete.
    if (!(error instanceof SavedDifferentlyError) || !Array.isArray(error.saved) || error.saved.length !== 1)
      throw error
    const row = error.saved[0]!
    if (!(await mark(captures, owner, id, row.id, now))) {
      const answer = await settle(captures, expenses, owner, row)
      if (!answer.ok) return answer
    }
    throw error
  }
}

interface SubmitOptions {
  allowDuplicate?: boolean
  requestKey?: string | undefined
}

/** False when the recommendation is not open any more. */
const mark = (
  captures: CaptureRepository,
  owner: string,
  id: string,
  txnId: number,
  now: Date,
): Promise<boolean> => captures.decideRecommendation(owner, id, { state: 'submitted', txnId, at: now.toISOString() })

async function submitOnce(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  input: NewTransaction,
  now: Date,
  { allowDuplicate = false, requestKey }: SubmitOptions,
): Promise<Submitted | DuplicateRefusal> {
  const alreadySaved = () => rowAlreadySaved(expenses, owner, input, requestKey)
  const open = await openOrAnswered(captures, expenses, owner, id, alreadySaved)
  if ('answer' in open) return open.answer
  if (!allowDuplicate) {
    // Checked after validation so a malformed body is still a 400, and before anything is written so a refusal
    // leaves nothing behind. The row looked for is the one being submitted, which is the payment unless the person
    // changed it. A row typed after the list was read is caught here; one typed between this read and the insert is not.
    const valid = validateNewTransaction(input)
    const possibleMatch = await entryAskedAbout(captures, owner, id, valid)
    // The row that looks like it may be the one an earlier sending of this request saved.
    if (possibleMatch && !(await alreadySaved())) return { ok: false, reason: 'possible-duplicate', possibleMatch }
  }
  const transaction = await createTransaction(expenses, owner, input, requestKey)
  let marked: boolean
  try {
    marked = await mark(captures, owner, id, transaction.id, now)
  } catch (error) {
    // A row saved under a key stays: another sending may be marking it now, and the next one finds it and marks it.
    if (!(await alreadySaved().catch(() => transaction))) await removeQuietly(expenses, owner, transaction.id)
    throw error
  }
  if (!marked) return settle(captures, expenses, owner, transaction)
  await learnAfterDecision(captures, owner, open.rec, { kind: 'submitted', saved: savedRow(transaction) }, now)
  return { ok: true, transaction }
}

async function removeQuietly(
  expenses: ExpenseRepository,
  owner: string,
  id: number,
): Promise<void> {
  try {
    await expenses.deleteTransaction(owner, id)
  } catch (error) {
    console.error('could not remove an expense whose recommendation was not marked', error)
  }
}
