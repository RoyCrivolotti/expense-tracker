import { signedDirection } from './sign'
import type { SavedForMerchant } from './merchants'
import type { Candidate } from './readNumber'
import type { NumberSlot, StoredSlot } from './slots'

/**
 * What a person's decisions on a template's pushes have taught it, one row of `capture_templates`. Everything here is
 * learned from that person alone and never shared. Only an accept teaches: a dismissal changes none of it.
 */
export interface TemplateFacts {
  accepts: number
  /** The `index` of the number slot that held the amount the person saved, once one slot answered it alone. */
  amountSlot: number | null
  /** The decimal mark that reading assumed. */
  amountMark: Candidate['mark'] | null
  /** The type of the rows the person saves from this template's pushes whose amount has no sign (`typeAfter`). */
  type: string | null
  /**
   * How many of those saves in a row agreed on `type`, counted up to `TYPE_SETTLED`. 0 on a template taught before
   * this was counted, which reads as not settled.
   */
  typeStreak: number
  /** The account of the last row saved from a push that showed no card digits. */
  accountId: number | null
  /** When the template stopped being suggested. Null while it is. */
  ignoredAt: string | null
}

/** What the person saved, or the row they linked, as far as a template can learn from it. */
export interface SavedRow {
  /** Compared without its sign: an investment taken back out is stored negative. */
  amountCents: number
  type: string
  accountId: number
}

/** The longest outcome `capture_events.outcome` keeps. */
export const MAX_OUTCOME = 60

/**
 * The number slot that holds the amount the person saved: the only one with a reading equal to it. Two slots that
 * read the same cents, or one slot with two readings of them, answer nothing, since a guess here would be learned
 * and then repeated on every later push.
 */
export function chooseAmountSlot(
  slots: readonly StoredSlot[],
  savedCents: number,
): { index: number; mark: Candidate['mark'] } | null {
  const cents = Math.abs(savedCents)
  const matching = slots
    .filter((s): s is NumberSlot => s.kind === 'number' && Array.isArray(s.candidates))
    .map((s) => ({ slot: s, readings: s.candidates.filter((c) => c.cents === cents) }))
    .filter((m) => m.readings.length > 0)
  const [only] = matching
  if (matching.length !== 1 || only?.readings.length !== 1) return null
  return { index: only.slot.index, mark: only.readings[0]!.mark }
}

/** How many saves in a row make a wording's type settled. */
export const TYPE_SETTLED = 2

/**
 * The type a wording holds after one more save of a push with no sign on its amount. The first save sets it, and
 * until two in a row agree the latest wins: a wording's first saves are when a wrong type gets corrected. A type saved
 * `TYPE_SETTLED` times running is settled, and one save of another type leaves it: one purchase the person files as
 * a refund must not make every purchase after it look like a refund, each to be put right by hand. That save leaves
 * the type in doubt, so a second one running replaces it, and a bank that changes what a wording means is followed
 * after two saves.
 */
function typeAfter(
  facts: TemplateFacts,
  savedType: string,
): Pick<TemplateFacts, 'type' | 'typeStreak'> {
  if (facts.type === savedType) return { type: savedType, typeStreak: Math.min(facts.typeStreak + 1, TYPE_SETTLED) }
  if (facts.type !== null && facts.typeStreak >= TYPE_SETTLED) return { type: facts.type, typeStreak: TYPE_SETTLED - 1 }
  return { type: savedType, typeStreak: 1 }
}

/**
 * An accept: the person saved the push as a row, or pointed it at one they typed. The template learns the slot that
 * held the amount when one answers it alone, the type when the amount had no sign (`typeAfter`), and the account when the push showed no
 * card digits. A push with digits gets its account from the card link instead, so learning it here would only teach
 * the template one card's account. A muted template stays muted: only "Suggest again" in Settings brings it back.
 *
 * Only numbers with a currency are stored, so an amount the person saved that only a number without one held is not
 * found. The sign read is then the currency-marked number's, and where that is a balance with a minus the type is not
 * learned. Telling that case from an amount the person edited would take the other numbers, which are not kept.
 */
export function learnFromAccept(
  facts: TemplateFacts,
  slots: readonly StoredSlot[],
  saved: SavedRow,
  hadDigits: boolean,
): TemplateFacts {
  const amount = chooseAmountSlot(slots, saved.amountCents)
  // A signed push's direction is its sign's, not the wording's: learning its type would set the type of the
  // wording's unsigned pushes, which a bank may use for the other direction.
  const unsigned = signedDirection(slots, amount ? amount.index : facts.amountSlot) === null
  return {
    ...facts,
    accepts: facts.accepts + 1,
    amountSlot: amount ? amount.index : facts.amountSlot,
    amountMark: amount ? amount.mark : facts.amountMark,
    ...(unsigned ? typeAfter(facts, saved.type) : {}),
    accountId: hadDigits ? facts.accountId : saved.accountId,
  }
}

/** The payment as the card showed it before the decision. */
export interface ShownRecommendation {
  amountCents: number | null
  suggestedType: string | null
  accountId: number | null
  /** Empty when the card showed none. */
  description: string
  categoryId: number | null
}

/**
 * What the person did, as `capture_events.outcome` keeps it: `added-as-is`, `edited:` and which of amount, type,
 * account, description and category they changed, `linked` or `dismissed`. Descriptions are compared trimmed, so a
 * change of case is an edit.
 */
export function outcomeOf(
  shown: ShownRecommendation,
  decision: SavedForMerchant | 'linked' | 'dismissed',
): string {
  if (decision === 'linked' || decision === 'dismissed') return decision
  const changed = [
    shown.amountCents !== Math.abs(decision.amountCents) && 'amount',
    shown.suggestedType !== decision.type && 'type',
    shown.accountId !== decision.accountId && 'account',
    shown.description.trim() !== decision.description.trim() && 'description',
    shown.categoryId !== decision.categoryId && 'category',
  ].filter((c): c is string => c !== false)
  return changed.length === 0 ? 'added-as-is' : `edited:${changed.join(',')}`.slice(0, MAX_OUTCOME)
}

/** Whether the push showed card digits: the ones it stored, or a masked-digits slot. */
export function pushHadDigits(
  last4: string | null,
  slots: readonly StoredSlot[],
): boolean {
  return last4 !== null || slots.some((s) => s.kind === 'masked-digits')
}

/** The slots an event stored, or none when the column is empty or is not a list. */
export function storedSlots(json: string | null): StoredSlot[] {
  if (json === null) return []
  try {
    const parsed: unknown = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as StoredSlot[]) : []
  } catch {
    return []
  }
}
