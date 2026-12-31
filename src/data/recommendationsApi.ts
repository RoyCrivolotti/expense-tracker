import type { NewTransaction } from './dataSource'
import type { Transaction } from '../types'
import { MaybeSavedError, untilAnswered } from './addOnce'
import { ApiError, keyed, req, reqKept } from './apiClient'
import { pressed } from './press'
import type { CardBill } from '../domain/capture/cardBill'
import type { PossibleMatch } from '../domain/capture/duplicate'
import type { SameQuestion } from '../domain/capture/sameMoney'
import type { SavedRow } from '../domain/ports/captureSame'
import type { Suggestion } from '../domain/capture/suggestion'
import type { PaymentWording } from '../domain/ports/captureRecommendations'

/** A push the app turned into something to review, as the list route sends it. Nothing here is an expense yet. */
export interface RecommendationInfo {
  id: string
  accountId: number | null
  /** Positive cents, or null when the push gave no amount. */
  amountCents: number | null
  currency: string | null
  localDate: string
  occurredAt: string
  /** When the push reached the server. */
  createdAt: string
  merchantRaw: string | null
  descriptionSuggested: string | null
  /** Null where the person has to pick, as for the two legs of a move between their own accounts. */
  suggestedType: 'expense' | 'income' | 'investment' | 'refund' | null
  /** The card the push showed: the bank app and the last four digits. Null for a push with no digits. */
  card?: { source: string; digits: string } | null
  /**
   * "Same payment?": the other item this may be one payment with, and which of the two a yes keeps. `refused` is set here
   * when the server has just refused to add the payment for that entry: the row it was to become. Null when there is nothing to ask.
   */
  samePayment?: (SameQuestion & { refused?: SavedRow }) | null
  /** What was sent to add the payment and got no answer yet (`unansweredAdd`), set here. The payment may be added. */
  sent?: NewTransaction | undefined
  /**
   * What the person's own decisions on earlier pushes say the payment becomes: their description and category for the
   * merchant, the type, account and amount the push's wording taught. Null for a recommendation no push made.
   */
  suggestion?: Suggestion | null
  /** The bank's own text of the push behind it, or null when there is none or it has been blanked. */
  message?: string | null
  /** The wording of that push, its masked words and how many payments of it were added. Null when there is none to mute. */
  wording?: PaymentWording | null
  /** False when `merchantRaw` is a whole message or absent, not a merchant: the payment has no name of the bank's. */
  named?: boolean
  /**
   * Whether the payment may be a deferred card's monthly bill, and for every active deferred card the statement it would
   * pay (`cardBillFor`); `cardBillOutcome` turns it into what the review does. Null when the person has no active
   * deferred card, and absent from a server that does not send it yet.
   */
  cardBill?: CardBill | null
}

/** The typed row a payment may duplicate. */
export type { PossibleMatch }

/** The server refused a submit because a typed row already looks like the payment. Nothing was created. */
export class PossibleDuplicateError extends Error {
  readonly possibleMatch: PossibleMatch
  /** The row that was refused, which the person may have changed from what the payment says. */
  readonly saved: SavedRow
  constructor(
    possibleMatch: PossibleMatch,
    { date, type, amountCents }: SavedRow,
  ) {
    super('A typed row already looks like this payment')
    this.name = 'PossibleDuplicateError'
    this.possibleMatch = possibleMatch
    this.saved = { date, type, amountCents }
  }
}

/** The amount, type and account of the row, each kept only when the server sent one of the right kind. */
function rowDetail(m: Partial<PossibleMatch>): Partial<PossibleMatch> {
  return {
    ...(typeof m.amountCents === 'number' ? { amountCents: m.amountCents } : {}),
    ...(typeof m.type === 'string' ? { type: m.type } : {}),
    ...(typeof m.accountId === 'number' ? { accountId: m.accountId } : {}),
  }
}

function duplicateOf(error: unknown): PossibleMatch | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const body = error.body as { code?: unknown; possibleMatch?: Partial<PossibleMatch> } | undefined
  const m = body?.possibleMatch
  if (body?.code !== 'possible-duplicate' || !m || typeof m.transactionId !== 'number') return null
  return {
    transactionId: m.transactionId,
    description: String(m.description ?? ''),
    date: String(m.date ?? ''),
    ...rowDetail(m),
  }
}

export interface RecommendationPage {
  recommendations: RecommendationInfo[]
  next: string | null
  /** Every open one: how long the list is. */
  openCount: number
  /**
   * The open ones that count towards the number the app shows: all but a payment announced for a day still to come.
   * Absent from a server that predates it, which counted every one.
   */
  dueCount?: number
}

/** The most the screen reads at once. The route allows 100. */
const PAGE = 50

export function fetchRecommendations(after?: string): Promise<RecommendationPage> {
  const query = new URLSearchParams({ limit: String(PAGE) })
  if (after) query.set('after', after)
  return req<RecommendationPage>(`/api/recommendations?${query}`)
}

export const path = (
  id: string,
  action: string,
) => `/api/recommendations/${encodeURIComponent(id)}/${action}`

/** What was sent to add each payment, from the press until it is known how it ended. */
const unanswered = new Map<string, NewTransaction>()

/**
 * What was sent to add the payment, when nothing has said what became of it. The card and the form then send that again
 * and nothing else, so it is read from here and not kept by either: closing the form leaves it to the card.
 */
export const unansweredAdd = (id: string): NewTransaction | undefined => unanswered.get(id)

/** The payment was taken off the list, so nothing is to be sent again for it. */
export const forgetAdd = (id: string): unknown => unanswered.delete(id)

/**
 * Creates the transaction the person edited and marks the recommendation done, in one request. Rejects with
 * `PossibleDuplicateError`, and nothing created, when it may be an entry already in the app, which the person answers first.
 */
export async function submitRecommendation(
  id: string,
  asked: NewTransaction,
): Promise<Transaction> {
  // Whatever asks, one that got no answer is sent again as it was.
  const input = unanswered.get(id) ?? asked
  unanswered.set(id, input)
  try {
    const saved = await pressed(input, ({ key }) =>
      untilAnswered(key, () => reqKept<Transaction>(path(id, 'submit'), keyed(key, input))),
    )
    forgetAdd(id)
    return saved
  } catch (error) {
    if (!(error instanceof MaybeSavedError)) forgetAdd(id)
    const match = duplicateOf(error)
    throw match ? new PossibleDuplicateError(match, input) : error
  }
}

const changes = new EventTarget()

/** Tells an open list that a recommendation was decided somewhere else, such as in the add form. */
export function announceRecommendationsChanged(): void {
  changes.dispatchEvent(new Event('changed'))
}

export function onRecommendationsChanged(listener: () => void): () => void {
  changes.addEventListener('changed', listener)
  return () => changes.removeEventListener('changed', listener)
}

let holds = 0
let owed = false

/**
 * Reads the open list again, for a refresh the person asked for or a sign that something new arrived. The one call for
 * any caller that wants the list to be current, so a shell around the app can make it too. While a form or sheet is
 * open on a payment (`holdRecommendationReloads`) the read waits and happens once when the last of them closes, so a
 * row is never pulled from under the person.
 */
export function reloadRecommendations(): void {
  if (holds > 0) owed = true
  else announceRecommendationsChanged()
}

/** Postpones `reloadRecommendations` until the returned release is called. Holds stack. */
export function holdRecommendationReloads(): () => void {
  holds += 1
  let released = false
  return () => {
    if (released) return
    released = true
    holds -= 1
    if (holds === 0 && owed) {
      owed = false
      announceRecommendationsChanged()
    }
  }
}
