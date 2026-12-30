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

const isAnsweredBy = (
  rec: Recommendation | null,
  row: Transaction,
): boolean => rec?.state === 'submitted' && rec.txnId === row.id

/**
 * The open recommendation, or the answer when it is not open: the row, when it is this very request that added it and
 * only its answer was lost, and otherwise that it was decided.
 */
async function openOrAnswered(
  captures: CaptureRepository,
  owner: string,
  id: string,
  alreadySaved: () => Promise<Transaction | null>,
): Promise<{ rec: Recommendation } | { answer: Decision<{ transaction: Transaction }> }> {
  const rec = await captures.getRecommendation(owner, id)
  if (!rec) return { answer: { ok: false, reason: 'missing' } }
  if (rec.state === 'open') return { rec }
  const row = rec.state === 'submitted' ? await alreadySaved() : null
  const ours = row !== null && isAnsweredBy(rec, row)
  return { answer: ours ? { ok: true, transaction: row } : { ok: false, reason: 'decided' } }
}

/**
 * Creates the expense the person edited, through the ordinary create path, and marks the recommendation submitted.
 * The two writes cannot share a batch, so the row just created is deleted again when something else decided the
 * recommendation in between. The person's input is validated by the create path before anything is written; nothing
 * from the recommendation is trusted over what they sent.
 *
 * With a `requestKey` another sending of the same request ends as the first one did, whichever of the two writes that
 * one had reached. One that asks for something else throws `SavedDifferentlyError`, with the recommendation marked for
 * the payment that was saved: it was added, so it must not be offered again.
 */
export async function submitRecommendation(
  captures: CaptureRepository,
  expenses: ExpenseRepository,
  owner: string,
  id: string,
  input: NewTransaction,
  now: Date,
  options: SubmitOptions = {},
): Promise<Decision<{ transaction: Transaction }> | DuplicateRefusal> {
  try {
    return await submitOnce(captures, expenses, owner, id, input, now, options)
  } catch (error) {
    if (error instanceof SavedDifferentlyError && Array.isArray(error.saved)) {
      await mark(captures, owner, id, error.saved[0]!.id, now)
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
): Promise<Decision<{ transaction: Transaction }> | DuplicateRefusal> {
  const alreadySaved = () => rowAlreadySaved(expenses, owner, input, requestKey)
  const open = await openOrAnswered(captures, owner, id, alreadySaved)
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
  if (!marked) {
    if (isAnsweredBy(await captures.getRecommendation(owner, id), transaction)) return { ok: true, transaction }
    await expenses.deleteTransaction(owner, transaction.id)
    return { ok: false, reason: 'decided' }
  }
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
